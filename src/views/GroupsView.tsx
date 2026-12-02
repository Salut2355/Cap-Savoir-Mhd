import React, { useMemo, useState } from 'react';
import { Plus, Clock, CalendarX2, Edit3, History, X, CalendarPlus } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import {
  addDaysToIsoDate,
  DAY_LABELS_FR,
  formatDateFr,
  getCurrentAbidjanDate,
} from '../engine/abidjanDate';
import { formatGroupScheduleText } from '../engine/groupEngine';
import {
  ACADEMIC_LEVELS,
  type AcademicLevel,
  type CourseSession,
  type Group,
  type SessionStatus,
} from '../types/domain';

const SESSION_STATUS_LABELS: Record<SessionStatus, string> = {
  prevue: 'Prévue',
  realisee: 'Réalisée',
  annulee: 'Annulée (exclue)',
  reportee: 'Reportée',
  deplacee: 'Déplacée',
};

export const GroupsView: React.FC = () => {
  const {
    groups,
    students,
    groupScheduleHistory,
    sessions,
    createGroup,
    updateGroupSchedule,
    ensureSessionsForRange,
    updateSessionStatus,
    recordCenterClosure,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [editingGroup, setEditingGroup] = useState<Group | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [levels, setLevels] = useState<AcademicLevel[]>(['CP1']);
  const [capacity, setCapacity] = useState(20);
  const [room, setRoom] = useState('Salle 1');
  const [teacherName, setTeacherName] = useState('');
  const [activeDays, setActiveDays] = useState<number[]>([3, 6]);
  const [startTime, setStartTime] = useState('16:00');
  const [endTime, setEndTime] = useState('18:00');
  const [effectiveFromDate, setEffectiveFromDate] = useState(today);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Closure & session exception
  const [showClosureModal, setShowClosureModal] = useState(false);
  const [closureDate, setClosureDate] = useState(today);
  const [closureEndDate, setClosureEndDate] = useState('');
  const [closureReason, setClosureReason] = useState('');

  const [exceptionSession, setExceptionSession] = useState<CourseSession | null>(null);
  const [nextSessStatus, setNextSessStatus] = useState<SessionStatus>('annulee');
  const [rescheduledDate, setRescheduledDate] = useState(today);
  const [newStartTime, setNewStartTime] = useState('');
  const [newEndTime, setNewEndTime] = useState('');
  const [sessReason, setSessReason] = useState('');
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [closureError, setClosureError] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const openCreate = () => {
    setEditingGroup(null);
    setCode('');
    setName('');
    setLevels(['CP1', 'CP2']);
    setCapacity(20);
    setRoom('Salle 1');
    setTeacherName('');
    setActiveDays([1, 3, 5]);
    setStartTime('16:00');
    setEndTime('18:00');
    setEffectiveFromDate(today);
    setReason('');
    setError(null);
    setShowGroupModal(true);
  };

  const openEdit = (g: Group) => {
    setEditingGroup(g);
    setCode(g.code);
    setName(g.name);
    setLevels(g.levels);
    setCapacity(g.capacity);
    setRoom(g.room || '');
    setTeacherName(g.teacherName || '');
    setActiveDays(g.activeDays);
    setStartTime(g.startTime);
    setEndTime(g.endTime);
    setEffectiveFromDate(today);
    setReason('');
    setError(null);
    setShowGroupModal(true);
  };

  const toggleDay = (d: number) => {
    setActiveDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]
    );
  };

  const toggleLevel = (lvl: AcademicLevel) => {
    setLevels((prev) =>
      prev.includes(lvl) ? prev.filter((x) => x !== lvl) : [...prev, lvl]
    );
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activeDays.length === 0) {
      setError('Sélectionnez au moins un jour de cours.');
      return;
    }
    if (levels.length === 0) {
      setError('Sélectionnez au moins un niveau.');
      return;
    }
    setError(null);
    try {
      if (editingGroup) {
        await updateGroupSchedule({
          groupId: editingGroup.id,
          name,
          levels,
          capacity,
          room,
          teacherName,
          activeDays,
          startTime,
          endTime,
          effectiveFromDate,
          reason: reason || 'Modification horaire',
        });
        setBannerMsg(
          `Horaire de ${editingGroup.code} mis à jour à compter du ${formatDateFr(effectiveFromDate)}. Les séances et présences passées restent inchangées.`
        );
      } else {
        await createGroup({
          code,
          name,
          levels,
          capacity,
          room,
          teacherName,
          activeDays,
          startTime,
          endTime,
          effectiveFromDate,
        });
      }
      setShowGroupModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur d’enregistrement.');
    }
  };

  const handleGenerateWeekSessions = async () => {
    try {
      const end = addDaysToIsoDate(today, 14);
      const created = await ensureSessionsForRange(today, end);
      setBannerMsg(
        created > 0
          ? `${created} séance(s) planifiée(s) automatiquement sur les 14 prochains jours selon les horaires en vigueur.`
          : 'Le planning des 14 prochains jours est déjà généré.'
      );
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Erreur lors de la génération du planning.');
    }
  };

  const handleConfirmClosure = async (e: React.FormEvent) => {
    e.preventDefault();
    setClosureError(null);
    if (closureEndDate && closureEndDate < closureDate) {
      setClosureError('La date de fin de fermeture doit être postérieure ou égale à la date de début.');
      return;
    }
    try {
      const effectiveEnd = closureEndDate && closureEndDate > closureDate ? closureEndDate : undefined;
      const count = await recordCenterClosure({
        date: closureDate,
        endDate: effectiveEnd,
        reason: closureReason,
      });
      setShowClosureModal(false);
      setClosureEndDate('');
      setClosureReason('');
      setBannerMsg(
        effectiveEnd
          ? `Fermeture du ${formatDateFr(closureDate)} au ${formatDateFr(effectiveEnd)} enregistrée (${count} séance(s) annulée(s)).`
          : `Fermeture du ${formatDateFr(closureDate)} enregistrée (${count} séance(s) annulée(s)).`
      );
    } catch (err) {
      setClosureError(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement de la fermeture.');
    }
  };

  const handleSaveSessionException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exceptionSession) return;
    setSessionError(null);
    try {
      await updateSessionStatus({
        sessionId: exceptionSession.id,
        status: nextSessStatus,
        rescheduledToDate: nextSessStatus === 'reportee' ? rescheduledDate : undefined,
        newStartTime: newStartTime || exceptionSession.startTime,
        newEndTime: newEndTime || exceptionSession.endTime,
        reason: sessReason,
      });
      setExceptionSession(null);
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Erreur lors de la modification de la séance.');
    }
  };

  const upcomingSessions = useMemo(() => {
    return [...sessions]
      .filter((s) => s.date >= addDaysToIsoDate(today, -7))
      .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
      .slice(0, 30);
  }, [sessions, today]);

  const studentCountByGroup = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of students) {
      if (s.status === 'actif' || s.status === 'inscrit' || s.status === 'suspendu') {
        counts.set(s.groupId, (counts.get(s.groupId) || 0) + 1);
      }
    }
    return counts;
  }, [students]);

  const historyCountByGroup = useMemo(() => {
    const counts = new Map<string, number>();
    for (const h of groupScheduleHistory) {
      counts.set(h.groupId, (counts.get(h.groupId) || 0) + 1);
    }
    return counts;
  }, [groupScheduleHistory]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B254E]">Groupes & Séances</h1>
          <p className="text-xs text-slate-500">
            Horaires évolutifs avec date de prise d’effet et conservation complète de l’historique.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleGenerateWeekSessions}
            className="cs-btn min-h-[42px] border border-slate-300 bg-white px-3.5 text-xs text-[#0B254E] hover:bg-slate-50"
          >
            <CalendarPlus className="w-4 h-4" />
            Générer planning (14j)
          </button>
          <button
            type="button"
            onClick={() => {
              setClosureEndDate('');
              setClosureError(null);
              setShowClosureModal(true);
            }}
            className="cs-btn min-h-[42px] border border-amber-300 bg-amber-50 px-3.5 text-xs text-amber-900 hover:bg-amber-100"
          >
            <CalendarX2 className="w-4 h-4" />
            Fermeture centre
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="cs-btn min-h-[42px] bg-[#F26B0A] px-4 text-xs text-white hover:bg-[#e06106] shadow-xs"
          >
            <Plus className="w-4 h-4" />
            Nouveau groupe
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div className="cs-panel px-4 py-3 text-xs text-slate-800 flex items-center justify-between gap-3">
          <span>{bannerMsg}</span>
          <button type="button" onClick={() => setBannerMsg(null)} className="text-slate-500 hover:text-slate-900 font-semibold cursor-pointer">
            Fermer
          </button>
        </div>
      )}

      {/* Groups Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {groups
          .filter((g) => !g.isArchived)
          .sort((a, b) => a.code.localeCompare(b.code))
          .map((g) => {
            const count = studentCountByGroup.get(g.id) || 0;
            const historyCount = historyCountByGroup.get(g.id) || 0;
            const pct = g.capacity > 0 ? Math.min(100, Math.round((count / g.capacity) * 100)) : 0;

            return (
              <div key={g.id} className="cs-panel p-5 flex flex-col justify-between space-y-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-mono font-bold text-[#F26B0A]">{g.code}</span>
                      <h2 className="text-base font-bold text-[#0B254E]">{g.name}</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEdit(g)}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:text-[#0B254E] hover:bg-slate-50 cursor-pointer"
                      aria-label={`Modifier ${g.code}`}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                  </div>

                  <p className="mt-2.5 text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#0B254E]" />
                    {formatGroupScheduleText(g.activeDays, g.startTime, g.endTime)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Niveaux : {g.levels.join(', ')} {g.room ? `· ${g.room}` : ''}
                    {g.teacherName ? ` · Intervenant : ${g.teacherName}` : ''}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Effet {formatDateFr(g.effectiveFromDate)} · {historyCount} version(s)
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">Effectif actuel</span>
                    <strong className="tabular-nums text-[#0B254E]">
                      {count} / {g.capacity} places ({pct}%)
                    </strong>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${pct >= 90 ? 'bg-[#F26B0A]' : 'bg-[#0B254E]'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
      </div>

      {/* Sessions & Schedule History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 cs-panel p-5">
          <h2 className="text-base font-bold text-[#0B254E] mb-3">
            Séances récentes & à venir (gestion des exceptions)
          </h2>
          {upcomingSessions.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              Cliquez sur « Générer planning (14j) » ou sélectionnez une date dans Présences pour créer automatiquement les séances.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
              {upcomingSessions.map((s) => (
                <div key={s.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">
                      <span className="font-mono text-[#0B254E] mr-1">{s.groupCode}</span> · {formatDateFr(s.date)} ({s.startTime}–{s.endTime})
                    </p>
                    <p className="text-slate-500 mt-0.5">
                      {SESSION_STATUS_LABELS[s.status]}
                      {s.reason ? ` — ${s.reason}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setExceptionSession(s);
                      setNextSessStatus(s.status === 'prevue' ? 'annulee' : s.status);
                      setRescheduledDate(addDaysToIsoDate(s.date, 1));
                      setNewStartTime(s.startTime);
                      setNewEndTime(s.endTime);
                      setSessReason(s.reason || '');
                    }}
                    className="cs-btn min-h-[36px] border border-slate-200 px-3 text-xs text-slate-700 hover:bg-slate-50"
                  >
                    Exception
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 cs-panel p-5">
          <div className="flex items-center gap-2 mb-3">
            <History className="w-4 h-4 text-[#0B254E]" />
            <h2 className="text-base font-bold text-[#0B254E]">Historique des horaires</h2>
          </div>
          <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto text-xs">
            {[...groupScheduleHistory]
              .sort((a, b) => b.effectiveFromDate.localeCompare(a.effectiveFromDate))
              .map((h) => (
                <div key={h.id} className="py-3">
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span className="font-mono text-[#0B254E]">{h.groupCode}</span>
                    <span className="tabular-nums text-slate-600">Effet {formatDateFr(h.effectiveFromDate)}</span>
                  </div>
                  <p className="text-slate-700 mt-1">
                    {formatGroupScheduleText(h.days, h.startTime, h.endTime)} · {h.capacity} pl.
                  </p>
                  {h.reason && <p className="text-slate-500 mt-0.5">{h.reason}</p>}
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* Create / Edit Group Schedule Modal */}
      {showGroupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-base font-bold text-[#0B254E]">
                {editingGroup ? `Modifier l’horaire — ${editingGroup.code}` : 'Créer un groupe'}
              </h3>
              <button type="button" onClick={() => setShowGroupModal(false)} className="p-2 text-slate-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveGroup} className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                {!editingGroup && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Code groupe *</label>
                    <input
                      required
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="Ex. G4"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm uppercase"
                    />
                  </div>
                )}
                <div className={editingGroup ? 'col-span-2' : ''}>
                  <label className="block font-semibold text-slate-700 mb-1">Libellé *</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex. Groupe G4"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Capacité *</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    required
                    value={capacity}
                    onChange={(e) => setCapacity(Number(e.target.value))}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Salle</label>
                  <input
                    value={room}
                    onChange={(e) => setRoom(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Intervenant / Enseignant (optionnel — si ajout futur)
                  </label>
                  <input
                    value={teacherName}
                    onChange={(e) => setTeacherName(e.target.value)}
                    placeholder="Laisser vide si gestion en solo"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Heure début *</label>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Heure fin *</label>
                  <input
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Date de prise d’effet *
                  </label>
                  <input
                    type="date"
                    required
                    value={effectiveFromDate}
                    onChange={(e) => setEffectiveFromDate(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Jours de cours *</label>
                <div className="flex flex-wrap gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => toggleDay(d)}
                      className={`min-h-[36px] px-3 rounded-lg font-semibold border cursor-pointer ${
                        activeDays.includes(d)
                          ? 'bg-[#0B254E] text-white border-[#0B254E]'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {DAY_LABELS_FR[d]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Niveaux admis *</label>
                <div className="flex flex-wrap gap-1.5">
                  {ACADEMIC_LEVELS.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => toggleLevel(lvl)}
                      className={`min-h-[34px] px-2.5 rounded-lg font-semibold border cursor-pointer ${
                        levels.includes(lvl)
                          ? 'bg-[#F26B0A] text-white border-[#F26B0A]'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>

              {editingGroup && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Motif de modification (historique)
                  </label>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Ex. Ajustement horaire du trimestre"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              )}

              {error && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-red-800">{error}</div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowGroupModal(false)}
                  className="min-h-[40px] rounded-xl border border-slate-300 px-4 font-semibold"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-[#0B254E] px-5 font-semibold text-white"
                >
                  Enregistrer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Center Closure Modal */}
      {showClosureModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#0B254E]">Fermeture exceptionnelle du centre</h3>
            <p className="text-xs text-slate-600">
              Toutes les séances prévues sur la date ou la plage sélectionnée seront créées si besoin puis marquées comme annulées et exclues du calcul de taux de présence.
            </p>
            <form onSubmit={handleConfirmClosure} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Du *</label>
                  <input
                    type="date"
                    required
                    value={closureDate}
                    onChange={(e) => setClosureDate(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Au (optionnel)</label>
                  <input
                    type="date"
                    min={closureDate}
                    value={closureEndDate}
                    onChange={(e) => setClosureEndDate(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Motif *</label>
                <input
                  required
                  value={closureReason}
                  onChange={(e) => setClosureReason(e.target.value)}
                  placeholder="Ex. Jour férié / Vacances scolaires / Maintenance"
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              {closureError && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-red-800">
                  {closureError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => { setShowClosureModal(false); setClosureError(null); }} className="min-h-[38px] rounded-xl border border-slate-300 px-4 font-semibold">
                  Annuler
                </button>
                <button type="submit" className="min-h-[38px] rounded-xl bg-amber-700 px-4 font-semibold text-white">
                  Confirmer la fermeture
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Session Exception Modal */}
      {exceptionSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#0B254E]">
              Exception séance — {exceptionSession.groupCode} ({formatDateFr(exceptionSession.date)})
            </h3>
            <form onSubmit={handleSaveSessionException} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Statut séance</label>
                <select
                  value={nextSessStatus}
                  onChange={(e) => setNextSessStatus(e.target.value as SessionStatus)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  <option value="annulee">Annulée (exclue des taux)</option>
                  <option value="reportee">Reportée à une autre date</option>
                  <option value="deplacee">Déplacée (horaire modifié)</option>
                  <option value="realisee">Réalisée</option>
                  <option value="prevue">Prévue</option>
                </select>
              </div>
              {nextSessStatus === 'reportee' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nouvelle date de report *</label>
                  <input
                    type="date"
                    required
                    value={rescheduledDate}
                    onChange={(e) => setRescheduledDate(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              )}
              {nextSessStatus === 'deplacee' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Début</label>
                    <input
                      type="time"
                      value={newStartTime}
                      onChange={(e) => setNewStartTime(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Fin</label>
                    <input
                      type="time"
                      value={newEndTime}
                      onChange={(e) => setNewEndTime(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                    />
                  </div>
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Motif *</label>
                <input
                  required
                  value={sessReason}
                  onChange={(e) => setSessReason(e.target.value)}
                  placeholder="Ex. Pluie / Absence professeur"
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              {sessionError && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-red-800">
                  {sessionError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => { setExceptionSession(null); setSessionError(null); }} className="min-h-[38px] rounded-xl border border-slate-300 px-4 font-semibold">
                  Annuler
                </button>
                <button type="submit" className="min-h-[38px] rounded-xl bg-[#0B254E] px-4 font-semibold text-white">
                  Appliquer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
