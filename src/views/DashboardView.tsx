import React, { useMemo, useState } from 'react';
import {
  Wallet,
  CalendarCheck,
  CalendarClock,
  ArrowRight,
  MessageCircle,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  AlertTriangle,
  UserX,
  UserPlus,
  Clock,
  Layers,
  History,
  PhoneCall,
  PauseCircle,
  CalendarPlus,
  RotateCcw,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import {
  addDaysToIsoDate,
  formatDateFr,
  formatFCFA,
  getCurrentAbidjanDate,
} from '../engine/abidjanDate';
import { runConsistencyChecks } from '../engine/consistencyEngine';
import {
  computeGlobalTreasuryOverview,
  computeSchoolCycleFinancialSummary,
  computeUnallocatedStudentCreditTotal,
  getShortSchoolCycleLabel,
  listSchoolCycles,
  PAYMENT_METHOD_LABELS,
  resolveTreasuryPeriodForDate,
  type SchoolCycleInstallmentStatus,
} from '../engine/financeEngine';
import {
  computeAttendanceStats,
  findUpcomingGroupCourses,
} from '../engine/groupEngine';
import {
  buildDailyTasks,
  encodeTaskTransitionSummary,
  TASK_STATUS_LABELS,
  type SmartTask,
  type TaskStatus,
} from '../engine/tasksEngine';
import { buildWhatsAppUrl } from '../lib/whatsapp';
import type { WorkspaceTab } from '../components/AppShell';
import { BannerAlert } from '../components/ui/BannerAlert';
import { ModalShell } from '../components/ui/ModalShell';
import { SectionCard } from '../components/ui/SectionCard';

const CYCLE_STATUS_META: Record<
  SchoolCycleInstallmentStatus,
  { label: string; textClass: string }
> = {
  payee: { label: 'Soldée', textClass: 'text-[#0C7516]' },
  en_retard: { label: 'En retard', textClass: 'text-rose-700' },
  partielle: { label: 'Partielle', textClass: 'text-[#B84A00]' },
  exigible: { label: 'Exigible', textClass: 'text-[#063199]' },
  a_venir: { label: 'À venir', textClass: 'text-[#525B76]' },
};

interface DashboardViewProps {
  onNavigate: (tab: WorkspaceTab) => void;
  onOpenPaymentForStudent?: (studentId: string) => void;
  onOpenApproachingSignals?: () => void;
  onOpenPromises?: () => void;
  onOpenAttendanceSession?: (date: string, groupId: string) => void;
  onOpenStudentDossier?: (
    studentId: string,
    dossierTab?: 'infos' | 'finances' | 'presences' | 'chronologie'
  ) => void;
  onOpenConsistencyControl?: () => void;
  onOpenExpensesTab?: () => void;
  onOpenNewStudent?: () => void;
  onOpenUnpaid?: () => void;
  onOpenCycleTracking?: () => void;
}

type TaskPanelTab = 'actives' | 'reportees' | 'historique';

function formatShortDateTime(raw: string): string {
  if (!raw) return '—';
  // Format expected: YYYY-MM-DD HH:mm(:ss) or YYYY-MM-DDTHH:mm
  const normalized = raw.replace('T', ' ');
  const [datePart, timePart] = normalized.split(' ');
  const dateLabel = /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? formatDateFr(datePart) : datePart;
  if (!timePart) return dateLabel;
  return `${dateLabel} à ${timePart.slice(0, 5)}`;
}

function getDefaultTaskNote(task: SmartTask, nextStatus: TaskStatus, postponeUntil?: string): string {
  const baseByKind: Record<SmartTask['kind'], string> = {
    appel_non_fait: 'Appel effectué',
    absence_recente: "Parent prévenu d'une absence",
    retard_paiement: 'Relance retard effectuée',
    pre_echeance: 'Relance pré-échéance effectuée',
    promesse_paiement: 'Suivi promesse effectué',
    prospect_relance: 'Prospect contacté',
  };
  const base = baseByKind[task.kind] || 'Suivi effectué';
  if (nextStatus === 'en_cours') return `${base} — En cours`;
  if (nextStatus === 'terminee') return `${base} — Terminée`;
  if (nextStatus === 'reportee') {
    return `${base} — Reportée${postponeUntil ? ` au ${formatDateFr(postponeUntil)}` : ''}`;
  }
  return `${base} — Réouverte`;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigate,
  onOpenPaymentForStudent,
  onOpenAttendanceSession,
  onOpenStudentDossier,
  onOpenConsistencyControl,
  onOpenNewStudent,
  onOpenUnpaid,
  onOpenCycleTracking,
}) => {
  const {
    user,
    students,
    groups,
    groupSeats,
    groupScheduleHistory,
    sessions,
    attendances,
    invoices,
    payments,
    paymentAllocations,
    paymentPromises,
    financialAdjustments,
    cashClosings,
    refunds,
    expenses,
    otherRevenues,
    studentCredits,
    prospects,
    parentReminders,
    tuitionRates,
    rateHistory,
    studentDiscounts,
    centerSettings,
    offlineQueue,
    isOnline,
    firestoreReady,
    recordParentReminder,
  } = useCapSavoir();

  const [taskTab, setTaskTab] = useState<TaskPanelTab>('actives');
  const [taskBusyKey, setTaskBusyKey] = useState<string | null>(null);
  const [taskFeedback, setTaskFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [snoozingKey, setSnoozingKey] = useState<string | null>(null);
  const [snoozeDateDraft, setSnoozeDateDraft] = useState<string>('');
  const [expandedHistoryKey, setExpandedHistoryKey] = useState<string | null>(null);
  const [groupsExpandedMobile, setGroupsExpandedMobile] = useState<boolean>(false);
  const [cycleInstallmentsOpen, setCycleInstallmentsOpen] = useState<boolean>(false);
  const [cycleInstallmentsFilter, setCycleInstallmentsFilter] = useState<
    'toutes' | SchoolCycleInstallmentStatus
  >('toutes');
  const [expandedModalInstallmentId, setExpandedModalInstallmentId] = useState<string | null>(
    null
  );

  const today = getCurrentAbidjanDate();
  const tomorrow = addDaysToIsoDate(today, 1);

  const cycleProjection = useMemo(
    () => ({
      students,
      tuitionRates,
      rateHistory,
      studentDiscounts,
      preBillingLeadDays: centerSettings?.preBillingLeadDays,
    }),
    [students, tuitionRates, rateHistory, studentDiscounts, centerSettings?.preBillingLeadDays]
  );

  // Cycle actif déterminé automatiquement selon le calendrier officiel Cap Savoir
  const currentCycle = useMemo(() => resolveTreasuryPeriodForDate(today), [today]);
  const availableCycles = useMemo(
    () =>
      listSchoolCycles({
        currentDate: today,
        invoices,
        payments,
        otherRevenues,
        expenses,
        refunds,
        cashClosings,
        matchBy: 'cycleEndDate',
        projection: cycleProjection,
      }),
    [today, invoices, payments, otherRevenues, expenses, refunds, cashClosings, cycleProjection]
  );
  const [selectedCycleKey, setSelectedCycleKey] = useState<string>(currentCycle.key);
  const activeCycle = useMemo(
    () => availableCycles.find((p) => p.key === selectedCycleKey) || currentCycle,
    [availableCycles, selectedCycleKey, currentCycle]
  );
  const activeCycleShortLabel = useMemo(
    () => getShortSchoolCycleLabel(activeCycle),
    [activeCycle]
  );

  const activeStudents = useMemo(
    () =>
      students.filter(
        (s) =>
          s.status === 'inscrit' ||
          s.status === 'actif' ||
          s.status === 'suspendu' ||
          s.status === 'en_pause'
      ),
    [students]
  );

  const activeGroups = useMemo(() => groups.filter((g) => !g.isArchived), [groups]);

  // 1. Grande trésorerie (tous cycles inclus : total entrées − total sorties, sans clôture)
  const grandTreasury = useMemo(
    () =>
      computeGlobalTreasuryOverview({
        allCyclesMode: true,
        startDate: activeCycle.startDate,
        endDate: activeCycle.endDate,
        invoices,
        payments,
        paymentAllocations,
        otherRevenues,
        expenses,
        refunds,
        cashClosings,
        ignoreClosings: true,
      }),
    [
      activeCycle.startDate,
      activeCycle.endDate,
      invoices,
      payments,
      paymentAllocations,
      otherRevenues,
      expenses,
      refunds,
      cashClosings,
    ]
  );

  // 2. Crédits élèves non affectés (déjà encaissés en trésorerie globale, jamais recomptés)
  const unallocatedCredits = useMemo(
    () => computeUnallocatedStudentCreditTotal(studentCredits),
    [studentCredits]
  );

  // 4. Suivi financier du cycle actif : regroupement par date d'échéance (cycleEndDate)
  // avec projection en lecture seule des échéances individuelles non encore émises.
  const activeCycleFinance = useMemo(
    () =>
      computeSchoolCycleFinancialSummary({
        period: activeCycle,
        currentDate: today,
        invoices,
        payments,
        paymentAllocations,
        refunds,
        matchBy: 'cycleEndDate',
        projection: cycleProjection,
      }),
    [activeCycle, today, invoices, payments, paymentAllocations, refunds, cycleProjection]
  );

  const studentById = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);

  const cycleCombinedInstallments = useMemo(() => {
    const emitted = activeCycleFinance.invoiceRows.map((row) => ({
      id: row.invoice.id,
      studentId: row.invoice.studentId,
      invoiceNumber: row.invoice.invoiceNumber,
      cycleStartDate: row.invoice.cycleStartDate,
      cycleEndDate: row.invoice.cycleEndDate,
      triggerDate: row.invoice.generatedDate,
      expected: row.invoice.amountDue,
      settled: row.netSettled,
      remaining: row.remainingDue,
      status: row.effectiveStatus,
      isProjected: false as const,
      hasDiscount: false,
      refunded: row.refundedAllocated,
      payments: row.payments,
    }));
    const projected = activeCycleFinance.projectedRows.map((p) => ({
      id: p.id,
      studentId: p.studentId,
      invoiceNumber: null as string | null,
      cycleStartDate: p.cycleStartDate,
      cycleEndDate: p.cycleEndDate,
      triggerDate: p.triggerDate,
      expected: p.amountDue,
      settled: 0,
      remaining: p.amountDue,
      status: p.effectiveStatus,
      isProjected: true as const,
      hasDiscount: p.hasDiscount,
      refunded: 0,
      payments: [] as typeof activeCycleFinance.invoiceRows[number]['payments'],
    }));
    return [...emitted, ...projected].sort((a, b) => {
      const dateCmp = a.cycleEndDate.localeCompare(b.cycleEndDate);
      if (dateCmp !== 0) return dateCmp;
      const sa = studentById.get(a.studentId);
      const sb = studentById.get(b.studentId);
      const na = sa ? `${sa.lastName} ${sa.firstName}` : a.studentId;
      const nb = sb ? `${sb.lastName} ${sb.firstName}` : b.studentId;
      return na.localeCompare(nb);
    });
  }, [activeCycleFinance.invoiceRows, activeCycleFinance.projectedRows, studentById]);

  const filteredCycleInstallments = useMemo(
    () =>
      cycleInstallmentsFilter === 'toutes'
        ? cycleCombinedInstallments
        : cycleCombinedInstallments.filter((it) => it.status === cycleInstallmentsFilter),
    [cycleCombinedInstallments, cycleInstallmentsFilter]
  );

  // 3. Présences strictement sur les séances du cycle actif
  const activeCycleAttendance = useMemo(() => {
    const cycleSessions = sessions.filter(
      (s) => s.date >= activeCycle.startDate && s.date <= activeCycle.endDate
    );
    const cycleAttendances = attendances.filter(
      (a) => a.date >= activeCycle.startDate && a.date <= activeCycle.endDate
    );
    return computeAttendanceStats(cycleSessions, cycleAttendances);
  }, [sessions, attendances, activeCycle.startDate, activeCycle.endDate]);
  const activeCycleMarkedTotal =
    activeCycleAttendance.presentCount +
    activeCycleAttendance.lateCount +
    activeCycleAttendance.absentJustifiedCount +
    activeCycleAttendance.absentUnjustifiedCount;

  // 4. Contrôle d'intégrité (affiché UNIQUEMENT si anomalie détectée)
  const consistency = useMemo(
    () =>
      runConsistencyChecks({
        students,
        groups,
        groupSeats,
        invoices,
        payments,
        paymentAllocations,
        refunds,
        expenses,
        otherRevenues,
        cashClosings,
        paymentPromises,
        financialAdjustments,
        offlineQueue,
      }),
    [
      students,
      groups,
      groupSeats,
      invoices,
      payments,
      paymentAllocations,
      refunds,
      expenses,
      otherRevenues,
      cashClosings,
      paymentPromises,
      financialAdjustments,
      offlineQueue,
    ]
  );
  const anomaliesCount = consistency.criticalCount + consistency.warningCount;

  // 5. Tâches intelligentes du jour (validation auto + suivi manuel persisté dans Firestore / file hors-ligne)
  const dailyTasks = useMemo(
    () =>
      buildDailyTasks({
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
        lateDays: centerSettings?.lateDays || 5,
        suspensionDays: centerSettings?.suspensionDays || 15,
        preBillingLeadDays: centerSettings?.preBillingLeadDays,
        centerName: centerSettings?.centerName || 'CAP SAVOIR',
      }),
    [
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
      centerSettings?.lateDays,
      centerSettings?.suspensionDays,
      centerSettings?.preBillingLeadDays,
      centerSettings?.centerName,
    ]
  );

  // 6. Prochains cours (aujourd'hui & demain)
  const upcomingCourses = useMemo(
    () =>
      findUpcomingGroupCourses({
        startDate: today,
        endDate: tomorrow,
        groups,
        groupScheduleHistory,
        sessions,
      }),
    [today, tomorrow, groups, groupScheduleHistory, sessions]
  );

  const groupStudentCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of activeStudents) {
      if (s.groupId) {
        map.set(s.groupId, (map.get(s.groupId) || 0) + 1);
      }
    }
    return map;
  }, [activeStudents]);

  const userDisplayName = user?.displayName || user?.email?.split('@')[0] || 'Utilisateur';

  const handleTaskStatusChange = async (
    task: SmartTask,
    nextStatus: TaskStatus,
    postponeUntil?: string
  ) => {
    if (task.autoOnly) return;
    if (nextStatus === 'reportee' && (!postponeUntil || postponeUntil <= today)) {
      setTaskFeedback({
        type: 'error',
        text: 'Choisissez une date de report postérieure à aujourd’hui.',
      });
      return;
    }

    setTaskBusyKey(task.eventKey);
    setTaskFeedback(null);
    try {
      const label = getDefaultTaskNote(task, nextStatus, postponeUntil);
      const summary = encodeTaskTransitionSummary({
        eventKey: task.eventKey,
        status: nextStatus,
        postponeUntil,
        label,
      });

      await recordParentReminder({
        studentId: task.entityId,
        invoiceIds: task.invoiceIds,
        channel: 'en_personne',
        kind: task.reminderKind,
        summary,
      });

      setSnoozingKey(null);
      setTaskFeedback({
        type: 'success',
        text: isOnline
          ? `Tâche marquée « ${TASK_STATUS_LABELS[nextStatus]} ».`
          : `Enregistré hors-ligne (« ${TASK_STATUS_LABELS[nextStatus]} »), synchro automatique au retour réseau.`,
      });
    } catch (err) {
      setTaskFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Impossible de mettre à jour la tâche.',
      });
    } finally {
      setTaskBusyKey(null);
    }
  };

  const openSnoozePicker = (task: SmartTask) => {
    if (snoozingKey === task.eventKey) {
      setSnoozingKey(null);
      return;
    }
    setSnoozeDateDraft(addDaysToIsoDate(today, 3));
    setSnoozingKey(task.eventKey);
  };

  const renderTaskIcon = (kind: SmartTask['kind']) => {
    switch (kind) {
      case 'appel_non_fait':
        return (
          <span className="w-9 h-9 rounded-xl bg-[#FFF3E6] text-[#B84A00] inline-flex items-center justify-center shrink-0">
            <CalendarCheck className="w-4 h-4" />
          </span>
        );
      case 'retard_paiement':
        return (
          <span className="w-9 h-9 rounded-xl bg-[#FDECEC] text-[#A8201A] inline-flex items-center justify-center shrink-0">
            <AlertTriangle className="w-4 h-4" />
          </span>
        );
      case 'promesse_paiement':
        return (
          <span className="w-9 h-9 rounded-xl bg-[#FFF3E6] text-[#8A3700] inline-flex items-center justify-center shrink-0">
            <CalendarClock className="w-4 h-4" />
          </span>
        );
      case 'absence_recente':
        return (
          <span className="w-9 h-9 rounded-xl bg-[#FFF8EB] text-[#8A5A00] inline-flex items-center justify-center shrink-0">
            <UserX className="w-4 h-4" />
          </span>
        );
      case 'pre_echeance':
        return (
          <span className="w-9 h-9 rounded-xl bg-[#F0F4FD] text-[#063199] inline-flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4" />
          </span>
        );
      case 'prospect_relance':
      default:
        return (
          <span className="w-9 h-9 rounded-xl bg-[#F0F4FD] text-[#063199] inline-flex items-center justify-center shrink-0">
            <PhoneCall className="w-4 h-4" />
          </span>
        );
    }
  };

  const renderTaskRow = (task: SmartTask, mode: 'active' | 'snoozed' | 'completed') => {
    const isBusy = taskBusyKey === task.eventKey;
    const isSnoozing = snoozingKey === task.eventKey;
    const isHistoryOpen = expandedHistoryKey === task.eventKey;
    const waHref =
      task.contactPhone && task.whatsAppMessage
        ? buildWhatsAppUrl(task.contactPhone, task.whatsAppMessage)
        : null;

    return (
      <div
        key={task.eventKey}
        className="px-4 py-3.5 space-y-2.5 border-b border-[#DFE0E1]/70 last:border-b-0"
      >
        {/* Top line: icon + title + primary business action */}
        <div className="flex flex-col min-[420px]:flex-row min-[420px]:items-start justify-between gap-2.5">
          <div className="flex items-start gap-3 min-w-0">
            {renderTaskIcon(task.kind)}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-sm font-bold text-[#202A55] leading-snug break-words">
                  {task.title}
                </p>
                {task.autoOnly && (
                  <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[#FFF3E6] text-[#8A3700]">
                    Auto
                  </span>
                )}
                {mode === 'active' && task.status === 'en_cours' && (
                  <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[#F0F4FD] text-[#063199]">
                    En cours
                  </span>
                )}
                {mode === 'snoozed' && task.postponeUntil && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#F5F6F9] text-[#525B76] tabular-nums">
                    Jusqu’au {formatDateFr(task.postponeUntil)}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#525B76] tabular-nums mt-0.5 leading-snug">
                {task.subtitle}
              </p>
              {task.detailLine && (
                <p className="text-[11px] font-semibold text-[#8A3700] tabular-nums mt-0.5">
                  {task.detailLine}
                </p>
              )}
              {task.lastTransition && (
                <p className="text-[11px] text-[#525B76] tabular-nums mt-1">
                  {TASK_STATUS_LABELS[task.lastTransition.status]} ·{' '}
                  {formatShortDateTime(task.lastTransition.dateTimeAbidjan)} ·{' '}
                  {task.lastTransition.author.split('@')[0]}
                  {task.lastTransition.pendingServer ? ' · En attente de synchro' : ''}
                </p>
              )}
            </div>
          </div>

          {/* Primary business action (opening never marks the task done) */}
          <div className="flex items-center gap-1.5 shrink-0 pl-12 min-[420px]:pl-0">
            {waHref && mode !== 'completed' && (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Contacter ${task.contactName || 'le parent'} sur WhatsApp`}
                title="Ouvrir WhatsApp (ne clôture pas la tâche automatiquement)"
                className="w-10 h-10 sm:w-9 sm:h-9 rounded-lg border border-[#129D20]/30 bg-[#EEF9EF] text-[#0C7A17] inline-flex items-center justify-center hover:bg-[#DCF3DF] transition-colors shrink-0"
              >
                <MessageCircle className="w-4 h-4" />
              </a>
            )}
            {task.kind === 'appel_non_fait' && task.groupId && task.sessionDate && onOpenAttendanceSession && (
              <button
                type="button"
                onClick={() => onOpenAttendanceSession(task.sessionDate!, task.groupId!)}
                className="cs-btn-primary min-h-[40px] sm:min-h-[36px] px-3 text-xs shrink-0"
              >
                Faire l’appel
              </button>
            )}
            {(task.kind === 'retard_paiement' ||
              task.kind === 'pre_echeance' ||
              task.kind === 'promesse_paiement') &&
              task.studentId &&
              onOpenPaymentForStudent &&
              mode !== 'completed' && (
                <button
                  type="button"
                  onClick={() => onOpenPaymentForStudent(task.studentId!)}
                  className="cs-btn-primary min-h-[40px] sm:min-h-[36px] px-3 text-xs shrink-0"
                >
                  Encaisser
                </button>
              )}
            {task.kind === 'absence_recente' &&
              task.studentId &&
              onOpenStudentDossier &&
              mode !== 'completed' && (
                <button
                  type="button"
                  onClick={() => onOpenStudentDossier(task.studentId!, 'presences')}
                  className="cs-btn-secondary min-h-[40px] sm:min-h-[36px] px-3 text-xs shrink-0"
                >
                  Fiche
                </button>
              )}
            {task.kind === 'prospect_relance' && mode !== 'completed' && (
              <button
                type="button"
                onClick={() => onNavigate('prospects')}
                className="cs-btn-secondary min-h-[40px] sm:min-h-[36px] px-3 text-xs shrink-0"
              >
                Ouvrir
              </button>
            )}
          </div>
        </div>

        {/* Manual status controls (excluded for auto-only tasks like unmarked sessions) */}
        {!task.autoOnly && (
          <div className="flex flex-wrap items-center gap-1.5 pl-0 sm:pl-12">
            {mode !== 'completed' && (
              <>
                {task.status !== 'en_cours' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleTaskStatusChange(task, 'en_cours')}
                    className="inline-flex items-center gap-1 min-h-[36px] sm:min-h-[32px] px-2.5 rounded-lg border border-[#DFE0E1] bg-white text-[11px] font-semibold text-[#202A55] hover:bg-[#F5F6F9] disabled:opacity-50 cursor-pointer"
                  >
                    <PauseCircle className="w-3.5 h-3.5 text-[#063199]" />
                    En cours
                  </button>
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleTaskStatusChange(task, 'terminee')}
                  className="inline-flex items-center gap-1 min-h-[36px] sm:min-h-[32px] px-2.5 rounded-lg border border-[#129D20]/30 bg-[#EEF9EF] text-[11px] font-semibold text-[#0C7A17] hover:bg-[#DCF3DF] disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Terminée
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => openSnoozePicker(task)}
                  className="inline-flex items-center gap-1 min-h-[36px] sm:min-h-[32px] px-2.5 rounded-lg border border-[#DFE0E1] bg-white text-[11px] font-semibold text-[#525B76] hover:bg-[#F5F6F9] disabled:opacity-50 cursor-pointer"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  Reporter
                </button>
              </>
            )}
            {(mode === 'completed' || mode === 'snoozed') && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => handleTaskStatusChange(task, 'a_faire')}
                className="inline-flex items-center gap-1 min-h-[36px] sm:min-h-[32px] px-2.5 rounded-lg border border-[#DFE0E1] bg-white text-[11px] font-semibold text-[#202A55] hover:bg-[#F5F6F9] disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#063199]" />
                Réouvrir
              </button>
            )}
            {task.history.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setExpandedHistoryKey(isHistoryOpen ? null : task.eventKey)
                }
                className="inline-flex items-center gap-1 min-h-[36px] sm:min-h-[32px] px-2 rounded-lg text-[11px] font-semibold text-[#525B76] hover:text-[#202A55] cursor-pointer"
              >
                <History className="w-3.5 h-3.5" />
                {task.history.length} trace{task.history.length > 1 ? 's' : ''}
              </button>
            )}
          </div>
        )}

        {/* Inline Snooze date selector */}
        {isSnoozing && (
          <div className="ml-0 sm:ml-12 p-3 rounded-xl border border-[#DFE0E1] bg-[#F5F6F9] flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-[#202A55]">Reporter jusqu’au :</span>
            <input
              type="date"
              min={addDaysToIsoDate(today, 1)}
              value={snoozeDateDraft}
              onChange={(e) => setSnoozeDateDraft(e.target.value)}
              className="min-h-[40px] sm:min-h-[32px] text-xs rounded-lg border border-[#DFE0E1] bg-white px-2.5 py-1.5 text-[#202A55] tabular-nums"
            />
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleTaskStatusChange(task, 'reportee', snoozeDateDraft)}
              className="cs-btn-primary min-h-[40px] sm:min-h-[32px] px-3 text-xs"
            >
              Valider
            </button>
            <button
              type="button"
              onClick={() => setSnoozingKey(null)}
              className="min-h-[40px] sm:min-h-[32px] px-2.5 text-xs font-semibold text-[#525B76] hover:text-[#202A55] cursor-pointer"
            >
              Annuler
            </button>
          </div>
        )}

        {/* Per-task chronological history */}
        {isHistoryOpen && task.history.length > 0 && (
          <div className="ml-0 sm:ml-12 rounded-xl border border-[#DFE0E1]/80 bg-[#F5F6F9]/70 px-3 py-2 space-y-1.5">
            {task.history.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[11px]"
              >
                <span className="font-semibold text-[#202A55]">
                  {entry.note}
                </span>
                <span className="text-[#525B76] tabular-nums">
                  {formatShortDateTime(entry.dateTimeAbidjan)} · {entry.author}
                  {entry.pendingServer ? ' · hors-ligne' : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const emittedRemainingAmount = activeCycleFinance.invoiceRows.reduce(
    (acc, row) => acc + row.remainingDue,
    0
  );
  const lateRemainingAmount = activeCycleFinance.invoiceRows
    .filter((row) => row.isLate)
    .reduce((acc, row) => acc + row.remainingDue, 0);
  const cycleTotalAmount = activeCycleFinance.totalExpected;
  const cycleCoherenceDelta =
    cycleTotalAmount -
    (activeCycleFinance.netSettled +
      emittedRemainingAmount +
      activeCycleFinance.projectedExpected);
  const cycleLateSubsetOk = lateRemainingAmount <= emittedRemainingAmount;
  const settledBarPct =
    cycleTotalAmount > 0
      ? Math.min(100, (activeCycleFinance.netSettled / cycleTotalAmount) * 100)
      : 0;
  const emittedDueBarPct =
    cycleTotalAmount > 0
      ? Math.min(100 - settledBarPct, (emittedRemainingAmount / cycleTotalAmount) * 100)
      : 0;
  const projectedBarPct =
    cycleTotalAmount > 0
      ? Math.min(
          Math.max(0, 100 - settledBarPct - emittedDueBarPct),
          (activeCycleFinance.projectedExpected / cycleTotalAmount) * 100
        )
      : 0;
  const emittedUnpaidCount =
    activeCycleFinance.lateInvoicesCount +
    activeCycleFinance.partialCount +
    activeCycleFinance.dueNowCount;
  const activeCycleStatusLabel =
    activeCycle.key === currentCycle.key
      ? 'En cours'
      : activeCycle.endDate < today
        ? 'Passé'
        : 'À venir';

  return (
    <div className="space-y-4">
      {/* 1. En-tête minimaliste — zéro compteur répété */}
      <header className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
        <div className="min-w-0">
          <h2 className="text-[20px] sm:text-[22px] font-extrabold tracking-tight text-[#202A55] leading-tight truncate">
            Bonjour, {userDisplayName}
          </h2>
          <p className="text-xs text-[#525B76] mt-0.5 tabular-nums">
            {formatDateFr(today)}
            {!isOnline ? ' · Hors ligne' : ''}
          </p>
        </div>

        <div className="hidden lg:flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => (onOpenNewStudent ? onOpenNewStudent() : onNavigate('eleves'))}
            className="cs-btn-secondary min-h-[40px] px-4 text-xs"
          >
            <UserPlus className="w-4 h-4" />
            Nouvel élève
          </button>
          <button
            type="button"
            onClick={() => onNavigate('finances')}
            className="cs-btn-cta min-h-[40px] px-4 text-xs"
          >
            <Wallet className="w-4 h-4" />
            Encaisser
          </button>
        </div>
      </header>

      {!firestoreReady && (
        <BannerAlert tone="info">
          Synchronisation initiale en cours…
        </BannerAlert>
      )}

      {!isOnline && (
        <BannerAlert tone="warning">
          Mode hors ligne : données locales affichées.
        </BannerAlert>
      )}

      {/* 2. Ligne principale : Suivi du cycle (7 col. BLEU NUIT = point focal unique) + Trésorerie globale (5 col. blanc compact) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* POINT FOCAL UNIQUE : Suivi du cycle */}
        <section className="lg:col-span-7 rounded-2xl bg-[#202A55] text-white overflow-hidden flex flex-col justify-between shadow-[0_4px_14px_rgba(32,42,85,0.16)]">
          <div className="px-5 pt-5 pb-4 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white leading-tight">
                  Suivi du cycle · {activeCycleShortLabel}
                </h3>
                <p className="text-xs text-white/75 mt-0.5 tabular-nums">
                  {formatDateFr(activeCycle.startDate)} → {formatDateFr(activeCycle.endDate)}
                  <span aria-hidden="true"> · </span>
                  {activeCycleStatusLabel}
                </p>
              </div>
              <select
                aria-label="Sélectionner le cycle de suivi"
                value={activeCycle.key}
                onChange={(e) => {
                  setSelectedCycleKey(e.target.value);
                  setExpandedModalInstallmentId(null);
                }}
                className="min-h-[44px] max-w-full rounded-xl border border-white/25 bg-white/10 px-3 text-xs font-semibold text-white cursor-pointer focus:outline-none focus:ring-2 focus:ring-white/50"
              >
                {availableCycles.map((p) => {
                  const statusLabel =
                    p.key === currentCycle.key
                      ? 'En cours'
                      : p.endDate < today
                        ? 'Passé'
                        : 'À venir';
                  return (
                    <option key={p.key} value={p.key} className="text-[#202A55] bg-white">
                      {getShortSchoolCycleLabel(p)} ({formatDateFr(p.startDate)} → {formatDateFr(p.endDate)}) · {statusLabel}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* 1. MONTANT RÉGLÉ : grand chiffre principal */}
            <div>
              <p className="text-xs font-semibold text-white/75">Montant réglé</p>
              <p className="text-[32px] sm:text-[38px] font-extrabold tracking-tight text-[#6EE7B7] tabular-nums leading-[1.06] mt-0.5 break-words">
                {formatFCFA(activeCycleFinance.netSettled)}
              </p>
              <p className="text-xs text-white/75 mt-1 tabular-nums">
                {activeCycleFinance.settlementRatePercent === null
                  ? 'Aucune échéance sur ce cycle'
                  : `${activeCycleFinance.settlementRatePercent} % recouvré sur ${formatFCFA(activeCycleFinance.totalExpected)}`}
                {activeCycleFinance.advanceSettledAmount > 0
                  ? ` · dont ${formatFCFA(activeCycleFinance.advanceSettledAmount)} anticipé(s)`
                  : ''}
              </p>
            </div>

            {/* Barre segmentée 3 états : Réglé + Émis restant dû + À venir = Total attendu */}
            <div
              className="h-4 w-full rounded-full bg-white/15 overflow-hidden flex text-[11px] font-bold tabular-nums"
              role="img"
              aria-label={`Répartition du cycle : ${formatFCFA(activeCycleFinance.netSettled)} réglés, ${formatFCFA(emittedRemainingAmount)} émis restant dû, ${formatFCFA(activeCycleFinance.projectedExpected)} à venir`}
            >
              {settledBarPct > 0 && (
                <div
                  className="h-full bg-[#34D399] text-[#052E16] flex items-center justify-center transition-all duration-200 overflow-hidden"
                  style={{ width: `${settledBarPct}%` }}
                >
                  {settledBarPct >= 18 ? `${Math.round(settledBarPct)}%` : ''}
                </div>
              )}
              {emittedDueBarPct > 0 && (
                <div
                  className="h-full bg-[#F59E0B] text-[#202A55] flex items-center justify-center transition-all duration-200 overflow-hidden"
                  style={{ width: `${emittedDueBarPct}%` }}
                >
                  {emittedDueBarPct >= 18 ? `${Math.round(emittedDueBarPct)}%` : ''}
                </div>
              )}
              {projectedBarPct > 0 && (
                <div
                  className="h-full bg-[#93C5FD] text-[#172554] flex items-center justify-center transition-all duration-200 overflow-hidden"
                  style={{ width: `${projectedBarPct}%` }}
                >
                  {projectedBarPct >= 18 ? `${Math.round(projectedBarPct)}%` : ''}
                </div>
              )}
            </div>

            {/* 2. Total attendu & 3. Reste à payer */}
            <div className="grid grid-cols-2 divide-x divide-white/15 border-t border-white/12 pt-3">
              <div className="pr-3 min-w-0">
                <p className="text-[11px] text-white/75">Total attendu</p>
                <p className="text-base sm:text-lg font-extrabold text-white tabular-nums mt-0.5 break-words">
                  {formatFCFA(activeCycleFinance.totalExpected)}
                </p>
                <p className="text-[11px] text-white/70 tabular-nums mt-0.5 leading-snug">
                  {activeCycleFinance.totalInstallmentsCount} échéance{activeCycleFinance.totalInstallmentsCount > 1 ? 's' : ''} · {activeCycleFinance.emittedInvoicesCount} émise{activeCycleFinance.emittedInvoicesCount > 1 ? 's' : ''} · {activeCycleFinance.projectedInvoicesCount} à venir
                </p>
              </div>
              <div className="pl-3 min-w-0">
                <p className="text-[11px] text-white/75">Reste à payer</p>
                <p className="text-base sm:text-lg font-extrabold text-[#FCD34D] tabular-nums mt-0.5 break-words">
                  {formatFCFA(activeCycleFinance.remainingDue)}
                </p>
                <p className="text-[11px] text-white/70 tabular-nums mt-0.5 leading-snug">
                  Attendu − réglé et affecté
                </p>
              </div>
            </div>

            {/* 4. Émis restant dû | 5. À venir | 6. Impayés en retard (sous-ensemble d'émis restant dû) */}
            <div className="grid grid-cols-3 divide-x divide-white/12 border-t border-white/12 pt-3">
              <div className="pr-2 sm:pr-3 min-w-0">
                <p className="text-[11px] text-white/75">Émis restant dû</p>
                <p className="text-sm sm:text-base font-extrabold text-[#FCD34D] tabular-nums mt-0.5 break-words">
                  {formatFCFA(emittedRemainingAmount)}
                </p>
                <p className="text-[11px] text-white/65 tabular-nums mt-0.5">
                  {emittedUnpaidCount} émise{emittedUnpaidCount > 1 ? 's' : ''}
                </p>
              </div>

              <div className="px-2 sm:px-3 min-w-0">
                <p className="text-[11px] text-white/75">À venir</p>
                <p className="text-sm sm:text-base font-extrabold text-[#BFDBFE] tabular-nums mt-0.5 break-words">
                  {formatFCFA(activeCycleFinance.projectedExpected)}
                </p>
                <p className="text-[11px] text-white/65 tabular-nums mt-0.5">
                  {activeCycleFinance.projectedInvoicesCount} non émise{activeCycleFinance.projectedInvoicesCount > 1 ? 's' : ''}
                </p>
              </div>

              <div className="pl-2 sm:pl-3 min-w-0">
                <p className="text-[11px] text-white/75">En retard</p>
                <p className="text-sm sm:text-base font-extrabold text-[#FCA5A5] tabular-nums mt-0.5 break-words">
                  {formatFCFA(lateRemainingAmount)}
                </p>
                <p className="text-[11px] text-white/65 tabular-nums mt-0.5">
                  {activeCycleFinance.lateInvoicesCount} · inclus émis dû
                </p>
              </div>
            </div>

            {(cycleCoherenceDelta !== 0 || !cycleLateSubsetOk) && (
              <p className="text-xs font-semibold text-[#FCA5A5] border-t border-white/15 pt-2.5 tabular-nums">
                Écart de cohérence détecté : attendu {formatFCFA(cycleTotalAmount)} vs somme (réglé + émis dû + à venir) = {formatFCFA(activeCycleFinance.netSettled + emittedRemainingAmount + activeCycleFinance.projectedExpected)}. Vérifier dans Finances → Contrôle de cohérence.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setCycleInstallmentsFilter('toutes');
              setCycleInstallmentsOpen(true);
            }}
            className="w-full min-h-[46px] px-5 border-t border-white/12 bg-white/[0.04] hover:bg-white/[0.09] transition-colors flex items-center justify-center gap-1.5 text-xs font-semibold text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60"
          >
            Voir les {activeCycleFinance.totalInstallmentsCount} échéance{activeCycleFinance.totalInstallmentsCount > 1 ? 's' : ''}
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </section>

        {/* Actions rapides mobile — directement sous le Cycle bleu nuit (zone du pouce) */}
        <section
          aria-label="Actions rapides"
          className="grid grid-cols-4 gap-2 lg:hidden"
        >
          <button
            type="button"
            onClick={() => onNavigate('finances')}
            className="min-h-[68px] px-1.5 py-2.5 rounded-2xl bg-[#F47214] text-[#202A55] flex flex-col items-center justify-center gap-1.5 font-bold text-[11px] leading-none shadow-xs active:scale-[0.98] transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#202A55]"
          >
            <Wallet className="w-[18px] h-[18px] shrink-0" />
            <span className="truncate max-w-full">Encaisser</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('presences')}
            aria-label="Faire l’appel"
            className="min-h-[68px] px-1.5 py-2.5 rounded-2xl bg-white border border-[#DFE0E1] text-[#202A55] flex flex-col items-center justify-center gap-1.5 font-semibold text-[11px] leading-none hover:bg-[#F5F6F9] active:scale-[0.98] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#063199]"
          >
            <CalendarCheck className="w-[18px] h-[18px] text-[#0C7A17] shrink-0" />
            <span className="truncate max-w-full">Appel</span>
          </button>

          <button
            type="button"
            onClick={() => (onOpenNewStudent ? onOpenNewStudent() : onNavigate('eleves'))}
            aria-label="Ajouter un élève"
            className="min-h-[68px] px-1.5 py-2.5 rounded-2xl bg-white border border-[#DFE0E1] text-[#202A55] flex flex-col items-center justify-center gap-1.5 font-semibold text-[11px] leading-none hover:bg-[#F5F6F9] active:scale-[0.98] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#063199]"
          >
            <UserPlus className="w-[18px] h-[18px] text-[#063199] shrink-0" />
            <span className="truncate max-w-full">Élève</span>
          </button>

          <button
            type="button"
            onClick={() => (onOpenUnpaid ? onOpenUnpaid() : onNavigate('finances'))}
            aria-label="Consulter les impayés"
            className="min-h-[68px] px-1.5 py-2.5 rounded-2xl bg-white border border-[#DFE0E1] text-[#202A55] flex flex-col items-center justify-center gap-1.5 font-semibold text-[11px] leading-none hover:bg-[#F5F6F9] active:scale-[0.98] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#063199]"
          >
            <AlertTriangle className="w-[18px] h-[18px] text-[#A8201A] shrink-0" />
            <span className="truncate max-w-full">Impayés</span>
          </button>
        </section>

        {/* CARTE SECONDAIRE BLANCHE : Trésorerie globale (caisse réelle, tous cycles) */}
        <section className="lg:col-span-5 cs-panel px-5 py-4 lg:py-5 flex flex-col justify-between gap-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#202A55]">
                Trésorerie globale
              </h3>
              <p className="text-xs text-[#525B76] mt-0.5">
                Caisse réelle · dates effectives des mouvements
                {grandTreasury.initialBalance !== 0
                  ? ` · initial ${formatFCFA(grandTreasury.initialBalance)}`
                  : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('finances')}
              className="min-h-[44px] px-1 text-xs font-semibold text-[#063199] hover:text-[#202A55] inline-flex items-center gap-0.5 shrink-0 cursor-pointer whitespace-nowrap"
            >
              Ouvrir
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <p className="text-xs font-semibold text-[#525B76]">Solde disponible</p>
              <p className="text-[28px] sm:text-[32px] font-extrabold tracking-tight text-[#202A55] tabular-nums leading-tight mt-0.5 break-words">
                {formatFCFA(grandTreasury.availableBalance)}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-[#DFE0E1]/80">
              <div className="min-w-0">
                <p className="text-[11px] text-[#525B76]">Argent réellement entré</p>
                <p className="text-base font-extrabold text-[#0C7A17] tabular-nums mt-0.5 break-words">
                  +{formatFCFA(grandTreasury.totalInflows)}
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[#525B76]">Argent réellement sorti</p>
                <p className="text-base font-extrabold text-[#A8201A] tabular-nums mt-0.5 break-words">
                  −{formatFCFA(grandTreasury.totalOutflows)}
                </p>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-[#525B76] tabular-nums pt-2 border-t border-[#DFE0E1]/60">
            Crédits élèves non affectés : <strong className="text-[#202A55]">{formatFCFA(unallocatedCredits)}</strong>
            {' '}· information complémentaire (déjà inclus, non recomptés)
          </p>

          {/* Raccourcis texte discrets sur bureau uniquement */}
          <div className="hidden lg:flex items-center gap-3 pt-2 border-t border-[#DFE0E1]/60 text-xs font-semibold">
            <button
              type="button"
              onClick={() => onNavigate('presences')}
              className="text-[#202A55] hover:text-[#063199] cursor-pointer transition-colors"
            >
              Faire l’appel
            </button>
            <span className="text-[#DFE0E1]" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => (onOpenUnpaid ? onOpenUnpaid() : onNavigate('finances'))}
              className="text-[#A8201A] hover:text-[#202A55] cursor-pointer transition-colors"
            >
              Impayés
            </button>
          </div>
        </section>
      </div>

      {/* Bannière d'alerte : affichée UNIQUEMENT si une intervention est requise */}
      {anomaliesCount > 0 && (
        <BannerAlert
          tone={consistency.criticalCount > 0 ? 'danger' : 'warning'}
          action={
            onOpenConsistencyControl && (
              <button
                type="button"
                onClick={onOpenConsistencyControl}
                className="cs-btn-secondary min-h-[44px] sm:min-h-[36px] px-3 text-xs shrink-0"
              >
                Vérifier
              </button>
            )
          }
        >
          <p className="font-bold">
            {anomaliesCount} point{anomaliesCount > 1 ? 's' : ''} de cohérence à vérifier
          </p>
          <p className="text-xs opacity-90">
            Une vérification est recommandée dans le module Contrôle.
          </p>
        </BannerAlert>
      )}

      {/* Main content grid: 5. À faire aujourd'hui | 6. Prochains cours & 7. Groupes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* 5. À faire aujourd’hui (système intelligent dédupliqué & persisté) */}
        <SectionCard
          className="lg:col-span-7"
          title="À faire aujourd’hui"
          subtitle={
            dailyTasks.counts.active > 0
              ? `${dailyTasks.counts.active} tâche${dailyTasks.counts.active > 1 ? 's' : ''} active${dailyTasks.counts.active > 1 ? 's' : ''}${dailyTasks.counts.autoOnly > 0 ? ` · ${dailyTasks.counts.autoOnly} appel(s) à faire` : ''}`
              : 'Aucune tâche urgente en attente'
          }
          icon={<CheckCircle2 className="w-4 h-4" />}
          noPadding
          action={
            <div className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-lg border border-[#DFE0E1] bg-[#F5F6F9] p-0.5 text-[11px] font-bold">
              {(
                [
                  { id: 'actives', label: `Actives (${dailyTasks.counts.active})` },
                  { id: 'reportees', label: `Reportées (${dailyTasks.counts.snoozed})` },
                  { id: 'historique', label: `Historique (${dailyTasks.counts.completed})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTaskTab(t.id)}
                  className={`min-h-[38px] sm:min-h-[30px] px-2.5 py-1 rounded-md transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                    taskTab === t.id
                      ? 'bg-white text-[#202A55] shadow-xs'
                      : 'text-[#525B76] hover:text-[#202A55]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          }
        >
          {taskFeedback && (
            <div className="px-4 pt-3">
              <BannerAlert
                tone={taskFeedback.type === 'success' ? 'success' : 'danger'}
                onClose={() => setTaskFeedback(null)}
              >
                <span className="font-semibold">{taskFeedback.text}</span>
              </BannerAlert>
            </div>
          )}

          {taskTab === 'actives' && (
            dailyTasks.activeTasks.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <CheckCircle2 className="w-7 h-7 text-[#129D20] mx-auto mb-2" />
                <p className="text-sm font-bold text-[#202A55]">
                  Tout est à jour pour aujourd’hui
                </p>
                <p className="text-xs text-[#525B76] mt-1">
                  Les tâches réglées par paiement ou appel disparaissent automatiquement.
                </p>
              </div>
            ) : (
              <div>
                {dailyTasks.activeTasks.map((task) => renderTaskRow(task, 'active'))}
              </div>
            )
          )}

          {taskTab === 'reportees' && (
            dailyTasks.snoozedTasks.length === 0 ? (
              <p className="px-5 py-6 text-sm text-[#525B76] text-center">
                Aucune tâche reportée.
              </p>
            ) : (
              <div>
                {dailyTasks.snoozedTasks.map((task) => renderTaskRow(task, 'snoozed'))}
              </div>
            )
          )}

          {taskTab === 'historique' && (
            dailyTasks.completedTasks.length === 0 && dailyTasks.historyEntries.length === 0 ? (
              <p className="px-5 py-6 text-sm text-[#525B76] text-center">
                Aucun suivi enregistré pour le moment.
              </p>
            ) : (
              <div>
                {dailyTasks.completedTasks.map((task) => renderTaskRow(task, 'completed'))}
                {dailyTasks.historyEntries.length > 0 && (
                  <div className="px-4 py-3 bg-[#F5F6F9]/55 border-t border-[#DFE0E1]/70">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-[#525B76] mb-2">
                      Journal récent des actions manuelles
                    </p>
                    <div className="space-y-1.5">
                      {dailyTasks.historyEntries.slice(0, 12).map((entry) => (
                        <div
                          key={entry.id}
                          className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs"
                        >
                          <span className="font-semibold text-[#202A55] break-words">
                            {entry.note}
                          </span>
                          <span className="text-[11px] text-[#525B76] tabular-nums shrink-0">
                            {formatShortDateTime(entry.dateTimeAbidjan)} ·{' '}
                            {entry.author.split('@')[0]}
                            {entry.pendingServer ? ' · hors-ligne' : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          )}
        </SectionCard>

        {/* Right column: 6. Prochains cours & 7. Résumé compact des groupes */}
        <div className="lg:col-span-5 space-y-4">
          {/* 6. Prochains cours */}
          <SectionCard
            title="Prochains cours"
            subtitle={
              activeCycleMarkedTotal > 0
                ? `Présence du cycle : ${activeCycleAttendance.attendanceRatePercent}% (${activeCycleAttendance.realizedSessions} séance${activeCycleAttendance.realizedSessions > 1 ? 's' : ''})`
                : 'Présence du cycle : —'
            }
            icon={<Clock className="w-4 h-4" />}
            noPadding
            action={
              <button
                type="button"
                onClick={() => onNavigate('groupes')}
                className="text-xs font-semibold text-[#063199] hover:text-[#202A55] cursor-pointer min-h-[44px] px-1 inline-flex items-center gap-0.5"
              >
                Tout voir
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            }
          >
            {upcomingCourses.length === 0 ? (
              <p className="px-5 py-4 text-sm text-[#525B76]">
                Aucun cours prévu aujourd’hui ni demain.
              </p>
            ) : (
              <div className="divide-y divide-[#DFE0E1]/70">
                {upcomingCourses.slice(0, 4).map((c) => {
                  const isToday = c.date === today;
                  return (
                    <div
                      key={`${c.date}:${c.group.id}`}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-9 h-9 rounded-xl inline-flex items-center justify-center text-xs font-extrabold shrink-0 ${
                            isToday
                              ? 'bg-[#FFF3E6] text-[#B84A00]'
                              : 'bg-[#F0F4FD] text-[#063199]'
                          }`}
                        >
                          {c.group.code}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#202A55] truncate">
                            {c.group.name}
                          </p>
                          <p className="text-xs text-[#525B76] tabular-nums mt-0.5">
                            <span className={isToday ? 'font-semibold text-[#B84A00]' : 'font-medium text-[#063199]'}>
                              {isToday ? 'Aujourd’hui' : 'Demain'}
                            </span>
                            <span aria-hidden="true"> · </span>
                            {c.startTime}–{c.endTime}
                            {c.room ? ` · ${c.room}` : ''}
                          </p>
                        </div>
                      </div>
                      {isToday && onOpenAttendanceSession && (
                        <button
                          type="button"
                          onClick={() => onOpenAttendanceSession(c.date, c.group.id)}
                          className="cs-btn-primary min-h-[38px] px-3 text-xs shrink-0"
                        >
                          Appel
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          {/* 7. Résumé compact des groupes (repliable sur mobile) */}
          <SectionCard
            title={`Groupes (${activeGroups.length})`}
            icon={<Layers className="w-4 h-4" />}
            action={
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setGroupsExpandedMobile((v) => !v)}
                  className="lg:hidden text-xs font-semibold text-[#525B76] hover:text-[#202A55] cursor-pointer min-h-[44px] px-2 inline-flex items-center gap-1"
                >
                  {groupsExpandedMobile ? 'Réduire' : 'Afficher'}
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      groupsExpandedMobile ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('groupes')}
                  className="text-xs font-semibold text-[#063199] hover:text-[#202A55] cursor-pointer min-h-[44px] px-1 inline-flex items-center gap-0.5"
                >
                  Gérer
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            }
          >
            <div className={`${groupsExpandedMobile ? 'block' : 'hidden'} lg:block`}>
              {activeGroups.length === 0 ? (
                <p className="text-sm text-[#525B76]">Aucun groupe actif pour le moment.</p>
              ) : (
                <div className="space-y-3">
                  {activeGroups.slice(0, 6).map((g) => {
                    const count = groupStudentCount.get(g.id) || 0;
                    const pct =
                      g.capacity > 0 ? Math.min(100, Math.round((count / g.capacity) * 100)) : 0;
                    return (
                      <div key={g.id} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-[#202A55] truncate min-w-0">
                            <span className="font-extrabold">{g.code}</span>
                            <span className="text-[#525B76]" aria-hidden="true"> · </span>
                            {g.name}
                          </p>
                          <span className="text-xs tabular-nums font-bold text-[#202A55] shrink-0">
                            {count}/{g.capacity}{' '}
                            <span className="text-[#525B76] font-medium">({pct}%)</span>
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#EEF0F4] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              pct >= 90 ? 'bg-[#F47214]' : 'bg-[#202A55]'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            {!groupsExpandedMobile && activeGroups.length > 0 && (
              <p className="text-xs text-[#525B76] lg:hidden">
                {activeStudents.length} élève{activeStudents.length > 1 ? 's' : ''} répartis dans{' '}
                {activeGroups.length} groupe{activeGroups.length > 1 ? 's' : ''}.
              </p>
            )}
          </SectionCard>
        </div>
      </div>
      <ModalShell
        open={cycleInstallmentsOpen}
        onClose={() => {
          setCycleInstallmentsOpen(false);
          setExpandedModalInstallmentId(null);
        }}
        title={`Échéances du cycle · ${activeCycleShortLabel}`}
        subtitle={`${formatDateFr(activeCycle.startDate)} → ${formatDateFr(activeCycle.endDate)} · ${activeCycleFinance.studentsCount} élève(s) · ${activeCycleFinance.totalInstallmentsCount} échéance(s) (${formatFCFA(activeCycleFinance.totalExpected)} attendus)`}
        size="xl"
        footer={
          <button
            type="button"
            onClick={() => {
              setCycleInstallmentsOpen(false);
              setExpandedModalInstallmentId(null);
              if (onOpenCycleTracking) {
                onOpenCycleTracking();
              } else {
                onNavigate('finances');
              }
            }}
            className="cs-btn-primary min-h-[44px] px-4 text-xs"
          >
            Ouvrir Suivi par cycle dans Finances
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5 text-xs">
            {(
              [
                { id: 'toutes', label: `Toutes (${cycleCombinedInstallments.length})` },
                { id: 'en_retard', label: `En retard (${activeCycleFinance.lateInvoicesCount})` },
                { id: 'exigible', label: `Exigibles (${activeCycleFinance.dueNowCount})` },
                { id: 'partielle', label: `Partielles (${activeCycleFinance.partialCount})` },
                { id: 'a_venir', label: `À venir (${activeCycleFinance.upcomingCount})` },
                { id: 'payee', label: `Soldées (${activeCycleFinance.paidCount})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setCycleInstallmentsFilter(f.id);
                  setExpandedModalInstallmentId(null);
                }}
                className={`min-h-[44px] px-3 rounded-lg border font-semibold tabular-nums cursor-pointer transition-colors ${
                  cycleInstallmentsFilter === f.id
                    ? 'bg-[#202A55] text-white border-[#202A55]'
                    : 'bg-white text-[#525B76] border-[#DFE0E1] hover:bg-[#F5F6F9]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredCycleInstallments.length === 0 ? (
            <p className="text-sm text-[#525B76] py-6 text-center">
              Aucune échéance dans cette catégorie pour ce cycle.
            </p>
          ) : (
            <div className="divide-y divide-[#DFE0E1]/70">
              {filteredCycleInstallments.map((item) => {
                const stu = studentById.get(item.studentId);
                const meta = CYCLE_STATUS_META[item.status];
                const isExpanded = expandedModalInstallmentId === item.id;
                const hasPayments = !item.isProjected && item.payments.length > 0;
                return (
                  <div key={item.id} className="py-3 space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <p className="text-sm font-bold text-[#202A55] break-words">
                            {stu ? `${stu.lastName.toUpperCase()} ${stu.firstName}` : item.studentId}
                          </p>
                          <span className={`text-[11px] font-bold ${meta.textClass}`}>
                            · {meta.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                          {stu ? `${stu.matricule} · ${stu.level}` : ''} · Période {formatDateFr(item.cycleStartDate)} → {formatDateFr(item.cycleEndDate)}
                        </p>
                        <p className="text-[11px] text-[#525B76] tabular-nums mt-0.5">
                          Exigibilité : <strong>{formatDateFr(item.cycleEndDate)}</strong> ·{' '}
                          {item.isProjected
                            ? `Prévisionnelle (déclenchement le ${formatDateFr(item.triggerDate)})`
                            : `Émise${item.invoiceNumber ? ` (${item.invoiceNumber})` : ''}`}
                          {item.hasDiscount ? ' · Remise active appliquée' : ''}
                          {item.refunded > 0 ? ` · Remb. −${formatFCFA(item.refunded)}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0">
                        <div className="text-left sm:text-right tabular-nums mr-1">
                          <p className="text-sm font-extrabold text-[#202A55]">
                            {formatFCFA(item.expected)}
                          </p>
                          <p className="text-[11px] text-[#525B76]">
                            Réglé {formatFCFA(item.settled)} · Reste {formatFCFA(item.remaining)}
                          </p>
                        </div>
                        {hasPayments && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedModalInstallmentId(isExpanded ? null : item.id)
                            }
                            aria-expanded={isExpanded}
                            className="min-h-[44px] px-3 rounded-lg border border-[#DFE0E1] bg-[#F5F6F9] text-xs font-semibold text-[#063199] hover:bg-[#F0F4FD] cursor-pointer inline-flex items-center gap-1"
                          >
                            {item.payments.length} paie.
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform ${
                                isExpanded ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                        )}
                        {!item.isProjected && item.remaining > 0 && onOpenPaymentForStudent && (
                          <button
                            type="button"
                            onClick={() => {
                              setCycleInstallmentsOpen(false);
                              setExpandedModalInstallmentId(null);
                              onOpenPaymentForStudent(item.studentId);
                            }}
                            className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                          >
                            Encaisser
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && hasPayments && (
                      <div className="rounded-xl border border-[#DFE0E1]/80 bg-[#F5F6F9]/80 px-3 py-2 space-y-1.5 text-xs">
                        {item.payments.map((pay) => (
                          <div
                            key={pay.allocationId}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-[#202A55] tabular-nums">
                                {formatDateFr(pay.paymentDate)}
                              </span>
                              <span className="text-[#525B76] tabular-nums">
                                {' · '}
                                <span className="font-mono">{pay.receiptNumber}</span>
                                {' · '}
                                {PAYMENT_METHOD_LABELS[pay.method]}
                                {pay.isAdvancePayment ? ' · Avance' : ''}
                                {pay.isCreditOnly ? ' · Crédit élève' : ''}
                                {pay.isDifferentCashCycle ? ' · Encaissé hors cycle' : ''}
                              </span>
                              {pay.refundedPortion > 0 && (
                                <span className="text-[#B84A00] font-semibold tabular-nums">
                                  {' · '}Remb. −{formatFCFA(pay.refundedPortion)}
                                </span>
                              )}
                            </div>
                            <strong className="text-[#0C7516] tabular-nums shrink-0">
                              {formatFCFA(pay.netAllocated)}
                            </strong>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </ModalShell>
    </div>
  );
};
