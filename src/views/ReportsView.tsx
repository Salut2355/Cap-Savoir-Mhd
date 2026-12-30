import React, { useMemo, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  Printer,
  Receipt,
  RotateCcw,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import {
  addDaysToIsoDate,
  formatFCFA,
  getCurrentAbidjanDate,
  getCurrentAbidjanDateTime,
} from '../engine/abidjanDate';
import { evaluateStudentDebtStanding } from '../engine/billingEngine';
import {
  computeCollectionRatePercent,
  computeFinancialReport,
  computePeriodicTreasurySummary,
  computeSchoolCycleUnifiedSummary,
  getPreviousTreasuryPeriod,
  getShortSchoolCycleLabel,
  listSchoolCycles,
  listTreasuryPeriods,
  PAYMENT_METHOD_LABELS,
  resolveSchoolYearRange,
  resolveTreasuryPeriodForDate,
} from '../engine/financeEngine';
import { computeAttendanceStats } from '../engine/groupEngine';
import { toCsvString, triggerFileDownload } from '../lib/driveBackup';
import { buildOverdueListPrintHtml, printHtmlViaIframe } from '../lib/printTemplates';
import type { PaymentMethod } from '../types/domain';
import { PageHeader } from '../components/ui/PageHeader';
import { StatCard } from '../components/ui/StatCard';
import { SectionCard } from '../components/ui/SectionCard';
import { BannerAlert } from '../components/ui/BannerAlert';
import { Disclosure } from '../components/ui/Disclosure';

export const ReportsView: React.FC = () => {
  const {
    students,
    groups,
    sessions,
    attendances,
    invoices,
    payments,
    paymentAllocations,
    refunds,
    expenses,
    otherRevenues,
    cashClosings,
    prospects,
    parentReminders,
    centerSettings,
    downloadFullJsonBackup,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
  const currentCycle = useMemo(() => resolveTreasuryPeriodForDate(today), [today]);
  const previousCycle = useMemo(() => getPreviousTreasuryPeriod(currentCycle), [currentCycle]);
  const currentSchoolYear = useMemo(() => resolveSchoolYearRange(today), [today]);
  const [dateStart, setDateStart] = useState(currentCycle.startDate);
  const [dateEnd, setDateEnd] = useState(currentCycle.endDate);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const lateDays = centerSettings?.lateDays || 5;
  const suspensionDays = centerSettings?.suspensionDays || 15;

  const fin = useMemo(
    () =>
      computeFinancialReport({
        invoices,
        payments,
        refunds,
        expenses,
        otherRevenues,
        dateStart,
        dateEnd,
      }),
    [invoices, payments, refunds, expenses, otherRevenues, dateStart, dateEnd]
  );

  const attStats = useMemo(() => {
    const rangeSessions = sessions.filter((s) => s.date >= dateStart && s.date <= dateEnd);
    return computeAttendanceStats(rangeSessions, attendances);
  }, [sessions, attendances, dateStart, dateEnd]);

  const conversionRate = useMemo(() => {
    if (prospects.length === 0) return 0;
    const conv = prospects.filter((p) => p.stage === 'converti').length;
    return Math.round((conv / prospects.length) * 100);
  }, [prospects]);

  const studentById = useMemo(
    () => new Map(students.map((s) => [s.id, s])),
    [students]
  );
  const groupById = useMemo(
    () => new Map(groups.map((g) => [g.id, g])),
    [groups]
  );

  const collectionRate = useMemo(() => computeCollectionRatePercent(fin), [fin]);

  const applyPeriodPreset = (preset: 'current_cycle' | 'previous_cycle' | 'school_year' | 'all_cycles') => {
    if (preset === 'current_cycle') {
      setDateStart(currentCycle.startDate);
      setDateEnd(currentCycle.endDate);
      return;
    }
    if (preset === 'previous_cycle' && previousCycle) {
      setDateStart(previousCycle.startDate);
      setDateEnd(previousCycle.endDate);
      return;
    }
    if (preset === 'school_year') {
      setDateStart(currentSchoolYear.startDate);
      setDateEnd(currentSchoolYear.endDate);
      return;
    }
    const oldest = schoolCycles[schoolCycles.length - 1];
    const newest = schoolCycles[0];
    setDateStart(oldest ? oldest.startDate : currentSchoolYear.startDate);
    setDateEnd(newest ? newest.endDate : currentCycle.endDate);
  };

  const reminderCountInPeriod = useMemo(() => {
    return parentReminders.filter((r) => r.reminderDate >= dateStart && r.reminderDate <= dateEnd).length;
  }, [parentReminders, dateStart, dateEnd]);

  const groupHoursSummary = useMemo(() => {
    const parseMin = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    };
    return groups
      .filter((g) => !g.isArchived)
      .map((g) => {
        const realized = sessions.filter(
          (s) => s.groupId === g.id && s.status === 'realisee' && s.date >= dateStart && s.date <= dateEnd
        );
        const totalMinutes = realized.reduce(
          (acc, s) => acc + Math.max(0, parseMin(s.endTime) - parseMin(s.startTime)),
          0
        );
        return {
          group: g,
          sessionsCount: realized.length,
          hoursLabel: `${(totalMinutes / 60).toFixed(1).replace('.0', '')} h`,
        };
      });
  }, [groups, sessions, dateStart, dateEnd]);

  const schoolCycles = useMemo(
    () =>
      listSchoolCycles({
        currentDate: today,
        invoices,
        payments,
        otherRevenues,
        expenses,
        refunds,
        cashClosings,
      }),
    [today, invoices, payments, otherRevenues, expenses, refunds, cashClosings]
  );

  const invoiceById = useMemo(() => new Map(invoices.map((i) => [i.id, i])), [invoices]);

  const settledCycleLabelsByPaymentId = useMemo(() => {
    const map = new Map<string, string[]>();
    const addLabel = (paymentId: string, label: string) => {
      const existing = map.get(paymentId);
      if (existing) {
        if (!existing.includes(label)) existing.push(label);
      } else {
        map.set(paymentId, [label]);
      }
    };
    for (const alloc of paymentAllocations) {
      if (alloc.amountAllocated <= 0) continue;
      const inv = invoiceById.get(alloc.invoiceId);
      const attrDate = inv?.cycleEndDate || inv?.cycleStartDate;
      if (attrDate && /^\d{4}-\d{2}-\d{2}$/.test(attrDate)) {
        addLabel(alloc.paymentId, getShortSchoolCycleLabel(resolveTreasuryPeriodForDate(attrDate)));
      }
    }
    for (const p of payments) {
      if (map.has(p.id) || !p.primaryInvoiceId) continue;
      const inv = invoiceById.get(p.primaryInvoiceId);
      const attrDate = inv?.cycleEndDate || inv?.cycleStartDate;
      if (attrDate && /^\d{4}-\d{2}-\d{2}$/.test(attrDate)) {
        addLabel(p.id, getShortSchoolCycleLabel(resolveTreasuryPeriodForDate(attrDate)));
      }
    }
    return map;
  }, [paymentAllocations, payments, invoiceById]);

  const sixCycleSeries = useMemo(() => {
    const unified = computeSchoolCycleUnifiedSummary({
      cycles: schoolCycles,
      invoices,
      payments,
      paymentAllocations,
      otherRevenues,
      expenses,
      refunds,
    });
    const orderedAsc = [...unified.rows]
      .sort((a, b) => a.period.startDate.localeCompare(b.period.startDate))
      .slice(-6);

    return orderedAsc.map((row) => {
      const cycleSessions = sessions.filter(
        (s) => s.date >= row.period.startDate && s.date <= row.period.endDate
      );
      const att = computeAttendanceStats(cycleSessions, attendances);
      return {
        key: row.period.key,
        label: row.shortLabel,
        netCashIn: row.tuitionNetOnCycle,
        attendancePct: att.attendanceRatePercent,
      };
    });
  }, [schoolCycles, invoices, payments, paymentAllocations, otherRevenues, expenses, refunds, sessions, attendances]);

  const overduePrintRows = useMemo(() => {
    const invByStu = new Map<string, typeof invoices>();
    for (const inv of invoices) {
      const arr = invByStu.get(inv.studentId);
      if (arr) arr.push(inv);
      else invByStu.set(inv.studentId, [inv]);
    }
    return students
      .map((student) => {
        const standing = evaluateStudentDebtStanding(
          invByStu.get(student.id) || [],
          today,
          lateDays,
          suspensionDays
        );
        if (standing.totalBalanceDue <= 0) return null;
        const oldestDueDate = [...standing.unpaidInvoices]
          .sort((a, b) => a.cycleEndDate.localeCompare(b.cycleEndDate))[0]
          ?.cycleEndDate;
        return {
          student,
          groupCode: groupById.get(student.groupId)?.code,
          unpaidCount: standing.unpaidInvoices.length,
          totalBalanceDue: standing.totalBalanceDue,
          isLate: standing.isLate,
          shouldBeSuspended: standing.shouldBeSuspended,
          oldestDueDate,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => b.totalBalanceDue - a.totalBalanceDue);
  }, [students, invoices, groupById, today, lateDays, suspensionDays]);

  const handlePrintOverdueList = () => {
    const html = buildOverdueListPrintHtml({
      rows: overduePrintRows,
      centerSettings,
      generatedAtAbidjan: getCurrentAbidjanDateTime(),
      filterLabel: 'Tous les élèves avec solde dû',
    });
    printHtmlViaIframe(html);
  };

  const exportStudentsCsv = () => {
    const csv = toCsvString(
      ['Matricule', 'Prénom', 'Nom', 'Niveau', 'Groupe', 'Statut', 'Début cours', 'Tuteur', 'Téléphone'],
      students.map((s) => [
        s.matricule,
        s.firstName,
        s.lastName,
        s.level,
        groupById.get(s.groupId)?.code || s.groupId,
        s.status,
        s.courseStartDate,
        s.guardianName,
        s.guardianPhone,
      ])
    );
    triggerFileDownload(`cap_savoir_eleves_${today}.csv`, csv, 'text/csv;charset=utf-8;');
    setExportMsg(`Export CSV des élèves (${students.length} ligne(s)) téléchargé.`);
  };

  const exportPaymentsCsv = () => {
    const csv = toCsvString(
      ['Reçu', 'N° cahier physique', 'Date réelle', 'Cycle(s) scolaire(s) (cycleEndDate)', 'Élève', 'Type', 'Montant encaissé (FCFA)', 'Crédit appliqué', 'Mode', 'Statut'],
      payments.map((p) => {
        const st = studentById.get(p.studentId);
        const cycleLabels = (settledCycleLabelsByPaymentId.get(p.id) || []).join(' + ') || 'Trop-perçu / non affecté';
        return [
          p.receiptNumber,
          p.paperReceipt || '',
          p.paymentDate,
          cycleLabels,
          st ? `${st.firstName} ${st.lastName} (${st.matricule})` : p.studentId,
          p.paymentType,
          p.amountCashReceived,
          p.creditApplied,
          PAYMENT_METHOD_LABELS[p.method],
          p.status,
        ];
      })
    );
    triggerFileDownload(`cap_savoir_paiements_${today}.csv`, csv, 'text/csv;charset=utf-8;');
    setExportMsg(`Export CSV des paiements (${payments.length} ligne(s)) téléchargé.`);
  };

  const exportInvoicesCsv = () => {
    const csv = toCsvString(
      ['Échéance', 'Cycle scolaire (cycleEndDate)', 'Élève', 'Niveau', 'Début cycle', 'Fin cycle', 'Date d’échéance', 'Dû', 'Payé', 'Reste', 'Statut'],
      invoices.map((i) => {
        const st = studentById.get(i.studentId);
        const cycleLabel =
          i.cycleEndDate && /^\d{4}-\d{2}-\d{2}$/.test(i.cycleEndDate)
            ? getShortSchoolCycleLabel(resolveTreasuryPeriodForDate(i.cycleEndDate))
            : '';
        return [
          i.invoiceNumber,
          cycleLabel,
          st ? `${st.firstName} ${st.lastName}` : i.studentId,
          i.levelAtGeneration,
          i.cycleStartDate,
          i.cycleEndDate,
          i.generatedDate,
          i.amountDue,
          i.amountPaid,
          i.remainingAmount,
          i.status,
        ];
      })
    );
    triggerFileDownload(`cap_savoir_echeances_${today}.csv`, csv, 'text/csv;charset=utf-8;');
    setExportMsg(`Export CSV des échéances (${invoices.length} ligne(s)) téléchargé.`);
  };

  const exportExpensesRevenuesCsv = () => {
    const csv = toCsvString(
      ['Référence', 'Nature', 'Date réelle', 'Cycle scolaire', 'Catégorie', 'Description', 'Canal', 'Montant', 'Statut'],
      [
        ...expenses.map((e) => [
          e.reference,
          'Dépense',
          e.expenseDate,
          e.expenseDate && /^\d{4}-\d{2}-\d{2}$/.test(e.expenseDate)
            ? getShortSchoolCycleLabel(resolveTreasuryPeriodForDate(e.expenseDate))
            : '',
          e.category,
          e.description,
          PAYMENT_METHOD_LABELS[e.method],
          -e.amount,
          e.status,
        ]),
        ...otherRevenues.map((r) => [
          r.reference,
          'Autre recette',
          r.revenueDate,
          r.revenueDate && /^\d{4}-\d{2}-\d{2}$/.test(r.revenueDate)
            ? getShortSchoolCycleLabel(resolveTreasuryPeriodForDate(r.revenueDate))
            : '',
          r.category,
          r.description,
          PAYMENT_METHOD_LABELS[r.method],
          r.amount,
          r.status,
        ]),
      ]
    );
    triggerFileDownload(`cap_savoir_depenses_recettes_${today}.csv`, csv, 'text/csv;charset=utf-8;');
    setExportMsg('Export CSV des dépenses & autres recettes téléchargé.');
  };

  const exportAttendanceCsv = () => {
    const sessionById = new Map(sessions.map((s) => [s.id, s]));
    const rows = attendances
      .filter((a) => a.date >= dateStart && a.date <= dateEnd)
      .sort((a, b) => b.date.localeCompare(a.date));
    const csv = toCsvString(
      ['Date', 'Groupe', 'Horaire', 'Matricule', 'Élève', 'Statut', 'Note'],
      rows.map((a) => {
        const st = studentById.get(a.studentId);
        const grp = groupById.get(a.groupId);
        const sess = sessionById.get(a.sessionId);
        return [
          a.date,
          grp ? `${grp.code} — ${grp.name}` : a.groupId,
          sess ? `${sess.startTime}-${sess.endTime}` : '',
          st?.matricule || '',
          st ? `${st.firstName} ${st.lastName}` : a.studentId,
          a.status,
          a.note || '',
        ];
      })
    );
    triggerFileDownload(`cap_savoir_presences_${dateStart}_${dateEnd}.csv`, csv, 'text/csv;charset=utf-8;');
    setExportMsg(`Export CSV des présences (${rows.length} ligne(s)) téléchargé.`);
  };

  const exportUnpaidCsv = () => {
    const csv = toCsvString(
      [
        'Matricule',
        'Élève',
        'Niveau',
        'Groupe',
        'Échéances dues',
        'Fin cycle la plus ancienne',
        'Solde dû (FCFA)',
        'Situation',
        'Tuteur',
        'Téléphone',
      ],
      overduePrintRows.map((row) => [
        row.student.matricule,
        `${row.student.firstName} ${row.student.lastName}`,
        row.student.level,
        row.groupCode || row.student.groupId,
        row.unpaidCount,
        row.oldestDueDate || '',
        row.totalBalanceDue,
        row.shouldBeSuspended ? 'Suspendu' : row.isLate ? 'En retard' : 'À jour / J-5',
        row.student.guardianName,
        row.student.guardianPhone,
      ])
    );
    triggerFileDownload(`cap_savoir_impayes_${today}.csv`, csv, 'text/csv;charset=utf-8;');
    setExportMsg(`Export CSV des impayés (${overduePrintRows.length} élève(s)) téléchargé.`);
  };

  const exportPeriodicTreasuryCsv = () => {
    const periods = listTreasuryPeriods({
      currentDate: today,
      payments,
      otherRevenues,
      expenses,
      refunds,
      cashClosings,
    });
    const csv = toCsvString(
      [
        'Période',
        'Début',
        'Fin',
        'Statut',
        'Référence clôture',
        'Solde d’ouverture (FCFA)',
        'Entrées encaissées (FCFA)',
        'Sorties payées (FCFA)',
        'Solde théorique final (FCFA)',
        'Disponible déclaré (FCFA)',
        'Écart (FCFA)',
        'Justification',
      ],
      periods.map((period) => {
        const summary = computePeriodicTreasurySummary({
          period,
          closings: cashClosings,
          payments,
          otherRevenues,
          expenses,
          refunds,
        });
        const cl = summary.closedRecord;
        return [
          period.label,
          period.startDate,
          period.endDate,
          cl ? 'Clôturée' : period.endDate < today ? 'Passée non clôturée' : 'En cours',
          cl?.reference || '',
          cl ? cl.openingCashBalance : summary.openingBalance,
          cl ? cl.totalInflows ?? cl.cashInflows : summary.totalInflows,
          cl ? cl.totalOutflows ?? cl.cashOutflows : summary.totalOutflows,
          cl ? cl.theoreticalCashBalance : summary.theoreticalClosingBalance,
          cl ? cl.countedCashBalance : '',
          cl ? cl.variance : '',
          cl?.varianceJustification || '',
        ];
      })
    );
    triggerFileDownload(`cap_savoir_tresorerie_periodique_${today}.csv`, csv, 'text/csv;charset=utf-8;');
    setExportMsg(`Export CSV de la trésorerie périodique (${periods.length} période(s)) téléchargé.`);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rapports"
        subtitle={`Du ${dateStart} au ${dateEnd}`}
        actions={
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => applyPeriodPreset('all_cycles')}
              className="cs-btn-secondary min-h-[44px] px-3 text-xs"
            >
              Tous les cycles
            </button>
            <button
              type="button"
              onClick={() => applyPeriodPreset('current_cycle')}
              className="cs-btn-secondary min-h-[44px] px-3 text-xs"
            >
              Cycle en cours
            </button>
            {previousCycle && (
              <button
                type="button"
                onClick={() => applyPeriodPreset('previous_cycle')}
                className="cs-btn-secondary min-h-[44px] px-3 text-xs"
              >
                Cycle précédent
              </button>
            )}
            <button
              type="button"
              onClick={() => applyPeriodPreset('school_year')}
              className="cs-btn-secondary min-h-[44px] px-3 text-xs"
            >
              Année scolaire {currentSchoolYear.label}
            </button>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={dateStart}
                onChange={(e) => setDateStart(e.target.value)}
                className="cs-input min-h-[44px] px-2.5 tabular-nums"
              />
              <span className="text-[#525B76]">→</span>
              <input
                type="date"
                value={dateEnd}
                onChange={(e) => setDateEnd(e.target.value)}
                className="cs-input min-h-[44px] px-2.5 tabular-nums"
              />
            </div>
          </div>
        }
      />

      {/* Unified 4-Column Financial Report KPI Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard
          label="Résultat"
          value={formatFCFA(fin.operatingResult)}
          hint="Entrées − sorties"
          tone={fin.operatingResult >= 0 ? 'teal' : 'danger'}
          icon={<TrendingUp className="w-5 h-5" />}
        />
        <StatCard
          label="Facturé"
          value={formatFCFA(fin.totalBilled)}
          tone="navy"
          icon={<Receipt className="w-5 h-5" />}
        />
        <StatCard
          label="Encaissé"
          value={formatFCFA(fin.initialCashIn + fin.complementaryCashIn)}
          hint={`Initial ${formatFCFA(fin.initialCashIn)}`}
          tone="teal"
          icon={<Wallet className="w-5 h-5" />}
        />
        <StatCard
          label="Net après remboursements"
          value={formatFCFA(fin.netTuitionCashIn)}
          hint={`Remboursé : ${formatFCFA(fin.totalRefunds)}`}
          tone="neutral"
          icon={<RotateCcw className="w-5 h-5" />}
        />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Channels + Other Revenues/Expenses */}
        <SectionCard
          title="Détail financier & canaux de paiement"
          icon={<Wallet className="w-4 h-4" />}
          bodyClassName="space-y-3 text-xs"
        >
          <div className="divide-y divide-[#DFE0E1]/70">
            <div className="py-2 flex justify-between">
              <span className="text-[#525B76]">Autres recettes validées</span>
              <strong className="tabular-nums text-[#0C7516]">{formatFCFA(fin.totalOtherRevenues)}</strong>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-[#525B76]">Dépenses validées</span>
              <strong className="tabular-nums text-rose-700">-{formatFCFA(fin.totalExpenses)}</strong>
            </div>
            <div className="py-2 flex justify-between gap-3">
              <div>
                <span className="text-[#525B76]">Taux de recouvrement écolage (période)</span>
                <p className="text-[11px] text-[#525B76]/75">Net encaissé écolage ÷ Facturé sur la période</p>
              </div>
              <strong className="tabular-nums text-[#202A55] shrink-0">
                {collectionRate !== null ? `${collectionRate}%` : '—'}
              </strong>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-[#525B76]">Créances impayées totales (toutes périodes)</span>
              <strong className="tabular-nums text-[#202A55]">{formatFCFA(fin.totalOutstandingReceivables)}</strong>
            </div>
          </div>
          <p className="font-bold text-[#202A55] pt-1">Encaissements écolage par canal (période)</p>
          <div className="rounded-xl border border-[#DFE0E1]/85 overflow-hidden divide-y divide-[#DFE0E1]/70">
            {(() => {
              const methods = Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[];
              const maxChan = Math.max(1, ...methods.map((m) => fin.cashInByMethod[m]));
              const totalChan = methods.reduce((acc, m) => acc + fin.cashInByMethod[m], 0);
              return methods.map((m) => {
                const amount = fin.cashInByMethod[m];
                const barWidth = amount > 0 ? Math.max(4, Math.round((amount / maxChan) * 100)) : 0;
                const sharePct = totalChan > 0 ? Math.round((amount / totalChan) * 100) : 0;
                const barColor =
                  m === 'especes'
                    ? 'bg-[#0C7516]'
                    : m === 'wave' || m === 'orange_money' || m === 'mtn_momo' || m === 'moov_money'
                      ? 'bg-[#F47214]'
                      : 'bg-[#202A55]';
                return (
                  <div key={m} className="px-3.5 py-2.5 bg-slate-50/90 space-y-1.5">
                    <div className="flex justify-between gap-2">
                      <span className="text-[#525B76]">{PAYMENT_METHOD_LABELS[m]}</span>
                      <span className="font-bold tabular-nums text-[#202A55]">
                        {formatFCFA(amount)}
                        {totalChan > 0 ? (
                          <span className="text-[11px] font-medium text-[#525B76] ml-1.5">
                            ({sharePct}%)
                          </span>
                        ) : null}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-200/80 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${barColor}`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        </SectionCard>

        {/* Attendance & Conversion */}
        <SectionCard
          title="Assiduité & Conversion prospects"
          icon={<Users className="w-4 h-4" />}
          bodyClassName="space-y-3 text-xs"
        >
          <div className="divide-y divide-[#DFE0E1]/70">
            <div className="py-2 flex justify-between gap-3">
              <div>
                <span className="text-[#525B76]">Taux d’assiduité global (séances annulées exclues)</span>
                <p className="text-[11px] text-[#525B76]/75">(Présents + Retards) ÷ Pointages valides</p>
              </div>
              <strong className="tabular-nums text-[#202A55] shrink-0">{attStats.attendanceRatePercent}%</strong>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-[#525B76]">Séances réalisées / prévues / annulées</span>
              <strong className="tabular-nums text-[#202A55]">
                {attStats.realizedSessions} / {attStats.plannedSessions} / {attStats.cancelledSessions}
              </strong>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-[#525B76]">Présents + retards vs absences</span>
              <strong className="tabular-nums text-[#202A55]">
                {attStats.presentCount + attStats.lateCount} vs {attStats.absentJustifiedCount + attStats.absentUnjustifiedCount}
              </strong>
            </div>
            <div className="py-2 flex justify-between gap-3">
              <div>
                <span className="text-[#525B76]">Taux de conversion prospects → élèves</span>
                <p className="text-[11px] text-[#525B76]/75">Prospects convertis ÷ Total prospects</p>
              </div>
              <strong className="tabular-nums text-[#0C7516] shrink-0">{conversionRate}%</strong>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-[#525B76]">Relances parents journalisées (période)</span>
              <strong className="tabular-nums text-[#202A55]">{reminderCountInPeriod}</strong>
            </div>
          </div>
          {groupHoursSummary.length > 0 && (
            <div className="pt-2 border-t border-[#DFE0E1]/70 space-y-1.5">
              <p className="font-bold text-[#202A55]">Volume horaire réalisé par groupe</p>
              <div className="rounded-xl border border-[#DFE0E1]/85 overflow-hidden divide-y divide-[#DFE0E1]/70">
                {groupHoursSummary.map(({ group, sessionsCount, hoursLabel }) => (
                  <div key={group.id} className="px-3.5 py-2.5 flex justify-between bg-slate-50/90 text-[#525B76]">
                    <span>
                      <span className="font-mono font-bold text-[#202A55]">{group.code}</span> — {group.name}
                      {group.teacherName ? ` (${group.teacherName})` : ''}
                    </span>
                    <span className="tabular-nums font-semibold text-[#202A55]">
                      {sessionsCount} séance(s) · {hoursLabel}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </SectionCard>
      </div>

      {/* School Cycles Financial & Attendance SVG Chart */}
      <SectionCard
        title="Évolution par cycle scolaire (écolages nets & assiduité)"
        subtitle="Écolages nets rattachés à la fin du cycle individuel (cycleEndDate) et taux de présence du cycle"
        icon={<TrendingUp className="w-4 h-4" />}
        bodyClassName="space-y-4"
      >
        {(() => {
          const maxCash = Math.max(10000, ...sixCycleSeries.map((item) => item.netCashIn));
          const svgW = 600;
          const svgH = 160;
          const padX = 34;
          const padYTop = 18;
          const padYBot = 24;
          const plotW = svgW - padX * 2;
          const plotH = svgH - padYTop - padYBot;

          const coords = sixCycleSeries.map((item, idx) => {
            const x =
              sixCycleSeries.length > 1
                ? padX + (idx / (sixCycleSeries.length - 1)) * plotW
                : padX + plotW / 2;
            const y = padYTop + plotH - (item.netCashIn / maxCash) * plotH;
            return { x, y, item };
          });

          const linePath = coords
            .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
            .join(' ');
          const areaPath =
            coords.length > 0
              ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padYTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padYTop + plotH).toFixed(1)} Z`
              : '';

          return (
            <>
              <div className="w-full overflow-hidden">
                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  className="w-full h-40 sm:h-44"
                  role="img"
                  aria-label="Graphique d'évolution des écolages nets par cycle scolaire"
                >
                  <defs>
                    <linearGradient id="cs-cash-area" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#202A55" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#202A55" stopOpacity="0.01" />
                    </linearGradient>
                  </defs>
                  {[0.25, 0.5, 0.75, 1].map((frac) => {
                    const gy = padYTop + plotH * (1 - frac);
                    return (
                      <line
                        key={frac}
                        x1={padX}
                        y1={gy}
                        x2={svgW - padX}
                        y2={gy}
                        stroke="#E2E8F0"
                        strokeDasharray="3 3"
                        strokeWidth="1"
                      />
                    );
                  })}
                  <line
                    x1={padX}
                    y1={padYTop + plotH}
                    x2={svgW - padX}
                    y2={padYTop + plotH}
                    stroke="#CBD5E1"
                    strokeWidth="1"
                  />
                  {areaPath && <path d={areaPath} fill="url(#cs-cash-area)" />}
                  {linePath && (
                    <path
                      d={linePath}
                      fill="none"
                      stroke="#202A55"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {coords.map(({ x, y, item }) => (
                    <g key={item.key}>
                      <circle cx={x} cy={y} r="4.5" fill="#F47214" stroke="#ffffff" strokeWidth="1.5" />
                      <text
                        x={x}
                        y={svgH - 6}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight="600"
                        fill="#525B76"
                      >
                        {item.label}
                      </text>
                    </g>
                  ))}
                </svg>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                {sixCycleSeries.map((m) => (
                  <div key={m.key} className="cs-inset px-3 py-2 space-y-0.5 tabular-nums">
                    <p className="font-bold text-[#202A55]">{m.label}</p>
                    <p className="font-extrabold text-[#202A55]">{formatFCFA(m.netCashIn)}</p>
                    <p className="text-[11px] font-semibold text-[#0C7516]">
                      Assiduité : {m.attendancePct}%
                    </p>
                  </div>
                ))}
              </div>
            </>
          );
        })()}
      </SectionCard>

      {/* Manual Exports & Printable Reports (collapsed by default on mobile) */}
      <Disclosure
        title="Exports & impressions"
        subtitle="Listes A4, fichiers CSV et sauvegarde complète"
        icon={<Download className="w-4 h-4" />}
      >
        {exportMsg && (
          <BannerAlert
            tone={/échec|erreur/i.test(exportMsg) ? 'danger' : 'info'}
            onClose={() => setExportMsg(null)}
          >
            {exportMsg}
          </BannerAlert>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            {
              key: 'students',
              title: 'Élèves (CSV)',
              desc: 'Liste complète, niveaux et tuteurs',
              tone: 'bg-[#F0F4FD] text-[#063199]',
              icon: <Users className="w-4 h-4" />,
              onClick: exportStudentsCsv,
            },
            {
              key: 'invoices',
              title: 'Échéances (CSV)',
              desc: 'Cycles scolaires (cycleEndDate), montants dus et payés',
              tone: 'bg-[#F0F4FD] text-[#202A55]',
              icon: <Receipt className="w-4 h-4" />,
              onClick: exportInvoicesCsv,
            },
            {
              key: 'payments',
              title: 'Paiements (CSV)',
              desc: 'Reçus, canaux et statuts validés',
              tone: 'bg-[#E6F6E8] text-[#0C7516]',
              icon: <Wallet className="w-4 h-4" />,
              onClick: exportPaymentsCsv,
            },
            {
              key: 'expenses',
              title: 'Dépenses & Recettes (CSV)',
              desc: 'Autres entrées et sorties de caisse',
              tone: 'bg-[#FFF3E6] text-[#B84A00]',
              icon: <FileSpreadsheet className="w-4 h-4" />,
              onClick: exportExpensesRevenuesCsv,
            },
            {
              key: 'attendance',
              title: 'Présences (CSV)',
              desc: `Pointages du ${dateStart} au ${dateEnd}`,
              tone: 'bg-[#E6F6E8] text-[#0C7516]',
              icon: <FileSpreadsheet className="w-4 h-4" />,
              onClick: exportAttendanceCsv,
            },
            {
              key: 'unpaid',
              title: 'Impayés (CSV)',
              desc: `${overduePrintRows.length} élève(s) avec solde dû`,
              tone: 'bg-[#FEF2F2] text-[#B42318]',
              icon: <FileSpreadsheet className="w-4 h-4" />,
              onClick: exportUnpaidCsv,
            },
            {
              key: 'treasury',
              title: 'Trésorerie 20 → 20 (CSV)',
              desc: 'Historique périodique et clôtures',
              tone: 'bg-[#F0F4FD] text-[#202A55]',
              icon: <TrendingUp className="w-4 h-4" />,
              onClick: exportPeriodicTreasuryCsv,
            },
            {
              key: 'print-overdue',
              title: `Imprimer les impayés (${overduePrintRows.length})`,
              desc: 'État A4 prêt pour impression',
              tone: 'bg-[#F5F6F9] text-[#202A55]',
              icon: <Printer className="w-4 h-4" />,
              onClick: handlePrintOverdueList,
            },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              className="rounded-xl border border-[#DFE0E1] bg-white hover:border-[#5288EE]/60 hover:bg-[#F5F6F9]/60 p-3.5 flex items-center gap-3 text-left transition-colors cursor-pointer min-h-[64px]"
            >
              <span className={`w-10 h-10 rounded-xl inline-flex items-center justify-center shrink-0 ${item.tone}`}>
                {item.icon}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#202A55] truncate">{item.title}</p>
                <p className="text-[11px] text-[#525B76] truncate mt-0.5">{item.desc}</p>
              </div>
            </button>
          ))}
          <button
            type="button"
            onClick={async () => {
              try {
                await downloadFullJsonBackup();
                setExportMsg('Export complet signé SHA-256 (JSON) téléchargé.');
              } catch (err) {
                setExportMsg(err instanceof Error ? err.message : 'Échec de l’export JSON.');
              }
            }}
            className="cs-btn-cta min-h-[64px] px-4 text-xs justify-start gap-3"
          >
            <span className="w-10 h-10 rounded-xl bg-[#202A55]/12 text-[#202A55] inline-flex items-center justify-center shrink-0">
              <Download className="w-4 h-4" />
            </span>
            <div className="min-w-0 text-left">
              <p className="font-extrabold leading-tight">Export complet (JSON)</p>
              <p className="text-[11px] font-semibold text-[#202A55]/80 mt-0.5">Signé SHA-256</p>
            </div>
          </button>
        </div>
      </Disclosure>
    </div>
  );
};
