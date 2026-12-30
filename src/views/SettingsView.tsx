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
  Users,
  Wallet,
  Building2,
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
import { PageHeader } from '../components/ui/PageHeader';
import { SectionCard } from '../components/ui/SectionCard';
import { BannerAlert } from '../components/ui/BannerAlert';
import { Disclosure } from '../components/ui/Disclosure';
import { AbsenceNotificationSettingsDisclosure } from '../components/AbsenceNotificationSettingsDisclosure';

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
      <PageHeader
        title="Paramètres"
        subtitle="Centre, tarifs, sécurité et sauvegardes."
      />

      {/* Profile Summary Card (matches mockup #8/#9/#10) */}
      <div className="cs-panel p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-full bg-gradient-to-br from-[#202A55] to-[#063199] text-white flex items-center justify-center text-sm font-extrabold shrink-0">
            {(user?.displayName || user?.email || 'CS')
              .split(/[\s.@]+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((p) => p[0]?.toUpperCase() || '')
              .join('') || 'CS'}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-base font-extrabold text-[#202A55] truncate">
                {user?.displayName || 'Utilisateur'}
              </p>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                  isOwner
                    ? 'bg-[#FFF3E6] text-[#8A3700]'
                    : 'bg-[#F0F4FD] text-[#063199]'
                }`}
              >
                {isOwner ? 'Propriétaire' : 'Collaborateur'}
              </span>
            </div>
            <p className="text-xs text-[#525B76] truncate mt-0.5">{user?.email || ''}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5F6F9] border border-[#DFE0E1] px-2.5 py-1.5 font-semibold text-[#202A55]">
            <Smartphone className="w-3.5 h-3.5 text-[#063199]" />
            {devices.filter((d) => d.status === 'active').length} appareil(s) actif(s)
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-semibold ${
              pinConfig?.enabled
                ? 'bg-[#E6F6E8] border-[#129D20]/30 text-[#0C5E14]'
                : 'bg-[#FFF8EB] border-[#F79A25]/40 text-[#8A3700]'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            PIN {pinConfig?.enabled ? 'actif' : 'inactif'}
          </span>
        </div>
      </div>

      {/* SECTION 1: Backup & Restore */}
      <SectionCard
        title="Sauvegardes"
        subtitle={`Dernière : ${centerSettings?.lastSuccessfulBackupAt || 'Aucune'}`}
        icon={<HardDrive className="w-4 h-4" />}
        bodyClassName="space-y-4"
        action={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownloadJsonBackup}
              className="cs-btn-cta min-h-[44px] px-4 text-sm"
            >
              <Download className="w-4 h-4" /> Télécharger
            </button>

            {!driveTokenActive ? (
              <button
                type="button"
                onClick={() => connectDriveAndRefresh().catch((e) => setBackupErr(e.message))}
                className="cs-btn-secondary min-h-[44px] px-4 text-sm"
              >
                <RefreshCw className="w-4 h-4" /> Google Drive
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
                    setBackupMsg(`Sauvegarde Drive réussie : ${r.fileName} (${r.recordCount} éléments).`);
                  } catch (e) {
                    setBackupErr(e instanceof Error ? e.message : 'Erreur Drive.');
                  }
                }}
                className="cs-btn-secondary min-h-[44px] px-4 text-sm"
              >
                <HardDrive className="w-4 h-4" />
                {backupInProgress ? 'Sauvegarde...' : 'Envoyer sur Drive'}
              </button>
            )}
          </div>
        }
      >
        <p className="text-xs text-[#525B76] cs-info-box p-3.5 leading-relaxed">
          Conservez régulièrement une copie JSON sur un autre support. La connexion Google Drive reste facultative.
        </p>

        {backupMsg && (
          <BannerAlert tone="success" onClose={() => setBackupMsg(null)}>
            {backupMsg}
          </BannerAlert>
        )}
        {backupErr && (
          <BannerAlert tone="danger" onClose={() => setBackupErr(null)}>
            {backupErr}
          </BannerAlert>
        )}

        {/* Local Restore Input & Optional Drive Files (Owner-only) */}
        {isOwner ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="cs-inset p-4 space-y-2.5">
              <p className="font-bold text-[#202A55]">Restaurer depuis un fichier JSON local</p>
              <p className="text-[#525B76]">
                Vérification SHA-256 obligatoire et sauvegarde automatique de sécurité avant restauration.
              </p>
              <label className="cs-btn-secondary min-h-[44px] px-4 text-xs">
                <Upload className="w-4 h-4" />
                Choisir un fichier .json
                <input type="file" accept="application/json,.json" onChange={handleFileUploadPreview} className="hidden" />
              </label>
            </div>

            <div className="cs-inset p-4 space-y-2.5">
              <p className="font-bold text-[#202A55]">Google Drive (Optionnel)</p>
              {driveBackups.length === 0 ? (
                <p className="text-[#525B76]">
                  {driveTokenActive
                    ? 'Aucune sauvegarde trouvée dans CAP_SAVOIR_BACKUPS.'
                    : 'Option facultative : utilisez l’export JSON local ci-contre sans aucune configuration Drive.'}
                </p>
              ) : (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {driveBackups.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-2 bg-white border border-[#DFE0E1]/85 rounded-lg px-2.5 py-1.5"
                    >
                      <span className="truncate font-mono text-[11px] text-[#202A55]">{f.name}</span>
                      <button
                        type="button"
                        onClick={() => handleDriveFilePreview(f.id)}
                        className="min-h-[44px] px-2 text-[11px] font-semibold text-[#202A55] underline shrink-0 cursor-pointer"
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
          <div className="cs-inset p-4 text-xs text-[#525B76] flex items-center gap-2">
            <Lock className="w-4 h-4 text-[#525B76] shrink-0" />
            <span>
              La restauration d’une sauvegarde complète est réservée au propriétaire du centre.
            </span>
          </div>
        )}

        {/* Pending Restore Confirmation (Owner-only) */}
        {isOwner && pendingRestoreEnv && (
          <div className="cs-info-box border-2 border-[#202A55] p-4 space-y-3 text-xs">
            <p className="font-bold text-[#202A55]">
              Sauvegarde vérifiée (empreinte SHA-256 valide)
            </p>
            <p className="text-[#525B76]">
              Date export : <strong className="text-[#202A55]">{pendingRestoreEnv.exportedAtAbidjan}</strong> ·{' '}
              <strong className="text-[#202A55]">{pendingRestoreEnv.recordCount}</strong> enregistrements. Une sauvegarde de sécurité de l’état actuel sera créée avant la restauration.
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
                <div key={String(label)} className="rounded-lg border border-[#DFE0E1]/85 bg-white px-2.5 py-2 text-center">
                  <span className="block text-[11px] text-[#525B76]">{label}</span>
                  <strong className="text-sm text-[#202A55] tabular-nums">{count}</strong>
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
                className="cs-btn-secondary min-h-[44px] px-4 text-xs"
              >
                Annuler
              </button>
            </div>
          </div>
        )}

        {restoreResult && (
          <BannerAlert tone="success" onClose={() => setRestoreResult(null)}>
            <div>
              <p className="font-bold text-[#0C7516] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> Restauration vérifiée terminée
              </p>
              <p className="tabular-nums mt-0.5">
                Créés : {restoreResult.insertedCount} · Mis à jour : {restoreResult.updatedCount} · Immuables préservés : {restoreResult.skippedImmutableCount} · Élèves restaurés : {restoreResult.totalStudentsAfter} · Total paiements valides : {formatFCFA(restoreResult.totalPaymentsCashAfter)}.
              </p>
            </div>
          </BannerAlert>
        )}

        {/* Recent backup logs */}
        {backupRecords.length > 0 && (
          <div className="text-xs">
            <p className="font-semibold text-[#202A55] mb-1.5">Journal des sauvegardes</p>
            <div className="space-y-1 max-h-32 overflow-y-auto">
              {[...backupRecords]
                .sort((a, b) => b.timestampAbidjan.localeCompare(a.timestampAbidjan))
                .slice(0, 6)
                .map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between bg-slate-50/90 border border-[#DFE0E1] rounded-xl px-3 py-2 text-[#202A55]"
                  >
                    <span className="tabular-nums">
                      {b.timestampAbidjan} · {b.destination === 'google_drive' ? 'Google Drive' : 'Export JSON'} ({b.recordCount} enr.)
                    </span>
                    <span className={b.status === 'success' ? 'text-[#0C7516] font-semibold' : 'text-rose-700 font-semibold'}>
                      {b.status === 'success' ? 'Succès' : `Échec (${b.errorMessage || ''})`}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        )}
      </SectionCard>

      {/* SECTION 2: Advanced Settings as Clean Collapsible Accordions */}
      <div className="space-y-3">
        <Disclosure
          title="Appareils & Sécurité"
          subtitle="Comptes autorisés, appareils connectés et coupure des sessions"
          icon={<Shield className="w-4 h-4" />}
          badge={`${devices.filter((d) => d.status === 'active').length} actif(s)`}
        >
          <div className="space-y-4 text-xs">

          <div className="divide-y divide-[#DFE0E1]/70 max-h-56 overflow-y-auto">
            {devices.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="font-semibold text-[#202A55] flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-[#525B76] shrink-0" />
                    <span className="truncate">
                      {d.label} {d.deviceId === deviceId ? '(Cet appareil)' : ''}
                    </span>
                  </p>
                  <p className="text-[#525B76] truncate">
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
                    className="cs-btn-danger min-h-[44px] px-3 text-xs"
                  >
                    <Ban className="w-3.5 h-3.5" /> Révoquer
                  </button>
                )}
              </div>
            ))}
          </div>

          {isOwner && (
            <div className="rounded-xl border border-[#F47214]/50 bg-[#F47214]/10 p-3.5 space-y-2.5">
              <p className="font-bold text-[#202A55] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-[#B84A00]" /> Procédure en cas de perte ou vol d’appareil
              </p>
              <p className="text-[#525B76] leading-relaxed">
                1) Révoquez l’appareil ci-dessus et coupez toutes les sessions globales ; 2) Retirez l’appareil depuis myaccount.google.com/device-activity.
                <strong className="text-[#202A55]"> Limite explicite :</strong> si l’appareil volé est hors ligne, ses données locales restent protégées par le PIN et sont purgées automatiquement dès sa reconnexion.
              </p>
              {isPrimaryOwner && (
                !confirmCutSessions ? (
                  <button
                    type="button"
                    onClick={() => setConfirmCutSessions(true)}
                    className="cs-btn min-h-[44px] bg-rose-700 hover:bg-rose-800 px-3.5 font-semibold text-white"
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
                          setSecMsg('Coupure globale appliquée : tout jeton antérieur est rejeté par le serveur.');
                        } catch (err) {
                          setSecErr(err instanceof Error ? err.message : 'Échec de la coupure globale.');
                        }
                      }}
                      className="cs-btn min-h-[44px] bg-rose-800 hover:bg-rose-900 px-3.5 font-semibold text-white"
                    >
                      Confirmer la coupure immédiate
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmCutSessions(false)}
                      className="cs-btn-secondary min-h-[44px] px-3.5 text-xs"
                    >
                      Annuler
                    </button>
                  </div>
                )
              )}
            </div>
          )}

          {/* Authorized Users */}
          <div className="pt-2 border-t border-[#DFE0E1]/70 space-y-2.5">
            <p className="font-bold text-[#202A55]">
              {isOwner ? 'Comptes Google autorisés' : 'Votre accès autorisé'}
            </p>
            {authorizedUsers.map((au) => (
              <div
                key={au.id}
                className="flex items-center justify-between gap-2 bg-slate-50/90 border border-[#DFE0E1] rounded-xl px-3 py-2 text-[#202A55]"
              >
                <span className="min-w-0 truncate">
                  <strong>{au.email}</strong> ({au.role === 'owner' ? 'Propriétaire' : 'Collaborateur'}) · {au.status === 'active' ? 'Actif' : 'Révoqué'}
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
                    className="min-h-[44px] px-2 font-semibold text-[#202A55] underline cursor-pointer shrink-0"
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
            {secMsg && <p className="text-[#0C7516] font-semibold">{secMsg}</p>}
            {secErr && <p className="text-rose-700 font-semibold">{secErr}</p>}
          </div>
          </div>
        </Disclosure>

        <Disclosure
          title="Code PIN & installation"
          subtitle="Verrouillage par code, notifications et ajout sur l’écran d’accueil"
          icon={<Lock className="w-4 h-4" />}
          badge={pinConfig?.enabled ? 'Activé' : 'Désactivé'}
        >
          <div className="space-y-3 text-xs">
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
                className="min-h-[44px] text-rose-700 font-semibold underline cursor-pointer disabled:opacity-60"
              >
                Désactiver le verrouillage PIN sur cet appareil
              </button>
            )}
            {pinMsg && <p className="text-[#0C7516] font-semibold">{pinMsg}</p>}
            {pinErr && <p className="text-rose-700 font-semibold">{pinErr}</p>}
            <div className="pt-3 border-t border-[#DFE0E1]/70 space-y-3">
              <PWAInstallButton variant="card" />

              <div className="cs-lavender-box p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-[#202A55]" />
                    <span className="font-bold text-[#202A55]">
                      Notifications locales (Signaux J-{preBillingLeadDays})
                    </span>
                  </div>
                  <span
                    className={`text-[11px] font-bold ${
                      notifPerm === 'granted' && notifEnabled
                        ? 'text-[#0C7516]'
                        : notifPerm === 'denied'
                          ? 'text-rose-700'
                          : 'text-[#525B76]'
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
                <p className="text-[#525B76] leading-relaxed">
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
                          className="cs-btn-secondary min-h-[44px] px-3.5 text-xs"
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
                          className="cs-btn-secondary min-h-[44px] px-3.5 text-xs"
                        >
                          Tester une notification
                        </button>
                      </>
                    )}
                  </div>
                )}
                {notifMsg && <p className="text-[11px] font-semibold text-[#202A55]">{notifMsg}</p>}
              </div>
            </div>
          </div>
        </Disclosure>

        <Disclosure
          title="Identité du centre & délais"
          subtitle="Nom, téléphone, adresse et règles de retard"
          icon={<Building2 className="w-4 h-4" />}
        >
          <form onSubmit={handleSaveCenter} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-[#202A55] mb-1">Nom du centre</label>
                  <input
                    value={centerName}
                    onChange={(e) => setCenterName(e.target.value)}
                    disabled={!isOwner}
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">Téléphone</label>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    disabled={!isOwner}
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">Adresse</label>
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    disabled={!isOwner}
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
                <div className="sm:col-span-2 cs-info-box p-3.5 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <label className="block font-semibold text-[#202A55]">
                        Pré-alerte avant fin de cycle (J-{preBillingLeadDays})
                      </label>
                      <p className="text-[11px] text-[#525B76]">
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
                          className={`min-h-[44px] px-3 rounded-xl border font-semibold tabular-nums cursor-pointer disabled:opacity-50 transition ${
                            preBillingLeadDays === presetDays
                              ? 'bg-[#202A55] text-white border-[#202A55]'
                              : 'bg-white text-[#202A55] border-[#DFE0E1] hover:bg-slate-50'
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
                        className="cs-input w-16 min-h-[44px] px-2 text-center text-sm font-bold tabular-nums"
                      />
                    </div>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">Retard (J+)</label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={lateDays}
                    onChange={(e) => setLateDays(Number(e.target.value))}
                    disabled={!isOwner}
                    className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#202A55] mb-1">Suspension (J+)</label>
                  <input
                    type="number"
                    min={lateDays}
                    max={120}
                    value={suspensionDays}
                    onChange={(e) => setSuspensionDays(Number(e.target.value))}
                    disabled={!isOwner}
                    className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                  />
                </div>
              </div>
              {centerMsg && <p className="text-[#0C7516] font-semibold">{centerMsg}</p>}
              {centerErr && <p className="text-rose-700 font-semibold">{centerErr}</p>}
              {isOwner ? (
                <button type="submit" disabled={savingCenter} className="cs-btn-primary min-h-[44px] px-4">
                  {savingCenter ? 'Enregistrement...' : 'Enregistrer les paramètres'}
                </button>
              ) : (
              <p className="text-[#525B76]">Seul un responsable autorisé peut modifier l’identité du centre.</p>
            )}
          </form>
        </Disclosure>
      </div>

      {/* SECTION 3: Tuition Rates by Level */}
      <Disclosure
        title="Tarifs mensuels par niveau"
        subtitle="Les changements s’appliquent aux prochains cycles uniquement"
        icon={<Wallet className="w-4 h-4" />}
      >
        <div className="space-y-4 text-xs">
        <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-9 gap-2">
          {ACADEMIC_LEVELS.map((lvl) => {
            const current = tuitionRates.find((r) => r.level === lvl)?.monthlyAmount ?? INITIAL_TUITION_RATES[lvl];
            return (
              <div key={lvl} className="cs-inset p-2.5 text-center">
                <p className="font-bold text-[#202A55]">{lvl}</p>
                <p className="font-semibold text-[#0C7516] tabular-nums mt-0.5">{formatFCFA(current)}</p>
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
        {rateMsg && <p className="text-[#0C7516] font-semibold">{rateMsg}</p>}
        {rateErr && <p className="text-rose-700 font-semibold">{rateErr}</p>}
        {rateHistory.length > 0 && (
          <div className="space-y-1 max-h-28 overflow-y-auto pt-2 border-t border-[#DFE0E1]/70">
            {rateHistory.slice(0, 6).map((h) => (
              <p key={h.id} className="text-[#525B76] tabular-nums">
                {h.level} : {formatFCFA(h.previousAmount)} → {formatFCFA(h.newAmount)} (effet {formatDateFr(h.effectiveFromDate)})
              </p>
            ))}
          </div>
        )}
        </div>
      </Disclosure>

      {/* SECTION 3A: Administrable Absence Notifications */}
      <AbsenceNotificationSettingsDisclosure />

      {/* SECTION 3B: Owner-only Group Seats Consistency & Legacy Migration */}
      {isOwner && (
        <Disclosure
          title="Vérifier les places des groupes"
          subtitle="Synchroniser les effectifs si un compteur paraît décalé"
          icon={<Users className="w-4 h-4" />}
        >
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={seatMigrating}
                onClick={() => {
                  setSeatMigrationErr(null);
                  const check = verifyGroupSeatsIntegrity();
                  if (check.ok) {
                    setSeatMigrationMsg('Contrôle réussi : tous les effectifs et places de groupes sont cohérents.');
                  } else {
                    setSeatMigrationMsg(
                      `${check.issues.length} écart(s) détecté(s) : ${check.issues.slice(0, 3).join(' ; ')}`
                    );
                  }
                }}
                className="cs-btn-secondary min-h-[44px] px-4 text-xs"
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
                      `Synchronisation terminée : ${res.seatsWritten} place(s) vérifiée(s), ${res.studentsUpdated} fiche(s) élève et ${res.groupsUpdated} groupe(s) mis à jour.`
                    );
                  } catch (err) {
                    setSeatMigrationErr(
                      err instanceof Error ? err.message : 'Échec de la synchronisation des places.'
                    );
                  } finally {
                    setSeatMigrating(false);
                  }
                }}
                className="cs-btn-primary min-h-[44px] px-4 text-xs"
              >
                {seatMigrating ? 'Synchronisation...' : 'Synchroniser les places'}
              </button>
            </div>
          {seatMigrationMsg && (
            <BannerAlert tone="success" onClose={() => setSeatMigrationMsg(null)}>
              {seatMigrationMsg}
            </BannerAlert>
          )}
          {seatMigrationErr && (
            <BannerAlert tone="danger" onClose={() => setSeatMigrationErr(null)}>
              {seatMigrationErr}
            </BannerAlert>
          )}
          </div>
        </Disclosure>
      )}

      {/* SECTION 4: Owner Full Data Cleanup */}
      {isPrimaryOwner && (
        <Disclosure
          title="Réinitialisation des données"
          subtitle="Effacer les données opérationnelles de test et le cache local"
          icon={<Trash2 className="w-4 h-4" />}
          tone="danger"
        >
          <div className="space-y-3 text-xs">
          <p className="text-[#525B76] leading-relaxed">
            Supprime uniquement les <strong>données opérationnelles mutables non liées à la comptabilité</strong> et le cache hors ligne local. Par sécurité, les écritures financières immuables (paiements, ventilations, remboursements, dépenses, autres recettes, clôtures, écritures correctives), les historiques, le registre d’opérations, le journal d’audit et les fiches liées ne sont <strong>jamais</strong> supprimés par l’application. Téléchargez d’abord un <strong>Export JSON complet</strong> ci-dessus.
          </p>

          {purgeMsg && (
            <BannerAlert tone="success" onClose={() => setPurgeMsg(null)}>
              {purgeMsg}
            </BannerAlert>
          )}
          {purgeErr && (
            <BannerAlert tone="danger" onClose={() => setPurgeErr(null)}>
              {purgeErr}
            </BannerAlert>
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
              className="cs-btn-danger min-h-[44px] px-4 text-xs"
            >
              <Trash2 className="w-4 h-4" />
              Nettoyer toutes mes données et repartir à zéro
            </button>
          ) : (
            <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 space-y-3">
              <p className="font-bold text-rose-900">
                Confirmation irréversible : saisissez <span className="font-mono">NETTOYER</span> pour effacer les données du centre et le cache local.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={purgeWord}
                  onChange={(e) => setPurgeWord(e.target.value)}
                  placeholder="Tapez NETTOYER"
                  className="min-h-[44px] rounded-xl border border-rose-300 bg-white px-3 font-mono text-xs text-[#202A55]"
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
                      setPurgeMsg(
                        `Nettoyage sélectif terminé : ${res.deletedCount} document(s) mutable(s) supprimé(s), ${res.preservedImmutableCount} écriture(s)/archive(s) immuable(s) préservée(s) et cache local réinitialisé.`
                      );
                    } catch (err) {
                      setPurgeErr(err instanceof Error ? err.message : 'Échec du nettoyage complet.');
                    } finally {
                      setPurgingData(false);
                    }
                  }}
                  className="cs-btn min-h-[44px] bg-rose-700 hover:bg-rose-800 px-4 font-semibold text-white"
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
                  className="cs-btn-secondary min-h-[44px] px-4 text-xs"
                >
                  Annuler
                </button>
              </div>
            </div>
          )}
          </div>
        </Disclosure>
      )}
    </div>
  );
};
