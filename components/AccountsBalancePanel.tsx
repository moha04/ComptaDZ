import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { AccountSCF, JournalEntry, Language } from '../types';
import { computeAccountBalanceSummaries } from '../utils/accountingBooks';
import { tr } from '../utils/i18n';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  Download,
  Minus,
  Scale,
  Search,
  Square,
} from 'lucide-react';

interface Props {
  accounts: AccountSCF[];
  entries: JournalEntry[];
  lang: Language;
  onInspectEntry?: (entryId: string) => void;
  onNotify?: (type: 'success' | 'error' | 'info', message: string) => void;
}

function fmtAmount(v: number): string {
  if (!v || Math.abs(v) < 0.005) return '—';
  return v.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const AccountsBalancePanel: React.FC<Props> = ({
  accounts,
  entries,
  lang,
  onInspectEntry,
  onNotify,
}) => {
  const report = useMemo(
    () => computeAccountBalanceSummaries(entries, accounts, lang),
    [entries, accounts, lang]
  );

  const [search, setSearch] = useState('');
  const [onlyMoved, setOnlyMoved] = useState<boolean>(entries.length > 0);
  const [onlyAux, setOnlyAux] = useState<boolean>(false);
  const [classFilter, setClassFilter] = useState<string>('all');
  const [selectedCode, setSelectedCode] = useState<string>('');
  const [detailTab, setDetailTab] = useState<'fiche' | 'ecritures'>('ecritures');

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return report.rows.filter((r) => {
      if (onlyMoved && r.movementCount === 0) return false;
      if (onlyAux && !r.supportsAuxiliary) return false;
      if (classFilter !== 'all' && !r.code.startsWith(classFilter)) return false;
      if (!q) return true;
      return (
        r.code.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q) ||
        (r.labelAr || '').toLowerCase().includes(q)
      );
    });
  }, [report.rows, search, onlyMoved, onlyAux, classFilter]);

  useEffect(() => {
    if (
      filteredRows.length > 0 &&
      !filteredRows.some((r) => r.code === selectedCode)
    ) {
      const firstMoved = filteredRows.find((r) => r.movementCount > 0) || filteredRows[0];
      setSelectedCode(firstMoved.code);
    }
  }, [filteredRows, selectedCode]);

  const selectedRow =
    report.rows.find((r) => r.code === selectedCode) || filteredRows[0];

  const handleExportBalanceExcel = () => {
    const data = filteredRows.map((r) => ({
      CODE: r.code,
      LIBELLE: r.label,
      'S/AUX': r.supportsAuxiliary ? tr(lang, 'OUI', 'نعم', 'YES') : tr(lang, 'NON', 'لا', 'NO'),
      'MVM. DEBIT (DZD)': r.mvmDebit,
      'MVM. CREDIT (DZD)': r.mvmCredit,
      'SLD. DEBIT (DZD)': r.sldDebit,
      'SLD. CREDIT (DZD)': r.sldCredit,
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Balance des Comptes');
    XLSX.writeFile(wb, 'Balance_Generale_Comptes_SCF.xlsx');
    onNotify?.(
      'success',
      tr(
        lang,
        'Balance des comptes exportée en Excel.',
        'تم تصدير ميزان المراجعة العام إلى Excel.',
        'Accounts trial balance exported to Excel.'
      )
    );
  };

  const handleExportGrandLivreExcel = () => {
    const allMovements = report.rows.flatMap((r) =>
      r.movements.map((m) => ({
        COMPTE: r.code,
        'INTITULE COMPTE': r.label,
        DATE: m.date,
        JOURNAL: m.journalCode,
        'N° PIECE': m.pieceRef,
        LIBELLE: m.description,
        AUXILIAIRE: m.auxiliaryCode ? `${m.auxiliaryCode} - ${m.auxiliaryName || ''}` : m.auxiliaryName || '',
        'DEBIT (DZD)': m.debit,
        'CREDIT (DZD)': m.credit,
        'SOLDE PROGRESSIF': m.runningAbs,
        SENS: m.runningSense,
      }))
    );
    const ws = XLSX.utils.json_to_sheet(allMovements);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Grand Livre');
    XLSX.writeFile(wb, 'Grand_Livre_General_SCF.xlsx');
    onNotify?.(
      'success',
      tr(
        lang,
        'Grand Livre général exporté en Excel.',
        'تم تصدير دفتر الأستاذ العام إلى Excel.',
        'General Ledger exported to Excel.'
      )
    );
  };

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Header */}
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <Scale className="w-4 h-4 text-indigo-600" />
              <h2 className="text-lg font-bold text-slate-900">
                {tr(
                  lang,
                  `Balance des Comptes & Grand Livre (${filteredRows.length})`,
                  `ميزان المراجعة ودفتر الأستاذ (${filteredRows.length})`,
                  `Trial Balance & General Ledger (${filteredRows.length})`
                )}
              </h2>
              <span
                className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded border ${
                  report.isBalanced
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}
              >
                {report.isBalanced
                  ? tr(lang, 'Balance équilibrée', 'ميزان متوازن', 'Balanced')
                  : tr(lang, 'Déséquilibre détecté', 'عدم توازن مرصود', 'Imbalance Detected')}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {tr(
                lang,
                'Comptes mouvementés, suivi auxiliaire S/AUX, mouvements Débit/Crédit, soldes et Grand Livre détaillé par compte.',
                'الحسابات المتحركة، المتابعة المساعدة للغير (S/AUX)، حركات المدين والدائن، الأرصدة ودفتر الأستاذ المفصل لكل حساب.',
                'Active accounts, auxiliary tracking (S/AUX), Debit/Credit movements, balances, and detailed General Ledger by account.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportBalanceExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {tr(lang, 'Balance Excel', 'تصدير الميزان Excel', 'Trial Balance Excel')}
            </button>
            <button
              type="button"
              onClick={handleExportGrandLivreExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-black rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {tr(lang, 'Grand Livre Excel', 'دفتر الأستاذ Excel', 'General Ledger Excel')}
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tr(lang, 'Rechercher code (ex: 401, 218) ou libellé...', 'بحث بالرمز (مثل 401، 218) أو التسمية...', 'Search code (e.g. 401, 218) or label...')}
                className="pl-8 pr-3 py-1.5 w-64 bg-white border border-slate-200 rounded-lg text-xs outline-none focus:border-indigo-600"
              />
            </div>

            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyMoved}
                onChange={(e) => setOnlyMoved(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              {tr(
                lang,
                `Mouvementés uniquement (${report.activeAccountsCount})`,
                `الحسابات المتحركة فقط (${report.activeAccountsCount})`,
                `Active only (${report.activeAccountsCount})`
              )}
            </label>

            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyAux}
                onChange={(e) => setOnlyAux(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              {tr(lang, 'S/AUX uniquement', 'المساعدة فقط (S/AUX)', 'S/AUX only')}
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setClassFilter('all')}
              className={`px-2.5 py-1 rounded text-xs font-semibold ${
                classFilter === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tr(lang, 'Cl. 1-7', 'الأصناف 1-7', 'Cl. 1-7')}
            </button>
            {['1', '2', '3', '4', '5', '6', '7'].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setClassFilter(c)}
                className={`px-2 py-1 rounded text-xs font-mono font-semibold ${
                  classFilter === c
                    ? 'bg-indigo-600 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* Master Balance Table */}
        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold sticky top-0 z-10">
              <tr>
                <th className="px-3 py-3 w-10 text-center">{tr(lang, 'Sens', 'الاتجاه', 'Dir.')}</th>
                <th className="px-3 py-3 w-28">{tr(lang, 'CODE', 'الرمز', 'CODE')}</th>
                <th className="px-4 py-3">{tr(lang, 'LIBELLÉ', 'التسمية', 'ACCOUNT LABEL')}</th>
                <th className="px-3 py-3 w-20 text-center">S/AUX</th>
                <th className="px-4 py-3 w-36 text-right">{tr(lang, 'MVM. DÉBIT', 'حركة المدين', 'DEBIT MVM.')}</th>
                <th className="px-4 py-3 w-36 text-right">{tr(lang, 'MVM. CRÉDIT', 'حركة الدائن', 'CREDIT MVM.')}</th>
                <th className="px-4 py-3 w-36 text-right">{tr(lang, 'SLD. DÉBIT', 'رصيد مدين', 'DEBIT BAL.')}</th>
                <th className="px-4 py-3 w-36 text-right">{tr(lang, 'SLD. CRÉDIT', 'رصيد دائن', 'CREDIT BAL.')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    {tr(lang, 'Aucun compte ne correspond aux filtres sélectionnés.', 'لا يوجد أي حساب يطابق معايير البحث المحددة.', 'No accounts match the selected filters.')}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const isSelected = selectedRow?.code === row.code;
                  return (
                    <tr
                      key={row.code}
                      onClick={() => setSelectedCode(row.code)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-indigo-50/90 ring-1 ring-inset ring-indigo-200'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-3 py-2.5 text-center">
                        {row.polarity === 'debit' ? (
                          <span
                            title={tr(lang, 'Solde Débiteur', 'رصيد مدين', 'Debit Balance')}
                            className="inline-flex items-center justify-center w-5 h-5 rounded bg-amber-100 text-amber-800"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </span>
                        ) : row.polarity === 'credit' ? (
                          <span
                            title={tr(lang, 'Solde Créditeur', 'رصيد دائن', 'Credit Balance')}
                            className="inline-flex items-center justify-center w-5 h-5 rounded bg-cyan-100 text-cyan-800"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </span>
                        ) : (
                          <span
                            title={tr(lang, 'Soldé (0)', 'مقفل (0)', 'Zero Balance (0)')}
                            className="inline-flex items-center justify-center w-5 h-5 rounded bg-slate-100 text-slate-400"
                          >
                            <Minus className="w-3 h-3" />
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-bold text-indigo-700 whitespace-nowrap">
                        {row.code}
                      </td>
                      <td className="px-4 py-2.5 text-slate-900 font-medium">
                        {row.label}
                        {row.movementCount > 0 && (
                          <span className="ml-2 text-[11px] text-slate-400 font-normal">
                            ({row.movementCount})
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        {row.supportsAuxiliary ? (
                          <span
                            title={tr(lang, 'Compte collectif avec suivi auxiliaire (Tiers)', 'حساب جماعي بمتابعة مساعدة للغير', 'Collective account with auxiliary tracking')}
                            className="inline-flex items-center gap-1 text-indigo-700 font-semibold"
                          >
                            <CheckSquare className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          <Square className="w-3.5 h-3.5 text-slate-300 mx-auto" />
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                        {fmtAmount(row.mvmDebit)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                        {fmtAmount(row.mvmCredit)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-amber-800">
                        {fmtAmount(row.sldDebit)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-cyan-800">
                        {fmtAmount(row.sldCredit)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            <tfoot className="bg-slate-900 text-white text-xs font-semibold sticky bottom-0">
              <tr>
                <td colSpan={4} className="px-4 py-3">
                  {tr(
                    lang,
                    `TOTAUX BALANCE GÉNÉRALE (${report.activeAccountsCount} comptes mouvementés)`,
                    `مجاميع ميزان المراجعة العام (${report.activeAccountsCount} حساب متحرك)`,
                    `GENERAL TRIAL BALANCE TOTALS (${report.activeAccountsCount} active accounts)`
                  )}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">
                  {report.totalMvmDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">
                  {report.totalMvmCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-300">
                  {report.totalSldDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-cyan-300">
                  {report.totalSldCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Bottom Master-Detail Panel */}
      {selectedRow && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 pt-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setDetailTab('fiche')}
                className={`px-4 py-2 text-xs font-semibold rounded-t-lg border border-b-0 transition-colors ${
                  detailTab === 'fiche'
                    ? 'bg-white text-indigo-700 border-slate-200 -mb-px'
                    : 'bg-transparent text-slate-600 border-transparent hover:text-slate-900'
                }`}
              >
                {selectedRow.code}-{selectedRow.label}
              </button>
              <button
                type="button"
                onClick={() => setDetailTab('ecritures')}
                className={`px-4 py-2 text-xs font-semibold rounded-t-lg border border-b-0 transition-colors ${
                  detailTab === 'ecritures'
                    ? 'bg-white text-indigo-700 border-slate-200 -mb-px'
                    : 'bg-transparent text-slate-600 border-transparent hover:text-slate-900'
                }`}
              >
                {tr(lang, `Écritures (${selectedRow.movementCount})`, `القيود (${selectedRow.movementCount})`, `Entries (${selectedRow.movementCount})`)}
              </button>
            </div>
            <div className="pb-2 text-xs font-mono text-slate-600">
              {tr(lang, 'Solde :', 'الرصيد:', 'Balance:')}{' '}
              <span className="font-bold text-slate-900">
                {selectedRow.sldDebit > 0
                  ? `${selectedRow.sldDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD (${tr(lang, 'Débiteur', 'مدين', 'Debit')})`
                  : selectedRow.sldCredit > 0
                  ? `${selectedRow.sldCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD (${tr(lang, 'Créditeur', 'دائن', 'Credit')})`
                  : `0,00 DZD (${tr(lang, 'Soldé', 'مقفل', 'Settled')})`}
              </span>
            </div>
          </div>

          {detailTab === 'fiche' && (
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <span className="text-slate-500 block">{tr(lang, 'Code :', 'الرمز:', 'Code:')}</span>
                <span className="font-mono font-bold text-indigo-700 text-sm">
                  {selectedRow.code}
                </span>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg sm:col-span-2">
                <span className="text-slate-500 block">{tr(lang, 'Libellé :', 'التسمية:', 'Label:')}</span>
                <span className="font-semibold text-slate-900 text-sm">
                  {selectedRow.label}
                </span>
                {selectedRow.labelAr && (
                  <span className="block text-[11px] text-slate-500 mt-0.5" dir="rtl">
                    {selectedRow.labelAr}
                  </span>
                )}
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <span className="text-slate-500 block">{tr(lang, 'Suivi Auxiliaire (S/AUX)', 'المتابعة المساعدة (S/AUX)', 'Auxiliary Tracking (S/AUX)')}</span>
                <span className="font-semibold text-slate-900">
                  {selectedRow.supportsAuxiliary
                    ? tr(lang, 'Activé (Collectif Tiers)', 'مفعّل (حساب جماعي للغير)', 'Enabled (Collective Third-Party)')
                    : tr(lang, 'Non (Compte général)', 'لا (حساب عام)', 'No (General Account)')}
                </span>
              </div>
            </div>
          )}

          {detailTab === 'ecritures' && (
            <div className="overflow-x-auto">
              {selectedRow.movements.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  {tr(
                    lang,
                    `Aucun mouvement comptable sur le compte ${selectedRow.code}.`,
                    `لا توجد أي حركة محاسبية على الحساب ${selectedRow.code}.`,
                    `No accounting movements on account ${selectedRow.code}.`
                  )}
                </div>
              ) : (
                <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">{tr(lang, 'Date', 'التاريخ', 'Date')}</th>
                      <th className="px-3 py-2.5">{tr(lang, 'Jnl', 'اليومية', 'Jnl')}</th>
                      <th className="px-3 py-2.5">{tr(lang, 'N° Pièce', 'رقم الوثيقة', 'Doc No.')}</th>
                      <th className="px-4 py-2.5">{tr(lang, "Libellé de l'écriture", 'بيان القيد', 'Entry Description')}</th>
                      <th className="px-4 py-2.5">{tr(lang, 'Auxiliaire', 'الحساب المساعد', 'Auxiliary')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Débit (DZD)', 'مدين (دج)', 'Debit (DZD)')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Crédit (DZD)', 'دائن (دج)', 'Credit (DZD)')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Solde Progressif', 'الرصيد المتراكم', 'Running Balance')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedRow.movements.map((m) => (
                      <tr
                        key={`${m.entryId}_${m.lineId}`}
                        onClick={() => onInspectEntry?.(m.entryId)}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {m.date}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-bold text-indigo-700">
                          {m.journalCode}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {m.pieceRef}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {m.description}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {m.auxiliaryCode
                            ? `${m.auxiliaryCode}${m.auxiliaryName ? ` · ${m.auxiliaryName}` : ''}`
                            : m.auxiliaryName || '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                          {fmtAmount(m.debit)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                          {fmtAmount(m.credit)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                          {m.runningAbs.toLocaleString(undefined, { minimumFractionDigits: 2 })}{' '}
                          <span
                            className={
                              m.runningSense === 'D'
                                ? 'text-amber-700'
                                : m.runningSense === 'C'
                                ? 'text-cyan-700'
                                : 'text-slate-400'
                            }
                          >
                            {m.runningSense}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
