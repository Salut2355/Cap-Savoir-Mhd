import { formatDateFr, formatFCFA } from './abidjanDate';
import { PAYMENT_METHOD_LABELS } from './financeEngine';
import { PROSPECT_STAGE_LABELS } from './groupEngine';
import type {
  Expense,
  Group,
  Invoice,
  OtherRevenue,
  Payment,
  Prospect,
  Student,
} from '../types/domain';

export type GlobalSearchDomain =
  | 'Élève'
  | 'Groupe'
  | 'Prospect'
  | 'Paiement'
  | 'Échéance'
  | 'Dépense'
  | 'Autre recette';

export interface GlobalSearchResult {
  id: string;
  domain: GlobalSearchDomain;
  title: string;
  subtitle: string;
  badgeText?: string;
  meta?: string;
  targetTab: 'eleves' | 'groupes' | 'prospects' | 'finances';
  entityId: string;
  financesTab?: 'encaissements' | 'echeances' | 'depenses';
  searchHint?: string;
}

export interface GlobalSearchInput {
  query: string;
  students: ReadonlyArray<Student>;
  groups: ReadonlyArray<Group>;
  prospects: ReadonlyArray<Prospect>;
  payments: ReadonlyArray<Payment>;
  invoices: ReadonlyArray<Invoice>;
  expenses: ReadonlyArray<Expense>;
  otherRevenues: ReadonlyArray<OtherRevenue>;
  maxPerDomain?: number;
  maxTotal?: number;
}

export function normalizeSearchText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesAllTokens(tokens: string[], haystackParts: Array<unknown>): boolean {
  if (tokens.length === 0) return false;
  const haystack = normalizeSearchText(haystackParts.filter(Boolean).join(' '));
  if (!haystack) return false;
  return tokens.every((tok) => haystack.includes(tok));
}

const STUDENT_STATUS_SHORT: Record<Student['status'], string> = {
  preinscrit: 'Préinscrit',
  inscrit: 'Inscrit',
  actif: 'Actif',
  suspendu: 'Suspendu',
  en_pause: 'En pause',
  parti: 'Parti',
  archive: 'Archivé',
};

const INVOICE_STATUS_SHORT: Record<Invoice['status'], string> = {
  non_payee: 'Non payée',
  partielle: 'Partielle',
  payee: 'Soldée',
  annulee: 'Annulée',
};

export function queryGlobalSearch(input: GlobalSearchInput): GlobalSearchResult[] {
  const normalizedQuery = normalizeSearchText(input.query);
  if (!normalizedQuery) return [];
  const tokens = normalizedQuery.split(' ').filter(Boolean);
  if (tokens.length === 0) return [];

  const maxPerDomain = Math.max(1, input.maxPerDomain ?? 5);
  const maxTotal = Math.max(maxPerDomain, input.maxTotal ?? 30);

  const groupById = new Map(input.groups.map((g) => [g.id, g]));
  const studentById = new Map(input.students.map((s) => [s.id, s]));

  const results: GlobalSearchResult[] = [];
  const pushWithCap = (items: GlobalSearchResult[]) => {
    for (const item of items.slice(0, maxPerDomain)) {
      if (results.length >= maxTotal) break;
      results.push(item);
    }
  };

  // 1. Élèves
  const studentHits: GlobalSearchResult[] = [];
  for (const s of input.students) {
    const grp = groupById.get(s.groupId);
    if (
      matchesAllTokens(tokens, [
        s.firstName,
        s.lastName,
        s.matricule,
        s.level,
        s.guardianName,
        s.guardianPhone,
        s.phone,
        s.familyCode,
        s.neighborhood,
        grp?.code,
        grp?.name,
      ])
    ) {
      studentHits.push({
        id: `eleve:${s.id}`,
        domain: 'Élève',
        title: `${s.lastName.toUpperCase()} ${s.firstName}`,
        subtitle: `${s.matricule} · ${s.level} · ${grp ? grp.code : 'Sans groupe'} · ${s.guardianPhone}`,
        badgeText: STUDENT_STATUS_SHORT[s.status],
        meta: s.guardianName,
        targetTab: 'eleves',
        entityId: s.id,
      });
    }
  }
  pushWithCap(studentHits);

  // 2. Paiements / Reçus
  const paymentHits: GlobalSearchResult[] = [];
  for (const p of [...input.payments].sort((a, b) =>
    b.paymentDateTimeAbidjan.localeCompare(a.paymentDateTimeAbidjan)
  )) {
    const stu = studentById.get(p.studentId);
    if (
      matchesAllTokens(tokens, [
        p.receiptNumber,
        p.paperReceipt,
        p.externalRef,
        p.paymentDate,
        PAYMENT_METHOD_LABELS[p.method],
        stu?.firstName,
        stu?.lastName,
        stu?.matricule,
        p.notes,
      ])
    ) {
      paymentHits.push({
        id: `paiement:${p.id}`,
        domain: 'Paiement',
        title: `${p.receiptNumber} · ${formatFCFA(p.amountCashReceived)}`,
        subtitle: `${stu ? `${stu.firstName} ${stu.lastName} (${stu.matricule})` : p.studentId} · ${PAYMENT_METHOD_LABELS[p.method]}${p.paperReceipt ? ` · Cahier ${p.paperReceipt}` : ''}${p.externalRef ? ` (${p.externalRef})` : ''}`,
        badgeText: p.status === 'annule' ? 'Annulé' : formatDateFr(p.paymentDate),
        targetTab: 'finances',
        financesTab: 'encaissements',
        entityId: p.id,
        searchHint: p.paperReceipt || p.receiptNumber,
      });
    }
  }
  pushWithCap(paymentHits);

  // 3. Échéances
  const invoiceHits: GlobalSearchResult[] = [];
  for (const inv of [...input.invoices].sort((a, b) =>
    b.generatedDate.localeCompare(a.generatedDate)
  )) {
    const stu = studentById.get(inv.studentId);
    if (
      matchesAllTokens(tokens, [
        inv.invoiceNumber,
        inv.levelAtGeneration,
        inv.cycleStartDate,
        inv.cycleEndDate,
        stu?.firstName,
        stu?.lastName,
        stu?.matricule,
      ])
    ) {
      invoiceHits.push({
        id: `echeance:${inv.id}`,
        domain: 'Échéance',
        title: `${inv.invoiceNumber} · ${stu ? `${stu.firstName} ${stu.lastName}` : inv.studentId}`,
        subtitle: `${formatDateFr(inv.cycleStartDate)} → ${formatDateFr(inv.cycleEndDate)} · Reste ${formatFCFA(inv.remainingAmount)}`,
        badgeText: INVOICE_STATUS_SHORT[inv.status],
        targetTab: 'finances',
        financesTab: inv.remainingAmount > 0 && inv.status !== 'annulee' ? 'echeances' : 'encaissements',
        entityId: inv.studentId,
        searchHint: stu ? `${stu.firstName} ${stu.lastName}` : inv.invoiceNumber,
      });
    }
  }
  pushWithCap(invoiceHits);

  // 4. Groupes
  const groupHits: GlobalSearchResult[] = [];
  for (const g of input.groups) {
    if (
      matchesAllTokens(tokens, [
        g.code,
        g.name,
        g.room,
        g.teacherName,
        g.levels.join(' '),
      ])
    ) {
      groupHits.push({
        id: `groupe:${g.id}`,
        domain: 'Groupe',
        title: `${g.code} — ${g.name}`,
        subtitle: `${g.levels.join(', ')} · ${g.startTime}–${g.endTime}${g.room ? ` · ${g.room}` : ''}`,
        badgeText: g.isArchived ? 'Archivé' : `${g.capacity} places`,
        targetTab: 'groupes',
        entityId: g.id,
      });
    }
  }
  pushWithCap(groupHits);

  // 5. Prospects
  const prospectHits: GlobalSearchResult[] = [];
  for (const pr of input.prospects) {
    if (
      matchesAllTokens(tokens, [
        pr.firstName,
        pr.lastName,
        pr.phone,
        pr.neighborhood,
        pr.targetLevel,
        pr.acquisitionChannel,
        PROSPECT_STAGE_LABELS[pr.stage],
      ])
    ) {
      prospectHits.push({
        id: `prospect:${pr.id}`,
        domain: 'Prospect',
        title: `${pr.firstName} ${pr.lastName}`,
        subtitle: `${pr.targetLevel} · ${pr.phone}${pr.neighborhood ? ` · ${pr.neighborhood}` : ''}`,
        badgeText: PROSPECT_STAGE_LABELS[pr.stage],
        targetTab: 'prospects',
        entityId: pr.id,
      });
    }
  }
  pushWithCap(prospectHits);

  // 6. Dépenses
  const expenseHits: GlobalSearchResult[] = [];
  for (const exp of [...input.expenses].sort((a, b) => b.expenseDate.localeCompare(a.expenseDate))) {
    if (
      matchesAllTokens(tokens, [
        exp.reference,
        exp.category,
        exp.description,
        exp.externalRef,
        exp.expenseDate,
        PAYMENT_METHOD_LABELS[exp.method],
      ])
    ) {
      expenseHits.push({
        id: `depense:${exp.id}`,
        domain: 'Dépense',
        title: `${exp.reference} · ${exp.category}`,
        subtitle: `${exp.description} · -${formatFCFA(exp.amount)}`,
        badgeText: exp.status === 'annulee' ? 'Annulée' : formatDateFr(exp.expenseDate),
        targetTab: 'finances',
        financesTab: 'depenses',
        entityId: exp.id,
        searchHint: exp.reference,
      });
    }
  }
  pushWithCap(expenseHits);

  // 7. Autres recettes
  const revenueHits: GlobalSearchResult[] = [];
  for (const rev of [...input.otherRevenues].sort((a, b) =>
    b.revenueDate.localeCompare(a.revenueDate)
  )) {
    if (
      matchesAllTokens(tokens, [
        rev.reference,
        rev.category,
        rev.description,
        rev.externalRef,
        rev.revenueDate,
        PAYMENT_METHOD_LABELS[rev.method],
      ])
    ) {
      revenueHits.push({
        id: `recette:${rev.id}`,
        domain: 'Autre recette',
        title: `${rev.reference} · ${rev.category}`,
        subtitle: `${rev.description} · +${formatFCFA(rev.amount)}`,
        badgeText: rev.status === 'annulee' ? 'Annulée' : formatDateFr(rev.revenueDate),
        targetTab: 'finances',
        financesTab: 'depenses',
        entityId: rev.id,
        searchHint: rev.reference,
      });
    }
  }
  pushWithCap(revenueHits);

  return results;
}
