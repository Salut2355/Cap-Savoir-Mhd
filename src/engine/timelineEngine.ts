import { formatDateFr, formatFCFA } from './abidjanDate';
import { PAYMENT_METHOD_LABELS, PAYMENT_PROMISE_STATUS_LABELS, getEffectivePromiseStatus } from './financeEngine';
import type {
  AttendanceRecord,
  Group,
  GroupAssignment,
  Invoice,
  ParentReminder,
  Payment,
  PaymentPromise,
  PaymentPromiseHistory,
  Refund,
  Student,
  StudentDiscountHistory,
} from '../types/domain';

export type StudentTimelineCategory = 'academique' | 'presences' | 'finances' | 'suivi';

export interface StudentTimelineEvent {
  id: string;
  date: string;
  sortKey: string;
  category: StudentTimelineCategory;
  title: string;
  subtitle: string;
  amountLabel?: string;
  tone: 'navy' | 'teal' | 'orange' | 'danger' | 'neutral';
}

const ATTENDANCE_LABELS: Record<AttendanceRecord['status'], string> = {
  present: 'Présent',
  en_retard: 'En retard',
  absent_justifie: 'Absence justifiée',
  absent_non_justifie: 'Absence non justifiée',
  non_pointe: 'Non pointé',
};

const REMINDER_CHANNEL_LABELS: Record<ParentReminder['channel'], string> = {
  appel: 'Appel',
  sms: 'SMS',
  whatsapp: 'WhatsApp',
  en_personne: 'Sur place',
};

function normalizeTimelineSortKey(raw: string | undefined, fallback: string): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return fallback;
  const withoutTz = cleaned.replace(/\s+GMT$/i, '');
  const isoLike = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/.exec(withoutTz);
  if (isoLike) {
    const timePart = isoLike[2].length === 5 ? `${isoLike[2]}:00` : isoLike[2];
    return `${isoLike[1]}T${timePart}`;
  }
  return cleaned.replace(' ', 'T');
}

function normalizeTimelineSortKey(raw: string | undefined, fallback: string): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return fallback;
  const withoutTz = cleaned.replace(/\s+GMT$/i, '');
  const isoLike = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/.exec(withoutTz);
  if (isoLike) {
    const timePart = isoLike[2].length === 5 ? `${isoLike[2]}:00` : isoLike[2];
    return `${isoLike[1]}T${timePart}`;
  }
  return cleaned.replace(' ', 'T');
}

export function buildStudentTimeline(params: {
  student: Student;
  today: string;
  groups: ReadonlyArray<Group>;
  groupAssignments: ReadonlyArray<GroupAssignment>;
  attendances: ReadonlyArray<AttendanceRecord>;
  invoices: ReadonlyArray<Invoice>;
  payments: ReadonlyArray<Payment>;
  refunds: ReadonlyArray<Refund>;
  parentReminders: ReadonlyArray<ParentReminder>;
  paymentPromises: ReadonlyArray<PaymentPromise>;
  paymentPromiseHistory: ReadonlyArray<PaymentPromiseHistory>;
  studentDiscountHistory: ReadonlyArray<StudentDiscountHistory>;
}): StudentTimelineEvent[] {
  const {
    student,
    today,
    groups,
    groupAssignments,
    attendances,
    invoices,
    payments,
    refunds,
    parentReminders,
    paymentPromises,
    paymentPromiseHistory,
    studentDiscountHistory,
  } = params;

  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const events: StudentTimelineEvent[] = [];

  // 1. Inscription & Départ effectif
  if (student.enrollmentDate) {
    events.push({
      id: `enroll:${student.id}`,
      date: student.enrollmentDate,
      sortKey: `${student.enrollmentDate}T08:00:00`,
      category: 'academique',
      title: 'Inscription enregistrée',
      subtitle: `Niveau ${student.level} · Début des cours le ${formatDateFr(student.courseStartDate)}`,
      tone: 'navy',
    });
  }

  if (student.effectiveDepartureDate) {
    events.push({
      id: `depart:${student.id}`,
      date: student.effectiveDepartureDate,
      sortKey: `${student.effectiveDepartureDate}T18:00:00`,
      category: 'academique',
      title: 'Départ effectif déclaré',
      subtitle: student.departureReason || 'Clôture du dossier élève',
      tone: 'danger',
    });
  }

  // 2. Changements / affectations de groupe
  for (const ga of groupAssignments) {
    if (ga.studentId !== student.id) continue;
    events.push({
      id: `ga:${ga.id}`,
      date: ga.startDate,
      sortKey: `${ga.startDate}T09:00:00`,
      category: 'academique',
      title: `Affectation groupe ${ga.groupCode}`,
      subtitle: `${ga.reason || 'Placement groupe'}${ga.endDate ? ` · Fin le ${formatDateFr(ga.endDate)}` : ' · En cours'}`,
      tone: ga.levelOverride || ga.capacityOverride ? 'orange' : 'navy',
    });
  }

  // 3. Présences & absences
  for (const att of attendances) {
    if (att.studentId !== student.id || att.status === 'non_pointe') continue;
    const grp = groupMap.get(att.groupId);
    const tone: StudentTimelineEvent['tone'] =
      att.status === 'present'
        ? 'teal'
        : att.status === 'en_retard' || att.status === 'absent_justifie'
          ? 'orange'
          : 'danger';
    events.push({
      id: `att:${att.id}`,
      date: att.date,
      sortKey: `${att.date}T12:00:00`,
      category: 'presences',
      title: ATTENDANCE_LABELS[att.status],
      subtitle: `${grp ? grp.code : 'Séance'}${att.note ? ` · ${att.note}` : ''}`,
      tone,
    });
  }

  // 4. Échéances
  for (const inv of invoices) {
    if (inv.studentId !== student.id) continue;
    events.push({
      id: `inv:${inv.id}`,
      date: inv.generatedDate,
      sortKey: `${inv.generatedDate}T10:00:00`,
      category: 'finances',
      title: `Échéance ${inv.invoiceNumber}`,
      subtitle: `Cycle ${formatDateFr(inv.cycleStartDate)} → ${formatDateFr(inv.cycleEndDate)} · ${
        inv.status === 'payee'
          ? 'Soldée'
          : inv.status === 'annulee'
            ? 'Annulée'
            : `Reste ${formatFCFA(inv.remainingAmount)}`
      }`,
      amountLabel: formatFCFA(inv.amountDue),
      tone: inv.status === 'payee' ? 'teal' : inv.status === 'annulee' ? 'neutral' : 'orange',
    });
  }

  // 5. Paiements
  for (const pay of payments) {
    if (pay.studentId !== student.id) continue;
    events.push({
      id: `pay:${pay.id}`,
      date: pay.paymentDate,
      sortKey: normalizeTimelineSortKey(pay.paymentDateTimeAbidjan, `${pay.paymentDate}T14:00:00`),
      category: 'finances',
      title: `Reçu ${pay.receiptNumber}${pay.status === 'annule' ? ' (Annulé)' : ''}`,
      subtitle: `${PAYMENT_METHOD_LABELS[pay.method]}${pay.paperReceipt ? ` · Cahier ${pay.paperReceipt}` : ''}${
        pay.creditApplied > 0 ? ` · Crédit appliqué ${formatFCFA(pay.creditApplied)}` : ''
      }${pay.pendingServer ? ' · En attente serveur' : ''}`,
      amountLabel: `+${formatFCFA(pay.amountCashReceived)}`,
      tone: pay.status === 'annule' ? 'neutral' : 'teal',
    });
  }

  // 6. Remboursements
  for (const ref of refunds) {
    if (ref.studentId !== student.id) continue;
    events.push({
      id: `ref:${ref.id}`,
      date: ref.refundDate,
      sortKey: `${ref.refundDate}T15:00:00`,
      category: 'finances',
      title: `Remboursement ${ref.refundReceiptNumber}`,
      subtitle: `${PAYMENT_METHOD_LABELS[ref.method]} · ${ref.reason}`,
      amountLabel: `-${formatFCFA(ref.amount)}`,
      tone: 'danger',
    });
  }

  // 7. Remises individuelles (historique)
  for (const dh of studentDiscountHistory) {
    if (dh.studentId !== student.id) continue;
    const valStr = dh.discountType === 'pourcentage' ? `${dh.newValue}%` : formatFCFA(dh.newValue);
    events.push({
      id: `disc:${dh.id}`,
      date: dh.effectiveFromDate,
      sortKey: `${dh.effectiveFromDate}T11:00:00`,
      category: 'finances',
      title: `Remise individuelle (${dh.action})`,
      subtitle: `${valStr} · ${dh.reason}`,
      tone: dh.isActive ? 'teal' : 'neutral',
    });
  }

  // 8. Promesses de paiement & historique
  for (const pr of paymentPromises) {
    if (pr.studentId !== student.id) continue;
    const eff = getEffectivePromiseStatus(pr, today);
    const hasHistory = paymentPromiseHistory.some((h) => h.promiseId === pr.id);
    events.push({
      id: `prom:${pr.id}`,
      date: pr.promisedDate,
      sortKey: `${pr.promisedDate}T13:00:00`,
      category: 'suivi',
      title: `Promesse de paiement (${PAYMENT_PROMISE_STATUS_LABELS[eff]})`,
      subtitle: `${pr.note || 'Engagement de règlement'}${hasHistory ? ' · Suivi journalisé' : ''}`,
      amountLabel: formatFCFA(pr.promisedAmount),
      tone: eff === 'respectee' ? 'teal' : eff === 'echue' ? 'danger' : eff === 'annulee' ? 'neutral' : 'orange',
    });
  }

  // 9. Relances parents
  for (const rem of parentReminders) {
    if (rem.studentId !== student.id) continue;
    events.push({
      id: `rem:${rem.id}`,
      date: rem.reminderDate,
      sortKey: normalizeTimelineSortKey(rem.reminderDateTimeAbidjan, `${rem.reminderDate}T16:00:00`),
      category: 'suivi',
      title: `Relance parent (${REMINDER_CHANNEL_LABELS[rem.channel]})`,
      subtitle: rem.summary,
      tone: 'navy',
    });
  }

  return events.sort(
    (a, b) => b.sortKey.localeCompare(a.sortKey) || b.date.localeCompare(a.date)
  );
}
