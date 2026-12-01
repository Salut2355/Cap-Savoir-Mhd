import React from 'react';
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
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { formatDateFr, formatFCFA, getCurrentAbidjanDate } from '../engine/abidjanDate';
import { evaluateStudentDebtStanding } from '../engine/billingEngine';
import { computeFinancialReport } from '../engine/financeEngine';
import type { WorkspaceTab } from '../components/AppShell';
import { ACADEMIC_LEVELS } from '../types/domain';

interface DashboardViewProps {
  onNavigate: (tab: WorkspaceTab) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate }) => {
  const {
    students,
    groups,
    invoices,
    payments,
    refunds,
    expenses,
    otherRevenues,
    prospects,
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

  const activeStudents = students.filter(
    (s) => s.status === 'actif' || s.status === 'inscrit' || s.status === 'suspendu'
  );
  const suspendedStudents = students.filter((s) => s.status === 'suspendu');

  const lateStudents = activeStudents.filter((s) => {
    const standing = evaluateStudentDebtStanding(
      invoices.filter((i) => i.studentId === s.id),
      today,
      lateDays,
      suspensionDays
    );
    return standing.isLate;
  });

  const monthReport = computeFinancialReport({
    invoices,
    payments,
    refunds,
    expenses,
    otherRevenues,
    dateStart: monthStart,
    dateEnd: today,
  });

  const followUpsDue = prospects.filter(
    (p) =>
      p.stage !== 'converti' &&
      p.stage !== 'sans_suite' &&
      p.nextFollowUpDate &&
      p.nextFollowUpDate <= today
  );

  const activeGroups = groups.filter((g) => !g.isArchived);

  const [actionMsg, setActionMsg] = React.useState<string | null>(null);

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

  return (
    <div className="space-y-6">
      {/* Header & Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0B254E]">
            Tableau de bord — {centerSettings?.centerName || 'CAP SAVOIR'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Date de référence Abidjan : <strong className="tabular-nums">{formatDateFr(today)}</strong>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('presences')}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#0B254E] hover:bg-slate-50 cursor-pointer"
          >
            <CalendarCheck className="w-4 h-4 text-[#F26B0A]" />
            Pointer les présences
          </button>
          <button
            type="button"
            onClick={() => onNavigate('finances')}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[#F26B0A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F26B0A]/90 cursor-pointer"
          >
            <Wallet className="w-4 h-4" />
            Nouvel encaissement
          </button>
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-800 flex items-center justify-between gap-3">
          <span>{actionMsg}</span>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            className="text-slate-400 hover:text-slate-700 font-semibold"
          >
            Fermer
          </button>
        </div>
      )}

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Élèves suivis (actifs / inscrits)</span>
            <Users className="w-4 h-4 text-[#0B254E]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#0B254E] tabular-nums">
            {activeStudents.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {suspendedStudents.length} suspendu(s) · {students.length} total dossier(s)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Encaissé net réel (mois en cours)</span>
            <Wallet className="w-4 h-4 text-emerald-700" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums">
            {formatFCFA(monthReport.netTuitionCashIn)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Facturé ce mois : {formatFCFA(monthReport.totalBilled)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Créances impayées totales</span>
            <AlertCircle className="w-4 h-4 text-[#F26B0A]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#F26B0A] tabular-nums">
            {formatFCFA(monthReport.totalOutstandingReceivables)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {lateStudents.length} élève(s) en retard (≥ J+{lateDays})
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Sauvegarde Google Drive</span>
            <HardDrive className="w-4 h-4 text-[#0B254E]" />
          </div>
          <p className="mt-2 text-sm font-bold text-slate-900">
            {centerSettings?.lastSuccessfulBackupAt
              ? centerSettings.lastSuccessfulBackupAt
              : 'Aucune sauvegarde Drive'}
          </p>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-xs text-slate-500">
              {driveTokenActive ? 'Drive connecté (0 FCFA)' : 'Connexion Drive requise'}
            </span>
            <button
              type="button"
              disabled={backupInProgress}
              onClick={handleQuickBackup}
              className="text-xs font-semibold text-[#0B254E] underline hover:no-underline cursor-pointer"
            >
              {backupInProgress ? 'Envoi...' : 'Sauvegarder'}
            </button>
          </div>
        </div>
      </div>

      {/* Group Occupancy + Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Groups occupancy */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-[#0B254E]">
              Effectifs & Taux d’occupation par groupe
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('groupes')}
              className="text-xs font-semibold text-[#0B254E] inline-flex items-center gap-1 hover:underline cursor-pointer"
            >
              Gérer les groupes <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {activeGroups.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">Aucun groupe actif configuré.</p>
          ) : (
            <div className="space-y-3.5">
              {activeGroups.map((g) => {
                const count = activeStudents.filter((s) => s.groupId === g.id).length;
                const pct = g.capacity > 0 ? Math.min(100, Math.round((count / g.capacity) * 100)) : 0;
                return (
                  <div key={g.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs sm:text-sm">
                      <span className="font-semibold text-slate-900">
                        {g.code} — {g.name}
                      </span>
                      <span className="tabular-nums text-slate-600 font-medium">
                        {count} / {g.capacity} places ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-[#0B254E] rounded-full transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Breakdown by Academic Level */}
          <div className="mt-6 pt-5 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">
              Répartition par niveau scolaire
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-2">
              {ACADEMIC_LEVELS.map((lvl) => {
                const c = activeStudents.filter((s) => s.level === lvl).length;
                return (
                  <div
                    key={lvl}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-center"
                  >
                    <p className="text-[11px] font-semibold text-slate-500">{lvl}</p>
                    <p className="text-sm font-bold text-[#0B254E] tabular-nums mt-0.5">{c}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Operational Alerts & Actions */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between space-y-5">
          <div>
            <h2 className="text-base font-bold text-[#0B254E] mb-4">
              Alertes & Actions rapides
            </h2>
            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-slate-900">
                    Retards & Suspensions ({lateStudents.length})
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    {suspendedStudents.length} suspendu(s) à J+{suspensionDays} · {lateStudents.length} en retard à J+{lateDays}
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

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-slate-900">
                    Relances prospects ({followUpsDue.length})
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    {followUpsDue.length > 0
                      ? `${followUpsDue.length} prospect(s) à relancer aujourd’hui ou en retard`
                      : 'Aucune relance en retard aujourd’hui'}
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

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-slate-900">Échéancier individuel</p>
                  <p className="text-slate-600 mt-0.5">
                    Vérifier et générer les cycles mensuels dus au {formatDateFr(today)}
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
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('eleves')}
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0B254E] hover:bg-slate-50 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Nouvel élève
            </button>
            <button
              type="button"
              onClick={() => onNavigate('rapports')}
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0B254E] hover:bg-slate-50 cursor-pointer"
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
