import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AccountSCF,
  AssetsInventoryFxWorkspaceState,
  BankStatementLine,
  CompanyInfo,
  Contact,
  JournalEntry,
  Language,
  PaymentJustificationStatus,
  StoredDocument,
  TaxDeclarationInstance,
} from '../types';
import {
  DunningLevel,
  applyLettrageToEntries,
  autoMatchBankStatementLines,
  buildBankAdjustmentEntryFromStatementLine,
  buildCustomerDunningList,
  clearLettrageFromEntries,
  computeBankReconciliation,
  computeG50TaxReconciliation,
  exportPeriodicBalancesToExcel,
  extractLedgerBankLines,
  extractLettrageRows,
  generateDunningLetterText,
  runAutoLettrage,
  verifyTrialBalance,
} from '../utils/reconciliationEngine';
import {
  TrackedPaymentRow,
  buildAccount47EntryFromBankStatementLine,
  buildPaymentTrackingLedger,
  buildRegularizationEntryFrom47,
  detectPaymentMethodAndReference,
  exportPaymentTrackingToExcel,
  getPaymentMethodLabel,
  routePaymentEntryToAccount47,
} from '../utils/paymentJustificationEngine';
import { storeJustifyingDocument, updateDocumentVerification } from '../services/documentVaultService';
import { round2 } from '../utils/assetsInventoryFxEngine';
import { getScfAccountLabel } from '../data/scfChartOfAccounts';
import { tr } from '../utils/i18n';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  Link2,
  Mail,
  Paperclip,
  Plus,
  Printer,
  Search,
  Sparkles,
  Unlink,
  Upload,
} from 'lucide-react';

interface Props {
  lang: Language;
  activeDossierId: string;
  company: CompanyInfo;
  entries: JournalEntry[];
  accounts: AccountSCF[];
  contacts: Contact[];
  declarations: TaxDeclarationInstance[];
  documents?: StoredDocument[];
  opsState: AssetsInventoryFxWorkspaceState;
  username: string;
  initialSubTab?: SubTab;
  onUpdateEntries: (updater: (prev: JournalEntry[]) => JournalEntry[]) => void;
  onPostEntry: (entry: JournalEntry, note: string) => void;
  onUpdateOpsState: (
    updater: (prev: AssetsInventoryFxWorkspaceState) => AssetsInventoryFxWorkspaceState
  ) => void;
  onDocumentStored?: (doc: StoredDocument) => void;
  onDocumentUpdated?: (doc: StoredDocument) => void;
  onInspectEntry?: (entry: JournalEntry, documentId?: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

type SubTab = 'lettrage' | 'bank' | 'payments_47' | 'balance_check' | 'g50';

export const ReconciliationAndAuditPanel: React.FC<Props> = ({
  lang,
  activeDossierId,
  company,
  entries,
  accounts,
  contacts,
  declarations,
  documents = [],
  opsState,
  username,
  initialSubTab,
  onUpdateEntries,
  onPostEntry,
  onUpdateOpsState,
  onDocumentStored,
  onDocumentUpdated,
  onInspectEntry,
  onNotify,
}) => {
  const isRTL = lang === 'ar';
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab || 'lettrage');

  // ---- LETTRAGE STATE ----
  const [lettrageDir, setLettrageDir] = useState<'all' | 'client' | 'supplier'>('all');
  const [lettrageStatus, setLettrageStatus] = useState<'open' | 'matched' | 'all'>('open');
  const [auxFilter, setAuxFilter] = useState<string>('all');
  const [selectedLineKeys, setSelectedLineKeys] = useState<string[]>([]);
  const [dunningOpenFor, setDunningOpenFor] = useState<{
    auxiliaryCode: string;
    level: DunningLevel;
  } | null>(null);

  const allLettrageRows = useMemo(
    () => extractLettrageRows(entries, contacts),
    [entries, contacts]
  );

  const visibleLettrageRows = useMemo(() => {
    return allLettrageRows.filter((r) => {
      if (lettrageDir !== 'all' && r.direction !== lettrageDir) return false;
      if (lettrageStatus === 'open' && r.lettrageCode) return false;
      if (lettrageStatus === 'matched' && !r.lettrageCode) return false;
      if (auxFilter !== 'all' && r.auxiliaryCode !== auxFilter) return false;
      return true;
    });
  }, [allLettrageRows, lettrageDir, lettrageStatus, auxFilter]);

  const selectedBalance = useMemo(() => {
    const set = new Set(selectedLineKeys);
    let d = 0;
    let c = 0;
    for (const r of allLettrageRows) {
      if (set.has(`${r.entryId}::${r.lineId}`)) {
        d += r.debit;
        c += r.credit;
      }
    }
    return {
      debit: round2(d),
      credit: round2(c),
      diff: round2(d - c),
      balanced: selectedLineKeys.length >= 2 && Math.abs(d - c) < 0.01,
    };
  }, [allLettrageRows, selectedLineKeys]);

  const dunningList = useMemo(
    () => buildCustomerDunningList(entries, contacts),
    [entries, contacts]
  );

  const dunningAuxCodes = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of allLettrageRows) {
      map.set(r.auxiliaryCode, r.auxiliaryName);
    }
    return Array.from(map.entries());
  }, [allLettrageRows]);

  const handleAutoLettrage = () => {
    const res = runAutoLettrage(entries, contacts);
    if (res.matchedGroups === 0) {
      onNotify(
        'info',
        tr(
          lang,
          'Aucune nouvelle correspondance automatique détectée.',
          'لم يتم العثور على مطابقات تلقائية جديدة.',
          'No new automatic matches detected.'
        )
      );
      return;
    }
    onUpdateEntries(() => res.updatedEntries);
    setSelectedLineKeys([]);
    onNotify(
      'success',
      tr(
        lang,
        `Lettrage automatique terminé : ${res.matchedGroups} groupe(s) (${res.matchedLines} lignes).`,
        `اكتملت المطابقة الآلية: ${res.matchedGroups} مجموعة (${res.matchedLines} سطور).`,
        `Auto-matching complete: ${res.matchedGroups} group(s) (${res.matchedLines} lines).`
      )
    );
  };

  const handleManualLettrage = () => {
    if (!selectedBalance.balanced) return;
    const used = new Set(
      allLettrageRows.map((r) => r.lettrageCode).filter((c): c is string => Boolean(c))
    );
    let idx = 1;
    let code = `M${idx}`;
    while (used.has(code)) {
      idx += 1;
      code = `M${idx}`;
    }
    const targets = selectedLineKeys.map((k) => {
      const [entryId, lineId] = k.split('::');
      return { entryId, lineId };
    });
    onUpdateEntries((prev) => applyLettrageToEntries(prev, targets, code));
    setSelectedLineKeys([]);
    onNotify(
      'success',
      tr(
        lang,
        `Lettrage manuel appliqué sous le repère ${code}.`,
        `تم تطبيق المطابقة اليدوية بالرمز ${code}.`,
        `Manual reconciliation applied with code ${code}.`
      )
    );
  };

  // ---- BANK RECONCILIATION STATE ----
  const [bankAccountCode, setBankAccountCode] = useState('512');
  const [statementDate, setStatementDate] = useState(`${company.fiscalYear}-12-31`);
  const [statementClosingBalance, setStatementClosingBalance] = useState<number>(0);
  const [newStDate, setNewStDate] = useState(`${company.fiscalYear}-03-15`);
  const [newStRef, setNewStRef] = useState('VIR-001');
  const [newStLabel, setNewStLabel] = useState('');
  const [newStDebit, setNewStDebit] = useState<number>(0);
  const [newStCredit, setNewStCredit] = useState<number>(0);
  const [selectedBookKey, setSelectedBookKey] = useState<string | null>(null);
  const [selectedBankId, setSelectedBankId] = useState<string | null>(null);

  const dossierBankLines = useMemo(
    () =>
      (opsState.bankStatementLines || []).filter(
        (l) => l.dossierId === activeDossierId && l.bankAccountCode === bankAccountCode
      ),
    [opsState.bankStatementLines, activeDossierId, bankAccountCode]
  );

  const ledgerBankLines = useMemo(
    () => extractLedgerBankLines(entries, bankAccountCode, opsState.bankStatementLines || []),
    [entries, bankAccountCode, opsState.bankStatementLines]
  );

  const bankReport = useMemo(
    () =>
      computeBankReconciliation({
        entries,
        bankAccountCode,
        statementLines: opsState.bankStatementLines || [],
        statementDate,
        statementClosingBalance,
      }),
    [entries, bankAccountCode, opsState.bankStatementLines, statementDate, statementClosingBalance]
  );

  const handleAddStatementLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStLabel.trim() || (newStDebit <= 0 && newStCredit <= 0)) return;
    const detected = detectPaymentMethodAndReference(`${newStLabel} ${newStRef}`, undefined, newStRef);
    const item: BankStatementLine = {
      id: `bnkst_${Date.now().toString(36)}`,
      dossierId: activeDossierId,
      bankAccountCode,
      date: newStDate,
      reference: newStRef.trim() || detected.paymentReference || 'RELEVE',
      label: newStLabel.trim(),
      debit: round2(Math.max(0, newStDebit)),
      credit: round2(Math.max(0, newStCredit)),
      reconciled: false,
      paymentMethod: detected.paymentMethod,
      paymentReference: detected.paymentReference || newStRef.trim() || undefined,
      justificationStatus: 'missing',
    };
    onUpdateOpsState((prev) => ({
      ...prev,
      bankStatementLines: [item, ...(prev.bankStatementLines || [])],
    }));
    setNewStLabel('');
    setNewStDebit(0);
    setNewStCredit(0);
  };

  const handleImportBankCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);
      const imported: BankStatementLine[] = rows
        .map((r, i) => {
          const keys = Object.keys(r);
          const pick = (pats: string[]) => {
            const k = keys.find((x) => pats.some((p) => x.toLowerCase().includes(p)));
            return k ? r[k] : undefined;
          };
          const deb = Number(pick(['debit', 'sortie', 'retrait'])) || 0;
          const cred = Number(pick(['credit', 'entree', 'versement'])) || 0;
          const rawRef = String(pick(['ref', 'num', 'piece', 'cheq']) || `IMP-${i + 1}`);
          const rawLabel = String(pick(['lib', 'label', 'desc', 'motif']) || 'Opération relevé');
          const detected = detectPaymentMethodAndReference(`${rawLabel} ${rawRef}`, undefined, rawRef);
          return {
            id: `bnkimp_${Date.now().toString(36)}_${i}`,
            dossierId: activeDossierId,
            bankAccountCode,
            date: String(pick(['date']) || newStDate).slice(0, 10),
            reference: rawRef,
            label: rawLabel,
            debit: round2(Math.max(0, deb)),
            credit: round2(Math.max(0, cred)),
            reconciled: false,
            paymentMethod: detected.paymentMethod,
            paymentReference: detected.paymentReference || rawRef,
            justificationStatus: 'missing' as const,
          };
        })
        .filter((l) => l.debit > 0 || l.credit > 0);
      onUpdateOpsState((prev) => ({
        ...prev,
        bankStatementLines: [...imported, ...(prev.bankStatementLines || [])],
      }));
      onNotify(
        'success',
        tr(
          lang,
          `${imported.length} ligne(s) de relevé bancaire importée(s).`,
          `تم استيراد ${imported.length} سطر(أسطر) من الكشف البنكي.`,
          `${imported.length} bank statement line(s) imported.`
        )
      );
    } catch (err: any) {
      onNotify('error', err.message || 'Erreur lecture fichier relevé.');
    }
    e.target.value = '';
  };

  const handlePairBookAndBank = () => {
    if (!selectedBookKey || !selectedBankId) return;
    const [entryId, lineId] = selectedBookKey.split('::');
    onUpdateOpsState((prev) => ({
      ...prev,
      bankStatementLines: (prev.bankStatementLines || []).map((s) =>
        s.id === selectedBankId
          ? { ...s, reconciled: true, matchedEntryId: entryId, matchedLineId: lineId }
          : s
      ),
    }));
    setSelectedBookKey(null);
    setSelectedBankId(null);
    onNotify(
      'success',
      tr(lang, 'Écriture rapprochée avec le relevé bancaire.', 'تمت مطابقة القيد مع الكشف البنكي.', 'Book entry matched with bank statement.')
    );
  };

  // ---- TRIAL BALANCE CHECK & G50 ----
  const trialAudit = useMemo(
    () => verifyTrialBalance(entries, accounts, lang),
    [entries, accounts, lang]
  );
  const [exportPeriodicity, setExportPeriodicity] = useState<'monthly' | 'quarterly'>('monthly');
  const [g50Period, setG50Period] = useState<string>(company.fiscalYear);
  const g50Recon = useMemo(
    () =>
      computeG50TaxReconciliation({
        entries,
        declarations,
        periodKey: g50Period,
      }),
    [entries, declarations, g50Period]
  );

  // ---- PAYMENT TRACKING & ACCOUNT 47 SUSPENSE STATE ----
  const [payMethodFilter, setPayMethodFilter] = useState<string>('all');
  const [payStatusFilter, setPayStatusFilter] = useState<'all' | PaymentJustificationStatus>('all');
  const [paySearch, setPaySearch] = useState('');
  const [regularizeTargetRowId, setRegularizeTargetRowId] = useState<string | null>(null);
  const [regTargetAccount, setRegTargetAccount] = useState<string>('401');
  const [regVatAmount, setRegVatAmount] = useState<number>(0);
  const [regAuxCode, setRegAuxCode] = useState<string>('');
  const [regDate, setRegDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [isAttachingForRowId, setIsAttachingForRowId] = useState<string | null>(null);

  const trackedPayments = useMemo(
    () =>
      buildPaymentTrackingLedger({
        entries,
        documents,
        bankStatementLines: (opsState.bankStatementLines || []).filter(
          (l) => l.dossierId === activeDossierId
        ),
      }),
    [entries, documents, opsState.bankStatementLines, activeDossierId]
  );

  const filteredPayments = useMemo(() => {
    const q = paySearch.trim().toLowerCase();
    return trackedPayments.filter((r) => {
      if (payMethodFilter !== 'all' && r.paymentMethod !== payMethodFilter) return false;
      if (payStatusFilter !== 'all' && r.justificationStatus !== payStatusFilter) return false;
      if (q) {
        const hay = `${r.description} ${r.paymentReference || ''} ${r.accountCode} ${r.linkedDocument?.fileName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [trackedPayments, payMethodFilter, payStatusFilter, paySearch]);

  const paymentStats = useMemo(() => {
    let totalCount = trackedPayments.length;
    let total47Count = 0;
    let total47Amount = 0;
    let pendingVerifyCount = 0;
    let justifiedCount = 0;
    for (const r of trackedPayments) {
      if (r.justificationStatus === 'unjustified_47') {
        total47Count += 1;
        total47Amount += r.amountDzd;
      } else if (r.justificationStatus === 'pending_verification') {
        pendingVerifyCount += 1;
      } else {
        justifiedCount += 1;
      }
    }
    return {
      totalCount,
      total47Count,
      total47Amount: round2(total47Amount),
      pendingVerifyCount,
      justifiedCount,
    };
  }, [trackedPayments]);

  const handleAttachInvoiceToPaymentRow = async (row: TrackedPaymentRow, file: File) => {
    setIsAttachingForRowId(row.id);
    try {
      const stored = await storeJustifyingDocument(file, {
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sourceType: 'ocr',
        documentMetadata: {
          documentType: 'Facture / Pièce justificative',
          paymentMethod: row.paymentMethod,
          paymentReference: row.paymentReference,
          ttcAmount: row.amountDzd,
          currency: 'DZD',
        },
      });
      onDocumentStored?.(stored);

      if (row.sourceKind === 'journal_entry' && row.entry) {
        const targetId = row.entry.id;
        onUpdateEntries((prev) =>
          prev.map((e) =>
            e.id === targetId
              ? {
                  ...e,
                  justifyingDocumentId: stored.id,
                  documentId: e.documentId || stored.id,
                  documentUrl: e.documentUrl || stored.fileUrl,
                }
              : e
          )
        );
      } else if (row.sourceKind === 'bank_statement_line' && row.bankLine) {
        const targetLineId = row.bankLine.id;
        onUpdateOpsState((prev) => ({
          ...prev,
          bankStatementLines: (prev.bankStatementLines || []).map((l) =>
            l.id === targetLineId
              ? {
                  ...l,
                  justifyingDocumentId: stored.id,
                  justificationStatus: 'pending_verification',
                }
              : l
          ),
        }));
      }

      onNotify(
        'success',
        tr(
          lang,
          `Justificatif "${file.name}" archivé et lié. Vérifiez puis confirmez la régularisation du compte 47.`,
          `تمت أرشفة الوثيقة "${file.name}" وربطها. تحقق منها ثم أكد تسوية حساب 47.`,
          `Document "${file.name}" archived and linked. Verify to confirm Account 47 regularization.`
        )
      );
    } catch (err: any) {
      onNotify('error', err.message || 'Erreur lors de l’archivage du justificatif.');
    } finally {
      setIsAttachingForRowId(null);
    }
  };

  const handleConfirmRegularization47 = async (row: TrackedPaymentRow) => {
    if (!row.entry || !row.linkedDocument) return;
    let verifiedDoc = row.linkedDocument;
    if (verifiedDoc.verificationStatus !== 'verified') {
      try {
        verifiedDoc = await updateDocumentVerification(verifiedDoc.id, {
          verificationStatus: 'verified',
          verifiedBy: username,
          verificationNote: `Validé pour régularisation Compte 47 (${row.paymentReference || row.date})`,
        });
        onDocumentUpdated?.(verifiedDoc);
      } catch (err: any) {
        onNotify('error', err.message || 'Erreur validation document.');
        return;
      }
    }

    const matchedAcc = accounts.find((a) => a.code === regTargetAccount.trim());
    const targetName = matchedAcc ? getScfAccountLabel(matchedAcc, lang) : regTargetAccount.trim();
    const matchedAux = contacts.find((c) => c.code === regAuxCode);

    const { regularizationEntry, updatedSuspenseEntry } = buildRegularizationEntryFrom47({
      suspenseEntry: row.entry,
      targetAccountCode: regTargetAccount.trim() || '401',
      targetAccountName: targetName || 'Fournisseurs',
      justifyingDoc: verifiedDoc,
      date: regDate,
      vatAmount: regVatAmount,
      auxiliaryCode: matchedAux?.code,
      auxiliaryName: matchedAux?.name,
      lang,
    });

    onUpdateEntries((prev) =>
      prev.map((e) => (e.id === updatedSuspenseEntry.id ? updatedSuspenseEntry : e))
    );
    onPostEntry(
      regularizationEntry,
      tr(
        lang,
        `Régularisation Compte 47 -> ${regTargetAccount} (${verifiedDoc.fileName})`,
        `تسوية حساب 47 -> ${regTargetAccount} (${verifiedDoc.fileName})`,
        `Account 47 Regularization -> ${regTargetAccount} (${verifiedDoc.fileName})`
      )
    );
    setRegularizeTargetRowId(null);
    setRegVatAmount(0);
    setRegAuxCode('');
  };

  const selectedDunningItem = dunningOpenFor
    ? dunningList.find((x) => x.auxiliaryCode === dunningOpenFor.auxiliaryCode)
    : undefined;
  const activeDunningLetter =
    selectedDunningItem && dunningOpenFor
      ? generateDunningLetterText({
          item: selectedDunningItem,
          level: dunningOpenFor.level,
          company,
          lang,
          date: new Date().toISOString().slice(0, 10),
        })
      : null;

  return (
    <div dir={isRTL ? 'rtl' : 'ltr'} className="space-y-6">
      {/* Header & Sub-Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            {tr(
              lang,
              'Lettrage, Rapprochement Bancaire, Paiements (Cpt 47) & G50',
              'المطابقة، التسوية البنكية، متابعة المدفوعات (حساب 47) و G50',
              'Lettrage, Bank Reconciliation, Payments (Acc 47) & G50 Controls'
            )}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(
              lang,
              'Rapprochement tiers 411/401 · Suivi chèques/virements & compte 47 sans justificatif · État bancaire 512 · Balance & G50.',
              'مطابقة 411/401 · متابعة الشيكات والتحويلات وحساب الانتظار 47 · التسوية البنكية 512 · تدقيق الميزان و G50.',
              '411/401 matching · Cheque/transfer tracking & Account 47 suspense · 512 Bank Recon · Trial Balance & G50.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'lettrage', label: tr(lang, 'Lettrage & Relances', 'المطابقة والتذكير (Lettrage)', 'Lettrage & Dunning') },
              { id: 'bank', label: tr(lang, 'Rapprochement Bancaire', 'التسوية البنكية', 'Bank Reconciliation') },
              {
                id: 'payments_47',
                label: tr(
                  lang,
                  `Paiements & Attente 47 (${paymentStats.total47Count + paymentStats.pendingVerifyCount})`,
                  `المدفوعات وحساب 47 (${paymentStats.total47Count + paymentStats.pendingVerifyCount})`,
                  `Payments & Acc 47 (${paymentStats.total47Count + paymentStats.pendingVerifyCount})`
                ),
              },
              { id: 'balance_check', label: tr(lang, 'Vérif. Balance & Excel', 'تدقيق الميزان والتصدير', 'Trial Balance Check') },
              { id: 'g50', label: tr(lang, 'Rapprochement G50', 'مطابقة الضرائب G50', 'G50 Tax Match') },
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
      {/* TAB 1: LETTRAGE 411/401 & 3-LEVEL CUSTOMER DUNNING                    */}
      {/* ===================================================================== */}
      {subTab === 'lettrage' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 no-print">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={lettrageDir}
                  onChange={(e) => setLettrageDir(e.target.value as any)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <option value="all">{tr(lang, 'Clients (411) & Fournisseurs (401)', 'الزبائن (411) والموردون (401)', 'Clients & Suppliers')}</option>
                  <option value="client">{tr(lang, 'Clients (411) uniquement', 'الزبائن (411) فقط', 'Clients (411) only')}</option>
                  <option value="supplier">{tr(lang, 'Fournisseurs (401) uniquement', 'الموردون (401) فقط', 'Suppliers (401) only')}</option>
                </select>
                <select
                  value={lettrageStatus}
                  onChange={(e) => setLettrageStatus(e.target.value as any)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <option value="open">{tr(lang, 'Non lettrées uniquement', 'غير المطابقة فقط', 'Unmatched Only')}</option>
                  <option value="matched">{tr(lang, 'Lettrées uniquement', 'المطابقة فقط', 'Matched Only')}</option>
                  <option value="all">{tr(lang, 'Toutes les écritures tiers', 'جميع حركات الغير', 'All Lines')}</option>
                </select>
                <select
                  value={auxFilter}
                  onChange={(e) => setAuxFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-medium max-w-xs"
                >
                  <option value="all">{tr(lang, 'Tous les tiers', 'كل الأطراف', 'All Parties')}</option>
                  {dunningAuxCodes.map(([code, name]) => (
                    <option key={code} value={code}>
                      {code} · {name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedLineKeys.length > 0 && (
                  <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                    <span className="font-mono tabular-nums">
                      {tr(lang, 'Écart sélection:', 'فارق التحديد:', 'Selection diff:')}{' '}
                      <strong className={selectedBalance.balanced ? 'text-emerald-700' : 'text-amber-700'}>
                        {selectedBalance.diff.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                      </strong>
                    </span>
                    <button
                      type="button"
                      disabled={!selectedBalance.balanced}
                      onClick={handleManualLettrage}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 text-white rounded font-semibold disabled:opacity-40 whitespace-nowrap"
                    >
                      <Link2 className="w-3 h-3" />
                      {tr(lang, 'Lettrer sélection', 'مطابقة يدوية', 'Match Selected')}
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleAutoLettrage}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {tr(lang, 'Lettrage Automatique', 'مطابقة آلية', 'Auto-Match')}
                </button>
              </div>
            </div>

            {visibleLettrageRows.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                {tr(lang, 'Aucune écriture tiers dans ce filtre.', 'لا توجد حركات مطابقة لهذا الفلتر.', 'No client/supplier lines matching this filter.')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-3 py-2.5 w-8" />
                      <th className="px-3 py-2.5">{tr(lang, 'Date', 'التاريخ', 'Date')}</th>
                      <th className="px-3 py-2.5">{tr(lang, 'Tiers (S/AUX)', 'الطرف المساعد', 'Auxiliary')}</th>
                      <th className="px-3 py-2.5">{tr(lang, 'Pièce & Libellé', 'المرجع والبيان', 'Ref & Description')}</th>
                      <th className="px-3 py-2.5 text-right">{tr(lang, 'Débit', 'مدين', 'Debit')}</th>
                      <th className="px-3 py-2.5 text-right">{tr(lang, 'Crédit', 'دائن', 'Credit')}</th>
                      <th className="px-3 py-2.5">{tr(lang, 'Repère Lettrage', 'رمز المطابقة', 'Match Ref')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleLettrageRows.map((row) => {
                      const key = `${row.entryId}::${row.lineId}`;
                      const checked = selectedLineKeys.includes(key);
                      return (
                        <tr key={key} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5">
                            {!row.lettrageCode && (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedLineKeys((prev) =>
                                    e.target.checked ? [...prev, key] : prev.filter((x) => x !== key)
                                  )
                                }
                                className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600"
                              />
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">{row.date}</td>
                          <td className="px-3 py-2.5">
                            <span className="font-mono font-semibold text-indigo-700">{row.auxiliaryCode}</span>
                            <span className="text-slate-600 mx-1">·</span>
                            <span className="text-slate-800">{row.auxiliaryName}</span>
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="font-mono text-slate-500">{row.pieceRef}</span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            <span className="text-slate-900">{row.description}</span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {row.debit > 0 ? row.debit.toLocaleString(undefined, { minimumFractionDigits: 2 }) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {row.credit > 0 ? row.credit.toLocaleString(undefined, { minimumFractionDigits: 2 }) : '—'}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {row.lettrageCode ? (
                              <div className="inline-flex items-center gap-2 text-emerald-700 font-mono font-bold">
                                <span>{row.lettrageCode}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateEntries((prev) =>
                                      clearLettrageFromEntries(prev, row.lettrageCode!)
                                    )
                                  }
                                  className="text-slate-400 hover:text-rose-600"
                                  title={tr(lang, 'Délettrer', 'إلغاء المطابقة', 'Unmatch')}
                                >
                                  <Unlink className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-amber-700">
                                {tr(lang, 'Ouverte', 'مفتوحة', 'Open')} ({row.daysOverdue}j)
                              </span>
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

          {/* 3-Level Customer Dunning / Relances Clients */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 no-print">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {tr(
                    lang,
                    'Relances Clients (3 niveaux de lettres de rappel)',
                    'رسائل تذكير الزبائن المتأخرين (3 مستويات)',
                    'Customer Dunning Reminders (3 Escalation Levels)'
                  )}
                </h3>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Niveau 1 : Rappel amiable (≤30j) · Niveau 2 : Relance ferme (31–60j) · Niveau 3 : Mise en demeure (>60j).',
                    'المستوى 1: تذكير ودي · المستوى 2: تذكير ثانٍ رسمي · المستوى 3: إعذار قبل المتابعة القضائية.',
                    'Level 1: Friendly (≤30d) · Level 2: Firm Notice (31–60d) · Level 3: Legal Demand (>60d).'
                  )}
                </p>
              </div>
            </div>

            {dunningList.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                {tr(lang, 'Aucune créance client ouverte à relancer.', 'لا توجد ذمم زبائن مفتوحة تستدعي التذكير.', 'No open client receivables requiring dunning.')}
              </p>
            ) : (
              <div className="overflow-x-auto no-print">
                <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-3 py-2.5">{tr(lang, 'Client', 'الزبون', 'Client')}</th>
                      <th className="px-3 py-2.5 text-right">{tr(lang, 'Solde Ouvert (DZD)', 'الرصيد المستحق (دج)', 'Open Balance (DZD)')}</th>
                      <th className="px-3 py-2.5">{tr(lang, 'Retard Max', 'أقصى تأخير', 'Max Overdue')}</th>
                      <th className="px-3 py-2.5 text-right">{tr(lang, 'Générer Lettre', 'إصدار رسالة تذكير', 'Generate Letter')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dunningList.map((item) => (
                      <tr key={item.auxiliaryCode} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-medium text-slate-900">
                          <span className="font-mono text-indigo-700 mr-1.5">{item.auxiliaryCode}</span>
                          {item.customerName}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                          {item.openReceivableDzd.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-amber-700">
                          {item.maxDaysOverdue} {tr(lang, 'jours', 'يوم', 'days')}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {([1, 2, 3] as DunningLevel[]).map((lvl) => (
                              <button
                                key={lvl}
                                type="button"
                                onClick={() =>
                                  setDunningOpenFor({ auxiliaryCode: item.auxiliaryCode, level: lvl })
                                }
                                className={`px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors ${
                                  item.suggestedLevel === lvl
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                <Mail className="w-3 h-3 inline mr-1" />
                                {tr(lang, `Niv. ${lvl}`, `مستوى ${lvl}`, `Lvl ${lvl}`)}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeDunningLetter && dunningOpenFor && (
              <div className="border border-slate-200 rounded-xl p-5 bg-slate-50/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 no-print">
                  <span className="text-xs font-bold text-slate-900">
                    {activeDunningLetter.subject}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(activeDunningLetter.body);
                        onNotify('success', tr(lang, 'Lettre copiée.', 'تم نسخ الرسالة.', 'Letter copied.'));
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg hover:bg-slate-100"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {tr(lang, 'Copier', 'نسخ', 'Copy')}
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-black"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      {tr(lang, 'Imprimer', 'طباعة', 'Print')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDunningOpenFor(null)}
                      className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-900"
                    >
                      ✕
                    </button>
                  </div>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-slate-200 rounded-lg p-4 leading-relaxed">
                  {activeDunningLetter.body}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: BANK RECONCILIATION (512 vs BANK STATEMENT) + PRINTABLE SHEET  */}
      {/* ===================================================================== */}
      {subTab === 'bank' && (
        <div className="space-y-6">
          {/* Statement Parameters & KPIs */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 no-print">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Compte Banque SCF', 'حساب البنك SCF', 'SCF Bank Account')}
                </label>
                <select
                  value={bankAccountCode}
                  onChange={(e) => setBankAccountCode(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono font-semibold"
                >
                  <option value="512">512 · Banques comptes courants</option>
                  {accounts
                    .filter((a) => a.code.startsWith('512') && a.code !== '512')
                    .map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.code} · {a.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Date du relevé bancaire', 'تاريخ الكشف البنكي', 'Bank Statement Date')}
                </label>
                <input
                  type="date"
                  value={statementDate}
                  onChange={(e) => setStatementDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Solde final relevé (DZD)', 'الرصيد النهائي في الكشف البنكي (دج)', 'Bank Statement Ending Balance')}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={statementClosingBalance}
                  onChange={(e) => setStatementClosingBalance(parseFloat(e.target.value) || 0)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono font-bold"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 justify-end">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {tr(lang, 'Importer Relevé', 'استيراد الكشف', 'Import CSV/XLSX')}
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    onChange={handleImportBankCsv}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const res = autoMatchBankStatementLines(
                      entries,
                      opsState.bankStatementLines || [],
                      bankAccountCode
                    );
                    onUpdateOpsState((prev) => ({
                      ...prev,
                      bankStatementLines: res.updatedStatementLines,
                    }));
                    onNotify(
                      res.matchedCount > 0 ? 'success' : 'info',
                      tr(
                        lang,
                        `${res.matchedCount} opération(s) bancaire(s) rapprochée(s) automatiquement.`,
                        `تمت مطابقة ${res.matchedCount} عملية بنكية تلقائياً.`,
                        `${res.matchedCount} bank line(s) auto-matched.`
                      )
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {tr(lang, 'Rapprocher Auto', 'مطابقة آلية', 'Auto-Match')}
                </button>
              </div>
            </div>

            {/* Add single bank statement line */}
            <form onSubmit={handleAddStatementLine} className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-3 border-t border-slate-100 items-end">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-500">{tr(lang, 'Date', 'التاريخ', 'Date')}</label>
                <input
                  type="date"
                  value={newStDate}
                  onChange={(e) => setNewStDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-500">{tr(lang, 'Réf.', 'المرجع', 'Ref')}</label>
                <input
                  type="text"
                  value={newStRef}
                  onChange={(e) => setNewStRef(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-[11px] text-slate-500">{tr(lang, 'Libellé relevé bancaire', 'بيان العملية البنكية', 'Statement Description')}</label>
                <input
                  type="text"
                  value={newStLabel}
                  onChange={(e) => setNewStLabel(e.target.value)}
                  placeholder={tr(lang, 'ex: Commission tenue de compte', 'مثال: عمولة بنكية', 'e.g. Bank fee / Transfer')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="flex gap-1.5">
                <div className="space-y-1 w-1/2">
                  <label className="text-[11px] text-slate-500">{tr(lang, 'Débit Bnq', 'خصم', 'Debit')}</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={newStDebit}
                    onChange={(e) => setNewStDebit(parseFloat(e.target.value) || 0)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1 w-1/2">
                  <label className="text-[11px] text-slate-500">{tr(lang, 'Crédit Bnq', 'إيداع', 'Credit')}</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={newStCredit}
                    onChange={(e) => setNewStCredit(parseFloat(e.target.value) || 0)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-black"
              >
                <Plus className="w-3.5 h-3.5" />
                {tr(lang, 'Ajouter ligne', 'إضافة', 'Add')}
              </button>
            </form>
          </div>

          {/* Side-by-Side Matching Workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 no-print">
            {/* Left: Ledger 512 Lines */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900">
                  {tr(lang, `Journal Comptable (${bankAccountCode})`, `السجل المحاسبي (${bankAccountCode})`, `Accounting Ledger (${bankAccountCode})`)}
                </h3>
                {selectedBookKey && selectedBankId && (
                  <button
                    type="button"
                    onClick={handlePairBookAndBank}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 text-white rounded"
                  >
                    {tr(lang, 'Rapprocher la paire', 'مطابقة السطرين', 'Pair Selected')}
                  </button>
                )}
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
                {ledgerBankLines.length === 0 ? (
                  <p className="text-slate-400 py-6 text-center">
                    {tr(lang, 'Aucun mouvement sur ce compte banque.', 'لا توجد حركات في هذا الحساب البنكي.', 'No ledger movements on this bank account.')}
                  </p>
                ) : (
                  ledgerBankLines.map((b) => {
                    const key = `${b.entryId}::${b.lineId}`;
                    return (
                      <div
                        key={key}
                        onClick={() => !b.reconciled && setSelectedBookKey(key)}
                        className={`py-2 px-2 flex items-center justify-between gap-2 cursor-pointer rounded ${
                          selectedBookKey === key ? 'bg-indigo-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{b.description}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {b.date} · {b.pieceRef}
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <div className={b.debit > 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                            {b.debit > 0
                              ? `+${b.debit.toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                              : `-${b.credit.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                          </div>
                          <div className="text-[10px]">
                            {b.reconciled ? (
                              <span className="text-emerald-600 font-semibold">✓ {tr(lang, 'Pointé', 'مطابق', 'Matched')}</span>
                            ) : (
                              <span className="text-amber-600">{tr(lang, 'En suspens', 'معلق', 'Pending')}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right: Bank Statement Lines */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <h3 className="text-xs font-bold text-slate-900">
                {tr(lang, 'Lignes du Relevé Bancaire', 'أسطر الكشف البنكي', 'Bank Statement Lines')} ({dossierBankLines.length})
              </h3>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
                {dossierBankLines.length === 0 ? (
                  <p className="text-slate-400 py-6 text-center">
                    {tr(lang, 'Importez un relevé ou ajoutez des lignes ci-dessus.', 'استورد كشفاً بنكياً أو أضف أسطراً أعلاه.', 'Import a bank statement or add lines above.')}
                  </p>
                ) : (
                  dossierBankLines.map((st) => (
                    <div
                      key={st.id}
                      onClick={() => !st.reconciled && setSelectedBankId(st.id)}
                      className={`py-2 px-2 flex items-center justify-between gap-2 cursor-pointer rounded ${
                        selectedBankId === st.id ? 'bg-indigo-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">{st.label}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {st.date} · {st.paymentReference || st.reference}
                          {st.paymentMethod ? ` · ${getPaymentMethodLabel(st.paymentMethod, lang)}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right font-mono tabular-nums">
                          <div className={st.credit > 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                            {st.credit > 0
                              ? `+${st.credit.toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                              : `-${st.debit.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                          </div>
                          <div className="text-[10px]">
                            {st.reconciled ? (
                              <span className="text-emerald-600 font-semibold">✓ {tr(lang, 'Pointé', 'مطابق', 'Matched')}</span>
                            ) : (
                              <span className="text-amber-600">{tr(lang, 'Non comptabilisé', 'غير مقيد', 'Unposted')}</span>
                            )}
                          </div>
                        </div>
                        {!st.reconciled && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                const entry47 = buildAccount47EntryFromBankStatementLine({
                                  line: st,
                                  lang,
                                });
                                onPostEntry(entry47, `Enregistrement Compte 47 (${st.label})`);
                                onUpdateOpsState((prev) => ({
                                  ...prev,
                                  bankStatementLines: (prev.bankStatementLines || []).map((x) =>
                                    x.id === st.id
                                      ? {
                                          ...x,
                                          reconciled: true,
                                          matchedEntryId: entry47.id,
                                          matchedLineId: entry47.lines.find((l) => l.accountCode.startsWith(bankAccountCode))?.id,
                                        }
                                      : x
                                  ),
                                }));
                              }}
                              className="px-2 py-1 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100"
                              title={tr(lang, 'Enregistrer en Compte 47 (en attente de facture vérifiée)', 'تسجيل في حساب 47 (في انتظار الفاتورة)', 'Register in Account 47 (awaiting document)')}
                            >
                              {tr(lang, 'Cpt 47', 'حساب 47', 'Acc 47')}
                            </button>
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                const adjEntry = buildBankAdjustmentEntryFromStatementLine(st, lang);
                                onPostEntry(adjEntry, `Régularisation bancaire (${st.label})`);
                                onUpdateOpsState((prev) => ({
                                  ...prev,
                                  bankStatementLines: (prev.bankStatementLines || []).map((x) =>
                                    x.id === st.id
                                      ? {
                                          ...x,
                                          reconciled: true,
                                          matchedEntryId: adjEntry.id,
                                          matchedLineId: adjEntry.lines.find((l) => l.accountCode.startsWith(bankAccountCode))?.id,
                                        }
                                      : x
                                  ),
                                }));
                              }}
                              className="px-2 py-1 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded hover:bg-amber-100"
                              title={tr(lang, 'Comptabiliser en frais/produits financiers', 'تقييد الفارق تلقائياً', 'Post adjustment entry')}
                            >
                              {tr(lang, 'Frais', 'رسوم', 'Fee')}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Printable Bank Reconciliation Statement (كشف تحضير التسوية البنكية) */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {tr(
                    lang,
                    `État Préparatoire de Rapprochement Bancaire (${bankAccountCode})`,
                    `كشف تحضير التسوية البنكية (${bankAccountCode})`,
                    `Bank Reconciliation Statement (${bankAccountCode})`
                  )}
                </h3>
                <p className="text-xs text-slate-500">
                  {company.name} · {tr(lang, 'Arrêté au', 'إلى غاية', 'As of')} {statementDate}
                </p>
              </div>
              <div className="flex items-center gap-2 no-print">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateOpsState((prev) => ({
                      ...prev,
                      bankReconciliations: [
                        {
                          id: `rec_${Date.now().toString(36)}`,
                          dossierId: activeDossierId,
                          bankAccountCode,
                          statementDate,
                          statementClosingBalance,
                          accountingClosingBalance: bankReport.accountingBalance,
                          reconciledAt: new Date().toISOString(),
                          preparedBy: username,
                        },
                        ...(prev.bankReconciliations || []),
                      ],
                    }));
                    onNotify(
                      'success',
                      tr(lang, 'Rapprochement bancaire archivé.', 'تم حفظ كشف التسوية البنكية.', 'Bank reconciliation snapshot saved.')
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {tr(lang, 'Valider & Archiver', 'حفظ الكشف', 'Save Snapshot')}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-black"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {tr(lang, 'Imprimer État', 'طباعة كشف التسوية', 'Print Statement')}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
              <div className="space-y-2 border border-slate-200 rounded-lg p-4">
                <h4 className="font-bold text-slate-800 border-b border-slate-100 pb-1.5">
                  {tr(lang, '1. Compte Banque en Comptabilité (512)', '1. حساب البنك في المحاسبة (512)', '1. Accounting Ledger (512)')}
                </h4>
                <div className="flex justify-between">
                  <span className="text-slate-600">{tr(lang, 'Solde comptable brut', 'الرصيد المحاسبي قبل التسوية', 'Unadjusted Book Balance')}</span>
                  <span className="font-mono tabular-nums font-semibold">{bankReport.accountingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>{tr(lang, '+ Crédits relevé non comptabilisés', '+ إيداعات بنكية غير مقيدة', '+ Unrecorded Bank Credits')}</span>
                  <span className="font-mono tabular-nums">+{bankReport.unmatchedBankCredits.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-rose-700">
                  <span>{tr(lang, '- Débits relevé non comptabilisés', '- مصاريف/خصومات بنكية غير مقيدة', '- Unrecorded Bank Debits')}</span>
                  <span className="font-mono tabular-nums">-{bankReport.unmatchedBankDebits.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between font-bold text-slate-900 border-t border-slate-200 pt-2">
                  <span>{tr(lang, 'Solde comptable rapproché', 'الرصيد المحاسبي المعدل', 'Adjusted Book Balance')}</span>
                  <span className="font-mono tabular-nums">{bankReport.adjustedAccountingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD</span>
                </div>
              </div>

              <div className="space-y-2 border border-slate-200 rounded-lg p-4">
                <h4 className="font-bold text-slate-800 border-b border-slate-100 pb-1.5">
                  {tr(lang, '2. Relevé Bancaire Extrait', '2. كشف الحساب البنكي', '2. Bank Statement')}
                </h4>
                <div className="flex justify-between">
                  <span className="text-slate-600">{tr(lang, 'Solde fin de relevé', 'رصيد نهاية الكشف البنكي', 'Bank Statement Balance')}</span>
                  <span className="font-mono tabular-nums font-semibold">{bankReport.statementClosingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>{tr(lang, '+ Remises en cours (débits non pointés)', '+ تحويلات/شيكات قيد التحصيل', '+ Deposits in Transit')}</span>
                  <span className="font-mono tabular-nums">+{bankReport.unmatchedBookDebits.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-rose-700">
                  <span>{tr(lang, '- Chèques émis non encaissés', '- شيكات صادرة لم تصرف بعد', '- Outstanding Cheques')}</span>
                  <span className="font-mono tabular-nums">-{bankReport.unmatchedBookCredits.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between font-bold text-slate-900 border-t border-slate-200 pt-2">
                  <span>{tr(lang, 'Solde bancaire rapproché', 'الرصيد البنكي المعدل', 'Adjusted Bank Balance')}</span>
                  <span className="font-mono tabular-nums">{bankReport.adjustedBankBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD</span>
                </div>
              </div>
            </div>

            <div
              className={`px-4 py-3 rounded-lg border text-xs font-semibold flex items-center justify-between ${
                bankReport.isReconciled
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              <span>
                {bankReport.isReconciled
                  ? tr(lang, 'État de rapprochement équilibré (Écart nul).', 'التسوية البنكية متوازنة تماماً (فارق صفر).', 'Bank reconciliation is balanced (Zero gap).')
                  : tr(lang, 'Écart résiduel à justifier entre la comptabilité et le relevé.', 'يوجد فارق متبقي يستدعي المراجعة بين المحاسبة والكشف البنكي.', 'Residual gap requires investigation.')}
              </span>
              <span className="font-mono tabular-nums">
                {tr(lang, 'Écart :', 'الفارق:', 'Gap:')} {bankReport.reconciliationGap.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2B: PAYMENT TRACKING, CHEQUE REFS & ACCOUNT 47 SUSPENSE WORKFLOW  */}
      {/* ===================================================================== */}
      {subTab === 'payments_47' && (
        <div className="space-y-6">
          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-500">
                {tr(lang, 'Paiements tracés', 'المدفوعات المتتبعة', 'Tracked Payments')}
              </span>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {paymentStats.totalCount}
              </div>
              <span className="text-[11px] text-slate-500">
                {tr(lang, 'Chèques, virements, espèces, CIB', 'شيكات، تحويلات، نقداً، CIB', 'Cheques, transfers, cash, CIB')}
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-500">
                {tr(lang, 'Sans justificatif (Compte 47)', 'بدون وثيقة مؤكدة (حساب 47)', 'Unjustified (Account 47)')}
              </span>
              <div className="text-xl font-bold font-mono tabular-nums text-rose-700">
                {paymentStats.total47Amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
              </div>
              <span className="text-[11px] text-rose-700 font-medium">
                {paymentStats.total47Count} {tr(lang, 'mouvement(s) à justifier', 'حركة(حركات) بدون مبرر', 'movement(s) awaiting invoice')}
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-500">
                {tr(lang, 'Pièces à vérifier / confirmer', 'وثائق قيد التحقق', 'Pending Verification')}
              </span>
              <div className="text-xl font-bold font-mono tabular-nums text-amber-700">
                {paymentStats.pendingVerifyCount}
              </div>
              <span className="text-[11px] text-slate-500">
                {tr(lang, 'Scannées, en attente de visa & solde 47', 'ممسوحة ضوئياً في انتظار التأكيد', 'Scanned, ready for verification & 47 clear')}
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-500">
                {tr(lang, 'Justifiés & Régularisés', 'مبررة ومسواة بالكامل', 'Verified & Regularized')}
              </span>
              <div className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                {paymentStats.justifiedCount}
              </div>
              <span className="text-[11px] text-emerald-700">
                {tr(lang, 'Pièce vérifiée SHA-256 liée', 'مرتبطة بوثيقة مصادق عليها', 'Verified source document linked')}
              </span>
            </div>
          </div>

          {/* Filters & Actions */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={paySearch}
                    onChange={(e) => setPaySearch(e.target.value)}
                    placeholder={tr(
                      lang,
                      'N° chèque, réf. virement, libellé...',
                      'رقم الشيك، مرجع التحويل، البيان...',
                      'Cheque No., transfer ref, description...'
                    )}
                    className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 outline-none focus:border-indigo-600 w-60"
                  />
                </div>
                <select
                  value={payMethodFilter}
                  onChange={(e) => setPayMethodFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <option value="all">{tr(lang, 'Tous moyens de paiement', 'كل وسائل الدفع', 'All Payment Methods')}</option>
                  <option value="cheque">{tr(lang, 'Chèque', 'شيك', 'Cheque')}</option>
                  <option value="virement">{tr(lang, 'Virement', 'تحويل بنكي', 'Bank Transfer')}</option>
                  <option value="especes">{tr(lang, 'Espèces', 'نقداً', 'Cash')}</option>
                  <option value="carte_cib">{tr(lang, 'CIB / TPE', 'بطاقة CIB / TPE', 'CIB / POS')}</option>
                  <option value="ccp">{tr(lang, 'CCP', 'CCP', 'CCP')}</option>
                  <option value="effet">{tr(lang, 'Effet / Traite', 'سند تجاري', 'Bill / Draft')}</option>
                  <option value="prelevement">{tr(lang, 'Prélèvement', 'اقتطاع', 'Direct Debit')}</option>
                </select>
                <select
                  value={payStatusFilter}
                  onChange={(e) => setPayStatusFilter(e.target.value as any)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <option value="all">{tr(lang, 'Tous statuts justificatifs', 'كل حالات التبرير', 'All Justification Statuses')}</option>
                  <option value="unjustified_47">{tr(lang, 'Non justifié (Compte 47)', 'بدون مبرر (حساب 47)', 'Unjustified (Account 47)')}</option>
                  <option value="pending_verification">{tr(lang, 'Pièce à vérifier / Solder 47', 'وثيقة بانتظار التحقق', 'Pending Verification')}</option>
                  <option value="justified_verified">{tr(lang, 'Justifié & Vérifié', 'مبرر ومصادق عليه', 'Justified & Verified')}</option>
                  <option value="regularized_47">{tr(lang, 'Compte 47 Régularisé', 'تمت تسوية حساب 47', 'Account 47 Regularized')}</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  exportPaymentTrackingToExcel(filteredPayments, company.name, company.fiscalYear, lang);
                  onNotify(
                    'success',
                    tr(lang, 'Suivi des paiements & compte 47 exporté en Excel.', 'تم تصدير متابعة المدفوعات وحساب 47 إلى Excel.', 'Payment & Account 47 log exported to Excel.')
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                {tr(lang, 'Exporter Excel', 'تصدير Excel', 'Export Excel')}
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">{tr(lang, 'Date', 'التاريخ', 'Date')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'Moyen & Référence', 'الوسيلة والمرجع', 'Method & Reference')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'Libellé & Imputation', 'البيان والحساب', 'Description & Account')}</th>
                    <th className="px-3 py-2.5 text-right">{tr(lang, 'Montant (DZD)', 'المبلغ (دج)', 'Amount (DZD)')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'Statut Justification', 'حالة التبرير', 'Justification Status')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'Actions Compte 47 & Pièce', 'إجراءات حساب 47 والوثيقة', 'Account 47 & Document Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPayments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        {tr(
                          lang,
                          'Aucun mouvement de paiement correspondant aux filtres.',
                          'لا توجد حركات دفع مطابقة للبحث.',
                          'No payment movements matching the active filters.'
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredPayments.map((row) => (
                      <React.Fragment key={row.id}>
                        <tr className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {row.date}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-semibold text-slate-900">
                              {getPaymentMethodLabel(row.paymentMethod, lang)}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-indigo-700 font-semibold">
                              {row.paymentReference || '—'}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 max-w-xs">
                            <div className="font-medium text-slate-900 truncate">{row.description}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {row.journalCode || '—'} · {tr(lang, 'Compte', 'حساب', 'Acc')} {row.accountCode}
                              {row.linkedDocument ? ` · ${row.linkedDocument.fileName}` : ''}
                            </div>
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                              row.direction === 'inflow' ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {row.direction === 'inflow' ? '+' : '-'}
                            {row.amountDzd.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap font-semibold">
                            {row.justificationStatus === 'justified_verified' ? (
                              <span className="text-emerald-700 inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {tr(lang, 'Justifié & Vérifié', 'مبرر ومصادق عليه', 'Verified OK')}
                              </span>
                            ) : row.justificationStatus === 'regularized_47' ? (
                              <span className="text-emerald-700 inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {tr(lang, '47 Régularisé', 'تمت تسوية 47', '47 Regularized')}
                              </span>
                            ) : row.justificationStatus === 'pending_verification' ? (
                              <span className="text-amber-700 inline-flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {row.hasAccount47
                                  ? tr(lang, 'À confirmer (Cpt 47)', 'تستوجب التسوية (47)', 'Confirm & Clear 47')
                                  : tr(lang, 'Pièce à vérifier', 'تستوجب التحقق', 'Verify Doc')}
                              </span>
                            ) : (
                              <span className="text-rose-700 inline-flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {row.hasAccount47
                                  ? tr(lang, 'En attente Compte 47', 'معلق في حساب 47', 'In Suspense 47')
                                  : tr(lang, 'Sans justificatif', 'بدون وثيقة مبررة', 'Missing Doc')}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {row.sourceKind === 'bank_statement_line' && row.bankLine && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const entry47 = buildAccount47EntryFromBankStatementLine({
                                      line: row.bankLine!,
                                      lang,
                                    });
                                    onPostEntry(entry47, `Enregistrement Compte 47 (${row.description})`);
                                    onUpdateOpsState((prev) => ({
                                      ...prev,
                                      bankStatementLines: (prev.bankStatementLines || []).map((x) =>
                                        x.id === row.bankLine!.id
                                          ? {
                                              ...x,
                                              reconciled: true,
                                              matchedEntryId: entry47.id,
                                              matchedLineId: entry47.lines.find((l) =>
                                                l.accountCode.startsWith(row.bankLine!.bankAccountCode)
                                              )?.id,
                                            }
                                          : x
                                      ),
                                    }));
                                  }}
                                  className="px-2 py-1 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded hover:bg-amber-100"
                                >
                                  {tr(lang, 'Enregistrer Cpt 47', 'قيد في حساب 47', 'Book in Acc 47')}
                                </button>
                              )}

                              {row.sourceKind === 'journal_entry' &&
                                row.entry &&
                                !row.hasAccount47 &&
                                row.justificationStatus === 'unjustified_47' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const routed = routePaymentEntryToAccount47(row.entry!, { lang });
                                      onUpdateEntries((prev) =>
                                        prev.map((e) => (e.id === routed.id ? routed : e))
                                      );
                                      onNotify(
                                        'info',
                                        tr(
                                          lang,
                                          'Écriture reclassée en Compte 47 en attente de justificatif.',
                                          'تم تحويل القيد إلى حساب الانتظار 47.',
                                          'Entry routed to Account 47 awaiting verified document.'
                                        )
                                      );
                                    }}
                                    className="px-2 py-1 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded hover:bg-amber-100"
                                  >
                                    {tr(lang, 'Basculer 47', 'تحويل إلى 47', 'Move to 47')}
                                  </button>
                                )}

                              {row.justificationStatus !== 'regularized_47' && (
                                <label className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 rounded cursor-pointer">
                                  <Paperclip className="w-3 h-3" />
                                  {isAttachingForRowId === row.id
                                    ? '...'
                                    : row.linkedDocument && !row.isBankStatementOnly
                                    ? tr(lang, 'Changer pièce', 'تغيير الوثيقة', 'Replace Doc')
                                    : tr(lang, 'Scanner / Joindre', 'مسح / إرفاق', 'Scan / Attach')}
                                  <input
                                    type="file"
                                    accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx"
                                    className="hidden"
                                    onChange={(ev) => {
                                      const f = ev.target.files?.[0];
                                      if (f) handleAttachInvoiceToPaymentRow(row, f);
                                      ev.target.value = '';
                                    }}
                                  />
                                </label>
                              )}

                              {row.entry && row.linkedDocument && onInspectEntry && (
                                <button
                                  type="button"
                                  onClick={() => onInspectEntry(row.entry!, row.linkedDocument!.id)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded"
                                >
                                  <Eye className="w-3 h-3" />
                                  {tr(lang, 'Vérifier', 'مراجعة', 'Inspect')}
                                </button>
                              )}

                              {row.entry &&
                                row.hasAccount47 &&
                                row.suspenseStatus !== 'regularized_47' &&
                                row.linkedDocument &&
                                !row.isBankStatementOnly && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (regularizeTargetRowId === row.id) {
                                        setRegularizeTargetRowId(null);
                                      } else {
                                        setRegularizeTargetRowId(row.id);
                                        setRegTargetAccount(
                                          row.targetRegularizationAccount ||
                                            (row.direction === 'inflow' ? '411' : '401')
                                        );
                                        setRegVatAmount(
                                          Number(row.linkedDocument?.documentMetadata?.tvaAmount || 0)
                                        );
                                        setRegDate(row.date || new Date().toISOString().split('T')[0]);
                                      }
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-semibold bg-indigo-600 text-white hover:bg-indigo-700 rounded"
                                  >
                                    {tr(lang, 'Confirmer & Régulariser 47', 'تأكيد وتسوية 47', 'Confirm & Clear 47')}
                                  </button>
                                )}
                            </div>
                          </td>
                        </tr>

                        {regularizeTargetRowId === row.id && row.entry && row.linkedDocument && (
                          <tr className="bg-indigo-50/50">
                            <td colSpan={6} className="px-4 py-3">
                              <div className="flex flex-wrap items-end gap-3 text-xs">
                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-700 block">
                                    {tr(lang, 'Compte SCF définitif (ex: 401, 411, 600, 622)', 'الحساب النهائي SCF', 'Final SCF Account')}
                                  </label>
                                  <input
                                    type="text"
                                    list="reconcil-scf-accounts"
                                    value={regTargetAccount}
                                    onChange={(e) => setRegTargetAccount(e.target.value)}
                                    className="w-40 bg-white border border-slate-300 rounded px-2.5 py-1.5 font-mono font-semibold text-indigo-700"
                                  />
                                  <datalist id="reconcil-scf-accounts">
                                    {accounts
                                      .filter((a) => a.code.length >= 2)
                                      .map((a) => (
                                        <option key={a.code} value={a.code}>
                                          {a.code} — {getScfAccountLabel(a, lang)}
                                        </option>
                                      ))}
                                  </datalist>
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-700 block">
                                    {tr(lang, 'TVA incluse (4456 / 4457)', 'الرسم TVA المضمن', 'Included VAT (4456/4457)')}
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    step="0.01"
                                    value={regVatAmount}
                                    onChange={(e) => setRegVatAmount(parseFloat(e.target.value) || 0)}
                                    className="w-32 bg-white border border-slate-300 rounded px-2.5 py-1.5 font-mono tabular-nums"
                                  />
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-700 block">
                                    {tr(lang, 'Auxiliaire (optionnel)', 'الحساب المساعد', 'Auxiliary (optional)')}
                                  </label>
                                  <select
                                    value={regAuxCode}
                                    onChange={(e) => setRegAuxCode(e.target.value)}
                                    className="w-48 bg-white border border-slate-300 rounded px-2.5 py-1.5"
                                  >
                                    <option value="">{tr(lang, '— Aucun —', '— بدون —', '— None —')}</option>
                                    {contacts.map((c) => (
                                      <option key={c.id} value={c.code || c.id}>
                                        {c.code || c.id} — {c.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-700 block">
                                    {tr(lang, 'Date régularisation', 'تاريخ التسوية', 'Regularization Date')}
                                  </label>
                                  <input
                                    type="date"
                                    value={regDate}
                                    onChange={(e) => setRegDate(e.target.value)}
                                    className="bg-white border border-slate-300 rounded px-2.5 py-1.5 font-mono"
                                  />
                                </div>

                                <div className="flex items-center gap-2 ml-auto">
                                  <button
                                    type="button"
                                    onClick={() => setRegularizeTargetRowId(null)}
                                    className="px-3 py-1.5 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-50"
                                  >
                                    {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmRegularization47(row)}
                                    className="px-4 py-1.5 bg-emerald-600 text-white font-semibold rounded hover:bg-emerald-700"
                                  >
                                    {tr(
                                      lang,
                                      'Valider Pièce & Solder Compte 47',
                                      'مصادقة وتسوية حساب 47',
                                      'Verify Doc & Clear Account 47'
                                    )}
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2B: PAYMENT TRACKING, CHEQUE REFS & ACCOUNT 47 SUSPENSE WORKFLOW  */}
      {/* ===================================================================== */}
      {subTab === 'payments_47' && (
        <div className="space-y-6">
          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-500">
                {tr(lang, 'Paiements tracés', 'المدفوعات المتتبعة', 'Tracked Payments')}
              </span>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {paymentStats.totalCount}
              </div>
              <span className="text-[11px] text-slate-500">
                {tr(lang, 'Chèques, virements, espèces, CIB', 'شيكات، تحويلات، نقداً، CIB', 'Cheques, transfers, cash, CIB')}
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-500">
                {tr(lang, 'Sans justificatif (Compte 47)', 'بدون وثيقة مؤكدة (حساب 47)', 'Unjustified (Account 47)')}
              </span>
              <div className="text-xl font-bold font-mono tabular-nums text-rose-700">
                {paymentStats.total47Amount.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
              </div>
              <span className="text-[11px] text-rose-700 font-medium">
                {paymentStats.total47Count} {tr(lang, 'mouvement(s) à justifier', 'حركة(حركات) بدون مبرر', 'movement(s) awaiting invoice')}
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-500">
                {tr(lang, 'Pièces à vérifier / confirmer', 'وثائق قيد التحقق', 'Pending Verification')}
              </span>
              <div className="text-xl font-bold font-mono tabular-nums text-amber-700">
                {paymentStats.pendingVerifyCount}
              </div>
              <span className="text-[11px] text-slate-500">
                {tr(lang, 'Scannées, en attente de visa & solde 47', 'ممسوحة ضوئياً في انتظار التأكيد', 'Scanned, ready for verification & 47 clear')}
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <span className="text-xs text-slate-500">
                {tr(lang, 'Justifiés & Régularisés', 'مبررة ومسواة بالكامل', 'Verified & Regularized')}
              </span>
              <div className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                {paymentStats.justifiedCount}
              </div>
              <span className="text-[11px] text-emerald-700">
                {tr(lang, 'Pièce vérifiée SHA-256 liée', 'مرتبطة بوثيقة مصادق عليها', 'Verified source document linked')}
              </span>
            </div>
          </div>

          {/* Filters & Actions */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={paySearch}
                    onChange={(e) => setPaySearch(e.target.value)}
                    placeholder={tr(
                      lang,
                      'N° chèque, réf. virement, libellé...',
                      'رقم الشيك، مرجع التحويل، البيان...',
                      'Cheque No., transfer ref, description...'
                    )}
                    className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 outline-none focus:border-indigo-600 w-60"
                  />
                </div>
                <select
                  value={payMethodFilter}
                  onChange={(e) => setPayMethodFilter(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <option value="all">{tr(lang, 'Tous moyens de paiement', 'كل وسائل الدفع', 'All Payment Methods')}</option>
                  <option value="cheque">{tr(lang, 'Chèque', 'شيك', 'Cheque')}</option>
                  <option value="virement">{tr(lang, 'Virement', 'تحويل بنكي', 'Bank Transfer')}</option>
                  <option value="especes">{tr(lang, 'Espèces', 'نقداً', 'Cash')}</option>
                  <option value="carte_cib">{tr(lang, 'CIB / TPE', 'بطاقة CIB / TPE', 'CIB / POS')}</option>
                  <option value="ccp">{tr(lang, 'CCP', 'CCP', 'CCP')}</option>
                  <option value="effet">{tr(lang, 'Effet / Traite', 'سند تجاري', 'Bill / Draft')}</option>
                  <option value="prelevement">{tr(lang, 'Prélèvement', 'اقتطاع', 'Direct Debit')}</option>
                </select>
                <select
                  value={payStatusFilter}
                  onChange={(e) => setPayStatusFilter(e.target.value as any)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <option value="all">{tr(lang, 'Tous statuts justificatifs', 'كل حالات التبرير', 'All Justification Statuses')}</option>
                  <option value="unjustified_47">{tr(lang, 'Non justifié (Compte 47)', 'بدون مبرر (حساب 47)', 'Unjustified (Account 47)')}</option>
                  <option value="pending_verification">{tr(lang, 'Pièce à vérifier / Solder 47', 'وثيقة بانتظار التحقق', 'Pending Verification')}</option>
                  <option value="justified_verified">{tr(lang, 'Justifié & Vérifié', 'مبرر ومصادق عليه', 'Justified & Verified')}</option>
                  <option value="regularized_47">{tr(lang, 'Compte 47 Régularisé', 'تمت تسوية حساب 47', 'Account 47 Regularized')}</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  exportPaymentTrackingToExcel(filteredPayments, company.name, company.fiscalYear, lang);
                  onNotify(
                    'success',
                    tr(lang, 'Suivi des paiements & compte 47 exporté en Excel.', 'تم تصدير متابعة المدفوعات وحساب 47 إلى Excel.', 'Payment & Account 47 log exported to Excel.')
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
              >
                <Download className="w-3.5 h-3.5" />
                {tr(lang, 'Exporter Excel', 'تصدير Excel', 'Export Excel')}
              </button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">{tr(lang, 'Date', 'التاريخ', 'Date')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'Moyen & Référence', 'الوسيلة والمرجع', 'Method & Reference')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'Libellé & Imputation', 'البيان والحساب', 'Description & Account')}</th>
                    <th className="px-3 py-2.5 text-right">{tr(lang, 'Montant (DZD)', 'المبلغ (دج)', 'Amount (DZD)')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'Statut Justification', 'حالة التبرير', 'Justification Status')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'Actions Compte 47 & Pièce', 'إجراءات حساب 47 والوثيقة', 'Account 47 & Document Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPayments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        {tr(
                          lang,
                          'Aucun mouvement de paiement correspondant aux filtres.',
                          'لا توجد حركات دفع مطابقة للبحث.',
                          'No payment movements matching the active filters.'
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredPayments.map((row) => (
                      <React.Fragment key={row.id}>
                        <tr className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {row.date}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-semibold text-slate-900">
                              {getPaymentMethodLabel(row.paymentMethod, lang)}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-indigo-700 font-semibold">
                              {row.paymentReference || '—'}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 max-w-xs">
                            <div className="font-medium text-slate-900 truncate">{row.description}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {row.journalCode || '—'} · {tr(lang, 'Compte', 'حساب', 'Acc')} {row.accountCode}
                              {row.linkedDocument ? ` · ${row.linkedDocument.fileName}` : ''}
                            </div>
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                              row.direction === 'inflow' ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {row.direction === 'inflow' ? '+' : '-'}
                            {row.amountDzd.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap font-semibold">
                            {row.justificationStatus === 'justified_verified' ? (
                              <span className="text-emerald-700 inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {tr(lang, 'Justifié & Vérifié', 'مبرر ومصادق عليه', 'Verified OK')}
                              </span>
                            ) : row.justificationStatus === 'regularized_47' ? (
                              <span className="text-emerald-700 inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {tr(lang, '47 Régularisé', 'تمت تسوية 47', '47 Regularized')}
                              </span>
                            ) : row.justificationStatus === 'pending_verification' ? (
                              <span className="text-amber-700 inline-flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {row.hasAccount47
                                  ? tr(lang, 'À confirmer (Cpt 47)', 'تستوجب التسوية (47)', 'Confirm & Clear 47')
                                  : tr(lang, 'Pièce à vérifier', 'تستوجب التحقق', 'Verify Doc')}
                              </span>
                            ) : (
                              <span className="text-rose-700 inline-flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {row.hasAccount47
                                  ? tr(lang, 'En attente Compte 47', 'معلق في حساب 47', 'In Suspense 47')
                                  : tr(lang, 'Sans justificatif', 'بدون وثيقة مبررة', 'Missing Doc')}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {row.sourceKind === 'bank_statement_line' && row.bankLine && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const entry47 = buildAccount47EntryFromBankStatementLine({
                                      line: row.bankLine!,
                                      lang,
                                    });
                                    onPostEntry(entry47, `Enregistrement Compte 47 (${row.description})`);
                                    onUpdateOpsState((prev) => ({
                                      ...prev,
                                      bankStatementLines: (prev.bankStatementLines || []).map((x) =>
                                        x.id === row.bankLine!.id
                                          ? {
                                              ...x,
                                              reconciled: true,
                                              matchedEntryId: entry47.id,
                                              matchedLineId: entry47.lines.find((l) =>
                                                l.accountCode.startsWith(row.bankLine!.bankAccountCode)
                                              )?.id,
                                            }
                                          : x
                                      ),
                                    }));
                                  }}
                                  className="px-2 py-1 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded hover:bg-amber-100"
                                >
                                  {tr(lang, 'Enregistrer Cpt 47', 'قيد في حساب 47', 'Book in Acc 47')}
                                </button>
                              )}

                              {row.sourceKind === 'journal_entry' &&
                                row.entry &&
                                !row.hasAccount47 &&
                                row.justificationStatus === 'unjustified_47' && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const routed = routePaymentEntryToAccount47(row.entry!, { lang });
                                      onUpdateEntries((prev) =>
                                        prev.map((e) => (e.id === routed.id ? routed : e))
                                      );
                                      onNotify(
                                        'info',
                                        tr(
                                          lang,
                                          'Écriture reclassée en Compte 47 en attente de justificatif.',
                                          'تم تحويل القيد إلى حساب الانتظار 47.',
                                          'Entry routed to Account 47 awaiting verified document.'
                                        )
                                      );
                                    }}
                                    className="px-2 py-1 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded hover:bg-amber-100"
                                  >
                                    {tr(lang, 'Basculer 47', 'تحويل إلى 47', 'Move to 47')}
                                  </button>
                                )}

                              {row.justificationStatus !== 'regularized_47' && (
                                <label className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 rounded cursor-pointer">
                                  <Paperclip className="w-3 h-3" />
                                  {isAttachingForRowId === row.id
                                    ? '...'
                                    : row.linkedDocument && !row.isBankStatementOnly
                                    ? tr(lang, 'Changer pièce', 'تغيير الوثيقة', 'Replace Doc')
                                    : tr(lang, 'Scanner / Joindre', 'مسح / إرفاق', 'Scan / Attach')}
                                  <input
                                    type="file"
                                    accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx"
                                    className="hidden"
                                    onChange={(ev) => {
                                      const f = ev.target.files?.[0];
                                      if (f) handleAttachInvoiceToPaymentRow(row, f);
                                      ev.target.value = '';
                                    }}
                                  />
                                </label>
                              )}

                              {row.entry && row.linkedDocument && onInspectEntry && (
                                <button
                                  type="button"
                                  onClick={() => onInspectEntry(row.entry!, row.linkedDocument!.id)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded"
                                >
                                  <Eye className="w-3 h-3" />
                                  {tr(lang, 'Vérifier', 'مراجعة', 'Inspect')}
                                </button>
                              )}

                              {row.entry &&
                                row.hasAccount47 &&
                                row.suspenseStatus !== 'regularized_47' &&
                                row.linkedDocument &&
                                !row.isBankStatementOnly && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (regularizeTargetRowId === row.id) {
                                        setRegularizeTargetRowId(null);
                                      } else {
                                        setRegularizeTargetRowId(row.id);
                                        setRegTargetAccount(
                                          row.targetRegularizationAccount ||
                                            (row.direction === 'inflow' ? '411' : '401')
                                        );
                                        setRegVatAmount(
                                          Number(row.linkedDocument?.documentMetadata?.tvaAmount || 0)
                                        );
                                        setRegDate(row.date || new Date().toISOString().split('T')[0]);
                                      }
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-semibold bg-indigo-600 text-white hover:bg-indigo-700 rounded"
                                  >
                                    {tr(lang, 'Confirmer & Régulariser 47', 'تأكيد وتسوية 47', 'Confirm & Clear 47')}
                                  </button>
                                )}
                            </div>
                          </td>
                        </tr>

                        {regularizeTargetRowId === row.id && row.entry && row.linkedDocument && (
                          <tr className="bg-indigo-50/50">
                            <td colSpan={6} className="px-4 py-3">
                              <div className="flex flex-wrap items-end gap-3 text-xs">
                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-700 block">
                                    {tr(lang, 'Compte SCF définitif (ex: 401, 411, 600, 622)', 'الحساب النهائي SCF', 'Final SCF Account')}
                                  </label>
                                  <input
                                    type="text"
                                    list="reconcil-scf-accounts"
                                    value={regTargetAccount}
                                    onChange={(e) => setRegTargetAccount(e.target.value)}
                                    className="w-40 bg-white border border-slate-300 rounded px-2.5 py-1.5 font-mono font-semibold text-indigo-700"
                                  />
                                  <datalist id="reconcil-scf-accounts">
                                    {accounts
                                      .filter((a) => a.code.length >= 2)
                                      .map((a) => (
                                        <option key={a.code} value={a.code}>
                                          {a.code} — {getScfAccountLabel(a, lang)}
                                        </option>
                                      ))}
                                  </datalist>
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-700 block">
                                    {tr(lang, 'TVA incluse (4456 / 4457)', 'الرسم TVA المضمن', 'Included VAT (4456/4457)')}
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    step="0.01"
                                    value={regVatAmount}
                                    onChange={(e) => setRegVatAmount(parseFloat(e.target.value) || 0)}
                                    className="w-32 bg-white border border-slate-300 rounded px-2.5 py-1.5 font-mono tabular-nums"
                                  />
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-700 block">
                                    {tr(lang, 'Auxiliaire (optionnel)', 'الحساب المساعد', 'Auxiliary (optional)')}
                                  </label>
                                  <select
                                    value={regAuxCode}
                                    onChange={(e) => setRegAuxCode(e.target.value)}
                                    className="w-48 bg-white border border-slate-300 rounded px-2.5 py-1.5"
                                  >
                                    <option value="">{tr(lang, '— Aucun —', '— بدون —', '— None —')}</option>
                                    {contacts.map((c) => (
                                      <option key={c.id} value={c.code || c.id}>
                                        {c.code || c.id} — {c.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div className="space-y-1">
                                  <label className="text-[11px] font-semibold text-slate-700 block">
                                    {tr(lang, 'Date régularisation', 'تاريخ التسوية', 'Regularization Date')}
                                  </label>
                                  <input
                                    type="date"
                                    value={regDate}
                                    onChange={(e) => setRegDate(e.target.value)}
                                    className="bg-white border border-slate-300 rounded px-2.5 py-1.5 font-mono"
                                  />
                                </div>

                                <div className="flex items-center gap-2 ml-auto">
                                  <button
                                    type="button"
                                    onClick={() => setRegularizeTargetRowId(null)}
                                    className="px-3 py-1.5 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-50"
                                  >
                                    {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmRegularization47(row)}
                                    className="px-4 py-1.5 bg-emerald-600 text-white font-semibold rounded hover:bg-emerald-700"
                                  >
                                    {tr(
                                      lang,
                                      'Valider Pièce & Solder Compte 47',
                                      'مصادقة وتسوية حساب 47',
                                      'Verify Doc & Clear Account 47'
                                    )}
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: TRIAL BALANCE CHECK & MONTHLY / QUARTERLY EXCEL EXPORT         */}
      {/* ===================================================================== */}
      {subTab === 'balance_check' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {tr(
                  lang,
                  'Contrôle de Cohérence de la Balance & Export Périodique Excel',
                  'التحقق من توازن ميزان المراجعة والتصدير الشهري/الربع سنوي إلى Excel',
                  'Trial Balance Audit & Monthly/Quarterly Excel Export'
                )}
              </h3>
              <p className="text-xs text-slate-500">
                {tr(
                  lang,
                  'Vérifie l’égalité Débit=Crédit, les polarités anormales (53, 6x, 7x) et exporte les soldes mensuels ou trimestriels.',
                  'فحص توازن المدين والدائن والأرصدة الشاذة (53، 6x، 7x) مع تصدير الأرصدة شهرياً أو ربع سنوياً.',
                  'Verifies Debit=Credit equilibrium, abnormal account polarities, and exports monthly/quarterly comparative balances.'
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={exportPeriodicity}
                onChange={(e) => setExportPeriodicity(e.target.value as any)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold"
              >
                <option value="monthly">{tr(lang, 'Comparatif Mensuel (12 mois)', 'أرصدة شهرية (12 شهراً)', 'Monthly (12 months)')}</option>
                <option value="quarterly">{tr(lang, 'Comparatif Trimestriel (T1–T4)', 'أرصدة ربع سنوية (T1–T4)', 'Quarterly (Q1–Q4)')}</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  exportPeriodicBalancesToExcel({
                    entries,
                    accounts,
                    fiscalYear: company.fiscalYear,
                    periodicity: exportPeriodicity,
                    companyName: company.name,
                    lang,
                  });
                  onNotify(
                    'success',
                    tr(lang, 'Balance périodique exportée en Excel.', 'تم تصدير الأرصدة الدورية إلى Excel.', 'Periodic balance exported to Excel.')
                  );
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {tr(lang, 'Exporter Excel Périodique', 'تصدير الأرصدة Excel', 'Export Periodic Excel')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="border border-slate-200 rounded-lg p-4 space-y-1">
              <span className="text-xs text-slate-500">{tr(lang, 'Total Mvm Débit', 'مجموع حركات المدين', 'Total Mvm Debit')}</span>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                {trialAudit.totalMvmDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
              </div>
            </div>
            <div className="border border-slate-200 rounded-lg p-4 space-y-1">
              <span className="text-xs text-slate-500">{tr(lang, 'Total Mvm Crédit', 'مجموع حركات الدائن', 'Total Mvm Credit')}</span>
              <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                {trialAudit.totalMvmCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
              </div>
            </div>
            <div className="border border-slate-200 rounded-lg p-4 space-y-1">
              <span className="text-xs text-slate-500">{tr(lang, 'Équilibre Balance', 'توازن الميزان', 'Balance Check')}</span>
              <div className={`text-sm font-bold ${trialAudit.isMvmBalanced && trialAudit.isSldBalanced ? 'text-emerald-700' : 'text-rose-700'}`}>
                {trialAudit.isMvmBalanced && trialAudit.isSldBalanced
                  ? tr(lang, 'Conforme (Équilibrée)', 'متوازن (سليم)', 'Balanced OK')
                  : tr(lang, 'Déséquilibre détecté', 'عدم توازن', 'Imbalance Detected')}
              </div>
            </div>
            <div className="border border-slate-200 rounded-lg p-4 space-y-1">
              <span className="text-xs text-slate-500">{tr(lang, 'Anomalies détectées', 'التنبيهات المرصودة', 'Anomalies')}</span>
              <div className={`text-base font-bold font-mono tabular-nums ${trialAudit.anomalies.length === 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                {trialAudit.anomalies.length}
              </div>
            </div>
          </div>

          {trialAudit.anomalies.length === 0 ? (
            <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {tr(
                lang,
                'Aucune anomalie de sens comptable détectée sur les comptes SCF mouvementés.',
                'لا توجد أي أرصدة شاذة أو أخطاء في اتجاه الحسابات المتحركة.',
                'No abnormal polarity or trial balance discrepancies detected.'
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {trialAudit.anomalies.map((a, i) => (
                <div key={i} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className={`w-4 h-4 shrink-0 ${a.severity === 'error' ? 'text-rose-600' : 'text-amber-600'}`} />
                    <div>
                      <span className="font-mono font-bold text-slate-900 mr-2">{a.accountCode}</span>
                      <span className="text-slate-700">
                        {lang === 'ar' ? a.messageAr : lang === 'en' ? a.messageEn : a.messageFr}
                      </span>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-slate-800">
                    {a.balance.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: G50 TAX ACCOUNTS RECONCILIATION                                */}
      {/* ===================================================================== */}
      {subTab === 'g50' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {tr(
                  lang,
                  'Rapprochement Comptabilité SCF vs Déclarations Fiscales G50',
                  'مطابقة الحسابات الضريبية SCF مع تصريحات G50',
                  'SCF Tax Accounts vs G50 Declarations Reconciliation'
                )}
              </h3>
              <p className="text-xs text-slate-500">
                {tr(
                  lang,
                  'Compare automatiquement les comptes 4457, 4456, 442, 447 et 444 avec les montants déclarés sur G50.',
                  'مقارنة تلقائية لحسابات 4457 و 4456 و 442 و 447 و 444 مع التصريحات الشهرية G50.',
                  'Automatically reconciles ledger accounts 4457, 4456, 442, 447, and 444 against G50 filings.'
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-600">{tr(lang, 'Période :', 'الفترة:', 'Period:')}</label>
              <input
                type="text"
                value={g50Period}
                onChange={(e) => setG50Period(e.target.value)}
                placeholder={`${company.fiscalYear} ou ${company.fiscalYear}-01`}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono w-36"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">{tr(lang, 'Compte', 'الحساب', 'Account')}</th>
                  <th className="px-4 py-3">{tr(lang, 'Taxe / Impôt DGI', 'الضريبة / الرسم', 'Tax Category')}</th>
                  <th className="px-4 py-3 text-right">{tr(lang, 'Net Comptabilité (DZD)', 'الصافي المحاسبي (دج)', 'Ledger Net (DZD)')}</th>
                  <th className="px-4 py-3 text-right">{tr(lang, 'Déclaré G50 (DZD)', 'المصرّح في G50 (دج)', 'Declared G50 (DZD)')}</th>
                  <th className="px-4 py-3 text-right">{tr(lang, 'Écart (DZD)', 'الفارق (دج)', 'Variance (DZD)')}</th>
                  <th className="px-4 py-3">{tr(lang, 'Statut', 'الحالة', 'Status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {g50Recon.rows.map((r) => (
                  <tr key={r.accountPrefix} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-bold text-indigo-700">{r.accountPrefix}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {lang === 'ar' ? r.taxLabelAr : lang === 'en' ? r.taxLabelEn : r.taxLabelFr}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                      {r.ledgerNetDzd.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {r.declaredG50Amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono tabular-nums font-bold ${
                        Math.abs(r.varianceDzd) < 1 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {r.varianceDzd.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {r.status === 'matched' ? (
                        <span className="text-emerald-700 font-semibold">
                          ✓ {tr(lang, 'Rapproché', 'مطابق', 'Matched')}
                        </span>
                      ) : r.status === 'no_g50' ? (
                        <span className="text-slate-500">
                          {tr(lang, 'G50 non générée sur la période', 'لا يوجد تصريح G50 للفترة', 'No G50 on period')}
                        </span>
                      ) : (
                        <span className="text-amber-700 font-semibold">
                          ⚠ {tr(lang, 'Écart à vérifier', 'فارق يستدعي المراجعة', 'Variance')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
