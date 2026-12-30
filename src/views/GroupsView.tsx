import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CalendarCheck,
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
  DAY_SHORT_FR,
  formatDateFr,
  getCurrentAbidjanDate,
  getDayOfWeekAbidjan,
} from '../engine/abidjanDate';
import {
  compute14DayPlanningWindow,
  formatGroupScheduleText,
  getDisplayedGroupOccupancy,
  resolveScheduleForDate,
  resolveSessionForGroupDate,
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
  const tomorrow = useMemo(() => addDaysToIsoDate(today, 1), [today]);
  const todayDow = useMemo(() => getDayOfWeekAbidjan(today), [today]);
  const window14 = useMemo(() => compute14DayPlanningWindow(today), [today]);

  const [subTab, setSubTab] = useState<GroupsSubTab>('groupes');
  const [highlightedGroupId, setHighlightedGroupId] = useState<string | null>(null);
  const [planningFilter, setPlanningFilter] = useState<PlanningFilter>('next14');
  const [planningGroupFilter, setPlanningGroupFilter] = useState<string>('all');
  const [scheduleGroupFilter, setScheduleGroupFilter] = useState<string>('all');
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState<boolean>(false);
  const [weeklyExpandedMobile, setWeeklyExpandedMobile] = useState<boolean>(false);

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

  const capacitySummary = useMemo(() => {
    let normalOccupied = 0;
    let nearFullOccupied = 0;
    let fullOccupied = 0;
    let fullGroupsCount = 0;
    let overCapacityGroupsCount = 0;
    let nearFullGroupsCount = 0;

    for (const g of activeGroups) {
      const count = studentCountByGroup.get(g.id) || 0;
      const pct = g.capacity > 0 ? (count / g.capacity) * 100 : 0;
      if (g.capacity > 0 && count >= g.capacity) {
        fullGroupsCount += 1;
        if (count > g.capacity) overCapacityGroupsCount += 1;
        fullOccupied += count;
      } else if (pct >= 90) {
        nearFullGroupsCount += 1;
        nearFullOccupied += count;
      } else {
        normalOccupied += count;
      }
    }

    const availableSeats = Math.max(0, totalActiveCapacity - totalActiveOccupied);
    const barDenom = Math.max(totalActiveCapacity, totalActiveOccupied, 1);
    const normalBarPct = Math.min(100, (normalOccupied / barDenom) * 100);
    const nearFullBarPct = Math.min(100 - normalBarPct, (nearFullOccupied / barDenom) * 100);
    const fullBarPct = Math.min(
      Math.max(0, 100 - normalBarPct - nearFullBarPct),
      (fullOccupied / barDenom) * 100
    );

    const exceptionsInNext14 = sessionsInNext14.filter(
      (s) => s.isCenterClosure || s.status === 'annulee' || s.status === 'reportee' || s.status === 'deplacee'
    ).length;

    return {
      availableSeats,
      fullGroupsCount,
      overCapacityGroupsCount,
      nearFullGroupsCount,
      normalBarPct,
      nearFullBarPct,
      fullBarPct,
      exceptionsInNext14,
    };
  }, [activeGroups, studentCountByGroup, totalActiveCapacity, totalActiveOccupied, sessionsInNext14]);

  const todayCourseByGroup = useMemo(() => {
    const map = new Map<
      string,
      { startTime: string; endTime: string; status: SessionStatus; room?: string }
    >();
    for (const g of activeGroups) {
      const existing = resolveSessionForGroupDate(sessions, g.id, today);
      if (existing) {
        if (existing.status === 'annulee' || existing.status === 'reportee') continue;
        map.set(g.id, {
          startTime: existing.startTime,
          endTime: existing.endTime,
          status: existing.status,
          room: existing.room || g.room,
        });
        continue;
      }
      const sched = resolveScheduleForDate(g, groupScheduleHistory, today);
      if (sched.days.includes(todayDow)) {
        map.set(g.id, {
          startTime: sched.startTime,
          endTime: sched.endTime,
          status: 'prevue',
          room: sched.room || g.room,
        });
      }
    }
    return map;
  }, [activeGroups, sessions, groupScheduleHistory, today, todayDow]);

  const weeklyScheduleByDay = useMemo(() => {
    const orderedDays = [1, 2, 3, 4, 5, 6, 0];
    return orderedDays.map((day) => {
      const slots = activeGroups
        .filter((g) => g.activeDays.includes(day))
        .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.code.localeCompare(b.code))
        .map((g) => ({
          group: g,
          timeRange: `${g.startTime.replace(':', 'h')}–${g.endTime.replace(':', 'h')}`,
        }));
      return {
        day,
        label: DAY_LABELS_FR[day] || '',
        shortLabel: DAY_SHORT_FR[day] || '',
        isToday: day === todayDow,
        slots,
      };
    });
  }, [activeGroups, todayDow]);

  const planningGroupsByDate = useMemo(() => {
    const grouped: Array<{ date: string; heading: string; isToday: boolean; items: CourseSession[] }> = [];
    const byDate = new Map<string, CourseSession[]>();
    for (const s of filteredPlanningSessions) {
      const list = byDate.get(s.date);
      if (list) list.push(s);
      else byDate.set(s.date, [s]);
    }
    for (const [date, items] of byDate.entries()) {
      const dow = getDayOfWeekAbidjan(date);
      const base = `${DAY_LABELS_FR[dow] || ''} ${formatDateFr(date)}`;
      const heading =
        date === today
          ? `Aujourd’hui · ${base}`
          : date === tomorrow
            ? `Demain · ${base}`
            : base;
      grouped.push({ date, heading, isToday: date === today, items });
    }
    return grouped;
  }, [filteredPlanningSessions, today, tomorrow]);

  const closuresSummary = useMemo(() => {
    const centerClosures = exceptionAndClosureSessions.filter((s) => s.isCenterClosure).length;
    const sessionExceptions = exceptionAndClosureSessions.length - centerClosures;
    return { centerClosures, sessionExceptions };
  }, [exceptionAndClosureSessions]);

  const openGroupPlanning = (groupId: string) => {
    setPlanningGroupFilter(groupId);
    setPlanningFilter('next14');
    setSubTab('planning');
  };

  const openGroupHistory = (groupId: string) => {
    setScheduleGroupFilter(groupId);
    setSubTab('horaires');
  };

  const handleJumpToGroup = (groupId: string) => {
    setSubTab('groupes');
    setHighlightedGroupId(groupId);
    setExpandedGroupId(groupId);
  };

  const activeGroupsCountLabel =
    activeGroups.length === 0
      ? 'Aucun groupe actif'
      : `${activeGroups.length} groupe${activeGroups.length > 1 ? 's' : ''} actif${activeGroups.length > 1 ? 's' : ''}`;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* 1. En-tête épuré — actions desktop alignées à droite, zéro compteur répété */}
      <PageHeader
        title="Groupes"
        subtitle="Classes, horaires hebdomadaires, séances et fermetures"
        actions={
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={generatingPlanning}
              onClick={handleGenerateWeekSessions}
              className="cs-btn-secondary min-h-[40px] px-3.5 text-xs whitespace-nowrap"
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
              className="cs-btn-secondary min-h-[40px] px-3.5 text-xs whitespace-nowrap"
            >
              <CalendarX2 className="w-4 h-4 shrink-0" />
              Fermeture
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="cs-btn-cta min-h-[40px] px-4 text-xs"
            >
              <Plus className="w-4 h-4" />
              Nouveau groupe
            </button>
          </div>
        }
      />

      {/* 2. Point focal unique bleu nuit : Capacité globale & état du planning */}
      <section className="rounded-2xl bg-[#202A55] text-white overflow-hidden shadow-[0_4px_14px_rgba(32,42,85,0.16)]">
        <div className="px-5 pt-5 pb-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white/95 leading-tight">
                Capacité globale · {activeGroupsCountLabel}
              </h2>
              <p className="text-[11px] text-white/70 mt-0.5 tabular-nums">
                {todayCourseByGroup.size > 0
                  ? `${todayCourseByGroup.size} cours prévu${todayCourseByGroup.size > 1 ? 's' : ''} aujourd’hui (${formatDateFr(today)})`
                  : `Aucun cours prévu aujourd’hui (${formatDateFr(today)})`}
              </p>
            </div>
            {archivedGroupsCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSubTab('groupes');
                  setShowArchived((v) => !v);
                }}
                className="min-h-[44px] sm:min-h-[36px] px-3 rounded-xl border border-white/20 bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer transition-colors"
              >
                {showArchived
                  ? `Masquer archivés (${archivedGroupsCount})`
                  : `Archivés (${archivedGroupsCount})`}
              </button>
            )}
          </div>

          <div>
            <p className="text-[28px] sm:text-[34px] font-extrabold tracking-tight text-white tabular-nums leading-[1.08] break-words">
              {totalActiveOccupied} / {totalActiveCapacity}{' '}
              <span className="text-lg sm:text-xl font-bold text-white/80">places</span>
            </p>
            <p className="text-xs text-white/70 mt-1 tabular-nums">
              {globalOccupancyPct} % occupé
              <span aria-hidden="true"> · </span>
              {capacitySummary.overCapacityGroupsCount > 0
                ? `${capacitySummary.overCapacityGroupsCount} groupe${capacitySummary.overCapacityGroupsCount > 1 ? 's' : ''} en sureffectif`
                : capacitySummary.fullGroupsCount > 0
                  ? `${capacitySummary.fullGroupsCount} groupe${capacitySummary.fullGroupsCount > 1 ? 's' : ''} complet${capacitySummary.fullGroupsCount > 1 ? 's' : ''}`
                  : capacitySummary.nearFullGroupsCount > 0
                    ? `${capacitySummary.nearFullGroupsCount} groupe${capacitySummary.nearFullGroupsCount > 1 ? 's' : ''} presque plein${capacitySummary.nearFullGroupsCount > 1 ? 's' : ''}`
                    : 'Tous les groupes ont de la place'}
            </p>
          </div>

          {/* Barre segmentée par santé de remplissage */}
          <div
            className="h-4 w-full rounded-full bg-white/12 overflow-hidden flex"
            role="img"
            aria-label={`Occupation globale : ${totalActiveOccupied} places occupées sur ${totalActiveCapacity} (${globalOccupancyPct} %)`}
          >
            {capacitySummary.normalBarPct > 0 && (
              <div
                className="h-full bg-[#34D399] transition-all duration-200"
                style={{ width: `${capacitySummary.normalBarPct}%` }}
              />
            )}
            {capacitySummary.nearFullBarPct > 0 && (
              <div
                className="h-full bg-[#F59E0B] transition-all duration-200"
                style={{ width: `${capacitySummary.nearFullBarPct}%` }}
              />
            )}
            {capacitySummary.fullBarPct > 0 && (
              <div
                className="h-full bg-[#FB7185] transition-all duration-200"
                style={{ width: `${capacitySummary.fullBarPct}%` }}
              />
            )}
          </div>

          {/* 3 indicateurs uniques — zéro répétition */}
          <div className="grid grid-cols-3 divide-x divide-white/12 pt-1">
            <div className="pr-2 sm:pr-4 min-w-0">
              <p className="text-[11px] text-white/70">Places occupées</p>
              <p className="text-sm sm:text-base font-extrabold text-[#6EE7B7] tabular-nums mt-0.5">
                {totalActiveOccupied}
              </p>
            </div>
            <div className="px-2 sm:px-4 min-w-0">
              <p className="text-[11px] text-white/70">Places libres</p>
              <p className="text-sm sm:text-base font-extrabold text-[#FCD34D] tabular-nums mt-0.5">
                {capacitySummary.availableSeats}
              </p>
            </div>
            <div className="pl-2 sm:pl-4 min-w-0">
              <p className="text-[11px] text-white/70">Séances (14 j)</p>
              <p className="text-sm sm:text-base font-extrabold text-[#BFDBFE] tabular-nums mt-0.5">
                {sessionsInNext14.length}
                {capacitySummary.exceptionsInNext14 > 0 && (
                  <span className="text-white/65 font-semibold text-xs">
                    {' '}· {capacitySummary.exceptionsInNext14} exc.
                  </span>
                )}
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            if (sessionsInNext14.length === 0) {
              handleGenerateWeekSessions();
            } else {
              setPlanningFilter('next14');
              setSubTab('planning');
            }
          }}
          disabled={generatingPlanning}
          className="w-full min-h-[46px] px-5 border-t border-white/12 bg-white/[0.04] hover:bg-white/[0.09] transition-colors flex items-center justify-center gap-1.5 text-xs font-semibold text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60 disabled:opacity-60"
        >
          {sessionsInNext14.length === 0
            ? generatingPlanning
              ? 'Création des séances...'
              : 'Créer les séances des 14 prochains jours'
            : `Voir le planning des 14 prochains jours (${sessionsInNext14.length})`}
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </section>

      {/* Actions rapides mobile — zone du pouce directement sous la carte principale */}
      <section aria-label="Actions rapides" className="grid grid-cols-3 gap-2 lg:hidden">
        <button
          type="button"
          onClick={openCreate}
          className="min-h-[64px] px-2 py-2.5 rounded-2xl bg-[#F47214] text-[#202A55] flex flex-col items-center justify-center gap-1.5 font-bold text-[11px] leading-none shadow-xs active:scale-[0.98] transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#202A55]"
        >
          <Plus className="w-[18px] h-[18px] shrink-0" />
          <span className="truncate max-w-full">Nouveau</span>
        </button>

        <button
          type="button"
          disabled={generatingPlanning}
          onClick={handleGenerateWeekSessions}
          className="min-h-[64px] px-2 py-2.5 rounded-2xl bg-white border border-[#DFE0E1] text-[#202A55] flex flex-col items-center justify-center gap-1.5 font-semibold text-[11px] leading-none hover:bg-[#F5F6F9] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#063199]"
        >
          <CalendarPlus className="w-[18px] h-[18px] text-[#063199] shrink-0" />
          <span className="truncate max-w-full">{generatingPlanning ? 'Création...' : 'Séances'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setClosureEndDate('');
            setClosureError(null);
            setShowClosureModal(true);
          }}
          className="min-h-[64px] px-2 py-2.5 rounded-2xl bg-white border border-[#DFE0E1] text-[#202A55] flex flex-col items-center justify-center gap-1.5 font-semibold text-[11px] leading-none hover:bg-[#F5F6F9] active:scale-[0.98] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#063199]"
        >
          <CalendarX2 className="w-[18px] h-[18px] text-[#B84A00] shrink-0" />
          <span className="truncate max-w-full">Fermeture</span>
        </button>
      </section>

      {/* 3. Navigation par rubriques */}
      <UnderlineTabs
        value={subTab}
        onChange={setSubTab}
        tabs={[
          { id: 'groupes', label: `Groupes (${activeGroups.length})`, icon: <Layers className="w-4 h-4" /> },
          { id: 'planning', label: `Planning (${sessionsInNext14.length})`, icon: <Calendar className="w-4 h-4" /> },
          { id: 'horaires', label: `Horaires (${groupScheduleHistory.length})`, icon: <History className="w-4 h-4" /> },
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

      {/* TAB 1: Groupes + Semaine type */}
      {subTab === 'groupes' && (
        <div className="space-y-4">
          {/* Semaine type (repliable sur mobile, toujours visible sur bureau) */}
          {activeGroups.length > 0 && (
            <SectionCard
              title="Semaine type"
              subtitle={`Jours de cours habituels · ${DAY_LABELS_FR[todayDow] || ''} mis en avant`}
              icon={<Calendar className="w-4 h-4" />}
              noPadding
              action={
                <button
                  type="button"
                  onClick={() => setWeeklyExpandedMobile((v) => !v)}
                  className="lg:hidden min-h-[44px] px-2 text-xs font-semibold text-[#525B76] hover:text-[#202A55] inline-flex items-center gap-1 cursor-pointer"
                >
                  {weeklyExpandedMobile ? 'Réduire' : 'Afficher'}
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      weeklyExpandedMobile ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              }
            >
              <div className={`${weeklyExpandedMobile ? 'block' : 'hidden'} lg:block`}>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 divide-y sm:divide-y-0 lg:divide-x divide-[#DFE0E1]/70">
                  {weeklyScheduleByDay.map((d) => (
                    <div
                      key={d.day}
                      className={`p-3 space-y-2 ${d.isToday ? 'bg-[#F0F4FD]/60' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          className={`text-xs font-extrabold ${
                            d.isToday ? 'text-[#063199]' : 'text-[#202A55]'
                          }`}
                        >
                          <span className="lg:hidden">{d.label}</span>
                          <span className="hidden lg:inline">{d.shortLabel}</span>
                        </span>
                        {d.isToday && (
                          <span className="text-[10px] font-bold text-[#063199]">Aujourd’hui</span>
                        )}
                      </div>
                      {d.slots.length === 0 ? (
                        <p className="text-[11px] text-[#7A8298]">Repos</p>
                      ) : (
                        <div className="space-y-1.5">
                          {d.slots.map(({ group: grp, timeRange }) => (
                            <button
                              key={`${d.day}-${grp.id}`}
                              type="button"
                              onClick={() => handleJumpToGroup(grp.id)}
                              className="w-full min-h-[44px] lg:min-h-[38px] text-left px-2 py-1.5 rounded-lg bg-[#F5F6F9] hover:bg-[#E8EEF9] transition-colors cursor-pointer"
                            >
                              <p className="text-[11px] font-extrabold text-[#202A55] font-mono leading-tight">
                                {grp.code}
                              </p>
                              <p className="text-[11px] text-[#525B76] tabular-nums leading-tight mt-0.5">
                                {timeRange}
                              </p>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              {!weeklyExpandedMobile && (
                <div className="px-4 py-3 text-xs text-[#525B76] lg:hidden">
                  {weeklyScheduleByDay
                    .filter((d) => d.slots.length > 0)
                    .map((d) => `${d.shortLabel} (${d.slots.map((s) => s.group.code).join(', ')})`)
                    .join(' · ') || 'Aucun horaire hebdomadaire défini.'}
                </div>
              )}
            </SectionCard>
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
                const todayCourse = todayCourseByGroup.get(g.id);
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
                  ? 'text-[#B42318]'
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
                    <div className="p-4 sm:p-5 space-y-3.5">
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
                            <h3 className="text-base font-extrabold text-[#202A55] break-words leading-snug">
                              {g.name}
                            </h3>
                            <p className="text-xs text-[#525B76] mt-0.5 leading-snug">
                              {g.levels.join(', ')}
                              {g.room ? ` · ${g.room}` : ''}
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

                      {/* Schedule & today's course callout */}
                      <div className="pt-3 border-t border-[#DFE0E1]/70 space-y-2 text-xs">
                        <p className="font-semibold text-[#202A55] flex items-center gap-1.5 leading-snug">
                          <Clock className="w-3.5 h-3.5 text-[#0C7516] shrink-0" />
                          <span>{formatGroupScheduleText(g.activeDays, g.startTime, g.endTime)}</span>
                        </p>
                        {(g.teacherName || historyCount > 0) && (
                          <p className="text-[#525B76] leading-snug tabular-nums">
                            {g.teacherName ? g.teacherName : `Effet ${formatDateFr(g.effectiveFromDate)}`}
                            {historyCount > 0 && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openGroupHistory(g.id);
                                  }}
                                  className="font-semibold text-[#063199] hover:text-[#202A55] underline underline-offset-2 cursor-pointer"
                                >
                                  {historyCount} version{historyCount > 1 ? 's' : ''}
                                </button>
                              </>
                            )}
                          </p>
                        )}
                        {!g.isArchived && todayCourse && (
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] font-bold text-[#B84A00] tabular-nums inline-flex items-center gap-1">
                              <CalendarCheck className="w-3.5 h-3.5 shrink-0" />
                              Aujourd’hui · {todayCourse.startTime}–{todayCourse.endTime}
                            </span>
                            {onOpenAttendanceSession && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenAttendanceSession(today, g.id);
                                }}
                                className="cs-btn-primary min-h-[44px] sm:min-h-[34px] px-3 text-xs shrink-0"
                              >
                                Appel
                              </button>
                            )}
                          </div>
                        )}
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

                    {/* Split footer: roster toggle + direct planning shortcut */}
                    <div className="border-t border-[#DFE0E1]/70 bg-[#F5F6F9]/60 flex items-stretch divide-x divide-[#DFE0E1]/70">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedGroupId(isExpanded ? null : g.id);
                        }}
                        aria-expanded={isExpanded}
                        className="flex-1 min-h-[44px] px-4 hover:bg-[#F0F4FD]/60 transition-colors flex items-center justify-between gap-2 text-xs font-semibold text-[#202A55] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#063199]/40"
                      >
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <Users className="w-3.5 h-3.5 text-[#525B76]" />
                          Élèves ({members.length})
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-[#525B76] transition-transform ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openGroupPlanning(g.id);
                        }}
                        className="min-h-[44px] px-3.5 hover:bg-[#F0F4FD]/60 transition-colors inline-flex items-center gap-1 text-xs font-semibold text-[#063199] cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#063199]/40"
                      >
                        Planning
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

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

      {/* TAB 2: Planning 14 jours regroupé par date */}
      {subTab === 'planning' && (
        <SectionCard
          title="Planning des séances"
          subtitle={`Fenêtre du ${formatDateFr(window14.dateStart)} au ${formatDateFr(window14.dateEnd)} · ${filteredPlanningSessions.length} séance${filteredPlanningSessions.length > 1 ? 's' : ''} affichée${filteredPlanningSessions.length > 1 ? 's' : ''}`}
          icon={<Calendar className="w-4 h-4" />}
          noPadding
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
                    {g.code} — {g.name}
                  </option>
                ))}
              </select>
            </div>
          }
        >
          {planningGroupsByDate.length === 0 ? (
            <div className="p-4 sm:p-5">
              <EmptyState
                icon={<Calendar className="w-5 h-5" />}
                title="Aucune séance sur cette fenêtre"
                description="Créez les séances des 14 prochains jours ou élargissez vos filtres."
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
            </div>
          ) : (
            <div className="sm:max-h-[600px] sm:overflow-y-auto divide-y divide-[#DFE0E1]">
              {planningGroupsByDate.map((dayGroup) => (
                <div key={dayGroup.date}>
                  <div
                    className={`px-4 sm:px-5 py-2 flex items-center justify-between gap-2 text-xs font-bold tabular-nums ${
                      dayGroup.isToday
                        ? 'bg-[#F0F4FD] text-[#063199]'
                        : 'bg-[#F5F6F9]/80 text-[#202A55]'
                    }`}
                  >
                    <span>{dayGroup.heading}</span>
                    <span className="text-[11px] font-semibold opacity-75">
                      {dayGroup.items.length} séance{dayGroup.items.length > 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="divide-y divide-[#DFE0E1]/60">
                    {dayGroup.items.map((s) => {
                      const statusMeta = SESSION_STATUS_META[s.status];
                      const canMarkAttendance =
                        Boolean(onOpenAttendanceSession) &&
                        s.date <= today &&
                        s.status !== 'annulee' &&
                        s.status !== 'reportee';
                      return (
                        <div
                          key={s.id}
                          className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-[#202A55] tabular-nums leading-snug">
                              <span className="font-mono text-[#0C7516] mr-1">{s.groupCode}</span> ·{' '}
                              {s.startTime}–{s.endTime}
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
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      )}

      {/* TAB 3: Horaires & Historique */}
      {subTab === 'horaires' && (
        <SectionCard
          title="Historique des horaires"
          subtitle="Modifications horodatées sans altérer les séances passées"
          icon={<History className="w-4 h-4" />}
          noPadding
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
            <div className="p-4 sm:p-5">
              <EmptyState
                icon={<History className="w-5 h-5" />}
                title="Aucun historique d’horaire"
                description="Aucun changement d’horaire enregistré pour cette sélection."
              />
            </div>
          ) : (
            <div className="divide-y divide-[#DFE0E1]/70 text-xs">
              {filteredScheduleHistory.map((h) => {
                const grp = groupById.get(h.groupId);
                return (
                  <div
                    key={h.id}
                    className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#202A55] leading-snug">
                        <span className="font-mono text-[#0C7516]">{h.groupCode}</span>
                        <span> · {formatGroupScheduleText(h.days, h.startTime, h.endTime)}</span>
                        <span className="text-[#525B76] font-normal tabular-nums">
                          {' '}· {h.capacity} places{h.room ? ` · ${h.room}` : ''}
                        </span>
                        {grp?.isArchived && (
                          <span className="text-[11px] font-semibold text-[#525B76]">
                            {' '}· Archivé
                          </span>
                        )}
                      </p>
                      {h.reason && (
                        <p className="text-[#525B76] mt-0.5 break-words">{h.reason}</p>
                      )}
                    </div>
                    <p className="text-[11px] text-[#525B76] tabular-nums shrink-0">
                      Effet {formatDateFr(h.effectiveFromDate)} · {h.changedBy}
                    </p>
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
          title="Fermetures & exceptions"
          subtitle={`${closuresSummary.centerClosures} fermeture${closuresSummary.centerClosures > 1 ? 's' : ''} centre · ${closuresSummary.sessionExceptions} exception${closuresSummary.sessionExceptions > 1 ? 's' : ''} de séance (exclues des taux si annulées)`}
          icon={<CalendarX2 className="w-4 h-4" />}
          noPadding
          action={
            <button
              type="button"
              onClick={() => {
                setClosureEndDate('');
                setClosureError(null);
                setShowClosureModal(true);
              }}
              className="cs-btn-cta min-h-[44px] px-3.5 text-xs w-full sm:w-auto"
            >
              <CalendarX2 className="w-4 h-4" />
              Déclarer une fermeture
            </button>
          }
        >
          {exceptionAndClosureSessions.length === 0 ? (
            <div className="p-4 sm:p-5">
              <EmptyState
                icon={<CalendarX2 className="w-5 h-5" />}
                title="Aucune fermeture ou exception"
                description="Aucune fermeture ou exception enregistrée pour l’instant."
              />
            </div>
          ) : (
            <div className="divide-y divide-[#DFE0E1]/70 text-xs">
              {exceptionAndClosureSessions.map((s) => {
                const statusMeta = SESSION_STATUS_META[s.status];
                return (
                  <div
                    key={s.id}
                    className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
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
