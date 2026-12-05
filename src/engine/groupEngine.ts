import type {
  AcademicLevel,
  AttendanceRecord,
  CourseSession,
  Group,
  GroupScheduleHistory,
  ProspectStage,
  Student,
  StudentStatus,
} from '../types/domain';
import { addDaysToIsoDate, DAY_SHORT_FR, getCurrentAbidjanDate } from './abidjanDate';

export const DEFAULT_GROUP_CAPACITY = 20;

export const OCCUPYING_GROUP_STATUSES: ReadonlyArray<StudentStatus> = [
  'inscrit',
  'actif',
  'suspendu',
  'en_pause',
];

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

export function studentOccupiesGroupSeat(status: StudentStatus): boolean {
  return OCCUPYING_GROUP_STATUSES.includes(status);
}

export function countActiveStudentsInGroup(
  students: ReadonlyArray<Pick<Student, 'id' | 'groupId' | 'status'>>,
  groupId: string,
  excludeStudentId?: string
): number {
  let count = 0;
  for (const s of students) {
    if (excludeStudentId && s.id === excludeStudentId) continue;
    if (s.groupId === groupId && studentOccupiesGroupSeat(s.status)) {
      count += 1;
    }
  }
  return count;
}

export function getEffectiveGroupCapacity(
  group: Pick<Group, 'capacity'> | undefined | null
): number {
  if (!group || typeof group.capacity !== 'number' || group.capacity <= 0) {
    return DEFAULT_GROUP_CAPACITY;
  }
  return group.capacity;
}

export interface GroupCounterReconciliationItem {
  groupId: string;
  code: string;
  previousCount: number | undefined;
  computedCount: number;
  wasMissing: boolean;
  needsUpdate: boolean;
}

/**
 * Recalcule l'effectif réel de chaque groupe à partir des élèves occupant une place
 * (inscrit, actif, suspendu, en_pause) afin de réconcilier les groupes historiques ou restaurés.
 */
export function reconcileGroupCounts(
  groups: ReadonlyArray<Pick<Group, 'id' | 'code' | 'activeStudentCount'>>,
  students: ReadonlyArray<Pick<Student, 'id' | 'groupId' | 'status'>>
): GroupCounterReconciliationItem[] {
  return groups.map((g) => {
    const computedCount = countActiveStudentsInGroup(students, g.id);
    const previousCount =
      typeof g.activeStudentCount === 'number' ? g.activeStudentCount : undefined;
    const wasMissing = previousCount === undefined;
    const needsUpdate = wasMissing || previousCount !== computedCount;
    return {
      groupId: g.id,
      code: g.code,
      previousCount,
      computedCount,
      wasMissing,
      needsUpdate,
    };
  });
}

export interface GroupPlacementValidationInput {
  level: AcademicLevel;
  group: Group | undefined | null;
  activeMemberCount: number;
  occupiesSeat?: boolean;
  alreadyOccupiesSeatInGroup?: boolean;
  allowLevelOverride?: boolean;
  allowCapacityOverride?: boolean;
  overrideReason?: string;
  userRole: 'owner' | 'staff';
}

export type GroupPlacementValidationResult =
  | {
      ok: true;
      usedLevelOverride: boolean;
      usedCapacityOverride: boolean;
      effectiveCapacity: number;
      cleanedOverrideReason?: string;
    }
  | {
      ok: false;
      code:
        | 'GROUP_MISSING'
        | 'GROUP_ARCHIVED'
        | 'LEVEL_INCOMPATIBLE'
        | 'CAPACITY_REACHED'
        | 'OVERRIDE_FORBIDDEN'
        | 'OVERRIDE_REASON_REQUIRED';
      message: string;
    };

/**
 * Contrôle complet d'affectation dans un groupe :
 * - Vérification existence / non-archivage
 * - Compatibilité niveau (dérogation owner motivée autorisée)
 * - Capacité maximale (20 par défaut, 21e bloqué sauf dérogation owner motivée)
 */
export function validateGroupPlacement(
  input: GroupPlacementValidationInput
): GroupPlacementValidationResult {
  const { group, level, activeMemberCount } = input;
  if (!group) {
    return {
      ok: false,
      code: 'GROUP_MISSING',
      message: 'Le groupe sélectionné est introuvable.',
    };
  }
  if (group.isArchived) {
    return {
      ok: false,
      code: 'GROUP_ARCHIVED',
      message: `Le groupe ${group.code} (${group.name}) est archivé et ne peut plus recevoir d’élèves.`,
    };
  }

  const requestedOverride = Boolean(input.allowLevelOverride || input.allowCapacityOverride);
  if (requestedOverride && input.userRole !== 'owner') {
    return {
      ok: false,
      code: 'OVERRIDE_FORBIDDEN',
      message: 'Toute dérogation de niveau ou de capacité est strictement réservée au propriétaire (owner).',
    };
  }

  const levelIncompatible = !group.levels.includes(level);
  if (levelIncompatible && !input.allowLevelOverride) {
    return {
      ok: false,
      code: 'LEVEL_INCOMPATIBLE',
      message: `Affectation impossible : le niveau ${level} n’est pas accepté dans ${group.code} (${group.name} accepte uniquement : ${group.levels.join(', ')}).`,
    };
  }

  const effectiveCapacity = getEffectiveGroupCapacity(group);
  const occupiesSeat = input.occupiesSeat !== false;
  const capacityReached =
    occupiesSeat && !input.alreadyOccupiesSeatInGroup && activeMemberCount >= effectiveCapacity;

  if (capacityReached && !input.allowCapacityOverride) {
    return {
      ok: false,
      code: 'CAPACITY_REACHED',
      message: `Capacité maximale atteinte (${activeMemberCount}/${effectiveCapacity}) dans le groupe ${group.code}. Le ${effectiveCapacity + 1}e élève est bloqué par défaut.`,
    };
  }

  const usedLevelOverride = levelIncompatible && Boolean(input.allowLevelOverride);
  const usedCapacityOverride = capacityReached && Boolean(input.allowCapacityOverride);
  const cleanedReason = (input.overrideReason || '').trim();

  if (usedLevelOverride || usedCapacityOverride) {
    if (input.userRole !== 'owner') {
      return {
        ok: false,
        code: 'OVERRIDE_FORBIDDEN',
        message: 'Toute dérogation est strictement réservée au propriétaire (owner).',
      };
    }
    if (cleanedReason.length < 3) {
      return {
        ok: false,
        code: 'OVERRIDE_REASON_REQUIRED',
        message: 'Un motif écrit (minimum 3 caractères) est obligatoire pour toute dérogation.',
      };
    }
  }

  return {
    ok: true,
    usedLevelOverride,
    usedCapacityOverride,
    effectiveCapacity,
    cleanedOverrideReason: usedLevelOverride || usedCapacityOverride ? cleanedReason : undefined,
  };
}

/**
 * Exécute une affectation atomique avec mécanisme de réessai optimiste sur la version du groupe,
 * garantissant que deux inscriptions concurrentes à 19/20 ne peuvent jamais dépasser 20/20 sans dérogation owner.
 */
export async function reserveGroupSeatOptimistic<T>(params: {
  maxRetries?: number;
  runAttempt: (attempt: number) => Promise<T>;
  isConflictError?: (err: unknown) => boolean;
}): Promise<T> {
  const maxRetries = params.maxRetries ?? 5;
  const isConflict =
    params.isConflictError ??
    ((err: unknown) => err instanceof Error && err.message.startsWith('ATOMIC_CONFLICT:'));

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await params.runAttempt(attempt);
    } catch (err) {
      lastErr = err;
      if (!isConflict(err) || attempt === maxRetries) {
        throw err;
      }
    }
  }
  throw lastErr;
}

/**
 * Retourne true si la date ISO (YYYY-MM-DD, Abidjan) est strictement postérieure à aujourd'hui.
 * Le pointage des séances futures est bloqué, tout en conservant la planification future des séances.
 */
export function isFutureAttendanceDate(
  sessionDate: string,
  todayAbidjan: string = getCurrentAbidjanDate()
): boolean {
  return sessionDate.trim() > todayAbidjan.trim();
}

export const LEGACY_PROSPECT_STAGES: ProspectStage[] = [
  'nouveau',
  'contacte',
  'essai',
  'converti',
  'sans_suite',
];

export const PROSPECT_STAGE_LABELS: Record<ProspectStage, string> = {
  nouveau: 'Nouveau',
  a_contacter: 'À contacter',
  contacte: 'Contacté',
  en_discussion: 'En discussion',
  essai: 'Essai / Évaluation',
  inscription_envisagee: 'Inscription envisagée',
  converti: 'Converti en élève',
  abandonne: 'Abandonné',
  sans_suite: 'Sans suite',
};

export function isAbandonedProspectStage(stage: ProspectStage): boolean {
  return stage === 'sans_suite' || stage === 'abandonne';
}

export function validateProspectStageTransition(input: {
  nextStage: ProspectStage;
  lossReason?: string;
}): { ok: true; cleanedLossReason?: string } | { ok: false; message: string } {
  const cleaned = (input.lossReason || '').trim();
  if (isAbandonedProspectStage(input.nextStage)) {
    if (cleaned.length < 3) {
      return {
        ok: false,
        message: 'Un motif d’abandon (minimum 3 caractères) est obligatoire pour clôturer un prospect.',
      };
    }
    return { ok: true, cleanedLossReason: cleaned.slice(0, 240) };
  }
  return { ok: true, cleanedLossReason: cleaned ? cleaned.slice(0, 240) : undefined };
}

function normalizeStudentNamePart(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeStudentPhoneKey(phone: string): string {
  return phone.replace(/\D/g, '');
}

export function findPotentialDuplicateStudent(
  students: ReadonlyArray<Student>,
  candidate: { firstName: string; lastName: string; guardianPhone: string }
): Student | undefined {
  const normName = normalizeStudentNamePart(candidate.firstName, candidate.lastName);
  const normPhone = normalizeStudentPhoneKey(candidate.guardianPhone);
  if (!normName || !normPhone) return undefined;
  return students.find(
    (s) =>
      s.fullNameNormalized === normName &&
      normalizeStudentPhoneKey(s.guardianPhone) === normPhone
  );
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
