import React, { useMemo, useRef, useState } from 'react';
import {
  CompanyProfile,
  DeclarationWorkflowStatus,
  EmployeeProfile,
  G29AnnualDeclarationPackage,
  JournalEntry,
  Language,
  MonthlyPayrollRecord,
  RegulatoryRuleVersion,
  TaxDeclarationInstance,
  User,
} from '../types';
import {
  buildG29G30Package,
  computeMonthlyPayrollDerived,
  exportG29G30ToExcel,
  parsePayrollExcelFile,
  transitionG29Status,
} from '../utils/salaryG29Engine';
import { getWorkflowStatusLabel, tr } from '../utils/i18n';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  Plus,
  Printer,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';

interface Props {
  entity: CompanyProfile;
  employees: EmployeeProfile[];
  payrollRecords: MonthlyPayrollRecord[];
  entries: JournalEntry[];
  declarations: TaxDeclarationInstance[];
  g29Packages: G29AnnualDeclarationPackage[];
  rules: RegulatoryRuleVersion[];
  user: User;
  onUpdateEmployees: (next: EmployeeProfile[]) => void;
  onUpdatePayrollRecords: (next: MonthlyPayrollRecord[]) => void;
  onSaveG29Package: (pkg: G29AnnualDeclarationPackage) => void;
  onOpenPrintPreview: (pkg: G29AnnualDeclarationPackage) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  lang?: Language;
}

type SalarySubmenu = 'g29' | 'g30' | 'beneficiaries' | 'summaries' | 'history';

const empCatLabel = (cat: EmployeeProfile['employmentCategory'], lang: Language): string => {
  switch (cat) {
    case 'cadre':
      return tr(lang, 'Cadre', 'إطار', 'Executive / Senior');
    case 'maitrise':
      return tr(lang, 'Maîtrise', 'تحكم وإشراف', 'Supervisor');
    case 'execution':
      return tr(lang, 'Exécution', 'تنفيذ', 'Operations / Staff');
    case 'dirigeant':
      return tr(lang, 'Dirigeant / Gérant', 'مسيّر / مدير', 'Managing Director');
    case 'apprenti':
      return tr(lang, 'Apprenti', 'متمهن', 'Apprentice');
    default:
      return cat;
  }
};

export const SalaryG29Panel: React.FC<Props> = ({
  entity,
  employees,
  payrollRecords,
  entries,
  declarations,
  g29Packages,
  rules,
  user,
  onUpdateEmployees,
  onUpdatePayrollRecords,
  onSaveG29Package,
  onOpenPrintPreview,
  onNotify,
  lang = 'fr' as Language,
}) => {
  const [submenu, setSubmenu] = useState<SalarySubmenu>('g29');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // New employee form state
  const [empMatricule, setEmpMatricule] = useState('');
  const [empLast, setEmpLast] = useState('');
  const [empFirst, setEmpFirst] = useState('');
  const [empNin, setEmpNin] = useState('');
  const [empAddress, setEmpAddress] = useState('Alger');
  const [empJob, setEmpJob] = useState(tr(lang, 'Comptable', 'محاسب', 'Accountant'));
  const [empCat, setEmpCat] = useState<EmployeeProfile['employmentCategory']>('maitrise');
  const [empFamily, setEmpFamily] = useState<EmployeeProfile['familyStatus']>('marie');
  const [empHireDate, setEmpHireDate] = useState(`${entity.fiscalYear}-01-01`);

  // Monthly payroll entry form
  const entityEmployees = useMemo(
    () => employees.filter((e) => e.entityId === entity.id),
    [employees, entity.id]
  );
  const [selectedEmpId, setSelectedEmpId] = useState<string>('');
  const activeEmpId = entityEmployees.some((e) => e.id === selectedEmpId)
    ? selectedEmpId
    : entityEmployees[0]?.id || '';

  const [payMonth, setPayMonth] = useState<number>(1);
  const [payBase, setPayBase] = useState<string>('50000');
  const [payBonuses, setPayBonuses] = useState<string>('5000');
  const [payBenefits, setPayBenefits] = useState<string>('0');
  const [payExempt, setPayExempt] = useState<string>('4000');
  const [payIrg, setPayIrg] = useState<string>('4800');

  // Workflow filing evidence
  const [filedDate, setFiledDate] = useState('');
  const [receiptRef, setReceiptRef] = useState('');

  const storedPkg = useMemo(
    () =>
      g29Packages.find(
        (p) => p.entityId === entity.id && String(p.fiscalYear) === String(entity.fiscalYear)
      ) || null,
    [g29Packages, entity.id, entity.fiscalYear]
  );

  const livePkg = useMemo(
    () =>
      buildG29G30Package({
        entity,
        fiscalYear: entity.fiscalYear,
        employees,
        payrollRecords,
        entries,
        declarations,
        rules,
        existing: storedPkg,
        actor: user.username,
      }),
    [entity, employees, payrollRecords, entries, declarations, rules, storedPkg, user.username]
  );

  React.useEffect(() => {
    setFiledDate(livePkg.filedAt || '');
    setReceiptRef(livePkg.receiptReference || '');
  }, [livePkg.id, livePkg.filedAt, livePkg.receiptReference]);

  const handleAddEmployee = (e: React.FormEvent) => {
    e.preventDefault();
    if (!empLast.trim() || !empFirst.trim()) {
      onNotify(
        'error',
        tr(
          lang,
          'Nom et prénom du bénéficiaire obligatoires.',
          'الاسم واللقب للمستفيد إلزاميان.',
          'Employee first and last name are required.'
        )
      );
      return;
    }
    const newEmp: EmployeeProfile = {
      id: `emp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      entityId: entity.id,
      matricule: empMatricule.trim() || `EMP-${String(entityEmployees.length + 1).padStart(3, '0')}`,
      lastName: empLast.trim().toUpperCase(),
      firstName: empFirst.trim(),
      nin: empNin.replace(/\s+/g, ''),
      address: empAddress.trim(),
      familyStatus: empFamily,
      employmentCategory: empCat,
      jobTitle: empJob.trim(),
      hireDate: empHireDate,
      active: true,
    };
    onUpdateEmployees([...employees, newEmp]);
    setSelectedEmpId(newEmp.id);
    setEmpMatricule('');
    setEmpLast('');
    setEmpFirst('');
    setEmpNin('');
    onNotify(
      'success',
      tr(
        lang,
        `Bénéficiaire ${newEmp.lastName} ${newEmp.firstName} ajouté au G30.`,
        `تمت إضافة المستفيد ${newEmp.lastName} ${newEmp.firstName} إلى كشف G30.`,
        `Beneficiary ${newEmp.lastName} ${newEmp.firstName} added to G30.`
      )
    );
  };

  const handleDeleteEmployee = (empId: string) => {
    onUpdateEmployees(employees.filter((e) => e.id !== empId));
    onUpdatePayrollRecords(payrollRecords.filter((r) => r.employeeId !== empId));
    onNotify(
      'info',
      tr(
        lang,
        'Bénéficiaire et lignes de paie associées supprimés.',
        'تم حذف المستفيد وسجلات الرواتب المرتبطة به.',
        'Beneficiary and associated payroll records deleted.'
      )
    );
  };

  const handleSavePayrollLine = (applyAllMonths: boolean) => {
    if (!activeEmpId) {
      onNotify(
        'error',
        tr(
          lang,
          'Ajoutez ou sélectionnez d’abord un salarié bénéficiaire.',
          'يرجى إضافة أو اختيار موظف مستفيد أولاً.',
          'Please add or select an employee beneficiary first.'
        )
      );
      return;
    }
    const baseSalary = Number(payBase) || 0;
    const taxableBonuses = Number(payBonuses) || 0;
    const benefitsInKind = Number(payBenefits) || 0;
    const exemptAllowances = Number(payExempt) || 0;
    const irgWithheld = Number(payIrg) || 0;
    const derived = computeMonthlyPayrollDerived({
      baseSalary,
      taxableBonuses,
      benefitsInKind,
      exemptAllowances,
      irgWithheld,
    });

    const targetMonths = applyAllMonths
      ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
      : [payMonth];

    const filtered = payrollRecords.filter(
      (r) =>
        !(
          r.entityId === entity.id &&
          r.employeeId === activeEmpId &&
          String(r.fiscalYear) === String(entity.fiscalYear) &&
          targetMonths.includes(r.month)
        )
    );

    const added: MonthlyPayrollRecord[] = targetMonths.map((m) => ({
      id: `pay_${activeEmpId}_${entity.fiscalYear}_${m}`,
      entityId: entity.id,
      employeeId: activeEmpId,
      fiscalYear: entity.fiscalYear,
      month: m,
      baseSalary,
      taxableBonuses,
      benefitsInKind,
      grossSalary: derived.grossSalary,
      cnasEmployee9: derived.cnasEmployee9,
      taxableSalary: derived.taxableSalary,
      exemptAllowances,
      irgWithheld,
      netPaid: derived.netPaid,
    }));

    onUpdatePayrollRecords([...filtered, ...added]);
    onNotify(
      'success',
      applyAllMonths
        ? tr(
            lang,
            `Paie mensuelle appliquée sur les 12 mois de ${entity.fiscalYear}.`,
            `تم تطبيق الراتب الشهري على كافة أشهر السنة ${entity.fiscalYear} (12 شهراً).`,
            `Monthly payroll applied across all 12 months of ${entity.fiscalYear}.`
          )
        : tr(
            lang,
            `Paie du mois ${String(payMonth).padStart(2, '0')}/${entity.fiscalYear} enregistrée.`,
            `تم تسجيل راتب الشهر ${String(payMonth).padStart(2, '0')}/${entity.fiscalYear}.`,
            `Payroll for month ${String(payMonth).padStart(2, '0')}/${entity.fiscalYear} saved.`
          )
    );
  };

  const handleImportExcel = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const parsed = parsePayrollExcelFile(buf, entity.id, entity.fiscalYear);
      if (parsed.employees.length === 0) {
        onNotify(
          'error',
          tr(
            lang,
            'Aucune ligne de paie reconnue dans le fichier Excel.',
            'لم يتم التعرف على أي سطر أجور في ملف Excel.',
            'No recognized payroll lines found in the Excel file.'
          )
        );
        return;
      }
      const existingNins = new Set(entityEmployees.map((e) => e.nin).filter(Boolean));
      const newEmps = parsed.employees.filter((e) => !e.nin || !existingNins.has(e.nin));
      onUpdateEmployees([...employees, ...newEmps]);
      onUpdatePayrollRecords([...payrollRecords, ...parsed.records]);
      onNotify(
        'success',
        tr(
          lang,
          `Import Excel paie terminé : ${parsed.employees.length} salarié(s) et ${parsed.records.length} fiche(s) mensuelle(s).`,
          `اكتمل استيراد أجور Excel: ${parsed.employees.length} موظف(اً) و ${parsed.records.length} كشفاً شهرياً.`,
          `Excel payroll import completed: ${parsed.employees.length} employee(s) and ${parsed.records.length} monthly record(s).`
        )
      );
    } catch (err: any) {
      onNotify(
        'error',
        err.message || tr(lang, "Erreur lors de l'import Excel.", 'خطأ أثناء استيراد ملف Excel.', 'Error during Excel import.')
      );
    }
  };

  const handleStatusChange = (nextStatus: DeclarationWorkflowStatus) => {
    const res = transitionG29Status(livePkg, nextStatus, user.username, {
      filedAt: filedDate || undefined,
      receiptReference: receiptRef || undefined,
    });
    if (res.ok === false && 'error' in res) {
      onNotify('error', res.error);
      return;
    }
    if ('updated' in res) {
      onSaveG29Package(res.updated);
      onNotify(
        'success',
        `${tr(lang, 'Statut G29/G30 mis à jour :', 'تم تحديث حالة G29/G30:', 'G29/G30 status updated:')} ${getWorkflowStatusLabel(nextStatus, lang)}`
      );
    }
  };

  const entityHistory = useMemo(
    () => g29Packages.filter((p) => p.entityId === entity.id),
    [g29Packages, entity.id]
  );

  return (
    <div className="space-y-5" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Submenu Bar (Part 1.B) */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'g29', fr: 'G29 – Déclaration annuelle', ar: 'G29 – التصريح السنوي للأجور', en: 'G29 – Annual Return' },
              { id: 'g30', fr: 'G30 – État complémentaire', ar: 'G30 – الكشف التكميلي الإسمي', en: 'G30 – Complementary Schedule' },
              { id: 'beneficiaries', fr: 'Gestion des bénéficiaires', ar: 'تسيير المستفيدين والرواتب', en: 'Beneficiaries & Payroll' },
              { id: 'summaries', fr: 'Récapitulatifs & Réconciliation', ar: 'الملخصات والمطابقة المحاسبية', en: 'Summaries & Reconciliation' },
              { id: 'history', fr: 'Historique déclarations', ar: 'سجل التصريحات السنوية', en: 'Filing History' },
            ] as Array<{ id: SalarySubmenu; fr: string; ar: string; en: string }>
          ).map((tab) => (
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

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportExcel(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            {tr(lang, 'Importer paie Excel', 'استيراد الأجور Excel', 'Import Payroll Excel')}
          </button>
          <button
            type="button"
            onClick={() => {
              onSaveG29Package(livePkg);
              onNotify(
                'success',
                tr(
                  lang,
                  `Paquet G29/G30 ${entity.fiscalYear} enregistré.`,
                  `تم حفظ حزمة G29/G30 لسنة ${entity.fiscalYear}.`,
                  `G29/G30 package for ${entity.fiscalYear} saved.`
                )
              );
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold whitespace-nowrap"
          >
            {tr(lang, 'Sauvegarder G29/G30', 'حفظ G29/G30', 'Save G29/G30')}
          </button>
          <button
            type="button"
            onClick={() => exportG29G30ToExcel(livePkg, entity)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 rounded-lg text-xs font-semibold whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {tr(lang, 'Excel G29+G30', 'إكسل G29+G30', 'Excel G29+G30')}
          </button>
          <button
            type="button"
            onClick={() => onOpenPrintPreview(livePkg)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-black text-white rounded-lg text-xs font-semibold whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            {tr(lang, 'PDF / Imprimer', 'PDF / طباعة', 'PDF / Print')}
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">{tr(lang, 'Bénéficiaires (G30)', 'المستفيدون (G30)', 'Beneficiaries (G30)')}</p>
          <p className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {livePkg.totals.employeeCount}
          </p>
          <p className="text-[11px] text-slate-500">
            {tr(lang, 'Échéance', 'الأجل القانوني:', 'Due')} {livePkg.dueDate}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">{tr(lang, 'Total Brut Annuel (G29)', 'إجمالي الأجور الخام السنوية (G29)', 'Annual Gross Payroll (G29)')}</p>
          <p className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {livePkg.totals.totalGrossSalary.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD
          </p>
          <p className="text-[11px] text-slate-500">
            CNAS 9% : {livePkg.totals.totalCnasEmployee.toLocaleString('fr-FR')} DZD
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">{tr(lang, 'Salaire Imposable Annuel', 'الأجر الخاضع للضريبة السنوي', 'Annual Taxable Payroll')}</p>
          <p className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">
            {livePkg.totals.totalTaxableSalary.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD
          </p>
          <p className="text-[11px] text-slate-500">
            {tr(lang, 'Net payé :', 'الصافي المدفوع:', 'Net paid:')} {livePkg.totals.totalNetPaid.toLocaleString('fr-FR')} DZD
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">{tr(lang, 'Total IRG Retenu (G29)', 'إجمالي ضريبة IRG المقتطعة (G29)', 'Total IRG Withheld (G29)')}</p>
          <p className="text-xl font-bold text-indigo-700 font-mono tabular-nums mt-1">
            {livePkg.totals.totalIrgWithheld.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD
          </p>
          <p className="text-[11px] text-slate-500">
            {tr(lang, 'Statut :', 'الحالة:', 'Status:')} {getWorkflowStatusLabel(livePkg.status, lang)}
          </p>
        </div>
      </div>

      {/* G29 Main View */}
      {submenu === 'g29' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {tr(
                  lang,
                  `Série G n° 29 – Déclaration Annuelle des Traitements et Salaires (${entity.fiscalYear})`,
                  `الاستمارة G رقم 29 – التصريح السنوي بالمرتبات والأجور (${entity.fiscalYear})`,
                  `Series G No. 29 – Annual Declaration of Salaries & Wages (${entity.fiscalYear})`
                )}
              </h3>
              <p className="text-xs text-slate-500">
                {tr(lang, 'Employeur :', 'المستخدم:', 'Employer:')} {entity.name} · NIF {entity.nif || tr(lang, 'N/A', 'غير متوفر', 'N/A')} · CNAS {entity.cnasEmployerNumber || tr(lang, 'Non renseigné', 'غير مصرح به', 'Not provided')}
              </p>
            </div>
            <span className="text-xs font-semibold text-indigo-700">{livePkg.legalReference}</span>
          </div>

          {livePkg.reconciliation.issues.length > 0 && (
            <div className="space-y-2">
              {livePkg.reconciliation.issues.map((issue, idx) => (
                <div
                  key={idx}
                  className={`flex items-start gap-2 text-xs p-2.5 rounded-lg border ${
                    issue.code.includes('DUPLICATE') || issue.code.includes('MISSING')
                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{issue.message}</span>
                </div>
              ))}
            </div>
          )}

          {/* Workflow & Receipt for G29 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600">
                {tr(lang, 'Date dépôt G29/G30', 'تاريخ إيداع G29/G30', 'G29/G30 Filing Date')}
              </label>
              <input
                type="date"
                value={filedDate}
                onChange={(e) => setFiledDate(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600">
                {tr(lang, 'Récépissé DGI / Jibayatic', 'وصل الإيداع DGI / جبايتك', 'DGI / Jibayatic Receipt Ref')}
              </label>
              <input
                type="text"
                value={receiptRef}
                onChange={(e) => setReceiptRef(e.target.value)}
                placeholder={tr(lang, 'ex: G29-2025-88412', 'مثال: G29-2025-88412', 'e.g. G29-2025-88412')}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="flex items-end gap-2 flex-wrap">
              {(['En préparation', 'Validée', 'Prête au dépôt', 'Déposée'] as DeclarationWorkflowStatus[]).map(
                (st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handleStatusChange(st)}
                    className={`px-3 py-2 rounded-lg text-xs font-semibold border whitespace-nowrap ${
                      livePkg.status === st
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {getWorkflowStatusLabel(st, lang)}
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* G30 Detailed Nominal Schedule */}
      {(submenu === 'g30' || submenu === 'g29') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              {tr(
                lang,
                'Série G n° 30 – État Complémentaire Nominatif des Bénéficiaires',
                'الاستمارة G رقم 30 – الكشف التكميلي الإسمي للمستفيدين',
                'Series G No. 30 – Complementary Nominal Schedule of Beneficiaries'
              )}
            </h3>
            <span className="text-[11px] text-slate-500">
              {tr(
                lang,
                'Agrégation automatique des 12 mois par salarié',
                'تجميع تلقائي للأجور على مدى 12 شهراً لكل موظف',
                'Automatic 12-month aggregation per employee'
              )}
            </span>
          </div>
          {livePkg.beneficiaries.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-2">
              <Users className="w-6 h-6 mx-auto text-slate-400" />
              <p>
                {tr(
                  lang,
                  `Aucun bénéficiaire enregistré pour ${entity.name}.`,
                  `لا يوجد أي مستفيد مسجل لـ ${entity.name}.`,
                  `No beneficiaries recorded for ${entity.name}.`
                )}
              </p>
              <button
                type="button"
                onClick={() => setSubmenu('beneficiaries')}
                className="px-3.5 py-2 bg-indigo-600 text-white rounded-lg text-xs font-semibold"
              >
                {tr(
                  lang,
                  'Ajouter des salariés & fiches mensuelles',
                  'إضافة الموظفين وكشوف الأجور الشهرية',
                  'Add employees & monthly payroll records'
                )}
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs border-collapse`}>
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">{tr(lang, 'Matricule & Nom', 'الرقم المهني والاسم', 'ID & Name')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'NIN (18 ch.)', 'رقم التعريف الوطني (18 رقماً)', 'NIN (18 digits)')}</th>
                    <th className="px-3 py-2.5 text-center">{tr(lang, 'Mois', 'الأشهر', 'Months')}</th>
                    <th className="px-3 py-2.5 text-right">{tr(lang, 'Brut Annuel', 'الخام السنوي', 'Annual Gross')}</th>
                    <th className="px-3 py-2.5 text-right">{tr(lang, 'CNAS 9%', 'الضمان الاجتماعي 9%', 'CNAS 9%')}</th>
                    <th className="px-3 py-2.5 text-right">{tr(lang, 'Imposable', 'الخاضع للضريبة', 'Taxable')}</th>
                    <th className="px-3 py-2.5 text-right">{tr(lang, 'IRG Retenu', 'IRG المقتطع', 'IRG Withheld')}</th>
                    <th className="px-3 py-2.5 text-right">{tr(lang, 'Net Payé', 'الصافي المدفوع', 'Net Paid')}</th>
                    <th className="px-3 py-2.5">{tr(lang, 'Contrôle', 'المراقبة', 'Check')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {livePkg.beneficiaries.map((b) => (
                    <tr key={b.employee.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900">
                          {b.employee.lastName} {b.employee.firstName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {b.employee.matricule} · {empCatLabel(b.employee.employmentCategory, lang)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs">
                        {b.employee.nin || (
                          <span className="text-rose-600 font-semibold">
                            {tr(lang, 'Manquant', 'مفقود', 'Missing')}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono">{b.monthsWorked}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {b.annualGrossSalary.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {b.annualCnasEmployee.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {b.annualTaxableSalary.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-indigo-700">
                        {b.annualIrgWithheld.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {b.annualNetPaid.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-3 py-2.5 text-[11px]">
                        {b.missingFields.length === 0 && !b.duplicateWarning ? (
                          <span className="text-emerald-700 font-semibold">
                            {tr(lang, 'Conforme', 'مطابق', 'Compliant')}
                          </span>
                        ) : (
                          <span className="text-rose-600 font-semibold">
                            {[...b.missingFields, b.duplicateWarning].filter(Boolean).join(', ')}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Beneficiaries & Monthly Payroll Management */}
      {submenu === 'beneficiaries' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form
            onSubmit={handleAddEmployee}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b border-slate-200 pb-2">
              {tr(lang, 'Nouveau Bénéficiaire (G30)', 'مستفيد جديد (G30)', 'New Beneficiary (G30)')}
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                placeholder={tr(lang, 'Matricule (ex: EMP-001)', 'الرقم المهني (مثال: EMP-001)', 'Employee ID (e.g. EMP-001)')}
                value={empMatricule}
                onChange={(e) => setEmpMatricule(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
              />
              <input
                type="text"
                placeholder={tr(lang, 'NIN (18 chiffres obligatoires)', 'رقم التعريف الوطني (18 رقماً إلزامياً)', 'NIN (18 digits required)')}
                value={empNin}
                onChange={(e) => setEmpNin(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
              />
              <input
                type="text"
                placeholder={tr(lang, 'Nom *', 'اللقب *', 'Last Name *')}
                value={empLast}
                onChange={(e) => setEmpLast(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                required
              />
              <input
                type="text"
                placeholder={tr(lang, 'Prénom *', 'الاسم *', 'First Name *')}
                value={empFirst}
                onChange={(e) => setEmpFirst(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                required
              />
              <input
                type="text"
                placeholder={tr(lang, 'Adresse complète', 'العنوان الكامل', 'Full Address')}
                value={empAddress}
                onChange={(e) => setEmpAddress(e.target.value)}
                className="col-span-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
              />
              <input
                type="text"
                placeholder={tr(lang, 'Poste / Fonction', 'المنصب / الوظيفة', 'Job Title / Position')}
                value={empJob}
                onChange={(e) => setEmpJob(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
              />
              <input
                type="date"
                value={empHireDate}
                onChange={(e) => setEmpHireDate(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
              />
              <select
                value={empCat}
                onChange={(e) => setEmpCat(e.target.value as any)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
              >
                <option value="cadre">{empCatLabel('cadre', lang)}</option>
                <option value="maitrise">{empCatLabel('maitrise', lang)}</option>
                <option value="execution">{empCatLabel('execution', lang)}</option>
                <option value="dirigeant">{empCatLabel('dirigeant', lang)}</option>
                <option value="apprenti">{empCatLabel('apprenti', lang)}</option>
              </select>
              <select
                value={empFamily}
                onChange={(e) => setEmpFamily(e.target.value as any)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
              >
                <option value="celibataire">{tr(lang, 'Célibataire', 'أعزب', 'Single')}</option>
                <option value="marie">{tr(lang, 'Marié(e)', 'متزوج(ة)', 'Married')}</option>
                <option value="marie_enfants">{tr(lang, 'Marié(e) + enfants', 'متزوج(ة) مع أطفال', 'Married + Dependents')}</option>
                <option value="autre">{tr(lang, 'Autre', 'أخرى', 'Other')}</option>
              </select>
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              {tr(lang, 'Ajouter le salarié', 'إضافة الموظف', 'Add Employee')}
            </button>
          </form>

          {/* Monthly Payroll Line Entry */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b border-slate-200 pb-2">
              {tr(
                lang,
                'Saisie Mensuelle de Paie (Base → CNAS 9% → Imposable → IRG)',
                'إدخال الراتب الشهري (الأساسي ← CNAS 9% ← الخاضع ← IRG)',
                'Monthly Payroll Entry (Base → CNAS 9% → Taxable → IRG)'
              )}
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600">
                  {tr(lang, 'Salarié', 'الموظف', 'Employee')}
                </label>
                <select
                  value={activeEmpId}
                  onChange={(e) => setSelectedEmpId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                >
                  {entityEmployees.length === 0 && (
                    <option value="">{tr(lang, 'Aucun salarié', 'لا يوجد موظف', 'No employee')}</option>
                  )}
                  {entityEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.matricule} · {emp.lastName} {emp.firstName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600">
                  {tr(lang, 'Mois', 'الشهر', 'Month')} ({entity.fiscalYear})
                </label>
                <select
                  value={payMonth}
                  onChange={(e) => setPayMonth(Number(e.target.value))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                >
                  {Array.from({ length: 12 }, (_, i) => (
                    <option key={i + 1} value={i + 1}>
                      {tr(lang, 'Mois', 'الشهر', 'Month')} {String(i + 1).padStart(2, '0')}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600">
                  {tr(lang, 'Salaire de base (DZD)', 'الأجر القاعدي (دج)', 'Base Salary (DZD)')}
                </label>
                <input
                  type="number"
                  value={payBase}
                  onChange={(e) => setPayBase(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600">
                  {tr(lang, 'Primes imposables (DZD)', 'العلاوات الخاضعة للضريبة (دج)', 'Taxable Bonuses (DZD)')}
                </label>
                <input
                  type="number"
                  value={payBonuses}
                  onChange={(e) => setPayBonuses(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600">
                  {tr(lang, 'Avantages en nature', 'الامتيازات العينية', 'Benefits in Kind')}
                </label>
                <input
                  type="number"
                  value={payBenefits}
                  onChange={(e) => setPayBenefits(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-600">
                  {tr(lang, 'Indemnités exonérées (Panier/Transp)', 'المنح المعفاة (القفة/النقل)', 'Exempt Allowances (Meals/Transport)')}
                </label>
                <input
                  type="number"
                  value={payExempt}
                  onChange={(e) => setPayExempt(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                />
              </div>
              <div className="col-span-2 space-y-1">
                <label className="text-[11px] font-medium text-slate-600">
                  {tr(lang, 'IRG Retenu sur salaire (DZD)', 'ضريبة IRG المقتطعة من الراتب (دج)', 'IRG Withheld on Salary (DZD)')}
                </label>
                <input
                  type="number"
                  value={payIrg}
                  onChange={(e) => setPayIrg(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleSavePayrollLine(false)}
                className="px-3.5 py-2 bg-slate-900 hover:bg-black text-white rounded-lg text-xs font-semibold"
              >
                {tr(lang, 'Enregistrer ce mois', 'حفظ هذا الشهر', 'Save This Month')}
              </button>
              <button
                type="button"
                onClick={() => handleSavePayrollLine(true)}
                className="px-3.5 py-2 bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 rounded-lg text-xs font-semibold"
              >
                {tr(lang, 'Appliquer sur 12 mois', 'تطبيق على 12 شهراً', 'Apply to All 12 Months')} ({entity.fiscalYear})
              </button>
            </div>

            {entityEmployees.length > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-500">
                  {tr(lang, 'Salariés enregistrés', 'الموظفون المسجلون', 'Registered Employees')}
                </p>
                {entityEmployees.map((emp) => (
                  <div
                    key={emp.id}
                    className="flex items-center justify-between text-xs bg-slate-50 px-3 py-1.5 rounded-lg"
                  >
                    <span className="flex items-center gap-2">
                      <span className="font-mono font-bold">{emp.matricule}</span>
                      <span>
                        {emp.lastName} {emp.firstName} ({emp.nin || tr(lang, 'Sans NIN', 'بدون NIN', 'No NIN')})
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteEmployee(emp.id)}
                      className="text-slate-400 hover:text-rose-600 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Reconciliation Summary */}
      {submenu === 'summaries' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {tr(
                  lang,
                  'Rapprochement Croisé G29 / G30 ↔ Grand Livre (631 / 442) ↔ Déclarations G50 / G50 Ter',
                  'المطابقة المتقاطعة G29 / G30 ↔ دفتر الأستاذ (631 / 442) ↔ تصريحات G50 / G50 Ter',
                  'Cross-Reconciliation: G29 / G30 ↔ General Ledger (631 / 442) ↔ G50 / G50 Ter'
                )}
              </h3>
              <p className="text-xs text-slate-500">
                {tr(
                  lang,
                  'Vérification automatique de cohérence avant télédéclaration Jibayatic ou dépôt DGI.',
                  'تحقق تلقائي من التطابق قبل التصريح الإلكتروني جبايتك أو الإيداع لدى مصالح الضرائب.',
                  'Automated consistency check prior to Jibayatic e-filing or DGI submission.'
                )}
              </p>
            </div>
            {livePkg.reconciliation.reconciled ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                {tr(lang, 'Réconcilié sans écart', 'متطابق دون فروقات', 'Reconciled with Zero Variance')}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700">
                <AlertCircle className="w-4 h-4" />
                {tr(lang, 'Écarts ou anomalies à corriger', 'فروقات أو اختلالات تستوجب التصحيح', 'Variances or Issues to Resolve')}
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs border-collapse`}>
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-2.5">{tr(lang, 'Axe de contrôle', 'محور المراقبة', 'Control Axis')}</th>
                  <th className="px-4 py-2.5 text-right">{tr(lang, 'Montant G29 / G30', 'مبلغ G29 / G30', 'G29 / G30 Amount')}</th>
                  <th className="px-4 py-2.5 text-right">{tr(lang, 'Référence Comptable / G50', 'المرجع المحاسبي / G50', 'Ledger / G50 Reference')}</th>
                  <th className="px-4 py-2.5 text-right">{tr(lang, 'Écart détecté', 'الفارق المرصود', 'Detected Variance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                <tr>
                  <td className="px-4 py-3 font-sans font-semibold text-slate-900">
                    {tr(
                      lang,
                      'Masse salariale brute vs Compte SCF 631',
                      'كتلة الأجور الخام مقابل حساب 631 (SCF)',
                      'Gross Payroll vs SCF Account 631'
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {livePkg.totals.totalGrossSalary.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {livePkg.reconciliation.ledgerAccount631.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                  <td
                    className={`px-4 py-3 text-right tabular-nums font-bold ${
                      Math.abs(livePkg.reconciliation.gapVs631) > 1 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {livePkg.reconciliation.gapVs631.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3 font-sans font-semibold text-slate-900">
                    {tr(
                      lang,
                      'IRG salaires vs Compte SCF 442 / 4421',
                      'ضريبة IRG للأجور مقابل حساب 442 / 4421 (SCF)',
                      'Payroll IRG vs SCF Account 442 / 4421'
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {livePkg.totals.totalIrgWithheld.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {livePkg.reconciliation.ledgerAccount442Irg.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                  <td
                    className={`px-4 py-3 text-right tabular-nums font-bold ${
                      Math.abs(livePkg.reconciliation.gapVs442) > 1 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {livePkg.reconciliation.gapVs442.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3 font-sans font-semibold text-slate-900">
                    {tr(
                      lang,
                      'IRG annuel G29 vs Cumul mensuel/trimestriel G50 / G50 Ter',
                      'IRG السنوي G29 مقابل مجموع تصريحات G50 / G50 Ter',
                      'Annual G29 IRG vs Periodic G50 / G50 Ter Total'
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {livePkg.totals.totalIrgWithheld.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {livePkg.reconciliation.declaredPeriodicG50Irg.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                  <td
                    className={`px-4 py-3 text-right tabular-nums font-bold ${
                      Math.abs(livePkg.reconciliation.gapVsG50) > 1 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {livePkg.reconciliation.gapVsG50.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* History */}
      {submenu === 'history' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              {tr(
                lang,
                `Historique des Déclarations G29 / G30 (${entityHistory.length})`,
                `سجل تصريحات G29 / G30 (${entityHistory.length})`,
                `G29 / G30 Declaration History (${entityHistory.length})`
              )}
            </h3>
          </div>
          {entityHistory.length === 0 ? (
            <div className="p-6 text-xs text-slate-500">
              {tr(
                lang,
                'Aucun paquet G29/G30 archivé pour le moment. Cliquez sur « Sauvegarder G29/G30 ».',
                'لا توجد حزمة G29/G30 محفوظة حالياً. انقر على «حفظ G29/G30».',
                'No archived G29/G30 package yet. Click "Save G29/G30".'
              )}
            </div>
          ) : (
            <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs border-collapse`}>
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-2.5">{tr(lang, 'Exercice', 'السنة المالية', 'Fiscal Year')}</th>
                  <th className="px-4 py-2.5">{tr(lang, 'Salariés', 'الموظفون', 'Employees')}</th>
                  <th className="px-4 py-2.5 text-right">{tr(lang, 'Total Brut', 'إجمالي الأجور الخام', 'Total Gross')}</th>
                  <th className="px-4 py-2.5 text-right">{tr(lang, 'Total IRG', 'إجمالي IRG', 'Total IRG')}</th>
                  <th className="px-4 py-2.5">{tr(lang, 'Statut', 'الحالة', 'Status')}</th>
                  <th className="px-4 py-2.5">{tr(lang, 'Dépôt / Récépissé', 'الإيداع / الوصل', 'Filing / Receipt')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entityHistory.map((h) => (
                  <tr key={h.id}>
                    <td className="px-4 py-3 font-mono font-bold">{h.fiscalYear}</td>
                    <td className="px-4 py-3 font-mono">{h.totals.employeeCount}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {h.totals.totalGrossSalary.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                      {h.totals.totalIrgWithheld.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD
                    </td>
                    <td className="px-4 py-3 font-semibold text-indigo-700">
                      {getWorkflowStatusLabel(h.status, lang)}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      {h.filedAt
                        ? `${h.filedAt} · ${h.receiptReference}`
                        : tr(lang, 'Non déposé', 'غير مودع', 'Not filed')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
};
