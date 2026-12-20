import { formatFCFA } from './abidjanDate';
import {
  computePeriodicTreasurySummary,
  computeTreasuryPeriodDivergence,
  resolveTreasuryPeriodForDate,
} from './financeEngine';
import { countActiveStudentsInGroup, studentOccupiesGroupSeat } from './groupEngine';
import type {
  CashClosing,
  Expense,
  FinancialAdjustment,
  Group,
  GroupSeat,
  Invoice,
  OfflineOperation,
  OtherRevenue,
  Payment,
  PaymentAllocation,
  PaymentPromise,
  Refund,
  Student,
} from '../types/domain';

export type ConsistencySeverity = 'critique' | 'avertissement' | 'info';

export type ConsistencyCategory =
  | 'ventilation_paiement'
  | 'places_groupe'
  | 'references_orphelines'
  | 'echeances'
  | 'ecart_cloture'
  | 'hors_ligne';

export interface ConsistencyAnomaly {
  id: string;
  severity: ConsistencySeverity;
  category: ConsistencyCategory;
  title: string;
  description: string;
  targetTab: 'finances' | 'groupes' | 'eleves' | 'parametres';
  entityId?: string;
}

export interface ConsistencyCheckReport {
  anomalies: ConsistencyAnomaly[];
  criticalCount: number;
  warningCount: number;
  infoCount: number;
}

/**
 * Contrôle de cohérence automatique (100 % lecture seule : aucune auto-correction silencieuse).
 */
export function runConsistencyChecks(params: {
  students: ReadonlyArray<Student>;
  groups: ReadonlyArray<Group>;
  groupSeats: ReadonlyArray<GroupSeat>;
  invoices: ReadonlyArray<Invoice>;
  payments: ReadonlyArray<Payment>;
  paymentAllocations: ReadonlyArray<PaymentAllocation>;
  refunds: ReadonlyArray<Refund>;
  expenses?: ReadonlyArray<Expense>;
  otherRevenues?: ReadonlyArray<OtherRevenue>;
  cashClosings: ReadonlyArray<CashClosing>;
  paymentPromises: ReadonlyArray<PaymentPromise>;
  financialAdjustments: ReadonlyArray<FinancialAdjustment>;
  offlineQueue: ReadonlyArray<OfflineOperation>;
}): ConsistencyCheckReport {
  const {
    students,
    groups,
    groupSeats,
    invoices,
    payments,
    paymentAllocations,
    refunds,
    expenses = [],
    otherRevenues = [],
    cashClosings,
    paymentPromises,
    offlineQueue,
  } = params;

  const anomalies: ConsistencyAnomaly[] = [];
  const studentMap = new Map(students.map((s) => [s.id, s]));
  const invoiceMap = new Map(invoices.map((i) => [i.id, i]));
  const paymentMap = new Map(payments.map((p) => [p.id, p]));
  const groupMap = new Map(groups.map((g) => [g.id, g]));

  // 1. Ventilation des paiements (paymentAllocations vs totalSettled)
  const allocsByPayment = new Map<string, PaymentAllocation[]>();
  for (const alloc of paymentAllocations) {
    const list = allocsByPayment.get(alloc.paymentId);
    if (list) list.push(alloc);
    else allocsByPayment.set(alloc.paymentId, [alloc]);

    if (!paymentMap.has(alloc.paymentId)) {
      anomalies.push({
        id: `orphan_alloc_pay:${alloc.id}`,
        severity: 'critique',
        category: 'references_orphelines',
        title: `Ventilation orpheline (${alloc.id})`,
        description: `Une ligne de ventilation de ${formatFCFA(alloc.amountAllocated)} référence un paiement inexistant (${alloc.paymentId}).`,
        targetTab: 'finances',
        entityId: alloc.paymentId,
      });
    }
    if (!invoiceMap.has(alloc.invoiceId)) {
      anomalies.push({
        id: `orphan_alloc_inv:${alloc.id}`,
        severity: 'critique',
        category: 'references_orphelines',
        title: `Ventilation vers échéance introuvable`,
        description: `Le paiement ${alloc.paymentId} pointe vers une échéance inexistante (${alloc.invoiceId}).`,
        targetTab: 'finances',
        entityId: alloc.paymentId,
      });
    }
  }

  for (const pay of payments) {
    if (pay.status !== 'valide' || pay.pendingServer) continue;
    if (!studentMap.has(pay.studentId)) {
      anomalies.push({
        id: `orphan_pay_stu:${pay.id}`,
        severity: 'critique',
        category: 'references_orphelines',
        title: `Reçu ${pay.receiptNumber} sans dossier élève`,
        description: `Le paiement de ${formatFCFA(pay.amountCashReceived)} référence un élève introuvable (${pay.studentId}).`,
        targetTab: 'finances',
        entityId: pay.id,
      });
    }
    const allocs = allocsByPayment.get(pay.id) || [];
    const sumAllocated = allocs.reduce((acc, a) => acc + a.amountAllocated, 0);
    const accounted = sumAllocated + (pay.overpaymentCreditGenerated || 0);
    if (accounted !== pay.totalSettled) {
      anomalies.push({
        id: `pay_alloc_mismatch:${pay.id}`,
        severity: 'critique',
        category: 'ventilation_paiement',
        title: `Ventilation déséquilibrée sur ${pay.receiptNumber}`,
        description: `Total réglé ${formatFCFA(pay.totalSettled)} vs ventilé (${formatFCFA(sumAllocated)}) + crédit généré (${formatFCFA(pay.overpaymentCreditGenerated || 0)}).`,
        targetTab: 'finances',
        entityId: pay.id,
      });
    }
  }

  // 2. Cohérence des échéances (amountPaid + remainingAmount === amountDue et statut)
  for (const inv of invoices) {
    if (!studentMap.has(inv.studentId)) {
      anomalies.push({
        id: `orphan_inv_stu:${inv.id}`,
        severity: 'avertissement',
        category: 'references_orphelines',
        title: `Échéance ${inv.invoiceNumber} sans élève`,
        description: `L’échéance référence un identifiant élève absent (${inv.studentId}).`,
        targetTab: 'finances',
        entityId: inv.id,
      });
    }
    if (inv.status === 'annulee') continue;
    if (inv.amountPaid + inv.remainingAmount !== inv.amountDue) {
      anomalies.push({
        id: `inv_math:${inv.id}`,
        severity: 'critique',
        category: 'echeances',
        title: `Incohérence de montant sur ${inv.invoiceNumber}`,
        description: `Payé (${formatFCFA(inv.amountPaid)}) + reste (${formatFCFA(inv.remainingAmount)}) ≠ dû (${formatFCFA(inv.amountDue)}).`,
        targetTab: 'finances',
        entityId: inv.id,
      });
    } else if (
      (inv.remainingAmount === 0 && inv.status !== 'payee') ||
      (inv.remainingAmount > 0 && inv.status === 'payee')
    ) {
      anomalies.push({
        id: `inv_status:${inv.id}`,
        severity: 'avertissement',
        category: 'echeances',
        title: `Statut incohérent sur ${inv.invoiceNumber}`,
        description: `Statut "${inv.status}" incohérent avec un reste à payer de ${formatFCFA(inv.remainingAmount)}.`,
        targetTab: 'finances',
        entityId: inv.id,
      });
    }
  }

  // 3. Remboursements et promesses orphelins
  for (const ref of refunds) {
    if (!paymentMap.has(ref.paymentId)) {
      anomalies.push({
        id: `orphan_ref_pay:${ref.id}`,
        severity: 'critique',
        category: 'references_orphelines',
        title: `Remboursement ${ref.refundReceiptNumber} orphelin`,
        description: `Remboursement de ${formatFCFA(ref.amount)} rattaché à un paiement introuvable (${ref.paymentId}).`,
        targetTab: 'finances',
        entityId: ref.id,
      });
    }
  }
  for (const pr of paymentPromises) {
    if (!studentMap.has(pr.studentId)) {
      anomalies.push({
        id: `orphan_prom_stu:${pr.id}`,
        severity: 'info',
        category: 'references_orphelines',
        title: `Promesse rattachée à un élève introuvable`,
        description: `Promesse de ${formatFCFA(pr.promisedAmount)} (${pr.promisedDate}) sans élève correspondant.`,
        targetTab: 'finances',
        entityId: pr.id,
      });
    }
  }

  // 4. Places & effectifs groupes (groupSeats vs students vs activeStudentCount)
  const seatsByStudent = new Map<string, GroupSeat[]>();
  const duplicateSeatClaims = new Map<string, Set<string>>();

  for (const seat of groupSeats) {
    if (!seat.occupied || !seat.studentId) continue;
    const list = seatsByStudent.get(seat.studentId);
    if (list) list.push(seat);
    else seatsByStudent.set(seat.studentId, [seat]);

    const seatKey = `${seat.groupId}#${seat.seatNumber}`;
    const claimSet = duplicateSeatClaims.get(seatKey) || new Set<string>();
    claimSet.add(seat.studentId);
    duplicateSeatClaims.set(seatKey, claimSet);

    const stu = studentMap.get(seat.studentId);
    if (!stu || !studentOccupiesGroupSeat(stu.status) || stu.groupId !== seat.groupId) {
      anomalies.push({
        id: `seat_desync:${seat.id}`,
        severity: 'avertissement',
        category: 'places_groupe',
        title: `Place ${seatKey} désynchronisée`,
        description: stu
          ? `${stu.firstName} ${stu.lastName} (${stu.status}, groupe ${groupMap.get(stu.groupId)?.code || stu.groupId}) occupe encore une place dans ${groupMap.get(seat.groupId)?.code || seat.groupId}.`
          : `Place occupée par un élève inexistant (${seat.studentId}).`,
        targetTab: 'groupes',
        entityId: seat.groupId,
      });
    }
  }

  for (const [seatKey, occupants] of duplicateSeatClaims.entries()) {
    if (occupants.size > 1) {
      anomalies.push({
        id: `seat_dup:${seatKey}`,
        severity: 'critique',
        category: 'places_groupe',
        title: `Place ${seatKey} occupée par plusieurs élèves`,
        description: `${occupants.size} dossiers élèves revendiquent simultanément la même place.`,
        targetTab: 'groupes',
      });
    }
  }

  for (const stu of students) {
    if (!studentOccupiesGroupSeat(stu.status)) continue;
    const occupiedSeats = seatsByStudent.get(stu.id) || [];
    if (occupiedSeats.length > 1) {
      anomalies.push({
        id: `stu_multi_seat:${stu.id}`,
        severity: 'avertissement',
        category: 'places_groupe',
        title: `${stu.firstName} ${stu.lastName} occupe ${occupiedSeats.length} places`,
        description: `Un élève actif ne doit occuper qu'une seule place dans un groupe.`,
        targetTab: 'eleves',
        entityId: stu.id,
      });
    }
  }

  for (const grp of groups) {
    if (grp.isArchived) continue;
    const studentCount = countActiveStudentsInGroup(students, grp.id);
    const occupiedSeatCount = groupSeats.filter((s) => s.groupId === grp.id && s.occupied).length;
    const liveOccupancy = Math.max(studentCount, occupiedSeatCount);
    if (typeof grp.activeStudentCount === 'number' && grp.activeStudentCount !== liveOccupancy) {
      anomalies.push({
        id: `grp_count:${grp.id}`,
        severity: 'avertissement',
        category: 'places_groupe',
        title: `Compteur d’effectif à réconcilier (${grp.code})`,
        description: `Compteur groupe : ${grp.activeStudentCount} · Effectif réel constaté : ${liveOccupancy}.`,
        targetTab: 'groupes',
        entityId: grp.id,
      });
    }
  }

  // 5. Écarts de clôture & divergences post-clôture de trésorerie périodique
  for (const cl of cashClosings) {
    if (cl.variance !== 0) {
      anomalies.push({
        id: `closing_var:${cl.id}`,
        severity: 'info',
        category: 'ecart_cloture',
        title: `Écart sur clôture ${cl.reference}`,
        description: `Écart constaté de ${formatFCFA(cl.variance)}${cl.varianceJustification ? ` (${cl.varianceJustification})` : ''}.`,
        targetTab: 'finances',
        entityId: cl.id,
      });
    }
    if (cl.closingScope === 'tresorerie_globale' && cl.periodStartDate && cl.periodEndDate) {
      const period = resolveTreasuryPeriodForDate(cl.periodStartDate);
      const summary = computePeriodicTreasurySummary({
        period,
        closings: cashClosings,
        payments,
        otherRevenues,
        expenses,
        refunds,
      });
      const div = computeTreasuryPeriodDivergence(summary);
      if (div && div.hasDivergence) {
        anomalies.push({
          id: `closing_div:${cl.id}`,
          severity: 'critique',
          category: 'ecart_cloture',
          title: `Divergence post-clôture sur ${cl.reference}`,
          description: `Clôture figée : +${formatFCFA(div.frozenInflows)} / -${formatFCFA(div.frozenOutflows)} · Mouvements actuels : +${formatFCFA(div.liveInflows)} / -${formatFCFA(div.liveOutflows)} (écart solde théorique : ${formatFCFA(div.theoreticalDelta)}).`,
          targetTab: 'finances',
          entityId: cl.id,
        });
      }
    }
  }

  // 6. Opérations hors ligne en conflit ou en attente
  const conflicts = offlineQueue.filter((q) => q.status === 'conflict');
  if (conflicts.length > 0) {
    anomalies.push({
      id: 'offline_conflicts',
      severity: 'critique',
      category: 'hors_ligne',
      title: `${conflicts.length} opération(s) hors ligne en conflit`,
      description: `Des écritures hors ligne nécessitent une résolution manuelle dans l’outil de synchronisation.`,
      targetTab: 'parametres',
    });
  }
  const pending = offlineQueue.filter((q) => q.status !== 'conflict');
  if (pending.length > 0) {
    anomalies.push({
      id: 'offline_pending',
      severity: 'info',
      category: 'hors_ligne',
      title: `${pending.length} opération(s) en attente de synchronisation`,
      description: `Ces opérations seront confirmées par le serveur dès le retour de la connexion.`,
      targetTab: 'parametres',
    });
  }

  const order: Record<ConsistencySeverity, number> = { critique: 0, avertissement: 1, info: 2 };
  anomalies.sort((a, b) => order[a.severity] - order[b.severity]);

  return {
    anomalies,
    criticalCount: anomalies.filter((a) => a.severity === 'critique').length,
    warningCount: anomalies.filter((a) => a.severity === 'avertissement').length,
    infoCount: anomalies.filter((a) => a.severity === 'info').length,
  };
}
