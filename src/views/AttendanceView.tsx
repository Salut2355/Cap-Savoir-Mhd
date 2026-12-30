import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  MessageCircle,
  RefreshCw,
  Trash2,
  Users,
  FileSpreadsheet,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import {
  addDaysToIsoDate,
  DAY_LABELS_FR,
  formatDateFr,
  getCurrentAbidjanDate,
  getDayOfWeekAbidjan,
} from '../engine/abidjanDate';
import {
  findConsecutiveUnjustifiedAbsences,
  isFutureAttendanceDate,
  resolveScheduleForDate,
  resolveSessionForGroupDate,
} from '../engine/groupEngine';
import { toCsvString, triggerFileDownload } from '../lib/driveBackup';
import type { AttendanceStatus, SessionStatus } from '../types/domain';
import { PageHeader } from '../components/ui/PageHeader';
import { SectionCard } from '../components/ui/SectionCard';
import { EmptyState } from '../components/ui/EmptyState';
import { BannerAlert } from '../components/ui/BannerAlert';
import { Disclosure } from '../components/ui/Disclosure';
import { ModalShell } from '../components/ui/ModalShell';
import { AbsenceNotificationsSection } from '../components/AbsenceNotificationsSection';
import { ABSENCE_NOTIFICATION_STATUS_LABELS } from '../engine/absenceNotificationEngine';

const ATTENDANCE_OPTIONS: Array<{ value: AttendanceStatus; label: string; activeCls: string }> = [
  { value: 'present', label: 'Présent', activeCls: 'bg-[#0C7516] text-white border-[#0C7516]' },
  { value: 'en_retard', label: 'Retard', activeCls: 'bg-[#F47214] text-[#202A55] border-[#F47214] font-bold' },
  { value: 'absent_justifie', label: 'Abs. just.', activeCls: 'bg-[#525B76] text-white border-[#525B76]' },
  {
    value: 'absent_non_justifie',
    label: 'Abs. injust.',
    activeCls: 'bg-rose-700 text-white border-rose-700',
  },
];

const STATUS_LABELS_FR: Record<AttendanceStatus, string> = {
  present: 'Présent',
  en_retard: 'Retard',
  absent_justifie: 'Abs. justifié',
  absent_non_justifie: 'Abs. non justifié',
  non_pointe: 'Non pointé',
};

const SESSION_STATUS_LABELS: Record<SessionStatus, string> = {
  prevue: 'Prévue',
  realisee: 'Réalisée',
  annulee: 'Annulée',
  reportee: 'Reportée',
  deplacee: 'Déplacée',
};

const QUICK_CORRECTION_REASONS = [
  'Erreur de saisie',
  'Arrivée tardive confirmée',
  'Justificatif parent reçu',
];

export interface AttendancePreset {
  date?: string;
  groupId?: string;
  nonce: number;
}

interface AttendanceViewProps {
  preset?: AttendancePreset | null;
  onConsumePreset?: () => void;
}

const LAST_GROUP_STORAGE_KEY = 'cs_attendance_last_group_v1';

function readRememberedGroupIdForDate(today: string): string {
  try {
    const raw = window.localStorage.getItem(LAST_GROUP_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { date?: string; groupId?: string };
    return parsed?.date === today && typeof parsed.groupId === 'string' ? parsed.groupId : '';
  } catch {
    return '';
  }
}

export const AttendanceView: React.FC<AttendanceViewProps> = ({ preset, onConsumePreset }) => {
  const {
    groups,
    groupScheduleHistory,
    students,
    sessions,
    attendances,
    attendanceCorrections,
    absenceNotifications,
    offlineQueue,
    isSyncingQueue,
    syncOfflineQueue,
    resolveConflictWithOverwrite,
    discardOfflineOperation,
    ensureSessionForDate,
    markAttendance,
    markAllPresentForSession,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
  const activeGroups = useMemo(
    () => groups.filter((g) => !g.isArchived).sort((a, b) => a.code.localeCompare(b.code)),
    [groups]
  );

  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedGroupId, setSelectedGroupId] = useState<string>(() =>
    readRememberedGroupIdForDate(today)
  );
  const [rollFilter, setRollFilter] = useState<'tous' | 'non_pointes' | 'absents'>('tous');
  const [correctionsFilter, setCorrectionsFilter] = useState<'toutes' | 'seance'>('toutes');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [busyStudentId, setBusyStudentId] = useState<string | null>(null);
  const [busyConflictOpId, setBusyConflictOpId] = useState<string | null>(null);

  useEffect(() => {
    if (!preset) return;
    if (preset.date) setSelectedDate(preset.date);
    if (preset.groupId) setSelectedGroupId(preset.groupId);
    setRollFilter('tous');
    setFeedback(null);
    onConsumePreset?.();
  }, [preset?.nonce]);

  const [pendingCorrection, setPendingCorrection] = useState<{
    studentId: string;
    studentName: string;
    previousStatus: AttendanceStatus;
    nextStatus: AttendanceStatus;
  } | null>(null);
  const [correctionReason, setCorrectionReason] = useState('Erreur de saisie');

  const currentGroup = useMemo(() => {
    return (
      activeGroups.find((g) => g.id === selectedGroupId) ||
      activeGroups[0] ||
      null
    );
  }, [activeGroups, selectedGroupId]);

  const currentGroupId = currentGroup?.id || '';

  useEffect(() => {
    if (!currentGroupId) return;
    try {
      window.localStorage.setItem(
        LAST_GROUP_STORAGE_KEY,
        JSON.stringify({ date: today, groupId: currentGroupId })
      );
    } catch {
      // Stockage local indisponible (mode privé restreint)
    }
  }, [currentGroupId, today]);

  const activeSession = useMemo(() => {
    if (!currentGroupId) return null;
    return resolveSessionForGroupDate(sessions, currentGroupId, selectedDate) || null;
  }, [sessions, currentGroupId, selectedDate]);

  const regularScheduleInfo = useMemo(() => {
    if (!currentGroup) return null;
    const sched = resolveScheduleForDate(currentGroup, groupScheduleHistory, selectedDate);
    const dow = getDayOfWeekAbidjan(selectedDate);
    return {
      isRegularDay: sched.days.includes(dow),
      sched,
    };
  }, [currentGroup, groupScheduleHistory, selectedDate]);

  const selectedDateDow = useMemo(() => getDayOfWeekAbidjan(selectedDate), [selectedDate]);
  const selectedDateLabel = `${DAY_LABELS_FR[selectedDateDow] || ''} ${formatDateFr(selectedDate)}`;

  const sessionById = useMemo(
    () => new Map(sessions.map((s) => [s.id, s])),
    [sessions]
  );

  const effectiveScheduleByGroupId = useMemo(() => {
    const map = new Map<
      string,
      { startTime: string; endTime: string; isScheduled: boolean; isRescheduledOrActive: boolean }
    >();
    for (const g of activeGroups) {
      const existing = resolveSessionForGroupDate(sessions, g.id, selectedDate);
      if (existing) {
        map.set(g.id, {
          startTime: existing.startTime,
          endTime: existing.endTime,
          isScheduled: existing.status !== 'annulee' && existing.status !== 'reportee',
          isRescheduledOrActive: existing.status !== 'annulee' && existing.status !== 'reportee',
        });
        continue;
      }
      const sched = resolveScheduleForDate(g, groupScheduleHistory, selectedDate);
      map.set(g.id, {
        startTime: sched.startTime,
        endTime: sched.endTime,
        isScheduled: sched.days.includes(selectedDateDow),
        isRescheduledOrActive: false,
      });
    }
    return map;
  }, [activeGroups, sessions, groupScheduleHistory, selectedDate, selectedDateDow]);

  const scheduledGroupIdsForDate = useMemo(() => {
    const ids = new Set<string>();
    for (const [groupId, info] of effectiveScheduleByGroupId.entries()) {
      if (info.isScheduled) ids.add(groupId);
    }
    return ids;
  }, [effectiveScheduleByGroupId]);

  const studentById = useMemo(
    () => new Map(students.map((s) => [s.id, s])),
    [students]
  );

  const attendanceByStudentId = useMemo(() => {
    const map = new Map<string, (typeof attendances)[number]>();
    if (!activeSession) return map;
    for (const a of attendances) {
      if (a.sessionId === activeSession.id) {
        map.set(a.studentId, a);
      }
    }
    return map;
  }, [attendances, activeSession]);

  const groupStudents = useMemo(
    () =>
      students
        .filter(
          (s) =>
            s.groupId === currentGroupId &&
            s.status !== 'preinscrit' &&
            s.status !== 'parti' &&
            s.status !== 'archive'
        )
        .sort(
          (a, b) =>
            a.lastName.localeCompare(b.lastName, 'fr') ||
            a.firstName.localeCompare(b.firstName, 'fr')
        ),
    [students, currentGroupId]
  );

  const sessionRollSummary = useMemo(() => {
    let present = 0;
    let late = 0;
    let absentJust = 0;
    let absentUnjust = 0;
    let unmarked = 0;
    for (const stu of groupStudents) {
      const st = attendanceByStudentId.get(stu.id)?.status;
      if (st === 'present') present += 1;
      else if (st === 'en_retard') late += 1;
      else if (st === 'absent_justifie') absentJust += 1;
      else if (st === 'absent_non_justifie') absentUnjust += 1;
      else unmarked += 1;
    }
    const markedTotal = present + late + absentJust + absentUnjust;
    const attendanceRatePct =
      markedTotal > 0 ? Math.round(((present + late) / markedTotal) * 100) : 0;
    return {
      present,
      late,
      absentJust,
      absentUnjust,
      unmarked,
      markedTotal,
      attendanceRatePct,
    };
  }, [groupStudents, attendanceByStudentId]);

  const isFutureSelectedDate = isFutureAttendanceDate(selectedDate, today);

  const consecutiveAbsenceAlerts = useMemo(() => {
    if (!currentGroupId) return [];
    return findConsecutiveUnjustifiedAbsences(groupStudents, sessions, attendances, {
      groupId: currentGroupId,
      minConsecutive: 2,
      upToDate: selectedDate,
    });
  }, [groupStudents, sessions, attendances, currentGroupId, selectedDate]);

  const consecutiveAlertByStudentId = useMemo(
    () => new Map(consecutiveAbsenceAlerts.map((a) => [a.studentId, a])),
    [consecutiveAbsenceAlerts]
  );

  const attendanceSyncIssues = useMemo(
    () =>
      offlineQueue.filter(
        (op) =>
          op.kind === 'attendance_mark' &&
          (op.status === 'conflict' || op.status === 'failed')
      ),
    [offlineQueue]
  );

  const activeSessionSyncIssues = useMemo(
    () =>
      activeSession
        ? attendanceSyncIssues.filter(
            (op) => String(op.payload.sessionId || '') === activeSession.id
          )
        : [],
    [attendanceSyncIssues, activeSession]
  );

  const otherSessionSyncIssuesCount =
    attendanceSyncIssues.length - activeSessionSyncIssues.length;

  const failedAttendanceOpsCount = useMemo(
    () => attendanceSyncIssues.filter((op) => op.status === 'failed').length,
    [attendanceSyncIssues]
  );

  const activeSessionNotificationByStudentId = useMemo(() => {
    const map = new Map<string, (typeof absenceNotifications)[number]>();
    if (!activeSession) return map;
    for (const n of absenceNotifications) {
      if (n.sessionId === activeSession.id) {
        map.set(n.studentId, n);
      }
    }
    return map;
  }, [absenceNotifications, activeSession]);

  const handleResolveConflict = async (operationId: string) => {
    if (busyConflictOpId) return;
    setBusyConflictOpId(operationId);
    try {
      await resolveConflictWithOverwrite(operationId);
      setFeedback('Conflit résolu : votre saisie a été réappliquée et synchronisée.');
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : 'Impossible de résoudre le conflit pour le moment.'
      );
    } finally {
      setBusyConflictOpId(null);
    }
  };

  const handleDiscardIssue = async (operationId: string) => {
    if (busyConflictOpId) return;
    setBusyConflictOpId(operationId);
    try {
      await discardOfflineOperation(operationId);
      setFeedback('Opération locale écartée ; la version serveur est conservée.');
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Impossible d’écarter cette opération.'
      );
    } finally {
      setBusyConflictOpId(null);
    }
  };

  const handleOpenSessionForDate = async () => {
    if (!currentGroupId || creatingSession) return;
    if (isFutureSelectedDate) {
      setFeedback(
        `Pointage bloqué : la date ${formatDateFr(selectedDate)} est future (fuseau Abidjan). La planification des séances futures s’effectue dans Groupes & Séances.`
      );
      return;
    }
    setCreatingSession(true);
    setFeedback(null);
    try {
      const sess = await ensureSessionForDate(currentGroupId, selectedDate);
      setFeedback(
        `Séance ${sess.groupCode} du ${formatDateFr(selectedDate)} (${sess.startTime}–${sess.endTime}) prête pour le pointage.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur lors de l’ouverture de la séance.');
    } finally {
      setCreatingSession(false);
    }
  };

  const executeMark = async (studentId: string, status: AttendanceStatus, reason?: string) => {
    if (!activeSession || busyStudentId === studentId) return;
    setBusyStudentId(studentId);
    try {
      const res = await markAttendance({
        sessionId: activeSession.id,
        groupId: activeSession.groupId,
        studentId,
        date: selectedDate,
        status,
        correctionReason: reason,
      });
      if (res.queuedOffline) {
        setFeedback('Pointage enregistré hors ligne (en attente de confirmation serveur).');
      } else if (res.notificationStatus === 'prepared') {
        setFeedback('Pointage enregistré et notification d’absence préparée dans « Notifications d’absence ».');
      } else if (res.notificationStatus === 'cancelled') {
        setFeedback('Pointage corrigé : notification en attente automatiquement annulée.');
      } else if (res.notificationStatus === 'error') {
        setFeedback('Pointage enregistré (la notification d’absence n’a pas pu être préparée automatiquement).');
      }
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message.replace(/^CONFLICT:/, 'Conflit de synchronisation : ')
          : 'Erreur lors du pointage.'
      );
    } finally {
      setBusyStudentId(null);
    }
  };

  const handleMarkClick = (studentId: string, nextStatus: AttendanceStatus) => {
    if (!activeSession) return;
    if (isFutureSelectedDate) {
      setFeedback(
        `Pointage impossible pour une séance future (${formatDateFr(selectedDate)}).`
      );
      return;
    }
    const existing = attendanceByStudentId.get(studentId);
    if (existing && existing.status !== 'non_pointe' && existing.status !== nextStatus) {
      const stu = studentById.get(studentId);
      setPendingCorrection({
        studentId,
        studentName: stu ? `${stu.lastName.toUpperCase()} ${stu.firstName}` : studentId,
        previousStatus: existing.status,
        nextStatus,
      });
      setCorrectionReason('Erreur de saisie');
      return;
    }
    void executeMark(studentId, nextStatus);
  };

  const handleConfirmCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingCorrection) return;
    const reason = correctionReason.trim() || 'Correction de pointage';
    const target = pendingCorrection;
    setPendingCorrection(null);
    await executeMark(target.studentId, target.nextStatus, reason);
  };

  const handleMarkAll = async () => {
    if (!activeSession || markingAll) return;
    if (isFutureSelectedDate) {
      setFeedback(
        `Pointage groupé impossible pour une séance future (${formatDateFr(selectedDate)}).`
      );
      return;
    }
    setMarkingAll(true);
    try {
      const res = await markAllPresentForSession(activeSession);
      setFeedback(
        res.count === 0
          ? 'Aucun élève restant à marquer (les pointages existants ont été conservés).'
          : `${res.count} élève(s) restant(s) marqué(s) présent(s)${res.queuedOffline ? ' (file hors ligne)' : ''}.`
      );
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message.replace(/^CONFLICT:/, 'Conflit de synchronisation : ')
          : 'Erreur lors du pointage groupé.'
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const filteredGroupStudents = useMemo(() => {
    if (rollFilter === 'tous') return groupStudents;
    return groupStudents.filter((stu) => {
      const st = attendanceByStudentId.get(stu.id)?.status || 'non_pointe';
      if (rollFilter === 'non_pointes') return st === 'non_pointe';
      return st === 'absent_justifie' || st === 'absent_non_justifie';
    });
  }, [groupStudents, attendanceByStudentId, rollFilter]);

  const canMarkSession =
    !isFutureSelectedDate &&
    activeSession &&
    activeSession.status !== 'annulee' &&
    activeSession.status !== 'reportee';

  const extractCorrectionTimestamp = (raw: unknown): number => {
    if (!raw || typeof raw !== 'object') return 0;
    const ts = (raw as { createdAt?: unknown }).createdAt;
    if (!ts) return 0;
    if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
    if (typeof ts === 'string') {
      const parsed = Date.parse(ts);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    if (typeof ts === 'object') {
      if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
        return (ts as { toMillis: () => number }).toMillis();
      }
      if (typeof (ts as { seconds?: number }).seconds === 'number') {
        return (ts as { seconds: number }).seconds * 1000;
      }
    }
    return 0;
  };

  const sortedCorrections = useMemo(() => {
    return [...attendanceCorrections].sort((a, b) => {
      const dateA = sessionById.get(a.sessionId)?.date || '';
      const dateB = sessionById.get(b.sessionId)?.date || '';
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      const tsA = extractCorrectionTimestamp(a);
      const tsB = extractCorrectionTimestamp(b);
      if (tsA !== tsB) return tsB - tsA;
      return b.id.localeCompare(a.id);
    });
  }, [attendanceCorrections, sessionById]);

  const currentSessionCorrectionsCount = useMemo(() => {
    if (!activeSession) return 0;
    return sortedCorrections.filter((c) => c.sessionId === activeSession.id).length;
  }, [sortedCorrections, activeSession]);

  const filteredCorrections = useMemo(() => {
    if (correctionsFilter === 'seance' && activeSession) {
      return sortedCorrections.filter((c) => c.sessionId === activeSession.id);
    }
    return sortedCorrections;
  }, [sortedCorrections, correctionsFilter, activeSession]);

  const displayedCorrections = useMemo(
    () => filteredCorrections.slice(0, 25),
    [filteredCorrections]
  );

  const sessionTypeHint = useMemo(() => {
    if (!activeSession) return '';
    if (activeSession.rescheduledFromSessionId) return ' · Rattrapage / report';
    if (
      activeSession.status !== 'annulee' &&
      activeSession.status !== 'reportee' &&
      regularScheduleInfo &&
      !regularScheduleInfo.isRegularDay
    ) {
      return ' · Hors horaire habituel';
    }
    return '';
  }, [activeSession, regularScheduleInfo]);

  const handleExportCsv = () => {
    if (!activeSession || groupStudents.length === 0) return;
    const csv = toCsvString(
      ['Date', 'Groupe', 'Horaire', 'Matricule', 'Élève', 'Statut'],
      groupStudents.map((stu) => {
        const st = attendanceByStudentId.get(stu.id)?.status || 'non_pointe';
        return [
          activeSession.date,
          activeSession.groupCode,
          `${activeSession.startTime}-${activeSession.endTime}`,
          stu.matricule,
          `${stu.lastName.toUpperCase()} ${stu.firstName}`,
          STATUS_LABELS_FR[st] || st,
        ];
      })
    );
    triggerFileDownload(
      `cap_savoir_presence_${activeSession.groupCode}_${activeSession.date}.csv`,
      csv,
      'text/csv;charset=utf-8;'
    );
    setFeedback(
      `Feuille exportée pour ${activeSession.groupCode} (${formatDateFr(activeSession.date)}).`
    );
  };

  const totalRoll = groupStudents.length;
  const absentTotal = sessionRollSummary.absentJust + sessionRollSummary.absentUnjust;
  const presentBarPct = totalRoll > 0 ? (sessionRollSummary.present / totalRoll) * 100 : 0;
  const lateBarPct = totalRoll > 0 ? (sessionRollSummary.late / totalRoll) * 100 : 0;
  const absentBarPct = totalRoll > 0 ? (absentTotal / totalRoll) * 100 : 0;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* 1. En-tête épuré — actions desktop alignées à droite */}
      <PageHeader
        title="Présences"
        subtitle="Appel quotidien et suivi d’assiduité"
        actions={
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            {activeSession && groupStudents.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                aria-label="Exporter la feuille de présence en CSV"
                className="cs-btn-secondary min-h-[44px] px-3.5 text-xs"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#0C7516]" />
                Exporter CSV
              </button>
            )}
            {canMarkSession && groupStudents.length > 0 && (
              <button
                type="button"
                disabled={markingAll || sessionRollSummary.unmarked === 0}
                onClick={handleMarkAll}
                className="cs-btn min-h-[44px] bg-[#0C7516] hover:bg-[#0C5E14] px-4 text-xs text-white disabled:opacity-55"
              >
                <CheckCheck className="w-4 h-4" />
                {markingAll
                  ? 'Pointage...'
                  : sessionRollSummary.unmarked > 0
                    ? `Marquer restants (${sessionRollSummary.unmarked})`
                    : 'Appel complet'}
              </button>
            )}
          </div>
        }
      />

      {/* 2. Point focal unique bleu nuit : Séance active & assiduité en direct */}
      <section className="rounded-2xl bg-[#202A55] text-white overflow-hidden shadow-[0_4px_14px_rgba(32,42,85,0.16)]">
        <div className="px-5 pt-5 pb-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white/95 leading-tight">
                {currentGroup ? `${currentGroup.code} · ${currentGroup.name}` : 'Aucun groupe actif'}
              </h2>
              <p className="text-[11px] text-white/75 mt-0.5 tabular-nums">
                {selectedDateLabel}
                {activeSession
                  ? ` · ${activeSession.startTime}–${activeSession.endTime}${activeSession.room ? ` · ${activeSession.room}` : ''} · ${
                      activeSession.status === 'realisee' && sessionRollSummary.unmarked > 0
                        ? 'Appel partiel'
                        : SESSION_STATUS_LABELS[activeSession.status]
                    }${sessionTypeHint}`
                  : regularScheduleInfo
                    ? regularScheduleInfo.isRegularDay
                      ? ` · Prévu ${regularScheduleInfo.sched.startTime}–${regularScheduleInfo.sched.endTime}`
                      : ' · Hors horaire habituel'
                    : ''}
              </p>
            </div>
            {activeGroups.length > 3 && (
              <select
                aria-label="Choisir le groupe pour l’appel"
                value={currentGroupId}
                onChange={(e) => {
                  setSelectedGroupId(e.target.value);
                  setRollFilter('tous');
                  setFeedback(null);
                }}
                className="min-h-[44px] max-w-full rounded-xl border border-white/25 bg-white/10 px-3 text-xs font-semibold text-white cursor-pointer focus:outline-none focus:ring-2 focus:ring-white/50"
              >
                {activeGroups.map((g) => {
                  const eff = effectiveScheduleByGroupId.get(g.id);
                  const hours = eff ? `${eff.startTime}–${eff.endTime}` : `${g.startTime}–${g.endTime}`;
                  return (
                    <option key={g.id} value={g.id} className="text-[#202A55] bg-white">
                      {g.code} — {g.name} ({hours})
                      {scheduledGroupIdsForDate.has(g.id) ? ' · Prévu' : ''}
                    </option>
                  );
                })}
              </select>
            )}
          </div>

          <div>
            <p className="text-[30px] sm:text-[36px] font-extrabold tracking-tight text-white tabular-nums leading-[1.08]">
              {!activeSession
                ? 'Séance fermée'
                : activeSession.status === 'annulee'
                  ? 'Annulée'
                  : activeSession.status === 'reportee'
                    ? 'Reportée'
                    : sessionRollSummary.markedTotal > 0
                      ? `${sessionRollSummary.attendanceRatePct} %`
                      : '—'}
            </p>
            <p className="text-xs text-white/75 mt-1 tabular-nums">
              {!activeSession
                ? 'Ouvrez la séance pour commencer le pointage'
                : activeSession.status === 'annulee'
                  ? 'Exclue des calculs d’assiduité'
                  : activeSession.status === 'reportee'
                    ? activeSession.rescheduledToDate
                      ? `Reportée au ${formatDateFr(activeSession.rescheduledToDate)}`
                      : 'Report exceptionnel'
                    : `${sessionRollSummary.markedTotal} / ${totalRoll} pointé${sessionRollSummary.markedTotal > 1 ? 's' : ''}${
                        sessionRollSummary.unmarked > 0
                          ? ` · ${sessionRollSummary.unmarked} restant${sessionRollSummary.unmarked > 1 ? 's' : ''}`
                          : ' · Appel complet'
                      }${sessionRollSummary.markedTotal > 0 ? ' · Présents + retards sur pointés' : ''}`}
            </p>
          </div>

          {/* Barre segmentée 3 états sur fond sombre */}
          <div
            className="h-4 w-full rounded-full bg-white/12 overflow-hidden flex"
            role="img"
            aria-label={`Répartition : ${sessionRollSummary.present} présent(s), ${sessionRollSummary.late} retard(s), ${absentTotal} absent(s), ${sessionRollSummary.unmarked} non pointé(s)`}
          >
            {canMarkSession && presentBarPct > 0 && (
              <div
                className="h-full bg-[#34D399] transition-all duration-200"
                style={{ width: `${presentBarPct}%` }}
              />
            )}
            {canMarkSession && lateBarPct > 0 && (
              <div
                className="h-full bg-[#F59E0B] transition-all duration-200"
                style={{ width: `${lateBarPct}%` }}
              />
            )}
            {canMarkSession && absentBarPct > 0 && (
              <div
                className="h-full bg-[#FB7185] transition-all duration-200"
                style={{ width: `${absentBarPct}%` }}
              />
            )}
          </div>

          {/* 3 colonnes uniques — zéro badge empilé */}
          <div className="grid grid-cols-3 divide-x divide-white/12 pt-1">
            <div className="pr-2 sm:pr-4 min-w-0">
              <p className="text-[11px] text-white/70">Présents</p>
              <p className="text-sm sm:text-base font-extrabold text-[#6EE7B7] tabular-nums mt-0.5">
                {activeSession && canMarkSession ? sessionRollSummary.present : '—'}
              </p>
            </div>
            <div className="px-2 sm:px-4 min-w-0">
              <p className="text-[11px] text-white/70">Retards</p>
              <p className="text-sm sm:text-base font-extrabold text-[#FCD34D] tabular-nums mt-0.5">
                {activeSession && canMarkSession ? sessionRollSummary.late : '—'}
              </p>
            </div>
            <div className="pl-2 sm:pl-4 min-w-0">
              <p className="text-[11px] text-white/70">Absents</p>
              <p className="text-sm sm:text-base font-extrabold text-[#FDA4AF] tabular-nums mt-0.5">
                {activeSession && canMarkSession ? absentTotal : '—'}
              </p>
              {activeSession && canMarkSession && sessionRollSummary.absentUnjust > 0 && (
                <p className="text-[11px] text-white/70 tabular-nums leading-tight mt-0.5">
                  dont {sessionRollSummary.absentUnjust} non just.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Action principale contextuelle */}
        {!activeSession ? (
          <button
            type="button"
            disabled={creatingSession || !currentGroupId || isFutureSelectedDate}
            onClick={handleOpenSessionForDate}
            className="w-full min-h-[46px] px-5 border-t border-white/12 bg-white/[0.04] hover:bg-white/[0.09] transition-colors flex items-center justify-center gap-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60"
          >
            {isFutureSelectedDate
              ? 'Pointage bloqué (date future)'
              : creatingSession
                ? 'Ouverture en cours...'
                : 'Ouvrir la séance du jour'}
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        ) : canMarkSession && totalRoll > 0 && sessionRollSummary.unmarked > 0 ? (
          <button
            type="button"
            disabled={markingAll}
            onClick={handleMarkAll}
            className="w-full min-h-[46px] px-5 border-t border-white/12 bg-white/[0.04] hover:bg-white/[0.09] transition-colors flex items-center justify-center gap-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60"
          >
            <CheckCheck className="w-4 h-4 text-[#6EE7B7]" />
            {markingAll
              ? 'Pointage en cours...'
              : `Marquer les restants présents (${sessionRollSummary.unmarked})`}
          </button>
        ) : activeSession.status === 'reportee' && activeSession.rescheduledToDate ? (
          <button
            type="button"
            onClick={() => {
              setSelectedDate(activeSession.rescheduledToDate!);
              setRollFilter('tous');
              setFeedback(null);
            }}
            className="w-full min-h-[46px] px-5 border-t border-white/12 bg-white/[0.04] hover:bg-white/[0.09] transition-colors flex items-center justify-center gap-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            Voir la séance reportée du {formatDateFr(activeSession.rescheduledToDate)}
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        ) : activeSession && totalRoll > 0 ? (
          <button
            type="button"
            onClick={handleExportCsv}
            className="w-full min-h-[46px] px-5 border-t border-white/12 bg-white/[0.04] hover:bg-white/[0.09] transition-colors flex items-center justify-center gap-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#6EE7B7]" />
            Exporter la feuille de présence (CSV)
          </button>
        ) : null}
      </section>

      {/* 3. Navigation rapide date & groupes (1 tap) */}
      <div className="cs-panel p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSelectedDate((d) => addDaysToIsoDate(d, -1));
              setRollFilter('tous');
              setFeedback(null);
            }}
            className="cs-btn-secondary min-h-[44px] min-w-[44px]"
            aria-label="Jour précédent"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input
            type="date"
            aria-label="Date de l’appel (Abidjan)"
            value={selectedDate}
            onChange={(e) => {
              setSelectedDate(e.target.value);
              setRollFilter('tous');
              setFeedback(null);
            }}
            className="cs-input flex-1 min-w-[140px] min-h-[44px] px-3 text-sm tabular-nums"
          />
          <button
            type="button"
            onClick={() => {
              setSelectedDate((d) => addDaysToIsoDate(d, 1));
              setRollFilter('tous');
              setFeedback(null);
            }}
            className="cs-btn-secondary min-h-[44px] min-w-[44px]"
            aria-label="Jour suivant"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {selectedDate !== today && (
            <button
              type="button"
              onClick={() => {
                setSelectedDate(today);
                setRollFilter('tous');
                setFeedback(null);
              }}
              className="cs-btn-secondary min-h-[44px] px-3 text-xs"
            >
              Aujourd’hui
            </button>
          )}
        </div>

        {activeGroups.length > 1 && (
          <div
            className="flex items-center gap-2 overflow-x-auto no-scrollbar snap-x pt-1 border-t border-[#DFE0E1]/60"
            role="tablist"
            aria-label="Sélection rapide du groupe"
          >
            {activeGroups.map((g) => {
              const active = g.id === currentGroupId;
              const isScheduled = scheduledGroupIdsForDate.has(g.id);
              const eff = effectiveScheduleByGroupId.get(g.id);
              const startDisplay = (eff?.startTime || g.startTime).replace(':', 'h');
              return (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setSelectedGroupId(g.id);
                    setRollFilter('tous');
                    setFeedback(null);
                  }}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 snap-start cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#202A55] text-white border-[#202A55]'
                      : 'bg-[#F5F6F9] text-[#202A55] border-[#DFE0E1] hover:bg-[#E8EEF9]'
                  }`}
                >
                  <span className="font-mono font-extrabold">{g.code}</span>
                  <span className={`tabular-nums ${active ? 'text-white/80' : 'text-[#525B76]'}`}>
                    {startDisplay}
                    {isScheduled ? ' · Prévu' : ''}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {feedback && (
        <BannerAlert
          tone={/bloqué|impossible|erreur|conflit/i.test(feedback) ? 'warning' : 'info'}
          onClose={() => setFeedback(null)}
        >
          {feedback}
        </BannerAlert>
      )}

      {attendanceSyncIssues.length > 0 && (
        <BannerAlert
          tone="warning"
          action={
            failedAttendanceOpsCount > 0 ? (
              <button
                type="button"
                disabled={isSyncingQueue}
                onClick={() => {
                  void syncOfflineQueue().catch(() => {});
                }}
                className="cs-btn-primary min-h-[44px] px-3.5 text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingQueue ? 'animate-spin' : ''}`} />
                {isSyncingQueue ? 'Synchronisation...' : 'Réessayer'}
              </button>
            ) : undefined
          }
        >
          <div className="space-y-2">
            <p className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {attendanceSyncIssues.length} pointage{attendanceSyncIssues.length > 1 ? 's' : ''} en attente d’arbitrage ou en échec
              {otherSessionSyncIssuesCount > 0
                ? ` (dont ${otherSessionSyncIssuesCount} sur une autre séance)`
                : ''}
            </p>
            {activeSessionSyncIssues.slice(0, 3).map((op) => {
              const stuId = String(op.payload.studentId || '');
              const stu = studentById.get(stuId);
              const nextSt = op.payload.status as AttendanceStatus | undefined;
              const busy = busyConflictOpId === op.operationId;
              return (
                <div
                  key={op.operationId}
                  className="pt-2 border-t border-amber-300/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <span className="text-[#202A55] break-words">
                    <strong>{stu ? `${stu.lastName.toUpperCase()} ${stu.firstName}` : stuId}</strong>
                    {nextSt ? ` → ${STATUS_LABELS_FR[nextSt] || nextSt}` : ''} ·{' '}
                    {op.status === 'conflict' ? 'Conflit de version' : 'Échec réseau'}
                    {op.conflictDetails || op.errorMessage
                      ? ` (${op.conflictDetails || op.errorMessage})`
                      : ''}
                  </span>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    {op.status === 'conflict' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          void handleResolveConflict(op.operationId);
                        }}
                        className="cs-btn-primary min-h-[44px] px-3 text-xs"
                      >
                        Garder ma saisie
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        void handleDiscardIssue(op.operationId);
                      }}
                      className="cs-btn-secondary min-h-[44px] px-3 text-xs"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Écarter
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </BannerAlert>
      )}

      {isFutureSelectedDate && (
        <BannerAlert tone="warning">
          <strong>Date future :</strong> l’appel ne peut pas être fait avant le {formatDateFr(selectedDate)}.
        </BannerAlert>
      )}

      {activeSession && canMarkSession && consecutiveAbsenceAlerts.length > 0 && (
        <BannerAlert tone="info">
          <strong>Signal d’assiduité :</strong> {consecutiveAbsenceAlerts.length} élève
          {consecutiveAbsenceAlerts.length > 1 ? 's' : ''} de ce groupe cumule
          {consecutiveAbsenceAlerts.length > 1 ? 'nt' : ''} au moins 2 absences non justifiées consécutives. Pensez à contacter les parents via WhatsApp ci-dessous.
        </BannerAlert>
      )}

      {!activeSession ? (
        <div className="cs-panel">
          <EmptyState
            icon={<CalendarClock className="w-5 h-5" />}
            title={`Aucune séance ouverte pour ${currentGroup?.code || 'ce groupe'}`}
            description={
              regularScheduleInfo
                ? regularScheduleInfo.isRegularDay
                  ? `Cours prévu : ${regularScheduleInfo.sched.startTime}–${regularScheduleInfo.sched.endTime}.`
                  : 'Jour hors horaire habituel (vous pouvez ouvrir une séance de rattrapage).'
                : undefined
            }
            action={
              <button
                type="button"
                disabled={creatingSession || !currentGroupId || isFutureSelectedDate}
                onClick={handleOpenSessionForDate}
                className="cs-btn-cta min-h-[44px] px-5 text-xs"
              >
                {isFutureSelectedDate
                  ? 'Pointage bloqué (date future)'
                  : creatingSession
                    ? 'Ouverture en cours...'
                    : 'Ouvrir la séance du jour'}
              </button>
            }
          />
        </div>
      ) : activeSession.status === 'annulee' ? (
        <BannerAlert tone="warning">
          Cette séance du {formatDateFr(selectedDate)} a été <strong>annulée</strong> (
          {activeSession.reason || 'Fermeture'}). Elle est automatiquement exclue des taux de présence.
        </BannerAlert>
      ) : activeSession.status === 'reportee' ? (
        <BannerAlert
          tone="info"
          action={
            activeSession.rescheduledToDate ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(activeSession.rescheduledToDate!);
                  setRollFilter('tous');
                  setFeedback(null);
                }}
                className="cs-btn-primary min-h-[44px] px-3.5 text-xs"
              >
                Voir le {formatDateFr(activeSession.rescheduledToDate)}
              </button>
            ) : undefined
          }
        >
          Cette séance du {formatDateFr(selectedDate)} a été <strong>reportée</strong> (
          {activeSession.reason || 'Report exceptionnel'}).
        </BannerAlert>
      ) : (
        <SectionCard
          title="Feuille d’appel"
          subtitle={`${totalRoll} élève${totalRoll > 1 ? 's' : ''} · ${sessionRollSummary.markedTotal} pointé${sessionRollSummary.markedTotal > 1 ? 's' : ''}`}
          icon={<Users className="w-4 h-4" />}
          noPadding
          action={
            totalRoll > 0 ? (
              <div className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-xl border border-[#DFE0E1] bg-[#F5F6F9] p-0.5 text-xs font-semibold">
                {(
                  [
                    { id: 'tous', label: `Tous (${totalRoll})` },
                    { id: 'non_pointes', label: `Restants (${sessionRollSummary.unmarked})` },
                    { id: 'absents', label: `Absents (${absentTotal})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRollFilter(tab.id)}
                    className={`min-h-[44px] px-3 rounded-lg transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                      rollFilter === tab.id
                        ? 'bg-white text-[#202A55] shadow-xs'
                        : 'text-[#525B76] hover:text-[#202A55]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            ) : undefined
          }
        >
          <div className="divide-y divide-[#DFE0E1]/70">
            {groupStudents.length === 0 ? (
              <div className="p-4 sm:p-5">
                <EmptyState
                  icon={<Users className="w-5 h-5" />}
                  title="Aucun élève actif"
                  description="Aucun élève actif inscrit dans ce groupe."
                />
              </div>
            ) : filteredGroupStudents.length === 0 ? (
              <p className="px-5 py-8 text-sm text-[#525B76] text-center">
                Aucun élève dans ce filtre.
              </p>
            ) : (
              filteredGroupStudents.map((stu) => {
                const record = attendanceByStudentId.get(stu.id);
                const currentStatus = record?.status || 'non_pointe';
                const rowBusy = busyStudentId === stu.id;
                const streakAlert = consecutiveAlertByStudentId.get(stu.id);
                const linkedNotif = activeSession
                  ? activeSessionNotificationByStudentId.get(stu.id)
                  : undefined;
                const initials =
                  `${(stu.firstName || '').charAt(0).toUpperCase()}${(stu.lastName || '').charAt(0).toUpperCase()}` ||
                  'CS';
                return (
                  <div
                    key={stu.id}
                    className="px-4 sm:px-5 py-3.5 sm:py-4 flex flex-col gap-3"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#F0F4FD] text-[#202A55] flex items-center justify-center text-xs font-extrabold shrink-0">
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-x-2 flex-wrap">
                            <span className="font-bold text-sm text-[#202A55] break-words">
                              {stu.lastName.toUpperCase()} {stu.firstName}
                            </span>
                            {stu.status === 'suspendu' && (
                              <span className="text-[11px] font-bold text-[#B42318]">
                                · Suspendu (impayé)
                              </span>
                            )}
                            {stu.status === 'en_pause' && (
                              <span className="text-[11px] font-semibold text-[#525B76]">
                                · En pause
                              </span>
                            )}
                            {streakAlert && (
                              <span className="text-[11px] font-bold text-rose-700 tabular-nums">
                                · {streakAlert.consecutiveCount} abs. non just. de suite
                              </span>
                            )}
                            {record?.pendingServer && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#525B76]">
                                <Clock className="w-3 h-3" /> En attente serveur
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#525B76] mt-0.5 font-mono tabular-nums">
                            {stu.matricule} · {stu.level}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:flex gap-2">
                        {ATTENDANCE_OPTIONS.map((opt) => {
                          const active = currentStatus === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={rowBusy || isFutureSelectedDate}
                              onClick={() => handleMarkClick(stu.id, opt.value)}
                              className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold transition cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                                active
                                  ? opt.activeCls
                                  : 'bg-white text-[#202A55] border-[#DFE0E1] hover:bg-[#F5F6F9]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {currentStatus === 'absent_non_justifie' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-rose-100">
                        <span className="text-[11px] text-[#525B76]">
                          Parent :{' '}
                          <strong className="text-[#202A55]">
                            {stu.guardianName || stu.guardianPhone || 'Non renseigné'}
                          </strong>
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#063199]">
                          <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                          {linkedNotif
                            ? ABSENCE_NOTIFICATION_STATUS_LABELS[linkedNotif.status]
                            : 'Préparation automatique après enregistrement'}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          {totalRoll > 0 && sessionRollSummary.unmarked > 0 && (
            <div className="lg:hidden border-t border-[#DFE0E1]/70 px-4 py-3 bg-[#F5F6F9]/60">
              <button
                type="button"
                onClick={handleExportCsv}
                aria-label="Exporter la feuille de présence en CSV"
                className="cs-btn-secondary w-full min-h-[44px] px-4 text-xs"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#0C7516]" />
                Exporter la feuille partielle (CSV)
              </button>
            </div>
          )}
        </SectionCard>
      )}

      {/* Rubrique Notifications d’absence (3 états : À vérifier, Envoyées, En erreur) */}
      <AbsenceNotificationsSection activeSessionId={activeSession?.id || null} />

      {/* Historique des corrections (trié par séance décroissante, filtrable) */}
      {attendanceCorrections.length > 0 && (
        <Disclosure
          title="Historique des corrections de pointage"
          subtitle="Modifications motivées des statuts déjà enregistrés"
          badge={`${attendanceCorrections.length}`}
          icon={<History className="w-4 h-4" />}
        >
          <div className="space-y-3 text-xs">
            {activeSession && (
              <div className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-xl border border-[#DFE0E1] bg-[#F5F6F9] p-0.5 font-semibold">
                <button
                  type="button"
                  onClick={() => setCorrectionsFilter('toutes')}
                  className={`min-h-[44px] px-3 rounded-lg transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                    correctionsFilter === 'toutes'
                      ? 'bg-white text-[#202A55] shadow-xs'
                      : 'text-[#525B76] hover:text-[#202A55]'
                  }`}
                >
                  Toutes ({sortedCorrections.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCorrectionsFilter('seance')}
                  className={`min-h-[44px] px-3 rounded-lg transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                    correctionsFilter === 'seance'
                      ? 'bg-white text-[#202A55] shadow-xs'
                      : 'text-[#525B76] hover:text-[#202A55]'
                  }`}
                >
                  Cette séance ({currentSessionCorrectionsCount})
                </button>
              </div>
            )}
            {displayedCorrections.length === 0 ? (
              <p className="py-4 text-center text-[#525B76]">
                Aucune correction enregistrée pour cette séance.
              </p>
            ) : (
              <div className="divide-y divide-[#DFE0E1]/70 -my-1">
                {displayedCorrections.map((c) => {
                  const stu = studentById.get(c.studentId);
                  const sess = sessionById.get(c.sessionId);
                  return (
                    <div
                      key={c.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between py-3 gap-1 sm:gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-[#202A55] break-words">
                          <strong>{stu ? `${stu.lastName.toUpperCase()} ${stu.firstName}` : c.studentId}</strong> :{' '}
                          {STATUS_LABELS_FR[c.previousStatus as AttendanceStatus] || c.previousStatus} →{' '}
                          {STATUS_LABELS_FR[c.newStatus as AttendanceStatus] || c.newStatus} ({c.reason})
                        </p>
                        {sess && (
                          <p className="text-[11px] text-[#525B76] tabular-nums">
                            {sess.groupCode} · {formatDateFr(sess.date)} ({sess.startTime}–{sess.endTime})
                          </p>
                        )}
                      </div>
                      <span className="text-[11px] text-[#525B76] shrink-0">{c.correctedBy}</span>
                    </div>
                  );
                })}
              </div>
            )}
            {filteredCorrections.length > displayedCorrections.length && (
              <p className="text-[11px] text-[#525B76] text-center pt-1 tabular-nums">
                Affichage des {displayedCorrections.length} corrections les plus récentes sur{' '}
                {filteredCorrections.length}.
              </p>
            )}
          </div>
        </Disclosure>
      )}


      {/* Modal motif de correction d'un pointage existant */}
      <ModalShell
        open={Boolean(pendingCorrection)}
        onClose={() => setPendingCorrection(null)}
        title="Motif de correction"
        subtitle={
          pendingCorrection
            ? `${pendingCorrection.studentName} · ${STATUS_LABELS_FR[pendingCorrection.previousStatus]} → ${STATUS_LABELS_FR[pendingCorrection.nextStatus]}`
            : undefined
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPendingCorrection(null)}
              className="cs-btn-secondary min-h-[44px] px-4 text-xs"
            >
              Annuler
            </button>
            <button
              type="submit"
              form="attendance-correction-form"
              className="cs-btn-primary min-h-[44px] px-4 text-xs"
            >
              Confirmer la correction
            </button>
          </>
        }
      >
        <form id="attendance-correction-form" onSubmit={handleConfirmCorrection} className="space-y-3 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {QUICK_CORRECTION_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setCorrectionReason(r)}
                className={`min-h-[44px] px-3 rounded-xl border cursor-pointer font-semibold transition-colors ${
                  correctionReason === r
                    ? 'bg-[#202A55] text-white border-[#202A55]'
                    : 'bg-slate-50 text-[#202A55] border-[#DFE0E1] hover:bg-slate-100'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          <div>
            <label className="block font-semibold text-[#202A55] mb-1">Motif écrit *</label>
            <input
              required
              value={correctionReason}
              onChange={(e) => setCorrectionReason(e.target.value)}
              placeholder="Préciser la raison de la correction"
              className="cs-input w-full min-h-[44px] px-3 text-sm"
            />
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
