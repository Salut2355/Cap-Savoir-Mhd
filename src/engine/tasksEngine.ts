import type {
  AttendanceRecord,
  CourseSession,
  Group,
  GroupScheduleHistory,
  Invoice,
  ParentReminder,
  PaymentPromise,
  Prospect,
  ReminderChannel,
  ReminderKind,
  Student,
} from '../types/domain';
import { addDaysToIsoDate, diffDaysIso, formatDateFr, formatFCFA } from './abidjanDate';
import {
  evaluateStudentDebtStanding,
  isInvoiceApproachingDue,
  normalizePreBillingLeadDays,
} from './billingEngine';
import { getEffectivePromiseStatus } from './financeEngine';
import {
  findRecentAbsences,
  findUnmarkedSessionsForDate,
  isAbandonedProspectStage,
} from './groupEngine';

export type TaskStatus = 'a_faire' | 'en_cours' | 'terminee' | 'reportee';

export type TaskKind =
  | 'appel_non_fait'
  | 'absence_recente'
  | 'retard_paiement'
  | 'pre_echeance'
  | 'promesse_paiement'
  | 'prospect_relance';

export interface TaskHistoryEntry {
  id: string;
  eventKey: string;
  status: TaskStatus;
  postponeUntil?: string;
  note: string;
  author: string;
  date: string;
  dateTimeAbidjan: string;
  channel: ReminderChannel;
  pendingServer?: boolean;
}

export interface TaskPromiseContext {
  promiseId: string;
  promisedAmount: number;
  promisedDate: string;
  isOverdue: boolean;
}

export interface SmartTask {
  eventKey: string;
  kind: TaskKind;
  priority: number; // Lower = higher urgency
  title: string;
  subtitle: string;
  detailLine?: string;
  /** Entity ID passed to parentReminders.studentId (valid ID for Firestore rules) */
  entityId: string;
  /** Student ID when task concerns an enrolled student */
  studentId?: string;
  /** Student or prospect phone for optional contact shortcut (never auto-completes) */
  contactPhone?: string;
  contactName?: string;
  whatsAppMessage?: string;
  /** Related invoice IDs when task relates to billing */
  invoiceIds?: string[];
  /** Reminder kind stored in parentReminders on manual transition */
  reminderKind: ReminderKind;
  /** Group/date context for unmarked sessions */
  groupId?: string;
  sessionDate?: string;
  /** Financial figure displayed as secondary context only */
  amount?: number;
  /** Optional merged promise info on a late-debt task (prevents duplicate rows) */
  promiseContext?: TaskPromiseContext;
  /** True when only business execution resolves the task (e.g. saving attendance call) */
  autoOnly: boolean;
  /** Current effective status derived from manual transitions */
  status: TaskStatus;
  /** When status === 'reportee', target ISO date YYYY-MM-DD */
  postponeUntil?: string;
  /** True when currently hidden from active list until postponeUntil */
  isSnoozedActive: boolean;
  /** True when the task was completed manually */
  isManuallyCompleted: boolean;
  /** Last transition metadata (author, date, time) */
  lastTransition?: TaskHistoryEntry;
  /** Ordered chronological history (newest first) */
  history: TaskHistoryEntry[];
}

export interface DailyTasksSnapshot {
  activeTasks: SmartTask[];
  snoozedTasks: SmartTask[];
  completedTasks: SmartTask[];
  historyEntries: TaskHistoryEntry[];
  counts: {
    active: number;
    snoozed: number;
    completed: number;
    autoOnly: number;
    urgent: number;
  };
}

const TASK_TAG_REGEX =
  /\s*\[T\|(a_faire|en_cours|terminee|reportee)\|(\d{4}-\d{2}-\d{2}|-)\|([a-zA-Z0-9_:\-]+)\]\s*$/;

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  a_faire: 'À faire',
  en_cours: 'En cours',
  terminee: 'Terminée',
  reportee: 'Reportée',
};

/**
 * Formats a manual task transition into a Firestore-safe `parentReminders.summary` string
 * (<= 380 chars) with human-readable French text FIRST and a structured tag at the end.
 */
export function encodeTaskTransitionSummary(params: {
  eventKey: string;
  status: TaskStatus;
  postponeUntil?: string;
  label: string;
}): string {
  const safeKey = params.eventKey.replace(/[^a-zA-Z0-9_:\-]/g, '_').slice(0, 96);
  const safePostpone =
    params.status === 'reportee' &&
    params.postponeUntil &&
    /^\d{4}-\d{2}-\d{2}$/.test(params.postponeUntil)
      ? params.postponeUntil
      : '-';
  const tag = `[T|${params.status}|${safePostpone}|${safeKey}]`;
  const maxLabelLen = Math.max(10, 375 - tag.length - 1);
  const cleanLabel = params.label.trim().slice(0, maxLabelLen);
  return `${cleanLabel} ${tag}`;
}

/**
 * Parses a `parentReminders` entry to see if it represents a manual smart-task transition.
 * Returns null for ordinary reminders that do not carry a task marker.
 */
export function parseTaskTransitionReminder(
  reminder: ParentReminder
): TaskHistoryEntry | null {
  const summary = reminder.summary || '';
  const match = summary.match(TASK_TAG_REGEX);
  if (!match) return null;

  const status = match[1] as TaskStatus;
  const rawPostpone = match[2];
  const eventKey = match[3];
  const note = summary.slice(0, match.index).trim();

  return {
    id: reminder.id,
    eventKey,
    status,
    postponeUntil: rawPostpone !== '-' ? rawPostpone : undefined,
    note: note || TASK_STATUS_LABELS[status],
    author: reminder.sentBy || 'utilisateur',
    date: reminder.reminderDate,
    dateTimeAbidjan: reminder.reminderDateTimeAbidjan || reminder.reminderDate,
    channel: reminder.channel,
    pendingServer: reminder.pendingServer,
  };
}

/**
 * Returns the latest chronological entry map keyed by `eventKey`, plus full history per key.
 */
export function indexTaskTransitions(parentReminders: ReadonlyArray<ParentReminder>): {
  latestByEventKey: Map<string, TaskHistoryEntry>;
  historyByEventKey: Map<string, TaskHistoryEntry[]>;
  allEntries: TaskHistoryEntry[];
} {
  const entries: TaskHistoryEntry[] = [];
  for (const rem of parentReminders) {
    const parsed = parseTaskTransitionReminder(rem);
    if (parsed) entries.push(parsed);
  }

  // Sort newest first using Abidjan timestamp then reminder ID for deterministic tie-breaking
  entries.sort((a, b) => {
    const cmp = (b.dateTimeAbidjan || b.date).localeCompare(a.dateTimeAbidjan || a.date);
    if (cmp !== 0) return cmp;
    return b.id.localeCompare(a.id);
  });

  const latestByEventKey = new Map<string, TaskHistoryEntry>();
  const historyByEventKey = new Map<string, TaskHistoryEntry[]>();

  for (const entry of entries) {
    if (!latestByEventKey.has(entry.eventKey)) {
      latestByEventKey.set(entry.eventKey, entry);
    }
    const bucket = historyByEventKey.get(entry.eventKey);
    if (bucket) {
      bucket.push(entry);
    } else {
      historyByEventKey.set(entry.eventKey, [entry]);
    }
  }

  return { latestByEventKey, historyByEventKey, allEntries: entries };
}

export function buildDailyTasks(params: {
  today: string;
  students: ReadonlyArray<Student>;
  groups: ReadonlyArray<Group>;
  groupScheduleHistory: GroupScheduleHistory[];
  sessions: CourseSession[];
  attendances: ReadonlyArray<AttendanceRecord>;
  invoices: ReadonlyArray<Invoice>;
  paymentPromises: ReadonlyArray<PaymentPromise>;
  prospects: ReadonlyArray<Prospect>;
  parentReminders: ReadonlyArray<ParentReminder>;
  lateDays?: number;
  suspensionDays?: number;
  preBillingLeadDays?: number;
  centerName?: string;
}): DailyTasksSnapshot {
  const {
    today,
    students,
    groups,
    groupScheduleHistory,
    sessions,
    attendances,
    invoices,
    paymentPromises,
    prospects,
    parentReminders,
  } = params;

  const lateDays = params.lateDays ?? 5;
  const suspensionDays = params.suspensionDays ?? 15;
  const leadDays = normalizePreBillingLeadDays(params.preBillingLeadDays);
  const centerName = params.centerName || 'CAP SAVOIR';

  const { latestByEventKey, historyByEventKey, allEntries } =
    indexTaskTransitions(parentReminders);

  const activeStudents = students.filter(
    (s) =>
      s.status === 'inscrit' ||
      s.status === 'actif' ||
      s.status === 'suspendu' ||
      s.status === 'en_pause'
  );
  const studentMap = new Map(activeStudents.map((s) => [s.id, s]));

  // Deduplication guard by stable business eventKey
  const taskByKey = new Map<string, Omit<SmartTask, 'status' | 'postponeUntil' | 'isSnoozedActive' | 'isManuallyCompleted' | 'lastTransition' | 'history'>>();

  // Pre-compute student debt standings once
  const invoicesByStudent = new Map<string, Invoice[]>();
  for (const inv of invoices) {
    if (inv.status === 'annulee') continue;
    const list = invoicesByStudent.get(inv.studentId);
    if (list) list.push(inv);
    else invoicesByStudent.set(inv.studentId, [inv]);
  }

  const standingByStudent = new Map(
    activeStudents.map((stu) => [
      stu.id,
      evaluateStudentDebtStanding(
        invoicesByStudent.get(stu.id) || [],
        today,
        lateDays,
        suspensionDays
      ),
    ])
  );

  // Track students with overdue debt so we never duplicate pre-due or promise rows for them
  const studentsWithLateDebt = new Set<string>();

  // Map due/overdue promises per student (auto-disappears once marked respectee/annulee)
  const duePromiseByStudent = new Map<string, TaskPromiseContext>();
  for (const p of paymentPromises) {
    const eff = getEffectivePromiseStatus(p, today);
    if (eff !== 'echue' && !(eff === 'a_venir' && p.promisedDate <= today)) continue;
    if (!studentMap.has(p.studentId)) continue;
    const prev = duePromiseByStudent.get(p.studentId);
    const nextCtx: TaskPromiseContext = {
      promiseId: p.id,
      promisedAmount: p.promisedAmount,
      promisedDate: p.promisedDate,
      isOverdue: eff === 'echue',
    };
    if (!prev || nextCtx.promisedDate < prev.promisedDate) {
      duePromiseByStudent.set(p.studentId, nextCtx);
    }
  }

  // 1. Auto-validated task: Appels non faits du jour (disappears automatically once saved)
  const unmarkedToday = findUnmarkedSessionsForDate({
    date: today,
    groups,
    groupScheduleHistory,
    sessions,
    attendances,
    students,
  });

  for (const item of unmarkedToday) {
    const eventKey = `unmarked:${item.group.id}:${item.date}`;
    if (taskByKey.has(eventKey)) continue;
    taskByKey.set(eventKey, {
      eventKey,
      kind: 'appel_non_fait',
      priority: 10,
      title: `Appel non fait · ${item.group.name}`,
      subtitle: `${item.startTime}–${item.endTime} · ${item.unmarkedCount}/${item.totalStudents} élève(s) à pointer`,
      entityId: item.group.id,
      reminderKind: 'autre',
      groupId: item.group.id,
      sessionDate: item.date,
      autoOnly: true,
    });
  }

  // 2. Retards de paiement (auto-disappears when remainingDue === 0; absorbs due promise context)
  for (const stu of activeStudents) {
    const standing = standingByStudent.get(stu.id);
    if (!standing || standing.totalBalanceDue <= 0) continue;
    if (standing.lateInvoices.length === 0 && !standing.shouldBeSuspended) continue;

    studentsWithLateDebt.add(stu.id);
    const eventKey = `debt_late:${stu.id}`;
    if (taskByKey.has(eventKey)) continue;

    const promiseContext = duePromiseByStudent.get(stu.id);
    const name = `${stu.lastName} ${stu.firstName}`;
    const invoiceIds = standing.lateInvoices.map((inv) => inv.id);
    const parts = [
      `${formatFCFA(standing.totalBalanceDue)} restant`,
      `${standing.lateInvoices.length} échéance${standing.lateInvoices.length > 1 ? 's' : ''} en retard`,
    ];
    if (standing.shouldBeSuspended) parts.push('Risque de suspension');

    const waMsg = `Bonjour ${stu.guardianName || ''}, ${centerName} vous informe que ${stu.firstName} présente un solde dû de ${formatFCFA(standing.totalBalanceDue)}. Merci de régulariser ou de nous confirmer une date.`.trim();

    taskByKey.set(eventKey, {
      eventKey,
      kind: 'retard_paiement',
      priority: standing.shouldBeSuspended ? 20 : 25,
      title: `Retard · ${name}`,
      subtitle: parts.join(' · '),
      detailLine: promiseContext
        ? `Promesse de ${formatFCFA(promiseContext.promisedAmount)} (${promiseContext.isOverdue ? 'échue le' : 'prévue le'} ${formatDateFr(promiseContext.promisedDate)})`
        : undefined,
      entityId: stu.id,
      studentId: stu.id,
      contactPhone: stu.guardianPhone,
      contactName: stu.guardianName,
      whatsAppMessage: waMsg,
      invoiceIds: invoiceIds.length > 0 ? invoiceIds : undefined,
      reminderKind: standing.shouldBeSuspended ? 'suspension' : 'retard',
      amount: standing.totalBalanceDue,
      promiseContext,
      autoOnly: false,
    });
  }

  // 3. Promesses de paiement échues / dues aujourd'hui (only when NOT already merged into debt_late)
  for (const p of paymentPromises) {
    const eff = getEffectivePromiseStatus(p, today);
    if (eff !== 'echue' && !(eff === 'a_venir' && p.promisedDate <= today)) continue;
    const stu = studentMap.get(p.studentId);
    if (!stu) continue;
    if (studentsWithLateDebt.has(stu.id)) continue;

    // Auto-clear if the linked invoice is already paid in full
    if (p.invoiceId) {
      const linkedInv = invoices.find((inv) => inv.id === p.invoiceId);
      if (linkedInv && (linkedInv.status === 'annulee' || linkedInv.remainingAmount <= 0)) {
        continue;
      }
    }

    const eventKey = `promise:${p.id}`;
    if (taskByKey.has(eventKey)) continue;

    const isOverdue = eff === 'echue';
    const waMsg = `Bonjour ${stu.guardianName || ''}, ${centerName} effectue le suivi de l’engagement de paiement de ${formatFCFA(p.promisedAmount)} prévu le ${formatDateFr(p.promisedDate)} pour ${stu.firstName}.`.trim();

    taskByKey.set(eventKey, {
      eventKey,
      kind: 'promesse_paiement',
      priority: isOverdue ? 28 : 35,
      title: `Promesse · ${stu.lastName} ${stu.firstName}`,
      subtitle: `${formatFCFA(p.promisedAmount)} · ${isOverdue ? 'Échue le' : 'Prévue le'} ${formatDateFr(p.promisedDate)}`,
      entityId: stu.id,
      studentId: stu.id,
      contactPhone: stu.guardianPhone,
      contactName: stu.guardianName,
      whatsAppMessage: waMsg,
      invoiceIds: p.invoiceId ? [p.invoiceId] : undefined,
      reminderKind: 'retard',
      amount: p.promisedAmount,
      promiseContext: {
        promiseId: p.id,
        promisedAmount: p.promisedAmount,
        promisedDate: p.promisedDate,
        isOverdue,
      },
      autoOnly: false,
    });
  }

  // 4. Absences récentes J-2 → aujourd'hui (auto-disappears if status changes off absent; manual: Parent prévenu)
  const recentAbsences = findRecentAbsences({
    minDate: addDaysToIsoDate(today, -2),
    currentDate: today,
    attendances,
    sessions,
    students: activeStudents,
    groups,
  });

  for (const item of recentAbsences) {
    const eventKey = `absence:${item.attendance.id}`;
    if (taskByKey.has(eventKey)) continue;

    const stu = item.student;
    const isJustified = item.attendance.status === 'absent_justifie';
    const waMsg = `Bonjour ${stu.guardianName || ''}, ${stu.firstName} a été absent(e) au cours ${item.group ? `(${item.group.name}) ` : ''}du ${formatDateFr(item.attendance.date)}. Tout va bien ? ${centerName}`.trim();

    taskByKey.set(eventKey, {
      eventKey,
      kind: 'absence_recente',
      priority: isJustified ? 45 : 32,
      title: `Absence · ${stu.lastName} ${stu.firstName}`,
      subtitle: `${formatDateFr(item.attendance.date)}${item.group ? ` · ${item.group.code}` : ''} · ${isJustified ? 'Justifiée' : 'À justifier'}`,
      entityId: stu.id,
      studentId: stu.id,
      contactPhone: stu.guardianPhone,
      contactName: stu.guardianName,
      whatsAppMessage: waMsg,
      reminderKind: 'autre',
      groupId: item.group?.id,
      sessionDate: item.attendance.date,
      autoOnly: false,
    });
  }

  // 5. Rappels pré-échéance (ONLY for students who do NOT already have a debt_late task)
  for (const stu of activeStudents) {
    if (studentsWithLateDebt.has(stu.id)) continue;
    const stuInvoices = invoicesByStudent.get(stu.id) || [];
    for (const inv of stuInvoices) {
      if (inv.remainingAmount <= 0 || !isInvoiceApproachingDue(inv, today)) continue;
      const dueDate = inv.generatedDate;
      const daysUntilDue = diffDaysIso(today, dueDate);
      if (daysUntilDue < 0 || daysUntilDue > leadDays) continue;

      const eventKey = `debt_pre:${stu.id}:${inv.id}`;
      if (taskByKey.has(eventKey)) continue;

      const labelDue =
        daysUntilDue === 0
          ? 'Aujourd’hui'
          : daysUntilDue === 1
            ? 'Demain'
            : `Dans ${daysUntilDue} j`;

      const waMsg = `Bonjour ${stu.guardianName || ''}, rappel amical de ${centerName} : la mensualité de ${stu.firstName} (${formatFCFA(inv.remainingAmount)}) arrive à échéance le ${formatDateFr(dueDate)}.`.trim();

      taskByKey.set(eventKey, {
        eventKey,
        kind: 'pre_echeance',
        priority: 40,
        title: `Échéance proche · ${stu.lastName} ${stu.firstName}`,
        subtitle: `${formatFCFA(inv.remainingAmount)} · ${labelDue} (${formatDateFr(dueDate)})`,
        entityId: stu.id,
        studentId: stu.id,
        contactPhone: stu.guardianPhone,
        contactName: stu.guardianName,
        whatsAppMessage: waMsg,
        invoiceIds: [inv.id],
        reminderKind: 'pre_echeance',
        amount: inv.remainingAmount,
        autoOnly: false,
      });
      // At most 1 approaching invoice row per student to prevent repetition
      break;
    }
  }

  // 6. Prospects à rappeler (auto-disappears when converted/abandoned or follow-up date pushed forward)
  for (const pr of prospects) {
    if (pr.convertedStudentId || isAbandonedProspectStage(pr.stage)) continue;
    if (!pr.nextFollowUpDate || pr.nextFollowUpDate > today) continue;

    const eventKey = `prospect:${pr.id}`;
    if (taskByKey.has(eventKey)) continue;

    const name = `${pr.lastName || ''} ${pr.firstName || ''}`.trim() || 'Prospect';
    const waMsg = `Bonjour, suite à votre demande de renseignements auprès de ${centerName} pour ${name}, restez-vous disponible pour un point ?`.trim();

    taskByKey.set(eventKey, {
      eventKey,
      kind: 'prospect_relance',
      priority: 50,
      title: `Prospect · ${name}`,
      subtitle: `Relance prévue le ${formatDateFr(pr.nextFollowUpDate)}`,
      entityId: pr.id,
      contactPhone: pr.phone,
      contactName: name,
      whatsAppMessage: waMsg,
      reminderKind: 'autre',
      autoOnly: false,
    });
  }

  // Resolve statuses from append-only Firestore history
  const activeTasks: SmartTask[] = [];
  const snoozedTasks: SmartTask[] = [];
  const completedTasks: SmartTask[] = [];

  for (const base of taskByKey.values()) {
    const history = historyByEventKey.get(base.eventKey) || [];
    const lastTransition = base.autoOnly ? undefined : latestByEventKey.get(base.eventKey);

    let status: TaskStatus = 'a_faire';
    let postponeUntil: string | undefined;
    let isSnoozedActive = false;
    let isManuallyCompleted = false;

    if (lastTransition) {
      status = lastTransition.status;
      postponeUntil = lastTransition.postponeUntil;

      if (status === 'reportee') {
        if (postponeUntil && postponeUntil > today) {
          isSnoozedActive = true;
        } else {
          // Snooze date reached -> automatically resurfaces in active list
          status = 'a_faire';
          postponeUntil = undefined;
        }
      } else if (status === 'terminee') {
        isManuallyCompleted = true;
      }
    }

    const fullTask: SmartTask = {
      ...base,
      status,
      postponeUntil,
      isSnoozedActive,
      isManuallyCompleted,
      lastTransition,
      history,
    };

    if (isManuallyCompleted) {
      completedTasks.push(fullTask);
    } else if (isSnoozedActive) {
      snoozedTasks.push(fullTask);
    } else {
      activeTasks.push(fullTask);
    }
  }

  // Sort active tasks: urgent first, then "en_cours" right after "a_faire" of equal priority
  activeTasks.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.title.localeCompare(b.title);
  });

  snoozedTasks.sort((a, b) =>
    (a.postponeUntil || '').localeCompare(b.postponeUntil || '') || a.title.localeCompare(b.title)
  );

  completedTasks.sort((a, b) =>
    (b.lastTransition?.dateTimeAbidjan || '').localeCompare(
      a.lastTransition?.dateTimeAbidjan || ''
    )
  );

  return {
    activeTasks,
    snoozedTasks,
    completedTasks,
    historyEntries: allEntries.slice(0, 30),
    counts: {
      active: activeTasks.length,
      snoozed: snoozedTasks.length,
      completed: completedTasks.length,
      autoOnly: activeTasks.filter((t) => t.autoOnly).length,
      urgent: activeTasks.filter((t) => t.priority <= 28).length,
    },
  };
}
