import React, { useEffect, useMemo, useState } from 'react';
import {
  AccountSCF,
  Contact,
  EntryStatus,
  JournalDefinition,
  JournalEntry,
  JournalLine,
  Language,
  OpeningInvoiceItem,
  RuleValidationReport,
} from '../types';
import { getScfAccountLabel } from '../data/scfChartOfAccounts';
import {
  JOURNAL_AUTO_MODE_LABELS,
  JOURNAL_NATURE_LABELS,
  buildAutoCounterpartLine,
  buildOpeningInvoiceSettlementEntry,
  buildOpeningInvoicesEntry,
  doesAccountSupportAuxiliary,
  getJournalDisplayLabel,
  inferJournalCode,
  normalizeContactsWithCodes,
} from '../utils/accountingBooks';
import { verifyEntriesWithPython } from '../services/geminiService';
import { round2 } from '../utils/assetsInventoryFxEngine';
import { tr } from '../utils/i18n';
import {
  QuickCreateAccountModal,
  QuickCreateAuxiliaryModal,
} from './InlineCreateModals';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Building,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  FolderPlus,
  Landmark,
  Layers,
  Plus,
  RefreshCw,
  Trash2,
  UserPlus,
  Wand2,
  Wrench,
} from 'lucide-react';

interface FolioEntryWorkbenchProps {
  lang: Language;
  fiscalYear: string;
  activeDossierId: string;
  entries: JournalEntry[];
  journals: JournalDefinition[];
  accounts: AccountSCF[];
  contacts: Contact[];
  openingInvoices: OpeningInvoiceItem[];
  initialJournalCode?: string;
  initialSubMode?: 'folios' | 'opening';
  onPostEntry: (entry: JournalEntry, options?: { autoOpenAssetCard?: boolean }) => void;
  onPostOpeningBatch: (entry: JournalEntry, newInvoices: OpeningInvoiceItem[]) => void;
  onSettleOpeningInvoice: (
    invoiceId: string,
    settlementEntry: JournalEntry,
    paidAmount: number
  ) => void;
  onCreateAccount: (account: AccountSCF) => void;
  onCreateContact: (contact: Contact) => void;
  onOpenCorrection: (entry: JournalEntry) => void;
  onInspectEntry: (entry: JournalEntry) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

function makeBlankLines(journal: JournalDefinition | undefined, lang: Language): JournalLine[] {
  const defaultDebitCode =
    journal?.nature === 'achats'
      ? '600'
      : journal?.nature === 'ventes'
      ? '411'
      : journal?.nature === 'banque'
      ? '401'
      : journal?.nature === 'caisse'
      ? '607'
      : '';
  return [
    {
      id: `fl_1_${Date.now().toString(36)}`,
      accountCode: defaultDebitCode,
      accountName: defaultDebitCode
        ? tr(
            lang,
            defaultDebitCode === '600'
              ? 'Achats de marchandises'
              : defaultDebitCode === '411'
              ? 'Clients'
              : defaultDebitCode === '401'
              ? 'Fournisseurs'
              : 'Achats non stockés',
            defaultDebitCode === '600'
              ? 'مشتريات البضائع'
              : defaultDebitCode === '411'
              ? 'الزبائن'
              : defaultDebitCode === '401'
              ? 'الموردون'
              : 'مشتريات غير مخزنة',
            defaultDebitCode === '600'
              ? 'Merchandise purchases'
              : defaultDebitCode === '411'
              ? 'Clients'
              : defaultDebitCode === '401'
              ? 'Suppliers'
              : 'Non-stocked purchases'
          )
        : '',
      debit: 0,
      credit: 0,
    },
    {
      id: `fl_2_${Date.now().toString(36)}`,
      accountCode: journal?.mainAccount || (journal?.nature === 'ventes' ? '700' : '401'),
      accountName: journal?.mainAccount ? journal.label : '',
      debit: 0,
      credit: 0,
    },
  ];
}

export const FolioEntryWorkbench: React.FC<FolioEntryWorkbenchProps> = ({
  lang,
  fiscalYear,
  activeDossierId,
  entries,
  journals,
  accounts,
  contacts,
  openingInvoices,
  initialJournalCode,
  initialSubMode = 'folios',
  onPostEntry,
  onPostOpeningBatch,
  onSettleOpeningInvoice,
  onCreateAccount,
  onCreateContact,
  onOpenCorrection,
  onInspectEntry,
  onNotify,
}) => {
  const [subMode, setSubMode] = useState<'folios' | 'opening'>(initialSubMode);

  // --- FOLIO ENTRY STATE ---
  const [selectedJournalCode, setSelectedJournalCode] = useState<string>(
    () => initialJournalCode || journals[0]?.code || 'A'
  );
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [activeFolio, setActiveFolio] = useState<number>(1);
  const [autoOpenAssetCard, setAutoOpenAssetCard] = useState<boolean>(true);
  const [autoBalanceOnPost, setAutoBalanceOnPost] = useState<boolean>(true);

  const activeJournal = useMemo(
    () =>
      journals.find((j) => j.code.toUpperCase() === selectedJournalCode.toUpperCase()) ||
      journals[0],
    [journals, selectedJournalCode]
  );

  useEffect(() => {
    if (initialJournalCode) {
      setSelectedJournalCode(initialJournalCode);
    }
  }, [initialJournalCode]);

  const [entryDate, setEntryDate] = useState(`${fiscalYear}-01-15`);
  const [pieceRef, setPieceRef] = useState('');
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<JournalLine[]>(() => makeBlankLines(activeJournal, lang));
  const [validation, setValidation] = useState<RuleValidationReport | null>(null);
  const [isChecking, setIsChecking] = useState(false);

  // Inline creation modal targets
  const [quickAccountTarget, setQuickAccountTarget] = useState<{
    scope: 'folio' | 'opening_extra';
    lineId: string;
  } | null>(null);
  const [quickAuxTarget, setQuickAuxTarget] = useState<{
    scope: 'folio' | 'opening_invoice';
    lineId?: string;
  } | null>(null);

  // --- OPENING UNPAID INVOICES STATE ---
  const [openingDate, setOpeningDate] = useState(`${fiscalYear}-01-01`);
  const [draftOpeningInvoices, setDraftOpeningInvoices] = useState<OpeningInvoiceItem[]>([]);
  const [invDirection, setInvDirection] = useState<'receivable' | 'payable'>('receivable');
  const [invAuxCode, setInvAuxCode] = useState('');
  const [invNumber, setInvNumber] = useState('');
  const invDate = `${Number(fiscalYear) - 1 || 2023}-12-15`;
  const [invDueDate, setInvDueDate] = useState(`${fiscalYear}-01-31`);
  const [invAmount, setInvAmount] = useState<number>(0);

  const [extraOpeningLines, setExtraOpeningLines] = useState<JournalLine[]>([
    {
      id: 'ex_op_1',
      accountCode: '512',
      accountName: tr(lang, 'Banque (solde ouverture)', 'البنك (رصيد افتتاحي)', 'Bank (opening balance)'),
      debit: 0,
      credit: 0,
    },
    {
      id: 'ex_op_2',
      accountCode: '101',
      accountName: tr(lang, 'Capital émis', 'رأس المال الصادر', 'Issued Capital'),
      debit: 0,
      credit: 0,
    },
  ]);

  const [openingFilter, setOpeningFilter] = useState<'all' | 'receivable' | 'payable' | 'open' | 'settled'>('all');
  const [settlingInvoice, setSettlingInvoice] = useState<OpeningInvoiceItem | null>(null);
  const [settleJournalCode, setSettleJournalCode] = useState('B');
  const [settleDate, setSettleDate] = useState(`${fiscalYear}-02-01`);
  const [settleAmount, setSettleAmount] = useState<number>(0);

  const normalizedContacts = useMemo(
    () => normalizeContactsWithCodes(contacts),
    [contacts]
  );

  // Entries in the selected journal
  const journalEntries = useMemo(() => {
    return entries.filter((e) => {
      const jc = inferJournalCode(e);
      if (jc.toUpperCase() !== (activeJournal?.code || '').toUpperCase()) return false;
      if (selectedMonth !== 'all' && !(e.date || '').startsWith(`${fiscalYear}-${selectedMonth}`)) {
        return false;
      }
      return true;
    });
  }, [entries, activeJournal, selectedMonth, fiscalYear]);

  // Distinct folios in this journal (always at least 1..max)
  const maxExistingFolio = useMemo(() => {
    let max = activeJournal?.folio ?? 1;
    for (const e of journalEntries) {
      if ((e.folioNumber ?? 1) > max) max = e.folioNumber ?? 1;
    }
    return Math.max(1, max);
  }, [journalEntries, activeJournal]);

  const [createdMaxFolio, setCreatedMaxFolio] = useState(1);
  const effectiveMaxFolio = Math.max(maxExistingFolio, createdMaxFolio, activeFolio);

  const folioEntries = useMemo(
    () => journalEntries.filter((e) => (e.folioNumber ?? 1) === activeFolio),
    [journalEntries, activeFolio]
  );

  const folioTotals = useMemo(() => {
    let d = 0;
    let c = 0;
    for (const e of folioEntries) {
      for (const l of e.lines || []) {
        d += Number(l.debit) || 0;
        c += Number(l.credit) || 0;
      }
    }
    return { debit: round2(d), credit: round2(c) };
  }, [folioEntries]);

  const draftDebit = round2(lines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const draftCredit = round2(lines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
  const draftDiff = round2(draftDebit - draftCredit);
  const draftBalanced = Math.abs(draftDiff) < 0.01 && Math.abs(draftDebit) > 0;

  const isClosedDate = Boolean(
    activeJournal?.closingDate && entryDate && entryDate <= activeJournal.closingDate
  );

  const updateLine = (id: string, field: keyof JournalLine, value: string | number) => {
    setLines((prev) =>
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

  const handleApplyAutoCounterpart = () => {
    const res = buildAutoCounterpartLine(lines, activeJournal, accounts, lang);
    if (!res.applied) {
      if (res.error) {
        onNotify('error', res.error);
      } else {
        onNotify(
          'info',
          tr(
            lang,
            'Les lignes sont déjà équilibrées (Débit = Crédit).',
            'الأطور المحاسبية متوازنة بالفعل (المدين = الدائن).',
            'Lines are already balanced (Debit = Credit).'
          )
        );
      }
      return;
    }
    setLines(res.lines);
    onNotify(
      'success',
      tr(
        lang,
        `Contrepartie automatique ajoutée sur le compte ${activeJournal?.mainAccount}.`,
        `تمت إضافة السطر المقابل تلقائياً على الحساب ${activeJournal?.mainAccount}.`,
        `Automatic counterpart added on account ${activeJournal?.mainAccount}.`
      )
    );
  };

  const handleCheckRules = async () => {
    setIsChecking(true);
    try {
      const candidate: JournalEntry = {
        id: 'preview',
        date: entryDate,
        journalCode: activeJournal?.code || 'O',
        folioNumber: activeFolio,
        lineReference: pieceRef.trim() || undefined,
        description: description.trim() || 'Opération comptable',
        status: EntryStatus.DRAFT,
        sourceType: 'manual',
        lines,
      };
      const [rep] = await verifyEntriesWithPython([candidate], fiscalYear);
      if (rep) setValidation(rep);
    } catch {
      // Ignore check errors
    } finally {
      setIsChecking(false);
    }
  };

  const handlePostFolioEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isClosedDate) {
      onNotify(
        'error',
        tr(
          lang,
          `Le journal ${activeJournal?.code} est clôturé jusqu'au ${activeJournal?.closingDate}.`,
          `اليومية ${activeJournal?.code} مغلقة إلى غاية ${activeJournal?.closingDate}.`,
          `Journal ${activeJournal?.code} is closed through ${activeJournal?.closingDate}.`
        )
      );
      return;
    }

    let finalLines = lines.filter(
      (l) => l.accountCode.trim() || (Number(l.debit) || 0) !== 0 || (Number(l.credit) || 0) !== 0
    );

    // Automatic balancing if journal has autoMode enabled and toggle is active
    if (
      autoBalanceOnPost &&
      activeJournal?.mainAccount &&
      activeJournal?.autoMode &&
      activeJournal.autoMode !== 'none'
    ) {
      const totD = round2(finalLines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
      const totC = round2(finalLines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
      if (Math.abs(totD - totC) >= 0.01) {
        const autoRes = buildAutoCounterpartLine(finalLines, activeJournal, accounts, lang);
        if (autoRes.error) {
          onNotify('error', autoRes.error);
          return;
        }
        if (autoRes.applied) {
          finalLines = autoRes.lines;
        }
      }
    }

    const totD = round2(finalLines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
    const totC = round2(finalLines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
    if (finalLines.length < 2 || Math.abs(totD - totC) >= 0.01 || totD <= 0) {
      onNotify(
        'error',
        tr(
          lang,
          'L’écriture doit comporter au moins 2 lignes équilibrées (Débit = Crédit > 0).',
          'يجب أن يتضمن القيد سطرين متوازنين على الأقل (المدين = الدائن > 0).',
          'Entry must contain at least 2 balanced lines (Debit = Credit > 0).'
        )
      );
      return;
    }

    const newEntry: JournalEntry = {
      id: `fol_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      date: entryDate,
      journalCode: activeJournal?.code || 'O',
      folioNumber: activeFolio,
      lineReference: pieceRef.trim() || undefined,
      description:
        description.trim() ||
        `${activeJournal?.label || 'Journal'} — ${finalLines[0]?.accountName || finalLines[0]?.accountCode}`,
      status: EntryStatus.CONFIRMED,
      sourceType: 'manual',
      lines: finalLines,
    };

    try {
      const [rep] = await verifyEntriesWithPython([newEntry], fiscalYear);
      if (rep) {
        newEntry.validation = rep;
        if (rep.errors && rep.errors.length > 0) {
          setValidation(rep);
          onNotify('error', rep.errors[0].message);
          return;
        }
      }
    } catch {
      // Offline fallback allowed
    }

    onPostEntry(newEntry, { autoOpenAssetCard });
    setDescription('');
    setPieceRef('');
    setValidation(null);
    setLines(makeBlankLines(activeJournal, lang));
  };

  // --- OPENING INVOICES HANDLERS ---
  const handleAddDraftOpeningInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!invNumber.trim() || !invAuxCode || invAmount <= 0) {
      onNotify(
        'error',
        tr(
          lang,
          'Sélectionnez un tiers, un N° facture et un montant > 0.',
          'يرجى اختيار الطرف المساعد، رقم الفاتورة ومبلغ موجب.',
          'Select an auxiliary, invoice number, and positive amount.'
        )
      );
      return;
    }
    const contact = normalizedContacts.find((c) => c.code === invAuxCode);
    const now = new Date().toISOString();
    const item: OpeningInvoiceItem = {
      id: `opinv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      dossierId: activeDossierId,
      invoiceNumber: invNumber.trim().toUpperCase(),
      invoiceDate: invDate,
      dueDate: invDueDate,
      direction: invDirection,
      accountCode: contact?.collectiveAccount || (invDirection === 'receivable' ? '411' : '401'),
      auxiliaryCode: invAuxCode,
      auxiliaryName: contact?.name || invAuxCode,
      originalAmount: round2(invAmount),
      paidAmount: 0,
      remainingAmount: round2(invAmount),
      status: 'unpaid',
      settlementEntryIds: [],
      createdAt: now,
      updatedAt: now,
    };
    setDraftOpeningInvoices((prev) => [...prev, item]);
    setInvNumber('');
    setInvAmount(0);
  };

  const handlePostOpeningBatchSubmit = () => {
    if (draftOpeningInvoices.length === 0 && extraOpeningLines.every((l) => !l.debit && !l.credit)) {
      onNotify(
        'error',
        tr(
          lang,
          'Ajoutez au moins une facture non soldée ou un solde d’ouverture.',
          'أضف فاتورة غير مسددة واحدة على الأقل أو رصيداً افتتاحياً.',
          'Add at least one unpaid invoice or opening balance line.'
        )
      );
      return;
    }

    const openingEntry = buildOpeningInvoicesEntry(
      draftOpeningInvoices,
      extraOpeningLines,
      fiscalYear,
      openingDate,
      lang
    );
    const linkedInvoices = draftOpeningInvoices.map((inv) => ({
      ...inv,
      openingEntryId: openingEntry.id,
    }));

    onPostOpeningBatch(openingEntry, linkedInvoices);
    setDraftOpeningInvoices([]);
  };

  const dossierOpeningInvoices = useMemo(
    () => openingInvoices.filter((i) => i.dossierId === activeDossierId),
    [openingInvoices, activeDossierId]
  );

  const filteredOpeningInvoices = useMemo(() => {
    return dossierOpeningInvoices.filter((inv) => {
      if (openingFilter === 'receivable') return inv.direction === 'receivable';
      if (openingFilter === 'payable') return inv.direction === 'payable';
      if (openingFilter === 'open') return inv.status !== 'settled';
      if (openingFilter === 'settled') return inv.status === 'settled';
      return true;
    });
  }, [dossierOpeningInvoices, openingFilter]);

  const openingKpis = useMemo(() => {
    let recOpen = 0;
    let payOpen = 0;
    let overdueCount = 0;
    const today = new Date().toISOString().slice(0, 10);
    for (const inv of dossierOpeningInvoices) {
      if (inv.status === 'settled') continue;
      if (inv.direction === 'receivable') recOpen += inv.remainingAmount;
      else payOpen += inv.remainingAmount;
      if (inv.dueDate && inv.dueDate < today) overdueCount += 1;
    }
    return {
      recOpen: round2(recOpen),
      payOpen: round2(payOpen),
      overdueCount,
      totalCount: dossierOpeningInvoices.length,
    };
  }, [dossierOpeningInvoices]);

  const treasuryJournals = useMemo(
    () => journals.filter((j) => j.nature === 'banque' || j.nature === 'caisse'),
    [journals]
  );

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="space-y-5">
      {/* Top Workbench Switcher: Folio Entry vs Opening Unpaid Invoices */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubMode('folios')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              subMode === 'folios'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            {tr(
              lang,
              'Saisie des écritures par Folios (Pages)',
              'شاشة إدخال القيود (مقسمة إلى صفحات Folios)',
              'Folio-Based Entry Screen (Pages)'
            )}
          </button>

          <button
            type="button"
            onClick={() => setSubMode('opening')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
              subMode === 'opening'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            {tr(
              lang,
              "Solde d'ouverture : Factures non soldées",
              'الرصيد الافتتاحي كفواتير غير مسددة',
              'Opening Balance: Unpaid Invoices'
            )}
            {dossierOpeningInvoices.filter((i) => i.status !== 'settled').length > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                  subMode === 'opening' ? 'bg-indigo-500 text-white' : 'bg-amber-100 text-amber-800'
                }`}
              >
                {dossierOpeningInvoices.filter((i) => i.status !== 'settled').length}
              </span>
            )}
          </button>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={autoOpenAssetCard}
            onChange={(e) => setAutoOpenAssetCard(e.target.checked)}
            className="rounded border-slate-300 text-indigo-600"
          />
          <Building className="w-3.5 h-3.5 text-indigo-600" />
          <span>
            {tr(
              lang,
              'Ouvrir fiche immobilisation auto (Classe 2)',
              'فتح بطاقة الأصل تلقائياً عند استخدام حساب صنف 2',
              'Auto-open Asset Card (Class 2)'
            )}
          </span>
        </label>
      </div>

      {/* ===================================================================== */}
      {/* SUB-MODE A: FOLIO ENTRY SCREEN                                        */}
      {/* ===================================================================== */}
      {subMode === 'folios' && (
        <div className="space-y-5">
          {/* Folio Navigation Header */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-medium text-slate-600 block">
                  {tr(lang, 'Journal Auxiliaire', 'اليومية المساعدة', 'Auxiliary Journal')}
                </label>
                <select
                  value={activeJournal?.code || 'A'}
                  onChange={(e) => {
                    const nextCode = e.target.value;
                    setSelectedJournalCode(nextCode);
                    setActiveFolio(1);
                    const nextJ = journals.find((j) => j.code === nextCode);
                    setLines(makeBlankLines(nextJ, lang));
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-indigo-700 outline-none focus:border-indigo-600"
                >
                  {journals.map((j) => (
                    <option key={j.code} value={j.code}>
                      {j.code} — {getJournalDisplayLabel(j, lang)} (
                      {JOURNAL_NATURE_LABELS[j.nature]?.[lang] || j.nature})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600 block">
                  {tr(lang, 'Période / Mois', 'الفترة / الشهر', 'Period / Month')}
                </label>
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium outline-none focus:border-indigo-600"
                >
                  <option value="all">{tr(lang, `Tout l'exercice ${fiscalYear}`, `كامل السنة ${fiscalYear}`, `Full Year ${fiscalYear}`)}</option>
                  {Array.from({ length: 12 }, (_, idx) => String(idx + 1).padStart(2, '0')).map((m) => (
                    <option key={m} value={m}>
                      {fiscalYear}-{m}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600 block">
                  {tr(lang, 'Page / Folio N°', 'الصفحة / Folio رقم', 'Page / Folio No.')}
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={activeFolio <= 1}
                    onClick={() => setActiveFolio((f) => Math.max(1, f - 1))}
                    className="p-2 border border-slate-200 rounded-lg bg-slate-50 hover:bg-slate-100 disabled:opacity-40"
                    title={tr(lang, 'Folio précédent', 'الصفحة السابقة', 'Previous Folio')}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <select
                    value={activeFolio}
                    onChange={(e) => setActiveFolio(Number(e.target.value) || 1)}
                    className="flex-1 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-2 text-xs font-mono font-bold text-indigo-800 text-center outline-none"
                  >
                    {Array.from({ length: effectiveMaxFolio }, (_, i) => i + 1).map((num) => (
                      <option key={num} value={num}>
                        Folio {num}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={activeFolio >= effectiveMaxFolio}
                    onClick={() => setActiveFolio((f) => Math.min(effectiveMaxFolio, f + 1))}
                    className="p-2 border border-slate-200 rounded-lg bg-slate-50 hover:bg-slate-100 disabled:opacity-40"
                    title={tr(lang, 'Folio suivant', 'الصفحة التالية', 'Next Folio')}
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = effectiveMaxFolio + 1;
                      setCreatedMaxFolio(next);
                      setActiveFolio(next);
                    }}
                    className="px-2.5 py-2 bg-slate-900 text-white rounded-lg text-xs font-semibold hover:bg-black shrink-0"
                    title={tr(lang, 'Ouvrir un nouveau Folio', 'فتح صفحة جديدة', 'New Folio')}
                  >
                    + Folio
                  </button>
                </div>
              </div>
            </div>

            {/* Active Folio KPI & Auto-Nature Banner */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-2 border-t border-slate-100 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 md:col-span-2">
                <span className="text-slate-500 block">
                  {tr(lang, 'Comportement automatique du journal', 'الطبيعة التلقائية لليومية', 'Journal Auto Behavior')}
                </span>
                <span className="font-semibold text-indigo-700 mt-0.5 block">
                  {JOURNAL_AUTO_MODE_LABELS[activeJournal?.autoMode || 'none'][lang]}
                  {activeJournal?.mainAccount ? ` · [${activeJournal.mainAccount}]` : ''}
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">
                  {tr(lang, `Écritures (Folio ${activeFolio})`, `القيود (الصفحة ${activeFolio})`, `Entries (Folio ${activeFolio})`)}
                </span>
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {folioEntries.length}
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">
                  {tr(lang, 'Total Débit Folio', 'مجموع مدين الصفحة', 'Folio Total Debit')}
                </span>
                <span className="font-mono font-bold text-emerald-700 text-sm">
                  {folioTotals.debit.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">
                  {tr(lang, 'Total Crédit Folio', 'مجموع دائن الصفحة', 'Folio Total Credit')}
                </span>
                <span className="font-mono font-bold text-slate-900 text-sm">
                  {folioTotals.credit.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                </span>
              </div>
            </div>
          </div>

          {/* Inline Entry Form inside Active Folio */}
          <form
            onSubmit={handlePostFolioEntry}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {tr(
                    lang,
                    `Nouvelle écriture — Journal ${activeJournal?.code} · Folio ${activeFolio}`,
                    `قيد جديد — اليومية ${activeJournal?.code} · الصفحة ${activeFolio}`,
                    `New Entry — Journal ${activeJournal?.code} · Folio ${activeFolio}`
                  )}
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeJournal?.mainAccount && activeJournal.autoMode !== 'none' && (
                  <>
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer px-2">
                      <input
                        type="checkbox"
                        checked={autoBalanceOnPost}
                        onChange={(e) => setAutoBalanceOnPost(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      {tr(
                        lang,
                        `Contrepartie auto (${activeJournal.mainAccount})`,
                        `موازنة تلقائية (${activeJournal.mainAccount})`,
                        `Auto-balance (${activeJournal.mainAccount})`
                      )}
                    </label>
                    <button
                      type="button"
                      onClick={handleApplyAutoCounterpart}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      {tr(
                        lang,
                        `Équilibrer sur ${activeJournal.mainAccount}`,
                        `موازنة تلقائية على ${activeJournal.mainAccount}`,
                        `Balance to ${activeJournal.mainAccount}`
                      )}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleCheckRules}
                  disabled={isChecking}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
                  {tr(lang, 'Vérifier SCF/DGI', 'تحقق SCF/DGI', 'Verify SCF/DGI')}
                </button>
              </div>
            </div>

            {isClosedDate && (
              <div className="flex items-center gap-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {tr(
                    lang,
                    `Le journal ${activeJournal?.code} est clôturé jusqu'au ${activeJournal?.closingDate}.`,
                    `اليومية ${activeJournal?.code} مغلقة إلى غاية ${activeJournal?.closingDate}.`,
                    `Journal ${activeJournal?.code} is closed through ${activeJournal?.closingDate}.`
                  )}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-medium text-slate-600 block">
                  {tr(lang, 'Date *', 'التاريخ *', 'Date *')}
                </label>
                <input
                  type="date"
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 font-mono outline-none focus:border-indigo-600"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-slate-600 block">
                  {tr(lang, 'N° Pièce / Facture', 'رقم الوثيقة / الفاتورة', 'Doc / Invoice Ref')}
                </label>
                <input
                  type="text"
                  value={pieceRef}
                  onChange={(e) => setPieceRef(e.target.value)}
                  placeholder="ex: FAC-2025-014"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 font-mono outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1 md:col-span-2">
                <label className="font-medium text-slate-600 block">
                  {tr(lang, 'Libellé de l’opération *', 'بيان العملية *', 'Entry Description *')}
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={tr(
                    lang,
                    'ex: Acquisition micro-ordinateur / Règlement facture fournisseur...',
                    'مثال: اقتناء تجهيزات إعلام آلي / تسديد فاتورة مورد...',
                    'e.g. Purchase of IT equipment / Supplier invoice payment...'
                  )}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
                />
              </div>
            </div>

            <datalist id="folio-scf-accounts-list">
              {accounts
                .filter((a) => a.code.length >= 2)
                .map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} — {getScfAccountLabel(a, lang)}
                  </option>
                ))}
            </datalist>

            <div className="border border-slate-200 rounded-lg overflow-x-auto">
              <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5 w-36">{tr(lang, 'Compte SCF', 'حساب SCF', 'SCF Account')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'Intitulé & Auxiliaire (S/AUX)', 'تسمية الحساب والمساعد (S/AUX)', 'Title & Auxiliary (S/AUX)')}</th>
                    <th className="px-3 py-2.5 text-right w-36">{tr(lang, 'Débit (DZD)', 'مدين (دج)', 'Debit (DZD)')}</th>
                    <th className="px-3 py-2.5 text-right w-36">{tr(lang, 'Crédit (DZD)', 'دائن (دج)', 'Credit (DZD)')}</th>
                    <th className="px-3 py-2.5 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lines.map((line) => {
                    const showAux = doesAccountSupportAuxiliary(line.accountCode, accounts);
                    return (
                      <tr key={line.id} className="hover:bg-slate-50/50">
                        <td className="px-3 py-2 align-top">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              list="folio-scf-accounts-list"
                              value={line.accountCode}
                              onChange={(e) => updateLine(line.id, 'accountCode', e.target.value)}
                              placeholder="ex: 218"
                              className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 font-mono font-bold text-indigo-700 outline-none focus:border-indigo-600"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setQuickAccountTarget({ scope: 'folio', lineId: line.id })
                              }
                              title={tr(
                                lang,
                                'Créer un nouveau compte SCF sans quitter la saisie',
                                'إنشاء حساب SCF جديد دون مغادرة الإدخال',
                                'Create new SCF account inline'
                              )}
                              className="p-1.5 text-indigo-600 hover:bg-indigo-50 border border-indigo-200 rounded-md shrink-0"
                            >
                              <FolderPlus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-2 space-y-1.5">
                          <input
                            type="text"
                            value={line.accountName}
                            onChange={(e) => updateLine(line.id, 'accountName', e.target.value)}
                            placeholder={tr(lang, 'Libellé du compte', 'تسمية الحساب', 'Account title')}
                            className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 outline-none focus:border-indigo-600"
                          />
                          {showAux && (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
                                S/AUX
                              </span>
                              <select
                                value={line.auxiliaryCode || ''}
                                onChange={(e) => {
                                  const code = e.target.value;
                                  const c = normalizedContacts.find((x) => x.code === code);
                                  setLines((prev) =>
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
                                className="flex-1 bg-slate-50 border border-slate-200 rounded-md px-2 py-1 text-[11px] outline-none focus:border-indigo-600"
                              >
                                <option value="">
                                  {tr(lang, '— Choisir tiers S/AUX —', '— اختر رمزاً مساعداً —', '— Select Auxiliary —')}
                                </option>
                                {normalizedContacts.map((c) => (
                                  <option key={c.id} value={c.code}>
                                    {c.code} — {c.name} ({c.collectiveAccount})
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  setQuickAuxTarget({ scope: 'folio', lineId: line.id })
                                }
                                title={tr(
                                  lang,
                                  'Créer un nouveau code auxiliaire (Client / Fournisseur)',
                                  'إنشاء رمز مساعد جديد (زبون / مورد)',
                                  'Create new auxiliary code inline'
                                )}
                                className="p-1 text-indigo-600 hover:bg-indigo-50 border border-indigo-200 rounded-md shrink-0"
                              >
                                <UserPlus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 align-top">
                          <input
                            type="number"
                            step="0.01"
                            value={line.debit}
                            onChange={(e) =>
                              updateLine(line.id, 'debit', parseFloat(e.target.value) || 0)
                            }
                            className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 font-mono text-right font-semibold outline-none focus:border-indigo-600"
                          />
                        </td>
                        <td className="px-3 py-2 align-top">
                          <input
                            type="number"
                            step="0.01"
                            value={line.credit}
                            onChange={(e) =>
                              updateLine(line.id, 'credit', parseFloat(e.target.value) || 0)
                            }
                            className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 font-mono text-right font-semibold outline-none focus:border-indigo-600"
                          />
                        </td>
                        <td className="px-3 py-2 align-top text-center">
                          <button
                            type="button"
                            disabled={lines.length <= 2}
                            onClick={() => setLines((prev) => prev.filter((l) => l.id !== line.id))}
                            className="p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30"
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
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            setLines((prev) => [
                              ...prev,
                              {
                                id: `fl_${Date.now().toString(36)}_${prev.length}`,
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
                        {!draftBalanced && Math.abs(draftDiff) >= 0.01 && (
                          <span className="text-[11px] font-mono text-amber-700">
                            {tr(lang, 'Écart :', 'الفارق:', 'Diff:')}{' '}
                            {Math.abs(draftDiff).toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                            })}{' '}
                            DZD ({draftDiff > 0 ? tr(lang, 'à créditer', 'للدائن', 'to credit') : tr(lang, 'à débiter', 'للمدين', 'to debit')})
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                      {draftDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">
                      {draftCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {validation && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5 text-xs">
                {validation.errors.map((er, i) => (
                  <div key={i} className="flex items-center gap-1.5 text-rose-700">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{er.message}</span>
                  </div>
                ))}
                {validation.warnings.map((w, i) => (
                  <div key={i} className="flex items-center gap-1.5 text-amber-800">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{w.message}</span>
                  </div>
                ))}
                {validation.errors.length === 0 && (
                  <div className="flex items-center gap-1.5 text-emerald-700 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {tr(lang, 'Écriture conforme aux règles SCF / DGI.', 'القيد مطابق لقواعد SCF / DGI.', 'Entry compliant with SCF / DGI rules.')}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isClosedDate}
                className="px-5 py-2.5 bg-indigo-600 text-white text-xs font-semibold rounded-lg hover:bg-indigo-700 disabled:opacity-40"
              >
                {tr(
                  lang,
                  `Valider & Enregistrer dans Folio ${activeFolio}`,
                  `اعتماد وتسجيل في الصفحة ${activeFolio}`,
                  `Validate & Post to Folio ${activeFolio}`
                )}
              </button>
            </div>
          </form>

          {/* Entries inside current Journal + Folio */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-900">
                {tr(
                  lang,
                  `Écritures enregistrées — Journal ${activeJournal?.code} · Folio ${activeFolio} (${folioEntries.length})`,
                  `القيود المسجلة — اليومية ${activeJournal?.code} · الصفحة ${activeFolio} (${folioEntries.length})`,
                  `Posted Entries — Journal ${activeJournal?.code} · Folio ${activeFolio} (${folioEntries.length})`
                )}
              </h4>
            </div>
            {folioEntries.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {tr(
                  lang,
                  `Aucune écriture sur le Folio ${activeFolio} du journal ${activeJournal?.code}. Utilisez le formulaire ci-dessus pour saisir.`,
                  `لا توجد قيود في الصفحة ${activeFolio} من اليومية ${activeJournal?.code}. استخدم نموذج الإدخال أعلاه.`,
                  `No entries in Folio ${activeFolio} of journal ${activeJournal?.code}. Use the form above to record one.`
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">{tr(lang, 'Date', 'التاريخ', 'Date')}</th>
                      <th className="px-4 py-2.5">{tr(lang, 'Réf', 'المرجع', 'Ref')}</th>
                      <th className="px-4 py-2.5">{tr(lang, 'Libellé & Comptes', 'البيان والحسابات', 'Description & Accounts')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Débit (DZD)', 'مدين (دج)', 'Debit (DZD)')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Crédit (DZD)', 'دائن (دج)', 'Credit (DZD)')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Actions', 'إجراءات', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {folioEntries.map((entry) => {
                      const d = entry.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
                      const c = entry.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
                      return (
                        <tr key={entry.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5 font-mono whitespace-nowrap">{entry.date}</td>
                          <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                            {entry.lineReference || '—'}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{entry.description}</span>
                              {entry.correctionType && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                    entry.correctionType === 'negative_storno'
                                      ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                      : entry.correctionType === 'reversal'
                                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                      : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                  }`}
                                >
                                  {entry.correctionType === 'negative_storno'
                                    ? tr(lang, 'Storno Négatif', 'مبلغ سالب', 'Negative Storno')
                                    : entry.correctionType === 'reversal'
                                    ? tr(lang, 'Contre-passation', 'قيد عكسي', 'Reversal')
                                    : tr(lang, 'Modifiée', 'معدّل', 'Edited')}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {entry.lines
                                .map(
                                  (l) =>
                                    `${l.accountCode}${l.auxiliaryCode ? `/${l.auxiliaryCode}` : ''}`
                                )
                                .join(' · ')}
                            </div>
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${
                              d < 0 ? 'text-rose-600' : 'text-slate-900'
                            }`}
                          >
                            {d.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono tabular-nums font-semibold ${
                              c < 0 ? 'text-rose-600' : 'text-slate-900'
                            }`}
                          >
                            {c.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onOpenCorrection(entry)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded"
                              >
                                <Wrench className="w-3 h-3" />
                                {tr(lang, 'Corriger', 'تصحيح', 'Correct')}
                              </button>
                              <button
                                type="button"
                                onClick={() => onInspectEntry(entry)}
                                className="px-2.5 py-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded"
                              >
                                {tr(lang, 'Détails', 'تفاصيل', 'Inspect')}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-MODE B: OPENING BALANCE AS UNPAID INVOICES                        */}
      {/* ===================================================================== */}
      {subMode === 'opening' && (
        <div className="space-y-5">
          {/* Builder Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {tr(
                    lang,
                    `Saisie du Solde d'Ouverture (${fiscalYear}) en Factures Non Soldées`,
                    `إدخال الرصيد الافتتاحي (${fiscalYear}) كفواتير غير مسددة`,
                    `Opening Balance (${fiscalYear}) as Unpaid Invoices`
                  )}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {tr(
                    lang,
                    "Détaillez chaque créance client (411) et dette fournisseur (401) d'ouverture par numéro de facture et échéance pour un suivi et règlement en un clic.",
                    'سجل كل فاتورة افتتاحية غير مسددة للزبائن (411) والموردين (401) برقم الفاتورة وتاريخ الاستحقاق لتسهيل المتابعة والتسوية لاحقاً.',
                    'Itemize each opening client receivable (411) and supplier payable (401) by invoice number and due date for easy tracking and settlement.'
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <label className="font-medium text-slate-600">
                  {tr(lang, "Date d'ouverture :", 'تاريخ الافتتاح:', 'Opening Date:')}
                </label>
                <input
                  type="date"
                  value={openingDate}
                  onChange={(e) => setOpeningDate(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-mono outline-none focus:border-indigo-600"
                />
              </div>
            </div>

            {/* Add Unpaid Opening Invoice Form */}
            <form
              onSubmit={handleAddDraftOpeningInvoice}
              className="p-4 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end text-xs"
            >
              <div className="space-y-1">
                <label className="font-medium text-slate-600 block">
                  {tr(lang, 'Type Tiers', 'النوع', 'Type')}
                </label>
                <select
                  value={invDirection}
                  onChange={(e) => {
                    setInvDirection(e.target.value as 'receivable' | 'payable');
                    setInvAuxCode('');
                  }}
                  className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-indigo-600"
                >
                  <option value="receivable">{tr(lang, 'Client (411 · À recevoir)', 'زبون (411 · مستحقة لنا)', 'Client (411 · Receivable)')}</option>
                  <option value="payable">{tr(lang, 'Fournisseur (401 · À payer)', 'مورد (401 · واجبة الدفع)', 'Supplier (401 · Payable)')}</option>
                </select>
              </div>

              <div className="space-y-1 lg:col-span-2">
                <label className="font-medium text-slate-600 block">
                  {tr(lang, 'Tiers Auxiliaire *', 'الطرف المساعد *', 'Auxiliary Party *')}
                </label>
                <div className="flex items-center gap-1">
                  <select
                    value={invAuxCode}
                    onChange={(e) => setInvAuxCode(e.target.value)}
                    className="flex-1 bg-white border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-indigo-600"
                    required
                  >
                    <option value="">{tr(lang, '— Choisir tiers —', '— اختر الطرف —', '— Select —')}</option>
                    {normalizedContacts
                      .filter((c) =>
                        invDirection === 'receivable' ? c.type === 'client' : c.type === 'supplier'
                      )
                      .map((c) => (
                        <option key={c.id} value={c.code}>
                          {c.code} — {c.name}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setQuickAuxTarget({ scope: 'opening_invoice' })}
                    title={tr(lang, 'Créer tiers S/AUX', 'إنشاء رمز مساعد', 'Create Auxiliary')}
                    className="p-2 text-indigo-600 bg-white border border-indigo-200 hover:bg-indigo-50 rounded-lg shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-medium text-slate-600 block">
                  {tr(lang, 'N° Facture *', 'رقم الفاتورة *', 'Invoice No. *')}
                </label>
                <input
                  type="text"
                  value={invNumber}
                  onChange={(e) => setInvNumber(e.target.value)}
                  placeholder="FAC-2023-091"
                  className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 font-mono outline-none focus:border-indigo-600"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="font-medium text-slate-600 block">
                  {tr(lang, 'Date / Échéance', 'تاريخ الفاتورة / الاستحقاق', 'Inv / Due Date')}
                </label>
                <input
                  type="date"
                  value={invDueDate}
                  onChange={(e) => setInvDueDate(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 font-mono outline-none focus:border-indigo-600"
                />
              </div>

              <div className="space-y-1">
                <label className="font-medium text-slate-600 block">
                  {tr(lang, 'Reste dû (DZD) *', 'المبلغ غير المسدد (دج) *', 'Unpaid Amount *')}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={invAmount || ''}
                  onChange={(e) => setInvAmount(parseFloat(e.target.value) || 0)}
                  placeholder="125000"
                  className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 font-mono font-semibold outline-none focus:border-indigo-600"
                  required
                />
              </div>

              <button
                type="submit"
                className="px-4 py-2 bg-slate-900 text-white rounded-lg font-semibold hover:bg-black transition-colors"
              >
                + {tr(lang, 'Ajouter facture', 'إضافة فاتورة', 'Add Invoice')}
              </button>
            </form>

            {/* Draft Unpaid Invoices List */}
            {draftOpeningInvoices.length > 0 && (
              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-3 py-2">{tr(lang, 'Compte / Tiers', 'الحساب / الطرف', 'Account / Party')}</th>
                      <th className="px-3 py-2">{tr(lang, 'N° Facture', 'رقم الفاتورة', 'Invoice No.')}</th>
                      <th className="px-3 py-2">{tr(lang, 'Échéance', 'الاستحقاق', 'Due Date')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Débit (411)', 'مدين (411)', 'Debit (411)')}</th>
                      <th className="px-3 py-2 text-right">{tr(lang, 'Crédit (401)', 'دائن (401)', 'Credit (401)')}</th>
                      <th className="px-3 py-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {draftOpeningInvoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="px-3 py-2 font-medium">
                          <span className="font-mono text-indigo-700">{inv.accountCode}/{inv.auxiliaryCode}</span> — {inv.auxiliaryName}
                        </td>
                        <td className="px-3 py-2 font-mono">{inv.invoiceNumber}</td>
                        <td className="px-3 py-2 font-mono">{inv.dueDate}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-700">
                          {inv.direction === 'receivable'
                            ? inv.originalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })
                            : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                          {inv.direction === 'payable'
                            ? inv.originalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })
                            : '—'}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setDraftOpeningInvoices((prev) => prev.filter((x) => x.id !== inv.id))
                            }
                            className="p-1 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Additional Opening Balance Accounts (Capital, Bank, Cash, Assets) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-slate-700">
                  {tr(
                    lang,
                    'Autres comptes de bilan d’ouverture (Capital 101, Banque 512, Caisse 53, Stocks 30... — solde auto sur 890)',
                    'حسابات الميزانية الافتتاحية الأخرى (رأس المال 101، البنك 512، الصندوق 53، المخزون 30... مع التوازن التلقائي على 890)',
                    'Other Opening Balance Accounts (Capital 101, Bank 512, Cash 53, Stock 30... auto-offset on 890)'
                  )}
                </h4>
                <button
                  type="button"
                  onClick={() =>
                    setExtraOpeningLines((prev) => [
                      ...prev,
                      {
                        id: `ex_${Date.now().toString(36)}`,
                        accountCode: '',
                        accountName: '',
                        debit: 0,
                        credit: 0,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {tr(lang, 'Ajouter compte bilan', 'إضافة حساب ميزانية', 'Add Balance Account')}
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {extraOpeningLines.map((l) => (
                  <div
                    key={l.id}
                    className="flex items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                  >
                    <input
                      type="text"
                      list="folio-scf-accounts-list"
                      value={l.accountCode}
                      onChange={(e) => {
                        const code = e.target.value;
                        const matched = accounts.find((a) => a.code === code.trim());
                        setExtraOpeningLines((prev) =>
                          prev.map((x) =>
                            x.id === l.id
                              ? {
                                  ...x,
                                  accountCode: code,
                                  accountName: matched ? getScfAccountLabel(matched, lang) : x.accountName,
                                }
                              : x
                          )
                        );
                      }}
                      placeholder="101"
                      className="w-20 bg-white border border-slate-200 rounded px-2 py-1 font-mono font-bold text-indigo-700"
                    />
                    <button
                      type="button"
                      onClick={() => setQuickAccountTarget({ scope: 'opening_extra', lineId: l.id })}
                      className="p-1 text-indigo-600 hover:bg-indigo-50 rounded"
                      title={tr(lang, 'Créer compte SCF', 'حساب جديد', 'New Account')}
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="text"
                      value={l.accountName}
                      onChange={(e) =>
                        setExtraOpeningLines((prev) =>
                          prev.map((x) => (x.id === l.id ? { ...x, accountName: e.target.value } : x))
                        )
                      }
                      placeholder={tr(lang, 'Intitulé', 'التسمية', 'Label')}
                      className="flex-1 bg-white border border-slate-200 rounded px-2 py-1 min-w-0"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={l.debit || ''}
                      onChange={(e) =>
                        setExtraOpeningLines((prev) =>
                          prev.map((x) =>
                            x.id === l.id ? { ...x, debit: parseFloat(e.target.value) || 0 } : x
                          )
                        )
                      }
                      placeholder={tr(lang, 'Débit', 'مدين', 'Debit')}
                      className="w-24 bg-white border border-slate-200 rounded px-2 py-1 font-mono text-right"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={l.credit || ''}
                      onChange={(e) =>
                        setExtraOpeningLines((prev) =>
                          prev.map((x) =>
                            x.id === l.id ? { ...x, credit: parseFloat(e.target.value) || 0 } : x
                          )
                        )
                      }
                      placeholder={tr(lang, 'Crédit', 'دائن', 'Credit')}
                      className="w-24 bg-white border border-slate-200 rounded px-2 py-1 font-mono text-right"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handlePostOpeningBatchSubmit}
                className="px-5 py-2.5 bg-indigo-600 text-white text-xs font-semibold rounded-lg hover:bg-indigo-700"
              >
                {tr(
                  lang,
                  `Valider & Générer le Journal d'Ouverture (O1)`,
                  `اعتماد وتوليد قيد الرصيد الافتتاحي (O1)`,
                  `Validate & Post Opening Journal (O1)`
                )}
              </button>
            </div>
          </div>

          {/* Unpaid Opening Invoices Follow-up Register */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {tr(
                    lang,
                    `Suivi des Factures d'Ouverture Non Soldées (${dossierOpeningInvoices.length})`,
                    `متابعة الفواتير الافتتاحية غير المسددة (${dossierOpeningInvoices.length})`,
                    `Unpaid Opening Invoices Tracker (${dossierOpeningInvoices.length})`
                  )}
                </h3>
                <div className="flex flex-wrap gap-4 text-xs text-slate-500 mt-1">
                  <span>
                    {tr(lang, 'Créances clients à recouvrer :', 'ديون الزبائن قيد التحصيل:', 'Receivables due:')}{' '}
                    <strong className="font-mono text-emerald-700">
                      {openingKpis.recOpen.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                    </strong>
                  </span>
                  <span>
                    {tr(lang, 'Dettes fournisseurs à payer :', 'ديون الموردين واجبة الدفع:', 'Payables due:')}{' '}
                    <strong className="font-mono text-rose-700">
                      {openingKpis.payOpen.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                    </strong>
                  </span>
                  {openingKpis.overdueCount > 0 && (
                    <span className="text-amber-700 font-semibold">
                      {openingKpis.overdueCount}{' '}
                      {tr(lang, 'échue(s) / en retard', 'متأخرة السداد', 'overdue')}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    { id: 'all', label: tr(lang, 'Toutes', 'الكل', 'All') },
                    { id: 'open', label: tr(lang, 'Non soldées', 'غير مسددة', 'Unpaid') },
                    { id: 'receivable', label: tr(lang, 'Clients (411)', 'الزبائن (411)', 'Clients (411)') },
                    { id: 'payable', label: tr(lang, 'Fournisseurs (401)', 'الموردون (401)', 'Suppliers (401)') },
                    { id: 'settled', label: tr(lang, 'Soldées', 'مسددة', 'Settled') },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setOpeningFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg font-medium ${
                      openingFilter === tab.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredOpeningInvoices.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {tr(
                  lang,
                  "Aucune facture d'ouverture dans cette vue.",
                  'لا توجد فواتير افتتاحية في هذا العرض.',
                  'No opening invoices in this filter.'
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-4 py-2.5">{tr(lang, 'N° Facture', 'رقم الفاتورة', 'Invoice No.')}</th>
                      <th className="px-4 py-2.5">{tr(lang, 'Tiers (S/AUX)', 'الطرف المساعد', 'Auxiliary')}</th>
                      <th className="px-4 py-2.5">{tr(lang, 'Échéance', 'الاستحقاق', 'Due Date')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Montant initial', 'المبلغ الأصلي', 'Original')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Réglé', 'المسدد', 'Paid')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Reste dû', 'المتبقي', 'Remaining')}</th>
                      <th className="px-4 py-2.5 text-center">{tr(lang, 'Statut', 'الحالة', 'Status')}</th>
                      <th className="px-4 py-2.5 text-right">{tr(lang, 'Action', 'إجراء', 'Action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredOpeningInvoices.map((inv) => {
                      const today = new Date().toISOString().slice(0, 10);
                      const isOverdue = inv.status !== 'settled' && inv.dueDate && inv.dueDate < today;
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5 font-mono font-bold text-indigo-700">
                            {inv.invoiceNumber}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-slate-900">{inv.auxiliaryName}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {inv.accountCode}/{inv.auxiliaryCode}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-mono">
                            <span className={isOverdue ? 'text-rose-700 font-semibold' : 'text-slate-700'}>
                              {inv.dueDate}
                            </span>
                            {isOverdue && (
                              <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                                {tr(lang, 'Échue', 'متأخرة', 'Overdue')}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {inv.originalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                            {inv.paidAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                            {inv.remainingAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-4 py-2.5 text-center">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                inv.status === 'settled'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : inv.status === 'partial'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {inv.status === 'settled'
                                ? tr(lang, 'Soldée', 'مسددة', 'Settled')
                                : inv.status === 'partial'
                                ? tr(lang, 'Partielle', 'جزئية', 'Partial')
                                : tr(lang, 'Non soldée', 'غير مسددة', 'Unpaid')}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {inv.status !== 'settled' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSettlingInvoice(inv);
                                  setSettleAmount(inv.remainingAmount);
                                  setSettleJournalCode(treasuryJournals[0]?.code || 'B');
                                }}
                                className="inline-flex items-center gap-1 px-3 py-1 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded"
                              >
                                <Landmark className="w-3 h-3" />
                                {inv.direction === 'receivable'
                                  ? tr(lang, 'Encaisser', 'تحصيل', 'Collect')
                                  : tr(lang, 'Régler', 'تسديد', 'Pay')}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Settlement Modal for Unpaid Opening Invoice */}
      {settlingInvoice && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4"
          onClick={() => setSettlingInvoice(null)}
        >
          <div
            dir={lang === 'ar' ? 'rtl' : 'ltr'}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4 shadow-xl text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-bold text-slate-900">
              {settlingInvoice.direction === 'receivable'
                ? tr(lang, 'Encaissement facture ouverture', 'تحصيل فاتورة افتتاحية', 'Collect Opening Invoice')
                : tr(lang, 'Règlement facture ouverture', 'تسديد فاتورة افتتاحية', 'Pay Opening Invoice')}{' '}
              · {settlingInvoice.invoiceNumber}
            </h3>
            <p className="text-slate-600">
              {settlingInvoice.auxiliaryCode} — {settlingInvoice.auxiliaryName} ·{' '}
              {tr(lang, 'Reste dû :', 'المتبقي:', 'Remaining:')}{' '}
              <strong>{settlingInvoice.remainingAmount.toLocaleString()} DZD</strong>
            </p>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="font-medium text-slate-600 block">
                  {tr(lang, 'Journal de trésorerie', 'يومية الخزينة (بنك / صندوق)', 'Treasury Journal')}
                </label>
                <select
                  value={settleJournalCode}
                  onChange={(e) => setSettleJournalCode(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 font-semibold"
                >
                  {(treasuryJournals.length > 0 ? treasuryJournals : journals).map((j) => (
                    <option key={j.code} value={j.code}>
                      {j.code} — {getJournalDisplayLabel(j, lang)} ({j.mainAccount || '512/53'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-medium text-slate-600 block">
                    {tr(lang, 'Date règlement', 'تاريخ التسوية', 'Settlement Date')}
                  </label>
                  <input
                    type="date"
                    value={settleDate}
                    onChange={(e) => setSettleDate(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-slate-600 block">
                    {tr(lang, 'Montant (DZD)', 'المبلغ (دج)', 'Amount (DZD)')}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={settlingInvoice.remainingAmount}
                    value={settleAmount}
                    onChange={(e) => setSettleAmount(parseFloat(e.target.value) || 0)}
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono font-bold"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSettlingInvoice(null)}
                className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={settleAmount <= 0 || settleAmount > settlingInvoice.remainingAmount + 0.01}
                onClick={() => {
                  const j =
                    journals.find((x) => x.code === settleJournalCode) ||
                    journals.find((x) => x.nature === 'banque') ||
                    journals[0];
                  const stlEntry = buildOpeningInvoiceSettlementEntry(
                    settlingInvoice,
                    j,
                    settleAmount,
                    settleDate,
                    lang
                  );
                  onSettleOpeningInvoice(settlingInvoice.id, stlEntry, settleAmount);
                  setSettlingInvoice(null);
                }}
                className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-semibold hover:bg-indigo-700 disabled:opacity-40"
              >
                {tr(lang, 'Valider & Comptabiliser', 'اعتماد وترحيل القيد', 'Post Settlement')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Account Creation Modal */}
      {quickAccountTarget && (
        <QuickCreateAccountModal
          lang={lang}
          accounts={accounts}
          initialCode={
            quickAccountTarget.scope === 'folio'
              ? lines.find((l) => l.id === quickAccountTarget.lineId)?.accountCode || ''
              : extraOpeningLines.find((l) => l.id === quickAccountTarget.lineId)?.accountCode || ''
          }
          onClose={() => setQuickAccountTarget(null)}
          onCreated={(newAcc) => {
            onCreateAccount(newAcc);
            if (quickAccountTarget.scope === 'folio') {
              setLines((prev) =>
                prev.map((l) =>
                  l.id === quickAccountTarget.lineId
                    ? {
                        ...l,
                        accountCode: newAcc.code,
                        accountName: getScfAccountLabel(newAcc, lang),
                      }
                    : l
                )
              );
            } else {
              setExtraOpeningLines((prev) =>
                prev.map((l) =>
                  l.id === quickAccountTarget.lineId
                    ? {
                        ...l,
                        accountCode: newAcc.code,
                        accountName: getScfAccountLabel(newAcc, lang),
                      }
                    : l
                )
              );
            }
          }}
        />
      )}

      {/* Inline Auxiliary Creation Modal */}
      {quickAuxTarget && (
        <QuickCreateAuxiliaryModal
          lang={lang}
          contacts={contacts}
          defaultType={
            quickAuxTarget.scope === 'opening_invoice'
              ? invDirection === 'receivable'
                ? 'client'
                : 'supplier'
              : (lines.find((l) => l.id === quickAuxTarget.lineId)?.accountCode || '').startsWith('41')
              ? 'client'
              : 'supplier'
          }
          onClose={() => setQuickAuxTarget(null)}
          onCreated={(newContact) => {
            onCreateContact(newContact);
            if (quickAuxTarget.scope === 'opening_invoice') {
              setInvDirection(newContact.type === 'client' ? 'receivable' : 'payable');
              setInvAuxCode(newContact.code || '');
            } else if (quickAuxTarget.lineId) {
              setLines((prev) =>
                prev.map((l) =>
                  l.id === quickAuxTarget.lineId
                    ? {
                        ...l,
                        auxiliaryCode: newContact.code,
                        auxiliaryName: newContact.name,
                      }
                    : l
                )
              );
            }
          }}
        />
      )}
    </div>
  );
};
