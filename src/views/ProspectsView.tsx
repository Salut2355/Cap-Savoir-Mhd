import React, { useMemo, useState } from 'react';
import { Plus, PhoneCall, UserCheck, X, Calendar, Phone, MessageCircle } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { formatDateFr, getCurrentAbidjanDate } from '../engine/abidjanDate';
import { buildTelUrl, buildWhatsAppUrl } from '../lib/whatsapp';
import { ACADEMIC_LEVELS, type AcademicLevel, type Prospect, type ProspectStage } from '../types/domain';

const STAGE_LABELS: Record<ProspectStage, string> = {
  nouveau: 'Nouveau',
  contacte: 'Contacté',
  essai: 'Essai / Évaluation',
  converti: 'Converti en élève',
  sans_suite: 'Sans suite',
};

export const ProspectsView: React.FC = () => {
  const {
    prospects,
    prospectFollowUps,
    groups,
    createProspect,
    updateProspectStage,
    addProspectFollowUp,
    convertProspectToStudent,
  } = useCapSavoir();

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

  // Convert modal
  const [convertTarget, setConvertTarget] = useState<Prospect | null>(null);
  const [convGroupId, setConvGroupId] = useState(groups.find((g) => !g.isArchived)?.id || '');
  const [convGuardianName, setConvGuardianName] = useState('');
  const [convGuardianPhone, setConvGuardianPhone] = useState('');
  const [convCourseStart, setConvCourseStart] = useState(today);
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [convertError, setConvertError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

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
      contacte: 0,
      essai: 0,
      converti: 0,
      sans_suite: 0,
    };
    for (const p of prospects) {
      counts[p.stage] += 1;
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
    setError(null);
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
    }
  };

  const handleAddFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpProspect) return;
    setFollowUpError(null);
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
    }
  };

  const handleConvert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertTarget) return;
    setConvertError(null);
    try {
      const stu = await convertProspectToStudent({
        prospectId: convertTarget.id,
        groupId: convGroupId || groups.find((g) => !g.isArchived)?.id || '',
        enrollmentDate: today,
        courseStartDate: convCourseStart,
        guardianName: convGuardianName,
        guardianPhone: convGuardianPhone || convertTarget.phone,
        status: 'actif',
      });
      setConvertTarget(null);
      setActionMsg(`Prospect converti en élève : ${stu.firstName} ${stu.lastName} (${stu.matricule}).`);
    } catch (err) {
      setConvertError(err instanceof Error ? err.message : 'Erreur lors de la conversion en élève.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B254E]">Prospects & Relances ({prospects.length})</h1>
          <p className="text-xs text-slate-500">
            Détection anti-doublon, historique de relances et conversion directe en fiche élève.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="cs-btn min-h-[44px] bg-[#F26B0A] px-4 text-xs text-white hover:bg-[#e06106] shadow-xs"
        >
          <Plus className="w-4 h-4" />
          Nouveau prospect
        </button>
      </div>

      {actionMsg && (
        <div className="cs-panel px-4 py-2.5 text-xs text-slate-800 flex items-center justify-between gap-3">
          <span>{actionMsg}</span>
          <button type="button" onClick={() => setActionMsg(null)} className="text-slate-500 hover:text-slate-900 font-semibold cursor-pointer">
            Fermer
          </button>
        </div>
      )}

      <div className="cs-seg">
        <button
          type="button"
          onClick={() => setStageFilter('ALL')}
          className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
            stageFilter === 'ALL'
              ? 'bg-white text-[#0B254E] shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Tous ({prospects.length})
        </button>
        {(Object.keys(STAGE_LABELS) as ProspectStage[]).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStageFilter(st)}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
              stageFilter === st
                ? 'bg-white text-[#0B254E] shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {STAGE_LABELS[st]} ({stageCounts[st]})
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.length === 0 ? (
          <div className="md:col-span-2 cs-panel p-8 text-center text-sm text-slate-500 space-y-3">
            <p>Aucun prospect dans cette étape.</p>
            {stageFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setStageFilter('ALL')}
                className="cs-btn min-h-[36px] border border-slate-300 bg-white px-3.5 text-xs text-[#0B254E]"
              >
                Afficher tous les prospects
              </button>
            )}
          </div>
        ) : (
          filtered.map((p) => {
            const followUps = followUpsByProspectId.get(p.id) || [];
            const isOverdue = p.nextFollowUpDate && p.nextFollowUpDate <= today && p.stage !== 'converti' && p.stage !== 'sans_suite';
            const telHref = buildTelUrl(p.phone);
            const waHref = buildWhatsAppUrl(
              p.phone,
              `Bonjour, suite à votre demande de renseignements auprès de CAP SAVOIR pour ${p.firstName} ${p.lastName} (${p.targetLevel})...`
            );
            return (
              <div key={p.id} className="cs-panel p-5 space-y-3 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-[#0B254E]">
                        {p.firstName} {p.lastName}
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {p.targetLevel} · {p.phone} {p.neighborhood ? `· ${p.neighborhood}` : ''}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">Source : {p.acquisitionChannel}</p>
                    </div>
                    <select
                      value={p.stage}
                      disabled={p.stage === 'converti'}
                      onChange={(e) =>
                        updateProspectStage({
                          prospectId: p.id,
                          stage: e.target.value as ProspectStage,
                        }).catch((err) =>
                          setActionMsg(
                            err instanceof Error ? err.message : 'Impossible de modifier l’étape du prospect.'
                          )
                        )
                      }
                      className="cs-input min-h-[36px] px-2.5 text-xs font-semibold"
                    >
                      {(Object.keys(STAGE_LABELS) as ProspectStage[]).map((st) => (
                        <option key={st} value={st}>
                          {STAGE_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>

                  {p.nextFollowUpDate && p.stage !== 'converti' && p.stage !== 'sans_suite' && (
                    <p
                      className={`text-xs flex items-center gap-1.5 tabular-nums ${
                        isOverdue ? 'text-[#F26B0A] font-semibold' : 'text-slate-600'
                      }`}
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      Prochaine relance : {formatDateFr(p.nextFollowUpDate)}
                      {isOverdue ? ' (À relancer)' : ''}
                    </p>
                  )}

                  {followUps.length > 0 && (
                    <div className="cs-inset p-3 text-xs space-y-1">
                      <p className="font-semibold text-slate-700">Dernière relance ({formatDateFr(followUps[0].contactDate)}) :</p>
                      <p className="text-slate-600">{followUps[0].summary}</p>
                    </div>
                  )}
                </div>

                {p.stage !== 'converti' && (
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap gap-2">
                    {telHref && (
                      <a
                        href={telHref}
                        className="cs-btn min-h-[38px] border border-slate-300 bg-white px-3 text-xs text-slate-700 hover:bg-slate-50"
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
                        className="cs-btn min-h-[38px] border border-emerald-300 bg-emerald-50 px-3 text-xs text-emerald-900 hover:bg-emerald-100"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setFollowUpProspect(p);
                        setFuSummary('');
                        setFuNextDate(today);
                      }}
                      className="cs-btn min-h-[38px] border border-slate-300 bg-white px-3 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      Ajouter relance
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setConvertTarget(p);
                        setConvGroupId(groups.find((g) => !g.isArchived)?.id || '');
                        setConvGuardianName(`${p.firstName} ${p.lastName}`);
                        setConvGuardianPhone(p.phone);
                        setConvCourseStart(today);
                      }}
                      className="cs-btn min-h-[38px] bg-emerald-700 px-3 text-xs text-white hover:bg-emerald-800"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0B254E]">Nouveau prospect</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="p-1 text-slate-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Prénom *</label>
                  <input required value={firstName} onChange={(e) => setFirstName(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nom *</label>
                  <input required value={lastName} onChange={(e) => setLastName(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Téléphone *</label>
                  <input required type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Niveau souhaité *</label>
                  <select value={targetLevel} onChange={(e) => setTargetLevel(e.target.value as AcademicLevel)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white">
                    {ACADEMIC_LEVELS.map((l) => (
                      <option key={l} value={l}>{l}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Canal</label>
                  <input value={channel} onChange={(e) => setChannel(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Prochaine relance</label>
                  <input type="date" value={nextFollowUp} onChange={(e) => setNextFollowUp(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums" />
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Quartier</label>
                  <input value={neighborhood} onChange={(e) => setNeighborhood(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Notes</label>
                  <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-xl border border-slate-300 p-3 text-sm" />
                </div>
              </div>
              {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-red-800">{error}</div>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreate(false)} className="min-h-[40px] rounded-xl border border-slate-300 px-4 font-semibold">Annuler</button>
                <button type="submit" className="min-h-[40px] rounded-xl bg-[#0B254E] px-5 font-semibold text-white">Enregistrer</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Follow-up Modal */}
      {followUpProspect && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#0B254E]">
              Relance — {followUpProspect.firstName} {followUpProspect.lastName}
            </h3>
            <form onSubmit={handleAddFollowUp} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Moyen de contact</label>
                <input required value={fuChannel} onChange={(e) => setFuChannel(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Résumé de l’échange *</label>
                <textarea required rows={3} value={fuSummary} onChange={(e) => setFuSummary(e.target.value)} className="w-full rounded-xl border border-slate-300 p-3 text-sm" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Prochaine relance</label>
                <input type="date" value={fuNextDate} onChange={(e) => setFuNextDate(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums" />
              </div>
              {followUpError && <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-red-800">{followUpError}</div>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => { setFollowUpProspect(null); setFollowUpError(null); }} className="min-h-[38px] rounded-xl border border-slate-300 px-4 font-semibold">Annuler</button>
                <button type="submit" className="min-h-[38px] rounded-xl bg-[#0B254E] px-4 font-semibold text-white">Enregistrer</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Convert Modal */}
      {convertTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#0B254E]">
              Convertir en élève — {convertTarget.firstName} {convertTarget.lastName}
            </h3>
            <form onSubmit={handleConvert} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Groupe d’affectation *</label>
                <select required value={convGroupId} onChange={(e) => setConvGroupId(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white">
                  {groups.filter((g) => !g.isArchived).map((g) => (
                    <option key={g.id} value={g.id}>{g.code} — {g.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Date de début des cours *</label>
                <input type="date" required value={convCourseStart} onChange={(e) => setConvCourseStart(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Nom du tuteur / parent *</label>
                <input required value={convGuardianName} onChange={(e) => setConvGuardianName(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Téléphone tuteur *</label>
                <input required value={convGuardianPhone} onChange={(e) => setConvGuardianPhone(e.target.value)} className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm" />
              </div>
              {convertError && <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-red-800">{convertError}</div>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => { setConvertTarget(null); setConvertError(null); }} className="min-h-[38px] rounded-xl border border-slate-300 px-4 font-semibold">Annuler</button>
                <button type="submit" className="min-h-[38px] rounded-xl bg-emerald-700 px-4 font-semibold text-white">Créer la fiche élève</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
