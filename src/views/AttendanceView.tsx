import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  Users,
  FileSpreadsheet,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { addDaysToIsoDate, formatDateFr, getCurrentAbidjanDate } from '../engine/abidjanDate';
import {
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
import { ModalShell } from '../components/ui/ModalShell';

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

export const AttendanceView: React.FC<AttendanceViewProps> = ({ preset, onConsumePreset }) => {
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

  useEffect(() => {
    if (!preset) return;
    if (preset.date) setSelectedDate(preset.date);
    if (preset.groupId) setSelectedGroupId(preset.groupId);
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
      <PageHeader
        title="Présences"
        subtitle={`${
          currentGroup ? currentGroup.name : 'Choisissez un groupe'
        } · ${formatDateFr(selectedDate)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {activeSession && groupStudents.length > 0 && (
              <button
                type="button"
                onClick={() => {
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
                }}
                className="cs-btn-secondary min-h-[44px] px-3.5 text-sm"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#0C7516]" />
                CSV
              </button>
            )}
            {canMarkSession && groupStudents.length > 0 && (
              <button
                type="button"
                disabled={markingAll}
                onClick={handleMarkAll}
                className="cs-btn min-h-[44px] bg-[#0C7516] hover:bg-[#0C5E14] px-4 text-sm text-white"
              >
                <CheckCheck className="w-4 h-4" />
                {markingAll ? 'Pointage...' : 'Tous présents'}
              </button>
            )}
          </div>
        }
      />

      {/* Selector Bar */}
      <div className="cs-panel p-4 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <label className="block text-xs font-semibold text-[#202A55] mb-1.5">Date (Abidjan)</label>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectedDate((d) => addDaysToIsoDate(d, -1));
                setFeedback(null);
              }}
              className="cs-btn-secondary min-h-[44px] min-w-[44px]"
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
                  setFeedback(null);
                }}
                className="cs-btn-secondary min-h-[44px] px-3 text-xs"
              >
                Aujourd’hui
              </button>
            )}
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#202A55] mb-1.5">Groupe</label>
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
        <BannerAlert
          tone={/bloqué|impossible|erreur|conflit/i.test(feedback) ? 'warning' : 'info'}
          onClose={() => setFeedback(null)}
        >
          {feedback}
        </BannerAlert>
      )}

      {isFutureSelectedDate && (
        <BannerAlert tone="warning">
          <strong>Séance future ({formatDateFr(selectedDate)}) :</strong> le pointage des présences est bloqué pour toute date postérieure à aujourd’hui ({formatDateFr(today)}). Vous pouvez planifier les séances à venir dans <strong>Groupes &amp; Séances</strong>.
        </BannerAlert>
      )}

      {!activeSession ? (
        <div className="cs-panel">
          <EmptyState
            icon={<CalendarClock className="w-5 h-5" />}
            title={`Aucune séance initialisée pour ${currentGroup?.code || 'ce groupe'} le ${formatDateFr(selectedDate)}`}
            description={
              regularScheduleInfo
                ? regularScheduleInfo.isRegularDay
                  ? `Séance régulière prévue selon l’horaire (${regularScheduleInfo.sched.startTime}–${regularScheduleInfo.sched.endTime}).`
                  : 'Jour hors horaire régulier : vous pouvez tout de même ouvrir une séance exceptionnelle ou de rattrapage.'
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
                  setFeedback(null);
                }}
                className="cs-btn-primary min-h-[40px] px-3.5 text-xs"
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
          title={`${activeSession.groupCode} · ${formatDateFr(activeSession.date)}`}
          subtitle={`${activeSession.startTime}–${activeSession.endTime}${
            activeSession.room ? ` · ${activeSession.room}` : ''
          } · ${SESSION_STATUS_LABELS[activeSession.status]}`}
          icon={<CalendarClock className="w-4 h-4" />}
          noPadding
          action={
            groupStudents.length > 0 ? (
              <div className="flex flex-wrap items-center gap-3">
                {/* Live SVG Donut Gauge */}
                {(() => {
                  const r = 18;
                  const circ = 2 * Math.PI * r;
                  const pct = sessionRollSummary.attendanceRatePct;
                  const dash = sessionRollSummary.markedTotal > 0 ? (pct / 100) * circ : 0;
                  return (
                    <div className="flex items-center gap-2 pr-2 border-r border-[#DFE0E1]">
                      <svg
                        viewBox="0 0 48 48"
                        className="w-11 h-11 shrink-0"
                        role="img"
                        aria-label={`Taux de présence séance : ${pct}%`}
                      >
                        <circle
                          cx="24"
                          cy="24"
                          r={r}
                          fill="none"
                          stroke="#E2E8F0"
                          strokeWidth="5"
                        />
                        <circle
                          cx="24"
                          cy="24"
                          r={r}
                          fill="none"
                          stroke={pct >= 75 ? '#0C7516' : pct >= 50 ? '#F47214' : '#202A55'}
                          strokeWidth="5"
                          strokeLinecap="round"
                          strokeDasharray={`${dash} ${circ}`}
                          transform="rotate(-90 24 24)"
                        />
                        <text
                          x="24"
                          y="26.5"
                          textAnchor="middle"
                          fontSize="10.5"
                          fontWeight="800"
                          fill="#202A55"
                          className="tabular-nums"
                        >
                          {sessionRollSummary.markedTotal > 0 ? `${pct}%` : '—'}
                        </text>
                      </svg>
                    </div>
                  );
                })()}
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 text-xs tabular-nums">
                  <div className="px-2.5 py-1.5 rounded-xl bg-[#E6F6E8] border border-[#129D20]/25 text-[#0C5E14] font-bold">
                    {sessionRollSummary.present} présent(s)
                  </div>
                  <div className="px-2.5 py-1.5 rounded-xl bg-[#FFF8EB] border border-[#F79A25]/35 text-[#8A3700] font-bold">
                    {sessionRollSummary.late} retard(s)
                  </div>
                  <div className="px-2.5 py-1.5 rounded-xl bg-[#FEF2F2] border border-[#E74C3C]/30 text-[#B42318] font-bold">
                    {sessionRollSummary.absentJust + sessionRollSummary.absentUnjust} absent(s)
                  </div>
                  <div className="px-2.5 py-1.5 rounded-xl bg-[#F5F6F9] border border-[#DFE0E1] text-[#525B76] font-semibold">
                    {sessionRollSummary.unmarked} non pointé(s)
                  </div>
                </div>
              </div>
            ) : undefined
          }
        >
          <div className="divide-y divide-[#DFE0E1]/70">
            {groupStudents.length === 0 ? (
              <EmptyState
                icon={<Users className="w-5 h-5" />}
                title="Aucun élève actif"
                description="Aucun élève actif inscrit dans ce groupe."
              />
            ) : (
              groupStudents.map((stu) => {
                const record = attendanceByStudentId.get(stu.id);
                const currentStatus = record?.status || 'non_pointe';
                const rowBusy = busyStudentId === stu.id;
                const initials = `${(stu.firstName || '').charAt(0).toUpperCase()}${(stu.lastName || '').charAt(0).toUpperCase()}` || 'CS';
                return (
                  <div
                    key={stu.id}
                    className="px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-[#F0F4FD] text-[#202A55] flex items-center justify-center text-xs font-extrabold shrink-0">
                        {initials}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-[#202A55] truncate">
                            {stu.lastName.toUpperCase()} {stu.firstName}
                          </span>
                          {stu.status === 'suspendu' && (
                            <span className="text-[11px] font-bold text-rose-700">
                              · Suspendu (impayé)
                            </span>
                          )}
                          {record?.pendingServer && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#202A55]">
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
                                : 'bg-white text-[#202A55] border-[#DFE0E1] hover:bg-slate-50'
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
        </SectionCard>
      )}

      {/* Recent Attendance Corrections */}
      {attendanceCorrections.length > 0 && (
        <SectionCard
          title="Historique des corrections de pointage"
          icon={<History className="w-4 h-4" />}
          noPadding
        >
          <div className="divide-y divide-[#DFE0E1]/70 text-xs px-5">
            {[...attendanceCorrections].slice(0, 10).map((c) => {
              const stu = studentById.get(c.studentId);
              return (
                <div key={c.id} className="flex flex-col sm:flex-row sm:items-center justify-between py-3 gap-1 sm:gap-3">
                  <span className="text-[#202A55]">
                    <strong>{stu ? `${stu.firstName} ${stu.lastName}` : c.studentId}</strong> :{' '}
                    {STATUS_LABELS_FR[c.previousStatus as AttendanceStatus] || c.previousStatus} →{' '}
                    {STATUS_LABELS_FR[c.newStatus as AttendanceStatus] || c.newStatus} ({c.reason})
                  </span>
                  <span className="text-[#525B76]/75 shrink-0">{c.correctedBy}</span>
                </div>
              );
            })}
          </div>
        </SectionCard>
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
                className={`min-h-[38px] px-3 rounded-xl border cursor-pointer font-semibold transition-colors ${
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
