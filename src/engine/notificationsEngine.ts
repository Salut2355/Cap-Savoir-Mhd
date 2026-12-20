import { addDaysToIsoDate, diffDaysIso, formatDateFr, formatFCFA } from './abidjanDate';
import { evaluateStudentDebtStanding, isInvoiceApproachingDue, normalizePreBillingLeadDays } from './billingEngine';
import { runConsistencyChecks } from './consistencyEngine';
import { getEffectivePromiseStatus } from './financeEngine';
import { findRecentAbsences, findUnmarkedSessionsForDate, isAbandonedProspectStage } from './groupEngine';
import type {
  AttendanceRecord,
  CashClosing,
  CenterSettings,
  CourseSession,
  FinancialAdjustment,
  Group,
  GroupScheduleHistory,
  GroupSeat,
  Invoice,
  OfflineOperation,
  Payment,
  PaymentAllocation,
  PaymentPromise,
  Prospect,
  Refund,
  Student,
} from '../types/domain';

export type SmartNotificationPriority = 'urgent' | 'action' | 'info';

export type SmartNotificationKind =
  | 'seance_non_pointee'
  | 'absence_recente'
  | 'echeance_j5'
  | 'echeance_retard'
  | 'promesse_echue'
  | 'relance_prospect'
  | 'sync_hors_ligne'
  | 'coherence';

export interface SmartNotification {
  eventKey: string;
  kind: SmartNotificationKind;
  priority: SmartNotificationPriority;
  title: string;
  description: string;
  targetTab: 'presences' | 'finances' | 'eleves' | 'prospects' | 'groupes' | 'parametres';
  date?: string;
  groupId?: string;
  studentId?: string;
  prospectId?: string;
  financesTab?: 'encaissements' | 'echeances' | 'caisse';
  unpaidFilter?: 'tous' | 'a_signaler' | 'en_retard' | 'suspendus';
  openSyncModal?: boolean;
}

export interface SmartNotificationsSummary {
  items: SmartNotification[];
  totalCount: number;
  urgentCount: number;
}

/**
 * Agrège et déduplique (par eventKey) toutes les alertes opérationnelles du centre.
 */
export function buildSmartNotifications(params: {
  today: string;
  centerSettings?: CenterSettings | null;
  students: ReadonlyArray<Student>;
  groups: ReadonlyArray<Group>;
  groupSeats: ReadonlyArray<GroupSeat>;
  groupScheduleHistory: GroupScheduleHistory[];
  sessions: CourseSession[];
  attendances: ReadonlyArray<AttendanceRecord>;
  invoices: ReadonlyArray<Invoice>;
  payments: ReadonlyArray<Payment>;
  paymentAllocations: ReadonlyArray<PaymentAllocation>;
  refunds: ReadonlyArray<Refund>;
  cashClosings: ReadonlyArray<CashClosing>;
  paymentPromises: ReadonlyArray<PaymentPromise>;
  financialAdjustments: ReadonlyArray<FinancialAdjustment>;
  prospects: ReadonlyArray<Prospect>;
  offlineQueue: ReadonlyArray<OfflineOperation>;
}): SmartNotificationsSummary {
  const {
    today,
    centerSettings,
    students,
    groups,
    groupSeats,
    groupScheduleHistory,
    sessions,
    attendances,
    invoices,
    payments,
    paymentAllocations,
    refunds,
    cashClosings,
    paymentPromises,
    financialAdjustments,
    prospects,
    offlineQueue,
  } = params;

  const map = new Map<string, SmartNotification>();
  const addUnique = (n: SmartNotification) => {
    if (!map.has(n.eventKey)) {
      map.set(n.eventKey, n);
    }
  };

  const leadDays = normalizePreBillingLeadDays(centerSettings?.preBillingLeadDays);
  const lateDays = centerSettings?.lateDays || 5;
  const suspensionDays = centerSettings?.suspensionDays || 15;
  const studentMap = new Map(students.map((s) => [s.id, s]));

  // 1. Séances du jour non pointées
  const unmarked = findUnmarkedSessionsForDate({
    date: today,
    groups,
    groupScheduleHistory,
    sessions,
    attendances,
    students,
  });
  for (const alert of unmarked) {
    addUnique({
      eventKey: `unmarked:${alert.group.id}:${alert.date}`,
      kind: 'seance_non_pointee',
      priority: 'urgent',
      title: `Appel à faire · ${alert.group.code} (${alert.startTime}–${alert.endTime})`,
      description: `${alert.unmarkedCount} / ${alert.totalStudents} élève(s) sans pointage aujourd’hui.`,
      targetTab: 'presences',
      date: alert.date,
      groupId: alert.group.id,
    });
  }

  // 2. Absences récentes (aujourd'hui et J-2)
  const recentAbsences = findRecentAbsences({
    minDate: addDaysToIsoDate(today, -2),
    currentDate: today,
    attendances,
    sessions,
    students,
    groups,
  });
  for (const abs of recentAbsences) {
    const isUnjust = abs.attendance.status === 'absent_non_justifie';
    addUnique({
      eventKey: `absence:${abs.student.id}:${abs.attendance.date}`,
      kind: 'absence_recente',
      priority: isUnjust ? 'urgent' : 'action',
      title: `${isUnjust ? 'Absence non justifiée' : 'Absence justifiée'} · ${abs.student.firstName} ${abs.student.lastName}`,
      description: `${abs.group?.code || 'Groupe'} le ${formatDateFr(abs.attendance.date)} · Tuteur ${abs.student.guardianPhone}`,
      targetTab: 'eleves',
      studentId: abs.student.id,
    });
  }

  // 3. Promesses échues ou du jour
  for (const pr of paymentPromises) {
    const eff = getEffectivePromiseStatus(pr, today);
    if (eff !== 'echue' && !(eff === 'a_venir' && pr.promisedDate === today)) continue;
    const stu = studentMap.get(pr.studentId);
    addUnique({
      eventKey: `promise:${pr.id}`,
      kind: 'promesse_echue',
      priority: eff === 'echue' ? 'urgent' : 'action',
      title: `Promesse ${eff === 'echue' ? 'échue' : 'du jour'} · ${stu ? `${stu.firstName} ${stu.lastName}` : pr.studentId}`,
      description: `${formatFCFA(pr.promisedAmount)} prévu le ${formatDateFr(pr.promisedDate)}${pr.note ? ` · ${pr.note}` : ''}`,
      targetTab: 'finances',
      financesTab: 'echeances',
      unpaidFilter: 'tous',
      studentId: pr.studentId,
    });
  }

  // 4. Échéances J-leadDays et Retards / Suspensions (dédupliqués par élève)
  const invoicesByStu = new Map<string, Invoice[]>();
  for (const inv of invoices) {
    const arr = invoicesByStu.get(inv.studentId);
    if (arr) arr.push(inv);
    else invoicesByStu.set(inv.studentId, [inv]);
  }

  for (const stu of students) {
    if (stu.status === 'archive' || stu.status === 'parti' || stu.status === 'preinscrit') continue;
    const stuInvs = invoicesByStu.get(stu.id) || [];
    const standing = evaluateStudentDebtStanding(stuInvs, today, lateDays, suspensionDays);
    if (standing.totalBalanceDue <= 0) continue;

    if (standing.shouldBeSuspended || standing.isLate) {
      addUnique({
        eventKey: `debt_late:${stu.id}`,
        kind: 'echeance_retard',
        priority: standing.shouldBeSuspended ? 'urgent' : 'action',
        title: `${standing.shouldBeSuspended ? 'Suspension requise' : 'Échéance en retard'} · ${stu.firstName} ${stu.lastName}`,
        description: `Reste dû : ${formatFCFA(standing.totalBalanceDue)} (${standing.unpaidInvoices.length} échéance(s))`,
        targetTab: 'finances',
        financesTab: 'echeances',
        unpaidFilter: standing.shouldBeSuspended ? 'suspendus' : 'en_retard',
        studentId: stu.id,
      });
      continue;
    }

    const approaching = standing.unpaidInvoices.find((i) => isInvoiceApproachingDue(i, today));
    if (approaching) {
      const daysLeft = diffDaysIso(today, approaching.cycleEndDate);
      addUnique({
        eventKey: `debt_j5:${stu.id}`,
        kind: 'echeance_j5',
        priority: 'action',
        title: `Échéance J-${leadDays} · ${stu.firstName} ${stu.lastName}`,
        description: `${formatFCFA(approaching.remainingAmount)} · Fin de cycle dans ${daysLeft} j (${formatDateFr(approaching.cycleEndDate)})`,
        targetTab: 'finances',
        financesTab: 'echeances',
        unpaidFilter: 'a_signaler',
        studentId: stu.id,
      });
    }
  }

  // 5. Prospects à relancer
  for (const pros of prospects) {
    if (pros.stage === 'converti' || isAbandonedProspectStage(pros.stage)) continue;
    if (!pros.nextFollowUpDate || pros.nextFollowUpDate > today) continue;
    addUnique({
      eventKey: `prospect:${pros.id}`,
      kind: 'relance_prospect',
      priority: 'action',
      title: `Prospect à relancer · ${pros.firstName} ${pros.lastName}`,
      description: `${pros.targetLevel} · Prévu le ${formatDateFr(pros.nextFollowUpDate)} (${pros.phone})`,
      targetTab: 'prospects',
      prospectId: pros.id,
    });
  }

  // 6. Synchronisation hors ligne & anomalies critiques de cohérence
  const conflicts = offlineQueue.filter((o) => o.status === 'conflict');
  if (conflicts.length > 0) {
    addUnique({
      eventKey: 'offline:conflicts',
      kind: 'sync_hors_ligne',
      priority: 'urgent',
      title: `${conflicts.length} conflit(s) de synchronisation hors ligne`,
      description: 'Action manuelle requise avant poursuite de la synchronisation.',
      targetTab: 'parametres',
      openSyncModal: true,
    });
  } else if (offlineQueue.length > 0) {
    addUnique({
      eventKey: 'offline:pending',
      kind: 'sync_hors_ligne',
      priority: 'info',
      title: `${offlineQueue.length} opération(s) en attente d’envoi serveur`,
      description: 'Synchronisation automatique dès reconnexion.',
      targetTab: 'parametres',
      openSyncModal: true,
    });
  }

  const consistency = runConsistencyChecks({
    students,
    groups,
    groupSeats,
    invoices,
    payments,
    paymentAllocations,
    refunds,
    cashClosings,
    paymentPromises,
    financialAdjustments,
    offlineQueue,
  });
  for (const anomaly of consistency.anomalies) {
    if (anomaly.category === 'hors_ligne' || anomaly.severity === 'info') continue;
    addUnique({
      eventKey: `consistency:${anomaly.id}`,
      kind: 'coherence',
      priority: anomaly.severity === 'critique' ? 'urgent' : 'action',
      title: anomaly.title,
      description: anomaly.description,
      targetTab: anomaly.targetTab,
    });
  }

  const priorityRank: Record<SmartNotificationPriority, number> = { urgent: 0, action: 1, info: 2 };
  const items = Array.from(map.values()).sort(
    (a, b) => priorityRank[a.priority] - priorityRank[b.priority]
  );

  return {
    items,
    totalCount: items.length,
    urgentCount: items.filter((i) => i.priority === 'urgent').length,
  };
}
