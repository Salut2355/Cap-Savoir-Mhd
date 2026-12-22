import React, { useMemo, useState } from 'react';
import {
  Wallet,
  Users,
  CalendarCheck,
  CalendarClock,
  PhoneCall,
  ArrowRight,
  MessageCircle,
  CheckCircle2,
  ChevronRight,
  AlertTriangle,
  UserX,
  HardDrive,
  RefreshCw,
  UserPlus,
  Clock,
  Receipt,
  BarChart3,
  Layers,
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
  evaluateStudentDebtStanding,
  isInvoiceApproachingDue,
  normalizePreBillingLeadDays,
} from '../engine/billingEngine';
import { runConsistencyChecks } from '../engine/consistencyEngine';
import {
  computeCollectionRatePercent,
  computeFinancialReport,
  getEffectivePromiseStatus,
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
import { BannerAlert } from '../components/ui/BannerAlert';
import { SectionCard } from '../components/ui/SectionCard';
import { StatCard } from '../components/ui/StatCard';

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
  onOpenNewStudent,
  onOpenUnpaid,
}) => {
  const {
    user,
    userRole,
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
    centerSettings,
    offlineQueue,
    driveTokenActive,
    backupInProgress,
    runManualDriveBackup,
    runBillingGenerationForAll,
  } = useCapSavoir();

  const [actionMsg, setActionMsg] = useState<string | null>(null);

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

  const suspendedCount = useMemo(
    () => students.filter((s) => s.status === 'suspendu').length,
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

  const lateCount = useMemo(
    () =>
      activeStudents.filter(
        (s) =>
          evaluateStudentDebtStanding(
            invoicesByStudentId.get(s.id) || [],
            today,
            lateDays,
            suspensionDays
          ).isLate
      ).length,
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

  const activeGroups = useMemo(() => groups.filter((g) => !g.isArchived), [groups]);

  const groupStudentCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of activeStudents) {
      counts.set(s.groupId, (counts.get(s.groupId) || 0) + 1);
    }
    return counts;
  }, [activeStudents]);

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
          (
            x
          ): x is {
            invoice: (typeof invoices)[number];
            student: NonNullable<typeof x.student>;
            daysLeft: number;
          } => Boolean(x.student)
        )
        .sort((a, b) => a.invoice.cycleEndDate.localeCompare(b.invoice.cycleEndDate)),
    [invoices, studentById, today]
  );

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

  const buildPreDueMessage = (row: (typeof approachingRows)[number]) =>
    `Bonjour ${row.student.guardianName},\nInformation ${centerSettings?.centerName || 'CAP SAVOIR'} : le cycle de ${row.student.firstName} ${row.student.lastName} se termine dans ${row.daysLeft} jour(s) (le ${formatDateFr(row.invoice.cycleEndDate)}).\nMontant à prévoir : ${formatFCFA(row.invoice.remainingAmount)}.\nMerci.`;

  const handleSyncBilling = async () => {
    try {
      const n = await runBillingGenerationForAll();
      setActionMsg(
        n > 0
          ? `${n} nouvelle(s) échéance(s) ajoutée(s).`
          : 'Toutes les échéances sont déjà à jour.'
      );
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Erreur lors de la mise à jour.');
    }
  };

  const handleQuickBackup = async () => {
    try {
      const rec = await runManualDriveBackup();
      setActionMsg(`Sauvegarde effectuée (${rec.recordCount} éléments).`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Échec de la sauvegarde.');
    }
  };

  const collectionRatePct = computeCollectionRatePercent(monthReport);
  const anomaliesCount = consistencyReport.anomalies.filter(
    (a) => a.category !== 'hors_ligne' && a.severity !== 'info'
  ).length;

  const hasTasks =
    unmarkedSessionsToday.length > 0 ||
    approachingRows.length > 0 ||
    recentAbsences.length > 0 ||
    promisesDueOrOverdue.length > 0 ||
    lateCount > 0 ||
    suspendedCount > 0 ||
    followUpsDue.length > 0;

  const greetingName = useMemo(() => {
    const raw = (user?.displayName || '').trim();
    if (raw) return raw.split(/\s+/)[0];
    const email = (user?.email || '').trim();
    return email ? email.split('@')[0] : '';
  }, [user?.displayName, user?.email]);

  const greetingInitials = useMemo(() => {
    const raw = (user?.displayName || user?.email || 'CS').trim();
    const parts = raw.split(/[\s.@_-]+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return raw.slice(0, 2).toUpperCase();
  }, [user?.displayName, user?.email]);

  const roleLabel = userRole === 'owner' ? 'Propriétaire' : 'Collaborateur';

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Navy Hero Greeting Card (aligned with reference mockups) */}
      <div className="rounded-2xl bg-gradient-to-br from-[#202A55] via-[#202A55] to-[#063199] text-white p-4 sm:p-5 flex items-center justify-between gap-4 border border-[#202A55]">
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            aria-hidden="true"
            className="w-12 h-12 rounded-full bg-white text-[#202A55] font-bold text-sm flex items-center justify-center shrink-0 ring-2 ring-[#F47214]/80"
          >
            {greetingInitials}
          </div>
          <div className="min-w-0">
            <h1 className="text-[19px] sm:text-[24px] font-bold text-white tracking-tight leading-tight truncate">
              {greetingName ? `Bonjour, ${greetingName} !` : 'Tableau de bord'}
            </h1>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <span className="inline-block px-2 py-0.5 rounded-md bg-[#F47214] text-[#202A55] text-[10px] font-bold">
                {roleLabel}
              </span>
              <span className="text-xs text-white/80 tabular-nums truncate">
                {formatDateFr(today)} · {centerSettings?.centerName || 'CAP SAVOIR'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 4 Essential Metrics — 2x2 Grid on Mobile, 4 Columns on Desktop */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          label="Encaissé ce mois"
          value={formatFCFA(monthReport.netTuitionCashIn)}
          hint={
            collectionRatePct !== null
              ? `${collectionRatePct}% du facturé`
              : `Facturé : ${formatFCFA(monthReport.totalBilled)}`
          }
          icon={<Wallet className="w-4 h-4" />}
          tone="teal"
          onClick={() => onNavigate('finances')}
        />
        <StatCard
          label="Reste à encaisser"
          value={formatFCFA(monthReport.totalOutstandingReceivables)}
          hint={
            lateCount > 0
              ? `${lateCount} élève(s) en retard`
              : 'Aucun retard critique'
          }
          icon={<CalendarClock className="w-4 h-4" />}
          tone={monthReport.totalOutstandingReceivables > 0 ? 'orange' : 'teal'}
          onClick={() => onNavigate('finances')}
        />
        <StatCard
          label="Élèves suivis"
          value={activeStudents.length}
          hint={`${activeGroups.length} groupe(s) actif(s)`}
          icon={<Users className="w-4 h-4" />}
          tone="navy"
          onClick={() => onNavigate('eleves')}
        />
        <StatCard
          label="Présence du mois"
          value={`${monthAttendance.attendanceRatePercent}%`}
          hint={
            unmarkedSessionsToday.length > 0
              ? `${unmarkedSessionsToday.length} appel(s) à faire`
              : 'Appels à jour'
          }
          icon={<CalendarCheck className="w-4 h-4" />}
          tone={unmarkedSessionsToday.length > 0 ? 'orange' : 'teal'}
          onClick={() => onNavigate('presences')}
        />
      </section>

      {/* 4 Essential Quick Actions — Clean Mockup Grid */}
      <section aria-label="Actions rapides" className="space-y-2.5">
        <h2 className="text-[16px] sm:text-[18px] font-bold text-[#202A55] tracking-tight">
          Actions rapides
        </h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={() => (onOpenNewStudent ? onOpenNewStudent() : onNavigate('eleves'))}
            className="cs-panel min-h-[56px] px-3.5 py-3 flex items-center gap-3 text-left text-sm font-semibold text-[#202A55] hover:border-[#5288EE]/70 hover:bg-[#F5F6F9]/60 transition-colors cursor-pointer"
          >
            <span className="w-9 h-9 rounded-xl bg-[#F0F4FD] text-[#063199] inline-flex items-center justify-center shrink-0">
              <UserPlus className="w-4 h-4" />
            </span>
            <span className="leading-snug">Ajouter un élève</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('presences')}
            className="cs-panel min-h-[56px] px-3.5 py-3 flex items-center gap-3 text-left text-sm font-semibold text-[#202A55] hover:border-[#129D20]/60 hover:bg-[#E6F6E8]/30 transition-colors cursor-pointer"
          >
            <span className="w-9 h-9 rounded-xl bg-[#E6F6E8] text-[#0C7516] inline-flex items-center justify-center shrink-0">
              <CalendarCheck className="w-4 h-4" />
            </span>
            <span className="leading-snug">Faire l’appel</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('finances')}
            className="min-h-[56px] px-3.5 py-3 rounded-2xl bg-[#F47214] hover:bg-[#E0640A] text-[#202A55] flex items-center gap-3 text-left text-sm font-bold transition-colors cursor-pointer border border-[#F47214]"
          >
            <span className="w-9 h-9 rounded-xl bg-[#202A55]/12 text-[#202A55] inline-flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" />
            </span>
            <span className="leading-snug">Enregistrer un paiement</span>
          </button>
          <button
            type="button"
            onClick={() => (onOpenUnpaid ? onOpenUnpaid() : onNavigate('finances'))}
            className="cs-panel min-h-[56px] px-3.5 py-3 flex items-center gap-3 text-left text-sm font-semibold text-[#202A55] hover:border-[#F79A25]/80 hover:bg-[#FFF8EB] transition-colors cursor-pointer"
          >
            <span className="w-9 h-9 rounded-xl bg-[#FFF3E6] text-[#B84A00] inline-flex items-center justify-center shrink-0">
              <CalendarClock className="w-4 h-4" />
            </span>
            <span className="leading-snug">Consulter les impayés</span>
          </button>
        </div>
      </section>

      {actionMsg && (
        <BannerAlert
          tone={/erreur|échec/i.test(actionMsg) ? 'danger' : 'success'}
          onClose={() => setActionMsg(null)}
        >
          {actionMsg}
        </BannerAlert>
      )}

      {anomaliesCount > 0 ? (
        <BannerAlert
          tone={consistencyReport.criticalCount > 0 ? 'danger' : 'warning'}
          action={
            onOpenConsistencyControl ? (
              <button
                type="button"
                onClick={onOpenConsistencyControl}
                className="min-h-[36px] text-xs font-bold text-[#202A55] underline hover:no-underline cursor-pointer whitespace-nowrap"
              >
                Vérifier
              </button>
            ) : undefined
          }
        >
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {anomaliesCount} point(s) financier(s) à vérifier.
          </span>
        </BannerAlert>
      ) : (
        <div className="rounded-xl bg-[#E6F6E8] border border-[#129D20]/35 px-4 py-3 flex items-center gap-3 text-sm text-[#0C5E14]">
          <CheckCircle2 className="w-5 h-5 text-[#129D20] shrink-0" />
          <div className="min-w-0">
            <p className="font-bold leading-snug">Tout fonctionne bien</p>
            <p className="text-xs text-[#0C5E14]/85">Aucune anomalie financière détectée. Bonne journée.</p>
          </div>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Clear To-Do List */}
        <SectionCard
          title="À faire aujourd’hui"
          icon={<CalendarCheck className="w-4 h-4" />}
          className="lg:col-span-7"
          noPadding
          action={
            <button
              type="button"
              onClick={handleSyncBilling}
              className="cs-btn-secondary min-h-[36px] px-3 text-xs gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Actualiser
            </button>
          }
        >
          {!hasTasks ? (
            <div className="p-4 sm:p-5">
              <div className="rounded-xl bg-[#E6F6E8]/70 border border-[#129D20]/25 px-4 py-3.5 flex items-center gap-3.5">
                <span className="w-10 h-10 rounded-xl bg-[#E6F6E8] text-[#129D20] inline-flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#0C5E14] leading-snug">Tout est en ordre</p>
                  <p className="text-xs text-[#0C5E14]/85 mt-0.5 leading-relaxed">
                    Aucun appel en attente, aucune relance ni échéance urgente aujourd’hui.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#DFE0E1]/70">
              {unmarkedSessionsToday.map((alert) => (
                <div
                  key={`unmarked:${alert.group.id}:${alert.date}`}
                  className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 bg-[#FFF8EB]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-[#FFF3E6] text-[#B84A00] inline-flex items-center justify-center shrink-0">
                      <CalendarCheck className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#202A55] truncate">
                        Appel à faire · {alert.group.code}
                      </p>
                      <p className="text-xs text-[#525B76] tabular-nums mt-0.5">
                        {alert.startTime}–{alert.endTime} · {alert.unmarkedCount} élève(s)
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
                    className="cs-btn-primary min-h-[44px] px-4 text-xs shrink-0"
                  >
                    Pointer
                  </button>
                </div>
              ))}

              {approachingRows.slice(0, 3).map((row) => {
                const waHref = buildWhatsAppUrl(row.student.guardianPhone, buildPreDueMessage(row));
                return (
                  <div
                    key={row.invoice.id}
                    className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-[#F0F4FD] text-[#063199] inline-flex items-center justify-center shrink-0">
                        <CalendarClock className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#202A55] truncate">
                          {row.student.firstName} {row.student.lastName}
                        </p>
                        <p className="text-xs text-[#525B76] tabular-nums mt-0.5">
                          Échéance dans {row.daysLeft} j · {formatFCFA(row.invoice.remainingAmount)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {waHref && (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="cs-btn-secondary min-h-[44px] px-3 text-xs text-[#0C7516]"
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
                <button
                  type="button"
                  onClick={() =>
                    onOpenApproachingSignals ? onOpenApproachingSignals() : onNavigate('finances')
                  }
                  className="w-full px-4 sm:px-5 py-3 text-left text-xs font-semibold text-[#063199] hover:bg-[#F5F6F9] flex items-center justify-between cursor-pointer min-h-[44px]"
                >
                  <span>Voir toutes les échéances à venir ({approachingRows.length})</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}

              {recentAbsences.slice(0, 2).map((abs) => {
                const absMsg = `Bonjour ${abs.student.guardianName},\nInformation ${centerSettings?.centerName || 'CAP SAVOIR'} : ${abs.student.firstName} ${abs.student.lastName} était absent(e) le ${formatDateFr(abs.attendance.date)}. Tout va bien ?`;
                const waAbs = buildWhatsAppUrl(abs.student.guardianPhone, absMsg);
                return (
                  <div
                    key={`abs:${abs.attendance.id}`}
                    className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-[#FEF2F2] text-[#B42318] inline-flex items-center justify-center shrink-0">
                        <UserX className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#202A55] truncate">
                          Absent · {abs.student.firstName} {abs.student.lastName}
                        </p>
                        <p className="text-xs text-[#525B76] tabular-nums">
                          {formatDateFr(abs.attendance.date)}
                          {abs.group ? ` · ${abs.group.code}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {waAbs && (
                        <a
                          href={waAbs}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="cs-btn-secondary min-h-[44px] px-3 text-xs text-[#0C7516]"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          Prévenir
                        </a>
                      )}
                      {onOpenStudentDossier && (
                        <button
                          type="button"
                          onClick={() => onOpenStudentDossier(abs.student.id, 'chronologie')}
                          className="cs-btn-secondary min-h-[44px] px-3 text-xs hidden sm:inline-flex"
                        >
                          Fiche
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {promisesDueOrOverdue.length > 0 && (
                <button
                  type="button"
                  onClick={() => (onOpenPromises ? onOpenPromises() : onNavigate('finances'))}
                  className="w-full text-left px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F5F6F9] transition-colors cursor-pointer min-h-[56px]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-[#FFF3E6] text-[#B84A00] inline-flex items-center justify-center shrink-0">
                      <Wallet className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#202A55]">
                        Promesses de paiement ({promisesDueOrOverdue.length})
                      </p>
                      <p className="text-xs text-[#525B76] tabular-nums">
                        {formatFCFA(
                          promisesDueOrOverdue.reduce((acc, p) => acc + p.promisedAmount, 0)
                        )}{' '}
                        attendus
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#525B76] shrink-0" />
                </button>
              )}

              {(lateCount > 0 || suspendedCount > 0) && (
                <button
                  type="button"
                  onClick={() => (onOpenUnpaid ? onOpenUnpaid() : onNavigate('finances'))}
                  className="w-full text-left px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F5F6F9] transition-colors cursor-pointer min-h-[56px]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-[#FEF2F2] text-[#B42318] inline-flex items-center justify-center shrink-0">
                      <AlertTriangle className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#202A55]">
                        Retards de paiement ({lateCount})
                      </p>
                      {suspendedCount > 0 && (
                        <p className="text-xs text-[#525B76] tabular-nums">
                          {suspendedCount} élève(s) suspendu(s)
                        </p>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#525B76] shrink-0" />
                </button>
              )}

              {followUpsDue.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('prospects')}
                  className="w-full text-left px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F5F6F9] transition-colors cursor-pointer min-h-[56px]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-[#F0F4FD] text-[#063199] inline-flex items-center justify-center shrink-0">
                      <PhoneCall className="w-4 h-4" />
                    </span>
                    <p className="text-sm font-semibold text-[#202A55]">
                      Prospects à rappeler ({followUpsDue.length})
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#525B76] shrink-0" />
                </button>
              )}
            </div>
          )}
        </SectionCard>

        {/* Right: Structured Schedule, Groups & Quick Shortcuts */}
        <div className="lg:col-span-5 space-y-4">
          <SectionCard
            title="Prochains cours"
            icon={<Clock className="w-4 h-4" />}
            noPadding
            action={
              <button
                type="button"
                onClick={() => onNavigate('groupes')}
                className="text-xs font-semibold text-[#063199] hover:text-[#202A55] cursor-pointer min-h-[36px] px-1 inline-flex items-center gap-0.5"
              >
                Tout voir
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            }
          >
            {upcomingCourses.length === 0 ? (
              <p className="px-5 py-4 text-sm text-[#525B76]">Aucun cours prévu aujourd’hui ni demain.</p>
            ) : (
              <div className="p-3 sm:p-4 space-y-2.5">
                {upcomingCourses.slice(0, 4).map((c) => {
                  const isToday = c.date === today;
                  return (
                    <div
                      key={`${c.date}:${c.group.id}`}
                      className="rounded-xl border border-[#DFE0E1]/90 bg-[#F5F6F9]/55 px-3.5 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-10 h-10 rounded-xl inline-flex items-center justify-center text-xs font-extrabold shrink-0 ${
                            isToday
                              ? 'bg-[#FFF3E6] text-[#B84A00]'
                              : 'bg-[#F0F4FD] text-[#063199]'
                          }`}
                        >
                          {c.group.code}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-sm font-bold text-[#202A55] truncate">
                              {c.group.name}
                            </p>
                            <span
                              className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                                isToday
                                  ? 'bg-[#FFF3E6] text-[#8A3700]'
                                  : 'bg-[#F0F4FD] text-[#063199]'
                              }`}
                            >
                              {isToday ? 'Aujourd’hui' : 'Demain'}
                            </span>
                          </div>
                          <p className="text-xs text-[#525B76] tabular-nums mt-0.5">
                            {c.startTime}–{c.endTime}
                            {c.room ? ` · ${c.room}` : ''}
                          </p>
                        </div>
                      </div>
                      {isToday && onOpenAttendanceSession && (
                        <button
                          type="button"
                          onClick={() => onOpenAttendanceSession(c.date, c.group.id)}
                          className="cs-btn-primary min-h-[40px] px-3.5 text-xs shrink-0"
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

          <SectionCard
            title="Groupes"
            icon={<Layers className="w-4 h-4" />}
            action={
              <button
                type="button"
                onClick={() => onNavigate('groupes')}
                className="text-xs font-semibold text-[#063199] hover:text-[#202A55] cursor-pointer min-h-[36px] px-1 inline-flex items-center gap-0.5"
              >
                Gérer
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            }
          >
            {activeGroups.length === 0 ? (
              <p className="text-sm text-[#525B76]">Aucun groupe actif pour le moment.</p>
            ) : (
              <div className="space-y-3">
                {activeGroups.slice(0, 5).map((g) => {
                  const count = groupStudentCount.get(g.id) || 0;
                  const pct =
                    g.capacity > 0 ? Math.min(100, Math.round((count / g.capacity) * 100)) : 0;
                  return (
                    <div key={g.id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[11px] font-extrabold text-[#202A55] bg-[#F0F4FD] border border-[#5288EE]/20 rounded-md px-1.5 py-0.5 shrink-0">
                            {g.code}
                          </span>
                          <span className="text-xs font-semibold text-[#202A55] truncate">
                            {g.name}
                          </span>
                        </div>
                        <span className="text-xs tabular-nums font-bold text-[#202A55] shrink-0">
                          {count} / {g.capacity}
                          <span className="text-[#525B76] font-medium ml-1.5">({pct}%)</span>
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#F5F6F9] border border-[#DFE0E1]/60 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct >= 90 ? 'bg-[#F47214]' : 'bg-[#129D20]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          {/* Shortcut Cards: Dépenses & Rapports */}
          <div className="grid grid-cols-2 gap-3">
            {onOpenExpensesTab && (
              <button
                type="button"
                onClick={onOpenExpensesTab}
                className="cs-panel min-h-[64px] p-3.5 flex items-center justify-between gap-2 text-left hover:border-[#F47214]/60 hover:bg-[#FFF8EB]/50 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-[#FFF3E6] text-[#B84A00] inline-flex items-center justify-center shrink-0">
                    <Receipt className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#202A55] leading-tight truncate">Dépenses</p>
                    <p className="text-[11px] text-[#525B76] truncate">Sorties & frais</p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#525B76] shrink-0 hidden sm:block" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('rapports')}
              className={`cs-panel min-h-[64px] p-3.5 flex items-center justify-between gap-2 text-left hover:border-[#5288EE]/60 hover:bg-[#F0F4FD]/50 transition-colors cursor-pointer ${
                !onOpenExpensesTab ? 'col-span-2' : ''
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-[#F0F4FD] text-[#063199] inline-flex items-center justify-center shrink-0">
                  <BarChart3 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#202A55] leading-tight truncate">Rapports</p>
                  <p className="text-[11px] text-[#525B76] truncate">Bilans & exports</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#525B76] shrink-0 hidden sm:block" />
            </button>
          </div>
        </div>
      </div>

      {/* Compact Backup Card */}
      <footer className="cs-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-[#F0F4FD] text-[#202A55] inline-flex items-center justify-center shrink-0">
            <HardDrive className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#202A55]">Sauvegarde de sécurité</p>
            <p className="text-xs text-[#525B76] tabular-nums truncate">
              {centerSettings?.lastSuccessfulBackupAt
                ? `Dernière copie : ${centerSettings.lastSuccessfulBackupAt}`
                : driveTokenActive
                  ? 'Google Drive prêt'
                  : 'Aucune copie enregistrée'}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={backupInProgress}
          onClick={handleQuickBackup}
          className="cs-btn-secondary min-h-[40px] px-4 text-xs shrink-0 disabled:opacity-50"
        >
          <HardDrive className="w-3.5 h-3.5" />
          {backupInProgress ? 'Sauvegarde...' : 'Sauvegarder'}
        </button>
      </footer>
    </div>
  );
};
