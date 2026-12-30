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
  | 'partielle'
  | 'a_regler'
  | 'echeance_proche'
  | 'a_jour';

export type StudentFinancialBadge =
  | 'a_jour'
  | 'echeance_proche'
  | 'a_regler'
  | 'partielle'
  | 'impaye';

export interface StudentFinancialOverview {
  badge: StudentFinancialBadge;
  badgeLabel: string;
  totalBalanceDue: number;
  /** Somme restante sur les factures réellement en retard (lateInvoices) */
  overdueAmount: number;
  /** Somme restante sur les factures émises non encore en retard */
  dueNotOverdueAmount: number;
  hasUnpaidBalance: boolean;
  hasOverdue: boolean;
  hasPartial: boolean;
  hasApproaching: boolean;
  /** Nombre de jours restants jusqu'à la prochaine échéance proche (basé sur cycleEndDate) */
  daysToNextDue: number | null;
}

export interface StudentScopeCounts {
  tous: number;
  actifs: number;
  impayes: number;
  en_retard: number;
  partielles: number;
  a_regler: number;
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
 * - une facture partiellement payée (`partielle`, avec mention de retard si applicable)
 * - une facture intégralement impayée et en retard (`impaye` → « En retard »)
 * - une échéance proche non dépassée (`echeance_proche`)
 * - une facture émise non dépassée (`a_regler` → « À régler »)
 * - un élève à jour (`a_jour`, solde dû = 0)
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
      overdueAmount: 0,
      dueNotOverdueAmount: 0,
      hasUnpaidBalance: false,
      hasOverdue: false,
      hasPartial: false,
      hasApproaching: false,
      daysToNextDue: null,
    };
  }

  const overdueAmount = standing.lateInvoices.reduce(
    (sum, inv) => sum + inv.remainingAmount,
    0
  );
  const dueNotOverdueAmount = Math.max(0, standing.totalBalanceDue - overdueAmount);
  const hasOverdue = standing.lateInvoices.length > 0 || standing.shouldBeSuspended;
  const hasPartial = standing.unpaidInvoices.some(
    (inv) =>
      inv.status === 'partielle' ||
      (inv.amountPaid > 0 && inv.remainingAmount > 0)
  );
  const approachingInvoices = standing.unpaidInvoices.filter((inv) =>
    isInvoiceApproachingDue(inv, today)
  );
  const hasApproaching = approachingInvoices.length > 0;

  let daysToNextDue: number | null = null;
  if (hasApproaching) {
    const diffs = approachingInvoices
      .map((inv) => diffDaysIso(today, inv.cycleEndDate || inv.generatedDate))
      .filter((d) => Number.isFinite(d) && d >= 0);
    if (diffs.length > 0) {
      daysToNextDue = Math.min(...diffs);
    }
  }

  if (hasPartial) {
    return {
      badge: 'partielle',
      badgeLabel: hasOverdue ? 'Partielle · Retard' : 'Partielle',
      totalBalanceDue: standing.totalBalanceDue,
      overdueAmount,
      dueNotOverdueAmount,
      hasUnpaidBalance: true,
      hasOverdue,
      hasPartial: true,
      hasApproaching,
      daysToNextDue,
    };
  }

  if (hasOverdue) {
    return {
      badge: 'impaye',
      badgeLabel: 'En retard',
      totalBalanceDue: standing.totalBalanceDue,
      overdueAmount,
      dueNotOverdueAmount,
      hasUnpaidBalance: true,
      hasOverdue: true,
      hasPartial: false,
      hasApproaching,
      daysToNextDue,
    };
  }

  if (hasApproaching) {
    return {
      badge: 'echeance_proche',
      badgeLabel: 'Échéance proche',
      totalBalanceDue: standing.totalBalanceDue,
      overdueAmount,
      dueNotOverdueAmount,
      hasUnpaidBalance: true,
      hasOverdue: false,
      hasPartial: false,
      hasApproaching: true,
      daysToNextDue,
    };
  }

  // Solde dû non encore en retard (facture émise, échéance non dépassée)
  return {
    badge: 'a_regler',
    badgeLabel: 'À régler',
    totalBalanceDue: standing.totalBalanceDue,
    overdueAmount,
    dueNotOverdueAmount,
    hasUnpaidBalance: true,
    hasOverdue: false,
    hasPartial: false,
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
    en_retard: 0,
    partielles: 0,
    a_regler: 0,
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
    if (overview.hasOverdue) {
      counts.en_retard += 1;
    }
    if (overview.hasPartial) {
      counts.partielles += 1;
    }
    if (overview.hasUnpaidBalance && !overview.hasOverdue) {
      counts.a_regler += 1;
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
