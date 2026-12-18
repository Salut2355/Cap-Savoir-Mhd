import type {
  CashClosing,
  Expense,
  Invoice,
  OtherRevenue,
  Payment,
  PaymentMethod,
  PaymentPromise,
  PaymentPromiseStatus,
  Refund,
  StudentCredit,
} from '../types/domain';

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
  if (closings.length === 0) return 0;
  const sorted = [...closings].sort((a, b) => b.closingDate.localeCompare(a.closingDate));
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
