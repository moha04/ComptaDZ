import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Contact, JournalEntry, Language } from '../types';
import {
  computeAuxiliarySummaries,
  formatAuxiliaryCode,
  normalizeContactsWithCodes,
} from '../utils/accountingBooks';
import { tr } from '../utils/i18n';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Minus,
  Plus,
  Search,
  Trash2,
  Users,
} from 'lucide-react';

interface Props {
  contacts: Contact[];
  entries: JournalEntry[];
  lang: Language;
  onUpdateContacts: (next: Contact[]) => void;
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

export const AuxiliariesPanel: React.FC<Props> = ({
  contacts,
  entries,
  lang,
  onUpdateContacts,
  onInspectEntry,
  onNotify,
}) => {
  const normalizedContacts = useMemo(
    () => normalizeContactsWithCodes(contacts),
    [contacts]
  );

  const report = useMemo(
    () => computeAuxiliarySummaries(entries, normalizedContacts),
    [entries, normalizedContacts]
  );

  const [typeFilter, setTypeFilter] = useState<'all' | 'supplier' | 'client'>('all');
  const [search, setSearch] = useState('');
  const [selectedCode, setSelectedCode] = useState<string>('');
  const [detailTab, setDetailTab] = useState<'fiche' | 'ecritures'>('fiche');

  // Create Auxiliary form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newType, setNewType] = useState<'supplier' | 'client'>('supplier');
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newCollective, setNewCollective] = useState('401');
  const [newNif, setNewNif] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newBalance, setNewBalance] = useState('0');

  const suggestNextCode = (kind: 'supplier' | 'client') => {
    const prefix = kind === 'supplier' ? 'F' : 'C';
    let max = 0;
    for (const c of normalizedContacts) {
      const m = new RegExp(`^${prefix}(\\d+)$`, 'i').exec(c.code || '');
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    return formatAuxiliaryCode(kind, max + 1);
  };

  useEffect(() => {
    setNewCode(suggestNextCode(newType));
    setNewCollective(newType === 'supplier' ? '401' : '411');
  }, [newType, normalizedContacts.length]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return report.rows.filter((r) => {
      if (typeFilter !== 'all' && r.contact.type !== typeFilter) return false;
      if (!q) return true;
      return (
        r.contact.code.toLowerCase().includes(q) ||
        r.contact.name.toLowerCase().includes(q) ||
        (r.contact.nif || '').toLowerCase().includes(q) ||
        r.contact.collectiveAccount.toLowerCase().includes(q)
      );
    });
  }, [report.rows, typeFilter, search]);

  useEffect(() => {
    if (
      filteredRows.length > 0 &&
      !filteredRows.some((r) => r.contact.code === selectedCode)
    ) {
      setSelectedCode(filteredRows[0].contact.code);
    }
  }, [filteredRows, selectedCode]);

  const selectedRow =
    report.rows.find((r) => r.contact.code === selectedCode) || filteredRows[0];

  const handleCreateAuxiliary = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const cleanCode = (newCode.trim() || suggestNextCode(newType)).toUpperCase();
    if (normalizedContacts.some((c) => c.code?.toUpperCase() === cleanCode)) {
      onNotify?.(
        'error',
        tr(
          lang,
          `Le code auxiliaire ${cleanCode} existe déjà.`,
          `رمز الحساب المساعد ${cleanCode} موجود مسبقاً.`,
          `Auxiliary code ${cleanCode} already exists.`
        )
      );
      return;
    }
    const created: Contact = {
      id: Math.random().toString(36).slice(2, 11),
      code: cleanCode,
      name: newName.trim().toUpperCase(),
      type: newType,
      collectiveAccount: newCollective.trim() || (newType === 'supplier' ? '401' : '411'),
      nif: newNif.trim() || undefined,
      phone: newPhone.trim() || undefined,
      balance: parseFloat(newBalance) || 0,
    };
    onUpdateContacts([...normalizedContacts, created]);
    setSelectedCode(cleanCode);
    setNewName('');
    setNewNif('');
    setNewPhone('');
    setNewBalance('0');
    setShowAddForm(false);
    onNotify?.(
      'success',
      tr(
        lang,
        `Auxiliaire ${cleanCode} (${created.name}) enregistré.`,
        `تم تسجيل الحساب المساعد ${cleanCode} (${created.name}).`,
        `Auxiliary ${cleanCode} (${created.name}) saved.`
      )
    );
  };

  const handleUpdateSelectedContact = (patch: Partial<Contact>) => {
    if (!selectedRow) return;
    const next = normalizedContacts.map((c) =>
      c.id === selectedRow.contact.id ? { ...c, ...patch } : c
    );
    onUpdateContacts(next);
  };

  const handleDeleteContact = (id: string) => {
    onUpdateContacts(normalizedContacts.filter((c) => c.id !== id));
    onNotify?.(
      'info',
      tr(lang, 'Compte auxiliaire supprimé.', 'تم حذف الحساب المساعد.', 'Auxiliary account deleted.')
    );
  };

  const handleExportExcel = () => {
    const data = filteredRows.map((r) => ({
      CODE: r.contact.code,
      LIBELLE: r.contact.name,
      TYPE: r.contact.type === 'supplier' ? tr(lang, 'Fournisseur', 'مورد', 'Supplier') : tr(lang, 'Client', 'زبون', 'Client'),
      COLLECTIF: r.contact.collectiveAccount,
      NIF: r.contact.nif || '',
      'MVM. DEBIT (DZD)': r.mvmDebit,
      'MVM. CREDIT (DZD)': r.mvmCredit,
      'SLD. DEBIT (DZD)': r.sldDebit,
      'SLD. CREDIT (DZD)': r.sldCredit,
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Auxiliaires');
    XLSX.writeFile(wb, 'Balance_Auxiliaires_Tiers_SCF.xlsx');
    onNotify?.(
      'success',
      tr(
        lang,
        'Balance des auxiliaires exportée en Excel.',
        'تم تصدير ميزان الحسابات المساعدة إلى Excel.',
        'Auxiliaries trial balance exported to Excel.'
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
              <Users className="w-4 h-4 text-indigo-600" />
              <h2 className="text-lg font-bold text-slate-900">
                {tr(
                  lang,
                  `Auxiliaires & Tiers (${filteredRows.length})`,
                  `الحسابات المساعدة والغير (${filteredRows.length})`,
                  `Auxiliaries & Counterparties (${filteredRows.length})`
                )}
              </h2>
              <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded">
                {tr(lang, 'Fournisseurs (401) · Clients (411)', 'الموردون (401) · الزبائن (411)', 'Suppliers (401) · Clients (411)')}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {tr(
                lang,
                'Codes auxiliaires (F0000001, C0000001), suivi des mouvements Débit/Crédit, soldes tiers et Grand Livre auxiliaire détaillé.',
                'الرموز المساعدة (F0000001، C0000001)، متابعة حركات المدين والدائن، أرصدة الغير ودفتر الأستاذ المساعد المفصل.',
                'Auxiliary codes (F0000001, C0000001), Debit/Credit movement tracking, counterparty balances, and detailed auxiliary ledger.'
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
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-black rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              {tr(lang, 'Nouvel Auxiliaire', 'حساب مساعد جديد', 'New Auxiliary')}
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
            {(
              [
                { id: 'all', label: tr(lang, `Tous (${report.rows.length})`, `الكل (${report.rows.length})`, `All (${report.rows.length})`) },
                {
                  id: 'supplier',
                  label: tr(
                    lang,
                    `Fournisseurs (${report.rows.filter((r) => r.contact.type === 'supplier').length})`,
                    `الموردون (${report.rows.filter((r) => r.contact.type === 'supplier').length})`,
                    `Suppliers (${report.rows.filter((r) => r.contact.type === 'supplier').length})`
                  ),
                },
                {
                  id: 'client',
                  label: tr(
                    lang,
                    `Clients (${report.rows.filter((r) => r.contact.type === 'client').length})`,
                    `الزبائن (${report.rows.filter((r) => r.contact.type === 'client').length})`,
                    `Clients (${report.rows.filter((r) => r.contact.type === 'client').length})`
                  ),
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTypeFilter(tab.id)}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                  typeFilter === tab.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr(lang, 'Rechercher code (F0000001), raison sociale ou NIF...', 'بحث بالرمز (F0000001)، الاسم أو NIF...', 'Search code (F0000001), name or NIF...')}
              className="pl-8 pr-3 py-1.5 w-72 bg-white border border-slate-200 rounded-lg text-xs outline-none focus:border-indigo-600"
            />
          </div>
        </div>

        {/* Add Auxiliary Form */}
        {showAddForm && (
          <form
            onSubmit={handleCreateAuxiliary}
            className="p-5 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end"
          >
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{tr(lang, 'Catégorie', 'الفئة', 'Category')}</label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as 'supplier' | 'client')}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium outline-none focus:border-indigo-600"
              >
                <option value="supplier">{tr(lang, 'Fournisseur (F)', 'مورد (F)', 'Supplier (F)')}</option>
                <option value="client">{tr(lang, 'Client (C)', 'زبون (C)', 'Client (C)')}</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{tr(lang, 'Code Auxiliaire', 'الرمز المساعد', 'Auxiliary Code')}</label>
              <input
                type="text"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                placeholder="F0000001"
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono font-semibold outline-none focus:border-indigo-600"
                required
              />
            </div>
            <div className="space-y-1 lg:col-span-2">
              <label className="text-xs font-medium text-slate-600">{tr(lang, 'Libellé / Raison Sociale *', 'التسمية / الاسم التجاري *', 'Label / Legal Name *')}</label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="SARL UPROMEMIC SPA"
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{tr(lang, 'Collectif', 'الحساب الجماعي', 'Collective')}</label>
              <input
                type="text"
                value={newCollective}
                onChange={(e) => setNewCollective(e.target.value)}
                placeholder="401 / 411"
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{tr(lang, 'NIF (15 chiffres)', 'رقم التعريف الجبائي (NIF)', 'Tax ID (NIF)')}</label>
              <input
                type="text"
                value={newNif}
                onChange={(e) => setNewNif(e.target.value)}
                placeholder="002416012345678"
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

        {/* Master Auxiliaries Table */}
        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold sticky top-0 z-10">
              <tr>
                <th className="px-3 py-3 w-10 text-center">{tr(lang, 'Sens', 'الاتجاه', 'Dir.')}</th>
                <th className="px-3 py-3 w-28">{tr(lang, 'CODE', 'الرمز', 'CODE')}</th>
                <th className="px-4 py-3">{tr(lang, 'LIBELLÉ', 'التسمية', 'NAME / LABEL')}</th>
                <th className="px-3 py-3 w-24">{tr(lang, 'Collectif', 'الجماعي', 'Collective')}</th>
                <th className="px-4 py-3 w-36 text-right">{tr(lang, 'MVM. DÉBIT', 'حركة المدين', 'DEBIT MVM.')}</th>
                <th className="px-4 py-3 w-36 text-right">{tr(lang, 'MVM. CRÉDIT', 'حركة الدائن', 'CREDIT MVM.')}</th>
                <th className="px-4 py-3 w-36 text-right">{tr(lang, 'SLD. DÉBIT', 'رصيد مدين', 'DEBIT BAL.')}</th>
                <th className="px-4 py-3 w-36 text-right">{tr(lang, 'SLD. CRÉDIT', 'رصيد دائن', 'CREDIT BAL.')}</th>
                <th className="px-3 py-3 w-14 text-right"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    {tr(lang, 'Aucun auxiliaire enregistré pour ce filtre.', 'لا يوجد أي حساب مساعد مسجل لهذه التصفية.', 'No auxiliary accounts found for this filter.')}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const isSelected = selectedRow?.contact.code === row.contact.code;
                  return (
                    <tr
                      key={row.contact.id}
                      onClick={() => setSelectedCode(row.contact.code)}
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
                        {row.contact.code}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">
                        {row.contact.name}
                        {row.movementCount > 0 && (
                          <span className="ml-2 text-[11px] font-normal text-slate-400">
                            ({row.movementCount})
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600">
                        {row.contact.collectiveAccount}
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
                      <td
                        className="px-3 py-2.5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => handleDeleteContact(row.contact.id)}
                          title={tr(lang, 'Supprimer cet auxiliaire', 'حذف هذا الحساب المساعد', 'Delete auxiliary account')}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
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
                    `TOTAUX AUXILIAIRES (${report.rows.length} tiers)`,
                    `مجاميع الحسابات المساعدة (${report.rows.length} طرف)`,
                    `AUXILIARY TOTALS (${report.rows.length} counterparties)`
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
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Bottom Master-Detail Inspector */}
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
                {selectedRow.contact.code}-{selectedRow.contact.name}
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
              {tr(lang, 'Solde Tiers :', 'رصيد الغير:', 'Counterparty Balance:')}{' '}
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
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs">
              <div className="space-y-1">
                <label className="text-slate-500 font-medium block">{tr(lang, 'Code :', 'الرمز:', 'Code:')}</label>
                <input
                  type="text"
                  value={selectedRow.contact.code}
                  onChange={(e) =>
                    handleUpdateSelectedContact({ code: e.target.value.toUpperCase() })
                  }
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 font-mono font-bold text-indigo-700 outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-slate-500 font-medium block">{tr(lang, 'Libellé :', 'التسمية:', 'Label:')}</label>
                <input
                  type="text"
                  value={selectedRow.contact.name}
                  onChange={(e) => handleUpdateSelectedContact({ name: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 font-semibold text-slate-900 outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-500 font-medium block">{tr(lang, 'Compte Collectif', 'الحساب الجماعي', 'Collective Account')}</label>
                <input
                  type="text"
                  value={selectedRow.contact.collectiveAccount}
                  onChange={(e) =>
                    handleUpdateSelectedContact({ collectiveAccount: e.target.value })
                  }
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 font-mono text-slate-900 outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-500 font-medium block">NIF</label>
                <input
                  type="text"
                  value={selectedRow.contact.nif || ''}
                  onChange={(e) => handleUpdateSelectedContact({ nif: e.target.value })}
                  placeholder={tr(lang, 'Non renseigné', 'غير محدد', 'Not provided')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 font-mono text-slate-900 outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-500 font-medium block">{tr(lang, 'Téléphone', 'الهاتف', 'Phone')}</label>
                <input
                  type="text"
                  value={selectedRow.contact.phone || ''}
                  onChange={(e) => handleUpdateSelectedContact({ phone: e.target.value })}
                  placeholder="0550..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-500 font-medium block">{tr(lang, 'Email', 'البريد الإلكتروني', 'Email')}</label>
                <input
                  type="email"
                  value={selectedRow.contact.email || ''}
                  onChange={(e) => handleUpdateSelectedContact({ email: e.target.value })}
                  placeholder="contact@tiers.dz"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 outline-none focus:border-indigo-600"
                />
              </div>
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                <span className="text-slate-500 block">{tr(lang, 'MVM Débit / Crédit', 'حركة المدين / الدائن', 'Debit / Credit Mvm.')}</span>
                <span className="font-mono font-semibold text-slate-900">
                  {selectedRow.mvmDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })} /{' '}
                  {selectedRow.mvmCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg sm:col-span-2">
                <span className="text-slate-500 block">{tr(lang, 'Solde Référence / Ouverture (fiche)', 'الرصيد المرجعي / الافتتاحي', 'Reference / Opening Balance')}</span>
                <span className="font-mono font-semibold text-slate-700">
                  {(selectedRow.contact.balance || 0).toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                  })}{' '}
                  DZD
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
                    `Aucune écriture imputée sur l'auxiliaire ${selectedRow.contact.code} (${selectedRow.contact.name}). Associez ce tiers lors de la saisie sur un compte collectif (401/411).`,
                    `لا توجد أي قيود مقيدة على الحساب المساعد ${selectedRow.contact.code} (${selectedRow.contact.name}). يرجى ربط هذا الطرف عند إدخال قيد على حساب جماعي (401/411).`,
                    `No entries posted to auxiliary ${selectedRow.contact.code} (${selectedRow.contact.name}). Link this counterparty when recording entries on a collective account (401/411).`
                  )}
                </div>
              ) : (
                <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">{tr(lang, 'Date', 'التاريخ', 'Date')}</th>
                      <th className="px-3 py-2.5">{tr(lang, 'Jnl', 'اليومية', 'Jnl')}</th>
                      <th className="px-3 py-2.5">{tr(lang, 'Compte', 'الحساب', 'Account')}</th>
                      <th className="px-3 py-2.5">{tr(lang, 'N° Pièce', 'رقم الوثيقة', 'Doc No.')}</th>
                      <th className="px-4 py-2.5">{tr(lang, 'Libellé', 'البيان', 'Description')}</th>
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
                        <td className="px-3 py-2.5 font-mono text-slate-700">
                          {m.accountCode}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                          {m.pieceRef}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {m.description}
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
