import React, { useState } from 'react';
import {
  HardDrive,
  Shield,
  Smartphone,
  Lock,
  Upload,
  Download,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  UserPlus,
  Ban,
} from 'lucide-react';
import { useCapSavoir, type RestoreComparisonSummary } from '../context/CapSavoirContext';
import { formatDateFr, formatFCFA, getCurrentAbidjanDate } from '../engine/abidjanDate';
import { INITIAL_TUITION_RATES } from '../engine/billingEngine';
import type { BackupEnvelope } from '../lib/driveBackup';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { ACADEMIC_LEVELS, type AcademicLevel } from '../types/domain';

export const SettingsView: React.FC = () => {
  const {
    user,
    deviceId,
    centerSettings,
    tuitionRates,
    rateHistory,
    authorizedUsers,
    devices,
    backupRecords,
    pinConfig,
    driveTokenActive,
    driveBackups,
    backupInProgress,
    updateCenterSettings,
    updateTuitionRate,
    addAuthorizedUser,
    toggleAuthorizedUserStatus,
    revokeDevice,
    cutAllSessionsGlobally,
    configurePin,
    removePin,
    connectDriveAndRefresh,
    runManualDriveBackup,
    downloadFullJsonBackup,
    previewRestoreFromJson,
    previewRestoreFromDriveFile,
    executeVerifiedRestore,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();

  // Center form
  const [centerName, setCenterName] = useState(centerSettings?.centerName || 'CAP SAVOIR');
  const [phone, setPhone] = useState(centerSettings?.phone || '');
  const [address, setAddress] = useState(centerSettings?.address || '');
  const [lateDays, setLateDays] = useState(centerSettings?.lateDays || 5);
  const [suspensionDays, setSuspensionDays] = useState(centerSettings?.suspensionDays || 15);
  const [centerMsg, setCenterMsg] = useState<string | null>(null);

  // Rate edit
  const [rateLevel, setRateLevel] = useState<AcademicLevel>('CP1');
  const [rateAmount, setRateAmount] = useState<number>(INITIAL_TUITION_RATES.CP1);
  const [rateEffectDate, setRateEffectDate] = useState(today);
  const [rateReason, setRateReason] = useState('');
  const [rateMsg, setRateMsg] = useState<string | null>(null);

  // PIN form
  const [pinInput, setPinInput] = useState('');
  const [pinTimeout, setPinTimeout] = useState(5);
  const [pinMsg, setPinMsg] = useState<string | null>(null);

  // Authorized user form
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<'staff' | 'owner'>('staff');
  const [secMsg, setSecMsg] = useState<string | null>(null);
  const [confirmCutSessions, setConfirmCutSessions] = useState(false);

  // Backup / Restore
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backupErr, setBackupErr] = useState<string | null>(null);
  const [pendingRestoreEnv, setPendingRestoreEnv] = useState<BackupEnvelope | null>(null);
  const [restoreResult, setRestoreResult] = useState<RestoreComparisonSummary | null>(null);
  const [restoring, setRestoring] = useState(false);

  const handleSaveCenter = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateCenterSettings({ centerName, phone, address, lateDays, suspensionDays });
    setCenterMsg('Paramètres du centre mis à jour.');
  };

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateTuitionRate({
      level: rateLevel,
      newAmount: rateAmount,
      effectiveFromDate: rateEffectDate,
      reason: rateReason,
    });
    setRateMsg(`Tarif ${rateLevel} mis à jour pour les échéances à compter du ${formatDateFr(rateEffectDate)}.`);
    setRateReason('');
  };

  const handleConfigurePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinInput.length < 4) {
      setPinMsg('Le code PIN doit contenir au moins 4 chiffres.');
      return;
    }
    await configurePin(pinInput, pinTimeout);
    setPinInput('');
    setPinMsg('Verrouillage PIN local activé et clé de chiffrement AES-GCM mise à jour.');
  };

  const handleFileUploadPreview = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBackupErr(null);
    setRestoreResult(null);
    try {
      const text = await file.text();
      const env = await previewRestoreFromJson(text);
      setPendingRestoreEnv(env);
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'Fichier invalide.');
    }
  };

  const handleDriveFilePreview = async (fileId: string) => {
    setBackupErr(null);
    setRestoreResult(null);
    try {
      const env = await previewRestoreFromDriveFile(fileId);
      setPendingRestoreEnv(env);
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'Erreur lecture fichier Drive.');
    }
  };

  const handleExecuteRestore = async () => {
    if (!pendingRestoreEnv) return;
    setRestoring(true);
    setBackupErr(null);
    try {
      const summary = await executeVerifiedRestore(pendingRestoreEnv);
      setRestoreResult(summary);
      setPendingRestoreEnv(null);
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'Échec de la restauration.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-[#0B254E]">Paramètres, Sécurité & Sauvegardes</h1>
        <p className="text-xs text-slate-500">
          Tarifs par niveau, appareils autorisés, chiffrement local, sauvegardes Google Drive (0 FCFA) et restauration vérifiée.
        </p>
      </div>

      {/* SECTION 1: Google Drive Backup & Restore (Option A — 0 FCFA) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-5 h-5 text-[#0B254E]" />
            <div>
              <h2 className="text-base font-bold text-[#0B254E]">
                Sauvegarde indépendante Google Drive (0 FCFA · Rétention 30 jours)
              </h2>
              <p className="text-xs text-slate-500">
                Dernière sauvegarde réussie :{' '}
                <strong>{centerSettings?.lastSuccessfulBackupAt || 'Aucune pour le moment'}</strong>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {!driveTokenActive ? (
              <button
                type="button"
                onClick={() => connectDriveAndRefresh().catch((e) => setBackupErr(e.message))}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-[#0B254E] px-4 text-xs font-semibold text-white cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" /> Connecter Google Drive
              </button>
            ) : (
              <button
                type="button"
                disabled={backupInProgress}
                onClick={async () => {
                  setBackupErr(null);
                  try {
                    const r = await runManualDriveBackup();
                    setBackupMsg(`Sauvegarde Drive réussie : ${r.fileName} (${r.recordCount} enregistrements).`);
                  } catch (e) {
                    setBackupErr(e instanceof Error ? e.message : 'Erreur Drive.');
                  }
                }}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-[#F26B0A] px-4 text-xs font-semibold text-white cursor-pointer"
              >
                <HardDrive className="w-4 h-4" />
                {backupInProgress ? 'Sauvegarde...' : 'Sauvegarder sur Drive maintenant'}
              </button>
            )}
            <button
              type="button"
              onClick={downloadFullJsonBackup}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <Download className="w-4 h-4" /> Export JSON manuel
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
          Le cache hors ligne local et la synchronisation Firestore ne constituent jamais une sauvegarde indépendante. La sauvegarde quotidienne complète est envoyée dans votre dossier Google Drive <code>CAP_SAVOIR_BACKUPS</code> à la première ouverture connectée de chaque journée.
        </p>

        {backupMsg && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-900">
            {backupMsg}
          </div>
        )}
        {backupErr && (
          <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
            {backupErr}
          </div>
        )}

        {/* Drive Files & Local Restore Input */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="border border-slate-200 rounded-xl p-4 space-y-2">
            <p className="font-bold text-slate-900">Restaurer depuis un fichier JSON local</p>
            <p className="text-slate-500">
              Vérification SHA-256 obligatoire et sauvegarde de sécurité automatique avant toute écriture.
            </p>
            <label className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3.5 font-semibold text-slate-800 cursor-pointer">
              <Upload className="w-4 h-4" />
              Choisir un fichier .json
              <input type="file" accept="application/json,.json" onChange={handleFileUploadPreview} className="hidden" />
            </label>
          </div>

          <div className="border border-slate-200 rounded-xl p-4 space-y-2">
            <p className="font-bold text-slate-900">Sauvegardes disponibles dans Google Drive</p>
            {driveBackups.length === 0 ? (
              <p className="text-slate-500">
                {driveTokenActive
                  ? 'Aucune sauvegarde trouvée dans CAP_SAVOIR_BACKUPS.'
                  : 'Connectez Google Drive pour lister et restaurer les copies des 30 derniers jours.'}
              </p>
            ) : (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {driveBackups.map((f) => (
                  <div key={f.id} className="flex items-center justify-between gap-2 bg-slate-50 rounded-lg px-2.5 py-1.5">
                    <span className="truncate font-mono text-[11px]">{f.name}</span>
                    <button
                      type="button"
                      onClick={() => handleDriveFilePreview(f.id)}
                      className="text-[11px] font-semibold text-[#0B254E] underline shrink-0 cursor-pointer"
                    >
                      Vérifier & Restaurer
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Pending Restore Confirmation */}
        {pendingRestoreEnv && (
          <div className="rounded-xl border-2 border-[#0B254E] bg-slate-50 p-4 space-y-3 text-xs">
            <p className="font-bold text-[#0B254E]">
              Sauvegarde vérifiée (empreinte SHA-256 valide)
            </p>
            <p className="text-slate-700">
              Date export : <strong>{pendingRestoreEnv.exportedAtAbidjan}</strong> ·{' '}
              <strong>{pendingRestoreEnv.recordCount}</strong> enregistrements. Une sauvegarde de sécurité de l’état actuel sera créée avant la restauration.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={handleExecuteRestore}
                className="min-h-[40px] rounded-xl bg-[#F26B0A] px-4 font-semibold text-white cursor-pointer"
              >
                {restoring ? 'Restauration...' : 'Confirmer la restauration'}
              </button>
              <button
                type="button"
                onClick={() => setPendingRestoreEnv(null)}
                className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-4 font-semibold"
              >
                Annuler
              </button>
            </div>
          </div>
        )}

        {restoreResult && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-950 space-y-1">
            <p className="font-bold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> Restauration vérifiée terminée
            </p>
            <p>
              Créés : {restoreResult.insertedCount} · Mis à jour : {restoreResult.updatedCount} · Immuables préservés : {restoreResult.skippedImmutableCount} · Élèves restaurés : {restoreResult.totalStudentsAfter} · Total paiements valides : {formatFCFA(restoreResult.totalPaymentsCashAfter)}.
            </p>
          </div>
        )}

        {/* Recent backup logs */}
        {backupRecords.length > 0 && (
          <div className="text-xs">
            <p className="font-semibold text-slate-700 mb-1.5">Journal des sauvegardes</p>
            <div className="space-y-1 max-h-32 overflow-y-auto">
              {[...backupRecords]
                .sort((a, b) => b.timestampAbidjan.localeCompare(a.timestampAbidjan))
                .slice(0, 6)
                .map((b) => (
                  <div key={b.id} className="flex items-center justify-between bg-slate-50 rounded-lg px-3 py-1.5">
                    <span>
                      {b.timestampAbidjan} · {b.destination === 'google_drive' ? 'Google Drive' : 'Export JSON'} ({b.recordCount} enr.)
                    </span>
                    <span className={b.status === 'success' ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                      {b.status === 'success' ? 'Succès' : `Échec (${b.errorMessage || ''})`}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>

      {/* SECTION 2: Security, Devices, Recovery & Local PIN */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-[#0B254E]" />
            <h2 className="text-base font-bold text-[#0B254E]">Appareils & Révocation (Option A)</h2>
          </div>

          <div className="space-y-2 max-h-56 overflow-y-auto">
            {devices.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-[#0B254E]" />
                    {d.label} {d.deviceId === deviceId ? '(Cet appareil)' : ''}
                  </p>
                  <p className="text-slate-500 truncate">
                    {d.ownerEmail} · {d.status === 'active' ? 'Actif' : `Révoqué (${d.revokedAt || ''})`}
                  </p>
                </div>
                {d.status === 'active' && d.deviceId !== deviceId && (
                  <button
                    type="button"
                    onClick={() => revokeDevice(d.deviceId)}
                    className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 font-semibold text-red-800 cursor-pointer"
                  >
                    <Ban className="w-3 h-3" /> Révoquer
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-2">
            <p className="font-bold text-amber-950 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" /> Procédure en cas de perte ou vol d’appareil
            </p>
            <p className="text-amber-900 leading-relaxed">
              1) Révoquez l’appareil ci-dessus et coupez toutes les sessions globales ; 2) Retirez l’appareil depuis myaccount.google.com/device-activity.
              <strong> Limite explicite :</strong> si l’appareil volé est totalement hors ligne, aucune application web ne peut effacer à distance des données déjà copiées localement tant qu’il ne se reconnecte pas ; le verrouillage PIN + chiffrement AES-GCM limite l’accès local, et toute nouvelle connexion sera immédiatement rejetée et purgée dès son retour en ligne.
            </p>
            {!confirmCutSessions ? (
              <button
                type="button"
                onClick={() => setConfirmCutSessions(true)}
                className="min-h-[36px] rounded-xl bg-red-700 px-3.5 font-semibold text-white cursor-pointer"
              >
                Couper toutes les sessions globales
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await cutAllSessionsGlobally();
                    setConfirmCutSessions(false);
                    setSecMsg('Coupure globale appliquée : tout jeton antérieur est rejeté par Firestore et Express.');
                  }}
                  className="min-h-[36px] rounded-xl bg-red-800 px-3.5 font-semibold text-white cursor-pointer"
                >
                  Confirmer la coupure immédiate
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmCutSessions(false)}
                  className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 font-semibold"
                >
                  Annuler
                </button>
              </div>
            )}
          </div>

          {/* Authorized Users */}
          <div className="pt-2 border-t border-slate-100 space-y-2.5">
            <p className="font-bold text-slate-900">Comptes Google autorisés</p>
            {authorizedUsers.map((au) => (
              <div key={au.id} className="flex items-center justify-between bg-slate-50 rounded-lg px-3 py-2">
                <span>
                  <strong>{au.email}</strong> ({au.role}) — {au.status}
                </span>
                {au.email !== 'mb853724@gmail.com' && (
                  <button
                    type="button"
                    onClick={() =>
                      toggleAuthorizedUserStatus(au.email, au.status === 'active' ? 'revoked' : 'active')
                    }
                    className="font-semibold text-[#0B254E] underline cursor-pointer"
                  >
                    {au.status === 'active' ? 'Révoquer' : 'Réactiver'}
                  </button>
                )}
              </div>
            ))}
            {user?.email?.toLowerCase() === 'mb853724@gmail.com' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await addAuthorizedUser(newUserEmail, newUserName, newUserRole);
                  setNewUserEmail('');
                  setNewUserName('');
                  setSecMsg('Compte autorisé ajouté.');
                }}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1"
              >
                <input
                  type="email"
                  required
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  placeholder="collaborateur@gmail.com"
                  className="min-h-[38px] rounded-xl border border-slate-300 px-3"
                />
                <input
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  placeholder="Nom affiché"
                  className="min-h-[38px] rounded-xl border border-slate-300 px-3"
                />
                <button
                  type="submit"
                  className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-xl bg-[#0B254E] text-white font-semibold cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" /> Autoriser
                </button>
              </form>
            )}
            {secMsg && <p className="text-emerald-700 font-semibold">{secMsg}</p>}
          </div>
        </div>

        {/* Local PIN & PWA Install & Center Details */}
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <Lock className="w-5 h-5 text-[#0B254E]" />
              <h2 className="text-base font-bold text-[#0B254E]">Code PIN local & Application PWA</h2>
            </div>
            <form onSubmit={handleConfigurePin} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="password"
                inputMode="numeric"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="Nouveau PIN (4-8 chiffres)"
                className="min-h-[40px] rounded-xl border border-slate-300 px-3"
              />
              <select
                value={pinTimeout}
                onChange={(e) => setPinTimeout(Number(e.target.value))}
                className="min-h-[40px] rounded-xl border border-slate-300 px-3 bg-white"
              >
                <option value={2}>Verrouillage 2 min</option>
                <option value={5}>Verrouillage 5 min</option>
                <option value={15}>Verrouillage 15 min</option>
              </select>
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-[#0B254E] text-white font-semibold cursor-pointer"
              >
                {pinConfig?.enabled ? 'Modifier le PIN' : 'Activer le PIN'}
              </button>
            </form>
            {pinConfig?.enabled && (
              <button
                type="button"
                onClick={removePin}
                className="text-red-700 font-semibold underline cursor-pointer"
              >
                Désactiver le verrouillage PIN sur cet appareil
              </button>
            )}
            {pinMsg && <p className="text-emerald-700 font-semibold">{pinMsg}</p>}
            <div className="pt-3 border-t border-slate-100">
              <PWAInstallButton variant="card" />
            </div>
          </div>

          <form onSubmit={handleSaveCenter} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <h2 className="text-base font-bold text-[#0B254E]">Identité du centre & Délais</h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Nom du centre</label>
                <input value={centerName} onChange={(e) => setCenterName(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Téléphone</label>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Adresse</label>
                <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Retard (J+)</label>
                <input type="number" min={1} max={60} value={lateDays} onChange={(e) => setLateDays(Number(e.target.value))} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Suspension (J+)</label>
                <input type="number" min={lateDays} max={120} value={suspensionDays} onChange={(e) => setSuspensionDays(Number(e.target.value))} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums" />
              </div>
            </div>
            {centerMsg && <p className="text-emerald-700 font-semibold">{centerMsg}</p>}
            <button type="submit" className="min-h-[40px] rounded-xl bg-[#0B254E] px-4 font-semibold text-white cursor-pointer">
              Enregistrer les paramètres
            </button>
          </form>
        </div>
      </div>

      {/* SECTION 3: Tuition Rates by Level */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
        <h2 className="text-base font-bold text-[#0B254E]">
          Tarifs mensuels par niveau (effet sur futurs cycles uniquement)
        </h2>
        <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-2">
          {ACADEMIC_LEVELS.map((lvl) => {
            const current = tuitionRates.find((r) => r.level === lvl)?.monthlyAmount ?? INITIAL_TUITION_RATES[lvl];
            return (
              <div key={lvl} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-center">
                <p className="font-bold text-slate-700">{lvl}</p>
                <p className="font-semibold text-[#0B254E] tabular-nums mt-0.5">{formatFCFA(current)}</p>
              </div>
            );
          })}
        </div>

        <form onSubmit={handleSaveRate} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 pt-2">
          <select
            value={rateLevel}
            onChange={(e) => {
              const l = e.target.value as AcademicLevel;
              setRateLevel(l);
              setRateAmount(tuitionRates.find((r) => r.level === l)?.monthlyAmount ?? INITIAL_TUITION_RATES[l]);
            }}
            className="min-h-[40px] rounded-xl border border-slate-300 px-3 bg-white font-semibold"
          >
            {ACADEMIC_LEVELS.map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
          <input
            type="number"
            min={100}
            required
            value={rateAmount}
            onChange={(e) => setRateAmount(Number(e.target.value))}
            className="min-h-[40px] rounded-xl border border-slate-300 px-3 font-bold tabular-nums"
          />
          <input
            type="date"
            required
            value={rateEffectDate}
            onChange={(e) => setRateEffectDate(e.target.value)}
            className="min-h-[40px] rounded-xl border border-slate-300 px-3 tabular-nums"
          />
          <input
            value={rateReason}
            onChange={(e) => setRateReason(e.target.value)}
            placeholder="Motif (optionnel)"
            className="min-h-[40px] rounded-xl border border-slate-300 px-3"
          />
          <button type="submit" className="min-h-[40px] rounded-xl bg-[#0B254E] text-white font-semibold cursor-pointer">
            Mettre à jour
          </button>
        </form>
        {rateMsg && <p className="text-emerald-700 font-semibold">{rateMsg}</p>}
        {rateHistory.length > 0 && (
          <div className="space-y-1 max-h-28 overflow-y-auto pt-2 border-t border-slate-100">
            {rateHistory.slice(0, 6).map((h) => (
              <p key={h.id} className="text-slate-500">
                {h.level} : {formatFCFA(h.previousAmount)} → {formatFCFA(h.newAmount)} (effet {formatDateFr(h.effectiveFromDate)})
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
