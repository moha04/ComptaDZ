import React, { useMemo, useState } from 'react';
import {
  AccountSCF,
  AssetsInventoryFxWorkspaceState,
  CompanyInfo,
  Contact,
  FiscalYearRecord,
  JournalDefinition,
  JournalEntry,
  Language,
  LiasseData,
} from '../types';
import {
  computeAccountBalanceSummaries,
  computeAuxiliarySummaries,
  getJournalDisplayLabel,
  inferJournalCode,
} from '../utils/accountingBooks';
import {
  buildCarryForwardOpeningEntry,
  buildProfitAndLossClosingEntry,
  computeAnalyticalBalance,
  computeCessationBalanceSheet,
  computeIndirectCashFlow,
  ensureFiscalYearsList,
  exportAuxiliaryBalanceToExcel,
  exportBoalPublicationExcel,
  exportCessationBalanceToExcel,
} from '../utils/reportsClosingEngine';
import { verifyTrialBalance } from '../utils/reconciliationEngine';
import { tr } from '../utils/i18n';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lock,
  Printer,
  Unlock,
} from 'lucide-react';

interface Props {
  lang: Language;
  company: CompanyInfo;
  entries: JournalEntry[];
  journals: JournalDefinition[];
  accounts: AccountSCF[];
  contacts: Contact[];
  liasseData: LiasseData | null;
  opsState: AssetsInventoryFxWorkspaceState;
  onUpdateCompanyFiscalYear: (year: string) => void;
  onUpdateOpsState: (
    updater: (prev: AssetsInventoryFxWorkspaceState) => AssetsInventoryFxWorkspaceState
  ) => void;
  onPostEntry: (entry: JournalEntry, note: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

type SubTab = 'print' | 'statements' | 'closing';
type PrintDocType = 'journals' | 'grand_livre' | 'bal_generale' | 'bal_auxiliaire' | 'bal_analytique' | 'bilan_cessation';

export const ReportsPrintClosingPanel: React.FC<Props> = ({
  lang,
  company,
  entries,
  journals,
  accounts,
  contacts,
  liasseData,
  opsState,
  onUpdateCompanyFiscalYear,
  onUpdateOpsState,
  onPostEntry,
  onNotify,
}) => {
  const isRTL = lang === 'ar';
  const [subTab, setSubTab] = useState<SubTab>('print');

  // ---- PRINT CENTER STATE ----
  const [printDoc, setPrintDoc] = useState<PrintDocType>('bal_generale');
  const [journalFilter, setJournalFilter] = useState<string>('all');
  const [accountFilter, setAccountFilter] = useState<string>('');
  const [yearFilter, setYearFilter] = useState<string>(company.fiscalYear);

  // ---- CESSATION / LIQUIDATION DGI BALANCE SHEET STATE ----
  const [cessationDate, setCessationDate] = useState<string>(`${company.fiscalYear}-12-31`);
  const [taxDirectionName, setTaxDirectionName] = useState<string>(
    'Direction des Impôts de Wilaya / CDI / Inspection des Impôts'
  );
  const [cessationReason, setCessationReason] = useState<string>(
    "Cessation définitive d'activité & Clôture de liquidation"
  );
  const [liquidatorName, setLiquidatorName] = useState<string>('Le Gérant / Liquidateur');

  const cessationBalance = useMemo(
    () =>
      computeCessationBalanceSheet({
        entries,
        cessationDate,
      }),
    [entries, cessationDate]
  );

  const scopedEntries = useMemo(
    () =>
      entries.filter(
        (e) =>
          (!yearFilter || yearFilter === 'all' || (e.date || '').startsWith(yearFilter)) &&
          (journalFilter === 'all' || inferJournalCode(e) === journalFilter)
      ),
    [entries, yearFilter, journalFilter]
  );

  const generalBalance = useMemo(
    () => computeAccountBalanceSummaries(scopedEntries, accounts, lang),
    [scopedEntries, accounts, lang]
  );

  const auxBalance = useMemo(
    () => computeAuxiliarySummaries(scopedEntries, contacts),
    [scopedEntries, contacts]
  );

  const analyticalBalance = useMemo(
    () => computeAnalyticalBalance(scopedEntries, accounts, lang),
    [scopedEntries, accounts, lang]
  );

  // ---- FINANCIAL STATEMENTS (INDIRECT CASH FLOW + BOAL) ----
  const cashFlowIndirect = useMemo(
    () => computeIndirectCashFlow(entries, company.fiscalYear, liasseData),
    [entries, company.fiscalYear, liasseData]
  );

  // ---- FISCAL YEAR CLOSING & EARLY NEXT-YEAR OPENING ----
  const fiscalYears = useMemo(
    () => ensureFiscalYearsList(opsState.fiscalYears, company.fiscalYear),
    [opsState.fiscalYears, company.fiscalYear]
  );
  const currentYearRecord = fiscalYears.find((y) => y.year === company.fiscalYear);
  const nextYearNum = String((parseInt(company.fiscalYear, 10) || 2025) + 1);
  const [carryForwardOnOpen, setCarryForwardOnOpen] = useState(true);
  const trialAudit = useMemo(() => verifyTrialBalance(scopedEntries, accounts, lang), [scopedEntries, accounts, lang]);

  const handleOpenNextYearEarly = () => {
    const existingNext = fiscalYears.find((y) => y.year === nextYearNum);
    let openingId: string | undefined;
    if (carryForwardOnOpen) {
      const carry = buildCarryForwardOpeningEntry(
        entries,
        company.fiscalYear,
        nextYearNum,
        accounts,
        lang
      );
      if (carry) {
        openingId = carry.id;
        onPostEntry(carry, `Ouverture anticipée ${nextYearNum} avec à-nouveaux`);
      }
    }

    const updatedYears: FiscalYearRecord[] = existingNext
      ? fiscalYears.map((y) =>
          y.year === nextYearNum
            ? { ...y, status: 'open', openingCarryForwardEntryId: openingId || y.openingCarryForwardEntryId }
            : y
        )
      : [
          ...fiscalYears,
          {
            year: nextYearNum,
            status: 'open',
            openedAt: new Date().toISOString().slice(0, 10),
            openingCarryForwardEntryId: openingId,
            notes: `Ouvert avant clôture définitive de ${company.fiscalYear}`,
          },
        ];

    onUpdateOpsState((prev) => ({
      ...prev,
      fiscalYears: ensureFiscalYearsList(updatedYears, company.fiscalYear),
    }));
    onUpdateCompanyFiscalYear(nextYearNum);
    onNotify(
      'success',
      tr(
        lang,
        `Exercice ${nextYearNum} ouvert (exercice ${company.fiscalYear} conservé ouvert pour ajustements).`,
        `تم فتح السنة المالية ${nextYearNum} مع إبقاء السنة ${company.fiscalYear} مفتوحة للتسويات.`,
        `Fiscal year ${nextYearNum} opened while keeping ${company.fiscalYear} open.`
      )
    );
  };

  const handleCloseActiveYear = () => {
    const closing = buildProfitAndLossClosingEntry(entries, company.fiscalYear, lang);
    if (closing.entry) {
      onPostEntry(closing.entry, `Clôture annuelle P&L ${company.fiscalYear}`);
    }
    const carry = buildCarryForwardOpeningEntry(
      closing.entry ? [closing.entry, ...entries] : entries,
      company.fiscalYear,
      nextYearNum,
      accounts,
      lang
    );
    if (carry) {
      onPostEntry(carry, `Report définitif des soldes à-nouveaux vers ${nextYearNum}`);
    }

    const nowIso = new Date().toISOString().slice(0, 10);
    const updated = fiscalYears.map((y) =>
      y.year === company.fiscalYear
        ? {
            ...y,
            status: 'closed' as const,
            closedAt: nowIso,
            closingEntryId: closing.entry?.id,
          }
        : y
    );
    if (!updated.some((y) => y.year === nextYearNum)) {
      updated.push({
        year: nextYearNum,
        status: 'open',
        openedAt: nowIso,
        openingCarryForwardEntryId: carry?.id,
      });
    }

    onUpdateOpsState((prev) => ({
      ...prev,
      fiscalYears: updated,
    }));
    onUpdateCompanyFiscalYear(nextYearNum);
    onNotify(
      'success',
      tr(
        lang,
        `Exercice ${company.fiscalYear} clôturé (Résultat ${closing.netResult.toLocaleString()} DZD) et bascule vers ${nextYearNum}.`,
        `تم إقفال السنة ${company.fiscalYear} (النتيجة ${closing.netResult.toLocaleString()} دج) والانتقال إلى ${nextYearNum}.`,
        `Fiscal year ${company.fiscalYear} closed and rolled over to ${nextYearNum}.`
      )
    );
  };

  return (
    <div dir={isRTL ? 'rtl' : 'ltr'} className="space-y-6">
      {/* Header & Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            {tr(
              lang,
              'Impression Légale, États Financiers & Clôture Exercice',
              'قوائم الطباعة، القوائم المالية وإقفال السنة المالية',
              'Legal Print Center, Financial Statements & Year Closing'
            )}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(
              lang,
              'Journaux · Grand Livre · Balances (Générale, Auxiliaire, Analytique) · Flux Indirects & BOAL · Ouverture anticipée N+1.',
              'اليوميات · دفتر الأستاذ · ميزان المراجعة (عام، مساعد، تحليلي) · التدفقات النقدية (الطريقة غير المباشرة) و BOAL · فتح السنة الجديدة مبكراً.',
              'Journals · General Ledger · General/Auxiliary/Analytical Balances · Indirect Cash Flow & BOAL Excel · Early Year Opening.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'print', label: tr(lang, 'Centre d’Impression', 'قوائم الطباعة', 'Print Center') },
              { id: 'statements', label: tr(lang, 'États & TFT Indirect + BOAL', 'القوائم المالية و BOAL', 'Statements & BOAL') },
              { id: 'closing', label: tr(lang, 'Clôture & Exercice N+1', 'إقفال وفتح السنة', 'Closing & Early Year') },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === t.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: PRINT CENTER (JOURNAUX, GRAND LIVRE, 3 BALANCES)               */}
      {/* ===================================================================== */}
      {subTab === 'print' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={printDoc}
                onChange={(e) => setPrintDoc(e.target.value as PrintDocType)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold"
              >
                <option value="journals">{tr(lang, '1. Journaux Auxiliaires', '1. طباعة اليوميات', '1. Subsidiary Journals')}</option>
                <option value="grand_livre">{tr(lang, '2. Grand Livre Général', '2. دفتر الأستاذ العام', '2. General Ledger')}</option>
                <option value="bal_generale">{tr(lang, '3a. Balance Générale', '3أ. ميزان المراجعة العام', '3a. General Trial Balance')}</option>
                <option value="bal_auxiliaire">{tr(lang, '3b. Balance Auxiliaire (Tiers)', '3ب. ميزان المراجعة المساعد', '3b. Auxiliary Balance')}</option>
                <option value="bal_analytique">{tr(lang, '3c. Balance Analytique (Cl. 6/7)', '3ج. ميزان المراجعة التحليلي', '3c. Analytical Balance')}</option>
                <option value="bilan_cessation">{tr(lang, '4. Bilan de Cessation / Liquidation (DGI)', '4. ميزانية التوقف عن النشاط / التصفية (الضرائب)', '4. Cessation / Liquidation Balance Sheet (Tax Direction)')}</option>
              </select>

              {printDoc !== 'bilan_cessation' && (
                <select
                  value={yearFilter}
                  onChange={(e) => setYearFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                >
                  <option value="all">{tr(lang, 'Tous exercices', 'كل السنوات', 'All Years')}</option>
                  {fiscalYears.map((y) => (
                    <option key={y.year} value={y.year}>
                      {y.year}
                    </option>
                  ))}
                </select>
              )}

              {printDoc === 'bilan_cessation' && (
                <>
                  <input
                    type="date"
                    value={cessationDate}
                    onChange={(e) => setCessationDate(e.target.value)}
                    title={tr(lang, 'Date effet cessation', 'تاريخ التوقف عن النشاط', 'Cessation effective date')}
                    className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={taxDirectionName}
                    onChange={(e) => setTaxDirectionName(e.target.value)}
                    placeholder={tr(lang, 'Direction / Inspection DGI', 'مديرية / مفتشية الضرائب', 'Tax Direction / Office')}
                    className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs w-56"
                  />
                  <input
                    type="text"
                    value={liquidatorName}
                    onChange={(e) => setLiquidatorName(e.target.value)}
                    placeholder={tr(lang, 'Liquidateur / Gérant', 'المصفي / المسير', 'Liquidator / Manager')}
                    className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs w-44"
                  />
                </>
              )}

              {printDoc === 'journals' && (
                <select
                  value={journalFilter}
                  onChange={(e) => setJournalFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                >
                  <option value="all">{tr(lang, 'Tous journaux', 'كل اليوميات', 'All Journals')}</option>
                  {journals.map((j) => (
                    <option key={j.code} value={j.code}>
                      {j.code} · {getJournalDisplayLabel(j, lang)}
                    </option>
                  ))}
                </select>
              )}

              {printDoc === 'grand_livre' && (
                <input
                  type="text"
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value)}
                  placeholder={tr(lang, 'Préfixe compte (ex: 411)', 'بادئة الحساب (مثال 411)', 'Account prefix (e.g. 411)')}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono w-44"
                />
              )}
            </div>

            <div className="flex items-center gap-2">
              {printDoc === 'bal_auxiliaire' && (
                <button
                  type="button"
                  onClick={() => exportAuxiliaryBalanceToExcel(scopedEntries, contacts, yearFilter)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Excel
                </button>
              )}
              {printDoc === 'bilan_cessation' && (
                <button
                  type="button"
                  onClick={() => {
                    exportCessationBalanceToExcel({
                      company,
                      report: cessationBalance,
                      taxDirectionName,
                      cessationReason,
                      liquidatorName,
                    });
                    onNotify(
                      'success',
                      tr(
                        lang,
                        'Bilan de cessation DGI exporté en Excel.',
                        'تم تصدير ميزانية التوقف عن النشاط لمديرية الضرائب بصيغة Excel.',
                        'Tax Direction cessation balance sheet exported to Excel.'
                      )
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel (DGI)
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-black rounded-lg"
              >
                <Printer className="w-3.5 h-3.5" />
                {tr(lang, 'Imprimer / PDF', 'طباعة / PDF', 'Print / PDF')}
              </button>
            </div>
          </div>

          {/* Printable Document Surface */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between border-b border-slate-200 pb-3 text-xs">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {printDoc === 'journals'
                    ? tr(lang, 'Livre Journal Auxiliaire SCF', 'دفتر اليومية المساعد SCF', 'Subsidiary Journal Book')
                    : printDoc === 'grand_livre'
                    ? tr(lang, 'Grand Livre Général des Comptes', 'دفتر الأستاذ العام للحسابات', 'General Ledger')
                    : printDoc === 'bal_generale'
                    ? tr(lang, 'Balance Générale des Comptes (Classes 1 à 7)', 'ميزان المراجعة العام (الأصناف 1 إلى 7)', 'General Trial Balance (Classes 1–7)')
                    : printDoc === 'bal_auxiliaire'
                    ? tr(lang, 'Balance Auxiliaire Clients & Fournisseurs', 'ميزان المراجعة المساعد للزبائن والموردين', 'Auxiliary Trial Balance')
                    : printDoc === 'bal_analytique'
                    ? tr(lang, 'Balance Analytique d’Exploitation (Classes 6 & 7)', 'ميزان المراجعة التحليلي للاستغلال (6 و 7)', 'Analytical Trial Balance (Classes 6 & 7)')
                    : tr(lang, 'Bilan de Cessation d’Activité & Liquidation (Destiné à la Direction des Impôts — DGI)', 'ميزانية التوقف عن النشاط وإقفال التصفية (موجهة لمديرية الضرائب DGI)', 'Cessation of Activity & Liquidation Balance Sheet (For Tax Direction — DGI)')}
                </h2>
                <p className="text-slate-500">
                  {company.name} · NIF {company.nif} · RC {company.rc} · AI {company.ai} ·{' '}
                  {printDoc === 'bilan_cessation'
                    ? `${tr(lang, 'Arrêté de cessation au', 'موقوفة بتاريخ', 'As of cessation date')} ${cessationDate}`
                    : `${tr(lang, 'Exercice', 'السنة المالية', 'FY')} ${yearFilter}`}
                </p>
              </div>
              <span className="font-mono text-slate-500">
                {tr(lang, 'Édition', 'تاريخ الطباعة', 'Printed')}: {new Date().toISOString().slice(0, 10)}
              </span>
            </div>

            {printDoc === 'journals' && (
              <div className="overflow-x-auto">
                <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold">
                    <tr>
                      <th className="px-3 py-2">{tr(lang, 'Date / Jnl', 'التاريخ / اليومية', 'Date / Jnl')}</th>
                      <th className="px-3 py-2">{tr(lang, 'Compte', 'الحساب', 'Account')}</th>
                      <th className="px-3 py-2">{tr(lang, 'Libellé', 'البيان', 'Description')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Débit', 'مدين', 'Debit')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Crédit', 'دائن', 'Credit')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {scopedEntries.flatMap((e) =>
                      e.lines.map((l) => (
                        <tr key={`${e.id}_${l.id}`}>
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            {e.date} · {inferJournalCode(e)} · F{e.folioNumber ?? 1}
                          </td>
                          <td className="px-3 py-2 font-mono">
                            {l.accountCode} {l.auxiliaryCode ? `/${l.auxiliaryCode}` : ''}
                          </td>
                          <td className="px-3 py-2">{e.description} — {l.accountName}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {l.debit ? l.debit.toLocaleString(undefined, { minimumFractionDigits: 2 }) : ''}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {l.credit ? l.credit.toLocaleString(undefined, { minimumFractionDigits: 2 }) : ''}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {printDoc === 'grand_livre' && (
              <div className="space-y-4">
                {generalBalance.rows
                  .filter(
                    (r) =>
                      r.movementCount > 0 &&
                      (!accountFilter.trim() || r.code.startsWith(accountFilter.trim()))
                  )
                  .map((r) => (
                    <div key={r.code} className="border border-slate-200 rounded-lg overflow-hidden">
                      <div className="bg-slate-50 px-3 py-2 flex justify-between text-xs font-bold">
                        <span>
                          {r.code} — {r.label}
                        </span>
                        <span className="font-mono tabular-nums">
                          {tr(lang, 'Solde :', 'الرصيد:', 'Balance:')}{' '}
                          {r.sldDebit > 0
                            ? `${r.sldDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })} D`
                            : `${r.sldCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })} C`}
                        </span>
                      </div>
                      <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                        <tbody className="divide-y divide-slate-100">
                          {r.movements.map((m) => (
                            <tr key={`${m.entryId}_${m.lineId}`}>
                              <td className="px-3 py-1.5 font-mono w-28">{m.date}</td>
                              <td className="px-3 py-1.5 font-mono w-16">{m.journalCode}</td>
                              <td className="px-3 py-1.5">{m.description}</td>
                              <td className="px-3 py-1.5 text-right font-mono tabular-nums w-28">
                                {m.debit > 0 ? m.debit.toLocaleString(undefined, { minimumFractionDigits: 2 }) : ''}
                              </td>
                              <td className="px-3 py-1.5 text-right font-mono tabular-nums w-28">
                                {m.credit > 0 ? m.credit.toLocaleString(undefined, { minimumFractionDigits: 2 }) : ''}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
              </div>
            )}

            {printDoc === 'bal_generale' && (
              <div className="overflow-x-auto">
                <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold">
                    <tr>
                      <th className="px-3 py-2">{tr(lang, 'Compte', 'الحساب', 'Code')}</th>
                      <th className="px-3 py-2">{tr(lang, 'Intitulé SCF', 'التسمية', 'Account Label')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Mvm Débit', 'حركة مدين', 'Mvm Debit')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Mvm Crédit', 'حركة دائن', 'Mvm Credit')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Solde Débit', 'رصيد مدين', 'Bal. Debit')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Solde Crédit', 'رصيد دائن', 'Bal. Credit')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {generalBalance.rows
                      .filter((r) => r.movementCount > 0)
                      .map((r) => (
                        <tr key={r.code}>
                          <td className="px-3 py-2 font-mono font-bold">{r.code}</td>
                          <td className="px-3 py-2">{r.label}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.mvmDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.mvmCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.sldDebit > 0 ? r.sldDebit.toLocaleString(undefined, { minimumFractionDigits: 2 }) : '—'}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.sldCredit > 0 ? r.sldCredit.toLocaleString(undefined, { minimumFractionDigits: 2 }) : '—'}</td>
                        </tr>
                      ))}
                  </tbody>
                  <tfoot className="bg-slate-900 text-white font-mono font-bold">
                    <tr>
                      <td colSpan={2} className="px-3 py-2.5">{tr(lang, 'TOTAUX BALANCE GÉNÉRALE', 'المجاميع العامة', 'TOTALS')}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{generalBalance.totalMvmDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{generalBalance.totalMvmCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{generalBalance.totalSldDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{generalBalance.totalSldCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {printDoc === 'bal_auxiliaire' && (
              <div className="overflow-x-auto">
                <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold">
                    <tr>
                      <th className="px-3 py-2">{tr(lang, 'Code S/AUX', 'الرمز المساعد', 'Aux Code')}</th>
                      <th className="px-3 py-2">{tr(lang, 'Raison Sociale', 'الاسم / المؤسسة', 'Party Name')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Mvm Débit', 'حركة مدين', 'Mvm Debit')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Mvm Crédit', 'حركة دائن', 'Mvm Credit')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Solde Débit', 'رصيد مدين', 'Bal. Debit')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Solde Crédit', 'رصيد دائن', 'Bal. Credit')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auxBalance.rows
                      .filter((r) => r.movementCount > 0)
                      .map((r) => (
                        <tr key={r.contact.code}>
                          <td className="px-3 py-2 font-mono font-bold text-indigo-700">{r.contact.code}</td>
                          <td className="px-3 py-2">{r.contact.name}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.mvmDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.mvmCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.sldDebit > 0 ? r.sldDebit.toLocaleString(undefined, { minimumFractionDigits: 2 }) : '—'}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.sldCredit > 0 ? r.sldCredit.toLocaleString(undefined, { minimumFractionDigits: 2 }) : '—'}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}

            {printDoc === 'bal_analytique' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="border border-slate-200 rounded-lg p-3">
                    <span className="text-[11px] text-slate-500">{tr(lang, 'Chiffre d’Affaires', 'رقم الأعمال', 'Revenue')}</span>
                    <div className="font-mono font-bold text-slate-900">{analyticalBalance.chiffreAffaires.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD</div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3">
                    <span className="text-[11px] text-slate-500">{tr(lang, 'Valeur Ajoutée (VA)', 'القيمة المضافة', 'Value Added')}</span>
                    <div className="font-mono font-bold text-indigo-700">{analyticalBalance.valeurAjoutee.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD</div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3">
                    <span className="text-[11px] text-slate-500">{tr(lang, 'EBE (Excédent Brut)', 'إجمالي فائض الاستغلال', 'EBITDA / EBE')}</span>
                    <div className="font-mono font-bold text-emerald-700">{analyticalBalance.ebe.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD</div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3">
                    <span className="text-[11px] text-slate-500">{tr(lang, 'Résultat Analytique Net', 'النتيجة التحليلية الصافية', 'Net Result')}</span>
                    <div className="font-mono font-bold text-slate-900">{analyticalBalance.resultatNet.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD</div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                    <thead className="bg-slate-50 border-b border-slate-200 font-semibold">
                      <tr>
                        <th className="px-3 py-2">{tr(lang, 'Compte', 'الحساب', 'Account')}</th>
                        <th className="px-3 py-2">{tr(lang, 'Nature Analytique', 'الطبيعة التحليلية', 'Nature')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Montant Net (DZD)', 'المبلغ الصافي (دج)', 'Net Amount (DZD)')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, '% du CA', '% من رقم الأعمال', '% Revenue')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {analyticalBalance.rows.map((r) => (
                        <tr key={r.code}>
                          <td className="px-3 py-2 font-mono font-bold">{r.code}</td>
                          <td className="px-3 py-2">{r.label}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.netAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.percentOfRevenue.toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {printDoc === 'bilan_cessation' && (
              <div className="space-y-6">
                {/* DGI Identification & Cessation Context */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                  <div className="space-y-1">
                    <div className="font-bold text-slate-900">
                      {tr(lang, 'Destinataire : Direction / Inspection des Impôts (DGI)', 'الجهة المستلمة: مديرية / مفتشية الضرائب (DGI)', 'Recipient: Tax Directorate / Inspection (DGI)')}
                    </div>
                    <div className="text-slate-700">{taxDirectionName}</div>
                    <div className="text-slate-600">
                      {tr(lang, 'Adresse siège :', 'العنوان:', 'Address:')} {company.address} · NIS {company.nis}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">{tr(lang, 'Motif :', 'السبب:', 'Reason:')}</span>
                      <input
                        type="text"
                        value={cessationReason}
                        onChange={(e) => setCessationReason(e.target.value)}
                        className="flex-1 bg-white border border-slate-200 rounded px-2 py-1 text-xs no-print"
                      />
                      <span className="hidden print:inline font-semibold text-slate-900">{cessationReason}</span>
                    </div>
                    <div className="flex flex-wrap gap-4 text-slate-700">
                      <span>
                        {tr(lang, 'Liquidateur :', 'المصفي:', 'Liquidator:')} <strong>{liquidatorName}</strong>
                      </span>
                      <span>
                        {tr(lang, 'Équilibre Actif = Passif :', 'توازن الميزانية:', 'Balance Check:')}{' '}
                        <strong className={cessationBalance.isBalanced ? 'text-emerald-700' : 'text-rose-700'}>
                          {cessationBalance.isBalanced
                            ? tr(lang, 'Équilibré ✓', 'متوازن ✓', 'Balanced ✓')
                            : tr(lang, 'Écart détecté', 'يوجد فرق', 'Gap detected')}
                        </strong>
                      </span>
                    </div>
                  </div>
                </div>

                {/* DGI Tax Summary KPIs */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="border border-slate-200 rounded-lg p-3">
                    <span className="text-[11px] text-slate-500">{tr(lang, 'Total Actif Cessation', 'مجموع أصول التوقف', 'Total Cessation Assets')}</span>
                    <div className="font-mono font-bold text-slate-900 mt-0.5">
                      {cessationBalance.totalActifNet.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3">
                    <span className="text-[11px] text-slate-500">{tr(lang, 'Résultat de Cessation', 'نتيجة التوقف / التصفية', 'Cessation Net Result')}</span>
                    <div className={`font-mono font-bold mt-0.5 ${cessationBalance.cessationResult >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {cessationBalance.cessationResult.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                    </div>
                  </div>
                  <div className="border border-amber-200 bg-amber-50/50 rounded-lg p-3">
                    <span className="text-[11px] text-amber-800">{tr(lang, 'Dettes Fiscales DGI (44x)', 'الديون الجبائية للضرائب (44x)', 'Tax Debts Due DGI (44x)')}</span>
                    <div className="font-mono font-bold text-amber-900 mt-0.5">
                      {cessationBalance.remainingTaxPayableDzd.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3">
                    <span className="text-[11px] text-slate-500">{tr(lang, 'Trésorerie de Clôture (Cl. 5)', 'الخزينة عند الإقفال (5)', 'Closing Cash (Cl. 5)')}</span>
                    <div className="font-mono font-bold text-indigo-700 mt-0.5">
                      {cessationBalance.remainingCashDzd.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                    </div>
                  </div>
                </div>

                {/* ACTIF TABLE */}
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    {tr(lang, 'Bilan de Cessation — ACTIF (SCF Algérie)', 'ميزانية التوقف عن النشاط — الأصول (SCF)', 'Cessation Balance Sheet — ASSETS (SCF)')}
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                      <thead className="bg-slate-50 border-b border-slate-200 font-semibold">
                        <tr>
                          <th className="px-3 py-2 w-16">{tr(lang, 'Réf.', 'المرجع', 'Ref')}</th>
                          <th className="px-3 py-2 w-24">{tr(lang, 'Comptes', 'الحسابات', 'SCF')}</th>
                          <th className="px-3 py-2">{tr(lang, 'Rubrique Actif', 'بند الأصول', 'Asset Line')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'Brut (DZD)', 'الإجمالي', 'Gross')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'Amort. / Prov.', 'الاهتلاك / المؤونة', 'Depr. / Prov.')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'Net Liquidation (DZD)', 'الصافي للتصفية (دج)', 'Net Liquidation (DZD)')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {cessationBalance.actifRows.map((row) => (
                          <tr
                            key={row.ref}
                            className={
                              row.ref === 'TOTAL'
                                ? 'bg-slate-900 text-white font-bold'
                                : row.isSubtotal
                                ? 'bg-slate-100 font-bold text-slate-900'
                                : ''
                            }
                          >
                            <td className="px-3 py-2 font-mono">{row.ref}</td>
                            <td className="px-3 py-2 font-mono">{row.codeScf}</td>
                            <td className="px-3 py-2">
                              {lang === 'ar' ? row.labelAr : lang === 'en' ? row.labelEn : row.labelFr}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {row.brut.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {row.amortProv.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {row.net.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* PASSIF TABLE */}
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    {tr(lang, 'Bilan de Cessation — PASSIF & DETTES FISCALES DGI (SCF Algérie)', 'ميزانية التوقف عن النشاط — الخصوم والديون الجبائية (SCF)', 'Cessation Balance Sheet — LIABILITIES & EQUITY (SCF)')}
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                      <thead className="bg-slate-50 border-b border-slate-200 font-semibold">
                        <tr>
                          <th className="px-3 py-2 w-16">{tr(lang, 'Réf.', 'المرجع', 'Ref')}</th>
                          <th className="px-3 py-2 w-28">{tr(lang, 'Comptes', 'الحسابات', 'SCF')}</th>
                          <th className="px-3 py-2">{tr(lang, 'Rubrique Passif', 'بند الخصوم', 'Liability / Equity Line')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'Montant Net (DZD)', 'المبلغ الصافي (دج)', 'Net Amount (DZD)')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {cessationBalance.passifRows.map((row) => (
                          <tr
                            key={row.ref}
                            className={
                              row.ref === 'TOTAL'
                                ? 'bg-slate-900 text-white font-bold'
                                : row.isSubtotal
                                ? 'bg-slate-100 font-bold text-slate-900'
                                : ''
                            }
                          >
                            <td className="px-3 py-2 font-mono">{row.ref}</td>
                            <td className="px-3 py-2 font-mono">{row.codeScf}</td>
                            <td className="px-3 py-2">
                              {lang === 'ar' ? row.labelAr : lang === 'en' ? row.labelEn : row.labelFr}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {row.net.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* DGI Formal Deposit Signatures */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 text-xs">
                  <div className="border border-slate-200 rounded-lg p-4 h-28 flex flex-col justify-between">
                    <span className="font-semibold text-slate-800">
                      {tr(lang, 'Le Gérant / Liquidateur', 'المسير / المصفي القانوني', 'Manager / Liquidator')}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {liquidatorName} · {tr(lang, 'Signature & Cachet', 'الختم والتوقيع', 'Signature & Stamp')}
                    </span>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-4 h-28 flex flex-col justify-between">
                    <span className="font-semibold text-slate-800">
                      {tr(lang, 'Le Comptable Agréé / CAC', 'المحاسب المعتمد / محافظ الحسابات', 'Certified Accountant / Auditor')}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {tr(lang, 'Visa & Certification SCF', 'التأشيرة والمصادقة', 'SCF Certification')}
                    </span>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-4 h-28 flex flex-col justify-between bg-slate-50/60">
                    <span className="font-semibold text-slate-800">
                      {tr(lang, 'Cadre réservé à la DGI (Dépôt)', 'إطار مخصص لمصالح الضرائب (DGI)', 'Tax Direction Receipt Stamp')}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {tr(lang, 'Date de dépôt & N° d’enregistrement', 'تاريخ الإيداع ورقم التسجيل', 'Filing Date & Ref No.')}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: FINANCIAL STATEMENTS + INDIRECT CASH FLOW + BOAL EXCEL EXPORT  */}
      {/* ===================================================================== */}
      {subTab === 'statements' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {tr(
                    lang,
                    'Tableau des Flux de Trésorerie — Méthode Indirecte (SCF)',
                    'قائمة التدفقات النقدية — الطريقة غير المباشرة (SCF)',
                    'Cash Flow Statement — Indirect Method (SCF)'
                  )}
                </h2>
                <p className="text-xs text-slate-500">
                  {company.name} · {tr(lang, 'Exercice', 'السنة المالية', 'FY')} {company.fiscalYear}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 no-print">
                <button
                  type="button"
                  onClick={() => {
                    exportBoalPublicationExcel({
                      company,
                      entries,
                      liasseData,
                      cashFlowIndirect,
                    });
                    onNotify(
                      'success',
                      tr(
                        lang,
                        'Fichier Excel BOAL (Bilan, TCR, TFT Indirect) généré.',
                        'تم توليد ملف Excel الخاص بالميزانية للنشر في BOAL.',
                        'BOAL legal publication Excel generated.'
                      )
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  {tr(lang, 'Export Excel BOAL (Publication)', 'تصدير ملف Excel للنشر في BOAL', 'Export BOAL Excel')}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-black rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {tr(lang, 'Imprimer', 'طباعة', 'Print')}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5 w-20">{tr(lang, 'Réf.', 'المرجع', 'Ref')}</th>
                    <th className="px-4 py-2.5">{tr(lang, 'Rubrique TFT (Méthode Indirecte)', 'البند (الطريقة غير المباشرة)', 'Cash Flow Line (Indirect)')}</th>
                    <th className="px-4 py-2.5 text-right">{tr(lang, 'Montant N (DZD)', 'المبلغ N (دج)', 'Amount N (DZD)')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cashFlowIndirect.lines.map((line) => (
                    <tr
                      key={line.ref}
                      className={line.isSubtotal ? 'bg-slate-900 text-white font-semibold' : 'hover:bg-slate-50'}
                    >
                      <td className="px-4 py-2.5 font-mono">{line.ref}</td>
                      <td className="px-4 py-2.5">
                        {lang === 'ar' ? line.labelAr : lang === 'en' ? line.labelEn : line.labelFr}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {line.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: FISCAL YEAR CLOSING & EARLY NEXT-YEAR OPENING                  */}
      {/* ===================================================================== */}
      {subTab === 'closing' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {tr(
                    lang,
                    'Gestion Multi-Exercices : Ouverture Anticipée N+1 & Clôture Définitive',
                    'إدارة السنوات المالية: فتح السنة الجديدة قبل إقفال القديمة والإقفال النهائي',
                    'Fiscal Year Lifecycle: Early Next-Year Opening & Year Closing'
                  )}
                </h2>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    `Exercice actif : ${company.fiscalYear} (${currentYearRecord?.status === 'closed' ? 'Clôturé' : 'Ouvert'}) · Vous pouvez ouvrir ${nextYearNum} sans attendre la clôture de ${company.fiscalYear}.`,
                    `السنة المالية النشطة: ${company.fiscalYear} · يمكنك فتح السنة ${nextYearNum} والعمل عليها قبل الإقفال النهائي للسنة ${company.fiscalYear}.`,
                    `Active FY: ${company.fiscalYear} · You can open ${nextYearNum} before formally closing ${company.fiscalYear}.`
                  )}
                </p>
              </div>
            </div>

            {/* Fiscal Years Register */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {fiscalYears.map((fy) => {
                const isActive = fy.year === company.fiscalYear;
                return (
                  <div
                    key={fy.year}
                    className={`border rounded-xl p-4 flex items-center justify-between gap-3 ${
                      isActive ? 'border-indigo-300 bg-indigo-50/40' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                        {fy.status === 'closed' ? (
                          <Lock className="w-4 h-4 text-slate-500" />
                        ) : (
                          <Unlock className="w-4 h-4 text-emerald-600" />
                        )}
                        <span>{tr(lang, 'Exercice', 'السنة المالية', 'FY')} {fy.year}</span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {fy.status === 'closed'
                          ? `${tr(lang, 'Clôturé le', 'مقفلة في', 'Closed on')} ${fy.closedAt || '—'}`
                          : `${tr(lang, 'Ouvert depuis le', 'مفتوحة منذ', 'Open since')} ${fy.openedAt}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isActive}
                      onClick={() => {
                        onUpdateCompanyFiscalYear(fy.year);
                        onNotify(
                          'info',
                          tr(lang, `Bascule vers l'exercice ${fy.year}.`, `تم التبديل إلى السنة ${fy.year}.`, `Switched to FY ${fy.year}.`)
                        );
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
                    >
                      {isActive ? tr(lang, 'Actif', 'نشطة', 'Active') : tr(lang, 'Activer', 'تفعيل', 'Switch')}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Pre-closing checklist */}
            <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/60 text-xs">
              <h3 className="font-bold text-slate-900">
                {tr(lang, `Contrôles préalables à la clôture ${company.fiscalYear}`, `فحوصات ما قبل الإقفال (${company.fiscalYear})`, `Pre-Closing Readiness (${company.fiscalYear})`)}
              </h3>
              <div className="flex items-center gap-2">
                {trialAudit.isMvmBalanced && trialAudit.isSldBalanced ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600" />
                )}
                <span>
                  {tr(lang, 'Balance générale équilibrée (Débit = Crédit)', 'توازن ميزان المراجعة العام', 'General trial balance balanced')}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {trialAudit.anomalies.length === 0 ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                )}
                <span>
                  {trialAudit.anomalies.length} {tr(lang, 'alerte(s) de polarité détectée(s)', 'تنبيه(ات) في أرصدة الحسابات', 'account polarity warning(s)')}
                </span>
              </div>
            </div>

            {/* Action Cards: Open Next Year Early vs Formal Close */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="border border-indigo-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <CalendarPlus className="w-4 h-4 text-indigo-600" />
                  {tr(
                    lang,
                    `Ouvrir l'exercice ${nextYearNum} avant clôture de ${company.fiscalYear}`,
                    `فتح السنة الجديدة ${nextYearNum} قبل إقفال ${company.fiscalYear}`,
                    `Open FY ${nextYearNum} Before Closing ${company.fiscalYear}`
                  )}
                </h3>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Permet de démarrer la saisie sur le nouvel exercice tout en laissant l’exercice précédent ouvert pour les écritures d’inventaire.',
                    'يتيح بدء الإدخال في السنة الجديدة مع إبقاء السنة السابقة مفتوحة لتقييد تسويات الجرد.',
                    'Start posting on the new year immediately while leaving the prior year open for closing adjustments.'
                  )}
                </p>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={carryForwardOnOpen}
                    onChange={(e) => setCarryForwardOnOpen(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                  />
                  {tr(lang, 'Générer à-nouveaux provisoires (Classes 1–5) dans O1', 'توليد أرصدة افتتاحية مؤقتة في يومية O1', 'Generate provisional O1 opening carry-forward')}
                </label>
                <div>
                  <button
                    type="button"
                    onClick={handleOpenNextYearEarly}
                    className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                  >
                    {tr(lang, `Ouvrir l'exercice ${nextYearNum}`, `فتح السنة ${nextYearNum} الآن`, `Open FY ${nextYearNum}`)}
                  </button>
                </div>
              </div>

              <div className="border border-amber-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-700" />
                  {tr(
                    lang,
                    `Clôture définitive de l'exercice ${company.fiscalYear}`,
                    `الإقفال النهائي للسنة المالية ${company.fiscalYear}`,
                    `Formally Close FY ${company.fiscalYear}`
                  )}
                </h3>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Solde les classes 6 et 7 vers 120 (Bénéfice) / 129 (Perte), verrouille l’exercice et reporte les soldes finaux vers le nouvel exercice.',
                    'إقفال حسابات التسيير (6 و 7) في النتيجة 120/129 وترحيل الأرصدة النهائية إلى السنة الجديدة.',
                    'Zeros out Classes 6 & 7 into 120/129 Net Result, locks the fiscal year, and carries balances forward.'
                  )}
                </p>
                <div>
                  <button
                    type="button"
                    disabled={currentYearRecord?.status === 'closed'}
                    onClick={handleCloseActiveYear}
                    className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg disabled:opacity-40"
                  >
                    {currentYearRecord?.status === 'closed'
                      ? tr(lang, 'Exercice déjà clôturé', 'السنة مقفلة بالفعل', 'Already Closed')
                      : tr(lang, `Clôturer ${company.fiscalYear} & Reporter`, `إقفال ${company.fiscalYear} وترحيل الأرصدة`, `Close ${company.fiscalYear} & Roll Over`)}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
