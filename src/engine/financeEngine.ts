import type {
  AcademicLevel,
  CashClosing,
  Expense,
  Invoice,
  OtherRevenue,
  Payment,
  PaymentAllocation,
  PaymentMethod,
  PaymentPromise,
  PaymentPromiseStatus,
  RateHistory,
  Refund,
  Student,
  StudentCredit,
  StudentDiscount,
  TuitionRate,
} from '../types/domain';
import { addMonthsWithAnchor, parseIsoDate } from './abidjanDate';
import {
  computeDiscountedTuitionAmount,
  getCycleTriggerDate,
  normalizePreBillingLeadDays,
  resolveActiveDiscountForDate,
  resolveRateForDate,
} from './billingEngine';

export interface AllocationSelection {
  invoiceId: string;
  amount: number;
}

export interface PaymentPlanInput {
  studentId: string;
  studentInvoices: Invoice[];
  availableCredits: StudentCredit[];
  cashReceived: number;
  creditToUse: number;
  allocations: AllocationSelection[];
}

export interface ComputedPaymentPlan {
  paymentType: 'initial' | 'complementaire';
  primaryInvoiceId: string;
  cashReceived: number;
  creditApplied: number;
  totalSettled: number;
  overpaymentCreditGenerated: number;
  normalizedAllocations: Array<{
    invoiceId: string;
    amountAllocated: number;
    previousPaid: number;
    newPaid: number;
    newRemaining: number;
    newStatus: 'partielle' | 'payee';
  }>;
  creditDeductions: Array<{
    creditId: string;
    deducted: number;
    newRemaining: number;
    newStatus: 'disponible' | 'epuise';
  }>;
}

/**
 * Valide et calcule un plan d'encaissement (complet, partiel, complémentaire ou multi-échéances).
 * Garantit qu'aucun montant n'est affecté deux fois et que le trop-perçu devient un crédit disponible.
 */
export function buildValidatedPaymentPlan(input: PaymentPlanInput): ComputedPaymentPlan {
  const { studentId, studentInvoices, availableCredits, cashReceived, creditToUse, allocations } = input;

  if (!Number.isFinite(cashReceived) || cashReceived < 0) {
    throw new Error('Le montant encaissé doit être positif ou nul.');
  }
  if (!Number.isFinite(creditToUse) || creditToUse < 0) {
    throw new Error('Le crédit utilisé doit être positif ou nul.');
  }
  if (cashReceived + creditToUse <= 0) {
    throw new Error('Le montant total du règlement (versement + crédit) doit être supérieur à 0 FCFA.');
  }

  const totalCreditAvailable = availableCredits
    .filter((c) => c.studentId === studentId && c.status === 'disponible' && c.remainingAmount > 0)
    .reduce((acc, c) => acc + c.remainingAmount, 0);

  if (creditToUse > totalCreditAvailable) {
    throw new Error(
      `Crédit insuffisant : demandé ${creditToUse} FCFA, disponible ${totalCreditAvailable} FCFA.`
    );
  }

  const seenInvoiceIds = new Set<string>();
  const invoiceMap = new Map(
    studentInvoices
      .filter((inv) => inv.studentId === studentId && inv.status !== 'annulee')
      .map((inv) => [inv.id, inv])
  );

  let totalAllocated = 0;
  const normalizedAllocations: ComputedPaymentPlan['normalizedAllocations'] = [];

  for (const sel of allocations) {
    if (sel.amount <= 0) continue;
    if (seenInvoiceIds.has(sel.invoiceId)) {
      throw new Error('Une même échéance ne peut pas être affectée deux fois dans la même opération.');
    }
    seenInvoiceIds.add(sel.invoiceId);

    const inv = invoiceMap.get(sel.invoiceId);
    if (!inv) {
      throw new Error(`Échéance introuvable ou n'appartenant pas à cet élève : ${sel.invoiceId}`);
    }
    if (inv.remainingAmount <= 0 || inv.status === 'payee') {
      throw new Error(`L'échéance ${inv.invoiceNumber} est déjà intégralement payée.`);
    }
    if (sel.amount > inv.remainingAmount) {
      throw new Error(
        `Le montant affecté (${sel.amount} FCFA) dépasse le solde restant (${inv.remainingAmount} FCFA) de ${inv.invoiceNumber}.`
      );
    }

    totalAllocated += sel.amount;
    const newPaid = inv.amountPaid + sel.amount;
    const newRemaining = inv.amountDue - newPaid;
    normalizedAllocations.push({
      invoiceId: inv.id,
      amountAllocated: sel.amount,
      previousPaid: inv.amountPaid,
      newPaid,
      newRemaining,
      newStatus: newRemaining === 0 ? 'payee' : 'partielle',
    });
  }

  const totalFunds = cashReceived + creditToUse;
  if (totalAllocated > totalFunds) {
    throw new Error(
      `Le total affecté aux échéances (${totalAllocated} FCFA) dépasse le montant disponible (${totalFunds} FCFA).`
    );
  }

  if (creditToUse > totalAllocated) {
    throw new Error(
      'Le crédit élève utilisé ne peut pas excéder le montant affecté aux échéances.'
    );
  }

  const surplusFromCash = Math.max(0, totalFunds - totalAllocated);
  if (normalizedAllocations.length === 0 && cashReceived === 0) {
    throw new Error('Sélectionnez au moins une échéance ou saisissez un encaissement réel.');
  }

  // Trier les affectations validées de la plus ancienne à la plus récente échéance pour un reçu déterministe
  normalizedAllocations.sort((a, b) => {
    const invA = invoiceMap.get(a.invoiceId);
    const invB = invoiceMap.get(b.invoiceId);
    const cmp = (invA?.cycleStartDate || '').localeCompare(invB?.cycleStartDate || '');
    return cmp !== 0 ? cmp : a.invoiceId.localeCompare(b.invoiceId);
  });

  // Déterminer s'il s'agit d'un paiement initial ou d'un versement complémentaire sur une échéance déjà partiellement réglée
  const primaryAlloc = normalizedAllocations[0];
  const isComplementary = normalizedAllocations.some((a) => a.previousPaid > 0);
  const primaryInvoiceId = primaryAlloc ? primaryAlloc.invoiceId : '';

  // Ventilation FIFO des crédits disponibles utilisés
  let remainingCreditToDeduct = creditToUse;
  const creditDeductions: ComputedPaymentPlan['creditDeductions'] = [];
  const sortedCredits = availableCredits
    .filter((c) => c.studentId === studentId && c.status === 'disponible' && c.remainingAmount > 0);

  for (const credit of sortedCredits) {
    if (remainingCreditToDeduct <= 0) break;
    const take = Math.min(credit.remainingAmount, remainingCreditToDeduct);
    const newRem = credit.remainingAmount - take;
    creditDeductions.push({
      creditId: credit.id,
      deducted: take,
      newRemaining: newRem,
      newStatus: newRem === 0 ? 'epuise' : 'disponible',
    });
    remainingCreditToDeduct -= take;
  }

  return {
    paymentType: isComplementary ? 'complementaire' : 'initial',
    primaryInvoiceId,
    cashReceived,
    creditApplied: creditToUse,
    totalSettled: totalAllocated > 0 ? totalAllocated : cashReceived,
    overpaymentCreditGenerated: surplusFromCash,
    normalizedAllocations,
    creditDeductions,
  };
}

export interface FamilyGroupedEntryInput {
  studentId: string;
  cashReceived: number;
  creditToUse: number;
  allocations: AllocationSelection[];
}

/**
 * Pré-valide l'ensemble des entrées d'un encaissement groupé fratrie avant toute transaction Firestore
 * afin d'empêcher qu'un échec sur le 2e enfant ne laisse le 1er déjà encaissé.
 */
export function validateFamilyGroupedEntries(params: {
  entries: FamilyGroupedEntryInput[];
  invoices: Invoice[];
  studentCredits: StudentCredit[];
}): ComputedPaymentPlan[] {
  const { entries, invoices, studentCredits } = params;
  if (entries.length === 0) {
    throw new Error('Sélectionnez au moins un élève de la fratrie à encaisser.');
  }

  const seenStudentIds = new Set<string>();
  const plans: ComputedPaymentPlan[] = [];

  for (const entry of entries) {
    if (seenStudentIds.has(entry.studentId)) {
      throw new Error('Un même élève ne peut pas apparaître deux fois dans un encaissement fratrie.');
    }
    seenStudentIds.add(entry.studentId);

    const plan = buildValidatedPaymentPlan({
      studentId: entry.studentId,
      studentInvoices: invoices.filter((i) => i.studentId === entry.studentId),
      availableCredits: studentCredits.filter((c) => c.studentId === entry.studentId),
      cashReceived: entry.cashReceived,
      creditToUse: entry.creditToUse,
      allocations: entry.allocations,
    });
    plans.push(plan);
  }

  return plans;
}

export function getMaxRefundableAmount(payment: Payment, existingRefunds: Refund[]): number {
  if (payment.status !== 'valide') return 0;
  const alreadyRefunded = existingRefunds
    .filter((r) => r.paymentId === payment.id)
    .reduce((acc, r) => acc + r.amount, 0);
  return Math.max(0, payment.amountCashReceived - Math.max(payment.refundedAmount, alreadyRefunded));
}

export interface CashReconciliationSummary {
  openingCashBalance: number;
  cashInflows: number;
  cashOutflows: number;
  theoreticalCashBalance: number;
  waveTotal: number;
  orangeTotal: number;
  mtnTotal: number;
  moovTotal: number;
  transferTotal: number;
  checkTotal: number;
  electronicTotal: number;
}

export function computeCashReconciliationSummary(params: {
  openingCashBalance: number;
  payments: Payment[];
  refunds: Refund[];
  expenses: Expense[];
  otherRevenues: OtherRevenue[];
  dateStart: string;
  dateEnd: string;
}): CashReconciliationSummary {
  const { openingCashBalance, payments, refunds, expenses, otherRevenues, dateStart, dateEnd } = params;
  const inRange = (d: string) => d >= dateStart && d <= dateEnd;

  const byMethodIn: Record<PaymentMethod, number> = {
    especes: 0,
    wave: 0,
    orange_money: 0,
    mtn_momo: 0,
    moov_money: 0,
    virement: 0,
    cheque: 0,
  };

  for (const p of payments) {
    if (p.status === 'valide' && inRange(p.paymentDate)) {
      byMethodIn[p.method] += p.amountCashReceived;
    }
  }
  for (const rev of otherRevenues) {
    if (rev.status === 'validee' && inRange(rev.revenueDate)) {
      byMethodIn[rev.method] += rev.amount;
    }
  }

  let cashOutflows = 0;
  for (const exp of expenses) {
    if (exp.status === 'validee' && exp.method === 'especes' && inRange(exp.expenseDate)) {
      cashOutflows += exp.amount;
    }
  }
  for (const ref of refunds) {
    if (ref.method === 'especes' && inRange(ref.refundDate)) {
      cashOutflows += ref.amount;
    }
  }

  const cashInflows = byMethodIn.especes;
  const theoreticalCashBalance = openingCashBalance + cashInflows - cashOutflows;
  const electronicTotal =
    byMethodIn.wave +
    byMethodIn.orange_money +
    byMethodIn.mtn_momo +
    byMethodIn.moov_money +
    byMethodIn.virement +
    byMethodIn.cheque;

  return {
    openingCashBalance,
    cashInflows,
    cashOutflows,
    theoreticalCashBalance,
    waveTotal: byMethodIn.wave,
    orangeTotal: byMethodIn.orange_money,
    mtnTotal: byMethodIn.mtn_momo,
    moovTotal: byMethodIn.moov_money,
    transferTotal: byMethodIn.virement,
    checkTotal: byMethodIn.cheque,
    electronicTotal,
  };
}

export interface FinancialReportSummary {
  totalBilled: number;
  initialCashIn: number;
  complementaryCashIn: number;
  grossTuitionCashIn: number;
  totalRefunds: number;
  netTuitionCashIn: number;
  totalOtherRevenues: number;
  totalExpenses: number;
  operatingResult: number;
  totalOutstandingReceivables: number;
  cashInByMethod: Record<PaymentMethod, number>;
}

/**
 * Agrégateur financier strict : distingue facturé, encaissé initial, encaissé complémentaire,
 * remboursements, net encaissé, autres recettes, dépenses et résultat d'exploitation.
 */
export function computeFinancialReport(params: {
  invoices: Invoice[];
  payments: Payment[];
  refunds: Refund[];
  expenses: Expense[];
  otherRevenues: OtherRevenue[];
  dateStart: string;
  dateEnd: string;
}): FinancialReportSummary {
  const { invoices, payments, refunds, expenses, otherRevenues, dateStart, dateEnd } = params;
  const inRange = (d: string) => d >= dateStart && d <= dateEnd;

  const totalBilled = invoices
    .filter((inv) => inv.status !== 'annulee' && inRange(inv.generatedDate))
    .reduce((acc, inv) => acc + inv.amountDue, 0);

  const totalOutstandingReceivables = invoices
    .filter((inv) => inv.status !== 'annulee' && inv.remainingAmount > 0)
    .reduce((acc, inv) => acc + inv.remainingAmount, 0);

  let initialCashIn = 0;
  let complementaryCashIn = 0;
  const cashInByMethod: Record<PaymentMethod, number> = {
    especes: 0,
    wave: 0,
    orange_money: 0,
    mtn_momo: 0,
    moov_money: 0,
    virement: 0,
    cheque: 0,
  };

  for (const p of payments) {
    if (p.status !== 'valide' || !inRange(p.paymentDate)) continue;
    if (p.paymentType === 'initial') initialCashIn += p.amountCashReceived;
    else complementaryCashIn += p.amountCashReceived;
    cashInByMethod[p.method] += p.amountCashReceived;
  }

  const grossTuitionCashIn = initialCashIn + complementaryCashIn;

  const totalRefunds = refunds
    .filter((r) => inRange(r.refundDate))
    .reduce((acc, r) => acc + r.amount, 0);

  const netTuitionCashIn = grossTuitionCashIn - totalRefunds;

  const totalOtherRevenues = otherRevenues
    .filter((r) => r.status === 'validee' && inRange(r.revenueDate))
    .reduce((acc, r) => acc + r.amount, 0);

  const totalExpenses = expenses
    .filter((e) => e.status === 'validee' && inRange(e.expenseDate))
    .reduce((acc, e) => acc + e.amount, 0);

  const operatingResult = netTuitionCashIn + totalOtherRevenues - totalExpenses;

  return {
    totalBilled,
    initialCashIn,
    complementaryCashIn,
    grossTuitionCashIn,
    totalRefunds,
    netTuitionCashIn,
    totalOtherRevenues,
    totalExpenses,
    operatingResult,
    totalOutstandingReceivables,
    cashInByMethod,
  };
}

/**
 * Calcule le taux de recouvrement partagé entre Accueil, Finances et Rapports.
 */
export function computeCollectionRatePercent(
  report: Pick<FinancialReportSummary, 'totalBilled' | 'netTuitionCashIn'>
): number | null {
  if (report.totalBilled <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((report.netTuitionCashIn / report.totalBilled) * 100)));
}

/**
 * Répartit un montant disponible (espèces + crédit) en ordre chronologique (FIFO)
 * sur une liste d'échéances ouvertes sélectionnées.
 */
export function distributeFundsAcrossInvoicesFifo(
  openInvoices: Invoice[],
  totalFunds: number
): Record<string, number> {
  const result: Record<string, number> = {};
  let remaining = Math.max(0, Math.floor(totalFunds));
  const sorted = [...openInvoices]
    .filter((i) => i.status !== 'annulee' && i.remainingAmount > 0)
    .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate));

  for (const inv of sorted) {
    if (remaining <= 0) break;
    const alloc = Math.min(remaining, inv.remainingAmount);
    if (alloc > 0) {
      result[inv.id] = alloc;
      remaining -= alloc;
    }
  }
  return result;
}

export function getSuggestedOpeningCashBalance(closings: CashClosing[]): number {
  const physicalClosings = closings.filter((c) => c.closingScope !== 'tresorerie_globale');
  if (physicalClosings.length === 0) return 0;
  const sorted = [...physicalClosings].sort((a, b) => b.closingDate.localeCompare(a.closingDate));
  return sorted[0].countedCashBalance;
}

/**
 * Génère le code séquentiel suivant à partir du maximum existant (sans collision en cas de trous).
 * En mode hors ligne, ajoute un suffixe court propre à l'appareil pour éviter toute collision multi-appareils.
 */
export function computeNextSequentialCode(params: {
  existingCodes: string[];
  prefix: string;
  padLength?: number;
  offlineSuffix?: string;
}): string {
  const { existingCodes, prefix, padLength = 4, offlineSuffix } = params;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}(\\d+)`);
  let maxNum = 0;
  for (const code of existingCodes) {
    const match = re.exec(code || '');
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  const nextSeq = String(maxNum + 1).padStart(padLength, '0');
  return offlineSuffix ? `${prefix}${nextSeq}-${offlineSuffix}` : `${prefix}${nextSeq}`;
}

export interface PaymentCancellationPlan {
  creditsToVoidIds: string[];
  creditAmountToRestore: number;
}

/**
 * Vérifie et planifie la régularisation des crédits élève lors de l'annulation d'un paiement.
 */
export function computePaymentCancellationPlan(params: {
  payment: Payment;
  studentCredits: StudentCredit[];
}): PaymentCancellationPlan {
  const { payment, studentCredits } = params;
  if (payment.status !== 'valide') {
    throw new Error('Paiement introuvable ou déjà annulé.');
  }
  if (payment.refundedAmount > 0) {
    throw new Error(
      'Ce paiement a déjà fait l’objet d’un remboursement et ne peut pas être annulé globalement.'
    );
  }

  const creditsToVoidIds: string[] = [];
  if (payment.overpaymentCreditGenerated > 0) {
    const generatedCredits = studentCredits.filter((c) => c.sourcePaymentId === payment.id);
    for (const c of generatedCredits) {
      if (c.remainingAmount < c.initialAmount || c.status === 'rembourse') {
        throw new Error(
          'Impossible d’annuler ce paiement : le crédit de trop-perçu généré a déjà été utilisé ou remboursé.'
        );
      }
      if (c.status === 'disponible' && c.remainingAmount > 0) {
        creditsToVoidIds.push(c.id);
      }
    }
  }

  return {
    creditsToVoidIds,
    creditAmountToRestore: payment.creditApplied > 0 ? payment.creditApplied : 0,
  };
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  especes: 'Espèces',
  wave: 'Wave',
  orange_money: 'Orange Money',
  mtn_momo: 'MTN Mobile Money',
  moov_money: 'Moov Money',
  virement: 'Virement bancaire',
  cheque: 'Chèque',
};

export const PAYMENT_PROMISE_STATUS_LABELS: Record<PaymentPromiseStatus, string> = {
  a_venir: 'À venir',
  respectee: 'Respectée',
  echue: 'Échue',
  annulee: 'Annulée',
};

export function getEffectivePromiseStatus(
  promise: Pick<PaymentPromise, 'status' | 'promisedDate'>,
  currentAbidjanDate: string
): PaymentPromiseStatus {
  if (promise.status === 'a_venir' && promise.promisedDate < currentAbidjanDate) {
    return 'echue';
  }
  return promise.status;
}

export function validatePaymentPromiseInput(input: {
  promisedAmount: number;
  promisedDate: string;
  note?: string;
  statusNote?: string;
}): {
  promisedAmount: number;
  promisedDate: string;
  note?: string;
  statusNote?: string;
} {
  const roundedAmount = Math.round(Number(input.promisedAmount));
  if (!Number.isFinite(roundedAmount) || roundedAmount < 1) {
    throw new Error('Le montant promis doit être supérieur à 0 FCFA.');
  }
  const cleanDate = String(input.promisedDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('La date prévue de paiement est invalide (format AAAA-MM-JJ requis).');
  }
  const parsed = new Date(`${cleanDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== cleanDate) {
    throw new Error('La date prévue de paiement n’existe pas dans le calendrier.');
  }
  const cleanNote = input.note?.trim().slice(0, 300) || undefined;
  const cleanStatusNote = input.statusNote?.trim().slice(0, 240) || undefined;
  return {
    promisedAmount: roundedAmount,
    promisedDate: cleanDate,
    note: cleanNote,
    statusNote: cleanStatusNote,
  };
}

// --- Trésorerie périodique par cycles fixes (1er–20 sept. 2026 puis 21 du mois M -> 20 du mois M+1) ---

export const TREASURY_FIRST_PERIOD_START = '2026-09-01';
export const TREASURY_FIRST_PERIOD_END = '2026-09-20';

const TREASURY_MONTHS_SHORT = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
];

export interface TreasuryPeriod {
  key: string;
  startDate: string;
  endDate: string;
  label: string;
  isInitialCycle: boolean;
  isLegacyPreCycle: boolean;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function shiftYearMonth(year: number, month1: number, deltaMonths: number): { year: number; month: number } {
  const total = year * 12 + (month1 - 1) + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

function formatTreasuryPeriodLabel(startDate: string, endDate: string): string {
  const sy = Number(startDate.slice(0, 4));
  const sm = Number(startDate.slice(5, 7));
  const sd = Number(startDate.slice(8, 10));
  const ey = Number(endDate.slice(0, 4));
  const em = Number(endDate.slice(5, 7));
  const ed = Number(endDate.slice(8, 10));

  if (sy === ey && sm === em) {
    return `${sd} – ${ed} ${TREASURY_MONTHS_SHORT[em - 1]} ${ey}`;
  }
  if (sy === ey) {
    return `${sd} ${TREASURY_MONTHS_SHORT[sm - 1]} – ${ed} ${TREASURY_MONTHS_SHORT[em - 1]} ${ey}`;
  }
  return `${sd} ${TREASURY_MONTHS_SHORT[sm - 1]} ${sy} – ${ed} ${TREASURY_MONTHS_SHORT[em - 1]} ${ey}`;
}

/**
 * Détermine automatiquement la période fixe de trésorerie à partir d'une date ISO (AAAA-MM-JJ) :
 * - Du 1er au 20 septembre 2026 : 2026-09-01 → 2026-09-20 (1ère période)
 * - Toutes les périodes suivantes : du 21 d'un mois au 20 du mois suivant (dates inclusives)
 * - Avant le 1er septembre 2026 : mois calendaire historique (sans interférer avec le cycle 21→20)
 */
export function resolveTreasuryPeriodForDate(isoDate: string): TreasuryPeriod {
  const clean = String(isoDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    throw new Error('Date de transaction invalide pour le calcul de période.');
  }

  if (clean >= TREASURY_FIRST_PERIOD_START && clean <= TREASURY_FIRST_PERIOD_END) {
    return {
      key: `${TREASURY_FIRST_PERIOD_START}__${TREASURY_FIRST_PERIOD_END}`,
      startDate: TREASURY_FIRST_PERIOD_START,
      endDate: TREASURY_FIRST_PERIOD_END,
      label: formatTreasuryPeriodLabel(TREASURY_FIRST_PERIOD_START, TREASURY_FIRST_PERIOD_END),
      isInitialCycle: true,
      isLegacyPreCycle: false,
    };
  }

  const year = Number(clean.slice(0, 4));
  const month = Number(clean.slice(5, 7));
  const day = Number(clean.slice(8, 10));

  if (clean < TREASURY_FIRST_PERIOD_START) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startDate = `${year}-${pad2(month)}-01`;
    const endDate = `${year}-${pad2(month)}-${pad2(lastDay)}`;
    return {
      key: `${startDate}__${endDate}`,
      startDate,
      endDate,
      label: `${TREASURY_MONTHS_SHORT[month - 1]} ${year} (historique)`,
      isInitialCycle: false,
      isLegacyPreCycle: true,
    };
  }

  if (day >= 21) {
    const next = shiftYearMonth(year, month, 1);
    const startDate = `${year}-${pad2(month)}-21`;
    const endDate = `${next.year}-${pad2(next.month)}-20`;
    return {
      key: `${startDate}__${endDate}`,
      startDate,
      endDate,
      label: formatTreasuryPeriodLabel(startDate, endDate),
      isInitialCycle: false,
      isLegacyPreCycle: false,
    };
  }

  const prev = shiftYearMonth(year, month, -1);
  const startDate = `${prev.year}-${pad2(prev.month)}-21`;
  const endDate = `${year}-${pad2(month)}-20`;
  return {
    key: `${startDate}__${endDate}`,
    startDate,
    endDate,
    label: formatTreasuryPeriodLabel(startDate, endDate),
    isInitialCycle: false,
    isLegacyPreCycle: false,
  };
}

export function getPreviousTreasuryPeriod(period: TreasuryPeriod): TreasuryPeriod | null {
  if (period.isInitialCycle || period.startDate <= TREASURY_FIRST_PERIOD_START) {
    return null;
  }
  const prevEnd = new Date(Date.parse(`${period.startDate}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
  if (prevEnd < TREASURY_FIRST_PERIOD_START) return null;
  return resolveTreasuryPeriodForDate(prevEnd);
}

export function getNextTreasuryPeriod(period: TreasuryPeriod): TreasuryPeriod {
  const nextStart = new Date(Date.parse(`${period.endDate}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  return resolveTreasuryPeriodForDate(nextStart);
}

export function listTreasuryPeriods(params: {
  currentDate: string;
  payments: ReadonlyArray<Payment>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  expenses: ReadonlyArray<Expense>;
  refunds: ReadonlyArray<Refund>;
  cashClosings: ReadonlyArray<CashClosing>;
}): TreasuryPeriod[] {
  const { currentDate, payments, otherRevenues, expenses, refunds, cashClosings } = params;
  const periodMap = new Map<string, TreasuryPeriod>();

  const registerDate = (d?: string) => {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    const p = resolveTreasuryPeriodForDate(d);
    periodMap.set(p.key, p);
  };

  registerDate(currentDate);
  for (const p of payments) registerDate(p.paymentDate);
  for (const r of otherRevenues) registerDate(r.revenueDate);
  for (const e of expenses) registerDate(e.expenseDate);
  for (const ref of refunds) registerDate(ref.refundDate);
  for (const c of cashClosings) {
    if (c.closingScope === 'tresorerie_globale' && c.periodStartDate && c.periodEndDate) {
      registerDate(c.periodStartDate);
    }
  }

  // Ensure continuous chain from 2026-09-01 up to max active cycle >= 2026-09-01
  const nonLegacyEnds = Array.from(periodMap.values())
    .filter((p) => !p.isLegacyPreCycle)
    .map((p) => p.endDate);
  if (nonLegacyEnds.length > 0) {
    const maxEnd = nonLegacyEnds.sort()[nonLegacyEnds.length - 1];
    let cursor = resolveTreasuryPeriodForDate(TREASURY_FIRST_PERIOD_START);
    let guard = 0;
    while (cursor.endDate <= maxEnd && guard < 120) {
      periodMap.set(cursor.key, cursor);
      if (cursor.endDate === maxEnd) break;
      cursor = getNextTreasuryPeriod(cursor);
      guard += 1;
    }
  }

  return Array.from(periodMap.values()).sort((a, b) => b.startDate.localeCompare(a.startDate));
}

export interface PeriodicTreasuryLedgerItem {
  id: string;
  kind: 'encaissement_eleve' | 'autre_recette' | 'depense' | 'remboursement';
  direction: 'entree' | 'sortie';
  date: string;
  reference: string;
  label: string;
  method: PaymentMethod;
  amount: number;
  studentId?: string;
}

export interface PeriodicTreasurySummary {
  period: TreasuryPeriod;
  /** Solde d'ouverture uniquement si fourni explicitement (0 par défaut — jamais reporté dans le résultat du cycle). */
  openingBalance: number;
  /** Solde d'ouverture enregistré sur une ancienne clôture historique (consultation uniquement). */
  historicalOpeningBalance: number;
  tuitionInflows: number;
  otherRevenueInflows: number;
  totalInflows: number;
  expenseOutflows: number;
  refundOutflows: number;
  totalOutflows: number;
  /** Résultat net autonome du cycle : entrées réelles − sorties réelles (sans aucun report). */
  cycleNetResult: number;
  /** Pour compatibilité ascendante : égal à cycleNetResult lorsque openingBalance vaut 0. */
  theoreticalClosingBalance: number;
  closedRecord: CashClosing | null;
  entries: PeriodicTreasuryLedgerItem[];
}

export interface GlobalTreasuryRangeSummary {
  startDate: string;
  endDate: string;
  tuitionInflows: number;
  otherRevenueInflows: number;
  totalInflows: number;
  expenseOutflows: number;
  refundOutflows: number;
  totalOutflows: number;
  netResult: number;
  channelTotals: {
    especes: { inflows: number; outflows: number; net: number };
    mobileMoney: { inflows: number; outflows: number; net: number };
    banque: { inflows: number; outflows: number; net: number };
  };
  entries: PeriodicTreasuryLedgerItem[];
}

/**
 * Agrège une seule fois les mouvements réels validés sur une plage de dates libre (Vue globale).
 * Ne double jamais un paiement multi-échéances et exclut tout crédit interne ou opération annulée.
 */
export function computeGlobalTreasuryRangeSummary(params: {
  startDate: string;
  endDate: string;
  payments: ReadonlyArray<Payment>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  expenses: ReadonlyArray<Expense>;
  refunds: ReadonlyArray<Refund>;
}): GlobalTreasuryRangeSummary {
  const { startDate, endDate, payments, otherRevenues, expenses, refunds } = params;
  const flows = computeRawPeriodFlows({
    startDate,
    endDate,
    payments,
    otherRevenues,
    expenses,
    refunds,
  });

  const channelTotals = {
    especes: { inflows: 0, outflows: 0, net: 0 },
    mobileMoney: { inflows: 0, outflows: 0, net: 0 },
    banque: { inflows: 0, outflows: 0, net: 0 },
  };

  for (const entry of flows.entries) {
    const bucket =
      entry.method === 'especes'
        ? channelTotals.especes
        : entry.method === 'wave' ||
            entry.method === 'orange_money' ||
            entry.method === 'mtn_momo' ||
            entry.method === 'moov_money'
          ? channelTotals.mobileMoney
          : channelTotals.banque;
    if (entry.direction === 'entree') {
      bucket.inflows += entry.amount;
    } else {
      bucket.outflows += entry.amount;
    }
    bucket.net = bucket.inflows - bucket.outflows;
  }

  return {
    startDate,
    endDate,
    tuitionInflows: flows.tuitionInflows,
    otherRevenueInflows: flows.otherRevenueInflows,
    totalInflows: flows.totalInflows,
    expenseOutflows: flows.expenseOutflows,
    refundOutflows: flows.refundOutflows,
    totalOutflows: flows.totalOutflows,
    netResult: flows.totalInflows - flows.totalOutflows,
    channelTotals,
    entries: flows.entries,
  };
}

function computeRawPeriodFlows(params: {
  startDate: string;
  endDate: string;
  payments: ReadonlyArray<Payment>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  expenses: ReadonlyArray<Expense>;
  refunds: ReadonlyArray<Refund>;
}) {
  const { startDate, endDate, payments, otherRevenues, expenses, refunds } = params;
  const inRange = (d: string) => d >= startDate && d <= endDate;

  let tuitionInflows = 0;
  let otherRevenueInflows = 0;
  let expenseOutflows = 0;
  let refundOutflows = 0;
  const entries: PeriodicTreasuryLedgerItem[] = [];

  for (const p of payments) {
    if (p.status !== 'valide' || !inRange(p.paymentDate)) continue;
    // Uniquement le montant réellement encaissé (le crédit appliqué n'est pas une nouvelle entrée)
    if (p.amountCashReceived <= 0) continue;
    tuitionInflows += p.amountCashReceived;
    entries.push({
      id: `pay_${p.id}`,
      kind: 'encaissement_eleve',
      direction: 'entree',
      date: p.paymentDate,
      reference: p.receiptNumber,
      label: p.paperReceipt ? `Écolage (Cahier ${p.paperReceipt})` : 'Écolage élève',
      method: p.method,
      amount: p.amountCashReceived,
      studentId: p.studentId,
    });
  }

  for (const rev of otherRevenues) {
    if (rev.status !== 'validee' || !inRange(rev.revenueDate)) continue;
    otherRevenueInflows += rev.amount;
    entries.push({
      id: `rev_${rev.id}`,
      kind: 'autre_recette',
      direction: 'entree',
      date: rev.revenueDate,
      reference: rev.reference,
      label: `${rev.category} — ${rev.description}`,
      method: rev.method,
      amount: rev.amount,
    });
  }

  for (const exp of expenses) {
    if (exp.status !== 'validee' || !inRange(exp.expenseDate)) continue;
    expenseOutflows += exp.amount;
    entries.push({
      id: `exp_${exp.id}`,
      kind: 'depense',
      direction: 'sortie',
      date: exp.expenseDate,
      reference: exp.reference,
      label: `${exp.category} — ${exp.description}`,
      method: exp.method,
      amount: exp.amount,
    });
  }

  for (const ref of refunds) {
    if (!inRange(ref.refundDate)) continue;
    refundOutflows += ref.amount;
    entries.push({
      id: `ref_${ref.id}`,
      kind: 'remboursement',
      direction: 'sortie',
      date: ref.refundDate,
      reference: ref.refundReceiptNumber,
      label: `Remboursement (${ref.reason})`,
      method: ref.method,
      amount: ref.amount,
      studentId: ref.studentId,
    });
  }

  entries.sort((a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference));

  return {
    tuitionInflows,
    otherRevenueInflows,
    totalInflows: tuitionInflows + otherRevenueInflows,
    expenseOutflows,
    refundOutflows,
    totalOutflows: expenseOutflows + refundOutflows,
    entries,
  };
}

/**
 * Calcule le solde d'ouverture global cumulé à partir des cycles précédents (utilitaire d'estimation historique uniquement).
 * N'est plus injecté dans le résultat indépendant des cycles.
 * GARDE-FOU CRITIQUE : ignore strictement les anciennes clôtures caisse espèces (closingScope !== 'tresorerie_globale').
 */
export function getSuggestedPeriodicOpeningBalance(params: {
  period: TreasuryPeriod;
  closings: ReadonlyArray<CashClosing>;
  payments: ReadonlyArray<Payment>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  expenses: ReadonlyArray<Expense>;
  refunds: ReadonlyArray<Refund>;
}): number {
  const { period, closings, payments, otherRevenues, expenses, refunds } = params;
  if (period.isInitialCycle || period.isLegacyPreCycle) {
    return 0;
  }

  const globalClosings = closings.filter(
    (c) => c.closingScope === 'tresorerie_globale' && Boolean(c.periodKey)
  );
  const globalByPeriodKey = new Map(globalClosings.map((c) => [c.periodKey!, c]));

  const chain: TreasuryPeriod[] = [];
  let cursor = getPreviousTreasuryPeriod(period);
  let guard = 0;
  while (cursor && guard < 120) {
    chain.push(cursor);
    if (globalByPeriodKey.has(cursor.key)) {
      break;
    }
    cursor = getPreviousTreasuryPeriod(cursor);
    guard += 1;
  }

  let runningBalance = 0;
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const p = chain[i];
    const closed = globalByPeriodKey.get(p.key);
    if (closed) {
      runningBalance = closed.countedCashBalance;
    } else {
      const flows = computeRawPeriodFlows({
        startDate: p.startDate,
        endDate: p.endDate,
        payments,
        otherRevenues,
        expenses,
        refunds,
      });
      runningBalance = runningBalance + flows.totalInflows - flows.totalOutflows;
    }
  }

  return runningBalance;
}

/**
 * Calcule le résultat indépendant d'un cycle financier (20 → 20, et cycle initial 01/09/2026 → 20/09/2026).
 * Aucun solde d'ouverture ni report de cycle précédent n'est ajouté au résultat du cycle.
 */
export function computePeriodicTreasurySummary(params: {
  period: TreasuryPeriod;
  openingBalanceOverride?: number;
  closings: ReadonlyArray<CashClosing>;
  payments: ReadonlyArray<Payment>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  expenses: ReadonlyArray<Expense>;
  refunds: ReadonlyArray<Refund>;
}): PeriodicTreasurySummary {
  const { period, openingBalanceOverride, closings, payments, otherRevenues, expenses, refunds } =
    params;

  const closedRecord =
    closings.find(
      (c) => c.closingScope === 'tresorerie_globale' && c.periodKey === period.key
    ) || null;

  const historicalOpeningBalance = closedRecord ? closedRecord.openingCashBalance : 0;
  const openingBalance =
    typeof openingBalanceOverride === 'number' ? openingBalanceOverride : 0;

  const flows = computeRawPeriodFlows({
    startDate: period.startDate,
    endDate: period.endDate,
    payments,
    otherRevenues,
    expenses,
    refunds,
  });

  const cycleNetResult = flows.totalInflows - flows.totalOutflows;
  const theoreticalClosingBalance = openingBalance + cycleNetResult;

  return {
    period,
    openingBalance,
    historicalOpeningBalance,
    tuitionInflows: flows.tuitionInflows,
    otherRevenueInflows: flows.otherRevenueInflows,
    totalInflows: flows.totalInflows,
    expenseOutflows: flows.expenseOutflows,
    refundOutflows: flows.refundOutflows,
    totalOutflows: flows.totalOutflows,
    cycleNetResult,
    theoreticalClosingBalance,
    closedRecord,
    entries: flows.entries,
  };
}

/**
 * Identifiant déterministe Firestore pour les clôtures de trésorerie globale (cycle du 20 au 20).
 * Garantit l'impossibilité atomique de créer deux clôtures concurrentes pour la même période.
 * Ne s'applique jamais aux clôtures historiques de caisse espèces (`clot_*`).
 */
export function buildTreasuryClosingDocId(periodKey: string): string {
  return `tres_${periodKey}`;
}

/**
 * Retourne la clôture globale (`tresorerie_globale`) couvrant une date ISO donnée, ou `null`.
 * Ignore strictement les clôtures historiques de caisse espèces (`closingScope !== 'tresorerie_globale'`).
 */
export function findClosedTreasuryPeriodForDate(
  isoDate: string,
  cashClosings: ReadonlyArray<CashClosing>
): CashClosing | null {
  const clean = String(isoDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  return (
    cashClosings.find(
      (c) =>
        c.closingScope === 'tresorerie_globale' &&
        Boolean(c.periodStartDate) &&
        Boolean(c.periodEndDate) &&
        clean >= c.periodStartDate! &&
        clean <= c.periodEndDate!
    ) || null
  );
}

export interface TreasuryPeriodDivergence {
  hasDivergence: boolean;
  frozenInflows: number;
  liveInflows: number;
  inflowsDelta: number;
  frozenOutflows: number;
  liveOutflows: number;
  outflowsDelta: number;
  frozenTheoreticalBalance: number;
  liveTheoreticalBalance: number;
  theoreticalDelta: number;
}

/**
 * Compare les montants figés d'une clôture `tresorerie_globale` aux mouvements actuellement valides.
 * Ne modifie jamais la clôture : sert uniquement à signaler toute divergence post-clôture.
 */
export function computeTreasuryPeriodDivergence(
  summary: PeriodicTreasurySummary
): TreasuryPeriodDivergence | null {
  const closed = summary.closedRecord;
  if (!closed) return null;
  const frozenInflows =
    typeof closed.totalInflows === 'number' ? closed.totalInflows : closed.cashInflows;
  const frozenOutflows =
    typeof closed.totalOutflows === 'number' ? closed.totalOutflows : closed.cashOutflows;
  const frozenTheoreticalBalance = closed.theoreticalCashBalance;
  const liveTheoreticalBalance =
    closed.openingCashBalance + summary.totalInflows - summary.totalOutflows;

  const inflowsDelta = summary.totalInflows - frozenInflows;
  const outflowsDelta = summary.totalOutflows - frozenOutflows;
  const theoreticalDelta = liveTheoreticalBalance - frozenTheoreticalBalance;

  return {
    hasDivergence: inflowsDelta !== 0 || outflowsDelta !== 0 || theoreticalDelta !== 0,
    frozenInflows,
    liveInflows: summary.totalInflows,
    inflowsDelta,
    frozenOutflows,
    liveOutflows: summary.totalOutflows,
    outflowsDelta,
    frozenTheoreticalBalance,
    liveTheoreticalBalance,
    theoreticalDelta,
  };
}

// --- Suivi financier par cycle scolaire (basé sur les échéances et paymentAllocations) ---

const TREASURY_MONTHS_LONG = [
  'Janvier',
  'Février',
  'Mars',
  'Avril',
  'Mai',
  'Juin',
  'Juillet',
  'Août',
  'Septembre',
  'Octobre',
  'Novembre',
  'Décembre',
];

/**
 * Libellé court d'un cycle scolaire (ex. "Septembre" pour 1er–20 sept. 2026,
 * "Octobre" pour 21 sept. – 20 oct. 2026, "Novembre" pour 21 oct. – 20 nov. 2026).
 */
export function getShortSchoolCycleLabel(period: TreasuryPeriod): string {
  const monthIdx = Number(period.endDate.slice(5, 7)) - 1;
  return TREASURY_MONTHS_LONG[monthIdx] || period.label;
}

export type SchoolCycleMatchMode = 'cycleStartDate' | 'cycleEndDate';

export type SchoolCycleInstallmentStatus =
  | 'payee'
  | 'partielle'
  | 'en_retard'
  | 'exigible'
  | 'a_venir';

export interface SchoolCycleProjectionInput {
  students: ReadonlyArray<Student>;
  tuitionRates: ReadonlyArray<TuitionRate>;
  rateHistory: ReadonlyArray<RateHistory>;
  studentDiscounts?: ReadonlyArray<StudentDiscount>;
  preBillingLeadDays?: number;
}

export interface ProjectedCycleInstallment {
  id: string;
  studentId: string;
  levelAtGeneration: AcademicLevel;
  cycleIndex: number;
  cycleStartDate: string;
  cycleEndDate: string;
  triggerDate: string;
  baseAmount: number;
  amountDue: number;
  hasDiscount: boolean;
  isProjected: true;
  effectiveStatus: 'a_venir';
}

/**
 * Projette en lecture seule (sans aucune écriture Firestore) les échéances individuelles
 * futures rattachées à un cycle de référence donné.
 * - Conserve strictement les dates individuelles basées sur `student.courseStartDate`.
 * - Exclut les élèves préinscrits, en pause, partis ou archivés, et s'arrête à `effectiveDepartureDate`.
 * - Exclut strictement tout `cycleStartDate` déjà présent dans les factures non annulées (zéro doublon).
 * - Prend en compte les tarifs courants, l'historique tarifaire et les remises individuelles actives.
 */
export function projectCycleInstallmentsForPeriod(params: {
  period: TreasuryPeriod;
  invoices: ReadonlyArray<Invoice>;
  projection: SchoolCycleProjectionInput;
  matchBy?: SchoolCycleMatchMode;
}): ProjectedCycleInstallment[] {
  const { period, invoices, projection } = params;
  const matchBy: SchoolCycleMatchMode = params.matchBy || 'cycleEndDate';
  const effectiveLeadDays = normalizePreBillingLeadDays(projection.preBillingLeadDays);
  const currentRates = projection.tuitionRates as TuitionRate[];
  const rateHistory = projection.rateHistory as RateHistory[];
  const studentDiscounts = (projection.studentDiscounts || []) as StudentDiscount[];

  const existingStartsByStudent = new Map<string, Set<string>>();
  for (const inv of invoices) {
    if (inv.status === 'annulee') continue;
    const set = existingStartsByStudent.get(inv.studentId);
    if (set) set.add(inv.cycleStartDate);
    else existingStartsByStudent.set(inv.studentId, new Set([inv.cycleStartDate]));
  }

  const projected: ProjectedCycleInstallment[] = [];

  for (const student of projection.students) {
    if (
      student.status === 'preinscrit' ||
      student.status === 'en_pause' ||
      student.status === 'parti' ||
      student.status === 'archive' ||
      !student.courseStartDate ||
      !/^\d{4}-\d{2}-\d{2}$/.test(student.courseStartDate)
    ) {
      continue;
    }

    const departureLimit =
      student.effectiveDepartureDate && /^\d{4}-\d{2}-\d{2}$/.test(student.effectiveDepartureDate)
        ? student.effectiveDepartureDate
        : null;
    const existingStarts = existingStartsByStudent.get(student.id);
    const { year: startYear, month: startMonth, day: anchorDay } = parseIsoDate(
      student.courseStartDate
    );

    for (let cycleIndex = 0; cycleIndex < 120; cycleIndex += 1) {
      const cycleStartDate = addMonthsWithAnchor(startYear, startMonth, anchorDay, cycleIndex);
      const cycleEndDate = addMonthsWithAnchor(startYear, startMonth, anchorDay, cycleIndex + 1);
      const triggerDate = getCycleTriggerDate(cycleEndDate, effectiveLeadDays);

      if (departureLimit && (triggerDate > departureLimit || cycleStartDate > departureLimit)) {
        break;
      }

      const matchDate = matchBy === 'cycleEndDate' ? cycleEndDate : cycleStartDate;
      if (matchDate > period.endDate) {
        break;
      }
      if (matchDate < period.startDate) {
        continue;
      }
      if (resolveTreasuryPeriodForDate(matchDate).key !== period.key) {
        continue;
      }
      if (existingStarts?.has(cycleStartDate)) {
        continue;
      }

      const baseAmount = resolveRateForDate(
        student.level,
        cycleStartDate,
        currentRates,
        rateHistory
      );
      const activeDiscount = resolveActiveDiscountForDate(
        student.id,
        cycleStartDate,
        studentDiscounts
      );
      const amountDue = computeDiscountedTuitionAmount(baseAmount, activeDiscount);

      projected.push({
        id: `proj_${student.id}_${cycleStartDate}`,
        studentId: student.id,
        levelAtGeneration: student.level,
        cycleIndex,
        cycleStartDate,
        cycleEndDate,
        triggerDate,
        baseAmount,
        amountDue,
        hasDiscount: Boolean(activeDiscount) && amountDue < baseAmount,
        isProjected: true,
        effectiveStatus: 'a_venir',
      });
    }
  }

  return projected.sort(
    (a, b) =>
      a.cycleEndDate.localeCompare(b.cycleEndDate) ||
      a.cycleStartDate.localeCompare(b.cycleStartDate) ||
      a.studentId.localeCompare(b.studentId)
  );
}

/**
 * Liste tous les cycles scolaires pertinents (échéances, opérations et cycle courant)
 * dans l'ordre antéchronologique, en respectant le calendrier officiel (1er–20 sept. 2026 puis 21→20).
 * - matchBy = 'cycleStartDate' (défaut historique) : rattache chaque échéance à la période de sa date de début.
 * - matchBy = 'cycleEndDate' : rattache chaque échéance à la période de sa date de fin / exigibilité.
 * - projection (optionnel) : inclut les prochains cycles (ex. mois suivant) dès qu'un élève actif y a une échéance.
 */
export function listSchoolCycles(params: {
  currentDate: string;
  invoices: ReadonlyArray<Invoice>;
  payments: ReadonlyArray<Payment>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  expenses: ReadonlyArray<Expense>;
  refunds: ReadonlyArray<Refund>;
  cashClosings: ReadonlyArray<CashClosing>;
  matchBy?: SchoolCycleMatchMode;
  projection?: SchoolCycleProjectionInput;
}): TreasuryPeriod[] {
  const matchBy = params.matchBy || 'cycleStartDate';
  const base = listTreasuryPeriods({
    currentDate: params.currentDate,
    payments: params.payments,
    otherRevenues: params.otherRevenues,
    expenses: params.expenses,
    refunds: params.refunds,
    cashClosings: params.cashClosings,
  });
  const map = new Map<string, TreasuryPeriod>(base.map((p) => [p.key, p]));
  for (const inv of params.invoices) {
    if (inv.status === 'annulee') continue;
    const rawDate = matchBy === 'cycleEndDate' ? inv.cycleEndDate : inv.cycleStartDate;
    const d = rawDate?.trim().slice(0, 10);
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const p = resolveTreasuryPeriodForDate(d);
    map.set(p.key, p);
  }
  if (params.projection) {
    const currentPeriod = resolveTreasuryPeriodForDate(params.currentDate);
    // Inclure également le cycle suivant pour permettre la consultation prévisionnelle
    const nextAnchor = addMonthsWithAnchor(
      Number(currentPeriod.endDate.slice(0, 4)),
      Number(currentPeriod.endDate.slice(5, 7)),
      20,
      1
    );
    const nextPeriod = resolveTreasuryPeriodForDate(nextAnchor);
    if (
      projectCycleInstallmentsForPeriod({
        period: nextPeriod,
        invoices: params.invoices,
        projection: params.projection,
        matchBy,
      }).length > 0
    ) {
      map.set(nextPeriod.key, nextPeriod);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.startDate.localeCompare(a.startDate));
}

/**
 * Total des crédits élèves déjà encaissés mais NON encore affectés à une échéance/cycle.
 * Ne doit jamais être compté comme règlement d'un cycle ni comme nouvelle entrée de trésorerie.
 */
export function computeUnallocatedStudentCreditTotal(
  studentCredits: ReadonlyArray<StudentCredit>
): number {
  return studentCredits
    .filter((c) => c.status === 'disponible' && c.remainingAmount > 0)
    .reduce((acc, c) => acc + c.remainingAmount, 0);
}

export interface SchoolCycleInvoiceRow {
  invoice: Invoice;
  grossAllocated: number;
  refundedAllocated: number;
  netSettled: number;
  remainingDue: number;
  isLate: boolean;
  effectiveStatus: SchoolCycleInstallmentStatus;
  payments: SchoolCyclePaymentAllocationRow[];
}

export interface SchoolCyclePaymentAllocationRow {
  allocationId: string;
  paymentId: string;
  receiptNumber: string;
  studentId: string;
  invoiceId: string;
  invoiceNumber: string;
  paymentDate: string;
  paymentCycleKey: string;
  isDifferentCashCycle: boolean;
  isAdvancePayment: boolean;
  method: PaymentMethod;
  amountAllocated: number;
  refundedPortion: number;
  netAllocated: number;
  creditAppliedOnPayment: number;
  cashReceivedOnPayment: number;
  isCreditOnly: boolean;
}

export interface SchoolCycleCancelledAllocationRow {
  allocationId: string;
  paymentId: string;
  receiptNumber: string;
  studentId: string;
  invoiceNumber: string;
  paymentDate: string;
  amountAllocated: number;
}

export interface SchoolCycleStudentRow {
  studentId: string;
  expectedAmount: number;
  emittedAmount: number;
  projectedAmount: number;
  netSettled: number;
  remainingDue: number;
  refundedAllocated: number;
  invoiceCount: number;
  emittedCount: number;
  projectedCount: number;
  cycleStartDate: string;
  cycleEndDate: string;
  effectiveStatus: SchoolCycleInstallmentStatus;
}

export interface SchoolCycleFinancialSummary {
  period: TreasuryPeriod;
  shortLabel: string;
  matchBy: SchoolCycleMatchMode;
  emittedExpected: number;
  projectedExpected: number;
  totalExpected: number;
  grossSettled: number;
  refundedOnCycle: number;
  netSettled: number;
  advanceSettledAmount: number;
  remainingDue: number;
  settlementRatePercent: number | null;
  emittedInvoicesCount: number;
  projectedInvoicesCount: number;
  totalInstallmentsCount: number;
  studentsCount: number;
  paidCount: number;
  partialCount: number;
  dueNowCount: number;
  upcomingCount: number;
  lateInvoicesCount: number;
  cancelledAllocationsCount: number;
  cancelledAllocationsAmount: number;
  invoiceRows: SchoolCycleInvoiceRow[];
  projectedRows: ProjectedCycleInstallment[];
  studentRows: SchoolCycleStudentRow[];
  allocatedPaymentRows: SchoolCyclePaymentAllocationRow[];
  cancelledAllocationRows: SchoolCycleCancelledAllocationRow[];
}

/**
 * Distribue un montant entier de remboursement au prorata sur les affectations d'un paiement.
 * Garantit la somme exacte sans perte d'arrondi (le reliquat est affecté à la dernière ligne).
 */
function distributeRefundAcrossAllocations(
  allocs: ReadonlyArray<{ id: string; amount: number }>,
  refundPool: number
): Map<string, number> {
  const result = new Map<string, number>();
  if (refundPool <= 0 || allocs.length === 0) return result;
  const totalAlloc = allocs.reduce((acc, a) => acc + a.amount, 0);
  if (totalAlloc <= 0) return result;
  const cappedPool = Math.min(refundPool, totalAlloc);
  let remaining = cappedPool;
  for (let i = 0; i < allocs.length; i += 1) {
    const alloc = allocs[i];
    if (i === allocs.length - 1) {
      result.set(alloc.id, Math.min(alloc.amount, remaining));
    } else {
      const share = Math.min(alloc.amount, Math.floor((cappedPool * alloc.amount) / totalAlloc));
      result.set(alloc.id, share);
      remaining -= share;
    }
  }
  return result;
}

/**
 * Calcule le suivi financier d'un cycle scolaire (ce qui était dû, ce qui a été réglé et ce qui reste à régler).
 * RÈGLE FONDAMENTALE :
 * - Chaque échéance est rattachée au cycle de sa `cycleStartDate`.
 * - Les règlements proviennent STRICTEMENT de `paymentAllocations` (jamais de `payment.paymentDate`).
 * - Un crédit élève non affecté n'est compté dans aucun cycle.
 * - Un crédit élève utilisé ultérieurement compte comme règlement du cycle visé (via son allocation).
 * - Un remboursement réduit le règlement net des affectations concernées (après absorption du trop-perçu non affecté).
 * - Rétrocompatibilité : un paiement historique valide sans doc `paymentAllocations` mais avec `primaryInvoiceId`
 *   est projeté virtuellement sur cette échéance.
 */
export function computeSchoolCycleFinancialSummary(params: {
  period: TreasuryPeriod;
  currentDate: string;
  invoices: ReadonlyArray<Invoice>;
  payments: ReadonlyArray<Payment>;
  paymentAllocations: ReadonlyArray<PaymentAllocation>;
  refunds: ReadonlyArray<Refund>;
  matchBy?: SchoolCycleMatchMode;
  projection?: SchoolCycleProjectionInput;
}): SchoolCycleFinancialSummary {
  const { period, currentDate, invoices, payments, paymentAllocations, refunds } = params;
  const matchBy: SchoolCycleMatchMode = params.matchBy || 'cycleStartDate';

  const cycleInvoices = invoices
    .filter((inv) => {
      if (inv.status === 'annulee') return false;
      const rawDate = matchBy === 'cycleEndDate' ? inv.cycleEndDate : inv.cycleStartDate;
      const d = rawDate?.trim().slice(0, 10);
      if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
      return resolveTreasuryPeriodForDate(d).key === period.key;
    })
    .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate) || a.invoiceNumber.localeCompare(b.invoiceNumber));

  const invoiceById = new Map(invoices.map((inv) => [inv.id, inv]));
  const cycleInvoiceIds = new Set(cycleInvoices.map((inv) => inv.id));
  const paymentById = new Map(payments.map((p) => [p.id, p]));

  // Construire la liste effective d'affectations (vraies + fallback rétrocompatible si un paiement n'a aucune allocation)
  const realAllocsByPayment = new Map<string, PaymentAllocation[]>();
  for (const alloc of paymentAllocations) {
    const list = realAllocsByPayment.get(alloc.paymentId);
    if (list) list.push(alloc);
    else realAllocsByPayment.set(alloc.paymentId, [alloc]);
  }

  const effectiveAllocs: PaymentAllocation[] = [...paymentAllocations];
  for (const pay of payments) {
    if (pay.status !== 'valide') continue;
    if ((realAllocsByPayment.get(pay.id) || []).length > 0) continue;
    if (!pay.primaryInvoiceId) continue;
    const targetInv = invoiceById.get(pay.primaryInvoiceId);
    if (!targetInv || targetInv.status === 'annulee') continue;
    const inferredAmount = Math.max(0, Math.min(targetInv.amountDue, pay.totalSettled));
    if (inferredAmount <= 0) continue;
    const fallbackAlloc: PaymentAllocation = {
      id: `legacy_alloc_${pay.id}`,
      tenantId: pay.tenantId,
      paymentId: pay.id,
      invoiceId: targetInv.id,
      studentId: pay.studentId,
      amountAllocated: inferredAmount,
      allocationSource: 'payment',
      deviceId: pay.deviceId,
    };
    effectiveAllocs.push(fallbackAlloc);
    realAllocsByPayment.set(pay.id, [fallbackAlloc]);
  }

  // Remboursements cumulés par paiement
  const refundSumByPayment = new Map<string, number>();
  for (const ref of refunds) {
    refundSumByPayment.set(ref.paymentId, (refundSumByPayment.get(ref.paymentId) || 0) + ref.amount);
  }

  // Part remboursée attribuée à chaque affectation (absorbe d'abord le trop-perçu non affecté)
  const refundedByAllocId = new Map<string, number>();
  for (const [paymentId, allocs] of realAllocsByPayment.entries()) {
    const pay = paymentById.get(paymentId);
    if (!pay || pay.status !== 'valide') continue;
    const totalRefunded = Math.max(pay.refundedAmount || 0, refundSumByPayment.get(paymentId) || 0);
    if (totalRefunded <= 0) continue;
    const refundPoolForAllocs = Math.max(0, totalRefunded - Math.max(0, pay.overpaymentCreditGenerated || 0));
    if (refundPoolForAllocs <= 0) continue;
    const shares = distributeRefundAcrossAllocations(
      allocs.map((a) => ({ id: a.id, amount: a.amountAllocated })),
      refundPoolForAllocs
    );
    for (const [allocId, val] of shares.entries()) {
      refundedByAllocId.set(allocId, val);
    }
  }

  const grossByInvoice = new Map<string, number>();
  const refundedByInvoice = new Map<string, number>();
  const allocatedPaymentRows: SchoolCyclePaymentAllocationRow[] = [];
  const cancelledAllocationRows: SchoolCycleCancelledAllocationRow[] = [];

  for (const alloc of effectiveAllocs) {
    if (!cycleInvoiceIds.has(alloc.invoiceId)) continue;
    const pay = paymentById.get(alloc.paymentId);
    const inv = invoiceById.get(alloc.invoiceId);
    if (!pay || !inv) continue;

    if (pay.status === 'annule') {
      cancelledAllocationRows.push({
        allocationId: alloc.id,
        paymentId: pay.id,
        receiptNumber: pay.receiptNumber,
        studentId: pay.studentId,
        invoiceNumber: inv.invoiceNumber,
        paymentDate: pay.paymentDate,
        amountAllocated: alloc.amountAllocated,
      });
      continue;
    }

    const refundedPortion = refundedByAllocId.get(alloc.id) || 0;
    const netAllocated = Math.max(0, alloc.amountAllocated - refundedPortion);
    grossByInvoice.set(alloc.invoiceId, (grossByInvoice.get(alloc.invoiceId) || 0) + alloc.amountAllocated);
    refundedByInvoice.set(alloc.invoiceId, (refundedByInvoice.get(alloc.invoiceId) || 0) + refundedPortion);

    const paymentCycleKey =
      pay.paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(pay.paymentDate)
        ? resolveTreasuryPeriodForDate(pay.paymentDate).key
        : period.key;

    const isAdvancePayment = Boolean(
      pay.paymentDate &&
        /^\d{4}-\d{2}-\d{2}$/.test(pay.paymentDate) &&
        pay.paymentDate < inv.cycleStartDate
    );

    allocatedPaymentRows.push({
      allocationId: alloc.id,
      paymentId: pay.id,
      receiptNumber: pay.receiptNumber,
      studentId: pay.studentId,
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      paymentDate: pay.paymentDate,
      paymentCycleKey,
      isDifferentCashCycle: paymentCycleKey !== period.key,
      isAdvancePayment,
      method: pay.method,
      amountAllocated: alloc.amountAllocated,
      refundedPortion,
      netAllocated,
      creditAppliedOnPayment: pay.creditApplied,
      cashReceivedOnPayment: pay.amountCashReceived,
      isCreditOnly: pay.amountCashReceived <= 0 && pay.creditApplied > 0,
    });
  }

  allocatedPaymentRows.sort(
    (a, b) => b.paymentDate.localeCompare(a.paymentDate) || b.receiptNumber.localeCompare(a.receiptNumber)
  );
  cancelledAllocationRows.sort(
    (a, b) => b.paymentDate.localeCompare(a.paymentDate) || b.receiptNumber.localeCompare(a.receiptNumber)
  );

  const paymentRowsByInvoice = new Map<string, SchoolCyclePaymentAllocationRow[]>();
  for (const pr of allocatedPaymentRows) {
    const list = paymentRowsByInvoice.get(pr.invoiceId);
    if (list) list.push(pr);
    else paymentRowsByInvoice.set(pr.invoiceId, [pr]);
  }

  let emittedExpected = 0;
  let projectedExpected = 0;
  let grossSettled = 0;
  let refundedOnCycle = 0;
  let netSettled = 0;
  let remainingDue = 0;
  let paidCount = 0;
  let partialCount = 0;
  let dueNowCount = 0;
  let upcomingCount = 0;
  let lateInvoicesCount = 0;

  const studentAggMap = new Map<
    string,
    {
      studentId: string;
      expectedAmount: number;
      emittedAmount: number;
      projectedAmount: number;
      netSettled: number;
      remainingDue: number;
      refundedAllocated: number;
      invoiceCount: number;
      emittedCount: number;
      projectedCount: number;
      cycleStartDate: string;
      cycleEndDate: string;
      hasLate: boolean;
      hasDueNow: boolean;
      hasPartial: boolean;
      hasUpcoming: boolean;
    }
  >();

  const invoiceRows: SchoolCycleInvoiceRow[] = cycleInvoices.map((inv) => {
    const gross = grossByInvoice.get(inv.id) || 0;
    const refunded = refundedByInvoice.get(inv.id) || 0;
    const net = Math.min(inv.amountDue, Math.max(0, gross - refunded));
    const rem = Math.max(0, inv.amountDue - net);
    const isLate = rem > 0 && inv.cycleEndDate < currentDate;
    const isTriggered = !inv.generatedDate || inv.generatedDate <= currentDate;
    const effectiveStatus: SchoolCycleInstallmentStatus =
      rem === 0
        ? 'payee'
        : isLate
          ? 'en_retard'
          : net > 0
            ? 'partielle'
            : isTriggered
              ? 'exigible'
              : 'a_venir';

    emittedExpected += inv.amountDue;
    grossSettled += gross;
    refundedOnCycle += refunded;
    netSettled += net;
    remainingDue += rem;
    if (effectiveStatus === 'payee') paidCount += 1;
    else if (effectiveStatus === 'en_retard') lateInvoicesCount += 1;
    else if (effectiveStatus === 'partielle') partialCount += 1;
    else if (effectiveStatus === 'exigible') dueNowCount += 1;
    else upcomingCount += 1;

    const existingStu = studentAggMap.get(inv.studentId);
    if (existingStu) {
      existingStu.expectedAmount += inv.amountDue;
      existingStu.emittedAmount += inv.amountDue;
      existingStu.netSettled += net;
      existingStu.remainingDue += rem;
      existingStu.refundedAllocated += refunded;
      existingStu.invoiceCount += 1;
      existingStu.emittedCount += 1;
      if (inv.cycleStartDate < existingStu.cycleStartDate) existingStu.cycleStartDate = inv.cycleStartDate;
      if (inv.cycleEndDate > existingStu.cycleEndDate) existingStu.cycleEndDate = inv.cycleEndDate;
      if (isLate) existingStu.hasLate = true;
      if (effectiveStatus === 'exigible') existingStu.hasDueNow = true;
      if (effectiveStatus === 'partielle') existingStu.hasPartial = true;
      if (effectiveStatus === 'a_venir') existingStu.hasUpcoming = true;
    } else {
      studentAggMap.set(inv.studentId, {
        studentId: inv.studentId,
        expectedAmount: inv.amountDue,
        emittedAmount: inv.amountDue,
        projectedAmount: 0,
        netSettled: net,
        remainingDue: rem,
        refundedAllocated: refunded,
        invoiceCount: 1,
        emittedCount: 1,
        projectedCount: 0,
        cycleStartDate: inv.cycleStartDate,
        cycleEndDate: inv.cycleEndDate,
        hasLate: isLate,
        hasDueNow: effectiveStatus === 'exigible',
        hasPartial: effectiveStatus === 'partielle',
        hasUpcoming: effectiveStatus === 'a_venir',
      });
    }

    return {
      invoice: inv,
      grossAllocated: gross,
      refundedAllocated: refunded,
      netSettled: net,
      remainingDue: rem,
      isLate,
      effectiveStatus,
      payments: paymentRowsByInvoice.get(inv.id) || [],
    };
  });

  // Projection en lecture seule des échéances individuelles non encore émises (aucune écriture Firestore)
  const projectedRows: ProjectedCycleInstallment[] = params.projection
    ? projectCycleInstallmentsForPeriod({
        period,
        invoices,
        projection: params.projection,
        matchBy,
      })
    : [];

  for (const proj of projectedRows) {
    projectedExpected += proj.amountDue;
    remainingDue += proj.amountDue;
    upcomingCount += 1;

    const existingStu = studentAggMap.get(proj.studentId);
    if (existingStu) {
      existingStu.expectedAmount += proj.amountDue;
      existingStu.projectedAmount += proj.amountDue;
      existingStu.remainingDue += proj.amountDue;
      existingStu.invoiceCount += 1;
      existingStu.projectedCount += 1;
      if (proj.cycleStartDate < existingStu.cycleStartDate) existingStu.cycleStartDate = proj.cycleStartDate;
      if (proj.cycleEndDate > existingStu.cycleEndDate) existingStu.cycleEndDate = proj.cycleEndDate;
      existingStu.hasUpcoming = true;
    } else {
      studentAggMap.set(proj.studentId, {
        studentId: proj.studentId,
        expectedAmount: proj.amountDue,
        emittedAmount: 0,
        projectedAmount: proj.amountDue,
        netSettled: 0,
        remainingDue: proj.amountDue,
        refundedAllocated: 0,
        invoiceCount: 1,
        emittedCount: 0,
        projectedCount: 1,
        cycleStartDate: proj.cycleStartDate,
        cycleEndDate: proj.cycleEndDate,
        hasLate: false,
        hasDueNow: false,
        hasPartial: false,
        hasUpcoming: true,
      });
    }
  }

  const totalExpected = emittedExpected + projectedExpected;

  const studentRows: SchoolCycleStudentRow[] = Array.from(studentAggMap.values()).map((s) => ({
    studentId: s.studentId,
    expectedAmount: s.expectedAmount,
    emittedAmount: s.emittedAmount,
    projectedAmount: s.projectedAmount,
    netSettled: s.netSettled,
    remainingDue: s.remainingDue,
    refundedAllocated: s.refundedAllocated,
    invoiceCount: s.invoiceCount,
    emittedCount: s.emittedCount,
    projectedCount: s.projectedCount,
    cycleStartDate: s.cycleStartDate,
    cycleEndDate: s.cycleEndDate,
    effectiveStatus:
      s.remainingDue === 0
        ? 'payee'
        : s.hasLate
          ? 'en_retard'
          : s.hasPartial || (s.netSettled > 0 && s.remainingDue > 0)
            ? 'partielle'
            : s.hasDueNow
              ? 'exigible'
              : 'a_venir',
  }));

  const advanceSettledAmount = allocatedPaymentRows
    .filter((row) => row.isAdvancePayment)
    .reduce((acc, row) => acc + row.netAllocated, 0);

  const settlementRatePercent =
    totalExpected > 0 ? Math.max(0, Math.min(100, Math.round((netSettled / totalExpected) * 100))) : null;

  return {
    period,
    shortLabel: getShortSchoolCycleLabel(period),
    matchBy,
    emittedExpected,
    projectedExpected,
    totalExpected,
    grossSettled,
    refundedOnCycle,
    netSettled,
    advanceSettledAmount,
    remainingDue,
    settlementRatePercent,
    emittedInvoicesCount: invoiceRows.length,
    projectedInvoicesCount: projectedRows.length,
    totalInstallmentsCount: invoiceRows.length + projectedRows.length,
    studentsCount: studentRows.length,
    paidCount,
    partialCount,
    dueNowCount,
    upcomingCount,
    lateInvoicesCount,
    cancelledAllocationsCount: cancelledAllocationRows.length,
    cancelledAllocationsAmount: cancelledAllocationRows.reduce((acc, r) => acc + r.amountAllocated, 0),
    invoiceRows,
    projectedRows,
    studentRows,
    allocatedPaymentRows,
    cancelledAllocationRows,
  };
}

export interface TreasuryBreakdownRow {
  key: string;
  label: string;
  amount: number;
  kind: 'cycle' | 'autre_recette' | 'credit_non_affecte' | 'non_affecte' | 'depense' | 'remboursement';
}

export interface GlobalTreasuryOverview extends GlobalTreasuryRangeSummary {
  allCyclesMode: boolean;
  initialBalance: number;
  availableBalance: number;
  inflowBreakdownByCycle: TreasuryBreakdownRow[];
  outflowBreakdownByCategory: TreasuryBreakdownRow[];
  closingBaselineReference: string | null;
}

function addOneDayIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Calcule la vue « Trésorerie globale » exacte sans double comptabilisation :
 * availableBalance = initialBalance + totalInflows − totalOutflows
 * - `inflowBreakdownByCycle` additionne EXACTEMENT à `totalInflows`
 * - `outflowBreakdownByCategory` additionne EXACTEMENT à `totalOutflows`
 */
export function computeGlobalTreasuryOverview(params: {
  allCyclesMode: boolean;
  startDate: string;
  endDate: string;
  invoices: ReadonlyArray<Invoice>;
  payments: ReadonlyArray<Payment>;
  paymentAllocations: ReadonlyArray<PaymentAllocation>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  expenses: ReadonlyArray<Expense>;
  refunds: ReadonlyArray<Refund>;
  cashClosings: ReadonlyArray<CashClosing>;
  /** Lorsque vrai, ignore toute clôture archivée : solde = total entrées − total sorties. */
  ignoreClosings?: boolean;
}): GlobalTreasuryOverview {
  const {
    allCyclesMode,
    startDate,
    endDate,
    invoices,
    payments,
    paymentAllocations,
    otherRevenues,
    expenses,
    refunds,
    cashClosings,
    ignoreClosings = false,
  } = params;

  const globalClosings = ignoreClosings
    ? []
    : cashClosings
        .filter((c) => c.closingScope === 'tresorerie_globale' && Boolean(c.periodEndDate))
        .sort((a, b) => a.periodEndDate!.localeCompare(b.periodEndDate!));

  let initialBalance = 0;
  let effectiveStartDate = allCyclesMode ? '0000-01-01' : startDate;
  const effectiveEndDate = allCyclesMode ? '9999-12-31' : endDate;
  let closingBaselineReference: string | null = null;

  if (!ignoreClosings) {
    if (allCyclesMode) {
      if (globalClosings.length > 0) {
        const latest = globalClosings[globalClosings.length - 1];
        initialBalance = latest.countedCashBalance;
        effectiveStartDate = addOneDayIso(latest.periodEndDate!);
        closingBaselineReference = latest.reference;
      }
    } else {
      const priorClosings = globalClosings.filter((c) => c.periodEndDate! < startDate);
      let priorOpsStart = '0000-01-01';
      if (priorClosings.length > 0) {
        const latestPrior = priorClosings[priorClosings.length - 1];
        initialBalance = latestPrior.countedCashBalance;
        priorOpsStart = addOneDayIso(latestPrior.periodEndDate!);
        closingBaselineReference = latestPrior.reference;
      }
      const dayBeforeStart = (() => {
        const [y, m, d] = startDate.split('-').map(Number);
        const dt = new Date(Date.UTC(y, m - 1, d - 1));
        return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
      })();
      if (dayBeforeStart >= priorOpsStart) {
        const priorFlows = computeRawPeriodFlows({
          startDate: priorOpsStart,
          endDate: dayBeforeStart,
          payments,
          otherRevenues,
          expenses,
          refunds,
        });
        initialBalance += priorFlows.totalInflows - priorFlows.totalOutflows;
      }
    }
  }

  const baseSummary = computeGlobalTreasuryRangeSummary({
    startDate: effectiveStartDate,
    endDate: effectiveEndDate,
    payments,
    otherRevenues,
    expenses,
    refunds,
  });

  // Ventilation exacte des encaissements par cycle scolaire réglé (somme === baseSummary.totalInflows)
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const allocsByPayment = new Map<string, PaymentAllocation[]>();
  for (const alloc of paymentAllocations) {
    const list = allocsByPayment.get(alloc.paymentId);
    if (list) list.push(alloc);
    else allocsByPayment.set(alloc.paymentId, [alloc]);
  }

  const cycleBuckets = new Map<string, { label: string; sortDate: string; amount: number }>();
  let unallocatedOverpayAmount = 0;
  let unlinkedCashAmount = 0;

  const addCycleBucket = (period: TreasuryPeriod, amount: number) => {
    if (amount <= 0) return;
    const existing = cycleBuckets.get(period.key);
    if (existing) {
      existing.amount += amount;
    } else {
      cycleBuckets.set(period.key, {
        label: `Cycle ${getShortSchoolCycleLabel(period)}`,
        sortDate: period.startDate,
        amount,
      });
    }
  };

  const inRange = (d: string) => d >= effectiveStartDate && d <= effectiveEndDate;

  for (const p of payments) {
    if (p.status !== 'valide' || !inRange(p.paymentDate) || p.amountCashReceived <= 0) continue;

    const overpayCash = Math.min(p.amountCashReceived, Math.max(0, p.overpaymentCreditGenerated || 0));
    const cashForAllocs = p.amountCashReceived - overpayCash;
    unallocatedOverpayAmount += overpayCash;

    if (cashForAllocs <= 0) continue;

    const realAllocs = (allocsByPayment.get(p.id) || []).filter((a) => a.amountAllocated > 0);
    if (realAllocs.length > 0) {
      const totalAlloc = realAllocs.reduce((acc, a) => acc + a.amountAllocated, 0);
      let remaining = cashForAllocs;
      for (let i = 0; i < realAllocs.length; i += 1) {
        const alloc = realAllocs[i];
        const share =
          i === realAllocs.length - 1
            ? remaining
            : Math.min(remaining, Math.floor((cashForAllocs * alloc.amountAllocated) / totalAlloc));
        remaining -= share;
        const inv = invoiceById.get(alloc.invoiceId);
        if (inv && inv.cycleStartDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleStartDate)) {
          addCycleBucket(resolveTreasuryPeriodForDate(inv.cycleStartDate), share);
        } else {
          unlinkedCashAmount += share;
        }
      }
    } else if (p.primaryInvoiceId) {
      const inv = invoiceById.get(p.primaryInvoiceId);
      if (inv && inv.cycleStartDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleStartDate)) {
        addCycleBucket(resolveTreasuryPeriodForDate(inv.cycleStartDate), cashForAllocs);
      } else {
        unlinkedCashAmount += cashForAllocs;
      }
    } else {
      unlinkedCashAmount += cashForAllocs;
    }
  }

  const inflowBreakdownByCycle: TreasuryBreakdownRow[] = Array.from(cycleBuckets.entries())
    .sort((a, b) => a[1].sortDate.localeCompare(b[1].sortDate))
    .map(([key, val]) => ({
      key: `cycle_${key}`,
      label: val.label,
      amount: val.amount,
      kind: 'cycle' as const,
    }));

  if (baseSummary.otherRevenueInflows > 0) {
    inflowBreakdownByCycle.push({
      key: 'autres_recettes',
      label: 'Autres recettes',
      amount: baseSummary.otherRevenueInflows,
      kind: 'autre_recette',
    });
  }
  if (unallocatedOverpayAmount > 0) {
    inflowBreakdownByCycle.push({
      key: 'trop_percus',
      label: 'Trop-perçus / crédits élèves',
      amount: unallocatedOverpayAmount,
      kind: 'credit_non_affecte',
    });
  }
  if (unlinkedCashAmount > 0) {
    inflowBreakdownByCycle.push({
      key: 'non_affecte',
      label: 'Paiements non affectés',
      amount: unlinkedCashAmount,
      kind: 'non_affecte',
    });
  }

  // Ventilation exacte des sorties par catégorie de dépense + remboursements (somme === baseSummary.totalOutflows)
  const expenseCatMap = new Map<string, number>();
  for (const exp of expenses) {
    if (exp.status !== 'validee' || !inRange(exp.expenseDate)) continue;
    const cat = exp.category.trim() || 'Autres dépenses';
    expenseCatMap.set(cat, (expenseCatMap.get(cat) || 0) + exp.amount);
  }

  const outflowBreakdownByCategory: TreasuryBreakdownRow[] = Array.from(expenseCatMap.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([cat, amount]) => ({
      key: `cat_${cat.toLowerCase()}`,
      label: cat,
      amount,
      kind: 'depense' as const,
    }));

  if (baseSummary.refundOutflows > 0) {
    outflowBreakdownByCategory.push({
      key: 'remboursements',
      label: 'Remboursements',
      amount: baseSummary.refundOutflows,
      kind: 'remboursement',
    });
  }

  return {
    ...baseSummary,
    allCyclesMode,
    initialBalance,
    availableBalance: initialBalance + baseSummary.totalInflows - baseSummary.totalOutflows,
    inflowBreakdownByCycle,
    outflowBreakdownByCategory,
    closingBaselineReference,
  };
}


