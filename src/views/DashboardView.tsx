import React, { useMemo } from 'react';
import {
  Wallet,
  HardDrive,
  UserPlus,
  CalendarCheck,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  BellRing,
  Copy,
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
    parentReminders,
    tuitionRates,
    rateHistory,
    centerSettings,
    driveTokenActive,
    backupInProgress,
    runManualDriveBackup,
    runBillingGenerationForAll,
    recordParentReminder,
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

  const latestReminderByStudentId = useMemo(() => {
    const map = new Map<string, (typeof parentReminders)[number]>();
    const sorted = [...parentReminders].sort((a, b) =>
      b.reminderDateTimeAbidjan.localeCompare(a.reminderDateTimeAbidjan)
    );
    for (const r of sorted) {
      if (!map.has(r.studentId)) map.set(r.studentId, r);
    }
    return map;
  }, [parentReminders]);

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
  const [copiedInvId, setCopiedInvId] = React.useState<string | null>(null);
  const [loggingInvId, setLoggingInvId] = React.useState<string | null>(null);

  const buildPreDueMessage = (row: (typeof approachingRows)[number]) =>
    `Bonjour ${row.student.guardianName},\nInformation ${centerSettings?.centerName || 'CAP SAVOIR'} : le cycle mensuel de ${row.student.firstName} ${row.student.lastName} (${row.student.matricule}) du ${formatDateFr(row.invoice.cycleStartDate)} au ${formatDateFr(row.invoice.cycleEndDate)} arrive à terme dans ${row.daysLeft} jour(s) (le ${formatDateFr(row.invoice.cycleEndDate)}).\nMontant à prévoir (${row.invoice.invoiceNumber}) : ${formatFCFA(row.invoice.remainingAmount)}.\nMerci par avance.`;

  const handleCopyPreDueNotice = async (row: (typeof approachingRows)[number]) => {
    const msg = buildPreDueMessage(row);
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedInvId(row.invoice.id);
      setTimeout(() => setCopiedInvId(null), 2500);
    } catch {
      setActionMsg('Copie automatique bloquée par le navigateur.');
    }
  };

  const handleQuickLogPreDueReminder = async (row: (typeof approachingRows)[number]) => {
    setLoggingInvId(row.invoice.id);
    try {
      await recordParentReminder({
        studentId: row.student.id,
        invoiceIds: [row.invoice.id],
        channel: 'whatsapp',
        kind: 'pre_echeance',
        summary: `Avis pré-échéance J-${leadDays} (${row.invoice.invoiceNumber}, fin ${formatDateFr(row.invoice.cycleEndDate)}) envoyé à ${row.student.guardianName}`,
      });
      setActionMsg(`Relance enregistrée pour ${row.student.firstName} ${row.student.lastName}.`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Impossible d’enregistrer la relance.');
    } finally {
      setLoggingInvId(null);
    }
  };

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
      {/* Header & Command Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#172B46]">
            Tableau de bord — {centerSettings?.centerName || 'CAP SAVOIR'}
          </h1>
          <p className="text-xs sm:text-sm text-[#29445F] mt-0.5">
            Situation au <strong className="tabular-nums text-[#172B46]">{formatDateFr(today)}</strong> · Africa/Abidjan
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('eleves')}
            className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3.5 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
          >
            <UserPlus className="w-4 h-4 text-[#29445F]" />
            Inscrire un élève
          </button>
          <button
            type="button"
            onClick={() => onNavigate('presences')}
            className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3.5 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
          >
            <CalendarCheck className="w-4 h-4 text-[#29445F]" />
            Pointer les présences
          </button>
          <button
            type="button"
            onClick={() => onNavigate('finances')}
            className="cs-btn-cta min-h-[44px] px-4 text-xs"
          >
            <Wallet className="w-4 h-4" />
            Nouvel encaissement
          </button>
        </div>
      </div>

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

      {/* Unified Architectural 4-Column KPI Ledger Strip */}
      <section className="cs-panel grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#172B46]/10 overflow-hidden">
        {/* Focal Anchor: Net Tuition Cash In */}
        <div className="p-5 bg-[#DCE8F0]/45 flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-[#29445F]">Encaissé net réel (mois)</p>
            <p className="mt-2 text-2xl font-extrabold tracking-tight text-[#27856F] tabular-nums">
              {formatFCFA(monthReport.netTuitionCashIn)}
            </p>
          </div>
          <div className="mt-3 pt-3 border-t border-[#172B46]/10 space-y-1.5">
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

        <div className="p-5 flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-[#29445F]">Élèves suivis (actifs)</p>
            <p className="mt-2 text-2xl font-extrabold text-[#172B46] tabular-nums">
              {activeStudents.length}
            </p>
          </div>
          <p className="mt-3 pt-3 border-t border-[#172B46]/10 text-xs text-[#29445F] tabular-nums">
            {suspendedStudents.length} suspendu(s) · {students.length} dossier(s)
          </p>
        </div>

        <div className="p-5 flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-[#29445F]">Créances impayées</p>
            <p
              className={`mt-2 text-2xl font-extrabold tabular-nums ${
                monthReport.totalOutstandingReceivables > 0 ? 'text-[#172B46]' : 'text-[#27856F]'
              }`}
            >
              {formatFCFA(monthReport.totalOutstandingReceivables)}
            </p>
          </div>
          <p className="mt-3 pt-3 border-t border-[#172B46]/10 text-xs text-[#29445F] tabular-nums">
            {lateStudents.length} élève(s) en retard (≥ J+{lateDays})
          </p>
        </div>

        <div className="p-5 bg-[#E9E5F2]/35 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs font-semibold text-[#29445F]">
              <span>Assiduité (mois) & Sauvegarde</span>
              <HardDrive className="w-4 h-4 text-[#29445F]/70" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-[#172B46] tabular-nums">
              {monthAttendance.attendanceRatePercent}%
            </p>
            <p className="text-[11px] text-[#29445F] mt-0.5 tabular-nums">
              {todayAttendancesCount} pointage(s) aujourd’hui · {monthAttendance.realizedSessions} séance(s)
            </p>
          </div>
          <div className="mt-3 pt-3 border-t border-[#172B46]/10 flex items-center justify-between gap-2 text-xs">
            <span className="text-[#29445F] truncate">
              {centerSettings?.lastSuccessfulBackupAt
                ? `Sauv. ${centerSettings.lastSuccessfulBackupAt}`
                : driveTokenActive
                  ? 'Drive prêt'
                  : 'Export JSON prêt'}
            </span>
            <button
              type="button"
              disabled={backupInProgress}
              onClick={handleQuickBackup}
              className="font-bold text-[#172B46] hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              {backupInProgress ? 'Envoi...' : 'Sauvegarder'}
            </button>
          </div>
        </div>
      </section>

      {/* Signal J-N : Échéances créées N jours avant la fin de cycle */}
      {approachingRows.length > 0 && (
        <section className="cs-panel border-[#F28A45]/60 overflow-hidden">
          <div className="px-5 py-3.5 bg-[#F28A45]/12 border-b border-[#F28A45]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <BellRing className="w-4 h-4 text-[#172B46] shrink-0" />
              <div>
                <h2 className="text-sm font-bold text-[#172B46]">
                  Signal J-{leadDays} : {approachingRows.length} échéance(s) à signaler aux parents
                </h2>
                <p className="text-xs text-[#29445F]">
                  Échéances générées {leadDays} jour(s) avant la fin de cycle pour prévenir les tuteurs.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onOpenApproachingSignals ? onOpenApproachingSignals() : onNavigate('finances')
              }
              className="cs-btn-primary min-h-[44px] sm:min-h-[38px] px-3.5 text-xs self-start sm:self-auto"
            >
              Ouvrir dans Finances
            </button>
          </div>

          <div className="px-5 divide-y divide-[#172B46]/10">
            {approachingRows.slice(0, 5).map((row) => {
              const lastReminder = latestReminderByStudentId.get(row.student.id);
              const waHref = buildWhatsAppUrl(row.student.guardianPhone, buildPreDueMessage(row));
              return (
                <div
                  key={row.invoice.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-[#172B46] flex items-center gap-1.5 flex-wrap">
                      <span>
                        {row.student.firstName} {row.student.lastName}
                      </span>
                      <span className="font-mono text-[#29445F] font-normal">{row.student.matricule}</span>
                      <span className="text-[#172B46] font-semibold">
                        · Fin dans {row.daysLeft} j ({formatDateFr(row.invoice.cycleEndDate)})
                      </span>
                      {lastReminder && (
                        <span className="text-[#27856F] font-semibold">
                          · Relancé {formatDateFr(lastReminder.reminderDate)}
                        </span>
                      )}
                    </p>
                    <p className="text-[#29445F] mt-0.5 tabular-nums">
                      {row.student.guardianName} ({row.student.guardianPhone}) · Cycle{' '}
                      {formatDateFr(row.invoice.cycleStartDate)} → {formatDateFr(row.invoice.cycleEndDate)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="font-bold text-[#172B46] tabular-nums mr-1">
                      {formatFCFA(row.invoice.remainingAmount)}
                    </span>
                    {waHref && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cs-btn min-h-[44px] sm:min-h-[38px] border border-[#27856F]/35 bg-[#27856F]/10 px-3 text-[#27856F] hover:bg-[#27856F]/15"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleCopyPreDueNotice(row)}
                      className="cs-btn min-h-[44px] sm:min-h-[38px] border border-[#29445F]/25 bg-white px-3 text-[#172B46] hover:bg-[#DCE8F0]/40"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedInvId === row.invoice.id ? 'Copié !' : 'Copier'}
                    </button>
                    <button
                      type="button"
                      disabled={loggingInvId === row.invoice.id}
                      onClick={() => handleQuickLogPreDueReminder(row)}
                      className="cs-btn min-h-[44px] sm:min-h-[38px] border border-[#29445F]/25 bg-white px-3 text-[#172B46] hover:bg-[#DCE8F0]/40"
                    >
                      {loggingInvId === row.invoice.id ? 'Enreg...' : 'Relance faite'}
                    </button>
                    {onOpenPaymentForStudent && (
                      <button
                        type="button"
                        onClick={() => onOpenPaymentForStudent(row.student.id)}
                        className="cs-btn-cta min-h-[44px] sm:min-h-[38px] px-3.5"
                      >
                        Encaisser
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {approachingRows.length > 5 && (
              <p className="py-3 text-xs text-[#29445F]">
                + {approachingRows.length - 5} autre(s) échéance(s) à signaler dans Finances.
              </p>
            )}
          </div>
        </section>
      )}

      {/* Group Occupancy + Operational Priorities */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
        {/* Groups occupancy */}
        <div className="lg:col-span-2 cs-panel p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-[#172B46]">
                Effectifs & Taux d’occupation par groupe
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('groupes')}
                className="min-h-[36px] text-xs font-bold text-[#172B46] inline-flex items-center gap-1 hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                Gérer <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {activeGroups.length === 0 ? (
              <p className="text-sm text-[#29445F] py-4">Aucun groupe actif configuré.</p>
            ) : (
              <div className="space-y-4">
                {activeGroups.map((g) => {
                  const count = groupStudentCount.get(g.id) || 0;
                  const pct = g.capacity > 0 ? Math.min(100, Math.round((count / g.capacity) * 100)) : 0;
                  return (
                    <div key={g.id} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs sm:text-sm">
                        <span className="font-semibold text-[#172B46]">
                          <span className="font-mono text-[#29445F] mr-1.5 font-bold">{g.code}</span>
                          {g.name}
                        </span>
                        <span className="tabular-nums text-[#29445F] text-xs font-semibold">
                          {count} / {g.capacity} places · {pct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#DCE8F0] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct >= 90 ? 'bg-[#F28A45]' : 'bg-[#172B46]'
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

          {/* Hairline Level Matrix */}
          <div className="mt-6 pt-5 border-t border-[#172B46]/10">
            <p className="text-xs font-semibold text-[#29445F] mb-2.5">
              Répartition par niveau scolaire
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 divide-x divide-y md:divide-y-0 divide-[#172B46]/10 border border-[#172B46]/12 rounded-lg bg-[#F5F4F0]/60 overflow-hidden">
              {ACADEMIC_LEVELS.map((lvl) => {
                const c = levelStudentCount.get(lvl) || 0;
                return (
                  <div key={lvl} className="px-2 py-2 text-center">
                    <p className="text-[11px] font-semibold text-[#29445F]">{lvl}</p>
                    <p className="text-sm font-bold text-[#172B46] tabular-nums mt-0.5">{c}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Operational Priorities */}
        <div className="cs-panel p-5 flex flex-col justify-between space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#172B46] mb-2">
              Priorités & Actions rapides
            </h2>
            <div className="divide-y divide-[#172B46]/10 text-xs">
              <div className="py-3 flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold text-[#172B46]">
                    Retards & Suspensions ({lateStudents.length})
                  </p>
                  <p className="text-[#29445F] mt-0.5 tabular-nums">
                    {suspendedStudents.length} suspendu(s) à J+{suspensionDays} · {lateStudents.length} retard à J+{lateDays}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('finances')}
                  className="font-bold text-[#172B46] hover:underline shrink-0 cursor-pointer"
                >
                  Voir
                </button>
              </div>

              <div className="py-3 flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold text-[#172B46]">
                    Relances prospects ({followUpsDue.length})
                  </p>
                  <p className="text-[#29445F] mt-0.5">
                    {followUpsDue.length > 0
                      ? `${followUpsDue.length} prospect(s) à relancer`
                      : 'Aucune relance en retard'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('prospects')}
                  className="font-bold text-[#172B46] hover:underline shrink-0 cursor-pointer"
                >
                  Ouvrir
                </button>
              </div>

              <div className="py-3 flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold text-[#172B46]">Échéancier individuel</p>
                  <p className="text-[#29445F] mt-0.5 tabular-nums">
                    Vérifier les cycles dus au {formatDateFr(today)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSyncBilling}
                  className="font-bold text-[#172B46] hover:underline shrink-0 cursor-pointer"
                >
                  Vérifier
                </button>
              </div>

              <div className="py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-[#172B46]">
                    Prochains signaux J-{leadDays} (7 j) : {upcoming7Days.length}
                  </p>
                  <span className="font-bold text-[#27856F] tabular-nums">
                    {formatFCFA(upcoming7DaysTotal)}
                  </span>
                </div>
                {upcoming7Days.length === 0 ? (
                  <p className="text-[#29445F]">Aucune création J-{leadDays} sur les 7 prochains jours.</p>
                ) : (
                  <div className="space-y-1">
                    {upcoming7Days.slice(0, 3).map(({ student, nextCycle }) => (
                      <p key={student.id} className="text-[#29445F] flex items-center justify-between gap-2">
                        <span className="truncate">
                          {student.firstName} {student.lastName}
                        </span>
                        <span className="tabular-nums shrink-0 font-semibold text-[#172B46]">
                          {formatDateFr(nextCycle.triggerDate)} (fin {formatDateFr(nextCycle.dueDate)})
                        </span>
                      </p>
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

          <div className="pt-3 border-t border-[#172B46]/10 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('eleves')}
              className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
            >
              <UserPlus className="w-3.5 h-3.5 text-[#172B46]" />
              Nouvel élève
            </button>
            <button
              type="button"
              onClick={() => onNavigate('rapports')}
              className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
            >
              {monthReport.operatingResult >= 0 ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#27856F]" />
              ) : (
                <Clock className="w-3.5 h-3.5 text-[#F28A45]" />
              )}
              Rapports
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
