import React, { useMemo, useState } from 'react';
import {
  CalendarCheck,
  CalendarClock,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  X,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { addDaysToIsoDate, formatDateFr, getCurrentAbidjanDate } from '../engine/abidjanDate';
import {
  isFutureAttendanceDate,
  resolveScheduleForDate,
  resolveSessionForGroupDate,
} from '../engine/groupEngine';
import type { AttendanceStatus, SessionStatus } from '../types/domain';

const ATTENDANCE_OPTIONS: Array<{ value: AttendanceStatus; label: string; activeCls: string }> = [
  { value: 'present', label: 'Présent', activeCls: 'bg-[#27856F] text-white border-[#27856F]' },
  { value: 'en_retard', label: 'Retard', activeCls: 'bg-[#F28A45] text-[#172B46] border-[#F28A45] font-bold' },
  { value: 'absent_justifie', label: 'Abs. just.', activeCls: 'bg-[#29445F] text-white border-[#29445F]' },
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

export const AttendanceView: React.FC = () => {
  const {
    groups,
    groupScheduleHistory,
    students,
    sessions,
    attendances,
    attendanceCorrections,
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
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [busyStudentId, setBusyStudentId] = useState<string | null>(null);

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

  const activeSession = useMemo(() => {
    if (!currentGroupId) return null;
    return resolveSessionForGroupDate(sessions, currentGroupId, selectedDate) || null;
  }, [sessions, currentGroupId, selectedDate]);

  const regularScheduleInfo = useMemo(() => {
    if (!currentGroup) return null;
    const sched = resolveScheduleForDate(currentGroup, groupScheduleHistory, selectedDate);
    const dow = new Date(Date.parse(`${selectedDate}T00:00:00Z`)).getUTCDay();
    return {
      isRegularDay: sched.days.includes(dow),
      sched,
    };
  }, [currentGroup, groupScheduleHistory, selectedDate]);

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
        .sort((a, b) => a.lastName.localeCompare(b.lastName)),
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
    return { present, late, absentJust, absentUnjust, unmarked };
  }, [groupStudents, attendanceByStudentId]);

  const isFutureSelectedDate = isFutureAttendanceDate(selectedDate, today);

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
        `${res.count} élève(s) marqué(s) présent(s)${res.queuedOffline ? ' (file hors ligne)' : ''}.`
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

  const canMarkSession =
    !isFutureSelectedDate &&
    activeSession &&
    activeSession.status !== 'annulee' &&
    activeSession.status !== 'reportee';

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#27856F] text-white flex items-center justify-center shrink-0 shadow-xs">
            <CalendarCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-[#172B46] tracking-tight">Présences</h1>
            <p className="text-xs text-[#29445F] mt-0.5">
              Pointage rapide mobile/desktop. Une absence ne modifie jamais automatiquement l’écolage dû.
            </p>
          </div>
        </div>
        {canMarkSession && groupStudents.length > 0 && (
          <button
            type="button"
            disabled={markingAll}
            onClick={handleMarkAll}
            className="cs-btn min-h-[44px] bg-[#27856F] hover:bg-[#1f6e5b] px-4 text-xs text-white"
          >
            <CheckCheck className="w-4 h-4" />
            {markingAll ? 'Pointage en cours...' : `Tous présents (${groupStudents.length})`}
          </button>
        )}
      </div>

      {/* Selector Bar */}
      <div className="cs-panel p-4 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <label className="block text-xs font-semibold text-[#172B46] mb-1.5">Date (Abidjan)</label>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectedDate((d) => addDaysToIsoDate(d, -1));
                setFeedback(null);
              }}
              className="cs-btn min-h-[44px] min-w-[44px] border border-[#29445F]/25 bg-white text-[#172B46] hover:bg-[#DCE8F0]/40"
              aria-label="Jour précédent"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                setSelectedDate(e.target.value);
                setFeedback(null);
              }}
              className="cs-input flex-1 min-w-[140px] min-h-[44px] px-3 text-sm tabular-nums"
            />
            <button
              type="button"
              onClick={() => {
                setSelectedDate((d) => addDaysToIsoDate(d, 1));
                setFeedback(null);
              }}
              className="cs-btn min-h-[44px] min-w-[44px] border border-[#29445F]/25 bg-white text-[#172B46] hover:bg-[#DCE8F0]/40"
              aria-label="Jour suivant"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {selectedDate !== today && (
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(today);
                  setFeedback(null);
                }}
                className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-[#DCE8F0]/55 px-3 text-xs text-[#172B46] hover:bg-[#DCE8F0]"
              >
                Aujourd’hui
              </button>
            )}
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#172B46] mb-1.5">Groupe</label>
          <select
            value={currentGroupId}
            onChange={(e) => {
              setSelectedGroupId(e.target.value);
              setFeedback(null);
            }}
            className="cs-input w-full min-h-[44px] px-3 text-sm"
          >
            {activeGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.code} — {g.name} ({g.startTime}–{g.endTime})
              </option>
            ))}
          </select>
        </div>
      </div>

      {feedback && (
        <div className="cs-info-box px-4 py-2.5 text-xs flex items-center justify-between gap-3">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="min-h-[36px] text-[#172B46] hover:underline font-bold cursor-pointer shrink-0"
          >
            Fermer
          </button>
        </div>
      )}

      {isFutureSelectedDate && (
        <div className="rounded-xl border border-[#F28A45]/60 bg-[#F28A45]/12 px-4 py-3 text-xs text-[#172B46]">
          <strong>Séance future ({formatDateFr(selectedDate)}) :</strong> le pointage des présences est bloqué pour toute date postérieure à aujourd’hui ({formatDateFr(today)}). Vous pouvez planifier les séances à venir dans <strong>Groupes &amp; Séances</strong>.
        </div>
      )}

      {!activeSession ? (
        <div className="cs-panel p-8 text-center space-y-3">
          <div className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-[#DCE8F0] text-[#172B46]">
            <CalendarClock className="w-5 h-5" />
          </div>
          <p className="text-sm text-[#172B46] font-bold">
            Aucune séance initialisée pour {currentGroup?.code || 'ce groupe'} le {formatDateFr(selectedDate)}.
          </p>
          {regularScheduleInfo && (
            <p className="text-xs text-[#29445F]">
              {regularScheduleInfo.isRegularDay
                ? `Séance régulière prévue selon l’horaire (${regularScheduleInfo.sched.startTime}–${regularScheduleInfo.sched.endTime}).`
                : 'Jour hors horaire régulier : vous pouvez tout de même ouvrir une séance exceptionnelle ou de rattrapage.'}
            </p>
          )}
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
        </div>
      ) : activeSession.status === 'annulee' ? (
        <div className="rounded-xl bg-[#F28A45]/12 border border-[#F28A45]/50 p-6 text-sm text-[#172B46]">
          Cette séance du {formatDateFr(selectedDate)} a été <strong>annulée</strong> (
          {activeSession.reason || 'Fermeture'}). Elle est automatiquement exclue des taux de présence.
        </div>
      ) : activeSession.status === 'reportee' ? (
        <div className="cs-info-box p-6 space-y-3 text-sm">
          <p>
            Cette séance du {formatDateFr(selectedDate)} a été <strong>reportée</strong> (
            {activeSession.reason || 'Report exceptionnel'}).
          </p>
          {activeSession.rescheduledToDate && (
            <button
              type="button"
              onClick={() => {
                setSelectedDate(activeSession.rescheduledToDate!);
                setFeedback(null);
              }}
              className="cs-btn-primary min-h-[44px] px-4 text-xs"
            >
              Aller à la séance reportée ({formatDateFr(activeSession.rescheduledToDate)})
            </button>
          )}
        </div>
      ) : (
        <div className="cs-panel overflow-hidden">
          <div className="px-4 py-3.5 bg-[#172B46] text-white flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-bold">
              <span>
                {activeSession.groupCode} · {formatDateFr(activeSession.date)} ({activeSession.startTime}–
                {activeSession.endTime})
              </span>
              {activeSession.room && <span className="text-[#DCE8F0] font-normal">· {activeSession.room}</span>}
              <span className="font-mono text-[11px] text-[#F28A45] font-bold">
                · {SESSION_STATUS_LABELS[activeSession.status]}
              </span>
            </div>
            {groupStudents.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums text-[#DCE8F0]">
                <span className="font-bold text-white">
                  {sessionRollSummary.present} présent(s)
                </span>
                <span className="font-bold text-[#F28A45]">
                  {sessionRollSummary.late} retard(s)
                </span>
                <span>
                  {sessionRollSummary.absentJust} abs. just.
                </span>
                <span className="font-semibold text-rose-300">
                  {sessionRollSummary.absentUnjust} abs. injust.
                </span>
                <span className="text-[#DCE8F0]/75">{sessionRollSummary.unmarked} non pointé(s)</span>
              </div>
            )}
          </div>
          <div className="divide-y divide-[#172B46]/10">
            {groupStudents.length === 0 ? (
              <p className="p-6 text-center text-sm text-[#29445F]">
                Aucun élève actif inscrit dans ce groupe.
              </p>
            ) : (
              groupStudents.map((stu) => {
                const record = attendanceByStudentId.get(stu.id);
                const currentStatus = record?.status || 'non_pointe';
                const rowBusy = busyStudentId === stu.id;
                const initials = `${(stu.firstName || '').charAt(0).toUpperCase()}${(stu.lastName || '').charAt(0).toUpperCase()}` || 'CS';
                return (
                  <div
                    key={stu.id}
                    className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-[#DCE8F0]/85 text-[#172B46] flex items-center justify-center text-xs font-extrabold shrink-0">
                        {initials}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-[#172B46] truncate">
                            {stu.lastName.toUpperCase()} {stu.firstName}
                          </span>
                          {stu.status === 'suspendu' && (
                            <span className="text-[11px] font-bold text-rose-700">
                              · Suspendu (impayé)
                            </span>
                          )}
                          {record?.pendingServer && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#172B46]">
                              <Clock className="w-3 h-3" /> En attente serveur
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#29445F] mt-0.5 font-mono tabular-nums">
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
                                : 'bg-white text-[#172B46] border-[#29445F]/20 hover:bg-[#F5F4F0]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Recent Attendance Corrections */}
      {attendanceCorrections.length > 0 && (
        <div className="cs-panel p-5">
          <div className="flex items-center gap-2 mb-3">
            <History className="w-4 h-4 text-[#172B46]" />
            <h2 className="text-sm font-bold text-[#172B46]">
              Historique des corrections de pointage
            </h2>
          </div>
          <div className="divide-y divide-[#172B46]/10 text-xs">
            {[...attendanceCorrections].slice(0, 10).map((c) => {
              const stu = studentById.get(c.studentId);
              return (
                <div key={c.id} className="flex flex-col sm:flex-row sm:items-center justify-between py-2.5 gap-1 sm:gap-3">
                  <span className="text-[#172B46]">
                    <strong>{stu ? `${stu.firstName} ${stu.lastName}` : c.studentId}</strong> :{' '}
                    {STATUS_LABELS_FR[c.previousStatus as AttendanceStatus] || c.previousStatus} →{' '}
                    {STATUS_LABELS_FR[c.newStatus as AttendanceStatus] || c.newStatus} ({c.reason})
                  </span>
                  <span className="text-[#29445F]/75 shrink-0">{c.correctedBy}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal motif de correction d'un pointage existant */}
      {pendingCorrection && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/55 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white border border-[#172B46]/15 rounded-2xl p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#172B46]">Motif de correction</h3>
              <button
                type="button"
                onClick={() => setPendingCorrection(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#29445F] hover:text-[#172B46] cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#29445F]">
              Modification pour <strong className="text-[#172B46]">{pendingCorrection.studentName}</strong> :{' '}
              <strong>{STATUS_LABELS_FR[pendingCorrection.previousStatus]}</strong> →{' '}
              <strong>{STATUS_LABELS_FR[pendingCorrection.nextStatus]}</strong>
            </p>
            <form onSubmit={handleConfirmCorrection} className="space-y-3 text-xs">
              <div className="flex flex-wrap gap-1.5">
                {QUICK_CORRECTION_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setCorrectionReason(r)}
                    className={`min-h-[38px] px-3 rounded-lg border cursor-pointer font-semibold ${
                      correctionReason === r
                        ? 'bg-[#172B46] text-white border-[#172B46]'
                        : 'bg-[#F5F4F0] text-[#172B46] border-[#172B46]/15'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <div>
                <label className="block font-semibold text-[#172B46] mb-1">Motif écrit *</label>
                <input
                  required
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  placeholder="Préciser la raison de la correction"
                  className="cs-input w-full min-h-[44px] px-3 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingCorrection(null)}
                  className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-[#172B46]"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="cs-btn-primary min-h-[44px] px-4 text-xs"
                >
                  Confirmer la correction
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
