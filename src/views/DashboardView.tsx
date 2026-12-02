import React, { useMemo } from 'react';
import {
  Users,
  Wallet,
  AlertCircle,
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
import { computeFinancialReport } from '../engine/financeEngine';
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

  const followUpsDue = useMemo(
    () =>
      prospects.filter(
        (p) =>
          p.stage !== 'converti' &&
          p.stage !== 'sans_suite' &&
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

  const handleCopyPreDueNotice = async (
    row: (typeof approachingRows)[number]
  ) => {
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

  const collectionRatePct =
    monthReport.totalBilled > 0
      ? Math.min(100, Math.round((monthReport.netTuitionCashIn / monthReport.totalBilled) * 100))
      : null;

  return (
    <div className="space-y-6">
      {/* Header & Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0B254E]">
            Tableau de bord — {centerSettings?.centerName || 'CAP SAVOIR'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Abidjan · <strong className="tabular-nums text-slate-800">{formatDateFr(today)}</strong>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('presences')}
            className="cs-btn min-h-[44px] border border-slate-300 bg-white px-4 text-xs text-[#0B254E] hover:bg-slate-50"
          >
            <CalendarCheck className="w-4 h-4 text-[#F26B0A]" />
            Pointer les présences
          </button>
          <button
            type="button"
            onClick={() => onNavigate('finances')}
            className="cs-btn min-h-[44px] bg-[#F26B0A] px-4 text-xs text-white hover:bg-[#e06106] shadow-xs"
          >
            <Wallet className="w-4 h-4" />
            Nouvel encaissement
          </button>
        </div>
      </div>

      {actionMsg && (
        <div className="cs-panel px-4 py-3 text-xs text-slate-800 flex items-center justify-between gap-3">
          <span>{actionMsg}</span>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            className="text-slate-500 hover:text-slate-900 font-semibold cursor-pointer"
          >
            Fermer
          </button>
        </div>
      )}

      {/* Primary KPI Strip with Executive Navy Focal Anchor */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-[#0B254E] text-white p-5 shadow-[0_6px_18px_rgba(11,37,78,0.16)] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-300 text-xs font-medium">
              <span>Encaissé net réel (mois)</span>
              <Wallet className="w-4 h-4 text-[#F26B0A]" />
            </div>
            <p className="mt-2.5 text-2xl font-extrabold tracking-tight text-white tabular-nums">
              {formatFCFA(monthReport.netTuitionCashIn)}
            </p>
          </div>
          <div className="mt-3 pt-3 border-t border-white/10 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-300 tabular-nums">
              <span>Facturé : {formatFCFA(monthReport.totalBilled)}</span>
              {collectionRatePct !== null && (
                <span className="font-bold text-emerald-300">{collectionRatePct}%</span>
              )}
            </div>
            {collectionRatePct !== null && (
              <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#F26B0A] transition-all"
                  style={{ width: `${collectionRatePct}%` }}
                />
              </div>
            )}
          </div>
        </div>

        <div className="cs-panel p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Élèves suivis (actifs)</span>
              <Users className="w-4 h-4 text-[#0B254E]" />
            </div>
            <p className="mt-2.5 text-2xl font-extrabold text-[#0B254E] tabular-nums">
              {activeStudents.length}
            </p>
          </div>
          <p className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500 tabular-nums">
            {suspendedStudents.length} suspendu(s) · {students.length} dossier(s)
          </p>
        </div>

        <div className="cs-panel p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Créances impayées</span>
              <AlertCircle className="w-4 h-4 text-[#F26B0A]" />
            </div>
            <p className="mt-2.5 text-2xl font-extrabold text-[#F26B0A] tabular-nums">
              {formatFCFA(monthReport.totalOutstandingReceivables)}
            </p>
          </div>
          <p className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500 tabular-nums">
            {lateStudents.length} élève(s) en retard (≥ J+{lateDays})
          </p>
        </div>

        <div className="cs-panel p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Sauvegarde Drive</span>
              <HardDrive className="w-4 h-4 text-[#0B254E]" />
            </div>
            <p className="mt-2.5 text-sm font-bold text-slate-900">
              {centerSettings?.lastSuccessfulBackupAt
                ? centerSettings.lastSuccessfulBackupAt
                : 'Aucune sauvegarde Drive'}
            </p>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
            <span className="text-xs text-slate-500">
              {driveTokenActive ? 'Drive prêt (0 FCFA)' : 'Optionnel · Export JSON'}
            </span>
            <button
              type="button"
              disabled={backupInProgress}
              onClick={handleQuickBackup}
              className="text-xs font-semibold text-[#0B254E] hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              {backupInProgress ? 'Envoi...' : 'Sauvegarder'}
            </button>
          </div>
        </div>
      </div>

      {/* Signal J-N : Échéances créées N jours avant la fin de cycle */}
      {approachingRows.length > 0 && (
        <div className="cs-panel border-amber-300/80 overflow-hidden">
          <div className="px-5 py-4 bg-amber-50/70 border-b border-amber-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#F26B0A]/12 flex items-center justify-center shrink-0">
                <BellRing className="w-4 h-4 text-[#F26B0A]" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-[#0B254E]">
                  Signal J-{leadDays} : {approachingRows.length} échéance(s) à signaler aux parents
                </h2>
                <p className="text-xs text-slate-600">
                  Créées {leadDays} jour(s) avant la fin de cycle pour prévenir les tuteurs avant l’exigibilité.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onOpenApproachingSignals ? onOpenApproachingSignals() : onNavigate('finances')
              }
              className="cs-btn min-h-[38px] bg-[#0B254E] px-3.5 text-xs text-white hover:bg-[#0B254E]/90 self-start sm:self-auto"
            >
              Ouvrir dans Finances
            </button>
          </div>

          <div className="px-5 divide-y divide-slate-100">
            {approachingRows.slice(0, 5).map((row) => {
              const lastReminder = latestReminderByStudentId.get(row.student.id);
              const waHref = buildWhatsAppUrl(row.student.guardianPhone, buildPreDueMessage(row));
              return (
                <div
                  key={row.invoice.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                      <span>
                        {row.student.firstName} {row.student.lastName}
                      </span>
                      <span className="font-mono text-slate-500">{row.student.matricule}</span>
                      <span className="text-amber-800 font-semibold">
                        · Fin dans {row.daysLeft} j ({formatDateFr(row.invoice.cycleEndDate)})
                      </span>
                      {lastReminder && (
                        <span className="text-emerald-700 font-medium">
                          · Relancé {formatDateFr(lastReminder.reminderDate)}
                        </span>
                      )}
                    </p>
                    <p className="text-slate-500 mt-0.5 tabular-nums">
                      {row.student.guardianName} ({row.student.guardianPhone}) · Cycle{' '}
                      {formatDateFr(row.invoice.cycleStartDate)} → {formatDateFr(row.invoice.cycleEndDate)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="font-bold text-[#F26B0A] tabular-nums mr-1">
                      {formatFCFA(row.invoice.remainingAmount)}
                    </span>
                    {waHref && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cs-btn min-h-[36px] border border-emerald-300 bg-emerald-50 px-2.5 text-emerald-900 hover:bg-emerald-100"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleCopyPreDueNotice(row)}
                      className="cs-btn min-h-[36px] border border-slate-200 bg-white px-2.5 text-slate-700 hover:bg-slate-50"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedInvId === row.invoice.id ? 'Copié !' : 'Copier'}
                    </button>
                    <button
                      type="button"
                      disabled={loggingInvId === row.invoice.id}
                      onClick={() => handleQuickLogPreDueReminder(row)}
                      className="cs-btn min-h-[36px] border border-slate-200 bg-white px-2.5 text-[#0B254E] hover:bg-slate-50"
                    >
                      {loggingInvId === row.invoice.id ? 'Enreg...' : 'Relance faite'}
                    </button>
                    {onOpenPaymentForStudent && (
                      <button
                        type="button"
                        onClick={() => onOpenPaymentForStudent(row.student.id)}
                        className="cs-btn min-h-[36px] bg-[#F26B0A] px-3 text-white hover:bg-[#e06106]"
                      >
                        Encaisser
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {approachingRows.length > 5 && (
              <p className="py-3 text-xs text-slate-500">
                + {approachingRows.length - 5} autre(s) échéance(s) à signaler dans Finances.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Group Occupancy + Operational Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Groups occupancy */}
        <div className="lg:col-span-2 cs-panel p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-[#0B254E]">
                Effectifs & Taux d’occupation par groupe
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('groupes')}
                className="text-xs font-semibold text-[#0B254E] inline-flex items-center gap-1 hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                Gérer <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {activeGroups.length === 0 ? (
              <p className="text-sm text-slate-500 py-4">Aucun groupe actif configuré.</p>
            ) : (
              <div className="space-y-4">
                {activeGroups.map((g) => {
                  const count = groupStudentCount.get(g.id) || 0;
                  const pct = g.capacity > 0 ? Math.min(100, Math.round((count / g.capacity) * 100)) : 0;
                  return (
                    <div key={g.id} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs sm:text-sm">
                        <span className="font-semibold text-slate-900">
                          <span className="font-mono text-[#F26B0A] mr-1.5">{g.code}</span>
                          {g.name}
                        </span>
                        <span className="tabular-nums text-slate-600 text-xs font-semibold">
                          {count} / {g.capacity} places · {pct}%
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            pct >= 90 ? 'bg-[#F26B0A]' : 'bg-[#0B254E]'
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

          {/* Breakdown by Academic Level (unboxed surface tiles) */}
          <div className="mt-6 pt-5 border-t border-slate-100">
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-3">
              Répartition par niveau scolaire
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-2">
              {ACADEMIC_LEVELS.map((lvl) => {
                const c = levelStudentCount.get(lvl) || 0;
                return (
                  <div
                    key={lvl}
                    className="cs-inset px-2 py-2.5 text-center"
                  >
                    <p className="text-[11px] font-semibold text-slate-500">{lvl}</p>
                    <p className="text-sm font-bold text-[#0B254E] tabular-nums mt-0.5">{c}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Operational Alerts & Actions (Hairline rows, zero nested card clutter) */}
        <div className="cs-panel p-5 flex flex-col justify-between space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#0B254E] mb-2">
              Alertes & Actions rapides
            </h2>
            <div className="divide-y divide-slate-100 text-xs">
              <div className="py-3 flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-slate-900">
                    Retards & Suspensions ({lateStudents.length})
                  </p>
                  <p className="text-slate-500 mt-0.5">
                    {suspendedStudents.length} suspendu(s) à J+{suspensionDays} · {lateStudents.length} retard à J+{lateDays}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('finances')}
                  className="font-semibold text-[#F26B0A] hover:underline shrink-0 cursor-pointer"
                >
                  Voir
                </button>
              </div>

              <div className="py-3 flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-slate-900">
                    Relances prospects ({followUpsDue.length})
                  </p>
                  <p className="text-slate-500 mt-0.5">
                    {followUpsDue.length > 0
                      ? `${followUpsDue.length} prospect(s) à relancer`
                      : 'Aucune relance en retard'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('prospects')}
                  className="font-semibold text-[#0B254E] hover:underline shrink-0 cursor-pointer"
                >
                  Ouvrir
                </button>
              </div>

              <div className="py-3 flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-slate-900">Échéancier individuel</p>
                  <p className="text-slate-500 mt-0.5">
                    Vérifier les cycles dus au {formatDateFr(today)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSyncBilling}
                  className="font-semibold text-[#0B254E] hover:underline shrink-0 cursor-pointer"
                >
                  Vérifier
                </button>
              </div>

              <div className="py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-slate-900">
                    Prochains signaux J-{leadDays} (7 j) : {upcoming7Days.length}
                  </p>
                  <span className="font-bold text-[#0B254E] tabular-nums">
                    {formatFCFA(upcoming7DaysTotal)}
                  </span>
                </div>
                {upcoming7Days.length === 0 ? (
                  <p className="text-slate-500">Aucune création J-{leadDays} sur les 7 prochains jours.</p>
                ) : (
                  <div className="space-y-1">
                    {upcoming7Days.slice(0, 3).map(({ student, nextCycle }) => (
                      <p key={student.id} className="text-slate-600 flex items-center justify-between gap-2">
                        <span className="truncate">
                          {student.firstName} {student.lastName}
                        </span>
                        <span className="tabular-nums shrink-0 font-medium text-slate-700">
                          {formatDateFr(nextCycle.triggerDate)} (fin {formatDateFr(nextCycle.dueDate)})
                        </span>
                      </p>
                    ))}
                    {upcoming7Days.length > 3 && (
                      <p className="text-[11px] text-slate-500">
                        + {upcoming7Days.length - 3} autre(s) élève(s)
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('eleves')}
              className="cs-btn min-h-[42px] border border-slate-200 bg-slate-50/70 px-3 text-xs text-[#0B254E] hover:bg-slate-100"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Nouvel élève
            </button>
            <button
              type="button"
              onClick={() => onNavigate('rapports')}
              className="cs-btn min-h-[42px] border border-slate-200 bg-slate-50/70 px-3 text-xs text-[#0B254E] hover:bg-slate-100"
            >
              {monthReport.operatingResult >= 0 ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              ) : (
                <Clock className="w-3.5 h-3.5 text-amber-700" />
              )}
              Rapports
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
