import type { AcademicLevel, Student } from '../types/domain';
import { diffDaysIso } from './abidjanDate';
import {
  isInvoiceApproachingDue,
  type StudentDebtStanding,
} from './billingEngine';

export type StudentScopeFilter =
  | 'tous'
  | 'actifs'
  | 'impayes'
  | 'a_venir'
  | 'a_signaler'
  | 'archives';

export type StudentFinancialFilter =
  | 'ALL'
  | 'impaye'
  | 'echeance_proche'
  | 'a_jour';

export type StudentFinancialBadge =
  | 'a_jour'
  | 'echeance_proche'
  | 'impaye';

export interface StudentFinancialOverview {
  badge: StudentFinancialBadge;
  badgeLabel: string;
  totalBalanceDue: number;
  hasUnpaidBalance: boolean;
  hasOverdue: boolean;
  hasApproaching: boolean;
  /** Nombre de jours restants jusqu'à la prochaine échéance proche (si applicable) */
  daysToNextDue: number | null;
}

export interface StudentScopeCounts {
  tous: number;
  actifs: number;
  impayes: number;
  a_venir: number;
  a_signaler: number;
  archives: number;
}

export function isStudentArchivedOrLeft(student: Pick<Student, 'status'>): boolean {
  return student.status === 'archive' || student.status === 'parti';
}

export function isStudentUpcoming(
  student: Pick<Student, 'status' | 'courseStartDate'>,
  today: string
): boolean {
  if (isStudentArchivedOrLeft(student)) return false;
  if (student.status === 'preinscrit') return true;
  return Boolean(student.courseStartDate) && student.courseStartDate > today;
}

export function isStudentActiveEnrolled(
  student: Pick<Student, 'status' | 'courseStartDate'>,
  today: string
): boolean {
  if (isStudentArchivedOrLeft(student)) return false;
  if (isStudentUpcoming(student, today)) return false;
  return true;
}

/**
 * Classifie la situation financière d'un élève sans jamais confondre :
 * - une échéance proche (à venir / à signaler J-7)
 * - un impayé réel en retard (échéance échue au-delà de lateDays)
 * - un élève à jour (solde dû = 0)
 */
export function classifyStudentFinancialOverview(
  standing: StudentDebtStanding | undefined,
  today: string
): StudentFinancialOverview {
  if (!standing || standing.totalBalanceDue <= 0) {
    return {
      badge: 'a_jour',
      badgeLabel: 'À jour',
      totalBalanceDue: 0,
      hasUnpaidBalance: false,
      hasOverdue: false,
      hasApproaching: false,
      daysToNextDue: null,
    };
  }

  const hasOverdue = standing.lateInvoices.length > 0 || standing.shouldBeSuspended;
  const approachingInvoices = standing.unpaidInvoices.filter((inv) =>
    isInvoiceApproachingDue(inv, today)
  );
  const hasApproaching = approachingInvoices.length > 0;

  let daysToNextDue: number | null = null;
  if (hasApproaching) {
    const diffs = approachingInvoices
      .map((inv) => diffDaysIso(today, inv.cycleStartDate || inv.generatedDate))
      .filter((d) => Number.isFinite(d) && d >= 0);
    if (diffs.length > 0) {
      daysToNextDue = Math.min(...diffs);
    }
  }

  if (hasOverdue) {
    return {
      badge: 'impaye',
      badgeLabel: 'Impayé',
      totalBalanceDue: standing.totalBalanceDue,
      hasUnpaidBalance: true,
      hasOverdue: true,
      hasApproaching,
      daysToNextDue,
    };
  }

  if (hasApproaching) {
    return {
      badge: 'echeance_proche',
      badgeLabel: 'Échéance proche',
      totalBalanceDue: standing.totalBalanceDue,
      hasUnpaidBalance: true,
      hasOverdue: false,
      hasApproaching: true,
      daysToNextDue,
    };
  }

  // Solde dû non encore en retard (ex. facture tout juste émise) : ne pas l'étiqueter en retard abusivement
  return {
    badge: 'impaye',
    badgeLabel: 'À régler',
    totalBalanceDue: standing.totalBalanceDue,
    hasUnpaidBalance: true,
    hasOverdue: false,
    hasApproaching: false,
    daysToNextDue: null,
  };
}

export function computeStudentScopeCounts(
  students: ReadonlyArray<Student>,
  standingByStudentId: ReadonlyMap<string, StudentDebtStanding>,
  today: string
): StudentScopeCounts {
  const counts: StudentScopeCounts = {
    tous: students.length,
    actifs: 0,
    impayes: 0,
    a_venir: 0,
    a_signaler: 0,
    archives: 0,
  };

  for (const s of students) {
    if (isStudentArchivedOrLeft(s)) {
      counts.archives += 1;
    } else if (isStudentUpcoming(s, today)) {
      counts.a_venir += 1;
    } else {
      counts.actifs += 1;
    }

    const overview = classifyStudentFinancialOverview(standingByStudentId.get(s.id), today);
    if (overview.hasUnpaidBalance) {
      counts.impayes += 1;
    }
    if (overview.badge === 'echeance_proche') {
      counts.a_signaler += 1;
    }
  }

  return counts;
}

export function filterStudentsList(params: {
  students: ReadonlyArray<Student>;
  standingByStudentId: ReadonlyMap<string, StudentDebtStanding>;
  today: string;
  scope: StudentScopeFilter;
  search: string;
  level: AcademicLevel | 'ALL';
  groupId: string;
  financialFilter: StudentFinancialFilter;
}): Student[] {
  const {
    students,
    standingByStudentId,
    today,
    scope,
    search,
    level,
    groupId,
    financialFilter,
  } = params;

  const q = search.trim().toLowerCase();

  return students
    .filter((s) => {
      const overview = classifyStudentFinancialOverview(standingByStudentId.get(s.id), today);

      // 1. Filtre principal cumulable (un élève peut être actif ET impayé)
      if (scope === 'actifs' && !isStudentActiveEnrolled(s, today)) return false;
      if (scope === 'archives' && !isStudentArchivedOrLeft(s)) return false;
      if (scope === 'a_venir' && !isStudentUpcoming(s, today)) return false;
      if (scope === 'impayes' && !overview.hasUnpaidBalance) return false;
      if (scope === 'a_signaler' && overview.badge !== 'echeance_proche') return false;

      // 2. Filtres secondaires cumulables
      if (level !== 'ALL' && s.level !== level) return false;
      if (groupId !== 'ALL' && s.groupId !== groupId) return false;
      if (financialFilter !== 'ALL' && overview.badge !== financialFilter) return false;

      // 3. Recherche multi-champs
      if (!q) return true;
      const fullLastFirst = `${s.lastName} ${s.firstName}`.toLowerCase();
      const fullFirstLast = `${s.firstName} ${s.lastName}`.toLowerCase();
      return (
        fullLastFirst.includes(q) ||
        fullFirstLast.includes(q) ||
        s.matricule.toLowerCase().includes(q) ||
        s.guardianPhone.toLowerCase().includes(q) ||
        (s.phone || '').toLowerCase().includes(q) ||
        (s.neighborhood || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) =>
      a.lastName.localeCompare(b.lastName, 'fr') ||
      a.firstName.localeCompare(b.firstName, 'fr')
    );
}
