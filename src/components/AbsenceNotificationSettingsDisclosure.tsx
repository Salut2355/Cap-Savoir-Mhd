import React, { useEffect, useMemo, useState } from 'react';
import { MessageCircle, RotateCcw, Save } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import {
  ABSENCE_TEMPLATE_VARIABLES,
  DEFAULT_ABSENCE_TEMPLATE,
  DEFAULT_REPEAT_ABSENCE_TEMPLATE,
  normalizeAbsenceNotificationConfig,
  renderAbsenceMessage,
} from '../engine/absenceNotificationEngine';
import { Disclosure } from './ui/Disclosure';
import { BannerAlert } from './ui/BannerAlert';

export const AbsenceNotificationSettingsDisclosure: React.FC = () => {
  const { centerSettings, userRole, updateCenterSettings } = useCapSavoir();
  const isOwner = userRole === 'owner';

  const normalized = useMemo(
    () => normalizeAbsenceNotificationConfig(centerSettings),
    [centerSettings]
  );

  const [validationRequired, setValidationRequired] = useState(normalized.validationRequired);
  const [autoSendEnabled, setAutoSendEnabled] = useState(normalized.autoSendEnabled);
  const [alertThreshold, setAlertThreshold] = useState(normalized.alertThreshold);
  const [followUpCooldownDays, setFollowUpCooldownDays] = useState(normalized.followUpCooldownDays);
  const [absenceTemplate, setAbsenceTemplate] = useState(normalized.absenceTemplate);
  const [repeatTemplate, setRepeatTemplate] = useState(normalized.repeatTemplate);
  const [activeTemplateTab, setActiveTemplateTab] = useState<'standard' | 'seuil'>('standard');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setValidationRequired(normalized.validationRequired);
    setAutoSendEnabled(normalized.autoSendEnabled);
    setAlertThreshold(normalized.alertThreshold);
    setFollowUpCooldownDays(normalized.followUpCooldownDays);
    setAbsenceTemplate(normalized.absenceTemplate);
    setRepeatTemplate(normalized.repeatTemplate);
  }, [normalized]);

  const previewText = useMemo(() => {
    const tpl = activeTemplateTab === 'standard' ? absenceTemplate : repeatTemplate;
    return renderAbsenceMessage(tpl, {
      parentName: 'Aïcha',
      studentName: 'Imran',
      absenceDate: '28/12/2026',
      startTime: '15:00',
      endTime: '17:00',
      nextSessionDate: '30/12/2026',
      nextSessionTime: '15:00',
    });
  }, [activeTemplateTab, absenceTemplate, repeatTemplate]);

  const handleInsertToken = (token: string) => {
    if (!isOwner) return;
    if (activeTemplateTab === 'standard') {
      setAbsenceTemplate((prev) => `${prev}${prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' '}${token}`);
    } else {
      setRepeatTemplate((prev) => `${prev}${prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' '}${token}`);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || saving) return;
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      const safeThreshold = Math.min(20, Math.max(2, Math.round(Number(alertThreshold) || 3)));
      const safeCooldown = Math.min(90, Math.max(1, Math.round(Number(followUpCooldownDays) || 14)));
      const safeAbsenceTpl = absenceTemplate.trim() || DEFAULT_ABSENCE_TEMPLATE;
      const safeRepeatTpl = repeatTemplate.trim() || DEFAULT_REPEAT_ABSENCE_TEMPLATE;

      await updateCenterSettings({
        absenceNotifValidationRequired: autoSendEnabled ? validationRequired : true,
        absenceNotifAutoSendEnabled: autoSendEnabled,
        absenceNotifAlertThreshold: safeThreshold,
        absenceNotifFollowUpCooldownDays: safeCooldown,
        absenceNotifTemplate: safeAbsenceTpl.slice(0, 1500),
        absenceNotifRepeatTemplate: safeRepeatTpl.slice(0, 1500),
      });
      setMsg('Paramètres des notifications d’absence enregistrés.');
    } catch (saveErr) {
      setErr(
        saveErr instanceof Error
          ? saveErr.message
          : 'Impossible d’enregistrer les paramètres des notifications.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Disclosure
      title="Notifications d’absence (WhatsApp)"
      subtitle="Validation humaine, règle anti-spam et modèles administrables"
      badge={validationRequired ? 'Validation requise' : 'Mode auto'}
      icon={<MessageCircle className="w-4 h-4" />}
    >
      <form onSubmit={handleSave} className="space-y-4 text-xs">
        {/* Mode de fonctionnement */}
        <div className="cs-inset p-3.5 space-y-3">
          <p className="font-bold text-[#202A55]">Mode d’expédition</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={!isOwner}
              onClick={() => {
                setValidationRequired(true);
                setAutoSendEnabled(false);
              }}
              className={`min-h-[44px] rounded-xl border p-3 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                validationRequired
                  ? 'border-[#202A55] bg-[#202A55] text-white'
                  : 'border-[#DFE0E1] bg-white text-[#202A55] hover:bg-[#F5F6F9]'
              }`}
            >
              <span className="block font-bold">Validation humaine obligatoire</span>
              <span
                className={`block text-[11px] mt-0.5 ${
                  validationRequired ? 'text-white/85' : 'text-[#525B76]'
                }`}
              >
                Recommandé pendant la phase de test. Aucun envoi sans approbation.
              </span>
            </button>

            <button
              type="button"
              disabled={!isOwner}
              onClick={() => {
                setAutoSendEnabled(true);
                setValidationRequired(false);
              }}
              className={`min-h-[44px] rounded-xl border p-3 text-left transition-colors cursor-pointer disabled:opacity-60 ${
                !validationRequired && autoSendEnabled
                  ? 'border-[#F47214] bg-[#F47214] text-[#202A55]'
                  : 'border-[#DFE0E1] bg-white text-[#202A55] hover:bg-[#F5F6F9]'
              }`}
            >
              <span className="block font-bold">Mode automatique</span>
              <span
                className={`block text-[11px] mt-0.5 ${
                  !validationRequired && autoSendEnabled ? 'text-[#202A55]/90' : 'text-[#525B76]'
                }`}
              >
                Prépare en « Prête (mode auto) » avec mêmes contrôles anti-doublon.
              </span>
            </button>
          </div>
          <p className="text-[11px] text-[#525B76] leading-relaxed">
            <strong>Transparence technique :</strong> cette application utilise des liens WhatsApp
            sécurisés (<span className="font-mono">wa.me</span>). Sans API serveur WhatsApp Business
            externe, le navigateur ne peut pas envoyer un message silencieusement en arrière-plan ;
            le responsable valide l’ouverture et confirme l’envoi dans la rubrique « Notifications
            d’absence ».
          </p>
        </div>

        {/* Règles de seuil & anti-spam */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-[#202A55] mb-1">
              Seuil d’alerte de suivi (absences non justifiées)
            </label>
            <input
              type="number"
              min={2}
              max={20}
              disabled={!isOwner}
              value={alertThreshold}
              onChange={(e) => setAlertThreshold(Number(e.target.value))}
              className="cs-input w-full min-h-[44px] px-3 text-sm font-bold tabular-nums"
            />
          </div>
          <div>
            <label className="block font-semibold text-[#202A55] mb-1">
              Délai anti-spam avant nouvelle alerte de seuil (jours)
            </label>
            <input
              type="number"
              min={1}
              max={90}
              disabled={!isOwner}
              value={followUpCooldownDays}
              onChange={(e) => setFollowUpCooldownDays(Number(e.target.value))}
              className="cs-input w-full min-h-[44px] px-3 text-sm font-bold tabular-nums"
            />
          </div>
        </div>
        <p className="text-[11px] text-[#525B76] leading-relaxed">
          Après la <strong>{alertThreshold}ᵉ absence</strong>, le système enregistre l’alerte déjà
          préparée/envoyée et <strong>ne la renvoie pas automatiquement</strong> à chaque nouvelle
          absence tant que <strong>{followUpCooldownDays} jour(s)</strong> ne se sont pas écoulés.
        </p>

        {/* Modèles administrables */}
        <div className="space-y-3 pt-1">
          <div className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-xl border border-[#DFE0E1] bg-[#F5F6F9] p-0.5 font-semibold">
            <button
              type="button"
              onClick={() => setActiveTemplateTab('standard')}
              className={`min-h-[44px] px-3.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                activeTemplateTab === 'standard'
                  ? 'bg-white text-[#202A55] shadow-xs'
                  : 'text-[#525B76] hover:text-[#202A55]'
              }`}
            >
              Modèle absence injustifiée
            </button>
            <button
              type="button"
              onClick={() => setActiveTemplateTab('seuil')}
              className={`min-h-[44px] px-3.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                activeTemplateTab === 'seuil'
                  ? 'bg-white text-[#202A55] shadow-xs'
                  : 'text-[#525B76] hover:text-[#202A55]'
              }`}
            >
              Modèle alerte de suivi (seuil)
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {ABSENCE_TEMPLATE_VARIABLES.map((v) => (
              <button
                key={v.key}
                type="button"
                disabled={!isOwner}
                onClick={() => handleInsertToken(v.key)}
                title={v.label}
                className="min-h-[44px] px-2.5 rounded-xl border border-[#DFE0E1] bg-white hover:bg-[#F5F6F9] text-[#202A55] font-mono text-[11px] font-semibold cursor-pointer disabled:opacity-60"
              >
                {v.key}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-[#202A55]">
                  {activeTemplateTab === 'standard'
                    ? 'Texte officiel (modifiable)'
                    : 'Texte d’alerte de suivi (modifiable)'}
                </label>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() =>
                      activeTemplateTab === 'standard'
                        ? setAbsenceTemplate(DEFAULT_ABSENCE_TEMPLATE)
                        : setRepeatTemplate(DEFAULT_REPEAT_ABSENCE_TEMPLATE)
                    }
                    className="min-h-[44px] px-2 text-[11px] font-semibold text-[#063199] inline-flex items-center gap-1 cursor-pointer hover:underline"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Défaut
                  </button>
                )}
              </div>
              <textarea
                rows={9}
                disabled={!isOwner}
                maxLength={1500}
                value={activeTemplateTab === 'standard' ? absenceTemplate : repeatTemplate}
                onChange={(e) =>
                  activeTemplateTab === 'standard'
                    ? setAbsenceTemplate(e.target.value)
                    : setRepeatTemplate(e.target.value)
                }
                className="cs-input w-full p-3 text-sm leading-relaxed disabled:opacity-70"
              />
            </div>

            <div>
              <p className="font-semibold text-[#202A55] mb-1">Aperçu (exemple illustratif)</p>
              <pre className="whitespace-pre-wrap font-sans text-xs text-[#202A55] bg-[#F5F6F9] border border-[#DFE0E1] rounded-xl p-3 leading-relaxed min-h-[200px]">
                {previewText}
              </pre>
            </div>
          </div>
        </div>

        {msg && (
          <BannerAlert tone="success" onClose={() => setMsg(null)}>
            {msg}
          </BannerAlert>
        )}
        {err && (
          <BannerAlert tone="danger" onClose={() => setErr(null)}>
            {err}
          </BannerAlert>
        )}

        {isOwner ? (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="cs-btn-primary min-h-[44px] px-5 text-xs"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Enregistrement...' : 'Enregistrer les règles'}
            </button>
          </div>
        ) : (
          <p className="text-[11px] text-[#525B76]">
            Seul le propriétaire peut modifier les modèles et le mode d’expédition.
          </p>
        )}
      </form>
    </Disclosure>
  );
};
