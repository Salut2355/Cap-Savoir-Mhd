import React, { useMemo, useState } from 'react';
import { Plus, PhoneCall, UserCheck, X, Calendar, Phone, MessageCircle } from 'lucide-react';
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

const STAGE_KEYS = Object.keys(PROSPECT_STAGE_LABELS) as ProspectStage[];

export const ProspectsView: React.FC = () => {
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
  const [showCreate, setShowCreate] = useState(false);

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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#29445F] text-white flex items-center justify-center shrink-0 shadow-xs">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-[#172B46] tracking-tight">
              Prospects & Relances ({prospects.length})
            </h1>
            <p className="text-xs text-[#29445F] mt-0.5">
              Détection anti-doublon, historique de relances et conversion directe en fiche élève.
            </p>
          </div>
        </div>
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
      </div>

      {actionMsg && (
        <div className="cs-info-box px-4 py-3 text-xs flex items-center justify-between gap-3">
          <span className="font-medium">{actionMsg}</span>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            className="min-h-[36px] px-2 text-[#172B46] font-bold hover:underline cursor-pointer"
          >
            Fermer
          </button>
        </div>
      )}

      <div className="flex items-center gap-6 border-b border-[#172B46]/15 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setStageFilter('ALL')}
          className={`min-h-[44px] pb-2.5 pt-1 border-b-2 text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
            stageFilter === 'ALL'
              ? 'border-[#F28A45] text-[#172B46]'
              : 'border-transparent text-[#29445F] hover:text-[#172B46]'
          }`}
        >
          Tous ({prospects.length})
        </button>
        {STAGE_KEYS.map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStageFilter(st)}
            className={`min-h-[44px] pb-2.5 pt-1 border-b-2 text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
              stageFilter === st
                ? 'border-[#F28A45] text-[#172B46]'
                : 'border-transparent text-[#29445F] hover:text-[#172B46]'
            }`}
          >
            {PROSPECT_STAGE_LABELS[st]} ({stageCounts[st]})
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.length === 0 ? (
          <div className="md:col-span-2 cs-panel p-10 text-center text-sm text-[#29445F] space-y-3">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-[#DCE8F0] text-[#172B46]">
              <PhoneCall className="w-5 h-5" />
            </div>
            <p className="font-semibold text-[#172B46]">Aucun prospect dans cette étape.</p>
            {stageFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setStageFilter('ALL')}
                className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-xs text-[#172B46] hover:bg-[#F5F4F0]"
              >
                Afficher tous les prospects
              </button>
            )}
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
              <div key={p.id} className="cs-panel p-5 space-y-3 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#DCE8F0]/85 text-[#172B46] flex items-center justify-center text-xs font-extrabold shrink-0">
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
                  <div className="pt-3 border-t border-[#172B46]/10 flex flex-wrap gap-2">
                    {telHref && (
                      <a
                        href={telHref}
                        className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3 text-xs text-[#172B46] hover:bg-[#F5F4F0]"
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
                      className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3 text-xs text-[#172B46] hover:bg-[#F5F4F0]"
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
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg cs-panel p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#172B46]">Nouveau prospect</h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                aria-label="Fermer"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-[#29445F] hover:text-[#172B46] hover:bg-[#F5F4F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3 text-xs">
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
              {error && (
                <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-red-800">{error}</div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="cs-btn min-h-[44px] border border-[#29445F]/25 px-4 text-[#172B46] hover:bg-[#F5F4F0]"
                >
                  Annuler
                </button>
                <button type="submit" disabled={savingCreate} className="cs-btn-cta min-h-[44px] px-5">
                  {savingCreate ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Follow-up Modal */}
      {followUpProspect && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-md cs-panel p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#172B46]">
                Relance — {followUpProspect.firstName} {followUpProspect.lastName}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setFollowUpProspect(null);
                  setFollowUpError(null);
                }}
                aria-label="Fermer"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-[#29445F] hover:text-[#172B46] hover:bg-[#F5F4F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddFollowUp} className="space-y-3 text-xs">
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
              {followUpError && (
                <div className="rounded-lg bg-red-50 border border-red-200 p-2.5 text-red-800">{followUpError}</div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setFollowUpProspect(null);
                    setFollowUpError(null);
                  }}
                  className="cs-btn min-h-[44px] border border-[#29445F]/25 px-4 text-[#172B46] hover:bg-[#F5F4F0]"
                >
                  Annuler
                </button>
                <button type="submit" disabled={savingFollowUp} className="cs-btn-primary min-h-[44px] px-4">
                  {savingFollowUp ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Abandon Reason Modal */}
      {abandonTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-md cs-panel p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#172B46]">
              Clôturer le prospect — {abandonTarget.prospect.firstName} {abandonTarget.prospect.lastName}
            </h3>
            <p className="text-xs text-[#29445F]">
              Statut cible : <strong>{PROSPECT_STAGE_LABELS[abandonTarget.nextStage]}</strong>. Un motif d’abandon écrit est obligatoire.
            </p>
            <div className="flex flex-wrap gap-2">
              {['Tarif', 'Horaires incompatibles', 'Injoignable', 'Choix autre centre'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAbandonReason(preset)}
                  className="min-h-[36px] rounded-lg border border-[#29445F]/20 bg-[#F5F4F0] px-3 py-1.5 text-xs font-semibold text-[#172B46] hover:bg-[#DCE8F0] cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>
            <form onSubmit={handleConfirmAbandon} className="space-y-3 text-xs">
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
              {abandonError && (
                <div className="rounded-lg bg-red-50 border border-red-200 p-2.5 text-red-800">{abandonError}</div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setAbandonTarget(null);
                    setAbandonError(null);
                  }}
                  className="cs-btn min-h-[44px] border border-[#29445F]/25 px-4 text-[#172B46] hover:bg-[#F5F4F0]"
                >
                  Annuler
                </button>
                <button type="submit" disabled={savingAbandon} className="cs-btn-primary min-h-[44px] px-4">
                  {savingAbandon ? 'Enregistrement...' : 'Confirmer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Convert Modal */}
      {convertTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-md cs-panel p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#172B46]">
                  Convertir en élève — {convertTarget.firstName} {convertTarget.lastName}
                </h3>
                <p className="text-xs text-[#29445F] mt-0.5">
                  Niveau souhaité : <strong>{convertTarget.targetLevel}</strong> (capacité max. 20 par défaut & niveau vérifié)
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setConvertTarget(null);
                  setConvertError(null);
                }}
                aria-label="Fermer"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-[#29445F] hover:text-[#172B46] hover:bg-[#F5F4F0] cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConvert} className="space-y-3 text-xs">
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
                <div className="rounded-lg border border-[#F28A45]/55 bg-[#F28A45]/12 p-3 space-y-2 text-xs">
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
                    <p className="text-red-800 font-semibold">
                      Dérogation bloquée : réservée exclusivement au propriétaire (owner).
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
                <div className="rounded-lg border border-[#F28A45]/55 bg-[#F28A45]/12 p-3 space-y-2 text-xs">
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
              {convertError && (
                <div className="rounded-lg bg-red-50 border border-red-200 p-2.5 text-red-800">{convertError}</div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setConvertTarget(null);
                    setConvertError(null);
                  }}
                  className="cs-btn min-h-[44px] border border-[#29445F]/25 px-4 text-[#172B46] hover:bg-[#F5F4F0]"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingConvert || !convGroupId}
                  className="cs-btn-cta min-h-[44px] px-4"
                >
                  {savingConvert ? 'Création...' : 'Créer la fiche élève'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
