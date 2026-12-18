import React, { useMemo, useRef, useState } from 'react';
import {
  CompanyInfo,
  ExpenseCategory,
  ExpenseClaim,
  ExpenseClaimStatus,
  ExpensePolicyConfig,
  JournalEntry,
  Language,
  StoredDocument,
  User,
} from '../types';
import {
  EXPENSE_CATEGORY_META,
  buildScfJournalEntryForExpense,
  computeClaimAmounts,
  evaluateExpensePolicy,
  exportExpenseClaimsToExcel,
  transitionExpenseClaimStatus,
} from '../utils/expenseClaimsEngine';
import { getExpenseCategoryLabel, getExpenseStatusLabel, tr } from '../utils/i18n';
import { hasPermission } from '../utils/governanceEngine';
import { fileOrBlobToBase64, storeJustifyingDocument } from '../services/documentVaultService';
import { analyzeAccountingInput } from '../services/geminiService';
import {
  AlertTriangle,
  Banknote,
  BookCheck,
  Car,
  CheckCircle2,
  Download,
  FileCheck2,
  Loader2,
  MessageSquare,
  Plus,
  Receipt,
  Settings2,
  Sparkles,
  Upload,
  Utensils,
  XCircle,
} from 'lucide-react';

interface Props {
  user: User;
  lang: Language;
  activeDossierId: string;
  company: CompanyInfo;
  documents: StoredDocument[];
  policy: ExpensePolicyConfig;
  claims: ExpenseClaim[];
  onUpdatePolicy: (policy: ExpensePolicyConfig) => void;
  onSaveClaim: (claim: ExpenseClaim, isNew: boolean) => Promise<void> | void;
  onTransitionClaim: (
    claimId: string,
    nextStatus: ExpenseClaimStatus,
    extra?: { rejectionReason?: string; reimbursementRef?: string }
  ) => Promise<void> | void;
  onPostToLedger: (claim: ExpenseClaim, entry: JournalEntry) => Promise<void> | void;
  onStoreDocument: (doc: StoredDocument) => void;
  onOpenComments: (target: {
    targetType: 'expense';
    targetId: string;
    targetLabel: string;
  }) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

type ExpenseSubView = 'queue' | 'new' | 'policy';

export const ExpenseClaimsPanel: React.FC<Props> = ({
  user,
  lang,
  activeDossierId,
  company,
  documents,
  policy,
  claims,
  onUpdatePolicy,
  onSaveClaim,
  onTransitionClaim,
  onPostToLedger,
  onStoreDocument,
  onOpenComments,
  onNotify,
}) => {
  const [subView, setSubView] = useState<ExpenseSubView>('queue');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Form state for new claim
  const [employeeName, setEmployeeName] = useState(user.displayName || user.username);
  const [department, setDepartment] = useState('Commercial');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<ExpenseCategory>('transport_mileage');
  const [expenseMode, setExpenseMode] = useState<'receipt' | 'mileage' | 'per_diem'>('receipt');
  const [distanceKm, setDistanceKm] = useState<number>(120);
  const [daysCount, setDaysCount] = useState<number>(1);
  const [amountHt, setAmountHt] = useState<number>(0);
  const [tvaAmount, setTvaAmount] = useState<number>(0);
  const [tvaRecoverable, setTvaRecoverable] = useState<boolean>(false);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'personal_card' | 'company_card'>('personal_card');
  const [merchant, setMerchant] = useState('');
  const [notes, setNotes] = useState('');
  const [attachedDocId, setAttachedDocId] = useState<string>('');
  const [attachedDocName, setAttachedDocName] = useState<string>('');
  const [isUploadingReceipt, setIsUploadingReceipt] = useState(false);
  const [isAnalyzingReceipt, setIsAnalyzingReceipt] = useState(false);
  const receiptInputRef = useRef<HTMLInputElement>(null);

  // Inline rejection modal state
  const [rejectingClaimId, setRejectingClaimId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  // Policy draft state
  const [policyDraft, setPolicyDraft] = useState<ExpensePolicyConfig>(policy);

  const canSubmit = hasPermission(user.role, 'expenses:submit');
  const canApprove = hasPermission(user.role, 'expenses:approve');
  const canPost = hasPermission(user.role, 'expenses:post');
  const canEditPolicy = canApprove || user.role === 'admin';

  const dossierClaims = useMemo(
    () => claims.filter((c) => c.dossierId === activeDossierId),
    [claims, activeDossierId]
  );

  const filteredClaims = useMemo(() => {
    return dossierClaims.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        c.title.toLowerCase().includes(q) ||
        c.employeeName.toLowerCase().includes(q) ||
        (c.merchant || '').toLowerCase().includes(q) ||
        (c.department || '').toLowerCase().includes(q)
      );
    });
  }, [dossierClaims, statusFilter, searchQuery]);

  const kpis = useMemo(() => {
    const submitted = dossierClaims.filter(
      (c) => c.status === 'submitted' || c.status === 'policy_flagged'
    );
    const flagged = dossierClaims.filter((c) => c.status === 'policy_flagged' || !c.policyCheck.compliant);
    const toReimburse = dossierClaims.filter((c) => c.status === 'approved');
    const posted = dossierClaims.filter((c) => c.status === 'posted_scf');
    return {
      submittedCount: submitted.length,
      submittedTotal: submitted.reduce((s, c) => s + c.amountTtc, 0),
      flaggedCount: flagged.length,
      toReimburseTotal: toReimburse.reduce((s, c) => s + c.amountTtc, 0),
      toReimburseCount: toReimburse.length,
      postedTotal: posted.reduce((s, c) => s + c.amountTtc, 0),
      postedCount: posted.length,
    };
  }, [dossierClaims]);

  const computedAmounts = useMemo(
    () =>
      computeClaimAmounts(
        {
          expenseMode,
          distanceKm,
          daysCount,
          amountHt,
          tvaAmount,
          category,
        },
        policy
      ),
    [expenseMode, distanceKm, daysCount, amountHt, tvaAmount, category, policy]
  );

  const livePolicyCheck = useMemo(
    () =>
      evaluateExpensePolicy(
        {
          employeeName,
          title,
          date,
          category,
          expenseMode,
          daysCount,
          amountHt: computedAmounts.amountHt,
          tvaAmount: computedAmounts.tvaAmount,
          amountTtc: computedAmounts.amountTtc,
          tvaRecoverable,
          paymentMethod,
          documentId: attachedDocId || undefined,
          documentFileName: attachedDocName || undefined,
        },
        policy
      ),
    [
      employeeName,
      title,
      date,
      category,
      expenseMode,
      daysCount,
      computedAmounts,
      tvaRecoverable,
      paymentMethod,
      attachedDocId,
      attachedDocName,
      policy,
    ]
  );

  const handleUploadReceipt = async (file: File, runAiPrefill: boolean) => {
    setIsUploadingReceipt(true);
    try {
      const lower = file.name.toLowerCase();
      const sourceType = lower.endsWith('.pdf') ? 'pdf' : 'ocr';
      const stored = await storeJustifyingDocument(file, {
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sourceType,
        purpose: 'expense_receipt',
      });
      onStoreDocument(stored);
      setAttachedDocId(stored.id);
      setAttachedDocName(stored.fileName);

      if (runAiPrefill && (file.type.startsWith('image/') || lower.endsWith('.pdf'))) {
        setIsAnalyzingReceipt(true);
        try {
          const base64Data = await fileOrBlobToBase64(file);
          const analyzed = await analyzeAccountingInput(
            { data: base64Data, mimeType: file.type || 'image/jpeg' },
            {
              isMedia: true,
              sourceType,
              fiscalYear: company.fiscalYear,
              documentId: stored.id,
            }
          );
          const meta = analyzed.documentMetadata;
          if (meta) {
            if (meta.supplierOrClient) setMerchant(String(meta.supplierOrClient));
            if (typeof meta.htAmount === 'number' && meta.htAmount > 0) setAmountHt(meta.htAmount);
            else if (typeof meta.ttcAmount === 'number' && meta.ttcAmount > 0) {
              setAmountHt(meta.ttcAmount - (Number(meta.tvaAmount) || 0));
            }
            if (typeof meta.tvaAmount === 'number' && meta.tvaAmount >= 0) {
              setTvaAmount(meta.tvaAmount);
            }
            if (!title.trim() && meta.supplierOrClient) {
              setTitle(
                `${tr(lang, 'Justificatif', 'وثيقة إثبات', 'Receipt')} ${meta.supplierOrClient}`
              );
            }
          }
          onNotify(
            'success',
            tr(
              lang,
              `Reçu "${stored.fileName}" archivé et pré-rempli par OCR.`,
              `تم أرشفة الوصل "${stored.fileName}" وتعبئة الحقول تلقائياً عبر OCR.`,
              `Receipt "${stored.fileName}" archived and pre-filled by OCR.`
            )
          );
        } catch {
          onNotify(
            'info',
            tr(
              lang,
              `Reçu "${stored.fileName}" archivé (pré-remplissage manuel requis).`,
              `تم أرشفة الوصل "${stored.fileName}" (يرجى استكمال التعبئة يدوياً).`,
              `Receipt "${stored.fileName}" archived (manual entry required).`
            )
          );
        } finally {
          setIsAnalyzingReceipt(false);
        }
      } else {
        onNotify(
          'success',
          tr(
            lang,
            `Reçu "${stored.fileName}" archivé au coffre SHA-256.`,
            `تم أرشفة الوصل "${stored.fileName}" في الخزنة الرقمية SHA-256.`,
            `Receipt "${stored.fileName}" archived in SHA-256 vault.`
          )
        );
      }
    } catch (err: any) {
      onNotify(
        'error',
        err.message ||
          tr(lang, "Échec d'archivage du reçu.", 'فشل أرشفة الوصل.', 'Failed to archive receipt.')
      );
    } finally {
      setIsUploadingReceipt(false);
    }
  };

  const resetForm = () => {
    setTitle('');
    setMerchant('');
    setNotes('');
    setAmountHt(0);
    setTvaAmount(0);
    setAttachedDocId('');
    setAttachedDocName('');
  };

  const handleCreateClaim = async (submitImmediately: boolean) => {
    if (!canSubmit) {
      onNotify(
        'error',
        tr(
          lang,
          'Votre rôle ne permet pas de soumettre une note de frais.',
          'دورك الوظيفي لا يسمح بتقديم طلب مصاريف.',
          'Your role does not permit submitting expense claims.'
        )
      );
      return;
    }
    if (submitImmediately && livePolicyCheck.hasBlocking) {
      onNotify(
        'error',
        tr(
          lang,
          'Corrigez les anomalies bloquantes avant soumission.',
          'يرجى تصحيح المخالفات المانعة قبل التقديم.',
          'Resolve blocking policy issues before submitting.'
        )
      );
      return;
    }

    const now = new Date().toISOString();
    const status: ExpenseClaimStatus = !submitImmediately
      ? 'draft'
      : livePolicyCheck.compliant
      ? 'submitted'
      : 'policy_flagged';

    const newClaim: ExpenseClaim = {
      id: `exp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      dossierId: activeDossierId,
      employeeName: employeeName.trim(),
      department: department.trim() || undefined,
      title: title.trim(),
      date,
      category,
      expenseMode,
      distanceKm: expenseMode === 'mileage' ? distanceKm : undefined,
      mileageRateDzd: computedAmounts.mileageRateDzd,
      daysCount: expenseMode === 'per_diem' || category === 'lodging' ? daysCount : undefined,
      perDiemRateDzd: computedAmounts.perDiemRateDzd,
      amountHt: computedAmounts.amountHt,
      tvaAmount: computedAmounts.tvaAmount,
      amountTtc: computedAmounts.amountTtc,
      tvaRecoverable,
      paymentMethod,
      merchant: merchant.trim() || undefined,
      notes: notes.trim() || undefined,
      documentId: attachedDocId || undefined,
      documentFileName: attachedDocName || undefined,
      policyCheck: livePolicyCheck,
      status,
      submittedAt: submitImmediately ? now : undefined,
      createdBy: user.username,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await onSaveClaim(newClaim, submitImmediately);
      resetForm();
      setSubView('queue');
      onNotify(
        livePolicyCheck.compliant ? 'success' : 'info',
        submitImmediately
          ? status === 'policy_flagged'
            ? tr(
                lang,
                'Note soumise avec alerte(s) de politique interne pour revue managériale.',
                'تم تقديم الطلب مع تنبيه(ات) للسياسة الداخلية لمراجعة الإدارة.',
                'Claim submitted with policy alerts for managerial review.'
              )
            : tr(
                lang,
                'Note de frais soumise et conforme à la politique.',
                'تم تقديم طلب المصاريف وهو مطابق للسياسة الداخلية.',
                'Expense claim submitted and policy-compliant.'
              )
          : tr(
              lang,
              'Brouillon de note de frais enregistré.',
              'تم حفظ مسودة طلب المصاريف.',
              'Expense claim draft saved.'
            )
      );
    } catch (err: any) {
      onNotify(
        'error',
        err?.message ||
          tr(
            lang,
            'Échec de sauvegarde de la note de frais sur le serveur.',
            'فشل حفظ طلب المصاريف على الخادم.',
            'Failed to save expense claim on server.'
          )
      );
    }
  };

  const handleTransition = async (
    claim: ExpenseClaim,
    nextStatus: ExpenseClaimStatus,
    extra: { rejectionReason?: string; reimbursementRef?: string } = {}
  ) => {
    const res = transitionExpenseClaimStatus(claim, nextStatus, user.username, user.role, extra);
    if (res.ok === false && 'error' in res) {
      onNotify('error', res.error);
      return;
    }
    try {
      await onTransitionClaim(claim.id, nextStatus, extra);
      setRejectingClaimId(null);
      setRejectionReason('');
    } catch (err: any) {
      onNotify(
        'error',
        err?.message ||
          tr(
            lang,
            'Transition refusée par le serveur.',
            'تم رفض تغيير الحالة من طرف الخادم.',
            'Transition rejected by server.'
          )
      );
    }
  };

  const handlePostScf = async (claim: ExpenseClaim) => {
    if (!canPost) {
      onNotify(
        'error',
        tr(
          lang,
          'Permission comptable requise pour générer l’écriture SCF.',
          'تتطلب هذه العملية صلاحية المحاسبة لإنشاء قيد النظام المحاسبي المالي (SCF).',
          'Accounting permission is required to post the SCF entry.'
        )
      );
      return;
    }
    const entry = buildScfJournalEntryForExpense(claim, company.fiscalYear);
    const res = transitionExpenseClaimStatus(claim, 'posted_scf', user.username, user.role, {
      postedEntryId: entry.id,
    });
    if (res.ok === false && 'error' in res) {
      onNotify('error', res.error);
      return;
    }
    if ('updated' in res) {
      try {
        await onPostToLedger(claim, entry);
        onNotify(
          'success',
          tr(
            lang,
            `Écriture SCF (${entry.lines[0].accountCode} → ${entry.lines[entry.lines.length - 1].accountCode}) générée au Livre Journal.`,
            `تم إنشاء قيد SCF (${entry.lines[0].accountCode} → ${entry.lines[entry.lines.length - 1].accountCode}) في دفتر اليومية.`,
            `SCF entry (${entry.lines[0].accountCode} → ${entry.lines[entry.lines.length - 1].accountCode}) posted to Journal Ledger.`
          )
        );
      } catch (err: any) {
        onNotify(
          'error',
          err?.message ||
            tr(
              lang,
              'Échec de comptabilisation de la note de frais.',
              'فشل ترحيل طلب المصاريف إلى اليومية.',
              'Failed to post expense claim to ledger.'
            )
        );
      }
    }
  };

  const statusTextClass = (st: ExpenseClaimStatus) => {
    switch (st) {
      case 'approved':
      case 'reimbursed':
      case 'posted_scf':
        return 'text-emerald-700';
      case 'policy_flagged':
        return 'text-amber-700';
      case 'rejected':
        return 'text-rose-700';
      case 'submitted':
        return 'text-indigo-700';
      default:
        return 'text-slate-500';
    }
  };

  return (
    <div className="space-y-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            {tr(
              lang,
              'Notes de frais & Contrôle de Politique',
              'مصاريف المهام والرقابة على السياسة الداخلية',
              'Expense Claims & Policy Control'
            )}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(
              lang,
              'Déplacements kilométriques, per-diem, justificatifs OCR, validation hiérarchique et imputation SCF automatique (625 / 606 / 4456 / 421).',
              'التنقلات الكيلومترية، بدلات الإقامة (Per-diem)، الإثباتات عبر OCR، الاعتماد التسلسلي والترحيل التلقائي (625 / 606 / 4456 / 421).',
              'Mileage claims, per-diem allowances, OCR receipts, managerial approval, and automated SCF posting (625 / 606 / 4456 / 421).'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                {
                  id: 'queue',
                  label: `${tr(lang, 'Suivi', 'المتابعة', 'Queue')} (${dossierClaims.length})`,
                  icon: Receipt,
                },
                {
                  id: 'new',
                  label: tr(lang, 'Nouvelle note', 'طلب جديد', 'New Claim'),
                  icon: Plus,
                },
                {
                  id: 'policy',
                  label: tr(lang, 'Politique & Barèmes', 'السياسة والسلالم', 'Policy & Rates'),
                  icon: Settings2,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    if (tab.id === 'policy') setPolicyDraft(policy);
                    setSubView(tab.id);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    subView === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => exportExpenseClaimsToExcel(dossierClaims, company.name)}
            disabled={dossierClaims.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            {tr(lang, 'Export Excel', 'تصدير Excel', 'Export Excel')}
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">
            {tr(lang, "En attente d'approbation", 'في انتظار الاعتماد', 'Pending Approval')}
          </p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
            {kpis.submittedTotal.toLocaleString()} DZD
          </p>
          <p className="text-xs text-slate-500">
            {kpis.submittedCount} {tr(lang, 'note(s) soumise(s)', 'طلب(ات) مقدمة', 'submitted claim(s)')}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">
            {tr(lang, 'Alertes politique interne', 'تنبيهات السياسة الداخلية', 'Policy Alerts')}
          </p>
          <p className="text-xl font-bold font-mono tabular-nums text-amber-700">
            {kpis.flaggedCount}
          </p>
          <p className="text-xs text-slate-500">
            {tr(
              lang,
              'Plafonds, espèces, reçus ou week-end',
              'السقوف، الدفع نقداً، الوثائق أو عطلة نهاية الأسبوع',
              'Ceilings, cash limits, receipts or weekend'
            )}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">
            {tr(lang, 'Approuvé à rembourser', 'معتمد للتعويض', 'Approved to Reimburse')}
          </p>
          <p className="text-xl font-bold font-mono tabular-nums text-indigo-700">
            {kpis.toReimburseTotal.toLocaleString()} DZD
          </p>
          <p className="text-xs text-slate-500">
            {kpis.toReimburseCount} {tr(lang, 'note(s) validée(s)', 'طلب(ات) مصادق عليها', 'validated claim(s)')}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">
            {tr(lang, 'Comptabilisé au Livre SCF', 'مرحّل إلى دفتر اليومية SCF', 'Posted to SCF Ledger')}
          </p>
          <p className="text-xl font-bold font-mono tabular-nums text-emerald-700">
            {kpis.postedTotal.toLocaleString()} DZD
          </p>
          <p className="text-xs text-slate-500">
            {kpis.postedCount} {tr(lang, 'écriture(s) générée(s)', 'قيد(قيود) محاسبية مولّدة', 'journal entry(ies) posted')}
          </p>
        </div>
      </div>

      {/* SUBVIEW: QUEUE */}
      {subView === 'queue' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tr(
                lang,
                'Rechercher salarié, motif, fournisseur...',
                'ابحث بالموظف، السبب، المورد...',
                'Search employee, reason, merchant...'
              )}
              className="w-64 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs outline-none focus:border-indigo-600"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: tr(lang, 'Toutes', 'الكل', 'All') },
                  { id: 'submitted', label: tr(lang, 'Soumises', 'مقدمة', 'Submitted') },
                  { id: 'policy_flagged', label: tr(lang, 'Alertes', 'تنبيهات', 'Flagged') },
                  { id: 'approved', label: tr(lang, 'Approuvées', 'معتمدة', 'Approved') },
                  { id: 'reimbursed', label: tr(lang, 'Remboursées', 'معوضة', 'Reimbursed') },
                  { id: 'posted_scf', label: tr(lang, 'Comptabilisées', 'مرحّلة SCF', 'Posted SCF') },
                  { id: 'rejected', label: tr(lang, 'Rejetées', 'مرفوضة', 'Rejected') },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    statusFilter === f.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {filteredClaims.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <Receipt className="w-9 h-9 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700">
                {tr(
                  lang,
                  'Aucune note de frais enregistrée sur ce dossier',
                  'لا توجد أي مصاريف مسجلة في هذا الملف',
                  'No expense claims recorded on this dossier'
                )}
              </p>
              <p className="text-xs text-slate-500">
                {tr(
                  lang,
                  'Déposez un justificatif, un trajet kilométrique ou une indemnité journalière pour lancer le contrôle automatique.',
                  'أودع وثيقة إثبات أو مساراً كيلومترياً أو بدل مهمة يومي لتشغيل الرقابة التلقائية.',
                  'Upload a receipt, mileage trip, or per-diem allowance to trigger automated compliance checks.'
                )}
              </p>
              {canSubmit && (
                <button
                  type="button"
                  onClick={() => setSubView('new')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {tr(lang, 'Créer une note de frais', 'إنشاء طلب مصاريف', 'Create Expense Claim')}
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={`w-full text-xs ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-4 py-3">
                      {tr(lang, 'Date & Salarié', 'التاريخ والموظف', 'Date & Employee')}
                    </th>
                    <th className="px-4 py-3">
                      {tr(lang, 'Objet & Catégorie SCF', 'الموضوع والفئة المحاسبية SCF', 'Subject & SCF Category')}
                    </th>
                    <th className="px-4 py-3 text-right">
                      {tr(lang, 'TTC (DZD)', 'المبلغ المتضمن للرسوم (DZD)', 'Gross Total (DZD)')}
                    </th>
                    <th className="px-4 py-3">
                      {tr(lang, 'Contrôle Politique', 'مراقبة السياسة', 'Policy Check')}
                    </th>
                    <th className="px-4 py-3">
                      {tr(lang, 'Statut', 'الحالة', 'Status')}
                    </th>
                    <th className="px-4 py-3 text-right">
                      {tr(lang, 'Actions', 'الإجراءات', 'Actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredClaims.map((claim) => {
                    const catMeta = EXPENSE_CATEGORY_META[claim.category];
                    return (
                      <React.Fragment key={claim.id}>
                        <tr className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="font-semibold text-slate-900">{claim.employeeName}</div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {claim.date} {claim.department ? `· ${claim.department}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-900">{claim.title}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {catMeta.scfAccountCode} · {getExpenseCategoryLabel(claim.category, lang)}
                              {claim.expenseMode === 'mileage' && claim.distanceKm
                                ? ` · ${claim.distanceKm} km × ${claim.mileageRateDzd} DZD`
                                : claim.expenseMode === 'per_diem' && claim.daysCount
                                ? ` · ${claim.daysCount} ${tr(lang, 'j', 'يوم', 'd')} × ${claim.perDiemRateDzd} DZD`
                                : claim.merchant
                                ? ` · ${claim.merchant}`
                                : ''}
                            </div>
                            {claim.documentFileName && (
                              <div className="text-[11px] text-indigo-600 mt-0.5 inline-flex items-center gap-1">
                                <FileCheck2 className="w-3 h-3" />
                                {claim.documentFileName}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="font-mono tabular-nums font-bold text-slate-900">
                              {claim.amountTtc.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </div>
                            {claim.tvaAmount > 0 && (
                              <div className="text-[10px] font-mono text-slate-500">
                                TVA {claim.tvaAmount.toLocaleString()}{' '}
                                {claim.tvaRecoverable
                                  ? tr(lang, '(Réc.)', '(قابل للاسترجاع)', '(Recov.)')
                                  : tr(lang, '(Non réc.)', '(غير قابل للاسترجاع)', '(Non-rec.)')}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 max-w-xs">
                            {claim.policyCheck.compliant ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                {tr(lang, 'Conforme', 'مطابق', 'Compliant')}
                              </span>
                            ) : (
                              <div className="space-y-0.5">
                                {claim.policyCheck.violations.slice(0, 2).map((v, i) => (
                                  <div
                                    key={i}
                                    className={`flex items-start gap-1 text-[11px] ${
                                      v.severity === 'blocking' ? 'text-rose-700' : 'text-amber-700'
                                    }`}
                                  >
                                    <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                                    <span>{v.message}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                            {claim.rejectionReason && (
                              <div className="text-[11px] text-rose-700 mt-1">
                                {tr(lang, 'Motif rejet :', 'سبب الرفض:', 'Rejection reason:')} {claim.rejectionReason}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={`font-semibold ${statusTextClass(claim.status)}`}>
                              {getExpenseStatusLabel(claim.status, lang)}
                            </span>
                            {claim.reimbursementRef && (
                              <div className="text-[10px] font-mono text-slate-500">
                                {claim.reimbursementRef}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {claim.status === 'draft' && canSubmit && (
                                <button
                                  type="button"
                                  onClick={() => handleTransition(claim, 'submitted')}
                                  className="px-2.5 py-1 text-[11px] font-semibold bg-indigo-600 text-white rounded hover:bg-indigo-700"
                                >
                                  {tr(lang, 'Soumettre', 'تقديم', 'Submit')}
                                </button>
                              )}

                              {(claim.status === 'submitted' || claim.status === 'policy_flagged') &&
                                canApprove && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleTransition(claim, 'approved')}
                                      className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 text-white rounded hover:bg-emerald-700"
                                    >
                                      {tr(lang, 'Approuver', 'اعتماد', 'Approve')}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRejectingClaimId(claim.id);
                                        setRejectionReason('');
                                      }}
                                      className="px-2.5 py-1 text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 rounded hover:bg-rose-100"
                                    >
                                      {tr(lang, 'Rejeter', 'رفض', 'Reject')}
                                    </button>
                                  </>
                                )}

                              {claim.status === 'approved' && canApprove && (
                                <button
                                  type="button"
                                  onClick={() => handleTransition(claim, 'reimbursed')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-slate-900 text-white rounded hover:bg-black"
                                >
                                  <Banknote className="w-3 h-3" />
                                  {tr(lang, 'Rembourser', 'تعويض', 'Reimburse')}
                                </button>
                              )}

                              {(claim.status === 'approved' || claim.status === 'reimbursed') &&
                                !claim.postedEntryId &&
                                canPost && (
                                  <button
                                    type="button"
                                    onClick={() => handlePostScf(claim)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded hover:bg-indigo-100"
                                  >
                                    <BookCheck className="w-3 h-3" />
                                    {tr(lang, 'Comptabiliser SCF', 'ترحيل SCF', 'Post SCF')}
                                  </button>
                                )}

                              <button
                                type="button"
                                onClick={() =>
                                  onOpenComments({
                                    targetType: 'expense',
                                    targetId: claim.id,
                                    targetLabel: `${claim.employeeName} · ${claim.title}`,
                                  })
                                }
                                title={tr(
                                  lang,
                                  'Commentaires sur la note de frais',
                                  'تعليقات حول طلب المصاريف',
                                  'Comments on expense claim'
                                )}
                                className="p-1.5 text-slate-400 hover:text-indigo-600 rounded hover:bg-slate-100"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>

                        {rejectingClaimId === claim.id && (
                          <tr className="bg-rose-50/60">
                            <td colSpan={6} className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-3">
                                <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                                <input
                                  type="text"
                                  value={rejectionReason}
                                  onChange={(e) => setRejectionReason(e.target.value)}
                                  placeholder={tr(
                                    lang,
                                    'Motif obligatoire du rejet (ex: justificatif illisible ou hors mission)...',
                                    'سبب الرفض الإلزامي (مثال: وثيقة غير مقروءة أو خارج المهمة)...',
                                    'Mandatory rejection reason (e.g., illegible receipt or out-of-policy)...'
                                  )}
                                  className="flex-1 min-w-[240px] bg-white border border-rose-200 rounded-lg px-3 py-1.5 text-xs outline-none focus:border-rose-500"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleTransition(claim, 'rejected', { rejectionReason })
                                  }
                                  className="px-3 py-1.5 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-700"
                                >
                                  {tr(lang, 'Confirmer le rejet', 'تأكيد الرفض', 'Confirm Rejection')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRejectingClaimId(null)}
                                  className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900"
                                >
                                  {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUBVIEW: NEW EXPENSE CLAIM */}
      {subView === 'new' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {tr(lang, "Saisie d'une note de frais", 'إدخال طلب مصاريف جديد', 'New Expense Claim')}
                </h2>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    "Sélectionnez le mode de calcul puis vérifiez l'audit de conformité en temps réel.",
                    'اختر نمط الحساب ثم راجع تدقيق المطابقة الفوري.',
                    'Select calculation mode and inspect real-time compliance checks.'
                  )}
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'receipt', label: tr(lang, 'Facture / Reçu', 'فاتورة / وصل', 'Receipt / Invoice'), icon: Receipt },
                    { id: 'mileage', label: tr(lang, 'Indemnités Km', 'تعويض الكيلومتراج', 'Mileage'), icon: Car },
                    { id: 'per_diem', label: tr(lang, 'Per-diem / Repas', 'بدل يومي / وجبات', 'Per-Diem / Meals'), icon: Utensils },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setExpenseMode(m.id);
                        if (m.id === 'mileage') setCategory('transport_mileage');
                        if (m.id === 'per_diem') setCategory('meals_entertainment');
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
                        expenseMode === m.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional Receipt Upload & AI OCR Prefill */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-slate-900">
                  {tr(
                    lang,
                    'Pièce justificative & Extraction OCR (Coffre SHA-256)',
                    'وثيقة الإثبات والاستخراج الذكي OCR (خزنة SHA-256)',
                    'Supporting Receipt & OCR Extraction (SHA-256 Vault)'
                  )}
                </p>
                <p className="text-[11px] text-slate-500">
                  {attachedDocName
                    ? `${tr(lang, 'Pièce attachée :', 'الوثيقة المرفقة:', 'Attached document:')} ${attachedDocName}`
                    : tr(
                        lang,
                        `Obligatoire au-dessus de ${policy.receiptRequiredAboveDzd.toLocaleString()} DZD pour les dépenses sur reçu.`,
                        `إلزامي للمصاريف التي تتجاوز ${policy.receiptRequiredAboveDzd.toLocaleString()} دج بموجب وصل.`,
                        `Required above ${policy.receiptRequiredAboveDzd.toLocaleString()} DZD for receipt-based expenses.`
                      )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {documents.length > 0 && (
                  <select
                    value={attachedDocId}
                    onChange={(e) => {
                      const doc = documents.find((d) => d.id === e.target.value);
                      setAttachedDocId(doc?.id || '');
                      setAttachedDocName(doc?.fileName || '');
                    }}
                    className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-indigo-600 max-w-[180px]"
                  >
                    <option value="">
                      {tr(lang, 'Lier pièce existante...', 'ربط وثيقة موجودة...', 'Link existing file...')}
                    </option>
                    {documents.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.fileName}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  disabled={isUploadingReceipt || isAnalyzingReceipt}
                  onClick={() => receiptInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
                >
                  {isUploadingReceipt || isAnalyzingReceipt ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  {tr(lang, 'Importer & Lire Reçu', 'استيراد وقراءة الوصل', 'Import & Read Receipt')}
                </button>
                <input
                  ref={receiptInputRef}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadReceipt(f, true);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Salarié / Bénéficiaire', 'الموظف / المستفيد', 'Employee / Claimant')}
                </label>
                <input
                  type="text"
                  value={employeeName}
                  onChange={(e) => setEmployeeName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Service / Département', 'المصلحة / القسم', 'Department')}
                </label>
                <input
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Objet / Motif de la dépense', 'موضوع / سبب النفقة', 'Expense Purpose / Title')}
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={tr(
                    lang,
                    'ex: Déplacement mission client Oran · Réunion commerciale',
                    'مثال: تنقل في مهمة لدى زبون وهران · اجتماع تجاري',
                    'e.g. Client trip to Oran · Sales meeting'
                  )}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Date de la dépense', 'تاريخ النفقة', 'Expense Date')}
                </label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Catégorie SCF', 'الفئة المحاسبية SCF', 'SCF Category')}
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium outline-none focus:border-indigo-600"
                >
                  {(Object.keys(EXPENSE_CATEGORY_META) as ExpenseCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {EXPENSE_CATEGORY_META[cat].scfAccountCode} — {getExpenseCategoryLabel(cat, lang)}
                    </option>
                  ))}
                </select>
              </div>

              {expenseMode === 'mileage' && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {tr(
                      lang,
                      `Distance parcourue (km · Barème ${policy.mileageRateDzdPerKm} DZD/km)`,
                      `المسافة المقطوعة (كم · السلم ${policy.mileageRateDzdPerKm} دج/كم)`,
                      `Distance traveled (km · Rate ${policy.mileageRateDzdPerKm} DZD/km)`
                    )}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={distanceKm}
                    onChange={(e) => setDistanceKm(Number(e.target.value) || 0)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                  />
                </div>
              )}

              {(expenseMode === 'per_diem' || category === 'lodging') && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {tr(lang, 'Nombre de jours / nuitées', 'عدد الأيام / الليالي', 'Number of Days / Nights')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={daysCount}
                    onChange={(e) => setDaysCount(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                  />
                </div>
              )}

              {expenseMode === 'receipt' && (
                <>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">
                      {tr(lang, 'Montant HT (DZD)', 'المبلغ خارج الرسم HT (DZD)', 'Net Amount Excl. VAT (DZD)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={amountHt}
                      onChange={(e) => setAmountHt(Number(e.target.value) || 0)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">
                      {tr(lang, 'TVA sur facture (DZD)', 'الرسم على القيمة المضافة TVA (DZD)', 'Invoice VAT (DZD)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={tvaAmount}
                      onChange={(e) => setTvaAmount(Number(e.target.value) || 0)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                    />
                  </div>
                </>
              )}

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Moyen de paiement', 'وسيلة الدفع', 'Payment Method')}
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) =>
                    setPaymentMethod(e.target.value as 'cash' | 'personal_card' | 'company_card')
                  }
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium outline-none focus:border-indigo-600"
                >
                  <option value="personal_card">
                    {tr(lang, 'Avance personnelle / Carte salarié (421)', 'تسبيق شخصي / بطاقة الموظف (421)', 'Personal Advance / Employee Card (421)')}
                  </option>
                  <option value="cash">
                    {tr(lang, 'Espèces salarié (421)', 'نقداً من طرف الموظف (421)', 'Employee Cash (421)')}
                  </option>
                  <option value="company_card">
                    {tr(lang, 'Carte / Compte entreprise (512)', 'بطاقة / حساب المؤسسة (512)', 'Company Card / Bank Account (512)')}
                  </option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Commerçant / Hôtel / Station', 'التاجر / الفندق / المحطة', 'Merchant / Hotel / Station')}
                </label>
                <input
                  type="text"
                  value={merchant}
                  onChange={(e) => setMerchant(e.target.value)}
                  placeholder={tr(lang, 'Optionnel', 'اختياري', 'Optional')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                />
              </div>

              {expenseMode === 'receipt' && (
                <div className="sm:col-span-2 flex items-center gap-2 pt-1">
                  <input
                    id="exp-tva-rec"
                    type="checkbox"
                    checked={tvaRecoverable}
                    onChange={(e) => setTvaRecoverable(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                  />
                  <label htmlFor="exp-tva-rec" className="text-xs font-medium text-slate-700">
                    {tr(
                      lang,
                      'TVA déductible sur facture conforme (compte 4456 — sinon TTC imputé en charge)',
                      'رسم على القيمة المضافة قابل للاسترجاع على فاتورة مطابقة (حساب 4456 — وإلا يُسجل المبلغ الإجمالي TTC كعبء)',
                      'Deductible VAT on compliant invoice (Account 4456 — otherwise Gross TTC is expensed)'
                    )}
                  </label>
                </div>
              )}

              <div className="sm:col-span-2 space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Commentaire interne', 'ملاحظة داخلية', 'Internal Notes')}
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => handleCreateClaim(false)}
                disabled={!canSubmit}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50"
              >
                {tr(lang, 'Enregistrer brouillon', 'حفظ كمسودة', 'Save Draft')}
              </button>
              <button
                type="button"
                onClick={() => handleCreateClaim(true)}
                disabled={!canSubmit || livePolicyCheck.hasBlocking}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                {tr(lang, 'Soumettre pour validation', 'تقديم للمصادقة', 'Submit for Approval')}
              </button>
            </div>
          </div>

          {/* Live Policy Preview Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit">
            <div>
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Montant total calculé', 'المبلغ الإجمالي المحسوب', 'Computed Total Amount')}
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {computedAmounts.amountTtc.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
              </p>
              <p className="text-xs text-slate-500 font-mono mt-0.5">
                HT {computedAmounts.amountHt.toLocaleString()} · TVA {computedAmounts.tvaAmount.toLocaleString()}
              </p>
            </div>

            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-900">
                {tr(lang, 'Contrôle Automatique de Politique', 'الرقابة التلقائية على السياسة', 'Automated Policy Check')}
              </h3>
              {livePolicyCheck.compliant ? (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {tr(
                      lang,
                      'Toutes les règles de politique interne et DGI/CTCA sont respectées.',
                      'جميع قواعد السياسة الداخلية وقواعد المديرية العامة للضرائب محترمة.',
                      'All internal policy and Algerian tax rules are satisfied.'
                    )}
                  </span>
                </div>
              ) : (
                <div className="space-y-2">
                  {livePolicyCheck.violations.map((v, i) => (
                    <div
                      key={i}
                      className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                        v.severity === 'blocking'
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : 'bg-amber-50 border-amber-200 text-amber-800'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{v.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-slate-100 text-[11px] text-slate-500 space-y-1">
              <p className="font-semibold text-slate-700">
                {tr(lang, 'Prévisualisation écriture SCF :', 'معاينة قيد النظام المحاسبي SCF:', 'SCF Journal Entry Preview:')}
              </p>
              <p className="font-mono">
                {tr(lang, 'Débit', 'مدين', 'Debit')} {EXPENSE_CATEGORY_META[category].scfAccountCode} :{' '}
                {(tvaRecoverable ? computedAmounts.amountHt : computedAmounts.amountTtc).toLocaleString()} DZD
              </p>
              {tvaRecoverable && computedAmounts.tvaAmount > 0 && (
                <p className="font-mono">
                  {tr(lang, 'Débit', 'مدين', 'Debit')} 4456 : {computedAmounts.tvaAmount.toLocaleString()} DZD
                </p>
              )}
              <p className="font-mono">
                {tr(lang, 'Crédit', 'دائن', 'Credit')} {paymentMethod === 'company_card' ? '512' : '421'} :{' '}
                {computedAmounts.amountTtc.toLocaleString()} DZD
              </p>
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW: POLICY CONFIGURATION */}
      {subView === 'policy' && (
        <div className="max-w-4xl bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="border-b border-slate-100 pb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {tr(
                  lang,
                  'Paramètres de Politique & Barèmes de Remboursement',
                  'إعدادات السياسة وسلالم التعويض',
                  'Policy Settings & Reimbursement Rates'
                )}
              </h2>
              <p className="text-xs text-slate-500">
                {tr(
                  lang,
                  'Règles appliquées automatiquement lors de la saisie et de la soumission des notes de frais.',
                  'قواعد تُطبق تلقائياً عند إدخال وتقديم طلبات تعويض المصاريف.',
                  'Rules automatically enforced when creating and submitting expense claims.'
                )}
              </p>
            </div>
            {!canEditPolicy && (
              <span className="text-xs font-medium text-amber-700">
                {tr(
                  lang,
                  'Lecture seule (réservé Réviseur / Comptable / Admin)',
                  'للقراءة فقط (مخصص للمراجع / المحاسب / المدير)',
                  'Read-only (Reviewer / Accountant / Admin only)'
                )}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              { label: tr(lang, 'Barème kilométrique (DZD/km)', 'سلم التعويض الكيلومتري (دج/كم)', 'Mileage Rate (DZD/km)'), key: 'mileageRateDzdPerKm' },
              { label: tr(lang, 'Per-diem repas / jour (DZD)', 'البدل اليومي للإطعام (دج)', 'Daily Meal Per-Diem (DZD)'), key: 'dailyPerDiemMealDzd' },
              { label: tr(lang, 'Plafond hébergement / nuit (DZD)', 'سقف الإيواء / الليلة (دج)', 'Nightly Lodging Cap (DZD)'), key: 'dailyLodgingCapDzd' },
              { label: tr(lang, 'Plafond frais réception (DZD)', 'سقف مصاريف الاستقبال (دج)', 'Entertainment Ceiling (DZD)'), key: 'entertainmentMaxDzd' },
              { label: tr(lang, 'Plafond paiement espèces (DZD)', 'سقف الدفع نقداً (دج)', 'Cash Payment Ceiling (DZD)'), key: 'cashPaymentCeilingDzd' },
              { label: tr(lang, 'Justificatif requis au-dessus de (DZD)', 'إلزامية الوصل فوق مبلغ (دج)', 'Receipt Required Above (DZD)'), key: 'receiptRequiredAboveDzd' },
            ].map((item) => (
              <div key={item.key} className="space-y-1">
                <label className="text-xs font-medium text-slate-600 block">{item.label}</label>
                <input
                  type="number"
                  min={0}
                  disabled={!canEditPolicy}
                  value={(policyDraft as any)[item.key]}
                  onChange={(e) =>
                    setPolicyDraft((prev) => ({
                      ...prev,
                      [item.key]: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600 disabled:opacity-60"
                />
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              id="policy-weekend"
              type="checkbox"
              disabled={!canEditPolicy}
              checked={policyDraft.allowWeekendClaims}
              onChange={(e) =>
                setPolicyDraft((prev) => ({ ...prev, allowWeekendClaims: e.target.checked }))
              }
              className="w-4 h-4 rounded border-slate-300 text-indigo-600"
            />
            <label htmlFor="policy-weekend" className="text-xs font-medium text-slate-700">
              {tr(
                lang,
                'Autoriser les dépenses datées du week-end algérien (Vendredi / Samedi) sans alerte',
                'السماح بالمصاريف المؤرخة في عطلة نهاية الأسبوع الجزائرية (الجمعة / السبت) دون تنبيه',
                'Allow expenses dated on Algerian weekends (Friday / Saturday) without policy flag'
              )}
            </label>
          </div>

          {canEditPolicy && (
            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  onUpdatePolicy(policyDraft);
                  onNotify(
                    'success',
                    tr(
                      lang,
                      'Politique de notes de frais mise à jour.',
                      'تم تحديث سياسة مصاريف المهام بنجاح.',
                      'Expense policy updated.'
                    )
                  );
                }}
                className="px-5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
              >
                {tr(lang, 'Enregistrer la politique', 'حفظ السياسة', 'Save Policy')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
