import React, { useMemo, useState } from 'react';
import {
  ApplicableObligationEvaluation,
  CompanyProfile,
  Contact,
  DeclarationAdjustmentLine,
  DeclarationDefinition,
  DeclarationSubmenuCategory,
  DeclarationWorkflowStatus,
  JournalEntry,
  Language,
  LiasseData,
  MonthlyPayrollRecord,
  RegulatoryRuleVersion,
  TaxDeclarationInstance,
  User,
} from '../types';
import {
  ALL_WORKFLOW_STATUSES,
  computeTaxDeclarationInstance,
  exportDeclarationToExcel,
  transitionDeclarationStatus,
} from '../utils/taxDeclarationsEngine';
import {
  getLegalFormLabel,
  getTaxRegimeLabel,
  getWorkflowStatusLabel,
  tr,
} from '../utils/i18n';
import {
  AlertCircle,
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Download,
  Plus,
  Printer,
  Trash2,
} from 'lucide-react';

interface Props {
  entity: CompanyProfile;
  evaluations: ApplicableObligationEvaluation[];
  definitions: DeclarationDefinition[];
  rules: RegulatoryRuleVersion[];
  entries: JournalEntry[];
  contacts: Contact[];
  payrollRecords: MonthlyPayrollRecord[];
  liasseData: LiasseData | null;
  declarations: TaxDeclarationInstance[];
  user: User;
  preselectedCode?: string | null;
  onSaveDeclaration: (decl: TaxDeclarationInstance) => void;
  onOpenPrintPreview: (decl: TaxDeclarationInstance) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  lang?: Language;
}

const TAX_SUBMENUS: Array<{ id: DeclarationSubmenuCategory; fr: string; ar: string; en: string }> = [
  { id: 'periodic', fr: 'Déclarations périodiques', ar: 'التصريحات الدورية', en: 'Periodic Returns' },
  { id: 'annual', fr: 'Déclarations annuelles', ar: 'التصريحات السنوية', en: 'Annual Returns' },
  { id: 'ifu', fr: 'Régime IFU', ar: 'نظام الضريبة الجزافية (IFU)', en: 'IFU Flat Tax Regime' },
  { id: 'irg', fr: 'IRG', ar: 'الضريبة على الدخل الإجمالي (IRG)', en: 'Personal Income Tax (IRG)' },
  { id: 'ibs', fr: 'IBS', ar: 'الضريبة على أرباح الشركات (IBS)', en: 'Corporate Income Tax (IBS)' },
  { id: 'tva', fr: 'TVA', ar: 'الرسم على القيمة المضافة (TVA)', en: 'Value Added Tax (TVA)' },
  { id: 'clients_suppliers', fr: 'Clients & Fournisseurs', ar: 'الزبائن والموردون', en: 'Clients & Suppliers' },
  { id: 'special', fr: 'Autres déclarations', ar: 'تصريحات أخرى', en: 'Other Declarations' },
];

const FREQUENCY_LABEL = (freq: string, lang: Language): string => {
  switch (freq) {
    case 'mensuelle':
      return tr(lang, 'Mensuelle', 'شهرية', 'Monthly');
    case 'trimestrielle':
      return tr(lang, 'Trimestrielle', 'فصلية', 'Quarterly');
    case 'annuelle':
      return tr(lang, 'Annuelle', 'سنوية', 'Annual');
    case 'ponctuelle':
      return tr(lang, 'Ponctuelle', 'ظرفية / عند الاستحقاق', 'Ad-hoc');
    default:
      return freq;
  }
};

export const TaxDeclarationsPanel: React.FC<Props> = ({
  entity,
  evaluations,
  definitions,
  rules,
  entries,
  contacts,
  payrollRecords,
  liasseData,
  declarations,
  user,
  preselectedCode,
  onSaveDeclaration,
  onOpenPrintPreview,
  onNotify,
  lang = 'fr' as Language,
}) => {
  const [submenu, setSubmenu] = useState<DeclarationSubmenuCategory>('periodic');
  const [showNonApplicable, setShowNonApplicable] = useState(false);
  const [selectedCode, setSelectedCode] = useState<string>(preselectedCode || 'GN°50');

  const [selectedMonth, setSelectedMonth] = useState<string>('01');
  const [selectedQuarter, setSelectedQuarter] = useState<string>('T1');
  const [filedDateInput, setFiledDateInput] = useState<string>('');
  const [receiptRefInput, setReceiptRefInput] = useState<string>('');
  const [transitionNote, setTransitionNote] = useState<string>('');

  // Extra-accounting adjustment form
  const [adjType, setAdjType] = useState<'reintegration' | 'deduction' | 'credit'>('reintegration');
  const [adjLabel, setAdjLabel] = useState('');
  const adjLegalRef = 'CIDTA Art. 141';
  const [adjAmount, setAdjAmount] = useState('');

  React.useEffect(() => {
    if (!preselectedCode) return;
    setSelectedCode(preselectedCode);
    const def = definitions.find((d) => d.code === preselectedCode);
    if (def && TAX_SUBMENUS.some((s) => s.id === def.category)) {
      setSubmenu(def.category);
    }
  }, [preselectedCode, definitions]);

  const fiscalEvaluations = useMemo(
    () =>
      evaluations.filter(
        (ev) =>
          ev.definition.category !== 'salary_annual' &&
          ev.definition.category !== 'cnrc'
      ),
    [evaluations]
  );

  const submenuEvaluations = useMemo(() => {
    return fiscalEvaluations.filter((ev) => {
      const inMenu =
        ev.definition.category === submenu ||
        (ev.definition.secondaryCategories || []).includes(submenu);
      if (!inMenu) return false;
      if (!showNonApplicable && ev.state === 'non_applicable') return false;
      return true;
    });
  }, [fiscalEvaluations, submenu, showNonApplicable]);

  // Ensure selectedCode points to a valid tax declaration
  const activeDef = useMemo(() => {
    const exact = definitions.find((d) => d.code === selectedCode);
    if (exact && exact.category !== 'salary_annual' && exact.category !== 'cnrc') return exact;
    return submenuEvaluations[0]?.definition || definitions.find((d) => d.code === 'GN°50') || definitions[0];
  }, [selectedCode, definitions, submenuEvaluations]);

  const activeEval = useMemo(
    () => evaluations.find((e) => e.declarationCode === activeDef.code),
    [evaluations, activeDef.code]
  );

  const periodKey = useMemo(() => {
    if (activeDef.frequency === 'mensuelle') return `${entity.fiscalYear}-${selectedMonth}`;
    if (activeDef.frequency === 'trimestrielle') return `${entity.fiscalYear}-${selectedQuarter}`;
    if (activeDef.frequency === 'ponctuelle') return `${entity.fiscalYear}-P1`;
    return entity.fiscalYear;
  }, [activeDef.frequency, entity.fiscalYear, selectedMonth, selectedQuarter]);

  const storedInstance = useMemo(
    () =>
      declarations.find(
        (d) =>
          d.entityId === entity.id &&
          d.declarationCode === activeDef.code &&
          d.periodKey === periodKey
      ) || null,
    [declarations, entity.id, activeDef.code, periodKey]
  );

  const previewInstance = useMemo(
    () =>
      computeTaxDeclarationInstance({
        entity,
        declarationCode: activeDef.code,
        fiscalYear: entity.fiscalYear,
        periodType: activeDef.frequency,
        periodKey,
        entries,
        contacts,
        payrollRecords,
        liasseData,
        definitions,
        rules,
        existing: storedInstance,
        actor: user.username,
      }),
    [
      entity,
      activeDef.code,
      activeDef.frequency,
      periodKey,
      entries,
      contacts,
      payrollRecords,
      liasseData,
      definitions,
      rules,
      storedInstance,
      user.username,
    ]
  );

  React.useEffect(() => {
    setFiledDateInput(previewInstance.filedAt || '');
    setReceiptRefInput(previewInstance.receiptReference || '');
  }, [previewInstance.id, previewInstance.filedAt, previewInstance.receiptReference]);

  const handleComputeAndSave = () => {
    onSaveDeclaration(previewInstance);
    onNotify(
      'success',
      tr(
        lang,
        `Déclaration ${previewInstance.declarationCode} (${previewInstance.periodLabel}) calculée et sauvegardée.`,
        `تم حساب وحفظ التصريح ${previewInstance.declarationCode} (${previewInstance.periodLabel}).`,
        `Return ${previewInstance.declarationCode} (${previewInstance.periodLabel}) calculated and saved.`
      )
    );
  };

  const handleFieldOverrideChange = (fieldCode: string, rawVal: string) => {
    const val = rawVal.trim() === '' ? null : Number(rawVal);
    const updatedFields = previewInstance.fields.map((f) =>
      f.fieldCode === fieldCode ? { ...f, manualOverride: val } : f
    );
    const patchedExisting: TaxDeclarationInstance = {
      ...previewInstance,
      fields: updatedFields,
    };
    const recomputed = computeTaxDeclarationInstance({
      entity,
      declarationCode: activeDef.code,
      fiscalYear: entity.fiscalYear,
      periodType: activeDef.frequency,
      periodKey,
      entries,
      contacts,
      payrollRecords,
      liasseData,
      definitions,
      rules,
      existing: patchedExisting,
      actor: user.username,
    });
    onSaveDeclaration(recomputed);
  };

  const handleAddAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(adjAmount);
    if (!adjLabel.trim() || !Number.isFinite(num) || num <= 0) {
      onNotify(
        'error',
        tr(
          lang,
          'Veuillez saisir un libellé et un montant positif valide.',
          'يرجى إدخال البيان ومبلغ موجب صحيح.',
          'Please enter a valid description and positive amount.'
        )
      );
      return;
    }
    const newLine: DeclarationAdjustmentLine = {
      id: `adj_${Date.now()}`,
      type: adjType,
      label: adjLabel.trim(),
      legalReference: adjLegalRef.trim() || 'CIDTA',
      amount: num,
      source: 'manual',
    };
    const patchedExisting: TaxDeclarationInstance = {
      ...previewInstance,
      adjustments: [...previewInstance.adjustments, newLine],
    };
    const recomputed = computeTaxDeclarationInstance({
      entity,
      declarationCode: activeDef.code,
      fiscalYear: entity.fiscalYear,
      periodType: activeDef.frequency,
      periodKey,
      entries,
      contacts,
      payrollRecords,
      liasseData,
      definitions,
      rules,
      existing: patchedExisting,
      actor: user.username,
    });
    onSaveDeclaration(recomputed);
    setAdjLabel('');
    setAdjAmount('');
    onNotify(
      'success',
      tr(
        lang,
        'Retraitement extra-comptable ajouté sans modifier les écritures validées.',
        'تمت إضافة التسوية الجبائية خارج المحاسبة دون تعديل القيود المصادق عليها.',
        'Extra-accounting tax adjustment added without modifying posted entries.'
      )
    );
  };

  const handleRemoveAdjustment = (adjId: string) => {
    const patchedExisting: TaxDeclarationInstance = {
      ...previewInstance,
      adjustments: previewInstance.adjustments.filter((a) => a.id !== adjId),
    };
    const recomputed = computeTaxDeclarationInstance({
      entity,
      declarationCode: activeDef.code,
      fiscalYear: entity.fiscalYear,
      periodType: activeDef.frequency,
      periodKey,
      entries,
      contacts,
      payrollRecords,
      liasseData,
      definitions,
      rules,
      existing: patchedExisting,
      actor: user.username,
    });
    onSaveDeclaration(recomputed);
  };

  const handleWorkflowTransition = (nextStatus: DeclarationWorkflowStatus) => {
    const res = transitionDeclarationStatus(previewInstance, nextStatus, user.username, {
      note: transitionNote.trim() || undefined,
      filedAt: filedDateInput || undefined,
      receiptReference: receiptRefInput || undefined,
    });
    if (res.ok === false && 'error' in res) {
      onNotify('error', res.error);
      return;
    }
    if ('updated' in res) {
      onSaveDeclaration(res.updated);
      setTransitionNote('');
      onNotify(
        'success',
        `${tr(lang, 'Statut mis à jour :', 'تم تحديث الحالة:', 'Status updated:')} ${getWorkflowStatusLabel(nextStatus, lang)}`
      );
    }
  };

  const activeSubmenuObj = TAX_SUBMENUS.find((s) => s.id === submenu);
  const activeSubmenuLabel = activeSubmenuObj
    ? tr(lang, activeSubmenuObj.fr, activeSubmenuObj.ar, activeSubmenuObj.en)
    : '';

  return (
    <div className="space-y-5" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Submenu Strip (Part 1.A) */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {TAX_SUBMENUS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubmenu(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                submenu === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {tr(lang, tab.fr, tab.ar, tab.en)}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
          <input
            type="checkbox"
            checked={showNonApplicable}
            onChange={(e) => setShowNonApplicable(e.target.checked)}
            className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600"
          />
          {tr(lang, 'Voir non applicables', 'عرض غير المعنية', 'Show non-applicable')}
        </label>
      </div>

      {/* Main Split: Left Forms List + Right Declaration Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              {tr(lang, 'Formulaires', 'الاستمارات', 'Forms')} · {activeSubmenuLabel}
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {tr(lang, 'Filtrés pour', 'مصفاة لـ', 'Filtered for')} {entity.name} ({getLegalFormLabel(entity.legalForm, lang)} · {getTaxRegimeLabel(entity.taxRegime, lang)})
            </p>
          </div>

          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {submenuEvaluations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                {tr(
                  lang,
                  'Aucune déclaration applicable dans cette sous-catégorie pour le profil actif.',
                  'لا يوجد أي تصريح معني في هذه الفئة الفرعية للملف النشط.',
                  'No applicable tax return in this subcategory for the active entity profile.'
                )}
              </div>
            ) : (
              submenuEvaluations.map((ev) => {
                const isSelected = activeDef.code === ev.declarationCode;
                const defTitle =
                  lang === 'ar' && ev.definition.officialTitleAr
                    ? ev.definition.officialTitleAr
                    : ev.definition.officialTitleFr;
                return (
                  <button
                    key={ev.declarationCode}
                    type="button"
                    onClick={() => setSelectedCode(ev.declarationCode)}
                    className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} p-3.5 transition-colors space-y-1 ${
                      isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-indigo-700">
                        {ev.declarationCode}
                      </span>
                      <span
                        className={`text-[10px] font-semibold uppercase ${
                          ev.state === 'applicable'
                            ? 'text-emerald-700'
                            : ev.state === 'to_verify'
                            ? 'text-amber-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {ev.state === 'applicable'
                          ? tr(lang, 'Applicable', 'معني', 'Applicable')
                          : ev.state === 'to_verify'
                          ? tr(lang, 'À vérifier', 'للتحقق', 'To verify')
                          : tr(lang, 'Non applicable', 'غير معني', 'Not applicable')}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-slate-900 leading-snug">
                      {defTitle}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {FREQUENCY_LABEL(ev.definition.frequency, lang)} · {ev.definition.legalDeadlineRule}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Workspace */}
        <div className="lg:col-span-8 space-y-5">
          {/* Header & Period */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-900 text-white">
                    {activeDef.code}
                  </span>
                  <span className="text-xs font-semibold text-indigo-700">
                    {getWorkflowStatusLabel(previewInstance.status, lang)}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    {tr(lang, 'Règles', 'القواعد', 'Rules')} {previewInstance.ruleVersion}
                  </span>
                </div>
                <h2 className="text-base font-bold text-slate-900">
                  {lang === 'ar' && activeDef.officialTitleAr
                    ? activeDef.officialTitleAr
                    : activeDef.officialTitleFr}
                </h2>
                {lang !== 'ar' && activeDef.officialTitleAr && (
                  <p className="text-xs text-slate-500" dir="rtl">
                    {activeDef.officialTitleAr}
                  </p>
                )}
                {lang === 'ar' && (
                  <p className="text-xs text-slate-500" dir="ltr">
                    {activeDef.officialTitleFr}
                  </p>
                )}
                <p className="text-xs text-slate-500">
                  {activeDef.officialReference} · {tr(lang, 'Échéance :', 'الأجل القانوني:', 'Due date:')}{' '}
                  <span className="font-mono font-semibold text-slate-800">{previewInstance.dueDate}</span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeDef.frequency === 'mensuelle' && (
                  <select
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-semibold"
                  >
                    {Array.from({ length: 12 }, (_, idx) => {
                      const m = String(idx + 1).padStart(2, '0');
                      return (
                        <option key={m} value={m}>
                          {tr(lang, 'Mois', 'الشهر', 'Month')} {m}/{entity.fiscalYear}
                        </option>
                      );
                    })}
                  </select>
                )}
                {activeDef.frequency === 'trimestrielle' && (
                  <select
                    value={selectedQuarter}
                    onChange={(e) => setSelectedQuarter(e.target.value)}
                    className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-semibold"
                  >
                    {['T1', 'T2', 'T3', 'T4'].map((q) => (
                      <option key={q} value={q}>
                        {q} {entity.fiscalYear}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={handleComputeAndSave}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold whitespace-nowrap"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  {tr(lang, 'Calculer / Sauvegarder', 'حساب / حفظ', 'Calculate / Save')}
                </button>
                <button
                  type="button"
                  onClick={() => exportDeclarationToExcel(previewInstance, entity)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 rounded-lg text-xs font-semibold whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => onOpenPrintPreview(previewInstance)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-900 hover:bg-black text-white rounded-lg text-xs font-semibold whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {tr(lang, 'PDF / Imprimer', 'PDF / طباعة', 'PDF / Print')}
                </button>
              </div>
            </div>

            {activeEval && activeEval.state === 'to_verify' && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <span className="font-semibold">{getWorkflowStatusLabel(activeEval.statusLabel, lang)} : </span>
                  {activeEval.missingConditions.join(' ')}
                </div>
              </div>
            )}

            {/* Totals Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-[11px] text-slate-500">
                  {tr(lang, 'Base Imposable', 'الوعاء الضريبي الخاضع', 'Taxable Base')}
                </p>
                <p className="text-sm font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                  {previewInstance.totals.baseImposable.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD
                </p>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-[11px] text-slate-500">
                  {tr(lang, 'Impôt / Taxe Brute', 'الضريبة / الرسم الإجمالي', 'Gross Tax Due')}
                </p>
                <p className="text-sm font-bold text-slate-900 font-mono tabular-nums mt-0.5">
                  {previewInstance.totals.taxDue.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD
                </p>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-[11px] text-slate-500">
                  {tr(lang, 'Crédits / Déductions', 'الأرصدة / الحسومات', 'Credits / Deductions')}
                </p>
                <p className="text-sm font-bold text-slate-700 font-mono tabular-nums mt-0.5">
                  {previewInstance.totals.creditsOrAdvances.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD
                </p>
              </div>
              <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg">
                <p className="text-[11px] text-indigo-700 font-semibold">
                  {previewInstance.totals.precompteOrCreditReportable > 0
                    ? tr(lang, 'Précompte / Crédit reportable', 'تسبيق / رصيد مرحّل', 'Carry-forward Tax Credit')
                    : tr(lang, 'Net à Payer DGI', 'الصافي للدفع (الضرائب)', 'Net Payable (DGI)')}
                </p>
                <p className="text-sm font-bold text-indigo-900 font-mono tabular-nums mt-0.5">
                  {(previewInstance.totals.precompteOrCreditReportable > 0
                    ? previewInstance.totals.precompteOrCreditReportable
                    : previewInstance.totals.netPayable
                  ).toLocaleString('fr-FR', { minimumFractionDigits: 2 })}{' '}
                  DZD
                </p>
              </div>
            </div>
          </div>

          {/* Errors & Warnings */}
          {(previewInstance.validationErrors.length > 0 ||
            previewInstance.validationWarnings.length > 0) && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              {previewInstance.validationErrors.map((err, i) => (
                <div
                  key={`err_${i}`}
                  className="flex items-start gap-2 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg p-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                  <span>{err.message}</span>
                </div>
              ))}
              {previewInstance.validationWarnings.map((warn, i) => (
                <div
                  key={`warn_${i}`}
                  className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                  <span>{warn.message}</span>
                </div>
              ))}
            </div>
          )}

          {/* Field Mapping Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                {tr(
                  lang,
                  'Champs Officiels & Mapping Comptable SCF',
                  'الحقول الرسمية والربط المحاسبي (SCF)',
                  'Official Fields & SCF Account Mapping'
                )}
              </h3>
              <span className="text-[11px] text-slate-500">
                {tr(
                  lang,
                  'Les surcharges manuelles préservent l’intégrité des écritures comptables',
                  'التعديلات اليدوية تحافظ على سلامة القيود المحاسبية',
                  'Manual overrides preserve posted accounting entry integrity'
                )}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs border-collapse`}>
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5 w-28">{tr(lang, 'Code', 'الرمز', 'Code')}</th>
                    <th className="px-4 py-2.5">{tr(lang, 'Rubrique & Formule', 'البند والمعادلة', 'Line Item & Formula')}</th>
                    <th className="px-4 py-2.5 w-32">{tr(lang, 'Source SCF', 'مصدر SCF', 'SCF Source')}</th>
                    <th className="px-4 py-2.5 text-right w-32">{tr(lang, 'Calculé', 'المحسوب', 'Computed')}</th>
                    <th className="px-4 py-2.5 text-right w-36">{tr(lang, 'Ajustement manuel', 'تعديل يدوي', 'Manual Override')}</th>
                    <th className="px-4 py-2.5 text-right w-32">{tr(lang, 'Retenu', 'المعتمد', 'Final')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewInstance.fields.map((f) => (
                    <tr key={f.fieldCode} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono font-bold text-slate-700">
                        {f.fieldCode}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{f.labelFr}</div>
                        <div className="text-[11px] text-slate-500">
                          {f.formulaDescription} · {f.legalReference}
                        </div>
                        {f.textValue && (
                          <div className="text-xs font-mono text-indigo-700 mt-1">
                            {f.textValue}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                        {f.sourceRef}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        {f.computedAmount.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {!f.textValue && (
                          <input
                            type="number"
                            value={f.manualOverride ?? ''}
                            placeholder={tr(lang, 'Auto', 'تلقائي', 'Auto')}
                            onChange={(e) => handleFieldOverrideChange(f.fieldCode, e.target.value)}
                            className="w-28 bg-slate-50 border border-slate-200 rounded px-2 py-1 text-right text-xs font-mono"
                          />
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {f.textValue
                          ? tr(lang, 'Texte', 'نص', 'Text')
                          : f.finalAmount.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Detail Rows (GN°9 Suppliers / GN°3 Clients) */}
          {Array.isArray(previewInstance.detailRows) && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  {tr(lang, 'État Détaillé', 'الكشف التفصيلي', 'Detailed Schedule')} ({previewInstance.detailRows.length}{' '}
                  {tr(lang, 'ligne(s)', 'سطر', 'row(s)')})
                </h3>
              </div>
              {previewInstance.detailRows.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">
                  {tr(
                    lang,
                    'Aucune opération tiers détectée sur la période sélectionnée.',
                    'لم يتم رصد أي معاملة مع الغير خلال الفترة المحددة.',
                    'No third-party transactions detected for the selected period.'
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs border-collapse`}>
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-4 py-2.5">{tr(lang, 'Tiers', 'الطرف المتعامل', 'Counterparty')}</th>
                        <th className="px-4 py-2.5">{tr(lang, 'NIF', 'رقم التعريف الجبائي (NIF)', 'Tax ID (NIF)')}</th>
                        <th className="px-4 py-2.5 text-right">{tr(lang, 'Base HT (DZD)', 'المبلغ خارج الرسم (DZD)', 'Net Excl. VAT (DZD)')}</th>
                        <th className="px-4 py-2.5 text-right">{tr(lang, 'TVA (DZD)', 'الرسم على القيمة المضافة (DZD)', 'VAT (DZD)')}</th>
                        <th className="px-4 py-2.5 text-right">{tr(lang, 'TTC (DZD)', 'المبلغ الإجمالي (DZD)', 'Gross Incl. VAT (DZD)')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewInstance.detailRows.map((row, idx) => (
                        <tr key={idx}>
                          <td className="px-4 py-2.5 font-medium text-slate-900">{row.name}</td>
                          <td className="px-4 py-2.5 font-mono text-xs">
                            {row.nif || (
                              <span className="text-rose-600 font-semibold">
                                {tr(lang, 'Manquant', 'مفقود', 'Missing')}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {Number(row.ht ?? row.caHt ?? 0).toLocaleString('fr-FR', {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {Number(row.tva || 0).toLocaleString('fr-FR', {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                            {Number(row.ttc || 0).toLocaleString('fr-FR', {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Extra-Accounting Adjustments (ERA) */}
          {(activeDef.code === 'GN°4' ||
            activeDef.code === 'GN°2' ||
            activeDef.code === 'GN°11' ||
            activeDef.code === 'GN°13' ||
            activeDef.code === 'GN°1') && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  {tr(
                    lang,
                    'Retraitements Fiscaux Extra-Comptables (Sans modification des écritures)',
                    'التسويات الجبائية خارج المحاسبة (دون تعديل القيود)',
                    'Extra-Accounting Tax Adjustments (Non-destructive)'
                  )}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {tr(
                    lang,
                    'Réintégrations automatiques (656 amendes, 695 IBS, espèces > 1M DZD) et retraitements manuels.',
                    'إعادة الإدماج التلقائي (656 غرامات، 695 ضريبة IBS، المدفوعات نقداً > 1 مليون دج) والتعديلات اليدوية.',
                    'Automatic add-backs (656 fines, 695 IBS, cash > 1M DZD) and manual tax adjustments.'
                  )}
                </p>
              </div>

              {previewInstance.adjustments.length > 0 && (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {previewInstance.adjustments.map((adj) => (
                    <div
                      key={adj.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[10px] uppercase font-bold text-indigo-700">
                          {adj.type === 'reintegration'
                            ? tr(lang, 'Réintégration', 'إعادة إدماج', 'Add-back')
                            : adj.type === 'deduction'
                            ? tr(lang, 'Déduction', 'حسم / خصم', 'Deduction')
                            : tr(lang, 'Crédit', 'رصيد', 'Credit')}
                        </span>
                        <span className="font-medium text-slate-900">{adj.label}</span>
                        <span className="text-[11px] text-slate-500">({adj.legalReference})</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono tabular-nums font-bold">
                          {adj.amount.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD
                        </span>
                        {adj.source !== 'auto_rule' && (
                          <button
                            type="button"
                            onClick={() => handleRemoveAdjustment(adj.id)}
                            className="p-1 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form
                onSubmit={handleAddAdjustment}
                className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end pt-2"
              >
                <select
                  value={adjType}
                  onChange={(e) => setAdjType(e.target.value as any)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-medium"
                >
                  <option value="reintegration">{tr(lang, 'Réintégration (+)', 'إعادة إدماج (+)', 'Add-back (+)')}</option>
                  <option value="deduction">{tr(lang, 'Déduction (-)', 'حسم (-)', 'Deduction (-)')}</option>
                  <option value="credit">{tr(lang, 'Crédit / Acompte', 'رصيد / تسبيق', 'Credit / Advance')}</option>
                </select>
                <input
                  type="text"
                  placeholder={tr(lang, 'Libellé du retraitement', 'بيان التسوية الجبائية', 'Adjustment description')}
                  value={adjLabel}
                  onChange={(e) => setAdjLabel(e.target.value)}
                  className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                  required
                />
                <input
                  type="number"
                  placeholder={tr(lang, 'Montant (DZD)', 'المبلغ (دج)', 'Amount (DZD)')}
                  value={adjAmount}
                  onChange={(e) => setAdjAmount(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                  required
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1 px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-semibold hover:bg-black"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {tr(lang, 'Ajouter', 'إضافة', 'Add')}
                </button>
              </form>
            </div>
          )}

          {/* Workflow & Filing Evidence (Part 8) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  {tr(
                    lang,
                    'Workflow de Validation & Preuve de Dépôt DGI',
                    'مسار المصادقة وإثبات الإيداع لدى الضرائب (DGI)',
                    'Validation Workflow & DGI Filing Evidence'
                  )}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {tr(
                    lang,
                    'Le passage au statut « Déposée » exige obligatoirement une date de dépôt et une référence de quittance/récépissé.',
                    'يتطلب الانتقال إلى حالة «مودع» إدخال تاريخ الإيداع ورقم الوصل أو الإشعار بالدفع إلزامياً.',
                    'Transitioning to "Filed" requires a filing date and an official receipt or Jibayatic reference.'
                  )}
                </p>
              </div>
              <span className="text-xs font-semibold text-indigo-700">
                {tr(lang, 'Statut actuel :', 'الحالة الحالية:', 'Current status:')} {getWorkflowStatusLabel(previewInstance.status, lang)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600">
                  {tr(lang, 'Date effective de dépôt', 'التاريخ الفعلي للإيداع', 'Actual Filing Date')}
                </label>
                <input
                  type="date"
                  value={filedDateInput}
                  onChange={(e) => setFiledDateInput(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600">
                  {tr(
                    lang,
                    'N° Récépissé / Quittance / Jibayatic',
                    'رقم وصل الإيداع / جبايتك',
                    'Receipt / Jibayatic Reference'
                  )}
                </label>
                <input
                  type="text"
                  placeholder={tr(lang, 'ex: JIB-2025-004812', 'مثال: JIB-2025-004812', 'e.g. JIB-2025-004812')}
                  value={receiptRefInput}
                  onChange={(e) => setReceiptRefInput(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600">
                  {tr(lang, 'Commentaire piste d’audit', 'ملاحظة سجل التدقيق', 'Audit Trail Comment')}
                </label>
                <input
                  type="text"
                  placeholder={tr(lang, 'Note de validation...', 'ملاحظة المصادقة...', 'Validation note...')}
                  value={transitionNote}
                  onChange={(e) => setTransitionNote(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  'En préparation',
                  'À corriger',
                  'En attente de validation',
                  'Validée',
                  'Prête au dépôt',
                  'Déposée',
                  'Archivée',
                ] as DeclarationWorkflowStatus[]
              ).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => handleWorkflowTransition(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                    previewInstance.status === st
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {getWorkflowStatusLabel(st, lang)}
                </button>
              ))}
              <select
                value={previewInstance.status}
                onChange={(e) =>
                  handleWorkflowTransition(e.target.value as DeclarationWorkflowStatus)
                }
                className={`${lang === 'ar' ? 'mr-auto' : 'ml-auto'} bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs`}
              >
                {ALL_WORKFLOW_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {getWorkflowStatusLabel(s, lang)}
                  </option>
                ))}
              </select>
            </div>

            {previewInstance.statusHistory.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-1">
                <p className="text-[11px] font-semibold text-slate-500">
                  {tr(lang, 'Historique des transitions', 'سجل تغيّر الحالات', 'Status Transition History')}
                </p>
                {previewInstance.statusHistory.slice(-4).map((evt) => (
                  <div key={evt.id} className="text-[11px] text-slate-600 flex items-center gap-2">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                    <span className="font-mono text-slate-400">
                      {new Date(evt.changedAt).toLocaleString()}
                    </span>
                    <span className="font-semibold text-slate-800">
                      {getWorkflowStatusLabel(evt.toStatus, lang)}
                    </span>
                    <span>{tr(lang, 'par', 'بواسطة', 'by')} {evt.changedBy}</span>
                    {evt.note && <span className="text-slate-400">· {evt.note}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
