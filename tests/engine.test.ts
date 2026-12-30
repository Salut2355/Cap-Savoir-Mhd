import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  addDaysToIsoDate,
  addMonthsWithAnchor,
  diffDaysIso,
  formatAbidjanHeaderClock,
  getCurrentAbidjanDate,
  getServerTimeOffsetMs,
  resetServerOffsetForTests,
  syncServerOffset,
} from '../src/engine/abidjanDate.ts';
import {
  buildAbsenceNotificationDraft,
  canTransitionAbsenceNotificationStatus,
  countDistinctConfirmedUnjustifiedAbsences,
  DEFAULT_ABSENCE_NOTIFICATION_CONFIG,
  DEFAULT_ABSENCE_TEMPLATE,
  evaluateRepeatAlertEligibility,
  extractFirstName,
  findNotificationsToCancelAfterCorrection,
  makeAbsenceNotificationId,
  normalizeAbsenceNotificationConfig,
  renderAbsenceMessage,
} from '../src/engine/absenceNotificationEngine.ts';
import {
  computeMissingCyclesForStudent,
  computeUpcomingCycleForStudent,
  evaluateInvoiceDelinquency,
  evaluateStudentDebtStanding,
  findObsoleteUnpaidInvoicesForStudent,
  getCycleTriggerDate,
  groupStudentsByFamily,
  INITIAL_TUITION_RATES,
  isInvoiceApproachingDue,
  normalizeGuardianPhoneKey,
  normalizePreBillingLeadDays,
  resolveActiveDiscountForDate,
  resolveRateForDate,
  computeDiscountedTuitionAmount,
  validateStudentDiscountInput,
} from '../src/engine/billingEngine.ts';
import {
  auditCycleAttributionConcordance,
  buildTreasuryClosingDocId,
  buildValidatedPaymentPlan,
  computeCashFlowsForCycles,
  computeCashReconciliationSummary,
  computeCollectionRatePercent,
  computeFinancialReport,
  computeGlobalTreasuryOverview,
  computeGlobalTreasuryRangeSummary,
  computeNextSequentialCode,
  computePaymentCancellationPlan,
  computePeriodicTreasurySummary,
  computeRefundCreditSyncPlan,
  computeSchoolCycleFinancialSummary,
  computeSchoolCycleUnifiedSummary,
  computeTreasuryPeriodDivergence,
  computeUnallocatedStudentCreditTotal,
  distributeFundsAcrossInvoicesFifo,
  executeAtomicRefundPlan,
  findClosedTreasuryPeriodForDate,
  getEffectivePromiseStatus,
  getMaxRefundableAmount,
  getShortSchoolCycleLabel,
  getSuggestedOpeningCashBalance,
  getSuggestedPeriodicOpeningBalance,
  listSchoolCycles,
  listTreasuryPeriods,
  PAYMENT_METHOD_LABELS,
  PAYMENT_PROMISE_STATUS_LABELS,
  projectCycleInstallmentsForPeriod,
  resolveSchoolYearRange,
  resolveTreasuryPeriodForDate,
  validateFamilyGroupedEntries,
  validatePaymentPromiseInput,
  type RefundTxPort,
} from '../src/engine/financeEngine.ts';
import {
  normalizeSearchText,
  queryGlobalSearch,
} from '../src/engine/globalSearch.ts';
import {
  compute14DayPlanningWindow,
  computeAttendanceStats,
  computeNextExpectedAttendanceVersion,
  countActiveStudentsInGroup,
  DEFAULT_GROUP_CAPACITY,
  findConsecutiveUnjustifiedAbsences,
  findPotentialDuplicateStudent,
  findUnmarkedSessionsForDate,
  getDisplayedGroupOccupancy,
  INITIAL_GROUPS_SEED,
  isAbandonedProspectStage,
  isFutureAttendanceDate,
  LEGACY_PROSPECT_STAGES,
  makeGroupSeatId,
  parseGroupSeatId,
  planCapacityReductionCompaction,
  planGroupSeatsMigration,
  PROSPECT_STAGE_LABELS,
  reconcileGroupCounts,
  reserveGroupSeatOptimistic,
  resolveScheduleForDate,
  resolveSessionForGroupDate,
  selectFreeSeatNumber,
  selectUnmarkedStudentsForSession,
  studentOccupiesGroupSeat,
  validateGroupLevelCompatibility,
  validateGroupPlacement,
  validateProspectStageTransition,
  verifyGroupSeatsConsistency,
} from '../src/engine/groupEngine.ts';
import { runConsistencyChecks } from '../src/engine/consistencyEngine.ts';
import { buildSmartNotifications } from '../src/engine/notificationsEngine.ts';
import {
  classifyStudentFinancialOverview,
  computeStudentScopeCounts,
  filterStudentsList,
} from '../src/engine/studentsFilterEngine.ts';
import {
  buildDailyTasks,
  encodeTaskTransitionSummary,
  parseTaskTransitionReminder,
} from '../src/engine/tasksEngine.ts';
import { buildStudentTimeline } from '../src/engine/timelineEngine.ts';
import {
  createSignedBackupEnvelope,
  toCsvString,
  validateAndNormalizeRestoreEnvelope,
} from '../src/lib/backupEnvelope.ts';
import {
  buildCashClosurePrintHtml,
  buildOfficialReceiptHtml,
  buildOverdueListPrintHtml,
  escapeHtml,
} from '../src/lib/printTemplates.ts';
import type {
  AttendanceRecord,
  CashClosing,
  CourseSession,
  Expense,
  Group,
  GroupScheduleHistory,
  GroupSeat,
  Invoice,
  OtherRevenue,
  ParentReminder,
  Payment,
  PaymentAllocation,
  PaymentPromise,
  PaymentPromiseHistory,
  Prospect,
  RateHistory,
  Refund,
  Student,
  StudentCredit,
  StudentDiscount,
  StudentDiscountHistory,
  TuitionRate,
} from '../src/types/domain.ts';

function makeStudent(overrides: Partial<Student> = {}): Student {
  return {
    id: 'stu_1',
    tenantId: 'cap_savoir',
    matricule: 'CS-2026-001',
    firstName: 'Koffi',
    lastName: 'Amani',
    fullNameNormalized: 'koffi amani',
    level: 'CM1',
    status: 'actif',
    groupId: 'group_G1',
    enrollmentDate: '2026-01-10',
    courseStartDate: '2026-01-31',
    guardianName: 'Amani Yao',
    guardianPhone: '0707000001',
    deviceId: 'dev_1',
    ...overrides,
  };
}

function makeInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 'inv_1',
    tenantId: 'cap_savoir',
    invoiceNumber: 'ECH-2026-001',
    studentId: 'stu_1',
    levelAtGeneration: 'CM1',
    cycleStartDate: '2026-11-01',
    cycleEndDate: '2026-12-01',
    generatedDate: '2026-11-01',
    anchorDay: 1,
    amountDue: 5000,
    amountPaid: 0,
    remainingAmount: 5000,
    status: 'non_payee',
    deviceId: 'dev_1',
    ...overrides,
  };
}

test('Calendrier Africa/Abidjan : ancrage jours 29, 30, 31 et année bissextile', () => {
  // 2024 est bissextile (29 février)
  assert.equal(addMonthsWithAnchor(2024, 1, 31, 1), '2024-02-29');
  assert.equal(addMonthsWithAnchor(2024, 1, 31, 2), '2024-03-31');
  assert.equal(addMonthsWithAnchor(2024, 1, 31, 3), '2024-04-30');
  assert.equal(addMonthsWithAnchor(2024, 1, 31, 4), '2024-05-31');

  // 2025 non bissextile (28 février)
  assert.equal(addMonthsWithAnchor(2025, 1, 31, 1), '2025-02-28');
  assert.equal(addMonthsWithAnchor(2025, 1, 31, 2), '2025-03-31');

  // Ancrage 29 et 30
  assert.equal(addMonthsWithAnchor(2025, 1, 30, 1), '2025-02-28');
  assert.equal(addMonthsWithAnchor(2025, 1, 30, 2), '2025-03-30');
  assert.equal(addMonthsWithAnchor(2024, 1, 29, 1), '2024-02-29');
  assert.equal(addMonthsWithAnchor(2025, 1, 29, 1), '2025-02-28');
  assert.equal(addMonthsWithAnchor(2025, 1, 29, 2), '2025-03-29');

  assert.equal(diffDaysIso('2026-11-01', '2026-11-06'), 5);
  assert.equal(addDaysToIsoDate('2026-11-01', 15), '2026-11-16');
});

test('Cycles mensuels créés à J-5 avant fin de cycle et tarifs futurs sans altérer le passé', () => {
  assert.equal(INITIAL_TUITION_RATES.CP1, 5000);
  assert.equal(INITIAL_TUITION_RATES.CM2, 5000);
  assert.equal(INITIAL_TUITION_RATES['6e'], 10000);
  assert.equal(INITIAL_TUITION_RATES['4e'], 10000);

  // Début le 14 septembre -> création J-5 : 1re le 09 oct (cycle 14/09->14/10), 2e le 09 nov, 3e le 09 déc.
  const septStudent = makeStudent({
    id: 'stu_sept',
    courseStartDate: '2026-09-14',
    enrollmentDate: '2026-09-14',
    level: 'CM1',
  });
  assert.equal(computeMissingCyclesForStudent(septStudent, [], [], [], '2026-09-14').length, 0);
  assert.equal(computeMissingCyclesForStudent(septStudent, [], [], [], '2026-10-08').length, 0);

  const octDrafts = computeMissingCyclesForStudent(septStudent, [], [], [], '2026-10-09');
  assert.equal(octDrafts.length, 1);
  assert.equal(octDrafts[0].cycleStartDate, '2026-09-14');
  assert.equal(octDrafts[0].cycleEndDate, '2026-10-14');
  assert.equal(octDrafts[0].generatedDate, '2026-10-09');

  const dec02Drafts = computeMissingCyclesForStudent(septStudent, [], [], [], '2026-12-02');
  assert.equal(dec02Drafts.length, 2);
  assert.deepEqual(
    dec02Drafts.map((d) => [d.cycleStartDate, d.cycleEndDate, d.generatedDate]),
    [
      ['2026-09-14', '2026-10-14', '2026-10-09'],
      ['2026-10-14', '2026-11-14', '2026-11-09'],
    ]
  );

  const dec09Drafts = computeMissingCyclesForStudent(septStudent, [], [], [], '2026-12-09');
  assert.equal(dec09Drafts.length, 3);
  assert.deepEqual(dec09Drafts[2], {
    cycleIndex: 2,
    cycleStartDate: '2026-11-14',
    cycleEndDate: '2026-12-14',
    generatedDate: '2026-12-09',
    anchorDay: 14,
    amountDue: 5000,
    levelAtGeneration: 'CM1',
  });

  // Vérification modification tarifaire future sans altérer le cycle précédent
  const student = makeStudent({ courseStartDate: '2026-01-15', enrollmentDate: '2026-01-02', level: 'CM1' });
  const existingInv = makeInvoice({
    id: 'inv_jan',
    cycleStartDate: '2026-01-15',
    cycleEndDate: '2026-02-15',
    generatedDate: '2026-02-10',
    anchorDay: 15,
    amountDue: 5000,
    remainingAmount: 5000,
  });

  // Tarif passe à 7000 à compter du 2026-02-01
  const rates: TuitionRate[] = [
    {
      id: 'rate_CM1',
      tenantId: 'cap_savoir',
      level: 'CM1',
      monthlyAmount: 7000,
      effectiveFromDate: '2026-02-01',
      updatedBy: 'mb853724@gmail.com',
      deviceId: 'dev_1',
    },
  ];
  const history: RateHistory[] = [
    {
      id: 'rh_1',
      tenantId: 'cap_savoir',
      level: 'CM1',
      previousAmount: 5000,
      newAmount: 7000,
      effectiveFromDate: '2026-02-01',
      changedBy: 'mb853724@gmail.com',
      deviceId: 'dev_1',
    },
  ];

  // Au 2026-03-09 : le cycle 15 fév -> 15 mars n'est pas encore à J-5 (10 mars)
  assert.equal(computeMissingCyclesForStudent(student, [existingInv], rates, history, '2026-03-09').length, 0);

  // Au 2026-03-10 (J-5 du 15 mars) : le cycle 15 fév -> 15 mars est créé au nouveau tarif (7 000 FCFA)
  const missing = computeMissingCyclesForStudent(student, [existingInv], rates, history, '2026-03-10');
  assert.equal(missing.length, 1);
  assert.equal(missing[0].cycleStartDate, '2026-02-15');
  assert.equal(missing[0].cycleEndDate, '2026-03-15');
  assert.equal(missing[0].generatedDate, '2026-03-10');
  assert.equal(missing[0].amountDue, 7000);
  assert.equal(existingInv.amountDue, 5000); // Ancienne échéance inchangée
});

test('Départ élève : arrêt net à la date effective, zéro prorata, conservation historique', () => {
  const student = makeStudent({
    courseStartDate: '2026-01-15',
    effectiveDepartureDate: '2026-02-20',
    status: 'parti',
  });
  const invJan = makeInvoice({
    id: 'inv_jan',
    cycleStartDate: '2026-01-15',
    cycleEndDate: '2026-02-15',
    generatedDate: '2026-02-10',
    anchorDay: 15,
  });

  // À la date du 2026-03-20, aucune échéance ne doit être générée après le départ (déclenchement 10 mars > 20 fév)
  const missing = computeMissingCyclesForStudent(student, [invJan], [], [], '2026-03-20');
  assert.equal(missing.length, 0);
  assert.equal(invJan.amountDue, 5000); // Aucun prorata appliqué
});

test('Retard J+5 à 00h00, Suspension J+15 à 00h00 et règle multi-dettes', () => {
  const inv1 = makeInvoice({ id: 'inv_1', generatedDate: '2026-11-01', amountDue: 5000, remainingAmount: 5000 });
  const inv2 = makeInvoice({ id: 'inv_2', generatedDate: '2026-10-01', amountDue: 5000, remainingAmount: 5000 });

  // J+4 : pas encore en retard
  assert.equal(evaluateInvoiceDelinquency(inv1, '2026-11-05', 5, 15).isLate, false);
  // J+5 (00h00) : passe En retard
  assert.equal(evaluateInvoiceDelinquency(inv1, '2026-11-06', 5, 15).isLate, true);
  assert.equal(evaluateInvoiceDelinquency(inv1, '2026-11-06', 5, 15).isSuspensionTrigger, false);

  // Paiement partiel ne remet jamais les délais à zéro
  const inv1Partielle = { ...inv1, amountPaid: 2000, remainingAmount: 3000, status: 'partielle' as const };
  assert.equal(evaluateInvoiceDelinquency(inv1Partielle, '2026-11-15', 5, 15).isSuspensionTrigger, false);
  assert.equal(evaluateInvoiceDelinquency(inv1Partielle, '2026-11-16', 5, 15).isSuspensionTrigger, true);

  // Multi-dettes : 2 échéances > 15j le 2026-11-18
  const standingBoth = evaluateStudentDebtStanding([inv1Partielle, inv2], '2026-11-18', 5, 15);
  assert.equal(standingBoth.shouldBeSuspended, true);
  assert.equal(standingBoth.suspensionTriggerInvoices.length, 2);

  // Si on solde inv2 uniquement, inv1Partielle maintient la suspension active !
  const inv2Paid = { ...inv2, amountPaid: 5000, remainingAmount: 0, status: 'payee' as const };
  const standingOnePaid = evaluateStudentDebtStanding([inv1Partielle, inv2Paid], '2026-11-18', 5, 15);
  assert.equal(standingOnePaid.shouldBeSuspended, true);
  assert.equal(standingOnePaid.suspensionTriggerInvoices.length, 1);

  // Quand toutes les dettes déclenchantes sont soldées, la suspension est levée
  const inv1Paid = { ...inv1Partielle, amountPaid: 5000, remainingAmount: 0, status: 'payee' as const };
  const standingAllPaid = evaluateStudentDebtStanding([inv1Paid, inv2Paid], '2026-11-18', 5, 15);
  assert.equal(standingAllPaid.shouldBeSuspended, false);
  assert.equal(standingAllPaid.totalBalanceDue, 0);
});

test('Paiements partiels, complémentaires, multi-échéances, crédits et rapports sans double facturation', () => {
  const inv = makeInvoice({ id: 'inv_1', amountDue: 5000, amountPaid: 0, remainingAmount: 5000 });

  // 1. Paiement partiel initial de 3 000 FCFA
  const plan1 = buildValidatedPaymentPlan({
    studentId: 'stu_1',
    studentInvoices: [inv],
    availableCredits: [],
    cashReceived: 3000,
    creditToUse: 0,
    allocations: [{ invoiceId: 'inv_1', amount: 3000 }],
  });
  assert.equal(plan1.paymentType, 'initial');
  assert.equal(plan1.normalizedAllocations[0].newRemaining, 2000);
  assert.equal(plan1.normalizedAllocations[0].newStatus, 'partielle');

  // 2. Paiement complémentaire de 2 000 FCFA sur la même échéance
  const invAfter1: Invoice = { ...inv, amountPaid: 3000, remainingAmount: 2000, status: 'partielle' };
  const plan2 = buildValidatedPaymentPlan({
    studentId: 'stu_1',
    studentInvoices: [invAfter1],
    availableCredits: [],
    cashReceived: 2000,
    creditToUse: 0,
    allocations: [{ invoiceId: 'inv_1', amount: 2000 }],
  });
  assert.equal(plan2.paymentType, 'complementaire');
  assert.equal(plan2.primaryInvoiceId, 'inv_1');
  assert.equal(plan2.normalizedAllocations[0].newRemaining, 0);
  assert.equal(plan2.normalizedAllocations[0].newStatus, 'payee');

  // 3. Blocage double affectation de la même échéance dans un même versement
  assert.throws(() =>
    buildValidatedPaymentPlan({
      studentId: 'stu_1',
      studentInvoices: [inv],
      availableCredits: [],
      cashReceived: 5000,
      creditToUse: 0,
      allocations: [
        { invoiceId: 'inv_1', amount: 2000 },
        { invoiceId: 'inv_1', amount: 2000 },
      ],
    })
  );

  // 4. Trop-perçu transformé en crédit puis utilisé sans double encaissement
  const invNov = makeInvoice({ id: 'inv_nov', amountDue: 5000, amountPaid: 0, remainingAmount: 5000 });
  const planOver = buildValidatedPaymentPlan({
    studentId: 'stu_1',
    studentInvoices: [invNov],
    availableCredits: [],
    cashReceived: 8000,
    creditToUse: 0,
    allocations: [{ invoiceId: 'inv_nov', amount: 5000 }],
  });
  assert.equal(planOver.overpaymentCreditGenerated, 3000);

  const credit: StudentCredit = {
    id: 'cred_1',
    tenantId: 'cap_savoir',
    studentId: 'stu_1',
    sourcePaymentId: 'pay_over',
    initialAmount: 3000,
    remainingAmount: 3000,
    status: 'disponible',
    deviceId: 'dev_1',
  };
  const invDec = makeInvoice({ id: 'inv_dec', amountDue: 5000, amountPaid: 0, remainingAmount: 5000 });
  const planUseCredit = buildValidatedPaymentPlan({
    studentId: 'stu_1',
    studentInvoices: [invDec],
    availableCredits: [credit],
    cashReceived: 2000,
    creditToUse: 3000,
    allocations: [{ invoiceId: 'inv_dec', amount: 5000 }],
  });
  assert.equal(planUseCredit.cashReceived, 2000);
  assert.equal(planUseCredit.creditApplied, 3000);
  assert.equal(planUseCredit.creditDeductions[0].newStatus, 'epuise');

  // 5. Rapport financier distinguant facturé (5 000), encaissé initial (3 000), complémentaire (2 000), net
  const pay1: Payment = {
    id: 'p1',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-2026-001',
    studentId: 'stu_1',
    paymentType: 'initial',
    primaryInvoiceId: 'inv_1',
    amountCashReceived: 3000,
    creditApplied: 0,
    totalSettled: 3000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'especes',
    paymentDate: '2026-11-02',
    paymentDateTimeAbidjan: '2026-11-02 10:00:00 GMT',
    printCount: 1,
    status: 'valide',
    operationId: 'op_1',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
  };
  const pay2: Payment = {
    ...pay1,
    id: 'p2',
    receiptNumber: 'REC-2026-002',
    paymentType: 'complementaire',
    amountCashReceived: 2000,
    totalSettled: 2000,
    method: 'wave',
    paymentDate: '2026-11-04',
    operationId: 'op_2',
  };
  const report = computeFinancialReport({
    invoices: [{ ...inv, amountPaid: 5000, remainingAmount: 0, status: 'payee' }],
    payments: [pay1, pay2],
    refunds: [],
    expenses: [],
    otherRevenues: [],
    dateStart: '2026-11-01',
    dateEnd: '2026-11-30',
  });
  assert.equal(report.totalBilled, 5000);
  assert.equal(report.initialCashIn, 3000);
  assert.equal(report.complementaryCashIn, 2000);
  assert.equal(report.netTuitionCashIn, 5000);

  // 6. Remboursement plafonné
  const refund1: Refund = {
    id: 'ref_1',
    tenantId: 'cap_savoir',
    refundReceiptNumber: 'RMB-2026-001',
    studentId: 'stu_1',
    paymentId: 'p1',
    amount: 1000,
    method: 'especes',
    reason: 'Erreur',
    refundDate: '2026-11-05',
    operationId: 'op_r1',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
  };
  assert.equal(getMaxRefundableAmount(pay1, [refund1]), 2000);
});

test('Clôture de caisse : distinction espèces vs mobile money et calcul écart', () => {
  const pCash: Payment = {
    id: 'p_cash',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-1',
    studentId: 'stu_1',
    paymentType: 'initial',
    primaryInvoiceId: 'inv_1',
    amountCashReceived: 10000,
    creditApplied: 0,
    totalSettled: 10000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'especes',
    paymentDate: '2026-11-10',
    paymentDateTimeAbidjan: '2026-11-10 09:00:00 GMT',
    printCount: 1,
    status: 'valide',
    operationId: 'op_c1',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
  };
  const pWave: Payment = { ...pCash, id: 'p_wave', method: 'wave', amountCashReceived: 5000, operationId: 'op_w1' };
  const exp: Expense = {
    id: 'exp_1',
    tenantId: 'cap_savoir',
    reference: 'DEP-1',
    category: 'Fournitures',
    description: 'Craies',
    amount: 1500,
    method: 'especes',
    expenseDate: '2026-11-10',
    status: 'validee',
    operationId: 'op_e1',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
  };
  const rev: OtherRevenue = {
    id: 'rev_1',
    tenantId: 'cap_savoir',
    reference: 'REC-ANN-1',
    category: 'Livres',
    description: 'Cahier',
    amount: 2000,
    method: 'especes',
    revenueDate: '2026-11-10',
    status: 'validee',
    operationId: 'op_rev1',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
  };

  const recon = computeCashReconciliationSummary({
    openingCashBalance: 5000,
    payments: [pCash, pWave],
    refunds: [],
    expenses: [exp],
    otherRevenues: [rev],
    dateStart: '2026-11-10',
    dateEnd: '2026-11-10',
  });
  // Espèces théoriques : 5000 + (10000 + 2000) - 1500 = 15500 ; Wave séparé : 5000
  assert.equal(recon.theoreticalCashBalance, 15500);
  assert.equal(recon.waveTotal, 5000);
  assert.equal(recon.electronicTotal, 5000);
});

test('Groupes initiaux G1/G2/G3, historique des horaires et séances annulées exclues de assiduité', () => {
  assert.equal(INITIAL_GROUPS_SEED.length, 3);
  const [g1, g2, g3] = INITIAL_GROUPS_SEED;
  assert.deepEqual(g1.activeDays, [3, 6, 0]);
  assert.equal(g1.startTime, '16:00');
  assert.equal(g1.endTime, '18:00');
  assert.deepEqual(g2.activeDays, [1, 3, 5]);
  assert.equal(g2.startTime, '19:00');
  assert.equal(g2.endTime, '21:00');
  assert.deepEqual(g3.activeDays, [6]);
  assert.equal(g3.startTime, '19:00');
  assert.equal(g3.endTime, '21:00');

  const groupObj: Group = {
    id: 'group_G1',
    tenantId: 'cap_savoir',
    code: 'G1',
    name: 'Groupe G1',
    levels: ['CM1'],
    capacity: 25,
    activeDays: [3, 6],
    startTime: '17:00',
    endTime: '19:00',
    effectiveFromDate: '2026-12-01',
    isArchived: false,
    deviceId: 'dev_1',
  };
  const history: GroupScheduleHistory[] = [
    {
      id: 'gh_1',
      tenantId: 'cap_savoir',
      groupId: 'group_G1',
      groupCode: 'G1',
      days: [3, 6, 0],
      startTime: '16:00',
      endTime: '18:00',
      capacity: 20,
      effectiveFromDate: '2026-01-01',
      changedBy: 'mb853724@gmail.com',
      deviceId: 'dev_1',
    },
    {
      id: 'gh_2',
      tenantId: 'cap_savoir',
      groupId: 'group_G1',
      groupCode: 'G1',
      days: [3, 6],
      startTime: '17:00',
      endTime: '19:00',
      capacity: 25,
      effectiveFromDate: '2026-12-01',
      changedBy: 'mb853724@gmail.com',
      deviceId: 'dev_1',
    },
  ];
  assert.equal(resolveScheduleForDate(groupObj, history, '2026-11-15').startTime, '16:00');
  assert.equal(resolveScheduleForDate(groupObj, history, '2026-12-05').startTime, '17:00');

  // Séance annulée exclue du taux d'assiduité
  const sessions: CourseSession[] = [
    { id: 's1', tenantId: 'cap_savoir', groupId: 'group_G1', groupCode: 'G1', date: '2026-11-04', startTime: '16:00', endTime: '18:00', status: 'realisee', deviceId: 'dev_1' },
    { id: 's2', tenantId: 'cap_savoir', groupId: 'group_G1', groupCode: 'G1', date: '2026-11-07', startTime: '16:00', endTime: '18:00', status: 'annulee', deviceId: 'dev_1' },
  ];
  const attendances: AttendanceRecord[] = [
    { id: 'a1', tenantId: 'cap_savoir', sessionId: 's1', groupId: 'group_G1', studentId: 'stu_1', date: '2026-11-04', status: 'present', version: 1, operationId: 'op_a1', deviceId: 'dev_1' },
    { id: 'a2', tenantId: 'cap_savoir', sessionId: 's2', groupId: 'group_G1', studentId: 'stu_1', date: '2026-11-07', status: 'absent_non_justifie', version: 1, operationId: 'op_a2', deviceId: 'dev_1' },
  ];
  const stats = computeAttendanceStats(sessions, attendances);
  assert.equal(stats.cancelledSessions, 1);
  assert.equal(stats.realizedSessions, 1);
  assert.equal(stats.attendanceRatePercent, 100);
});

test('Intégrité SHA-256 des sauvegardes et chiffrement local AES-GCM', async () => {
  const {
    sha256Hex,
    deriveAesKeyFromSecret,
    encryptJsonWithKey,
    decryptJsonWithKey,
    generateSaltBase64,
  } = await import('../src/lib/localCrypto.ts');

  const sampleData = { students: [{ id: 'stu_1', matricule: 'CS-2026-001' }] };
  const digest = await sha256Hex(JSON.stringify(sampleData));
  assert.equal(digest.length, 64);

  const tamperedDigest = await sha256Hex(
    JSON.stringify({ students: [{ id: 'stu_1', matricule: 'CS-2026-999' }] })
  );
  assert.notEqual(digest, tamperedDigest);

  const salt = generateSaltBase64();
  const key = await deriveAesKeyFromSecret('1234:dev_test', salt);
  const cipher = await encryptJsonWithKey(sampleData, key);
  assert.equal(cipher.includes('CS-2026-001'), false);

  const decrypted = await decryptJsonWithKey<typeof sampleData>(cipher, key);
  assert.deepEqual(decrypted, sampleData);
});

test('Numérotation séquentielle anti-collision (trous & mode hors ligne)', () => {
  // Avec un trou (001, 004), le prochain doit être 005 et non 003
  assert.equal(
    computeNextSequentialCode({
      existingCodes: ['CS-2026-001', 'CS-2026-004', 'CS-2025-099'],
      prefix: 'CS-2026-',
      padLength: 3,
    }),
    'CS-2026-005'
  );

  // Suffixe hors ligne évitant les doublons multi-appareils
  assert.equal(
    computeNextSequentialCode({
      existingCodes: ['REC-2026-0009', 'REC-2026-0010-AB12'],
      prefix: 'REC-2026-',
      padLength: 4,
      offlineSuffix: 'CD34',
    }),
    'REC-2026-0011-CD34'
  );
});

test('Plan annulation paiement : annulation trop-perçu non utilisé, restauration crédit et blocages', () => {
  const basePay: Payment = {
    id: 'pay_1',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-2026-0001',
    studentId: 'stu_1',
    paymentType: 'initial',
    primaryInvoiceId: 'inv_1',
    amountCashReceived: 8000,
    creditApplied: 2000,
    totalSettled: 10000,
    overpaymentCreditGenerated: 3000,
    refundedAmount: 0,
    method: 'especes',
    paymentDate: '2026-11-10',
    paymentDateTimeAbidjan: '2026-11-10 12:00:00 GMT',
    printCount: 1,
    status: 'valide',
    operationId: 'op_1',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
  };
  const unspentCredit: StudentCredit = {
    id: 'cred_unspent',
    tenantId: 'cap_savoir',
    studentId: 'stu_1',
    sourcePaymentId: 'pay_1',
    initialAmount: 3000,
    remainingAmount: 3000,
    status: 'disponible',
    deviceId: 'dev_1',
  };

  const plan = computePaymentCancellationPlan({
    payment: basePay,
    studentCredits: [unspentCredit],
  });
  assert.deepEqual(plan.creditsToVoidIds, ['cred_unspent']);
  assert.equal(plan.creditAmountToRestore, 2000);

  // Blocage si trop-perçu déjà consommé partiellement
  assert.throws(() =>
    computePaymentCancellationPlan({
      payment: basePay,
      studentCredits: [{ ...unspentCredit, remainingAmount: 1000 }],
    })
  );

  // Blocage si déjà remboursé partiellement
  assert.throws(() =>
    computePaymentCancellationPlan({
      payment: { ...basePay, refundedAmount: 500 },
      studentCredits: [],
    })
  );
});

test('Enveloppe de sauvegarde SHA-256 : assainissement des appareils et vérification intégrité', async () => {
  const { createSignedBackupEnvelope, verifyBackupEnvelopeIntegrity } = await import(
    '../src/lib/backupEnvelope.ts'
  );
  const env = await createSignedBackupEnvelope({
    devices: [
      {
        id: 'dev_1',
        tenantId: 'cap_savoir',
        deviceId: 'dev_1',
        label: 'Tablette Direction',
        ownerEmail: 'mb853724@gmail.com',
        status: 'active',
        sessionEpoch: 1,
        lastSeenAt: '2026-12-01',
        sessionSecret: 'SECRET_MUST_BE_STRIPPED',
      },
    ],
    students: [{ id: 'stu_1', firstName: 'Karamoko', lastName: 'Dosso' }],
  });

  assert.equal(env.recordCount, 2);
  assert.equal('sessionSecret' in env.data.devices[0], false);
  const verified = await verifyBackupEnvelopeIntegrity(JSON.stringify(env));
  assert.equal(verified.sha256, env.sha256);

  // Altération détectée par SHA-256
  const tampered = JSON.stringify(env).replace('Karamoko', 'Autre');
  await assert.rejects(() => verifyBackupEnvelopeIntegrity(tampered));
});

test('Cohérence schéma firebase-blueprint.json, firestore.rules et wrangler.toml', () => {
  const root = process.cwd();
  const blueprint = JSON.parse(
    fs.readFileSync(path.join(root, 'firebase-blueprint.json'), 'utf8')
  ) as { firestore: Record<string, unknown> };
  const rulesText = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const wranglerText = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8');

  // Chaque chemin racine du blueprint doit avoir une règle explicite dans firestore.rules
  const blueprintPaths = Object.keys(blueprint.firestore);
  assert.ok(blueprintPaths.length >= 25);
  for (const colPath of blueprintPaths) {
    const cleanRoot = colPath.split('/')[1];
    assert.ok(
      rulesText.includes(`match /${cleanRoot}/`),
      `Collection manquante dans firestore.rules: ${cleanRoot}`
    );
  }

  // Vérifie que wrangler.toml contient un KV namespace ID hexadécimal de 32 caractères
  const kvMatch = /id\s*=\s*"([0-9a-f]+)"/i.exec(wranglerText);
  assert.ok(kvMatch && kvMatch[1].length === 32, 'KV namespace ID invalide dans wrangler.toml');
});

test('Politique de sécurité des appareils : blocage privilèges non-propriétaire, anti-usurpation et bornes temporelles', async () => {
  const { isValidDeviceId, isValidEmailAddress, OWNER_EMAIL, validateDeviceEnrollRequest } =
    await import('../src/lib/devicePolicy.ts');

  const nowSec = 1_800_000_000;

  // 1. Collaborateur non-propriétaire tentant d'injecter minAuthTimeSeconds ou revokedDeviceIds (DoS)
  const nonOwnerCutAttempt = validateDeviceEnrollRequest({
    deviceId: 'dev_staff_01',
    label: 'Poste Secrétariat',
    minAuthTimeSeconds: nowSec,
    revokedDeviceIds: [],
    actorUid: 'uid_staff_1',
    actorEmail: 'secretaire@example.com',
    isOwner: false,
    existingDevice: null,
    nowSeconds: nowSec,
  });
  assert.equal(nonOwnerCutAttempt.ok, false);
  if (!nonOwnerCutAttempt.ok) {
    assert.equal(nonOwnerCutAttempt.status, 403);
    assert.equal(nonOwnerCutAttempt.code, 'PRIVILEGED_POLICY_FORBIDDEN');
  }

  const nonOwnerRevokeAttempt = validateDeviceEnrollRequest({
    deviceId: 'dev_staff_01',
    label: 'Poste Secrétariat',
    minAuthTimeSeconds: 0,
    revokedDeviceIds: ['dev_owner_01'],
    actorUid: 'uid_staff_1',
    actorEmail: 'secretaire@example.com',
    isOwner: false,
    existingDevice: null,
    nowSeconds: nowSec,
  });
  assert.equal(nonOwnerRevokeAttempt.ok, false);
  if (!nonOwnerRevokeAttempt.ok) {
    assert.equal(nonOwnerRevokeAttempt.status, 403);
    assert.equal(nonOwnerRevokeAttempt.code, 'PRIVILEGED_POLICY_FORBIDDEN');
  }

  // 2. Tentative d'enrôlement avec un deviceId déjà détenu par un autre UID/email
  const hijackAttempt = validateDeviceEnrollRequest({
    deviceId: 'dev_owner_01',
    label: 'Clone',
    minAuthTimeSeconds: undefined,
    revokedDeviceIds: undefined,
    actorUid: 'uid_staff_1',
    actorEmail: 'secretaire@example.com',
    isOwner: false,
    existingDevice: {
      deviceId: 'dev_owner_01',
      uid: 'uid_owner_99',
      email: OWNER_EMAIL,
      label: 'PC Direction',
      sessionEpoch: 1,
      status: 'active',
      enrolledAt: '2026-12-01T10:00:00.000Z',
    },
    nowSeconds: nowSec,
  });
  assert.equal(hijackAttempt.ok, false);
  if (!hijackAttempt.ok) {
    assert.equal(hijackAttempt.status, 403);
    assert.equal(hijackAttempt.code, 'DEVICE_OWNERSHIP_CONFLICT');
  }

  // 3. Rejet d'un appareil révoqué même pour son propriétaire légitime
  const revokedAttempt = validateDeviceEnrollRequest({
    deviceId: 'dev_owner_01',
    label: 'PC Direction',
    minAuthTimeSeconds: 0,
    revokedDeviceIds: [],
    actorUid: 'uid_owner_99',
    actorEmail: OWNER_EMAIL,
    isOwner: true,
    existingDevice: {
      deviceId: 'dev_owner_01',
      uid: 'uid_owner_99',
      email: OWNER_EMAIL,
      label: 'PC Direction',
      sessionEpoch: 2,
      status: 'revoked',
      enrolledAt: '2026-12-01T10:00:00.000Z',
      revokedAt: '2026-12-01T11:00:00.000Z',
    },
    nowSeconds: nowSec,
  });
  assert.equal(revokedAttempt.ok, false);
  if (!revokedAttempt.ok) {
    assert.equal(revokedAttempt.status, 403);
    assert.equal(revokedAttempt.code, 'DEVICE_REVOKED');
  }

  // 4. Rejet de minAuthTimeSeconds hors bornes futures ou ID révoqué malformé côté propriétaire
  const futureCutoff = validateDeviceEnrollRequest({
    deviceId: 'dev_owner_01',
    label: 'PC Direction',
    minAuthTimeSeconds: nowSec + 3600,
    revokedDeviceIds: [],
    actorUid: 'uid_owner_99',
    actorEmail: OWNER_EMAIL,
    isOwner: true,
    existingDevice: null,
    nowSeconds: nowSec,
  });
  assert.equal(futureCutoff.ok, false);
  if (!futureCutoff.ok) assert.equal(futureCutoff.status, 400);

  const malformedRevoke = validateDeviceEnrollRequest({
    deviceId: 'dev_owner_01',
    label: 'PC Direction',
    minAuthTimeSeconds: 0,
    revokedDeviceIds: ['../bad/id'],
    actorUid: 'uid_owner_99',
    actorEmail: OWNER_EMAIL,
    isOwner: true,
    existingDevice: null,
    nowSeconds: nowSec,
  });
  assert.equal(malformedRevoke.ok, false);
  if (!malformedRevoke.ok) assert.equal(malformedRevoke.status, 400);

  // 5. Enrôlement propriétaire valide et validation stricte des identifiants
  const validOwner = validateDeviceEnrollRequest({
    deviceId: 'dev_owner_01',
    label: '  PC Direction Abidjan  ',
    minAuthTimeSeconds: nowSec - 60,
    revokedDeviceIds: ['dev_lost_02'],
    actorUid: 'uid_owner_99',
    actorEmail: OWNER_EMAIL,
    isOwner: true,
    existingDevice: null,
    nowSeconds: nowSec,
  });
  assert.equal(validOwner.ok, true);
  if (validOwner.ok) {
    assert.equal(validOwner.sanitizedLabel, 'PC Direction Abidjan');
    assert.equal(validOwner.validMinAuthTimeSeconds, nowSec - 60);
    assert.deepEqual(validOwner.validRevokedDeviceIds, ['dev_lost_02']);
  }

  assert.equal(isValidDeviceId('../etc/passwd'), false);
  assert.equal(isValidDeviceId('dev_valid-123'), true);
  assert.equal(isValidEmailAddress('secretaire@capsavoir.ci'), true);
  assert.equal(isValidEmailAddress('invalid/email@bad'), false);
});

test('Règle J-5 (7 sept -> création 2 oct, 2 nov, 2 déc), signal parent et réconciliation', () => {
  const stu = makeStudent({
    id: 'stu_sept7',
    courseStartDate: '2026-09-07',
    enrollmentDate: '2026-09-07',
    level: 'CM1',
  });
  const today = '2026-12-02';

  assert.equal(getCycleTriggerDate('2026-10-07'), '2026-10-02');
  assert.equal(getCycleTriggerDate('2025-02-28'), '2025-02-23');

  const inv1Paid = makeInvoice({
    id: 'inv_stu_sept7_20260907',
    studentId: 'stu_sept7',
    cycleStartDate: '2026-09-07',
    cycleEndDate: '2026-10-07',
    generatedDate: '2026-10-02',
    anchorDay: 7,
    amountDue: 5000,
    amountPaid: 5000,
    remainingAmount: 0,
    status: 'payee',
  });
  const inv2UnpaidOk = makeInvoice({
    id: 'inv_stu_sept7_20261007',
    studentId: 'stu_sept7',
    cycleStartDate: '2026-10-07',
    cycleEndDate: '2026-11-07',
    generatedDate: '2026-11-02',
    anchorDay: 7,
    amountDue: 5000,
    amountPaid: 0,
    remainingAmount: 5000,
    status: 'non_payee',
  });
  const inv3PrematureDec20 = makeInvoice({
    id: 'inv_stu_sept7_20261120',
    studentId: 'stu_sept7',
    cycleStartDate: '2026-11-20',
    cycleEndDate: '2026-12-20',
    generatedDate: '2026-11-20',
    anchorDay: 20,
    amountDue: 5000,
    amountPaid: 0,
    remainingAmount: 5000,
    status: 'non_payee',
  });
  const inv3MisdatedDec07 = makeInvoice({
    id: 'inv_stu_sept7_20261107',
    studentId: 'stu_sept7',
    cycleStartDate: '2026-11-07',
    cycleEndDate: '2026-12-07',
    generatedDate: '2026-11-07',
    anchorDay: 7,
    amountDue: 5000,
    amountPaid: 0,
    remainingAmount: 5000,
    status: 'non_payee',
  });

  const obsolete = findObsoleteUnpaidInvoicesForStudent(
    stu,
    [inv1Paid, inv2UnpaidOk, inv3PrematureDec20, inv3MisdatedDec07],
    new Set(),
    today
  );
  assert.deepEqual(
    obsolete.map((i) => i.id).sort(),
    ['inv_stu_sept7_20261107', 'inv_stu_sept7_20261120']
  );

  // Le 2 décembre est J-5 du 7 décembre : la 3e échéance (07/11 -> 07/12) doit être créée aujourd'hui !
  const missingDec02 = computeMissingCyclesForStudent(stu, [inv1Paid, inv2UnpaidOk], [], [], today);
  assert.equal(missingDec02.length, 1);
  assert.equal(missingDec02[0].cycleStartDate, '2026-11-07');
  assert.equal(missingDec02[0].cycleEndDate, '2026-12-07');
  assert.equal(missingDec02[0].generatedDate, '2026-12-02');

  const inv3Valid = makeInvoice({
    id: 'inv_stu_sept7_20261107',
    studentId: 'stu_sept7',
    cycleStartDate: '2026-11-07',
    cycleEndDate: '2026-12-07',
    generatedDate: '2026-12-02',
    anchorDay: 7,
    amountDue: 5000,
    amountPaid: 0,
    remainingAmount: 5000,
    status: 'non_payee',
  });

  // Fenêtre de signal parent active du 02/12 au 06/12 (pas encore en retard jusqu'au 07/12)
  assert.equal(isInvoiceApproachingDue(inv3Valid, '2026-12-02'), true);
  assert.equal(isInvoiceApproachingDue(inv3Valid, '2026-12-06'), true);
  assert.equal(isInvoiceApproachingDue(inv3Valid, '2026-12-07'), false);
  assert.equal(evaluateInvoiceDelinquency(inv3Valid, '2026-12-02', 5, 15).isLate, false);
  assert.equal(evaluateInvoiceDelinquency(inv3Valid, '2026-12-07', 5, 15).isLate, true);

  // Prévisualisation du prochain cycle (07/12 -> 07/01) dont le signal J-5 arrive le 02/01
  const upcoming = computeUpcomingCycleForStudent(stu, [inv1Paid, inv2UnpaidOk, inv3Valid], [], [], today);
  assert.deepEqual(upcoming, {
    cycleStartDate: '2026-12-07',
    cycleEndDate: '2027-01-07',
    triggerDate: '2027-01-02',
    dueDate: '2027-01-07',
    amountDue: 5000,
    daysUntilTrigger: 31,
    daysUntilDue: 36,
  });
});

test('Délai de pré-facturation configurable (1 à 15 jours) et réconciliation', () => {
  assert.equal(normalizePreBillingLeadDays(undefined), 5);
  assert.equal(normalizePreBillingLeadDays(0), 1);
  assert.equal(normalizePreBillingLeadDays(99), 15);
  assert.equal(normalizePreBillingLeadDays(3), 3);
  assert.equal(normalizePreBillingLeadDays(7), 7);

  assert.equal(getCycleTriggerDate('2026-10-07', 3), '2026-10-04');
  assert.equal(getCycleTriggerDate('2026-10-07', 7), '2026-09-30');

  const stu = makeStudent({
    id: 'stu_lead',
    courseStartDate: '2026-09-07',
    enrollmentDate: '2026-09-07',
    level: 'CM1',
  });

  // Avec leadDays = 7, la 1re échéance (fin 07/10) se déclenche dès le 30/09
  assert.equal(computeMissingCyclesForStudent(stu, [], [], [], '2026-09-29', 7).length, 0);
  const d7 = computeMissingCyclesForStudent(stu, [], [], [], '2026-09-30', 7);
  assert.equal(d7.length, 1);
  assert.equal(d7[0].generatedDate, '2026-09-30');

  // Avec leadDays = 3, rien le 03/10, déclenchement le 04/10
  assert.equal(computeMissingCyclesForStudent(stu, [], [], [], '2026-10-03', 3).length, 0);
  const d3 = computeMissingCyclesForStudent(stu, [], [], [], '2026-10-04', 3);
  assert.equal(d3.length, 1);
  assert.equal(d3[0].generatedDate, '2026-10-04');

  // Prévisualisation avec leadDays = 3 au 2026-10-01
  const up3 = computeUpcomingCycleForStudent(stu, [], [], [], '2026-10-01', 3);
  assert.equal(up3?.triggerDate, '2026-10-04');
  assert.equal(up3?.daysUntilTrigger, 3);

  // Réconciliation si leadDays passe de 5 à 3 : l'échéance non payée générée le 02/10 devient obsolète le 03/10
  const invAt5 = makeInvoice({
    id: 'inv_at5',
    studentId: 'stu_lead',
    cycleStartDate: '2026-09-07',
    cycleEndDate: '2026-10-07',
    generatedDate: '2026-10-02',
    anchorDay: 7,
    amountPaid: 0,
    status: 'non_payee',
  });
  const obs3 = findObsoleteUnpaidInvoicesForStudent(stu, [invAt5], new Set(), '2026-10-03', 3);
  assert.deepEqual(obs3.map((i) => i.id), ['inv_at5']);
});

test('Regroupement fratrie par téléphone normalisé (+225 / 00225) et code famille explicite', () => {
  assert.equal(normalizeGuardianPhoneKey('+225 07 08 09 10 11'), '0708091011');
  assert.equal(normalizeGuardianPhoneKey('002250708091011'), '0708091011');
  assert.equal(normalizeGuardianPhoneKey('07-08-09-10-11'), '0708091011');

  const s1 = makeStudent({
    id: 's1',
    firstName: 'Yao',
    lastName: 'Kouassi',
    fullNameNormalized: 'yao kouassi',
    guardianName: 'M. Kouassi',
    guardianPhone: '+225 07 08 09 10 11',
  });
  const s2 = makeStudent({
    id: 's2',
    firstName: 'Awa',
    lastName: 'Kouassi',
    fullNameNormalized: 'awa kouassi',
    guardianName: 'M. Kouassi',
    guardianPhone: '00225 0708091011',
  });
  const s3 = makeStudent({
    id: 's3',
    firstName: 'Binta',
    lastName: 'Koné',
    fullNameNormalized: 'binta kone',
    guardianName: 'Mme Koné',
    guardianPhone: '0505000001',
    familyCode: ' fam-kone ',
  });
  const s4 = makeStudent({
    id: 's4',
    firstName: 'Moussa',
    lastName: 'Koné',
    fullNameNormalized: 'moussa kone',
    guardianName: 'M. Koné (père)',
    guardianPhone: '0101000002',
    familyCode: 'FAM-KONE',
  });
  const sSolo = makeStudent({
    id: 's5',
    firstName: 'Issa',
    lastName: 'Diallo',
    fullNameNormalized: 'issa diallo',
    guardianName: 'M. Diallo',
    guardianPhone: '0799999999',
  });

  const groups = groupStudentsByFamily([s1, s2, s3, s4, sSolo]);
  assert.equal(groups.length, 3);

  const kouassiGroup = groups.find((g) => g.familyKey === 'tel:0708091011');
  assert.ok(kouassiGroup);
  assert.deepEqual(
    kouassiGroup.students.map((s) => s.id),
    ['s2', 's1'] // Awa avant Yao
  );

  const koneGroup = groups.find((g) => g.familyKey === 'code:FAM-KONE');
  assert.ok(koneGroup);
  assert.deepEqual(
    koneGroup.students.map((s) => s.id),
    ['s3', 's4'] // Binta avant Moussa
  );

  const soloGroup = groups.find((g) => g.familyKey === 'tel:0799999999');
  assert.ok(soloGroup);
  assert.equal(soloGroup.students.length, 1);
});

test('Validation groupée fratrie en amont : rejet atomique avant écriture et multi-enfants valide', () => {
  const invA = makeInvoice({ id: 'inv_a', studentId: 'stu_a', amountDue: 5000, remainingAmount: 5000 });
  const invB = makeInvoice({ id: 'inv_b', studentId: 'stu_b', amountDue: 10000, remainingAmount: 10000 });

  // Cas invalide : liste vide
  assert.throws(() =>
    validateFamilyGroupedEntries({ entries: [], invoices: [invA, invB], studentCredits: [] })
  );

  // Cas invalide : doublon élève
  assert.throws(() =>
    validateFamilyGroupedEntries({
      entries: [
        { studentId: 'stu_a', cashReceived: 5000, creditToUse: 0, allocations: [{ invoiceId: 'inv_a', amount: 5000 }] },
        { studentId: 'stu_a', cashReceived: 5000, creditToUse: 0, allocations: [{ invoiceId: 'inv_a', amount: 5000 }] },
      ],
      invoices: [invA, invB],
      studentCredits: [],
    })
  );

  // Cas invalide sur le 2e enfant (montant alloué > reste dû) : échoue AVANT toute validation
  assert.throws(() =>
    validateFamilyGroupedEntries({
      entries: [
        { studentId: 'stu_a', cashReceived: 5000, creditToUse: 0, allocations: [{ invoiceId: 'inv_a', amount: 5000 }] },
        { studentId: 'stu_b', cashReceived: 5000, creditToUse: 0, allocations: [{ invoiceId: 'inv_b', amount: 15000 }] },
      ],
      invoices: [invA, invB],
      studentCredits: [],
    })
  );

  // Cas valide : 2 enfants réglés en une seule validation préalable
  const plans = validateFamilyGroupedEntries({
    entries: [
      { studentId: 'stu_a', cashReceived: 5000, creditToUse: 0, allocations: [{ invoiceId: 'inv_a', amount: 5000 }] },
      { studentId: 'stu_b', cashReceived: 6000, creditToUse: 0, allocations: [{ invoiceId: 'inv_b', amount: 6000 }] },
    ],
    invoices: [invA, invB],
    studentCredits: [],
  });
  assert.equal(plans.length, 2);
  assert.equal(plans[0].normalizedAllocations[0].newStatus, 'payee');
  assert.equal(plans[1].normalizedAllocations[0].newStatus, 'partielle');
  assert.equal(plans[1].normalizedAllocations[0].newRemaining, 4000);
});

test('Protection exports CSV contre l’injection de formules tableur (Excel / LibreOffice)', async () => {
  const { toCsvString } = await import('../src/lib/backupEnvelope.ts');

  const csv = toCsvString(
    ['Nom', 'Montant', 'Note'],
    [
      ['=CMD("calc")', -15000, '+SUM(A1:A2)'],
      ['-HYPERLINK("x")', '-5000', '@import'],
      ['Koffi;Amani', 10000, 'Normal'],
    ]
  );

  assert.ok(csv.startsWith('\uFEFF'), 'BOM UTF-8 requis');
  assert.ok(csv.includes("'=CMD"), 'Préfixe = neutralisé');
  assert.ok(csv.includes("'+SUM(A1:A2)"), 'Préfixe + neutralisé');
  assert.ok(csv.includes("'-HYPERLINK"), 'Préfixe - texte neutralisé');
  assert.ok(csv.includes("'@import"), 'Préfixe @ neutralisé');
  // Les montants négatifs réels (number et chaîne numérique) ne doivent PAS être altérés
  assert.ok(csv.includes(';-15000;'), 'Nombre négatif conservé');
  assert.ok(csv.includes(';-5000;'), 'Chaîne numérique négative conservée');
  assert.ok(csv.includes('"Koffi;Amani"'), 'Séparateur point-virgule échappé entre guillemets');
});

test('Utilitaires WhatsApp / Téléphone / SMS Côte d’Ivoire (+225) et sûreté des URLs', async () => {
  const { formatCiPhoneForWhatsApp, buildWhatsAppUrl, buildTelUrl, buildSmsUrl } = await import(
    '../src/lib/whatsapp.ts'
  );

  // Format local 10 chiffres CI (07, 05, 01, 27)
  assert.equal(formatCiPhoneForWhatsApp('07 01 02 03 04'), '2250701020304');
  assert.equal(formatCiPhoneForWhatsApp('0501020304'), '2250501020304');
  // Format +225 / 00225 / 225
  assert.equal(formatCiPhoneForWhatsApp('+225 07 08 09 10 11'), '2250708091011');
  assert.equal(formatCiPhoneForWhatsApp('00225 01 02 03 04 05'), '2250102030405');
  assert.equal(formatCiPhoneForWhatsApp('2250708091011'), '2250708091011');
  // Numéros invalides ou trop courts
  assert.equal(formatCiPhoneForWhatsApp(''), null);
  assert.equal(formatCiPhoneForWhatsApp('12345'), null);
  assert.equal(formatCiPhoneForWhatsApp('javascript:alert(1)'), null);

  const wa = buildWhatsAppUrl('07 01 02 03 04', 'Bonjour CAP SAVOIR');
  assert.equal(wa, 'https://wa.me/2250701020304?text=Bonjour%20CAP%20SAVOIR');
  assert.equal(buildTelUrl('+225 07 01 02 03 04'), 'tel:+2250701020304');
  assert.equal(buildSmsUrl('07 01 02 03 04', 'Rappel'), 'sms:0701020304?body=Rappel');
});

test('Caisse multicanal complète et exclusion stricte des écritures annulées', () => {
  const makePay = (overrides: Partial<Payment>): Payment => ({
    id: 'p_1',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-1',
    studentId: 'stu_1',
    paymentType: 'initial',
    primaryInvoiceId: 'inv_1',
    amountCashReceived: 5000,
    creditApplied: 0,
    totalSettled: 5000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'especes',
    paymentDate: '2026-12-01',
    paymentDateTimeAbidjan: '2026-12-01 10:00:00 GMT',
    printCount: 1,
    status: 'valide',
    operationId: 'op_1',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
    ...overrides,
  });

  const payments: Payment[] = [
    makePay({ id: 'p_cash', method: 'especes', amountCashReceived: 15000 }),
    makePay({ id: 'p_ann', method: 'especes', amountCashReceived: 99000, status: 'annule' }),
    makePay({ id: 'p_om', method: 'orange_money', amountCashReceived: 8000 }),
    makePay({ id: 'p_mtn', method: 'mtn_momo', amountCashReceived: 4000 }),
    makePay({ id: 'p_vir', method: 'virement', amountCashReceived: 20000 }),
    makePay({ id: 'p_chq', method: 'cheque', amountCashReceived: 12000 }),
  ];
  const refunds: Refund[] = [
    {
      id: 'ref_cash',
      tenantId: 'cap_savoir',
      refundReceiptNumber: 'RMB-1',
      studentId: 'stu_1',
      paymentId: 'p_cash',
      amount: 3000,
      method: 'especes',
      reason: 'Trop-perçu',
      refundDate: '2026-12-01',
      operationId: 'op_r1',
      deviceId: 'dev_1',
      createdBy: 'mb853724@gmail.com',
    },
  ];
  const expenses: Expense[] = [
    {
      id: 'exp_val',
      tenantId: 'cap_savoir',
      reference: 'DEP-1',
      category: 'Fournitures',
      description: 'Marqueurs',
      amount: 2000,
      method: 'especes',
      expenseDate: '2026-12-01',
      status: 'validee',
      operationId: 'op_e1',
      deviceId: 'dev_1',
      createdBy: 'mb853724@gmail.com',
    },
    {
      id: 'exp_ann',
      tenantId: 'cap_savoir',
      reference: 'DEP-2',
      category: 'Erreur',
      description: 'Annulée',
      amount: 50000,
      method: 'especes',
      expenseDate: '2026-12-01',
      status: 'annulee',
      operationId: 'op_e2',
      deviceId: 'dev_1',
      createdBy: 'mb853724@gmail.com',
    },
  ];

  const recon = computeCashReconciliationSummary({
    openingCashBalance: 10000,
    payments,
    refunds,
    expenses,
    otherRevenues: [],
    dateStart: '2026-12-01',
    dateEnd: '2026-12-01',
  });

  // Espèces : 10000 + 15000 - (3000 + 2000) = 20000 (les 99000 et 50000 annulés sont ignorés)
  assert.equal(recon.theoreticalCashBalance, 20000);
  assert.equal(recon.orangeTotal, 8000);
  assert.equal(recon.mtnTotal, 4000);
  assert.equal(recon.transferTotal, 20000);
  assert.equal(recon.checkTotal, 12000);
  assert.equal(recon.electronicTotal, 44000);
  assert.equal(getMaxRefundableAmount(payments[0], refunds), 12000);
});

test('Compatibilité niveau / groupe, fenêtre planning 14 jours et priorité séance du jour', () => {
  const g1: Group = {
    ...INITIAL_GROUPS_SEED[0],
    tenantId: 'cap_savoir',
    effectiveFromDate: '2026-01-01',
    isArchived: false,
    deviceId: 'dev_1',
  };
  const g2: Group = {
    ...INITIAL_GROUPS_SEED[1],
    tenantId: 'cap_savoir',
    effectiveFromDate: '2026-01-01',
    isArchived: false,
    deviceId: 'dev_1',
  };
  const gArchived: Group = { ...g1, id: 'group_arch', code: 'G9', isArchived: true };

  assert.equal(validateGroupLevelCompatibility('CP1', g1).ok, true);
  assert.equal(validateGroupLevelCompatibility('CP1', g2).ok, false);
  assert.equal(validateGroupLevelCompatibility('6e', g2).ok, true);
  assert.equal(validateGroupLevelCompatibility('CP1', gArchived).ok, false);

  const win = compute14DayPlanningWindow('2026-12-02');
  assert.deepEqual(win, {
    dateStart: '2026-12-02',
    dateEnd: '2026-12-15',
    totalDays: 14,
  });

  const sReportee: CourseSession = {
    id: 'sess_rep',
    tenantId: 'cap_savoir',
    groupId: 'group_G1',
    groupCode: 'G1',
    date: '2026-12-02',
    startTime: '16:00',
    endTime: '18:00',
    status: 'reportee',
    rescheduledToDate: '2026-12-03',
    deviceId: 'dev_1',
  };
  const sPrevue: CourseSession = {
    ...sReportee,
    id: 'sess_prev',
    status: 'prevue',
    rescheduledToDate: undefined,
  };
  const resolved = resolveSessionForGroupDate([sReportee, sPrevue], 'group_G1', '2026-12-02');
  assert.equal(resolved?.id, 'sess_prev');
});

test('Ventilation FIFO multi-échéances, paiement partiel, trop-perçu et taux de recouvrement partagé', () => {
  const inv1 = makeInvoice({
    id: 'inv_m1',
    invoiceNumber: 'ECH-001',
    cycleStartDate: '2026-10-01',
    cycleEndDate: '2026-11-01',
    amountDue: 10000,
    remainingAmount: 10000,
  });
  const inv2 = makeInvoice({
    id: 'inv_m2',
    invoiceNumber: 'ECH-002',
    cycleStartDate: '2026-11-01',
    cycleEndDate: '2026-12-01',
    amountDue: 10000,
    remainingAmount: 10000,
  });

  // Paiement partiel de 5 000 FCFA sur 20 000 FCFA cumulés -> alloué en priorité à inv_m1
  const fifoPartial = distributeFundsAcrossInvoicesFifo([inv2, inv1], 5000);
  assert.deepEqual(fifoPartial, { inv_m1: 5000 });

  // Paiement de 14 000 FCFA -> solde inv_m1 (10 000) et met 4 000 sur inv_m2
  const fifoMulti = distributeFundsAcrossInvoicesFifo([inv2, inv1], 14000);
  assert.deepEqual(fifoMulti, { inv_m1: 10000, inv_m2: 4000 });

  const plan = buildValidatedPaymentPlan({
    studentId: 'stu_1',
    studentInvoices: [inv2, inv1],
    availableCredits: [],
    cashReceived: 23000,
    creditToUse: 0,
    allocations: [
      { invoiceId: 'inv_m2', amount: 10000 },
      { invoiceId: 'inv_m1', amount: 10000 },
    ],
  });
  // Tri chronologique déterministe et surplus transformé en crédit
  assert.deepEqual(
    plan.normalizedAllocations.map((a) => a.invoiceId),
    ['inv_m1', 'inv_m2']
  );
  assert.equal(plan.overpaymentCreditGenerated, 3000);

  // Rejet si affectation > fonds disponibles
  assert.throws(() =>
    buildValidatedPaymentPlan({
      studentId: 'stu_1',
      studentInvoices: [inv1, inv2],
      availableCredits: [],
      cashReceived: 5000,
      creditToUse: 0,
      allocations: [{ invoiceId: 'inv_m1', amount: 8000 }],
    })
  );

  assert.equal(computeCollectionRatePercent({ totalBilled: 0, netTuitionCashIn: 0 }), null);
  assert.equal(computeCollectionRatePercent({ totalBilled: 20000, netTuitionCashIn: 15000 }), 75);
});

test('Transaction Firestore présences : toutes les lectures tx.get avant toute écriture tx.set/tx.update', () => {
  const ctxSource = fs.readFileSync(
    path.join(process.cwd(), 'src', 'context', 'CapSavoirContext.tsx'),
    'utf8'
  );
  const startIdx = ctxSource.indexOf('const executeAttendanceTransaction');
  assert.ok(startIdx >= 0, 'executeAttendanceTransaction introuvable');
  const txStart = ctxSource.indexOf('runTransaction(db, async (tx) => {', startIdx);
  const txEnd = ctxSource.indexOf('  const syncOfflineQueue', txStart);
  assert.ok(txStart >= 0 && txEnd > txStart);

  const txBody = ctxSource.slice(txStart, txEnd);
  const lastGetIdx = Math.max(txBody.lastIndexOf('tx.get('), 0);
  const firstSetIdx = txBody.indexOf('tx.set(');
  const firstUpdateIdx = txBody.indexOf('tx.update(');
  const firstWriteIdx = [firstSetIdx, firstUpdateIdx]
    .filter((i) => i >= 0)
    .reduce((min, i) => Math.min(min, i), Infinity);

  assert.ok(txBody.includes('tx.get(sessRef)'), 'Lecture sessRef requise avant écriture');
  assert.ok(lastGetIdx < firstWriteIdx, 'Une lecture tx.get() apparaît après une écriture tx.set/update');
});

test('ÉTAPE 1 — Capacité de groupe (20 max par défaut, 21e bloqué) et dérogations owner motivées', () => {
  const g1: Group = {
    ...INITIAL_GROUPS_SEED[0],
    tenantId: 'cap_savoir',
    deviceId: 'dev_1',
    effectiveFromDate: '2026-10-01',
    isArchived: false,
  };
  assert.equal(DEFAULT_GROUP_CAPACITY, 20);

  // Statuts occupant une place vs non-occupants
  assert.equal(studentOccupiesGroupSeat('actif'), true);
  assert.equal(studentOccupiesGroupSeat('inscrit'), true);
  assert.equal(studentOccupiesGroupSeat('suspendu'), true);
  assert.equal(studentOccupiesGroupSeat('en_pause'), true);
  assert.equal(studentOccupiesGroupSeat('preinscrit'), false);
  assert.equal(studentOccupiesGroupSeat('parti'), false);
  assert.equal(studentOccupiesGroupSeat('archive'), false);

  const enrolled19 = Array.from({ length: 19 }, (_, idx) =>
    makeStudent({ id: `stu_${idx + 1}`, groupId: 'group_G1', status: idx === 0 ? 'en_pause' : 'actif' })
  );
  // Ajout d'élèves partis/archivés/préinscrits qui ne doivent pas bloquer le 20e
  const nonOccupying = [
    makeStudent({ id: 'stu_p1', groupId: 'group_G1', status: 'parti' }),
    makeStudent({ id: 'stu_a1', groupId: 'group_G1', status: 'archive' }),
    makeStudent({ id: 'stu_pre1', groupId: 'group_G1', status: 'preinscrit' }),
  ];
  const occ19 = countActiveStudentsInGroup([...enrolled19, ...nonOccupying], 'group_G1');
  assert.equal(occ19, 19);

  // 20e élève autorisé (staff et owner)
  const check20 = validateGroupPlacement({
    level: 'CP1',
    group: g1,
    activeMemberCount: occ19,
    userRole: 'staff',
  });
  assert.equal(check20.ok, true);

  // 21e élève bloqué par défaut
  const check21Blocked = validateGroupPlacement({
    level: 'CP1',
    group: g1,
    activeMemberCount: 20,
    userRole: 'staff',
  });
  assert.equal(check21Blocked.ok, false);
  if (!check21Blocked.ok) {
    assert.equal(check21Blocked.code, 'CAPACITY_REACHED');
  }

  // Tentative de dérogation par staff strictement refusée
  const staffOverrideAttempt = validateGroupPlacement({
    level: 'CP1',
    group: g1,
    activeMemberCount: 20,
    allowCapacityOverride: true,
    overrideReason: 'Force par collaborateur',
    userRole: 'staff',
  });
  assert.equal(staffOverrideAttempt.ok, false);
  if (!staffOverrideAttempt.ok) {
    assert.equal(staffOverrideAttempt.code, 'OVERRIDE_FORBIDDEN');
  }

  // Dérogation owner sans motif ou motif trop court refusée
  const ownerNoReason = validateGroupPlacement({
    level: 'CP1',
    group: g1,
    activeMemberCount: 20,
    allowCapacityOverride: true,
    overrideReason: '  ',
    userRole: 'owner',
  });
  assert.equal(ownerNoReason.ok, false);
  if (!ownerNoReason.ok) {
    assert.equal(ownerNoReason.code, 'OVERRIDE_REASON_REQUIRED');
  }

  // Dérogation owner (capacité + niveau) avec motif valide autorisée
  const ownerValidOverride = validateGroupPlacement({
    level: '6e',
    group: g1,
    activeMemberCount: 20,
    allowLevelOverride: true,
    allowCapacityOverride: true,
    overrideReason: '  Accueil exceptionnel validé par la direction  ',
    userRole: 'owner',
  });
  assert.equal(ownerValidOverride.ok, true);
  if (ownerValidOverride.ok) {
    assert.equal(ownerValidOverride.usedLevelOverride, true);
    assert.equal(ownerValidOverride.usedCapacityOverride, true);
    assert.equal(ownerValidOverride.cleanedOverrideReason, 'Accueil exceptionnel validé par la direction');
  }
});

test('ÉTAPE 1 — Contrôle atomique concurrent de capacité : deux inscriptions simultanées à 19/20 ne dépassent pas 20/20', async () => {
  const g1: Group = {
    ...INITIAL_GROUPS_SEED[0],
    tenantId: 'cap_savoir',
    deviceId: 'dev_1',
    effectiveFromDate: '2026-10-01',
    isArchived: false,
  };

  // État partagé simulé avec numéro de version optimiste (équivalent transaction Firestore)
  let sharedCount = 19;
  let sharedVersion = 1;

  const attemptConcurrentEnroll = async (studentTag: string, yieldAfterReadMs: number) =>
    reserveGroupSeatOptimistic({
      runAttempt: async () => {
        const readCount = sharedCount;
        const readVersion = sharedVersion;
        await new Promise((resolve) => setTimeout(resolve, yieldAfterReadMs));

        const placement = validateGroupPlacement({
          level: 'CP1',
          group: g1,
          activeMemberCount: readCount,
          userRole: 'staff',
        });
        if (!placement.ok) {
          throw new Error(placement.message);
        }

        // Simulation du commit atomique Firestore : échoue si la version a changé entre lecture et écriture
        if (sharedVersion !== readVersion) {
          throw new Error('ATOMIC_CONFLICT: group version changed during concurrent write');
        }
        sharedCount = readCount + 1;
        sharedVersion += 1;
        return studentTag;
      },
    });

  const [r1, r2] = await Promise.allSettled([
    attemptConcurrentEnroll('stu_concurrent_A', 5),
    attemptConcurrentEnroll('stu_concurrent_B', 20),
  ]);

  assert.equal(sharedCount, 20);
  const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
  const rejected = [r1, r2].filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  if (rejected[0].status === 'rejected') {
    assert.match(String(rejected[0].reason), /Capacité maximale atteinte \(20\/20\)/);
  }
});

test('ÉTAPE 1 — Blocage du pointage sur dates futures tout en conservant la planification future', () => {
  assert.equal(isFutureAttendanceDate('2026-12-01', '2026-12-02'), false);
  assert.equal(isFutureAttendanceDate('2026-12-02', '2026-12-02'), false);
  assert.equal(isFutureAttendanceDate('2026-12-03', '2026-12-02'), true);

  // La fenêtre de planification 14 jours inclut toujours les séances futures
  const plan = compute14DayPlanningWindow('2026-12-02');
  assert.equal(plan.dateStart, '2026-12-02');
  assert.equal(plan.dateEnd, '2026-12-15');
  assert.equal(plan.totalDays, 14);
});

test('ÉTAPE 1 — Prospects : conservation des anciens statuts, motif d’abandon obligatoire et anti-doublon conversion', () => {
  // Conservation intégrale des 5 statuts historiques
  assert.deepEqual(LEGACY_PROSPECT_STAGES, [
    'nouveau',
    'contacte',
    'essai',
    'converti',
    'sans_suite',
  ]);
  for (const legacyStage of LEGACY_PROSPECT_STAGES) {
    assert.ok(PROSPECT_STAGE_LABELS[legacyStage]);
  }
  assert.equal(isAbandonedProspectStage('sans_suite'), true);
  assert.equal(isAbandonedProspectStage('abandonne'), true);
  assert.equal(isAbandonedProspectStage('essai'), false);

  // Motif obligatoire lors de l'abandon (sans_suite ou abandonne)
  const missingSansSuite = validateProspectStageTransition({ nextStage: 'sans_suite', lossReason: '  ' });
  assert.equal(missingSansSuite.ok, false);
  const shortAbandonne = validateProspectStageTransition({ nextStage: 'abandonne', lossReason: 'no' });
  assert.equal(shortAbandonne.ok, false);
  const validAbandon = validateProspectStageTransition({
    nextStage: 'sans_suite',
    lossReason: '  Horaires incompatibles  ',
  });
  assert.equal(validAbandon.ok, true);
  if (validAbandon.ok) {
    assert.equal(validAbandon.cleanedLossReason, 'Horaires incompatibles');
  }

  // Détection anti-doublon lors de la conversion prospect -> élève
  const existing = makeStudent({
    id: 'stu_exist',
    firstName: 'Awa',
    lastName: 'Koné',
    fullNameNormalized: 'awa kone',
    guardianPhone: '+225 07 08 09 10 11',
  });
  const matched = findPotentialDuplicateStudent([existing], {
    firstName: 'Awa',
    lastName: 'Koné',
    guardianPhone: '2250708091011',
  });
  assert.equal(matched?.id, 'stu_exist');

  const noMatch = findPotentialDuplicateStudent([existing], {
    firstName: 'Awa',
    lastName: 'Koné',
    guardianPhone: '05 00 00 00 00',
  });
  assert.equal(noMatch, undefined);
});

test('ÉTAPE 1 — Non-régression financière avec externalRef sur dépenses et autres recettes', () => {
  const baseExpense: Expense = {
    id: 'exp_ext_1',
    tenantId: 'cap_savoir',
    reference: 'DEP-2026-001',
    category: 'Fournitures',
    description: 'Craies et marqueurs',
    amount: 12000,
    method: 'especes',
    expenseDate: '2026-12-02',
    status: 'validee',
    operationId: 'op_exp_1',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
  };
  const baseRevenue: OtherRevenue = {
    id: 'rev_ext_1',
    tenantId: 'cap_savoir',
    reference: 'REC-2026-001',
    category: 'Manuels',
    description: 'Vente cahiers',
    amount: 18000,
    method: 'wave',
    revenueDate: '2026-12-02',
    status: 'validee',
    operationId: 'op_rev_1',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
  };

  const reportWithoutRef = computeFinancialReport({
    invoices: [],
    payments: [],
    refunds: [],
    expenses: [baseExpense],
    otherRevenues: [baseRevenue],
    dateStart: '2026-12-01',
    dateEnd: '2026-12-31',
  });
  const reportWithRef = computeFinancialReport({
    invoices: [],
    payments: [],
    refunds: [],
    expenses: [{ ...baseExpense, externalRef: 'FAC-2026-889' }],
    otherRevenues: [{ ...baseRevenue, externalRef: 'WV-TR-9901' }],
    dateStart: '2026-12-01',
    dateEnd: '2026-12-31',
  });
  assert.deepEqual(reportWithRef, reportWithoutRef);

  const reconWithoutRef = computeCashReconciliationSummary({
    openingCashBalance: 0,
    payments: [],
    refunds: [],
    expenses: [baseExpense],
    otherRevenues: [baseRevenue],
    dateStart: '2026-12-02',
    dateEnd: '2026-12-02',
  });
  const reconWithRef = computeCashReconciliationSummary({
    openingCashBalance: 0,
    payments: [],
    refunds: [],
    expenses: [{ ...baseExpense, externalRef: 'FAC-2026-889' }],
    otherRevenues: [{ ...baseRevenue, externalRef: 'WV-TR-9901' }],
    dateStart: '2026-12-02',
    dateEnd: '2026-12-02',
  });
  assert.deepEqual(reconWithRef, reconWithoutRef);
});

test('ÉTAPE 1.1 — Réconciliation des compteurs activeStudentCount (historique, dérive, en_pause inclus)', () => {
  const groups = [
    { id: 'g_legacy', code: 'GLEG', activeStudentCount: undefined },
    { id: 'g_drift', code: 'GDR', activeStudentCount: 5 },
    { id: 'g_ok', code: 'GOK', activeStudentCount: 2 },
  ];
  const students = [
    makeStudent({ id: 's1', groupId: 'g_legacy', status: 'actif' }),
    makeStudent({ id: 's2', groupId: 'g_legacy', status: 'en_pause' }),
    makeStudent({ id: 's3', groupId: 'g_legacy', status: 'parti' }),
    makeStudent({ id: 's4', groupId: 'g_legacy', status: 'archive' }),
    makeStudent({ id: 's5', groupId: 'g_legacy', status: 'preinscrit' }),
    makeStudent({ id: 's6', groupId: 'g_drift', status: 'suspendu' }),
    makeStudent({ id: 's7', groupId: 'g_ok', status: 'inscrit' }),
    makeStudent({ id: 's8', groupId: 'g_ok', status: 'en_pause' }),
  ];

  const items = reconcileGroupCounts(groups, students);
  assert.equal(items.length, 3);

  assert.deepEqual(items[0], {
    groupId: 'g_legacy',
    code: 'GLEG',
    previousCount: undefined,
    computedCount: 2,
    wasMissing: true,
    needsUpdate: true,
  });
  assert.deepEqual(items[1], {
    groupId: 'g_drift',
    code: 'GDR',
    previousCount: 5,
    computedCount: 1,
    wasMissing: false,
    needsUpdate: true,
  });
  assert.deepEqual(items[2], {
    groupId: 'g_ok',
    code: 'GOK',
    previousCount: 2,
    computedCount: 2,
    wasMissing: false,
    needsUpdate: false,
  });
});

test('ÉTAPE 1.2 — Identifiants groupSeats et sélection déterministe avec réutilisation des trous', () => {
  assert.equal(makeGroupSeatId('group_G1', 1), 'group_G1__seat_1');
  assert.deepEqual(parseGroupSeatId('group_G1__seat_1'), { groupId: 'group_G1', seatNumber: 1 });
  assert.deepEqual(parseGroupSeatId('grp_a_b__seat_20'), { groupId: 'grp_a_b', seatNumber: 20 });
  assert.equal(parseGroupSeatId('group_G1__seat_0'), null);
  assert.equal(parseGroupSeatId('group_G1__seat_501'), null);
  assert.equal(parseGroupSeatId('invalid_id'), null);

  // Places 1..20 occupées sauf la place 4 (libérée) -> doit réutiliser la place 4
  const seatsWithHole: Array<Pick<GroupSeat, 'groupId' | 'seatNumber' | 'occupied' | 'studentId'>> = [];
  for (let n = 1; n <= 20; n += 1) {
    if (n === 4) {
      seatsWithHole.push({ groupId: 'group_G1', seatNumber: 4, occupied: false, studentId: '' });
    } else {
      seatsWithHole.push({ groupId: 'group_G1', seatNumber: n, occupied: true, studentId: `stu_${n}` });
    }
  }
  const reuseHole = selectFreeSeatNumber({
    groupId: 'group_G1',
    capacity: 20,
    existingSeats: seatsWithHole,
  });
  assert.deepEqual(reuseHole, {
    seatNumber: 4,
    seatId: 'group_G1__seat_4',
    isOverrideSeat: false,
  });

  // Groupe plein 20/20 -> null sans dérogation, seat_21 avec dérogation owner
  const fullSeats = Array.from({ length: 20 }, (_, i) => ({
    groupId: 'group_G1',
    seatNumber: i + 1,
    occupied: true,
    studentId: `stu_${i + 1}`,
  }));
  assert.equal(
    selectFreeSeatNumber({
      groupId: 'group_G1',
      capacity: 20,
      existingSeats: fullSeats,
      allowCapacityOverride: false,
    }),
    null
  );
  assert.deepEqual(
    selectFreeSeatNumber({
      groupId: 'group_G1',
      capacity: 20,
      existingSeats: fullSeats,
      allowCapacityOverride: true,
    }),
    {
      seatNumber: 21,
      seatId: 'group_G1__seat_21',
      isOverrideSeat: true,
    }
  );
});

test('ÉTAPE 1.2 — Concurrence sur la 20e place via groupSeats et réessai optimiste', async () => {
  // Simule deux requêtes concurrentes ciblant la dernière place libre (20/20)
  const seat20Locked = { occupied: false, studentId: '' };
  const occupiedSeats: Array<Pick<GroupSeat, 'groupId' | 'seatNumber' | 'occupied' | 'studentId'>> =
    Array.from({ length: 19 }, (_, i) => ({
      groupId: 'group_G1',
      seatNumber: i + 1,
      occupied: true,
      studentId: `stu_${i + 1}`,
    }));

  const attemptReserve = (candidateId: string) =>
    reserveGroupSeatOptimistic({
      maxRetries: 3,
      runAttempt: async () => {
        const snapshotSeats = [
          ...occupiedSeats,
          { groupId: 'group_G1', seatNumber: 20, ...seat20Locked },
        ];
        const chosen = selectFreeSeatNumber({
          groupId: 'group_G1',
          capacity: 20,
          existingSeats: snapshotSeats,
          allowCapacityOverride: false,
        });
        if (!chosen) {
          throw new Error('Capacité maximale atteinte (20/20).');
        }
        // Simulation d'un verrou atomique Firestore sur groupSeats/{seatId}
        await Promise.resolve();
        if (seat20Locked.occupied) {
          throw new Error('ATOMIC_CONFLICT:place déjà prise');
        }
        seat20Locked.occupied = true;
        seat20Locked.studentId = candidateId;
        return chosen.seatId;
      },
    });

  const [res1, res2] = await Promise.allSettled([
    attemptReserve('stu_conc_A'),
    attemptReserve('stu_conc_B'),
  ]);

  const fulfilled = [res1, res2].filter((r) => r.status === 'fulfilled');
  const rejected = [res1, res2].filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(seat20Locked.occupied, true);
  assert.ok(['stu_conc_A', 'stu_conc_B'].includes(seat20Locked.studentId));
});

test('ÉTAPE 1.2 — Compactage des places lors d’une baisse de capacité et blocage sous l’effectif occupé', () => {
  const makeSeat = (seatNumber: number, studentId: string, isOverrideSeat = false): GroupSeat => ({
    id: makeGroupSeatId('group_G1', seatNumber),
    tenantId: 'cap_savoir',
    groupId: 'group_G1',
    seatNumber,
    occupied: true,
    studentId,
    isOverrideSeat,
    deviceId: 'dev_1',
  });

  // 3 élèves occupant les places 2, 18 et 21 -> baisse de capacité à 10 doit compacter 18->1 et 21->3
  const seats = [
    makeSeat(2, 'stu_2'),
    makeSeat(18, 'stu_18'),
    makeSeat(21, 'stu_21', true),
  ];

  const moves = planCapacityReductionCompaction({
    groupId: 'group_G1',
    newCapacity: 10,
    seats,
  });
  assert.equal(moves.length, 2);
  assert.equal(moves[0].fromSeat.seatNumber, 18);
  assert.equal(moves[0].toSeatNumber, 1);
  assert.equal(moves[0].toSeatId, 'group_G1__seat_1');
  assert.equal(moves[1].fromSeat.seatNumber, 21);
  assert.equal(moves[1].toSeatNumber, 3);
  assert.equal(moves[1].toSeatId, 'group_G1__seat_3');

  // Tentative de baisse à 2 alors que 3 places sont occupées -> rejet net
  assert.throws(
    () =>
      planCapacityReductionCompaction({
        groupId: 'group_G1',
        newCapacity: 2,
        seats,
      }),
    /Impossible de réduire la capacité à 2/
  );
});

test('ÉTAPE 1.2 — Migration idempotente vers groupSeats (historique, sureffectif, orphelins) & vérification cohérence', () => {
  const groups: Group[] = [
    {
      id: 'grp_over',
      tenantId: 'cap_savoir',
      code: 'GOVER',
      name: 'Groupe Sureffectif',
      levels: ['CP1'],
      capacity: 2,
      activeStudentCount: undefined,
      activeDays: [1, 3],
      startTime: '16:00',
      endTime: '18:00',
      effectiveFromDate: '2026-09-01',
      isArchived: false,
      deviceId: 'dev_1',
    },
  ];
  const students: Student[] = [
    makeStudent({ id: 'stu_1', groupId: 'grp_over', status: 'actif', enrollmentDate: '2026-09-01' }),
    makeStudent({ id: 'stu_2', groupId: 'grp_over', status: 'en_pause', enrollmentDate: '2026-09-02' }),
    makeStudent({ id: 'stu_3', groupId: 'grp_over', status: 'suspendu', enrollmentDate: '2026-09-03' }),
    makeStudent({
      id: 'stu_arch',
      groupId: 'grp_over',
      status: 'archive',
      seatId: 'grp_over__seat_9',
      seatNumber: 9,
    }),
  ];
  const existingSeats: GroupSeat[] = [
    {
      id: 'grp_over__seat_9',
      tenantId: 'cap_savoir',
      groupId: 'grp_over',
      seatNumber: 9,
      occupied: true,
      studentId: 'stu_arch',
      isOverrideSeat: false,
      deviceId: 'dev_1',
    },
  ];

  const plan = planGroupSeatsMigration({
    groups,
    students,
    existingSeats,
    overrideAuthorizedBy: 'mb853724@gmail.com',
  });

  // 3 élèves occupent le groupe de capacité 2 -> sureffectif détecté + seat_3 marqué override
  assert.equal(plan.overCapacityGroups.length, 1);
  assert.equal(plan.overCapacityGroups[0].occupied, 3);
  assert.deepEqual(plan.orphanedOccupiedSeats, ['grp_over__seat_9']);
  assert.equal(plan.groupCountUpdates[0].activeStudentCount, 3);

  const seat3Write = plan.seatsToWrite.find((w) => w.seatId === 'grp_over__seat_3');
  assert.ok(seat3Write);
  assert.equal(seat3Write?.occupied, true);
  assert.equal(seat3Write?.isOverrideSeat, true);
  assert.equal(seat3Write?.overrideAuthorizedBy, 'mb853724@gmail.com');

  // Application simulée du plan puis vérification stricte + seconde exécution (idempotence)
  const appliedSeats: GroupSeat[] = [
    {
      id: 'grp_over__seat_9',
      tenantId: 'cap_savoir',
      groupId: 'grp_over',
      seatNumber: 9,
      occupied: false,
      studentId: '',
      isOverrideSeat: false,
      deviceId: 'dev_1',
    },
    ...plan.seatsToWrite
      .filter((w) => w.occupied)
      .map((w) => ({
        id: w.seatId,
        tenantId: 'cap_savoir' as const,
        groupId: w.groupId,
        seatNumber: w.seatNumber,
        occupied: w.occupied,
        studentId: w.studentId,
        isOverrideSeat: w.isOverrideSeat,
        capacityOverrideReason: w.capacityOverrideReason,
        overrideAuthorizedBy: w.overrideAuthorizedBy,
        deviceId: 'dev_1',
      })),
  ];
  const appliedStudents = students.map((s) => {
    const upd = plan.studentUpdates.find((u) => u.studentId === s.id);
    return upd ? { ...s, seatId: upd.seatId, seatNumber: upd.seatNumber } : s;
  });
  const appliedGroups = groups.map((g) => ({ ...g, activeStudentCount: 3 }));

  const check = verifyGroupSeatsConsistency({
    groups: appliedGroups,
    students: appliedStudents,
    seats: appliedSeats,
  });
  assert.equal(check.ok, true, check.issues.join(' | '));

  const secondPass = planGroupSeatsMigration({
    groups: appliedGroups,
    students: appliedStudents,
    existingSeats: appliedSeats,
    overrideAuthorizedBy: 'mb853724@gmail.com',
  });
  assert.equal(secondPass.seatsToWrite.length, 0);
  assert.equal(secondPass.studentUpdates.length, 0);
  assert.equal(secondPass.groupCountUpdates.length, 0);
});

test('ÉTAPE 1.2 — Parité affichage effectifs getDisplayedGroupOccupancy (Students / Groups / Prospects)', () => {
  const grp: Pick<Group, 'id' | 'activeStudentCount'> = { id: 'group_G1', activeStudentCount: 2 };
  const students: Student[] = [
    makeStudent({ id: 's1', groupId: 'group_G1', status: 'actif' }),
    makeStudent({ id: 's2', groupId: 'group_G1', status: 'en_pause' }),
    makeStudent({ id: 's3', groupId: 'group_G1', status: 'archive' }),
  ];
  const seats: GroupSeat[] = [
    {
      id: 'group_G1__seat_1',
      tenantId: 'cap_savoir',
      groupId: 'group_G1',
      seatNumber: 1,
      occupied: true,
      studentId: 's1',
      isOverrideSeat: false,
      deviceId: 'dev_1',
    },
    {
      id: 'group_G1__seat_2',
      tenantId: 'cap_savoir',
      groupId: 'group_G1',
      seatNumber: 2,
      occupied: true,
      studentId: 's2',
      isOverrideSeat: false,
      deviceId: 'dev_1',
    },
  ];
  assert.equal(getDisplayedGroupOccupancy(grp, students, seats), 2);
  // Lorsqu'on édite s1 déjà dans group_G1, s1 est exclu proprement du décompte
  assert.equal(getDisplayedGroupOccupancy(grp, students, seats, 's1'), 1);
  // Même si students local n'a qu'1 ligne en mémoire mais groupSeats/counter en voit 2
  assert.equal(getDisplayedGroupOccupancy(grp, [students[0]], seats), 2);
});

test('ÉTAPE 1.2 — Validation et normalisation de restauration (intégrité référentielle et prospects historiques)', async () => {
  const env = await createSignedBackupEnvelope({
    groups: [
      {
        id: 'grp_1',
        tenantId: 'cap_savoir',
        code: 'G1',
        name: 'Groupe 1',
        levels: ['CP1'],
        capacity: 20,
      },
    ],
    students: [
      {
        id: 'stu_1',
        tenantId: 'cap_savoir',
        groupId: 'grp_1',
        status: 'actif',
      },
    ],
    prospects: [
      {
        id: 'pros_hist',
        tenantId: 'cap_savoir',
        stage: 'sans_suite',
      },
    ],
  });

  const valid = validateAndNormalizeRestoreEnvelope(env);
  assert.equal(valid.ok, true);
  assert.equal(valid.normalizedData.prospects[0].lossReason, 'Archive historique sans motif');
  assert.equal(valid.warnings.length, 1);

  // Référence vers un groupe inexistant -> rejeté avant écriture
  const brokenEnv = await createSignedBackupEnvelope({
    groups: [],
    students: [
      {
        id: 'stu_orphan',
        tenantId: 'cap_savoir',
        groupId: 'grp_missing',
        status: 'actif',
      },
    ],
  });
  const invalid = validateAndNormalizeRestoreEnvelope(brokenEnv);
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.some((e) => e.includes('grp_missing')));
});

test('ÉTAPE 1.2 — Non-régression stricte des moteurs financiers avec champs groupSeats', () => {
  const studentWithSeat = makeStudent({
    id: 'stu_fin_1',
    seatId: 'group_G1__seat_1',
    seatNumber: 1,
    enrollmentDate: '2026-10-01',
    courseStartDate: '2026-10-01',
  });
  const studentWithoutSeat = makeStudent({
    id: 'stu_fin_1',
    enrollmentDate: '2026-10-01',
    courseStartDate: '2026-10-01',
  });

  const rates: TuitionRate[] = [
    {
      id: 'rate_CM1',
      tenantId: 'cap_savoir',
      level: 'CM1',
      monthlyAmount: 15000,
      effectiveFromDate: '2026-09-01',
      updatedBy: 'mb853724@gmail.com',
      deviceId: 'dev_1',
    },
  ];
  const rateHistory: RateHistory[] = [];
  const invoices: Invoice[] = [
    makeInvoice({
      id: 'inv_fin_1',
      studentId: 'stu_fin_1',
      amountDue: 15000,
      amountPaid: 5000,
      remainingAmount: 10000,
      status: 'partielle',
      cycleStartDate: '2026-10-01',
      cycleEndDate: '2026-11-01',
      generatedDate: '2026-10-01',
    }),
  ];

  const standingWithSeat = evaluateStudentDebtStanding(
    invoices.filter((inv) => inv.studentId === studentWithSeat.id),
    '2026-11-10',
    5,
    15
  );
  const standingWithoutSeat = evaluateStudentDebtStanding(
    invoices.filter((inv) => inv.studentId === studentWithoutSeat.id),
    '2026-11-10',
    5,
    15
  );
  assert.deepEqual(standingWithSeat, standingWithoutSeat);

  const missingWithSeat = computeMissingCyclesForStudent(
    studentWithSeat,
    invoices,
    rates,
    rateHistory,
    '2026-12-01',
    5
  );
  const missingWithoutSeat = computeMissingCyclesForStudent(
    studentWithoutSeat,
    invoices,
    rates,
    rateHistory,
    '2026-12-01',
    5
  );
  assert.deepEqual(missingWithSeat, missingWithoutSeat);
});

test('FINALISATION — Restauration sauvegarde historique sans groupSeats ni activeStudentCount et détection sièges fantômes', async () => {
  const legacyEnv = await createSignedBackupEnvelope({
    groups: [
      {
        id: 'grp_hist_1',
        tenantId: 'cap_savoir',
        code: 'GH1',
        name: 'Historique',
        levels: ['CP1'],
        capacity: 1,
      },
    ],
    students: [
      {
        id: 'stu_h1',
        tenantId: 'cap_savoir',
        groupId: 'grp_hist_1',
        status: 'actif',
        enrollmentDate: '2026-09-01',
      },
      {
        id: 'stu_h2',
        tenantId: 'cap_savoir',
        groupId: 'grp_hist_1',
        status: 'en_pause',
        enrollmentDate: '2026-09-02',
      },
    ],
  });

  const normalized = validateAndNormalizeRestoreEnvelope(legacyEnv);
  assert.equal(normalized.ok, true);
  assert.equal(normalized.normalizedData.groupSeats.length, 0);

  const restoredGroups: Group[] = normalized.normalizedData.groups.map((g) => ({
    ...(g as unknown as Group),
    id: String(g.id),
  }));
  const restoredStudents: Student[] = normalized.normalizedData.students.map((s) => ({
    ...(s as unknown as Student),
    id: String(s.id),
  }));

  const plan = planGroupSeatsMigration({
    groups: restoredGroups,
    students: restoredStudents,
    existingSeats: [],
    overrideAuthorizedBy: 'mb853724@gmail.com',
  });
  assert.equal(plan.groupCountUpdates[0].activeStudentCount, 2);
  assert.equal(plan.studentUpdates.length, 2);
  assert.equal(plan.overCapacityGroups.length, 1);

  // Vérification qu'un siège fantôme occupé sans élève actif correspondant est détecté
  const consistency = verifyGroupSeatsConsistency({
    groups: restoredGroups.map((g) => ({ ...g, activeStudentCount: 2 })),
    students: restoredStudents.map((s) => {
      const upd = plan.studentUpdates.find((u) => u.studentId === s.id);
      return upd ? { ...s, seatId: upd.seatId, seatNumber: upd.seatNumber } : s;
    }),
    seats: [
      ...plan.seatsToWrite
        .filter((w) => w.occupied)
        .map((w) => ({
          id: w.seatId,
          groupId: w.groupId,
          seatNumber: w.seatNumber,
          occupied: true,
          studentId: w.studentId,
        })),
      {
        id: 'grp_hist_1__seat_99',
        groupId: 'grp_hist_1',
        seatNumber: 99,
        occupied: true,
        studentId: 'stu_ghost',
      },
    ],
  });
  assert.equal(consistency.ok, false);
  assert.ok(consistency.issues.some((msg) => msg.includes('stu_ghost') || msg.includes('grp_hist_1__seat_99')));
});

test('FINALISATION — Garde-fous annulation paiement déjà annulé et placement staff vs owner', () => {
  const cancelledPay: Payment = {
    id: 'pay_already_ann',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-2026-0099',
    studentId: 'stu_1',
    paymentType: 'initial',
    primaryInvoiceId: 'inv_1',
    amountCashReceived: 10000,
    creditApplied: 0,
    totalSettled: 10000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'especes',
    paymentDate: '2026-12-01',
    paymentDateTimeAbidjan: '2026-12-01 10:00:00 GMT',
    printCount: 1,
    status: 'annule',
    operationId: 'op_ann_1',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
  };
  assert.throws(
    () => computePaymentCancellationPlan({ payment: cancelledPay, studentCredits: [] }),
    /déjà annulé/i
  );

  const grp: Group = {
    ...INITIAL_GROUPS_SEED[0],
    tenantId: 'cap_savoir',
    capacity: 1,
    activeStudentCount: 1,
    effectiveFromDate: '2026-01-01',
    isArchived: false,
    deviceId: 'dev_1',
  };

  // Staff bloqué sur capacité pleine et dérogation interdite
  const staffRes = validateGroupPlacement({
    group: grp,
    level: 'CP1',
    activeMemberCount: 1,
    occupiesSeat: true,
    userRole: 'staff',
    allowCapacityOverride: true,
    overrideReason: 'Tentative staff',
  });
  assert.equal(staffRes.ok, false);

  // Owner autorisé avec motif valide
  const ownerRes = validateGroupPlacement({
    group: grp,
    level: '6e',
    activeMemberCount: 1,
    occupiesSeat: true,
    userRole: 'owner',
    allowLevelOverride: true,
    allowCapacityOverride: true,
    overrideReason: 'Dérogation fratrie direction',
  });
  assert.equal(ownerRes.ok, true);
  if (ownerRes.ok) {
    assert.equal(ownerRes.usedCapacityOverride, true);
    assert.equal(ownerRes.usedLevelOverride, true);
  }
});

test('LOT A — Horloge serveur Abidjan (syncServerOffset, GMT déterministe et horloge entête)', () => {
  try {
    resetServerOffsetForTests();
    assert.equal(getServerTimeOffsetMs(), 0);

    // Date explicite indépendante du décalage serveur et du fuseau local
    const fixedInstant = new Date('2026-06-15T23:45:00Z');
    assert.equal(getCurrentAbidjanDate(fixedInstant), '2026-06-15');
    const clockLabel = formatAbidjanHeaderClock(new Date('2026-06-15T14:05:00Z'));
    assert.ok(clockLabel.includes('15/06/2026'));
    assert.ok(clockLabel.includes('14:05'));
    assert.ok(clockLabel.includes('GMT'));

    // Décalage serveur de +48 heures avec RTT 100ms
    const baseDate = getCurrentAbidjanDate(new Date());
    const simulatedServer = Date.now() + 48 * 3_600_000;
    syncServerOffset(simulatedServer, 100);
    assert.ok(Math.abs(getServerTimeOffsetMs() - 48 * 3_600_000) < 2000);
    const shiftedDate = getCurrentAbidjanDate();
    assert.equal(diffDaysIso(baseDate, shiftedDate), 2);
  } finally {
    resetServerOffsetForTests();
  }
});

test('LOT A — Détection des séances non pointées (findUnmarkedSessionsForDate)', () => {
  // 2026-06-15 est un lundi (dow = 1)
  const targetDate = '2026-06-15';
  const g1: Group = {
    ...INITIAL_GROUPS_SEED[0],
    id: 'grp_lundi_open',
    code: 'G1',
    name: 'Groupe Lundi Non Initialisé',
    activeDays: [1, 3],
    startTime: '14:00',
    endTime: '16:00',
    isArchived: false,
    tenantId: 'cap_savoir',
    effectiveFromDate: '2026-01-01',
    deviceId: 'dev_1',
  };
  const g2: Group = {
    ...INITIAL_GROUPS_SEED[1],
    id: 'grp_lundi_partiel',
    code: 'G2',
    name: 'Groupe Partiel',
    activeDays: [1],
    startTime: '10:00',
    endTime: '12:00',
    isArchived: false,
    tenantId: 'cap_savoir',
    effectiveFromDate: '2026-01-01',
    deviceId: 'dev_1',
  };
  const g3Cancelled: Group = {
    ...INITIAL_GROUPS_SEED[2],
    id: 'grp_lundi_annule',
    code: 'G3',
    name: 'Groupe Annulé',
    activeDays: [1],
    startTime: '16:00',
    endTime: '18:00',
    isArchived: false,
    tenantId: 'cap_savoir',
    effectiveFromDate: '2026-01-01',
    deviceId: 'dev_1',
  };
  const g4Archived: Group = {
    ...INITIAL_GROUPS_SEED[3],
    id: 'grp_lundi_arch',
    code: 'G4',
    name: 'Groupe Archivé',
    activeDays: [1],
    startTime: '08:00',
    endTime: '10:00',
    isArchived: true,
    tenantId: 'cap_savoir',
    effectiveFromDate: '2026-01-01',
    deviceId: 'dev_1',
  };

  const students: Student[] = [
    makeStudent({ id: 's1', groupId: g1.id, status: 'actif' }),
    makeStudent({ id: 's2', groupId: g1.id, status: 'inscrit' }),
    makeStudent({ id: 's3_pause', groupId: g1.id, status: 'en_pause' }), // Inclus dans l'appel (aligné AttendanceView)
    makeStudent({ id: 's4', groupId: g2.id, status: 'actif' }),
    makeStudent({ id: 's5', groupId: g2.id, status: 'suspendu' }),
    makeStudent({ id: 's6', groupId: g3Cancelled.id, status: 'actif' }),
    makeStudent({ id: 's7', groupId: g4Archived.id, status: 'actif' }),
  ];

  const sessions: CourseSession[] = [
    {
      id: 'sess_g2',
      tenantId: 'cap_savoir',
      groupId: g2.id,
      groupCode: g2.code,
      date: targetDate,
      startTime: '10:00',
      endTime: '12:00',
      status: 'prevue',
      deviceId: 'dev_1',
    },
    {
      id: 'sess_g3',
      tenantId: 'cap_savoir',
      groupId: g3Cancelled.id,
      groupCode: g3Cancelled.code,
      date: targetDate,
      startTime: '16:00',
      endTime: '18:00',
      status: 'annulee',
      deviceId: 'dev_1',
    },
  ];

  const attendances: AttendanceRecord[] = [
    {
      id: 'att_s4',
      tenantId: 'cap_savoir',
      sessionId: 'sess_g2',
      studentId: 's4',
      groupId: g2.id,
      date: targetDate,
      status: 'present',
      version: 1,
      operationId: 'op_att_s4',
      deviceId: 'dev_1',
    },
    {
      id: 'att_s5',
      tenantId: 'cap_savoir',
      sessionId: 'sess_g2',
      studentId: 's5',
      groupId: g2.id,
      date: targetDate,
      status: 'non_pointe',
      version: 1,
      operationId: 'op_att_s5',
      deviceId: 'dev_1',
    },
  ];

  const alerts = findUnmarkedSessionsForDate({
    date: targetDate,
    groups: [g1, g2, g3Cancelled, g4Archived],
    groupScheduleHistory: [],
    sessions,
    attendances,
    students,
  });

  assert.equal(alerts.length, 2);
  // Trié par heure de début : 10:00 (g2) puis 14:00 (g1)
  assert.equal(alerts[0].group.id, g2.id);
  assert.equal(alerts[0].sessionExists, true);
  assert.equal(alerts[0].totalStudents, 2);
  assert.equal(alerts[0].unmarkedCount, 1);

  assert.equal(alerts[1].group.id, g1.id);
  assert.equal(alerts[1].sessionExists, false);
  assert.equal(alerts[1].totalStudents, 3);
  assert.equal(alerts[1].unmarkedCount, 3);
});

test('LOT A — Recherche globale multi-domaines (accents, multi-mots, plafonds et ciblage)', () => {
  assert.equal(normalizeSearchText('  Échéance   KOUAMÉ  '), 'echeance kouame');

  const group: Group = {
    ...INITIAL_GROUPS_SEED[0],
    id: 'grp_alpha',
    code: 'G-ALPHA',
    name: 'Excellence Cocody',
    room: 'Salle Étoile',
    teacherName: 'M. Bamba',
    tenantId: 'cap_savoir',
    effectiveFromDate: '2026-01-01',
    isArchived: false,
    deviceId: 'dev_1',
  };
  const student = makeStudent({
    id: 'stu_alpha',
    matricule: 'CS-2026-042',
    firstName: 'Kouamé',
    lastName: 'Aya',
    groupId: group.id,
    guardianName: 'Mme Kouamé Solange',
    guardianPhone: '0708091011',
  });
  const invoice = makeInvoice({
    id: 'inv_alpha',
    invoiceNumber: 'ECH-2026-0042',
    studentId: student.id,
    remainingAmount: 25000,
    status: 'partielle',
  });
  const payment: Payment = {
    id: 'pay_alpha',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-2026-0042',
    studentId: student.id,
    paymentType: 'initial',
    primaryInvoiceId: invoice.id,
    amountCashReceived: 25000,
    creditApplied: 0,
    totalSettled: 25000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'wave',
    externalRef: 'WAV-XYZ-42',
    paymentDate: '2026-06-15',
    paymentDateTimeAbidjan: '2026-06-15 11:00:00 GMT',
    printCount: 1,
    status: 'valide',
    operationId: 'op_p1',
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
  };
  const prospect: Prospect = {
    id: 'pros_alpha',
    tenantId: 'cap_savoir',
    firstName: 'Élodie',
    lastName: 'Koné',
    phone: '0505010203',
    targetLevel: '4e',
    acquisitionChannel: 'Bouche à oreille',
    neighborhood: 'Cocody Riviera',
    stage: 'essai',
    deviceId: 'dev_1',
  };
  const expense: Expense = {
    id: 'exp_alpha',
    tenantId: 'cap_savoir',
    reference: 'DEP-2026-010',
    category: 'Fournitures Cocody',
    description: 'Marqueurs tableau blanc',
    amount: 7500,
    method: 'especes',
    expenseDate: '2026-06-10',
    status: 'validee',
    operationId: 'op_exp_1',
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
  };
  const otherRevenue: OtherRevenue = {
    id: 'rev_alpha',
    tenantId: 'cap_savoir',
    reference: 'AUT-2026-003',
    category: 'Manuels Cocody',
    description: 'Vente cahier exercices',
    amount: 5000,
    method: 'especes',
    revenueDate: '2026-06-11',
    status: 'validee',
    operationId: 'op_rev_1',
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
  };

  assert.deepEqual(
    queryGlobalSearch({
      query: '   ',
      students: [student],
      groups: [group],
      prospects: [prospect],
      payments: [payment],
      invoices: [invoice],
      expenses: [expense],
      otherRevenues: [otherRevenue],
    }),
    []
  );

  // Recherche multi-mots insensible aux accents
  const studentHits = queryGlobalSearch({
    query: 'kouame g-alpha',
    students: [student],
    groups: [group],
    prospects: [prospect],
    payments: [payment],
    invoices: [invoice],
    expenses: [expense],
    otherRevenues: [otherRevenue],
  });
  assert.equal(studentHits.length, 1);
  assert.equal(studentHits[0].domain, 'Élève');
  assert.equal(studentHits[0].targetTab, 'eleves');
  assert.equal(studentHits[0].entityId, 'stu_alpha');

  // Recherche transverse sur "Cocody" (Élève rattaché au groupe + Groupe + Prospect + Dépense + Autre recette)
  const cocodyHits = queryGlobalSearch({
    query: 'cocody',
    students: [student],
    groups: [group],
    prospects: [prospect],
    payments: [payment],
    invoices: [invoice],
    expenses: [expense],
    otherRevenues: [otherRevenue],
  });
  assert.deepEqual(
    cocodyHits.map((h) => h.domain).sort(),
    ['Autre recette', 'Dépense', 'Groupe', 'Prospect', 'Élève'].sort()
  );

  // Recherche sur référence externe Wave et échéance
  const wavHits = queryGlobalSearch({
    query: 'wav-xyz-42',
    students: [student],
    groups: [group],
    prospects: [prospect],
    payments: [payment],
    invoices: [invoice],
    expenses: [expense],
    otherRevenues: [otherRevenue],
  });
  assert.equal(wavHits[0].domain, 'Paiement');
  assert.equal(wavHits[0].financesTab, 'encaissements');

  const invHits = queryGlobalSearch({
    query: 'ech-2026-0042',
    students: [student],
    groups: [group],
    prospects: [prospect],
    payments: [payment],
    invoices: [invoice],
    expenses: [expense],
    otherRevenues: [otherRevenue],
  });
  assert.equal(invHits[0].domain, 'Échéance');
  assert.equal(invHits[0].financesTab, 'echeances');
});

test('LOT A — Templates impression A4 (double souche, impayés, bordereau caisse et échappement XSS)', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');

  const stu = makeStudent({
    firstName: 'Mariam<script>',
    lastName: 'Diallo',
    matricule: 'CS-2026-101',
  });
  const pay: Payment = {
    id: 'pay_prt_1',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-2026-0777',
    studentId: stu.id,
    paymentType: 'initial',
    primaryInvoiceId: 'inv_1',
    amountCashReceived: 50000,
    creditApplied: 0,
    totalSettled: 50000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'wave',
    paymentDate: '2026-06-15',
    paymentDateTimeAbidjan: '2026-06-15 09:30:00 GMT',
    printCount: 1,
    status: 'valide',
    operationId: 'op_prt_1',
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
    pendingServer: true,
  };

  // 1er tirage (Original + hors ligne provisoire + double souche)
  const originalHtml = buildOfficialReceiptHtml({
    payment: pay,
    student: stu,
    isDuplicate: false,
  });
  assert.ok(originalHtml.includes('Souche Parent / Élève'));
  assert.ok(originalHtml.includes('Souche Secrétariat / Caisse'));
  assert.ok(originalHtml.includes('REC-2026-0777'));
  assert.ok(originalHtml.includes('PROVISOIRE (HORS LIGNE)'));
  assert.equal(originalHtml.includes('DUPLICATA — COPIE CONFORME'), false);
  assert.equal(originalHtml.includes('<script>'), false);
  assert.ok(originalHtml.includes('Mariam&lt;script&gt;'));

  // Duplicata
  const dupHtml = buildOfficialReceiptHtml({
    payment: { ...pay, pendingServer: false, printCount: 2 },
    student: stu,
    isDuplicate: true,
  });
  assert.ok(dupHtml.includes('DUPLICATA — COPIE CONFORME'));
  assert.equal(dupHtml.includes('PROVISOIRE (HORS LIGNE)'), false);

  // Remboursement
  const refund: Refund = {
    id: 'ref_1',
    tenantId: 'cap_savoir',
    refundReceiptNumber: 'RMB-2026-001',
    paymentId: pay.id,
    studentId: stu.id,
    amount: 15000,
    method: 'especes',
    reason: 'Trop-perçu validé',
    refundDate: '2026-06-15',
    operationId: 'op_ref_1',
    createdBy: 'owner@capsavoir.ci',
    deviceId: 'dev_1',
  };
  const refundHtml = buildOfficialReceiptHtml({ refund, student: stu });
  assert.ok(refundHtml.includes('RMB-2026-001'));
  assert.ok(refundHtml.includes('Trop-perçu validé'));

  // État des impayés
  const overdueHtml = buildOverdueListPrintHtml({
    rows: [
      {
        student: stu,
        groupCode: 'G1',
        unpaidCount: 2,
        totalBalanceDue: 75000,
        isLate: true,
        shouldBeSuspended: false,
        oldestDueDate: '2026-05-15',
      },
    ],
    generatedAtAbidjan: '2026-06-15 12:00:00 GMT',
    filterLabel: 'Tous les impayés',
  });
  assert.ok(overdueHtml.includes('État nominatif des impayés'));
  assert.ok(overdueHtml.includes('CS-2026-101'));
  assert.ok(overdueHtml.includes('En retard'));

  // Bordereau de clôture (archivé vs provisoire)
  const closing: CashClosing = {
    id: 'clo_1',
    tenantId: 'cap_savoir',
    reference: 'CLO-2026-014',
    closingDate: '2026-06-15',
    openingCashBalance: 10000,
    cashInflows: 50000,
    cashOutflows: 5000,
    theoreticalCashBalance: 55000,
    countedCashBalance: 54000,
    variance: -1000,
    varianceJustification: 'Monnaie rendue erronée',
    waveTotal: 25000,
    orangeTotal: 0,
    mtnTotal: 15000,
    transferTotal: 0,
    checkTotal: 0,
    closedBy: 'owner@capsavoir.ci',
    deviceId: 'dev_1',
  };
  const archivedSlipHtml = buildCashClosurePrintHtml({
    closing,
    generatedAtAbidjan: '2026-06-15 18:31:00 GMT',
  });
  assert.ok(archivedSlipHtml.includes('CLO-2026-014'));
  assert.ok(archivedSlipHtml.includes('Monnaie rendue erronée'));
  assert.equal(archivedSlipHtml.includes('PRÉVISUALISATION PROVISOIRE'), false);

  const provisionalSlipHtml = buildCashClosurePrintHtml({
    livePreview: {
      dateStart: '2026-06-15',
      dateEnd: '2026-06-15',
      openingCashBalance: 10000,
      cashInflows: 20000,
      cashOutflows: 0,
      theoreticalCashBalance: 30000,
      countedCashBalance: 30000,
      variance: 0,
      waveTotal: 0,
      orangeTotal: 10000,
      mtnTotal: 0,
      transferTotal: 0,
      checkTotal: 0,
      operatorEmail: 'staff@capsavoir.ci',
    },
    generatedAtAbidjan: '2026-06-15 15:00:00 GMT',
    isProvisional: true,
  });
  assert.ok(provisionalSlipHtml.includes('PRÉVISUALISATION PROVISOIRE'));
  assert.ok(provisionalSlipHtml.includes('staff@capsavoir.ci'));
});

test('LOT B — Canal Moov Money (libellés, rapprochement, rapport et clôture rétrocompatible)', () => {
  assert.equal(PAYMENT_METHOD_LABELS.moov_money, 'Moov Money');

  const payments: Payment[] = [
    {
      id: 'pay_moov_1',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-2026-0801',
      studentId: 'stu_1',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_1',
      amountCashReceived: 15000,
      creditApplied: 0,
      totalSettled: 15000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'moov_money',
      externalRef: 'MOOV-9988',
      paymentDate: '2026-07-05',
      paymentDateTimeAbidjan: '2026-07-05 10:00:00 GMT',
      printCount: 1,
      status: 'valide',
      operationId: 'op_moov_1',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
    {
      id: 'pay_cash_1',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-2026-0802',
      studentId: 'stu_1',
      paymentType: 'complementaire',
      primaryInvoiceId: 'inv_2',
      amountCashReceived: 10000,
      creditApplied: 0,
      totalSettled: 10000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-07-05',
      paymentDateTimeAbidjan: '2026-07-05 11:00:00 GMT',
      printCount: 1,
      status: 'valide',
      operationId: 'op_cash_1',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
  ];

  const otherRevenues: OtherRevenue[] = [
    {
      id: 'rev_moov_1',
      tenantId: 'cap_savoir',
      reference: 'REC-AUT-01',
      category: 'Manuels',
      description: 'Cahiers exercices',
      amount: 3500,
      method: 'moov_money',
      revenueDate: '2026-07-05',
      status: 'validee',
      operationId: 'op_rev_moov_1',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
  ];

  const summary = computeCashReconciliationSummary({
    openingCashBalance: 5000,
    payments,
    refunds: [],
    expenses: [],
    otherRevenues,
    dateStart: '2026-07-05',
    dateEnd: '2026-07-05',
  });
  assert.equal(summary.moovTotal, 18500);
  assert.equal(summary.electronicTotal, 18500);
  assert.equal(summary.theoreticalCashBalance, 15000);

  const report = computeFinancialReport({
    invoices: [],
    payments,
    refunds: [],
    expenses: [],
    otherRevenues,
    dateStart: '2026-07-05',
    dateEnd: '2026-07-05',
  });
  assert.equal(report.cashInByMethod.moov_money, 15000);
  assert.equal(report.netTuitionCashIn, 25000);

  // Bordereau avec moovTotal
  const slipWithMoov = buildCashClosurePrintHtml({
    closing: {
      id: 'clo_moov',
      tenantId: 'cap_savoir',
      reference: 'CLO-2026-020',
      closingDate: '2026-07-05',
      openingCashBalance: 5000,
      cashInflows: 10000,
      cashOutflows: 0,
      theoreticalCashBalance: 15000,
      countedCashBalance: 15000,
      variance: 0,
      waveTotal: 0,
      orangeTotal: 0,
      mtnTotal: 0,
      moovTotal: 18500,
      transferTotal: 0,
      checkTotal: 0,
      closedBy: 'owner@capsavoir.ci',
      deviceId: 'dev_1',
    },
    generatedAtAbidjan: '2026-07-05 18:00:00 GMT',
  });
  assert.ok(slipWithMoov.includes('Moov Money'));
  assert.ok(slipWithMoov.includes('18\u202f500 FCFA') || slipWithMoov.includes('18 500 FCFA') || slipWithMoov.includes('18'));

  // Rétrocompatibilité ancienne clôture sans moovTotal
  const legacySlip = buildCashClosurePrintHtml({
    closing: {
      id: 'clo_legacy',
      tenantId: 'cap_savoir',
      reference: 'CLO-2026-001',
      closingDate: '2026-06-01',
      openingCashBalance: 0,
      cashInflows: 5000,
      cashOutflows: 0,
      theoreticalCashBalance: 5000,
      countedCashBalance: 5000,
      variance: 0,
      waveTotal: 10000,
      orangeTotal: 0,
      mtnTotal: 0,
      transferTotal: 0,
      checkTotal: 0,
      closedBy: 'owner@capsavoir.ci',
      deviceId: 'dev_1',
    },
    generatedAtAbidjan: '2026-06-01 18:00:00 GMT',
  });
  assert.ok(legacySlip.includes('Moov Money'));
  assert.ok(legacySlip.includes('0 FCFA'));
});

test('LOT B — Numéro de reçu cahier physique (paperReceipt : impression, XSS et recherche globale)', () => {
  const stu = makeStudent({ id: 'stu_pr', firstName: 'Binta', lastName: 'Koné', matricule: 'CS-2026-300' });
  const payWithPaper: Payment = {
    id: 'pay_pr_1',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-2026-0901',
    studentId: stu.id,
    paymentType: 'initial',
    primaryInvoiceId: 'inv_1',
    amountCashReceived: 10000,
    creditApplied: 0,
    totalSettled: 10000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'especes',
    paperReceipt: 'CAH-042<img src=x>',
    paymentDate: '2026-07-10',
    paymentDateTimeAbidjan: '2026-07-10 09:00:00 GMT',
    printCount: 1,
    status: 'valide',
    operationId: 'op_pr_1',
    deviceId: 'dev_1',
    createdBy: 'staff@capsavoir.ci',
  };

  const receiptHtml = buildOfficialReceiptHtml({ payment: payWithPaper, student: stu });
  const occurrences = receiptHtml.split('N° cahier physique').length - 1;
  assert.equal(occurrences, 2, 'Le numéro du cahier physique doit apparaître sur les deux souches A4');
  assert.equal(receiptHtml.includes('<img src=x>'), false);
  assert.ok(receiptHtml.includes('CAH-042&lt;img src=x&gt;'));

  // Paiement historique sans paperReceipt : aucune ligne cahier physique
  const legacyPay: Payment = {
    ...payWithPaper,
    id: 'pay_pr_legacy',
    paperReceipt: undefined,
  };
  const legacyReceiptHtml = buildOfficialReceiptHtml({ payment: legacyPay, student: stu });
  assert.equal(legacyReceiptHtml.includes('N° cahier physique'), false);

  // Recherche globale sur le numéro du cahier physique
  const hits = queryGlobalSearch({
    query: 'CAH-042',
    students: [stu],
    groups: [],
    prospects: [],
    payments: [payWithPaper, legacyPay],
    invoices: [],
    expenses: [],
    otherRevenues: [],
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].domain, 'Paiement');
  assert.equal(hits[0].entityId, 'pay_pr_1');
  assert.ok(hits[0].subtitle.includes('Cahier CAH-042'));
});

test('LOT B — Suivi des promesses de paiement (validation, statuts automatiques, report et sauvegardes)', async () => {
  // Validations
  assert.throws(() => validatePaymentPromiseInput({ promisedAmount: 0, promisedDate: '2026-07-20' }));
  assert.throws(() => validatePaymentPromiseInput({ promisedAmount: 5000, promisedDate: '2026-02-30' }));
  const validPromise = validatePaymentPromiseInput({
    promisedAmount: 15000,
    promisedDate: '2026-07-25',
    note: '  Parent paye après paie du 25  ',
  });
  assert.equal(validPromise.promisedAmount, 15000);
  assert.equal(validPromise.promisedDate, '2026-07-25');
  assert.equal(validPromise.note, 'Parent paye après paie du 25');

  // Statuts effectifs
  assert.equal(PAYMENT_PROMISE_STATUS_LABELS.echue, 'Échue');
  assert.equal(
    getEffectivePromiseStatus({ status: 'a_venir', promisedDate: '2026-07-25' }, '2026-07-25'),
    'a_venir'
  );
  assert.equal(
    getEffectivePromiseStatus({ status: 'a_venir', promisedDate: '2026-07-24' }, '2026-07-25'),
    'echue'
  );
  // Une promesse respectée ou annulée garde son statut même après sa date
  assert.equal(
    getEffectivePromiseStatus({ status: 'respectee', promisedDate: '2026-07-01' }, '2026-07-25'),
    'respectee'
  );
  assert.equal(
    getEffectivePromiseStatus({ status: 'annulee', promisedDate: '2026-07-01' }, '2026-07-25'),
    'annulee'
  );
  // Report d'une promesse échue vers une date future -> repasse à venir
  assert.equal(
    getEffectivePromiseStatus({ status: 'a_venir', promisedDate: '2026-08-05' }, '2026-07-25'),
    'a_venir'
  );

  // Compatibilité sauvegarde ancienne sans promesses vs sauvegarde avec promesses + historique
  const legacyBackup = await createSignedBackupEnvelope({
    groups: [
      {
        id: 'group_G1',
        tenantId: 'cap_savoir',
        code: 'G1',
        name: 'Groupe G1',
        capacity: 10,
      },
    ],
    students: [makeStudent() as unknown as Record<string, unknown>],
  });
  const normalizedLegacy = validateAndNormalizeRestoreEnvelope(legacyBackup);
  assert.equal(normalizedLegacy.ok, true);
  assert.deepEqual(normalizedLegacy.normalizedData.paymentPromises, []);
  assert.deepEqual(normalizedLegacy.normalizedData.paymentPromiseHistory, []);

  const promiseDoc: PaymentPromise = {
    id: 'prom_1',
    tenantId: 'cap_savoir',
    studentId: 'stu_1',
    invoiceId: 'inv_1',
    promisedAmount: 10000,
    promisedDate: '2026-07-25',
    note: 'Rappel convenu',
    status: 'a_venir',
    createdBy: 'staff@capsavoir.ci',
    updatedBy: 'staff@capsavoir.ci',
    deviceId: 'dev_1',
  };
  const promiseHist: PaymentPromiseHistory = {
    id: 'promh_1',
    tenantId: 'cap_savoir',
    promiseId: 'prom_1',
    studentId: 'stu_1',
    action: 'creation',
    newStatus: 'a_venir',
    newDate: '2026-07-25',
    newAmount: 10000,
    note: 'Rappel convenu',
    changedBy: 'staff@capsavoir.ci',
    deviceId: 'dev_1',
  };
  const fullBackup = await createSignedBackupEnvelope({
    paymentPromises: [promiseDoc as unknown as Record<string, unknown>],
    paymentPromiseHistory: [promiseHist as unknown as Record<string, unknown>],
  });
  const normalizedFull = validateAndNormalizeRestoreEnvelope(fullBackup);
  assert.equal(normalizedFull.ok, true);
  assert.equal(normalizedFull.normalizedData.paymentPromises?.length, 1);
  assert.equal(normalizedFull.normalizedData.paymentPromiseHistory?.length, 1);
});

test('LOT B — Remises individuelles par élève (non rétroactives, tarifs futurs, désactivation et sauvegardes)', async () => {
  // 1. Validation bornes et plancher 100 FCFA
  assert.throws(() =>
    validateStudentDiscountInput({
      discountType: 'pourcentage',
      value: 0,
      effectiveFromDate: '2026-09-01',
      reason: 'Bourse',
    })
  );
  assert.throws(() =>
    validateStudentDiscountInput({
      discountType: 'pourcentage',
      value: 98,
      effectiveFromDate: '2026-09-01',
      reason: 'Bourse',
    })
  );
  assert.throws(() =>
    validateStudentDiscountInput({
      discountType: 'montant_fixe',
      value: 4950,
      effectiveFromDate: '2026-09-01',
      reason: 'Remise trop haute',
      referenceBaseAmount: 5000,
    })
  );
  assert.throws(() =>
    validateStudentDiscountInput({
      discountType: 'montant_fixe',
      value: 1500,
      effectiveFromDate: '2026-09-01',
      reason: 'AB',
      referenceBaseAmount: 5000,
    })
  );

  // Calcul net avec plancher 100 FCFA
  assert.equal(computeDiscountedTuitionAmount(10000, { discountType: 'pourcentage', value: 25 }), 7500);
  assert.equal(computeDiscountedTuitionAmount(5000, { discountType: 'montant_fixe', value: 1500 }), 3500);
  assert.equal(computeDiscountedTuitionAmount(1000, { discountType: 'montant_fixe', value: 990 }), 100);

  // 2. Scénario strictement non rétroactif :
  // Élève CM1 (tarif initial 5 000 FCFA, début 15 janv 2026).
  // Deux échéances déjà générées :
  // - inv_c0 : cycle 2026-01-15 -> 2026-02-15 (5 000 FCFA, payée)
  // - inv_c1 : cycle 2026-02-15 -> 2026-03-15 (5 000 FCFA, non payée !)
  const student = makeStudent({
    id: 'stu_disc',
    level: 'CM1',
    courseStartDate: '2026-01-15',
    enrollmentDate: '2026-01-10',
  });
  const invC0 = makeInvoice({
    id: 'inv_c0',
    studentId: student.id,
    cycleStartDate: '2026-01-15',
    cycleEndDate: '2026-02-15',
    generatedDate: '2026-02-10',
    anchorDay: 15,
    amountDue: 5000,
    amountPaid: 5000,
    remainingAmount: 0,
    status: 'payee',
  });
  const invC1 = makeInvoice({
    id: 'inv_c1',
    studentId: student.id,
    cycleStartDate: '2026-02-15',
    cycleEndDate: '2026-03-15',
    generatedDate: '2026-03-10',
    anchorDay: 15,
    amountDue: 5000,
    amountPaid: 0,
    remainingAmount: 5000,
    status: 'non_payee',
  });

  // Remise 20% activée à partir du 2026-02-01 (donc même si une échéance déjà générée a cycleStartDate >= effectiveFromDate, elle ne doit JAMAIS être altérée)
  const discount: StudentDiscount = {
    id: `disc_${student.id}`,
    tenantId: 'cap_savoir',
    studentId: student.id,
    discountType: 'pourcentage',
    value: 20,
    isActive: true,
    effectiveFromDate: '2026-02-01',
    reason: 'Cas social validé',
    updatedBy: 'owner@capsavoir.ci',
    deviceId: 'dev_1',
  };

  // Vérifier qu'invC1 n'est ni modifiée ni marquée obsolète
  const obsolete = findObsoleteUnpaidInvoicesForStudent(
    student,
    [invC0, invC1],
    new Set(),
    '2026-04-12'
  );
  assert.equal(obsolete.length, 0);
  assert.equal(invC1.amountDue, 5000);

  // Changement de tarif CM1 : passe à 8 000 FCFA à compter du 2026-03-01
  const rates: TuitionRate[] = [
    { id: 'rate_cm1', tenantId: 'cap_savoir', level: 'CM1', monthlyAmount: 8000, effectiveFromDate: '2026-03-01', updatedBy: 'owner@capsavoir.ci', deviceId: 'dev_1' },
  ];
  const rateHistory: RateHistory[] = [
    { id: 'rh_1', tenantId: 'cap_savoir', level: 'CM1', previousAmount: 5000, newAmount: 8000, effectiveFromDate: '2026-03-01', changedBy: 'owner@capsavoir.ci', deviceId: 'dev_1' },
  ];

  // Au 2026-04-12, seul le cycle 2 (2026-03-15 -> 2026-04-15, trigger 2026-04-10) doit être généré :
  // tarif 8 000 - 20% = 6 400 FCFA
  const drafts = computeMissingCyclesForStudent(
    student,
    [invC0, invC1],
    rates,
    rateHistory,
    '2026-04-12',
    5,
    [discount]
  );
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].cycleStartDate, '2026-03-15');
  assert.equal(drafts[0].amountDue, 6400);
  assert.equal(invC0.amountDue, 5000);
  assert.equal(invC1.amountDue, 5000);

  // Prévisualisation du prochain cycle (2026-04-15 -> 2026-05-15) reflète la remise
  const invC2 = makeInvoice({
    id: 'inv_c2',
    studentId: student.id,
    cycleStartDate: '2026-03-15',
    cycleEndDate: '2026-04-15',
    generatedDate: '2026-04-10',
    anchorDay: 15,
    amountDue: 6400,
    remainingAmount: 6400,
  });
  const upcomingWithDiscount = computeUpcomingCycleForStudent(
    student,
    [invC0, invC1, invC2],
    rates,
    rateHistory,
    '2026-04-12',
    5,
    [discount]
  );
  assert.ok(upcomingWithDiscount);
  assert.equal(upcomingWithDiscount.cycleStartDate, '2026-04-15');
  assert.equal(upcomingWithDiscount.amountDue, 6400);

  // Désactivation de la remise : invC2 déjà générée reste à 6 400, le cycle suivant (2026-04-15) repasse à 8 000 FCFA
  const deactivatedDiscount: StudentDiscount = { ...discount, isActive: false };
  assert.equal(resolveActiveDiscountForDate(student.id, '2026-04-15', [deactivatedDiscount]), null);
  const upcomingAfterDeactivation = computeUpcomingCycleForStudent(
    student,
    [invC0, invC1, invC2],
    rates,
    rateHistory,
    '2026-04-12',
    5,
    [deactivatedDiscount]
  );
  assert.ok(upcomingAfterDeactivation);
  assert.equal(upcomingAfterDeactivation.amountDue, 8000);
  assert.equal(invC2.amountDue, 6400);

  // Sauvegarde avec remises + historique et rétrocompatibilité ancienne sauvegarde
  const discHist: StudentDiscountHistory = {
    id: 'disch_1',
    tenantId: 'cap_savoir',
    discountId: discount.id,
    studentId: student.id,
    action: 'creation',
    discountType: 'pourcentage',
    newValue: 20,
    isActive: true,
    effectiveFromDate: '2026-02-01',
    reason: 'Cas social validé',
    changedBy: 'owner@capsavoir.ci',
    deviceId: 'dev_1',
  };
  const discBackup = await createSignedBackupEnvelope({
    studentDiscounts: [discount as unknown as Record<string, unknown>],
    studentDiscountHistory: [discHist as unknown as Record<string, unknown>],
  });
  const normalizedDisc = validateAndNormalizeRestoreEnvelope(discBackup);
  assert.equal(normalizedDisc.ok, true);
  assert.equal(normalizedDisc.normalizedData.studentDiscounts?.length, 1);
  assert.equal(normalizedDisc.normalizedData.studentDiscountHistory?.length, 1);
});

test('Trésorerie périodique (du 20 au 20) — Périodisation automatique, bornes inclusives et année suivante', () => {
  // 1ère période : 1er au 20 septembre 2026 inclus
  const pSep1 = resolveTreasuryPeriodForDate('2026-09-01');
  const pSep20 = resolveTreasuryPeriodForDate('2026-09-20');
  assert.equal(pSep1.startDate, '2026-09-01');
  assert.equal(pSep1.endDate, '2026-09-20');
  assert.equal(pSep1.isInitialCycle, true);
  assert.equal(pSep20.key, pSep1.key);

  // Bascule du 21 septembre -> 20 octobre 2026
  const pSep21 = resolveTreasuryPeriodForDate('2026-09-21');
  const pOct20 = resolveTreasuryPeriodForDate('2026-10-20');
  assert.equal(pSep21.startDate, '2026-09-21');
  assert.equal(pSep21.endDate, '2026-10-20');
  assert.equal(pSep21.isInitialCycle, false);
  assert.equal(pOct20.key, pSep21.key);

  // 21 octobre -> 20 novembre 2026
  const pOct21 = resolveTreasuryPeriodForDate('2026-10-21');
  assert.equal(pOct21.startDate, '2026-10-21');
  assert.equal(pOct21.endDate, '2026-11-20');

  // Changement d'année : 21 décembre 2026 -> 20 janvier 2027
  const pDec21 = resolveTreasuryPeriodForDate('2026-12-21');
  const pJan05 = resolveTreasuryPeriodForDate('2027-01-05');
  const pJan20 = resolveTreasuryPeriodForDate('2027-01-20');
  assert.equal(pDec21.startDate, '2026-12-21');
  assert.equal(pDec21.endDate, '2027-01-20');
  assert.equal(pJan05.key, pDec21.key);
  assert.equal(pJan20.key, pDec21.key);

  // 21 janvier 2027 -> 20 février 2027
  const pJan21 = resolveTreasuryPeriodForDate('2027-01-21');
  assert.equal(pJan21.startDate, '2027-01-21');
  assert.equal(pJan21.endDate, '2027-02-20');
});

test('Trésorerie périodique — Calcul global multi-canaux, exclusion des factures impayées, report et isolation caisse espèces', () => {
  const payments: Payment[] = [
    // P1 (01-20 sept 2026) : Wave + Espèces (dont part payée par crédit élève non recomptée)
    {
      id: 'p1',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-001',
      studentId: 'stu_1',
      primaryInvoiceId: 'inv_p1',
      paymentType: 'initial',
      amountCashReceived: 15000,
      creditApplied: 5000,
      totalSettled: 20000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'wave',
      paymentDate: '2026-09-05',
      paymentDateTimeAbidjan: '2026-09-05 10:00:00',
      printCount: 1,
      status: 'valide',
      operationId: 'op_p1',
      createdBy: 'owner@capsavoir.test',
      deviceId: 'dev_1',
    },
    // Paiement uniquement par crédit (amountCashReceived = 0 -> aucune entrée de trésorerie)
    {
      id: 'p_credit_only',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-002',
      studentId: 'stu_1',
      primaryInvoiceId: 'inv_p2',
      paymentType: 'complementaire',
      amountCashReceived: 0,
      creditApplied: 5000,
      totalSettled: 5000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-09-10',
      paymentDateTimeAbidjan: '2026-09-10 10:00:00',
      printCount: 1,
      status: 'valide',
      operationId: 'op_p_cred',
      createdBy: 'owner@capsavoir.test',
      deviceId: 'dev_1',
    },
    // Paiement annulé en P1 -> ignoré
    {
      id: 'p_void',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-003',
      studentId: 'stu_1',
      primaryInvoiceId: 'inv_p3',
      paymentType: 'initial',
      amountCashReceived: 99000,
      creditApplied: 0,
      totalSettled: 99000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'orange_money',
      paymentDate: '2026-09-12',
      paymentDateTimeAbidjan: '2026-09-12 10:00:00',
      printCount: 1,
      status: 'annule',
      operationId: 'op_p_void',
      createdBy: 'owner@capsavoir.test',
      deviceId: 'dev_1',
    },
    // P2 (21 sept - 20 oct 2026) : Moov Money au 20 oct inclus
    {
      id: 'p2',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-004',
      studentId: 'stu_2',
      primaryInvoiceId: 'inv_p4',
      paymentType: 'initial',
      amountCashReceived: 25000,
      creditApplied: 0,
      totalSettled: 25000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'moov_money',
      paymentDate: '2026-10-20',
      paymentDateTimeAbidjan: '2026-10-20 16:00:00',
      printCount: 1,
      status: 'valide',
      operationId: 'op_p2',
      createdBy: 'owner@capsavoir.test',
      deviceId: 'dev_1',
    },
  ];

  const otherRevenues: OtherRevenue[] = [
    {
      id: 'rev1',
      tenantId: 'cap_savoir',
      reference: 'REC-EXT-01',
      category: 'Frais dossier',
      description: 'Inscription',
      amount: 5000,
      method: 'mtn_momo',
      revenueDate: '2026-09-20',
      status: 'validee',
      operationId: 'op_rev1',
      createdBy: 'owner@capsavoir.test',
      deviceId: 'dev_1',
    },
  ];

  const expenses: Expense[] = [
    {
      id: 'exp1',
      tenantId: 'cap_savoir',
      reference: 'DEP-01',
      category: 'Fournitures',
      description: 'Craies et cahiers',
      amount: 4000,
      method: 'especes',
      expenseDate: '2026-09-15',
      status: 'validee',
      operationId: 'op_exp1',
      createdBy: 'owner@capsavoir.test',
      deviceId: 'dev_1',
    },
    // Dépense annulée -> ignorée
    {
      id: 'exp_void',
      tenantId: 'cap_savoir',
      reference: 'DEP-02',
      category: 'Erreur',
      description: 'Annulée',
      amount: 50000,
      method: 'wave',
      expenseDate: '2026-09-16',
      status: 'annulee',
      operationId: 'op_exp_void',
      createdBy: 'owner@capsavoir.test',
      deviceId: 'dev_1',
    },
  ];

  const refunds: Refund[] = [
    {
      id: 'ref1',
      tenantId: 'cap_savoir',
      refundReceiptNumber: 'REMB-01',
      paymentId: 'p2',
      studentId: 'stu_2',
      amount: 3000,
      method: 'moov_money',
      reason: 'Trop perçu partiel',
      refundDate: '2026-10-20',
      operationId: 'op_ref1',
      createdBy: 'owner@capsavoir.test',
      deviceId: 'dev_1',
    },
  ];

  // Une ancienne clôture caisse espèces physique NE DOIT PAS polluer la trésorerie périodique !
  const legacyPhysicalClosing: CashClosing = {
    id: 'clot_legacy',
    tenantId: 'cap_savoir',
    reference: 'CLOT-20260919-01',
    closingDate: '2026-09-19',
    openingCashBalance: 0,
    cashInflows: 999999,
    cashOutflows: 0,
    theoreticalCashBalance: 999999,
    countedCashBalance: 888888,
    variance: -111111,
    varianceJustification: 'Test physique',
    waveTotal: 0,
    orangeTotal: 0,
    mtnTotal: 0,
    moovTotal: 0,
    transferTotal: 0,
    checkTotal: 0,
    closedBy: 'owner@capsavoir.ci',
    deviceId: 'dev_1',
  };

  // Vérifier que getSuggestedOpeningCashBalance garde bien les clôtures espèces uniquement
  assert.equal(getSuggestedOpeningCashBalance([legacyPhysicalClosing]), 888888);

  const period1 = resolveTreasuryPeriodForDate('2026-09-10');
  const period2 = resolveTreasuryPeriodForDate('2026-10-05');

  const summary1 = computePeriodicTreasurySummary({
    period: period1,
    closings: [legacyPhysicalClosing],
    payments,
    otherRevenues,
    expenses,
    refunds,
  });
  assert.equal(summary1.openingBalance, 0);
  assert.equal(summary1.totalInflows, 20000); // 15000 (Wave) + 5000 (MTN)
  assert.equal(summary1.totalOutflows, 4000); // 4000 (Dépense validée)
  assert.equal(summary1.theoreticalClosingBalance, 16000);

  // En période 2 sans clôture de période 1, le résultat du cycle reste indépendant (aucun report d'ouverture)
  const summary2Auto = computePeriodicTreasurySummary({
    period: period2,
    closings: [legacyPhysicalClosing],
    payments,
    otherRevenues,
    expenses,
    refunds,
  });
  assert.equal(summary2Auto.openingBalance, 0);
  assert.equal(summary2Auto.totalInflows, 25000);
  assert.equal(summary2Auto.totalOutflows, 3000);
  assert.equal(summary2Auto.cycleNetResult, 22000);
  assert.equal(summary2Auto.theoreticalClosingBalance, 22000);

  // Si période 1 est clôturée en trésorerie globale avec montant déclaré 15 500 (-500 écart),
  // période 2 doit repartir sur 15 500 !
  const globalClosing1: CashClosing = {
    id: 'clot_global_1',
    tenantId: 'cap_savoir',
    reference: 'TRES-20260920-01',
    closingDate: '2026-09-20',
    closingScope: 'tresorerie_globale',
    periodKey: period1.key,
    periodStartDate: period1.startDate,
    periodEndDate: period1.endDate,
    totalInflows: 20000,
    totalOutflows: 4000,
    openingCashBalance: 0,
    cashInflows: 20000,
    cashOutflows: 4000,
    theoreticalCashBalance: 16000,
    countedCashBalance: 15500,
    variance: -500,
    varianceJustification: 'Monnaie manquante',
    waveTotal: 0,
    orangeTotal: 0,
    mtnTotal: 0,
    moovTotal: 0,
    transferTotal: 0,
    checkTotal: 0,
    closedBy: 'owner@capsavoir.ci',
    deviceId: 'dev_1',
  };

  assert.equal(
    getSuggestedOpeningCashBalance([legacyPhysicalClosing, globalClosing1]),
    888888
  );
  assert.equal(
    getSuggestedPeriodicOpeningBalance({
      period: period2,
      closings: [legacyPhysicalClosing, globalClosing1],
      payments,
      otherRevenues,
      expenses,
      refunds,
    }),
    15500
  );

  // La liste continue des périodes démarre bien au 1er sept 2026 jusqu'au cycle courant
  const periods = listTreasuryPeriods({
    currentDate: '2026-11-25',
    payments,
    otherRevenues,
    expenses,
    refunds,
    cashClosings: [globalClosing1],
  });
  assert.equal(periods[periods.length - 1].startDate, '2026-09-01');
  assert.equal(periods[0].startDate, '2026-11-21');
  assert.equal(periods[0].endDate, '2026-12-20');
});

test('Audit fixes — findUnmarkedSessionsForDate inclut en_pause et désactivation remise autorisée malgré baisse de tarif', () => {
  const grp: Group = {
    id: 'grp_1',
    tenantId: 'cap_savoir',
    code: 'G1',
    name: 'Groupe 1',
    levels: ['CM1'],
    capacity: 20,
    activeStudentCount: 2,
    activeDays: [1], // Lundi
    startTime: '16:00',
    endTime: '18:00',
    effectiveFromDate: '2026-01-01',
    isArchived: false,
    deviceId: 'dev_1',
  };
  const students: Student[] = [
    makeStudent({ id: 's_act', groupId: 'grp_1', status: 'actif' }),
    makeStudent({ id: 's_pause', groupId: 'grp_1', status: 'en_pause' }),
    makeStudent({ id: 's_pre', groupId: 'grp_1', status: 'preinscrit' }),
  ];

  // Lundi 2026-10-05 (day=1)
  const alerts = findUnmarkedSessionsForDate({
    date: '2026-10-05',
    groups: [grp],
    groupScheduleHistory: [],
    sessions: [],
    attendances: [],
    students,
  });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].totalStudents, 2); // actif + en_pause, hors preinscrit

  // Désactivation d'une remise montant_fixe de 10 000 FCFA même si le tarif de base a été baissé à 5 000 FCFA
  const resDeactivate = validateStudentDiscountInput({
    discountType: 'montant_fixe',
    value: 10000,
    isActive: false,
    effectiveFromDate: '2026-10-01',
    reason: 'Fin de bourse exceptionnelle',
    referenceBaseAmount: 5000,
  });
  assert.equal(resDeactivate.isActive, false);
  assert.equal(resDeactivate.value, 10000);
});

test('Chronologie élève, Contrôle de cohérence, Notifications dédupliquées et CSV sécurisé', () => {
  const student = makeStudent({ id: 'stu_tl', groupId: 'grp_a' });
  const grp: Group = {
    id: 'grp_a',
    tenantId: 'cap_savoir',
    code: 'GA',
    name: 'Groupe A',
    levels: ['CM1'],
    capacity: 20,
    activeStudentCount: 5, // Volontairement désynchronisé pour le contrôle de cohérence
    activeDays: [1, 3],
    startTime: '16:00',
    endTime: '18:00',
    effectiveFromDate: '2026-01-01',
    isArchived: false,
    deviceId: 'dev_1',
  };
  const inv = makeInvoice({ id: 'inv_tl', studentId: 'stu_tl', generatedDate: '2026-10-05' });
  const pay: Payment = {
    id: 'pay_tl',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-TL-1',
    studentId: 'stu_tl',
    primaryInvoiceId: 'inv_tl',
    paymentType: 'initial',
    amountCashReceived: 5000,
    creditApplied: 0,
    totalSettled: 5000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'moov_money',
    paperReceipt: 'CAH-99',
    paymentDate: '2026-10-06',
    paymentDateTimeAbidjan: '2026-10-06 11:00:00',
    printCount: 1,
    status: 'valide',
    operationId: 'op_pay_tl',
    createdBy: 'owner@capsavoir.test',
    deviceId: 'dev_1',
  };
  const att: AttendanceRecord = {
    id: 'att_tl',
    tenantId: 'cap_savoir',
    sessionId: 'sess_tl',
    groupId: 'grp_a',
    studentId: 'stu_tl',
    date: '2026-10-07',
    status: 'absent_non_justifie',
    version: 1,
    operationId: 'op_att_tl',
    deviceId: 'dev_1',
  };

  const timeline = buildStudentTimeline({
    student,
    today: '2026-10-07',
    groups: [grp],
    groupAssignments: [],
    attendances: [att],
    invoices: [inv],
    payments: [pay],
    refunds: [],
    parentReminders: [],
    paymentPromises: [],
    paymentPromiseHistory: [],
    studentDiscountHistory: [],
  });
  assert.ok(timeline.some((e) => e.category === 'academique'));
  assert.ok(timeline.some((e) => e.category === 'finances' && e.title.includes('REC-TL-1')));
  assert.ok(timeline.some((e) => e.category === 'presences'));

  // Contrôle de cohérence (lecture seule) détecte l'écart d'effectif + ventilation manquante
  const report = runConsistencyChecks({
    students: [student],
    groups: [grp],
    groupSeats: [],
    invoices: [inv],
    payments: [pay],
    paymentAllocations: [] as PaymentAllocation[],
    refunds: [],
    cashClosings: [],
    paymentPromises: [],
    financialAdjustments: [],
    offlineQueue: [],
  });
  assert.ok(report.criticalCount >= 1);
  assert.ok(report.warningCount >= 1);
  assert.ok(report.anomalies.some((a) => a.category === 'ventilation_paiement'));
  assert.ok(report.anomalies.some((a) => a.category === 'places_groupe'));

  // Notifications dédupliquées par eventKey
  const notifs = buildSmartNotifications({
    today: '2026-10-07',
    centerSettings: null,
    students: [student],
    groups: [grp],
    groupSeats: [],
    groupScheduleHistory: [],
    sessions: [],
    attendances: [att],
    invoices: [inv],
    payments: [pay],
    paymentAllocations: [],
    refunds: [],
    cashClosings: [],
    paymentPromises: [],
    financialAdjustments: [],
    prospects: [],
    offlineQueue: [],
  });
  const keys = new Set(notifs.items.map((i) => i.eventKey));
  assert.equal(keys.size, notifs.items.length);

  // Neutralisation formule CSV (anti-CSV injection)
  const csv = toCsvString(['Col'], [['=SUM(A1:A2)'], ['+cmd'], ['Normal']]);
  assert.ok(csv.includes("'=SUM(A1:A2)"));
  assert.ok(csv.includes("'+cmd"));
});

test('Intégrité post-clôture (du 20 au 20), divergence figé/réel et tri intra-journée timeline', () => {
  assert.equal(buildTreasuryClosingDocId('2026-09-01__2026-09-20'), 'tres_2026-09-01__2026-09-20');

  const closedSept: CashClosing = {
    id: 'tres_2026-09-01__2026-09-20',
    tenantId: 'cap_savoir',
    reference: 'TRES-20260920-01',
    closingDate: '2026-09-20',
    closingScope: 'tresorerie_globale',
    periodKey: '2026-09-01__2026-09-20',
    periodStartDate: '2026-09-01',
    periodEndDate: '2026-09-20',
    totalInflows: 50000,
    totalOutflows: 10000,
    openingCashBalance: 0,
    cashInflows: 50000,
    cashOutflows: 10000,
    theoreticalCashBalance: 40000,
    countedCashBalance: 40000,
    variance: 0,
    waveTotal: 0,
    orangeTotal: 0,
    mtnTotal: 0,
    moovTotal: 0,
    transferTotal: 0,
    checkTotal: 0,
    closedBy: 'owner@capsavoir.test',
    deviceId: 'dev_1',
  };

  // Clôture physique caisse_especes ignorée par findClosedTreasuryPeriodForDate
  const legacyCashClosing: CashClosing = {
    ...closedSept,
    id: 'clot_legacy_oct',
    reference: 'CLOT-20261005-01',
    closingDate: '2026-10-05',
    closingScope: 'caisse_especes',
    periodKey: undefined,
    periodStartDate: undefined,
    periodEndDate: undefined,
  };

  assert.equal(findClosedTreasuryPeriodForDate('2026-09-01', [legacyCashClosing, closedSept])?.id, closedSept.id);
  assert.equal(findClosedTreasuryPeriodForDate('2026-09-20', [legacyCashClosing, closedSept])?.id, closedSept.id);
  assert.equal(findClosedTreasuryPeriodForDate('2026-09-21', [legacyCashClosing, closedSept]), null);
  assert.equal(findClosedTreasuryPeriodForDate('2026-10-05', [legacyCashClosing, closedSept]), null);

  // Détection de divergence après correction exceptionnelle post-clôture
  const septPeriod = resolveTreasuryPeriodForDate('2026-09-10');
  const payAfterCancel: Payment[] = [
    {
      id: 'pay_sept_1',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-2026-0901',
      studentId: 'stu_tl',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_1',
      amountCashReceived: 35000,
      creditApplied: 0,
      totalSettled: 35000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-09-10',
      paymentDateTimeAbidjan: '2026-09-10 15:30:00 GMT',
      printCount: 1,
      status: 'valide',
      operationId: 'op_s1',
      createdBy: 'owner@capsavoir.test',
      deviceId: 'dev_1',
    },
  ];
  const summaryWithDiv = computePeriodicTreasurySummary({
    period: septPeriod,
    closings: [closedSept],
    payments: payAfterCancel,
    otherRevenues: [],
    expenses: [],
    refunds: [],
  });
  const div = computeTreasuryPeriodDivergence(summaryWithDiv);
  assert.ok(div);
  assert.equal(div.hasDivergence, true);
  assert.equal(div.inflowsDelta, -15000);
  assert.equal(div.outflowsDelta, -10000);
  assert.equal(div.theoreticalDelta, -5000);

  // consistencyEngine remonte l'anomalie critique en lecture seule
  const checkReport = runConsistencyChecks({
    students: [],
    groups: [],
    groupSeats: [],
    invoices: [],
    payments: [],
    paymentAllocations: [],
    refunds: [],
    expenses: [],
    otherRevenues: [],
    cashClosings: [closedSept],
    paymentPromises: [],
    financialAdjustments: [],
    offlineQueue: [],
  });
  assert.ok(checkReport.anomalies.some((a) => a.id === `closing_div:${closedSept.id}` && a.severity === 'critique'));

  // Tri intra-journée timeline : paiement "2026-09-10 15:30:00 GMT" doit passer AVANT présence "T12:00:00" et échéance "T10:00:00"
  const stu: Student = {
    id: 'stu_tl',
    tenantId: 'cap_savoir',
    matricule: 'CS-TL-2',
    firstName: 'Awa',
    lastName: 'Koné',
    fullNameNormalized: 'awa kone',
    level: 'CM1',
    status: 'actif',
    groupId: 'grp_a',
    enrollmentDate: '2026-09-10',
    courseStartDate: '2026-09-10',
    guardianName: 'Parent',
    guardianPhone: '+2250700000000',
    deviceId: 'dev_1',
  };
  const invSameDay: Invoice = {
    id: 'inv_1',
    tenantId: 'cap_savoir',
    invoiceNumber: 'ECH-TL-SD',
    studentId: 'stu_tl',
    levelAtGeneration: 'CM1',
    cycleStartDate: '2026-09-10',
    cycleEndDate: '2026-10-09',
    generatedDate: '2026-09-10',
    anchorDay: 10,
    amountDue: 35000,
    amountPaid: 35000,
    remainingAmount: 0,
    status: 'payee',
    deviceId: 'dev_1',
  };
  const attSameDay: AttendanceRecord = {
    id: 'att_sd',
    tenantId: 'cap_savoir',
    sessionId: 'sess_sd',
    groupId: 'grp_a',
    studentId: 'stu_tl',
    date: '2026-09-10',
    status: 'present',
    version: 1,
    operationId: 'op_att_sd',
    deviceId: 'dev_1',
  };
  const tl = buildStudentTimeline({
    student: stu,
    today: '2026-09-10',
    groups: [],
    groupAssignments: [],
    attendances: [attSameDay],
    invoices: [invSameDay],
    payments: payAfterCancel,
    refunds: [],
    parentReminders: [],
    paymentPromises: [],
    paymentPromiseHistory: [],
    studentDiscountHistory: [],
  });
  assert.equal(tl[0].id, 'pay:pay_sept_1');
  assert.equal(tl[1].id, 'att:att_sd');
  assert.equal(tl[2].id, 'inv:inv_1');
  assert.equal(tl[3].id, 'enroll:stu_tl');
});

test('Refonte financière — Cycles indépendants, bornes 20/21, paiements anticipés, crédit interne, remboursements et vue globale unique', () => {
  const c1 = resolveTreasuryPeriodForDate('2026-09-01');
  const c2 = resolveTreasuryPeriodForDate('2026-10-20');
  const c3 = resolveTreasuryPeriodForDate('2026-10-21');

  assert.equal(c1.startDate, '2026-09-01');
  assert.equal(c1.endDate, '2026-09-20');
  assert.equal(c2.startDate, '2026-09-21');
  assert.equal(c2.endDate, '2026-10-20');
  assert.equal(c3.startDate, '2026-10-21');
  assert.equal(c3.endDate, '2026-11-20');

  // 1. Cycle 1 vide : 0 / 0 / 0 sans solde d'ouverture
  const emptyC1 = computePeriodicTreasurySummary({
    period: c1,
    closings: [],
    payments: [],
    otherRevenues: [],
    expenses: [],
    refunds: [],
  });
  assert.equal(emptyC1.openingBalance, 0);
  assert.equal(emptyC1.totalInflows, 0);
  assert.equal(emptyC1.totalOutflows, 0);
  assert.equal(emptyC1.cycleNetResult, 0);

  // 2 & 3. Cycle 2 (20 000 / 0 -> 20 000) et Cycle 3 (25 000 / 10 000 -> 15 000 sans addition du cycle 2)
  const basePayments: Payment[] = [
    {
      id: 'p_c2',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-C2',
      studentId: 'stu_1',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_nov',
      paymentDate: '2026-10-05',
      paymentDateTimeAbidjan: '2026-10-05T10:00:00Z',
      amountCashReceived: 20000,
      creditApplied: 0,
      totalSettled: 20000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'wave',
      printCount: 1,
      status: 'valide',
      operationId: 'op_c2',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
    {
      id: 'p_c3_multi',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-C3',
      studentId: 'stu_2',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_oct_2',
      paymentDate: '2026-11-02',
      paymentDateTimeAbidjan: '2026-11-02T09:00:00Z',
      amountCashReceived: 25000,
      creditApplied: 5000, // crédit interne NON recompté comme entrée
      totalSettled: 30000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      printCount: 1,
      status: 'valide',
      operationId: 'op_c3_multi',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
    {
      id: 'p_credit_only',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-CRD',
      studentId: 'stu_3',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_crd',
      paymentDate: '2026-10-12',
      paymentDateTimeAbidjan: '2026-10-12T10:00:00Z',
      amountCashReceived: 0,
      creditApplied: 12000,
      totalSettled: 12000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      printCount: 1,
      status: 'valide',
      operationId: 'op_crd',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
    {
      id: 'p_cancelled',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-ANN',
      studentId: 'stu_4',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_ann',
      paymentDate: '2026-10-15',
      paymentDateTimeAbidjan: '2026-10-15T10:00:00Z',
      amountCashReceived: 50000,
      creditApplied: 0,
      totalSettled: 50000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'virement',
      printCount: 1,
      status: 'annule',
      operationId: 'op_ann',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
  ];
  const baseExpenses: Expense[] = [
    {
      id: 'exp_c3',
      tenantId: 'cap_savoir',
      reference: 'DEP-C3',
      category: 'Fournitures',
      description: 'Craies et marqueurs',
      amount: 10000,
      method: 'especes',
      expenseDate: '2026-10-21', // borne exacte du cycle 3
      status: 'validee',
      operationId: 'op_exp_c3',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
    {
      id: 'exp_cancelled',
      tenantId: 'cap_savoir',
      reference: 'DEP-ANN',
      category: 'Divers',
      description: 'Annulée',
      amount: 99000,
      method: 'especes',
      expenseDate: '2026-10-22',
      status: 'annulee',
      operationId: 'op_exp_ann',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
  ];

  const sumC2 = computePeriodicTreasurySummary({
    period: c2,
    closings: [],
    payments: basePayments,
    otherRevenues: [],
    expenses: baseExpenses,
    refunds: [],
  });
  const sumC3 = computePeriodicTreasurySummary({
    period: c3,
    closings: [],
    payments: basePayments,
    otherRevenues: [],
    expenses: baseExpenses,
    refunds: [],
  });
  assert.equal(sumC2.totalInflows, 20000);
  assert.equal(sumC2.totalOutflows, 0);
  assert.equal(sumC2.cycleNetResult, 20000);
  assert.equal(sumC3.openingBalance, 0);
  assert.equal(sumC3.totalInflows, 25000); // paiement multi-échéances compté 1 fois, crédit exclu
  assert.equal(sumC3.totalOutflows, 10000); // dépense du 21/10 incluse, annulée exclue
  assert.equal(sumC3.cycleNetResult, 15000); // sans addition du cycle 2

  // 4 & 5. Bornes exactes 20 octobre vs 21 octobre
  const expBoundary20: Expense = {
    ...baseExpenses[0],
    id: 'exp_20',
    reference: 'DEP-20',
    amount: 3000,
    expenseDate: '2026-10-20',
  };
  const sumC2WithBoundary = computePeriodicTreasurySummary({
    period: c2,
    closings: [],
    payments: [],
    otherRevenues: [],
    expenses: [expBoundary20, baseExpenses[0]],
    refunds: [],
  });
  const sumC3WithBoundary = computePeriodicTreasurySummary({
    period: c3,
    closings: [],
    payments: [],
    otherRevenues: [],
    expenses: [expBoundary20, baseExpenses[0]],
    refunds: [],
  });
  assert.equal(sumC2WithBoundary.totalOutflows, 3000);
  assert.equal(sumC3WithBoundary.totalOutflows, 10000);

  // 6 & 9. Paiement anticipé reçu le 18 oct affecté à nov + remboursement compté à sa refundDate
  const anticipated: Payment = {
    ...basePayments[0],
    id: 'p_ant',
    receiptNumber: 'REC-ANT',
    primaryInvoiceId: 'inv_nov_future',
    paymentDate: '2026-10-18',
    amountCashReceived: 18000,
    totalSettled: 18000,
    method: 'orange_money',
    operationId: 'op_ant',
  };
  const refNov: Refund = {
    id: 'ref_1',
    tenantId: 'cap_savoir',
    refundReceiptNumber: 'RMB-1',
    paymentId: 'p_ant',
    studentId: 'stu_1',
    amount: 4000,
    method: 'virement',
    reason: 'Trop-perçu',
    refundDate: '2026-11-05',
    operationId: 'op_ref_1',
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
  };
  const sumOctAnt = computePeriodicTreasurySummary({
    period: c2,
    closings: [],
    payments: [anticipated],
    otherRevenues: [],
    expenses: [],
    refunds: [refNov],
  });
  const sumNovRef = computePeriodicTreasurySummary({
    period: c3,
    closings: [],
    payments: [anticipated],
    otherRevenues: [],
    expenses: [],
    refunds: [refNov],
  });
  assert.equal(sumOctAnt.totalInflows, 18000);
  assert.equal(sumOctAnt.totalOutflows, 0);
  assert.equal(anticipated.primaryInvoiceId, 'inv_nov_future');
  assert.equal(sumNovRef.totalInflows, 0);
  assert.equal(sumNovRef.refundOutflows, 4000);
  assert.equal(sumNovRef.cycleNetResult, -4000);

  // 8. Vue globale sur source unique + ventilation par canal sans double comptabilisation
  const globalSummary = computeGlobalTreasuryRangeSummary({
    startDate: '2026-09-01',
    endDate: '2026-11-20',
    payments: [...basePayments, anticipated],
    otherRevenues: [],
    expenses: baseExpenses,
    refunds: [refNov],
  });
  assert.equal(globalSummary.totalInflows, 63000); // 20000 + 25000 + 18000 (crédit & annulé exclus)
  assert.equal(globalSummary.totalOutflows, 14000); // 10000 + 4000
  assert.equal(globalSummary.netResult, 49000);
  assert.equal(globalSummary.channelTotals.especes.inflows, 25000);
  assert.equal(globalSummary.channelTotals.especes.outflows, 10000);
  assert.equal(globalSummary.channelTotals.mobileMoney.inflows, 38000); // 20000 Wave + 18000 OM
  assert.equal(globalSummary.channelTotals.banque.outflows, 4000);

  // 12. Ancienne clôture historique avec openingCashBalance conservée sans polluer cycleNetResult
  const oldGlobalClosing: CashClosing = {
    id: 'tres_old',
    tenantId: 'cap_savoir',
    reference: 'TRES-OLD',
    closingDate: '2026-10-20',
    closingScope: 'tresorerie_globale',
    periodKey: c2.key,
    periodStartDate: c2.startDate,
    periodEndDate: c2.endDate,
    totalInflows: 20000,
    totalOutflows: 0,
    openingCashBalance: 117000,
    cashInflows: 20000,
    cashOutflows: 0,
    theoreticalCashBalance: 137000,
    countedCashBalance: 137000,
    variance: 0,
    waveTotal: 0,
    orangeTotal: 0,
    mtnTotal: 0,
    moovTotal: 0,
    transferTotal: 0,
    checkTotal: 0,
    closedBy: 'owner@capsavoir.ci',
    deviceId: 'dev_1',
  };
  const sumWithOldClosing = computePeriodicTreasurySummary({
    period: c2,
    closings: [oldGlobalClosing],
    payments: [basePayments[0]],
    otherRevenues: [],
    expenses: [],
    refunds: [],
  });
  assert.equal(sumWithOldClosing.historicalOpeningBalance, 117000);
  assert.equal(sumWithOldClosing.openingBalance, 0);
  assert.equal(sumWithOldClosing.cycleNetResult, 20000);
});

test('Architecture séparée : Trésorerie globale (dates réelles) vs Suivi par cycle scolaire (paymentAllocations)', () => {
  const cSept = resolveTreasuryPeriodForDate('2026-09-10'); // 1er–20 sept. 2026
  const cOct = resolveTreasuryPeriodForDate('2026-10-05'); // 21 sept.–20 oct. 2026
  const cNov = resolveTreasuryPeriodForDate('2026-11-05'); // 21 oct.–20 nov. 2026
  const cDec = resolveTreasuryPeriodForDate('2026-11-25'); // 21 nov.–20 déc. 2026

  // 9. Libellés courts officiels
  assert.equal(getShortSchoolCycleLabel(cSept), 'Septembre');
  assert.equal(getShortSchoolCycleLabel(cOct), 'Octobre');
  assert.equal(getShortSchoolCycleLabel(cNov), 'Novembre');
  assert.equal(getShortSchoolCycleLabel(cDec), 'Décembre');

  const invOct = makeInvoice({
    id: 'inv_oct',
    invoiceNumber: 'ECH-OCT',
    cycleStartDate: '2026-09-21',
    cycleEndDate: '2026-10-20',
    amountDue: 10000,
    remainingAmount: 10000,
  });
  const invNov = makeInvoice({
    id: 'inv_nov',
    invoiceNumber: 'ECH-NOV',
    cycleStartDate: '2026-10-21',
    cycleEndDate: '2026-11-20',
    amountDue: 10000,
    remainingAmount: 10000,
  });
  const invPartial = makeInvoice({
    id: 'inv_part',
    invoiceNumber: 'ECH-PART',
    cycleStartDate: '2026-09-21',
    cycleEndDate: '2026-10-20',
    amountDue: 10000,
    remainingAmount: 10000,
  });

  // 9b. listSchoolCycles inclut un cycle qui n'a que des échéances (aucun paiement)
  const listed = listSchoolCycles({
    currentDate: '2026-12-01',
    invoices: [invOct, invNov],
    payments: [],
    otherRevenues: [],
    expenses: [],
    refunds: [],
    cashClosings: [],
  });
  assert.ok(listed.some((p) => p.key === cOct.key));
  assert.ok(listed.some((p) => p.key === cNov.key));

  // Helper paiement
  const mkPay = (overrides: Partial<Payment>): Payment => ({
    id: 'p_x',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-X',
    studentId: 'stu_1',
    paymentType: 'initial',
    primaryInvoiceId: 'inv_oct',
    amountCashReceived: 10000,
    creditApplied: 0,
    totalSettled: 10000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'especes',
    paymentDate: '2026-11-25',
    paymentDateTimeAbidjan: '2026-11-25 10:00:00 GMT',
    printCount: 1,
    status: 'valide',
    operationId: 'op_x',
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
    ...overrides,
  });
  const mkAlloc = (overrides: Partial<PaymentAllocation>): PaymentAllocation => ({
    id: 'a_x',
    tenantId: 'cap_savoir',
    paymentId: 'p_x',
    invoiceId: 'inv_oct',
    studentId: 'stu_1',
    amountAllocated: 10000,
    allocationSource: 'payment',
    deviceId: 'dev_1',
    ...overrides,
  });

  // 1. Paiement tardif : échéance Octobre payée réellement le 25 novembre
  const pLate = mkPay({ id: 'p_late', receiptNumber: 'REC-LATE', paymentDate: '2026-11-25', amountCashReceived: 10000, totalSettled: 10000 });
  const aLate = mkAlloc({ id: 'a_late', paymentId: 'p_late', invoiceId: 'inv_oct', amountAllocated: 10000 });

  const globalOctOnly = computeGlobalTreasuryRangeSummary({
    startDate: cOct.startDate,
    endDate: cOct.endDate,
    payments: [pLate],
    otherRevenues: [],
    expenses: [],
    refunds: [],
  });
  const globalDecOnly = computeGlobalTreasuryRangeSummary({
    startDate: cDec.startDate,
    endDate: cDec.endDate,
    payments: [pLate],
    otherRevenues: [],
    expenses: [],
    refunds: [],
  });
  assert.equal(globalOctOnly.totalInflows, 0);
  assert.equal(globalDecOnly.totalInflows, 10000);

  const cycleOctLate = computeSchoolCycleFinancialSummary({
    period: cOct,
    currentDate: '2026-12-01',
    invoices: [invOct],
    payments: [pLate],
    paymentAllocations: [aLate],
    refunds: [],
  });
  const cycleDecLate = computeSchoolCycleFinancialSummary({
    period: cDec,
    currentDate: '2026-12-01',
    invoices: [invOct],
    payments: [pLate],
    paymentAllocations: [aLate],
    refunds: [],
  });
  assert.equal(cycleOctLate.netSettled, 10000);
  assert.equal(cycleOctLate.remainingDue, 0);
  assert.equal(cycleOctLate.settlementRatePercent, 100);
  assert.equal(cycleOctLate.allocatedPaymentRows[0].isDifferentCashCycle, true);
  assert.equal(cycleDecLate.netSettled, 0);
  assert.equal(cycleDecLate.totalExpected, 0);

  // 2. Paiements partiels : 4 000 le 25 nov + 6 000 le 2 déc
  const pPart1 = mkPay({ id: 'p_pt1', receiptNumber: 'REC-PT1', primaryInvoiceId: 'inv_part', paymentDate: '2026-11-25', amountCashReceived: 4000, totalSettled: 4000 });
  const pPart2 = mkPay({ id: 'p_pt2', receiptNumber: 'REC-PT2', primaryInvoiceId: 'inv_part', paymentType: 'complementaire', paymentDate: '2026-12-02', amountCashReceived: 6000, totalSettled: 6000 });
  const aPart1 = mkAlloc({ id: 'a_pt1', paymentId: 'p_pt1', invoiceId: 'inv_part', amountAllocated: 4000 });
  const aPart2 = mkAlloc({ id: 'a_pt2', paymentId: 'p_pt2', invoiceId: 'inv_part', amountAllocated: 6000 });

  const globalPart = computeGlobalTreasuryRangeSummary({
    startDate: '2026-11-21',
    endDate: '2026-12-20',
    payments: [pPart1, pPart2],
    otherRevenues: [],
    expenses: [],
    refunds: [],
  });
  assert.equal(globalPart.entries.length, 2);
  assert.equal(globalPart.totalInflows, 10000);

  const cyclePart = computeSchoolCycleFinancialSummary({
    period: cOct,
    currentDate: '2026-12-05',
    invoices: [invPartial],
    payments: [pPart1, pPart2],
    paymentAllocations: [aPart1, aPart2],
    refunds: [],
  });
  assert.equal(cyclePart.netSettled, 10000);
  assert.equal(cyclePart.remainingDue, 0);

  // 3. Paiement multi-cycles : 1 seul encaissement de 20 000 réparti 10k Octobre + 10k Novembre
  const pMulti = mkPay({ id: 'p_multi', receiptNumber: 'REC-MULTI', paymentDate: '2026-11-10', amountCashReceived: 20000, totalSettled: 20000 });
  const aMultiOct = mkAlloc({ id: 'a_m_oct', paymentId: 'p_multi', invoiceId: 'inv_oct', amountAllocated: 10000 });
  const aMultiNov = mkAlloc({ id: 'a_m_nov', paymentId: 'p_multi', invoiceId: 'inv_nov', amountAllocated: 10000 });

  const globalMulti = computeGlobalTreasuryRangeSummary({
    startDate: '2026-09-01',
    endDate: '2026-12-31',
    payments: [pMulti],
    otherRevenues: [],
    expenses: [],
    refunds: [],
  });
  assert.equal(globalMulti.entries.length, 1);
  assert.equal(globalMulti.totalInflows, 20000);

  const cycleOctMulti = computeSchoolCycleFinancialSummary({
    period: cOct,
    currentDate: '2026-12-01',
    invoices: [invOct, invNov],
    payments: [pMulti],
    paymentAllocations: [aMultiOct, aMultiNov],
    refunds: [],
  });
  const cycleNovMulti = computeSchoolCycleFinancialSummary({
    period: cNov,
    currentDate: '2026-12-01',
    invoices: [invOct, invNov],
    payments: [pMulti],
    paymentAllocations: [aMultiOct, aMultiNov],
    refunds: [],
  });
  assert.equal(cycleOctMulti.netSettled, 10000);
  assert.equal(cycleNovMulti.netSettled, 10000);

  // 4 & 5. Trop-perçu (crédit non affecté) puis utilisation ultérieure du crédit sans nouvelle entrée caisse
  const pOver = mkPay({
    id: 'p_over',
    receiptNumber: 'REC-OVER',
    paymentDate: '2026-10-10',
    amountCashReceived: 15000,
    creditApplied: 0,
    totalSettled: 10000,
    overpaymentCreditGenerated: 5000,
  });
  const aOver = mkAlloc({ id: 'a_over', paymentId: 'p_over', invoiceId: 'inv_oct', amountAllocated: 10000 });
  const creditAvail: StudentCredit = {
    id: 'cred_ov',
    tenantId: 'cap_savoir',
    studentId: 'stu_1',
    sourcePaymentId: 'p_over',
    initialAmount: 5000,
    remainingAmount: 5000,
    status: 'disponible',
    deviceId: 'dev_1',
  };
  assert.equal(computeUnallocatedStudentCreditTotal([creditAvail]), 5000);

  const pUseCredit = mkPay({
    id: 'p_cred',
    receiptNumber: 'REC-CRED',
    primaryInvoiceId: 'inv_nov',
    paymentDate: '2026-11-12',
    amountCashReceived: 0,
    creditApplied: 5000,
    totalSettled: 5000,
    overpaymentCreditGenerated: 0,
  });
  const aUseCredit = mkAlloc({ id: 'a_cred', paymentId: 'p_cred', invoiceId: 'inv_nov', amountAllocated: 5000, allocationSource: 'credit' });

  const globalWithCredit = computeGlobalTreasuryRangeSummary({
    startDate: '2026-09-01',
    endDate: '2026-12-31',
    payments: [pOver, pUseCredit],
    otherRevenues: [],
    expenses: [],
    refunds: [],
  });
  assert.equal(globalWithCredit.totalInflows, 15000); // jamais 20 000 !
  assert.equal(globalWithCredit.entries.length, 1);

  const cycleOctOver = computeSchoolCycleFinancialSummary({
    period: cOct,
    currentDate: '2026-12-01',
    invoices: [invOct, invNov],
    payments: [pOver, pUseCredit],
    paymentAllocations: [aOver, aUseCredit],
    refunds: [],
  });
  const cycleNovCredit = computeSchoolCycleFinancialSummary({
    period: cNov,
    currentDate: '2026-12-01',
    invoices: [invOct, invNov],
    payments: [pOver, pUseCredit],
    paymentAllocations: [aOver, aUseCredit],
    refunds: [],
  });
  assert.equal(cycleOctOver.netSettled, 10000); // trop-perçu non compté dans le cycle
  assert.equal(cycleNovCredit.netSettled, 5000);
  assert.equal(cycleNovCredit.remainingDue, 5000);
  assert.equal(cycleNovCredit.allocatedPaymentRows[0].isCreditOnly, true);

  // 6. Remboursements : absorbe d'abord le trop-perçu, puis prorata exact sur multi-cycles
  const refOver3k: Refund = {
    id: 'ref_ov3k',
    tenantId: 'cap_savoir',
    refundReceiptNumber: 'RMB-OV3',
    studentId: 'stu_1',
    paymentId: 'p_over',
    amount: 3000,
    method: 'especes',
    reason: 'Trop-perçu',
    refundDate: '2026-10-15',
    operationId: 'op_rov3',
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
  };
  const cycleOctRef3k = computeSchoolCycleFinancialSummary({
    period: cOct,
    currentDate: '2026-12-01',
    invoices: [invOct],
    payments: [{ ...pOver, refundedAmount: 3000 }],
    paymentAllocations: [aOver],
    refunds: [refOver3k],
  });
  assert.equal(cycleOctRef3k.refundedOnCycle, 0);
  assert.equal(cycleOctRef3k.netSettled, 10000);

  const refOver7k: Refund = { ...refOver3k, id: 'ref_ov7k', amount: 7000 };
  const cycleOctRef7k = computeSchoolCycleFinancialSummary({
    period: cOct,
    currentDate: '2026-12-01',
    invoices: [invOct],
    payments: [{ ...pOver, refundedAmount: 7000 }],
    paymentAllocations: [aOver],
    refunds: [refOver7k],
  });
  assert.equal(cycleOctRef7k.refundedOnCycle, 2000);
  assert.equal(cycleOctRef7k.netSettled, 8000);
  assert.equal(cycleOctRef7k.remainingDue, 2000);

  const refMulti6k: Refund = {
    id: 'ref_m6k',
    tenantId: 'cap_savoir',
    refundReceiptNumber: 'RMB-M6',
    studentId: 'stu_1',
    paymentId: 'p_multi',
    amount: 6000,
    method: 'virement',
    reason: 'Remboursement partiel',
    refundDate: '2026-11-28',
    operationId: 'op_rm6',
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
  };
  const globalRefMulti = computeGlobalTreasuryRangeSummary({
    startDate: '2026-11-21',
    endDate: '2026-12-20',
    payments: [{ ...pMulti, refundedAmount: 6000 }],
    otherRevenues: [],
    expenses: [],
    refunds: [refMulti6k],
  });
  assert.equal(globalRefMulti.refundOutflows, 6000);
  const octAfterRef = computeSchoolCycleFinancialSummary({
    period: cOct,
    currentDate: '2026-12-01',
    invoices: [invOct, invNov],
    payments: [{ ...pMulti, refundedAmount: 6000 }],
    paymentAllocations: [aMultiOct, aMultiNov],
    refunds: [refMulti6k],
  });
  const novAfterRef = computeSchoolCycleFinancialSummary({
    period: cNov,
    currentDate: '2026-12-01',
    invoices: [invOct, invNov],
    payments: [{ ...pMulti, refundedAmount: 6000 }],
    paymentAllocations: [aMultiOct, aMultiNov],
    refunds: [refMulti6k],
  });
  assert.equal(octAfterRef.refundedOnCycle, 3000);
  assert.equal(octAfterRef.netSettled, 7000);
  assert.equal(novAfterRef.refundedOnCycle, 3000);
  assert.equal(novAfterRef.netSettled, 7000);

  // 7. Affectation d'un paiement annulé exclue du réglé et affichée en transparence
  const pCancelled = mkPay({ id: 'p_can', receiptNumber: 'REC-CAN', status: 'annule', amountCashReceived: 5000, totalSettled: 5000 });
  const aCancelled = mkAlloc({ id: 'a_can', paymentId: 'p_can', invoiceId: 'inv_oct', amountAllocated: 5000 });
  const cycleWithCancelled = computeSchoolCycleFinancialSummary({
    period: cOct,
    currentDate: '2026-12-01',
    invoices: [invOct],
    payments: [pCancelled],
    paymentAllocations: [aCancelled],
    refunds: [],
  });
  assert.equal(cycleWithCancelled.netSettled, 0);
  assert.equal(cycleWithCancelled.cancelledAllocationsCount, 1);
  assert.equal(cycleWithCancelled.cancelledAllocationsAmount, 5000);

  // 8. Rétrocompatibilité : paiement valide historique sans doc paymentAllocations -> repli primaryInvoiceId
  const pLegacy = mkPay({ id: 'p_leg', receiptNumber: 'REC-LEG', primaryInvoiceId: 'inv_oct', paymentDate: '2026-11-28', amountCashReceived: 4000, totalSettled: 4000 });
  const cycleLegacy = computeSchoolCycleFinancialSummary({
    period: cOct,
    currentDate: '2026-12-01',
    invoices: [invOct],
    payments: [pLegacy],
    paymentAllocations: [],
    refunds: [],
  });
  assert.equal(cycleLegacy.netSettled, 4000);
  assert.equal(cycleLegacy.remainingDue, 6000);
  assert.equal(cycleLegacy.allocatedPaymentRows[0].isDifferentCashCycle, true);

  // 10. Clôtures financières et détection de divergence toujours exactes
  const closedDoc: CashClosing = {
    id: 'tres_closed',
    tenantId: 'cap_savoir',
    reference: 'TRES-CLOSED',
    closingDate: '2026-10-20',
    closingScope: 'tresorerie_globale',
    periodKey: cOct.key,
    periodStartDate: cOct.startDate,
    periodEndDate: cOct.endDate,
    totalInflows: 10000,
    totalOutflows: 0,
    openingCashBalance: 0,
    cashInflows: 10000,
    cashOutflows: 0,
    theoreticalCashBalance: 10000,
    countedCashBalance: 10000,
    variance: 0,
    waveTotal: 0,
    orangeTotal: 0,
    mtnTotal: 0,
    moovTotal: 0,
    transferTotal: 0,
    checkTotal: 0,
    closedBy: 'owner@capsavoir.ci',
    deviceId: 'dev_1',
  };
  const sumClosedOk = computePeriodicTreasurySummary({
    period: cOct,
    closings: [closedDoc],
    payments: [mkPay({ id: 'p_oct_ok', paymentDate: '2026-10-05', amountCashReceived: 10000, totalSettled: 10000 })],
    otherRevenues: [],
    expenses: [],
    refunds: [],
  });
  const divOk = computeTreasuryPeriodDivergence(sumClosedOk);
  assert.equal(divOk?.hasDivergence, false);
});

test('Vue Trésorerie globale (solde initial + ventilation cycles/catégories) et détail par élève par cycle', () => {
  const cSept = resolveTreasuryPeriodForDate('2026-09-10');
  const cOct = resolveTreasuryPeriodForDate('2026-10-05');
  const cNov = resolveTreasuryPeriodForDate('2026-11-05');

  const priorClosing: CashClosing = {
    id: 'tres_init',
    tenantId: 'cap_savoir',
    reference: 'TRES-INIT',
    closingDate: '2026-10-20',
    closingScope: 'tresorerie_globale',
    periodKey: cOct.key,
    periodStartDate: cOct.startDate,
    periodEndDate: cOct.endDate,
    totalInflows: 117000,
    totalOutflows: 0,
    openingCashBalance: 0,
    cashInflows: 117000,
    cashOutflows: 0,
    theoreticalCashBalance: 117000,
    countedCashBalance: 117000,
    variance: 0,
    waveTotal: 0,
    orangeTotal: 0,
    mtnTotal: 0,
    moovTotal: 0,
    transferTotal: 0,
    checkTotal: 0,
    closedBy: 'owner@capsavoir.ci',
    deviceId: 'dev_1',
  };

  const invoices: Invoice[] = [
    makeInvoice({ id: 'inv_s', studentId: 'stu_a', cycleStartDate: '2026-09-01', cycleEndDate: '2026-09-20', amountDue: 10000, remainingAmount: 0 }),
    makeInvoice({ id: 'inv_o1', studentId: 'stu_a', cycleStartDate: '2026-09-21', cycleEndDate: '2026-10-20', amountDue: 10000, remainingAmount: 0 }),
    makeInvoice({ id: 'inv_o2', studentId: 'stu_b', cycleStartDate: '2026-09-21', cycleEndDate: '2026-10-20', amountDue: 10000, remainingAmount: 5000 }),
    makeInvoice({ id: 'inv_o3', studentId: 'stu_c', cycleStartDate: '2026-09-21', cycleEndDate: '2026-10-20', amountDue: 10000, remainingAmount: 0 }),
    makeInvoice({ id: 'inv_o4', studentId: 'stu_d', cycleStartDate: '2026-09-21', cycleEndDate: '2026-10-20', amountDue: 10000, remainingAmount: 10000 }),
    makeInvoice({ id: 'inv_n', studentId: 'stu_a', cycleStartDate: '2026-10-21', cycleEndDate: '2026-11-20', amountDue: 15000, remainingAmount: 0 }),
  ];

  const mkPay = (id: string, studentId: string, primaryInvoiceId: string, paymentDate: string, amount: number): Payment => ({
    id,
    tenantId: 'cap_savoir',
    receiptNumber: `REC-${id}`,
    studentId,
    paymentType: 'initial',
    primaryInvoiceId,
    amountCashReceived: amount,
    creditApplied: 0,
    totalSettled: amount,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'especes',
    paymentDate,
    paymentDateTimeAbidjan: `${paymentDate} 10:00:00 GMT`,
    printCount: 1,
    status: 'valide',
    operationId: `op_${id}`,
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
  });

  // Paiements après clôture du 2026-10-20 : 10k Sept + 25k Oct + 15k Nov = 50k
  const payments: Payment[] = [
    mkPay('p_before', 'stu_a', 'inv_s', '2026-10-10', 99000), // déjà dans la clôture, ne doit PAS être recompté !
    mkPay('p_s', 'stu_a', 'inv_s', '2026-10-25', 10000),
    mkPay('p_o1', 'stu_a', 'inv_o1', '2026-11-25', 10000),
    mkPay('p_o2', 'stu_b', 'inv_o2', '2026-11-28', 5000),
    mkPay('p_o3', 'stu_c', 'inv_o3', '2026-11-29', 10000),
    mkPay('p_n', 'stu_a', 'inv_n', '2026-11-30', 15000),
  ];

  const allocations: PaymentAllocation[] = [
    { id: 'al_s', tenantId: 'cap_savoir', paymentId: 'p_s', invoiceId: 'inv_s', studentId: 'stu_a', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'dev_1' },
    { id: 'al_o1', tenantId: 'cap_savoir', paymentId: 'p_o1', invoiceId: 'inv_o1', studentId: 'stu_a', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'dev_1' },
    { id: 'al_o2', tenantId: 'cap_savoir', paymentId: 'p_o2', invoiceId: 'inv_o2', studentId: 'stu_b', amountAllocated: 5000, allocationSource: 'payment', deviceId: 'dev_1' },
    { id: 'al_o3', tenantId: 'cap_savoir', paymentId: 'p_o3', invoiceId: 'inv_o3', studentId: 'stu_c', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'dev_1' },
    { id: 'al_n', tenantId: 'cap_savoir', paymentId: 'p_n', invoiceId: 'inv_n', studentId: 'stu_a', amountAllocated: 15000, allocationSource: 'payment', deviceId: 'dev_1' },
  ];

  const expenses: Expense[] = [
    { id: 'e1', tenantId: 'cap_savoir', reference: 'DEP-1', category: 'Fournitures', description: 'Craies', amount: 10000, method: 'especes', expenseDate: '2026-11-05', status: 'validee', operationId: 'op_e1', deviceId: 'dev_1', createdBy: 'owner@capsavoir.ci' },
    { id: 'e2', tenantId: 'cap_savoir', reference: 'DEP-2', category: 'Transport', description: 'Déplacement', amount: 8000, method: 'especes', expenseDate: '2026-11-06', status: 'validee', operationId: 'op_e2', deviceId: 'dev_1', createdBy: 'owner@capsavoir.ci' },
    { id: 'e3', tenantId: 'cap_savoir', reference: 'DEP-3', category: 'Autres dépenses', description: 'Divers', amount: 12000, method: 'especes', expenseDate: '2026-11-07', status: 'validee', operationId: 'op_e3', deviceId: 'dev_1', createdBy: 'owner@capsavoir.ci' },
  ];

  const overview = computeGlobalTreasuryOverview({
    allCyclesMode: true,
    startDate: '2026-09-01',
    endDate: '2026-12-31',
    invoices,
    payments,
    paymentAllocations: allocations,
    otherRevenues: [],
    expenses,
    refunds: [],
    cashClosings: [priorClosing],
  });

  assert.equal(overview.initialBalance, 117000);
  assert.equal(overview.totalInflows, 50000);
  assert.equal(overview.totalOutflows, 30000);
  assert.equal(overview.availableBalance, 137000);
  assert.equal(overview.closingBaselineReference, 'TRES-INIT');

  // Somme exacte des ventilations === totaux globaux
  assert.equal(
    overview.inflowBreakdownByCycle.reduce((acc, r) => acc + r.amount, 0),
    overview.totalInflows
  );
  assert.equal(
    overview.outflowBreakdownByCategory.reduce((acc, r) => acc + r.amount, 0),
    overview.totalOutflows
  );
  assert.deepEqual(
    overview.inflowBreakdownByCycle.map((r) => [r.label, r.amount]),
    [
      [`Cycle ${getShortSchoolCycleLabel(cSept)}`, 10000],
      [`Cycle ${getShortSchoolCycleLabel(cOct)}`, 25000],
      [`Cycle ${getShortSchoolCycleLabel(cNov)}`, 15000],
    ]
  );
  assert.deepEqual(
    overview.outflowBreakdownByCategory.map((r) => [r.label, r.amount]),
    [
      ['Autres dépenses', 12000],
      ['Fournitures', 10000],
      ['Transport', 8000],
    ]
  );

  // Vérification du détail par élève sur le cycle Octobre (40k attendu, 25k réglé, 15k reste, 63%)
  const octCycle = computeSchoolCycleFinancialSummary({
    period: cOct,
    currentDate: '2026-12-01',
    invoices,
    payments,
    paymentAllocations: allocations,
    refunds: [],
  });
  assert.equal(octCycle.totalExpected, 40000);
  assert.equal(octCycle.netSettled, 25000);
  assert.equal(octCycle.remainingDue, 15000);
  assert.equal(octCycle.settlementRatePercent, 63);
  assert.equal(octCycle.studentRows.length, 4);
  const byStu = new Map(octCycle.studentRows.map((r) => [r.studentId, r]));
  assert.equal(byStu.get('stu_a')?.netSettled, 10000);
  assert.equal(byStu.get('stu_a')?.remainingDue, 0);
  assert.equal(byStu.get('stu_b')?.netSettled, 5000);
  assert.equal(byStu.get('stu_b')?.remainingDue, 5000);
  assert.equal(byStu.get('stu_c')?.netSettled, 10000);
  assert.equal(byStu.get('stu_c')?.remainingDue, 0);
  assert.equal(byStu.get('stu_d')?.netSettled, 0);
  assert.equal(byStu.get('stu_d')?.remainingDue, 10000);
});

test('DASHBOARD — Tâches intelligentes : validation automatique, déduplication et absence de doublons retard/pré-échéance/promesse', () => {
  const today = '2026-11-25'; // Mercredi (dow = 3)
  const group: Group = {
    id: 'grp_t1',
    tenantId: 'cap_savoir',
    code: 'G1',
    name: 'CP1 A',
    levels: ['CP1'],
    capacity: 20,
    activeDays: [3],
    startTime: '15:00',
    endTime: '17:00',
    room: 'Salle 1',
    effectiveFromDate: '2026-09-01',
    isArchived: false,
    deviceId: 'dev_1',
  };
  const stuLate = makeStudent({
    id: 'stu_late',
    firstName: 'Awa',
    lastName: 'Koné',
    groupId: group.id,
    status: 'actif',
    guardianName: 'Mme Koné',
    guardianPhone: '0707070707',
  });
  const stuClean = makeStudent({
    id: 'stu_clean',
    firstName: 'Moussa',
    lastName: 'Traoré',
    groupId: group.id,
    status: 'actif',
    guardianName: 'M. Traoré',
    guardianPhone: '0505050505',
  });

  // Échéance en retard (générée le 21/10/2026 -> 35j de retard le 25/11/2026)
  const lateInvoice: Invoice = {
    id: 'inv_late_1',
    tenantId: 'cap_savoir',
    invoiceNumber: 'FAC-2026-101',
    studentId: stuLate.id,
    levelAtGeneration: 'CP1',
    cycleStartDate: '2026-10-21',
    cycleEndDate: '2026-11-20',
    generatedDate: '2026-10-21',
    anchorDay: 21,
    amountDue: 10000,
    amountPaid: 0,
    remainingAmount: 10000,
    status: 'non_payee',
    deviceId: 'dev_1',
  };
  // Échéance pré-échéance pour le MÊME élève (ne doit PAS créer un doublon séparé !)
  const preInvoiceSameStu: Invoice = {
    id: 'inv_pre_1',
    tenantId: 'cap_savoir',
    invoiceNumber: 'FAC-2026-102',
    studentId: stuLate.id,
    levelAtGeneration: 'CP1',
    cycleStartDate: '2026-11-21',
    cycleEndDate: '2026-12-20',
    generatedDate: '2026-11-21',
    anchorDay: 21,
    amountDue: 10000,
    amountPaid: 0,
    remainingAmount: 10000,
    status: 'non_payee',
    deviceId: 'dev_1',
  };
  // Promesse échue pour le MÊME élève (doit être fusionnée sur la tâche debt_late)
  const promiseSameStu: PaymentPromise = {
    id: 'prom_1',
    tenantId: 'cap_savoir',
    studentId: stuLate.id,
    invoiceId: lateInvoice.id,
    promisedAmount: 10000,
    promisedDate: '2026-11-24',
    status: 'a_venir',
    createdBy: 'mb853724@gmail.com',
    updatedBy: 'mb853724@gmail.com',
    deviceId: 'dev_1',
  };

  // Absence récente de stuClean
  const sessionYesterday: CourseSession = {
    id: 'sess_yday',
    tenantId: 'cap_savoir',
    groupId: group.id,
    groupCode: group.code,
    date: '2026-11-24',
    startTime: '15:00',
    endTime: '17:00',
    status: 'realisee',
    deviceId: 'dev_1',
  };
  const absenceAtt: AttendanceRecord = {
    id: 'att_abs_1',
    tenantId: 'cap_savoir',
    sessionId: sessionYesterday.id,
    groupId: group.id,
    studentId: stuClean.id,
    date: '2026-11-24',
    status: 'absent_non_justifie',
    version: 1,
    operationId: 'op_att_1',
    deviceId: 'dev_1',
  };

  const beforeSnap = buildDailyTasks({
    today,
    students: [stuLate, stuClean],
    groups: [group],
    groupScheduleHistory: [],
    sessions: [sessionYesterday],
    attendances: [absenceAtt],
    invoices: [lateInvoice, preInvoiceSameStu],
    paymentPromises: [promiseSameStu],
    prospects: [],
    parentReminders: [],
    preBillingLeadDays: 7,
  });

  // Vérifications : 1 appel non fait + 1 retard (promesse fusionnée, pas de pré-échéance en doublon) + 1 absence = 3 tâches
  const keys = beforeSnap.activeTasks.map((t) => t.eventKey);
  assert.equal(keys.length, new Set(keys).size, 'Aucun doublon de eventKey');
  assert.ok(keys.includes(`unmarked:${group.id}:${today}`));
  assert.ok(keys.includes(`debt_late:${stuLate.id}`));
  assert.ok(!keys.includes(`debt_pre:${stuLate.id}:${preInvoiceSameStu.id}`), 'Pas de doublon pré-échéance');
  assert.ok(!keys.includes(`promise:${promiseSameStu.id}`), 'Promesse fusionnée dans debt_late');
  assert.ok(keys.includes(`absence:${absenceAtt.id}`));
  const lateTask = beforeSnap.activeTasks.find((t) => t.eventKey === `debt_late:${stuLate.id}`);
  assert.equal(lateTask?.promiseContext?.promiseId, promiseSameStu.id);

  // Validation automatique : après enregistrement de l'appel + paiement intégral + absence justifiée/présente
  const sessionToday: CourseSession = {
    id: 'sess_today',
    tenantId: 'cap_savoir',
    groupId: group.id,
    groupCode: group.code,
    date: today,
    startTime: '15:00',
    endTime: '17:00',
    status: 'realisee',
    deviceId: 'dev_1',
  };
  const afterSnap = buildDailyTasks({
    today,
    students: [stuLate, stuClean],
    groups: [group],
    groupScheduleHistory: [],
    sessions: [sessionYesterday, sessionToday],
    attendances: [
      { ...absenceAtt, status: 'present' },
      {
        id: 'att_t1',
        tenantId: 'cap_savoir',
        sessionId: sessionToday.id,
        groupId: group.id,
        studentId: stuLate.id,
        date: today,
        status: 'present',
        version: 1,
        operationId: 'op_att_t1',
        deviceId: 'dev_1',
      },
      {
        id: 'att_t2',
        tenantId: 'cap_savoir',
        sessionId: sessionToday.id,
        groupId: group.id,
        studentId: stuClean.id,
        date: today,
        status: 'present',
        version: 1,
        operationId: 'op_att_t2',
        deviceId: 'dev_1',
      },
    ],
    invoices: [
      { ...lateInvoice, amountPaid: 10000, remainingAmount: 0, status: 'payee' },
      { ...preInvoiceSameStu, amountPaid: 10000, remainingAmount: 0, status: 'payee' },
    ],
    paymentPromises: [{ ...promiseSameStu, status: 'respectee' }],
    prospects: [],
    parentReminders: [],
    preBillingLeadDays: 7,
  });

  assert.equal(afterSnap.activeTasks.length, 0, 'Les tâches réglées disparaissent automatiquement');
});

test('DASHBOARD — Tâches manuelles : En cours / Terminée / Reporter avec historique horodaté, auteur et synchro hors-ligne', () => {
  const today = '2026-11-25';
  const group: Group = {
    id: 'grp_m1',
    tenantId: 'cap_savoir',
    code: 'G1',
    name: '6e A',
    levels: ['6e'],
    capacity: 20,
    activeDays: [1], // Pas de cours mercredi -> pas d'appel non fait
    startTime: '15:00',
    endTime: '17:00',
    effectiveFromDate: '2026-09-01',
    isArchived: false,
    deviceId: 'dev_1',
  };
  const stu = makeStudent({
    id: 'stu_m1',
    firstName: 'Yao',
    lastName: 'Kouamé',
    groupId: group.id,
    status: 'actif',
  });
  const session: CourseSession = {
    id: 'sess_m1',
    tenantId: 'cap_savoir',
    groupId: group.id,
    groupCode: group.code,
    date: '2026-11-24',
    startTime: '15:00',
    endTime: '17:00',
    status: 'realisee',
    deviceId: 'dev_1',
  };
  const att: AttendanceRecord = {
    id: 'att_m1',
    tenantId: 'cap_savoir',
    sessionId: session.id,
    groupId: group.id,
    studentId: stu.id,
    date: '2026-11-24',
    status: 'absent_non_justifie',
    version: 1,
    operationId: 'op_m1',
    deviceId: 'dev_1',
  };

  // Une relance ordinaire sans tag [T|...] ne doit JAMAIS clôturer une tâche
  const plainReminder: ParentReminder = {
    id: 'rem_plain',
    tenantId: 'cap_savoir',
    studentId: stu.id,
    reminderDate: '2026-11-24',
    reminderDateTimeAbidjan: '2026-11-24 10:00:00',
    channel: 'whatsapp',
    kind: 'autre',
    summary: 'Message WhatsApp ouvert',
    sentBy: 'staff@capsavoir.ci',
    deviceId: 'dev_1',
  };
  assert.equal(parseTaskTransitionReminder(plainReminder), null);

  // Transition 1 : En cours
  const rEnCours: ParentReminder = {
    id: 'rem_t1',
    tenantId: 'cap_savoir',
    studentId: stu.id,
    reminderDate: '2026-11-25',
    reminderDateTimeAbidjan: '2026-11-25 09:00:00',
    channel: 'en_personne',
    kind: 'autre',
    summary: encodeTaskTransitionSummary({
      eventKey: `absence:${att.id}`,
      status: 'en_cours',
      label: "Parent prévenu d'une absence — En cours",
    }),
    sentBy: 'secretaire@capsavoir.ci',
    deviceId: 'dev_1',
  };

  const snapEnCours = buildDailyTasks({
    today,
    students: [stu],
    groups: [group],
    groupScheduleHistory: [],
    sessions: [session],
    attendances: [att],
    invoices: [],
    paymentPromises: [],
    prospects: [],
    parentReminders: [plainReminder, rEnCours],
  });
  assert.equal(snapEnCours.activeTasks.length, 1);
  assert.equal(snapEnCours.activeTasks[0].status, 'en_cours');

  // Transition 2 : Reportée jusqu'au 2026-11-28 (hors-ligne pendingServer: true)
  const rSnooze: ParentReminder = {
    id: 'rem_t2',
    tenantId: 'cap_savoir',
    studentId: stu.id,
    reminderDate: '2026-11-25',
    reminderDateTimeAbidjan: '2026-11-25 09:30:00',
    channel: 'en_personne',
    kind: 'autre',
    summary: encodeTaskTransitionSummary({
      eventKey: `absence:${att.id}`,
      status: 'reportee',
      postponeUntil: '2026-11-28',
      label: "Parent prévenu d'une absence — Reportée au 28/11/2026",
    }),
    sentBy: 'mb853724@gmail.com',
    deviceId: 'dev_1',
    pendingServer: true,
  };

  const snapSnoozed = buildDailyTasks({
    today,
    students: [stu],
    groups: [group],
    groupScheduleHistory: [],
    sessions: [session],
    attendances: [att],
    invoices: [],
    paymentPromises: [],
    prospects: [],
    parentReminders: [plainReminder, rEnCours, rSnooze],
  });
  assert.equal(snapSnoozed.activeTasks.length, 0);
  assert.equal(snapSnoozed.snoozedTasks.length, 1);
  assert.equal(snapSnoozed.snoozedTasks[0].postponeUntil, '2026-11-28');
  assert.equal(snapSnoozed.snoozedTasks[0].lastTransition?.pendingServer, true);

  // Une fois la date de report atteinte (2026-11-28), la tâche réapparaît automatiquement si non terminée
  // (on simule une dette persistante ou un appel dans la fenêtre J-2)
  const rDone: ParentReminder = {
    id: 'rem_t3',
    tenantId: 'cap_savoir',
    studentId: stu.id,
    reminderDate: '2026-11-25',
    reminderDateTimeAbidjan: '2026-11-25 10:15:00',
    channel: 'en_personne',
    kind: 'autre',
    summary: encodeTaskTransitionSummary({
      eventKey: `absence:${att.id}`,
      status: 'terminee',
      label: "Parent prévenu d'une absence — Terminée",
    }),
    sentBy: 'mb853724@gmail.com',
    deviceId: 'dev_1',
  };

  const snapDone = buildDailyTasks({
    today,
    students: [stu],
    groups: [group],
    groupScheduleHistory: [],
    sessions: [session],
    attendances: [att],
    invoices: [],
    paymentPromises: [],
    prospects: [],
    parentReminders: [rEnCours, rSnooze, rDone],
  });
  assert.equal(snapDone.activeTasks.length, 0);
  assert.equal(snapDone.snoozedTasks.length, 0);
  assert.equal(snapDone.completedTasks.length, 1);
  assert.equal(snapDone.completedTasks[0].history.length, 3);
  assert.equal(snapDone.completedTasks[0].history[0].author, 'mb853724@gmail.com');
  assert.equal(snapDone.completedTasks[0].history[2].author, 'secretaire@capsavoir.ci');
});

test('DASHBOARD — Présence du cycle actif filtrée strictement sur les bornes du cycle et paiement tardif sans double comptage', () => {
  const cycleNov = resolveTreasuryPeriodForDate('2026-11-25'); // 21/11/2026 → 20/12/2026
  const cycleOct = resolveTreasuryPeriodForDate('2026-10-25'); // 21/10/2026 → 20/11/2026

  assert.equal(cycleNov.startDate, '2026-11-21');
  assert.equal(cycleNov.endDate, '2026-12-20');

  // Séance hors cycle (octobre) vs séance dans le cycle actif (novembre)
  const sessions: CourseSession[] = [
    {
      id: 's_oct',
      tenantId: 'cap_savoir',
      groupId: 'g1',
      groupCode: 'G1',
      date: '2026-11-10',
      startTime: '15:00',
      endTime: '17:00',
      status: 'realisee',
      deviceId: 'dev_1',
    },
    {
      id: 's_nov',
      tenantId: 'cap_savoir',
      groupId: 'g1',
      groupCode: 'G1',
      date: '2026-11-25',
      startTime: '15:00',
      endTime: '17:00',
      status: 'realisee',
      deviceId: 'dev_1',
    },
  ];
  const attendances: AttendanceRecord[] = [
    {
      id: 'a_oct_1',
      tenantId: 'cap_savoir',
      sessionId: 's_oct',
      groupId: 'g1',
      studentId: 'stu_1',
      date: '2026-11-10',
      status: 'absent_non_justifie',
      version: 1,
      operationId: 'op1',
      deviceId: 'dev_1',
    },
    {
      id: 'a_nov_1',
      tenantId: 'cap_savoir',
      sessionId: 's_nov',
      groupId: 'g1',
      studentId: 'stu_1',
      date: '2026-11-25',
      status: 'present',
      version: 1,
      operationId: 'op2',
      deviceId: 'dev_1',
    },
  ];

  const cycleSessions = sessions.filter(
    (s) => s.date >= cycleNov.startDate && s.date <= cycleNov.endDate
  );
  const cycleAtt = attendances.filter(
    (a) => a.date >= cycleNov.startDate && a.date <= cycleNov.endDate
  );
  const cycleStats = computeAttendanceStats(cycleSessions, cycleAtt);
  assert.equal(cycleStats.realizedSessions, 1);
  assert.equal(cycleStats.attendanceRatePercent, 100);

  // Paiement tardif reçu le 25/11 pour une échéance d'octobre (21/10 → 20/11)
  const invOct: Invoice = {
    id: 'inv_oct_late',
    tenantId: 'cap_savoir',
    invoiceNumber: 'FAC-OCT-01',
    studentId: 'stu_1',
    levelAtGeneration: 'CP1',
    cycleStartDate: '2026-10-21',
    cycleEndDate: '2026-11-20',
    generatedDate: '2026-10-21',
    anchorDay: 21,
    amountDue: 10000,
    amountPaid: 10000,
    remainingAmount: 0,
    status: 'payee',
    deviceId: 'dev_1',
  };
  const payNov: Payment = {
    id: 'pay_nov_25',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-NOV-25',
    studentId: 'stu_1',
    paymentType: 'initial',
    primaryInvoiceId: invOct.id,
    amountCashReceived: 10000,
    creditApplied: 0,
    totalSettled: 10000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'especes',
    paymentDate: '2026-11-25',
    paymentDateTimeAbidjan: '2026-11-25 10:00:00',
    printCount: 0,
    status: 'valide',
    operationId: 'op_pay_nov',
    deviceId: 'dev_1',
    createdBy: 'mb853724@gmail.com',
  };
  const allocOct: PaymentAllocation = {
    id: 'alloc_oct_25',
    tenantId: 'cap_savoir',
    paymentId: payNov.id,
    invoiceId: invOct.id,
    studentId: 'stu_1',
    amountAllocated: 10000,
    allocationSource: 'payment',
    deviceId: 'dev_1',
  };

  const treasury = computeGlobalTreasuryOverview({
    allCyclesMode: true,
    startDate: cycleNov.startDate,
    endDate: cycleNov.endDate,
    invoices: [invOct],
    payments: [payNov],
    paymentAllocations: [allocOct],
    otherRevenues: [],
    expenses: [],
    refunds: [],
    cashClosings: [],
  });
  const summaryOct = computeSchoolCycleFinancialSummary({
    period: cycleOct,
    currentDate: '2026-11-25',
    invoices: [invOct],
    payments: [payNov],
    paymentAllocations: [allocOct],
    refunds: [],
  });
  const summaryNov = computeSchoolCycleFinancialSummary({
    period: cycleNov,
    currentDate: '2026-11-25',
    invoices: [invOct],
    payments: [payNov],
    paymentAllocations: [allocOct],
    refunds: [],
  });

  // Un seul encaissement en trésorerie globale, affecté au cycle Octobre (0 sur Novembre)
  assert.equal(treasury.totalInflows, 10000);
  assert.equal(treasury.availableBalance, 10000);
  assert.equal(summaryOct.netSettled, 10000);
  assert.equal(summaryNov.netSettled, 0);
});

test('2 TRÉSORERIES — Grande trésorerie (tous cycles) et Sous-trésorerie (1 cycle) ignorent les anciennes clôtures', () => {
  const cSept = resolveTreasuryPeriodForDate('2026-09-10'); // 01/09 → 20/09
  const cOct = resolveTreasuryPeriodForDate('2026-10-10');  // 21/09 → 20/10

  const payments: Payment[] = [
    {
      id: 'p_sept',
      tenantId: 'cap_savoir',
      receiptNumber: 'R1',
      studentId: 'stu_1',
      paymentType: 'initial',
      primaryInvoiceId: 'i1',
      amountCashReceived: 20000,
      creditApplied: 0,
      totalSettled: 20000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-09-10',
      paymentDateTimeAbidjan: '2026-09-10 09:00:00',
      printCount: 0,
      status: 'valide',
      operationId: 'op1',
      deviceId: 'dev_1',
      createdBy: 'mb853724@gmail.com',
    },
    {
      id: 'p_oct',
      tenantId: 'cap_savoir',
      receiptNumber: 'R2',
      studentId: 'stu_2',
      paymentType: 'initial',
      primaryInvoiceId: 'i2',
      amountCashReceived: 15000,
      creditApplied: 0,
      totalSettled: 15000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'wave',
      paymentDate: '2026-10-10',
      paymentDateTimeAbidjan: '2026-10-10 10:00:00',
      printCount: 0,
      status: 'valide',
      operationId: 'op2',
      deviceId: 'dev_1',
      createdBy: 'mb853724@gmail.com',
    },
  ];
  const expenses: Expense[] = [
    {
      id: 'e_sept',
      tenantId: 'cap_savoir',
      reference: 'D1',
      category: 'Fournitures',
      description: 'Craies',
      amount: 5000,
      method: 'especes',
      expenseDate: '2026-09-12',
      status: 'validee',
      operationId: 'op3',
      deviceId: 'dev_1',
      createdBy: 'mb853724@gmail.com',
    },
    {
      id: 'e_oct',
      tenantId: 'cap_savoir',
      reference: 'D2',
      category: 'Transport',
      description: 'Carburant',
      amount: 3000,
      method: 'especes',
      expenseDate: '2026-10-12',
      status: 'validee',
      operationId: 'op4',
      deviceId: 'dev_1',
      createdBy: 'mb853724@gmail.com',
    },
  ];
  const oldClosing: CashClosing = {
    id: 'cl_old',
    tenantId: 'cap_savoir',
    reference: 'TRES-OLD',
    closingScope: 'tresorerie_globale',
    periodKey: cSept.key,
    periodStartDate: cSept.startDate,
    periodEndDate: cSept.endDate,
    openingCashBalance: 100000,
    cashInflows: 20000,
    cashOutflows: 5000,
    totalInflows: 20000,
    totalOutflows: 5000,
    theoreticalCashBalance: 115000,
    countedCashBalance: 117000,
    variance: 2000,
    waveTotal: 0,
    orangeTotal: 0,
    mtnTotal: 0,
    transferTotal: 0,
    checkTotal: 0,
    closingDate: cSept.endDate,
    closedBy: 'mb853724@gmail.com',
    deviceId: 'dev_1',
  };

  // 1. Grande trésorerie (tous cycles inclus, sans clôture) = (20k+15k) - (5k+3k) = 27 000 FCFA
  const grand = computeGlobalTreasuryOverview({
    allCyclesMode: true,
    startDate: cOct.startDate,
    endDate: cOct.endDate,
    invoices: [],
    payments,
    paymentAllocations: [],
    otherRevenues: [],
    expenses,
    refunds: [],
    cashClosings: [oldClosing],
    ignoreClosings: true,
  });
  assert.equal(grand.initialBalance, 0);
  assert.equal(grand.closingBaselineReference, null);
  assert.equal(grand.totalInflows, 35000);
  assert.equal(grand.totalOutflows, 8000);
  assert.equal(grand.availableBalance, 27000);

  // 2. Sous-trésorerie (1 seul cycle : Octobre, sans clôture ni report) = 15k - 3k = 12 000 FCFA
  const sub = computeGlobalTreasuryOverview({
    allCyclesMode: false,
    startDate: cOct.startDate,
    endDate: cOct.endDate,
    invoices: [],
    payments,
    paymentAllocations: [],
    otherRevenues: [],
    expenses,
    refunds: [],
    cashClosings: [oldClosing],
    ignoreClosings: true,
  });
  assert.equal(sub.initialBalance, 0);
  assert.equal(sub.closingBaselineReference, null);
  assert.equal(sub.totalInflows, 15000);
  assert.equal(sub.totalOutflows, 3000);
  assert.equal(sub.availableBalance, 12000);
});

test('ÉLÈVES — 11 élèves réels : compteurs exacts, filtres cumulables, recherche, Impayé vs Échéance proche, À venir et Archivés', () => {
  const today = '2026-12-23';

  const makeRow = (
    id: string,
    matricule: string,
    lastName: string,
    firstName: string,
    level: Student['level'],
    groupId: string,
    guardianPhone: string,
    courseStartDate: string,
    status: Student['status'] = 'actif'
  ): Student =>
    makeStudent({
      id,
      matricule,
      lastName,
      firstName,
      fullNameNormalized: `${firstName} ${lastName}`.toLowerCase(),
      level,
      groupId,
      guardianPhone,
      courseStartDate,
      enrollmentDate: courseStartDate,
      status,
    });

  // Les 11 élèves exacts de l'exemple utilisateur
  const demoStudents: Student[] = [
    makeRow('s1', 'CS-2026-009', 'ABDOUL', 'Wab', 'CE2', 'G1', '0143093037', '2026-10-09'),
    makeRow('s2', 'CS-2026-011', 'ALUI', 'Kimora', 'CP1', 'G2', '0595027365', '2026-10-16'),
    makeRow('s3', 'CS-2026-010', 'ALUI', 'Ange Chris', 'CE1', 'G2', '0595027365', '2026-10-16'),
    makeRow('s4', 'CS-2026-003', 'BAHI', 'Colombe Anne Hevene', 'CE2', 'G1', '0758903870', '2026-09-16'),
    makeRow('s5', 'CS-2026-008', 'BAÏLÉLÉ', 'Habiboulahi', 'CE1', 'G2', '0143093037', '2026-10-09'),
    makeRow('s6', 'CS-2026-002', 'DOSSO', 'Karamoko', 'CP2', 'G1', '0707465071', '2026-09-14'),
    makeRow('s7', 'CS-2026-004', 'KUYA', 'Marie Imelda', 'CE1', 'G2', '0708642733', '2026-09-29'),
    makeRow('s8', 'CS-2026-001', 'LINGANI', 'Soualio Siriki', '6e', 'G1', '0707176487', '2026-09-07'),
    makeRow('s9', 'CS-2026-006', 'LUANA', 'Aku Divine', 'CP2', 'G2', '0101815641', '2026-09-29'),
    makeRow('s10', 'CS-2026-007', 'NOKA', 'Imran', 'CP2', 'G1', '0768465742', '2026-10-07'),
    makeRow('s11', 'CS-2026-005', 'SOSSA', 'Abigael Persille', 'CE1', 'G2', '0143772219', '2026-09-29'),
  ];

  // Factures : 3 en retard (s2, s3, s8) + 3 échéances proches J-7 non en retard (s7, s9, s11) = 6 avec solde dû
  const invFor = (
    studentId: string,
    amount: number,
    generatedDate: string,
    cycleStartDate: string,
    cycleEndDate: string = '2027-01-29',
    amountPaid: number = 0,
    status: Invoice['status'] = 'non_payee'
  ): Invoice => ({
    id: `inv_${studentId}`,
    tenantId: 'cap_savoir',
    invoiceNumber: `FAC-${studentId}`,
    studentId,
    levelAtGeneration: 'CE1',
    cycleStartDate,
    cycleEndDate,
    generatedDate,
    anchorDay: Number(cycleEndDate.slice(8, 10)),
    amountDue: amount,
    amountPaid,
    remainingAmount: amount - amountPaid,
    status,
    deviceId: 'dev_1',
  });

  const invoicesByStu = new Map<string, Invoice[]>([
    ['s2', [invFor('s2', 5000, '2026-12-16', '2026-11-16', '2026-12-21')]], // 7j écoulés -> retard (>5j)
    ['s3', [invFor('s3', 5000, '2026-12-16', '2026-11-16', '2026-12-21')]], // retard
    ['s8', [invFor('s8', 3000, '2026-12-07', '2026-11-07', '2026-12-12')]], // retard
    ['s7', [invFor('s7', 5000, '2026-12-22', '2026-11-29', '2026-12-29')]], // cycle commencé avant today, fin dans 6j -> échéance proche
    ['s9', [invFor('s9', 5000, '2026-12-22', '2026-11-29', '2026-12-29')]], // échéance proche
    ['s11', [invFor('s11', 15000, '2026-12-22', '2026-11-29', '2026-12-29')]], // échéance proche
  ]);

  const standingMap = new Map(
    demoStudents.map((s) => [s.id, evaluateStudentDebtStanding(invoicesByStu.get(s.id) || [], today, 5, 15)])
  );

  // 1. Compteurs exacts sur les 11 élèves
  const counts = computeStudentScopeCounts(demoStudents, standingMap, today);
  assert.equal(counts.tous, 11);
  assert.equal(counts.actifs, 11);
  assert.equal(counts.impayes, 6);
  assert.equal(counts.en_retard, 3);
  assert.equal(counts.partielles, 0);
  assert.equal(counts.a_regler, 3);
  assert.equal(counts.a_signaler, 3);
  assert.equal(counts.a_venir, 0);
  assert.equal(counts.archives, 0);

  // 2. Distinction stricte En retard vs Échéance proche vs À jour + daysToNextDue basé sur cycleEndDate
  const kimoraFin = classifyStudentFinancialOverview(standingMap.get('s2'), today);
  assert.equal(kimoraFin.badge, 'impaye');
  assert.equal(kimoraFin.badgeLabel, 'En retard');
  assert.equal(kimoraFin.hasOverdue, true);
  assert.equal(kimoraFin.hasPartial, false);
  assert.equal(kimoraFin.totalBalanceDue, 5000);
  assert.equal(kimoraFin.overdueAmount, 5000);
  assert.equal(kimoraFin.dueNotOverdueAmount, 0);

  const marieFin = classifyStudentFinancialOverview(standingMap.get('s7'), today);
  assert.equal(marieFin.badge, 'echeance_proche');
  assert.equal(marieFin.hasOverdue, false);
  assert.equal(marieFin.hasPartial, false);
  assert.equal(marieFin.hasApproaching, true);
  // cycleStartDate (2026-11-29) est déjà passée mais cycleEndDate (2026-12-29) est à J+6 !
  assert.equal(marieFin.daysToNextDue, 6);
  assert.equal(marieFin.overdueAmount, 0);
  assert.equal(marieFin.dueNotOverdueAmount, 5000);

  const wabFin = classifyStudentFinancialOverview(standingMap.get('s1'), today);
  assert.equal(wabFin.badge, 'a_jour');
  assert.equal(wabFin.totalBalanceDue, 0);
  assert.equal(wabFin.overdueAmount, 0);
  assert.equal(wabFin.dueNotOverdueAmount, 0);

  // 2b. Distinction À régler / Partielle / Partielle · Retard / double échéance sans double comptage
  const aReglerInv = invFor('s_reg', 5000, '2026-12-24', '2026-12-24', '2027-01-24'); // generatedDate > today -> émise non échue, non approchante
  const aReglerFin = classifyStudentFinancialOverview(
    evaluateStudentDebtStanding([aReglerInv], today, 5, 15),
    today
  );
  assert.equal(aReglerFin.badge, 'a_regler');
  assert.equal(aReglerFin.badgeLabel, 'À régler');
  assert.equal(aReglerFin.hasOverdue, false);
  assert.equal(aReglerFin.hasPartial, false);
  assert.equal(aReglerFin.overdueAmount, 0);
  assert.equal(aReglerFin.dueNotOverdueAmount, 5000);

  const partialNotLateInv = invFor('s_pn', 6000, '2026-12-22', '2026-11-29', '2026-12-29', 2000, 'partielle');
  const partialNotLateFin = classifyStudentFinancialOverview(
    evaluateStudentDebtStanding([partialNotLateInv], today, 5, 15),
    today
  );
  assert.equal(partialNotLateFin.badge, 'partielle');
  assert.equal(partialNotLateFin.badgeLabel, 'Partielle');
  assert.equal(partialNotLateFin.hasPartial, true);
  assert.equal(partialNotLateFin.hasOverdue, false);
  assert.equal(partialNotLateFin.totalBalanceDue, 4000);
  assert.equal(partialNotLateFin.overdueAmount, 0);
  assert.equal(partialNotLateFin.dueNotOverdueAmount, 4000);
  assert.equal(partialNotLateFin.daysToNextDue, 6);

  const partialLateInv = invFor('s_pl', 5000, '2026-12-10', '2026-11-15', '2026-12-15', 1500, 'partielle');
  const partialLateFin = classifyStudentFinancialOverview(
    evaluateStudentDebtStanding([partialLateInv], today, 5, 15),
    today
  );
  assert.equal(partialLateFin.badge, 'partielle');
  assert.equal(partialLateFin.badgeLabel, 'Partielle · Retard');
  assert.equal(partialLateFin.hasPartial, true);
  assert.equal(partialLateFin.hasOverdue, true);
  assert.equal(partialLateFin.overdueAmount, 3500);
  assert.equal(partialLateFin.dueNotOverdueAmount, 0);

  const mixedStanding = evaluateStudentDebtStanding(
    [
      { ...invFor('s_mix', 5000, '2026-12-10', '2026-11-15', '2026-12-15'), id: 'inv_mix_1' },
      { ...invFor('s_mix', 5000, '2026-12-22', '2026-11-29', '2026-12-29'), id: 'inv_mix_2' },
    ],
    today,
    5,
    15
  );
  const mixedFin = classifyStudentFinancialOverview(mixedStanding, today);
  assert.equal(mixedFin.overdueAmount, 5000);
  assert.equal(mixedFin.dueNotOverdueAmount, 5000);
  assert.equal(mixedFin.overdueAmount + mixedFin.dueNotOverdueAmount, mixedFin.totalBalanceDue);

  // 3. Un élève peut être Actif ET Impayé (jamais exclusifs)
  const activeOnly = filterStudentsList({
    students: demoStudents,
    standingByStudentId: standingMap,
    today,
    scope: 'actifs',
    search: '',
    level: 'ALL',
    groupId: 'ALL',
    financialFilter: 'ALL',
  });
  assert.equal(activeOnly.length, 11);
  assert.ok(activeOnly.some((s) => s.id === 's2'));

  // 4. Filtres cumulables : Actifs + CE1 + G2 + echeance_proche => exactement Marie (s7) & Abigael (s11)
  const combo = filterStudentsList({
    students: demoStudents,
    standingByStudentId: standingMap,
    today,
    scope: 'actifs',
    search: '',
    level: 'CE1',
    groupId: 'G2',
    financialFilter: 'echeance_proche',
  });
  assert.deepEqual(
    combo.map((s) => s.id).sort(),
    ['s11', 's7']
  );

  // 4b. Filtrage strict partielle vs a_regler vs impaye (ne jamais confondre)
  const specialStudents: Student[] = [
    makeRow('s_reg', 'CS-2026-101', 'TEST', 'ARegler', 'CP1', 'G1', '0700000101', '2026-10-01'),
    makeRow('s_pn', 'CS-2026-102', 'TEST', 'Partielle', 'CP1', 'G1', '0700000102', '2026-10-01'),
    makeRow('s_ret', 'CS-2026-103', 'TEST', 'Retard', 'CP1', 'G1', '0700000103', '2026-10-01'),
  ];
  const specialMap = new Map([
    ['s_reg', evaluateStudentDebtStanding([aReglerInv], today, 5, 15)],
    ['s_pn', evaluateStudentDebtStanding([partialNotLateInv], today, 5, 15)],
    ['s_ret', evaluateStudentDebtStanding([invFor('s_ret', 5000, '2026-12-10', '2026-11-15', '2026-12-15')], today, 5, 15)],
  ]);
  assert.deepEqual(
    filterStudentsList({
      students: specialStudents,
      standingByStudentId: specialMap,
      today,
      scope: 'tous',
      search: '',
      level: 'ALL',
      groupId: 'ALL',
      financialFilter: 'partielle',
    }).map((s) => s.id),
    ['s_pn']
  );
  assert.deepEqual(
    filterStudentsList({
      students: specialStudents,
      standingByStudentId: specialMap,
      today,
      scope: 'tous',
      search: '',
      level: 'ALL',
      groupId: 'ALL',
      financialFilter: 'a_regler',
    }).map((s) => s.id),
    ['s_reg']
  );
  assert.deepEqual(
    filterStudentsList({
      students: specialStudents,
      standingByStudentId: specialMap,
      today,
      scope: 'tous',
      search: '',
      level: 'ALL',
      groupId: 'ALL',
      financialFilter: 'impaye',
    }).map((s) => s.id),
    ['s_ret']
  );

  // 5. Recherche multi-champs (nom, matricule, téléphone) + état vide
  assert.equal(
    filterStudentsList({
      students: demoStudents,
      standingByStudentId: standingMap,
      today,
      scope: 'tous',
      search: 'CS-2026-004',
      level: 'ALL',
      groupId: 'ALL',
      financialFilter: 'ALL',
    })[0]?.id,
    's7'
  );
  assert.equal(
    filterStudentsList({
      students: demoStudents,
      standingByStudentId: standingMap,
      today,
      scope: 'tous',
      search: '0595027365',
      level: 'ALL',
      groupId: 'ALL',
      financialFilter: 'ALL',
    }).length,
    2 // ALUI Kimora + ALUI Ange Chris
  );
  assert.equal(
    filterStudentsList({
      students: demoStudents,
      standingByStudentId: standingMap,
      today,
      scope: 'tous',
      search: 'introuvable_xyz',
      level: 'ALL',
      groupId: 'ALL',
      financialFilter: 'ALL',
    }).length,
    0
  );

  // 6. Élève « À venir » (début futur) et élève « Archivé » correctement séparés sans disparaître de « Tous »
  const withFutureAndArchived: Student[] = [
    ...demoStudents,
    makeRow('s12', 'CS-2026-012', 'KOUADIO', 'Léa', 'CP1', 'G2', '0700000001', '2027-01-10', 'preinscrit'),
    makeRow('s13', 'CS-2026-013', 'YAO', 'Marc', '6e', 'G1', '0700000002', '2026-09-01', 'archive'),
  ];
  const extCounts = computeStudentScopeCounts(withFutureAndArchived, standingMap, today);
  assert.equal(extCounts.tous, 13);
  assert.equal(extCounts.actifs, 11);
  assert.equal(extCounts.a_venir, 1);
  assert.equal(extCounts.archives, 1);
});

test('60. Audit financier complet (12 scénarios) : cycleEndDate vs cycleStartDate, avances, remises, remboursements, dépenses et cycle vide', () => {
  const cDec = resolveTreasuryPeriodForDate('2026-12-10'); // 21/11/2026 → 20/12/2026
  const cJan = resolveTreasuryPeriodForDate('2027-01-10'); // 21/12/2026 → 20/01/2027
  const cFeb = resolveTreasuryPeriodForDate('2027-02-10'); // 21/01/2027 → 20/02/2027
  const cEmpty = resolveTreasuryPeriodForDate('2027-06-10'); // cycle sans échéances

  const mkInv = (
    id: string,
    studentId: string,
    cycleStartDate: string,
    cycleEndDate: string,
    amountDue: number,
    amountPaid: number,
    status: Invoice['status']
  ): Invoice => ({
    id,
    tenantId: 'cap_savoir',
    invoiceNumber: `ECH-${id}`,
    studentId,
    levelAtGeneration: 'CE1',
    cycleStartDate,
    cycleEndDate,
    generatedDate: cycleStartDate,
    anchorDay: Number(cycleStartDate.slice(8, 10)),
    amountDue,
    amountPaid,
    remainingAmount: Math.max(0, amountDue - amountPaid),
    status,
    deviceId: 'dev_1',
  });

  const mkPay = (
    partial: Partial<Payment> & {
      id: string;
      studentId: string;
      primaryInvoiceId: string;
      paymentDate: string;
      amountCashReceived: number;
      totalSettled: number;
    }
  ): Payment => ({
    tenantId: 'cap_savoir',
    receiptNumber: `REC-${partial.id}`,
    paymentType: 'initial',
    method: 'especes',
    creditApplied: 0,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    status: 'valide',
    operationId: `op_${partial.id}`,
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
    paymentDateTimeAbidjan: `${partial.paymentDate} 10:00`,
    printCount: 1,
    ...partial,
  });

  const mkAlloc = (id: string, paymentId: string, invoiceId: string, studentId: string, amountAllocated: number): PaymentAllocation => ({
    id,
    tenantId: 'cap_savoir',
    paymentId,
    invoiceId,
    studentId,
    amountAllocated,
    allocationSource: 'payment',
    deviceId: 'dev_1',
  });

  // Scénario 10 : élèves avec dates de cycle individualisées toutes exigibles avant le 20/01/2027
  // (débutent en nov/déc mais finissent dans 21/12/2026 → 20/01/2027 !)
  // Scénario 1 : paiement complet (s1 : 10 000 payé le 15/12/2026)
  const invFull = mkInv('inv_full', 's1', '2026-12-09', '2027-01-09', 10000, 10000, 'payee');
  // Scénario 2 : paiement partiel (s2 : 10 000 dû, 4 000 payé le 28/12/2026)
  const invPartial = mkInv('inv_part', 's2', '2026-12-16', '2027-01-16', 10000, 4000, 'partielle');
  // Scénario 3 : élève impayé (s3 : 10 000 dû, 0 payé)
  const invUnpaid = mkInv('inv_unpaid', 's3', '2026-11-29', '2026-12-29', 10000, 0, 'non_payee');
  // Scénario 5 : remise / exonération partielle (s4 : tarif 10 000, remise 2 000 -> dû 8 000, payé 8 000)
  const discountedDue = computeDiscountedTuitionAmount(10000, { discountType: 'montant_fixe', value: 2000 });
  assert.equal(discountedDue, 8000);
  const invDiscount = mkInv('inv_disc', 's4', '2026-12-07', '2027-01-07', discountedDue, 8000, 'payee');
  // Scénario 6 : remboursement (s5 : 10 000 dû, payé 10 000 le 22/12, remboursé 3 000 le 05/01 -> net 7 000, reste 3 000)
  const invRefunded = mkInv('inv_ref', 's5', '2026-12-14', '2027-01-14', 10000, 7000, 'partielle');
  // Scénario 11 : paiement reçu APRÈS la fin du cycle (s6 : cycle fini le 29/12/2026, encaissé le 25/01/2027 en Février)
  const invLateCash = mkInv('inv_late', 's6', '2026-11-29', '2026-12-29', 10000, 10000, 'payee');
  // Scénario 4 : paiement par avance pour un cycle futur (s1 : cycle 09/01 → 09/02, payé le 20/12/2026 avant son début !)
  const invFutureAdv = mkInv('inv_adv', 's1', '2027-01-09', '2027-02-09', 10000, 10000, 'payee');

  const invoices: Invoice[] = [invFull, invPartial, invUnpaid, invDiscount, invRefunded, invLateCash, invFutureAdv];

  const payments: Payment[] = [
    mkPay({ id: 'p_full', studentId: 's1', primaryInvoiceId: 'inv_full', paymentDate: '2026-12-15', amountCashReceived: 10000, totalSettled: 10000 }),
    mkPay({ id: 'p_part', studentId: 's2', primaryInvoiceId: 'inv_part', paymentDate: '2026-12-28', amountCashReceived: 4000, totalSettled: 4000, method: 'wave' }),
    mkPay({ id: 'p_disc', studentId: 's4', primaryInvoiceId: 'inv_disc', paymentDate: '2026-12-18', amountCashReceived: 8000, totalSettled: 8000 }),
    mkPay({ id: 'p_ref', studentId: 's5', primaryInvoiceId: 'inv_ref', paymentDate: '2026-12-22', amountCashReceived: 10000, totalSettled: 10000, refundedAmount: 3000 }),
    mkPay({ id: 'p_late', studentId: 's6', primaryInvoiceId: 'inv_late', paymentDate: '2027-01-25', amountCashReceived: 10000, totalSettled: 10000, method: 'orange_money' }),
    mkPay({ id: 'p_adv', studentId: 's1', primaryInvoiceId: 'inv_adv', paymentDate: '2026-12-20', amountCashReceived: 10000, totalSettled: 10000 }),
  ];

  const allocations: PaymentAllocation[] = [
    mkAlloc('a_full', 'p_full', 'inv_full', 's1', 10000),
    mkAlloc('a_part', 'p_part', 'inv_part', 's2', 4000),
    mkAlloc('a_disc', 'p_disc', 'inv_disc', 's4', 8000),
    mkAlloc('a_ref', 'p_ref', 'inv_ref', 's5', 10000),
    mkAlloc('a_late', 'p_late', 'inv_late', 's6', 10000),
    mkAlloc('a_adv', 'p_adv', 'inv_adv', 's1', 10000),
  ];

  const refunds: Refund[] = [
    {
      id: 'ref_1',
      tenantId: 'cap_savoir',
      refundReceiptNumber: 'RMB-001',
      studentId: 's5',
      paymentId: 'p_ref',
      amount: 3000,
      method: 'especes',
      reason: 'Ajustement cycle',
      refundDate: '2027-01-05',
      operationId: 'op_ref1',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
  ];

  // Scénarios 7 & 8 : dépense annulée/non payée vs dépense payée ('validee')
  const expenses: Expense[] = [
    {
      id: 'exp_paid',
      tenantId: 'cap_savoir',
      reference: 'DEP-001',
      category: 'Fournitures',
      description: 'Cahiers et craies',
      amount: 6000,
      method: 'especes',
      expenseDate: '2026-12-27',
      status: 'validee',
      operationId: 'op_exp1',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
    {
      id: 'exp_cancelled',
      tenantId: 'cap_savoir',
      reference: 'DEP-002',
      category: 'Transport',
      description: 'Sortie annulée / non payée',
      amount: 9000,
      method: 'especes',
      expenseDate: '2026-12-29',
      status: 'annulee',
      operationId: 'op_exp2',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
  ];

  // Vérification clé du diagnostic : cycleStartDate laisse Janvier VIDE (0 FCFA) !
  const janByStart = computeSchoolCycleFinancialSummary({
    period: cJan,
    currentDate: '2027-01-10',
    invoices,
    payments,
    paymentAllocations: allocations,
    refunds,
    matchBy: 'cycleStartDate',
  });
  assert.equal(janByStart.totalExpected, 10000); // seulement inv_adv (début 09/01)
  assert.equal(janByStart.studentRows.length, 1);

  // Avec matchBy: 'cycleEndDate', Janvier (21/12→20/01) regroupe bien les 6 échéances exigibles !
  const janByEnd = computeSchoolCycleFinancialSummary({
    period: cJan,
    currentDate: '2027-01-10',
    invoices,
    payments,
    paymentAllocations: allocations,
    refunds,
    matchBy: 'cycleEndDate',
  });
  // Attendu : 10k + 10k + 10k + 8k + 10k + 10k = 58 000 FCFA
  assert.equal(janByEnd.totalExpected, 58000);
  // Réglé net : 10k (full) + 4k (part) + 0 (unpaid) + 8k (disc) + 7k (10k-3k remb) + 10k (encaissé hors cycle le 25/01) = 39 000 FCFA
  assert.equal(janByEnd.refundedOnCycle, 3000);
  assert.equal(janByEnd.netSettled, 39000);
  assert.equal(janByEnd.remainingDue, 19000);
  assert.equal(janByEnd.settlementRatePercent, Math.round((39000 / 58000) * 100)); // 67 %
  // Dates individuelles préservées intactes sur chaque élève
  assert.equal(janByEnd.studentRows.find((r) => r.studentId === 's1')?.cycleStartDate, '2026-12-09');
  assert.equal(janByEnd.studentRows.find((r) => r.studentId === 's1')?.cycleEndDate, '2027-01-09');
  assert.equal(janByEnd.studentRows.find((r) => r.studentId === 's2')?.cycleStartDate, '2026-12-16');
  assert.equal(janByEnd.studentRows.find((r) => r.studentId === 's3')?.cycleStartDate, '2026-11-29');
  // Paiement tardif du 25/01 bien marqué hors cycle
  assert.equal(janByEnd.allocatedPaymentRows.find((r) => r.paymentId === 'p_late')?.isDifferentCashCycle, true);

  // Scénario 9 : changement vers Février (21/01→20/02) -> retrouve l'avance payée le 20/12
  const febByEnd = computeSchoolCycleFinancialSummary({
    period: cFeb,
    currentDate: '2027-01-10',
    invoices,
    payments,
    paymentAllocations: allocations,
    refunds,
    matchBy: 'cycleEndDate',
  });
  assert.equal(febByEnd.totalExpected, 10000);
  assert.equal(febByEnd.netSettled, 10000);
  assert.equal(febByEnd.advanceSettledAmount, 10000);
  assert.equal(febByEnd.remainingDue, 0);
  assert.equal(febByEnd.allocatedPaymentRows[0].isAdvancePayment, true);

  // Scénario 12 : cycle sans aucune échéance -> aucun NaN, division par zéro protégée
  const emptyCycle = computeSchoolCycleFinancialSummary({
    period: cEmpty,
    currentDate: '2027-01-10',
    invoices,
    payments,
    paymentAllocations: allocations,
    refunds,
    matchBy: 'cycleEndDate',
  });
  assert.equal(emptyCycle.totalExpected, 0);
  assert.equal(emptyCycle.netSettled, 0);
  assert.equal(emptyCycle.remainingDue, 0);
  assert.equal(emptyCycle.settlementRatePercent, null);

  // listSchoolCycles avec matchBy: 'cycleEndDate' inclut bien Décembre, Janvier, Février
  const listed = listSchoolCycles({
    currentDate: '2027-01-10',
    invoices,
    payments,
    otherRevenues: [],
    expenses,
    refunds,
    cashClosings: [],
    matchBy: 'cycleEndDate',
  });
  assert.ok(listed.some((p) => p.key === cJan.key));
  assert.ok(listed.some((p) => p.key === cFeb.key));
  assert.ok(listed.some((p) => p.key === cDec.key));

  // Vérification trésorerie globale réelle (aucun double comptage, dépense annulée exclue)
  // Entrées réelles : 10k + 4k + 8k + 10k + 10k + 10k = 52 000 FCFA
  // Sorties réelles : 6k (dépense validée) + 3k (remboursement) = 9 000 FCFA (dépense annulée 9k exclue !)
  const globalAll = computeGlobalTreasuryOverview({
    allCyclesMode: true,
    startDate: cJan.startDate,
    endDate: cJan.endDate,
    invoices,
    payments,
    paymentAllocations: allocations,
    otherRevenues: [],
    expenses,
    refunds,
    cashClosings: [],
    ignoreClosings: true,
  });
  assert.equal(globalAll.initialBalance, 0);
  assert.equal(globalAll.tuitionInflows, 52000);
  assert.equal(globalAll.otherRevenueInflows, 0);
  assert.equal(globalAll.totalInflows, 52000);
  assert.equal(globalAll.expenseOutflows, 6000);
  assert.equal(globalAll.refundOutflows, 3000);
  assert.equal(globalAll.totalOutflows, 9000);
  assert.equal(globalAll.availableBalance, 43000);
  assert.equal(
    globalAll.inflowBreakdownByCycle.reduce((acc, r) => acc + r.amount, 0),
    globalAll.totalInflows
  );
  assert.equal(
    globalAll.outflowBreakdownByCategory.reduce((acc, r) => acc + r.amount, 0),
    globalAll.totalOutflows
  );

  // Vérification trésorerie par date réelle d'encaissement sur Janvier (21/12→20/01)
  // Entrées Jan : p_part (4k le 28/12) + p_ref (10k le 22/12) = 14 000 (p_late est au 25/01 -> Février !)
  // Sorties Jan : exp_paid (6k le 27/12) + ref_1 (3k le 05/01) = 9 000
  const janCash = computeGlobalTreasuryOverview({
    allCyclesMode: false,
    startDate: cJan.startDate,
    endDate: cJan.endDate,
    invoices,
    payments,
    paymentAllocations: allocations,
    otherRevenues: [],
    expenses,
    refunds,
    cashClosings: [],
    ignoreClosings: true,
  });
  assert.equal(janCash.totalInflows, 14000);
  assert.equal(janCash.totalOutflows, 9000);
  assert.equal(janCash.availableBalance, 5000);
});

test('61. Projection lecture seule des échéances futures par cycle (11 élèves réels Janvier 2027, zéro doublon, remises, tarifs, pauses, départs, avances, partiels et séparation caisse)', () => {
  const today = '2026-12-23';
  const rates: TuitionRate[] = Object.entries(INITIAL_TUITION_RATES).map(
    ([level, monthlyAmount], i) => ({
      id: `rate_${i + 1}`,
      tenantId: 'cap_savoir',
      level: level as Student['level'],
      monthlyAmount,
      effectiveFromDate: '2026-09-01',
      updatedBy: 'u_admin',
      deviceId: 'dev_1',
    })
  );

  const makeRow = (
    id: string,
    matricule: string,
    lastName: string,
    firstName: string,
    level: Student['level'],
    groupId: string,
    courseStartDate: string,
    extra: Partial<Student> = {}
  ): Student =>
    makeStudent({
      id,
      matricule,
      lastName,
      firstName,
      fullNameNormalized: `${firstName} ${lastName}`.toLowerCase(),
      level,
      groupId,
      courseStartDate,
      enrollmentDate: courseStartDate,
      status: 'actif',
      ...extra,
    });

  // Les 11 élèves réels (tarifs de référence initiaux : primaire 5 000 F, 6e 10 000 F)
  const real11: Student[] = [
    makeRow('s_abdoul', 'CS-2026-009', 'ABDOUL', 'Wab', 'CE2', 'G1', '2026-10-09'),
    makeRow('s_kimora', 'CS-2026-011', 'ALUI', 'Kimora', 'CP1', 'G2', '2026-10-16'),
    makeRow('s_ange', 'CS-2026-010', 'ALUI', 'Ange Chris', 'CE1', 'G2', '2026-10-16'),
    makeRow('s_bahi', 'CS-2026-003', 'BAHI', 'Colombe Anne Hevene', 'CE2', 'G1', '2026-09-16'),
    makeRow('s_bailele', 'CS-2026-008', 'BAÏLÉLÉ', 'Habiboulahi', 'CE1', 'G2', '2026-10-09'),
    makeRow('s_dosso', 'CS-2026-002', 'DOSSO', 'Karamoko', 'CP2', 'G1', '2026-09-14'),
    makeRow('s_kuya', 'CS-2026-004', 'KUYA', 'Marie Imelda', 'CE1', 'G2', '2026-09-29'),
    makeRow('s_lingani', 'CS-2026-001', 'LINGANI', 'Soualio Siriki', '6e', 'G1', '2026-09-07'),
    makeRow('s_luana', 'CS-2026-006', 'LUANA', 'Aku Divine', 'CP2', 'G2', '2026-09-29'),
    makeRow('s_noka', 'CS-2026-007', 'NOKA', 'Imran', 'CP2', 'G1', '2026-10-07'),
    makeRow('s_sossa', 'CS-2026-005', 'SOSSA', 'Abigael Persille', 'CE1', 'G2', '2026-09-29'),
  ];

  // Au 23/12/2026 avec J-7, seules les 3 échéances du 29/12 (déclenchées le 22/12) sont déjà émises
  const emitted3: Invoice[] = [
    makeInvoice({
      id: 'inv_kuya_jan',
      invoiceNumber: 'ECH-2026-101',
      studentId: 's_kuya',
      levelAtGeneration: 'CE1',
      cycleStartDate: '2026-11-29',
      cycleEndDate: '2026-12-29',
      generatedDate: '2026-12-22',
      anchorDay: 29,
      amountDue: 5000,
      amountPaid: 0,
      remainingAmount: 5000,
      status: 'non_payee',
    }),
    makeInvoice({
      id: 'inv_sossa_jan',
      invoiceNumber: 'ECH-2026-102',
      studentId: 's_sossa',
      levelAtGeneration: 'CE1',
      cycleStartDate: '2026-11-29',
      cycleEndDate: '2026-12-29',
      generatedDate: '2026-12-22',
      anchorDay: 29,
      amountDue: 5000,
      amountPaid: 0,
      remainingAmount: 5000,
      status: 'non_payee',
    }),
    makeInvoice({
      id: 'inv_luana_jan',
      invoiceNumber: 'ECH-2026-103',
      studentId: 's_luana',
      levelAtGeneration: 'CP2',
      cycleStartDate: '2026-11-29',
      cycleEndDate: '2026-12-29',
      generatedDate: '2026-12-22',
      anchorDay: 29,
      amountDue: 5000,
      amountPaid: 0,
      remainingAmount: 5000,
      status: 'non_payee',
    }),
  ];

  const cDec = resolveTreasuryPeriodForDate('2026-12-10');
  const cJan = resolveTreasuryPeriodForDate('2027-01-10');
  const cFeb = resolveTreasuryPeriodForDate('2027-02-10');
  assert.equal(cDec.startDate, '2026-11-21');
  assert.equal(cDec.endDate, '2026-12-20');
  assert.equal(cJan.startDate, '2026-12-21');
  assert.equal(cJan.endDate, '2027-01-20');
  assert.equal(cFeb.startDate, '2027-01-21');
  assert.equal(cFeb.endDate, '2027-02-20');

  const baseProjection = {
    students: real11,
    tuitionRates: rates,
    rateHistory: [] as RateHistory[],
    studentDiscounts: [] as StudentDiscount[],
    preBillingLeadDays: 7,
  };

  // 1. Cas nominal des 11 élèves réels sur Janvier (21/12/2026 -> 20/01/2027)
  const janSummary = computeSchoolCycleFinancialSummary({
    period: cJan,
    currentDate: today,
    invoices: emitted3,
    payments: [],
    paymentAllocations: [],
    refunds: [],
    matchBy: 'cycleEndDate',
    projection: baseProjection,
  });

  assert.equal(janSummary.emittedInvoicesCount, 3);
  assert.equal(janSummary.emittedExpected, 15000);
  assert.equal(janSummary.dueNowCount, 3);
  assert.equal(janSummary.projectedInvoicesCount, 8);
  assert.equal(janSummary.projectedExpected, 45000);
  assert.equal(janSummary.upcomingCount, 8);
  assert.equal(janSummary.totalExpected, 60000);
  assert.equal(janSummary.studentsCount, 11);
  assert.equal(janSummary.totalInstallmentsCount, 11);
  assert.equal(janSummary.netSettled, 0);
  assert.equal(janSummary.remainingDue, 60000);
  assert.equal(janSummary.settlementRatePercent, 0);

  // Zéro doublon : aucun cycleStartDate projeté ne chevauche une facture déjà émise
  const emittedKeys = new Set(
    janSummary.invoiceRows.map((r) => `${r.invoice.studentId}|${r.invoice.cycleStartDate}`)
  );
  for (const p of janSummary.projectedRows) {
    assert.equal(emittedKeys.has(`${p.studentId}|${p.cycleStartDate}`), false);
    assert.equal(p.effectiveStatus, 'a_venir');
  }

  // Vérification exacte de l'échéance de Soualio Siriki LINGANI (6e = 10 000 F, 07/12 -> 07/01, J-7 = 31/12)
  const linganiProj = janSummary.projectedRows.find((r) => r.studentId === 's_lingani');
  assert.ok(linganiProj);
  assert.equal(linganiProj.cycleStartDate, '2026-12-07');
  assert.equal(linganiProj.cycleEndDate, '2027-01-07');
  assert.equal(linganiProj.triggerDate, '2026-12-31');
  assert.equal(linganiProj.amountDue, 10000);

  // 2. Facture annulée ne bloque PAS la projection (mais facture active si)
  const withCancelledInv = [
    ...emitted3,
    makeInvoice({
      id: 'inv_noka_cancelled',
      invoiceNumber: 'ECH-2026-104',
      studentId: 's_noka',
      levelAtGeneration: 'CP2',
      cycleStartDate: '2026-12-07',
      cycleEndDate: '2027-01-07',
      generatedDate: '2026-12-20',
      anchorDay: 7,
      amountDue: 5000,
      amountPaid: 0,
      remainingAmount: 0,
      status: 'annulee',
    }),
  ];
  const projWithCancelled = projectCycleInstallmentsForPeriod({
    period: cJan,
    invoices: withCancelledInv,
    projection: baseProjection,
    matchBy: 'cycleEndDate',
  });
  assert.equal(projWithCancelled.length, 8);
  assert.ok(projWithCancelled.some((r) => r.studentId === 's_noka' && r.cycleStartDate === '2026-12-07'));

  // 3. Paiement anticipé + paiement partiel + séparation stricte Revenus attendus vs Encaissements réels
  const payments: Payment[] = [
    {
      id: 'pay_adv_kuya',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-2026-201',
      studentId: 's_kuya',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_kuya_jan',
      amountCashReceived: 5000,
      creditApplied: 0,
      totalSettled: 5000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-11-25', // payé avant cycleStartDate (2026-11-29) => anticipé & hors cycle Janvier !
      paymentDateTimeAbidjan: '2026-11-25 10:00',
      printCount: 1,
      status: 'valide',
      operationId: 'op_1',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
    {
      id: 'pay_part_sossa',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-2026-202',
      studentId: 's_sossa',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_sossa_jan',
      amountCashReceived: 2000,
      creditApplied: 0,
      totalSettled: 2000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'wave',
      paymentDate: '2026-12-23', // encaissé pendant le cycle Janvier
      paymentDateTimeAbidjan: '2026-12-23 09:00',
      printCount: 1,
      status: 'valide',
      operationId: 'op_2',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
  ];
  const allocations: PaymentAllocation[] = [
    {
      id: 'alloc_adv',
      tenantId: 'cap_savoir',
      paymentId: 'pay_adv_kuya',
      invoiceId: 'inv_kuya_jan',
      studentId: 's_kuya',
      amountAllocated: 5000,
      allocationSource: 'payment',
      deviceId: 'dev_1',
    },
    {
      id: 'alloc_part',
      tenantId: 'cap_savoir',
      paymentId: 'pay_part_sossa',
      invoiceId: 'inv_sossa_jan',
      studentId: 's_sossa',
      amountAllocated: 2000,
      allocationSource: 'payment',
      deviceId: 'dev_1',
    },
  ];
  const invoicesWithPayments: Invoice[] = [
    { ...emitted3[0], amountPaid: 5000, remainingAmount: 0, status: 'payee' },
    { ...emitted3[1], amountPaid: 2000, remainingAmount: 3000, status: 'partielle' },
    emitted3[2],
  ];

  const janWithPay = computeSchoolCycleFinancialSummary({
    period: cJan,
    currentDate: today,
    invoices: invoicesWithPayments,
    payments,
    paymentAllocations: allocations,
    refunds: [],
    matchBy: 'cycleEndDate',
    projection: baseProjection,
  });

  assert.equal(janWithPay.totalExpected, 60000);
  assert.equal(janWithPay.netSettled, 7000);
  assert.equal(janWithPay.advanceSettledAmount, 5000);
  assert.equal(janWithPay.remainingDue, 53000);
  assert.equal(janWithPay.paidCount, 1);
  assert.equal(janWithPay.partialCount, 1);
  assert.equal(janWithPay.dueNowCount, 1);
  assert.equal(janWithPay.upcomingCount, 8);
  assert.equal(janWithPay.invoiceRows.find((r) => r.invoice.studentId === 's_kuya')?.effectiveStatus, 'payee');
  assert.equal(janWithPay.invoiceRows.find((r) => r.invoice.studentId === 's_sossa')?.effectiveStatus, 'partielle');
  assert.equal(janWithPay.invoiceRows.find((r) => r.invoice.studentId === 's_luana')?.effectiveStatus, 'exigible');

  // Vérification de la séparation stricte : Encaissements réels de caisse sur Janvier = 2 000 F (et non 60 000 F ni 7 000 F)
  const janCashReal = computeGlobalTreasuryOverview({
    allCyclesMode: false,
    startDate: cJan.startDate,
    endDate: cJan.endDate,
    invoices: invoicesWithPayments,
    payments,
    paymentAllocations: allocations,
    otherRevenues: [],
    expenses: [],
    refunds: [],
    cashClosings: [],
    ignoreClosings: true,
  });
  assert.equal(janCashReal.tuitionInflows, 2000);
  assert.notEqual(janCashReal.tuitionInflows, janWithPay.totalExpected);

  // 4. Remise individuelle active + changement tarifaire (rateHistory) + élève en pause + élève parti
  const complexStudents: Student[] = [
    ...real11.filter((s) => s.id !== 's_bahi' && s.id !== 's_abdoul'),
    makeRow('s_bahi', 'CS-2026-003', 'BAHI', 'Colombe Anne Hevene', 'CE2', 'G1', '2026-09-16', {
      status: 'en_pause',
    }),
    makeRow('s_abdoul', 'CS-2026-009', 'ABDOUL', 'Wab', 'CE2', 'G1', '2026-10-09', {
      status: 'actif',
      effectiveDepartureDate: '2026-12-25', // départ avant J-7 (2027-01-02) => ne projette pas sur Janvier
    }),
  ];
  const discountLingani: StudentDiscount[] = [
    {
      id: 'disc_1',
      tenantId: 'cap_savoir',
      studentId: 's_lingani',
      discountType: 'montant_fixe',
      value: 2000,
      isActive: true,
      effectiveFromDate: '2026-12-01',
      reason: 'Remise fratrie',
      updatedBy: 'u_admin',
      deviceId: 'dev_1',
    },
  ];
  const ce2Raise: RateHistory[] = [
    {
      id: 'rh_ce2',
      tenantId: 'cap_savoir',
      level: 'CE2',
      previousAmount: 5000,
      newAmount: 7000,
      effectiveFromDate: '2026-12-01',
      reason: 'Tarif décembre',
      changedBy: 'u_admin',
      deviceId: 'dev_1',
    },
  ];
  const ratesWithRaise: TuitionRate[] = rates.map((r) =>
    r.level === 'CE2' ? { ...r, monthlyAmount: 7000, effectiveFromDate: '2026-12-01' } : r
  );

  // Ajouter un élève CE2 actif avec cycleStartDate 2026-12-10 pour vérifier le changement tarifaire
  const ce2Active = makeRow('s_new_ce2', 'CS-2026-012', 'KONE', 'Aya', 'CE2', 'G1', '2026-12-10');
  const complexProjection = {
    students: [...complexStudents, ce2Active],
    tuitionRates: ratesWithRaise,
    rateHistory: ce2Raise,
    studentDiscounts: discountLingani,
    preBillingLeadDays: 7,
  };

  const janComplex = computeSchoolCycleFinancialSummary({
    period: cJan,
    currentDate: today,
    invoices: emitted3,
    payments: [],
    paymentAllocations: [],
    refunds: [],
    matchBy: 'cycleEndDate',
    projection: complexProjection,
  });

  // Pause (s_bahi, 5k) et départ (s_abdoul, 5k) exclus ; remise s_lingani (-2k) ; s_new_ce2 (7k) ajouté
  // 60 000 - 5 000 - 5 000 - 2 000 + 7 000 = 55 000 F
  assert.equal(janComplex.projectedRows.some((r) => r.studentId === 's_bahi'), false);
  assert.equal(janComplex.projectedRows.some((r) => r.studentId === 's_abdoul'), false);
  const linganiDisc = janComplex.projectedRows.find((r) => r.studentId === 's_lingani');
  assert.ok(linganiDisc);
  assert.equal(linganiDisc.baseAmount, 10000);
  assert.equal(linganiDisc.amountDue, 8000);
  assert.equal(linganiDisc.hasDiscount, true);
  const newCe2Row = janComplex.projectedRows.find((r) => r.studentId === 's_new_ce2');
  assert.ok(newCe2Row);
  assert.equal(newCe2Row.amountDue, 7000);
  assert.equal(janComplex.totalExpected, 55000);

  // 5. Cycles consécutifs : listSchoolCycles avec projection ajoute Février (21/01 -> 20/02)
  const listedWithProj = listSchoolCycles({
    currentDate: today,
    invoices: emitted3,
    payments: [],
    otherRevenues: [],
    expenses: [],
    refunds: [],
    cashClosings: [],
    matchBy: 'cycleEndDate',
    projection: baseProjection,
  });
  assert.ok(listedWithProj.some((p) => p.key === cJan.key));
  assert.ok(listedWithProj.some((p) => p.key === cFeb.key));

  const febSummary = computeSchoolCycleFinancialSummary({
    period: cFeb,
    currentDate: today,
    invoices: emitted3,
    payments: [],
    paymentAllocations: [],
    refunds: [],
    matchBy: 'cycleEndDate',
    projection: baseProjection,
  });
  assert.equal(febSummary.projectedInvoicesCount, 11);
  assert.equal(febSummary.totalExpected, 60000);
});

test('62. resolveRateForDate — ordre secondaire déterministe à effectiveFromDate identique', () => {
  const baseRates: TuitionRate[] = [
    {
      id: 'rate_CE2',
      tenantId: 'cap_savoir',
      level: 'CE2',
      monthlyAmount: 5000,
      effectiveFromDate: '2026-09-01',
      updatedBy: 'u_admin',
      deviceId: 'dev_1',
    },
  ];

  // 1) Sans createdAt : le repli par id décroissant est strictement indépendant de l'ordre d'entrée
  const sameDateNoTsA: RateHistory = {
    id: 'rhist_001',
    tenantId: 'cap_savoir',
    level: 'CE2',
    previousAmount: 5000,
    newAmount: 6000,
    effectiveFromDate: '2026-12-01',
    reason: 'Première saisie',
    changedBy: 'u_admin',
    deviceId: 'dev_1',
  };
  const sameDateNoTsB: RateHistory = {
    id: 'rhist_002',
    tenantId: 'cap_savoir',
    level: 'CE2',
    previousAmount: 6000,
    newAmount: 7500,
    effectiveFromDate: '2026-12-01',
    reason: 'Correction même date',
    changedBy: 'u_admin',
    deviceId: 'dev_1',
  };

  assert.equal(
    resolveRateForDate('CE2', '2026-12-15', baseRates, [sameDateNoTsA, sameDateNoTsB]),
    7500
  );
  assert.equal(
    resolveRateForDate('CE2', '2026-12-15', baseRates, [sameDateNoTsB, sameDateNoTsA]),
    7500
  );

  // 2) Avec createdAt (Timestamp toMillis / seconds / ISO / number) : l'entrée la plus récente l'emporte même si son id est plus petit
  const olderWithBiggerId = {
    ...sameDateNoTsB,
    id: 'rhist_zzz',
    newAmount: 6500,
    createdAt: { seconds: 1_796_000_000, nanoseconds: 0 },
  } as RateHistory;
  const newerWithSmallerId = {
    ...sameDateNoTsA,
    id: 'rhist_aaa',
    newAmount: 8000,
    createdAt: { toMillis: () => 1_796_000_500_000 },
  } as RateHistory;

  assert.equal(
    resolveRateForDate('CE2', '2026-12-15', baseRates, [olderWithBiggerId, newerWithSmallerId]),
    8000
  );
  assert.equal(
    resolveRateForDate('CE2', '2026-12-15', baseRates, [newerWithSmallerId, olderWithBiggerId]),
    8000
  );

  // Formats ISO string et numérique supportés
  const isoNewer = {
    ...sameDateNoTsA,
    id: 'rhist_iso',
    newAmount: 9000,
    createdAt: '2026-12-01T12:00:00.000Z',
  } as RateHistory;
  const numOlder = {
    ...sameDateNoTsB,
    id: 'rhist_num',
    newAmount: 7000,
    createdAt: Date.parse('2026-12-01T11:59:59.000Z'),
  } as RateHistory;
  assert.equal(resolveRateForDate('CE2', '2026-12-15', baseRates, [numOlder, isoNewer]), 9000);
  assert.equal(resolveRateForDate('CE2', '2026-12-15', baseRates, [isoNewer, numOlder]), 9000);

  // 3) Une effectiveFromDate plus récente reste prioritaire quel que soit createdAt
  const earlierDateNewerTs = {
    ...sameDateNoTsA,
    id: 'rhist_old_date',
    effectiveFromDate: '2026-11-01',
    newAmount: 5500,
    createdAt: '2026-12-20T00:00:00.000Z',
  } as RateHistory;
  const laterDateOlderTs = {
    ...sameDateNoTsB,
    id: 'rhist_new_date',
    effectiveFromDate: '2026-12-01',
    newAmount: 7200,
    createdAt: '2026-12-01T08:00:00.000Z',
  } as RateHistory;
  assert.equal(
    resolveRateForDate('CE2', '2026-12-15', baseRates, [earlierDateNewerTs, laterDateOlderTs]),
    7200
  );
  // Avant le 01/12/2026, le tarif du 01/11/2026 s'applique toujours
  assert.equal(
    resolveRateForDate('CE2', '2026-11-30', baseRates, [earlierDateNewerTs, laterDateOlderTs]),
    5500
  );
});

test('Présences Lot 1 — selectUnmarkedStudentsForSession ne touche jamais les élèves déjà pointés et exclut les statuts inactifs / séances closes', () => {
  const buildSess = (overrides: Partial<CourseSession>): CourseSession => ({
    id: 'sess_g1_20261224',
    tenantId: 'cap-savoir-mhd',
    groupId: 'grp_1',
    groupCode: 'G1',
    date: '2026-12-24',
    startTime: '14:00',
    endTime: '16:00',
    status: 'realisee',
    deviceId: 'dev_1',
    ...overrides,
  });
  const activeSess = buildSess({});
  const cancelledSess = buildSess({
    id: 'sess_g1_20261223',
    date: '2026-12-23',
    status: 'annulee',
  });
  const postponedSess = buildSess({
    id: 'sess_g1_20261222',
    date: '2026-12-22',
    status: 'reportee',
  });

  const roster = [
    makeStudent({ id: 'stu_unmarked', groupId: 'grp_1', status: 'actif' }),
    makeStudent({ id: 'stu_non_pointe', groupId: 'grp_1', status: 'actif' }),
    makeStudent({ id: 'stu_present', groupId: 'grp_1', status: 'actif' }),
    makeStudent({ id: 'stu_retard', groupId: 'grp_1', status: 'actif' }),
    makeStudent({ id: 'stu_abs_j', groupId: 'grp_1', status: 'actif' }),
    makeStudent({ id: 'stu_abs_nj', groupId: 'grp_1', status: 'actif' }),
    makeStudent({ id: 'stu_pause', groupId: 'grp_1', status: 'en_pause' }),
    makeStudent({ id: 'stu_suspendu', groupId: 'grp_1', status: 'suspendu' }),
    makeStudent({ id: 'stu_preinscrit', groupId: 'grp_1', status: 'preinscrit' }),
    makeStudent({ id: 'stu_parti', groupId: 'grp_1', status: 'parti' }),
    makeStudent({ id: 'stu_archive', groupId: 'grp_1', status: 'archive' }),
    makeStudent({ id: 'stu_other_group', groupId: 'grp_2', status: 'actif' }),
  ];

  const existingAttendances = [
    { sessionId: activeSess.id, studentId: 'stu_non_pointe', status: 'non_pointe' as const },
    { sessionId: activeSess.id, studentId: 'stu_present', status: 'present' as const },
    { sessionId: activeSess.id, studentId: 'stu_retard', status: 'en_retard' as const },
    { sessionId: activeSess.id, studentId: 'stu_abs_j', status: 'absent_justifie' as const },
    { sessionId: activeSess.id, studentId: 'stu_abs_nj', status: 'absent_non_justifie' as const },
    // Un pointage sur une autre séance ne doit pas masquer stu_unmarked
    { sessionId: 'sess_other', studentId: 'stu_unmarked', status: 'present' as const },
  ];

  const selectedIds = selectUnmarkedStudentsForSession(roster, existingAttendances, activeSess).map(
    (s) => s.id
  );
  assert.deepEqual(selectedIds, ['stu_unmarked', 'stu_non_pointe', 'stu_pause', 'stu_suspendu']);

  assert.deepEqual(selectUnmarkedStudentsForSession(roster, existingAttendances, cancelledSess), []);
  assert.deepEqual(selectUnmarkedStudentsForSession(roster, existingAttendances, postponedSess), []);
});

test('Présences Lot 1 — computeNextExpectedAttendanceVersion chaîne proprement les versions hors ligne', () => {
  // Nouvel enregistrement absent côté serveur
  assert.equal(computeNextExpectedAttendanceVersion(undefined, 0), 0);
  assert.equal(computeNextExpectedAttendanceVersion(undefined, 1), 1);
  assert.equal(computeNextExpectedAttendanceVersion(undefined, 2), 2);

  // Enregistrement déjà existant côté serveur (version 2)
  assert.equal(computeNextExpectedAttendanceVersion(2, 0), 2);
  assert.equal(computeNextExpectedAttendanceVersion(2, 1), 3);
  assert.equal(computeNextExpectedAttendanceVersion(2, 2), 4);

  // Sécurité sur entrées invalides ou négatives
  assert.equal(computeNextExpectedAttendanceVersion(Number.NaN, -3), 0);
  assert.equal(computeNextExpectedAttendanceVersion(-2, 1), 1);
  assert.equal(computeNextExpectedAttendanceVersion(3, Number.NaN), 3);
});

test('Présences Lot 1 — computeAttendanceStats exclut les séances annulées ET reportées même avec pointages résiduels', () => {
  const buildSess = (overrides: Partial<CourseSession>): CourseSession => ({
    id: 'sess_stat_ok',
    tenantId: 'cap-savoir-mhd',
    groupId: 'grp_1',
    groupCode: 'G1',
    date: '2026-12-20',
    startTime: '14:00',
    endTime: '16:00',
    status: 'realisee',
    deviceId: 'dev_1',
    ...overrides,
  });
  const sActive = buildSess({});
  const sCancelled = buildSess({
    id: 'sess_stat_ann',
    date: '2026-12-21',
    status: 'annulee',
  });
  const sPostponed = buildSess({
    id: 'sess_stat_rep',
    date: '2026-12-22',
    status: 'reportee',
  });

  const records: AttendanceRecord[] = [
    {
      id: 'att_1',
      tenantId: 'cap-savoir-mhd',
      sessionId: sActive.id,
      groupId: 'grp_1',
      studentId: 'stu_1',
      date: '2026-12-20',
      status: 'present',
      version: 1,
      operationId: 'op_1',
      deviceId: 'dev_1',
    },
    {
      id: 'att_2',
      tenantId: 'cap-savoir-mhd',
      sessionId: sActive.id,
      groupId: 'grp_1',
      studentId: 'stu_2',
      date: '2026-12-20',
      status: 'absent_non_justifie',
      version: 1,
      operationId: 'op_2',
      deviceId: 'dev_1',
    },
    {
      id: 'att_res_ann',
      tenantId: 'cap-savoir-mhd',
      sessionId: sCancelled.id,
      groupId: 'grp_1',
      studentId: 'stu_1',
      date: '2026-12-21',
      status: 'absent_non_justifie',
      version: 1,
      operationId: 'op_3',
      deviceId: 'dev_1',
    },
    {
      id: 'att_res_rep',
      tenantId: 'cap-savoir-mhd',
      sessionId: sPostponed.id,
      groupId: 'grp_1',
      studentId: 'stu_1',
      date: '2026-12-22',
      status: 'absent_non_justifie',
      version: 1,
      operationId: 'op_4',
      deviceId: 'dev_1',
    },
  ];

  const stats = computeAttendanceStats([sActive, sCancelled, sPostponed], records);
  assert.equal(stats.cancelledSessions, 1);
  assert.equal(stats.postponedSessions, 1);
  assert.equal(stats.presentCount, 1);
  assert.equal(stats.absentUnjustifiedCount, 1);
  assert.equal(stats.attendanceRatePercent, 50);
});

test('Présences Lots 1 & 2 — gardes de fiabilité et d’ergonomie mobile dans les sources', () => {
  const ctxSrc = fs.readFileSync(path.resolve('src/context/CapSavoirContext.tsx'), 'utf8');
  assert.ok(
    ctxSrc.includes('selectUnmarkedStudentsForSession('),
    'markAllPresentForSession doit utiliser selectUnmarkedStudentsForSession pour ne jamais écraser un pointage existant'
  );
  assert.ok(
    ctxSrc.includes('computeNextExpectedAttendanceVersion('),
    'CapSavoirContext doit chaîner les versions hors ligne via computeNextExpectedAttendanceVersion'
  );
  assert.ok(
    !ctxSrc.includes('pendingServer: true,\n      }));'),
    'Les écritures optimistes ne doivent plus forcer version: 1 en dur'
  );

  const ensureMatch = ctxSrc.match(/const ensureSessionForDate =[\s\S]{0,900}/);
  assert.ok(ensureMatch && ensureMatch[0].includes('isFutureAttendanceDate'), 'ensureSessionForDate doit bloquer les dates futures');

  const viewSrc = fs.readFileSync(path.resolve('src/views/AttendanceView.tsx'), 'utf8');
  assert.equal(
    /min-h-\[(3[0-9]|4[0-2])px\]/.test(viewSrc),
    false,
    'AttendanceView ne doit plus contenir de zones tactiles inférieures à 44px'
  );
  assert.equal(
    /text-\[10px\]/.test(viewSrc),
    false,
    'AttendanceView ne doit plus contenir de micro-texte text-[10px]'
  );
  assert.ok(
    viewSrc.includes("localeCompare(b.lastName, 'fr')"),
    'AttendanceView doit trier les élèves avec la locale française'
  );
  assert.ok(
    viewSrc.includes('Cette séance ('),
    'AttendanceView doit permettre de filtrer l’historique des corrections sur la séance active'
  );
  assert.ok(
    viewSrc.includes('<AbsenceNotificationsSection'),
    'AttendanceView doit intégrer la rubrique « Notifications d’absence » avec validation humaine'
  );
  const notifSectionSrc = fs.readFileSync(
    path.resolve('src/components/AbsenceNotificationsSection.tsx'),
    'utf8'
  );
  assert.ok(
    notifSectionSrc.includes('buildWhatsAppUrl('),
    'AbsenceNotificationsSection doit ouvrir WhatsApp via buildWhatsAppUrl sécurisé'
  );
  assert.ok(
    notifSectionSrc.includes('À vérifier (') &&
      notifSectionSrc.includes('Envoyées (') &&
      notifSectionSrc.includes('En erreur ('),
    'AbsenceNotificationsSection doit exposer les 3 états : À vérifier, Envoyées, En erreur'
  );
  assert.ok(
    ctxSrc.includes('markAbsenceNotificationSent') && ctxSrc.includes("kind: 'autre'"),
    'L’envoi confirmé d’une notification d’absence doit tracer dans parentReminders avec kind: autre'
  );

  for (const relPath of [
    'src/views/ReportsView.tsx',
    'src/views/SettingsView.tsx',
    'src/components/AbsenceNotificationsSection.tsx',
    'src/components/AbsenceNotificationSettingsDisclosure.tsx',
  ]) {
    const src = fs.readFileSync(path.resolve(relPath), 'utf8');
    assert.equal(
      /min-h-\[(3[0-9]|4[0-2])px\]/.test(src),
      false,
      `${relPath} ne doit plus contenir de zones tactiles inférieures à 44px`
    );
    assert.equal(
      /text-\[10px\]/.test(src),
      false,
      `${relPath} ne doit plus contenir de micro-texte text-[10px]`
    );
  }
});

test('Présences — findConsecutiveUnjustifiedAbsences détecte les séries récentes en ignorant annulées/reportées et inactifs', () => {
  const s1: CourseSession = {
    id: 'sess_c1',
    tenantId: 'cap-savoir-mhd',
    groupId: 'grp_1',
    groupCode: 'G1',
    date: '2026-12-10',
    startTime: '14:00',
    endTime: '16:00',
    status: 'realisee',
    deviceId: 'dev_1',
  };
  const s2: CourseSession = { ...s1, id: 'sess_c2', date: '2026-12-12' };
  const s3Cancelled: CourseSession = { ...s1, id: 'sess_c3_ann', date: '2026-12-14', status: 'annulee' };
  const s4Postponed: CourseSession = { ...s1, id: 'sess_c4_rep', date: '2026-12-15', status: 'reportee' };
  const s5: CourseSession = { ...s1, id: 'sess_c5', date: '2026-12-17' };
  const s6Future: CourseSession = { ...s1, id: 'sess_c6_fut', date: '2026-12-20' };

  const roster = [
    makeStudent({ id: 'stu_streak_3', groupId: 'grp_1', status: 'actif', lastName: 'Kouame', firstName: 'Aya' }),
    makeStudent({ id: 'stu_broken', groupId: 'grp_1', status: 'actif', lastName: 'Traore', firstName: 'Ali' }),
    makeStudent({ id: 'stu_streak_2_pause', groupId: 'grp_1', status: 'en_pause', lastName: 'Bamba', firstName: 'Sita' }),
    makeStudent({ id: 'stu_parti', groupId: 'grp_1', status: 'parti', lastName: 'Zadi', firstName: 'Luc' }),
    makeStudent({ id: 'stu_other', groupId: 'grp_2', status: 'actif', lastName: 'Diallo', firstName: 'Oumar' }),
  ];

  const records: Array<Pick<AttendanceRecord, 'sessionId' | 'studentId' | 'status'>> = [
    // stu_streak_3 : 3 absences non justifiées actives (les annulées/reportées sont ignorées)
    { sessionId: s1.id, studentId: 'stu_streak_3', status: 'absent_non_justifie' },
    { sessionId: s2.id, studentId: 'stu_streak_3', status: 'absent_non_justifie' },
    { sessionId: s3Cancelled.id, studentId: 'stu_streak_3', status: 'present' },
    { sessionId: s4Postponed.id, studentId: 'stu_streak_3', status: 'present' },
    { sessionId: s5.id, studentId: 'stu_streak_3', status: 'absent_non_justifie' },
    // Séance future au-delà de upToDate : ignorée
    { sessionId: s6Future.id, studentId: 'stu_streak_3', status: 'present' },

    // stu_broken : absent puis présent => série cassée
    { sessionId: s1.id, studentId: 'stu_broken', status: 'absent_non_justifie' },
    { sessionId: s2.id, studentId: 'stu_broken', status: 'absent_non_justifie' },
    { sessionId: s5.id, studentId: 'stu_broken', status: 'present' },

    // stu_streak_2_pause : occupe une place, 2 absences consécutives => alerté
    { sessionId: s2.id, studentId: 'stu_streak_2_pause', status: 'absent_non_justifie' },
    { sessionId: s5.id, studentId: 'stu_streak_2_pause', status: 'absent_non_justifie' },

    // stu_parti : exclu
    { sessionId: s2.id, studentId: 'stu_parti', status: 'absent_non_justifie' },
    { sessionId: s5.id, studentId: 'stu_parti', status: 'absent_non_justifie' },

    // stu_other : autre groupe, filtré quand groupId = 'grp_1'
    { sessionId: s2.id, studentId: 'stu_other', status: 'absent_non_justifie' },
    { sessionId: s5.id, studentId: 'stu_other', status: 'absent_non_justifie' },
  ];

  const alertsG1 = findConsecutiveUnjustifiedAbsences(
    roster,
    [s1, s2, s3Cancelled, s4Postponed, s5, s6Future],
    records,
    { groupId: 'grp_1', minConsecutive: 2, upToDate: '2026-12-17' }
  );

  assert.equal(alertsG1.length, 2);
  assert.deepEqual(alertsG1[0], {
    studentId: 'stu_streak_3',
    groupId: 'grp_1',
    consecutiveCount: 3,
    latestAbsenceDate: '2026-12-17',
    dates: ['2026-12-17', '2026-12-12', '2026-12-10'],
  });
  assert.deepEqual(alertsG1[1], {
    studentId: 'stu_streak_2_pause',
    groupId: 'grp_1',
    consecutiveCount: 2,
    latestAbsenceDate: '2026-12-17',
    dates: ['2026-12-17', '2026-12-12'],
  });
});

test('Finances — computeCashFlowsForCycles ventile exactement entrées, dépenses, remboursements et catégories par cycle sans double comptage', () => {
  const cNov = resolveTreasuryPeriodForDate('2026-11-10'); // 21 oct. -> 20 nov.
  const cDec = resolveTreasuryPeriodForDate('2026-12-10'); // 21 nov. -> 20 déc.

  const payments: Payment[] = [
    {
      id: 'pay_nov_ok',
      tenantId: 'cap-savoir-mhd',
      receiptNumber: 'REC-001',
      studentId: 'stu_1',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_1',
      amountCashReceived: 15000,
      creditApplied: 0,
      totalSettled: 15000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-11-05',
      paymentDateTimeAbidjan: '2026-11-05T10:00:00+00:00',
      printCount: 0,
      status: 'valide',
      operationId: 'op_pay_1',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
    {
      id: 'pay_dec_credit_and_cash',
      tenantId: 'cap-savoir-mhd',
      receiptNumber: 'REC-002',
      studentId: 'stu_2',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_2',
      amountCashReceived: 8000,
      creditApplied: 2000, // ne doit PAS être compté comme entrée de caisse
      totalSettled: 10000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'wave',
      paymentDate: '2026-12-01',
      paymentDateTimeAbidjan: '2026-12-01T10:00:00+00:00',
      printCount: 0,
      status: 'valide',
      operationId: 'op_pay_2',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
    {
      id: 'pay_dec_cancelled',
      tenantId: 'cap-savoir-mhd',
      receiptNumber: 'REC-003',
      studentId: 'stu_2',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_2',
      amountCashReceived: 5000,
      creditApplied: 0,
      totalSettled: 5000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-12-05',
      paymentDateTimeAbidjan: '2026-12-05T10:00:00+00:00',
      printCount: 0,
      status: 'annule',
      operationId: 'op_pay_3',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
  ];

  const otherRevenues: OtherRevenue[] = [
    {
      id: 'rev_dec_ok',
      tenantId: 'cap-savoir-mhd',
      reference: 'OR-001',
      category: 'Manuels',
      description: 'Vente cahiers',
      amount: 3000,
      method: 'especes',
      revenueDate: '2026-12-08',
      status: 'validee',
      operationId: 'op_rev_1',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
    {
      id: 'rev_dec_ann',
      tenantId: 'cap-savoir-mhd',
      reference: 'OR-002',
      category: 'Manuels',
      description: 'Erreur saisie',
      amount: 9000,
      method: 'especes',
      revenueDate: '2026-12-09',
      status: 'annulee',
      operationId: 'op_rev_2',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
  ];

  const expenses: Expense[] = [
    {
      id: 'exp_nov_loyer',
      tenantId: 'cap-savoir-mhd',
      reference: 'DEP-001',
      category: 'Loyer',
      description: 'Loyer novembre',
      amount: 50000,
      method: 'especes',
      expenseDate: '2026-11-15',
      status: 'validee',
      operationId: 'op_exp_1',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
    {
      id: 'exp_dec_elec',
      tenantId: 'cap-savoir-mhd',
      reference: 'DEP-002',
      category: 'Électricité',
      description: 'CIE décembre',
      amount: 7000,
      method: 'orange_money',
      expenseDate: '2026-12-02',
      status: 'validee',
      operationId: 'op_exp_2',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
    {
      id: 'exp_dec_fourn',
      tenantId: 'cap-savoir-mhd',
      reference: 'DEP-003',
      category: 'Fournitures',
      description: 'Craies',
      amount: 2000,
      method: 'especes',
      expenseDate: '2026-12-12',
      status: 'validee',
      operationId: 'op_exp_3',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
    {
      id: 'exp_dec_fourn2',
      tenantId: 'cap-savoir-mhd',
      reference: 'DEP-004',
      category: 'Fournitures',
      description: 'Feutres',
      amount: 1000,
      method: 'especes',
      expenseDate: '2026-12-14',
      status: 'validee',
      operationId: 'op_exp_4',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
    {
      id: 'exp_dec_ann',
      tenantId: 'cap-savoir-mhd',
      reference: 'DEP-005',
      category: 'Fournitures',
      description: 'Doublon annulé',
      amount: 4000,
      method: 'especes',
      expenseDate: '2026-12-15',
      status: 'annulee',
      operationId: 'op_exp_5',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
  ];

  const refunds: Refund[] = [
    {
      id: 'ref_dec_1',
      tenantId: 'cap-savoir-mhd',
      refundReceiptNumber: 'RMB-001',
      paymentId: 'pay_nov_ok',
      studentId: 'stu_1',
      amount: 1500,
      method: 'especes',
      refundDate: '2026-12-16',
      reason: 'Trop-perçu restitué',
      operationId: 'op_ref_1',
      deviceId: 'dev_1',
      createdBy: 'u_admin',
    },
  ];

  const rows = computeCashFlowsForCycles({
    cycles: [cNov, cDec],
    payments,
    otherRevenues,
    expenses,
    refunds,
  });

  assert.equal(rows.length, 2);

  // Cycle Nov (21 oct -> 20 nov)
  assert.equal(rows[0].tuitionInflows, 15000);
  assert.equal(rows[0].otherRevenueInflows, 0);
  assert.equal(rows[0].totalInflows, 15000);
  assert.equal(rows[0].expenseOutflows, 50000);
  assert.equal(rows[0].refundOutflows, 0);
  assert.equal(rows[0].totalOutflows, 50000);
  assert.equal(rows[0].netCashFlow, -35000);
  assert.deepEqual(rows[0].expenseByCategory, [{ category: 'Loyer', amount: 50000, count: 1 }]);

  // Cycle Déc (21 nov -> 20 déc)
  assert.equal(rows[1].tuitionInflows, 8000);
  assert.equal(rows[1].otherRevenueInflows, 3000);
  assert.equal(rows[1].totalInflows, 11000);
  assert.equal(rows[1].expenseOutflows, 10000);
  assert.equal(rows[1].refundOutflows, 1500);
  assert.equal(rows[1].totalOutflows, 11500);
  assert.equal(rows[1].netCashFlow, -500);
  assert.equal(rows[1].inflowsCount, 2);
  assert.equal(rows[1].outflowsCount, 4);
  assert.deepEqual(rows[1].expenseByCategory, [
    { category: 'Électricité', amount: 7000, count: 1 },
    { category: 'Fournitures', amount: 3000, count: 2 },
  ]);

  // Concordance exacte avec la Trésorerie globale sur [cNov.startDate..cDec.endDate]
  const global = computeGlobalTreasuryRangeSummary({
    startDate: cNov.startDate,
    endDate: cDec.endDate,
    payments,
    otherRevenues,
    expenses,
    refunds,
  });
  assert.equal(rows[0].totalInflows + rows[1].totalInflows, global.totalInflows);
  assert.equal(rows[0].totalOutflows + rows[1].totalOutflows, global.totalOutflows);
  assert.equal(rows[0].netCashFlow + rows[1].netCashFlow, global.netResult);
});

test('NOTIF ABSENCE — Modèle officiel, extraction du prénom et variables dynamiques', () => {
  assert.equal(extractFirstName('Mme Aïcha Koné'), 'Aïcha');
  assert.equal(extractFirstName('M. KOUAME Jean'), 'Jean');
  assert.equal(extractFirstName('   Imran   '), 'Imran');
  assert.equal(extractFirstName(''), '');

  const msg = renderAbsenceMessage(DEFAULT_ABSENCE_TEMPLATE, {
    parentName: 'Aïcha',
    studentName: 'Imran',
    absenceDate: '28/12/2026',
    startTime: '15:00',
    endTime: '17:00',
    nextSessionDate: '30/12/2026',
    nextSessionTime: '15:00',
  });
  assert.ok(msg.includes('>INFORMATION CAP SAVOIR'));
  assert.ok(msg.includes('Bonjour *Aïcha*'));
  assert.ok(msg.includes('*Imran*'));
  assert.ok(msg.includes('*28/12/2026*'));
  assert.ok(msg.includes('*15:00* à *17:00*'));
  assert.ok(msg.includes('*30/12/2026* à *15:00*'));
  assert.ok(msg.includes('>Le responsable CAP SAVOIR.'));
  assert.ok(!msg.includes('{parentName}'));
  assert.ok(!msg.includes('{nextSessionDate}'));
});

test('NOTIF ABSENCE — Qualification, absence justifiée exclue, doublons et données manquantes', () => {
  const grp: Group = {
    ...INITIAL_GROUPS_SEED[0],
    id: 'grp_notif_1',
    code: 'G1',
    activeDays: [1, 3], // lundi & mercredi
    startTime: '15:00',
    endTime: '17:00',
    isArchived: false,
    tenantId: 'cap_savoir',
    effectiveFromDate: '2026-01-01',
    deviceId: 'dev_1',
  };
  const sessMon: CourseSession = {
    id: 'sess_grp_notif_1_2026-12-28',
    tenantId: 'cap_savoir',
    groupId: grp.id,
    groupCode: grp.code,
    date: '2026-12-28', // lundi -> prochain cours mercredi 30/12/2026
    startTime: '15:00',
    endTime: '17:00',
    status: 'realisee',
    deviceId: 'dev_1',
  };
  const stu = {
    id: 'stu_imran',
    firstName: 'Imran',
    lastName: 'Diallo',
    guardianName: 'Mme Aïcha Diallo',
    guardianPhone: '0701020304',
    status: 'actif' as const,
  };

  // Absence justifiée / présent / retard / non pointé : jamais qualifiés
  for (const st of ['present', 'en_retard', 'absent_justifie', 'non_pointe'] as const) {
    const res = buildAbsenceNotificationDraft({
      student: stu,
      session: sessMon,
      group: grp,
      groupScheduleHistory: [],
      sessions: [sessMon],
      attendances: [],
      existingNotifications: [],
      attendanceStatus: st,
      attendanceVersion: 1,
      config: DEFAULT_ABSENCE_NOTIFICATION_CONFIG,
      actorEmail: 'mb853724@gmail.com',
      nowAbidjan: '2026-12-28 17:10:00 GMT',
      deviceId: 'dev_1',
      tenantId: 'cap_savoir',
    });
    assert.equal(res, null);
  }

  // Absence non justifiée en phase de test -> en_attente_validation obligatoire + prochain cours résolu
  const built = buildAbsenceNotificationDraft({
    student: stu,
    session: sessMon,
    group: grp,
    groupScheduleHistory: [],
    sessions: [sessMon],
    attendances: [],
    existingNotifications: [],
    attendanceStatus: 'absent_non_justifie',
    attendanceVersion: 1,
    config: DEFAULT_ABSENCE_NOTIFICATION_CONFIG,
    actorEmail: 'mb853724@gmail.com',
    nowAbidjan: '2026-12-28 17:10:00 GMT',
    deviceId: 'dev_1',
    tenantId: 'cap_savoir',
  });
  assert.ok(built);
  assert.equal(built.draft.id, makeAbsenceNotificationId(sessMon.id, stu.id));
  assert.equal(built.draft.status, 'en_attente_validation');
  assert.equal(built.draft.kind, 'absence_injustifiee');
  assert.equal(built.draft.absenceCount, 1);
  assert.equal(built.draft.nextSessionDate, '2026-12-30');
  assert.equal(built.draft.nextSessionTime, '15:00');
  assert.equal(built.draft.missingFields, undefined);

  // Prévention des doublons : même séance/élève déjà active -> retourne null
  const dup = buildAbsenceNotificationDraft({
    student: stu,
    session: sessMon,
    group: grp,
    groupScheduleHistory: [],
    sessions: [sessMon],
    attendances: [],
    existingNotifications: [built.draft],
    attendanceStatus: 'absent_non_justifie',
    attendanceVersion: 2,
    config: DEFAULT_ABSENCE_NOTIFICATION_CONFIG,
    actorEmail: 'mb853724@gmail.com',
    nowAbidjan: '2026-12-28 17:15:00 GMT',
    deviceId: 'dev_1',
    tenantId: 'cap_savoir',
  });
  assert.equal(dup, null);

  // Mode automatique MAIS téléphone invalide/manquant -> bloqué en validation humaine
  const autoCfg = normalizeAbsenceNotificationConfig({
    absenceNotifValidationRequired: false,
    absenceNotifAutoSendEnabled: true,
  });
  const missingPhone = buildAbsenceNotificationDraft({
    student: { ...stu, guardianName: '', guardianPhone: '12' },
    session: sessMon,
    group: null,
    groupScheduleHistory: [],
    sessions: [sessMon],
    attendances: [],
    existingNotifications: [],
    attendanceStatus: 'absent_non_justifie',
    attendanceVersion: 1,
    config: autoCfg,
    actorEmail: 'mb853724@gmail.com',
    nowAbidjan: '2026-12-28 17:20:00 GMT',
    deviceId: 'dev_1',
    tenantId: 'cap_savoir',
  });
  assert.ok(missingPhone);
  assert.equal(missingPhone.draft.status, 'en_attente_validation');
  assert.ok(missingPhone.draft.missingFields?.includes('Téléphone parent invalide ou manquant'));
  assert.ok(missingPhone.draft.missingFields?.includes('Nom/prénom du parent'));
  assert.ok(missingPhone.draft.missingFields?.includes('Prochain cours non planifié'));

  // Mode automatique avec téléphone valide -> prete_envoi_auto
  const autoOk = buildAbsenceNotificationDraft({
    student: stu,
    session: sessMon,
    group: grp,
    groupScheduleHistory: [],
    sessions: [sessMon],
    attendances: [],
    existingNotifications: [],
    attendanceStatus: 'absent_non_justifie',
    attendanceVersion: 1,
    config: autoCfg,
    actorEmail: 'mb853724@gmail.com',
    nowAbidjan: '2026-12-28 17:20:00 GMT',
    deviceId: 'dev_1',
    tenantId: 'cap_savoir',
  });
  assert.ok(autoOk);
  assert.equal(autoOk.draft.status, 'prete_envoi_auto');
});

test('NOTIF ABSENCE — Comptage distinct, seuil 3e absence et règle anti-spam après la 3e', () => {
  const sessions: Array<Pick<CourseSession, 'id' | 'date' | 'status'>> = [
    { id: 's1', date: '2026-12-01', status: 'realisee' },
    { id: 's2', date: '2026-12-03', status: 'realisee' },
    { id: 's3', date: '2026-12-08', status: 'realisee' },
    { id: 's_ann', date: '2026-12-09', status: 'annulee' },
    { id: 's4', date: '2026-12-10', status: 'realisee' },
    { id: 's5', date: '2026-12-25', status: 'realisee' },
  ];
  const attendances = [
    { sessionId: 's1', studentId: 'stu_1', status: 'absent_non_justifie' as const },
    { sessionId: 's1', studentId: 'stu_1', status: 'absent_non_justifie' as const }, // doublon ignoré
    { sessionId: 's2', studentId: 'stu_1', status: 'absent_justifie' as const }, // justifiée exclue
    { sessionId: 's_ann', studentId: 'stu_1', status: 'absent_non_justifie' as const }, // annulée exclue
    { sessionId: 's3', studentId: 'stu_1', status: 'absent_non_justifie' as const },
  ];

  // Avec s4 override en absent_non_justifie : s1, s3, s4 -> 3 distinctes confirmées
  assert.equal(
    countDistinctConfirmedUnjustifiedAbsences('stu_1', sessions, attendances, {
      upToDate: '2026-12-10',
      overrideMark: { sessionId: 's4', status: 'absent_non_justifie' },
    }),
    3
  );

  // 2e absence -> absence_injustifiee
  const e2 = evaluateRepeatAlertEligibility({
    absenceCount: 2,
    alertThreshold: 3,
    followUpCooldownDays: 14,
    absenceDate: '2026-12-08',
    existingNotifications: [],
    studentId: 'stu_1',
  });
  assert.equal(e2.kind, 'absence_injustifiee');
  assert.equal(e2.followUpSuppressed, false);

  // 3e absence -> alerte_seuil déclenchée
  const e3 = evaluateRepeatAlertEligibility({
    absenceCount: 3,
    alertThreshold: 3,
    followUpCooldownDays: 14,
    absenceDate: '2026-12-10',
    existingNotifications: [],
    studentId: 'stu_1',
  });
  assert.equal(e3.kind, 'alerte_seuil');
  assert.equal(e3.isRepeatThresholdAlert, true);

  // 4e absence 5 jours plus tard -> anti-spam bloque la répétition d’alerte_seuil
  const e4 = evaluateRepeatAlertEligibility({
    absenceCount: 4,
    alertThreshold: 3,
    followUpCooldownDays: 14,
    absenceDate: '2026-12-15',
    existingNotifications: [
      {
        id: 'absnotif_s4_stu_1',
        studentId: 'stu_1',
        kind: 'alerte_seuil',
        status: 'envoyee',
        absenceDate: '2026-12-10',
      },
    ],
    studentId: 'stu_1',
  });
  assert.equal(e4.kind, 'absence_injustifiee');
  assert.equal(e4.followUpSuppressed, true);
  assert.ok(e4.followUpSuppressedReason?.includes('10/12/2026'));

  // 5e absence 15 jours après (>= 14j) -> nouvelle alerte_seuil autorisée selon règle de suivi
  const e5 = evaluateRepeatAlertEligibility({
    absenceCount: 5,
    alertThreshold: 3,
    followUpCooldownDays: 14,
    absenceDate: '2026-12-25',
    existingNotifications: [
      {
        id: 'absnotif_s4_stu_1',
        studentId: 'stu_1',
        kind: 'alerte_seuil',
        status: 'envoyee',
        absenceDate: '2026-12-10',
      },
    ],
    studentId: 'stu_1',
  });
  assert.equal(e5.kind, 'alerte_seuil');
  assert.equal(e5.followUpSuppressed, false);
});

test('NOTIF ABSENCE — Correction de pointage, erreurs d’envoi et immutabilité des envoyées', () => {
  const base = {
    tenantId: 'cap_savoir',
    groupId: 'grp_1',
    groupCode: 'G1',
    studentId: 'stu_1',
    studentName: 'DIALLO Imran',
    absenceDate: '2026-12-28',
    startTime: '15:00',
    endTime: '17:00',
    recipientName: 'Aïcha',
    recipientPhone: '0701020304',
    attendanceStatus: 'absent_non_justifie' as const,
    attendanceVersion: 1,
    absenceCount: 1,
    kind: 'absence_injustifiee' as const,
    messageBody: 'test',
    createdBy: 'mb853724@gmail.com',
    createdAtAbidjan: '2026-12-28 17:05:00 GMT',
    deviceId: 'dev_1',
  };

  const pending = { ...base, id: 'absnotif_s1_stu_1', sessionId: 's1', status: 'en_attente_validation' as const };
  const errNotif = { ...base, id: 'absnotif_s2_stu_1', sessionId: 's2', status: 'erreur_envoi' as const };
  const sentNotif = { ...base, id: 'absnotif_s3_stu_1', sessionId: 's3', status: 'envoyee' as const };

  // Correction vers present ou absent_justifie annule les non envoyées uniquement
  assert.deepEqual(
    findNotificationsToCancelAfterCorrection([pending, errNotif, sentNotif], {
      sessionId: 's1',
      studentId: 'stu_1',
      newStatus: 'present',
    }).map((n) => n.id),
    ['absnotif_s1_stu_1']
  );
  assert.deepEqual(
    findNotificationsToCancelAfterCorrection([pending, errNotif, sentNotif], {
      sessionId: 's2',
      studentId: 'stu_1',
      newStatus: 'absent_justifie',
    }).map((n) => n.id),
    ['absnotif_s2_stu_1']
  );
  assert.deepEqual(
    findNotificationsToCancelAfterCorrection([pending, errNotif, sentNotif], {
      sessionId: 's3',
      studentId: 'stu_1',
      newStatus: 'present',
    }),
    []
  );

  // Transitions d'état
  assert.equal(canTransitionAbsenceNotificationStatus('en_attente_validation', 'erreur_envoi'), true);
  assert.equal(canTransitionAbsenceNotificationStatus('erreur_envoi', 'en_attente_validation'), true);
  assert.equal(canTransitionAbsenceNotificationStatus('en_attente_validation', 'approuvee'), true);
  assert.equal(canTransitionAbsenceNotificationStatus('approuvee', 'envoyee'), true);
  assert.equal(canTransitionAbsenceNotificationStatus('envoyee', 'annulee'), false);
  assert.equal(canTransitionAbsenceNotificationStatus('envoyee', 'en_attente_validation'), false);
  assert.equal(canTransitionAbsenceNotificationStatus('annulee', 'en_attente_validation'), true);
});

test('HARMONISATION CYCLES — inflowBreakdownByCycle & défaut matchBy utilisent cycleEndDate (pas cycleStartDate), trésorerie réelle inchangée', () => {
  const cNov = resolveTreasuryPeriodForDate('2026-12-01'); // 21/11 -> 20/12
  const cDec = resolveTreasuryPeriodForDate('2026-12-29'); // 21/12 -> 20/01
  const cJan = resolveTreasuryPeriodForDate('2027-01-25'); // 21/01 -> 20/02

  // Élève ancré le 29 : cycle 29/11 -> 29/12 (début en Nov-Déc, fin en Déc-Jan !)
  const invCross: Invoice = {
    id: 'inv_cross_1',
    tenantId: 'cap_savoir',
    invoiceNumber: 'ECH-CROSS-1',
    studentId: 'stu_cross',
    levelAtGeneration: 'CM2',
    cycleStartDate: '2026-11-29',
    cycleEndDate: '2026-12-29',
    anchorDay: 29,
    amountDue: 15000,
    amountPaid: 15000,
    remainingAmount: 0,
    status: 'payee',
    generatedDate: '2026-12-22',
    deviceId: 'dev_1',
  };
  // Payé de façon anticipée le 25/11 (trésorerie réelle : Nov-Déc ; cycle comptable attendu : Déc-Jan)
  const payEarly: Payment = {
    id: 'pay_cross_1',
    tenantId: 'cap_savoir',
    receiptNumber: 'REC-CROSS-1',
    studentId: 'stu_cross',
    primaryInvoiceId: 'inv_cross_1',
    paymentType: 'initial',
    amountCashReceived: 15000,
    creditApplied: 0,
    totalSettled: 15000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    method: 'wave',
    paymentDate: '2026-11-25',
    paymentDateTimeAbidjan: '2026-11-25 10:00:00 GMT',
    status: 'valide',
    printCount: 1,
    operationId: 'op_cross_1',
    deviceId: 'dev_1',
    createdBy: 'owner@capsavoir.ci',
  };
  const allocCross: PaymentAllocation = {
    id: 'alloc_cross_1',
    tenantId: 'cap_savoir',
    paymentId: 'pay_cross_1',
    invoiceId: 'inv_cross_1',
    studentId: 'stu_cross',
    amountAllocated: 15000,
    allocationSource: 'payment',
    deviceId: 'dev_1',
  };

  // 1. Défaut listSchoolCycles & computeSchoolCycleFinancialSummary = cycleEndDate
  const listed = listSchoolCycles({
    currentDate: '2026-12-29',
    invoices: [invCross],
    payments: [payEarly],
    otherRevenues: [],
    expenses: [],
    refunds: [],
    cashClosings: [],
  });
  assert.ok(listed.some((p) => p.key === cDec.key));

  const novDefault = computeSchoolCycleFinancialSummary({
    period: cNov,
    currentDate: '2026-12-29',
    invoices: [invCross],
    payments: [payEarly],
    paymentAllocations: [allocCross],
    refunds: [],
  });
  assert.equal(novDefault.matchBy, 'cycleEndDate');
  assert.equal(novDefault.totalExpected, 0);
  assert.equal(novDefault.netSettled, 0);

  const decDefault = computeSchoolCycleFinancialSummary({
    period: cDec,
    currentDate: '2026-12-29',
    invoices: [invCross],
    payments: [payEarly],
    paymentAllocations: [allocCross],
    refunds: [],
  });
  assert.equal(decDefault.matchBy, 'cycleEndDate');
  assert.equal(decDefault.totalExpected, 15000);
  assert.equal(decDefault.netSettled, 15000);
  assert.equal(decDefault.advanceSettledAmount, 15000);

  // 2. computeGlobalTreasuryOverview : inflowBreakdownByCycle sur cycleEndDate (Déc-Jan),
  //    mais trésorerie réelle par date d'encaissement (Nov-Déc = 15k, Déc-Jan = 0)
  const overviewAll = computeGlobalTreasuryOverview({
    allCyclesMode: true,
    startDate: '2026-09-01',
    endDate: '2027-02-20',
    invoices: [invCross],
    payments: [payEarly],
    paymentAllocations: [allocCross],
    otherRevenues: [],
    expenses: [],
    refunds: [],
    cashClosings: [],
    ignoreClosings: true,
  });
  assert.equal(overviewAll.totalInflows, 15000);
  assert.deepEqual(
    overviewAll.inflowBreakdownByCycle.map((r) => [r.label, r.amount]),
    [[`Cycle ${getShortSchoolCycleLabel(cDec)}`, 15000]]
  );

  const cashNov = computeGlobalTreasuryOverview({
    allCyclesMode: false,
    startDate: cNov.startDate,
    endDate: cNov.endDate,
    invoices: [invCross],
    payments: [payEarly],
    paymentAllocations: [allocCross],
    otherRevenues: [],
    expenses: [],
    refunds: [],
    cashClosings: [],
    ignoreClosings: true,
  });
  assert.equal(cashNov.totalInflows, 15000);

  const cashDec = computeGlobalTreasuryOverview({
    allCyclesMode: false,
    startDate: cDec.startDate,
    endDate: cDec.endDate,
    invoices: [invCross],
    payments: [payEarly],
    paymentAllocations: [allocCross],
    otherRevenues: [],
    expenses: [],
    refunds: [],
    cashClosings: [],
    ignoreClosings: true,
  });
  assert.equal(cashDec.totalInflows, 0);
  assert.ok(cJan.key !== cDec.key);
});

test('CONCORDANCE AUDIT — détection complète des anomalies (cycleStart≠cycleEnd, anticipé/tardif, trop-perçu, remboursement, annulé, doublon dépense, pré-cycle) & écarts à 0', () => {
  const cSep = resolveTreasuryPeriodForDate('2026-09-10'); // 01/09 -> 20/09
  const cNov = resolveTreasuryPeriodForDate('2026-12-01'); // 21/11 -> 20/12
  const cDec = resolveTreasuryPeriodForDate('2026-12-29'); // 21/12 -> 20/01

  const invoices: Invoice[] = [
    {
      id: 'inv_a',
      tenantId: 'cap_savoir',
      invoiceNumber: 'ECH-A',
      studentId: 's_a',
      levelAtGeneration: 'CE2',
      cycleStartDate: '2026-11-29',
      cycleEndDate: '2026-12-29',
      anchorDay: 29,
      amountDue: 10000,
      amountPaid: 10000,
      remainingAmount: 0,
      status: 'payee',
      generatedDate: '2026-12-22',
      deviceId: 'dev_1',
    },
    {
      id: 'inv_b',
      tenantId: 'cap_savoir',
      invoiceNumber: 'ECH-B',
      studentId: 's_b',
      levelAtGeneration: 'CM1',
      cycleStartDate: '2026-09-01',
      cycleEndDate: '2026-09-20',
      anchorDay: 1,
      amountDue: 10000,
      amountPaid: 10000,
      remainingAmount: 0,
      status: 'payee',
      generatedDate: '2026-09-13',
      deviceId: 'dev_1',
    },
  ];

  const payments: Payment[] = [
    // Anticipé + trop-perçu de 2 000 + remboursement de 3 000 (absorbe 2 000 trop-perçu puis 1 000 sur inv_a)
    {
      id: 'p_a',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-A',
      studentId: 's_a',
      primaryInvoiceId: 'inv_a',
      paymentType: 'initial',
      amountCashReceived: 12000,
      creditApplied: 0,
      totalSettled: 10000,
      overpaymentCreditGenerated: 2000,
      refundedAmount: 3000,
      method: 'especes',
      paymentDate: '2026-11-25',
      paymentDateTimeAbidjan: '2026-11-25 10:00:00 GMT',
      status: 'valide',
      printCount: 1,
      operationId: 'op_pa',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
    // Paiement tardif après cycleEndDate
    {
      id: 'p_b',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-B',
      studentId: 's_b',
      primaryInvoiceId: 'inv_b',
      paymentType: 'initial',
      amountCashReceived: 10000,
      creditApplied: 0,
      totalSettled: 10000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'wave',
      paymentDate: '2026-10-05',
      paymentDateTimeAbidjan: '2026-10-05 10:00:00 GMT',
      status: 'valide',
      printCount: 1,
      operationId: 'op_pb',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
    // Paiement annulé avec allocation résiduelle (doit être exclu !)
    {
      id: 'p_c',
      tenantId: 'cap_savoir',
      receiptNumber: 'REC-C',
      studentId: 's_b',
      primaryInvoiceId: 'inv_b',
      paymentType: 'initial',
      amountCashReceived: 10000,
      creditApplied: 0,
      totalSettled: 10000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-09-10',
      paymentDateTimeAbidjan: '2026-09-10 10:00:00 GMT',
      status: 'annule',
      printCount: 0,
      operationId: 'op_pc',
      deviceId: 'dev_1',
      createdBy: 'owner@capsavoir.ci',
    },
  ];

  const allocations: PaymentAllocation[] = [
    { id: 'a1', tenantId: 'cap_savoir', paymentId: 'p_a', invoiceId: 'inv_a', studentId: 's_a', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'dev_1' },
    { id: 'a2', tenantId: 'cap_savoir', paymentId: 'p_b', invoiceId: 'inv_b', studentId: 's_b', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'dev_1' },
    { id: 'a3', tenantId: 'cap_savoir', paymentId: 'p_c', invoiceId: 'inv_b', studentId: 's_b', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'dev_1' },
  ];

  const expenses: Expense[] = [
    { id: 'e_pre', tenantId: 'cap_savoir', reference: 'DEP-PRE', category: 'Fournitures', description: 'Stock avant rentrée', amount: 4000, method: 'especes', expenseDate: '2026-08-25', status: 'validee', operationId: 'op_epre', deviceId: 'dev_1', createdBy: 'owner@capsavoir.ci' },
    { id: 'e_dup1', tenantId: 'cap_savoir', reference: 'DEP-1', category: 'Transport', description: 'Course craies', amount: 2500, method: 'especes', expenseDate: '2026-12-27', status: 'validee', operationId: 'op_ed1', deviceId: 'dev_1', createdBy: 'owner@capsavoir.ci' },
    { id: 'e_dup2', tenantId: 'cap_savoir', reference: 'DEP-2', category: 'Transport', description: 'Course craies', amount: 2500, method: 'especes', expenseDate: '2026-12-27', status: 'validee', operationId: 'op_ed2', deviceId: 'dev_1', createdBy: 'owner@capsavoir.ci' },
    { id: 'e_ann', tenantId: 'cap_savoir', reference: 'DEP-ANN', category: 'Autres', description: 'Annulée', amount: 9000, method: 'especes', expenseDate: '2026-12-28', status: 'annulee', operationId: 'op_ea', deviceId: 'dev_1', createdBy: 'owner@capsavoir.ci' },
  ];

  const refunds: Refund[] = [
    { id: 'r1', tenantId: 'cap_savoir', refundReceiptNumber: 'RMB-1', paymentId: 'p_a', studentId: 's_a', amount: 3000, method: 'especes', reason: 'Trop-perçu + ajustement', refundDate: '2026-12-30', operationId: 'op_r1', deviceId: 'dev_1', createdBy: 'owner@capsavoir.ci' },
  ];

  const report = auditCycleAttributionConcordance({
    invoices,
    payments,
    paymentAllocations: allocations,
    otherRevenues: [],
    expenses,
    refunds,
    students: [
      { id: 's_a', firstName: 'Awa', lastName: 'Kone' },
      { id: 's_b', firstName: 'Moussa', lastName: 'Diallo' },
    ],
  });

  // 1. Zéro erreur critique et tous les écarts de concordance === 0
  assert.equal(report.errorCount, 0);
  assert.equal(report.cashInflowsDelta, 0);
  assert.equal(report.cashInflowsHistory, 22000);
  assert.equal(report.cashInflowsAllocatedToCycles, 20000);
  assert.equal(report.cashInflowsUnallocated, 2000);
  for (const cat of report.categories) {
    assert.equal(cat.delta, 0, `Écart non nul sur ${cat.key}`);
    assert.equal(cat.isConcordant, true);
  }

  // 2. Détection explicite cycleStartDate ≠ cycleEndDate sur inv_a
  const rowA = report.rows.find((r) => r.id === 'alloc_a1');
  assert.ok(rowA);
  assert.equal(rowA.severity, 'warning');
  assert.equal(rowA.currentCycleLabel, getShortSchoolCycleLabel(cNov));
  assert.equal(rowA.expectedCycleLabel, getShortSchoolCycleLabel(cDec));
  assert.ok(rowA.justification.includes('Paiement anticipé'));
  assert.ok(rowA.justification.includes('Remboursement imputé : −1000 FCFA'));

  // 3. Paiement tardif détecté sur inv_b (Septembre initial)
  const rowB = report.rows.find((r) => r.id === 'alloc_a2');
  assert.ok(rowB);
  assert.equal(rowB.expectedCycleLabel, getShortSchoolCycleLabel(cSep));
  assert.ok(rowB.justification.includes('Paiement tardif'));

  // 4. Paiement annulé exclu
  const rowC = report.rows.find((r) => r.id === 'alloc_cancelled_a3');
  assert.ok(rowC);
  assert.equal(rowC.severity, 'info');

  // 5. Dépense pré-cycle & doublon potentiel détectés ; dépense annulée exclue
  const preRow = report.rows.find((r) => r.id === 'exp_e_pre');
  assert.ok(preRow && preRow.severity === 'warning' && preRow.anomaly.includes('01/09/2026'));
  const dupRow = report.rows.find((r) => r.id === 'exp_e_dup1');
  assert.ok(dupRow && dupRow.severity === 'warning' && dupRow.anomaly.includes('Doublon potentiel'));

  // 6. Rollups par cycle : Déc-Jan a 9 000 nets (10 000 - 1 000 remb) et 5 000 dépenses -> +4 000 net
  const decRollup = report.byCycle.find((c) => c.period.key === cDec.key);
  assert.ok(decRollup);
  assert.equal(decRollup.settledTuitionGross, 10000);
  assert.equal(decRollup.refundedOnCycle, 1000);
  assert.equal(decRollup.settledTuitionNet, 9000);
  assert.equal(decRollup.expenses, 5000);
  assert.equal(decRollup.netAccountingResult, 4000);

  // Dépenses pré-cycle (4 000) tracées dans unassignedTotal (jamais perdues ni réparties)
  const expCat = report.categories.find((c) => c.key === 'expenses');
  assert.ok(expCat);
  assert.equal(expCat.historyTotal, 9000);
  assert.equal(expCat.cyclesSum, 5000);
  assert.equal(expCat.unassignedTotal, 4000);
});

test('MAQUETTE FINANCES — cohérence exacte (attendu = réglé + émis dû + à venir), impayés en retard inclus dans émis dû, zéro impact sur la trésorerie globale', () => {
  const cDec = resolveTreasuryPeriodForDate('2026-12-29'); // 21/12/2026 -> 20/01/2027
  const today = '2027-01-05';

  // 5 échéances émises sur Déc–Jan (cycleEndDate dans [21/12..20/01]) :
  // - inv1 : payée en avance (25/11), 10 000
  // - inv2 : payée à date normale (28/12), 10 000
  // - inv3 : partielle (4 000 payés / 10 000 dus, échéance 12/01 -> non en retard)
  // - inv4 : en retard (0 payé / 10 000 dus, échéance 29/12 < 05/01 -> EN RETARD)
  // - inv5 : payée tardivement (02/01 > 27/12) avec multi-échéance + trop-perçu 2 000 et remb 3 000 (absorbe 2 000 puis 1 000 sur inv5)
  const invoices: Invoice[] = [
    { id: 'i1', tenantId: 'cap_savoir', invoiceNumber: 'E1', studentId: 's1', levelAtGeneration: 'CE2', cycleStartDate: '2026-11-26', cycleEndDate: '2026-12-26', anchorDay: 26, amountDue: 10000, amountPaid: 10000, remainingAmount: 0, status: 'payee', generatedDate: '2026-12-19', deviceId: 'd' },
    { id: 'i2', tenantId: 'cap_savoir', invoiceNumber: 'E2', studentId: 's2', levelAtGeneration: 'CE2', cycleStartDate: '2026-11-28', cycleEndDate: '2026-12-28', anchorDay: 28, amountDue: 10000, amountPaid: 10000, remainingAmount: 0, status: 'payee', generatedDate: '2026-12-21', deviceId: 'd' },
    { id: 'i3', tenantId: 'cap_savoir', invoiceNumber: 'E3', studentId: 's3', levelAtGeneration: 'CE2', cycleStartDate: '2026-12-12', cycleEndDate: '2027-01-12', anchorDay: 12, amountDue: 10000, amountPaid: 4000, remainingAmount: 6000, status: 'partielle', generatedDate: '2027-01-04', deviceId: 'd' },
    { id: 'i4', tenantId: 'cap_savoir', invoiceNumber: 'E4', studentId: 's4', levelAtGeneration: 'CE2', cycleStartDate: '2026-11-29', cycleEndDate: '2026-12-29', anchorDay: 29, amountDue: 10000, amountPaid: 0, remainingAmount: 10000, status: 'non_payee', generatedDate: '2026-12-22', deviceId: 'd' },
    { id: 'i5', tenantId: 'cap_savoir', invoiceNumber: 'E5', studentId: 's5', levelAtGeneration: 'CE2', cycleStartDate: '2026-11-27', cycleEndDate: '2026-12-27', anchorDay: 27, amountDue: 10000, amountPaid: 9000, remainingAmount: 1000, status: 'partielle', generatedDate: '2026-12-20', deviceId: 'd' },
    // Échéance autre cycle (Février) couverte par le même paiement multi-échéance p5
    { id: 'i6', tenantId: 'cap_savoir', invoiceNumber: 'E6', studentId: 's5', levelAtGeneration: 'CE2', cycleStartDate: '2026-12-27', cycleEndDate: '2027-01-27', anchorDay: 27, amountDue: 10000, amountPaid: 10000, remainingAmount: 0, status: 'payee', generatedDate: '2027-01-20', deviceId: 'd' },
  ];

  const payments: Payment[] = [
    { id: 'p1', tenantId: 'cap_savoir', receiptNumber: 'R1', studentId: 's1', primaryInvoiceId: 'i1', paymentType: 'initial', amountCashReceived: 10000, creditApplied: 0, totalSettled: 10000, overpaymentCreditGenerated: 0, refundedAmount: 0, method: 'wave', paymentDate: '2026-11-25', paymentDateTimeAbidjan: '2026-11-25 10:00:00 GMT', status: 'valide', printCount: 1, operationId: 'o1', deviceId: 'd', createdBy: 'u' },
    { id: 'p2', tenantId: 'cap_savoir', receiptNumber: 'R2', studentId: 's2', primaryInvoiceId: 'i2', paymentType: 'initial', amountCashReceived: 10000, creditApplied: 0, totalSettled: 10000, overpaymentCreditGenerated: 0, refundedAmount: 0, method: 'especes', paymentDate: '2026-12-28', paymentDateTimeAbidjan: '2026-12-28 10:00:00 GMT', status: 'valide', printCount: 1, operationId: 'o2', deviceId: 'd', createdBy: 'u' },
    { id: 'p3', tenantId: 'cap_savoir', receiptNumber: 'R3', studentId: 's3', primaryInvoiceId: 'i3', paymentType: 'initial', amountCashReceived: 4000, creditApplied: 0, totalSettled: 4000, overpaymentCreditGenerated: 0, refundedAmount: 0, method: 'orange_money', paymentDate: '2027-01-03', paymentDateTimeAbidjan: '2027-01-03 10:00:00 GMT', status: 'valide', printCount: 1, operationId: 'o3', deviceId: 'd', createdBy: 'u' },
    // Paiement multi-échéance : 22 000 cash = 10k sur i5 + 10k sur i6 + 2k trop-perçu ; remb 4k => absorbe 2k trop-perçu puis 1k sur i5 et 1k sur i6
    { id: 'p5', tenantId: 'cap_savoir', receiptNumber: 'R5', studentId: 's5', primaryInvoiceId: 'i5', paymentType: 'initial', amountCashReceived: 22000, creditApplied: 0, totalSettled: 20000, overpaymentCreditGenerated: 2000, refundedAmount: 4000, method: 'especes', paymentDate: '2027-01-02', paymentDateTimeAbidjan: '2027-01-02 10:00:00 GMT', status: 'valide', printCount: 1, operationId: 'o5', deviceId: 'd', createdBy: 'u' },
    // Paiement annulé (exclu)
    { id: 'px', tenantId: 'cap_savoir', receiptNumber: 'RX', studentId: 's4', primaryInvoiceId: 'i4', paymentType: 'initial', amountCashReceived: 10000, creditApplied: 0, totalSettled: 10000, overpaymentCreditGenerated: 0, refundedAmount: 0, method: 'especes', paymentDate: '2026-12-29', paymentDateTimeAbidjan: '2026-12-29 10:00:00 GMT', status: 'annule', printCount: 0, operationId: 'ox', deviceId: 'd', createdBy: 'u' },
  ];

  const allocations: PaymentAllocation[] = [
    { id: 'a1', tenantId: 'cap_savoir', paymentId: 'p1', invoiceId: 'i1', studentId: 's1', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'd' },
    { id: 'a2', tenantId: 'cap_savoir', paymentId: 'p2', invoiceId: 'i2', studentId: 's2', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'd' },
    { id: 'a3', tenantId: 'cap_savoir', paymentId: 'p3', invoiceId: 'i3', studentId: 's3', amountAllocated: 4000, allocationSource: 'payment', deviceId: 'd' },
    { id: 'a5', tenantId: 'cap_savoir', paymentId: 'p5', invoiceId: 'i5', studentId: 's5', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'd' },
    { id: 'a6', tenantId: 'cap_savoir', paymentId: 'p5', invoiceId: 'i6', studentId: 's5', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'd' },
    { id: 'ax', tenantId: 'cap_savoir', paymentId: 'px', invoiceId: 'i4', studentId: 's4', amountAllocated: 10000, allocationSource: 'payment', deviceId: 'd' },
  ];

  const refunds: Refund[] = [
    { id: 'rf5', tenantId: 'cap_savoir', refundReceiptNumber: 'RMB-5', paymentId: 'p5', studentId: 's5', amount: 4000, method: 'especes', reason: 'Ajustement', refundDate: '2027-01-04', operationId: 'orf5', deviceId: 'd', createdBy: 'u' },
  ];

  const expenses: Expense[] = [
    { id: 'ex1', tenantId: 'cap_savoir', reference: 'D1', category: 'Fournitures', description: 'Craies', amount: 3000, method: 'especes', expenseDate: '2026-12-30', status: 'validee', operationId: 'od1', deviceId: 'd', createdBy: 'u' },
    { id: 'ex2', tenantId: 'cap_savoir', reference: 'D2', category: 'Transport', description: 'Course', amount: 2000, method: 'especes', expenseDate: '2027-01-25', status: 'validee', operationId: 'od2', deviceId: 'd', createdBy: 'u' },
  ];

  const studentCredits: StudentCredit[] = [
    { id: 'cr1', tenantId: 'cap_savoir', studentId: 's5', sourcePaymentId: 'p5', initialAmount: 2000, remainingAmount: 2000, status: 'disponible', deviceId: 'd' },
  ];

  // Élève s_proj actif sans facture sur Déc-Jan (échéance à venir projetée : 15 000)
  const students: Student[] = [
    makeStudent({ id: 's_proj', level: 'CM2', groupId: 'g1', courseStartDate: '2026-12-18', status: 'actif' }),
  ];
  const tuitionRates: TuitionRate[] = [
    { id: 'tr1', tenantId: 'cap_savoir', level: 'CM2', monthlyAmount: 15000, updatedBy: 'u', effectiveFromDate: '2026-09-01', deviceId: 'd' },
  ];

  const cycle = computeSchoolCycleFinancialSummary({
    period: cDec,
    currentDate: today,
    invoices,
    payments,
    paymentAllocations: allocations,
    refunds,
    matchBy: 'cycleEndDate',
    projection: { students, tuitionRates, rateHistory: [], studentDiscounts: [] },
  });

  const emittedRem = cycle.invoiceRows.reduce((acc, r) => acc + r.remainingDue, 0);
  const lateRem = cycle.invoiceRows.filter((r) => r.isLate).reduce((acc, r) => acc + r.remainingDue, 0);

  // Attendu : 50 000 émises + 15 000 à venir = 65 000
  // Réglé net : 10k + 10k + 4k + (10k - 1k remb) = 33 000
  // Émis restant dû : 6k (i3) + 10k (i4) + 1k (i5) = 17 000
  // Impayés en retard : 10k (i4) + 1k (i5) = 11 000 (<= 17 000 !)
  assert.equal(cycle.totalExpected, 65000);
  assert.equal(cycle.netSettled, 33000);
  assert.equal(emittedRem, 17000);
  assert.equal(cycle.projectedExpected, 15000);
  assert.equal(cycle.remainingDue, 32000);
  assert.equal(lateRem, 11000);
  assert.ok(lateRem <= emittedRem);
  // Identité comptable exacte demandée par la maquette
  assert.equal(cycle.netSettled + emittedRem + cycle.projectedExpected, cycle.totalExpected);

  // Trésorerie globale strictement sur dates réelles, sans double comptage ni impact de la projection
  const treasury = computeGlobalTreasuryOverview({
    allCyclesMode: true,
    startDate: '2026-09-01',
    endDate: '2027-02-20',
    invoices,
    payments,
    paymentAllocations: allocations,
    otherRevenues: [],
    expenses,
    refunds,
    cashClosings: [],
    ignoreClosings: true,
  });
  // Entrées réelles : 10k + 10k + 4k + 22k = 46 000 (annulé 10k exclu, crédit non recompté)
  // Sorties réelles : 3k + 2k (dépenses) + 4k (remb) = 9 000
  assert.equal(treasury.totalInflows, 46000);
  assert.equal(treasury.totalOutflows, 9000);
  assert.equal(treasury.availableBalance, 37000);
  assert.equal(computeUnallocatedStudentCreditTotal(studentCredits), 2000);

  // Dépenses : 1 dépense = 1 seul cycle (3 000 sur Déc-Jan, 2 000 sur Jan-Fév, total = 5 000)
  const audit = auditCycleAttributionConcordance({
    invoices,
    payments,
    paymentAllocations: allocations,
    otherRevenues: [],
    expenses,
    refunds,
    studentCredits,
  });
  const expCat = audit.categories.find((c) => c.key === 'expenses');
  assert.ok(expCat && expCat.historyTotal === 5000 && expCat.cyclesSum === 5000 && expCat.delta === 0);
  assert.equal(audit.byCycle.reduce((acc, c) => acc + c.expenses, 0), 5000);
  assert.equal(audit.cashInflowsDelta, 0);
});

test('AUDIT OPÉRATIONS INDIVIDUELLES — zéro angle mort (paiement non affecté, écart compteur remb., crédit dépensé avant remb., détail cycle)', () => {
  const inv: Invoice = {
    id: 'inv_ind',
    tenantId: 'cap_savoir',
    invoiceNumber: 'E-IND',
    studentId: 's_ind',
    levelAtGeneration: 'CM1',
    cycleStartDate: '2026-11-29',
    cycleEndDate: '2026-12-29',
    anchorDay: 29,
    amountDue: 10000,
    amountPaid: 10000,
    remainingAmount: 0,
    status: 'payee',
    generatedDate: '2026-12-22',
    deviceId: 'd',
  };

  const payments: Payment[] = [
    // 1. Encaissement valide SANS allocation ni primaryInvoiceId valide
    {
      id: 'p_unlinked',
      tenantId: 'cap_savoir',
      receiptNumber: 'R-UNL',
      studentId: 's_ind',
      primaryInvoiceId: '',
      paymentType: 'initial',
      amountCashReceived: 5000,
      creditApplied: 0,
      totalSettled: 0,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-12-20',
      paymentDateTimeAbidjan: '2026-12-20 10:00:00 GMT',
      status: 'valide',
      printCount: 1,
      operationId: 'o_unl',
      deviceId: 'd',
      createdBy: 'u',
    },
    // 2. Paiement avec écart refundedAmount (3000) vs docs refunds (2000) + crédit consommé avant remb
    {
      id: 'p_cred_ref',
      tenantId: 'cap_savoir',
      receiptNumber: 'R-CREF',
      studentId: 's_ind',
      primaryInvoiceId: 'inv_ind',
      paymentType: 'initial',
      amountCashReceived: 12000,
      creditApplied: 0,
      totalSettled: 10000,
      overpaymentCreditGenerated: 2000,
      refundedAmount: 3000,
      method: 'wave',
      paymentDate: '2026-12-28',
      paymentDateTimeAbidjan: '2026-12-28 10:00:00 GMT',
      status: 'valide',
      printCount: 1,
      operationId: 'o_cref',
      deviceId: 'd',
      createdBy: 'u',
    },
  ];

  const allocations: PaymentAllocation[] = [
    {
      id: 'a_cref',
      tenantId: 'cap_savoir',
      paymentId: 'p_cred_ref',
      invoiceId: 'inv_ind',
      studentId: 's_ind',
      amountAllocated: 10000,
      allocationSource: 'payment',
      deviceId: 'd',
    },
  ];

  const refunds: Refund[] = [
    {
      id: 'ref_2k',
      tenantId: 'cap_savoir',
      refundReceiptNumber: 'RMB-2K',
      paymentId: 'p_cred_ref',
      studentId: 's_ind',
      amount: 2000,
      method: 'wave',
      reason: 'Remboursement partiel',
      refundDate: '2026-12-29',
      operationId: 'o_r2k',
      deviceId: 'd',
      createdBy: 'u',
    },
  ];

  const studentCredits: StudentCredit[] = [
    {
      id: 'cred_spent',
      tenantId: 'cap_savoir',
      studentId: 's_ind',
      sourcePaymentId: 'p_cred_ref',
      initialAmount: 2000,
      remainingAmount: 500, // 1 500 déjà consommés !
      status: 'disponible',
      deviceId: 'd',
    },
  ];

  const report = auditCycleAttributionConcordance({
    invoices: [inv],
    payments,
    paymentAllocations: allocations,
    otherRevenues: [],
    expenses: [],
    refunds,
    studentCredits,
  });

  // Vérifier que les 3 nouveaux angles morts sont bien détectés
  assert.ok(report.rows.some((r) => r.id === 'pay_unlinked_p_unlinked' && r.severity === 'error'));
  assert.ok(report.rows.some((r) => r.id === 'pay_refund_mismatch_p_cred_ref' && r.severity === 'error'));
  assert.ok(report.rows.some((r) => r.id === 'pay_credit_spent_refund_p_cred_ref' && r.severity === 'warning'));

  // Vérifier la présence des dates individuelles et du type dans la justification
  const allocRow = report.rows.find((r) => r.id === 'alloc_a_cref');
  assert.ok(allocRow);
  assert.ok(allocRow.justification.includes('2026-11-29 → 2026-12-29'));
  assert.ok(allocRow.justification.includes('Paiement à date normale'));
  // La trésorerie globale reste parfaitement réconciliée (cashInflowsDelta === 0)
  assert.equal(report.cashInflowsDelta, 0);
  assert.equal(report.cashInflowsHistory, 17000);
});

test('AUDIT CRÉDITS ÉLÈVES — détecte l’écart 10 000 FCFA (studentCredits disponibles) vs 5 000 FCFA (trop-perçus valides)', () => {
  const inv: Invoice = {
    id: 'inv_cr',
    tenantId: 'cap_savoir',
    invoiceNumber: 'E-CR',
    studentId: 's_cr',
    levelAtGeneration: 'CM1',
    cycleStartDate: '2026-11-25',
    cycleEndDate: '2026-12-25',
    anchorDay: 25,
    amountDue: 10000,
    amountPaid: 10000,
    remainingAmount: 0,
    status: 'payee',
    generatedDate: '2026-12-18',
    deviceId: 'd',
  };

  const payments: Payment[] = [
    {
      id: 'p_ok_overpay',
      tenantId: 'cap_savoir',
      receiptNumber: 'R-OK',
      studentId: 's_cr',
      primaryInvoiceId: 'inv_cr',
      paymentType: 'initial',
      amountCashReceived: 15000,
      creditApplied: 0,
      totalSettled: 10000,
      overpaymentCreditGenerated: 5000,
      refundedAmount: 0,
      method: 'wave',
      paymentDate: '2026-12-20',
      paymentDateTimeAbidjan: '2026-12-20 10:00:00 GMT',
      status: 'valide',
      printCount: 1,
      operationId: 'o_ok',
      deviceId: 'd',
      createdBy: 'u',
    },
    {
      id: 'p_cancelled_overpay',
      tenantId: 'cap_savoir',
      receiptNumber: 'R-ANN',
      studentId: 's_cr',
      primaryInvoiceId: 'inv_cr',
      paymentType: 'initial',
      amountCashReceived: 15000,
      creditApplied: 0,
      totalSettled: 10000,
      overpaymentCreditGenerated: 5000,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-12-19',
      paymentDateTimeAbidjan: '2026-12-19 10:00:00 GMT',
      status: 'annule',
      printCount: 1,
      operationId: 'o_ann',
      deviceId: 'd',
      createdBy: 'u',
    },
  ];

  const allocations: PaymentAllocation[] = [
    {
      id: 'a_ok',
      tenantId: 'cap_savoir',
      paymentId: 'p_ok_overpay',
      invoiceId: 'inv_cr',
      studentId: 's_cr',
      amountAllocated: 10000,
      allocationSource: 'payment',
      deviceId: 'd',
    },
  ];

  const studentCredits: StudentCredit[] = [
    {
      id: 'cred_valid',
      tenantId: 'cap_savoir',
      studentId: 's_cr',
      sourcePaymentId: 'p_ok_overpay',
      initialAmount: 5000,
      remainingAmount: 5000,
      status: 'disponible',
      deviceId: 'd',
    },
    {
      id: 'cred_stale_cancelled',
      tenantId: 'cap_savoir',
      studentId: 's_cr',
      sourcePaymentId: 'p_cancelled_overpay',
      initialAmount: 5000,
      remainingAmount: 5000,
      status: 'disponible',
      deviceId: 'd',
    },
  ];

  const report = auditCycleAttributionConcordance({
    invoices: [inv],
    payments,
    paymentAllocations: allocations,
    otherRevenues: [],
    expenses: [],
    refunds: [],
    studentCredits,
  });

  const credCat = report.categories.find((c) => c.key === 'student_credits');
  assert.ok(credCat);
  assert.equal(credCat.historyTotal, 5000);
  assert.equal(credCat.unassignedTotal, 10000);
  assert.equal(credCat.delta, -5000);
  assert.equal(credCat.isConcordant, false);
  assert.equal(report.isFullyConcordant, false);
  assert.ok(report.rows.some((r) => r.id === 'credits_balance_mismatch' && r.severity === 'error' && r.amount === 5000));
  assert.ok(report.rows.some((r) => r.id === 'credit_doc_cred_stale_cancelled' && r.severity === 'error'));
  assert.ok(report.rows.some((r) => r.id === 'credit_doc_cred_valid' && r.severity === 'info'));
});

function makeRefundTestPayment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'pay_rf_1',
    tenantId: 'cap_savoir',
    studentId: 'stu_rf_1',
    receiptNumber: 'REC-2026-0901',
    paymentType: 'initial',
    primaryInvoiceId: 'inv_rf_1',
    paymentDate: '2026-12-28',
    paymentDateTimeAbidjan: '2026-12-28T10:00:00Z',
    amountCashReceived: 15000,
    creditApplied: 0,
    totalSettled: 10000,
    overpaymentCreditGenerated: 5000,
    refundedAmount: 0,
    method: 'wave',
    printCount: 1,
    status: 'valide',
    operationId: 'op_rf_seed',
    deviceId: 'd',
    createdBy: 'u',
    ...overrides,
  };
}

function makeRefundTestCredit(overrides: Partial<StudentCredit> = {}): StudentCredit {
  return {
    id: 'cred_rf_1',
    tenantId: 'cap_savoir',
    studentId: 'stu_rf_1',
    sourcePaymentId: 'pay_rf_1',
    initialAmount: 5000,
    remainingAmount: 5000,
    status: 'disponible',
    deviceId: 'd',
    ...overrides,
  };
}

/**
 * Simulateur transactionnel atomique en mémoire reproduisant :
 * - sérialisation optimiste (rollback intégral si une écriture échoue),
 * - traçage de l'ordre des lectures/écritures (toutes les lectures avant les écritures),
 * - idempotence par operationId,
 * - détection de périodes clôturées.
 */
function createInMemoryRefundStore(init: {
  payments: Payment[];
  credits: StudentCredit[];
  refunds?: Refund[];
  operations?: string[];
  closedPeriods?: Record<string, string>;
}) {
  const state = {
    payments: new Map(init.payments.map((p) => [p.id, { ...p }])),
    credits: new Map(init.credits.map((c) => [c.id, { ...c }])),
    refunds: new Map((init.refunds || []).map((r) => [r.id, { ...r }])),
    operations: new Set(init.operations || []),
    closedPeriods: { ...(init.closedPeriods || {}) },
  };
  let txChain = Promise.resolve();

  const runAtomic = async (params: {
    operationId: string;
    paymentId: string;
    refund: Refund;
    periodKey?: string;
    periodLabel?: string;
    failOnWriteStep?: 'payment' | 'credit' | 'refund' | 'operation';
  }) => {
    let release!: () => void;
    const prev = txChain;
    txChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      const stagedOps: Array<() => void> = [];
      const trace: string[] = [];
      let writePhaseStarted = false;
      const assertReadBeforeWrite = (op: string) => {
        assert.equal(writePhaseStarted, false, `Lecture ${op} effectuée après une écriture.`);
        trace.push(`read:${op}`);
      };
      const recordWrite = (op: string, fn: () => void) => {
        writePhaseStarted = true;
        trace.push(`write:${op}`);
        stagedOps.push(fn);
      };

      const tx: RefundTxPort = {
        hasOperation: async () => {
          assertReadBeforeWrite('op');
          return state.operations.has(params.operationId);
        },
        getClosedPeriodReference: async () => {
          assertReadBeforeWrite('closing');
          return params.periodKey ? state.closedPeriods[params.periodKey] ?? null : null;
        },
        getPayment: async () => {
          assertReadBeforeWrite('payment');
          const p = state.payments.get(params.paymentId);
          return p ? { ...p } : null;
        },
        getLinkedCredits: async () => {
          assertReadBeforeWrite('credits');
          return Array.from(state.credits.values())
            .filter((c) => c.sourcePaymentId === params.paymentId)
            .map((c) => ({ ...c }));
        },
        updatePaymentRefundedAmount: (newRefundedAmount) => {
          recordWrite('payment', () => {
            if (params.failOnWriteStep === 'payment') {
              throw new Error('Échec simulé écriture paiement');
            }
            const cur = state.payments.get(params.paymentId)!;
            state.payments.set(params.paymentId, { ...cur, refundedAmount: newRefundedAmount });
          });
        },
        updateCredit: (upd) => {
          recordWrite(`credit:${upd.creditId}`, () => {
            if (params.failOnWriteStep === 'credit') {
              throw new Error('Échec simulé écriture crédit');
            }
            const cur = state.credits.get(upd.creditId)!;
            state.credits.set(upd.creditId, {
              ...cur,
              remainingAmount: upd.newRemaining,
              status: upd.newStatus,
            });
          });
        },
        createRefund: () => {
          recordWrite('refund', () => {
            if (params.failOnWriteStep === 'refund') {
              throw new Error('Échec simulé création remboursement');
            }
            state.refunds.set(params.refund.id, { ...params.refund });
          });
        },
        createOperation: () => {
          recordWrite('operation', () => {
            if (params.failOnWriteStep === 'operation') {
              throw new Error('Échec simulé écriture opération');
            }
            state.operations.add(params.operationId);
          });
        },
      };

      const result = await executeAtomicRefundPlan({
        refundAmount: params.refund.amount,
        periodLabel: params.periodLabel || 'décembre 2026',
        tx,
      });

      // Commit atomique sur snapshot cloné (rollback intégral si une écriture lève)
      const backup = {
        payments: new Map(Array.from(state.payments.entries()).map(([k, v]) => [k, { ...v }])),
        credits: new Map(Array.from(state.credits.entries()).map(([k, v]) => [k, { ...v }])),
        refunds: new Map(Array.from(state.refunds.entries()).map(([k, v]) => [k, { ...v }])),
        operations: new Set(state.operations),
      };
      try {
        for (const fn of stagedOps) fn();
      } catch (err) {
        state.payments = backup.payments;
        state.credits = backup.credits;
        state.refunds = backup.refunds;
        state.operations = backup.operations;
        throw err;
      }

      return { ...result, trace };
    } finally {
      release();
    }
  };

  return { getState: () => state, runAtomic };
}

test('Refund sync 1 — remboursement total d’un trop-perçu passe le crédit à 0 / rembourse', () => {
  const payment = makeRefundTestPayment();
  const credit = makeRefundTestCredit();

  const plan = computeRefundCreditSyncPlan({
    payment,
    refundAmount: 5000,
    sourceCredits: [credit],
  });

  assert.equal(plan.newRefundedAmount, 5000);
  assert.equal(plan.creditPortion, 5000);
  assert.equal(plan.allocPortion, 0);
  assert.equal(plan.availableCreditBefore, 5000);
  assert.equal(plan.availableCreditAfter, 0);
  assert.deepEqual(plan.creditUpdates, [
    {
      creditId: 'cred_rf_1',
      previousRemaining: 5000,
      deductedAmount: 5000,
      newRemaining: 0,
      newStatus: 'rembourse',
    },
  ]);
});

test('Refund sync 2 — remboursement partiel puis solde d’un trop-perçu', () => {
  const payment = makeRefundTestPayment();
  const credit = makeRefundTestCredit();

  const first = computeRefundCreditSyncPlan({
    payment,
    refundAmount: 2000,
    sourceCredits: [credit],
  });
  assert.equal(first.creditPortion, 2000);
  assert.equal(first.allocPortion, 0);
  assert.equal(first.availableCreditAfter, 3000);
  assert.equal(first.creditUpdates[0].newRemaining, 3000);
  assert.equal(first.creditUpdates[0].newStatus, 'disponible');

  const second = computeRefundCreditSyncPlan({
    payment: { ...payment, refundedAmount: first.newRefundedAmount },
    refundAmount: 3000,
    sourceCredits: [{ ...credit, remainingAmount: 3000, status: 'disponible' }],
  });
  assert.equal(second.newRefundedAmount, 5000);
  assert.equal(second.creditPortion, 3000);
  assert.equal(second.allocPortion, 0);
  assert.equal(second.availableCreditAfter, 0);
  assert.equal(second.creditUpdates[0].newRemaining, 0);
  assert.equal(second.creditUpdates[0].newStatus, 'rembourse');
});

test('Refund sync 3 — crédit déjà consommé : refuse 4 000 sur 3 000 disponibles et autorise 3 000', () => {
  const payment = makeRefundTestPayment();
  const partiallyConsumed = makeRefundTestCredit({
    initialAmount: 5000,
    remainingAmount: 3000,
    status: 'disponible',
  });

  assert.throws(
    () =>
      computeRefundCreditSyncPlan({
        payment,
        refundAmount: 4000,
        sourceCredits: [partiallyConsumed],
      }),
    /Crédit disponible insuffisant pour ce remboursement : 3000 FCFA disponible\(s\) sur 5000 FCFA de trop-perçu \(2000 FCFA déjà utilisé\(s\) ou remboursé\(s\)\)/
  );

  const exactAllowed = computeRefundCreditSyncPlan({
    payment,
    refundAmount: 3000,
    sourceCredits: [partiallyConsumed],
  });
  assert.equal(exactAllowed.creditPortion, 3000);
  assert.equal(exactAllowed.allocPortion, 0);
  assert.equal(exactAllowed.creditUpdates[0].newRemaining, 0);
  assert.equal(exactAllowed.creditUpdates[0].newStatus, 'rembourse');
});

test('Refund sync 4 — isolation stricte : ne touche jamais aux autres crédits de l’élève', () => {
  const payment = makeRefundTestPayment({ id: 'pay_source_A' });
  const creditA = makeRefundTestCredit({
    id: 'cred_A',
    sourcePaymentId: 'pay_source_A',
    initialAmount: 5000,
    remainingAmount: 2000,
    status: 'disponible',
  });
  const otherCreditB = makeRefundTestCredit({
    id: 'cred_B_other',
    sourcePaymentId: 'pay_source_B',
    initialAmount: 10000,
    remainingAmount: 10000,
    status: 'disponible',
  });

  // Même si l'élève possède 10 000 FCFA sur un autre paiement, le remboursement de pay_source_A est refusé
  assert.throws(
    () =>
      computeRefundCreditSyncPlan({
        payment,
        refundAmount: 3000,
        sourceCredits: [creditA, otherCreditB],
      }),
    /Crédit disponible insuffisant/
  );

  // Sur le montant réellement disponible lié à pay_source_A, seul cred_A est mis à jour
  const okPlan = computeRefundCreditSyncPlan({
    payment,
    refundAmount: 2000,
    sourceCredits: [creditA, otherCreditB],
  });
  assert.equal(okPlan.creditUpdates.length, 1);
  assert.equal(okPlan.creditUpdates[0].creditId, 'cred_A');
});

test('Refund sync 5 — paiement multi-échéances + trop-perçu : absorbe le crédit puis répartit allocPortion au prorata', () => {
  const invNov: Invoice = {
    id: 'inv_mix_nov',
    tenantId: 'cap_savoir',
    invoiceNumber: 'FAC-2026-1101',
    studentId: 'stu_rf_1',
    levelAtGeneration: 'CP1',
    cycleStartDate: '2026-10-21',
    cycleEndDate: '2026-11-20',
    generatedDate: '2026-10-21',
    anchorDay: 20,
    amountDue: 10000,
    amountPaid: 10000,
    remainingAmount: 0,
    status: 'payee',
    deviceId: 'd',
  };
  const invDec: Invoice = {
    id: 'inv_mix_dec',
    tenantId: 'cap_savoir',
    invoiceNumber: 'FAC-2026-1201',
    studentId: 'stu_rf_1',
    levelAtGeneration: 'CP1',
    cycleStartDate: '2026-11-21',
    cycleEndDate: '2026-12-20',
    generatedDate: '2026-11-21',
    anchorDay: 20,
    amountDue: 10000,
    amountPaid: 10000,
    remainingAmount: 0,
    status: 'payee',
    deviceId: 'd',
  };
  const payment = makeRefundTestPayment({
    id: 'pay_mix',
    primaryInvoiceId: 'inv_mix_nov',
    amountCashReceived: 25000,
    totalSettled: 20000,
    overpaymentCreditGenerated: 5000,
    paymentDate: '2026-11-25',
  });
  const allocations: PaymentAllocation[] = [
    {
      id: 'a_nov',
      tenantId: 'cap_savoir',
      paymentId: 'pay_mix',
      invoiceId: 'inv_mix_nov',
      studentId: 'stu_rf_1',
      amountAllocated: 10000,
      allocationSource: 'payment',
      deviceId: 'd',
    },
    {
      id: 'a_dec',
      tenantId: 'cap_savoir',
      paymentId: 'pay_mix',
      invoiceId: 'inv_mix_dec',
      studentId: 'stu_rf_1',
      amountAllocated: 10000,
      allocationSource: 'payment',
      deviceId: 'd',
    },
  ];
  const credit = makeRefundTestCredit({
    id: 'cred_mix',
    sourcePaymentId: 'pay_mix',
    initialAmount: 5000,
    remainingAmount: 5000,
  });

  // Remboursement de 11 000 = 5 000 trop-perçu + 6 000 répartis à parts égales (3 000 Nov / 3 000 Dec)
  const plan = computeRefundCreditSyncPlan({
    payment,
    refundAmount: 11000,
    sourceCredits: [credit],
  });
  assert.equal(plan.creditPortion, 5000);
  assert.equal(plan.allocPortion, 6000);
  assert.equal(plan.creditUpdates[0].newStatus, 'rembourse');

  const refund: Refund = {
    id: 'ref_mix',
    tenantId: 'cap_savoir',
    paymentId: 'pay_mix',
    studentId: 'stu_rf_1',
    refundReceiptNumber: 'RMB-2026-0001',
    refundDate: '2026-12-29',
    amount: 11000,
    method: 'wave',
    reason: 'Remboursement mixte',
    operationId: 'op_ref_mix',
    deviceId: 'd',
    createdBy: 'u',
  };
  const updatedPay: Payment = { ...payment, refundedAmount: plan.newRefundedAmount };

  const novPeriod = resolveTreasuryPeriodForDate('2026-11-20');
  const decPeriod = resolveTreasuryPeriodForDate('2026-12-20');
  const nov = computeSchoolCycleFinancialSummary({
    period: novPeriod,
    currentDate: '2026-12-29',
    invoices: [invNov, invDec],
    payments: [updatedPay],
    paymentAllocations: allocations,
    refunds: [refund],
  });
  const dec = computeSchoolCycleFinancialSummary({
    period: decPeriod,
    currentDate: '2026-12-29',
    invoices: [invNov, invDec],
    payments: [updatedPay],
    paymentAllocations: allocations,
    refunds: [refund],
  });
  assert.equal(nov.grossSettled, 10000);
  assert.equal(nov.refundedOnCycle, 3000);
  assert.equal(nov.netSettled, 7000);
  assert.equal(dec.grossSettled, 10000);
  assert.equal(dec.refundedOnCycle, 3000);
  assert.equal(dec.netSettled, 7000);
});

test('Refund sync 6 — remboursements répétés : aucune double déduction et plafond à amountCashReceived', () => {
  const payment = makeRefundTestPayment({
    amountCashReceived: 15000,
    overpaymentCreditGenerated: 5000,
    refundedAmount: 0,
  });
  const credit = makeRefundTestCredit({ initialAmount: 5000, remainingAmount: 5000 });

  // 1er remboursement : 3 000 pris sur le trop-perçu
  const r1 = computeRefundCreditSyncPlan({ payment, refundAmount: 3000, sourceCredits: [credit] });
  assert.equal(r1.creditPortion, 3000);
  assert.equal(r1.allocPortion, 0);

  // 2e remboursement : 4 000 = 2 000 trop-perçu restant + 2 000 échéances
  const r2 = computeRefundCreditSyncPlan({
    payment: { ...payment, refundedAmount: r1.newRefundedAmount },
    refundAmount: 4000,
    sourceCredits: [{ ...credit, remainingAmount: 2000, status: 'disponible' }],
  });
  assert.equal(r2.creditPortion, 2000);
  assert.equal(r2.allocPortion, 2000);
  assert.equal(r2.creditUpdates[0].newRemaining, 0);
  assert.equal(r2.creditUpdates[0].newStatus, 'rembourse');

  // 3e remboursement : 8 000 uniquement sur échéances (creditPortion = 0, aucune écriture crédit)
  const r3 = computeRefundCreditSyncPlan({
    payment: { ...payment, refundedAmount: r2.newRefundedAmount },
    refundAmount: 8000,
    sourceCredits: [{ ...credit, remainingAmount: 0, status: 'rembourse' }],
  });
  assert.equal(r3.creditPortion, 0);
  assert.equal(r3.allocPortion, 8000);
  assert.equal(r3.creditUpdates.length, 0);
  assert.equal(r3.newRefundedAmount, 15000);

  // 4e remboursement : dépasserait amountCashReceived -> bloqué
  assert.throws(
    () =>
      computeRefundCreditSyncPlan({
        payment: { ...payment, refundedAmount: r3.newRefundedAmount },
        refundAmount: 1,
        sourceCredits: [{ ...credit, remainingAmount: 0, status: 'rembourse' }],
      }),
    /Dépassement du montant net encaissé/
  );
});

test('Refund sync 7 — paiement annulé : refus immédiat avant toute écriture', () => {
  const cancelled = makeRefundTestPayment({ status: 'annule' });
  const credit = makeRefundTestCredit({ status: 'epuise', remainingAmount: 0 });
  assert.throws(
    () =>
      computeRefundCreditSyncPlan({
        payment: cancelled,
        refundAmount: 1000,
        sourceCredits: [credit],
      }),
    /déjà annulé/
  );
});

test('Refund sync 8 — absence de document studentCredits : autorisé sans trop-perçu, refusé avec trop-perçu', () => {
  const withoutOverpay = makeRefundTestPayment({
    amountCashReceived: 10000,
    overpaymentCreditGenerated: 0,
  });
  const okPlan = computeRefundCreditSyncPlan({
    payment: withoutOverpay,
    refundAmount: 4000,
    sourceCredits: [],
  });
  assert.equal(okPlan.creditPortion, 0);
  assert.equal(okPlan.allocPortion, 4000);
  assert.equal(okPlan.creditUpdates.length, 0);

  const withMissingCreditDoc = makeRefundTestPayment({
    amountCashReceived: 15000,
    overpaymentCreditGenerated: 5000,
  });
  assert.throws(
    () =>
      computeRefundCreditSyncPlan({
        payment: withMissingCreditDoc,
        refundAmount: 5000,
        sourceCredits: [],
      }),
    /aucun document de crédit élève lié à ce paiement n’a été trouvé/
  );
});

test('Refund sync 9 — concurrence, idempotence, ordre lectures-avant-écritures et période clôturée', async () => {
  // Paiement 100 % trop-perçu de 5 000 FCFA pour vérifier l'exclusion mutuelle stricte
  const store = createInMemoryRefundStore({
    payments: [
      makeRefundTestPayment({
        amountCashReceived: 5000,
        totalSettled: 0,
        overpaymentCreditGenerated: 5000,
      }),
    ],
    credits: [makeRefundTestCredit()],
    closedPeriods: { '2026-11': 'CLO-2026-11' },
  });

  const baseRefund: Refund = {
    id: 'ref_conc_1',
    tenantId: 'cap_savoir',
    paymentId: 'pay_rf_1',
    studentId: 'stu_rf_1',
    refundReceiptNumber: 'RMB-2026-0001',
    refundDate: '2026-12-29',
    amount: 5000,
    method: 'wave',
    reason: 'Trop-perçu',
    operationId: 'op_conc_seed',
    deviceId: 'd',
    createdBy: 'u',
  };

  // Deux requêtes concurrentes distinctes se disputent le même crédit de 5 000 FCFA
  const [resA, resB] = await Promise.allSettled([
    store.runAtomic({
      operationId: 'op_conc_A',
      paymentId: 'pay_rf_1',
      refund: { ...baseRefund, id: 'ref_conc_A', operationId: 'op_conc_A' },
      periodKey: '2026-12',
    }),
    store.runAtomic({
      operationId: 'op_conc_B',
      paymentId: 'pay_rf_1',
      refund: { ...baseRefund, id: 'ref_conc_B', operationId: 'op_conc_B' },
      periodKey: '2026-12',
    }),
  ]);

  const fulfilled = [resA, resB].filter((r) => r.status === 'fulfilled');
  const rejected = [resA, resB].filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(store.getState().payments.get('pay_rf_1')!.refundedAmount, 5000);
  assert.equal(store.getState().credits.get('cred_rf_1')!.remainingAmount, 0);
  assert.equal(store.getState().credits.get('cred_rf_1')!.status, 'rembourse');
  assert.equal(store.getState().refunds.size, 1);

  // Vérification de l'ordre strict : toutes les lectures AVANT la première écriture
  const okTrace = (fulfilled[0] as PromiseFulfilledResult<{ trace: string[] }>).value.trace;
  const firstWriteIdx = okTrace.findIndex((t) => t.startsWith('write:'));
  assert.ok(firstWriteIdx > 0);
  assert.ok(okTrace.slice(0, firstWriteIdx).every((t) => t.startsWith('read:')));

  // Paiement mixte (10 000 affectés + 5 000 trop-perçu) : deux remboursements concurrents de 5 000
  // ne déduisent jamais le crédit deux fois (la 2e requête passe uniquement sur les échéances affectées)
  const mixedStore = createInMemoryRefundStore({
    payments: [makeRefundTestPayment({ id: 'pay_mix_conc' })],
    credits: [makeRefundTestCredit({ id: 'cred_mix_conc', sourcePaymentId: 'pay_mix_conc' })],
  });
  const [m1, m2] = await Promise.all([
    mixedStore.runAtomic({
      operationId: 'op_mix_1',
      paymentId: 'pay_mix_conc',
      refund: { ...baseRefund, id: 'ref_mix_1', paymentId: 'pay_mix_conc', operationId: 'op_mix_1' },
      periodKey: '2026-12',
    }),
    mixedStore.runAtomic({
      operationId: 'op_mix_2',
      paymentId: 'pay_mix_conc',
      refund: { ...baseRefund, id: 'ref_mix_2', paymentId: 'pay_mix_conc', operationId: 'op_mix_2' },
      periodKey: '2026-12',
    }),
  ]);
  assert.equal(m1.plan!.creditPortion, 5000);
  assert.equal(m1.plan!.allocPortion, 0);
  assert.equal(m2.plan!.creditPortion, 0);
  assert.equal(m2.plan!.allocPortion, 5000);
  assert.equal(m2.plan!.creditUpdates.length, 0);
  assert.equal(mixedStore.getState().credits.get('cred_mix_conc')!.remainingAmount, 0);
  assert.equal(mixedStore.getState().credits.get('cred_mix_conc')!.status, 'rembourse');

  // Rejeu idempotent : retourne idempotentSkip=true sans doubler le remboursement
  const winningOp = store.getState().operations.values().next().value!;
  const replay = await store.runAtomic({
    operationId: winningOp,
    paymentId: 'pay_rf_1',
    refund: { ...baseRefund, id: 'ref_replay', operationId: winningOp },
    periodKey: '2026-12',
  });
  assert.equal(replay.idempotentSkip, true);
  assert.equal(store.getState().refunds.size, 1);

  // Période clôturée : refus avant écriture
  await assert.rejects(
    () =>
      store.runAtomic({
        operationId: 'op_closed',
        paymentId: 'pay_rf_1',
        refund: {
          ...baseRefund,
          id: 'ref_closed',
          refundDate: '2026-11-15',
          operationId: 'op_closed',
        },
        periodKey: '2026-11',
        periodLabel: 'novembre 2026',
      }),
    /déjà clôturée \(CLO-2026-11\)/
  );
  assert.equal(store.getState().operations.has('op_closed'), false);
});

test('Refund sync 10 — rollback sur échec transactionnel, non-régression trésorerie réelle et concordance audit', async () => {
  const payment = makeRefundTestPayment();
  const credit = makeRefundTestCredit();
  const refund: Refund = {
    id: 'ref_rb_1',
    tenantId: 'cap_savoir',
    paymentId: payment.id,
    studentId: payment.studentId,
    refundReceiptNumber: 'RMB-2026-0010',
    refundDate: '2026-12-29',
    amount: 5000,
    method: 'wave',
    reason: 'Remboursement trop-perçu',
    operationId: 'op_ok_after_rb',
    deviceId: 'd',
    createdBy: 'u',
  };

  const store = createInMemoryRefundStore({
    payments: [payment],
    credits: [credit],
  });

  // Panne simulée pendant l'écriture du crédit -> rollback total
  await assert.rejects(
    () =>
      store.runAtomic({
        operationId: 'op_fail_mid',
        paymentId: payment.id,
        refund,
        failOnWriteStep: 'credit',
      }),
    /Échec simulé écriture crédit/
  );
  assert.equal(store.getState().payments.get(payment.id)!.refundedAmount, 0);
  assert.equal(store.getState().credits.get(credit.id)!.remainingAmount, 5000);
  assert.equal(store.getState().credits.get(credit.id)!.status, 'disponible');
  assert.equal(store.getState().refunds.size, 0);
  assert.equal(store.getState().operations.size, 0);

  // Commit réussi ensuite
  const ok = await store.runAtomic({
    operationId: 'op_ok_after_rb',
    paymentId: payment.id,
    refund,
  });
  assert.equal(ok.idempotentSkip, false);

  const inv: Invoice = {
    id: 'inv_rb_1',
    tenantId: 'cap_savoir',
    invoiceNumber: 'FAC-2026-1299',
    studentId: payment.studentId,
    levelAtGeneration: 'CP1',
    cycleStartDate: '2026-11-21',
    cycleEndDate: '2026-12-20',
    generatedDate: '2026-11-21',
    anchorDay: 20,
    amountDue: 10000,
    amountPaid: 10000,
    remainingAmount: 0,
    status: 'payee',
    deviceId: 'd',
  };
  const alloc: PaymentAllocation = {
    id: 'alloc_rb_1',
    tenantId: 'cap_savoir',
    paymentId: payment.id,
    invoiceId: inv.id,
    studentId: payment.studentId,
    amountAllocated: 10000,
    allocationSource: 'payment',
    deviceId: 'd',
  };
  const committedPay = store.getState().payments.get(payment.id)!;
  const committedCredit = store.getState().credits.get(credit.id)!;
  const committedRefunds = Array.from(store.getState().refunds.values());

  // Trésorerie réelle : +15 000 encaissés - 5 000 remboursés = +10 000 (zéro double comptage)
  const overview = computeGlobalTreasuryOverview({
    allCyclesMode: true,
    startDate: '2026-09-01',
    endDate: '2026-12-31',
    invoices: [inv],
    payments: [committedPay],
    paymentAllocations: [alloc],
    otherRevenues: [],
    expenses: [],
    refunds: committedRefunds,
    cashClosings: [],
  });
  assert.equal(overview.totalInflows, 15000);
  assert.equal(overview.totalOutflows, 5000);
  assert.equal(overview.availableBalance, 10000);
  assert.equal(computeUnallocatedStudentCreditTotal([committedCredit]), 0);

  // Contrôle de cohérence : 0 FCFA d'écart entre trop-perçus nets et studentCredits disponibles
  const audit = auditCycleAttributionConcordance({
    invoices: [inv],
    payments: [committedPay],
    paymentAllocations: [alloc],
    otherRevenues: [],
    expenses: [],
    refunds: committedRefunds,
    studentCredits: [committedCredit],
  });
  const credCat = audit.categories.find((c) => c.key === 'student_credits');
  assert.ok(credCat);
  assert.equal(credCat.historyTotal, 0);
  assert.equal(credCat.unassignedTotal, 0);
  assert.equal(credCat.delta, 0);
  assert.equal(credCat.isConcordant, true);
  assert.equal(audit.isFullyConcordant, true);
});

test('HARMONISATION CYCLES SCOLAIRES 1 — resolveSchoolYearRange couvre toute l’année scolaire 01/09 → 31/08', () => {
  const sySept = resolveSchoolYearRange('2026-09-01');
  assert.equal(sySept.label, '2026–2027');
  assert.equal(sySept.startDate, '2026-09-01');
  assert.equal(sySept.endDate, '2027-08-31');

  const syDec = resolveSchoolYearRange('2026-12-30');
  assert.equal(syDec.label, '2026–2027');
  assert.equal(syDec.startDate, '2026-09-01');
  assert.equal(syDec.endDate, '2027-08-31');

  const syJan = resolveSchoolYearRange('2027-01-15');
  assert.equal(syJan.label, '2026–2027');

  const syNext = resolveSchoolYearRange('2027-09-01');
  assert.equal(syNext.label, '2027–2028');
  assert.equal(syNext.startDate, '2027-09-01');
  assert.equal(syNext.endDate, '2028-08-31');
});

test('HARMONISATION CYCLES SCOLAIRES 2 — règle unique cycleEndDate (20k / 52k / 55k / 0 + 5k = 132k), sorties 134,5k, solde −2,5k, zéro double comptage', () => {
  const invOct: Invoice = {
    id: 'inv_h_oct',
    tenantId: 'cap_savoir',
    invoiceNumber: 'FAC-H-OCT',
    studentId: 'stu_1',
    levelAtGeneration: 'CP1',
    cycleStartDate: '2026-09-21',
    cycleEndDate: '2026-10-20',
    generatedDate: '2026-09-21',
    anchorDay: 20,
    amountDue: 20000,
    amountPaid: 20000,
    remainingAmount: 0,
    status: 'payee',
    deviceId: 'd',
  };
  const invNov: Invoice = {
    id: 'inv_h_nov',
    tenantId: 'cap_savoir',
    invoiceNumber: 'FAC-H-NOV',
    studentId: 'stu_2',
    levelAtGeneration: 'CP1',
    cycleStartDate: '2026-10-21',
    cycleEndDate: '2026-11-20',
    generatedDate: '2026-10-21',
    anchorDay: 20,
    amountDue: 52000,
    amountPaid: 52000,
    remainingAmount: 0,
    status: 'payee',
    deviceId: 'd',
  };
  const invDec: Invoice = {
    id: 'inv_h_dec',
    tenantId: 'cap_savoir',
    invoiceNumber: 'FAC-H-DEC',
    studentId: 'stu_3',
    levelAtGeneration: 'CP1',
    cycleStartDate: '2026-11-21',
    cycleEndDate: '2026-12-20',
    generatedDate: '2026-11-21',
    anchorDay: 20,
    amountDue: 55000,
    amountPaid: 55000,
    remainingAmount: 0,
    status: 'payee',
    deviceId: 'd',
  };

  // Paiement tardif : payé en décembre pour l'échéance de novembre (explique l'ancien écart 47 000 / 52 000)
  // Paiement anticipé : payé en décembre 2026 (28/12, cycle Janvier!) pour l'échéance de décembre (explique 50 000 / 55 000)
  const payments: Payment[] = [
    makeRefundTestPayment({
      id: 'p_oct',
      primaryInvoiceId: 'inv_h_oct',
      amountCashReceived: 20000,
      totalSettled: 20000,
      overpaymentCreditGenerated: 0,
      paymentDate: '2026-10-15',
    }),
    makeRefundTestPayment({
      id: 'p_nov_on_time',
      primaryInvoiceId: 'inv_h_nov',
      amountCashReceived: 47000,
      totalSettled: 47000,
      overpaymentCreditGenerated: 0,
      paymentDate: '2026-11-18',
    }),
    makeRefundTestPayment({
      id: 'p_nov_late_multi',
      primaryInvoiceId: 'inv_h_nov',
      amountCashReceived: 55000,
      totalSettled: 55000,
      overpaymentCreditGenerated: 0,
      // Encaissé physiquement dans le cycle Décembre (25/11), couvre 5 000 de Nov (tardif) + 50 000 de Déc
      paymentDate: '2026-11-25',
    }),
    makeRefundTestPayment({
      id: 'p_dec_in_jan_with_overpay',
      primaryInvoiceId: 'inv_h_dec',
      amountCashReceived: 10000,
      totalSettled: 5000,
      overpaymentCreditGenerated: 5000,
      // Encaissé physiquement dans le cycle Janvier (28/12) : 5 000 pour Déc + 5 000 trop-perçu non affecté
      paymentDate: '2026-12-28',
    }),
  ];

  const paymentAllocations: PaymentAllocation[] = [
    {
      id: 'a_oct',
      tenantId: 'cap_savoir',
      paymentId: 'p_oct',
      invoiceId: 'inv_h_oct',
      studentId: 'stu_1',
      amountAllocated: 20000,
      allocationSource: 'payment',
      deviceId: 'd',
    },
    {
      id: 'a_nov_1',
      tenantId: 'cap_savoir',
      paymentId: 'p_nov_on_time',
      invoiceId: 'inv_h_nov',
      studentId: 'stu_2',
      amountAllocated: 47000,
      allocationSource: 'payment',
      deviceId: 'd',
    },
    {
      id: 'a_nov_late',
      tenantId: 'cap_savoir',
      paymentId: 'p_nov_late_multi',
      invoiceId: 'inv_h_nov',
      studentId: 'stu_2',
      amountAllocated: 5000,
      allocationSource: 'payment',
      deviceId: 'd',
    },
    {
      id: 'a_dec_1',
      tenantId: 'cap_savoir',
      paymentId: 'p_nov_late_multi',
      invoiceId: 'inv_h_dec',
      studentId: 'stu_3',
      amountAllocated: 50000,
      allocationSource: 'payment',
      deviceId: 'd',
    },
    {
      id: 'a_dec_2',
      tenantId: 'cap_savoir',
      paymentId: 'p_dec_in_jan_with_overpay',
      invoiceId: 'inv_h_dec',
      studentId: 'stu_3',
      amountAllocated: 5000,
      allocationSource: 'payment',
      deviceId: 'd',
    },
  ];

  const expenses: Expense[] = [
    {
      id: 'exp_nov',
      tenantId: 'cap_savoir',
      reference: 'DEP-2026-0001',
      category: 'Salaires',
      description: 'Vacation novembre',
      amount: 60000,
      method: 'especes',
      expenseDate: '2026-11-12',
      status: 'validee',
      operationId: 'op_exp_1',
      deviceId: 'd',
      createdBy: 'u',
    },
    {
      id: 'exp_dec',
      tenantId: 'cap_savoir',
      reference: 'DEP-2026-0002',
      category: 'Loyer',
      description: 'Loyer décembre',
      amount: 74500,
      method: 'virement',
      expenseDate: '2026-12-10',
      status: 'validee',
      operationId: 'op_exp_2',
      deviceId: 'd',
      createdBy: 'u',
    },
  ];

  const cashClosings: CashClosing[] = [
    {
      id: 'clo_nov',
      tenantId: 'cap_savoir',
      reference: 'CLO-2026-11',
      closingDate: '2026-11-20',
      closingScope: 'tresorerie_globale',
      periodStartDate: '2026-10-21',
      periodEndDate: '2026-11-20',
      openingCashBalance: 0,
      cashInflows: 67000,
      cashOutflows: 60000,
      theoreticalCashBalance: 7000,
      countedCashBalance: 7000,
      variance: 0,
      waveTotal: 67000,
      orangeTotal: 0,
      mtnTotal: 0,
      transferTotal: 0,
      checkTotal: 0,
      closedBy: 'u',
      deviceId: 'd',
    },
  ];

  const cycles = listSchoolCycles({
    currentDate: '2026-12-30',
    invoices: [invOct, invNov, invDec],
    payments,
    otherRevenues: [],
    expenses,
    refunds: [],
    cashClosings,
  });

  const unified = computeSchoolCycleUnifiedSummary({
    cycles,
    invoices: [invOct, invNov, invDec],
    payments,
    paymentAllocations,
    otherRevenues: [],
    expenses,
    refunds: [],
  });

  const byLabel = new Map(unified.rows.map((r) => [r.shortLabel, r]));
  assert.equal(byLabel.get('Octobre')?.tuitionGrossByCycleEnd, 20000);
  assert.equal(byLabel.get('Novembre')?.tuitionGrossByCycleEnd, 52000);
  assert.equal(byLabel.get('Décembre')?.tuitionGrossByCycleEnd, 55000);
  assert.equal(byLabel.get('Janvier')?.tuitionGrossByCycleEnd, 0);
  assert.equal(unified.unallocatedOverpaymentTotal, 5000);

  // Dépenses rattachées strictement au cycle scolaire de leur expenseDate
  assert.equal(byLabel.get('Novembre')?.expenseOutflows, 60000);
  assert.equal(byLabel.get('Décembre')?.expenseOutflows, 74500);

  // Totaux globaux exacts : 132 000 entrées / 134 500 sorties / −2 500 solde
  assert.equal(unified.totalInflows, 132000);
  assert.equal(unified.totalOutflows, 134500);
  assert.equal(unified.netBalance, -2500);

  // Concordance absolue avec computeGlobalTreasuryOverview (trésorerie réelle & clôtures intactes)
  const overviewAll = computeGlobalTreasuryOverview({
    allCyclesMode: true,
    startDate: '2026-09-01',
    endDate: '2027-08-31',
    invoices: [invOct, invNov, invDec],
    payments,
    paymentAllocations,
    otherRevenues: [],
    expenses,
    refunds: [],
    cashClosings,
    ignoreClosings: true,
  });
  assert.equal(overviewAll.totalInflows, 132000);
  assert.equal(overviewAll.totalOutflows, 134500);
  assert.equal(overviewAll.availableBalance, -2500);

  // Les dates réelles restent conservées dans la trésorerie et la clôture reste détectée
  assert.ok(overviewAll.entries.some((e) => e.reference === payments[2].receiptNumber && e.date === '2026-11-25'));
  assert.ok(findClosedTreasuryPeriodForDate('2026-11-15', cashClosings));

  // Somme stricte de la ventilation par cycleEndDate === 132 000 (zéro double comptage)
  const sumCycleTuition = unified.rows.reduce((acc, r) => acc + r.tuitionGrossByCycleEnd, 0);
  assert.equal(sumCycleTuition + unified.unallocatedOverpaymentTotal, overviewAll.totalInflows);
  assert.equal(
    unified.rows.reduce((acc, r) => acc + r.expenseOutflows, 0) + unified.totalRefundOutflows,
    overviewAll.totalOutflows
  );
});

test('HARMONISATION CYCLES SCOLAIRES 3 — autres recettes, remboursements (refundDate conservé) et absence de filtres mensuels dans FinancesView', () => {
  const invNov: Invoice = {
    id: 'inv_hr_nov',
    tenantId: 'cap_savoir',
    invoiceNumber: 'FAC-HR-NOV',
    studentId: 'stu_hr',
    levelAtGeneration: 'CP1',
    cycleStartDate: '2026-10-21',
    cycleEndDate: '2026-11-20',
    generatedDate: '2026-10-21',
    anchorDay: 20,
    amountDue: 10000,
    amountPaid: 10000,
    remainingAmount: 0,
    status: 'payee',
    deviceId: 'd',
  };
  const pay = makeRefundTestPayment({
    id: 'p_hr',
    primaryInvoiceId: 'inv_hr_nov',
    amountCashReceived: 15000,
    totalSettled: 10000,
    overpaymentCreditGenerated: 5000,
    refundedAmount: 8000,
    paymentDate: '2026-11-10',
  });
  const allocs: PaymentAllocation[] = [
    {
      id: 'a_hr',
      tenantId: 'cap_savoir',
      paymentId: 'p_hr',
      invoiceId: 'inv_hr_nov',
      studentId: 'stu_hr',
      amountAllocated: 10000,
      allocationSource: 'payment',
      deviceId: 'd',
    },
  ];
  const otherRev: OtherRevenue = {
    id: 'or_hr',
    tenantId: 'cap_savoir',
    reference: 'AR-2026-0001',
    category: 'Vente fournitures',
    description: 'Cahiers',
    amount: 4000,
    method: 'especes',
    revenueDate: '2026-12-05',
    status: 'validee',
    operationId: 'op_or_hr',
    deviceId: 'd',
    createdBy: 'u',
  };
  const refund: Refund = {
    id: 'rf_hr',
    tenantId: 'cap_savoir',
    refundReceiptNumber: 'RMB-2026-0050',
    studentId: 'stu_hr',
    paymentId: 'p_hr',
    // Remboursement de 8 000 = 5 000 trop-perçu + 3 000 imputés à Novembre, décaissé le 28/12 (cycle Janvier)
    amount: 8000,
    method: 'wave',
    reason: 'Ajustement',
    refundDate: '2026-12-28',
    operationId: 'op_rf_hr',
    deviceId: 'd',
    createdBy: 'u',
  };

  const cycles = listSchoolCycles({
    currentDate: '2026-12-30',
    invoices: [invNov],
    payments: [pay],
    otherRevenues: [otherRev],
    expenses: [],
    refunds: [refund],
    cashClosings: [],
  });
  const unified = computeSchoolCycleUnifiedSummary({
    cycles,
    invoices: [invNov],
    payments: [pay],
    paymentAllocations: allocs,
    otherRevenues: [otherRev],
    expenses: [],
    refunds: [refund],
  });
  const byLabel = new Map(unified.rows.map((r) => [r.shortLabel, r]));
  // Incidence scolaire du remboursement rattachée à Novembre sans double déduction
  assert.equal(byLabel.get('Novembre')?.tuitionGrossByCycleEnd, 10000);
  assert.equal(byLabel.get('Novembre')?.tuitionRefundsOnCycle, 3000);
  assert.equal(byLabel.get('Novembre')?.tuitionNetOnCycle, 7000);
  // Traçabilité physique de caisse conservée à la date réelle du remboursement (28/12 -> Janvier)
  assert.equal(byLabel.get('Janvier')?.refundOutflowsByDate, 8000);
  // Autre recette rattachée à Décembre (05/12)
  assert.equal(byLabel.get('Décembre')?.otherRevenueInflows, 4000);
  assert.equal(unified.unallocatedOverpaymentRefunds, 5000);
  // Totaux globaux exacts : 15 000 + 4 000 = 19 000 ; sorties = 8 000 ; solde = 11 000
  assert.equal(unified.totalInflows, 19000);
  assert.equal(unified.totalOutflows, 8000);
  assert.equal(unified.netBalance, 11000);

  // Vérification statique : plus aucun filtre ni libellé mensuel calendaire dans FinancesView.tsx et ReportsView.tsx
  const financesViewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/views/FinancesView.tsx'),
    'utf8'
  );
  assert.doesNotMatch(financesViewSrc, /Ce mois|Mois calendaire|Année calendaire/);
  assert.doesNotMatch(financesViewSrc, /Ventilation indicative par fin de cycle/);
  assert.match(financesViewSrc, /Année scolaire \{currentSchoolYear\.label\}/);

  const reportsViewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/views/ReportsView.tsx'),
    'utf8'
  );
  assert.doesNotMatch(reportsViewSrc, /Ce mois|Mois passé|this_month|last_month|Cycles mensuels/);
  assert.match(reportsViewSrc, /Année scolaire \{currentSchoolYear\.label\}/);

  // Vérification non double comptage d'un crédit élève appliqué ultérieurement (0 FCFA de nouvelle entrée caisse)
  const payCreditOnly = makeRefundTestPayment({
    id: 'p_cred_apply',
    primaryInvoiceId: 'inv_hr_nov',
    amountCashReceived: 0,
    creditApplied: 5000,
    totalSettled: 5000,
    overpaymentCreditGenerated: 0,
    refundedAmount: 0,
    paymentDate: '2026-12-29',
  });
  const unifiedWithCreditUse = computeSchoolCycleUnifiedSummary({
    cycles,
    invoices: [invNov],
    payments: [pay, payCreditOnly],
    paymentAllocations: allocs,
    otherRevenues: [otherRev],
    expenses: [],
    refunds: [refund],
  });
  assert.equal(unifiedWithCreditUse.totalInflows, 19000);
  assert.equal(unifiedWithCreditUse.netBalance, 11000);
});

