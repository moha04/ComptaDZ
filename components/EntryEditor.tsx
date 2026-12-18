import React, { useMemo, useRef, useState } from 'react';
import {
  AccountSCF,
  Contact,
  JournalDefinition,
  JournalEntry,
  JournalLine,
  Language,
  RuleValidationReport,
  StoredDocument,
} from '../types';
import { TRANSLATIONS } from '../constants';
import { OFFICIAL_SCF_ACCOUNTS, getScfAccountLabel } from '../data/scfChartOfAccounts';
import {
  DEFAULT_JOURNALS,
  buildAutoCounterpartLine,
  doesAccountSupportAuxiliary,
  getJournalDisplayLabel,
  inferJournalCode,
  normalizeContactsWithCodes,
} from '../utils/accountingBooks';
import { verifyEntriesWithPython } from '../services/geminiService';
import { storeJustifyingDocument } from '../services/documentVaultService';
import {
  getPaymentMethodLabel,
  isAccount47Code,
  isTreasuryAccountCode,
  routePaymentEntryToAccount47,
} from '../utils/paymentJustificationEngine';
import { tr } from '../utils/i18n';
import {
  QuickCreateAccountModal,
  QuickCreateAuxiliaryModal,
} from './InlineCreateModals';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileCheck,
  FileText,
  FolderPlus,
  Loader2,
  Paperclip,
  Plus,
  RefreshCw,
  ScanText,
  Trash2,
  UserPlus,
  Wand2,
} from 'lucide-react';

interface Props {
  entry: JournalEntry;
  lang: Language;
  fiscalYear: string;
  accounts?: AccountSCF[];
  journals?: JournalDefinition[];
  contacts?: Contact[];
  onConfirm: (entry: JournalEntry) => void;
  onCancel: () => void;
  onDocumentStored?: (doc: StoredDocument) => void;
  onCreateAccount?: (account: AccountSCF) => void;
  onCreateContact?: (contact: Contact) => void;
}

export const EntryEditor: React.FC<Props> = ({
  entry: initialEntry,
  lang,
  fiscalYear,
  accounts = OFFICIAL_SCF_ACCOUNTS,
  journals = DEFAULT_JOURNALS,
  contacts = [],
  onConfirm,
  onCancel,
  onDocumentStored,
  onCreateAccount,
  onCreateContact,
}) => {
  const [entry, setEntry] = useState<JournalEntry>(() => ({
    ...initialEntry,
    journalCode: initialEntry.journalCode || inferJournalCode(initialEntry),
    folioNumber: initialEntry.folioNumber ?? 1,
  }));
  const [validation, setValidation] = useState<RuleValidationReport | undefined>(
    initialEntry.validation
  );
  const [isChecking, setIsChecking] = useState(false);
  const [isAttaching, setIsAttaching] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'none' | 'metadata' | 'ocr' | 'markdown'>('none');
  const [quickAccountLineId, setQuickAccountLineId] = useState<string | null>(null);
  const [quickAuxLineId, setQuickAuxLineId] = useState<string | null>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const t = TRANSLATIONS[lang];

  const normalizedContacts = useMemo(
    () => normalizeContactsWithCodes(contacts),
    [contacts]
  );

  const selectedJournal = useMemo(
    () =>
      journals.find(
        (j) => j.code.toUpperCase() === (entry.journalCode || inferJournalCode(entry)).toUpperCase()
      ),
    [journals, entry]
  );

  const isDateClosedInJournal = Boolean(
    selectedJournal?.closingDate &&
      entry.date &&
      entry.date <= selectedJournal.closingDate
  );

  const updateLine = (id: string, field: keyof JournalLine, value: string | number) => {
    setEntry((prev) => ({
      ...prev,
      lines: prev.lines.map((l) => {
        if (l.id !== id) return l;
        if (field === 'accountCode') {
          const code = String(value).trim();
          const matched = accounts.find((a) => a.code === code);
          const prevMatched = accounts.find((a) => a.code === l.accountCode.trim());
          const shouldAutoFillName =
            Boolean(matched) &&
            (!l.accountName.trim() ||
              (prevMatched && l.accountName.trim() === getScfAccountLabel(prevMatched, lang)) ||
              (prevMatched && l.accountName.trim() === prevMatched.name));
          return {
            ...l,
            accountCode: String(value),
            accountName: shouldAutoFillName && matched ? getScfAccountLabel(matched, lang) : l.accountName,
          };
        }
        return { ...l, [field]: value };
      }),
    }));
  };

  const addLine = () => {
    setEntry((prev) => ({
      ...prev,
      lines: [
        ...prev.lines,
        {
          id: Math.random().toString(36).slice(2, 11),
          accountCode: '',
          accountName: '',
          debit: 0,
          credit: 0,
        },
      ],
    }));
  };

  const removeLine = (id: string) => {
    if (entry.lines.length <= 2) return;
    setEntry((prev) => ({
      ...prev,
      lines: prev.lines.filter((l) => l.id !== id),
    }));
  };

  const runRulesCheck = async () => {
    setIsChecking(true);
    try {
      const [report] = await verifyEntriesWithPython([entry], fiscalYear);
      if (report) {
        setValidation(report);
        setEntry((prev) => ({ ...prev, validation: report }));
      }
    } catch (err) {
      console.error('Python validation failed:', err);
    } finally {
      setIsChecking(false);
    }
  };

  const handleAttachJustifyingFile = async (file: File) => {
    setIsAttaching(true);
    setAttachError(null);
    try {
      const doc = await storeJustifyingDocument(file, {
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sourceType: entry.sourceType,
        extractedText: entry.ocrComparison?.primaryText || '',
        parsedMarkdown: entry.parsedMarkdown || '',
        documentMetadata: entry.documentMetadata || null,
      });
      setEntry((prev) => ({
        ...prev,
        documentId: doc.id,
        documentUrl: doc.fileUrl,
      }));
      onDocumentStored?.(doc);
    } catch (err: any) {
      setAttachError(
        err.message ||
          tr(
            lang,
            "Erreur d'archivage du justificatif.",
            'خطأ أثناء أرشفة الوثيقة الثبوتية.',
            'Error archiving supporting document.'
          )
      );
    } finally {
      setIsAttaching(false);
    }
  };

  const totalDebit = entry.lines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0);
  const totalCredit = entry.lines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0);
  const isBalanced = Math.abs(totalDebit - totalCredit) < 0.01 && totalDebit > 0;
  const hasBlockingErrors = validation ? validation.errors.length > 0 : false;
  const canConfirm = isBalanced && !hasBlockingErrors && !isDateClosedInJournal;

  const hasInspectionData = Boolean(
    entry.documentMetadata || entry.ocrComparison || entry.parsedMarkdown
  );

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-4 pb-4 border-b border-slate-200">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-900">
            {tr(
              lang,
              "Révision de l'écriture comptable",
              'مراجعة القيد المحاسبي',
              'Journal Entry Review'
            )}
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>{tr(lang, 'Source :', 'المصدر:', 'Source:')} {entry.sourceType.toUpperCase()}</span>
            {entry.lineReference && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-indigo-700 font-medium">
                  {tr(lang, 'Réf.', 'المرجع', 'Ref.')} {entry.lineReference}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className={isBalanced ? 'text-emerald-700 font-medium' : 'text-rose-700 font-medium'}>
              {isBalanced
                ? tr(lang, 'Équilibrée (Débit = Crédit)', 'قيد متوازن (المدين = الدائن)', 'Balanced (Debit = Credit)')
                : tr(lang, 'Déséquilibre détecté', 'تم رصد عدم توازن', 'Imbalance Detected')}
            </span>
            {entry.modelProvenance && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-slate-600">
                  {tr(lang, 'IA:', 'الذكاء الاصطناعي:', 'AI:')} {entry.modelProvenance.provider}/{entry.modelProvenance.model}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            {entry.documentId ? (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <FileCheck className="w-3.5 h-3.5" />
                {tr(lang, 'Pièce justificative archivée', 'الوثيقة الثبوتية مؤرشفة', 'Supporting Document Archived')}
              </span>
            ) : (
              <span className="text-amber-700 font-medium">
                {tr(lang, 'Pièce justificative non jointe', 'الوثيقة الثبوتية غير مرفقة', 'Supporting Document Not Attached')}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => attachInputRef.current?.click()}
            disabled={isAttaching}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isAttaching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Paperclip className="w-3.5 h-3.5" />
            )}
            {entry.documentId
              ? tr(lang, 'Remplacer la pièce', 'استبدال الوثيقة', 'Replace Document')
              : t.attachDocument}
          </button>
          <input
            ref={attachInputRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleAttachJustifyingFile(f);
              e.target.value = '';
            }}
          />

          {selectedJournal?.mainAccount && selectedJournal.autoMode !== 'none' && (
            <button
              type="button"
              onClick={() => {
                const res = buildAutoCounterpartLine(entry.lines, selectedJournal, accounts, lang);
                if (res.applied) {
                  setEntry((prev) => ({ ...prev, lines: res.lines }));
                  setAttachError(null);
                } else if (res.error) {
                  setAttachError(res.error);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Wand2 className="w-3.5 h-3.5" />
              {tr(
                lang,
                `Équilibrer (${selectedJournal.mainAccount})`,
                `موازنة تلقائية (${selectedJournal.mainAccount})`,
                `Auto-balance (${selectedJournal.mainAccount})`
              )}
            </button>
          )}

          <button
            type="button"
            onClick={runRulesCheck}
            disabled={isChecking}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
            {t.verifyRules}
          </button>
        </div>
      </div>

      {attachError && (
        <div className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5">
          {attachError}
        </div>
      )}

      {hasInspectionData && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            {entry.documentMetadata && (
              <button
                type="button"
                onClick={() =>
                  setInspectorTab(inspectorTab === 'metadata' ? 'none' : 'metadata')
                }
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  inspectorTab === 'metadata'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tr(lang, 'Métadonnées Facture', 'بيانات الفاتورة', 'Invoice Metadata')}
              </button>
            )}
            {entry.ocrComparison && (
              <button
                type="button"
                onClick={() => setInspectorTab(inspectorTab === 'ocr' ? 'none' : 'ocr')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  inspectorTab === 'ocr'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ScanText className="w-3.5 h-3.5" />
                {tr(
                  lang,
                  `Comparatif OCR (${entry.ocrComparison.similarityPercent}% accord)`,
                  `مقارنة التعرف الضوئي (${entry.ocrComparison.similarityPercent}% تطابق)`,
                  `OCR Comparison (${entry.ocrComparison.similarityPercent}% match)`
                )}
              </button>
            )}
            {entry.parsedMarkdown && (
              <button
                type="button"
                onClick={() =>
                  setInspectorTab(inspectorTab === 'markdown' ? 'none' : 'markdown')
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  inspectorTab === 'markdown'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                {tr(lang, 'Structure Document (Markdown)', 'هيكلة الوثيقة (Markdown)', 'Document Structure (Markdown)')}
              </button>
            )}
          </div>

          {inspectorTab === 'metadata' && entry.documentMetadata && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs">
              <div>
                <span className="text-slate-500 block">{tr(lang, 'Tiers', 'الغير / الطرف', 'Counterparty')}</span>
                <span className="font-semibold text-slate-900">
                  {entry.documentMetadata.supplierOrClient || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">NIF</span>
                <span className="font-mono font-semibold text-slate-900">
                  {entry.documentMetadata.nif || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">{tr(lang, 'N° Pièce / Facture', 'رقم الوثيقة / الفاتورة', 'Doc / Invoice No.')}</span>
                <span className="font-mono font-semibold text-slate-900">
                  {entry.documentMetadata.invoiceNumber || '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">{tr(lang, 'Mode Règlement', 'طريقة الدفع', 'Payment Method')}</span>
                <span className="font-semibold text-slate-900">
                  {entry.documentMetadata.paymentMethod
                    ? getPaymentMethodLabel(entry.documentMetadata.paymentMethod, lang)
                    : '—'}
                  {entry.documentMetadata.paymentReference
                    ? ` · ${entry.documentMetadata.paymentReference}`
                    : ''}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">{tr(lang, 'Montant HT', 'المبلغ خارج الرسم (HT)', 'Net Amount (HT)')}</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {(entry.documentMetadata.htAmount ?? 0).toLocaleString()} DZD
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">
                  {tr(lang, 'TVA', 'الرسم على القيمة المضافة', 'VAT')} ({entry.documentMetadata.tvaRate ?? 19}%)
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {(entry.documentMetadata.tvaAmount ?? 0).toLocaleString()} DZD
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">{tr(lang, 'Timbre Fiscal', 'الطابع الجبائي', 'Stamp Duty')}</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {(entry.documentMetadata.timbreAmount ?? 0).toLocaleString()} DZD
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">{tr(lang, 'Total TTC', 'المبلغ الإجمالي (TTC)', 'Total Incl. Tax (TTC)')}</span>
                <span className="font-mono tabular-nums font-semibold text-indigo-700">
                  {(entry.documentMetadata.ttcAmount ?? 0).toLocaleString()} DZD
                </span>
              </div>
            </div>
          )}

          {inspectorTab === 'ocr' && entry.ocrComparison && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-slate-800">
                    {entry.ocrComparison.primaryEngine}
                  </span>
                  <span className="text-slate-500">{tr(lang, 'OCR Principal', 'المحرك الرئيسي', 'Primary OCR')}</span>
                </div>
                <pre className="p-3 bg-white border border-slate-200 rounded-lg text-[11px] font-mono text-slate-700 max-h-48 overflow-auto whitespace-pre-wrap">
                  {entry.ocrComparison.primaryText || tr(lang, 'Aucun texte extrait.', 'لم يتم استخراج أي نص.', 'No text extracted.')}
                </pre>
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold text-slate-800">
                    {entry.ocrComparison.fallbackEngine}
                  </span>
                  <span className="text-slate-500 tabular-nums">
                    {tr(lang, 'Confiance :', 'نسبة الثقة:', 'Confidence:')} {entry.ocrComparison.fallbackConfidence}%
                  </span>
                </div>
                <pre className="p-3 bg-white border border-slate-200 rounded-lg text-[11px] font-mono text-slate-700 max-h-48 overflow-auto whitespace-pre-wrap">
                  {entry.ocrComparison.fallbackText || tr(lang, 'Aucun texte extrait par Tesseract.', 'لم يتم استخراج أي نص بواسطة Tesseract.', 'No text extracted by Tesseract.')}
                </pre>
              </div>
            </div>
          )}

          {inspectorTab === 'markdown' && entry.parsedMarkdown && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <pre className="p-3 bg-white border border-slate-200 rounded-lg text-[11px] font-mono text-slate-700 max-h-56 overflow-auto whitespace-pre-wrap">
                {entry.parsedMarkdown}
              </pre>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-600">{tr(lang, 'Journal Auxiliaire', 'اليومية المساعدة', 'Auxiliary Journal')}</label>
          <select
            value={entry.journalCode || inferJournalCode(entry)}
            onChange={(e) => setEntry({ ...entry, journalCode: e.target.value })}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm font-semibold text-indigo-700 outline-none focus:border-indigo-600 transition-colors"
          >
            {journals.map((j) => (
              <option key={j.code} value={j.code}>
                {j.code} — {getJournalDisplayLabel(j, lang)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-600">{tr(lang, 'Folio N°', 'الصفحة (Folio)', 'Folio No.')}</label>
          <input
            type="number"
            min={1}
            value={entry.folioNumber ?? 1}
            onChange={(e) =>
              setEntry({ ...entry, folioNumber: Math.max(1, parseInt(e.target.value, 10) || 1) })
            }
            className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-sm font-mono font-semibold text-slate-800 outline-none focus:border-indigo-600"
          />
        </div>
        <div className="md:col-span-2 space-y-1.5">
          <label className="text-xs font-medium text-slate-600">{t.description}</label>
          <input
            type="text"
            value={entry.description}
            onChange={(e) => setEntry({ ...entry, description: e.target.value })}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-sm font-medium text-slate-900 outline-none focus:border-indigo-600 transition-colors"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-600">{tr(lang, 'Date valeur', 'تاريخ القيمة', 'Value Date')}</label>
          <input
            type="date"
            value={entry.date}
            onChange={(e) => setEntry({ ...entry, date: e.target.value })}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-sm font-mono tabular-nums font-medium text-slate-900 outline-none focus:border-indigo-600 transition-colors"
          />
        </div>
      </div>

      {/* Payment Method, Reference & Account 47 Justification Control */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg items-end">
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-slate-600">
            {tr(lang, 'Moyen de paiement', 'وسيلة الدفع', 'Payment Method')}
          </label>
          <select
            value={entry.paymentMethod || ''}
            onChange={(e) => setEntry({ ...entry, paymentMethod: e.target.value || undefined })}
            className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-600"
          >
            <option value="">{tr(lang, '— Non précisé —', '— غير محدد —', '— Unspecified —')}</option>
            <option value="cheque">{tr(lang, 'Chèque', 'شيك', 'Cheque')}</option>
            <option value="virement">{tr(lang, 'Virement bancaire', 'تحويل بنكي', 'Bank Transfer')}</option>
            <option value="especes">{tr(lang, 'Espèces / Caisse', 'نقداً / الصندوق', 'Cash')}</option>
            <option value="carte_cib">{tr(lang, 'Carte CIB / TPE', 'بطاقة CIB / TPE', 'CIB Card / POS')}</option>
            <option value="ccp">{tr(lang, 'CCP / Algérie Poste', 'الحساب البريدي CCP', 'Postal CCP')}</option>
            <option value="effet">{tr(lang, 'Effet / Traite', 'سند تجاري / كمبيالة', 'Bill / Draft')}</option>
            <option value="prelevement">{tr(lang, 'Prélèvement', 'اقتطاع آلي', 'Direct Debit')}</option>
            <option value="a_terme">{tr(lang, 'À terme / Crédit', 'آجل', 'On Credit')}</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-slate-600">
            {tr(lang, 'Référence paiement (N° Chèque / VIR...)', 'مرجع الدفع (رقم الشيك / التحويل...)', 'Payment Ref (Cheque / Transfer No.)')}
          </label>
          <input
            type="text"
            value={entry.paymentReference || ''}
            onChange={(e) =>
              setEntry({
                ...entry,
                paymentReference: e.target.value || undefined,
                lineReference: e.target.value || entry.lineReference,
              })
            }
            placeholder={tr(lang, 'ex: CHQ-445120 / VIR-2025-88', 'مثال: شيك 445120', 'e.g. CHQ-445120')}
            className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 outline-none focus:border-indigo-600"
          />
        </div>
        <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2">
          {entry.lines.some((l) => isAccount47Code(l.accountCode)) ? (
            <div className="text-xs text-amber-800 font-medium flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
              <span>
                {tr(
                  lang,
                  'Imputé en Compte 47 (attente pièce justificative vérifiée).',
                  'مقيد في حساب الانتظار 47 (في انتظار الفاتورة/الوثيقة المؤكدة).',
                  'Booked in Account 47 (awaiting verified justifying document).'
                )}
              </span>
            </div>
          ) : entry.lines.some((l) => isTreasuryAccountCode(l.accountCode)) ? (
            <>
              <span className="text-[11px] text-slate-600">
                {entry.documentId
                  ? tr(lang, 'Paiement avec pièce liée (à vérifier).', 'دفعة مرفقة بوثيقة (تستوجب التحقق).', 'Payment has linked file (needs verification).')
                  : tr(lang, 'Paiement sans facture vérifiée ?', 'دفعة بدون فاتورة ثبوتية مؤكدة؟', 'Payment missing verified invoice?')}
              </span>
              <button
                type="button"
                onClick={() =>
                  setEntry((prev) => routePaymentEntryToAccount47(prev, { lang }))
                }
                className="px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md transition-colors whitespace-nowrap"
              >
                {tr(lang, 'Basculer en Compte 47', 'تسجيل في حساب 47', 'Book in Account 47')}
              </button>
            </>
          ) : (
            <span className="text-[11px] text-slate-500">
              {tr(
                lang,
                'Les règlements sans facture vérifiée s’imputent en compte 47.',
                'المدفوعات بدون وثيقة مبررة مؤكدة تُسجل في الحساب 47.',
                'Unverified payments can be held in Account 47 until invoiced.'
              )}
            </span>
          )}
        </div>
      </div>

      {/* Payment Method, Reference & Account 47 Justification Control */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg items-end">
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-slate-600">
            {tr(lang, 'Moyen de paiement', 'وسيلة الدفع', 'Payment Method')}
          </label>
          <select
            value={entry.paymentMethod || ''}
            onChange={(e) => setEntry({ ...entry, paymentMethod: e.target.value || undefined })}
            className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-600"
          >
            <option value="">{tr(lang, '— Non précisé —', '— غير محدد —', '— Unspecified —')}</option>
            <option value="cheque">{tr(lang, 'Chèque', 'شيك', 'Cheque')}</option>
            <option value="virement">{tr(lang, 'Virement bancaire', 'تحويل بنكي', 'Bank Transfer')}</option>
            <option value="especes">{tr(lang, 'Espèces / Caisse', 'نقداً / الصندوق', 'Cash')}</option>
            <option value="carte_cib">{tr(lang, 'Carte CIB / TPE', 'بطاقة CIB / TPE', 'CIB Card / POS')}</option>
            <option value="ccp">{tr(lang, 'CCP / Algérie Poste', 'الحساب البريدي CCP', 'Postal CCP')}</option>
            <option value="effet">{tr(lang, 'Effet / Traite', 'سند تجاري / كمبيالة', 'Bill / Draft')}</option>
            <option value="prelevement">{tr(lang, 'Prélèvement', 'اقتطاع آلي', 'Direct Debit')}</option>
            <option value="a_terme">{tr(lang, 'À terme / Crédit', 'آجل', 'On Credit')}</option>
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] font-medium text-slate-600">
            {tr(lang, 'Référence paiement (N° Chèque / VIR...)', 'مرجع الدفع (رقم الشيك / التحويل...)', 'Payment Ref (Cheque / Transfer No.)')}
          </label>
          <input
            type="text"
            value={entry.paymentReference || ''}
            onChange={(e) =>
              setEntry({
                ...entry,
                paymentReference: e.target.value || undefined,
                lineReference: e.target.value || entry.lineReference,
              })
            }
            placeholder={tr(lang, 'ex: CHQ-445120 / VIR-2025-88', 'مثال: شيك 445120', 'e.g. CHQ-445120')}
            className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 outline-none focus:border-indigo-600"
          />
        </div>
        <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2">
          {entry.lines.some((l) => isAccount47Code(l.accountCode)) ? (
            <div className="text-xs text-amber-800 font-medium flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
              <span>
                {tr(
                  lang,
                  'Imputé en Compte 47 (attente pièce justificative vérifiée).',
                  'مقيد في حساب الانتظار 47 (في انتظار الفاتورة/الوثيقة المؤكدة).',
                  'Booked in Account 47 (awaiting verified justifying document).'
                )}
              </span>
            </div>
          ) : entry.lines.some((l) => isTreasuryAccountCode(l.accountCode)) ? (
            <>
              <span className="text-[11px] text-slate-600">
                {entry.documentId
                  ? tr(lang, 'Paiement avec pièce liée (à vérifier).', 'دفعة مرفقة بوثيقة (تستوجب التحقق).', 'Payment has linked file (needs verification).')
                  : tr(lang, 'Paiement sans facture vérifiée ?', 'دفعة بدون فاتورة ثبوتية مؤكدة؟', 'Payment missing verified invoice?')}
              </span>
              <button
                type="button"
                onClick={() =>
                  setEntry((prev) => routePaymentEntryToAccount47(prev, { lang }))
                }
                className="px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md transition-colors whitespace-nowrap"
              >
                {tr(lang, 'Basculer en Compte 47', 'تسجيل في حساب 47', 'Book in Account 47')}
              </button>
            </>
          ) : (
            <span className="text-[11px] text-slate-500">
              {tr(
                lang,
                'Les règlements sans facture vérifiée s’imputent en compte 47.',
                'المدفوعات بدون وثيقة مبررة مؤكدة تُسجل في الحساب 47.',
                'Unverified payments can be held in Account 47 until invoiced.'
              )}
            </span>
          )}
        </div>
      </div>

      {isDateClosedInJournal && selectedJournal?.closingDate && (
        <div className="flex items-center gap-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>
            {tr(
              lang,
              `Le journal ${selectedJournal.code} (${selectedJournal.label}) est clôturé jusqu'au ${selectedJournal.closingDate}. Modifiez la date ou sélectionnez un autre journal.`,
              `اليومية ${selectedJournal.code} (${selectedJournal.label}) مغلقة إلى غاية ${selectedJournal.closingDate}. يرجى تعديل التاريخ أو اختيار يومية أخرى.`,
              `Journal ${selectedJournal.code} (${selectedJournal.label}) is closed through ${selectedJournal.closingDate}. Change the date or select another journal.`
            )}
          </span>
        </div>
      )}

      <datalist id="scf-accounts-list">
        {accounts
          .filter((a) => a.code.length >= 2)
          .map((a) => (
            <option key={a.code} value={a.code}>
              {a.code} — {getScfAccountLabel(a, lang)}
            </option>
          ))}
      </datalist>

      <div className="rounded-lg border border-slate-200 overflow-x-auto">
        <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
          <thead className="bg-slate-50 text-xs font-semibold text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 w-28">{tr(lang, 'Compte SCF', 'حساب SCF', 'SCF Account')}</th>
              <th className="px-4 py-3">{tr(lang, 'Intitulé & Auxiliaire (S/AUX)', 'تسمية الحساب والمساعد (S/AUX)', 'Account Title & Auxiliary (S/AUX)')}</th>
              <th className="px-4 py-3 text-right w-40">{t.debit} (DZD)</th>
              <th className="px-4 py-3 text-right w-40">{t.credit} (DZD)</th>
              <th className="px-4 py-3 w-12 text-center"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {entry.lines.map((line) => {
              const showAux = doesAccountSupportAuxiliary(line.accountCode, accounts);
              return (
                <tr key={line.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-2.5 align-top">
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        list="scf-accounts-list"
                        value={line.accountCode}
                        onChange={(e) => updateLine(line.id, 'accountCode', e.target.value)}
                        placeholder={tr(lang, 'ex: 600', 'مثال: 600', 'e.g. 600')}
                        className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs font-mono font-semibold text-indigo-700 outline-none focus:border-indigo-600"
                      />
                      {onCreateAccount && (
                        <button
                          type="button"
                          onClick={() => setQuickAccountLineId(line.id)}
                          title={tr(
                            lang,
                            'Créer un compte SCF sans quitter la saisie',
                            'إنشاء حساب SCF دون مغادرة الإدخال',
                            'Create SCF account inline'
                          )}
                          className="p-1.5 text-indigo-600 hover:bg-indigo-50 border border-indigo-200 rounded-md shrink-0"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 space-y-1.5">
                    <input
                      type="text"
                      value={line.accountName}
                      onChange={(e) => updateLine(line.id, 'accountName', e.target.value)}
                      placeholder={tr(lang, 'Libellé du compte', 'تسمية الحساب', 'Account title')}
                      className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-600"
                    />
                    {showAux && (
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
                          S/AUX
                        </span>
                        <select
                          value={line.auxiliaryCode || ''}
                          onChange={(e) => {
                            const code = e.target.value;
                            const contact = normalizedContacts.find((c) => c.code === code);
                            setEntry((prev) => ({
                              ...prev,
                              lines: prev.lines.map((l) =>
                                l.id === line.id
                                  ? {
                                      ...l,
                                      auxiliaryCode: code || undefined,
                                      auxiliaryName: contact?.name || undefined,
                                    }
                                  : l
                              ),
                            }));
                          }}
                          className="flex-1 bg-slate-50 border border-slate-200 rounded-md px-2 py-1 text-[11px] font-medium text-slate-700 outline-none focus:border-indigo-600"
                        >
                          <option value="">
                            {tr(lang, '— Associer un auxiliaire (optionnel) —', '— ربط حساب مساعد (اختياري) —', '— Link an auxiliary (optional) —')}
                          </option>
                          {normalizedContacts.map((c) => (
                            <option key={c.id} value={c.code}>
                              {c.code} — {c.name} ({c.collectiveAccount})
                            </option>
                          ))}
                        </select>
                        {onCreateContact && (
                          <button
                            type="button"
                            onClick={() => setQuickAuxLineId(line.id)}
                            title={tr(
                              lang,
                              'Créer un code auxiliaire (Client / Fournisseur)',
                              'إنشاء رمز مساعد جديد (زبون / مورد)',
                              'Create auxiliary code inline'
                            )}
                            className="p-1 text-indigo-600 hover:bg-indigo-50 border border-indigo-200 rounded-md shrink-0"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right align-top">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={line.debit}
                      onChange={(e) =>
                        updateLine(line.id, 'debit', parseFloat(e.target.value) || 0)
                      }
                      className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums font-semibold text-right text-slate-900 outline-none focus:border-indigo-600"
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right align-top">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={line.credit}
                      onChange={(e) =>
                        updateLine(line.id, 'credit', parseFloat(e.target.value) || 0)
                      }
                      className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums font-semibold text-right text-slate-900 outline-none focus:border-indigo-600"
                    />
                  </td>
                  <td className="px-4 py-2.5 text-center align-top">
                    <button
                      type="button"
                      onClick={() => removeLine(line.id)}
                      disabled={entry.lines.length <= 2}
                      title={tr(lang, 'Supprimer la ligne', 'حذف السطر', 'Delete line')}
                      className="p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold text-slate-900">
            <tr>
              <td colSpan={2} className="px-4 py-3">
                <button
                  type="button"
                  onClick={addLine}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-800 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t.addLine}
                </button>
              </td>
              <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">
                {totalDebit.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
              </td>
              <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                {totalCredit.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
              </td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      {validation && (
        <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800">{validation.engine}</span>
            <span className="text-slate-500">
              {tr(
                lang,
                `${validation.errors.length} erreur(s) · ${validation.warnings.length} alerte(s)`,
                `${validation.errors.length} خطأ · ${validation.warnings.length} تنبيه`,
                `${validation.errors.length} error(s) · ${validation.warnings.length} warning(s)`
              )}
            </span>
          </div>

          {validation.errors.map((err, i) => (
            <div
              key={`err-${i}`}
              className="flex items-start gap-2 text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{err.message}</span>
            </div>
          ))}

          {validation.warnings.map((warn, i) => (
            <div
              key={`warn-${i}`}
              className="flex items-start gap-2 text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{warn.message}</span>
            </div>
          ))}

          {validation.passedChecks.length > 0 && validation.errors.length === 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-emerald-700 pt-1">
              {validation.passedChecks.map((check, i) => (
                <span key={`ok-${i}`} className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {check}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap justify-between items-center gap-4 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
        >
          {tr(lang, "Rejeter l'écriture", 'رفض القيد', 'Discard Entry')}
        </button>
        <button
          type="button"
          disabled={!canConfirm}
          onClick={() => onConfirm({ ...entry, validation })}
          className={`px-6 py-2.5 rounded-lg font-semibold text-xs transition-colors whitespace-nowrap shrink-0 ${
            canConfirm
              ? 'bg-indigo-600 text-white hover:bg-indigo-700'
              : 'bg-slate-200 text-slate-500 cursor-not-allowed'
          }`}
        >
          {tr(lang, 'Valider & Enregistrer au Journal', 'اعتماد وتسجيل في اليومية', 'Validate & Post to Journal')}
        </button>
      </div>

      {quickAccountLineId && onCreateAccount && (
        <QuickCreateAccountModal
          lang={lang}
          accounts={accounts}
          initialCode={
            entry.lines.find((l) => l.id === quickAccountLineId)?.accountCode || ''
          }
          onClose={() => setQuickAccountLineId(null)}
          onCreated={(newAcc) => {
            onCreateAccount(newAcc);
            setEntry((prev) => ({
              ...prev,
              lines: prev.lines.map((l) =>
                l.id === quickAccountLineId
                  ? {
                      ...l,
                      accountCode: newAcc.code,
                      accountName: getScfAccountLabel(newAcc, lang),
                    }
                  : l
              ),
            }));
          }}
        />
      )}

      {quickAuxLineId && onCreateContact && (
        <QuickCreateAuxiliaryModal
          lang={lang}
          contacts={contacts}
          defaultType={
            (entry.lines.find((l) => l.id === quickAuxLineId)?.accountCode || '').startsWith('41')
              ? 'client'
              : 'supplier'
          }
          onClose={() => setQuickAuxLineId(null)}
          onCreated={(newContact) => {
            onCreateContact(newContact);
            setEntry((prev) => ({
              ...prev,
              lines: prev.lines.map((l) =>
                l.id === quickAuxLineId
                  ? {
                      ...l,
                      auxiliaryCode: newContact.code,
                      auxiliaryName: newContact.name,
                    }
                  : l
              ),
            }));
          }}
        />
      )}
    </div>
  );
};
