import React, { useMemo } from 'react';
import {
  Wallet,
  HardDrive,
  Users,
  CalendarCheck,
  CalendarClock,
  PhoneCall,
  ArrowUpRight,
  BellRing,
  MessageCircle,
  CheckCircle2,
  ChevronRight,
  AlertTriangle,
  UserX,
  Clock,
  Receipt,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import {
  addDaysToIsoDate,
  diffDaysIso,
  formatDateFr,
  formatFCFA,
  getCurrentAbidjanDate,
} from '../engine/abidjanDate';
import {
  computeUpcomingCycleForStudent,
  evaluateStudentDebtStanding,
  isInvoiceApproachingDue,
  normalizePreBillingLeadDays,
} from '../engine/billingEngine';
import { runConsistencyChecks } from '../engine/consistencyEngine';
import {
  computeCollectionRatePercent,
  computeFinancialReport,
  getEffectivePromiseStatus,
  PAYMENT_METHOD_LABELS,
} from '../engine/financeEngine';
import {
  computeAttendanceStats,
  findRecentAbsences,
  findUnmarkedSessionsForDate,
  findUpcomingGroupCourses,
  isAbandonedProspectStage,
} from '../engine/groupEngine';
import { buildWhatsAppUrl } from '../lib/whatsapp';
import type { WorkspaceTab } from '../components/AppShell';
import { ACADEMIC_LEVELS } from '../types/domain';
import { BannerAlert } from '../components/ui/BannerAlert';
import { SectionCard } from '../components/ui/SectionCard';
import { EmptyState } from '../components/ui/EmptyState';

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
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigate,
  onOpenPaymentForStudent,
  onOpenApproachingSignals,
  onOpenPromises,
  onOpenAttendanceSession,
  onOpenStudentDossier,
  onOpenConsistencyControl,
  onOpenExpensesTab,
}) => {
  const {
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
    prospects,
    tuitionRates,
    rateHistory,
    studentDiscounts,
    centerSettings,
    offlineQueue,
    driveTokenActive,
    backupInProgress,
    runManualDriveBackup,
    runBillingGenerationForAll,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
  const tomorrow = addDaysToIsoDate(today, 1);
  const monthStart = `${today.slice(0, 7)}-01`;
  const lateDays = centerSettings?.lateDays || 5;
  const suspensionDays = centerSettings?.suspensionDays || 15;
  const leadDays = normalizePreBillingLeadDays(centerSettings?.preBillingLeadDays);

  const activeStudents = useMemo(
    () =>
      students.filter(
        (s) => s.status === 'actif' || s.status === 'inscrit' || s.status === 'suspendu'
      ),
    [students]
  );
  const suspendedStudents = useMemo(
    () => students.filter((s) => s.status === 'suspendu'),
    [students]
  );

  const studentById = useMemo(
    () => new Map(students.map((s) => [s.id, s])),
    [students]
  );

  const invoicesByStudentId = useMemo(() => {
    const map = new Map<string, typeof invoices>();
    for (const inv of invoices) {
      const list = map.get(inv.studentId);
      if (list) list.push(inv);
      else map.set(inv.studentId, [inv]);
    }
    return map;
  }, [invoices]);

  const lateStudents = useMemo(
    () =>
      activeStudents.filter((s) => {
        const standing = evaluateStudentDebtStanding(
          invoicesByStudentId.get(s.id) || [],
          today,
          lateDays,
          suspensionDays
        );
        return standing.isLate;
      }),
    [activeStudents, invoicesByStudentId, today, lateDays, suspensionDays]
  );

  const monthReport = useMemo(
    () =>
      computeFinancialReport({
        invoices,
        payments,
        refunds,
        expenses,
        otherRevenues,
        dateStart: monthStart,
        dateEnd: today,
      }),
    [invoices, payments, refunds, expenses, otherRevenues, monthStart, today]
  );

  const monthAttendance = useMemo(() => {
    const monthSessions = sessions.filter((s) => s.date >= monthStart && s.date <= today);
    return computeAttendanceStats(monthSessions, attendances);
  }, [sessions, attendances, monthStart, today]);

  const todayAttendancesCount = useMemo(
    () => attendances.filter((a) => a.date === today && a.status !== 'non_pointe').length,
    [attendances, today]
  );

  const unmarkedSessionsToday = useMemo(
    () =>
      findUnmarkedSessionsForDate({
        date: today,
        groups,
        groupScheduleHistory,
        sessions,
        attendances,
        students,
      }),
    [today, groups, groupScheduleHistory, sessions, attendances, students]
  );

  const recentAbsences = useMemo(
    () =>
      findRecentAbsences({
        minDate: addDaysToIsoDate(today, -2),
        currentDate: today,
        attendances,
        sessions,
        students,
        groups,
      }),
    [today, attendances, sessions, students, groups]
  );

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

  const recentExpenses = useMemo(
    () =>
      [...expenses]
        .filter((e) => e.status === 'validee')
        .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate))
        .slice(0, 3),
    [expenses]
  );

  const consistencyReport = useMemo(
    () =>
      runConsistencyChecks({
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
      }),
    [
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
    ]
  );

  const followUpsDue = useMemo(
    () =>
      prospects.filter(
        (p) =>
          p.stage !== 'converti' &&
          !isAbandonedProspectStage(p.stage) &&
          p.nextFollowUpDate &&
          p.nextFollowUpDate <= today
      ),
    [prospects, today]
  );

  const activeGroups = useMemo(
    () => groups.filter((g) => !g.isArchived),
    [groups]
  );

  const groupStudentCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of activeStudents) {
      counts.set(s.groupId, (counts.get(s.groupId) || 0) + 1);
    }
    return counts;
  }, [activeStudents]);

  const activeLevelCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of activeStudents) {
      counts.set(s.level, (counts.get(s.level) || 0) + 1);
    }
    return ACADEMIC_LEVELS.map((lvl) => ({ level: lvl, count: counts.get(lvl) || 0 })).filter(
      (x) => x.count > 0
    );
  }, [activeStudents]);

  const upcoming7Days = useMemo(
    () =>
      activeStudents
        .map((s) => ({
          student: s,
          nextCycle: computeUpcomingCycleForStudent(
            s,
            invoicesByStudentId.get(s.id) || [],
            tuitionRates,
            rateHistory,
            today,
            leadDays,
            studentDiscounts
          ),
        }))
        .filter(
          (x): x is { student: (typeof activeStudents)[number]; nextCycle: NonNullable<typeof x.nextCycle> } =>
            Boolean(x.nextCycle && x.nextCycle.daysUntilTrigger <= 7)
        )
        .sort((a, b) => a.nextCycle.triggerDate.localeCompare(b.nextCycle.triggerDate)),
    [activeStudents, invoicesByStudentId, tuitionRates, rateHistory, studentDiscounts, today, leadDays]
  );

  const upcoming7DaysTotal = useMemo(
    () => upcoming7Days.reduce((acc, item) => acc + item.nextCycle.amountDue, 0),
    [upcoming7Days]
  );

  const approachingRows = useMemo(
    () =>
      invoices
        .filter((inv) => isInvoiceApproachingDue(inv, today))
        .map((inv) => ({
          invoice: inv,
          student: studentById.get(inv.studentId),
          daysLeft: diffDaysIso(today, inv.cycleEndDate),
        }))
        .filter(
          (x): x is { invoice: (typeof invoices)[number]; student: NonNullable<typeof x.student>; daysLeft: number } =>
            Boolean(x.student)
        )
        .sort((a, b) => a.invoice.cycleEndDate.localeCompare(b.invoice.cycleEndDate)),
    [invoices, studentById, today]
  );

  const [actionMsg, setActionMsg] = React.useState<string | null>(null);

  const buildPreDueMessage = (row: (typeof approachingRows)[number]) =>
    `Bonjour ${row.student.guardianName},\nInformation ${centerSettings?.centerName || 'CAP SAVOIR'} : le cycle mensuel de ${row.student.firstName} ${row.student.lastName} (${row.student.matricule}) du ${formatDateFr(row.invoice.cycleStartDate)} au ${formatDateFr(row.invoice.cycleEndDate)} arrive à terme dans ${row.daysLeft} jour(s) (le ${formatDateFr(row.invoice.cycleEndDate)}).\nMontant à prévoir (${row.invoice.invoiceNumber}) : ${formatFCFA(row.invoice.remainingAmount)}.\nMerci par avance.`;

  const handleSyncBilling = async () => {
    try {
      const n = await runBillingGenerationForAll();
      setActionMsg(
        n > 0
          ? `${n} nouvelle(s) échéance(s) mensuelle(s) générée(s).`
          : 'Toutes les échéances à date sont déjà à jour.'
      );
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Erreur lors de la vérification des échéances.');
    }
  };

  const handleQuickBackup = async () => {
    try {
      const rec = await runManualDriveBackup();
      setActionMsg(`Sauvegarde réussie : ${rec.fileName} (${rec.recordCount} enregistrements).`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Échec de la sauvegarde.');
    }
  };

  const promisesDueOrOverdue = useMemo(
    () =>
      paymentPromises
        .filter((p) => {
          const eff = getEffectivePromiseStatus(p, today);
          return eff === 'echue' || (eff === 'a_venir' && p.promisedDate === today);
        })
        .sort((a, b) => a.promisedDate.localeCompare(b.promisedDate)),
    [paymentPromises, today]
  );

  const collectionRatePct = computeCollectionRatePercent(monthReport);
  const nonOfflineAnomaliesCount = consistencyReport.anomalies.filter(
    (a) => a.category !== 'hors_ligne' && a.severity !== 'info'
  ).length;
  const hasPriorities =
    unmarkedSessionsToday.length > 0 ||
    recentAbsences.length > 0 ||
    approachingRows.length > 0 ||
    promisesDueOrOverdue.length > 0 ||
    lateStudents.length > 0 ||
    suspendedStudents.length > 0 ||
    followUpsDue.length > 0 ||
    upcoming7Days.length > 0;

  return (
    <div className="space-y-5">
      {/* Executive Balance & Center Card */}
      <section className="cs-hero px-5 py-5 sm:px-7 sm:py-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-[#DCE8F0]/85 tabular-nums">
            {formatDateFr(today)} · Abidjan
          </p>
          <h1 className="text-2xl sm:text-[26px] font-extrabold text-white tracking-tight">
            {centerSettings?.centerName || 'CAP SAVOIR'}
          </h1>
          <p className="text-xs text-[#DCE8F0]/90 tabular-nums">
            {activeStudents.length} élève(s) suivi(s) · {activeGroups.length} groupe(s) ·{' '}
            {todayAttendancesCount} pointage(s) aujourd’hui
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-4 pt-3 md:pt-0 border-t md:border-t-0 border-white/15">
          <div className="sm:text-right">
            <p className="text-xs font-medium text-[#DCE8F0]/85">Encaissé net (mois)</p>
            <p className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight tabular-nums mt-0.5">
              {formatFCFA(monthReport.netTuitionCashIn)}
            </p>
            <p className="text-xs text-[#DCE8F0]/80 tabular-nums mt-0.5">
              Facturé : {formatFCFA(monthReport.totalBilled)}
              {collectionRatePct !== null ? ` · ${collectionRatePct}%` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('finances')}
            className="cs-btn-cta min-h-[46px] px-5 text-sm"
          >
            <Wallet className="w-4 h-4" />
            Encaisser
          </button>
        </div>
      </section>

      {actionMsg && (
        <BannerAlert
          tone={/erreur|échec/i.test(actionMsg) ? 'danger' : 'info'}
          onClose={() => setActionMsg(null)}
        >
          {actionMsg}
        </BannerAlert>
      )}

      {nonOfflineAnomaliesCount > 0 && (
        <BannerAlert
          tone={consistencyReport.criticalCount > 0 ? 'danger' : 'warning'}
          action={
            onOpenConsistencyControl ? (
              <button
                type="button"
                onClick={onOpenConsistencyControl}
                className="min-h-[36px] px-2 text-xs font-bold text-[#172B46] underline hover:no-underline cursor-pointer whitespace-nowrap"
              >
                Ouvrir le contrôle
              </button>
            ) : undefined
          }
        >
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <strong>Contrôle de cohérence :</strong> {nonOfflineAnomaliesCount} point(s) à vérifier en lecture seule.
          </span>
        </BannerAlert>
      )}

      {/* 4 Clean App-Tile Shortcuts (2x2 mobile / 4-col desktop) */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => onNavigate('eleves')}
          className="cs-panel p-4 sm:p-5 min-h-[112px] flex flex-col items-center justify-center text-center gap-2.5 hover:border-[#172B46]/35 hover:shadow-md transition-all cursor-pointer"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#EEF4F8] text-[#172B46] flex items-center justify-center">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-[#172B46]">Élèves</p>
            <p className="text-xs text-[#29445F] mt-0.5 tabular-nums">
              {activeStudents.length} suivi(s)
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('presences')}
          className="cs-panel p-4 sm:p-5 min-h-[112px] flex flex-col items-center justify-center text-center gap-2.5 hover:border-[#27856F]/50 hover:shadow-md transition-all cursor-pointer"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#27856F]/12 text-[#27856F] flex items-center justify-center">
            <CalendarCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-[#172B46]">Présences</p>
            <p className="text-xs text-[#29445F] mt-0.5 tabular-nums">
              {monthAttendance.attendanceRatePercent}% ce mois
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('finances')}
          className="cs-panel p-4 sm:p-5 min-h-[112px] flex flex-col items-center justify-center text-center gap-2.5 hover:border-[#F28A45]/70 hover:shadow-md transition-all cursor-pointer"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#F28A45]/15 text-[#c85e1b] flex items-center justify-center">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-[#172B46]">Finances</p>
            <p
              className={`text-xs font-semibold mt-0.5 tabular-nums ${
                monthReport.totalOutstandingReceivables > 0 ? 'text-[#c85e1b]' : 'text-[#27856F]'
              }`}
            >
              {monthReport.totalOutstandingReceivables > 0
                ? `${formatFCFA(monthReport.totalOutstandingReceivables)} dû`
                : 'Impayés : 0 FCFA'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('prospects')}
          className="cs-panel p-4 sm:p-5 min-h-[112px] flex flex-col items-center justify-center text-center gap-2.5 hover:border-[#29445F]/45 hover:shadow-md transition-all cursor-pointer"
        >
          <div className="w-11 h-11 rounded-2xl bg-[#F3F0F9] text-[#29445F] flex items-center justify-center">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-[#172B46]">Prospects</p>
            <p
              className={`text-xs mt-0.5 tabular-nums ${
                followUpsDue.length > 0 ? 'font-bold text-[#c85e1b]' : 'text-[#29445F]'
              }`}
            >
              {followUpsDue.length > 0
                ? `${followUpsDue.length} relance(s)`
                : `${prospects.length} dossier(s)`}
            </p>
          </div>
        </button>
      </section>

      {/* Main 2-Column Workspace: Priorities & Operations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Actionable Agenda */}
        <SectionCard
          title="À traiter aujourd’hui"
          icon={<BellRing className="w-4 h-4" />}
          className="lg:col-span-7"
          noPadding
          action={
            <button
              type="button"
              onClick={handleSyncBilling}
              className="text-xs font-semibold text-[#29445F] hover:text-[#172B46] hover:underline cursor-pointer min-h-[44px] px-1"
            >
              Actualiser les échéances
            </button>
          }
        >
          {!hasPriorities ? (
            <EmptyState
              tone="success"
              icon={<CheckCircle2 className="w-5 h-5" />}
              title="Tout est à jour aujourd’hui"
              description="Aucun appel en attente, absence à suivre ni retard urgent."
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {unmarkedSessionsToday.map((alert) => (
                <div
                  key={`unmarked:${alert.group.id}:${alert.date}`}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F28A45]/6"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#F28A45]/18 text-[#c85e1b] flex items-center justify-center shrink-0">
                      <CalendarClock className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#172B46] truncate">
                        Séance non pointée · {alert.group.code} ({alert.startTime}–{alert.endTime})
                      </p>
                      <p className="text-xs text-[#29445F] tabular-nums mt-0.5">
                        {alert.unmarkedCount} / {alert.totalStudents} élève(s) sans pointage aujourd’hui
                        {!alert.sessionExists ? ' · À ouvrir' : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenAttendanceSession
                        ? onOpenAttendanceSession(alert.date, alert.group.id)
                        : onNavigate('presences')
                    }
                    className="cs-btn-primary min-h-[44px] px-4 text-xs shrink-0 self-start sm:self-center"
                  >
                    Faire l’appel
                  </button>
                </div>
              ))}

              {recentAbsences.slice(0, 3).map((abs) => {
                const isUnjust = abs.attendance.status === 'absent_non_justifie';
                const absMsg = `Bonjour ${abs.student.guardianName},\nInformation ${centerSettings?.centerName || 'CAP SAVOIR'} : ${abs.student.firstName} ${abs.student.lastName} a été noté(e) absent(e) le ${formatDateFr(abs.attendance.date)}${abs.group ? ` (${abs.group.code})` : ''}. Tout va bien ?`;
                const waAbs = buildWhatsAppUrl(abs.student.guardianPhone, absMsg);
                return (
                  <div
                    key={`abs:${abs.attendance.id}`}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          isUnjust ? 'bg-rose-50 text-rose-700' : 'bg-[#EEF4F8] text-[#29445F]'
                        }`}
                      >
                        <UserX className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#172B46] truncate">
                          {isUnjust ? 'Absence non justifiée' : 'Absence justifiée'} · {abs.student.firstName}{' '}
                          {abs.student.lastName}
                        </p>
                        <p className="text-xs text-[#29445F] tabular-nums mt-0.5">
                          {abs.group?.code || 'Groupe'} · {formatDateFr(abs.attendance.date)} · {abs.student.guardianPhone}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 pl-12 sm:pl-0">
                      {waAbs && (
                        <a
                          href={waAbs}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="cs-btn min-h-[44px] border border-[#27856F]/30 bg-[#27856F]/10 px-3 text-xs text-[#27856F] hover:bg-[#27856F]/15"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          WhatsApp
                        </a>
                      )}
                      {onOpenStudentDossier && (
                        <button
                          type="button"
                          onClick={() => onOpenStudentDossier(abs.student.id, 'chronologie')}
                          className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          Dossier
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {approachingRows.slice(0, 3).map((row) => {
                const waHref = buildWhatsAppUrl(row.student.guardianPhone, buildPreDueMessage(row));
                const initials =
                  `${row.student.firstName.charAt(0)}${row.student.lastName.charAt(0)}`.toUpperCase();
                return (
                  <div
                    key={row.invoice.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-[#F28A45]/15 text-[#c85e1b] flex items-center justify-center text-xs font-extrabold shrink-0">
                        {initials}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#172B46] truncate">
                          {row.student.firstName} {row.student.lastName}
                        </p>
                        <p className="text-xs text-[#29445F] tabular-nums mt-0.5">
                          Échéance J-{leadDays} · fin le {formatDateFr(row.invoice.cycleEndDate)} (
                          {row.daysLeft} j)
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pl-12 sm:pl-0">
                      <span className="text-sm font-extrabold text-[#172B46] tabular-nums mr-1">
                        {formatFCFA(row.invoice.remainingAmount)}
                      </span>
                      {waHref && (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="cs-btn min-h-[44px] border border-[#27856F]/30 bg-[#27856F]/10 px-3 text-xs text-[#27856F] hover:bg-[#27856F]/15"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          WhatsApp
                        </a>
                      )}
                      {onOpenPaymentForStudent && (
                        <button
                          type="button"
                          onClick={() => onOpenPaymentForStudent(row.student.id)}
                          className="cs-btn-cta min-h-[44px] px-3.5 text-xs"
                        >
                          Encaisser
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {approachingRows.length > 3 && (
                <div className="px-5 py-2.5 bg-slate-50/70 text-right">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenApproachingSignals ? onOpenApproachingSignals() : onNavigate('finances')
                    }
                    className="text-xs font-bold text-[#172B46] hover:underline cursor-pointer min-h-[36px]"
                  >
                    Voir les {approachingRows.length} échéances J-{leadDays} →
                  </button>
                </div>
              )}

              {promisesDueOrOverdue.length > 0 && (
                <button
                  type="button"
                  onClick={() => (onOpenPromises ? onOpenPromises() : onNavigate('finances'))}
                  className="w-full text-left px-5 py-3.5 min-h-[56px] flex items-center justify-between gap-3 hover:bg-slate-50 transition cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#F28A45]/15 text-[#c85e1b] flex items-center justify-center shrink-0">
                      <CalendarClock className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-[#172B46]">Promesses de paiement à suivre</p>
                      <p className="text-xs text-[#29445F] tabular-nums">
                        {promisesDueOrOverdue.length} promesse(s) attendue(s) ou échue(s) ·{' '}
                        {formatFCFA(
                          promisesDueOrOverdue.reduce((acc, p) => acc + p.promisedAmount, 0)
                        )}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#29445F] shrink-0" />
                </button>
              )}

              {(lateStudents.length > 0 || suspendedStudents.length > 0) && (
                <button
                  type="button"
                  onClick={() => onNavigate('finances')}
                  className="w-full text-left px-5 py-3.5 min-h-[56px] flex items-center justify-between gap-3 hover:bg-slate-50 transition cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
                      <BellRing className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-[#172B46]">Retards & suspensions</p>
                      <p className="text-xs text-[#29445F] tabular-nums">
                        {lateStudents.length} retard(s) · {suspendedStudents.length} suspendu(s)
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#29445F] shrink-0" />
                </button>
              )}

              {followUpsDue.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('prospects')}
                  className="w-full text-left px-5 py-3.5 min-h-[56px] flex items-center justify-between gap-3 hover:bg-slate-50 transition cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#F3F0F9] text-[#29445F] flex items-center justify-center shrink-0">
                      <PhoneCall className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-[#172B46]">Relances prospects</p>
                      <p className="text-xs text-[#29445F] tabular-nums">
                        {followUpsDue.length} prospect(s) à rappeler aujourd’hui
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#29445F] shrink-0" />
                </button>
              )}

              {upcoming7Days.length > 0 && (
                <div className="px-5 py-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#172B46]">
                      Prochains cycles (7 j) · {upcoming7Days.length} élève(s)
                    </span>
                    <span className="font-extrabold text-[#27856F] tabular-nums">
                      {formatFCFA(upcoming7DaysTotal)}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {upcoming7Days.slice(0, 3).map(({ student, nextCycle }) => (
                      <div
                        key={student.id}
                        className="flex items-center justify-between text-xs text-[#29445F]"
                      >
                        <span className="truncate font-medium text-[#172B46]">
                          {student.firstName} {student.lastName}
                        </span>
                        <span className="tabular-nums shrink-0 font-semibold text-[#27856F]">
                          {formatDateFr(nextCycle.triggerDate)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </SectionCard>

        {/* Right: Upcoming Courses, Recent Expenses & Groups */}
        <div className="lg:col-span-5 space-y-5">
          {/* Prochains cours (Aujourd'hui & Demain) */}
          <SectionCard
            title="Prochains cours (48 h)"
            icon={<Clock className="w-4 h-4" />}
            bodyClassName="space-y-2.5 text-xs"
            action={
              <button
                type="button"
                onClick={() => onNavigate('groupes')}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#29445F] hover:text-[#172B46] cursor-pointer min-h-[36px] px-1"
              >
                Planning <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            }
          >
            {upcomingCourses.length === 0 ? (
              <p className="text-[#29445F]">Aucun cours prévu aujourd’hui ou demain.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {upcomingCourses.slice(0, 5).map((c) => {
                  const isToday = c.date === today;
                  return (
                    <div
                      key={`${c.date}:${c.group.id}`}
                      className="py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-[#172B46] truncate">
                          <span className="font-mono text-[#27856F] mr-1.5">{c.group.code}</span>
                          {c.group.name}
                        </p>
                        <p className="text-[11px] text-[#29445F] tabular-nums">
                          {isToday ? 'Aujourd’hui' : 'Demain'} · {c.startTime}–{c.endTime}
                          {c.room ? ` · ${c.room}` : ''}
                        </p>
                      </div>
                      {isToday && onOpenAttendanceSession && (
                        <button
                          type="button"
                          onClick={() => onOpenAttendanceSession(c.date, c.group.id)}
                          className="cs-btn-secondary min-h-[36px] px-2.5 text-[11px] shrink-0"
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

          {/* Dépenses récentes */}
          {recentExpenses.length > 0 && (
            <SectionCard
              title="Dépenses récentes"
              icon={<Receipt className="w-4 h-4" />}
              bodyClassName="space-y-2 text-xs"
              action={
                <button
                  type="button"
                  onClick={() => (onOpenExpensesTab ? onOpenExpensesTab() : onNavigate('finances'))}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#29445F] hover:text-[#172B46] cursor-pointer min-h-[36px] px-1"
                >
                  Détails <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              }
            >
              <div className="divide-y divide-slate-100">
                {recentExpenses.map((exp) => (
                  <div key={exp.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#172B46] truncate">
                        {exp.category} · {exp.description}
                      </p>
                      <p className="text-[11px] text-[#29445F] tabular-nums">
                        {formatDateFr(exp.expenseDate)} · {PAYMENT_METHOD_LABELS[exp.method]}
                      </p>
                    </div>
                    <strong className="tabular-nums text-rose-700 shrink-0">
                      -{formatFCFA(exp.amount)}
                    </strong>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}

          {/* Groupes & Effectifs */}
          <SectionCard
            title="Groupes"
            icon={<Users className="w-4 h-4" />}
            bodyClassName="space-y-4"
            action={
              <button
                type="button"
                onClick={() => onNavigate('groupes')}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#29445F] hover:text-[#172B46] cursor-pointer min-h-[36px] px-1"
              >
                Gérer <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            }
          >
            {activeGroups.length === 0 ? (
              <EmptyState
                icon={<Users className="w-5 h-5" />}
                title="Aucun groupe actif"
                description="Créez votre premier groupe pour suivre les effectifs."
              />
            ) : (
              <div className="space-y-3.5">
                {activeGroups.map((g) => {
                  const count = groupStudentCount.get(g.id) || 0;
                  const pct =
                    g.capacity > 0 ? Math.min(100, Math.round((count / g.capacity) * 100)) : 0;
                  return (
                    <div key={g.id} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#172B46]">
                          <span className="font-mono text-[#29445F] mr-1.5 font-bold">{g.code}</span>
                          {g.name}
                        </span>
                        <span className="tabular-nums text-[#29445F] font-semibold">
                          {count} / {g.capacity} · {pct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct >= 90 ? 'bg-[#F28A45]' : 'bg-[#27856F]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {activeLevelCounts.length > 0 && (
              <div className="pt-3.5 border-t border-slate-100 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#29445F] tabular-nums">
                <span className="font-semibold text-[#172B46]">Niveaux :</span>
                {activeLevelCounts.map(({ level, count }) => (
                  <span key={level}>
                    {level} ({count})
                  </span>
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      </div>

      {/* Discreet Utility Footer */}
      <footer className="flex flex-wrap items-center justify-between gap-3 px-1 pt-1 text-xs text-[#29445F]">
        <div className="flex items-center gap-2 tabular-nums">
          <HardDrive className="w-3.5 h-3.5 text-[#29445F]/70 shrink-0" />
          <span>
            Sauvegarde :{' '}
            {centerSettings?.lastSuccessfulBackupAt || (driveTokenActive ? 'Drive prêt' : 'Locale JSON')}
          </span>
        </div>
        <div className="flex items-center gap-4">
          <button
            type="button"
            disabled={backupInProgress}
            onClick={handleQuickBackup}
            className="font-semibold text-[#172B46] hover:underline cursor-pointer disabled:opacity-50 min-h-[36px]"
          >
            {backupInProgress ? 'Sauvegarde...' : 'Sauvegarder maintenant'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('rapports')}
            className="font-semibold text-[#172B46] hover:underline inline-flex items-center gap-0.5 cursor-pointer min-h-[36px]"
          >
            Rapports <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </footer>
    </div>
  );
};
