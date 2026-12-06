import React, { useMemo } from 'react';
import {
  Wallet,
  HardDrive,
  UserPlus,
  CalendarCheck,
  ArrowUpRight,
  BellRing,
  MessageCircle,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { diffDaysIso, formatDateFr, formatFCFA, getCurrentAbidjanDate } from '../engine/abidjanDate';
import {
  computeUpcomingCycleForStudent,
  evaluateStudentDebtStanding,
  isInvoiceApproachingDue,
  normalizePreBillingLeadDays,
} from '../engine/billingEngine';
import { computeCollectionRatePercent, computeFinancialReport } from '../engine/financeEngine';
import { computeAttendanceStats, isAbandonedProspectStage } from '../engine/groupEngine';
import { buildWhatsAppUrl } from '../lib/whatsapp';
import type { WorkspaceTab } from '../components/AppShell';
import { ACADEMIC_LEVELS } from '../types/domain';

interface DashboardViewProps {
  onNavigate: (tab: WorkspaceTab) => void;
  onOpenPaymentForStudent?: (studentId: string) => void;
  onOpenApproachingSignals?: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigate,
  onOpenPaymentForStudent,
  onOpenApproachingSignals,
}) => {
  const {
    students,
    groups,
    sessions,
    attendances,
    invoices,
    payments,
    refunds,
    expenses,
    otherRevenues,
    prospects,
    tuitionRates,
    rateHistory,
    centerSettings,
    driveTokenActive,
    backupInProgress,
    runManualDriveBackup,
    runBillingGenerationForAll,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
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

  const levelStudentCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of activeStudents) {
      counts.set(s.level, (counts.get(s.level) || 0) + 1);
    }
    return counts;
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
            leadDays
          ),
        }))
        .filter(
          (x): x is { student: (typeof activeStudents)[number]; nextCycle: NonNullable<typeof x.nextCycle> } =>
            Boolean(x.nextCycle && x.nextCycle.daysUntilTrigger <= 7)
        )
        .sort((a, b) => a.nextCycle.triggerDate.localeCompare(b.nextCycle.triggerDate)),
    [activeStudents, invoicesByStudentId, tuitionRates, rateHistory, today, leadDays]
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
          ? `${n} nouvelle(s) échéance(s) mensuelle(s) générée(s) jusqu’au ${formatDateFr(today)}.`
          : 'Toutes les échéances mensuelles à date sont déjà à jour.'
      );
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Erreur lors de la vérification des échéances.');
    }
  };

  const handleQuickBackup = async () => {
    try {
      const rec = await runManualDriveBackup();
      setActionMsg(`Sauvegarde Google Drive réussie : ${rec.fileName} (${rec.recordCount} enregistrements).`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Échec de la sauvegarde Google Drive.');
    }
  };

  const collectionRatePct = computeCollectionRatePercent(monthReport);

  return (
    <div className="space-y-6">
      {/* Compact Executive Header */}
      <section className="cs-hero px-5 py-4 sm:px-6 sm:py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-[#DCE8F0] tabular-nums">
            {formatDateFr(today)} · Africa/Abidjan
          </p>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
            {centerSettings?.centerName || 'CAP SAVOIR'}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('finances')}
          className="cs-btn-cta min-h-[44px] px-4 text-xs self-start sm:self-auto"
        >
          <Wallet className="w-4 h-4" />
          Nouvel encaissement
        </button>
      </section>

      {actionMsg && (
        <div className="cs-info-box px-4 py-3 text-xs flex items-center justify-between gap-3">
          <span>{actionMsg}</span>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            className="min-h-[36px] text-[#172B46] hover:underline font-bold cursor-pointer shrink-0"
          >
            Fermer
          </button>
        </div>
      )}

      {/* 4 Essential KPIs */}
      <section className="cs-panel grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#172B46]/10 overflow-hidden">
        <div className="p-4 sm:p-5 bg-[#DCE8F0]/40 flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-[#29445F]">Encaissé net (mois)</p>
            <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-[#27856F] tabular-nums">
              {formatFCFA(monthReport.netTuitionCashIn)}
            </p>
          </div>
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-[#29445F] tabular-nums">
              <span>Facturé : {formatFCFA(monthReport.totalBilled)}</span>
              {collectionRatePct !== null && (
                <span className="font-bold text-[#172B46]">{collectionRatePct}%</span>
              )}
            </div>
            {collectionRatePct !== null && (
              <div className="h-1.5 rounded-full bg-white overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#27856F] transition-all"
                  style={{ width: `${collectionRatePct}%` }}
                />
              </div>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-[#29445F]">Élèves suivis</p>
            <p className="mt-1.5 text-2xl font-extrabold text-[#172B46] tabular-nums">
              {activeStudents.length}
            </p>
          </div>
          <p className="mt-3 text-xs text-[#29445F] tabular-nums">
            {suspendedStudents.length} suspendu(s) · {students.length} dossier(s)
          </p>
        </div>

        <div className="p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-[#29445F]">Créances impayées</p>
            <p
              className={`mt-1.5 text-2xl font-extrabold tabular-nums ${
                monthReport.totalOutstandingReceivables > 0 ? 'text-[#c85e1b]' : 'text-[#27856F]'
              }`}
            >
              {formatFCFA(monthReport.totalOutstandingReceivables)}
            </p>
          </div>
          <p className="mt-3 text-xs text-[#29445F] tabular-nums">
            {lateStudents.length} retard(s) ≥ J+{lateDays}
          </p>
        </div>

        <div className="p-4 sm:p-5 bg-[#E9E5F2]/30 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs font-semibold text-[#29445F]">
              <span>Assiduité (mois)</span>
              <HardDrive className="w-4 h-4 text-[#29445F]/70" />
            </div>
            <p className="mt-1.5 text-2xl font-extrabold text-[#172B46] tabular-nums">
              {monthAttendance.attendanceRatePercent}%
            </p>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 text-xs">
            <span className="text-[#29445F] truncate tabular-nums">
              {todayAttendancesCount} pointage(s) aujourd’hui
            </span>
            <button
              type="button"
              disabled={backupInProgress}
              onClick={handleQuickBackup}
              title={
                centerSettings?.lastSuccessfulBackupAt
                  ? `Dernière sauv. ${centerSettings.lastSuccessfulBackupAt}`
                  : driveTokenActive
                    ? 'Drive prêt'
                    : 'Export JSON prêt'
              }
              className="font-bold text-[#172B46] hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              {backupInProgress ? 'Envoi...' : 'Sauvegarder'}
            </button>
          </div>
        </div>
      </section>

      {/* Raccourcis rapides (2x2 mobile / 4 col desktop) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigate('eleves')}
          className="rounded-2xl bg-[#172B46] text-white p-4 min-h-[84px] flex items-center gap-3.5 text-left shadow-xs hover:bg-[#1f395b] active:scale-[0.99] transition cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <UserPlus className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white leading-tight">Élèves</p>
            <p className="text-[11px] text-[#DCE8F0] mt-0.5 truncate">Inscrire & dossiers</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('presences')}
          className="rounded-2xl bg-[#27856F] text-white p-4 min-h-[84px] flex items-center gap-3.5 text-left shadow-xs hover:bg-[#217460] active:scale-[0.99] transition cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <CalendarCheck className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white leading-tight">Présences</p>
            <p className="text-[11px] text-white/85 mt-0.5 truncate">Pointer les séances</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('finances')}
          className="rounded-2xl bg-[#F28A45] text-[#172B46] p-4 min-h-[84px] flex items-center gap-3.5 text-left shadow-xs hover:bg-[#ea7f39] active:scale-[0.99] transition cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-[#172B46]/12 flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4 text-[#172B46]" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-[#172B46] leading-tight">Finances</p>
            <p className="text-[11px] text-[#172B46]/85 font-semibold mt-0.5 truncate">
              Encaisser & reçus
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('prospects')}
          className="rounded-2xl bg-[#29445F] text-white p-4 min-h-[84px] flex items-center gap-3.5 text-left shadow-xs hover:bg-[#325170] active:scale-[0.99] transition cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <BellRing className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white leading-tight">Prospects</p>
            <p className="text-[11px] text-[#DCE8F0] mt-0.5 truncate tabular-nums">
              {followUpsDue.length} relance(s) due(s)
            </p>
          </div>
        </button>
      </section>

      {/* Signal J-N : Affiché uniquement s'il y a des échéances à signaler */}
      {approachingRows.length > 0 && (
        <section className="cs-panel border-[#F28A45]/55 overflow-hidden">
          <div className="px-5 py-3 bg-[#F28A45]/12 border-b border-[#F28A45]/25 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <BellRing className="w-4 h-4 text-[#c85e1b] shrink-0" />
              <h2 className="text-sm font-bold text-[#172B46] truncate">
                {approachingRows.length} échéance(s) J-{leadDays} à signaler
              </h2>
            </div>
            <button
              type="button"
              onClick={() =>
                onOpenApproachingSignals ? onOpenApproachingSignals() : onNavigate('finances')
              }
              className="text-xs font-bold text-[#172B46] hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              Tout voir →
            </button>
          </div>

          <div className="px-5 divide-y divide-[#172B46]/10">
            {approachingRows.slice(0, 3).map((row) => {
              const waHref = buildWhatsAppUrl(row.student.guardianPhone, buildPreDueMessage(row));
              return (
                <div
                  key={row.invoice.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-[#172B46] truncate">
                      {row.student.firstName} {row.student.lastName}{' '}
                      <span className="font-normal text-[#29445F] tabular-nums">
                        · Fin dans {row.daysLeft} j ({formatDateFr(row.invoice.cycleEndDate)})
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold text-[#172B46] tabular-nums mr-1">
                      {formatFCFA(row.invoice.remainingAmount)}
                    </span>
                    {waHref && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cs-btn min-h-[38px] border border-[#27856F]/35 bg-[#27856F]/10 px-2.5 text-[#27856F] hover:bg-[#27856F]/15"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp
                      </a>
                    )}
                    {onOpenPaymentForStudent && (
                      <button
                        type="button"
                        onClick={() => onOpenPaymentForStudent(row.student.id)}
                        className="cs-btn-cta min-h-[38px] px-3"
                      >
                        Encaisser
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Group Occupancy + Priorities (2-col clean layout) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Groups occupancy */}
        <div className="lg:col-span-7 cs-panel p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#172B46]">Occupation des groupes</h2>
            <button
              type="button"
              onClick={() => onNavigate('groupes')}
              className="inline-flex items-center gap-1 text-xs font-bold text-[#29445F] hover:text-[#172B46] cursor-pointer"
            >
              Gérer <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {activeGroups.length === 0 ? (
            <p className="text-sm text-[#29445F] py-2">Aucun groupe actif configuré.</p>
          ) : (
            <div className="space-y-3.5">
              {activeGroups.map((g) => {
                const count = groupStudentCount.get(g.id) || 0;
                const pct = g.capacity > 0 ? Math.min(100, Math.round((count / g.capacity) * 100)) : 0;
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
                    <div className="h-2 rounded-full bg-[#DCE8F0] overflow-hidden">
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

          {/* Compact Level Summary */}
          <div className="pt-4 border-t border-[#172B46]/10">
            <p className="text-xs font-semibold text-[#29445F] mb-2">Niveaux scolaires</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs tabular-nums">
              {ACADEMIC_LEVELS.map((lvl) => {
                const c = levelStudentCount.get(lvl) || 0;
                return (
                  <span key={lvl} className={c > 0 ? 'font-bold text-[#172B46]' : 'text-[#29445F]/55'}>
                    {lvl} : <span className={c > 0 ? 'text-[#27856F]' : ''}>{c}</span>
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* Priorités & Échéancier */}
        <div className="lg:col-span-5 cs-panel p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#172B46]">À suivre</h2>
            <button
              type="button"
              onClick={handleSyncBilling}
              className="text-xs font-bold text-[#29445F] hover:text-[#172B46] hover:underline cursor-pointer"
            >
              Vérifier échéances
            </button>
          </div>

          <div className="divide-y divide-[#172B46]/10 text-xs">
            <div className="py-3 flex items-center justify-between gap-3">
              <div>
                <p className="font-bold text-[#172B46]">Retards & Suspensions</p>
                <p className="text-[#29445F] mt-0.5 tabular-nums">
                  {lateStudents.length} retard(s) · {suspendedStudents.length} suspendu(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('finances')}
                className="cs-btn min-h-[36px] px-3 border border-[#172B46]/15 bg-[#F5F4F0] text-[#172B46] hover:bg-[#DCE8F0]/50"
              >
                Voir
              </button>
            </div>

            <div className="py-3 flex items-center justify-between gap-3">
              <div>
                <p className="font-bold text-[#172B46]">Relances prospects</p>
                <p className="text-[#29445F] mt-0.5">
                  {followUpsDue.length > 0
                    ? `${followUpsDue.length} prospect(s) à relancer`
                    : 'Aucune relance en retard'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('prospects')}
                className="cs-btn min-h-[36px] px-3 border border-[#172B46]/15 bg-[#F5F4F0] text-[#172B46] hover:bg-[#DCE8F0]/50"
              >
                Ouvrir
              </button>
            </div>

            <div className="pt-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-[#172B46]">
                  Prochains cycles (7 j) : {upcoming7Days.length}
                </p>
                <span className="font-extrabold text-[#27856F] tabular-nums">
                  {formatFCFA(upcoming7DaysTotal)}
                </span>
              </div>
              {upcoming7Days.length === 0 ? (
                <p className="text-[#29445F]">Aucune création J-{leadDays} sur les 7 prochains jours.</p>
              ) : (
                <div className="space-y-1 pt-0.5">
                  {upcoming7Days.slice(0, 3).map(({ student, nextCycle }) => (
                    <div key={student.id} className="flex items-center justify-between gap-2 text-[#172B46]">
                      <span className="truncate font-medium">
                        {student.firstName} {student.lastName}
                      </span>
                      <span className="tabular-nums shrink-0 font-semibold text-[#27856F]">
                        {formatDateFr(nextCycle.triggerDate)}
                      </span>
                    </div>
                  ))}
                  {upcoming7Days.length > 3 && (
                    <p className="text-[11px] text-[#29445F]">
                      + {upcoming7Days.length - 3} autre(s) élève(s)
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

