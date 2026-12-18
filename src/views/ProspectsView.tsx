import React, { useEffect, useMemo, useState } from 'react';
import { Plus, PhoneCall, UserCheck, Calendar, Phone, MessageCircle } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { formatDateFr, getCurrentAbidjanDate } from '../engine/abidjanDate';
import {
  PROSPECT_STAGE_LABELS,
  findPotentialDuplicateStudent,
  getDisplayedGroupOccupancy,
  getEffectiveGroupCapacity,
  isAbandonedProspectStage,
  validateGroupPlacement,
  validateProspectStageTransition,
} from '../engine/groupEngine';
import { buildTelUrl, buildWhatsAppUrl } from '../lib/whatsapp';
import { ACADEMIC_LEVELS, type AcademicLevel, type Prospect, type ProspectStage } from '../types/domain';
import { PageHeader } from '../components/ui/PageHeader';
import { UnderlineTabs } from '../components/ui/Tabs';
import { EmptyState } from '../components/ui/EmptyState';
import { BannerAlert } from '../components/ui/BannerAlert';
import { ModalShell } from '../components/ui/ModalShell';

const STAGE_KEYS = Object.keys(PROSPECT_STAGE_LABELS) as ProspectStage[];

export interface ProspectsPreset {
  stageFilter?: ProspectStage | 'ALL';
  highlightProspectId?: string | null;
  nonce: number;
}

interface ProspectsViewProps {
  preset?: ProspectsPreset | null;
  onConsumePreset?: () => void;
}

export const ProspectsView: React.FC<ProspectsViewProps> = ({ preset, onConsumePreset }) => {
  const {
    userRole,
    students,
    prospects,
    prospectFollowUps,
    groups,
    groupSeats,
    createProspect,
    updateProspectStage,
    addProspectFollowUp,
    convertProspectToStudent,
  } = useCapSavoir();
  const isOwner = userRole === 'owner';

  const today = getCurrentAbidjanDate();
  const [stageFilter, setStageFilter] = useState<ProspectStage | 'ALL'>('ALL');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  useEffect(() => {
    if (!preset) return;
    setStageFilter(preset.stageFilter || 'ALL');
    setHighlightedId(preset.highlightProspectId || null);
    onConsumePreset?.();
  }, [preset?.nonce]);

  // Create form
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [targetLevel, setTargetLevel] = useState<AcademicLevel>('CP1');
  const [channel, setChannel] = useState('Bouche-à-oreille');
  const [nextFollowUp, setNextFollowUp] = useState(today);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Follow-up modal
  const [followUpProspect, setFollowUpProspect] = useState<Prospect | null>(null);
  const [fuSummary, setFuSummary] = useState('');
  const [fuChannel, setFuChannel] = useState('Appel téléphonique');
  const [fuNextDate, setFuNextDate] = useState(today);

  // Abandon modal
  const [abandonTarget, setAbandonTarget] = useState<{ prospect: Prospect; nextStage: ProspectStage } | null>(null);
  const [abandonReason, setAbandonReason] = useState('');
  const [abandonError, setAbandonError] = useState<string | null>(null);
  const [savingAbandon, setSavingAbandon] = useState(false);

  // Convert modal
  const [convertTarget, setConvertTarget] = useState<Prospect | null>(null);
  const [convGroupId, setConvGroupId] = useState(groups.find((g) => !g.isArchived)?.id || '');
  const [convGuardianName, setConvGuardianName] = useState('');
  const [convGuardianPhone, setConvGuardianPhone] = useState('');
  const [convCourseStart, setConvCourseStart] = useState(today);
  const [confirmHomonym, setConfirmHomonym] = useState(false);
  const [homonymReason, setHomonymReason] = useState('');
  const [convLevelOverride, setConvLevelOverride] = useState(false);
  const [convCapacityOverride, setConvCapacityOverride] = useState(false);
  const [convOverrideReason, setConvOverrideReason] = useState('');
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [convertError, setConvertError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [savingCreate, setSavingCreate] = useState(false);
  const [savingFollowUp, setSavingFollowUp] = useState(false);
  const [savingConvert, setSavingConvert] = useState(false);

  const activeCountByGroup = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of groups) {
      map.set(g.id, getDisplayedGroupOccupancy(g, students, groupSeats));
    }
    return map;
  }, [groups, students, groupSeats]);

  const potentialDuplicate = useMemo(() => {
    if (!convertTarget) return undefined;
    return findPotentialDuplicateStudent(students, {
      firstName: convertTarget.firstName,
      lastName: convertTarget.lastName,
      guardianPhone: convGuardianPhone || convertTarget.phone,
    });
  }, [convertTarget, convGuardianPhone, students]);

  const convGroup = groups.find((g) => g.id === convGroupId);
  const convGroupCount = convGroupId ? activeCountByGroup.get(convGroupId) || 0 : 0;
  const convGroupCapacity = getEffectiveGroupCapacity(convGroup);
  const convLevelIncompatible = Boolean(
    convertTarget && convGroup && !convGroup.levels.includes(convertTarget.targetLevel)
  );
  const convCapacityReached = Boolean(convGroup && convGroupCount >= convGroupCapacity);

  const followUpsByProspectId = useMemo(() => {
    const map = new Map<string, (typeof prospectFollowUps)[number][]>();
    const sorted = [...prospectFollowUps].sort((a, b) => b.contactDate.localeCompare(a.contactDate));
    for (const f of sorted) {
      const list = map.get(f.prospectId);
      if (list) list.push(f);
      else map.set(f.prospectId, [f]);
    }
    return map;
  }, [prospectFollowUps]);

  const stageCounts = useMemo(() => {
    const counts: Record<ProspectStage, number> = {
      nouveau: 0,
      a_contacter: 0,
      contacte: 0,
      en_discussion: 0,
      essai: 0,
      inscription_envisagee: 0,
      converti: 0,
      abandonne: 0,
      sans_suite: 0,
    };
    for (const p of prospects) {
      counts[p.stage] = (counts[p.stage] || 0) + 1;
    }
    return counts;
  }, [prospects]);

  const filtered = useMemo(() => {
    return prospects
      .filter((p) => (stageFilter === 'ALL' ? true : p.stage === stageFilter))
      .sort((a, b) => (a.nextFollowUpDate || '9999').localeCompare(b.nextFollowUpDate || '9999'));
  }, [prospects, stageFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCreate) return;
    setError(null);
    setSavingCreate(true);
    try {
      await createProspect({
        firstName,
        lastName,
        phone,
        neighborhood,
        targetLevel,
        acquisitionChannel: channel,
        nextFollowUpDate: nextFollowUp || undefined,
        notes,
      });
      setShowCreate(false);
      setFirstName('');
      setLastName('');
      setPhone('');
      setNeighborhood('');
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur prospect.');
    } finally {
      setSavingCreate(false);
    }
  };

  const handleAddFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpProspect || savingFollowUp) return;
    setFollowUpError(null);
    setSavingFollowUp(true);
    try {
      await addProspectFollowUp({
        prospectId: followUpProspect.id,
        contactDate: today,
        channel: fuChannel,
        summary: fuSummary,
        nextFollowUpDate: fuNextDate || undefined,
      });
      setFollowUpProspect(null);
      setFuSummary('');
    } catch (err) {
      setFollowUpError(err instanceof Error ? err.message : 'Erreur lors de l’ajout de la relance.');
    } finally {
      setSavingFollowUp(false);
    }
  };

  const handleConfirmAbandon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!abandonTarget || savingAbandon) return;
    setAbandonError(null);
    const check = validateProspectStageTransition({
      nextStage: abandonTarget.nextStage,
      lossReason: abandonReason,
    });
    if (!check.ok) {
      setAbandonError(check.message);
      return;
    }
    setSavingAbandon(true);
    try {
      await updateProspectStage({
        prospectId: abandonTarget.prospect.id,
        stage: abandonTarget.nextStage,
        lossReason: check.cleanedLossReason,
      });
      setAbandonTarget(null);
      setAbandonReason('');
    } catch (err) {
      setAbandonError(err instanceof Error ? err.message : 'Erreur lors de la clôture du prospect.');
    } finally {
      setSavingAbandon(false);
    }
  };

  const handleConvert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertTarget || savingConvert) return;
    setConvertError(null);
    const chosenGroup = groups.find((g) => g.id === convGroupId);
    const placement = validateGroupPlacement({
      level: convertTarget.targetLevel,
      group: chosenGroup,
      activeMemberCount: activeCountByGroup.get(convGroupId) || 0,
      occupiesSeat: true,
      allowLevelOverride: isOwner ? convLevelOverride : false,
      allowCapacityOverride: isOwner ? convCapacityOverride : false,
      overrideReason: isOwner ? convOverrideReason : undefined,
      userRole,
    });
    if (!placement.ok) {
      setConvertError(placement.message);
      return;
    }
    if (potentialDuplicate) {
      if (!confirmHomonym) {
        setConvertError(
          `Doublon détecté (${potentialDuplicate.firstName} ${potentialDuplicate.lastName} · ${potentialDuplicate.matricule}). Cochez la confirmation d’homonyme et saisissez un motif.`
        );
        return;
      }
      if (homonymReason.trim().length < 3) {
        setConvertError('Veuillez saisir une justification d’homonyme (minimum 3 caractères).');
        return;
      }
    }
    setSavingConvert(true);
    try {
      const stu = await convertProspectToStudent({
        prospectId: convertTarget.id,
        groupId: chosenGroup!.id,
        enrollmentDate: today,
        courseStartDate: convCourseStart,
        guardianName: convGuardianName,
        guardianPhone: convGuardianPhone || convertTarget.phone,
        status: 'actif',
        confirmHomonym: Boolean(potentialDuplicate && confirmHomonym),
        homonymReason: potentialDuplicate && confirmHomonym ? homonymReason.trim() : undefined,
        levelOverride: placement.usedLevelOverride,
        capacityOverride: placement.usedCapacityOverride,
        overrideReason: placement.cleanedOverrideReason,
      });
      setConvertTarget(null);
      setConfirmHomonym(false);
      setHomonymReason('');
      setConvLevelOverride(false);
      setConvCapacityOverride(false);
      setConvOverrideReason('');
      setActionMsg(`Prospect converti en élève : ${stu.firstName} ${stu.lastName} (${stu.matricule}).`);
    } catch (err) {
      setConvertError(err instanceof Error ? err.message : 'Erreur lors de la conversion en élève.');
    } finally {
      setSavingConvert(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Prospects & Relances"
        subtitle={`${prospects.length} dossier(s) · ${
          prospects.filter(
            (p) =>
              p.nextFollowUpDate &&
              p.nextFollowUpDate <= today &&
              p.stage !== 'converti' &&
              !isAbandonedProspectStage(p.stage)
          ).length
        } relance(s) due(s)`}
        actions={
          <button
            type="button"
            onClick={() => {
              setError(null);
              setShowCreate(true);
            }}
            className="cs-btn-cta min-h-[44px] px-4 text-xs"
          >
            <Plus className="w-4 h-4" />
            Nouveau prospect
          </button>
        }
      />

      {actionMsg && (
        <BannerAlert
          tone={/impossible|erreur/i.test(actionMsg) ? 'danger' : 'info'}
          onClose={() => setActionMsg(null)}
        >
          {actionMsg}
        </BannerAlert>
      )}

      <UnderlineTabs
        value={stageFilter}
        onChange={setStageFilter}
        tabs={[
          { id: 'ALL', label: `Tous (${prospects.length})` },
          ...STAGE_KEYS.map((st) => ({
            id: st,
            label: `${PROSPECT_STAGE_LABELS[st]} (${stageCounts[st]})`,
          })),
        ]}
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.length === 0 ? (
          <div className="md:col-span-2 cs-panel">
            <EmptyState
              icon={<PhoneCall className="w-5 h-5" />}
              title="Aucun prospect dans cette étape"
              action={
                stageFilter !== 'ALL' ? (
                  <button
                    type="button"
                    onClick={() => setStageFilter('ALL')}
                    className="cs-btn-secondary min-h-[44px] px-4 text-xs"
                  >
                    Afficher tous les prospects
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          filtered.map((p) => {
            const followUps = followUpsByProspectId.get(p.id) || [];
            const isOverdue =
              p.nextFollowUpDate &&
              p.nextFollowUpDate <= today &&
              p.stage !== 'converti' &&
              !isAbandonedProspectStage(p.stage);
            const telHref = buildTelUrl(p.phone);
            const waHref = buildWhatsAppUrl(
              p.phone,
              `Bonjour, suite à votre demande de renseignements auprès de CAP SAVOIR pour ${p.firstName} ${p.lastName} (${p.targetLevel})...`
            );
            const initials = `${(p.firstName || '').charAt(0).toUpperCase()}${(p.lastName || '').charAt(0).toUpperCase()}` || 'PR';
            return (
              <div
                key={p.id}
                className={`cs-panel p-5 space-y-3 flex flex-col justify-between transition ${
                  highlightedId === p.id ? 'ring-2 ring-[#F28A45] bg-[#EEF4F8]/40' : ''
                }`}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#EEF4F8] text-[#172B46] flex items-center justify-center text-xs font-extrabold shrink-0">
                        {initials}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-base font-extrabold text-[#172B46] truncate">
                          {p.firstName} {p.lastName}
                        </h3>
                        <p className="text-xs text-[#29445F] mt-0.5 tabular-nums">
                          {p.targetLevel} · {p.phone} {p.neighborhood ? `· ${p.neighborhood}` : ''}
                        </p>
                        <p className="text-[11px] text-[#29445F]/75 mt-0.5">Source : {p.acquisitionChannel}</p>
                      </div>
                    </div>
                    <select
                      value={p.stage}
                      disabled={p.stage === 'converti'}
                      onChange={(e) => {
                        const nextStage = e.target.value as ProspectStage;
                        if (isAbandonedProspectStage(nextStage)) {
                          setAbandonReason(p.lossReason || '');
                          setAbandonError(null);
                          setAbandonTarget({ prospect: p, nextStage });
                          return;
                        }
                        updateProspectStage({
                          prospectId: p.id,
                          stage: nextStage,
                        }).catch((err) =>
                          setActionMsg(
                            err instanceof Error ? err.message : 'Impossible de modifier l’étape du prospect.'
                          )
                        );
                      }}
                      className="cs-input min-h-[44px] px-3 text-xs font-semibold text-[#172B46]"
                    >
                      {STAGE_KEYS.map((st) => (
                        <option key={st} value={st}>
                          {PROSPECT_STAGE_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>

                  {isAbandonedProspectStage(p.stage) && (
                    <div className="cs-inset px-3 py-2.5 text-xs text-[#29445F]">
                      <span className="font-semibold text-[#172B46]">Motif d’abandon :</span>{' '}
                      {p.lossReason || 'Archive historique sans motif'}
                    </div>
                  )}

                  {p.nextFollowUpDate && p.stage !== 'converti' && !isAbandonedProspectStage(p.stage) && (
                    <div
                      className={`rounded-xl px-3 py-2 text-xs flex items-center justify-between gap-2 tabular-nums ${
                        isOverdue
                          ? 'bg-[#F28A45]/14 border border-[#F28A45]/45 text-[#172B46] font-bold'
                          : 'cs-inset text-[#29445F]'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Calendar className={`w-3.5 h-3.5 ${isOverdue ? 'text-[#c85e1b]' : 'text-[#29445F]'}`} />
                        Prochaine relance : {formatDateFr(p.nextFollowUpDate)}
                      </span>
                      {isOverdue && (
                        <span className="text-[#c85e1b] font-extrabold">À relancer</span>
                      )}
                    </div>
                  )}

                  {followUps.length > 0 && (
                    <div className="cs-lavender-box p-3 text-xs space-y-1">
                      <p className="font-semibold text-[#172B46]">
                        Dernière relance ({formatDateFr(followUps[0].contactDate)}) :
                      </p>
                      <p className="text-[#29445F]">{followUps[0].summary}</p>
                    </div>
                  )}
                </div>

                {p.stage !== 'converti' && (
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap gap-2">
                    {telHref && (
                      <a
                        href={telHref}
                        className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        Appeler
                      </a>
                    )}
                    {waHref && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cs-btn min-h-[44px] border border-[#27856F]/35 bg-[#27856F]/10 px-3 text-xs text-[#172B46] hover:bg-[#27856F]/15"
                      >
                        <MessageCircle className="w-3.5 h-3.5 text-[#27856F]" />
                        WhatsApp
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setFollowUpError(null);
                        setFollowUpProspect(p);
                        setFuSummary('');
                        setFuNextDate(today);
                      }}
                      className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      Ajouter relance
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setConvertError(null);
                        setConfirmHomonym(false);
                        setHomonymReason('');
                        setConvLevelOverride(false);
                        setConvCapacityOverride(false);
                        setConvOverrideReason('');
                        setConvertTarget(p);
                        const firstCompatAvailable =
                          groups.find(
                            (g) =>
                              !g.isArchived &&
                              g.levels.includes(p.targetLevel) &&
                              (activeCountByGroup.get(g.id) || 0) < getEffectiveGroupCapacity(g)
                          ) ||
                          groups.find((g) => !g.isArchived && g.levels.includes(p.targetLevel));
                        setConvGroupId(firstCompatAvailable?.id || '');
                        setConvGuardianName(`${p.firstName} ${p.lastName}`);
                        setConvGuardianPhone(p.phone);
                        setConvCourseStart(today);
                      }}
                      className="cs-btn-primary min-h-[44px] px-3.5 text-xs"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      Convertir en élève
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Create Prospect Modal */}
      <ModalShell
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="Nouveau prospect"
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="prospect-create-form"
              disabled={savingCreate}
              className="cs-btn-cta min-h-[44px] px-5 text-xs"
            >
              {savingCreate ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </>
        }
      >
        <form id="prospect-create-form" onSubmit={handleCreate} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Prénom *</label>
              <input
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Nom *</label>
              <input
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Téléphone *</label>
              <input
                required
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Niveau souhaité *</label>
              <select
                value={targetLevel}
                onChange={(e) => setTargetLevel(e.target.value as AcademicLevel)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              >
                {ACADEMIC_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Canal</label>
              <input
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Prochaine relance</label>
              <input
                type="date"
                value={nextFollowUp}
                onChange={(e) => setNextFollowUp(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-[#172B46] mb-1">Quartier</label>
              <input
                value={neighborhood}
                onChange={(e) => setNeighborhood(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-[#172B46] mb-1">Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="cs-input w-full p-3 text-sm"
              />
            </div>
          </div>
          {error && <BannerAlert tone="danger">{error}</BannerAlert>}
        </form>
      </ModalShell>

      {/* Follow-up Modal */}
      <ModalShell
        open={Boolean(followUpProspect)}
        onClose={() => {
          setFollowUpProspect(null);
          setFollowUpError(null);
        }}
        title={
          followUpProspect
            ? `Relance — ${followUpProspect.firstName} ${followUpProspect.lastName}`
            : 'Relance'
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setFollowUpProspect(null);
                setFollowUpError(null);
              }}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="prospect-followup-form"
              disabled={savingFollowUp}
              className="cs-btn-primary min-h-[44px] px-4 text-xs"
            >
              {savingFollowUp ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </>
        }
      >
        <form id="prospect-followup-form" onSubmit={handleAddFollowUp} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold text-[#172B46] mb-1">Moyen de contact</label>
            <input
              required
              value={fuChannel}
              onChange={(e) => setFuChannel(e.target.value)}
              className="cs-input w-full min-h-[44px] px-3 text-sm"
            />
          </div>
          <div>
            <label className="block font-semibold text-[#172B46] mb-1">Résumé de l’échange *</label>
            <textarea
              required
              rows={3}
              value={fuSummary}
              onChange={(e) => setFuSummary(e.target.value)}
              className="cs-input w-full p-3 text-sm"
            />
          </div>
          <div>
            <label className="block font-semibold text-[#172B46] mb-1">Prochaine relance</label>
            <input
              type="date"
              value={fuNextDate}
              onChange={(e) => setFuNextDate(e.target.value)}
              className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
            />
          </div>
          {followUpError && <BannerAlert tone="danger">{followUpError}</BannerAlert>}
        </form>
      </ModalShell>

      {/* Abandon Reason Modal */}
      <ModalShell
        open={Boolean(abandonTarget)}
        onClose={() => {
          setAbandonTarget(null);
          setAbandonError(null);
        }}
        title={
          abandonTarget
            ? `Clôturer — ${abandonTarget.prospect.firstName} ${abandonTarget.prospect.lastName}`
            : 'Clôturer le prospect'
        }
        subtitle={
          abandonTarget
            ? `Statut cible : ${PROSPECT_STAGE_LABELS[abandonTarget.nextStage]} · Motif obligatoire`
            : undefined
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setAbandonTarget(null);
                setAbandonError(null);
              }}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="prospect-abandon-form"
              disabled={savingAbandon}
              className="cs-btn-primary min-h-[44px] px-4 text-xs"
            >
              {savingAbandon ? 'Enregistrement...' : 'Confirmer'}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {['Tarif', 'Horaires incompatibles', 'Injoignable', 'Choix autre centre'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAbandonReason(preset)}
                className={`min-h-[38px] rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                  abandonReason === preset
                    ? 'bg-[#172B46] text-white border-[#172B46]'
                    : 'bg-slate-50 text-[#172B46] border-slate-200 hover:bg-slate-100'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
          <form id="prospect-abandon-form" onSubmit={handleConfirmAbandon} className="space-y-3">
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Motif d’abandon *</label>
              <textarea
                required
                minLength={3}
                maxLength={240}
                rows={3}
                value={abandonReason}
                onChange={(e) => setAbandonReason(e.target.value)}
                placeholder="Précisez la raison de l’abandon (min. 3 caractères)..."
                className="cs-input w-full p-3 text-sm"
              />
            </div>
            {abandonError && <BannerAlert tone="danger">{abandonError}</BannerAlert>}
          </form>
        </div>
      </ModalShell>

      {/* Convert Modal */}
      <ModalShell
        open={Boolean(convertTarget)}
        onClose={() => {
          setConvertTarget(null);
          setConvertError(null);
        }}
        title={
          convertTarget
            ? `Convertir en élève — ${convertTarget.firstName} ${convertTarget.lastName}`
            : 'Convertir en élève'
        }
        subtitle={
          convertTarget
            ? `Niveau souhaité : ${convertTarget.targetLevel} · Capacité max. 20 par défaut`
            : undefined
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setConvertTarget(null);
                setConvertError(null);
              }}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="prospect-convert-form"
              disabled={savingConvert || !convGroupId}
              className="cs-btn-cta min-h-[44px] px-4 text-xs"
            >
              {savingConvert ? 'Création...' : 'Créer la fiche élève'}
            </button>
          </>
        }
      >
        {convertTarget && (
          <form id="prospect-convert-form" onSubmit={handleConvert} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Groupe d’affectation *</label>
              <select
                required
                value={convGroupId}
                onChange={(e) => {
                  setConvGroupId(e.target.value);
                  setConvLevelOverride(false);
                  setConvCapacityOverride(false);
                  setConvOverrideReason('');
                }}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              >
                {!groups.some((g) => !g.isArchived && g.levels.includes(convertTarget.targetLevel)) && (
                  <option value="">Aucun groupe compatible pour {convertTarget.targetLevel}</option>
                )}
                {groups
                  .filter((g) => !g.isArchived)
                  .map((g) => {
                    const ok = g.levels.includes(convertTarget.targetLevel);
                    const occ = activeCountByGroup.get(g.id) || 0;
                    const cap = getEffectiveGroupCapacity(g);
                    const full = occ >= cap;
                    const disabledForStaff = !isOwner && (!ok || full);
                    return (
                      <option key={g.id} value={g.id} disabled={disabledForStaff}>
                        {g.code} — {g.name} ({occ}/{cap}) · {g.levels.join('/')}
                        {!ok ? ' — Niveau incompatible' : ''}
                        {full ? ' — Complet' : ''}
                      </option>
                    );
                  })}
              </select>
            </div>
            {(convLevelIncompatible || convCapacityReached) && (
              <div className="rounded-xl border border-[#F28A45]/55 bg-[#F28A45]/12 p-3 space-y-2 text-xs">
                <p className="font-bold text-[#172B46]">
                  Contrôle de placement :
                  {convLevelIncompatible
                    ? ` niveau ${convertTarget.targetLevel} incompatible avec ${convGroup?.code}.`
                    : ''}
                  {convCapacityReached
                    ? ` capacité atteinte (${convGroupCount}/${convGroupCapacity}).`
                    : ''}
                </p>
                {!isOwner ? (
                  <p className="text-rose-700 font-semibold">
                    Dérogation bloquée : réservée au propriétaire du centre.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {convLevelIncompatible && (
                      <label className="flex items-center gap-2 font-semibold text-[#172B46] cursor-pointer min-h-[36px]">
                        <input
                          type="checkbox"
                          checked={convLevelOverride}
                          onChange={(e) => setConvLevelOverride(e.target.checked)}
                          className="w-4 h-4 accent-[#172B46]"
                        />
                        Dérogation niveau (propriétaire)
                      </label>
                    )}
                    {convCapacityReached && (
                      <label className="flex items-center gap-2 font-semibold text-[#172B46] cursor-pointer min-h-[36px]">
                        <input
                          type="checkbox"
                          checked={convCapacityOverride}
                          onChange={(e) => setConvCapacityOverride(e.target.checked)}
                          className="w-4 h-4 accent-[#172B46]"
                        />
                        Dérogation capacité au-delà de {convGroupCapacity} (propriétaire)
                      </label>
                    )}
                    {(convLevelOverride || convCapacityOverride) && (
                      <input
                        required
                        minLength={3}
                        maxLength={240}
                        value={convOverrideReason}
                        onChange={(e) => setConvOverrideReason(e.target.value)}
                        placeholder="Motif obligatoire de la dérogation *"
                        className="cs-input w-full min-h-[44px] px-3 text-xs bg-white"
                      />
                    )}
                  </div>
                )}
              </div>
            )}
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Date de début des cours *</label>
              <input
                type="date"
                required
                value={convCourseStart}
                onChange={(e) => setConvCourseStart(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Nom du tuteur / parent *</label>
              <input
                required
                value={convGuardianName}
                onChange={(e) => setConvGuardianName(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#172B46] mb-1">Téléphone tuteur *</label>
              <input
                required
                value={convGuardianPhone}
                onChange={(e) => {
                  setConvGuardianPhone(e.target.value);
                  setConfirmHomonym(false);
                }}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            {potentialDuplicate && (
              <div className="rounded-xl border border-[#F28A45]/55 bg-[#F28A45]/12 p-3 space-y-2 text-xs">
                <p className="font-bold text-[#172B46]">
                  Doublon potentiel détecté : {potentialDuplicate.firstName} {potentialDuplicate.lastName} ({potentialDuplicate.matricule}) existe déjà avec ce numéro tuteur.
                </p>
                <label className="flex items-center gap-2 font-semibold text-[#172B46] cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={confirmHomonym}
                    onChange={(e) => setConfirmHomonym(e.target.checked)}
                    className="w-4 h-4 accent-[#172B46]"
                  />
                  Confirmer qu’il s’agit d’un homonyme distinct
                </label>
                {confirmHomonym && (
                  <input
                    required
                    minLength={3}
                    value={homonymReason}
                    onChange={(e) => setHomonymReason(e.target.value)}
                    placeholder="Justification obligatoire (ex. jumeau ou homonyme vérifié) *"
                    className="cs-input w-full min-h-[44px] px-3 text-xs bg-white"
                  />
                )}
              </div>
            )}
            {convertError && <BannerAlert tone="danger">{convertError}</BannerAlert>}
          </form>
        )}
      </ModalShell>
    </div>
  );
};
