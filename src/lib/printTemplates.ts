import { formatDateFr, formatFCFA } from '../engine/abidjanDate';
import { PAYMENT_METHOD_LABELS } from '../engine/financeEngine';
import type {
  CashClosing,
  CenterSettings,
  Group,
  Invoice,
  Payment,
  PaymentAllocation,
  Refund,
  Student,
} from '../types/domain';

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function printHtmlViaIframe(html: string): boolean {
  if (typeof document === 'undefined') return false;

  const existing = document.getElementById('cap-savoir-print-frame') as HTMLIFrameElement | null;
  const iframe = existing || document.createElement('iframe');
  if (!existing) {
    iframe.id = 'cap-savoir-print-frame';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);
  }

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) return false;

  doc.open();
  doc.write(html);
  doc.close();

  const triggerPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      // Ignore if print dialog is cancelled or blocked by sandbox
    }
  };

  const imgs = Array.from(doc.images || []);
  if (imgs.length === 0 || imgs.every((img) => img.complete)) {
    window.setTimeout(triggerPrint, 80);
  } else {
    let done = false;
    const finishOnce = () => {
      if (done) return;
      done = true;
      triggerPrint();
    };
    const timer = window.setTimeout(finishOnce, 450);
    let pending = imgs.filter((i) => !i.complete).length;
    for (const img of imgs) {
      if (img.complete) continue;
      const onLoadOrErr = () => {
        pending -= 1;
        if (pending <= 0) {
          window.clearTimeout(timer);
          window.setTimeout(finishOnce, 50);
        }
      };
      img.addEventListener('load', onLoadOrErr, { once: true });
      img.addEventListener('error', onLoadOrErr, { once: true });
    }
  }

  return true;
}

const BASE_PRINT_STYLES = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  @page { size: A4 portrait; margin: 10mm; }
  body {
    font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    color: #172B46;
    background: #ffffff;
    font-size: 11px;
    line-height: 1.4;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .tabular { font-variant-numeric: tabular-nums; }
  .mono { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace; }
`;

export interface ReceiptPrintParams {
  payment?: Payment | null;
  refund?: Refund | null;
  student?: Student | null;
  group?: Group | null;
  primaryInvoice?: Invoice | null;
  allocations?: Array<{ allocation: PaymentAllocation; invoice?: Invoice }>;
  centerSettings?: CenterSettings | null;
  isDuplicate?: boolean;
  logoUrl?: string;
}

function renderSingleReceiptStub(
  stubLabel: string,
  params: ReceiptPrintParams
): string {
  const {
    payment,
    refund,
    student,
    group,
    primaryInvoice,
    allocations = [],
    centerSettings,
    isDuplicate = false,
    logoUrl = '/assets/aistudio/1001140628_858f34db.jpg',
  } = params;

  const centerName = escapeHtml(centerSettings?.centerName || 'CAP SAVOIR');
  const tagline = escapeHtml(centerSettings?.tagline || 'Cours à domicile sur mesure');
  const centerPhone = escapeHtml(centerSettings?.phone || '');
  const centerAddress = escapeHtml(centerSettings?.address || '');
  const studentName = student
    ? escapeHtml(`${student.firstName} ${student.lastName}`)
    : '—';
  const studentMeta = student
    ? escapeHtml(
        `${student.matricule} · ${student.level}${group ? ` · ${group.code}` : ''}`
      )
    : '—';
  const guardianText = student
    ? escapeHtml(`${student.guardianName}${student.guardianPhone ? ` (${student.guardianPhone})` : ''}`)
    : '—';

  const isProvisional = Boolean(payment?.pendingServer);
  const docNumber = escapeHtml(
    payment ? payment.receiptNumber : refund?.refundReceiptNumber || '—'
  );
  const dateText = escapeHtml(
    payment ? payment.paymentDateTimeAbidjan : `${formatDateFr(refund?.refundDate)} · GMT`
  );
  const operatorEmail = escapeHtml(
    payment ? payment.createdBy : refund?.createdBy || '—'
  );

  let detailRowsHtml = '';
  if (payment) {
    const methodText = escapeHtml(
      `${PAYMENT_METHOD_LABELS[payment.method]}${payment.externalRef ? ` (${payment.externalRef})` : ''}`
    );
    const natureText =
      payment.paymentType === 'complementaire'
        ? 'Versement complémentaire'
        : 'Encaissement initial';

    const allocRows =
      allocations.length > 0
        ? allocations
            .map(({ allocation, invoice }) => {
              const label = invoice
                ? `${escapeHtml(invoice.invoiceNumber)} (${escapeHtml(formatDateFr(invoice.cycleStartDate))} → ${escapeHtml(formatDateFr(invoice.cycleEndDate))})${
                    invoice.remainingAmount === 0
                      ? ' · Soldée'
                      : ` · Reste ${escapeHtml(formatFCFA(invoice.remainingAmount))}`
                  }`
                : escapeHtml(allocation.invoiceId);
              return `
                <tr>
                  <td>${label}</td>
                  <td class="right tabular bold">${escapeHtml(formatFCFA(allocation.amountAllocated))}</td>
                </tr>
              `;
            })
            .join('')
        : primaryInvoice
          ? `
            <tr>
              <td>${escapeHtml(primaryInvoice.invoiceNumber)} (${escapeHtml(formatDateFr(primaryInvoice.cycleStartDate))} → ${escapeHtml(formatDateFr(primaryInvoice.cycleEndDate))})</td>
              <td class="right tabular bold">${escapeHtml(formatFCFA(payment.totalSettled))}</td>
            </tr>
          `
          : `
            <tr>
              <td>Affectation crédit élève / avance</td>
              <td class="right tabular bold">${escapeHtml(formatFCFA(payment.totalSettled))}</td>
            </tr>
          `;

    detailRowsHtml = `
      <div class="meta-grid">
        <div><span class="lbl">Nature :</span> <strong>${escapeHtml(natureText)}</strong></div>
        <div><span class="lbl">Mode :</span> <strong>${methodText}</strong></div>
        ${
          payment.paperReceipt
            ? `<div style="grid-column:span 2"><span class="lbl">N° cahier physique :</span> <strong class="mono">${escapeHtml(payment.paperReceipt)}</strong></div>`
            : ''
        }
      </div>
      <table class="alloc-table">
        <thead>
          <tr>
            <th>Échéance(s) imputée(s)</th>
            <th class="right">Montant</th>
          </tr>
        </thead>
        <tbody>
          ${allocRows}
        </tbody>
      </table>
      <div class="totals-box">
        <div class="tot-row main">
          <span>Montant encaissé</span>
          <span class="tabular">${escapeHtml(formatFCFA(payment.amountCashReceived))}</span>
        </div>
        ${
          payment.creditApplied > 0
            ? `<div class="tot-row sub"><span>Crédit élève appliqué</span><span class="tabular">${escapeHtml(formatFCFA(payment.creditApplied))}</span></div>`
            : ''
        }
        ${
          payment.overpaymentCreditGenerated > 0
            ? `<div class="tot-row sub green"><span>Crédit élève généré (trop-perçu)</span><span class="tabular">+${escapeHtml(formatFCFA(payment.overpaymentCreditGenerated))}</span></div>`
            : ''
        }
      </div>
    `;
  } else if (refund) {
    detailRowsHtml = `
      <div class="meta-grid">
        <div><span class="lbl">Type :</span> <strong>Remboursement</strong></div>
        <div><span class="lbl">Mode :</span> <strong>${escapeHtml(PAYMENT_METHOD_LABELS[refund.method])}</strong></div>
      </div>
      <div class="refund-reason">
        <span class="lbl">Motif :</span> ${escapeHtml(refund.reason)}
      </div>
      <div class="totals-box">
        <div class="tot-row main danger">
          <span>Montant remboursé</span>
          <span class="tabular">-${escapeHtml(formatFCFA(refund.amount))}</span>
        </div>
      </div>
    `;
  }

  return `
    <section class="stub">
      <div class="stub-topbar">
        <span class="stub-tag">${escapeHtml(stubLabel)}</span>
        <div class="stub-badges">
          ${isDuplicate ? '<span class="badge-dup">DUPLICATA — COPIE CONFORME</span>' : ''}
          ${isProvisional ? '<span class="badge-prov">PROVISOIRE (HORS LIGNE)</span>' : ''}
        </div>
      </div>

      <div class="stub-header">
        <div class="brand">
          <img src="${escapeHtml(logoUrl)}" alt="CAP SAVOIR" class="logo" />
          <div>
            <h1 class="center-name">${centerName}</h1>
            <p class="center-sub">${tagline}</p>
            ${
              centerPhone || centerAddress
                ? `<p class="center-sub">${[centerAddress, centerPhone].filter(Boolean).join(' · ')}</p>`
                : ''
            }
          </div>
        </div>
        <div class="doc-ref">
          <div class="doc-num mono tabular">${docNumber}</div>
          <div class="doc-date tabular">${dateText}</div>
        </div>
      </div>

      <div class="identity-grid">
        <div>
          <span class="lbl">Élève</span>
          <div class="val">${studentName}</div>
        </div>
        <div>
          <span class="lbl">Matricule / Niveau / Groupe</span>
          <div class="val mono tabular">${studentMeta}</div>
        </div>
        <div>
          <span class="lbl">Parent / Tuteur</span>
          <div class="val">${guardianText}</div>
        </div>
        <div>
          <span class="lbl">Opérateur</span>
          <div class="val">${operatorEmail}</div>
        </div>
      </div>

      ${detailRowsHtml}

      <div class="stub-footer">
        <span>Document officiel ${centerName} · Fuseau Africa/Abidjan (GMT)</span>
        <div class="sig-box">Visa &amp; Cachet caisse</div>
      </div>
    </section>
  `;
}

export function buildOfficialReceiptHtml(params: ReceiptPrintParams): string {
  const docTitle = params.payment
    ? `Reçu ${params.payment.receiptNumber}`
    : `Remboursement ${params.refund?.refundReceiptNumber || ''}`;

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(docTitle)} — CAP SAVOIR</title>
  <style>
    ${BASE_PRINT_STYLES}
    .sheet {
      width: 100%;
      max-width: 190mm;
      margin: 0 auto;
    }
    .stub {
      border: 1.5px solid #172B46;
      border-radius: 8px;
      padding: 10px 14px;
      background: #ffffff;
      page-break-inside: avoid;
    }
    .stub-topbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
      padding-bottom: 6px;
      border-bottom: 1px solid #e2e8f0;
    }
    .stub-tag {
      font-size: 9.5px;
      font-weight: 800;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #ffffff;
      background: #172B46;
      padding: 2px 8px;
      border-radius: 4px;
    }
    .stub-badges { display: flex; gap: 6px; align-items: center; }
    .badge-dup {
      font-size: 9px;
      font-weight: 800;
      color: #9a3412;
      border: 1px dashed #F28A45;
      background: #fff7ed;
      padding: 2px 7px;
      border-radius: 4px;
    }
    .badge-prov {
      font-size: 9px;
      font-weight: 800;
      color: #9a3412;
      background: #fef3c7;
      border: 1px solid #f59e0b;
      padding: 2px 7px;
      border-radius: 4px;
    }
    .stub-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      margin-bottom: 8px;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .logo {
      width: 38px;
      height: 38px;
      object-fit: contain;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 2px;
    }
    .center-name { font-size: 14px; font-weight: 800; color: #172B46; }
    .center-sub { font-size: 9.5px; color: #29445F; }
    .doc-ref { text-align: right; }
    .doc-num { font-size: 12px; font-weight: 800; color: #172B46; }
    .doc-date { font-size: 9.5px; color: #29445F; margin-top: 2px; }
    .identity-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px 14px;
      background: #F7F8FA;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 7px 10px;
      margin-bottom: 8px;
    }
    .lbl { font-size: 9.5px; color: #29445F; display: block; }
    .val { font-size: 10.5px; font-weight: 700; color: #172B46; }
    .meta-grid {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 6px;
      font-size: 10.5px;
    }
    .meta-grid .lbl { display: inline; }
    .alloc-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 8px;
      font-size: 10px;
    }
    .alloc-table th {
      text-align: left;
      background: #EEF4F8;
      color: #172B46;
      padding: 4px 7px;
      border-bottom: 1px solid #cbd5e1;
      font-weight: 700;
    }
    .alloc-table td {
      padding: 4px 7px;
      border-bottom: 1px solid #f1f5f9;
      color: #172B46;
    }
    .right { text-align: right !important; }
    .bold { font-weight: 700; }
    .refund-reason {
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 6px 9px;
      margin-bottom: 8px;
      font-size: 10.5px;
    }
    .refund-reason .lbl { display: inline; font-weight: 700; }
    .totals-box {
      border-top: 1.5px solid #172B46;
      padding-top: 6px;
      margin-bottom: 8px;
    }
    .tot-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 1.5px 0;
    }
    .tot-row.main { font-size: 13px; font-weight: 800; color: #172B46; }
    .tot-row.main.danger { color: #b91c1c; }
    .tot-row.sub { font-size: 10px; color: #29445F; }
    .tot-row.sub.green { color: #27856F; font-weight: 700; }
    .stub-footer {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      padding-top: 6px;
      border-top: 1px solid #e2e8f0;
      font-size: 9px;
      color: #29445F;
    }
    .sig-box {
      width: 150px;
      height: 28px;
      border: 1px dashed #94a3b8;
      border-radius: 4px;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding-bottom: 3px;
      font-size: 8.5px;
      color: #64748b;
    }
    .cut-line {
      margin: 10px 0;
      border-top: 1.5px dashed #64748b;
      text-align: center;
      position: relative;
      height: 10px;
    }
    .cut-line span {
      position: relative;
      top: -8px;
      background: #ffffff;
      padding: 0 10px;
      font-size: 9px;
      font-weight: 700;
      color: #64748b;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
  </style>
</head>
<body>
  <main class="sheet">
    ${renderSingleReceiptStub('Souche Parent / Élève', params)}
    <div class="cut-line"><span>✂ Découper ici — Exemplaire comptable ci-dessous</span></div>
    ${renderSingleReceiptStub('Souche Secrétariat / Caisse', params)}
  </main>
</body>
</html>`;
}

export interface OverdueRowPrintItem {
  student: Student;
  groupCode?: string;
  unpaidCount: number;
  totalBalanceDue: number;
  isLate: boolean;
  shouldBeSuspended: boolean;
  oldestDueDate?: string;
}

export interface OverdueListPrintParams {
  rows: OverdueRowPrintItem[];
  centerSettings?: CenterSettings | null;
  generatedAtAbidjan: string;
  filterLabel: string;
}

export function buildOverdueListPrintHtml(params: OverdueListPrintParams): string {
  const { rows, centerSettings, generatedAtAbidjan, filterLabel } = params;
  const centerName = escapeHtml(centerSettings?.centerName || 'CAP SAVOIR');
  const totalDue = rows.reduce((acc, r) => acc + r.totalBalanceDue, 0);
  const lateCount = rows.filter((r) => r.isLate && !r.shouldBeSuspended).length;
  const suspendedCount = rows.filter((r) => r.shouldBeSuspended).length;

  const rowsHtml =
    rows.length === 0
      ? `<tr><td colspan="6" style="text-align:center;padding:16px;color:#64748b;">Aucun élève avec solde dû pour ce filtre.</td></tr>`
      : rows
          .map((r, idx) => {
            const standingLabel = r.shouldBeSuspended
              ? 'Suspension'
              : r.isLate
                ? 'En retard'
                : 'À signaler / ouvert';
            const toneCls = r.shouldBeSuspended
              ? 'status-red'
              : r.isLate
                ? 'status-orange'
                : 'status-slate';
            return `
              <tr>
                <td class="tabular">${idx + 1}</td>
                <td>
                  <div class="bold">${escapeHtml(r.student.lastName.toUpperCase())} ${escapeHtml(r.student.firstName)}</div>
                  <div class="sub mono tabular">${escapeHtml(r.student.matricule)} · ${escapeHtml(r.student.level)}${r.groupCode ? ` · ${escapeHtml(r.groupCode)}` : ''}</div>
                </td>
                <td>
                  <div>${escapeHtml(r.student.guardianName)}</div>
                  <div class="sub tabular">${escapeHtml(r.student.guardianPhone)}</div>
                </td>
                <td class="center tabular">${r.unpaidCount}${r.oldestDueDate ? `<div class="sub">depuis ${escapeHtml(formatDateFr(r.oldestDueDate))}</div>` : ''}</td>
                <td><span class="${toneCls}">${escapeHtml(standingLabel)}</span></td>
                <td class="right bold tabular">${escapeHtml(formatFCFA(r.totalBalanceDue))}</td>
              </tr>
            `;
          })
          .join('');

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>État des impayés — ${centerName}</title>
  <style>
    ${BASE_PRINT_STYLES}
    .doc-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 2px solid #172B46;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    h1 { font-size: 16px; font-weight: 800; color: #172B46; }
    .sub { font-size: 9.5px; color: #29445F; }
    .kpi-strip {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
      margin-bottom: 12px;
    }
    .kpi {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 7px 10px;
      background: #F7F8FA;
    }
    .kpi .k-lbl { font-size: 9px; color: #29445F; }
    .kpi .k-val { font-size: 13px; font-weight: 800; color: #172B46; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; }
    th {
      background: #172B46;
      color: #ffffff;
      text-align: left;
      padding: 6px 8px;
      font-size: 10px;
      font-weight: 700;
    }
    td {
      padding: 6px 8px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
      font-size: 10.5px;
    }
    tr:nth-child(even) td { background: #f8fafc; }
    .right { text-align: right !important; }
    .center { text-align: center !important; }
    .bold { font-weight: 700; }
    .status-red { color: #b91c1c; font-weight: 700; }
    .status-orange { color: #c2410c; font-weight: 700; }
    .status-slate { color: #29445F; font-weight: 600; }
    tfoot td {
      background: #EEF4F8 !important;
      border-top: 2px solid #172B46;
      font-weight: 800;
      font-size: 11.5px;
    }
  </style>
</head>
<body>
  <header class="doc-head">
    <div>
      <h1>${centerName} — État nominatif des impayés</h1>
      <p class="sub">Filtre appliqué : ${escapeHtml(filterLabel)}</p>
    </div>
    <div style="text-align:right">
      <p class="sub tabular">Édité le ${escapeHtml(generatedAtAbidjan)}</p>
      <p class="sub">Devise : FCFA (XOF)</p>
    </div>
  </header>

  <section class="kpi-strip">
    <div class="kpi">
      <div class="k-lbl">Élèves concernés</div>
      <div class="k-val tabular">${rows.length}</div>
    </div>
    <div class="kpi">
      <div class="k-lbl">Total créances dues</div>
      <div class="k-val tabular">${escapeHtml(formatFCFA(totalDue))}</div>
    </div>
    <div class="kpi">
      <div class="k-lbl">En retard simple</div>
      <div class="k-val tabular">${lateCount}</div>
    </div>
    <div class="kpi">
      <div class="k-lbl">En suspension</div>
      <div class="k-val tabular">${suspendedCount}</div>
    </div>
  </section>

  <table>
    <thead>
      <tr>
        <th style="width:28px">#</th>
        <th>Élève</th>
        <th>Parent / Tuteur</th>
        <th class="center">Échéances</th>
        <th>Situation</th>
        <th class="right">Total dû</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="5" class="right">Total général dû</td>
        <td class="right tabular">${escapeHtml(formatFCFA(totalDue))}</td>
      </tr>
    </tfoot>
  </table>
</body>
</html>`;
}

export interface CashClosurePrintParams {
  centerSettings?: CenterSettings | null;
  closing?: CashClosing | null;
  livePreview?: {
    dateStart: string;
    dateEnd: string;
    closingScope?: 'caisse_especes' | 'tresorerie_globale';
    openingCashBalance: number;
    cashInflows: number;
    cashOutflows: number;
    theoreticalCashBalance: number;
    countedCashBalance: number;
    variance: number;
    varianceJustification?: string;
    waveTotal: number;
    orangeTotal: number;
    mtnTotal: number;
    moovTotal?: number;
    transferTotal: number;
    checkTotal: number;
    operatorEmail?: string;
  } | null;
  generatedAtAbidjan: string;
  isProvisional?: boolean;
}

export function buildCashClosurePrintHtml(params: CashClosurePrintParams): string {
  const { centerSettings, closing, livePreview, generatedAtAbidjan, isProvisional = false } = params;
  const centerName = escapeHtml(centerSettings?.centerName || 'CAP SAVOIR');

  const isGlobalTreasury =
    closing?.closingScope === 'tresorerie_globale' ||
    livePreview?.closingScope === 'tresorerie_globale';

  const data = closing
    ? {
        reference: closing.reference,
        periodLabel:
          closing.closingScope === 'tresorerie_globale' && closing.periodStartDate && closing.periodEndDate
            ? `Période fixe du ${formatDateFr(closing.periodStartDate)} au ${formatDateFr(closing.periodEndDate)}`
            : `Date de clôture : ${formatDateFr(closing.closingDate)}`,
        openingCashBalance: closing.openingCashBalance,
        cashInflows:
          closing.closingScope === 'tresorerie_globale' && typeof closing.totalInflows === 'number'
            ? closing.totalInflows
            : closing.cashInflows,
        cashOutflows:
          closing.closingScope === 'tresorerie_globale' && typeof closing.totalOutflows === 'number'
            ? closing.totalOutflows
            : closing.cashOutflows,
        theoreticalCashBalance: closing.theoreticalCashBalance,
        countedCashBalance: closing.countedCashBalance,
        variance: closing.variance,
        varianceJustification: closing.varianceJustification,
        waveTotal: closing.waveTotal,
        orangeTotal: closing.orangeTotal,
        mtnTotal: closing.mtnTotal,
        moovTotal: closing.moovTotal ?? 0,
        transferTotal: closing.transferTotal,
        checkTotal: closing.checkTotal,
        operatorEmail: closing.closedBy,
        provisional: isProvisional,
      }
    : {
        reference: 'APERÇU PROVISOIRE',
        periodLabel: livePreview
          ? `Période du ${formatDateFr(livePreview.dateStart)} au ${formatDateFr(livePreview.dateEnd)}`
          : 'Période en cours',
        openingCashBalance: livePreview?.openingCashBalance ?? 0,
        cashInflows: livePreview?.cashInflows ?? 0,
        cashOutflows: livePreview?.cashOutflows ?? 0,
        theoreticalCashBalance: livePreview?.theoreticalCashBalance ?? 0,
        countedCashBalance: livePreview?.countedCashBalance ?? 0,
        variance: livePreview?.variance ?? 0,
        varianceJustification: livePreview?.varianceJustification,
        waveTotal: livePreview?.waveTotal ?? 0,
        orangeTotal: livePreview?.orangeTotal ?? 0,
        mtnTotal: livePreview?.mtnTotal ?? 0,
        moovTotal: livePreview?.moovTotal ?? 0,
        transferTotal: livePreview?.transferTotal ?? 0,
        checkTotal: livePreview?.checkTotal ?? 0,
        operatorEmail: livePreview?.operatorEmail || '—',
        provisional: true,
      };

  const electronicTotal =
    data.waveTotal + data.orangeTotal + data.mtnTotal + data.moovTotal + data.transferTotal + data.checkTotal;
  const varianceColor = data.variance === 0 ? '#27856F' : '#b91c1c';

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <title>${isGlobalTreasury ? 'Clôture de trésorerie périodique' : 'Bordereau de clôture de caisse'} — ${escapeHtml(data.reference)}</title>
  <style>
    ${BASE_PRINT_STYLES}
    .sheet { max-width: 185mm; margin: 0 auto; }
    .head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #172B46;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    h1 { font-size: 16px; font-weight: 800; color: #172B46; }
    .sub { font-size: 10px; color: #29445F; margin-top: 2px; }
    .prov-banner {
      border: 1.5px dashed #F28A45;
      background: #fff7ed;
      color: #9a3412;
      font-weight: 800;
      text-align: center;
      padding: 6px 10px;
      border-radius: 6px;
      margin-bottom: 12px;
      font-size: 10.5px;
    }
    .section {
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      overflow: hidden;
      margin-bottom: 14px;
    }
    .section-title {
      background: #EEF4F8;
      color: #172B46;
      font-weight: 800;
      font-size: 11px;
      padding: 7px 12px;
      border-bottom: 1px solid #cbd5e1;
    }
    table { width: 100%; border-collapse: collapse; }
    td {
      padding: 7px 12px;
      border-bottom: 1px solid #f1f5f9;
      font-size: 11px;
    }
    tr:last-child td { border-bottom: 0; }
    .right { text-align: right; }
    .bold { font-weight: 800; }
    .total-row td { background: #f8fafc; font-weight: 800; border-top: 1px solid #cbd5e1; }
    .justif-box {
      padding: 8px 12px;
      background: #fff1f2;
      border-top: 1px solid #fecdd3;
      color: #9f1239;
      font-size: 10.5px;
    }
    .signatures {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
      margin-top: 18px;
    }
    .sig-card {
      border: 1px dashed #94a3b8;
      border-radius: 6px;
      padding: 8px 10px;
      height: 70px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      font-size: 10px;
      color: #29445F;
    }
  </style>
</head>
<body>
  <main class="sheet">
    <header class="head">
      <div>
        <h1>${centerName} — ${isGlobalTreasury ? 'Clôture de trésorerie globale (période fixe)' : 'Bordereau de clôture de caisse'}</h1>
        <p class="sub">${escapeHtml(data.periodLabel)}</p>
        <p class="sub">Opérateur : ${escapeHtml(data.operatorEmail)}</p>
      </div>
      <div style="text-align:right">
        <div class="mono bold" style="font-size:13px">${escapeHtml(data.reference)}</div>
        <p class="sub tabular">Édité le ${escapeHtml(generatedAtAbidjan)}</p>
      </div>
    </header>

    ${
      data.provisional
        ? '<div class="prov-banner">PRÉVISUALISATION PROVISOIRE — CLÔTURE NON FIGÉE DÉFINITIVEMENT</div>'
        : ''
    }

    <section class="section">
      <div class="section-title">${isGlobalTreasury ? '1. Synthèse globale de trésorerie (tous modes confondus)' : '1. Caisse Espèces physique'}</div>
      <table>
        <tbody>
          <tr>
            <td>${isGlobalTreasury ? 'Solde d’ouverture de la période' : 'Solde d’ouverture espèces'}</td>
            <td class="right tabular bold">${escapeHtml(formatFCFA(data.openingCashBalance))}</td>
          </tr>
          <tr>
            <td>${isGlobalTreasury ? '+ Total des entrées réellement encaissées' : '+ Entrées espèces (écolage &amp; autres recettes)'}</td>
            <td class="right tabular bold" style="color:#27856F">+${escapeHtml(formatFCFA(data.cashInflows))}</td>
          </tr>
          <tr>
            <td>${isGlobalTreasury ? '− Total des sorties réellement payées (dépenses &amp; remboursements)' : '− Sorties espèces (dépenses &amp; remboursements)'}</td>
            <td class="right tabular bold" style="color:#b91c1c">-${escapeHtml(formatFCFA(data.cashOutflows))}</td>
          </tr>
          <tr class="total-row">
            <td>${isGlobalTreasury ? 'Solde théorique final de la période' : 'Solde théorique en caisse espèces'}</td>
            <td class="right tabular">${escapeHtml(formatFCFA(data.theoreticalCashBalance))}</td>
          </tr>
          <tr>
            <td>${isGlobalTreasury ? 'Montant réellement disponible déclaré à la clôture' : 'Montant réel compté en caisse'}</td>
            <td class="right tabular bold">${escapeHtml(formatFCFA(data.countedCashBalance))}</td>
          </tr>
          <tr class="total-row">
            <td>Écart constaté (${isGlobalTreasury ? 'Déclaré' : 'Compté'} − Théorique)</td>
            <td class="right tabular" style="color:${varianceColor}">${escapeHtml(formatFCFA(data.variance))}</td>
          </tr>
        </tbody>
      </table>
      ${
        data.varianceJustification
          ? `<div class="justif-box"><strong>Justification de l’écart :</strong> ${escapeHtml(data.varianceJustification)}</div>`
          : ''
      }
    </section>

    ${
      isGlobalTreasury
        ? ''
        : `<section class="section">
      <div class="section-title">2. Encaissements électroniques &amp; bancaires (hors caisse espèces)</div>
      <table>
        <tbody>
          <tr>
            <td>Wave</td>
            <td class="right tabular bold">${escapeHtml(formatFCFA(data.waveTotal))}</td>
          </tr>
          <tr>
            <td>Orange Money</td>
            <td class="right tabular bold">${escapeHtml(formatFCFA(data.orangeTotal))}</td>
          </tr>
          <tr>
            <td>MTN Mobile Money</td>
            <td class="right tabular bold">${escapeHtml(formatFCFA(data.mtnTotal))}</td>
          </tr>
          <tr>
            <td>Moov Money</td>
            <td class="right tabular bold">${escapeHtml(formatFCFA(data.moovTotal))}</td>
          </tr>
          <tr>
            <td>Virement bancaire</td>
            <td class="right tabular bold">${escapeHtml(formatFCFA(data.transferTotal))}</td>
          </tr>
          <tr>
            <td>Chèque</td>
            <td class="right tabular bold">${escapeHtml(formatFCFA(data.checkTotal))}</td>
          </tr>
          <tr class="total-row">
            <td>Total hors espèces (période)</td>
            <td class="right tabular">${escapeHtml(formatFCFA(electronicTotal))}</td>
          </tr>
        </tbody>
      </table>
    </section>`
    }

    <div class="signatures">
      <div class="sig-card">
        <span>Signature Responsable Caisse / Secrétariat</span>
        <span>Date &amp; heure :</span>
      </div>
      <div class="sig-card">
        <span>Visa Direction CAP SAVOIR</span>
        <span>Date &amp; cachet :</span>
      </div>
    </div>
  </main>
</body>
</html>`;
}
