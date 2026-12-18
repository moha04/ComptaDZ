import React, { useMemo, useState } from 'react';
import {
  AccountSCF,
  Contact,
  EntryCorrectionType,
  JournalDefinition,
  JournalEntry,
  JournalLine,
  Language,
} from '../types';
import { getScfAccountLabel } from '../data/scfChartOfAccounts';
import {
  buildNegativeStornoEntry,
  buildReversalEntry,
  doesAccountSupportAuxiliary,
  getJournalDisplayLabel,
  inferJournalCode,
  normalizeContactsWithCodes,
} from '../utils/accountingBooks';
import { tr } from '../utils/i18n';
import {
  QuickCreateAccountModal,
  QuickCreateAuxiliaryModal,
} from './InlineCreateModals';
import {
  AlertCircle,
  ArrowLeftRight,
  Edit3,
  FolderPlus,
  MinusCircle,
  Plus,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';

interface EntryCorrectionModalProps {
  entry: JournalEntry;
  lang: Language;
  journals: JournalDefinition[];
  accounts: AccountSCF[];
  contacts: Contact[];
  onClose: () => void;
  onDirectEdit: (updatedEntry: JournalEntry, reason: string) => void;
  onCreateCorrectionEntry: (
    correctionEntry: JournalEntry,
    mode: Exclude<EntryCorrectionType, 'direct_edit'>,
    openReplacementAfter?: boolean
  ) => void;
  onCreateAccount?: (account: AccountSCF) => void;
  onCreateContact?: (contact: Contact) => void;
}

export const EntryCorrectionModal: React.FC<EntryCorrectionModalProps> = ({
  entry,
  lang,
  journals,
  accounts,
  contacts,
  onClose,
  onDirectEdit,
  onCreateCorrectionEntry,
  onCreateAccount,
  onCreateContact,
}) => {
  const [method, setMethod] = useState<EntryCorrectionType>('direct_edit');
  const [reason, setReason] = useState('');

  // Method 1: Direct edit state
  const [editDate, setEditDate] = useState(entry.date);
  const [editJournalCode, setEditJournalCode] = useState(
    entry.journalCode || inferJournalCode(entry)
  );
  const [editFolio, setEditFolio] = useState(entry.folioNumber ?? 1);
  const [editRef, setEditRef] = useState(entry.lineReference || '');
  const [editDesc, setEditDesc] = useState(entry.description);
  const [editLines, setEditLines] = useState<JournalLine[]>(() =>
    entry.lines.map((l) => ({ ...l }))
  );

  // Method 2 & 3 target date/journal/folio
  const [corrDate, setCorrDate] = useState(entry.date);
  const [corrJournalCode, setCorrJournalCode] = useState(
    entry.journalCode || inferJournalCode(entry)
  );
  const [corrFolio, setCorrFolio] = useState(entry.folioNumber ?? 1);

  // Inline creation popovers inside Direct Edit
  const [quickAccountLineId, setQuickAccountLineId] = useState<string | null>(null);
  const [quickAuxLineId, setQuickAuxLineId] = useState<string | null>(null);

  const normalizedContacts = useMemo(
    () => normalizeContactsWithCodes(contacts),
    [contacts]
  );

  const activeEditJournal = journals.find(
    (j) => j.code.toUpperCase() === editJournalCode.toUpperCase()
  );
  const isJournalClosedForEdit = Boolean(
    activeEditJournal?.closingDate && editDate && editDate <= activeEditJournal.closingDate
  );

  const activeCorrJournal = journals.find(
    (j) => j.code.toUpperCase() === corrJournalCode.toUpperCase()
  );
  const isJournalClosedForCorr = Boolean(
    activeCorrJournal?.closingDate && corrDate && corrDate <= activeCorrJournal.closingDate
  );

  const editDebit = editLines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const editCredit = editLines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const editBalanced = Math.abs(editDebit - editCredit) < 0.01 && Math.abs(editDebit) > 0;

  const reversalPreview = useMemo(
    () =>
      buildReversalEntry(entry, {
        date: corrDate,
        journalCode: corrJournalCode,
        folioNumber: corrFolio,
        reason,
        lang,
      }),
    [entry, corrDate, corrJournalCode, corrFolio, reason, lang]
  );

  const negativePreview = useMemo(
    () =>
      buildNegativeStornoEntry(entry, {
        date: corrDate,
        journalCode: corrJournalCode,
        folioNumber: corrFolio,
        reason,
        lang,
      }),
    [entry, corrDate, corrJournalCode, corrFolio, reason, lang]
  );

  const updateEditLine = (id: string, field: keyof JournalLine, value: string | number) => {
    setEditLines((prev) =>
      prev.map((l) => {
        if (l.id !== id) return l;
        if (field === 'accountCode') {
          const code = String(value).trim();
          const matched = accounts.find((a) => a.code === code);
          return {
            ...l,
            accountCode: String(value),
            accountName: matched ? getScfAccountLabel(matched, lang) : l.accountName,
          };
        }
        return { ...l, [field]: value };
      })
    );
  };

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {tr(
                lang,
                "Correction d'écriture comptable (3 méthodes)",
                'تصحيح القيد المحاسبي (3 طرق معتمدة)',
                'Correct Journal Entry (3 Methods)'
              )}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {entry.date} · {entry.journalCode || inferJournalCode(entry)} · {entry.description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3 Method Selector Tabs */}
        <div className="px-6 pt-4 pb-3 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setMethod('direct_edit')}
            className={`p-3 rounded-lg border text-xs transition-all ${
              lang === 'ar' ? 'text-right' : 'text-left'
            } ${
              method === 'direct_edit'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
            }`}
          >
            <div className="flex items-center gap-2 font-bold">
              <Edit3 className="w-3.5 h-3.5 shrink-0" />
              {tr(lang, '1. Modification directe', '1. تعديل مباشر', '1. Direct Edit')}
            </div>
            <p
              className={`text-[11px] mt-1 ${
                method === 'direct_edit' ? 'text-indigo-100' : 'text-slate-500'
              }`}
            >
              {tr(
                lang,
                'Modifier les comptes et montants sur place (avec trace audit SHA-256).',
                'تعديل الحسابات والمبالغ مباشرة في القيد (مع توثيق التغيير في سجل التدقيق).',
                'Modify accounts and amounts in place (logged in SHA-256 audit trail).'
              )}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMethod('reversal')}
            className={`p-3 rounded-lg border text-xs transition-all ${
              lang === 'ar' ? 'text-right' : 'text-left'
            } ${
              method === 'reversal'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
            }`}
          >
            <div className="flex items-center gap-2 font-bold">
              <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
              {tr(lang, '2. Contre-passation (Inverse)', '2. قيد عكسي', '2. Reversal Entry')}
            </div>
            <p
              className={`text-[11px] mt-1 ${
                method === 'reversal' ? 'text-indigo-100' : 'text-slate-500'
              }`}
            >
              {tr(
                lang,
                'Génère une nouvelle écriture en inversant Débit ↔ Crédit.',
                'إنشاء قيد جديد يعكس المدين ↔ الدائن لإبطال القيد الأصلي.',
                'Generates a new entry swapping Debit ↔ Credit.'
              )}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMethod('negative_storno')}
            className={`p-3 rounded-lg border text-xs transition-all ${
              lang === 'ar' ? 'text-right' : 'text-left'
            } ${
              method === 'negative_storno'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
            }`}
          >
            <div className="flex items-center gap-2 font-bold">
              <MinusCircle className="w-3.5 h-3.5 shrink-0" />
              {tr(lang, '3. Montant négatif (Storno)', '3. إبطال بمبلغ سالب', '3. Negative Amount')}
            </div>
            <p
              className={`text-[11px] mt-1 ${
                method === 'negative_storno' ? 'text-indigo-100' : 'text-slate-500'
              }`}
            >
              {tr(
                lang,
                'Annule en négatif sur les mêmes sens pour ne pas gonfler les totaux.',
                'إبطال القيد بمبالغ سالبة في نفس الجهة دون تضخيم مجاميع ميزان المراجعة.',
                'Cancels with negative amounts on same sides to keep turnover clean.'
              )}
            </p>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
          {/* Reason field common to all 3 methods */}
          <div className="space-y-1">
            <label className="font-medium text-slate-600 block">
              {tr(
                lang,
                'Motif de la correction (recommandé pour piste d’audit)',
                'سبب التصحيح (موصى به لسجل التدقيق)',
                'Correction Reason (recommended for audit trail)'
              )}
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={tr(
                lang,
                'ex: Erreur imputation compte fournisseur / doublon de saisie...',
                'مثال: خطأ في توجيه الحساب / تكرار في الإدخال...',
                'e.g. Wrong account code / duplicate entry...'
              )}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
            />
          </div>

          {method === 'direct_edit' && (
            <div className="space-y-4">
              {isJournalClosedForEdit && (
                <div className="flex items-center gap-2 p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {tr(
                      lang,
                      `Le journal ${editJournalCode} est clôturé au ${activeEditJournal?.closingDate}. Utilisez la Contre-passation (Méthode 2) ou le Montant négatif (Méthode 3) sur une période ouverte.`,
                      `اليومية ${editJournalCode} مغلقة إلى غاية ${activeEditJournal?.closingDate}. يرجى استخدام القيد العكسي (الطريقة 2) أو المبلغ السالب (الطريقة 3) في فترة مفتوحة.`,
                      `Journal ${editJournalCode} is closed through ${activeEditJournal?.closingDate}. Use Reversal (Method 2) or Negative Amount (Method 3) in an open period.`
                    )}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label className="font-medium text-slate-600 block">
                    {tr(lang, 'Journal', 'اليومية', 'Journal')}
                  </label>
                  <select
                    value={editJournalCode}
                    onChange={(e) => setEditJournalCode(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 font-semibold text-indigo-700 outline-none focus:border-indigo-600"
                  >
                    {journals.map((j) => (
                      <option key={j.code} value={j.code}>
                        {j.code} — {getJournalDisplayLabel(j, lang)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-slate-600 block">
                    {tr(lang, 'Date', 'التاريخ', 'Date')}
                  </label>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 font-mono outline-none focus:border-indigo-600"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-slate-600 block">
                    {tr(lang, 'Folio N°', 'رقم الصفحة (Folio)', 'Folio No.')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={editFolio}
                    onChange={(e) => setEditFolio(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 font-mono outline-none focus:border-indigo-600"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-slate-600 block">
                    {tr(lang, 'N° Pièce', 'رقم الوثيقة', 'Doc Ref')}
                  </label>
                  <input
                    type="text"
                    value={editRef}
                    onChange={(e) => setEditRef(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 font-mono outline-none focus:border-indigo-600"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-medium text-slate-600 block">
                  {tr(lang, 'Libellé', 'البيان', 'Description')}
                </label>
                <input
                  type="text"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 font-medium outline-none focus:border-indigo-600"
                />
              </div>

              <datalist id="correction-scf-list">
                {accounts
                  .filter((a) => a.code.length >= 2)
                  .map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {getScfAccountLabel(a, lang)}
                    </option>
                  ))}
              </datalist>

              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-3 py-2.5 w-32">{tr(lang, 'Compte', 'الحساب', 'Account')}</th>
                      <th className="px-3 py-2.5">{tr(lang, 'Intitulé & Auxiliaire', 'التسمية والمساعد', 'Title & Auxiliary')}</th>
                      <th className="px-3 py-2.5 text-right w-32">{tr(lang, 'Débit', 'مدين', 'Debit')}</th>
                      <th className="px-3 py-2.5 text-right w-32">{tr(lang, 'Crédit', 'دائن', 'Credit')}</th>
                      <th className="px-3 py-2.5 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {editLines.map((line) => {
                      const showAux = doesAccountSupportAuxiliary(line.accountCode, accounts);
                      return (
                        <tr key={line.id}>
                          <td className="px-3 py-2 align-top">
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                list="correction-scf-list"
                                value={line.accountCode}
                                onChange={(e) => updateEditLine(line.id, 'accountCode', e.target.value)}
                                className="w-full bg-white border border-slate-200 rounded px-2 py-1.5 font-mono font-semibold text-indigo-700 outline-none focus:border-indigo-600"
                              />
                              {onCreateAccount && (
                                <button
                                  type="button"
                                  onClick={() => setQuickAccountLineId(line.id)}
                                  title={tr(lang, 'Nouveau compte SCF', 'حساب جديد', 'New SCF Account')}
                                  className="p-1 text-indigo-600 hover:bg-indigo-50 rounded shrink-0"
                                >
                                  <FolderPlus className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2 space-y-1">
                            <input
                              type="text"
                              value={line.accountName}
                              onChange={(e) => updateEditLine(line.id, 'accountName', e.target.value)}
                              className="w-full bg-white border border-slate-200 rounded px-2 py-1.5 outline-none focus:border-indigo-600"
                            />
                            {showAux && (
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={line.auxiliaryCode || ''}
                                  onChange={(e) => {
                                    const code = e.target.value;
                                    const c = normalizedContacts.find((x) => x.code === code);
                                    setEditLines((prev) =>
                                      prev.map((l) =>
                                        l.id === line.id
                                          ? {
                                              ...l,
                                              auxiliaryCode: code || undefined,
                                              auxiliaryName: c?.name || undefined,
                                            }
                                          : l
                                      )
                                    );
                                  }}
                                  className="flex-1 bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[11px]"
                                >
                                  <option value="">{tr(lang, '— Auxiliaire —', '— رمز مساعد —', '— Auxiliary —')}</option>
                                  {normalizedContacts.map((c) => (
                                    <option key={c.id} value={c.code}>
                                      {c.code} — {c.name}
                                    </option>
                                  ))}
                                </select>
                                {onCreateContact && (
                                  <button
                                    type="button"
                                    onClick={() => setQuickAuxLineId(line.id)}
                                    title={tr(lang, 'Nouveau tiers S/AUX', 'رمز مساعد جديد', 'New Auxiliary')}
                                    className="p-1 text-indigo-600 hover:bg-indigo-50 rounded shrink-0"
                                  >
                                    <UserPlus className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 align-top">
                            <input
                              type="number"
                              step="0.01"
                              value={line.debit}
                              onChange={(e) =>
                                updateEditLine(line.id, 'debit', parseFloat(e.target.value) || 0)
                              }
                              className="w-full bg-white border border-slate-200 rounded px-2 py-1.5 font-mono text-right"
                            />
                          </td>
                          <td className="px-3 py-2 align-top">
                            <input
                              type="number"
                              step="0.01"
                              value={line.credit}
                              onChange={(e) =>
                                updateEditLine(line.id, 'credit', parseFloat(e.target.value) || 0)
                              }
                              className="w-full bg-white border border-slate-200 rounded px-2 py-1.5 font-mono text-right"
                            />
                          </td>
                          <td className="px-3 py-2 align-top text-center">
                            <button
                              type="button"
                              disabled={editLines.length <= 2}
                              onClick={() =>
                                setEditLines((prev) => prev.filter((l) => l.id !== line.id))
                              }
                              className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-30"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold">
                    <tr>
                      <td colSpan={2} className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setEditLines((prev) => [
                              ...prev,
                              {
                                id: `el_${Date.now().toString(36)}`,
                                accountCode: '',
                                accountName: '',
                                debit: 0,
                                credit: 0,
                              },
                            ])
                          }
                          className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {tr(lang, 'Ajouter une ligne', 'إضافة سطر', 'Add Line')}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                        {editDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">
                        {editCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {(method === 'reversal' || method === 'negative_storno') && (
            <div className="space-y-4">
              {isJournalClosedForCorr && (
                <div className="flex items-center gap-2 p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {tr(
                      lang,
                      `Le journal ${corrJournalCode} est clôturé au ${activeCorrJournal?.closingDate}. Choisissez une date postérieure à la clôture.`,
                      `اليومية ${corrJournalCode} مغلقة إلى غاية ${activeCorrJournal?.closingDate}. اختر تاريخاً بعد الإغلاق.`,
                      `Journal ${corrJournalCode} is closed through ${activeCorrJournal?.closingDate}. Choose a date after closing.`
                    )}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="font-medium text-slate-600 block">
                    {tr(lang, 'Journal de correction', 'يومية التصحيح', 'Correction Journal')}
                  </label>
                  <select
                    value={corrJournalCode}
                    onChange={(e) => setCorrJournalCode(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 font-semibold text-indigo-700 outline-none focus:border-indigo-600"
                  >
                    {journals.map((j) => (
                      <option key={j.code} value={j.code}>
                        {j.code} — {getJournalDisplayLabel(j, lang)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-slate-600 block">
                    {tr(lang, 'Date de correction', 'تاريخ التصحيح', 'Correction Date')}
                  </label>
                  <input
                    type="date"
                    value={corrDate}
                    onChange={(e) => setCorrDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 font-mono outline-none focus:border-indigo-600"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-slate-600 block">
                    {tr(lang, 'Folio N°', 'رقم الصفحة (Folio)', 'Folio No.')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={corrFolio}
                    onChange={(e) => setCorrFolio(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 font-mono outline-none focus:border-indigo-600"
                  />
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                  {method === 'reversal'
                    ? tr(
                        lang,
                        'Aperçu du قيد عكسي / Contre-passation générée',
                        'معاينة القيد العكسي المولّد (عكس المدين والدائن)',
                        'Preview of Generated Reversal Entry (Swapped Debit/Credit)'
                      )
                    : tr(
                        lang,
                        'Aperçu du Storno par montant négatif (en rouge)',
                        'معاينة قيد الإبطال بالمبلغ السالب (بنفس الجهة)',
                        'Preview of Negative Amount Storno Entry'
                      )}
                </div>
                <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-white border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-4 py-2">{tr(lang, 'Compte SCF', 'الحساب', 'Account')}</th>
                      <th className="px-4 py-2">{tr(lang, 'Intitulé', 'التسمية', 'Label')}</th>
                      <th className="px-4 py-2 text-right">{tr(lang, 'Débit (DZD)', 'مدين (دج)', 'Debit (DZD)')}</th>
                      <th className="px-4 py-2 text-right">{tr(lang, 'Crédit (DZD)', 'دائن (دج)', 'Credit (DZD)')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(method === 'reversal' ? reversalPreview : negativePreview).lines.map((l) => (
                      <tr key={l.id}>
                        <td className="px-4 py-2 font-mono font-bold text-indigo-700">
                          {l.accountCode}
                          {l.auxiliaryCode ? `/${l.auxiliaryCode}` : ''}
                        </td>
                        <td className="px-4 py-2 text-slate-800">{l.accountName}</td>
                        <td
                          className={`px-4 py-2 text-right font-mono tabular-nums font-semibold ${
                            l.debit < 0 ? 'text-rose-600' : 'text-slate-900'
                          }`}
                        >
                          {l.debit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td
                          className={`px-4 py-2 text-right font-mono tabular-nums font-semibold ${
                            l.credit < 0 ? 'text-rose-600' : 'text-slate-900'
                          }`}
                        >
                          {l.credit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap justify-between items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-200/60 rounded-lg"
          >
            {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {method === 'direct_edit' && (
              <button
                type="button"
                disabled={!editBalanced || isJournalClosedForEdit}
                onClick={() => {
                  onDirectEdit(
                    {
                      ...entry,
                      date: editDate,
                      journalCode: editJournalCode,
                      folioNumber: editFolio,
                      lineReference: editRef.trim() || undefined,
                      description: editDesc,
                      lines: editLines,
                      correctionType: 'direct_edit',
                      correctionReason: reason.trim() || undefined,
                    },
                    reason
                  );
                  onClose();
                }}
                className="px-5 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-40"
              >
                {tr(lang, 'Enregistrer la modification directe', 'حفظ التعديل المباشر', 'Save Direct Edit')}
              </button>
            )}

            {method === 'reversal' && (
              <>
                <button
                  type="button"
                  disabled={isJournalClosedForCorr}
                  onClick={() => {
                    onCreateCorrectionEntry(reversalPreview, 'reversal', false);
                    onClose();
                  }}
                  className="px-4 py-2.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg disabled:opacity-40"
                >
                  {tr(lang, 'Contre-passer uniquement', 'تسجيل القيد العكسي فقط', 'Post Reversal Only')}
                </button>
                <button
                  type="button"
                  disabled={isJournalClosedForCorr}
                  onClick={() => {
                    onCreateCorrectionEntry(reversalPreview, 'reversal', true);
                    onClose();
                  }}
                  className="px-5 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-40"
                >
                  {tr(
                    lang,
                    'Contre-passer & Saisir nouvelle écriture',
                    'قيد عكسي + إدخال القيد الصحيح الجديد',
                    'Post Reversal & Create Replacement'
                  )}
                </button>
              </>
            )}

            {method === 'negative_storno' && (
              <button
                type="button"
                disabled={isJournalClosedForCorr}
                onClick={() => {
                  onCreateCorrectionEntry(negativePreview, 'negative_storno', false);
                  onClose();
                }}
                className="px-5 py-2.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-40"
              >
                {tr(
                  lang,
                  "Valider l'annulation par montant négatif",
                  'اعتماد الإبطال بالمبلغ السالب',
                  'Post Negative Amount Storno'
                )}
              </button>
            )}
          </div>
        </div>

        {quickAccountLineId && onCreateAccount && (
          <QuickCreateAccountModal
            lang={lang}
            accounts={accounts}
            initialCode={
              editLines.find((l) => l.id === quickAccountLineId)?.accountCode || ''
            }
            onClose={() => setQuickAccountLineId(null)}
            onCreated={(newAcc) => {
              onCreateAccount(newAcc);
              setEditLines((prev) =>
                prev.map((l) =>
                  l.id === quickAccountLineId
                    ? {
                        ...l,
                        accountCode: newAcc.code,
                        accountName: getScfAccountLabel(newAcc, lang),
                      }
                    : l
                )
              );
            }}
          />
        )}

        {quickAuxLineId && onCreateContact && (
          <QuickCreateAuxiliaryModal
            lang={lang}
            contacts={contacts}
            defaultType={
              (editLines.find((l) => l.id === quickAuxLineId)?.accountCode || '').startsWith('41')
                ? 'client'
                : 'supplier'
            }
            onClose={() => setQuickAuxLineId(null)}
            onCreated={(newContact) => {
              onCreateContact(newContact);
              setEditLines((prev) =>
                prev.map((l) =>
                  l.id === quickAuxLineId
                    ? {
                        ...l,
                        auxiliaryCode: newContact.code,
                        auxiliaryName: newContact.name,
                      }
                    : l
                )
              );
            }}
          />
        )}
      </div>
    </div>
  );
};
