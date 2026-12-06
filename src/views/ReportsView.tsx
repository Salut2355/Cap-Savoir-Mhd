import React, { useMemo, useState } from 'react';
import { BarChart3, Download, FileSpreadsheet } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { addDaysToIsoDate, formatFCFA, getCurrentAbidjanDate } from '../engine/abidjanDate';
import {
  computeCollectionRatePercent,
  computeFinancialReport,
  PAYMENT_METHOD_LABELS,
} from '../engine/financeEngine';
import { computeAttendanceStats } from '../engine/groupEngine';
import { toCsvString, triggerFileDownload } from '../lib/driveBackup';
import type { PaymentMethod } from '../types/domain';

export const ReportsView: React.FC = () => {
  const {
    students,
    groups,
    sessions,
    attendances,
    invoices,
    payments,
    refunds,
    expenses,
    otherRevenues,
    prospects,
    parentReminders,
    downloadFullJsonBackup,
  } = useCapSavoir();

  const today = getCurrentAbidjanDate();
  const [dateStart, setDateStart] = useState(`${today.slice(0, 7)}-01`);
  const [dateEnd, setDateEnd] = useState(today);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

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

  const applyPeriodPreset = (preset: 'this_month' | 'last_month' | 'last_7' | 'year') => {
    if (preset === 'this_month') {
      setDateStart(`${today.slice(0, 7)}-01`);
      setDateEnd(today);
      return;
    }
    if (preset === 'last_7') {
      setDateStart(addDaysToIsoDate(today, -6));
      setDateEnd(today);
      return;
    }
    if (preset === 'year') {
      setDateStart(`${today.slice(0, 4)}-01-01`);
      setDateEnd(today);
      return;
    }
    const year = Number(today.slice(0, 4));
    const month = Number(today.slice(5, 7));
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonth = month === 1 ? 12 : month - 1;
    const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
    const mm = String(prevMonth).padStart(2, '0');
    setDateStart(`${prevYear}-${mm}-01`);
    setDateEnd(`${prevYear}-${mm}-${String(lastDay).padStart(2, '0')}`);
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
      ['Reçu', 'Date', 'Élève', 'Type', 'Montant encaissé (FCFA)', 'Crédit appliqué', 'Mode', 'Statut'],
      payments.map((p) => {
        const st = studentById.get(p.studentId);
        return [
          p.receiptNumber,
          p.paymentDate,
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
      ['Échéance', 'Élève', 'Niveau', 'Début cycle', 'Fin cycle', 'Date d’échéance', 'Dû', 'Payé', 'Reste', 'Statut'],
      invoices.map((i) => {
        const st = studentById.get(i.studentId);
        return [
          i.invoiceNumber,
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
      ['Référence', 'Nature', 'Date', 'Catégorie', 'Description', 'Canal', 'Montant', 'Statut'],
      [
        ...expenses.map((e) => [
          e.reference,
          'Dépense',
          e.expenseDate,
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#172B46] text-white flex items-center justify-center shrink-0 shadow-xs">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-[#172B46] tracking-tight">Rapports & Exports</h1>
            <p className="text-xs text-[#29445F] mt-0.5">
              Distinction stricte entre facturé, encaissé initial, complémentaire, remboursements, dépenses et résultat d’exploitation.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => applyPeriodPreset('this_month')}
            className="cs-btn min-h-[44px] sm:min-h-[38px] border border-[#29445F]/25 bg-white px-3 text-[#172B46] hover:bg-[#DCE8F0]/40"
          >
            Ce mois
          </button>
          <button
            type="button"
            onClick={() => applyPeriodPreset('last_month')}
            className="cs-btn min-h-[44px] sm:min-h-[38px] border border-[#29445F]/25 bg-white px-3 text-[#29445F] hover:bg-[#DCE8F0]/40"
          >
            Mois dernier
          </button>
          <button
            type="button"
            onClick={() => applyPeriodPreset('last_7')}
            className="cs-btn min-h-[44px] sm:min-h-[38px] border border-[#29445F]/25 bg-white px-3 text-[#29445F] hover:bg-[#DCE8F0]/40"
          >
            7 derniers jours
          </button>
          <button
            type="button"
            onClick={() => applyPeriodPreset('year')}
            className="cs-btn min-h-[44px] sm:min-h-[38px] border border-[#29445F]/25 bg-white px-3 text-[#29445F] hover:bg-[#DCE8F0]/40"
          >
            Année
          </button>
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={dateStart}
              onChange={(e) => setDateStart(e.target.value)}
              className="cs-input min-h-[44px] sm:min-h-[38px] px-2.5 tabular-nums"
            />
            <span className="text-[#29445F]">→</span>
            <input
              type="date"
              value={dateEnd}
              onChange={(e) => setDateEnd(e.target.value)}
              className="cs-input min-h-[44px] sm:min-h-[38px] px-2.5 tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Unified 4-Column Financial Report Ledger */}
      <section className="cs-panel grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#172B46]/10 overflow-hidden">
        <div className="p-5 bg-[#DCE8F0]/45">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#172B46]">
            Résultat d’exploitation
          </span>
          <p
            className={`text-2xl font-extrabold tabular-nums mt-2 tracking-tight ${
              fin.operatingResult >= 0 ? 'text-[#27856F]' : 'text-rose-700'
            }`}
          >
            {formatFCFA(fin.operatingResult)}
          </p>
          <p className="text-[11px] text-[#29445F] mt-1">Net + autres recettes − dépenses</p>
        </div>
        <div className="p-5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#29445F]">
            Total facturé (période)
          </span>
          <p className="text-xl font-bold text-[#172B46] tabular-nums mt-2">{formatFCFA(fin.totalBilled)}</p>
        </div>
        <div className="p-5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#29445F]">
            Encaissé initial / Complémentaire
          </span>
          <p className="text-xl font-bold text-[#27856F] tabular-nums mt-2">
            {formatFCFA(fin.initialCashIn)} / {formatFCFA(fin.complementaryCashIn)}
          </p>
        </div>
        <div className="p-5 bg-[#E9E5F2]/35">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#29445F]">
            Remboursements / Net écolage
          </span>
          <p className="text-xl font-bold text-[#172B46] tabular-nums mt-2">
            -{formatFCFA(fin.totalRefunds)} / {formatFCFA(fin.netTuitionCashIn)}
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Channels + Other Revenues/Expenses */}
        <div className="cs-panel overflow-hidden text-xs">
          <div className="px-5 py-3.5 bg-[#172B46] text-white flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">Détail financier & canaux de paiement</h2>
          </div>
          <div className="p-5 space-y-3">
            <div className="divide-y divide-[#172B46]/10">
              <div className="py-2 flex justify-between">
                <span className="text-[#29445F]">Autres recettes validées</span>
                <strong className="tabular-nums text-[#27856F]">{formatFCFA(fin.totalOtherRevenues)}</strong>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-[#29445F]">Dépenses validées</span>
                <strong className="tabular-nums text-rose-700">-{formatFCFA(fin.totalExpenses)}</strong>
              </div>
              <div className="py-2 flex justify-between gap-3">
                <div>
                  <span className="text-[#29445F]">Taux de recouvrement écolage (période)</span>
                  <p className="text-[11px] text-[#29445F]/75">Net encaissé écolage ÷ Facturé sur la période</p>
                </div>
                <strong className="tabular-nums text-[#172B46] shrink-0">
                  {collectionRate !== null ? `${collectionRate}%` : '—'}
                </strong>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-[#29445F]">Créances impayées totales (toutes périodes)</span>
                <strong className="tabular-nums text-[#172B46]">{formatFCFA(fin.totalOutstandingReceivables)}</strong>
              </div>
            </div>
            <p className="font-bold text-[#172B46] pt-1">Encaissements écolage par canal (période)</p>
            <div className="rounded-xl border border-[#172B46]/10 overflow-hidden divide-y divide-[#172B46]/10">
              {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                <div key={m} className="px-3.5 py-2 flex justify-between bg-[#F5F4F0]/55">
                  <span className="text-[#29445F]">{PAYMENT_METHOD_LABELS[m]}</span>
                  <span className="font-bold tabular-nums text-[#172B46]">{formatFCFA(fin.cashInByMethod[m])}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Attendance & Conversion */}
        <div className="cs-panel overflow-hidden text-xs">
          <div className="px-5 py-3.5 bg-[#29445F] text-white flex items-center justify-between">
            <h2 className="text-sm font-bold text-white">Assiduité & Conversion prospects</h2>
          </div>
          <div className="p-5 space-y-3">
            <div className="divide-y divide-[#172B46]/10">
              <div className="py-2 flex justify-between gap-3">
                <div>
                  <span className="text-[#29445F]">Taux d’assiduité global (séances annulées exclues)</span>
                  <p className="text-[11px] text-[#29445F]/75">(Présents + Retards) ÷ Pointages valides</p>
                </div>
                <strong className="tabular-nums text-[#172B46] shrink-0">{attStats.attendanceRatePercent}%</strong>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-[#29445F]">Séances réalisées / prévues / annulées</span>
                <strong className="tabular-nums text-[#172B46]">
                  {attStats.realizedSessions} / {attStats.plannedSessions} / {attStats.cancelledSessions}
                </strong>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-[#29445F]">Présents + retards vs absences</span>
                <strong className="tabular-nums text-[#172B46]">
                  {attStats.presentCount + attStats.lateCount} vs {attStats.absentJustifiedCount + attStats.absentUnjustifiedCount}
                </strong>
              </div>
              <div className="py-2 flex justify-between gap-3">
                <div>
                  <span className="text-[#29445F]">Taux de conversion prospects → élèves</span>
                  <p className="text-[11px] text-[#29445F]/75">Prospects convertis ÷ Total prospects</p>
                </div>
                <strong className="tabular-nums text-[#27856F] shrink-0">{conversionRate}%</strong>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-[#29445F]">Relances parents journalisées (période)</span>
                <strong className="tabular-nums text-[#172B46]">{reminderCountInPeriod}</strong>
              </div>
            </div>
            {groupHoursSummary.length > 0 && (
              <div className="pt-2 border-t border-[#172B46]/10 space-y-1.5">
                <p className="font-bold text-[#172B46]">Volume horaire réalisé par groupe</p>
                <div className="rounded-xl border border-[#172B46]/10 overflow-hidden divide-y divide-[#172B46]/10">
                  {groupHoursSummary.map(({ group, sessionsCount, hoursLabel }) => (
                    <div key={group.id} className="px-3.5 py-2 flex justify-between bg-[#F5F4F0]/55 text-[#29445F]">
                      <span>
                        <span className="font-mono font-bold text-[#172B46]">{group.code}</span> — {group.name}
                        {group.teacherName ? ` (${group.teacherName})` : ''}
                      </span>
                      <span className="tabular-nums font-semibold text-[#172B46]">
                        {sessionsCount} séance(s) · {hoursLabel}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Manual Exports (CSV + Full JSON without secrets) */}
      <div className="cs-panel p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#172B46]">Exports manuels (CSV Excel & JSON intégral)</h2>
          <p className="text-xs text-[#29445F] mt-0.5">
            Les fichiers exportés ne contiennent aucun jeton d’authentification ni secret technique.
          </p>
        </div>
        {exportMsg && (
          <div className="cs-info-box px-3.5 py-2.5 text-xs flex items-center justify-between gap-2">
            <span>{exportMsg}</span>
            <button
              type="button"
              onClick={() => setExportMsg(null)}
              className="font-bold text-[#172B46] cursor-pointer"
            >
              Fermer
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={exportStudentsCsv}
            className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#27856F]" /> Élèves (CSV)
          </button>
          <button
            type="button"
            onClick={exportInvoicesCsv}
            className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#27856F]" /> Échéances (CSV)
          </button>
          <button
            type="button"
            onClick={exportPaymentsCsv}
            className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#27856F]" /> Paiements (CSV)
          </button>
          <button
            type="button"
            onClick={exportExpensesRevenuesCsv}
            className="cs-btn min-h-[44px] border border-[#29445F]/25 bg-white px-4 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#27856F]" /> Dépenses & Recettes (CSV)
          </button>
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
            className="cs-btn-cta min-h-[44px] px-4 text-xs"
          >
            <Download className="w-4 h-4" /> Export complet signé SHA-256 (JSON)
          </button>
        </div>
      </div>
    </div>
  );
};
