import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Edit3,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { formatDateFr } from '../engine/abidjanDate';
import {
  ABSENCE_NOTIFICATION_KIND_LABELS,
  ABSENCE_NOTIFICATION_STATUS_LABELS,
  normalizeAbsenceNotificationConfig,
} from '../engine/absenceNotificationEngine';
import { buildWhatsAppUrl, formatCiPhoneForWhatsApp } from '../lib/whatsapp';
import type { AbsenceNotification } from '../types/domain';
import { SectionCard } from './ui/SectionCard';
import { BannerAlert } from './ui/BannerAlert';
import { EmptyState } from './ui/EmptyState';

type NotificationTab = 'a_verifier' | 'envoyees' | 'erreurs' | 'annulees';

interface DraftEditState {
  messageBody: string;
  recipientName: string;
  recipientPhone: string;
}

interface AbsenceNotificationsSectionProps {
  /** Permet de filtrer sur la séance courante ou afficher toutes les notifications. */
  activeSessionId?: string | null;
}

export const AbsenceNotificationsSection: React.FC<AbsenceNotificationsSectionProps> = ({
  activeSessionId,
}) => {
  const {
    centerSettings,
    absenceNotifications,
    approveAbsenceNotification,
    markAbsenceNotificationSent,
    markAbsenceNotificationError,
    retryAbsenceNotification,
    cancelAbsenceNotification,
  } = useCapSavoir();

  const notifConfig = useMemo(
    () => normalizeAbsenceNotificationConfig(centerSettings),
    [centerSettings]
  );

  const [tab, setTab] = useState<NotificationTab>('a_verifier');
  const [scope, setScope] = useState<'toutes' | 'seance'>('toutes');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editsById, setEditsById] = useState<Record<string, DraftEditState>>({});
  const [errorReasonById, setErrorReasonById] = useState<Record<string, string>>({});
  const [cancelReasonById, setCancelReasonById] = useState<Record<string, string>>({});
  const [actionMode, setActionMode] = useState<{ id: string; kind: 'error' | 'cancel' } | null>(
    null
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
    null
  );

  const scopedNotifications = useMemo(() => {
    const base =
      scope === 'seance' && activeSessionId
        ? absenceNotifications.filter((n) => n.sessionId === activeSessionId)
        : absenceNotifications;
    return [...base].sort(
      (a, b) =>
        b.absenceDate.localeCompare(a.absenceDate) ||
        b.createdAtAbidjan.localeCompare(a.createdAtAbidjan) ||
        b.id.localeCompare(a.id)
    );
  }, [absenceNotifications, scope, activeSessionId]);

  const toVerifyList = useMemo(
    () =>
      scopedNotifications.filter(
        (n) =>
          n.status === 'en_attente_validation' ||
          n.status === 'approuvee' ||
          n.status === 'prete_envoi_auto'
      ),
    [scopedNotifications]
  );

  const sentList = useMemo(
    () => scopedNotifications.filter((n) => n.status === 'envoyee'),
    [scopedNotifications]
  );

  const errorList = useMemo(
    () => scopedNotifications.filter((n) => n.status === 'erreur_envoi'),
    [scopedNotifications]
  );

  const cancelledList = useMemo(
    () => scopedNotifications.filter((n) => n.status === 'annulee'),
    [scopedNotifications]
  );

  const currentList =
    tab === 'a_verifier'
      ? toVerifyList
      : tab === 'envoyees'
        ? sentList
        : tab === 'erreurs'
          ? errorList
          : cancelledList;

  const getDraft = (n: AbsenceNotification): DraftEditState => {
    return (
      editsById[n.id] || {
        messageBody: n.messageBody,
        recipientName: n.recipientName,
        recipientPhone: n.recipientPhone || '',
      }
    );
  };

  const updateDraft = (n: AbsenceNotification, patch: Partial<DraftEditState>) => {
    setEditsById((prev) => ({
      ...prev,
      [n.id]: { ...getDraft(n), ...patch },
    }));
  };

  const runAction = async (notifId: string, fn: () => Promise<void>, successText: string) => {
    if (busyId) return;
    setBusyId(notifId);
    setFeedback(null);
    try {
      await fn();
      setActionMode(null);
      setFeedback({ tone: 'success', text: successText });
    } catch (err) {
      setFeedback({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Action impossible pour le moment.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SectionCard
      title="Notifications d’absence"
      subtitle={
        notifConfig.validationRequired
          ? 'Validation humaine obligatoire avant expédition.'
          : 'Mode automatique actif (expédition WhatsApp via wa.me, anti-doublon conservé).'
      }
      icon={<MessageCircle className="w-4 h-4" />}
      bodyClassName="space-y-4"
      action={
        activeSessionId ? (
          <div className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-xl border border-[#DFE0E1] bg-[#F5F6F9] p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setScope('toutes')}
              className={`min-h-[44px] px-3 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                scope === 'toutes'
                  ? 'bg-white text-[#202A55] shadow-xs'
                  : 'text-[#525B76] hover:text-[#202A55]'
              }`}
            >
              Toutes
            </button>
            <button
              type="button"
              onClick={() => setScope('seance')}
              className={`min-h-[44px] px-3 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                scope === 'seance'
                  ? 'bg-white text-[#202A55] shadow-xs'
                  : 'text-[#525B76] hover:text-[#202A55]'
              }`}
            >
              Cette séance
            </button>
          </div>
        ) : undefined
      }
    >
      {/* 3 états principaux + accès discret aux annulées pour traçabilité */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="États des notifications d’absence"
          className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-xl border border-[#DFE0E1] bg-[#F5F6F9] p-1 text-xs font-semibold gap-1"
        >
          <button
            role="tab"
            type="button"
            aria-selected={tab === 'a_verifier'}
            onClick={() => setTab('a_verifier')}
            className={`min-h-[44px] px-3.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              tab === 'a_verifier'
                ? 'bg-[#202A55] text-white shadow-xs'
                : 'text-[#202A55] hover:bg-white/80'
            }`}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            À vérifier ({toVerifyList.length})
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={tab === 'envoyees'}
            onClick={() => setTab('envoyees')}
            className={`min-h-[44px] px-3.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              tab === 'envoyees'
                ? 'bg-[#0C7516] text-white shadow-xs'
                : 'text-[#202A55] hover:bg-white/80'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            Envoyées ({sentList.length})
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={tab === 'erreurs'}
            onClick={() => setTab('erreurs')}
            className={`min-h-[44px] px-3.5 rounded-lg inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              tab === 'erreurs'
                ? 'bg-rose-700 text-white shadow-xs'
                : 'text-[#202A55] hover:bg-white/80'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            En erreur ({errorList.length})
          </button>
        </div>

        {cancelledList.length > 0 && (
          <button
            type="button"
            onClick={() => setTab(tab === 'annulees' ? 'a_verifier' : 'annulees')}
            className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold border cursor-pointer transition-colors tabular-nums ${
              tab === 'annulees'
                ? 'bg-[#525B76] text-white border-[#525B76]'
                : 'bg-white text-[#525B76] border-[#DFE0E1] hover:bg-[#F5F6F9]'
            }`}
          >
            Annulées ({cancelledList.length})
          </button>
        )}
      </div>

      {feedback && (
        <BannerAlert tone={feedback.tone} onClose={() => setFeedback(null)}>
          {feedback.text}
        </BannerAlert>
      )}

      {currentList.length === 0 ? (
        <EmptyState
          icon={
            tab === 'envoyees' ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : tab === 'erreurs' ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <MessageCircle className="w-5 h-5" />
            )
          }
          title={
            tab === 'a_verifier'
              ? 'Aucune notification à vérifier'
              : tab === 'envoyees'
                ? 'Aucune notification envoyée'
                : tab === 'erreurs'
                  ? 'Aucune notification en erreur'
                  : 'Aucune notification annulée'
          }
          description={
            tab === 'a_verifier'
              ? 'Dès qu’une absence non justifiée est pointée, le message est préparé automatiquement ici.'
              : tab === 'envoyees'
                ? 'Les notifications approuvées et confirmées apparaissent ici avec leur traçabilité complète.'
                : tab === 'erreurs'
                  ? 'Les numéros invalides ou échecs d’expédition apparaissent ici pour correction et renvoi.'
                  : 'Les notifications annulées manuellement ou suite à une correction de pointage sont archivées ici.'
          }
        />
      ) : (
        <div className="space-y-3">
          {currentList.map((n) => {
            const draft = getDraft(n);
            const isExpanded = expandedId === n.id;
            const isBusy = busyId === n.id;
            const validPhone = formatCiPhoneForWhatsApp(draft.recipientPhone);
            const waHref = validPhone ? buildWhatsAppUrl(validPhone, draft.messageBody) : null;
            const showInlineError = actionMode?.id === n.id && actionMode.kind === 'error';
            const showInlineCancel = actionMode?.id === n.id && actionMode.kind === 'cancel';

            return (
              <div
                key={n.id}
                className={`rounded-2xl border p-4 space-y-3 ${
                  n.status === 'erreur_envoi'
                    ? 'border-rose-200 bg-rose-50/40'
                    : n.status === 'envoyee'
                      ? 'border-[#129D20]/25 bg-[#E6F6E8]/30'
                      : n.status === 'annulee'
                        ? 'border-[#DFE0E1] bg-[#F5F6F9]/70'
                        : n.kind === 'alerte_seuil'
                          ? 'border-[#F47214]/45 bg-[#FFF8EB]/50'
                          : 'border-[#DFE0E1] bg-white'
                }`}
              >
                {/* En-tête de la notification */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-extrabold text-sm text-[#202A55] tabular-nums break-words">
                        {n.studentName} — {formatDateFr(n.absenceDate)}
                      </p>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                          n.kind === 'alerte_seuil'
                            ? 'bg-[#FFF3E6] text-[#8A3700]'
                            : 'bg-[#F0F4FD] text-[#202A55]'
                        }`}
                      >
                        {ABSENCE_NOTIFICATION_KIND_LABELS[n.kind]}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                          n.status === 'envoyee'
                            ? 'bg-[#E6F6E8] text-[#0C5E14]'
                            : n.status === 'erreur_envoi'
                              ? 'bg-rose-100 text-rose-800'
                              : n.status === 'annulee'
                                ? 'bg-slate-200 text-[#525B76]'
                                : n.status === 'approuvee'
                                  ? 'bg-[#E6F6E8] text-[#0C5E14]'
                                  : 'bg-[#F5F6F9] text-[#525B76]'
                        }`}
                      >
                        {ABSENCE_NOTIFICATION_STATUS_LABELS[n.status]}
                      </span>
                    </div>
                    <p className="text-xs text-[#525B76] tabular-nums">
                      Absence injustifiée · {n.groupCode} ({n.startTime}–{n.endTime}) ·{' '}
                      <strong className="text-[#202A55]">{n.absenceCount}</strong> abs. non just.
                    </p>
                    <p className="text-xs text-[#202A55]">
                      Parent : <strong>{n.recipientName}</strong>
                      {n.recipientPhone ? ` · ${n.recipientPhone}` : ' · Téléphone manquant'}
                    </p>
                    {(n.status === 'en_attente_validation' ||
                      n.status === 'prete_envoi_auto') && (
                      <p className="text-[11px] text-[#063199] font-medium">
                        Message préparé automatiquement.
                      </p>
                    )}
                  </div>

                  {n.status !== 'envoyee' && n.status !== 'annulee' && (
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : n.id)}
                      className="cs-btn-secondary min-h-[44px] px-3 text-xs shrink-0 self-start"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      {isExpanded ? 'Masquer l’édition' : 'Lire / modifier'}
                    </button>
                  )}
                </div>

                {/* Alertes de données manquantes / anti-spam / erreur */}
                {n.missingFields && n.missingFields.length > 0 && n.status !== 'envoyee' && (
                  <p className="text-xs font-semibold text-[#8A3700] bg-[#FFF8EB] border border-[#F79A25]/40 rounded-xl px-3 py-2">
                    Informations à vérifier : {n.missingFields.join(' · ')}.
                  </p>
                )}

                {n.followUpSuppressed && n.followUpSuppressedReason && (
                  <p className="text-xs text-[#202A55] bg-[#F0F4FD] border border-[#DFE0E1] rounded-xl px-3 py-2">
                    <strong>Anti-spam actif :</strong> {n.followUpSuppressedReason}
                  </p>
                )}

                {n.lastError && n.status === 'erreur_envoi' && (
                  <p className="text-xs font-semibold text-rose-800 bg-rose-100/80 border border-rose-200 rounded-xl px-3 py-2">
                    Anomalie : {n.lastError}
                  </p>
                )}

                {n.status === 'annulee' && (
                  <p className="text-xs text-[#525B76] bg-white border border-[#DFE0E1] rounded-xl px-3 py-2">
                    Motif d’annulation : <strong>{n.cancelReason || 'Annulée'}</strong>
                    {n.cancelledBy ? ` · par ${n.cancelledBy}` : ''}
                    {n.cancelledAtAbidjan ? ` (${n.cancelledAtAbidjan})` : ''}
                  </p>
                )}

                {/* Contenu du message (lecture seule ou édition) */}
                {isExpanded && n.status !== 'envoyee' && n.status !== 'annulee' ? (
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div>
                        <label className="block font-semibold text-[#202A55] mb-1">
                          Nom du parent
                        </label>
                        <input
                          value={draft.recipientName}
                          onChange={(e) => updateDraft(n, { recipientName: e.target.value })}
                          className="cs-input w-full min-h-[44px] px-3 text-sm"
                          placeholder="Nom du tuteur"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#202A55] mb-1">
                          Numéro WhatsApp du parent
                        </label>
                        <input
                          value={draft.recipientPhone}
                          onChange={(e) => updateDraft(n, { recipientPhone: e.target.value })}
                          className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                          placeholder="Ex. 0701020304 ou +225..."
                        />
                      </div>
                    </div>
                    <div className="text-xs">
                      <label className="block font-semibold text-[#202A55] mb-1">
                        Message (modifiable avant envoi)
                      </label>
                      <textarea
                        rows={7}
                        value={draft.messageBody}
                        onChange={(e) => updateDraft(n, { messageBody: e.target.value })}
                        className="cs-input w-full p-3 text-sm leading-relaxed"
                      />
                    </div>
                  </div>
                ) : (
                  <pre className="whitespace-pre-wrap font-sans text-xs text-[#202A55] bg-[#F5F6F9]/80 border border-[#DFE0E1]/80 rounded-xl p-3 leading-relaxed">
                    {draft.messageBody}
                  </pre>
                )}

                {/* Traçabilité pour notifications envoyées */}
                {n.status === 'envoyee' && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#525B76] tabular-nums">
                    <span>
                      Créée : {n.createdAtAbidjan}
                    </span>
                    {n.approvedBy && (
                      <span>
                        Approuvée par : <strong className="text-[#202A55]">{n.approvedBy}</strong>
                      </span>
                    )}
                    <span>
                      Envoyée par : <strong className="text-[#202A55]">{n.sentBy || '—'}</strong> (
                      {n.sentAtAbidjan || '—'})
                    </span>
                  </div>
                )}

                {/* Actions pour les notifications à vérifier */}
                {(n.status === 'en_attente_validation' ||
                  n.status === 'approuvee' ||
                  n.status === 'prete_envoi_auto') && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {n.status !== 'approuvee' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(
                            n.id,
                            () =>
                              approveAbsenceNotification({
                                notifId: n.id,
                                messageBody: draft.messageBody,
                                recipientName: draft.recipientName,
                                recipientPhone: draft.recipientPhone,
                              }),
                            `Notification approuvée pour ${n.studentName}.`
                          )
                        }
                        className="cs-btn-secondary min-h-[44px] px-3.5 text-xs"
                      >
                        <ShieldCheck className="w-4 h-4 text-[#063199]" />
                        Approuver
                      </button>
                    )}

                    {waHref && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          if (n.status !== 'approuvee') {
                            void approveAbsenceNotification({
                              notifId: n.id,
                              messageBody: draft.messageBody,
                              recipientName: draft.recipientName,
                              recipientPhone: draft.recipientPhone,
                            }).catch(() => {});
                          }
                        }}
                        className="min-h-[44px] px-3.5 rounded-xl border border-[#0C7516]/35 bg-[#0C7516]/5 hover:bg-[#0C7516]/10 text-[#0C7516] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <MessageCircle className="w-4 h-4 shrink-0" />
                        {n.status === 'approuvee' ? 'Rouvrir WhatsApp' : 'Approuver & ouvrir WhatsApp'}
                      </a>
                    )}

                    <button
                      type="button"
                      disabled={isBusy || !validPhone}
                      onClick={() =>
                        void runAction(
                          n.id,
                          () =>
                            markAbsenceNotificationSent({
                              notifId: n.id,
                              messageBody: draft.messageBody,
                              recipientName: draft.recipientName,
                              recipientPhone: draft.recipientPhone,
                            }),
                          `Envoi confirmé et tracé pour ${n.studentName}.`
                        )
                      }
                      className="cs-btn-primary min-h-[44px] px-3.5 text-xs disabled:opacity-50"
                    >
                      <Send className="w-4 h-4" />
                      Confirmer l’envoi
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        setActionMode(showInlineError ? null : { id: n.id, kind: 'error' })
                      }
                      className="min-h-[44px] px-3.5 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Signaler erreur
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        setActionMode(showInlineCancel ? null : { id: n.id, kind: 'cancel' })
                      }
                      className="min-h-[44px] px-3.5 rounded-xl border border-[#DFE0E1] bg-white hover:bg-[#F5F6F9] text-[#525B76] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      Annuler
                    </button>
                  </div>
                )}

                {/* Actions pour les notifications en erreur */}
                {n.status === 'erreur_envoi' && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void runAction(
                          n.id,
                          () =>
                            retryAbsenceNotification({
                              notifId: n.id,
                              messageBody: draft.messageBody,
                              recipientName: draft.recipientName,
                              recipientPhone: draft.recipientPhone,
                            }),
                          `Notification remise en vérification pour ${n.studentName}.`
                        )
                      }
                      className="cs-btn-primary min-h-[44px] px-3.5 text-xs"
                    >
                      <RefreshCw className="w-4 h-4" />
                      Corriger & remettre à vérifier
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        setActionMode(showInlineCancel ? null : { id: n.id, kind: 'cancel' })
                      }
                      className="min-h-[44px] px-3.5 rounded-xl border border-[#DFE0E1] bg-white hover:bg-[#F5F6F9] text-[#525B76] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Annuler
                    </button>
                  </div>
                )}

                {/* Formulaire en ligne pour signaler une erreur d'envoi */}
                {showInlineError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 space-y-2 text-xs">
                    <label className="block font-semibold text-rose-900">
                      Motif de l’erreur d’envoi
                    </label>
                    <input
                      value={errorReasonById[n.id] || ''}
                      onChange={(e) =>
                        setErrorReasonById((prev) => ({ ...prev, [n.id]: e.target.value }))
                      }
                      placeholder="Ex. Numéro invalide, compte WhatsApp introuvable, échec fournisseur"
                      className="cs-input w-full min-h-[44px] px-3 text-sm bg-white"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(
                            n.id,
                            () =>
                              markAbsenceNotificationError({
                                notifId: n.id,
                                errorMessage:
                                  errorReasonById[n.id] || 'Échec d’envoi ou numéro invalide',
                              }),
                            `Notification placée en erreur pour ${n.studentName}.`
                          )
                        }
                        className="cs-btn-danger min-h-[44px] px-3.5 text-xs"
                      >
                        Confirmer l’erreur
                      </button>
                      <button
                        type="button"
                        onClick={() => setActionMode(null)}
                        className="cs-btn-secondary min-h-[44px] px-3.5 text-xs"
                      >
                        Fermer
                      </button>
                    </div>
                  </div>
                )}

                {/* Formulaire en ligne pour annuler une notification */}
                {showInlineCancel && (
                  <div className="rounded-xl border border-[#DFE0E1] bg-[#F5F6F9] p-3 space-y-2 text-xs">
                    <label className="block font-semibold text-[#202A55]">
                      Motif d’annulation
                    </label>
                    <input
                      value={cancelReasonById[n.id] || ''}
                      onChange={(e) =>
                        setCancelReasonById((prev) => ({ ...prev, [n.id]: e.target.value }))
                      }
                      placeholder="Ex. Parent déjà prévenu par appel, absence justifiée"
                      className="cs-input w-full min-h-[44px] px-3 text-sm bg-white"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(
                            n.id,
                            () =>
                              cancelAbsenceNotification({
                                notifId: n.id,
                                reason:
                                  cancelReasonById[n.id] || 'Annulée par le responsable',
                              }),
                            `Notification annulée pour ${n.studentName}.`
                          )
                        }
                        className="cs-btn-primary min-h-[44px] px-3.5 text-xs"
                      >
                        Confirmer l’annulation
                      </button>
                      <button
                        type="button"
                        onClick={() => setActionMode(null)}
                        className="cs-btn-secondary min-h-[44px] px-3.5 text-xs"
                      >
                        Fermer
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
};
