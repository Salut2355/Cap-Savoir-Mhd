import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  CalendarX2,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit3,
  History,
  Layers,
  Plus,
  Users,
} from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { UnderlineTabs } from '../components/ui/Tabs';
import { SectionCard } from '../components/ui/SectionCard';
import { EmptyState } from '../components/ui/EmptyState';
import { BannerAlert } from '../components/ui/BannerAlert';
import { ModalShell } from '../components/ui/ModalShell';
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
  studentOccupiesGroupSeat,
} from '../engine/groupEngine';
import {
  ACADEMIC_LEVELS,
  type AcademicLevel,
  type CourseSession,
  type Group,
  type SessionStatus,
  type Student,
  type StudentStatus,
} from '../types/domain';

type GroupsSubTab = 'groupes' | 'horaires' | 'planning' | 'fermetures';
type PlanningFilter = 'next14' | 'last7' | 'all_upcoming';

export interface GroupsPreset {
  subTab?: GroupsSubTab;
  highlightGroupId?: string | null;
  nonce: number;
}

interface GroupsViewProps {
  preset?: GroupsPreset | null;
  onConsumePreset?: () => void;
  onOpenAttendanceSession?: (date: string, groupId: string) => void;
  onOpenStudentDossier?: (
    studentId: string,
    dossierTab?: 'infos' | 'finances' | 'presences' | 'chronologie'
  ) => void;
}

const SESSION_STATUS_META: Record<SessionStatus, { label: string; textClass: string }> = {
  prevue: { label: 'Prévue', textClass: 'text-[#202A55]' },
  realisee: { label: 'Réalisée', textClass: 'text-[#0C7516]' },
  annulee: { label: 'Annulée (exclue)', textClass: 'text-rose-700' },
  reportee: { label: 'Reportée', textClass: 'text-[#B84A00]' },
  deplacee: { label: 'Déplacée', textClass: 'text-[#063199]' },
};

const STUDENT_STATUS_SHORT: Partial<Record<StudentStatus, string>> = {
  inscrit: 'Inscrit',
  suspendu: 'Suspendu',
  en_pause: 'En pause',
};

export const GroupsView: React.FC<GroupsViewProps> = ({
  preset,
  onConsumePreset,
  onOpenAttendanceSession,
  onOpenStudentDossier,
}) => {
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
  const [highlightedGroupId, setHighlightedGroupId] = useState<string | null>(null);
  const [planningFilter, setPlanningFilter] = useState<PlanningFilter>('next14');
  const [planningGroupFilter, setPlanningGroupFilter] = useState<string>('all');
  const [scheduleGroupFilter, setScheduleGroupFilter] = useState<string>('all');
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState<boolean>(false);

  useEffect(() => {
    if (!preset) return;
    setSubTab(preset.subTab || 'groupes');
    if (preset.highlightGroupId) {
      setHighlightedGroupId(preset.highlightGroupId);
    }
    onConsumePreset?.();
  }, [preset?.nonce]);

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

  const studentsByGroup = useMemo(() => {
    const map = new Map<string, Student[]>();
    for (const s of students) {
      if (!s.groupId || !studentOccupiesGroupSeat(s.status)) continue;
      const list = map.get(s.groupId);
      if (list) {
        list.push(s);
      } else {
        map.set(s.groupId, [s]);
      }
    }
    for (const list of map.values()) {
      list.sort(
        (a, b) =>
          a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName)
      );
    }
    return map;
  }, [students]);

  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);

  const activeGroups = useMemo(
    () =>
      groups
        .filter((g) => !g.isArchived)
        .sort((a, b) => a.code.localeCompare(b.code)),
    [groups]
  );

  const archivedGroupsCount = groups.length - activeGroups.length;

  const displayedGroups = useMemo(
    () =>
      showArchived
        ? [...groups].sort(
            (a, b) =>
              Number(a.isArchived) - Number(b.isArchived) || a.code.localeCompare(b.code)
          )
        : activeGroups,
    [showArchived, groups, activeGroups]
  );

  const totalActiveOccupied = useMemo(
    () => activeGroups.reduce((sum, g) => sum + (studentCountByGroup.get(g.id) || 0), 0),
    [activeGroups, studentCountByGroup]
  );

  const totalActiveCapacity = useMemo(
    () => activeGroups.reduce((sum, g) => sum + Math.max(0, g.capacity), 0),
    [activeGroups]
  );

  const globalOccupancyPct =
    totalActiveCapacity > 0
      ? Math.round((totalActiveOccupied / totalActiveCapacity) * 100)
      : 0;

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
          'La capacité par défaut est limitée à 20 élèves. Seul le propriétaire du centre peut relever cette limite.'
        );
        return;
      }
    } else if (userRole !== 'owner' && capacity > 20) {
      setError(
        'La capacité par défaut d’un groupe est limitée à 20 élèves. Seul le propriétaire du centre peut créer un groupe au-delà.'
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
      <PageHeader
        title="Groupes"
        subtitle={
          activeGroups.length === 0
            ? 'Aucun groupe actif'
            : `${activeGroups.length} groupe${activeGroups.length > 1 ? 's' : ''} actif${activeGroups.length > 1 ? 's' : ''} · ${totalActiveOccupied} / ${totalActiveCapacity} places (${globalOccupancyPct} %)`
        }
        actions={
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={openCreate}
              className="cs-btn-cta min-h-[44px] px-5 text-sm w-full sm:w-auto"
            >
              <Plus className="w-4 h-4" />
              Nouveau groupe
            </button>
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                disabled={generatingPlanning}
                onClick={handleGenerateWeekSessions}
                className="cs-btn-secondary min-h-[44px] px-3 text-xs whitespace-nowrap"
              >
                <CalendarPlus className="w-4 h-4 shrink-0" />
                {generatingPlanning ? 'Création...' : 'Créer séances'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setClosureEndDate('');
                  setClosureError(null);
                  setShowClosureModal(true);
                }}
                className="cs-btn-secondary min-h-[44px] px-3 text-xs whitespace-nowrap"
              >
                <CalendarX2 className="w-4 h-4 shrink-0" />
                Fermeture
              </button>
            </div>
          </div>
        }
      />

      <UnderlineTabs
        value={subTab}
        onChange={setSubTab}
        tabs={[
          { id: 'groupes', label: 'Groupes', icon: <Layers className="w-4 h-4" /> },
          { id: 'planning', label: `Planning (${sessionsInNext14.length})`, icon: <Calendar className="w-4 h-4" /> },
          { id: 'horaires', label: 'Horaires', icon: <History className="w-4 h-4" /> },
          { id: 'fermetures', label: `Fermetures (${exceptionAndClosureSessions.length})`, icon: <CalendarX2 className="w-4 h-4" /> },
        ]}
      />

      {bannerMsg && (
        <BannerAlert
          tone={/erreur|impossible/i.test(bannerMsg) ? 'danger' : 'info'}
          onClose={() => setBannerMsg(null)}
        >
          {bannerMsg}
        </BannerAlert>
      )}

      {/* TAB 1: Groupes */}
      {subTab === 'groupes' && (
        <div className="space-y-4">
          {archivedGroupsCount > 0 && (
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className="min-h-[44px] px-2 text-xs font-semibold text-[#525B76] hover:text-[#202A55] cursor-pointer transition-colors"
              >
                {showArchived
                  ? `Masquer les archivés (${archivedGroupsCount})`
                  : `Afficher les archivés (${archivedGroupsCount})`}
              </button>
            </div>
          )}

          {displayedGroups.length === 0 ? (
            <div className="cs-panel">
              <EmptyState
                icon={<Layers className="w-5 h-5" />}
                title="Aucun groupe actif"
                description="Créez votre premier groupe avec son horaire et sa capacité."
                action={
                  <button
                    type="button"
                    onClick={openCreate}
                    className="cs-btn-cta min-h-[44px] px-4 text-xs"
                  >
                    <Plus className="w-4 h-4" />
                    Nouveau groupe
                  </button>
                }
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
              {displayedGroups.map((g) => {
                const count = studentCountByGroup.get(g.id) || 0;
                const members = studentsByGroup.get(g.id) || [];
                const historyCount = historyCountByGroup.get(g.id) || 0;
                const pct =
                  g.capacity > 0 ? Math.min(100, Math.round((count / g.capacity) * 100)) : 0;
                const isFull = count >= g.capacity && g.capacity > 0;
                const isNearFull = !isFull && pct >= 90;
                const isHighlighted = highlightedGroupId === g.id;
                const isExpanded = expandedGroupId === g.id;
                const capacityStatusLabel = isFull
                  ? count > g.capacity
                    ? 'Sureffectif'
                    : 'Complet'
                  : isNearFull
                    ? 'Presque plein'
                    : 'Disponible';
                const capacityStatusClass = isFull
                  ? 'text-rose-700'
                  : isNearFull
                    ? 'text-[#B84A00]'
                    : 'text-[#0C7516]';

                return (
                  <article
                    key={g.id}
                    onClick={() => {
                      if (isHighlighted) setHighlightedGroupId(null);
                    }}
                    className={`cs-panel overflow-hidden transition-colors ${
                      isHighlighted ? 'ring-2 ring-[#F47214] border-[#F47214]' : ''
                    } ${g.isArchived ? 'opacity-80' : ''}`}
                  >
                    <div className="p-4 sm:p-5 space-y-4">
                      {/* Identity & Edit */}
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`w-11 h-11 rounded-2xl font-mono font-extrabold text-sm flex items-center justify-center shrink-0 ${
                              g.isArchived
                                ? 'bg-[#E5E7EB] text-[#525B76]'
                                : 'bg-[#202A55] text-white'
                            }`}
                          >
                            {g.code}
                          </div>
                          <div className="min-w-0">
                            <h2 className="text-base font-extrabold text-[#202A55] break-words leading-snug">
                              {g.name}
                            </h2>
                            <p className="text-xs text-[#525B76] tabular-nums mt-0.5 leading-snug">
                              Effet {formatDateFr(g.effectiveFromDate)}
                              {historyCount > 0 ? ` · ${historyCount} version${historyCount > 1 ? 's' : ''}` : ''}
                              {g.isArchived ? ' · Archivé' : ''}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEdit(g);
                          }}
                          className="cs-btn-secondary min-h-[44px] min-w-[44px] shrink-0"
                          aria-label={`Modifier ${g.code}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Schedule & context — clean hairline separation, no nested box */}
                      <div className="pt-3 border-t border-[#DFE0E1]/70 space-y-1.5 text-xs">
                        <p className="font-semibold text-[#202A55] flex items-center gap-1.5 leading-snug">
                          <Clock className="w-3.5 h-3.5 text-[#0C7516] shrink-0" />
                          <span>{formatGroupScheduleText(g.activeDays, g.startTime, g.endTime)}</span>
                        </p>
                        <p className="text-[#525B76] leading-snug">
                          <strong className="text-[#202A55]">{g.levels.join(', ')}</strong>
                          {g.room ? ` · ${g.room}` : ''}
                          {g.teacherName ? ` · ${g.teacherName}` : ''}
                        </p>
                      </div>

                      {/* Capacity bar & unboxed semantic status */}
                      <div className="pt-3 border-t border-[#DFE0E1]/70 space-y-2 text-xs">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="tabular-nums text-[#202A55] font-bold">
                            {count} / {g.capacity} places
                            <span className="font-normal text-[#525B76]"> · {pct} %</span>
                          </span>
                          <span className={`text-[11px] font-bold ${capacityStatusClass}`}>
                            {capacityStatusLabel}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#EEF0F4] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-200 ${
                              isFull
                                ? 'bg-rose-600'
                                : isNearFull
                                  ? 'bg-[#F47214]'
                                  : 'bg-[#129D20]'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Expandable read-only roster */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedGroupId(isExpanded ? null : g.id);
                      }}
                      aria-expanded={isExpanded}
                      className="w-full min-h-[44px] px-4 sm:px-5 border-t border-[#DFE0E1]/70 bg-[#F5F6F9]/60 hover:bg-[#F0F4FD]/60 transition-colors flex items-center justify-between gap-2 text-xs font-semibold text-[#202A55] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#063199]/40"
                    >
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Users className="w-3.5 h-3.5 text-[#525B76]" />
                        Élèves du groupe ({members.length})
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-[#525B76] transition-transform ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {isExpanded && (
                      <div className="border-t border-[#DFE0E1]/70 px-4 sm:px-5 py-2">
                        {members.length === 0 ? (
                          <p className="text-xs text-[#525B76] py-2">
                            Aucun élève rattaché localement à ce groupe.
                          </p>
                        ) : (
                          <div className="divide-y divide-[#DFE0E1]/60">
                            {members.map((stu) => {
                              const statusNote = STUDENT_STATUS_SHORT[stu.status];
                              const rowContent = (
                                <>
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-[#202A55] break-words">
                                      {stu.lastName.toUpperCase()} {stu.firstName}
                                      {statusNote && (
                                        <span className="font-bold text-[#B84A00]">
                                          {' '}· {statusNote}
                                        </span>
                                      )}
                                    </p>
                                    <p className="text-[11px] text-[#525B76] tabular-nums">
                                      {stu.matricule} · {stu.level}
                                    </p>
                                  </div>
                                  {onOpenStudentDossier && (
                                    <ChevronRight className="w-4 h-4 text-[#525B76] shrink-0" />
                                  )}
                                </>
                              );
                              return onOpenStudentDossier ? (
                                <button
                                  key={stu.id}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenStudentDossier(stu.id, 'infos');
                                  }}
                                  className="w-full min-h-[44px] py-2 flex items-center justify-between gap-2 text-left hover:bg-[#F5F6F9]/70 rounded-lg px-1 -mx-1 cursor-pointer transition-colors"
                                >
                                  {rowContent}
                                </button>
                              ) : (
                                <div
                                  key={stu.id}
                                  className="min-h-[44px] py-2 flex items-center justify-between gap-2"
                                >
                                  {rowContent}
                                </div>
                              );
                            })}
                          </div>
                        )}
                        {count > members.length && (
                          <p className="text-[11px] text-[#525B76] py-2 border-t border-[#DFE0E1]/60 tabular-nums">
                            {count - members.length} place(s) supplémentaire(s) comptabilisée(s) par les sièges synchronisés.
                          </p>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Horaires & Historique */}
      {subTab === 'horaires' && (
        <SectionCard
          title="Historique complet des horaires"
          icon={<History className="w-4 h-4" />}
          action={
            <select
              aria-label="Filtrer l’historique par groupe"
              value={scheduleGroupFilter}
              onChange={(e) => setScheduleGroupFilter(e.target.value)}
              className="cs-input min-h-[44px] px-3 text-xs w-full sm:w-auto"
            >
              <option value="all">Tous les groupes</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} — {g.name}{g.isArchived ? ' (Archivé)' : ''}
                </option>
              ))}
            </select>
          }
        >
          {filteredScheduleHistory.length === 0 ? (
            <EmptyState
              icon={<History className="w-5 h-5" />}
              title="Aucun historique d’horaire"
              description="Aucun changement d’horaire enregistré pour cette sélection."
            />
          ) : (
            <div className="divide-y divide-[#DFE0E1]/70 text-xs">
              {filteredScheduleHistory.map((h) => {
                const grp = groupById.get(h.groupId);
                return (
                  <div
                    key={h.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-bold text-[#202A55]">
                        <span className="font-mono text-[#0C7516]">{h.groupCode}</span>
                        <span>· {formatGroupScheduleText(h.days, h.startTime, h.endTime)}</span>
                        <span className="text-[#525B76] font-normal tabular-nums">
                          ({h.capacity} places{h.room ? ` · ${h.room}` : ''})
                        </span>
                        {grp?.isArchived && (
                          <span className="text-[11px] font-semibold text-[#525B76]">
                            · Archivé
                          </span>
                        )}
                      </div>
                      {h.reason && (
                        <p className="text-[#525B76] mt-0.5 break-words">{h.reason}</p>
                      )}
                    </div>
                    <div className="text-[#525B76] tabular-nums shrink-0">
                      Effet {formatDateFr(h.effectiveFromDate)} · {h.changedBy}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      )}

      {/* TAB 3: Planning 14 jours */}
      {subTab === 'planning' && (
        <SectionCard
          title="Planning des séances"
          subtitle={`Du ${formatDateFr(window14.dateStart)} au ${formatDateFr(window14.dateEnd)} (${sessionsInNext14.length} séance${sessionsInNext14.length > 1 ? 's' : ''})`}
          icon={<Calendar className="w-4 h-4" />}
          action={
            <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:flex gap-2 w-full sm:w-auto">
              <select
                aria-label="Filtrer la fenêtre du planning"
                value={planningFilter}
                onChange={(e) => setPlanningFilter(e.target.value as PlanningFilter)}
                className="cs-input min-h-[44px] px-3 text-xs w-full sm:w-auto"
              >
                <option value="next14">14 prochains jours ({sessionsInNext14.length})</option>
                <option value="last7">7 derniers jours</option>
                <option value="all_upcoming">Toutes à venir</option>
              </select>
              <select
                aria-label="Filtrer le planning par groupe"
                value={planningGroupFilter}
                onChange={(e) => setPlanningGroupFilter(e.target.value)}
                className="cs-input min-h-[44px] px-3 text-xs w-full sm:w-auto"
              >
                <option value="all">Tous les groupes</option>
                {activeGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.code}
                  </option>
                ))}
              </select>
            </div>
          }
        >
          {filteredPlanningSessions.length === 0 ? (
            <EmptyState
              icon={<Calendar className="w-5 h-5" />}
              title="Aucune séance sur cette fenêtre"
              description="Cliquez sur « Créer séances » pour générer les séances des 14 prochains jours, ou ouvrez une séance dans Présences."
              action={
                planningFilter === 'next14' ? (
                  <button
                    type="button"
                    disabled={generatingPlanning}
                    onClick={handleGenerateWeekSessions}
                    className="cs-btn-primary min-h-[44px] px-4 text-xs"
                  >
                    <CalendarPlus className="w-4 h-4" />
                    {generatingPlanning ? 'Création...' : 'Créer les séances (14 j)'}
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="divide-y divide-[#DFE0E1]/70 sm:max-h-[560px] sm:overflow-y-auto">
              {filteredPlanningSessions.map((s) => {
                const statusMeta = SESSION_STATUS_META[s.status];
                const canMarkAttendance =
                  Boolean(onOpenAttendanceSession) &&
                  s.date <= today &&
                  s.status !== 'annulee' &&
                  s.status !== 'reportee';
                return (
                  <div
                    key={s.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#202A55] tabular-nums leading-snug">
                        <span className="font-mono text-[#0C7516] mr-1">{s.groupCode}</span> ·{' '}
                        {formatDateFr(s.date)} ({s.startTime}–{s.endTime})
                        {s.room ? ` · ${s.room}` : ''}
                      </p>
                      <p className="mt-0.5 leading-snug break-words">
                        <span className={`font-semibold ${statusMeta.textClass}`}>
                          {statusMeta.label}
                        </span>
                        <span className="text-[#525B76]">
                          {s.rescheduledToDate
                            ? ` → reportée au ${formatDateFr(s.rescheduledToDate)}`
                            : ''}
                          {s.reason ? ` — ${s.reason}` : ''}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {canMarkAttendance && (
                        <button
                          type="button"
                          onClick={() => onOpenAttendanceSession!(s.date, s.groupId)}
                          className="cs-btn-primary min-h-[44px] px-3.5 text-xs flex-1 sm:flex-none"
                        >
                          Appel
                        </button>
                      )}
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
                        className="cs-btn-secondary min-h-[44px] px-3.5 text-xs flex-1 sm:flex-none"
                      >
                        Exception
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      )}

      {/* TAB 4: Fermetures & exceptions */}
      {subTab === 'fermetures' && (
        <SectionCard
          title="Fermetures exceptionnelles & séances modifiées"
          subtitle="Les séances annulées sont automatiquement exclues des calculs d’assiduité."
          icon={<CalendarX2 className="w-4 h-4" />}
          action={
            <button
              type="button"
              onClick={() => {
                setClosureEndDate('');
                setClosureError(null);
                setShowClosureModal(true);
              }}
              className="cs-btn min-h-[44px] border border-[#F47214]/60 bg-[#F47214]/12 px-3.5 text-xs text-[#202A55] hover:bg-[#F47214]/20 w-full sm:w-auto"
            >
              <CalendarX2 className="w-4 h-4" />
              Déclarer une fermeture
            </button>
          }
        >
          {exceptionAndClosureSessions.length === 0 ? (
            <EmptyState
              icon={<CalendarX2 className="w-5 h-5" />}
              title="Aucune fermeture ou exception"
              description="Aucune fermeture ou exception enregistrée pour l’instant."
            />
          ) : (
            <div className="divide-y divide-[#DFE0E1]/70 text-xs">
              {exceptionAndClosureSessions.map((s) => {
                const statusMeta = SESSION_STATUS_META[s.status];
                return (
                  <div
                    key={s.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#202A55] tabular-nums leading-snug">
                        <span className="font-mono text-[#0C7516] mr-1">{s.groupCode}</span> ·{' '}
                        {formatDateFr(s.date)} ·{' '}
                        <span className={statusMeta.textClass}>{statusMeta.label}</span>
                        {s.isCenterClosure ? ' · Fermeture centre' : ''}
                      </p>
                      <p className="text-[#525B76] mt-0.5 break-words leading-snug">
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
                      className="cs-btn-secondary min-h-[44px] px-3.5 text-xs w-full sm:w-auto shrink-0"
                    >
                      Modifier
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      )}

      {/* Create / Edit Group Schedule Modal */}
      <ModalShell
        open={showGroupModal}
        onClose={() => setShowGroupModal(false)}
        title={editingGroup ? `Modifier l’horaire — ${editingGroup.code}` : 'Créer un groupe'}
        size="xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setShowGroupModal(false)}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="group-schedule-form"
              disabled={savingGroup}
              className="cs-btn-primary min-h-[44px] px-5 text-xs"
            >
              {savingGroup ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </>
        }
      >
        <form id="group-schedule-form" onSubmit={handleSaveGroup} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {!editingGroup && (
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">Code groupe *</label>
                <input
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Ex. G4"
                  className="cs-input w-full min-h-[44px] px-3 text-sm font-mono"
                />
              </div>
            )}
            <div className={editingGroup ? 'sm:col-span-2' : ''}>
              <label className="block font-semibold text-[#202A55] mb-1">Libellé *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex. Groupe G4"
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#202A55] mb-1">Capacité *</label>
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
                <p className="mt-1 text-[11px] text-[#525B76] tabular-nums">
                  Effectif actuel : {studentCountByGroup.get(editingGroup.id) || 0} élève(s) occupant une place
                </p>
              )}
            </div>
            <div>
              <label className="block font-semibold text-[#202A55] mb-1">Salle</label>
              <input
                value={room}
                onChange={(e) => setRoom(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-[#202A55] mb-1">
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
              <label className="block font-semibold text-[#202A55] mb-1">Heure début *</label>
              <input
                type="time"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#202A55] mb-1">Heure fin *</label>
              <input
                type="time"
                required
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-[#202A55] mb-1">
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
            <label className="block font-semibold text-[#202A55] mb-1.5">Jours de cours *</label>
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => toggleDay(d)}
                  className={`min-h-[44px] min-w-[44px] px-3 rounded-xl font-semibold border cursor-pointer transition ${
                    activeDays.includes(d)
                      ? 'bg-[#202A55] text-white border-[#202A55]'
                      : 'bg-slate-50 text-[#202A55] border-[#DFE0E1] hover:bg-slate-100'
                  }`}
                >
                  {DAY_LABELS_FR[d]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-[#202A55] mb-1.5">Niveaux admis *</label>
            <div className="flex flex-wrap gap-1.5">
              {ACADEMIC_LEVELS.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => toggleLevel(lvl)}
                  className={`min-h-[44px] min-w-[44px] px-3 rounded-xl font-semibold border cursor-pointer transition ${
                    levels.includes(lvl)
                      ? 'bg-[#0C7516] text-white border-[#0C7516]'
                      : 'bg-slate-50 text-[#202A55] border-[#DFE0E1] hover:bg-slate-100'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          {editingGroup && (
            <div>
              <label className="block font-semibold text-[#202A55] mb-1">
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

          {error && <BannerAlert tone="danger">{error}</BannerAlert>}
        </form>
      </ModalShell>

      {/* Center Closure Modal */}
      <ModalShell
        open={showClosureModal}
        onClose={() => {
          setShowClosureModal(false);
          setClosureError(null);
        }}
        title="Fermeture exceptionnelle du centre"
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setShowClosureModal(false);
                setClosureError(null);
              }}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="closure-form"
              disabled={savingClosure}
              className="cs-btn-cta min-h-[44px] px-4 text-xs"
            >
              {savingClosure ? 'Application...' : 'Confirmer la fermeture'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-xs text-[#525B76] leading-relaxed">
            Les séances prévues sur la période sélectionnée seront annulées et exclues du calcul de taux de présence.
          </p>
          <form id="closure-form" onSubmit={handleConfirmClosure} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">Du *</label>
                <input
                  type="date"
                  required
                  value={closureDate}
                  onChange={(e) => setClosureDate(e.target.value)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">Au (optionnel)</label>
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
              <label className="block font-semibold text-[#202A55] mb-1">Motif *</label>
              <input
                required
                value={closureReason}
                onChange={(e) => setClosureReason(e.target.value)}
                placeholder="Ex. Jour férié / Vacances scolaires / Maintenance"
                className="cs-input w-full min-h-[44px] px-3 text-sm"
              />
            </div>
            {closureError && <BannerAlert tone="danger">{closureError}</BannerAlert>}
          </form>
        </div>
      </ModalShell>

      {/* Session Exception Modal */}
      <ModalShell
        open={Boolean(exceptionSession)}
        onClose={() => {
          setExceptionSession(null);
          setSessionError(null);
        }}
        title={
          exceptionSession
            ? `Exception séance — ${exceptionSession.groupCode} (${formatDateFr(exceptionSession.date)})`
            : 'Exception séance'
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setExceptionSession(null);
                setSessionError(null);
              }}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="session-exception-form"
              disabled={savingException}
              className="cs-btn-primary min-h-[44px] px-4 text-xs"
            >
              {savingException ? 'Application...' : 'Appliquer'}
            </button>
          </>
        }
      >
        <form id="session-exception-form" onSubmit={handleSaveSessionException} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold text-[#202A55] mb-1">Statut séance</label>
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
              <label className="block font-semibold text-[#202A55] mb-1">Nouvelle date de report *</label>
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">Début</label>
                <input
                  type="time"
                  value={newStartTime}
                  onChange={(e) => setNewStartTime(e.target.value)}
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#202A55] mb-1">Fin</label>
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
            <label className="block font-semibold text-[#202A55] mb-1">Motif *</label>
            <input
              required
              value={sessReason}
              onChange={(e) => setSessReason(e.target.value)}
              placeholder="Ex. Pluie / Absence"
              className="cs-input w-full min-h-[44px] px-3 text-sm"
            />
          </div>
          {sessionError && <BannerAlert tone="danger">{sessionError}</BannerAlert>}
        </form>
      </ModalShell>
    </div>
  );
};
