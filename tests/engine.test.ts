import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { addMonthsWithAnchor, addDaysToIsoDate, diffDaysIso } from '../src/engine/abidjanDate.ts';
import {
  computeMissingCyclesForStudent,
  evaluateInvoiceDelinquency,
  evaluateStudentDebtStanding,
  INITIAL_TUITION_RATES,
} from '../src/engine/billingEngine.ts';
import {
  buildValidatedPaymentPlan,
  computeCashReconciliationSummary,
  computeFinancialReport,
  computeNextSequentialCode,
  computePaymentCancellationPlan,
  getMaxRefundableAmount,
} from '../src/engine/financeEngine.ts';
import {
  computeAttendanceStats,
  INITIAL_GROUPS_SEED,
  resolveScheduleForDate,
} from '../src/engine/groupEngine.ts';
import type {
  AttendanceRecord,
  CourseSession,
  Expense,
  Group,
  GroupScheduleHistory,
  Invoice,
  OtherRevenue,
  Payment,
  RateHistory,
  Refund,
  Student,
  StudentCredit,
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

test('Tarifs initiaux, modification future sans altérer le passé et cycle individuel', () => {
  assert.equal(INITIAL_TUITION_RATES.CP1, 5000);
  assert.equal(INITIAL_TUITION_RATES.CM2, 5000);
  assert.equal(INITIAL_TUITION_RATES['6e'], 10000);
  assert.equal(INITIAL_TUITION_RATES['4e'], 10000);

  const student = makeStudent({ courseStartDate: '2026-01-15', enrollmentDate: '2026-01-02', level: 'CM1' });
  const existingInv = makeInvoice({
    id: 'inv_jan',
    cycleStartDate: '2026-01-15',
    cycleEndDate: '2026-02-15',
    generatedDate: '2026-01-15',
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

  const missing = computeMissingCyclesForStudent(student, [existingInv], rates, history, '2026-02-20');
  assert.equal(missing.length, 1);
  assert.equal(missing[0].cycleStartDate, '2026-02-15');
  assert.equal(missing[0].amountDue, 7000);
  assert.equal(existingInv.amountDue, 5000); // Ancienne échéance inchangée
});

test('Départ élève : arrêt net à la date effective, zéro prorata, conservation historique', () => {
  const student = makeStudent({
    courseStartDate: '2026-01-15',
    effectiveDepartureDate: '2026-02-10',
    status: 'parti',
  });
  const invJan = makeInvoice({
    id: 'inv_jan',
    cycleStartDate: '2026-01-15',
    cycleEndDate: '2026-02-15',
    generatedDate: '2026-01-15',
    anchorDay: 15,
  });

  // À la date du 2026-03-20, aucune échéance ne doit être générée pour février (15 fév > 10 fév) ni mars
  const missing = computeMissingCyclesForStudent(student, [invJan], [], [], '2026-03-20');
  assert.equal(missing.length, 0);
  assert.equal(invJan.amountDue, 5000); // Aucun prorata appliqué sur janvier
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



