import type {
  AcademicLevel,
  AttendanceRecord,
  CourseSession,
  Group,
  GroupScheduleHistory,
} from '../types/domain';
import { addDaysToIsoDate, DAY_SHORT_FR } from './abidjanDate';

export interface InitialGroupSeed {
  id: string;
  code: string;
  name: string;
  levels: AcademicLevel[];
  capacity: number;
  room: string;
  activeDays: number[];
  startTime: string;
  endTime: string;
}

/**
 * Configuration initiale obligatoire des trois groupes de référence (Cahier §2.3) :
 * - G1 : mercredi (3), samedi (6) et dimanche (0), de 16 h à 18 h.
 * - G2 : lundi (1), mercredi (3) et vendredi (5), de 19 h à 21 h.
 * - G3 : samedi (6), de 19 h à 21 h.
 */
export const INITIAL_GROUPS_SEED: InitialGroupSeed[] = [
  {
    id: 'group_G1',
    code: 'G1',
    name: 'Groupe G1',
    levels: ['CP1', 'CP2', 'CE1', 'CE2', 'CM1', 'CM2'],
    capacity: 20,
    room: 'Salle 1',
    activeDays: [3, 6, 0],
    startTime: '16:00',
    endTime: '18:00',
  },
  {
    id: 'group_G2',
    code: 'G2',
    name: 'Groupe G2',
    levels: ['6e', '5e', '4e'],
    capacity: 20,
    room: 'Salle 1',
    activeDays: [1, 3, 5],
    startTime: '19:00',
    endTime: '21:00',
  },
  {
    id: 'group_G3',
    code: 'G3',
    name: 'Groupe G3',
    levels: ['CP1', 'CP2', 'CE1', 'CE2', 'CM1', 'CM2', '6e', '5e', '4e'],
    capacity: 20,
    room: 'Salle 1',
    activeDays: [6],
    startTime: '19:00',
    endTime: '21:00',
  },
];

export function formatGroupScheduleText(days: number[], startTime: string, endTime: string): string {
  const ordered = [...days].sort((a, b) => {
    const normA = a === 0 ? 7 : a;
    const normB = b === 0 ? 7 : b;
    return normA - normB;
  });
  const dayNames = ordered.map((d) => DAY_SHORT_FR[d] || '').filter(Boolean).join(', ');
  return `${dayNames} · ${startTime.replace(':', 'h')}–${endTime.replace(':', 'h')}`;
}

/**
 * Vérifie strictement qu'un groupe existe, n'est pas archivé et accepte le niveau scolaire de l'élève.
 */
export function validateGroupLevelCompatibility(
  level: AcademicLevel,
  group: Group | undefined | null
): { ok: true } | { ok: false; message: string } {
  if (!group) {
    return { ok: false, message: 'Le groupe sélectionné est introuvable.' };
  }
  if (group.isArchived) {
    return {
      ok: false,
      message: `Le groupe ${group.code} (${group.name}) est archivé et ne peut plus recevoir d’élèves.`,
    };
  }
  if (!group.levels.includes(level)) {
    return {
      ok: false,
      message: `Affectation impossible : le niveau ${level} n’est pas accepté dans ${group.code} (${group.name} accepte uniquement : ${group.levels.join(', ')}).`,
    };
  }
  return { ok: true };
}

/**
 * Retourne la fenêtre exacte de 14 jours calendaires [J .. J+13].
 */
export function compute14DayPlanningWindow(startDate: string): {
  dateStart: string;
  dateEnd: string;
  totalDays: number;
} {
  return {
    dateStart: startDate,
    dateEnd: addDaysToIsoDate(startDate, 13),
    totalDays: 14,
  };
}

/**
 * Sélectionne la séance prioritaire d'un groupe à une date donnée :
 * priorise les séances actives/réalisées (realisee > prevue > deplacee) avant les séances reportées ou annulées.
 */
export function resolveSessionForGroupDate(
  sessions: CourseSession[],
  groupId: string,
  date: string
): CourseSession | undefined {
  const matches = sessions.filter((s) => s.groupId === groupId && s.date === date);
  if (matches.length <= 1) return matches[0];
  const priority: Record<CourseSession['status'], number> = {
    realisee: 0,
    prevue: 1,
    deplacee: 2,
    reportee: 3,
    annulee: 4,
  };
  return [...matches].sort((a, b) => priority[a.status] - priority[b.status])[0];
}

/**
 * Retourne l'horaire qui était applicable à un groupe donné à une date passée ou future donnée,
 * sans modifier les séances déjà enregistrées.
 */
export function resolveScheduleForDate(
  group: Group,
  history: GroupScheduleHistory[],
  targetDate: string
): { days: number[]; startTime: string; endTime: string; capacity: number; room?: string } {
  const entries = history
    .filter((h) => h.groupId === group.id && h.effectiveFromDate <= targetDate)
    .sort((a, b) => b.effectiveFromDate.localeCompare(a.effectiveFromDate));

  if (entries.length > 0) {
    const h = entries[0];
    return {
      days: h.days,
      startTime: h.startTime,
      endTime: h.endTime,
      capacity: h.capacity,
      room: h.room,
    };
  }

  return {
    days: group.activeDays,
    startTime: group.startTime,
    endTime: group.endTime,
    capacity: group.capacity,
    room: group.room,
  };
}

export interface AttendanceStatsSummary {
  totalSessions: number;
  realizedSessions: number;
  plannedSessions: number;
  cancelledSessions: number;
  postponedSessions: number;
  movedSessions: number;
  presentCount: number;
  lateCount: number;
  absentJustifiedCount: number;
  absentUnjustifiedCount: number;
  attendanceRatePercent: number;
}

/**
 * Calcule les indicateurs d'assiduité en excluant strictement les séances annulées (§11.4).
 */
export function computeAttendanceStats(
  sessions: CourseSession[],
  attendances: AttendanceRecord[]
): AttendanceStatsSummary {
  const activeSessionIds = new Set<string>();
  let realizedSessions = 0;
  let plannedSessions = 0;
  let cancelledSessions = 0;
  let postponedSessions = 0;
  let movedSessions = 0;

  for (const s of sessions) {
    if (s.status === 'annulee') {
      cancelledSessions += 1;
      continue;
    }
    if (s.status === 'reportee') postponedSessions += 1;
    if (s.status === 'deplacee') movedSessions += 1;
    if (s.status === 'realisee') realizedSessions += 1;
    if (s.status === 'prevue') plannedSessions += 1;
    activeSessionIds.add(s.id);
  }

  let presentCount = 0;
  let lateCount = 0;
  let absentJustifiedCount = 0;
  let absentUnjustifiedCount = 0;

  for (const a of attendances) {
    if (!activeSessionIds.has(a.sessionId)) continue;
    if (a.status === 'present') presentCount += 1;
    else if (a.status === 'en_retard') lateCount += 1;
    else if (a.status === 'absent_justifie') absentJustifiedCount += 1;
    else if (a.status === 'absent_non_justifie') absentUnjustifiedCount += 1;
  }

  const totalMarked = presentCount + lateCount + absentJustifiedCount + absentUnjustifiedCount;
  const attendanceRatePercent =
    totalMarked > 0 ? Math.round(((presentCount + lateCount) / totalMarked) * 100) : 0;

  return {
    totalSessions: sessions.length,
    realizedSessions,
    plannedSessions,
    cancelledSessions,
    postponedSessions,
    movedSessions,
    presentCount,
    lateCount,
    absentJustifiedCount,
    absentUnjustifiedCount,
    attendanceRatePercent,
  };
}
