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

export interface RefundCreditSyncUpdate {
  creditId: string;
  previousRemaining: number;
  deductedAmount: number;
  newRemaining: number;
  newStatus: StudentCredit['status'];
}

export interface RefundCreditSyncPlan {
  newRefundedAmount: number;
  creditPortion: number;
  allocPortion: number;
  overpayTotal: number;
  remainingOverpayPool: number;
  availableCreditBefore: number;
  availableCreditAfter: number;
  creditUpdates: RefundCreditSyncUpdate[];
}

/**
 * Calcule de façon pure et déterministe la synchronisation entre un remboursement,
 * le paiement source et les SEULS documents `studentCredits` rattachés à ce paiement.
 *
 * Règles métier strictes :
 * - Refuse tout remboursement sur paiement annulé ou dépassant `amountCashReceived`.
 * - Sépare strictement la part imputée au trop-perçu (`creditPortion`) de celle imputée
 *   aux échéances affectées (`allocPortion`).
 * - Refuse immédiatement si `creditPortion` dépasse le crédit encore disponible lié
 *   à ce paiement (ne déduit jamais un crédit déjà consommé et ne touche jamais aux
 *   autres crédits de l'élève).
 * - Un crédit intégralement remboursé passe au statut `rembourse` (remainingAmount = 0).
 */
export function computeRefundCreditSyncPlan(params: {
  payment: Payment;
  refundAmount: number;
  sourceCredits: ReadonlyArray<StudentCredit>;
}): RefundCreditSyncPlan {
  const { payment, refundAmount, sourceCredits } = params;
  if (payment.status !== 'valide') {
    throw new Error('Impossible de rembourser un paiement déjà annulé.');
  }
  if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
    throw new Error('Le montant du remboursement doit être strictement supérieur à 0 FCFA.');
  }
  const alreadyRefunded = Math.max(0, payment.refundedAmount || 0);
  if (alreadyRefunded + refundAmount > payment.amountCashReceived) {
    throw new Error('Dépassement du montant net encaissé.');
  }

  const overpayTotal = Math.max(0, payment.overpaymentCreditGenerated || 0);
  const alreadyRefundedFromOverpay = Math.min(alreadyRefunded, overpayTotal);
  const remainingOverpayPool = Math.max(0, overpayTotal - alreadyRefundedFromOverpay);
  const creditPortion = Math.min(refundAmount, remainingOverpayPool);
  const allocPortion = refundAmount - creditPortion;

  // Filtrage strict sur le paiement source : ne touche jamais aux autres crédits de l'élève
  const linkedCredits = sourceCredits.filter((c) => c.sourcePaymentId === payment.id);
  const availableCredits = linkedCredits
    .filter((c) => c.status === 'disponible' && c.remainingAmount > 0)
    .sort((a, b) => a.id.localeCompare(b.id));
  const availableCreditBefore = availableCredits.reduce((acc, c) => acc + c.remainingAmount, 0);

  if (creditPortion > availableCreditBefore) {
    if (linkedCredits.length === 0) {
      throw new Error(
        `Impossible de rembourser ce trop-perçu : aucun document de crédit élève lié à ce paiement n’a été trouvé (${creditPortion} FCFA à imputer au crédit). Vérifiez Contrôle de cohérence.`
      );
    }
    const alreadyConsumedOrRefunded = Math.max(0, overpayTotal - availableCreditBefore);
    throw new Error(
      `Crédit disponible insuffisant pour ce remboursement : ${availableCreditBefore} FCFA disponible(s) sur ${overpayTotal} FCFA de trop-perçu (${alreadyConsumedOrRefunded} FCFA déjà utilisé(s) ou remboursé(s)), alors que ${creditPortion} FCFA doivent être prélevés sur le crédit.`
    );
  }

  let remainingToDeduct = creditPortion;
  const creditUpdates: RefundCreditSyncUpdate[] = [];
  for (const credit of availableCredits) {
    if (remainingToDeduct <= 0) break;
    const take = Math.min(credit.remainingAmount, remainingToDeduct);
    const newRemaining = credit.remainingAmount - take;
    creditUpdates.push({
      creditId: credit.id,
      previousRemaining: credit.remainingAmount,
      deductedAmount: take,
      newRemaining,
      newStatus: newRemaining === 0 ? 'rembourse' : 'disponible',
    });
    remainingToDeduct -= take;
  }

  return {
    newRefundedAmount: alreadyRefunded + refundAmount,
    creditPortion,
    allocPortion,
    overpayTotal,
    remainingOverpayPool,
    availableCreditBefore,
    availableCreditAfter: availableCreditBefore - creditPortion,
    creditUpdates,
  };
}

export interface RefundTxPort {
  hasOperation: () => Promise<boolean>;
  getClosedPeriodReference: () => Promise<string | null>;
  getPayment: () => Promise<Payment | null>;
  getLinkedCredits: () => Promise<StudentCredit[]>;
  updatePaymentRefundedAmount: (newRefundedAmount: number) => void;
  updateCredit: (update: RefundCreditSyncUpdate) => void;
  createRefund: () => void;
  createOperation: () => void;
}

/**
 * Orchestrateur transactionnel de remboursement (toutes les lectures AVANT les écritures) :
 * réutilisé en production (transaction Firestore) et testable en simulation atomique.
 */
export async function executeAtomicRefundPlan(params: {
  refundAmount: number;
  periodLabel: string;
  tx: RefundTxPort;
}): Promise<{ idempotentSkip: boolean; plan: RefundCreditSyncPlan | null }> {
  const { refundAmount, periodLabel, tx } = params;

  // 1. Toutes les lectures AVANT toute écriture (exigence Firestore + cohérence concurrente)
  const alreadyProcessed = await tx.hasOperation();
  if (alreadyProcessed) {
    return { idempotentSkip: true, plan: null };
  }
  const closedRef = await tx.getClosedPeriodReference();
  if (closedRef) {
    throw new Error(
      `La période de trésorerie ${periodLabel} est déjà clôturée (${closedRef}). Remboursement antidaté bloqué.`
    );
  }
  const freshPay = await tx.getPayment();
  if (!freshPay) {
    throw new Error('Paiement introuvable.');
  }
  const freshCredits = await tx.getLinkedCredits();

  // 2. Validation métier sur snapshots frais
  const plan = computeRefundCreditSyncPlan({
    payment: freshPay,
    refundAmount,
    sourceCredits: freshCredits,
  });

  // 3. Toutes les écritures atomiques ensemble
  tx.updatePaymentRefundedAmount(plan.newRefundedAmount);
  for (const upd of plan.creditUpdates) {
    tx.updateCredit(upd);
  }
  tx.createRefund();
  tx.createOperation();

  return { idempotentSkip: false, plan };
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

export interface SchoolYearRange {
  startYear: number;
  endYear: number;
  label: string;
  startDate: string;
  endDate: string;
}

/**
 * Calcule l'année scolaire CAP SAVOIR contenant une date ISO (AAAA-MM-JJ).
 * Une année scolaire débute le 1er septembre (YYYY-09-01) et couvre tous ses cycles
 * scolaires jusqu'au 31 août de l'année suivante ((YYYY+1)-08-31).
 */
export function resolveSchoolYearRange(isoDate: string): SchoolYearRange {
  const clean = String(isoDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    throw new Error('Date invalide pour le calcul de l’année scolaire.');
  }
  const year = Number(clean.slice(0, 4));
  const month = Number(clean.slice(5, 7));
  const startYear = month >= 9 ? year : year - 1;
  const endYear = startYear + 1;
  return {
    startYear,
    endYear,
    label: `${startYear}–${endYear}`,
    startDate: `${startYear}-09-01`,
    endDate: `${endYear}-08-31`,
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
 * - matchBy = 'cycleEndDate' (règle unifiée par défaut) : rattache chaque échéance à la période de sa date de fin / exigibilité.
 * - matchBy = 'cycleStartDate' (mode audit historique optionnel) : rattache chaque échéance à la période de sa date de début.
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
  const matchBy = params.matchBy || 'cycleEndDate';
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
 * - Chaque échéance est rattachée au cycle de sa `cycleEndDate` (règle unifiée par défaut ; `cycleStartDate` disponible pour audit historique).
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
  const matchBy: SchoolCycleMatchMode = params.matchBy || 'cycleEndDate';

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
        const attrDate =
          inv && inv.cycleEndDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleEndDate)
            ? inv.cycleEndDate
            : inv && inv.cycleStartDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleStartDate)
              ? inv.cycleStartDate
              : '';
        if (attrDate) {
          addCycleBucket(resolveTreasuryPeriodForDate(attrDate), share);
        } else {
          unlinkedCashAmount += share;
        }
      }
    } else if (p.primaryInvoiceId) {
      const inv = invoiceById.get(p.primaryInvoiceId);
      const attrDate =
        inv && inv.cycleEndDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleEndDate)
          ? inv.cycleEndDate
          : inv && inv.cycleStartDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleStartDate)
            ? inv.cycleStartDate
            : '';
      if (attrDate) {
        addCycleBucket(resolveTreasuryPeriodForDate(attrDate), cashForAllocs);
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

export interface CycleExpenseCategoryRow {
  category: string;
  amount: number;
  count: number;
}

export interface CycleCashFlowSummary {
  period: TreasuryPeriod;
  shortLabel: string;
  tuitionInflows: number;
  otherRevenueInflows: number;
  totalInflows: number;
  expenseOutflows: number;
  refundOutflows: number;
  totalOutflows: number;
  netCashFlow: number;
  inflowsCount: number;
  outflowsCount: number;
  expensesCount: number;
  otherRevenuesCount: number;
  entries: PeriodicTreasuryLedgerItem[];
  inflowEntries: PeriodicTreasuryLedgerItem[];
  outflowEntries: PeriodicTreasuryLedgerItem[];
  expenseByCategory: CycleExpenseCategoryRow[];
}

/**
 * Calcule les entrées et dépenses réelles (encaissements élèves, autres recettes,
 * dépenses validées et remboursements) effectuées sur chaque cycle scolaire [startDate..endDate].
 * Réutilise strictement `computeGlobalTreasuryRangeSummary` pour garantir une concordance
 * exacte avec la Trésorerie globale (aucun double comptage des crédits ou paiements annulés).
 */
export function computeCashFlowsForCycles(params: {
  cycles: ReadonlyArray<TreasuryPeriod>;
  payments: ReadonlyArray<Payment>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  expenses: ReadonlyArray<Expense>;
  refunds: ReadonlyArray<Refund>;
}): CycleCashFlowSummary[] {
  const { cycles, payments, otherRevenues, expenses, refunds } = params;

  return cycles.map((period) => {
    const summary = computeGlobalTreasuryRangeSummary({
      startDate: period.startDate,
      endDate: period.endDate,
      payments,
      otherRevenues,
      expenses,
      refunds,
    });

    const inflowEntries = summary.entries.filter((e) => e.direction === 'entree');
    const outflowEntries = summary.entries.filter((e) => e.direction === 'sortie');

    const catMap = new Map<string, { amount: number; count: number }>();
    let expensesCount = 0;
    for (const exp of expenses) {
      if (
        exp.status !== 'validee' ||
        exp.expenseDate < period.startDate ||
        exp.expenseDate > period.endDate
      ) {
        continue;
      }
      expensesCount += 1;
      const category = exp.category.trim() || 'Autres dépenses';
      const prev = catMap.get(category);
      if (prev) {
        prev.amount += exp.amount;
        prev.count += 1;
      } else {
        catMap.set(category, { amount: exp.amount, count: 1 });
      }
    }

    const otherRevenuesCount = otherRevenues.filter(
      (r) =>
        r.status === 'validee' &&
        r.revenueDate >= period.startDate &&
        r.revenueDate <= period.endDate
    ).length;

    const expenseByCategory: CycleExpenseCategoryRow[] = Array.from(catMap.entries())
      .map(([category, val]) => ({ category, amount: val.amount, count: val.count }))
      .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category, 'fr'));

    return {
      period,
      shortLabel: getShortSchoolCycleLabel(period),
      tuitionInflows: summary.tuitionInflows,
      otherRevenueInflows: summary.otherRevenueInflows,
      totalInflows: summary.totalInflows,
      expenseOutflows: summary.expenseOutflows,
      refundOutflows: summary.refundOutflows,
      totalOutflows: summary.totalOutflows,
      netCashFlow: summary.netResult,
      inflowsCount: inflowEntries.length,
      outflowsCount: outflowEntries.length,
      expensesCount,
      otherRevenuesCount,
      entries: summary.entries,
      inflowEntries,
      outflowEntries,
      expenseByCategory,
    };
  });
}

export interface SchoolCycleUnifiedRow {
  period: TreasuryPeriod;
  shortLabel: string;
  /** Écolages bruts encaissés rattachés au cycle de la fin d'échéance (cycleEndDate) via paymentAllocations. */
  tuitionGrossByCycleEnd: number;
  /** Part des remboursements affectant les échéances de ce cycle (après absorption du trop-perçu). */
  tuitionRefundsOnCycle: number;
  /** Écolages nets du cycle : tuitionGrossByCycleEnd - tuitionRefundsOnCycle. */
  tuitionNetOnCycle: number;
  /** Nombre de paiements valides distincts affectant ce cycle. */
  tuitionPaymentsCount: number;
  /** Autres recettes validées rattachées au cycle de leur revenueDate. */
  otherRevenueInflows: number;
  otherRevenuesCount: number;
  /** Total des recettes brutes rattachées au cycle (tuitionGrossByCycleEnd + otherRevenueInflows). */
  totalInflows: number;
  /** Dépenses validées rattachées au cycle de leur expenseDate. */
  expenseOutflows: number;
  expensesCount: number;
  /** Remboursements effectivement décaissés sur les dates de ce cycle (refundDate, traçabilité caisse). */
  refundOutflowsByDate: number;
  /** Total des sorties scolaires du cycle (dépenses + remboursements rattachés au cycle). */
  totalOutflows: number;
  /** Résultat net du cycle (recettes scolaires nettes + autres recettes − dépenses). */
  netCycleResult: number;
  inflowsCount: number;
  outflowsCount: number;
  expenseByCategory: CycleExpenseCategoryRow[];
}

export interface SchoolCycleUnifiedSummary {
  rows: SchoolCycleUnifiedRow[];
  /** Trop-perçus encaissés non affectés à une échéance (déjà inclus dans le total encaissé global). */
  unallocatedOverpaymentTotal: number;
  /** Paiements valides sans échéance ni allocation rattachable. */
  unlinkedTuitionTotal: number;
  /** Part des remboursements imputée aux trop-perçus non affectés. */
  unallocatedOverpaymentRefunds: number;
  totalTuitionInflows: number;
  totalOtherRevenueInflows: number;
  totalInflows: number;
  totalExpenseOutflows: number;
  totalRefundOutflows: number;
  totalOutflows: number;
  netBalance: number;
}

/**
 * Règle unique de rattachement scolaire CAP SAVOIR pour les synthèses par cycle :
 * - Écolages : rattachés au cycle individuel de chaque échéance (`cycleEndDate`) via
 *   `paymentAllocations`, sans jamais compter deux fois `amountCashReceived`.
 * - Trop-perçus non affectés : isolés hors cycle (déjà inclus dans `totalInflows`).
 * - Dépenses : rattachées au cycle scolaire contenant leur `expenseDate`.
 * - Autres recettes : rattachées au cycle scolaire contenant leur `revenueDate`.
 * - Remboursements : conservés à leur `refundDate` pour la trésorerie réelle et
 *   affectés scolairement aux échéances/crédits concernés sans double déduction.
 */
export function computeSchoolCycleUnifiedSummary(params: {
  cycles: ReadonlyArray<TreasuryPeriod>;
  invoices: ReadonlyArray<Invoice>;
  payments: ReadonlyArray<Payment>;
  paymentAllocations: ReadonlyArray<PaymentAllocation>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  expenses: ReadonlyArray<Expense>;
  refunds: ReadonlyArray<Refund>;
  /** Plage optionnelle sur les dates effectives (utilisée pour filtrer sur une année scolaire ou un cycle). */
  rangeStartDate?: string;
  rangeEndDate?: string;
}): SchoolCycleUnifiedSummary {
  const {
    cycles,
    invoices,
    payments,
    paymentAllocations,
    otherRevenues,
    expenses,
    refunds,
    rangeStartDate,
    rangeEndDate,
  } = params;

  const inRange = (d?: string) => {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    if (rangeStartDate && d < rangeStartDate) return false;
    if (rangeEndDate && d > rangeEndDate) return false;
    return true;
  };

  const cycleByKey = new Map<string, TreasuryPeriod>(cycles.map((c) => [c.key, c]));
  const invoiceById = new Map(invoices.map((inv) => [inv.id, inv]));
  const paymentById = new Map(payments.map((p) => [p.id, p]));

  const allocsByPayment = new Map<string, PaymentAllocation[]>();
  for (const alloc of paymentAllocations) {
    if (alloc.amountAllocated <= 0) continue;
    const list = allocsByPayment.get(alloc.paymentId);
    if (list) list.push(alloc);
    else allocsByPayment.set(alloc.paymentId, [alloc]);
  }

  interface MutableBucket {
    period: TreasuryPeriod;
    tuitionGrossByCycleEnd: number;
    tuitionRefundsOnCycle: number;
    paymentIds: Set<string>;
    otherRevenueInflows: number;
    otherRevenuesCount: number;
    expenseOutflows: number;
    expensesCount: number;
    refundOutflowsByDate: number;
    refundDateCount: number;
    catMap: Map<string, { amount: number; count: number }>;
  }

  const buckets = new Map<string, MutableBucket>();
  const ensureBucket = (period: TreasuryPeriod): MutableBucket => {
    const existing = buckets.get(period.key);
    if (existing) return existing;
    const created: MutableBucket = {
      period,
      tuitionGrossByCycleEnd: 0,
      tuitionRefundsOnCycle: 0,
      paymentIds: new Set(),
      otherRevenueInflows: 0,
      otherRevenuesCount: 0,
      expenseOutflows: 0,
      expensesCount: 0,
      refundOutflowsByDate: 0,
      refundDateCount: 0,
      catMap: new Map(),
    };
    buckets.set(period.key, created);
    return created;
  };

  for (const c of cycles) ensureBucket(c);

  const resolveCycleForDate = (isoDate: string): TreasuryPeriod => {
    const resolved = resolveTreasuryPeriodForDate(isoDate);
    return cycleByKey.get(resolved.key) || resolved;
  };

  // 1. Écolages encaissés : ventilation stricte par cycleEndDate via paymentAllocations
  let unallocatedOverpaymentTotal = 0;
  let unlinkedTuitionTotal = 0;
  let totalTuitionInflows = 0;

  for (const p of payments) {
    if (p.status !== 'valide' || p.amountCashReceived <= 0 || !inRange(p.paymentDate)) continue;
    totalTuitionInflows += p.amountCashReceived;

    const overpayCash = Math.min(p.amountCashReceived, Math.max(0, p.overpaymentCreditGenerated || 0));
    const cashForAllocs = p.amountCashReceived - overpayCash;
    unallocatedOverpaymentTotal += overpayCash;
    if (cashForAllocs <= 0) continue;

    const realAllocs = allocsByPayment.get(p.id) || [];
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
        if (share <= 0) continue;
        const inv = invoiceById.get(alloc.invoiceId);
        const attrDate =
          inv && inv.cycleEndDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleEndDate)
            ? inv.cycleEndDate
            : inv && inv.cycleStartDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleStartDate)
              ? inv.cycleStartDate
              : '';
        if (attrDate) {
          const b = ensureBucket(resolveCycleForDate(attrDate));
          b.tuitionGrossByCycleEnd += share;
          b.paymentIds.add(p.id);
        } else {
          unlinkedTuitionTotal += share;
        }
      }
    } else if (p.primaryInvoiceId) {
      const inv = invoiceById.get(p.primaryInvoiceId);
      const attrDate =
        inv && inv.cycleEndDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleEndDate)
          ? inv.cycleEndDate
          : inv && inv.cycleStartDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleStartDate)
            ? inv.cycleStartDate
            : '';
      if (attrDate) {
        const b = ensureBucket(resolveCycleForDate(attrDate));
        b.tuitionGrossByCycleEnd += cashForAllocs;
        b.paymentIds.add(p.id);
      } else {
        unlinkedTuitionTotal += cashForAllocs;
      }
    } else {
      unlinkedTuitionTotal += cashForAllocs;
    }
  }

  // 2. Autres recettes : rattachées au cycle scolaire contenant leur revenueDate
  let totalOtherRevenueInflows = 0;
  for (const r of otherRevenues) {
    if (r.status !== 'validee' || r.amount <= 0 || !inRange(r.revenueDate)) continue;
    totalOtherRevenueInflows += r.amount;
    const b = ensureBucket(resolveCycleForDate(r.revenueDate));
    b.otherRevenueInflows += r.amount;
    b.otherRevenuesCount += 1;
  }

  // 3. Dépenses validées : rattachées au cycle scolaire contenant leur expenseDate
  let totalExpenseOutflows = 0;
  for (const exp of expenses) {
    if (exp.status !== 'validee' || exp.amount <= 0 || !inRange(exp.expenseDate)) continue;
    totalExpenseOutflows += exp.amount;
    const b = ensureBucket(resolveCycleForDate(exp.expenseDate));
    b.expenseOutflows += exp.amount;
    b.expensesCount += 1;
    const cat = exp.category.trim() || 'Autres dépenses';
    const prev = b.catMap.get(cat);
    if (prev) {
      prev.amount += exp.amount;
      prev.count += 1;
    } else {
      b.catMap.set(cat, { amount: exp.amount, count: 1 });
    }
  }

  // 4. Remboursements : date réelle (refundDate) pour la caisse + incidence scolaire sans double déduction
  let totalRefundOutflows = 0;
  let unallocatedOverpaymentRefunds = 0;
  const refundsByPayment = new Map<string, number>();

  for (const ref of refunds) {
    if (ref.amount <= 0 || !inRange(ref.refundDate)) continue;
    totalRefundOutflows += ref.amount;
    const bDate = ensureBucket(resolveCycleForDate(ref.refundDate));
    bDate.refundOutflowsByDate += ref.amount;
    bDate.refundDateCount += 1;
    refundsByPayment.set(ref.paymentId, (refundsByPayment.get(ref.paymentId) || 0) + ref.amount);
  }

  for (const [paymentId, refundSum] of refundsByPayment.entries()) {
    const pay = paymentById.get(paymentId);
    if (!pay) continue;
    const overpay = Math.max(0, pay.overpaymentCreditGenerated || 0);
    const overpayPortion = Math.min(refundSum, overpay);
    unallocatedOverpaymentRefunds += overpayPortion;
    const allocPool = Math.max(0, refundSum - overpayPortion);
    if (allocPool <= 0) continue;

    const realAllocs = (allocsByPayment.get(paymentId) || []).filter(
      (a) => a.allocationSource === 'payment' && a.amountAllocated > 0
    );
    const fallbackAllocs =
      realAllocs.length > 0
        ? realAllocs
        : pay.primaryInvoiceId
          ? [
              {
                id: `legacy_${pay.id}`,
                invoiceId: pay.primaryInvoiceId,
                amountAllocated: Math.max(0, pay.amountCashReceived - overpay),
              },
            ]
          : [];
    const dist = distributeRefundAcrossAllocations(
      fallbackAllocs.map((a) => ({ id: a.id, amount: a.amountAllocated })),
      allocPool
    );
    for (const a of fallbackAllocs) {
      const share = dist.get(a.id) || 0;
      if (share <= 0) continue;
      const inv = invoiceById.get(a.invoiceId);
      const attrDate =
        inv && inv.cycleEndDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleEndDate)
          ? inv.cycleEndDate
          : inv && inv.cycleStartDate && /^\d{4}-\d{2}-\d{2}$/.test(inv.cycleStartDate)
            ? inv.cycleStartDate
            : '';
      if (attrDate) {
        const b = ensureBucket(resolveCycleForDate(attrDate));
        b.tuitionRefundsOnCycle += share;
      }
    }
  }

  const rows: SchoolCycleUnifiedRow[] = Array.from(buckets.values())
    .sort((a, b) => b.period.startDate.localeCompare(a.period.startDate))
    .map((b) => {
      const tuitionNetOnCycle = Math.max(0, b.tuitionGrossByCycleEnd - b.tuitionRefundsOnCycle);
      const totalIn = b.tuitionGrossByCycleEnd + b.otherRevenueInflows;
      const totalOut = b.expenseOutflows + b.tuitionRefundsOnCycle;
      const expenseByCategory: CycleExpenseCategoryRow[] = Array.from(b.catMap.entries())
        .map(([category, val]) => ({ category, amount: val.amount, count: val.count }))
        .sort((a, b2) => b2.amount - a.amount || a.category.localeCompare(b2.category, 'fr'));
      return {
        period: b.period,
        shortLabel: getShortSchoolCycleLabel(b.period),
        tuitionGrossByCycleEnd: b.tuitionGrossByCycleEnd,
        tuitionRefundsOnCycle: b.tuitionRefundsOnCycle,
        tuitionNetOnCycle,
        tuitionPaymentsCount: b.paymentIds.size,
        otherRevenueInflows: b.otherRevenueInflows,
        otherRevenuesCount: b.otherRevenuesCount,
        totalInflows: totalIn,
        expenseOutflows: b.expenseOutflows,
        expensesCount: b.expensesCount,
        refundOutflowsByDate: b.refundOutflowsByDate,
        totalOutflows: totalOut,
        netCycleResult: tuitionNetOnCycle + b.otherRevenueInflows - b.expenseOutflows,
        inflowsCount: b.paymentIds.size + b.otherRevenuesCount,
        outflowsCount: b.expensesCount + b.refundDateCount,
        expenseByCategory,
      };
    });

  const totalInflows = totalTuitionInflows + totalOtherRevenueInflows;
  const totalOutflows = totalExpenseOutflows + totalRefundOutflows;

  return {
    rows,
    unallocatedOverpaymentTotal,
    unlinkedTuitionTotal,
    unallocatedOverpaymentRefunds,
    totalTuitionInflows,
    totalOtherRevenueInflows,
    totalInflows,
    totalExpenseOutflows,
    totalRefundOutflows,
    totalOutflows,
    netBalance: totalInflows - totalOutflows,
  };
}

export type CycleConcordanceCategory =
  | 'recette_scolaire'
  | 'autre_recette'
  | 'depense'
  | 'remboursement'
  | 'credit_trop_percu'
  | 'paiement_annule';

export type CycleConcordanceSeverity = 'ok' | 'info' | 'warning' | 'error';

export interface CycleConcordanceRow {
  id: string;
  category: CycleConcordanceCategory;
  operation: string;
  amount: number;
  date: string;
  currentCycleLabel: string;
  expectedCycleLabel: string;
  anomaly: string;
  justification: string;
  severity: CycleConcordanceSeverity;
  studentId?: string;
}

export interface CycleConcordanceCategorySummary {
  key: 'school_revenues' | 'other_revenues' | 'expenses' | 'refunds' | 'overpayments' | 'student_credits';
  label: string;
  historyTotal: number;
  cyclesSum: number;
  unassignedTotal: number;
  delta: number;
  isConcordant: boolean;
}

export interface CycleConcordanceRollup {
  period: TreasuryPeriod;
  shortLabel: string;
  expectedTuition: number;
  settledTuitionGross: number;
  refundedOnCycle: number;
  settledTuitionNet: number;
  otherRevenues: number;
  expenses: number;
  refundsCash: number;
  netAccountingResult: number;
}

export interface CycleConcordanceAuditReport {
  rows: CycleConcordanceRow[];
  categories: CycleConcordanceCategorySummary[];
  byCycle: CycleConcordanceRollup[];
  totalOperations: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  okCount: number;
  isFullyConcordant: boolean;
  cashInflowsHistory: number;
  cashInflowsAllocatedToCycles: number;
  cashInflowsUnallocated: number;
  cashInflowsDelta: number;
}

function isValidIsoDate(d?: string | null): d is string {
  return Boolean(d && /^\d{4}-\d{2}-\d{2}$/.test(d.trim().slice(0, 10)));
}

function formatPeriodLabelSafe(isoDate?: string | null): string {
  if (!isValidIsoDate(isoDate)) return 'Date invalide';
  const clean = isoDate.trim().slice(0, 10);
  const p = resolveTreasuryPeriodForDate(clean);
  if (p.isLegacyPreCycle) return `Pré-cycle (< 01/09/2026)`;
  return getShortSchoolCycleLabel(p);
}

/**
 * Audit en lecture seule de la concordance et du rattachement des recettes et dépenses par cycle scolaire.
 *
 * Règle unifiée vérifiée :
 * - Recettes scolaires : rattachées au cycle scolaire contenant `invoice.cycleEndDate` (jamais `paymentDate` ni `cycleStartDate`).
 * - Autres recettes : rattachées au cycle scolaire contenant `revenue.revenueDate`.
 * - Dépenses : rattachées au cycle scolaire contenant `expense.expenseDate` (jamais réparties artificiellement).
 * - Trésorerie réelle : conservée intacte sur les dates effectives d'encaissement / décaissement.
 * - Remboursements : suivis en trésorerie à `refundDate` et imputés aux affectations après absorption du trop-perçu.
 * - Crédits / trop-perçus non affectés : suivis hors cycles pour éviter tout double comptage.
 */
export function auditCycleAttributionConcordance(params: {
  invoices: ReadonlyArray<Invoice>;
  payments: ReadonlyArray<Payment>;
  paymentAllocations: ReadonlyArray<PaymentAllocation>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  expenses: ReadonlyArray<Expense>;
  refunds: ReadonlyArray<Refund>;
  studentCredits?: ReadonlyArray<StudentCredit>;
  students?: ReadonlyArray<Pick<Student, 'id' | 'firstName' | 'lastName'>>;
}): CycleConcordanceAuditReport {
  const {
    invoices,
    payments,
    paymentAllocations,
    otherRevenues,
    expenses,
    refunds,
    studentCredits = [],
    students = [],
  } = params;

  const studentNameById = new Map<string, string>(
    students.map((s) => [s.id, `${s.lastName.toUpperCase()} ${s.firstName}`.trim()])
  );
  const invoiceById = new Map<string, Invoice>(invoices.map((i) => [i.id, i]));
  const paymentById = new Map<string, Payment>(payments.map((p) => [p.id, p]));

  const rows: CycleConcordanceRow[] = [];
  const cycleMap = new Map<string, CycleConcordanceRollup>();

  const ensureCycle = (period: TreasuryPeriod): CycleConcordanceRollup => {
    const existing = cycleMap.get(period.key);
    if (existing) return existing;
    const created: CycleConcordanceRollup = {
      period,
      shortLabel: getShortSchoolCycleLabel(period),
      expectedTuition: 0,
      settledTuitionGross: 0,
      refundedOnCycle: 0,
      settledTuitionNet: 0,
      otherRevenues: 0,
      expenses: 0,
      refundsCash: 0,
      netAccountingResult: 0,
    };
    cycleMap.set(period.key, created);
    return created;
  };

  // 1. Recenser les échéances attendues par cycle (cycleEndDate)
  for (const inv of invoices) {
    if (inv.status === 'annulee') continue;
    if (!isValidIsoDate(inv.cycleEndDate)) continue;
    const p = resolveTreasuryPeriodForDate(inv.cycleEndDate.slice(0, 10));
    if (p.isLegacyPreCycle) continue;
    ensureCycle(p).expectedTuition += inv.amountDue;
  }

  // 2. Préparer les affectations effectives (réelles + fallback rétrocompatible primaryInvoiceId)
  const realAllocsByPayment = new Map<string, PaymentAllocation[]>();
  for (const alloc of paymentAllocations) {
    const list = realAllocsByPayment.get(alloc.paymentId);
    if (list) list.push(alloc);
    else realAllocsByPayment.set(alloc.paymentId, [alloc]);
  }

  const effectiveAllocs: Array<PaymentAllocation & { isFallback: boolean }> = paymentAllocations.map(
    (a) => ({ ...a, isFallback: false })
  );
  for (const pay of payments) {
    if (pay.status !== 'valide') continue;
    if ((realAllocsByPayment.get(pay.id) || []).length > 0) continue;
    if (!pay.primaryInvoiceId) continue;
    const targetInv = invoiceById.get(pay.primaryInvoiceId);
    if (!targetInv || targetInv.status === 'annulee') continue;
    const inferredAmount = Math.max(0, Math.min(targetInv.amountDue, pay.totalSettled));
    if (inferredAmount <= 0) continue;
    const fallbackAlloc = {
      id: `legacy_alloc_${pay.id}`,
      tenantId: pay.tenantId,
      paymentId: pay.id,
      invoiceId: targetInv.id,
      studentId: pay.studentId,
      amountAllocated: inferredAmount,
      allocationSource: 'payment' as const,
      deviceId: pay.deviceId,
      isFallback: true,
    };
    effectiveAllocs.push(fallbackAlloc);
    realAllocsByPayment.set(pay.id, [fallbackAlloc]);
  }

  // Détection de doublons d'allocations (même paymentId + invoiceId + amountAllocated)
  const allocSignatureCounts = new Map<string, number>();
  for (const alloc of effectiveAllocs) {
    const pay = paymentById.get(alloc.paymentId);
    if (!pay || pay.status !== 'valide') continue;
    const sig = `${alloc.paymentId}|${alloc.invoiceId}|${alloc.amountAllocated}`;
    allocSignatureCounts.set(sig, (allocSignatureCounts.get(sig) || 0) + 1);
  }

  // Remboursements par paiement & part imputée sur chaque affectation
  const refundSumByPayment = new Map<string, number>();
  for (const ref of refunds) {
    refundSumByPayment.set(ref.paymentId, (refundSumByPayment.get(ref.paymentId) || 0) + ref.amount);
  }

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

  // Totaux de concordance — recettes scolaires affectées
  let schoolHistoryGross = 0;
  let schoolCyclesGross = 0;
  let schoolUnassignedGross = 0;
  const grossByInvoice = new Map<string, number>();

  for (const alloc of effectiveAllocs) {
    const pay = paymentById.get(alloc.paymentId);
    const inv = invoiceById.get(alloc.invoiceId);
    const stuName = studentNameById.get(alloc.studentId) || '';
    const opLabel = `${pay ? pay.receiptNumber : alloc.paymentId}${inv ? ` → ${inv.invoiceNumber}` : ''}${stuName ? ` (${stuName})` : ''}`;

    if (!pay) {
      schoolHistoryGross += alloc.amountAllocated;
      schoolUnassignedGross += alloc.amountAllocated;
      rows.push({
        id: `alloc_orphan_pay_${alloc.id}`,
        category: 'recette_scolaire',
        operation: opLabel,
        amount: alloc.amountAllocated,
        date: '',
        currentCycleLabel: inv ? formatPeriodLabelSafe(inv.cycleStartDate) : 'Inconnu',
        expectedCycleLabel: 'À vérifier (paiement introuvable)',
        anomaly: 'Allocation sans paiement d’origine',
        justification: 'Aucun document paiement correspondant trouvé ; affectation non intégrée aux cycles.',
        severity: 'error',
        studentId: alloc.studentId,
      });
      continue;
    }

    if (pay.status === 'annule') {
      rows.push({
        id: `alloc_cancelled_${alloc.id}`,
        category: 'paiement_annule',
        operation: opLabel,
        amount: alloc.amountAllocated,
        date: pay.paymentDate,
        currentCycleLabel: inv ? formatPeriodLabelSafe(inv.cycleStartDate) : 'Exclu',
        expectedCycleLabel: 'Exclu (paiement annulé)',
        anomaly: 'Paiement annulé avec allocation résiduelle',
        justification: 'Exclu des totaux des cycles et de la trésorerie réelle ; historique conservé.',
        severity: 'info',
        studentId: pay.studentId,
      });
      continue;
    }

    schoolHistoryGross += alloc.amountAllocated;

    if (!inv || inv.status === 'annulee') {
      schoolUnassignedGross += alloc.amountAllocated;
      rows.push({
        id: `alloc_orphan_inv_${alloc.id}`,
        category: 'recette_scolaire',
        operation: opLabel,
        amount: alloc.amountAllocated,
        date: pay.paymentDate,
        currentCycleLabel: 'Orphelin',
        expectedCycleLabel: 'À vérifier (échéance manquante/annulée)',
        anomaly: !inv ? 'Allocation vers échéance introuvable' : 'Allocation vers échéance annulée',
        justification: 'Échéance absente ou annulée ; non affectée à un cycle scolaire afin d’éviter toute fausse ventilation.',
        severity: 'error',
        studentId: pay.studentId,
      });
      continue;
    }

    const hasValidEnd = isValidIsoDate(inv.cycleEndDate);
    if (!hasValidEnd) {
      schoolUnassignedGross += alloc.amountAllocated;
      rows.push({
        id: `alloc_bad_end_${alloc.id}`,
        category: 'recette_scolaire',
        operation: opLabel,
        amount: alloc.amountAllocated,
        date: pay.paymentDate,
        currentCycleLabel: formatPeriodLabelSafe(inv.cycleStartDate),
        expectedCycleLabel: 'Date cycleEndDate invalide',
        anomaly: 'Date de fin de cycle absente ou invalide',
        justification: 'Rattachement impossible sur cycleEndDate tant que la date d’échéance n’est pas corrigée.',
        severity: 'error',
        studentId: pay.studentId,
      });
      continue;
    }

    const expectedPeriod = resolveTreasuryPeriodForDate(inv.cycleEndDate.slice(0, 10));
    const legacyStartLabel = formatPeriodLabelSafe(inv.cycleStartDate);
    const expectedLabel = formatPeriodLabelSafe(inv.cycleEndDate);
    const refundedPart = refundedByAllocId.get(alloc.id) || 0;

    if (expectedPeriod.isLegacyPreCycle) {
      schoolUnassignedGross += alloc.amountAllocated;
    } else {
      schoolCyclesGross += alloc.amountAllocated;
      const rollup = ensureCycle(expectedPeriod);
      rollup.settledTuitionGross += alloc.amountAllocated;
      rollup.refundedOnCycle += refundedPart;
      grossByInvoice.set(inv.id, (grossByInvoice.get(inv.id) || 0) + alloc.amountAllocated);
    }

    const sig = `${alloc.paymentId}|${alloc.invoiceId}|${alloc.amountAllocated}`;
    const isDuplicate = (allocSignatureCounts.get(sig) || 0) > 1;
    const differsFromLegacyStart = legacyStartLabel !== expectedLabel;
    const payDateValid = isValidIsoDate(pay.paymentDate);
    const isEarly = payDateValid && isValidIsoDate(inv.cycleStartDate) && pay.paymentDate < inv.cycleStartDate;
    const isLate = payDateValid && pay.paymentDate > inv.cycleEndDate;
    const cashDiffersFromCycle =
      payDateValid && resolveTreasuryPeriodForDate(pay.paymentDate.slice(0, 10)).key !== expectedPeriod.key;

    let severity: CycleConcordanceSeverity = 'ok';
    const anomalies: string[] = [];
    const payAllocsCount = (realAllocsByPayment.get(pay.id) || []).length;
    const isMultiInvoice = payAllocsCount > 1;
    const isCreditOnly = pay.amountCashReceived <= 0 && pay.creditApplied > 0;
    const notes: string[] = [
      `Cycle élève : ${inv.cycleStartDate} → ${inv.cycleEndDate} (${expectedLabel}).`,
    ];
    if (isMultiInvoice) {
      notes.push(`Paiement multi-échéances (${payAllocsCount} échéances).`);
    }
    if (isCreditOnly) {
      notes.push(`Réglé par crédit élève (0 FCFA de nouvelle entrée en trésorerie).`);
    }

    if (isDuplicate) {
      severity = 'error';
      anomalies.push('Doublon potentiel d’allocation (même reçu, échéance et montant)');
    }
    if (alloc.isFallback) {
      if (severity !== 'error') severity = 'warning';
      anomalies.push('Paiement sans document paymentAllocations (reconstitué via primaryInvoiceId)');
    }
    if (expectedPeriod.isLegacyPreCycle) {
      if (severity !== 'error') severity = 'warning';
      anomalies.push('Échéance antérieure au calendrier officiel (01/09/2026)');
    }
    if (differsFromLegacyStart) {
      if (severity === 'ok') severity = 'warning';
      anomalies.push(`Ancien rattachement sur cycleStartDate (${legacyStartLabel}) ≠ cycleEndDate (${expectedLabel})`);
      notes.push(`Corrigé : rattaché à la fin du cycle individuel (${expectedLabel}) et non au début (${legacyStartLabel}).`);
    }
    if (isEarly) {
      if (severity === 'ok') severity = 'info';
      notes.push(`Paiement anticipé (encaissé le ${pay.paymentDate}, avant le début du cycle élève ${inv.cycleStartDate}).`);
    } else if (isLate) {
      if (severity === 'ok') severity = 'info';
      notes.push(`Paiement tardif (encaissé le ${pay.paymentDate}, après l’échéance ${inv.cycleEndDate}).`);
    } else if (cashDiffersFromCycle && payDateValid) {
      if (severity === 'ok') severity = 'info';
      notes.push(`Encaissé sur ${formatPeriodLabelSafe(pay.paymentDate)} (conservé en trésorerie réelle à cette date).`);
    } else {
      notes.push(`Paiement à date normale (encaissé le ${pay.paymentDate}).`);
    }
    if (refundedPart > 0) {
      notes.push(`Remboursement imputé : −${refundedPart} FCFA.`);
    }

    rows.push({
      id: `alloc_${alloc.id}`,
      category: 'recette_scolaire',
      operation: opLabel,
      amount: alloc.amountAllocated,
      date: pay.paymentDate,
      currentCycleLabel: legacyStartLabel,
      expectedCycleLabel: expectedLabel,
      anomaly: anomalies.length > 0 ? anomalies.join(' · ') : 'Aucune anomalie',
      justification: notes.join(' '),
      severity,
      studentId: pay.studentId,
    });
  }

  // 2b. Paiements valides sans aucune affectation, incohérence refundedAmount vs docs refunds,
  //     et trop-perçu déjà consommé avant remboursement (zéro angle mort !)
  const creditsBySourcePayment = new Map<string, StudentCredit[]>();
  for (const c of studentCredits) {
    const list = creditsBySourcePayment.get(c.sourcePaymentId);
    if (list) list.push(c);
    else creditsBySourcePayment.set(c.sourcePaymentId, [c]);
  }
  for (const pay of payments) {
    if (pay.status !== 'valide') continue;
    const stuName = studentNameById.get(pay.studentId) || '';
    const opLabel = `Paiement ${pay.receiptNumber}${stuName ? ` (${stuName})` : ''}`;
    const overpay = Math.max(0, pay.overpaymentCreditGenerated || 0);
    const cashForAllocs = Math.max(0, pay.amountCashReceived - overpay);
    const hasEffectiveAlloc = (realAllocsByPayment.get(pay.id) || []).length > 0;

    if (cashForAllocs > 0 && !hasEffectiveAlloc) {
      rows.push({
        id: `pay_unlinked_${pay.id}`,
        category: 'recette_scolaire',
        operation: opLabel,
        amount: cashForAllocs,
        date: pay.paymentDate,
        currentCycleLabel: 'Non affecté',
        expectedCycleLabel: 'À affecter à une échéance',
        anomaly: 'Encaissement valide sans affectation ni primaryInvoiceId valide',
        justification: 'Présent en trésorerie réelle à paymentDate mais absent des cycles scolaires ; vérifier l’affectation ou le crédit élève.',
        severity: 'error',
        studentId: pay.studentId,
      });
    }

    const recordedRefund = Math.max(0, pay.refundedAmount || 0);
    const docsRefundSum = refundSumByPayment.get(pay.id) || 0;
    if (recordedRefund !== docsRefundSum) {
      rows.push({
        id: `pay_refund_mismatch_${pay.id}`,
        category: 'remboursement',
        operation: opLabel,
        amount: Math.abs(recordedRefund - docsRefundSum),
        date: pay.paymentDate,
        currentCycleLabel: 'Compteur paiement',
        expectedCycleLabel: 'Somme des reçus de remboursement',
        anomaly: `Écart entre refundedAmount (${recordedRefund} FCFA) et les documents refunds (${docsRefundSum} FCFA)`,
        justification: 'Vérifier les reçus de remboursement associés afin d’éviter toute sous- ou sur-déduction.',
        severity: 'error',
        studentId: pay.studentId,
      });
    }

    const totalRefunded = Math.max(recordedRefund, docsRefundSum);
    if (overpay > 0 && totalRefunded > 0) {
      const linkedCredits = creditsBySourcePayment.get(pay.id) || [];
      const consumedBeforeRefund = linkedCredits.some(
        (c) => (c.remainingAmount || 0) < (c.initialAmount || 0)
      );
      if (consumedBeforeRefund) {
        rows.push({
          id: `pay_credit_spent_refund_${pay.id}`,
          category: 'remboursement',
          operation: opLabel,
          amount: totalRefunded,
          date: pay.paymentDate,
          currentCycleLabel: 'Trop-perçu absorbé',
          expectedCycleLabel: 'Vérification manuelle requise',
          anomaly: 'Trop-perçu partiellement consommé avant le remboursement',
          justification: 'Le moteur absorbe d’abord overpaymentCreditGenerated ; vérifier que le remboursement ne devrait pas réduire davantage le cycle initial.',
          severity: 'warning',
          studentId: pay.studentId,
        });
      }
    }
  }

  // Vérifier si une échéance reçoit plus d'allocations brutes que son montant dû (plafonnement silencieux)
  for (const [invoiceId, gross] of grossByInvoice.entries()) {
    const inv = invoiceById.get(invoiceId);
    if (!inv || gross <= inv.amountDue) continue;
    const stuName = studentNameById.get(inv.studentId) || '';
    rows.push({
      id: `inv_overalloc_${inv.id}`,
      category: 'recette_scolaire',
      operation: `Échéance ${inv.invoiceNumber}${stuName ? ` (${stuName})` : ''}`,
      amount: gross - inv.amountDue,
      date: inv.cycleEndDate,
      currentCycleLabel: formatPeriodLabelSafe(inv.cycleEndDate),
      expectedCycleLabel: formatPeriodLabelSafe(inv.cycleEndDate),
      anomaly: `Sur-affectation détectée (${gross} FCFA affectés pour ${inv.amountDue} FCFA dus)`,
      justification: 'Le suivi par cycle plafonne le réglé net au montant dû ; vérifier les allocations dupliquées ou un trop-perçu.',
      severity: 'error',
      studentId: inv.studentId,
    });
  }

  // 3. Trop-perçus générés / crédits élèves non affectés (hors cycles, zéro double comptage)
  let overpayTotal = 0;
  let creditAppliedTotal = 0;
  let refundAbsorbedByOverpayTotal = 0;
  for (const pay of payments) {
    if (pay.status !== 'valide') continue;
    const overpay = Math.max(0, pay.overpaymentCreditGenerated || 0);
    creditAppliedTotal += Math.max(0, pay.creditApplied || 0);
    if (overpay <= 0) continue;
    overpayTotal += overpay;
    const totalRefunded = Math.max(
      Math.max(0, pay.refundedAmount || 0),
      refundSumByPayment.get(pay.id) || 0
    );
    refundAbsorbedByOverpayTotal += Math.min(totalRefunded, overpay);
    const stuName = studentNameById.get(pay.studentId) || '';
    rows.push({
      id: `overpay_${pay.id}`,
      category: 'credit_trop_percu',
      operation: `Trop-perçu ${pay.receiptNumber}${stuName ? ` (${stuName})` : ''}`,
      amount: overpay,
      date: pay.paymentDate,
      currentCycleLabel: 'Hors cycles (crédit élève)',
      expectedCycleLabel: 'Hors cycles (crédit élève)',
      anomaly: 'Trop-perçu conservé en crédit non affecté',
      justification: 'Déjà inclus en trésorerie réelle à la date d’encaissement ; jamais affecté ni recompté dans un cycle tant qu’il n’est pas utilisé.',
      severity: 'info',
      studentId: pay.studentId,
    });
  }

  const availableCreditsTotal = computeUnallocatedStudentCreditTotal(studentCredits);
  const expectedNetCreditBalance = Math.max(
    0,
    overpayTotal - creditAppliedTotal - refundAbsorbedByOverpayTotal
  );
  const activeCreditSigCounts = new Map<string, number>();
  for (const c of studentCredits) {
    if (c.status === 'disponible' && c.remainingAmount > 0) {
      const sig = `${c.sourcePaymentId}|${c.initialAmount}|${c.status}`;
      activeCreditSigCounts.set(sig, (activeCreditSigCounts.get(sig) || 0) + 1);
    }
  }
  for (const c of studentCredits) {
    const isActive = c.status === 'disponible' && c.remainingAmount > 0;
    const sourcePay = paymentById.get(c.sourcePaymentId);
    const stuName = studentNameById.get(c.studentId) || '';
    const opLabel = `Crédit ${c.id}${stuName ? ` (${stuName})` : ''}${sourcePay ? ` · ${sourcePay.receiptNumber}` : ''}`;
    if (!isActive) continue;

    const sig = `${c.sourcePaymentId}|${c.initialAmount}|${c.status}`;
    const isDup = (activeCreditSigCounts.get(sig) || 0) > 1;
    const anomalies: string[] = [];
    let severity: CycleConcordanceSeverity = 'info';
    let justification =
      'Crédit disponible en attente d’affectation (déjà inclus dans les encaissements réels du paiement source, jamais recompté dans un cycle).';

    if (!sourcePay) {
      anomalies.push(`Paiement source introuvable (${c.sourcePaymentId})`);
      justification =
        'Document studentCredits orphelin : vérifiez s’il provient d’un import, d’un test ou d’un paiement supprimé.';
      severity = 'error';
    } else if (sourcePay.status === 'annule') {
      if (sourcePay.creditApplied > 0 && c.initialAmount <= sourcePay.creditApplied) {
        anomalies.push('Crédit restauré après annulation d’un paiement par crédit');
        justification = `Le paiement annulé ${sourcePay.receiptNumber} avait utilisé ${sourcePay.creditApplied} FCFA de crédit ; ce crédit a été recréé pour restituer ce solde.`;
        severity = 'info';
      } else {
        anomalies.push('Crédit actif lié à un paiement annulé');
        justification = `Le paiement ${sourcePay.receiptNumber} est annulé mais ce crédit est resté « disponible » (${c.remainingAmount} FCFA).`;
        severity = 'error';
      }
    } else {
      const payOverpay = Math.max(0, sourcePay.overpaymentCreditGenerated || 0);
      if (payOverpay === 0) {
        anomalies.push('Crédit actif lié à un paiement sans trop-perçu enregistré');
        justification = `Le paiement valide ${sourcePay.receiptNumber} indique overpaymentCreditGenerated = 0 FCFA.`;
        severity = 'error';
      } else if (c.initialAmount > payOverpay) {
        anomalies.push(
          `Crédit initial (${c.initialAmount} FCFA) supérieur au trop-perçu du paiement (${payOverpay} FCFA)`
        );
        justification = `Vérifiez le document studentCredits ${c.id} par rapport au reçu ${sourcePay.receiptNumber}.`;
        severity = 'error';
      }
    }

    if (isDup) {
      anomalies.push('Doublon potentiel : plusieurs crédits actifs identiques pour ce paiement');
      justification =
        'Plusieurs documents studentCredits disponibles partagent le même paiement source et le même montant initial.';
      severity = 'error';
    }

    rows.push({
      id: `credit_doc_${c.id}`,
      category: 'credit_trop_percu',
      operation: opLabel,
      amount: c.remainingAmount,
      date: sourcePay?.paymentDate || '',
      currentCycleLabel: 'Hors cycles (crédit élève)',
      expectedCycleLabel: 'Hors cycles (crédit élève)',
      anomaly:
        anomalies.length > 0
          ? anomalies.join(' · ')
          : 'Crédit disponible conforme (en attente d’affectation)',
      justification,
      severity,
      studentId: c.studentId,
    });
  }

  if (availableCreditsTotal !== expectedNetCreditBalance) {
    rows.push({
      id: 'credits_balance_mismatch',
      category: 'credit_trop_percu',
      operation: 'Écart crédits élèves disponibles vs trop-perçus nets des paiements',
      amount: Math.abs(availableCreditsTotal - expectedNetCreditBalance),
      date: '',
      currentCycleLabel: `Crédits disponibles (${availableCreditsTotal} FCFA)`,
      expectedCycleLabel: `Net théorique (${expectedNetCreditBalance} FCFA)`,
      anomaly: `Écart de ${availableCreditsTotal - expectedNetCreditBalance} FCFA entre studentCredits disponibles (${availableCreditsTotal} FCFA) et les trop-perçus nets valides (${expectedNetCreditBalance} FCFA)`,
      justification: `Trop-perçus valides (${overpayTotal} FCFA) − crédits utilisés (${creditAppliedTotal} FCFA) − trop-perçus absorbés par remboursement (${refundAbsorbedByOverpayTotal} FCFA) = ${expectedNetCreditBalance} FCFA. Inspectez les lignes « Crédit ... » en erreur ci-dessus.`,
      severity: 'error',
    });
  }

  if (availableCreditsTotal > 0) {
    rows.push({
      id: 'credits_remaining_summary',
      category: 'credit_trop_percu',
      operation: 'Solde global des crédits élèves disponibles',
      amount: availableCreditsTotal,
      date: '',
      currentCycleLabel: 'Hors cycles (crédit élève)',
      expectedCycleLabel: 'Hors cycles (crédit élève)',
      anomaly: 'Crédits en attente d’affectation',
      justification: 'Solde non encore rattaché à un cycle scolaire ; sera compté dans le cycle de la future échéance lors de son utilisation.',
      severity: 'info',
    });
  }

  // 4. Autres recettes (rattachées à revenueDate)
  let otherRevHistory = 0;
  let otherRevCycles = 0;
  let otherRevUnassigned = 0;
  const otherRevSigCounts = new Map<string, number>();
  for (const r of otherRevenues) {
    if (r.status !== 'validee') continue;
    const sig = `${r.revenueDate}|${r.amount}|${r.category.trim().toLowerCase()}|${r.description.trim().toLowerCase()}`;
    otherRevSigCounts.set(sig, (otherRevSigCounts.get(sig) || 0) + 1);
  }
  for (const r of otherRevenues) {
    const opLabel = `${r.reference} · ${r.category} (${r.description})`;
    if (r.status !== 'validee') {
      rows.push({
        id: `othrev_cancelled_${r.id}`,
        category: 'autre_recette',
        operation: opLabel,
        amount: r.amount,
        date: r.revenueDate,
        currentCycleLabel: 'Exclu (annulée)',
        expectedCycleLabel: 'Exclu (annulée)',
        anomaly: 'Autre recette annulée',
        justification: 'Exclue des cycles et de la trésorerie réelle ; conservée dans l’historique.',
        severity: 'info',
      });
      continue;
    }
    otherRevHistory += r.amount;
    if (!isValidIsoDate(r.revenueDate)) {
      otherRevUnassigned += r.amount;
      rows.push({
        id: `othrev_bad_date_${r.id}`,
        category: 'autre_recette',
        operation: opLabel,
        amount: r.amount,
        date: r.revenueDate || '',
        currentCycleLabel: 'Date invalide',
        expectedCycleLabel: 'Date invalide',
        anomaly: 'Date de recette invalide ou manquante',
        justification: 'Impossible de rattacher cette recette à une période scolaire tant que la date n’est pas corrigée.',
        severity: 'error',
      });
      continue;
    }
    const p = resolveTreasuryPeriodForDate(r.revenueDate.slice(0, 10));
    const label = formatPeriodLabelSafe(r.revenueDate);
    if (p.isLegacyPreCycle) {
      otherRevUnassigned += r.amount;
    } else {
      otherRevCycles += r.amount;
      ensureCycle(p).otherRevenues += r.amount;
    }
    const sig = `${r.revenueDate}|${r.amount}|${r.category.trim().toLowerCase()}|${r.description.trim().toLowerCase()}`;
    const isDup = (otherRevSigCounts.get(sig) || 0) > 1;
    rows.push({
      id: `othrev_${r.id}`,
      category: 'autre_recette',
      operation: opLabel,
      amount: r.amount,
      date: r.revenueDate,
      currentCycleLabel: label,
      expectedCycleLabel: label,
      anomaly: p.isLegacyPreCycle
        ? 'Recette antérieure au 01/09/2026'
        : isDup
          ? 'Doublon potentiel (même date, montant et libellé)'
          : 'Aucune anomalie',
      justification: p.isLegacyPreCycle
        ? 'Hors calendrier officiel 2026–2027 (pré-cycle) ; comptée en trésorerie globale uniquement.'
        : 'Rattachée à la période scolaire de sa date effective de réalisation.',
      severity: p.isLegacyPreCycle || isDup ? 'warning' : 'ok',
    });
  }

  // 5. Dépenses (rattachées strictement à expenseDate, jamais réparties sur cycles élèves)
  let expHistory = 0;
  let expCycles = 0;
  let expUnassigned = 0;
  const expRefCounts = new Map<string, number>();
  const expSigCounts = new Map<string, number>();
  for (const exp of expenses) {
    if (exp.status !== 'validee') continue;
    if (exp.reference) {
      expRefCounts.set(exp.reference, (expRefCounts.get(exp.reference) || 0) + 1);
    }
    const sig = `${exp.expenseDate}|${exp.amount}|${exp.category.trim().toLowerCase()}|${exp.description.trim().toLowerCase()}`;
    expSigCounts.set(sig, (expSigCounts.get(sig) || 0) + 1);
  }
  for (const exp of expenses) {
    const opLabel = `${exp.reference} · ${exp.category} (${exp.description})`;
    if (exp.status !== 'validee') {
      rows.push({
        id: `exp_cancelled_${exp.id}`,
        category: 'depense',
        operation: opLabel,
        amount: exp.amount,
        date: exp.expenseDate,
        currentCycleLabel: 'Exclu (annulée)',
        expectedCycleLabel: 'Exclu (annulée)',
        anomaly: 'Dépense annulée',
        justification: 'Exclue des cycles et de la trésorerie réelle ; conservée dans l’historique.',
        severity: 'info',
      });
      continue;
    }
    expHistory += exp.amount;
    if (!isValidIsoDate(exp.expenseDate)) {
      expUnassigned += exp.amount;
      rows.push({
        id: `exp_bad_date_${exp.id}`,
        category: 'depense',
        operation: opLabel,
        amount: exp.amount,
        date: exp.expenseDate || '',
        currentCycleLabel: 'Date invalide',
        expectedCycleLabel: 'Date invalide',
        anomaly: 'Date de dépense invalide ou manquante',
        justification: 'Impossible de rattacher cette dépense à une période scolaire tant que la date n’est pas corrigée.',
        severity: 'error',
      });
      continue;
    }
    const p = resolveTreasuryPeriodForDate(exp.expenseDate.slice(0, 10));
    const label = formatPeriodLabelSafe(exp.expenseDate);
    if (p.isLegacyPreCycle) {
      expUnassigned += exp.amount;
    } else {
      expCycles += exp.amount;
      ensureCycle(p).expenses += exp.amount;
    }
    const isRefDup = Boolean(exp.reference) && (expRefCounts.get(exp.reference) || 0) > 1;
    const sig = `${exp.expenseDate}|${exp.amount}|${exp.category.trim().toLowerCase()}|${exp.description.trim().toLowerCase()}`;
    const isContentDup = (expSigCounts.get(sig) || 0) > 1;
    const anomalies: string[] = [];
    let severity: CycleConcordanceSeverity = 'ok';
    if (p.isLegacyPreCycle) {
      anomalies.push('Dépense antérieure au 01/09/2026');
      severity = 'warning';
    }
    if (isRefDup) {
      anomalies.push('Référence de dépense dupliquée');
      severity = 'error';
    } else if (isContentDup) {
      anomalies.push('Doublon potentiel (même date, montant, catégorie et libellé)');
      if (severity === 'ok') severity = 'warning';
    }
    rows.push({
      id: `exp_${exp.id}`,
      category: 'depense',
      operation: opLabel,
      amount: exp.amount,
      date: exp.expenseDate,
      currentCycleLabel: label,
      expectedCycleLabel: label,
      anomaly: anomalies.length > 0 ? anomalies.join(' · ') : 'Aucune anomalie',
      justification: p.isLegacyPreCycle
        ? 'Hors calendrier officiel 2026–2027 (pré-cycle) ; comptée en trésorerie réelle uniquement.'
        : 'Rattachée à la période scolaire de sa date de réalisation (01/09–20/09 puis 21→20), sans répartition artificielle.',
      severity,
    });
  }

  // 6. Remboursements (trésorerie réelle à refundDate, contrôle contre paiement d'origine)
  let refHistory = 0;
  let refCycles = 0;
  let refUnassigned = 0;
  for (const ref of refunds) {
    refHistory += ref.amount;
    const pay = paymentById.get(ref.paymentId);
    const stuName = studentNameById.get(ref.studentId) || '';
    const opLabel = `${ref.refundReceiptNumber}${pay ? ` (sur ${pay.receiptNumber})` : ''}${stuName ? ` · ${stuName}` : ''}`;
    if (!isValidIsoDate(ref.refundDate)) {
      refUnassigned += ref.amount;
      rows.push({
        id: `ref_bad_date_${ref.id}`,
        category: 'remboursement',
        operation: opLabel,
        amount: ref.amount,
        date: ref.refundDate || '',
        currentCycleLabel: 'Date invalide',
        expectedCycleLabel: 'Date invalide',
        anomaly: 'Date de remboursement invalide',
        justification: 'Vérifier la date effective de décaissement du remboursement.',
        severity: 'error',
        studentId: ref.studentId,
      });
      continue;
    }
    const p = resolveTreasuryPeriodForDate(ref.refundDate.slice(0, 10));
    const label = formatPeriodLabelSafe(ref.refundDate);
    if (p.isLegacyPreCycle) {
      refUnassigned += ref.amount;
    } else {
      refCycles += ref.amount;
      ensureCycle(p).refundsCash += ref.amount;
    }
    const missingPay = !pay;
    const exceedsPay = Boolean(pay && (refundSumByPayment.get(pay.id) || 0) > pay.amountCashReceived);
    let severity: CycleConcordanceSeverity = 'ok';
    const anomalies: string[] = [];
    if (missingPay) {
      severity = 'error';
      anomalies.push('Remboursement sans paiement d’origine');
    } else if (exceedsPay) {
      severity = 'error';
      anomalies.push('Cumul remboursé supérieur à l’encaissement du paiement');
    } else if (p.isLegacyPreCycle) {
      severity = 'warning';
      anomalies.push('Remboursement antérieur au 01/09/2026');
    }
    rows.push({
      id: `ref_${ref.id}`,
      category: 'remboursement',
      operation: opLabel,
      amount: ref.amount,
      date: ref.refundDate,
      currentCycleLabel: label,
      expectedCycleLabel: label,
      anomaly: anomalies.length > 0 ? anomalies.join(' · ') : 'Aucune anomalie',
      justification:
        'Sortie de trésorerie réelle à refundDate ; absorbe d’abord le trop-perçu non affecté puis réduit proportionnellement les cycles affectés.',
      severity,
      studentId: ref.studentId,
    });
  }

  // 7. Finaliser les rollups par cycle (résultat net comptable du cycle)
  const byCycle: CycleConcordanceRollup[] = Array.from(cycleMap.values())
    .sort((a, b) => a.period.startDate.localeCompare(b.period.startDate))
    .map((c) => {
      const netTuition = Math.max(0, c.settledTuitionGross - c.refundedOnCycle);
      return {
        ...c,
        settledTuitionNet: netTuition,
        netAccountingResult: netTuition + c.otherRevenues - c.expenses,
      };
    });

  // 8. Concordance globale des encaissements réels (cash basis) vs ventilation par cycle (cycleEndDate)
  const cashOverview = computeGlobalTreasuryOverview({
    allCyclesMode: true,
    startDate: TREASURY_FIRST_PERIOD_START,
    endDate: '2099-12-31',
    invoices,
    payments,
    paymentAllocations,
    otherRevenues,
    expenses,
    refunds,
    cashClosings: [],
    ignoreClosings: true,
  });
  const cashInflowsHistory = cashOverview.totalInflows;
  let cashInflowsAllocatedToCycles = 0;
  let cashInflowsUnallocated = 0;
  for (const b of cashOverview.inflowBreakdownByCycle) {
    if (b.kind === 'cycle' || b.kind === 'autre_recette') {
      cashInflowsAllocatedToCycles += b.amount;
    } else {
      cashInflowsUnallocated += b.amount;
    }
  }
  const cashInflowsDelta = cashInflowsHistory - (cashInflowsAllocatedToCycles + cashInflowsUnallocated);

  const categories: CycleConcordanceCategorySummary[] = [
    {
      key: 'school_revenues',
      label: 'Recettes scolaires (brut affecté)',
      historyTotal: schoolHistoryGross,
      cyclesSum: schoolCyclesGross,
      unassignedTotal: schoolUnassignedGross,
      delta: schoolHistoryGross - (schoolCyclesGross + schoolUnassignedGross),
      isConcordant: schoolHistoryGross === schoolCyclesGross + schoolUnassignedGross,
    },
    {
      key: 'other_revenues',
      label: 'Autres recettes validées',
      historyTotal: otherRevHistory,
      cyclesSum: otherRevCycles,
      unassignedTotal: otherRevUnassigned,
      delta: otherRevHistory - (otherRevCycles + otherRevUnassigned),
      isConcordant: otherRevHistory === otherRevCycles + otherRevUnassigned,
    },
    {
      key: 'expenses',
      label: 'Dépenses validées',
      historyTotal: expHistory,
      cyclesSum: expCycles,
      unassignedTotal: expUnassigned,
      delta: expHistory - (expCycles + expUnassigned),
      isConcordant: expHistory === expCycles + expUnassigned,
    },
    {
      key: 'refunds',
      label: 'Remboursements effectués',
      historyTotal: refHistory,
      cyclesSum: refCycles,
      unassignedTotal: refUnassigned,
      delta: refHistory - (refCycles + refUnassigned),
      isConcordant: refHistory === refCycles + refUnassigned,
    },
    {
      key: 'overpayments',
      label: 'Trop-perçus générés (hors cycles)',
      historyTotal: overpayTotal,
      cyclesSum: 0,
      unassignedTotal: overpayTotal,
      delta: 0,
      isConcordant: true,
    },
    {
      key: 'student_credits',
      label: 'Crédits élèves disponibles (vs net théorique)',
      historyTotal: expectedNetCreditBalance,
      cyclesSum: 0,
      unassignedTotal: availableCreditsTotal,
      delta: expectedNetCreditBalance - availableCreditsTotal,
      isConcordant: expectedNetCreditBalance === availableCreditsTotal,
    },
  ];

  // Tri : erreurs d'abord, puis avertissements, puis infos, puis ok (plus récent d'abord)
  const sevRank: Record<CycleConcordanceSeverity, number> = {
    error: 0,
    warning: 1,
    info: 2,
    ok: 3,
  };
  rows.sort(
    (a, b) =>
      sevRank[a.severity] - sevRank[b.severity] ||
      (b.date || '').localeCompare(a.date || '') ||
      a.operation.localeCompare(b.operation, 'fr')
  );

  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  let okCount = 0;
  for (const r of rows) {
    if (r.severity === 'error') errorCount += 1;
    else if (r.severity === 'warning') warningCount += 1;
    else if (r.severity === 'info') infoCount += 1;
    else okCount += 1;
  }

  return {
    rows,
    categories,
    byCycle,
    totalOperations: rows.length,
    errorCount,
    warningCount,
    infoCount,
    okCount,
    isFullyConcordant:
      categories.every((c) => c.isConcordant) &&
      cashInflowsDelta === 0 &&
      errorCount === 0,
    cashInflowsHistory,
    cashInflowsAllocatedToCycles,
    cashInflowsUnallocated,
    cashInflowsDelta,
  };
}



