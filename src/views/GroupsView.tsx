import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  CalendarX2,
  Clock,
  Edit3,
  History,
  Layers,
  Plus,
  X,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import {
  addDaysToIsoDate,
  DAY_LABELS_FR,
  formatDateFr,
  getCurrentAbidjanDate,
} from '../engine/abidjanDate';
import {
  compute14DayPlanningWindow,
  formatGroupScheduleText,
  getDisplayedGroupOccupancy,
} from '../engine/groupEngine';
import {
  ACADEMIC_LEVELS,
  type AcademicLevel,
  type CourseSession,
  type Group,
  type SessionStatus,
} from '../types/domain';

type GroupsSubTab = 'groupes' | 'horaires' | 'planning' | 'fermetures';
type PlanningFilter = 'next14' | 'last7' | 'all_upcoming';

const SESSION_STATUS_LABELS: Record<SessionStatus, string> = {
  prevue: 'Prévue',
  realisee: 'Réalisée',
  annulee: 'Annulée (exclue)',
  reportee: 'Reportée',
  deplacee: 'Déplacée',
};

export const GroupsView: React.FC = () => {
  const {
    userRole,
    groups,
    groupSeats,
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
  const window14 = useMemo(() => compute14DayPlanningWindow(today), [today]);

  const [subTab, setSubTab] = useState<GroupsSubTab>('groupes');
  const [planningFilter, setPlanningFilter] = useState<PlanningFilter>('next14');
  const [planningGroupFilter, setPlanningGroupFilter] = useState<string>('all');
  const [scheduleGroupFilter, setScheduleGroupFilter] = useState<string>('all');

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
  const [savingGroup, setSavingGroup] = useState(false);

  const [showClosureModal, setShowClosureModal] = useState(false);
  const [closureDate, setClosureDate] = useState(today);
  const [closureEndDate, setClosureEndDate] = useState('');
  const [closureReason, setClosureReason] = useState('');
  const [savingClosure, setSavingClosure] = useState(false);

  const [exceptionSession, setExceptionSession] = useState<CourseSession | null>(null);
  const [nextSessStatus, setNextSessStatus] = useState<SessionStatus>('annulee');
  const [rescheduledDate, setRescheduledDate] = useState(today);
  const [newStartTime, setNewStartTime] = useState('');
  const [newEndTime, setNewEndTime] = useState('');
  const [sessReason, setSessReason] = useState('');
  const [savingException, setSavingException] = useState(false);

  const [generatingPlanning, setGeneratingPlanning] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [closureError, setClosureError] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const studentCountByGroup = useMemo(() => {
    const counts = new Map<string, number>();
    for (const g of groups) {
      counts.set(g.id, getDisplayedGroupOccupancy(g, students, groupSeats));
    }
    return counts;
  }, [groups, students, groupSeats]);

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
    if (savingGroup) return;
    if (activeDays.length === 0) {
      setError('Sélectionnez au moins un jour de cours.');
      return;
    }
    if (levels.length === 0) {
      setError('Sélectionnez au moins un niveau.');
      return;
    }
    if (editingGroup) {
      const currentOccupied = studentCountByGroup.get(editingGroup.id) || 0;
      if (capacity < editingGroup.capacity && capacity < currentOccupied) {
        setError(
          `Impossible de réduire la capacité à ${capacity} : le groupe ${editingGroup.code} compte actuellement ${currentOccupied} élève(s) occupant une place.`
        );
        return;
      }
      if (userRole !== 'owner' && capacity > 20 && capacity > editingGroup.capacity) {
        setError(
          'La capacité par défaut est limitée à 20 élèves. Seul le propriétaire (owner) peut relever cette limite.'
        );
        return;
      }
    } else if (userRole !== 'owner' && capacity > 20) {
      setError(
        'La capacité par défaut d’un groupe est limitée à 20 élèves. Seul le propriétaire (owner) peut créer un groupe au-delà.'
      );
      return;
    }
    setError(null);
    setSavingGroup(true);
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
        setBannerMsg(`Groupe ${code.trim().toUpperCase()} créé.`);
      }
      setShowGroupModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur d’enregistrement.');
    } finally {
      setSavingGroup(false);
    }
  };

  const sessionsInNext14 = useMemo(() => {
    return sessions.filter(
      (s) => s.date >= window14.dateStart && s.date <= window14.dateEnd
    );
  }, [sessions, window14]);

  const handleGenerateWeekSessions = async () => {
    if (generatingPlanning) return;
    setGeneratingPlanning(true);
    try {
      const created = await ensureSessionsForRange(window14.dateStart, window14.dateEnd);
      const totalAfter = sessionsInNext14.length + created;
      setSubTab('planning');
      setPlanningFilter('next14');
      setBannerMsg(
        created > 0
          ? `${created} nouvelle(s) séance(s) créée(s) — ${totalAfter} séance(s) au total sur la fenêtre du ${formatDateFr(window14.dateStart)} au ${formatDateFr(window14.dateEnd)} (14 jours).`
          : `Le planning des 14 prochains jours (${formatDateFr(window14.dateStart)} → ${formatDateFr(window14.dateEnd)}) est à jour : ${sessionsInNext14.length} séance(s).`
      );
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Erreur lors de la génération du planning.');
    } finally {
      setGeneratingPlanning(false);
    }
  };

  const handleConfirmClosure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingClosure) return;
    setClosureError(null);
    if (closureEndDate && closureEndDate < closureDate) {
      setClosureError(
        'La date de fin de fermeture doit être postérieure ou égale à la date de début.'
      );
      return;
    }
    setSavingClosure(true);
    try {
      const effectiveEnd =
        closureEndDate && closureEndDate > closureDate ? closureEndDate : undefined;
      const count = await recordCenterClosure({
        date: closureDate,
        endDate: effectiveEnd,
        reason: closureReason,
      });
      setShowClosureModal(false);
      setClosureEndDate('');
      setClosureReason('');
      setSubTab('fermetures');
      setBannerMsg(
        effectiveEnd
          ? `Fermeture du ${formatDateFr(closureDate)} au ${formatDateFr(effectiveEnd)} enregistrée (${count} séance(s) annulée(s)).`
          : `Fermeture du ${formatDateFr(closureDate)} enregistrée (${count} séance(s) annulée(s)).`
      );
    } catch (err) {
      setClosureError(
        err instanceof Error ? err.message : 'Erreur lors de l’enregistrement de la fermeture.'
      );
    } finally {
      setSavingClosure(false);
    }
  };

  const handleSaveSessionException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exceptionSession || savingException) return;
    setSessionError(null);
    if (nextSessStatus === 'reportee') {
      if (!rescheduledDate) {
        setSessionError('Veuillez choisir une date de report.');
        return;
      }
      if (rescheduledDate === exceptionSession.date) {
        setSessionError('La date de report doit être différente de la date initiale.');
        return;
      }
    }
    setSavingException(true);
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
      setSessionError(
        err instanceof Error ? err.message : 'Erreur lors de la modification de la séance.'
      );
    } finally {
      setSavingException(false);
    }
  };

  const filteredPlanningSessions = useMemo(() => {
    const last7Start = addDaysToIsoDate(today, -7);
    return [...sessions]
      .filter((s) => {
        if (planningGroupFilter !== 'all' && s.groupId !== planningGroupFilter) return false;
        if (planningFilter === 'next14') {
          return s.date >= window14.dateStart && s.date <= window14.dateEnd;
        }
        if (planningFilter === 'last7') {
          return s.date >= last7Start && s.date < today;
        }
        return s.date >= today;
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  }, [sessions, planningFilter, planningGroupFilter, window14, today]);

  const exceptionAndClosureSessions = useMemo(() => {
    return [...sessions]
      .filter(
        (s) =>
          s.isCenterClosure ||
          s.status === 'annulee' ||
          s.status === 'reportee' ||
          s.status === 'deplacee'
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [sessions]);

  const historyCountByGroup = useMemo(() => {
    const counts = new Map<string, number>();
    for (const h of groupScheduleHistory) {
      counts.set(h.groupId, (counts.get(h.groupId) || 0) + 1);
    }
    return counts;
  }, [groupScheduleHistory]);

  const filteredScheduleHistory = useMemo(() => {
    return [...groupScheduleHistory]
      .filter((h) => scheduleGroupFilter === 'all' || h.groupId === scheduleGroupFilter)
      .sort((a, b) => b.effectiveFromDate.localeCompare(a.effectiveFromDate));
  }, [groupScheduleHistory, scheduleGroupFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#172B46] text-white flex items-center justify-center shrink-0 shadow-xs">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-[#172B46] tracking-tight">Groupes & Séances</h1>
            <p className="text-xs text-[#29445F] mt-0.5">
              Horaires évolutifs avec date de prise d’effet et conservation complète de l’historique.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={generatingPlanning}
            onClick={handleGenerateWeekSessions}
            className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-3.5 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
          >
            <CalendarPlus className="w-4 h-4" />
            {generatingPlanning ? 'Génération...' : 'Générer planning (14j)'}
          </button>
          <button
            type="button"
            onClick={() => {
              setClosureEndDate('');
              setClosureError(null);
              setShowClosureModal(true);
            }}
            className="cs-btn min-h-[44px] border border-[#F28A45]/60 bg-[#F28A45]/12 px-3.5 text-xs text-[#172B46] hover:bg-[#F28A45]/20"
          >
            <CalendarX2 className="w-4 h-4" />
            Fermeture centre
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="cs-btn-cta min-h-[44px] px-4 text-xs"
          >
            <Plus className="w-4 h-4" />
            Nouveau groupe
          </button>
        </div>
      </div>

      {/* Sous-navigation 4 espaces */}
      <div className="flex items-center gap-6 border-b border-[#172B46]/15 overflow-x-auto no-scrollbar">
        {[
          { id: 'groupes' as const, label: 'Groupes', icon: Layers },
          { id: 'horaires' as const, label: 'Horaires', icon: History },
          {
            id: 'planning' as const,
            label: `Planning (${sessionsInNext14.length})`,
            icon: Calendar,
          },
          {
            id: 'fermetures' as const,
            label: `Fermetures & exceptions (${exceptionAndClosureSessions.length})`,
            icon: CalendarX2,
          },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`min-h-[44px] pb-2.5 pt-1 border-b-2 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition ${
                active
                  ? 'border-[#F28A45] text-[#172B46]'
                  : 'border-transparent text-[#29445F] hover:text-[#172B46]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {bannerMsg && (
        <div className="cs-info-box px-4 py-3 text-xs flex items-center justify-between gap-3">
          <span>{bannerMsg}</span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="min-h-[36px] text-[#172B46] hover:underline font-bold cursor-pointer shrink-0"
          >
            Fermer
          </button>
        </div>
      )}

      {/* TAB 1: Groupes */}
      {subTab === 'groupes' && (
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
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-2xl bg-[#172B46] text-white font-mono font-extrabold text-sm flex items-center justify-center shrink-0">
                          {g.code}
                        </div>
                        <div className="min-w-0">
                          <h2 className="text-base font-extrabold text-[#172B46] truncate">{g.name}</h2>
                          <p className="text-[11px] text-[#29445F] tabular-nums">
                            Effet {formatDateFr(g.effectiveFromDate)} · {historyCount} version(s)
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openEdit(g)}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-[#29445F]/20 text-[#29445F] hover:text-[#172B46] hover:bg-[#DCE8F0]/40 cursor-pointer shrink-0"
                        aria-label={`Modifier ${g.code}`}
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="mt-3.5 cs-inset px-3 py-2.5 space-y-1">
                      <p className="text-xs font-semibold text-[#172B46] flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#27856F]" />
                        {formatGroupScheduleText(g.activeDays, g.startTime, g.endTime)}
                      </p>
                      <p className="text-xs text-[#29445F]">
                        Niveaux : <strong className="text-[#172B46]">{g.levels.join(', ')}</strong>
                        {g.room ? ` · ${g.room}` : ''}
                        {g.teacherName ? ` · Intervenant : ${g.teacherName}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#172B46]/10 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#29445F]">Effectif actuel</span>
                      <strong className="tabular-nums text-[#172B46]">
                        {count} / {g.capacity} places ({pct}%)
                      </strong>
                    </div>
                    <div className="h-2.5 rounded-full bg-[#DCE8F0] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${pct >= 90 ? 'bg-[#F28A45]' : 'bg-[#27856F]'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      )}

      {/* TAB 2: Horaires & Historique */}
      {subTab === 'horaires' && (
        <div className="cs-panel p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#172B46]" />
              <h2 className="text-base font-bold text-[#172B46]">
                Historique complet des horaires
              </h2>
            </div>
            <select
              value={scheduleGroupFilter}
              onChange={(e) => setScheduleGroupFilter(e.target.value)}
              className="cs-input min-h-[44px] px-3 text-xs"
            >
              <option value="all">Tous les groupes</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} — {g.name}
                </option>
              ))}
            </select>
          </div>
          {filteredScheduleHistory.length === 0 ? (
            <p className="text-xs text-[#29445F] py-6 text-center">
              Aucun historique d’horaire enregistré pour cette sélection.
            </p>
          ) : (
            <div className="divide-y divide-[#172B46]/10 text-xs">
              {filteredScheduleHistory.map((h) => (
                <div key={h.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 font-bold text-[#172B46]">
                      <span className="font-mono text-[#27856F]">{h.groupCode}</span>
                      <span>· {formatGroupScheduleText(h.days, h.startTime, h.endTime)}</span>
                      <span className="text-[#29445F] font-normal tabular-nums">
                        ({h.capacity} places{h.room ? ` · ${h.room}` : ''})
                      </span>
                    </div>
                    {h.reason && <p className="text-[#29445F] mt-0.5">{h.reason}</p>}
                  </div>
                  <div className="text-[#29445F] tabular-nums shrink-0">
                    Effet {formatDateFr(h.effectiveFromDate)} · {h.changedBy}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Planning 14 jours */}
      {subTab === 'planning' && (
        <div className="cs-panel p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#172B46]">Planning des séances</h2>
              <p className="text-xs text-[#29445F] tabular-nums">
                Fenêtre 14 jours exacte : du {formatDateFr(window14.dateStart)} au{' '}
                {formatDateFr(window14.dateEnd)} ({sessionsInNext14.length} séance(s)).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                value={planningFilter}
                onChange={(e) => setPlanningFilter(e.target.value as PlanningFilter)}
                className="cs-input min-h-[44px] px-3 text-xs"
              >
                <option value="next14">14 prochains jours ({sessionsInNext14.length})</option>
                <option value="last7">7 derniers jours</option>
                <option value="all_upcoming">Toutes à venir</option>
              </select>
              <select
                value={planningGroupFilter}
                onChange={(e) => setPlanningGroupFilter(e.target.value)}
                className="cs-input min-h-[44px] px-3 text-xs"
              >
                <option value="all">Tous les groupes</option>
                {groups
                  .filter((g) => !g.isArchived)
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.code}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {filteredPlanningSessions.length === 0 ? (
            <div className="py-10 text-center space-y-2.5">
              <div className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-[#DCE8F0] text-[#172B46]">
                <Calendar className="w-5 h-5" />
              </div>
              <p className="text-xs text-[#29445F]">
                Aucune séance sur cette fenêtre. Cliquez sur « Générer planning (14j) » ou ouvrez une séance dans Présences.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#172B46]/10 max-h-[480px] overflow-y-auto">
              {filteredPlanningSessions.map((s) => (
                <div key={s.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold text-[#172B46] tabular-nums">
                      <span className="font-mono text-[#27856F] mr-1">{s.groupCode}</span> ·{' '}
                      {formatDateFr(s.date)} ({s.startTime}–{s.endTime})
                      {s.room ? ` · ${s.room}` : ''}
                    </p>
                    <p className="text-[#29445F] mt-0.5">
                      {SESSION_STATUS_LABELS[s.status]}
                      {s.rescheduledToDate ? ` → reportée au ${formatDateFr(s.rescheduledToDate)}` : ''}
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
                      setSessionError(null);
                    }}
                    className="cs-btn min-h-[44px] sm:min-h-[38px] border border-[#29445F]/25 bg-white px-3 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
                  >
                    Exception
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Fermetures & exceptions */}
      {subTab === 'fermetures' && (
        <div className="cs-panel p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#172B46]">
                Fermetures exceptionnelles & séances modifiées
              </h2>
              <p className="text-xs text-[#29445F]">
                Les séances annulées sont automatiquement exclues des calculs d’assiduité.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setClosureEndDate('');
                setClosureError(null);
                setShowClosureModal(true);
              }}
              className="cs-btn min-h-[44px] border border-[#F28A45]/60 bg-[#F28A45]/12 px-3.5 text-xs text-[#172B46] hover:bg-[#F28A45]/20"
            >
              <CalendarX2 className="w-4 h-4" />
              Déclarer une fermeture
            </button>
          </div>
          {exceptionAndClosureSessions.length === 0 ? (
            <div className="py-10 text-center space-y-2.5">
              <div className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-[#DCE8F0] text-[#172B46]">
                <CalendarX2 className="w-5 h-5" />
              </div>
              <p className="text-xs text-[#29445F]">
                Aucune fermeture ou exception enregistrée pour l’instant.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#172B46]/10 text-xs">
              {exceptionAndClosureSessions.map((s) => (
                <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-[#172B46] tabular-nums">
                      <span className="font-mono text-[#27856F] mr-1">{s.groupCode}</span> ·{' '}
                      {formatDateFr(s.date)} · {SESSION_STATUS_LABELS[s.status]}
                      {s.isCenterClosure ? ' (Fermeture centre)' : ''}
                    </p>
                    <p className="text-[#29445F] mt-0.5">
                      {s.reason || 'Sans motif saisi'}
                      {s.rescheduledToDate ? ` · Report au ${formatDateFr(s.rescheduledToDate)}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setExceptionSession(s);
                      setNextSessStatus(s.status);
                      setRescheduledDate(s.rescheduledToDate || addDaysToIsoDate(s.date, 1));
                      setNewStartTime(s.startTime);
                      setNewEndTime(s.endTime);
                      setSessReason(s.reason || '');
                      setSessionError(null);
                    }}
                    className="cs-btn min-h-[44px] sm:min-h-[38px] border border-[#29445F]/25 bg-white px-3 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
                  >
                    Modifier
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Group Schedule Modal */}
      {showGroupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/55 backdrop-blur-xs p-3 sm:p-4">
          <div className="w-full max-w-xl bg-white border border-[#172B46]/15 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#172B46]/10 bg-[#F5F4F0]">
              <h3 className="text-base font-bold text-[#172B46]">
                {editingGroup ? `Modifier l’horaire — ${editingGroup.code}` : 'Créer un groupe'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGroupModal(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#29445F] hover:text-[#172B46] cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveGroup} className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                {!editingGroup && (
                  <div>
                    <label className="block font-semibold text-[#172B46] mb-1">Code groupe *</label>
                    <input
                      required
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="Ex. G4"
                      className="cs-input w-full min-h-[44px] px-3 text-sm uppercase"
                    />
                  </div>
                )}
                <div className={editingGroup ? 'col-span-2' : ''}>
                  <label className="block font-semibold text-[#172B46] mb-1">Libellé *</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex. Groupe G4"
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#172B46] mb-1">Capacité *</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    required
                    value={capacity}
                    onChange={(e) => setCapacity(Number(e.target.value))}
                    className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                  />
                  {editingGroup && (
                    <p className="mt-1 text-[11px] text-[#29445F] tabular-nums">
                      Effectif actuel : {studentCountByGroup.get(editingGroup.id) || 0} élève(s) occupant une place
                    </p>
                  )}
                </div>
                <div>
                  <label className="block font-semibold text-[#172B46] mb-1">Salle</label>
                  <input
                    value={room}
                    onChange={(e) => setRoom(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-[#172B46] mb-1">
                    Intervenant / Enseignant (optionnel)
                  </label>
                  <input
                    value={teacherName}
                    onChange={(e) => setTeacherName(e.target.value)}
                    placeholder="Laisser vide si gestion en solo"
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#172B46] mb-1">Heure début *</label>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#172B46] mb-1">Heure fin *</label>
                  <input
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold text-[#172B46] mb-1">
                    Date de prise d’effet *
                  </label>
                  <input
                    type="date"
                    required
                    value={effectiveFromDate}
                    onChange={(e) => setEffectiveFromDate(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#172B46] mb-1.5">Jours de cours *</label>
                <div className="flex flex-wrap gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => toggleDay(d)}
                      className={`min-h-[40px] px-3 rounded-lg font-semibold border cursor-pointer transition ${
                        activeDays.includes(d)
                          ? 'bg-[#172B46] text-white border-[#172B46]'
                          : 'bg-[#F5F4F0] text-[#172B46] border-[#172B46]/15 hover:bg-[#DCE8F0]/50'
                      }`}
                    >
                      {DAY_LABELS_FR[d]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#172B46] mb-1.5">Niveaux admis *</label>
                <div className="flex flex-wrap gap-1.5">
                  {ACADEMIC_LEVELS.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => toggleLevel(lvl)}
                      className={`min-h-[40px] px-3 rounded-lg font-semibold border cursor-pointer transition ${
                        levels.includes(lvl)
                          ? 'bg-[#27856F] text-white border-[#27856F]'
                          : 'bg-[#F5F4F0] text-[#172B46] border-[#172B46]/15 hover:bg-[#DCE8F0]/50'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>

              {editingGroup && (
                <div>
                  <label className="block font-semibold text-[#172B46] mb-1">
                    Motif de modification (historique)
                  </label>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Ex. Ajustement horaire du trimestre"
                    className="cs-input w-full min-h-[44px] px-3 text-sm"
                  />
                </div>
              )}

              {error && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-rose-800">{error}</div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowGroupModal(false)}
                  className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-[#172B46]"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingGroup}
                  className="cs-btn-primary min-h-[44px] px-5"
                >
                  {savingGroup ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Center Closure Modal */}
      {showClosureModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/55 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white border border-[#172B46]/15 rounded-2xl p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#172B46]">Fermeture exceptionnelle du centre</h3>
            <p className="text-xs text-[#29445F]">
              Toutes les séances prévues sur la date ou la plage sélectionnée seront créées si besoin puis marquées comme annulées et exclues du calcul de taux de présence.
            </p>
            <form onSubmit={handleConfirmClosure} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#172B46] mb-1">Du *</label>
                  <input
                    type="date"
                    required
                    value={closureDate}
                    onChange={(e) => setClosureDate(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#172B46] mb-1">Au (optionnel)</label>
                  <input
                    type="date"
                    min={closureDate}
                    value={closureEndDate}
                    onChange={(e) => setClosureEndDate(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-[#172B46] mb-1">Motif *</label>
                <input
                  required
                  value={closureReason}
                  onChange={(e) => setClosureReason(e.target.value)}
                  placeholder="Ex. Jour férié / Vacances scolaires / Maintenance"
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
              {closureError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-2.5 text-rose-800">
                  {closureError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowClosureModal(false);
                    setClosureError(null);
                  }}
                  className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-[#172B46]"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingClosure}
                  className="cs-btn-cta min-h-[44px] px-4 text-xs"
                >
                  {savingClosure ? 'Application...' : 'Confirmer la fermeture'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Session Exception Modal */}
      {exceptionSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/55 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white border border-[#172B46]/15 rounded-2xl p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-[#172B46]">
              Exception séance — {exceptionSession.groupCode} ({formatDateFr(exceptionSession.date)})
            </h3>
            <form onSubmit={handleSaveSessionException} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-[#172B46] mb-1">Statut séance</label>
                <select
                  value={nextSessStatus}
                  onChange={(e) => setNextSessStatus(e.target.value as SessionStatus)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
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
                  <label className="block font-semibold text-[#172B46] mb-1">Nouvelle date de report *</label>
                  <input
                    type="date"
                    required
                    value={rescheduledDate}
                    onChange={(e) => setRescheduledDate(e.target.value)}
                    className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                  />
                </div>
              )}
              {nextSessStatus === 'deplacee' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-[#172B46] mb-1">Début</label>
                    <input
                      type="time"
                      value={newStartTime}
                      onChange={(e) => setNewStartTime(e.target.value)}
                      className="cs-input w-full min-h-[44px] px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#172B46] mb-1">Fin</label>
                    <input
                      type="time"
                      value={newEndTime}
                      onChange={(e) => setNewEndTime(e.target.value)}
                      className="cs-input w-full min-h-[44px] px-3 text-sm"
                    />
                  </div>
                </div>
              )}
              <div>
                <label className="block font-semibold text-[#172B46] mb-1">Motif *</label>
                <input
                  required
                  value={sessReason}
                  onChange={(e) => setSessReason(e.target.value)}
                  placeholder="Ex. Pluie / Absence"
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
              {sessionError && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-rose-800">
                  {sessionError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setExceptionSession(null);
                    setSessionError(null);
                  }}
                  className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-[#172B46]"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingException}
                  className="cs-btn-primary min-h-[44px] px-4 text-xs"
                >
                  {savingException ? 'Application...' : 'Appliquer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
