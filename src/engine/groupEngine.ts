import type {
  AcademicLevel,
  AttendanceRecord,
  AttendanceStatus,
  CourseSession,
  Group,
  GroupScheduleHistory,
  GroupSeat,
  ProspectStage,
  SessionStatus,
  Student,
  StudentStatus,
} from '../types/domain';
import { addDaysToIsoDate, DAY_SHORT_FR, getCurrentAbidjanDate } from './abidjanDate';

export const DEFAULT_GROUP_CAPACITY = 20;
export const MAX_GROUP_SEATS = 500;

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

export function makeGroupSeatId(groupId: string, seatNumber: number): string {
  return `${groupId}__seat_${seatNumber}`;
}

export function parseGroupSeatId(seatId: string): { groupId: string; seatNumber: number } | null {
  const marker = '__seat_';
  const idx = seatId.lastIndexOf(marker);
  if (idx <= 0) return null;
  const groupId = seatId.slice(0, idx);
  const rawNum = seatId.slice(idx + marker.length);
  if (!/^[1-9][0-9]*$/.test(rawNum)) return null;
  const seatNumber = Number(rawNum);
  if (!Number.isInteger(seatNumber) || seatNumber < 1 || seatNumber > MAX_GROUP_SEATS) {
    return null;
  }
  return { groupId, seatNumber };
}

export function getDisplayedGroupOccupancy(
  group: Pick<Group, 'id' | 'activeStudentCount'> | undefined | null,
  students: ReadonlyArray<Pick<Student, 'id' | 'groupId' | 'status'>>,
  seats?: ReadonlyArray<Pick<GroupSeat, 'groupId' | 'occupied' | 'studentId'>>,
  excludeStudentId?: string
): number {
  if (!group) return 0;
  const studentCount = countActiveStudentsInGroup(students, group.id, excludeStudentId);
  const seatCount = seats
    ? seats.filter(
        (s) =>
          s.groupId === group.id &&
          s.occupied &&
          (!excludeStudentId || s.studentId !== excludeStudentId)
      ).length
    : 0;
  const excludedOccupies = Boolean(
    excludeStudentId &&
      students.some(
        (s) =>
          s.id === excludeStudentId &&
          s.groupId === group.id &&
          studentOccupiesGroupSeat(s.status)
      )
  );
  const counterCount =
    typeof group.activeStudentCount === 'number'
      ? Math.max(0, group.activeStudentCount - (excludedOccupies ? 1 : 0))
      : 0;
  return Math.max(studentCount, seatCount, counterCount);
}

export function selectFreeSeatNumber(params: {
  groupId: string;
  capacity: number;
  existingSeats: ReadonlyArray<Pick<GroupSeat, 'groupId' | 'seatNumber' | 'occupied' | 'studentId'>>;
  allowCapacityOverride?: boolean;
  preferredStudentId?: string;
}): { seatNumber: number; seatId: string; isOverrideSeat: boolean } | null {
  const { groupId, capacity, existingSeats, allowCapacityOverride, preferredStudentId } = params;
  const safeCapacity = Math.max(1, Math.min(MAX_GROUP_SEATS, Math.floor(capacity)));
  const occupiedByNumber = new Map<number, string>();
  for (const s of existingSeats) {
    if (s.groupId !== groupId || !s.occupied) continue;
    occupiedByNumber.set(s.seatNumber, s.studentId);
  }

  for (let n = 1; n <= safeCapacity; n += 1) {
    const holder = occupiedByNumber.get(n);
    if (!holder || (preferredStudentId && holder === preferredStudentId)) {
      return {
        seatNumber: n,
        seatId: makeGroupSeatId(groupId, n),
        isOverrideSeat: false,
      };
    }
  }

  if (!allowCapacityOverride) {
    return null;
  }

  for (let n = safeCapacity + 1; n <= MAX_GROUP_SEATS; n += 1) {
    const holder = occupiedByNumber.get(n);
    if (!holder || (preferredStudentId && holder === preferredStudentId)) {
      return {
        seatNumber: n,
        seatId: makeGroupSeatId(groupId, n),
        isOverrideSeat: true,
      };
    }
  }

  return null;
}

export interface SeatCompactionMove {
  fromSeat: GroupSeat;
  toSeatNumber: number;
  toSeatId: string;
}

export function planCapacityReductionCompaction(params: {
  groupId: string;
  newCapacity: number;
  seats: ReadonlyArray<GroupSeat>;
}): SeatCompactionMove[] {
  const { groupId, newCapacity, seats } = params;
  const groupSeats = seats.filter((s) => s.groupId === groupId && s.occupied);
  if (groupSeats.length > newCapacity) {
    throw new Error(
      `Impossible de réduire la capacité à ${newCapacity} : ${groupSeats.length} place(s) sont actuellement occupée(s).`
    );
  }

  const occupiedNumbers = new Set(groupSeats.map((s) => s.seatNumber));
  const freeTargetSlots: number[] = [];
  for (let n = 1; n <= newCapacity; n += 1) {
    if (!occupiedNumbers.has(n)) {
      freeTargetSlots.push(n);
    }
  }

  const overflowSeats = groupSeats
    .filter((s) => s.seatNumber > newCapacity)
    .sort((a, b) => a.seatNumber - b.seatNumber);

  const moves: SeatCompactionMove[] = [];
  for (let i = 0; i < overflowSeats.length; i += 1) {
    const toSeatNumber = freeTargetSlots[i];
    if (!toSeatNumber) {
      throw new Error(
        `Aucune place libre <= ${newCapacity} pour compacter la place n°${overflowSeats[i].seatNumber}.`
      );
    }
    moves.push({
      fromSeat: overflowSeats[i],
      toSeatNumber,
      toSeatId: makeGroupSeatId(groupId, toSeatNumber),
    });
  }
  return moves;
}

export interface GroupSeatsMigrationPlan {
  seatsToWrite: Array<{
    seatId: string;
    groupId: string;
    seatNumber: number;
    occupied: boolean;
    studentId: string;
    isOverrideSeat: boolean;
    capacityOverrideReason?: string;
    overrideAuthorizedBy?: string;
  }>;
  studentUpdates: Array<{
    studentId: string;
    seatId: string;
    seatNumber: number;
  }>;
  groupCountUpdates: Array<{
    groupId: string;
    activeStudentCount: number;
  }>;
  overCapacityGroups: Array<{ groupId: string; code: string; occupied: number; capacity: number }>;
  studentsWithoutGroup: string[];
  orphanedOccupiedSeats: string[];
}

export function planGroupSeatsMigration(params: {
  groups: ReadonlyArray<Pick<Group, 'id' | 'code' | 'capacity' | 'activeStudentCount'>>;
  students: ReadonlyArray<Pick<Student, 'id' | 'groupId' | 'status' | 'seatId' | 'seatNumber' | 'enrollmentDate'>>;
  existingSeats: ReadonlyArray<GroupSeat>;
  overrideAuthorizedBy: string;
}): GroupSeatsMigrationPlan {
  const { groups, students, existingSeats, overrideAuthorizedBy } = params;
  const seatsToWrite: GroupSeatsMigrationPlan['seatsToWrite'] = [];
  const studentUpdates: GroupSeatsMigrationPlan['studentUpdates'] = [];
  const groupCountUpdates: GroupSeatsMigrationPlan['groupCountUpdates'] = [];
  const overCapacityGroups: GroupSeatsMigrationPlan['overCapacityGroups'] = [];
  const studentsWithoutGroup: string[] = [];
  const orphanedOccupiedSeats: string[] = [];

  const groupIds = new Set(groups.map((g) => g.id));
  const studentById = new Map(students.map((s) => [s.id, s]));

  // Detect students occupying a seat without a valid group
  for (const stu of students) {
    if (studentOccupiesGroupSeat(stu.status) && (!stu.groupId || !groupIds.has(stu.groupId))) {
      studentsWithoutGroup.push(stu.id);
    }
    if (!studentOccupiesGroupSeat(stu.status) && ((stu.seatId || '') !== '' || (stu.seatNumber || 0) !== 0)) {
      studentUpdates.push({ studentId: stu.id, seatId: '', seatNumber: 0 });
    }
  }

  for (const seat of existingSeats) {
    if (!seat.occupied) continue;
    const stu = studentById.get(seat.studentId);
    if (!stu || stu.groupId !== seat.groupId || !studentOccupiesGroupSeat(stu.status)) {
      orphanedOccupiedSeats.push(seat.id);
      seatsToWrite.push({
        seatId: seat.id,
        groupId: seat.groupId,
        seatNumber: seat.seatNumber,
        occupied: false,
        studentId: '',
        isOverrideSeat: false,
      });
    }
  }

  for (const grp of groups) {
    const cap = getEffectiveGroupCapacity(grp);
    const occupyingStudents = students
      .filter((s) => s.groupId === grp.id && studentOccupiesGroupSeat(s.status))
      .sort((a, b) => {
        const seatA = typeof a.seatNumber === 'number' && a.seatNumber > 0 ? a.seatNumber : Number.MAX_SAFE_INTEGER;
        const seatB = typeof b.seatNumber === 'number' && b.seatNumber > 0 ? b.seatNumber : Number.MAX_SAFE_INTEGER;
        if (seatA !== seatB) return seatA - seatB;
        const dateCmp = (a.enrollmentDate || '').localeCompare(b.enrollmentDate || '');
        if (dateCmp !== 0) return dateCmp;
        return a.id.localeCompare(b.id);
      });

    if (occupyingStudents.length > cap) {
      overCapacityGroups.push({
        groupId: grp.id,
        code: grp.code,
        occupied: occupyingStudents.length,
        capacity: cap,
      });
    }

    const usedSeatNums = new Set<number>();
    let nextCandidate = 1;
    for (const stu of occupyingStudents) {
      let targetSeatNum: number;
      if (
        typeof stu.seatNumber === 'number' &&
        stu.seatNumber >= 1 &&
        stu.seatNumber <= MAX_GROUP_SEATS &&
        !usedSeatNums.has(stu.seatNumber)
      ) {
        targetSeatNum = stu.seatNumber;
      } else {
        while (usedSeatNums.has(nextCandidate)) nextCandidate += 1;
        targetSeatNum = nextCandidate;
      }
      usedSeatNums.add(targetSeatNum);
      const targetSeatId = makeGroupSeatId(grp.id, targetSeatNum);
      const isOverride = targetSeatNum > cap;

      const existingSeat = existingSeats.find((s) => s.id === targetSeatId);
      const needsSeatWrite =
        !existingSeat ||
        !existingSeat.occupied ||
        existingSeat.studentId !== stu.id ||
        existingSeat.isOverrideSeat !== isOverride;

      if (needsSeatWrite) {
        seatsToWrite.push({
          seatId: targetSeatId,
          groupId: grp.id,
          seatNumber: targetSeatNum,
          occupied: true,
          studentId: stu.id,
          isOverrideSeat: isOverride,
          capacityOverrideReason: isOverride
            ? existingSeat?.capacityOverrideReason || 'Migration historique groupe en sureffectif'
            : undefined,
          overrideAuthorizedBy: isOverride
            ? existingSeat?.overrideAuthorizedBy || overrideAuthorizedBy
            : undefined,
        });
      }

      if (stu.seatId !== targetSeatId || stu.seatNumber !== targetSeatNum) {
        studentUpdates.push({
          studentId: stu.id,
          seatId: targetSeatId,
          seatNumber: targetSeatNum,
        });
      }
    }

    if (grp.activeStudentCount !== occupyingStudents.length) {
      groupCountUpdates.push({
        groupId: grp.id,
        activeStudentCount: occupyingStudents.length,
      });
    }
  }

  return {
    seatsToWrite,
    studentUpdates,
    groupCountUpdates,
    overCapacityGroups,
    studentsWithoutGroup,
    orphanedOccupiedSeats,
  };
}

export function verifyGroupSeatsConsistency(params: {
  groups: ReadonlyArray<Pick<Group, 'id' | 'code' | 'activeStudentCount'>>;
  students: ReadonlyArray<Pick<Student, 'id' | 'groupId' | 'status' | 'seatId' | 'seatNumber'>>;
  seats: ReadonlyArray<Pick<GroupSeat, 'id' | 'groupId' | 'seatNumber' | 'occupied' | 'studentId'>>;
}): {
  ok: boolean;
  issues: string[];
  duplicateSeats: string[];
  missingSeatsForOccupyingStudents: string[];
  staleOccupiedSeats: string[];
  countMismatches: Array<{ groupId: string; expected: number; actual: number | undefined }>;
} {
  const { groups, students, seats } = params;
  const issues: string[] = [];
  const duplicateSeats: string[] = [];
  const missingSeatsForOccupyingStudents: string[] = [];
  const staleOccupiedSeats: string[] = [];
  const countMismatches: Array<{ groupId: string; expected: number; actual: number | undefined }> = [];

  const seatById = new Map(seats.map((s) => [s.id, s]));
  const studentById = new Map(students.map((s) => [s.id, s]));
  const seenSeatIds = new Set<string>();

  for (const stu of students) {
    if (studentOccupiesGroupSeat(stu.status)) {
      const expectedSeatId =
        stu.groupId && stu.seatNumber && stu.seatNumber >= 1
          ? makeGroupSeatId(stu.groupId, stu.seatNumber)
          : '';
      if (!stu.seatId || !stu.seatNumber || stu.seatId !== expectedSeatId) {
        missingSeatsForOccupyingStudents.push(stu.id);
        issues.push(`Élève ${stu.id} (${stu.status}) sans référence seatId/seatNumber valide.`);
        continue;
      }
      if (seenSeatIds.has(stu.seatId)) {
        duplicateSeats.push(stu.seatId);
        issues.push(`Conflit de place ${stu.seatId} référencée par plusieurs élèves.`);
      }
      seenSeatIds.add(stu.seatId);

      const seat = seatById.get(stu.seatId);
      if (!seat || !seat.occupied || seat.studentId !== stu.id || seat.groupId !== stu.groupId) {
        missingSeatsForOccupyingStudents.push(stu.id);
        issues.push(`Place ${stu.seatId} incohérente avec l’élève ${stu.id}.`);
      }
    } else if ((stu.seatId && stu.seatId !== '') || (stu.seatNumber && stu.seatNumber !== 0)) {
      issues.push(`Élève non occupant ${stu.id} (${stu.status}) conserve une référence de place (${stu.seatId}).`);
    }
  }

  for (const seat of seats) {
    if (!seat.occupied) continue;
    const stu = studentById.get(seat.studentId);
    if (
      !stu ||
      !studentOccupiesGroupSeat(stu.status) ||
      stu.groupId !== seat.groupId ||
      stu.seatId !== seat.id
    ) {
      staleOccupiedSeats.push(seat.id);
      issues.push(`Place occupée orpheline ou désynchronisée : ${seat.id} -> ${seat.studentId}.`);
    }
  }

  for (const grp of groups) {
    const expected = countActiveStudentsInGroup(students, grp.id);
    if (grp.activeStudentCount !== expected) {
      countMismatches.push({
        groupId: grp.id,
        expected,
        actual: grp.activeStudentCount,
      });
      issues.push(
        `Compteur activeStudentCount du groupe ${grp.code} (${grp.activeStudentCount}) != effectif réel (${expected}).`
      );
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    duplicateSeats,
    missingSeatsForOccupyingStudents,
    staleOccupiedSeats,
    countMismatches,
  };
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
    if (s.status === 'reportee') {
      postponedSessions += 1;
      continue;
    }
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

/**
 * Retourne uniquement les élèves éligibles d'une séance qui n'ont pas encore de pointage effectif
 * (absents de `attendances` ou au statut `non_pointe`). Garantit que « Tous présents » n'écrase
 * jamais un présent, retard ou absent déjà saisi.
 */
export function selectUnmarkedStudentsForSession<
  T extends Pick<Student, 'id' | 'groupId' | 'status'>
>(
  students: ReadonlyArray<T>,
  attendances: ReadonlyArray<Pick<AttendanceRecord, 'sessionId' | 'studentId' | 'status'>>,
  session: Pick<CourseSession, 'id' | 'groupId' | 'status'>
): T[] {
  if (session.status === 'annulee' || session.status === 'reportee') {
    return [];
  }
  const markedStudentIds = new Set<string>();
  for (const att of attendances) {
    if (att.sessionId === session.id && att.status !== 'non_pointe') {
      markedStudentIds.add(att.studentId);
    }
  }
  return students.filter(
    (s) =>
      s.groupId === session.groupId &&
      studentOccupiesGroupSeat(s.status) &&
      !markedStudentIds.has(s.id)
  );
}

/**
 * Calcule la version attendue (`expectedVersion`) pour un prochain pointage ou une correction,
 * en tenant compte de la version serveur connue ET des opérations hors ligne non en conflit déjà
 * en attente pour le même `attendanceId`.
 */
export function computeNextExpectedAttendanceVersion(
  liveServerVersion: number | undefined,
  queuedNonConflictOpsCount: number
): number {
  const base =
    typeof liveServerVersion === 'number' && Number.isFinite(liveServerVersion) && liveServerVersion > 0
      ? Math.floor(liveServerVersion)
      : 0;
  const queued =
    Number.isFinite(queuedNonConflictOpsCount) && queuedNonConflictOpsCount > 0
      ? Math.floor(queuedNonConflictOpsCount)
      : 0;
  return base + queued;
}

export interface UnmarkedSessionAlert {
  group: Group;
  session: CourseSession | null;
  date: string;
  startTime: string;
  endTime: string;
  totalStudents: number;
  unmarkedCount: number;
  sessionExists: boolean;
}

/**
 * Identifie les séances prévues ou déplacées à une date donnée (ex. aujourd'hui Abidjan)
 * dont l'appel n'est pas encore complet, en excluant strictement les séances annulées ou reportées.
 */
export function findUnmarkedSessionsForDate(params: {
  date: string;
  groups: ReadonlyArray<Group>;
  groupScheduleHistory: GroupScheduleHistory[];
  sessions: CourseSession[];
  attendances: ReadonlyArray<AttendanceRecord>;
  students: ReadonlyArray<Pick<Student, 'id' | 'groupId' | 'status'>>;
}): UnmarkedSessionAlert[] {
  const { date, groups, groupScheduleHistory, sessions, attendances, students } = params;
  const dow = new Date(Date.parse(`${date}T12:00:00Z`)).getUTCDay();
  const alerts: UnmarkedSessionAlert[] = [];

  for (const group of groups) {
    if (group.isArchived) continue;
    const roster = students.filter(
      (s) =>
        s.groupId === group.id &&
        (s.status === 'inscrit' ||
          s.status === 'actif' ||
          s.status === 'suspendu' ||
          s.status === 'en_pause')
    );
    if (roster.length === 0) continue;

    const existing = resolveSessionForGroupDate(sessions, group.id, date) || null;
    if (existing) {
      if (existing.status === 'annulee' || existing.status === 'reportee') {
        continue;
      }
      const markedIds = new Set(
        attendances
          .filter((a) => a.sessionId === existing.id && a.status !== 'non_pointe')
          .map((a) => a.studentId)
      );
      const unmarkedCount = roster.filter((s) => !markedIds.has(s.id)).length;
      if (unmarkedCount > 0) {
        alerts.push({
          group,
          session: existing,
          date,
          startTime: existing.startTime,
          endTime: existing.endTime,
          totalStudents: roster.length,
          unmarkedCount,
          sessionExists: true,
        });
      }
      continue;
    }

    const sched = resolveScheduleForDate(group, groupScheduleHistory, date);
    if (sched.days.includes(dow)) {
      alerts.push({
        group,
        session: null,
        date,
        startTime: sched.startTime,
        endTime: sched.endTime,
        totalStudents: roster.length,
        unmarkedCount: roster.length,
        sessionExists: false,
      });
    }
  }

  return alerts.sort((a, b) => a.startTime.localeCompare(b.startTime) || a.group.code.localeCompare(b.group.code));
}

export interface RecentAbsenceItem {
  attendance: AttendanceRecord;
  student: Student;
  group?: Group;
}

/**
 * Retourne les absences récentes (justifiées ou non) sur une fenêtre inclusive [minDate..currentDate],
 * en excluant les séances annulées ou reportées.
 */
export function findRecentAbsences(params: {
  minDate: string;
  currentDate: string;
  attendances: ReadonlyArray<AttendanceRecord>;
  sessions: ReadonlyArray<CourseSession>;
  students: ReadonlyArray<Student>;
  groups: ReadonlyArray<Group>;
}): RecentAbsenceItem[] {
  const { minDate, currentDate, attendances, sessions, students, groups } = params;
  const studentMap = new Map(students.map((s) => [s.id, s]));
  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const sessionMap = new Map(sessions.map((s) => [s.id, s]));

  const items: RecentAbsenceItem[] = [];
  for (const att of attendances) {
    if (att.date < minDate || att.date > currentDate) continue;
    if (att.status !== 'absent_non_justifie' && att.status !== 'absent_justifie') continue;
    const sess = sessionMap.get(att.sessionId);
    if (sess && (sess.status === 'annulee' || sess.status === 'reportee')) continue;
    const stu = studentMap.get(att.studentId);
    if (!stu || stu.status === 'archive' || stu.status === 'parti') continue;
    items.push({
      attendance: att,
      student: stu,
      group: groupMap.get(att.groupId),
    });
  }

  return items.sort(
    (a, b) =>
      b.attendance.date.localeCompare(a.attendance.date) ||
      (a.attendance.status === 'absent_non_justifie' ? -1 : 1)
  );
}

export interface ScheduledCoursePreview {
  date: string;
  group: Group;
  startTime: string;
  endTime: string;
  room?: string;
  status: SessionStatus;
}

/**
 * Liste les prochains cours (y compris aujourd'hui) sur [startDate..endDate], hors séances annulées/reportées.
 */
export function findUpcomingGroupCourses(params: {
  startDate: string;
  endDate: string;
  groups: ReadonlyArray<Group>;
  groupScheduleHistory: GroupScheduleHistory[];
  sessions: ReadonlyArray<CourseSession>;
}): ScheduledCoursePreview[] {
  const { startDate, endDate, groups, groupScheduleHistory, sessions } = params;
  if (startDate > endDate) return [];

  const previews: ScheduledCoursePreview[] = [];
  const activeGroups = groups.filter((g) => !g.isArchived);
  let cursor = startDate;
  let guard = 0;

  while (cursor <= endDate && guard < 31) {
    const dow = new Date(Date.parse(`${cursor}T12:00:00Z`)).getUTCDay();
    for (const g of activeGroups) {
      const existing = resolveSessionForGroupDate([...sessions], g.id, cursor);
      if (existing) {
        if (existing.status === 'annulee' || existing.status === 'reportee') continue;
        previews.push({
          date: cursor,
          group: g,
          startTime: existing.startTime,
          endTime: existing.endTime,
          room: existing.room || g.room,
          status: existing.status,
        });
        continue;
      }
      const sched = resolveScheduleForDate(g, groupScheduleHistory, cursor);
      if (sched.days.includes(dow)) {
        previews.push({
          date: cursor,
          group: g,
          startTime: sched.startTime,
          endTime: sched.endTime,
          room: g.room,
          status: 'prevue',
        });
      }
    }
    cursor = addDaysToIsoDate(cursor, 1);
    guard += 1;
  }

  return previews.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.startTime.localeCompare(b.startTime) ||
      a.group.code.localeCompare(b.group.code)
  );
}

export interface ConsecutiveAbsenceAlert {
  studentId: string;
  groupId: string;
  consecutiveCount: number;
  latestAbsenceDate: string;
  dates: string[];
}

/**
 * Détecte les élèves cumulant au moins `minConsecutive` absences non justifiées consécutives
 * sur les séances actives (annulées et reportées strictement exclues), triées de la plus récente à la plus ancienne.
 */
export function findConsecutiveUnjustifiedAbsences(
  students: ReadonlyArray<Pick<Student, 'id' | 'groupId' | 'status' | 'firstName' | 'lastName'>>,
  sessions: ReadonlyArray<Pick<CourseSession, 'id' | 'date' | 'startTime' | 'status'>>,
  attendances: ReadonlyArray<Pick<AttendanceRecord, 'sessionId' | 'studentId' | 'status'>>,
  options?: {
    groupId?: string;
    minConsecutive?: number;
    upToDate?: string;
  }
): ConsecutiveAbsenceAlert[] {
  const minConsecutive = Math.max(1, Math.floor(options?.minConsecutive ?? 2));
  const upToDate = options?.upToDate;
  const targetGroupId = options?.groupId;

  const activeSessionById = new Map<
    string,
    Pick<CourseSession, 'id' | 'date' | 'startTime' | 'status'>
  >();
  for (const s of sessions) {
    if (s.status === 'annulee' || s.status === 'reportee') continue;
    if (upToDate && s.date > upToDate) continue;
    activeSessionById.set(s.id, s);
  }

  if (activeSessionById.size === 0) return [];

  const recordsByStudentId = new Map<
    string,
    Array<{ date: string; startTime: string; sessionId: string; status: AttendanceStatus }>
  >();

  for (const a of attendances) {
    if (a.status === 'non_pointe') continue;
    const sess = activeSessionById.get(a.sessionId);
    if (!sess) continue;
    let bucket = recordsByStudentId.get(a.studentId);
    if (!bucket) {
      bucket = [];
      recordsByStudentId.set(a.studentId, bucket);
    }
    bucket.push({
      date: sess.date,
      startTime: sess.startTime,
      sessionId: sess.id,
      status: a.status,
    });
  }

  const alerts: Array<ConsecutiveAbsenceAlert & { sortName: string }> = [];

  for (const stu of students) {
    if (!studentOccupiesGroupSeat(stu.status)) continue;
    if (targetGroupId && stu.groupId !== targetGroupId) continue;

    const bucket = recordsByStudentId.get(stu.id);
    if (!bucket || bucket.length < minConsecutive) continue;

    bucket.sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.startTime.localeCompare(a.startTime) ||
        b.sessionId.localeCompare(a.sessionId)
    );

    const streakDates: string[] = [];
    for (const entry of bucket) {
      if (entry.status === 'absent_non_justifie') {
        streakDates.push(entry.date);
      } else {
        break;
      }
    }

    if (streakDates.length >= minConsecutive) {
      alerts.push({
        studentId: stu.id,
        groupId: stu.groupId,
        consecutiveCount: streakDates.length,
        latestAbsenceDate: streakDates[0],
        dates: streakDates,
        sortName: `${stu.lastName} ${stu.firstName}`,
      });
    }
  }

  return alerts
    .sort(
      (a, b) =>
        b.consecutiveCount - a.consecutiveCount ||
        b.latestAbsenceDate.localeCompare(a.latestAbsenceDate) ||
        a.sortName.localeCompare(b.sortName, 'fr')
    )
    .map(({ sortName: _ignored, ...rest }) => rest);
}


