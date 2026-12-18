import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  JournalAutoMode,
  JournalDefinition,
  JournalEntry,
  JournalNature,
  Language,
} from '../types';
import {
  JOURNAL_AUTO_MODE_LABELS,
  JOURNAL_NATURE_LABELS,
  computeJournalSummaries,
  getJournalDisplayLabel,
} from '../utils/accountingBooks';
import { tr } from '../utils/i18n';
import {
  BookMarked,
  CheckCircle2,
  Download,
  Edit3,
  FileText,
  Layers,
  Lock,
  Plus,
  Trash2,
} from 'lucide-react';

interface Props {
  journals: JournalDefinition[];
  entries: JournalEntry[];
  lang: Language;
  onUpdateJournals: (next: JournalDefinition[]) => void;
  onInspectEntry?: (entry: JournalEntry) => void;
  onOpenInLedger?: (journalCode: string) => void;
  onOpenFolioEntry?: (journalCode: string) => void;
  onNotify?: (type: 'success' | 'error' | 'info', message: string) => void;
}

function fmtAmount(v: number): string {
  if (!v || Math.abs(v) < 0.005) return '—';
  return v.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const JournalsManagerPanel: React.FC<Props> = ({
  journals,
  entries,
  lang,
  onUpdateJournals,
  onInspectEntry,
  onOpenInLedger,
  onOpenFolioEntry,
  onNotify,
}) => {
  const report = useMemo(
    () => computeJournalSummaries(entries, journals),
    [entries, journals]
  );

  const [selectedCode, setSelectedCode] = useState<string>(() => report.rows[0]?.journal.code || 'A');
  const [detailTab, setDetailTab] = useState<'fiche' | 'ecritures'>('fiche');
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Create form state
  const [newCode, setNewCode] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newNature, setNewNature] = useState<JournalNature>('divers');
  const [newAutoMode, setNewAutoMode] = useState<JournalAutoMode>('none');
  const [newMainAccount, setNewMainAccount] = useState('');
  const [newClosingDate, setNewClosingDate] = useState('');
  const [newFolio, setNewFolio] = useState('1');

  // Edit active journal state
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editNature, setEditNature] = useState<JournalNature>('divers');
  const [editAutoMode, setEditAutoMode] = useState<JournalAutoMode>('none');
  const [editMainAccount, setEditMainAccount] = useState('');
  const [editClosingDate, setEditClosingDate] = useState('');
  const [editFolio, setEditFolio] = useState('1');

  const selectedRow =
    report.rows.find((r) => r.journal.code === selectedCode) || report.rows[0];

  const applyDefaultForNature = (nature: JournalNature): { autoMode: JournalAutoMode; mainAccount: string } => {
    if (nature === 'banque') return { autoMode: 'auto_both', mainAccount: '512' };
    if (nature === 'caisse') return { autoMode: 'auto_both', mainAccount: '53' };
    if (nature === 'achats') return { autoMode: 'auto_credit', mainAccount: '401' };
    if (nature === 'ventes') return { autoMode: 'auto_debit', mainAccount: '411' };
    return { autoMode: 'none', mainAccount: '' };
  };

  const startEdit = (j: JournalDefinition) => {
    setEditingCode(j.code);
    setEditLabel(j.label);
    setEditNature(j.nature);
    setEditAutoMode(j.autoMode || 'none');
    setEditMainAccount(j.mainAccount || '');
    setEditClosingDate(j.closingDate || '');
    setEditFolio(String(j.folio ?? 1));
    setSelectedCode(j.code);
    setDetailTab('fiche');
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCode || !editLabel.trim()) return;
    const next = journals.map((j) =>
      j.code.toUpperCase() === editingCode.toUpperCase()
        ? {
            ...j,
            label: editLabel.trim().toUpperCase(),
            nature: editNature,
            autoMode: editAutoMode,
            mainAccount: editMainAccount.trim() || undefined,
            closingDate: editClosingDate.trim() || undefined,
            folio: Math.max(1, parseInt(editFolio, 10) || 1),
          }
        : j
    );
    onUpdateJournals(next);
    setEditingCode(null);
    onNotify?.(
      'success',
      tr(
        lang,
        `Journal ${editingCode} mis à jour.`,
        `تم تحديث اليومية ${editingCode}.`,
        `Journal ${editingCode} updated.`
      )
    );
  };

  const handleCreateJournal = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = newCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!cleanCode || !newLabel.trim()) {
      onNotify?.(
        'error',
        tr(lang, 'Code journal et libellé requis.', 'رمز اليومية والتسمية مطلوبان.', 'Journal code and label are required.')
      );
      return;
    }
    if (journals.some((j) => j.code.toUpperCase() === cleanCode)) {
      onNotify?.(
        'error',
        tr(
          lang,
          `Le journal "${cleanCode}" existe déjà.`,
          `اليومية "${cleanCode}" موجودة مسبقاً.`,
          `Journal "${cleanCode}" already exists.`
        )
      );
      return;
    }
    const created: JournalDefinition = {
      code: cleanCode,
      label: newLabel.trim().toUpperCase(),
      nature: newNature,
      autoMode: newAutoMode,
      mainAccount: newMainAccount.trim() || undefined,
      closingDate: newClosingDate.trim() || undefined,
      folio: Math.max(1, parseInt(newFolio, 10) || 1),
      isSystem: false,
    };
    onUpdateJournals([...journals, created]);
    setSelectedCode(cleanCode);
    setNewCode('');
    setNewLabel('');
    setNewNature('divers');
    setNewAutoMode('none');
    setNewMainAccount('');
    setNewClosingDate('');
    setNewFolio('1');
    setShowCreateForm(false);
    onNotify?.(
      'success',
      tr(
        lang,
        `Journal auxiliaire ${cleanCode} (${created.label}) créé.`,
        `تم إنشاء اليومية المساعدة ${cleanCode} (${created.label}).`,
        `Auxiliary journal ${cleanCode} (${created.label}) created.`
      )
    );
  };

  const handleDeleteJournal = (code: string) => {
    onUpdateJournals(journals.filter((j) => j.code !== code || j.isSystem));
    onNotify?.(
      'info',
      tr(
        lang,
        `Journal personnalisé ${code} supprimé.`,
        `تم حذف اليومية المخصصة ${code}.`,
        `Custom journal ${code} deleted.`
      )
    );
  };

  const handleExportExcel = () => {
    const data = report.rows.map((r) => ({
      CODE: r.journal.code,
      LIBELLE: r.journal.label,
      NATURE: JOURNAL_NATURE_LABELS[r.journal.nature][lang] || r.journal.nature,
      'COMPTE PRINCIPAL': r.journal.mainAccount || '',
      'DATE CLOTURE': r.journal.closingDate || '',
      FOLIO: r.journal.folio ?? 1,
      ECRITURES: r.entryCount,
      'MVM. DEBIT (DZD)': r.mvmDebit,
      'MVM. CREDIT (DZD)': r.mvmCredit,
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Journaux');
    XLSX.writeFile(wb, 'Journaux_Auxiliaires_SCF.xlsx');
    onNotify?.(
      'success',
      tr(
        lang,
        'Export Excel des journaux auxiliaires généré.',
        'تم تصدير اليوميات المساعدة إلى ملف Excel.',
        'Auxiliary journals Excel export generated.'
      )
    );
  };

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="space-y-5">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <BookMarked className="w-4 h-4 text-indigo-600" />
              <h2 className="text-lg font-bold text-slate-900">
                {tr(
                  lang,
                  `Journaux Auxiliaires (${report.rows.length})`,
                  `اليوميات المساعدة (${report.rows.length})`,
                  `Auxiliary Journals (${report.rows.length})`
                )}
              </h2>
              <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded">
                {tr(
                  lang,
                  `${report.totalEntries} écriture(s)`,
                  `${report.totalEntries} قيد`,
                  `${report.totalEntries} entry(ies)`
                )}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {tr(
                lang,
                'Ventilation des écritures par code journal (Achats, Ventes, Banque, Caisse, Opérations Diverses, Réouverture) avec contrôle des mouvements et clôture périodique.',
                'توزيع القيود حسب رمز اليومية (المشتريات، المبيعات، البنك، الصندوق، العمليات المتنوعة، الافتتاح) مع مراقبة الحركات والإغلاق الدوري.',
                'Breakdown of entries by journal code (Purchases, Sales, Bank, Cash, General Operations, Opening) with movement checks and period closing.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {tr(lang, 'Exporter Excel', 'تصدير Excel', 'Export Excel')}
            </button>
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-black rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              {tr(lang, 'Nouveau Journal', 'يومية جديدة', 'New Journal')}
            </button>
          </div>
        </div>

        {/* Create Journal Form */}
        {showCreateForm && (
          <form
            onSubmit={handleCreateJournal}
            className="p-5 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-3 items-end"
          >
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{tr(lang, 'Code *', 'الرمز *', 'Code *')}</label>
              <input
                type="text"
                maxLength={6}
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                placeholder={tr(lang, 'ex: B2', 'مثال: B2', 'e.g. B2')}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono font-semibold outline-none focus:border-indigo-600"
                required
              />
            </div>
            <div className="space-y-1 lg:col-span-2">
              <label className="text-xs font-medium text-slate-600">{tr(lang, 'Libellé *', 'التسمية *', 'Label *')}</label>
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder={tr(lang, 'ex: BANQUE CPA AGENCE 102', 'مثال: بنك CPA وكالة 102', 'e.g. CPA BANK BRANCH 102')}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{tr(lang, 'Nature', 'الطبيعة', 'Nature')}</label>
              <select
                value={newNature}
                onChange={(e) => {
                  const n = e.target.value as JournalNature;
                  setNewNature(n);
                  const defs = applyDefaultForNature(n);
                  setNewAutoMode(defs.autoMode);
                  if (!newMainAccount.trim() && defs.mainAccount) {
                    setNewMainAccount(defs.mainAccount);
                  }
                }}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
              >
                {(['achats', 'ventes', 'banque', 'caisse', 'divers', 'reouverture'] as JournalNature[]).map((n) => (
                  <option key={n} value={n}>{JOURNAL_NATURE_LABELS[n][lang]}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1 lg:col-span-2">
              <label className="text-xs font-medium text-slate-600">
                {tr(lang, 'Contrepartie automatique', 'الخصم / الإيداع التلقائي', 'Auto Counterpart')}
              </label>
              <select
                value={newAutoMode}
                onChange={(e) => setNewAutoMode(e.target.value as JournalAutoMode)}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
              >
                {(['none', 'auto_both', 'auto_debit', 'auto_credit'] as JournalAutoMode[]).map((m) => (
                  <option key={m} value={m}>{JOURNAL_AUTO_MODE_LABELS[m][lang]}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{tr(lang, 'Compte principal', 'الحساب الرئيسي', 'Main Account')}</label>
              <input
                type="text"
                value={newMainAccount}
                onChange={(e) => setNewMainAccount(e.target.value)}
                placeholder={tr(lang, 'ex: 512', 'مثال: 512', 'e.g. 512')}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
              />
            </div>
            <button
              type="submit"
              className="bg-indigo-600 text-white px-4 py-2 rounded-lg text-xs font-semibold hover:bg-indigo-700 transition-colors"
            >
              {tr(lang, 'Enregistrer', 'حفظ', 'Save')}
            </button>
          </form>
        )}

        {/* Master Journals Table */}
        <div className="overflow-x-auto">
          <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="px-4 py-3 w-24">{tr(lang, 'CODE', 'الرمز', 'CODE')}</th>
                <th className="px-4 py-3">{tr(lang, 'LIBELLÉ', 'التسمية', 'LABEL')}</th>
                <th className="px-4 py-3 w-32">{tr(lang, 'Nature', 'الطبيعة', 'Nature')}</th>
                <th className="px-4 py-3 w-32">{tr(lang, 'Compte principal', 'الحساب الرئيسي', 'Main Account')}</th>
                <th className="px-4 py-3 w-32">{tr(lang, 'Date clôture', 'تاريخ الإغلاق', 'Closing Date')}</th>
                <th className="px-4 py-3 w-20 text-center">{tr(lang, 'Folio', 'الورقة', 'Folio')}</th>
                <th className="px-4 py-3 w-40 text-right">{tr(lang, 'MVM. DÉBIT (DZD)', 'حركة المدين (دج)', 'DEBIT MVM. (DZD)')}</th>
                <th className="px-4 py-3 w-40 text-right">{tr(lang, 'MVM. CRÉDIT (DZD)', 'حركة الدائن (دج)', 'CREDIT MVM. (DZD)')}</th>
                <th className="px-4 py-3 w-24 text-right">{tr(lang, 'Actions', 'إجراءات', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.rows.map((row) => {
                const isSelected = selectedRow?.journal.code === row.journal.code;
                return (
                  <tr
                    key={row.journal.code}
                    onClick={() => setSelectedCode(row.journal.code)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-indigo-50/80 ring-1 ring-inset ring-indigo-200'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="px-4 py-3 font-mono font-bold text-indigo-700 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-sm ${
                            row.entryCount > 0 ? 'bg-indigo-600' : 'bg-slate-300'
                          }`}
                        />
                        {row.journal.code}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {getJournalDisplayLabel(row.journal, lang)}
                      <span className="ml-2 text-[11px] font-normal text-slate-500">
                        ({row.entryCount})
                      </span>
                      {row.journal.autoMode && row.journal.autoMode !== 'none' && (
                        <span className="ml-2 px-1.5 py-0.5 text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                          {row.journal.autoMode === 'auto_both'
                            ? tr(lang, 'Débit/Crédit auto', 'خصم/إيداع تلقائي', 'Auto D/C')
                            : row.journal.autoMode === 'auto_debit'
                            ? tr(lang, 'Débit auto', 'إيداع تلقائي', 'Auto Debit')
                            : tr(lang, 'Crédit auto', 'خصم تلقائي', 'Auto Credit')}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {JOURNAL_NATURE_LABELS[row.journal.nature]?.[lang] || row.journal.nature}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600">
                      {row.journal.mainAccount || '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">
                      {row.journal.closingDate ? (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                          <Lock className="w-3 h-3" />
                          {row.journal.closingDate}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3 text-center font-mono tabular-nums text-slate-600">
                      {row.journal.folio ?? 1}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {fmtAmount(row.mvmDebit)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {fmtAmount(row.mvmCredit)}
                    </td>
                    <td
                      className="px-4 py-3 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEdit(row.journal)}
                          title={tr(lang, 'Modifier paramètres du journal', 'تعديل إعدادات اليومية', 'Edit journal settings')}
                          className="p-1.5 text-slate-400 hover:text-indigo-600 rounded transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {!row.journal.isSystem && (
                          <button
                            type="button"
                            onClick={() => handleDeleteJournal(row.journal.code)}
                            title={tr(lang, 'Supprimer ce journal personnalisé', 'حذف هذه اليومية المخصصة', 'Delete custom journal')}
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-900 text-white text-xs font-semibold">
              <tr>
                <td colSpan={6} className="px-4 py-3">
                  {tr(
                    lang,
                    `TOTAUX JOURNAUX (${report.totalEntries} écriture(s))`,
                    `مجاميع اليوميات (${report.totalEntries} قيد)`,
                    `JOURNALS TOTALS (${report.totalEntries} entry(ies))`
                  )}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">
                  {report.totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">
                  {report.totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </td>
                <td className="px-4 py-3 text-right font-mono text-[11px]">
                  {Math.abs(report.totalDebit - report.totalCredit) < 0.01 ? (
                    <span className="text-emerald-300">{tr(lang, 'Équilibré', 'متوازن', 'Balanced')}</span>
                  ) : (
                    <span className="text-rose-300">{tr(lang, 'Écart', 'فارق', 'Variance')}</span>
                  )}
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
                {selectedRow.journal.code} — {selectedRow.journal.label}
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
                {tr(lang, `Écritures (${selectedRow.entryCount})`, `القيود (${selectedRow.entryCount})`, `Entries (${selectedRow.entryCount})`)}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 mb-2">
              {onOpenFolioEntry && (
                <button
                  type="button"
                  onClick={() => onOpenFolioEntry(selectedRow.journal.code)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                >
                  <Layers className="w-3.5 h-3.5" />
                  {tr(lang, 'Ouvrir saisie par Folios', 'فتح الإدخال بالصفحات (Folios)', 'Open Folio Entry')}
                </button>
              )}
              {onOpenInLedger && (
                <button
                  type="button"
                  onClick={() => onOpenInLedger(selectedRow.journal.code)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  <FileText className="w-3.5 h-3.5" />
                  {tr(lang, 'Filtrer dans Livre Journal', 'تصفية في دفتر اليومية', 'Filter in General Journal')}
                </button>
              )}
            </div>
          </div>

          {detailTab === 'fiche' && (
            <div className="p-5">
              {editingCode === selectedRow.journal.code ? (
                <form
                  onSubmit={handleSaveEdit}
                  className="grid grid-cols-1 md:grid-cols-7 gap-4 items-end"
                >
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">{tr(lang, 'Code', 'الرمز', 'Code')}</label>
                    <input
                      type="text"
                      value={selectedRow.journal.code}
                      disabled
                      className="w-full bg-slate-100 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono font-bold text-slate-600"
                    />
                  </div>
                  <div className="space-y-1 md:col-span-2">
                    <label className="text-xs font-medium text-slate-600">{tr(lang, 'Libellé', 'التسمية', 'Label')}</label>
                    <input
                      type="text"
                      value={editLabel}
                      onChange={(e) => setEditLabel(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium outline-none focus:border-indigo-600"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">{tr(lang, 'Nature', 'الطبيعة', 'Nature')}</label>
                    <select
                      value={editNature}
                      onChange={(e) => setEditNature(e.target.value as JournalNature)}
                      className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                    >
                      {(['achats', 'ventes', 'banque', 'caisse', 'divers', 'reouverture'] as JournalNature[]).map((n) => (
                        <option key={n} value={n}>{JOURNAL_NATURE_LABELS[n][lang]}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1 md:col-span-2">
                    <label className="text-xs font-medium text-slate-600">
                      {tr(lang, 'Contrepartie auto', 'الخصم/الإيداع التلقائي', 'Auto Counterpart')}
                    </label>
                    <select
                      value={editAutoMode}
                      onChange={(e) => setEditAutoMode(e.target.value as JournalAutoMode)}
                      className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                    >
                      {(['none', 'auto_both', 'auto_debit', 'auto_credit'] as JournalAutoMode[]).map((m) => (
                        <option key={m} value={m}>{JOURNAL_AUTO_MODE_LABELS[m][lang]}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">{tr(lang, 'Compte principal', 'الحساب الرئيسي', 'Main Account')}</label>
                    <input
                      type="text"
                      value={editMainAccount}
                      onChange={(e) => setEditMainAccount(e.target.value)}
                      placeholder={tr(lang, 'ex: 512', 'مثال: 512', 'e.g. 512')}
                      className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">{tr(lang, 'Date clôture', 'تاريخ الإغلاق', 'Closing Date')}</label>
                    <input
                      type="date"
                      value={editClosingDate}
                      onChange={(e) => setEditClosingDate(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">{tr(lang, 'Folio', 'الورقة', 'Folio')}</label>
                    <input
                      type="number"
                      min={1}
                      value={editFolio}
                      onChange={(e) => setEditFolio(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                    />
                  </div>
                  <div className="md:col-span-5 flex items-center gap-2">
                    <button
                      type="submit"
                      className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-xs font-semibold hover:bg-indigo-700"
                    >
                      {tr(lang, 'Enregistrer modifications', 'حفظ التعديلات', 'Save Changes')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCode(null)}
                      className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                    >
                      {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-slate-500 block">{tr(lang, 'Code Journal', 'رمز اليومية', 'Journal Code')}</span>
                    <span className="font-mono font-bold text-indigo-700 text-sm">
                      {selectedRow.journal.code}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 sm:col-span-2">
                    <span className="text-slate-500 block">{tr(lang, 'Libellé', 'التسمية', 'Label')}</span>
                    <span className="font-semibold text-slate-900 text-sm">
                      {getJournalDisplayLabel(selectedRow.journal, lang)}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-slate-500 block">{tr(lang, 'Nature & Mode auto', 'الطبيعة والوضع التلقائي', 'Nature & Auto Mode')}</span>
                    <span className="font-semibold text-slate-900 block">
                      {JOURNAL_NATURE_LABELS[selectedRow.journal.nature]?.[lang] ||
                        selectedRow.journal.nature}
                    </span>
                    <span className="text-[11px] text-indigo-700">
                      {JOURNAL_AUTO_MODE_LABELS[selectedRow.journal.autoMode || 'none'][lang]}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <span className="text-slate-500 block">{tr(lang, 'Compte principal', 'الحساب الرئيسي', 'Main Account')}</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {selectedRow.journal.mainAccount || tr(lang, 'Non défini', 'غير محدد', 'Not defined')}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 flex items-center justify-between">
                    <div>
                      <span className="text-slate-500 block">{tr(lang, 'Clôture / Folio', 'الإغلاق / الورقة', 'Closing / Folio')}</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {selectedRow.journal.closingDate || tr(lang, 'Ouvert', 'مفتوحة', 'Open')} · F{selectedRow.journal.folio ?? 1}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => startEdit(selectedRow.journal)}
                      className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-md"
                      title={tr(lang, 'Modifier', 'تعديل', 'Edit')}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {detailTab === 'ecritures' && (
            <div className="overflow-x-auto">
              {selectedRow.entries.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  {tr(
                    lang,
                    `Aucune écriture enregistrée dans le journal ${selectedRow.journal.code}.`,
                    `لا توجد أي قيود مسجلة في اليومية ${selectedRow.journal.code}.`,
                    `No entries recorded in journal ${selectedRow.journal.code}.`
                  )}
                </div>
              ) : (
                <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">{tr(lang, 'Date', 'التاريخ', 'Date')}</th>
                      <th className="px-4 py-2.5">{tr(lang, 'N° Pièce / Réf', 'رقم الوثيقة / المرجع', 'Doc No. / Ref')}</th>
                      <th className="px-4 py-2.5">{tr(lang, 'Libellé & Imputations', 'البيان والحسابات', 'Description & Accounts')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Débit (DZD)', 'مدين (دج)', 'Debit (DZD)')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Crédit (DZD)', 'دائن (دج)', 'Credit (DZD)')}</th>
                      <th className="px-4 py-2.5 text-center">{tr(lang, 'Conformité', 'المطابقة', 'Compliance')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedRow.entries.map((entry) => (
                      <tr
                        key={entry.id}
                        onClick={() => onInspectEntry?.(entry)}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {entry.date}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {entry.lineReference || entry.documentMetadata?.invoiceNumber || entry.id.slice(0, 8)}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-slate-900">{entry.description}</div>
                          <div className="text-[11px] text-slate-500">
                            {entry.lines.map((l) => `${l.accountCode}${l.auxiliaryCode ? `/${l.auxiliaryCode}` : ''}`).join(' · ')}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {entry.totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {entry.totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {entry.validation?.valid === false
                              ? tr(lang, 'Alerte', 'تنبيه', 'Warning')
                              : tr(lang, 'OK', 'مطابق', 'OK')}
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
