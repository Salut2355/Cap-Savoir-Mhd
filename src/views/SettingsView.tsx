import React, { useEffect, useState } from 'react';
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
  Trash2,
  Bell,
  Settings,
} from 'lucide-react';
import { useCapSavoir, type RestoreComparisonSummary } from '../context/CapSavoirContext';
import { formatDateFr, formatFCFA, getCurrentAbidjanDate } from '../engine/abidjanDate';
import { INITIAL_TUITION_RATES, normalizePreBillingLeadDays } from '../engine/billingEngine';
import type { BackupEnvelope } from '../lib/driveBackup';
import {
  getLocalNotificationPermission,
  isLocalNotificationEnabled,
  requestLocalNotificationPermission,
  setLocalNotificationEnabled,
  showLocalPwaNotification,
  type LocalNotificationPermission,
} from '../lib/localNotifications';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { ACADEMIC_LEVELS, type AcademicLevel } from '../types/domain';

export const SettingsView: React.FC = () => {
  const {
    user,
    userRole,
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
    purgeAllOwnerWrittenData,
    migrateGroupSeatsFromLegacy,
    verifyGroupSeatsIntegrity,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
  const isOwner = userRole === 'owner';
  const isPrimaryOwner = user?.email?.toLowerCase() === 'mb853724@gmail.com';

  // Center form
  const [centerName, setCenterName] = useState(centerSettings?.centerName || 'CAP SAVOIR');
  const [phone, setPhone] = useState(centerSettings?.phone || '');
  const [address, setAddress] = useState(centerSettings?.address || '');
  const [lateDays, setLateDays] = useState(centerSettings?.lateDays || 5);
  const [suspensionDays, setSuspensionDays] = useState(centerSettings?.suspensionDays || 15);
  const [preBillingLeadDays, setPreBillingLeadDays] = useState(
    normalizePreBillingLeadDays(centerSettings?.preBillingLeadDays)
  );
  const [centerMsg, setCenterMsg] = useState<string | null>(null);
  const [centerErr, setCenterErr] = useState<string | null>(null);

  // Local PWA notifications
  const [notifPerm, setNotifPerm] = useState<LocalNotificationPermission>(() =>
    getLocalNotificationPermission()
  );
  const [notifEnabled, setNotifEnabled] = useState<boolean>(() => isLocalNotificationEnabled());
  const [notifMsg, setNotifMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!centerSettings) return;
    setCenterName(centerSettings.centerName || 'CAP SAVOIR');
    setPhone(centerSettings.phone || '');
    setAddress(centerSettings.address || '');
    setLateDays(centerSettings.lateDays || 5);
    setSuspensionDays(centerSettings.suspensionDays || 15);
    setPreBillingLeadDays(normalizePreBillingLeadDays(centerSettings.preBillingLeadDays));
  }, [centerSettings]);

  // Rate edit
  const [rateLevel, setRateLevel] = useState<AcademicLevel>('CP1');
  const [rateAmount, setRateAmount] = useState<number>(INITIAL_TUITION_RATES.CP1);
  const [rateEffectDate, setRateEffectDate] = useState(today);
  const [rateReason, setRateReason] = useState('');
  const [rateMsg, setRateMsg] = useState<string | null>(null);
  const [rateErr, setRateErr] = useState<string | null>(null);

  // PIN form
  const [pinInput, setPinInput] = useState('');
  const [pinTimeout, setPinTimeout] = useState(5);
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [pinErr, setPinErr] = useState<string | null>(null);

  // Authorized user & device security form
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<'staff' | 'owner'>('staff');
  const [secMsg, setSecMsg] = useState<string | null>(null);
  const [secErr, setSecErr] = useState<string | null>(null);
  const [confirmCutSessions, setConfirmCutSessions] = useState(false);

  // Backup / Restore
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backupErr, setBackupErr] = useState<string | null>(null);
  const [pendingRestoreEnv, setPendingRestoreEnv] = useState<BackupEnvelope | null>(null);
  const [restoreResult, setRestoreResult] = useState<RestoreComparisonSummary | null>(null);
  const [restoring, setRestoring] = useState(false);

  // Form submit guards
  const [savingCenter, setSavingCenter] = useState(false);
  const [savingRate, setSavingRate] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  const [savingUser, setSavingUser] = useState(false);

  // Owner full data cleanup
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false);
  const [purgeWord, setPurgeWord] = useState('');
  const [purgingData, setPurgingData] = useState(false);
  const [purgeMsg, setPurgeMsg] = useState<string | null>(null);
  const [purgeErr, setPurgeErr] = useState<string | null>(null);

  // Owner-only groupSeats migration / integrity diagnostics
  const [seatMigrating, setSeatMigrating] = useState(false);
  const [seatMigrationMsg, setSeatMigrationMsg] = useState<string | null>(null);
  const [seatMigrationErr, setSeatMigrationErr] = useState<string | null>(null);

  const handleSaveCenter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCenter) return;
    setCenterMsg(null);
    setCenterErr(null);
    setSavingCenter(true);
    try {
      const normalizedLead = normalizePreBillingLeadDays(preBillingLeadDays);
      await updateCenterSettings({
        centerName,
        phone,
        address,
        lateDays,
        suspensionDays,
        preBillingLeadDays: normalizedLead,
      });
      setPreBillingLeadDays(normalizedLead);
      setCenterMsg('Paramètres du centre mis à jour.');
    } catch (err) {
      setCenterErr(err instanceof Error ? err.message : 'Impossible d’enregistrer les paramètres.');
    } finally {
      setSavingCenter(false);
    }
  };

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRate) return;
    setRateMsg(null);
    setRateErr(null);
    setSavingRate(true);
    try {
      await updateTuitionRate({
        level: rateLevel,
        newAmount: rateAmount,
        effectiveFromDate: rateEffectDate,
        reason: rateReason,
      });
      setRateMsg(`Tarif ${rateLevel} mis à jour pour les échéances à compter du ${formatDateFr(rateEffectDate)}.`);
      setRateReason('');
    } catch (err) {
      setRateErr(err instanceof Error ? err.message : 'Erreur lors de la mise à jour du tarif.');
    } finally {
      setSavingRate(false);
    }
  };

  const handleConfigurePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPin) return;
    setPinMsg(null);
    setPinErr(null);
    if (pinInput.length < 4) {
      setPinErr('Le code PIN doit contenir au moins 4 chiffres.');
      return;
    }
    setSavingPin(true);
    try {
      await configurePin(pinInput, pinTimeout);
      setPinInput('');
      setPinMsg('Verrouillage PIN local activé et clé de chiffrement AES-GCM mise à jour.');
    } catch (err) {
      setPinErr(err instanceof Error ? err.message : 'Impossible d’activer le verrouillage PIN.');
    } finally {
      setSavingPin(false);
    }
  };

  const handleRemovePin = async () => {
    if (savingPin) return;
    setPinMsg(null);
    setPinErr(null);
    setSavingPin(true);
    try {
      await removePin();
      setPinMsg('Verrouillage PIN local désactivé sur cet appareil.');
    } catch (err) {
      setPinErr(err instanceof Error ? err.message : 'Impossible de désactiver le code PIN.');
    } finally {
      setSavingPin(false);
    }
  };

  const handleDownloadJsonBackup = async () => {
    setBackupErr(null);
    setBackupMsg(null);
    try {
      await downloadFullJsonBackup();
      setBackupMsg('Sauvegarde JSON complète téléchargée avec empreinte SHA-256 vérifiable.');
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'Échec de l’export JSON.');
    }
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
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-2xl bg-[#172B46] text-white flex items-center justify-center shrink-0 shadow-xs">
          <Settings className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-[#172B46] tracking-tight">
            Paramètres, Sécurité & Sauvegardes
          </h1>
          <p className="text-xs text-[#29445F] mt-0.5">
            Tarifs par niveau, appareils autorisés, chiffrement local, export JSON vérifié (SHA-256 · 0 FCFA) et restauration sécurisée.
          </p>
        </div>
      </div>

      {/* SECTION 1: Local SHA-256 Backup & Restore (0 FCFA) + Optional Google Drive */}
      <div className="cs-panel p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-5 h-5 text-[#172B46] shrink-0" />
            <div>
              <h2 className="text-base font-bold text-[#172B46]">
                Sauvegarde & Restauration complète (0 FCFA · SHA-256)
              </h2>
              <p className="text-xs text-[#29445F]">
                Dernière sauvegarde réussie :{' '}
                <strong className="text-[#172B46]">{centerSettings?.lastSuccessfulBackupAt || 'Aucune pour le moment'}</strong>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownloadJsonBackup}
              className="cs-btn-cta min-h-[44px] px-4 text-xs"
            >
              <Download className="w-4 h-4" /> Export JSON complet (Recommandé)
            </button>

            {!driveTokenActive ? (
              <button
                type="button"
                onClick={() => connectDriveAndRefresh().catch((e) => setBackupErr(e.message))}
                className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-xs text-[#172B46] hover:bg-[#F5F4F0]"
              >
                <RefreshCw className="w-4 h-4" /> Google Drive (Optionnel)
              </button>
            ) : (
              <button
                type="button"
                disabled={backupInProgress}
                onClick={async () => {
                  setBackupErr(null);
                  setBackupMsg(null);
                  try {
                    const r = await runManualDriveBackup();
                    setBackupMsg(`Sauvegarde Drive réussie : ${r.fileName} (${r.recordCount} enregistrements).`);
                  } catch (e) {
                    setBackupErr(e instanceof Error ? e.message : 'Erreur Drive.');
                  }
                }}
                className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-xs text-[#172B46] hover:bg-[#F5F4F0]"
              >
                <HardDrive className="w-4 h-4" />
                {backupInProgress ? 'Sauvegarde...' : 'Sauvegarder sur Drive'}
              </button>
            )}
          </div>
        </div>

        <p className="text-xs text-[#172B46] cs-info-box p-3.5 leading-relaxed">
          Le cache hors ligne local et la synchronisation Firestore ne remplacent pas une archive externe. Utilisez <strong>Export JSON complet</strong> pour télécharger gratuitement une copie signée par empreinte SHA-256 (à conserver sur clé USB, WhatsApp personnel ou disque). La synchronisation Google Drive reste strictement optionnelle.
        </p>

        {backupMsg && (
          <div className="rounded-xl bg-[#27856F]/10 border border-[#27856F]/30 p-3 text-xs text-[#172B46] font-medium">
            {backupMsg}
          </div>
        )}
        {backupErr && (
          <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
            {backupErr}
          </div>
        )}

        {/* Local Restore Input & Optional Drive Files (Owner-only) */}
        {isOwner ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="cs-inset p-4 space-y-2.5">
              <p className="font-bold text-[#172B46]">Restaurer depuis un fichier JSON local</p>
              <p className="text-[#29445F]">
                Vérification SHA-256 obligatoire et sauvegarde de sécurité automatique avant toute écriture.
              </p>
              <label className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-[#172B46] hover:bg-[#DCE8F0]/40">
                <Upload className="w-4 h-4" />
                Choisir un fichier .json
                <input type="file" accept="application/json,.json" onChange={handleFileUploadPreview} className="hidden" />
              </label>
            </div>

            <div className="cs-inset p-4 space-y-2.5">
              <p className="font-bold text-[#172B46]">Google Drive (Optionnel — non requis)</p>
              {driveBackups.length === 0 ? (
                <p className="text-[#29445F]">
                  {driveTokenActive
                    ? 'Aucune sauvegarde trouvée dans CAP_SAVOIR_BACKUPS.'
                    : 'Option facultative : utilisez l’export JSON local gratuit ci-contre sans aucune configuration Google Cloud.'}
                </p>
              ) : (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {driveBackups.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-2 bg-white border border-[#172B46]/10 rounded-lg px-2.5 py-1.5"
                    >
                      <span className="truncate font-mono text-[11px] text-[#172B46]">{f.name}</span>
                      <button
                        type="button"
                        onClick={() => handleDriveFilePreview(f.id)}
                        className="min-h-[36px] px-2 text-[11px] font-semibold text-[#172B46] underline shrink-0 cursor-pointer"
                      >
                        Vérifier & Restaurer
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="cs-inset p-4 text-xs text-[#29445F] flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#29445F] shrink-0" />
            <span>
              La restauration d’une sauvegarde complète (fichier JSON ou Google Drive) est strictement réservée au propriétaire (owner).
            </span>
          </div>
        )}

        {/* Pending Restore Confirmation (Owner-only) */}
        {isOwner && pendingRestoreEnv && (
          <div className="cs-info-box border-2 border-[#172B46] p-4 space-y-3 text-xs">
            <p className="font-bold text-[#172B46]">
              Sauvegarde vérifiée (empreinte SHA-256 valide)
            </p>
            <p className="text-[#29445F]">
              Date export : <strong className="text-[#172B46]">{pendingRestoreEnv.exportedAtAbidjan}</strong> ·{' '}
              <strong className="text-[#172B46]">{pendingRestoreEnv.recordCount}</strong> enregistrements. Une sauvegarde de sécurité de l’état actuel sera créée avant la restauration.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 pt-1">
              {[
                ['Élèves', pendingRestoreEnv.data.students?.length || 0],
                ['Échéances', pendingRestoreEnv.data.invoices?.length || 0],
                ['Paiements', pendingRestoreEnv.data.payments?.length || 0],
                ['Présences', pendingRestoreEnv.data.attendances?.length || 0],
                ['Groupes', pendingRestoreEnv.data.groups?.length || 0],
                ['Prospects', pendingRestoreEnv.data.prospects?.length || 0],
              ].map(([label, count]) => (
                <div key={String(label)} className="rounded-lg border border-[#172B46]/15 bg-white px-2.5 py-2 text-center">
                  <span className="block text-[11px] text-[#29445F]">{label}</span>
                  <strong className="text-sm text-[#172B46] tabular-nums">{count}</strong>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={handleExecuteRestore}
                className="cs-btn-primary min-h-[44px] px-4"
              >
                {restoring ? 'Restauration...' : 'Confirmer la restauration'}
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => setPendingRestoreEnv(null)}
                className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-[#172B46] hover:bg-[#F5F4F0]"
              >
                Annuler
              </button>
            </div>
          </div>
        )}

        {restoreResult && (
          <div className="rounded-xl border border-[#27856F]/35 bg-[#27856F]/10 p-4 text-xs text-[#172B46] space-y-1">
            <p className="font-bold flex items-center gap-1.5 text-[#27856F]">
              <CheckCircle2 className="w-4 h-4" /> Restauration vérifiée terminée
            </p>
            <p className="tabular-nums">
              Créés : {restoreResult.insertedCount} · Mis à jour : {restoreResult.updatedCount} · Immuables préservés : {restoreResult.skippedImmutableCount} · Élèves restaurés : {restoreResult.totalStudentsAfter} · Total paiements valides : {formatFCFA(restoreResult.totalPaymentsCashAfter)}.
            </p>
          </div>
        )}

        {/* Recent backup logs */}
        {backupRecords.length > 0 && (
          <div className="text-xs">
            <p className="font-semibold text-[#172B46] mb-1.5">Journal des sauvegardes</p>
            <div className="space-y-1 max-h-32 overflow-y-auto">
              {[...backupRecords]
                .sort((a, b) => b.timestampAbidjan.localeCompare(a.timestampAbidjan))
                .slice(0, 6)
                .map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between bg-[#F5F4F0] rounded-lg px-3 py-2 text-[#172B46]"
                  >
                    <span className="tabular-nums">
                      {b.timestampAbidjan} · {b.destination === 'google_drive' ? 'Google Drive' : 'Export JSON'} ({b.recordCount} enr.)
                    </span>
                    <span className={b.status === 'success' ? 'text-[#27856F] font-semibold' : 'text-red-700 font-semibold'}>
                      {b.status === 'success' ? 'Succès' : `Échec (${b.errorMessage || ''})`}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>

      {/* SECTION 2: Security, Devices, Recovery & Local PIN */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div className="cs-panel p-5 space-y-4 text-xs">
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-[#172B46]" />
            <h2 className="text-base font-bold text-[#172B46]">Appareils & Révocation (Multi-appareils KV)</h2>
          </div>

          <div className="divide-y divide-[#172B46]/10 max-h-56 overflow-y-auto">
            {devices.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="font-semibold text-[#172B46] flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-[#29445F] shrink-0" />
                    <span className="truncate">
                      {d.label} {d.deviceId === deviceId ? '(Cet appareil)' : ''}
                    </span>
                  </p>
                  <p className="text-[#29445F] truncate">
                    {d.ownerEmail} · {d.status === 'active' ? 'Actif' : `Révoqué (${d.revokedAt || ''})`}
                  </p>
                </div>
                {isOwner && d.status === 'active' && d.deviceId !== deviceId && (
                  <button
                    type="button"
                    onClick={async () => {
                      setSecErr(null);
                      setSecMsg(null);
                      try {
                        await revokeDevice(d.deviceId);
                        setSecMsg(`Appareil "${d.label}" révoqué.`);
                      } catch (err) {
                        setSecErr(err instanceof Error ? err.message : 'Erreur lors de la révocation.');
                      }
                    }}
                    className="cs-btn min-h-[40px] border border-red-200 bg-red-50 px-3 font-semibold text-red-800 hover:bg-red-100"
                  >
                    <Ban className="w-3.5 h-3.5" /> Révoquer
                  </button>
                )}
              </div>
            ))}
          </div>

          {isOwner && (
            <div className="rounded-xl border border-[#F28A45]/50 bg-[#F28A45]/12 p-3.5 space-y-2.5">
              <p className="font-bold text-[#172B46] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-[#F28A45]" /> Procédure en cas de perte ou vol d’appareil
              </p>
              <p className="text-[#29445F] leading-relaxed">
                1) Révoquez l’appareil ci-dessus et coupez toutes les sessions globales ; 2) Retirez l’appareil depuis myaccount.google.com/device-activity.
                <strong className="text-[#172B46]"> Limite explicite :</strong> si l’appareil volé est totalement hors ligne, aucune application web ne peut effacer à distance des données déjà copiées localement tant qu’il ne se reconnecte pas ; le verrouillage PIN + chiffrement AES-GCM limite l’accès local, et toute nouvelle connexion sera immédiatement rejetée et purgée dès son retour en ligne.
              </p>
              {isPrimaryOwner && (
                !confirmCutSessions ? (
                  <button
                    type="button"
                    onClick={() => setConfirmCutSessions(true)}
                    className="cs-btn min-h-[44px] bg-red-700 hover:bg-red-800 px-3.5 font-semibold text-white"
                  >
                    Couper toutes les sessions globales
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        setSecErr(null);
                        setSecMsg(null);
                        try {
                          await cutAllSessionsGlobally();
                          setConfirmCutSessions(false);
                          setSecMsg('Coupure globale appliquée : tout jeton antérieur est rejeté par Firestore et le serveur.');
                        } catch (err) {
                          setSecErr(err instanceof Error ? err.message : 'Échec de la coupure globale.');
                        }
                      }}
                      className="cs-btn min-h-[44px] bg-red-800 hover:bg-red-900 px-3.5 font-semibold text-white"
                    >
                      Confirmer la coupure immédiate
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmCutSessions(false)}
                      className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3.5 font-semibold text-[#172B46]"
                    >
                      Annuler
                    </button>
                  </div>
                )
              )}
            </div>
          )}

          {/* Authorized Users */}
          <div className="pt-2 border-t border-[#172B46]/10 space-y-2.5">
            <p className="font-bold text-[#172B46]">
              {isOwner ? 'Comptes Google autorisés' : 'Votre accès autorisé'}
            </p>
            {authorizedUsers.map((au) => (
              <div
                key={au.id}
                className="flex items-center justify-between gap-2 bg-[#F5F4F0] rounded-lg px-3 py-2 text-[#172B46]"
              >
                <span className="min-w-0 truncate">
                  <strong>{au.email}</strong> ({au.role}) — {au.status}
                </span>
                {isOwner && au.email !== 'mb853724@gmail.com' && (
                  <button
                    type="button"
                    onClick={async () => {
                      setSecErr(null);
                      setSecMsg(null);
                      try {
                        await toggleAuthorizedUserStatus(au.email, au.status === 'active' ? 'revoked' : 'active');
                        setSecMsg(`Statut de ${au.email} mis à jour.`);
                      } catch (err) {
                        setSecErr(err instanceof Error ? err.message : 'Erreur mise à jour collaborateur.');
                      }
                    }}
                    className="min-h-[36px] px-2 font-semibold text-[#172B46] underline cursor-pointer shrink-0"
                  >
                    {au.status === 'active' ? 'Révoquer' : 'Réactiver'}
                  </button>
                )}
              </div>
            ))}
            {isPrimaryOwner && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (savingUser) return;
                  setSecErr(null);
                  setSecMsg(null);
                  setSavingUser(true);
                  try {
                    await addAuthorizedUser(newUserEmail, newUserName, newUserRole);
                    setNewUserEmail('');
                    setNewUserName('');
                    setSecMsg('Compte autorisé ajouté.');
                  } catch (err) {
                    setSecErr(err instanceof Error ? err.message : 'Impossible d’ajouter ce compte.');
                  } finally {
                    setSavingUser(false);
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1"
              >
                <input
                  type="email"
                  required
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  placeholder="collaborateur@gmail.com"
                  className="cs-input min-h-[44px] px-3"
                />
                <input
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  placeholder="Nom affiché"
                  className="cs-input min-h-[44px] px-3"
                />
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as 'staff' | 'owner')}
                  className="cs-input min-h-[44px] px-2.5"
                >
                  <option value="staff">Collaborateur</option>
                  <option value="owner">Co-directeur</option>
                </select>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="cs-btn-primary min-h-[44px] px-3"
                >
                  <UserPlus className="w-3.5 h-3.5" /> {savingUser ? 'Ajout...' : 'Autoriser'}
                </button>
              </form>
            )}
            {secMsg && <p className="text-[#27856F] font-semibold">{secMsg}</p>}
            {secErr && <p className="text-red-700 font-semibold">{secErr}</p>}
          </div>
        </div>

        {/* Local PIN & PWA Install & Center Details */}
        <div className="space-y-6">
          <div className="cs-panel p-5 space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <Lock className="w-5 h-5 text-[#172B46]" />
              <h2 className="text-base font-bold text-[#172B46]">Code PIN local & Application PWA</h2>
            </div>
            <form onSubmit={handleConfigurePin} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="password"
                inputMode="numeric"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="Nouveau PIN (4-8 chiffres)"
                className="cs-input min-h-[44px] px-3"
              />
              <select
                value={pinTimeout}
                onChange={(e) => setPinTimeout(Number(e.target.value))}
                className="cs-input min-h-[44px] px-3"
              >
                <option value={2}>Verrouillage 2 min</option>
                <option value={5}>Verrouillage 5 min</option>
                <option value={15}>Verrouillage 15 min</option>
              </select>
              <button type="submit" disabled={savingPin} className="cs-btn-primary min-h-[44px] px-3">
                {savingPin ? 'Enregistrement...' : pinConfig?.enabled ? 'Modifier le PIN' : 'Activer le PIN'}
              </button>
            </form>
            {pinConfig?.enabled && (
              <button
                type="button"
                disabled={savingPin}
                onClick={handleRemovePin}
                className="min-h-[36px] text-red-700 font-semibold underline cursor-pointer disabled:opacity-60"
              >
                Désactiver le verrouillage PIN sur cet appareil
              </button>
            )}
            {pinMsg && <p className="text-[#27856F] font-semibold">{pinMsg}</p>}
            {pinErr && <p className="text-red-700 font-semibold">{pinErr}</p>}
            <div className="pt-3 border-t border-[#172B46]/10 space-y-3">
              <PWAInstallButton variant="card" />

              <div className="cs-lavender-box p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-[#172B46]" />
                    <span className="font-bold text-[#172B46]">
                      Notifications locales PWA (Signaux J-)
                    </span>
                  </div>
                  <span
                    className={`text-[11px] font-bold ${
                      notifPerm === 'granted' && notifEnabled
                        ? 'text-[#27856F]'
                        : notifPerm === 'denied'
                          ? 'text-red-700'
                          : 'text-[#29445F]'
                    }`}
                  >
                    {notifPerm === 'unsupported'
                      ? '· Non supporté'
                      : notifPerm === 'denied'
                        ? '· Bloqué par navigateur'
                        : notifPerm === 'granted' && notifEnabled
                          ? '· Activées'
                          : '· Désactivées'}
                  </span>
                </div>
                <p className="text-[#29445F] leading-relaxed">
                  Affiche une alerte locale sur cet appareil dès qu’une échéance passe en fenêtre J-{preBillingLeadDays}.
                </p>
                {notifPerm !== 'unsupported' && notifPerm !== 'denied' && (
                  <div className="flex flex-wrap gap-2">
                    {notifPerm !== 'granted' ? (
                      <button
                        type="button"
                        onClick={async () => {
                          setNotifMsg(null);
                          const res = await requestLocalNotificationPermission();
                          setNotifPerm(res);
                          setNotifEnabled(res === 'granted');
                          setNotifMsg(
                            res === 'granted'
                              ? 'Notifications locales activées pour ce navigateur.'
                              : 'Autorisation refusée ou ignorée.'
                          );
                        }}
                        className="cs-btn-primary min-h-[44px] px-3.5"
                      >
                        Activer les notifications d’échéance
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const next = !notifEnabled;
                            setLocalNotificationEnabled(next);
                            setNotifEnabled(next);
                            setNotifMsg(next ? 'Notifications réactivées.' : 'Notifications mises en pause.');
                          }}
                          className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3.5 text-[#172B46] hover:bg-[#F5F4F0]"
                        >
                          {notifEnabled ? 'Mettre en pause' : 'Réactiver'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await showLocalPwaNotification(
                              `${centerName || 'CAP SAVOIR'} · Test alerte J-${preBillingLeadDays}`,
                              `Les notifications locales sont opérationnelles sur cet appareil (pré-alerte J-${preBillingLeadDays}).`,
                              'cap-savoir-test'
                            );
                            setNotifMsg(
                              ok
                                ? 'Notification de test envoyée.'
                                : 'Impossible d’afficher la notification sur ce navigateur.'
                            );
                          }}
                          className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3.5 text-[#172B46] hover:bg-[#F5F4F0]"
                        >
                          Tester une notification
                        </button>
                      </>
                    )}
                  </div>
                )}
                {notifMsg && <p className="text-[11px] font-semibold text-[#172B46]">{notifMsg}</p>}
              </div>
            </div>
          </div>

          <form onSubmit={handleSaveCenter} className="cs-panel p-5 space-y-3 text-xs">
            <h2 className="text-base font-bold text-[#172B46]">Identité du centre & Délais</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#172B46] mb-1">Nom du centre</label>
                <input
                  value={centerName}
                  onChange={(e) => setCenterName(e.target.value)}
                  disabled={!isOwner}
                  className="cs-input w-full min-h-[44px] px-3 text-sm disabled:bg-[#F5F4F0]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#172B46] mb-1">Téléphone</label>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  disabled={!isOwner}
                  className="cs-input w-full min-h-[44px] px-3 text-sm disabled:bg-[#F5F4F0]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#172B46] mb-1">Adresse</label>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  disabled={!isOwner}
                  className="cs-input w-full min-h-[44px] px-3 text-sm disabled:bg-[#F5F4F0]"
                />
              </div>
              <div className="sm:col-span-2 cs-info-box p-3.5 space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label className="block font-semibold text-[#172B46]">
                      Pré-alerte avant fin de cycle (J-{preBillingLeadDays})
                    </label>
                    <p className="text-[11px] text-[#29445F]">
                      Nombre de jours avant la fin du cycle mensuel pour créer l’échéance et signaler les parents (1 à 15 j).
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {[3, 5, 7].map((presetDays) => (
                      <button
                        key={presetDays}
                        type="button"
                        disabled={!isOwner}
                        onClick={() => setPreBillingLeadDays(presetDays)}
                        className={`min-h-[44px] px-3 rounded-lg border font-semibold tabular-nums cursor-pointer disabled:opacity-50 transition ${
                          preBillingLeadDays === presetDays
                            ? 'bg-[#172B46] text-white border-[#172B46]'
                            : 'bg-white text-[#172B46] border-[#29445F]/25 hover:bg-[#F5F4F0]'
                        }`}
                      >
                        J-{presetDays}
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      max={15}
                      value={preBillingLeadDays}
                      onChange={(e) => setPreBillingLeadDays(Number(e.target.value))}
                      disabled={!isOwner}
                      className="cs-input w-16 min-h-[44px] px-2 text-center text-sm font-bold tabular-nums disabled:bg-[#F5F4F0]"
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-[#172B46] mb-1">Retard (J+)</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={lateDays}
                  onChange={(e) => setLateDays(Number(e.target.value))}
                  disabled={!isOwner}
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums disabled:bg-[#F5F4F0]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#172B46] mb-1">Suspension (J+)</label>
                <input
                  type="number"
                  min={lateDays}
                  max={120}
                  value={suspensionDays}
                  onChange={(e) => setSuspensionDays(Number(e.target.value))}
                  disabled={!isOwner}
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums disabled:bg-[#F5F4F0]"
                />
              </div>
            </div>
            {centerMsg && <p className="text-[#27856F] font-semibold">{centerMsg}</p>}
            {centerErr && <p className="text-red-700 font-semibold">{centerErr}</p>}
            {isOwner ? (
              <button type="submit" disabled={savingCenter} className="cs-btn-primary min-h-[44px] px-4">
                {savingCenter ? 'Enregistrement...' : 'Enregistrer les paramètres'}
              </button>
            ) : (
              <p className="text-[#29445F]">Seul un responsable autorisé peut modifier l’identité du centre.</p>
            )}
          </form>
        </div>
      </div>

      {/* SECTION 3: Tuition Rates by Level */}
      <div className="cs-panel p-5 space-y-4 text-xs">
        <h2 className="text-base font-bold text-[#172B46]">
          Tarifs mensuels par niveau (effet sur futurs cycles uniquement)
        </h2>
        <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-2">
          {ACADEMIC_LEVELS.map((lvl) => {
            const current = tuitionRates.find((r) => r.level === lvl)?.monthlyAmount ?? INITIAL_TUITION_RATES[lvl];
            return (
              <div key={lvl} className="cs-inset p-2.5 text-center">
                <p className="font-bold text-[#172B46]">{lvl}</p>
                <p className="font-semibold text-[#27856F] tabular-nums mt-0.5">{formatFCFA(current)}</p>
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
            className="cs-input min-h-[44px] px-3 font-semibold"
          >
            {ACADEMIC_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={100}
            required
            value={rateAmount}
            onChange={(e) => setRateAmount(Number(e.target.value))}
            className="cs-input min-h-[44px] px-3 font-bold tabular-nums"
          />
          <input
            type="date"
            required
            value={rateEffectDate}
            onChange={(e) => setRateEffectDate(e.target.value)}
            className="cs-input min-h-[44px] px-3 tabular-nums"
          />
          <input
            value={rateReason}
            onChange={(e) => setRateReason(e.target.value)}
            placeholder="Motif (optionnel)"
            className="cs-input min-h-[44px] px-3"
          />
          <button type="submit" disabled={savingRate} className="cs-btn-primary min-h-[44px] px-4">
            {savingRate ? 'Mise à jour...' : 'Mettre à jour'}
          </button>
        </form>
        {rateMsg && <p className="text-[#27856F] font-semibold">{rateMsg}</p>}
        {rateErr && <p className="text-red-700 font-semibold">{rateErr}</p>}
        {rateHistory.length > 0 && (
          <div className="space-y-1 max-h-28 overflow-y-auto pt-2 border-t border-[#172B46]/10">
            {rateHistory.slice(0, 6).map((h) => (
              <p key={h.id} className="text-[#29445F] tabular-nums">
                {h.level} : {formatFCFA(h.previousAmount)} → {formatFCFA(h.newAmount)} (effet {formatDateFr(h.effectiveFromDate)})
              </p>
            ))}
          </div>
        )}
      </div>

      {/* SECTION 3B: Owner-only Group Seats Consistency & Legacy Migration */}
      {isOwner && (
        <div className="cs-panel p-5 space-y-3 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#172B46]">
                Intégrité des places de groupes (groupSeats)
              </h2>
              <p className="text-[#29445F] mt-0.5">
                Vérification et migration manuelle idempotente des élèves historiques vers le registre atomique de places.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={seatMigrating}
                onClick={() => {
                  setSeatMigrationErr(null);
                  const check = verifyGroupSeatsIntegrity();
                  if (check.ok) {
                    setSeatMigrationMsg('Contrôle réussi : bijection students / groupSeats / compteurs cohérente.');
                  } else {
                    setSeatMigrationMsg(
                      `${check.issues.length} écart(s) détecté(s) : ${check.issues.slice(0, 3).join(' ; ')}`
                    );
                  }
                }}
                className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-[#172B46] hover:bg-[#F5F4F0]"
              >
                Vérifier cohérence
              </button>
              <button
                type="button"
                disabled={seatMigrating}
                onClick={async () => {
                  setSeatMigrating(true);
                  setSeatMigrationMsg(null);
                  setSeatMigrationErr(null);
                  try {
                    const res = await migrateGroupSeatsFromLegacy();
                    setSeatMigrationMsg(
                      `Migration terminée : ${res.seatsWritten} place(s) synchronisée(s), ${res.studentsUpdated} fiche(s) élève mise(s) à jour, ${res.groupsUpdated} groupe(s) réconcilié(s).`
                    );
                  } catch (err) {
                    setSeatMigrationErr(
                      err instanceof Error ? err.message : 'Échec de la migration groupSeats.'
                    );
                  } finally {
                    setSeatMigrating(false);
                  }
                }}
                className="cs-btn-primary min-h-[44px] px-4"
              >
                {seatMigrating ? 'Migration...' : 'Migrer / Synchroniser groupSeats'}
              </button>
            </div>
          </div>
          {seatMigrationMsg && (
            <p className="rounded-lg bg-[#27856F]/10 border border-[#27856F]/30 p-3 text-[#172B46] font-semibold">
              {seatMigrationMsg}
            </p>
          )}
          {seatMigrationErr && (
            <p className="rounded-lg bg-red-50 border border-red-200 p-3 text-red-800 font-semibold">
              {seatMigrationErr}
            </p>
          )}
        </div>
      )}

      {/* SECTION 4: Owner Full Data Cleanup */}
      {isPrimaryOwner && (
        <div className="bg-white border border-red-200 rounded-2xl p-5 space-y-3 text-xs shadow-[0_2px_10px_-4px_rgba(23,43,70,0.07)]">
          <div className="flex items-center gap-2 text-red-800">
            <Trash2 className="w-5 h-5" />
            <h2 className="text-base font-bold text-red-900">Nettoyage complet des données écrites (Propriétaire)</h2>
          </div>
          <p className="text-[#29445F] leading-relaxed">
            Supprime définitivement tous les élèves, échéances, paiements, dépenses, présences, prospects, groupes personnalisés, journaux et le cache hors ligne local, puis réinitialise la base propre pour un nouveau démarrage. Téléchargez d’abord un <strong>Export JSON complet</strong> ci-dessus si vous souhaitez conserver une archive.
          </p>

          {purgeMsg && (
            <div className="rounded-xl bg-[#27856F]/10 border border-[#27856F]/30 p-3 text-[#172B46] font-semibold">
              {purgeMsg}
            </div>
          )}
          {purgeErr && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-red-800 font-semibold">
              {purgeErr}
            </div>
          )}

          {!showPurgeConfirm ? (
            <button
              type="button"
              onClick={() => {
                setPurgeErr(null);
                setPurgeMsg(null);
                setPurgeWord('');
                setShowPurgeConfirm(true);
              }}
              className="cs-btn min-h-[44px] border border-red-300 bg-red-50 px-4 font-semibold text-red-800 hover:bg-red-100"
            >
              <Trash2 className="w-4 h-4" />
              Nettoyer toutes mes données et repartir à zéro
            </button>
          ) : (
            <div className="rounded-xl border border-red-300 bg-red-50 p-4 space-y-3">
              <p className="font-bold text-red-900">
                Confirmation irréversible : saisissez <span className="font-mono">NETTOYER</span> pour effacer toute la base Firestore et le cache local.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={purgeWord}
                  onChange={(e) => setPurgeWord(e.target.value)}
                  placeholder="Tapez NETTOYER"
                  className="min-h-[44px] rounded-xl border border-red-300 bg-white px-3 font-mono text-xs text-[#172B46]"
                />
                <button
                  type="button"
                  disabled={purgingData || purgeWord.trim().toUpperCase() !== 'NETTOYER'}
                  onClick={async () => {
                    setPurgingData(true);
                    setPurgeErr(null);
                    setPurgeMsg(null);
                    try {
                      const res = await purgeAllOwnerWrittenData();
                      setShowPurgeConfirm(false);
                      setPurgeWord('');
                      setPurgeMsg(`Nettoyage terminé : ${res.deletedCount} document(s) supprimé(s) et cache local réinitialisé.`);
                    } catch (err) {
                      setPurgeErr(err instanceof Error ? err.message : 'Échec du nettoyage complet.');
                    } finally {
                      setPurgingData(false);
                    }
                  }}
                  className="cs-btn min-h-[44px] bg-red-700 hover:bg-red-800 px-4 font-semibold text-white"
                >
                  {purgingData ? 'Nettoyage en cours...' : 'Confirmer le nettoyage complet'}
                </button>
                <button
                  type="button"
                  disabled={purgingData}
                  onClick={() => {
                    setShowPurgeConfirm(false);
                    setPurgeWord('');
                  }}
                  className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 font-semibold text-[#172B46]"
                >
                  Annuler
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
