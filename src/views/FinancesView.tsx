import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Printer,
  RotateCcw,
  AlertTriangle,
  Lock,
  CheckCircle2,
  Clock,
  Receipt,
  X,
  Search,
  Copy,
  BellRing,
  Users,
  MessageSquare,
  MessageCircle,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { diffDaysIso, formatDateFr, formatFCFA, getCurrentAbidjanDate } from '../engine/abidjanDate';
import {
  evaluateInvoiceDelinquency,
  evaluateStudentDebtStanding,
  groupStudentsByFamily,
  isInvoiceApproachingDue,
  normalizePreBillingLeadDays,
} from '../engine/billingEngine';
import {
  computeCashReconciliationSummary,
  getMaxRefundableAmount,
  getSuggestedOpeningCashBalance,
  PAYMENT_METHOD_LABELS,
} from '../engine/financeEngine';
import { buildWhatsAppUrl } from '../lib/whatsapp';
import { ReceiptModal } from '../components/ReceiptModal';
import type {
  Payment,
  PaymentMethod,
  Refund,
  ReminderChannel,
  ReminderKind,
} from '../types/domain';

type FinanceTab = 'encaissements' | 'echeances' | 'depenses' | 'caisse';
type UnpaidFilter = 'tous' | 'a_signaler' | 'en_retard' | 'suspendus';

interface FinancesPreset {
  tab?: FinanceTab;
  unpaidFilter?: UnpaidFilter;
  studentId?: string | null;
  nonce: number;
}

interface FinancesViewProps {
  preset?: FinancesPreset | null;
  onConsumePreset?: () => void;
}

export const FinancesView: React.FC<FinancesViewProps> = ({
  preset,
  onConsumePreset,
}) => {
  const {
    students,
    invoices,
    payments,
    studentCredits,
    refunds,
    expenses,
    otherRevenues,
    cashClosings,
    parentReminders,
    centerSettings,
    recordPayment,
    recordFamilyGroupedPayment,
    recordParentReminder,
    recordRefund,
    recordExpense,
    recordOtherRevenue,
    createFinancialAdjustment,
    createCashClosing,
    runBillingGenerationForAll,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
  const leadDays = normalizePreBillingLeadDays(centerSettings?.preBillingLeadDays);
  const lateDays = centerSettings?.lateDays || 5;
  const suspensionDays = centerSettings?.suspensionDays || 15;

  const [tab, setTab] = useState<FinanceTab>('encaissements');
  const [receiptPayment, setReceiptPayment] = useState<Payment | null>(null);
  const [receiptRefund, setReceiptRefund] = useState<Refund | null>(null);
  const [receiptReprint, setReceiptReprint] = useState(false);

  // Payment form state (individuel vs fratrie)
  const [payMode, setPayMode] = useState<'individuel' | 'fratrie'>('individuel');
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [creditToUse, setCreditToUse] = useState<number>(0);
  const [allocInputs, setAllocInputs] = useState<Record<string, number>>({});
  const [selectedFamilyKey, setSelectedFamilyKey] = useState<string>('');
  const [familyEntriesState, setFamilyEntriesState] = useState<
    Record<string, { included: boolean; cashAmount: number; invoiceIds: string[] }>
  >({});
  const [payMethod, setPayMethod] = useState<PaymentMethod>('especes');
  const [externalRef, setExternalRef] = useState('');
  const [payDate, setPayDate] = useState(today);
  const [payNotes, setPayNotes] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [paySuccess, setPaySuccess] = useState<string | null>(null);
  const [submittingPay, setSubmittingPay] = useState(false);
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<PaymentMethod | 'ALL'>('ALL');
  const [unpaidFilter, setUnpaidFilter] = useState<UnpaidFilter>('tous');
  const [copiedStudentId, setCopiedStudentId] = useState<string | null>(null);
  const [copiedFamilyKey, setCopiedFamilyKey] = useState<string | null>(null);
  const [copiedBatchList, setCopiedBatchList] = useState(false);

  // Inline reminder logging in tab 'echeances'
  const [remFormStudentId, setRemFormStudentId] = useState<string | null>(null);
  const [remChannel, setRemChannel] = useState<ReminderChannel>('whatsapp');
  const [remKind, setRemKind] = useState<ReminderKind>('pre_echeance');
  const [remSummary, setRemSummary] = useState('');
  const [remSaving, setRemSaving] = useState(false);

  // Refund modal
  const [refundTargetPayment, setRefundTargetPayment] = useState<Payment | null>(null);
  const [refundAmount, setRefundAmount] = useState<number>(0);
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('especes');
  const [refundReason, setRefundReason] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);

  // Corrective adjustment modal
  const [adjustTarget, setAdjustTarget] = useState<{
    collection: 'payments' | 'expenses' | 'otherRevenues';
    id: string;
    label: string;
  } | null>(null);
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustError, setAdjustError] = useState<string | null>(null);

  // Expense / Other Revenue form
  const [entryKind, setEntryKind] = useState<'depense' | 'recette'>('depense');
  const [entryCategory, setEntryCategory] = useState('Fournitures');
  const [entryDesc, setEntryDesc] = useState('');
  const [entryAmount, setEntryAmount] = useState<number>(0);
  const [entryMethod, setEntryMethod] = useState<PaymentMethod>('especes');
  const [entryDate, setEntryDate] = useState(today);
  const [entryMsg, setEntryMsg] = useState<string | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [billingSyncMsg, setBillingSyncMsg] = useState<string | null>(null);

  // Cash closing form
  const lastClosingDate = useMemo(() => {
    if (cashClosings.length === 0) return '1970-01-01';
    return [...cashClosings].sort((a, b) => b.closingDate.localeCompare(a.closingDate))[0].closingDate;
  }, [cashClosings]);

  const suggestedOpening = useMemo(() => getSuggestedOpeningCashBalance(cashClosings), [cashClosings]);
  const [closingStartDate, setClosingStartDate] = useState(lastClosingDate === '1970-01-01' ? today : lastClosingDate);
  const [closingEndDate, setClosingEndDate] = useState(today);
  const [openingCash, setOpeningCash] = useState<number>(suggestedOpening);
  const [countedCash, setCountedCash] = useState<number>(0);
  const [varianceJustif, setVarianceJustif] = useState('');
  const [closingError, setClosingError] = useState<string | null>(null);
  const [closingMsg, setClosingMsg] = useState<string | null>(null);

  const studentById = useMemo(
    () => new Map(students.map((s) => [s.id, s])),
    [students]
  );

  const invoicesByStudentId = useMemo(() => {
    const map = new Map<string, typeof invoices>();
    for (const inv of invoices) {
      const list = map.get(inv.studentId);
      if (list) list.push(inv);
      else map.set(inv.studentId, [inv]);
    }
    return map;
  }, [invoices]);

  const studentUnpaidInvoices = useMemo(
    () =>
      (invoicesByStudentId.get(selectedStudentId) || [])
        .filter((i) => i.status !== 'annulee' && i.remainingAmount > 0)
        .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate)),
    [invoicesByStudentId, selectedStudentId]
  );

  const indivPreview = useMemo(() => {
    let allocatedTotal = 0;
    let selectedCount = 0;
    for (const inv of studentUnpaidInvoices) {
      const val = allocInputs[inv.id] || 0;
      if (val > 0) {
        allocatedTotal += val;
        selectedCount += 1;
      }
    }
    const totalEntered = Math.max(0, cashReceived) + Math.max(0, creditToUse);
    const surplusToCredit = Math.max(0, totalEntered - allocatedTotal);
    return { allocatedTotal, selectedCount, totalEntered, surplusToCredit };
  }, [studentUnpaidInvoices, allocInputs, cashReceived, creditToUse]);

  const isCashPayInClosedPeriod =
    payMethod === 'especes' && lastClosingDate !== '1970-01-01' && payDate <= lastClosingDate;

  const isCashEntryInClosedPeriod =
    entryMethod === 'especes' && lastClosingDate !== '1970-01-01' && entryDate <= lastClosingDate;

  const studentAvailableCredit = useMemo(
    () =>
      studentCredits
        .filter((c) => c.studentId === selectedStudentId && c.status === 'disponible' && c.remainingAmount > 0)
        .reduce((acc, c) => acc + c.remainingAmount, 0),
    [studentCredits, selectedStudentId]
  );

  const multiStudentFamilies = useMemo(
    () =>
      groupStudentsByFamily(students.filter((s) => s.status !== 'preinscrit')).filter(
        (f) => f.students.length >= 2
      ),
    [students]
  );

  const selectedFamily = useMemo(
    () => multiStudentFamilies.find((f) => f.familyKey === selectedFamilyKey) || null,
    [multiStudentFamilies, selectedFamilyKey]
  );

  const familyTotalCash = useMemo(() => {
    if (!selectedFamily) return 0;
    return selectedFamily.students.reduce((sum, stu) => {
      const st = familyEntriesState[stu.id];
      if (!st || !st.included) return sum;
      return sum + Math.max(0, st.cashAmount || 0);
    }, 0);
  }, [selectedFamily, familyEntriesState]);

  const handleSelectFamily = (familyKey: string) => {
    setSelectedFamilyKey(familyKey);
    setPayError(null);
    setPaySuccess(null);
    const fam = multiStudentFamilies.find((f) => f.familyKey === familyKey);
    if (!fam) {
      setFamilyEntriesState({});
      return;
    }
    const nextState: Record<string, { included: boolean; cashAmount: number; invoiceIds: string[] }> = {};
    for (const s of fam.students) {
      const invs = (invoicesByStudentId.get(s.id) || [])
        .filter((i) => i.status !== 'annulee' && i.remainingAmount > 0)
        .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate));
      const unpaidTotal = invs.reduce((acc, inv) => acc + inv.remainingAmount, 0);
      nextState[s.id] = {
        included: invs.length > 0,
        cashAmount: unpaidTotal,
        invoiceIds: invs.map((i) => i.id),
      };
    }
    setFamilyEntriesState(nextState);
  };

  const handleSelectStudent = (stuId: string) => {
    setPayMode('individuel');
    setSelectedStudentId(stuId);
    setPayError(null);
    setPaySuccess(null);
    setCreditToUse(0);
    const invs = (invoicesByStudentId.get(stuId) || [])
      .filter((i) => i.status !== 'annulee' && i.remainingAmount > 0)
      .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate));
    const defaults: Record<string, number> = {};
    if (invs.length > 0) {
      defaults[invs[0].id] = invs[0].remainingAmount;
      setCashReceived(invs[0].remainingAmount);
    } else {
      setCashReceived(0);
    }
    setAllocInputs(defaults);
  };

  useEffect(() => {
    if (!preset) return;
    if (preset.tab) {
      setTab(preset.tab);
    }
    if (preset.unpaidFilter) {
      setUnpaidFilter(preset.unpaidFilter);
    }
    if (preset.studentId) {
      setTab('encaissements');
      handleSelectStudent(preset.studentId);
    }
    onConsumePreset?.();
  }, [preset?.nonce]);

  const filteredPayments = useMemo(() => {
    const q = paymentSearch.trim().toLowerCase();
    return [...payments]
      .filter((p) => {
        if (paymentMethodFilter !== 'ALL' && p.method !== paymentMethodFilter) return false;
        if (!q) return true;
        const stu = studentById.get(p.studentId);
        return (
          p.receiptNumber.toLowerCase().includes(q) ||
          (stu
            ? `${stu.firstName} ${stu.lastName} ${stu.matricule}`.toLowerCase().includes(q)
            : false)
        );
      })
      .sort((a, b) => b.paymentDateTimeAbidjan.localeCompare(a.paymentDateTimeAbidjan));
  }, [payments, paymentSearch, paymentMethodFilter, studentById]);

  const buildStudentReminderMessage = (
    student: (typeof students)[number],
    standing: ReturnType<typeof evaluateStudentDebtStanding>
  ) => {
    const allApproaching =
      !standing.isLate &&
      standing.unpaidInvoices.every((inv) => isInvoiceApproachingDue(inv, today));
    const lines = standing.unpaidInvoices
      .map(
        (inv) =>
          `- ${inv.invoiceNumber} (cycle du ${formatDateFr(inv.cycleStartDate)} au ${formatDateFr(inv.cycleEndDate)}, fin le ${formatDateFr(inv.cycleEndDate)}) : ${formatFCFA(inv.remainingAmount)}`
      )
      .join('\n');
    return allApproaching
      ? `Bonjour ${student.guardianName},\nInformation ${centerSettings?.centerName || 'CAP SAVOIR'} pour ${student.firstName} ${student.lastName} (${student.matricule}) :\nL'échéance mensuelle approche de sa fin de cycle :\n${lines}\nTotal à prévoir : ${formatFCFA(standing.totalBalanceDue)}.\nMerci par avance pour votre règlement.`
      : `Bonjour ${student.guardianName},\nRappel de ${centerSettings?.centerName || 'CAP SAVOIR'} pour ${student.firstName} ${student.lastName} (${student.matricule}) :\n${lines}\nTotal restant dû : ${formatFCFA(standing.totalBalanceDue)}.`;
  };

  const handleCopyStudentReminder = async (
    student: (typeof students)[number],
    standing: ReturnType<typeof evaluateStudentDebtStanding>
  ) => {
    const msg = buildStudentReminderMessage(student, standing);
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedStudentId(student.id);
      setTimeout(() => setCopiedStudentId(null), 2500);
    } catch {
      setBillingSyncMsg('Copie dans le presse-papiers bloquée par le navigateur.');
    }
  };

  const toggleInvoiceAllocation = (invId: string, maxRem: number) => {
    setAllocInputs((prev) => {
      const next = { ...prev };
      if (next[invId] && next[invId] > 0) {
        delete next[invId];
      } else {
        next[invId] = maxRem;
      }
      return next;
    });
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayError(null);
    setPaySuccess(null);

    if (payMode === 'fratrie') {
      if (!selectedFamily) {
        setPayError('Sélectionnez une fratrie / famille.');
        return;
      }
      const entries: Array<{
        studentId: string;
        cashReceived: number;
        creditToUse: number;
        allocations: Array<{ invoiceId: string; amount: number }>;
      }> = [];

      for (const stu of selectedFamily.students) {
        const cfg = familyEntriesState[stu.id];
        if (!cfg || !cfg.included || cfg.cashAmount <= 0) continue;

        const stuInvoices = invoices
          .filter(
            (i) =>
              i.studentId === stu.id &&
              i.status !== 'annulee' &&
              i.remainingAmount > 0 &&
              cfg.invoiceIds.includes(i.id)
          )
          .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate));

        let remainingCashToAllocate = cfg.cashAmount;
        const allocations: Array<{ invoiceId: string; amount: number }> = [];
        for (const inv of stuInvoices) {
          if (remainingCashToAllocate <= 0) break;
          const alloc = Math.min(remainingCashToAllocate, inv.remainingAmount);
          if (alloc > 0) {
            allocations.push({ invoiceId: inv.id, amount: alloc });
            remainingCashToAllocate -= alloc;
          }
        }

        entries.push({
          studentId: stu.id,
          cashReceived: cfg.cashAmount,
          creditToUse: 0,
          allocations,
        });
      }

      if (entries.length === 0) {
        setPayError('Cochez au moins un élève de la fratrie avec un montant supérieur à 0 FCFA.');
        return;
      }

      setSubmittingPay(true);
      try {
        const res = await recordFamilyGroupedPayment({
          entries,
          method: payMethod,
          externalRef,
          paymentDate: payDate,
          notes: payNotes,
        });
        const receiptsText = res.payments.map((p) => p.receiptNumber).join(', ');
        setPaySuccess(
          res.queuedOffline
            ? `Reçus provisoires enregistrés hors ligne : ${receiptsText}.`
            : `Encaissement groupé fratrie validé (${res.payments.length} reçu(s) : ${receiptsText}).`
        );
        if (res.payments.length > 0) {
          setReceiptPayment(res.payments[0]);
          setReceiptReprint(false);
        }
        setExternalRef('');
        setPayNotes('');
        handleSelectFamily(selectedFamily.familyKey);
      } catch (err) {
        setPayError(
          err instanceof Error ? err.message : 'Erreur lors de l’encaissement groupé.'
        );
      } finally {
        setSubmittingPay(false);
      }
      return;
    }

    if (!selectedStudentId) {
      setPayError('Sélectionnez un élève.');
      return;
    }
    setSubmittingPay(true);
    try {
      const allocations = Object.entries(allocInputs)
        .filter(([, amount]) => amount > 0)
        .map(([invoiceId, amount]) => ({ invoiceId, amount }));

      const res = await recordPayment({
        studentId: selectedStudentId,
        cashReceived,
        creditToUse,
        allocations,
        method: payMethod,
        externalRef,
        paymentDate: payDate,
        notes: payNotes,
      });

      setPaySuccess(
        res.queuedOffline
          ? `Reçu provisoire ${res.payment.receiptNumber} enregistré hors ligne (en attente serveur).`
          : `Encaissement confirmé : reçu ${res.payment.receiptNumber}.`
      );
      setReceiptPayment(res.payment);
      setReceiptReprint(false);
      setExternalRef('');
      setPayNotes('');
      setAllocInputs({});
      setCashReceived(0);
      setCreditToUse(0);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Erreur lors de l’encaissement.');
    } finally {
      setSubmittingPay(false);
    }
  };

  const handleConfirmRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTargetPayment) return;
    setRefundError(null);
    try {
      const created = await recordRefund({
        paymentId: refundTargetPayment.id,
        amount: refundAmount,
        method: refundMethod,
        reason: refundReason,
        refundDate: today,
      });
      setRefundTargetPayment(null);
      setReceiptPayment(null);
      setReceiptRefund(created);
      setReceiptReprint(false);
    } catch (err) {
      setRefundError(err instanceof Error ? err.message : 'Erreur remboursement.');
    }
  };

  const handleConfirmAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setAdjustError(null);
    try {
      await createFinancialAdjustment({
        targetCollection: adjustTarget.collection,
        targetId: adjustTarget.id,
        reason: adjustReason,
      });
      setAdjustTarget(null);
      setAdjustReason('');
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : 'Erreur lors de l’écriture corrective.');
    }
  };

  const handleSubmitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setEntryMsg(null);
    setEntryError(null);
    try {
      if (entryKind === 'depense') {
        const res = await recordExpense({
          category: entryCategory,
          description: entryDesc,
          amount: entryAmount,
          method: entryMethod,
          expenseDate: entryDate,
        });
        setEntryMsg(
          res.queuedOffline
            ? `Dépense ${res.expense.reference} enregistrée hors ligne (en attente serveur).`
            : `Dépense ${res.expense.reference} validée.`
        );
      } else {
        const res = await recordOtherRevenue({
          category: entryCategory,
          description: entryDesc,
          amount: entryAmount,
          method: entryMethod,
          revenueDate: entryDate,
        });
        setEntryMsg(
          res.queuedOffline
            ? `Autre recette ${res.revenue.reference} enregistrée hors ligne (en attente serveur).`
            : `Autre recette ${res.revenue.reference} validée.`
        );
      }
      setEntryDesc('');
      setEntryAmount(0);
    } catch (err) {
      setEntryError(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.');
    }
  };

  const cashSummary = useMemo(
    () =>
      computeCashReconciliationSummary({
        openingCashBalance: openingCash,
        payments,
        refunds,
        expenses,
        otherRevenues,
        dateStart: closingStartDate,
        dateEnd: closingEndDate,
      }),
    [openingCash, payments, refunds, expenses, otherRevenues, closingStartDate, closingEndDate]
  );

  const handleConfirmCashClosing = async (e: React.FormEvent) => {
    e.preventDefault();
    setClosingError(null);
    setClosingMsg(null);
    try {
      const created = await createCashClosing({
        closingDate: closingEndDate,
        openingCashBalance: cashSummary.openingCashBalance,
        cashInflows: cashSummary.cashInflows,
        cashOutflows: cashSummary.cashOutflows,
        theoreticalCashBalance: cashSummary.theoreticalCashBalance,
        countedCashBalance: countedCash,
        varianceJustification: varianceJustif,
        waveTotal: cashSummary.waveTotal,
        orangeTotal: cashSummary.orangeTotal,
        mtnTotal: cashSummary.mtnTotal,
        transferTotal: cashSummary.transferTotal,
        checkTotal: cashSummary.checkTotal,
      });
      setClosingMsg(`Clôture ${created.reference} enregistrée définitivement.`);
      setVarianceJustif('');
    } catch (err) {
      setClosingError(err instanceof Error ? err.message : 'Erreur de clôture.');
    }
  };

  const allUnpaidStudents = useMemo(() => {
    return students
      .map((s) => {
        const standing = evaluateStudentDebtStanding(
          invoicesByStudentId.get(s.id) || [],
          today,
          lateDays,
          suspensionDays
        );
        const approachingInvoices = standing.unpaidInvoices.filter((inv) =>
          isInvoiceApproachingDue(inv, today)
        );
        return {
          student: s,
          standing,
          approachingInvoices,
        };
      })
      .filter((x) => x.standing.totalBalanceDue > 0)
      .sort((a, b) => b.standing.totalBalanceDue - a.standing.totalBalanceDue);
  }, [students, invoicesByStudentId, today, lateDays, suspensionDays]);

  const approachingStudents = useMemo(
    () => allUnpaidStudents.filter((x) => x.approachingInvoices.length > 0),
    [allUnpaidStudents]
  );

  const filteredUnpaidStudents = useMemo(() => {
    if (unpaidFilter === 'a_signaler') {
      return approachingStudents;
    }
    if (unpaidFilter === 'en_retard') {
      return allUnpaidStudents.filter((x) => x.standing.isLate && !x.standing.shouldBeSuspended);
    }
    if (unpaidFilter === 'suspendus') {
      return allUnpaidStudents.filter((x) => x.standing.shouldBeSuspended);
    }
    return allUnpaidStudents;
  }, [allUnpaidStudents, approachingStudents, unpaidFilter]);

  const latestReminderByStudentId = useMemo(() => {
    const map = new Map<string, (typeof parentReminders)[number]>();
    const sorted = [...parentReminders].sort((a, b) =>
      b.reminderDateTimeAbidjan.localeCompare(a.reminderDateTimeAbidjan)
    );
    for (const r of sorted) {
      if (!map.has(r.studentId)) {
        map.set(r.studentId, r);
      }
    }
    return map;
  }, [parentReminders]);

  const familiesWithDebt = useMemo(() => {
    const standingMap = new Map(allUnpaidStudents.map((x) => [x.student.id, x.standing]));
    return multiStudentFamilies
      .map((fam) => {
        const members = fam.students
          .map((s) => ({ student: s, standing: standingMap.get(s.id) }))
          .filter(
            (m): m is { student: (typeof fam.students)[number]; standing: NonNullable<typeof m.standing> } =>
              Boolean(m.standing && m.standing.totalBalanceDue > 0)
          );
        const totalDue = members.reduce((acc, m) => acc + m.standing.totalBalanceDue, 0);
        return { family: fam, members, totalDue };
      })
      .filter((x) => x.members.length >= 2 && x.totalDue > 0);
  }, [multiStudentFamilies, allUnpaidStudents]);

  const handleCopyBatchApproaching = async () => {
    if (approachingStudents.length === 0) return;
    const lines = approachingStudents.map(({ student, approachingInvoices }) => {
      const inv = approachingInvoices[0];
      return `- ${student.firstName} ${student.lastName} (${student.matricule}) · Tuteur : ${student.guardianName} (${student.guardianPhone}) · Fin cycle le ${formatDateFr(inv.cycleEndDate)} : ${formatFCFA(inv.remainingAmount)}`;
    });
    const text = `Parents à signaler — Échéances J-${leadDays} (${formatDateFr(today)}) :\n${lines.join('\n')}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBatchList(true);
      setTimeout(() => setCopiedBatchList(false), 2500);
    } catch {
      setBillingSyncMsg('Copie dans le presse-papiers bloquée par le navigateur.');
    }
  };

  const buildFamilyDebtMessage = (item: (typeof familiesWithDebt)[number]) => {
    const lines: string[] = [];
    for (const m of item.members) {
      lines.push(
        `• ${m.student.firstName} ${m.student.lastName} (${m.student.level}) : ${formatFCFA(m.standing.totalBalanceDue)}`
      );
      for (const inv of m.standing.unpaidInvoices) {
        lines.push(
          `   - ${inv.invoiceNumber} (${formatDateFr(inv.cycleStartDate)} → ${formatDateFr(inv.cycleEndDate)}) : ${formatFCFA(inv.remainingAmount)}`
        );
      }
    }
    return `Bonjour ${item.family.guardianName || 'cher parent'},\nRécapitulatif fratrie ${centerSettings?.centerName || 'CAP SAVOIR'} :\n${lines.join('\n')}\nTotal foyer à régler : ${formatFCFA(item.totalDue)}.\nMerci par avance.`;
  };

  const handleCopyFamilyDebtNotice = async (item: (typeof familiesWithDebt)[number]) => {
    const text = buildFamilyDebtMessage(item);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFamilyKey(item.family.familyKey);
      setTimeout(() => setCopiedFamilyKey(null), 2500);
    } catch {
      setBillingSyncMsg('Copie dans le presse-papiers bloquée par le navigateur.');
    }
  };

  const handleSaveInlineReminder = async (
    student: (typeof students)[number],
    standing: ReturnType<typeof evaluateStudentDebtStanding>
  ) => {
    if (!remSummary.trim()) return;
    setRemSaving(true);
    try {
      await recordParentReminder({
        studentId: student.id,
        invoiceIds: standing.unpaidInvoices.map((i) => i.id),
        channel: remChannel,
        kind: remKind,
        summary: remSummary,
      });
      setRemFormStudentId(null);
      setRemSummary('');
      setBillingSyncMsg(`Relance enregistrée pour ${student.firstName} ${student.lastName}.`);
    } catch (err) {
      setBillingSyncMsg(err instanceof Error ? err.message : 'Erreur d’enregistrement de la relance.');
    } finally {
      setRemSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B254E]">Finances & Trésorerie</h1>
          <p className="text-xs text-slate-500">
            Affectation choisie par échéance, versements complémentaires rattachés à l’échéance d’origine et clôture de caisse stricte.
          </p>
        </div>
        <button
          type="button"
          onClick={async () => {
            setBillingSyncMsg(null);
            try {
              const count = await runBillingGenerationForAll();
              setBillingSyncMsg(
                count > 0
                  ? `${count} nouvelle(s) échéance(s) générée(s).`
                  : 'Toutes les échéances à date sont déjà à jour.'
              );
            } catch (err) {
              setBillingSyncMsg(err instanceof Error ? err.message : 'Erreur d’actualisation des échéances.');
            }
          }}
          className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#0B254E] hover:bg-slate-50 cursor-pointer"
        >
          Actualiser les échéances à date
        </button>
      </div>

      {billingSyncMsg && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-800 flex items-center justify-between">
          <span>{billingSyncMsg}</span>
          <button type="button" onClick={() => setBillingSyncMsg(null)} className="text-slate-400 hover:text-slate-700 font-semibold">
            Fermer
          </button>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['encaissements', 'Encaissements & Reçus'],
            ['echeances', `Échéances & Impayés (${allUnpaidStudents.length})`],
            ['depenses', 'Dépenses & Autres recettes'],
            ['caisse', 'Rapprochement & Clôture caisse'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold border transition cursor-pointer ${
              tab === id
                ? 'bg-[#0B254E] text-white border-[#0B254E]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: Encaissements & Reçus */}
      {tab === 'encaissements' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSubmitPayment}
            className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#0B254E]">Enregistrer un encaissement</h2>
              {multiStudentFamilies.length > 0 && (
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setPayMode('individuel');
                      setPayError(null);
                      setPaySuccess(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition ${
                      payMode === 'individuel'
                        ? 'bg-[#0B254E] text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Individuel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPayMode('fratrie');
                      setPayError(null);
                      setPaySuccess(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer transition ${
                      payMode === 'fratrie'
                        ? 'bg-[#0B254E] text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" /> Fratrie ({multiStudentFamilies.length})
                  </button>
                </div>
              )}
            </div>

            {payMode === 'fratrie' ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Famille / Fratrie *
                  </label>
                  <select
                    required
                    value={selectedFamilyKey}
                    onChange={(e) => handleSelectFamily(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  >
                    <option value="">Sélectionner une famille...</option>
                    {multiStudentFamilies.map((f) => (
                      <option key={f.familyKey} value={f.familyKey}>
                        {f.guardianName || f.label} · {f.students.length} enfants ({f.familyCode ? `Code ${f.familyCode}` : f.guardianPhone})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedFamily && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">
                        Ventilation par enfant ({selectedFamily.students.length})
                      </span>
                      <span className="font-bold text-[#0B254E] tabular-nums">
                        Total fratrie : {formatFCFA(familyTotalCash)}
                      </span>
                    </div>
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {selectedFamily.students.map((stu) => {
                        const stuInvs = (invoicesByStudentId.get(stu.id) || [])
                          .filter((i) => i.status !== 'annulee' && i.remainingAmount > 0)
                          .sort((a, b) => a.cycleStartDate.localeCompare(b.cycleStartDate));
                        const stuDue = stuInvs.reduce((acc, i) => acc + i.remainingAmount, 0);
                        const cfg = familyEntriesState[stu.id] || {
                          included: false,
                          cashAmount: 0,
                          invoiceIds: [],
                        };
                        return (
                          <div
                            key={stu.id}
                            className={`rounded-xl border p-3 text-xs space-y-2 ${
                              cfg.included ? 'border-[#0B254E] bg-slate-50' : 'border-slate-200 bg-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-2 font-semibold text-slate-900 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={cfg.included}
                                  onChange={(e) =>
                                    setFamilyEntriesState((prev) => ({
                                      ...prev,
                                      [stu.id]: {
                                        ...cfg,
                                        included: e.target.checked,
                                        cashAmount: e.target.checked
                                          ? cfg.cashAmount || stuDue
                                          : cfg.cashAmount,
                                      },
                                    }))
                                  }
                                  className="w-4 h-4 accent-[#0B254E]"
                                />
                                <span>
                                  {stu.firstName} {stu.lastName} ({stu.level})
                                </span>
                              </label>
                              <span className="tabular-nums font-semibold text-slate-600">
                                Dû : {formatFCFA(stuDue)}
                              </span>
                            </div>
                            {cfg.included && (
                              <div className="flex items-center justify-between gap-2 pl-6">
                                <span className="text-[11px] text-slate-500">
                                  {stuInvs.length > 0
                                    ? `${stuInvs.length} échéance(s) ouverte(s)`
                                    : 'Avance (crédit élève)'}
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  value={cfg.cashAmount}
                                  onChange={(e) =>
                                    setFamilyEntriesState((prev) => ({
                                      ...prev,
                                      [stu.id]: {
                                        ...cfg,
                                        cashAmount: Math.max(0, Number(e.target.value)),
                                      },
                                    }))
                                  }
                                  className="w-32 min-h-[34px] rounded-lg border border-slate-300 px-2 text-right font-bold tabular-nums bg-white"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Élève *</label>
                  <select
                    required
                    value={selectedStudentId}
                    onChange={(e) => handleSelectStudent(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                  >
                    <option value="">Sélectionner un élève...</option>
                    {students
                      .filter((s) => s.status !== 'preinscrit')
                      .sort((a, b) => a.lastName.localeCompare(b.lastName))
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.lastName.toUpperCase()} {s.firstName} ({s.matricule} · {s.level})
                        </option>
                      ))}
                  </select>
                </div>

                {selectedStudentId && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">
                        Choisissez les échéances à régler ({studentUnpaidInvoices.length})
                      </span>
                      {studentAvailableCredit > 0 && (
                        <span className="font-semibold text-emerald-700">
                          Crédit disponible : {formatFCFA(studentAvailableCredit)}
                        </span>
                      )}
                    </div>

                    {studentUnpaidInvoices.length === 0 ? (
                      <p className="text-xs text-slate-500 bg-slate-50 rounded-xl p-3 border border-slate-200">
                        Aucune échéance impayée. Tout versement générera un crédit élève disponible pour ses prochains cycles.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-60 overflow-y-auto">
                        {studentUnpaidInvoices.map((inv) => {
                          const delinq = evaluateInvoiceDelinquency(inv, today, lateDays, suspensionDays);
                          const approaching = isInvoiceApproachingDue(inv, today);
                          const allocated = allocInputs[inv.id] || 0;
                          const checked = allocated > 0;
                          return (
                            <div
                              key={inv.id}
                              className={`rounded-xl border p-3 text-xs space-y-2 ${
                                checked ? 'border-[#0B254E] bg-slate-50' : 'border-slate-200 bg-white'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <label className="flex items-center gap-2 font-semibold text-slate-900 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleInvoiceAllocation(inv.id, inv.remainingAmount)}
                                    className="w-4 h-4 accent-[#0B254E]"
                                  />
                                  <span>
                                    {inv.invoiceNumber} · Créée {formatDateFr(inv.generatedDate)} ({formatDateFr(inv.cycleStartDate)} → {formatDateFr(inv.cycleEndDate)})
                                    {inv.amountPaid > 0 ? ' (complément)' : ''}
                                  </span>
                                </label>
                                <span className="tabular-nums font-bold text-[#F26B0A]">
                                  Reste : {formatFCFA(inv.remainingAmount)}
                                </span>
                              </div>

                              <div className="flex items-center justify-between gap-3 pl-6">
                                <span className={approaching ? 'font-semibold text-amber-900' : 'text-slate-500'}>
                                  {delinq.isSuspensionTrigger
                                    ? `Suspension J+${delinq.daysSinceGeneration}`
                                    : delinq.isLate
                                      ? `En retard (fin cycle dépassée)`
                                      : approaching
                                        ? `Signal J-${leadDays} · Fin cycle le ${formatDateFr(inv.cycleEndDate)}`
                                        : `Dans le délai`}
                                </span>
                                {checked && (
                                  <input
                                    type="number"
                                    min={1}
                                    max={inv.remainingAmount}
                                    value={allocated}
                                    onChange={(e) =>
                                      setAllocInputs((prev) => ({
                                        ...prev,
                                        [inv.id]: Math.min(inv.remainingAmount, Math.max(0, Number(e.target.value))),
                                      }))
                                    }
                                    className="w-32 min-h-[34px] rounded-lg border border-slate-300 px-2 text-right font-semibold tabular-nums"
                                  />
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {payMode === 'individuel' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Montant réellement encaissé (FCFA) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={cashReceived}
                    onChange={(e) => setCashReceived(Math.max(0, Number(e.target.value)))}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-bold tabular-nums"
                  />
                </div>
              )}
              {payMode === 'individuel' && studentAvailableCredit > 0 && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Crédit élève appliqué (max {formatFCFA(studentAvailableCredit)})
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={studentAvailableCredit}
                    value={creditToUse}
                    onChange={(e) =>
                      setCreditToUse(Math.min(studentAvailableCredit, Math.max(0, Number(e.target.value))))
                    }
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mode de paiement *</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Date de paiement</label>
                <input
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Référence externe (Wave / OM / Chèque)
                </label>
                <input
                  value={externalRef}
                  onChange={(e) => setExternalRef(e.target.value)}
                  placeholder="Optionnel"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Notes</label>
                <input
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>

            {payMode === 'individuel' && selectedStudentId && indivPreview.totalEntered > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between text-slate-700">
                  <span>Ventilation sur {indivPreview.selectedCount} échéance(s)</span>
                  <strong className="tabular-nums text-[#0B254E]">{formatFCFA(indivPreview.allocatedTotal)}</strong>
                </div>
                {indivPreview.surplusToCredit > 0 && (
                  <div className="flex items-center justify-between text-emerald-700">
                    <span>Trop-perçu / avance crédit élève</span>
                    <strong className="tabular-nums">+{formatFCFA(indivPreview.surplusToCredit)}</strong>
                  </div>
                )}
              </div>
            )}

            {payMode === 'individuel' &&
              studentUnpaidInvoices.length > 0 &&
              indivPreview.totalEntered > 0 &&
              indivPreview.allocatedTotal === 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <strong>Attention :</strong> aucune échéance ouverte n’est cochée. La totalité du versement ({formatFCFA(indivPreview.totalEntered)}) sera enregistrée en crédit élève sans solder les factures ci-dessus.
                </div>
              )}

            {isCashPayInClosedPeriod && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <strong>Période clôturée :</strong> la date choisie ({formatDateFr(payDate)}) est antérieure ou égale à la dernière clôture de caisse ({formatDateFr(lastClosingDate)}). Pour un encaissement espèces du jour, vérifiez la date sélectionnée.
              </div>
            )}

            {payError && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
                {payError}
              </div>
            )}
            {paySuccess && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-900">
                {paySuccess}
              </div>
            )}

            <button
              type="submit"
              disabled={submittingPay}
              className="w-full min-h-[46px] rounded-xl bg-[#F26B0A] text-white text-sm font-semibold hover:bg-[#F26B0A]/90 disabled:opacity-60 cursor-pointer"
            >
              {submittingPay ? 'Validation...' : 'Valider l’encaissement et générer le reçu'}
            </button>
          </form>

          {/* Payment History */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-bold text-[#0B254E]">
                Journal des encaissements ({filteredPayments.length}
                {filteredPayments.length !== payments.length ? ` / ${payments.length}` : ''})
              </h2>
            </div>

            {payments.length > 0 && (
              <div className="flex flex-col sm:flex-row gap-2 mb-3">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={paymentSearch}
                    onChange={(e) => setPaymentSearch(e.target.value)}
                    placeholder="Reçu, nom élève ou matricule..."
                    className="w-full min-h-[36px] pl-8 pr-2.5 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
                <select
                  value={paymentMethodFilter}
                  onChange={(e) => setPaymentMethodFilter(e.target.value as PaymentMethod | 'ALL')}
                  className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium"
                >
                  <option value="ALL">Tous modes</option>
                  {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {filteredPayments.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                {payments.length === 0
                  ? 'Aucun paiement enregistré pour l’instant.'
                  : 'Aucun encaissement ne correspond à la recherche.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
                {filteredPayments.map((p) => {
                    const stu = studentById.get(p.studentId);
                    const maxRef = getMaxRefundableAmount(p, refunds);
                    return (
                      <div key={p.id} className="py-3.5 space-y-2 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-bold text-[#0B254E]">
                                {p.receiptNumber}
                              </span>
                              <span className="text-slate-600">
                                {p.paymentType === 'complementaire' ? 'Complément' : 'Initial'}
                              </span>
                              {p.pendingServer && (
                                <span className="inline-flex items-center gap-1 text-amber-800 bg-amber-50 px-2 py-0.5 rounded">
                                  <Clock className="w-3 h-3" /> En attente serveur
                                </span>
                              )}
                              {p.status === 'annule' && (
                                <span className="text-red-700 bg-red-50 px-2 py-0.5 rounded font-semibold">
                                  Annulé (écriture corrective)
                                </span>
                              )}
                            </div>
                            <p className="text-slate-900 font-semibold mt-0.5">
                              {stu ? `${stu.firstName} ${stu.lastName} (${stu.matricule})` : p.studentId}
                            </p>
                            <p className="text-slate-500">
                              {formatDateFr(p.paymentDate)} · {PAYMENT_METHOD_LABELS[p.method]}
                              {p.refundedAmount > 0 ? ` · Remboursé : ${formatFCFA(p.refundedAmount)}` : ''}
                            </p>
                          </div>
                          <span className="text-sm font-bold text-emerald-700 tabular-nums shrink-0">
                            {formatFCFA(p.amountCashReceived)}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setReceiptRefund(null);
                              setReceiptPayment(p);
                              setReceiptReprint(true);
                            }}
                            className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" /> Réimprimer (Duplicata)
                          </button>

                          {p.status === 'valide' && !p.pendingServer && maxRef > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setRefundTargetPayment(p);
                                setRefundAmount(maxRef);
                                setRefundMethod(p.method);
                                setRefundReason('');
                                setRefundError(null);
                              }}
                              className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-amber-900 hover:bg-amber-100 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Rembourser
                            </button>
                          )}

                          {p.status === 'valide' && !p.pendingServer && (
                            <button
                              type="button"
                              onClick={() =>
                                setAdjustTarget({
                                  collection: 'payments',
                                  id: p.id,
                                  label: `Annulation du reçu ${p.receiptNumber}`,
                                })
                              }
                              className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 text-red-800 hover:bg-red-100 cursor-pointer"
                            >
                              <AlertTriangle className="w-3.5 h-3.5" /> Écriture corrective
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Échéances, Retards & Suspensions */}
      {tab === 'echeances' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#0B254E]">
                Suivi des échéances (J-{leadDays}), retards (J+{lateDays}) et suspensions (J+{suspensionDays})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Chaque échéance est créée {leadDays} jour(s) avant la fin du cycle pour signaler aux parents ; bascule à 00h00 Africa/Abidjan.
              </p>
            </div>
            {approachingStudents.length > 0 && (
              <button
                type="button"
                onClick={handleCopyBatchApproaching}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-950 hover:bg-amber-100 self-start sm:self-auto cursor-pointer shrink-0 whitespace-nowrap"
              >
                <BellRing className="w-3.5 h-3.5 text-[#F26B0A]" />
                {copiedBatchList
                  ? 'Liste à signaler copiée !'
                  : `Copier la liste à signaler (${approachingStudents.length})`}
              </button>
            )}
          </div>

          {familiesWithDebt.length > 0 && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#0B254E]">
                <Users className="w-4 h-4 text-[#0B254E]" />
                Fratries / familles avec solde dû ({familiesWithDebt.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {familiesWithDebt.map((item) => {
                  const famWaHref = buildWhatsAppUrl(item.family.guardianPhone, buildFamilyDebtMessage(item));
                  return (
                  <div
                    key={item.family.familyKey}
                    className="rounded-lg border border-blue-200 bg-white px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        {item.family.guardianName || item.family.label} · {item.members.length} enfants
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {item.members.map((m) => m.student.firstName).join(', ')}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <span className="font-bold text-[#F26B0A] tabular-nums mr-1">
                        {formatFCFA(item.totalDue)}
                      </span>
                      {famWaHref && (
                        <a
                          href={famWaHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[34px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-emerald-300 bg-emerald-50 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                        >
                          <MessageCircle className="w-3 h-3" />
                          WhatsApp
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyFamilyDebtNotice(item)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {copiedFamilyKey === item.family.familyKey ? 'Copié !' : 'Copier'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPayMode('fratrie');
                          handleSelectFamily(item.family.familyKey);
                          setTab('encaissements');
                        }}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#0B254E] text-[11px] font-semibold text-white hover:bg-[#0B254E]/90 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Encaisser
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {(
              [
                ['tous', `Tous (${allUnpaidStudents.length})`],
                ['a_signaler', `À signaler J-${leadDays} (${approachingStudents.length})`],
                [
                  'en_retard',
                  `En retard (${allUnpaidStudents.filter((x) => x.standing.isLate && !x.standing.shouldBeSuspended).length})`,
                ],
                [
                  'suspendus',
                  `Suspendus (${allUnpaidStudents.filter((x) => x.standing.shouldBeSuspended).length})`,
                ],
              ] as const
            ).map(([fId, fLabel]) => (
              <button
                key={fId}
                type="button"
                onClick={() => setUnpaidFilter(fId)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                  unpaidFilter === fId
                    ? 'bg-[#0B254E] text-white border-[#0B254E]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {fLabel}
              </button>
            ))}
          </div>

          {filteredUnpaidStudents.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500 space-y-3">
              <p>
                {allUnpaidStudents.length === 0
                  ? 'Tous les élèves sont actuellement à jour de leurs échéances.'
                  : 'Aucun élève ne correspond à ce filtre.'}
              </p>
              {allUnpaidStudents.length > 0 && unpaidFilter !== 'tous' && (
                <button
                  type="button"
                  onClick={() => setUnpaidFilter('tous')}
                  className="min-h-[36px] inline-flex items-center rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-[#0B254E] hover:bg-slate-50 cursor-pointer"
                >
                  Afficher toutes les échéances dues
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredUnpaidStudents.map(({ student, standing, approachingInvoices }) => {
                const lastRem = latestReminderByStudentId.get(student.id);
                const isRemOpen = remFormStudentId === student.id;
                const stuWaHref = buildWhatsAppUrl(
                  student.guardianPhone,
                  buildStudentReminderMessage(student, standing)
                );
                return (
                  <div key={student.id} className="py-4 space-y-3">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-slate-900">
                            {student.firstName} {student.lastName}
                          </span>
                          <span className="text-xs font-mono text-slate-500">{student.matricule}</span>
                          {standing.shouldBeSuspended && (
                            <span className="text-[11px] font-semibold text-red-700">
                              · Suspension déclenchée ({standing.suspensionTriggerInvoices.length} échéance(s))
                            </span>
                          )}
                          {!standing.shouldBeSuspended && standing.isLate && (
                            <span className="text-[11px] font-semibold text-orange-800">
                              · En retard
                            </span>
                          )}
                          {approachingInvoices.length > 0 && (
                            <span className="text-[11px] font-semibold text-amber-800 inline-flex items-center gap-1">
                              · <BellRing className="w-3 h-3 text-[#F26B0A]" />
                              Signal J-{leadDays}
                            </span>
                          )}
                          {lastRem && (
                            <span className="text-[11px] font-medium text-emerald-700">
                              · Relancé le {formatDateFr(lastRem.reminderDate)} ({lastRem.channel})
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Tuteur : {student.guardianName} ({student.guardianPhone})
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-2 text-xs text-slate-600">
                          {standing.unpaidInvoices.map((inv) => {
                            const d = evaluateInvoiceDelinquency(inv, today, lateDays, suspensionDays);
                            const approaching = isInvoiceApproachingDue(inv, today);
                            const daysLeft = diffDaysIso(today, inv.cycleEndDate);
                            return (
                              <span
                                key={inv.id}
                                className={`rounded-lg px-2 py-1 border tabular-nums ${
                                  d.isSuspensionTrigger
                                    ? 'border-red-200 bg-red-50 text-red-900'
                                    : d.isLate
                                      ? 'border-orange-200 bg-orange-50 text-orange-900'
                                      : approaching
                                        ? 'border-amber-300 bg-amber-50 text-amber-950'
                                        : 'border-slate-200 bg-slate-50'
                                }`}
                              >
                                {inv.invoiceNumber} (Créée {formatDateFr(inv.generatedDate)} · Cycle {formatDateFr(inv.cycleStartDate)} → {formatDateFr(inv.cycleEndDate)}) : {formatFCFA(inv.remainingAmount)}{' '}
                                {approaching ? `[Fin dans ${daysLeft} j]` : `[J+${d.daysSinceGeneration}]`}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span className="text-base font-bold text-[#F26B0A] tabular-nums mr-1">
                          {formatFCFA(standing.totalBalanceDue)}
                        </span>
                        {stuWaHref && (
                          <a
                            href={stuWaHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            WhatsApp
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyStudentReminder(student, standing)}
                          className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {copiedStudentId === student.id
                            ? 'Copié !'
                            : approachingInvoices.length > 0 && !standing.isLate
                              ? 'Copier avis'
                              : 'Copier rappel'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isRemOpen) {
                              setRemFormStudentId(null);
                            } else {
                              setRemFormStudentId(student.id);
                              setRemKind(
                                standing.shouldBeSuspended
                                  ? 'suspension'
                                  : standing.isLate
                                    ? 'retard'
                                    : 'pre_echeance'
                              );
                              setRemSummary(
                                approachingInvoices.length > 0 && !standing.isLate
                                  ? `Avis J-${leadDays} transmis à ${student.guardianName}`
                                  : `Relance effectuée auprès de ${student.guardianName}`
                              );
                            }
                          }}
                          className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-[#0B254E] hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Journaliser
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleSelectStudent(student.id);
                            setTab('encaissements');
                          }}
                          className="min-h-[38px] rounded-xl bg-[#0B254E] px-3.5 text-xs font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Encaisser
                        </button>
                      </div>
                    </div>

                    {isRemOpen && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 text-xs">
                        <select
                          value={remChannel}
                          onChange={(e) => setRemChannel(e.target.value as ReminderChannel)}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5"
                        >
                          <option value="whatsapp">WhatsApp</option>
                          <option value="appel">Appel</option>
                          <option value="sms">SMS</option>
                          <option value="en_personne">Sur place</option>
                        </select>
                        <select
                          value={remKind}
                          onChange={(e) => setRemKind(e.target.value as ReminderKind)}
                          className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5"
                        >
                          <option value="pre_echeance">Pré-échéance J-{leadDays}</option>
                          <option value="retard">Retard</option>
                          <option value="suspension">Suspension</option>
                          <option value="fratrie">Fratrie</option>
                          <option value="autre">Autre</option>
                        </select>
                        <input
                          value={remSummary}
                          onChange={(e) => setRemSummary(e.target.value)}
                          placeholder="Résumé court (ex. Promesse règlement samedi)"
                          className="flex-1 min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5"
                        />
                        <button
                          type="button"
                          disabled={remSaving || !remSummary.trim()}
                          onClick={() => handleSaveInlineReminder(student, standing)}
                          className="min-h-[36px] rounded-lg bg-[#0B254E] px-3 font-semibold text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {remSaving ? 'Enregistrement...' : 'Enregistrer'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Dépenses & Autres recettes */}
      {tab === 'depenses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSubmitEntry}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs"
          >
            <h2 className="text-base font-bold text-[#0B254E]">Saisir une dépense ou autre recette</h2>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setEntryKind('depense')}
                className={`min-h-[40px] rounded-xl border font-semibold cursor-pointer ${
                  entryKind === 'depense'
                    ? 'bg-[#0B254E] text-white border-[#0B254E]'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                Dépense (sortie)
              </button>
              <button
                type="button"
                onClick={() => setEntryKind('recette')}
                className={`min-h-[40px] rounded-xl border font-semibold cursor-pointer ${
                  entryKind === 'recette'
                    ? 'bg-[#0B254E] text-white border-[#0B254E]'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                Autre recette (entrée)
              </button>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Catégorie *</label>
              <input
                required
                value={entryCategory}
                onChange={(e) => setEntryCategory(e.target.value)}
                placeholder={entryKind === 'depense' ? 'Loyer, Électricité, Fournitures...' : 'Frais dossier, Vente manuels...'}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Description *</label>
              <input
                required
                value={entryDesc}
                onChange={(e) => setEntryDesc(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Montant (FCFA) *</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={entryAmount || ''}
                  onChange={(e) => setEntryAmount(Number(e.target.value))}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Canal</label>
                <select
                  value={entryMethod}
                  onChange={(e) => setEntryMethod(e.target.value as PaymentMethod)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
              />
            </div>

            {isCashEntryInClosedPeriod && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
                <strong>Période clôturée :</strong> la date choisie ({formatDateFr(entryDate)}) est antérieure ou égale à la dernière clôture de caisse ({formatDateFr(lastClosingDate)}).
              </div>
            )}

            {entryError && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-red-800">
                {entryError}
              </div>
            )}

            {entryMsg && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-emerald-900">
                {entryMsg}
              </div>
            )}

            <button
              type="submit"
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#F26B0A] text-white font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Enregistrer
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-[#0B254E]">
              Historique dépenses ({expenses.length}) & autres recettes ({otherRevenues.length})
            </h2>
            <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto text-xs">
              {[
                ...expenses.map((e) => ({ ...e, kind: 'depense' as const, date: e.expenseDate })),
                ...otherRevenues.map((r) => ({ ...r, kind: 'recette' as const, date: r.revenueDate })),
              ]
                .sort((a, b) => b.date.localeCompare(a.date))
                .map((row) => (
                  <div key={row.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900">
                        <span className="font-mono text-slate-500">{row.reference}</span> · {row.category} — {row.description}
                      </p>
                      <p className="text-slate-500 mt-0.5">
                        {formatDateFr(row.date)} · {PAYMENT_METHOD_LABELS[row.method]}
                        {row.status === 'annulee' ? ' · ANNULÉE' : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`font-bold tabular-nums ${
                          row.status === 'annulee'
                            ? 'line-through text-slate-400'
                            : row.kind === 'depense'
                              ? 'text-red-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {row.kind === 'depense' ? '-' : '+'}
                        {formatFCFA(row.amount)}
                      </span>
                      {row.status === 'validee' && !row.pendingServer && (
                        <button
                          type="button"
                          onClick={() =>
                            setAdjustTarget({
                              collection: row.kind === 'depense' ? 'expenses' : 'otherRevenues',
                              id: row.id,
                              label: `Annulation ${row.reference}`,
                            })
                          }
                          className="text-[11px] font-semibold text-red-700 hover:underline cursor-pointer"
                        >
                          Corriger
                        </button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Rapprochement & Clôture de caisse */}
      {tab === 'caisse' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleConfirmCashClosing}
            className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#0B254E]" />
              <h2 className="text-base font-bold text-[#0B254E]">
                Rapprochement et clôture de caisse (immuable)
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Du</label>
                <input
                  type="date"
                  value={closingStartDate}
                  onChange={(e) => setClosingStartDate(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Au (date clôture)</label>
                <input
                  type="date"
                  value={closingEndDate}
                  onChange={(e) => setClosingEndDate(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2">
              <p className="font-bold text-[#0B254E]">Caisse Espèces physique</p>
              <div className="flex justify-between">
                <span>Solde d’ouverture espèces</span>
                <input
                  type="number"
                  value={openingCash}
                  onChange={(e) => setOpeningCash(Number(e.target.value))}
                  className="w-32 rounded-lg border border-slate-300 px-2 py-1 text-right font-semibold tabular-nums bg-white"
                />
              </div>
              <div className="flex justify-between text-emerald-700">
                <span>+ Entrées espèces</span>
                <strong className="tabular-nums">{formatFCFA(cashSummary.cashInflows)}</strong>
              </div>
              <div className="flex justify-between text-red-700">
                <span>- Sorties espèces (dépenses & remboursements)</span>
                <strong className="tabular-nums">{formatFCFA(cashSummary.cashOutflows)}</strong>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-bold text-[#0B254E]">
                <span>Solde théorique espèces</span>
                <span className="tabular-nums">{formatFCFA(cashSummary.theoreticalCashBalance)}</span>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-1.5">
              <p className="font-bold text-[#0B254E] mb-1">Canaux électroniques & bancaires (hors caisse espèces)</p>
              <div className="flex justify-between">
                <span>Wave</span>
                <span className="tabular-nums font-semibold">{formatFCFA(cashSummary.waveTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>Orange Money</span>
                <span className="tabular-nums font-semibold">{formatFCFA(cashSummary.orangeTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>MTN Mobile Money</span>
                <span className="tabular-nums font-semibold">{formatFCFA(cashSummary.mtnTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>Virement / Chèque</span>
                <span className="tabular-nums font-semibold">
                  {formatFCFA(cashSummary.transferTotal + cashSummary.checkTotal)}
                </span>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Montant réel compté en caisse espèces (FCFA) *
              </label>
              <input
                type="number"
                min={0}
                required
                value={countedCash}
                onChange={(e) => setCountedCash(Number(e.target.value))}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-base font-bold tabular-nums"
              />
            </div>

            <div className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3">
              <span className="font-semibold text-slate-700">Écart constaté</span>
              <span
                className={`text-sm font-bold tabular-nums ${
                  countedCash - cashSummary.theoreticalCashBalance === 0
                    ? 'text-emerald-700'
                    : 'text-red-700'
                }`}
              >
                {formatFCFA(countedCash - cashSummary.theoreticalCashBalance)}
              </span>
            </div>

            {countedCash - cashSummary.theoreticalCashBalance !== 0 && (
              <div>
                <label className="block font-semibold text-red-800 mb-1">
                  Justification obligatoire de l’écart *
                </label>
                <textarea
                  rows={2}
                  required
                  value={varianceJustif}
                  onChange={(e) => setVarianceJustif(e.target.value)}
                  placeholder="Expliquez la cause de l'écart avant clôture..."
                  className="w-full rounded-xl border border-red-300 p-3 text-sm"
                />
              </div>
            )}

            {closingError && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-red-800">{closingError}</div>
            )}
            {closingMsg && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" />
                {closingMsg}
              </div>
            )}

            <button
              type="submit"
              className="w-full min-h-[46px] rounded-xl bg-[#0B254E] text-white text-sm font-semibold hover:bg-[#0B254E]/90 cursor-pointer"
            >
              Valider et figer la clôture de caisse
            </button>
          </form>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <Receipt className="w-4 h-4 text-[#0B254E]" />
              <h2 className="text-base font-bold text-[#0B254E]">Clôtures de caisse archivées</h2>
            </div>
            {cashClosings.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">Aucune clôture enregistrée.</p>
            ) : (
              <div className="space-y-3 max-h-[540px] overflow-y-auto text-xs">
                {[...cashClosings]
                  .sort((a, b) => b.closingDate.localeCompare(a.closingDate))
                  .map((c) => (
                    <div key={c.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1">
                      <div className="flex justify-between font-bold text-slate-900">
                        <span className="font-mono">{c.reference}</span>
                        <span className="tabular-nums">{formatDateFr(c.closingDate)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>Théorique espèces : {formatFCFA(c.theoreticalCashBalance)}</span>
                        <span>Compté : {formatFCFA(c.countedCashBalance)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className={c.variance === 0 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                          Écart : {formatFCFA(c.variance)}
                        </span>
                        <span className="text-slate-500">
                          Électronique : {formatFCFA(c.waveTotal + c.orangeTotal + c.mtnTotal + c.transferTotal + c.checkTotal)}
                        </span>
                      </div>
                      {c.varianceJustification && (
                        <p className="text-slate-600 pt-1 border-t border-slate-200">
                          Justification : {c.varianceJustification}
                        </p>
                      )}
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Receipt Modal */}
      <ReceiptModal
        payment={receiptPayment}
        refund={receiptRefund}
        isReprint={receiptReprint}
        onClose={() => {
          setReceiptPayment(null);
          setReceiptRefund(null);
        }}
      />

      {/* Refund Modal */}
      {refundTargetPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0B254E]">
                Remboursement sur {refundTargetPayment.receiptNumber}
              </h3>
              <button type="button" onClick={() => setRefundTargetPayment(null)} className="p-1 text-slate-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmRefund} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Montant remboursé (max {formatFCFA(getMaxRefundableAmount(refundTargetPayment, refunds))}) *
                </label>
                <input
                  type="number"
                  min={1}
                  max={getMaxRefundableAmount(refundTargetPayment, refunds)}
                  required
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(Number(e.target.value))}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mode de restitution</label>
                <select
                  value={refundMethod}
                  onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Motif du remboursement *</label>
                <input
                  required
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="Ex. Erreur de double règlement"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              {refundError && <p className="text-red-700">{refundError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setRefundTargetPayment(null)} className="min-h-[38px] rounded-xl border border-slate-300 px-4 font-semibold">
                  Annuler
                </button>
                <button type="submit" className="min-h-[38px] rounded-xl bg-amber-700 px-4 font-semibold text-white">
                  Confirmer le remboursement
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Corrective Adjustment Modal */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-5 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-red-800">{adjustTarget.label}</h3>
            <p className="text-xs text-slate-600">
              Les opérations validées ne sont jamais supprimées : une écriture corrective officielle sera enregistrée dans le grand livre.
            </p>
            <form onSubmit={handleConfirmAdjustment} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Motif obligatoire *</label>
                <input
                  required
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Ex. Erreur de saisie de montant ou d'élève"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              {adjustError && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-red-800">
                  {adjustError}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setAdjustTarget(null);
                    setAdjustError(null);
                  }}
                  className="min-h-[38px] rounded-xl border border-slate-300 px-4 font-semibold"
                >
                  Annuler
                </button>
                <button type="submit" className="min-h-[38px] rounded-xl bg-red-700 px-4 font-semibold text-white">
                  Passer l’écriture corrective
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
