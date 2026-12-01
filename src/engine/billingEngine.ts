import type { AcademicLevel, Invoice, RateHistory, Student, TuitionRate } from '../types/domain';
import { addDaysToIsoDate, addMonthsWithAnchor, diffDaysIso, parseIsoDate } from './abidjanDate';

export const INITIAL_TUITION_RATES: Record<AcademicLevel, number> = {
  CP1: 5000,
  CP2: 5000,
  CE1: 5000,
  CE2: 5000,
  CM1: 5000,
  CM2: 5000,
  '6e': 10000,
  '5e': 10000,
  '4e': 10000,
};

export interface CycleDraft {
  cycleIndex: number;
  cycleStartDate: string;
  cycleEndDate: string;
  generatedDate: string;
  anchorDay: number;
  amountDue: number;
  levelAtGeneration: AcademicLevel;
}

/**
 * Résout le tarif mensuel applicable à un niveau donné à une date précise sans modifier les cycles antérieurs.
 */
export function resolveRateForDate(
  level: AcademicLevel,
  targetDate: string,
  currentRates: TuitionRate[],
  rateHistory: RateHistory[]
): number {
  const applicableHistory = rateHistory
    .filter((h) => h.level === level && h.effectiveFromDate <= targetDate)
    .sort((a, b) => b.effectiveFromDate.localeCompare(a.effectiveFromDate));

  if (applicableHistory.length > 0) {
    return applicableHistory[0].newAmount;
  }

  const rateObj = currentRates.find((r) => r.level === level);
  if (rateObj && rateObj.effectiveFromDate <= targetDate) {
    return rateObj.monthlyAmount;
  }

  return INITIAL_TUITION_RATES[level];
}

/**
 * Calcule les cycles individuels à générer jusqu'à `currentAbidjanDate`.
 * - Ancrage sur `student.courseStartDate` (distinct de `enrollmentDate`).
 * - Arrêt strict à `student.effectiveDepartureDate` : aucune échéance générée après le départ, aucun prorata.
 */
export function computeMissingCyclesForStudent(
  student: Student,
  existingInvoices: Invoice[],
  currentRates: TuitionRate[],
  rateHistory: RateHistory[],
  currentAbidjanDate: string
): CycleDraft[] {
  if (student.status === 'preinscrit') {
    return [];
  }
  if (!student.courseStartDate) {
    return [];
  }

  const { year: startYear, month: startMonth, day: anchorDay } = parseIsoDate(student.courseStartDate);
  const existingStarts = new Set(
    existingInvoices
      .filter((inv) => inv.studentId === student.id && inv.status !== 'annulee')
      .map((inv) => inv.cycleStartDate)
  );

  // Date limite de génération : si l'élève est parti (ou a une date effective de départ), bloquer toute génération après cette date
  const departureLimit =
    student.effectiveDepartureDate && student.effectiveDepartureDate.length === 10
      ? student.effectiveDepartureDate
      : null;

  // Si l'élève est archivé sans date de départ explicite, ne plus générer de nouveaux cycles automatiquement
  if (student.status === 'archive' && !departureLimit) {
    return [];
  }
  if (student.status === 'en_pause') {
    return [];
  }

  const drafts: CycleDraft[] = [];
  let cycleIndex = 0;

  while (cycleIndex < 120) {
    const cycleStartDate = addMonthsWithAnchor(startYear, startMonth, anchorDay, cycleIndex);
    const cycleEndDate = addMonthsWithAnchor(startYear, startMonth, anchorDay, cycleIndex + 1);

    if (cycleStartDate > currentAbidjanDate) {
      break;
    }

    // Règle impérative §11.5 : aucune nouvelle échéance après la date effective de départ, aucun prorata
    if (departureLimit && cycleStartDate > departureLimit) {
      break;
    }

    if (!existingStarts.has(cycleStartDate)) {
      const amountDue = resolveRateForDate(student.level, cycleStartDate, currentRates, rateHistory);
      drafts.push({
        cycleIndex,
        cycleStartDate,
        cycleEndDate,
        generatedDate: cycleStartDate,
        anchorDay,
        amountDue,
        levelAtGeneration: student.level,
      });
    }

    cycleIndex += 1;
  }

  return drafts;
}

export interface InvoiceDelinquencyState {
  isPaid: boolean;
  isLate: boolean;
  isSuspensionTrigger: boolean;
  lateSinceDate: string;
  suspensionSinceDate: string;
  daysSinceGeneration: number;
}

/**
 * Règle confirmée : bascule à 00h00 Africa/Abidjan le jour J+lateDays (5j) et J+suspensionDays (15j)
 * calculés depuis la date de génération de l'échéance.
 * Un paiement partiel ne remet jamais les délais à zéro.
 */
export function evaluateInvoiceDelinquency(
  invoice: Invoice,
  currentAbidjanDate: string,
  lateDays: number = 5,
  suspensionDays: number = 15
): InvoiceDelinquencyState {
  const lateSinceDate = addDaysToIsoDate(invoice.generatedDate, lateDays);
  const suspensionSinceDate = addDaysToIsoDate(invoice.generatedDate, suspensionDays);
  const daysSinceGeneration = diffDaysIso(invoice.generatedDate, currentAbidjanDate);

  if (invoice.status === 'annulee' || invoice.remainingAmount <= 0 || invoice.status === 'payee') {
    return {
      isPaid: true,
      isLate: false,
      isSuspensionTrigger: false,
      lateSinceDate,
      suspensionSinceDate,
      daysSinceGeneration,
    };
  }

  return {
    isPaid: false,
    isLate: currentAbidjanDate >= lateSinceDate,
    isSuspensionTrigger: currentAbidjanDate >= suspensionSinceDate,
    lateSinceDate,
    suspensionSinceDate,
    daysSinceGeneration,
  };
}

export interface StudentDebtStanding {
  totalBalanceDue: number;
  unpaidInvoices: Invoice[];
  lateInvoices: Invoice[];
  suspensionTriggerInvoices: Invoice[];
  isLate: boolean;
  shouldBeSuspended: boolean;
}

/**
 * Règle §11.7 : Si plusieurs échéances justifient la suspension, toutes doivent être identifiées.
 * La suspension n'est levée que lorsque TOUTES les échéances déclenchant la suspension sont soldées.
 */
export function evaluateStudentDebtStanding(
  studentInvoices: Invoice[],
  currentAbidjanDate: string,
  lateDays: number = 5,
  suspensionDays: number = 15
): StudentDebtStanding {
  const unpaidInvoices = studentInvoices
    .filter((inv) => inv.status !== 'annulee' && inv.remainingAmount > 0)
    .sort((a, b) => a.generatedDate.localeCompare(b.generatedDate));

  const lateInvoices: Invoice[] = [];
  const suspensionTriggerInvoices: Invoice[] = [];
  let totalBalanceDue = 0;

  for (const inv of unpaidInvoices) {
    totalBalanceDue += inv.remainingAmount;
    const state = evaluateInvoiceDelinquency(inv, currentAbidjanDate, lateDays, suspensionDays);
    if (state.isLate) {
      lateInvoices.push(inv);
    }
    if (state.isSuspensionTrigger) {
      suspensionTriggerInvoices.push(inv);
    }
  }

  return {
    totalBalanceDue,
    unpaidInvoices,
    lateInvoices,
    suspensionTriggerInvoices,
    isLate: lateInvoices.length > 0,
    shouldBeSuspended: suspensionTriggerInvoices.length > 0,
  };
}
