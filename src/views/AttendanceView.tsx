import React, { useMemo, useState } from 'react';
import { CheckCheck, Clock, History, ChevronLeft, ChevronRight } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { addDaysToIsoDate, formatDateFr, getCurrentAbidjanDate } from '../engine/abidjanDate';
import type { AttendanceStatus } from '../types/domain';

const ATTENDANCE_OPTIONS: Array<{ value: AttendanceStatus; label: string; activeCls: string }> = [
  { value: 'present', label: 'Présent', activeCls: 'bg-emerald-700 text-white border-emerald-700' },
  { value: 'en_retard', label: 'Retard', activeCls: 'bg-amber-600 text-white border-amber-600' },
  { value: 'absent_justifie', label: 'Abs. just.', activeCls: 'bg-blue-700 text-white border-blue-700' },
  { value: 'absent_non_justifie', label: 'Abs. injust.', activeCls: 'bg-red-700 text-white border-red-700' },
];

export const AttendanceView: React.FC = () => {
  const {
    groups,
    students,
    sessions,
    attendances,
    attendanceCorrections,
    ensureSessionsForRange,
    markAttendance,
    markAllPresentForSession,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
  const activeGroups = useMemo(
    () => groups.filter((g) => !g.isArchived).sort((a, b) => a.code.localeCompare(b.code)),
    [groups]
  );

  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedGroupId, setSelectedGroupId] = useState<string>(activeGroups[0]?.id || '');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);

  const currentGroupId = selectedGroupId || activeGroups[0]?.id || '';
  const activeSession = useMemo(
    () => sessions.find((s) => s.groupId === currentGroupId && s.date === selectedDate) || null,
    [sessions, currentGroupId, selectedDate]
  );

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
    let absent = 0;
    let unmarked = 0;
    for (const stu of groupStudents) {
      const st = attendanceByStudentId.get(stu.id)?.status;
      if (st === 'present') present += 1;
      else if (st === 'en_retard') late += 1;
      else if (st === 'absent_justifie' || st === 'absent_non_justifie') absent += 1;
      else unmarked += 1;
    }
    return { present, late, absent, unmarked };
  }, [groupStudents, attendanceByStudentId]);

  const handleEnsureSessionForDate = async () => {
    setCreatingSession(true);
    try {
      const created = await ensureSessionsForRange(selectedDate, selectedDate);
      if (created === 0) {
        setFeedback(
          'Aucune séance régulière prévue à cette date pour ce groupe selon son horaire. Vous pouvez planifier une séance exceptionnelle dans Groupes.'
        );
      } else {
        setFeedback('Séance créée selon l’horaire du groupe.');
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur lors de la création de la séance.');
    } finally {
      setCreatingSession(false);
    }
  };

  const handleMarkOne = async (studentId: string, status: AttendanceStatus) => {
    if (!activeSession) return;
    try {
      const res = await markAttendance({
        sessionId: activeSession.id,
        groupId: activeSession.groupId,
        studentId,
        date: selectedDate,
        status,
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
    }
  };

  const handleMarkAll = async () => {
    if (!activeSession) return;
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
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B254E]">Présences</h1>
          <p className="text-xs text-slate-500">
            Pointage rapide mobile/desktop. Une absence ne modifie jamais automatiquement l’écolage dû.
          </p>
        </div>
        {activeSession && activeSession.status !== 'annulee' && groupStudents.length > 0 && (
          <button
            type="button"
            onClick={handleMarkAll}
            className="cs-btn min-h-[44px] bg-emerald-700 px-4 text-xs text-white hover:bg-emerald-800 shadow-xs"
          >
            <CheckCheck className="w-4 h-4" />
            Tous présents ({groupStudents.length})
          </button>
        )}
      </div>

      {/* Selector Bar */}
      <div className="cs-panel p-4 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Date (Abidjan)</label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSelectedDate((d) => addDaysToIsoDate(d, -1));
                setFeedback(null);
              }}
              className="cs-btn min-h-[42px] min-w-[42px] border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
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
              className="cs-input flex-1 min-h-[42px] px-3 text-sm tabular-nums"
            />
            <button
              type="button"
              onClick={() => {
                setSelectedDate((d) => addDaysToIsoDate(d, 1));
                setFeedback(null);
              }}
              className="cs-btn min-h-[42px] min-w-[42px] border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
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
                className="cs-btn min-h-[42px] border border-slate-300 bg-slate-50 px-3 text-xs text-[#0B254E] hover:bg-slate-100"
              >
                Aujourd’hui
              </button>
            )}
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Groupe</label>
          <select
            value={currentGroupId}
            onChange={(e) => {
              setSelectedGroupId(e.target.value);
              setFeedback(null);
            }}
            className="cs-input w-full min-h-[42px] px-3 text-sm"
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
        <div className="cs-panel px-4 py-2.5 text-xs text-slate-800 flex items-center justify-between gap-3">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-500 hover:text-slate-900 font-semibold cursor-pointer"
          >
            Fermer
          </button>
        </div>
      )}

      {!activeSession ? (
        <div className="cs-panel p-8 text-center space-y-3">
          <p className="text-sm text-slate-700 font-medium">
            Aucune séance initialisée pour ce groupe le {formatDateFr(selectedDate)}.
          </p>
          <button
            type="button"
            disabled={creatingSession}
            onClick={handleEnsureSessionForDate}
            className="cs-btn min-h-[44px] bg-[#0B254E] px-5 text-xs text-white hover:bg-[#0B254E]/90"
          >
            {creatingSession ? 'Vérification...' : 'Charger / créer la séance du jour'}
          </button>
        </div>
      ) : activeSession.status === 'annulee' ? (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-6 text-sm text-amber-950">
          Cette séance du {formatDateFr(selectedDate)} a été <strong>annulée</strong> ({activeSession.reason || 'Fermeture'}). Elle est automatiquement exclue des taux de présence.
        </div>
      ) : (
        <div className="cs-panel overflow-hidden">
          {groupStudents.length > 0 && (
            <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
              <span className="font-semibold text-emerald-700">{sessionRollSummary.present} présent(s)</span>
              <span className="font-semibold text-amber-700">{sessionRollSummary.late} retard(s)</span>
              <span className="font-semibold text-red-700">{sessionRollSummary.absent} absent(s)</span>
              <span className="text-slate-500">{sessionRollSummary.unmarked} non pointé(s)</span>
            </div>
          )}
          <div className="divide-y divide-slate-100">
            {groupStudents.length === 0 ? (
              <p className="p-6 text-center text-sm text-slate-500">
                Aucun élève actif inscrit dans ce groupe.
              </p>
            ) : (
              groupStudents.map((stu) => {
                const record = attendanceByStudentId.get(stu.id);
                const currentStatus = record?.status || 'non_pointe';
                return (
                  <div
                    key={stu.id}
                    className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-slate-900">
                          {stu.lastName.toUpperCase()} {stu.firstName}
                        </span>
                        {stu.status === 'suspendu' && (
                          <span className="text-[11px] font-semibold text-red-700">
                            · Suspendu (impayé)
                          </span>
                        )}
                        {record?.pendingServer && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-amber-800">
                            <Clock className="w-3 h-3" /> En attente serveur
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 font-mono">
                        {stu.matricule} · {stu.level}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 sm:flex gap-1.5">
                      {ATTENDANCE_OPTIONS.map((opt) => {
                        const active = currentStatus === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => handleMarkOne(stu.id, opt.value)}
                            className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                              active
                                ? opt.activeCls
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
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
            <History className="w-4 h-4 text-[#0B254E]" />
            <h2 className="text-sm font-bold text-[#0B254E]">
              Historique des corrections de pointage
            </h2>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {attendanceCorrections.slice(0, 8).map((c) => {
              const stu = studentById.get(c.studentId);
              return (
                <div key={c.id} className="flex items-center justify-between py-2.5">
                  <span>
                    <strong>{stu ? `${stu.firstName} ${stu.lastName}` : c.studentId}</strong> :{' '}
                    {c.previousStatus} → {c.newStatus} ({c.reason})
                  </span>
                  <span className="text-slate-400">{c.correctedBy}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
