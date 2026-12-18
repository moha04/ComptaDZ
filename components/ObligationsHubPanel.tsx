import React, { useMemo, useState } from 'react';
import {
  CnrcFilingPackage,
  CompanyInfo,
  CompanyProfile,
  Contact,
  G29AnnualDeclarationPackage,
  JournalEntry,
  Language,
  LiasseData,
  NaeActivityEntry,
  RegulatoryReferenceDocument,
  RegulatoryRuleVersion,
  TaxDeclarationInstance,
  TaxWorkspaceState,
  User,
} from '../types';
import {
  DEFAULT_DECLARATION_DEFINITIONS,
  DEFAULT_REGULATORY_RULES,
} from '../data/regulatoryCatalog';
import {
  buildCompanyProfileFromLegacy,
  evaluateEntityObligations,
} from '../utils/applicabilityEngine';
import {
  getLegalFormLabel,
  getTaxRegimeLabel,
  getWorkflowStatusLabel,
  tr,
} from '../utils/i18n';
import { CompanyProfilePanel } from './CompanyProfilePanel';
import { TaxDeclarationsPanel } from './TaxDeclarationsPanel';
import { SalaryG29Panel } from './SalaryG29Panel';
import { CnrcAccountsPanel } from './CnrcAccountsPanel';
import { RegulatoryKnowledgePanel } from './RegulatoryKnowledgePanel';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  Landmark,
  Printer,
  Users,
  X,
} from 'lucide-react';

interface Props {
  workspace: TaxWorkspaceState;
  legacyCompany: CompanyInfo;
  entries: JournalEntry[];
  contacts: Contact[];
  liasseData: LiasseData | null;
  user: User;
  lang?: Language;
  onUpdateWorkspace: (next: TaxWorkspaceState) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

type HubSection =
  | 'dashboard_obligations'
  | 'fiscal_declarations'
  | 'salary_g29'
  | 'cnrc_accounts'
  | 'company_profile'
  | 'regulatory_kb';

type DashboardFilter =
  | 'upcoming'
  | 'in_preparation'
  | 'pending_validation'
  | 'validated'
  | 'filed'
  | 'overdue'
  | 'history';

type PrintPayload =
  | { kind: 'tax'; data: TaxDeclarationInstance }
  | { kind: 'g29'; data: G29AnnualDeclarationPackage }
  | { kind: 'cnrc'; data: CnrcFilingPackage };

export const ObligationsHubPanel: React.FC<Props> = ({
  workspace,
  legacyCompany,
  entries,
  contacts,
  liasseData,
  user,
  lang = 'fr' as Language,
  onUpdateWorkspace,
  onNotify,
}) => {
  const [section, setSection] = useState<HubSection>('dashboard_obligations');
  const [dashFilter, setDashFilter] = useState<DashboardFilter>('upcoming');
  const [preselectedDeclCode, setPreselectedDeclCode] = useState<string | null>(null);
  const [printPayload, setPrintPayload] = useState<PrintPayload | null>(null);

  const companies = workspace.companies.length > 0
    ? workspace.companies
    : [buildCompanyProfileFromLegacy(legacyCompany, 'entity_primary')];

  const activeEntity: CompanyProfile =
    companies.find((c) => c.id === workspace.activeCompanyId) || companies[0];

  const definitions =
    workspace.declarationDefinitions && workspace.declarationDefinitions.length > 0
      ? workspace.declarationDefinitions
      : DEFAULT_DECLARATION_DEFINITIONS;

  const rules =
    workspace.regulatoryRules && workspace.regulatoryRules.length > 0
      ? workspace.regulatoryRules
      : DEFAULT_REGULATORY_RULES;

  const evaluations = useMemo(
    () =>
      evaluateEntityObligations(activeEntity, {
        entries,
        employees: workspace.employees,
        definitions,
        rules,
      }),
    [activeEntity, entries, workspace.employees, definitions, rules]
  );

  const entityDeclarations = useMemo(
    () => workspace.declarations.filter((d) => d.entityId === activeEntity.id),
    [workspace.declarations, activeEntity.id]
  );
  const entityG29s = useMemo(
    () => workspace.g29Packages.filter((g) => g.entityId === activeEntity.id),
    [workspace.g29Packages, activeEntity.id]
  );
  const entityCnrcs = useMemo(
    () => workspace.cnrcFilings.filter((c) => c.entityId === activeEntity.id),
    [workspace.cnrcFilings, activeEntity.id]
  );

  // Unified items for Obligations Dashboard (Part 1.D)
  const dashboardRows = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const items: Array<{
      id: string;
      code: string;
      title: string;
      period: string;
      fiscalYear: string;
      dueDate: string;
      status: string;
      amount: number;
      targetSection: HubSection;
      navCode?: string;
    }> = [];

    for (const d of entityDeclarations) {
      const def = definitions.find((item) => item.code === d.declarationCode);
      items.push({
        id: d.id,
        code: d.declarationCode,
        title:
          (lang === 'ar' ? def?.officialTitleAr : def?.officialTitleFr) ||
          def?.officialTitleFr ||
          d.declarationCode,
        period: d.periodLabel,
        fiscalYear: d.fiscalYear,
        dueDate: d.dueDate,
        status: d.status,
        amount: d.totals.netPayable,
        targetSection: 'fiscal_declarations',
        navCode: d.declarationCode,
      });
    }
    for (const g of entityG29s) {
      items.push({
        id: g.id,
        code: 'G29 / G30',
        title: tr(
          lang,
          'Déclaration annuelle des traitements et salaires (G29 & G30)',
          'التصريح السنوي للأجور والمرتبات (G29 و G30)',
          'Annual Salaries & Wages Return (G29 & G30)'
        ),
        period: `${tr(lang, 'Exercice', 'السنة المالية', 'FY')} ${g.fiscalYear}`,
        fiscalYear: g.fiscalYear,
        dueDate: g.dueDate,
        status: g.status,
        amount: g.totals.totalIrgWithheld,
        targetSection: 'salary_g29',
      });
    }
    for (const c of entityCnrcs) {
      items.push({
        id: c.id,
        code: 'CNRC',
        title: tr(
          lang,
          'Dépôt légal des comptes sociaux CNRC / Sidjilcom',
          'الإيداع القانوني للحسابات الاجتماعية لدى المركز الوطني للسجل التجاري (CNRC / سجل كوم)',
          'Statutory Accounts Filing (CNRC / Sidjilcom)'
        ),
        period: `${tr(lang, 'Exercice', 'السنة المالية', 'FY')} ${c.fiscalYear}`,
        fiscalYear: c.fiscalYear,
        dueDate: `${Number(c.fiscalYear) + 1}-07-31`,
        status: c.status,
        amount: 0,
        targetSection: 'cnrc_accounts',
      });
    }

    // Add applicable obligations not yet created in declarations list as upcoming
    for (const ev of evaluations) {
      if (ev.state === 'non_applicable') continue;
      const alreadyExists =
        items.some((i) => i.code === ev.declarationCode) ||
        ((ev.declarationCode === 'G29' || ev.declarationCode === 'G30') &&
          entityG29s.length > 0) ||
        (ev.declarationCode === 'CNRC_COMPTES_SOCIAUX' && entityCnrcs.length > 0);
      if (alreadyExists) continue;

      items.push({
        id: `upcoming_${ev.declarationCode}`,
        code: ev.declarationCode,
        title: lang === 'ar' ? ev.definition.officialTitleAr || ev.definition.officialTitleFr : ev.definition.officialTitleFr,
        period: `${ev.definition.frequency} · ${activeEntity.fiscalYear}`,
        fiscalYear: activeEntity.fiscalYear,
        dueDate: ev.nextDueDate || `${Number(activeEntity.fiscalYear) + 1}-04-30`,
        status: ev.state === 'to_verify' ? 'À vérifier' : 'Brouillon',
        amount: 0,
        targetSection:
          ev.declarationCode === 'G29' || ev.declarationCode === 'G30'
            ? 'salary_g29'
            : ev.declarationCode === 'CNRC_COMPTES_SOCIAUX'
            ? 'cnrc_accounts'
            : 'fiscal_declarations',
        navCode: ev.declarationCode,
      });
    }

    return items.filter((item) => {
      const isClosed = item.status === 'Déposée' || item.status === 'Archivée';
      const isIsoDate = /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate);
      const isOverdue = isIsoDate && item.dueDate < todayIso && !isClosed;

      switch (dashFilter) {
        case 'upcoming':
          return !isClosed && item.fiscalYear === activeEntity.fiscalYear;
        case 'in_preparation':
          return (
            item.status === 'Brouillon' ||
            item.status === 'En préparation' ||
            item.status === 'À corriger' ||
            item.status === 'À vérifier'
          );
        case 'pending_validation':
          return item.status === 'En attente de validation';
        case 'validated':
          return item.status === 'Validée' || item.status === 'Prête au dépôt';
        case 'filed':
          return item.status === 'Déposée';
        case 'overdue':
          return isOverdue;
        case 'history':
          return (
            item.fiscalYear !== activeEntity.fiscalYear ||
            item.status === 'Archivée' ||
            item.status === 'Déposée'
          );
        default:
          return true;
      }
    });
  }, [
    entityDeclarations,
    entityG29s,
    entityCnrcs,
    evaluations,
    dashFilter,
    activeEntity.fiscalYear,
    definitions,
    lang,
  ]);

  const handleSaveCompany = (company: CompanyProfile) => {
    const exists = workspace.companies.some((c) => c.id === company.id);
    const nextCompanies = exists
      ? workspace.companies.map((c) => (c.id === company.id ? company : c))
      : [...workspace.companies, company];
    onUpdateWorkspace({
      ...workspace,
      companies: nextCompanies,
      activeCompanyId: company.id,
    });
  };

  const handleAddCompaniesBatch = (scenarios: CompanyProfile[]) => {
    const byId = new Map(workspace.companies.map((c) => [c.id, c]));
    for (const s of scenarios) {
      byId.set(s.id, s);
    }
    onUpdateWorkspace({
      ...workspace,
      companies: Array.from(byId.values()),
    });
  };

  const handleAddNae = (entry: NaeActivityEntry) => {
    if (workspace.naeCatalog.some((n) => n.code === entry.code)) return;
    onUpdateWorkspace({
      ...workspace,
      naeCatalog: [...workspace.naeCatalog, entry],
    });
  };

  const handleSaveDeclaration = (decl: TaxDeclarationInstance) => {
    const exists = workspace.declarations.some((d) => d.id === decl.id);
    const next = exists
      ? workspace.declarations.map((d) => (d.id === decl.id ? decl : d))
      : [decl, ...workspace.declarations];
    onUpdateWorkspace({ ...workspace, declarations: next });
  };

  const handleSaveG29Package = (pkg: G29AnnualDeclarationPackage) => {
    const exists = workspace.g29Packages.some((p) => p.id === pkg.id);
    const next = exists
      ? workspace.g29Packages.map((p) => (p.id === pkg.id ? pkg : p))
      : [pkg, ...workspace.g29Packages];
    onUpdateWorkspace({ ...workspace, g29Packages: next });
  };

  const handleSaveCnrcFiling = (pkg: CnrcFilingPackage) => {
    const exists = workspace.cnrcFilings.some((p) => p.id === pkg.id);
    const next = exists
      ? workspace.cnrcFilings.map((p) => (p.id === pkg.id ? pkg : p))
      : [pkg, ...workspace.cnrcFilings];
    onUpdateWorkspace({ ...workspace, cnrcFilings: next });
  };

  const handleSaveRule = (rule: RegulatoryRuleVersion) => {
    const exists = workspace.regulatoryRules.some((r) => r.versionId === rule.versionId);
    const next = exists
      ? workspace.regulatoryRules.map((r) => (r.versionId === rule.versionId ? rule : r))
      : [rule, ...workspace.regulatoryRules];
    onUpdateWorkspace({ ...workspace, regulatoryRules: next });
  };

  const handleSaveRegDoc = (doc: RegulatoryReferenceDocument) => {
    const exists = workspace.regulatoryDocs.some((d) => d.id === doc.id);
    const next = exists
      ? workspace.regulatoryDocs.map((d) => (d.id === doc.id ? doc : d))
      : [doc, ...workspace.regulatoryDocs];
    onUpdateWorkspace({ ...workspace, regulatoryDocs: next });
  };

  const openDeclarationFromAny = (code: string) => {
    if (code === 'G29' || code === 'G30') {
      setSection('salary_g29');
    } else if (code === 'CNRC_COMPTES_SOCIAUX') {
      setSection('cnrc_accounts');
    } else {
      setPreselectedDeclCode(code);
      setSection('fiscal_declarations');
    }
  };

  const applicableCount = evaluations.filter((e) => e.state === 'applicable').length;
  const toVerifyCount = evaluations.filter((e) => e.state === 'to_verify').length;

  return (
    <>
      <div className={`space-y-6 ${printPayload ? 'no-print' : ''}`} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        {/* Top Context & Part 1 Navigation Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-indigo-600 uppercase tracking-wider">
                {tr(
                  lang,
                  'Conformité Algérienne · DGI · G29/G30 · CNRC / Sidjilcom',
                  'الامتثال الجبائي والقانوني الجزائري · DGI · G29/G30 · CNRC / سجل كوم',
                  'Algerian Compliance · DGI · G29/G30 · CNRC / Sidjilcom'
                )}
              </p>
              <h1 className="text-lg font-bold text-slate-900 mt-0.5">
                {tr(
                  lang,
                  'Déclarations et obligations légales',
                  'التصريحات والالتزامات القانونية',
                  'Tax Declarations & Statutory Obligations'
                )}
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {activeEntity.name} ·{' '}
                <span className="font-mono">{getLegalFormLabel(activeEntity.legalForm, lang)}</span> ·{' '}
                {tr(lang, 'Régime', 'النظام الجبائي', 'Regime')}{' '}
                <span className="font-mono font-semibold text-slate-700">
                  {getTaxRegimeLabel(activeEntity.taxRegime, lang)}
                </span>{' '}
                · {applicableCount} {tr(lang, 'applicable(s)', 'مطبق(ة)', 'applicable')} · {toVerifyCount}{' '}
                {tr(lang, 'à vérifier', 'للتحقق', 'to verify')}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeEntity.id}
                onChange={(e) =>
                  onUpdateWorkspace({ ...workspace, activeCompanyId: e.target.value })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-600"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.legalForm} · {c.taxRegime})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setSection('company_profile')}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 rounded-lg text-xs font-semibold whitespace-nowrap"
              >
                <Building2 className="w-3.5 h-3.5" />
                {tr(lang, 'Profil & Matrice', 'الملف ومصفوفة الالتزامات', 'Profile & Matrix')}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            {[
              {
                id: 'dashboard_obligations' as HubSection,
                label: tr(lang, 'Tableau de bord des obligations', 'لوحة متابعة الالتزامات', 'Obligations Dashboard'),
                icon: CalendarClock,
              },
              {
                id: 'fiscal_declarations' as HubSection,
                label: tr(lang, 'Déclarations fiscales', 'التصريحات الجبائية', 'Tax Declarations'),
                icon: FileSpreadsheet,
              },
              {
                id: 'salary_g29' as HubSection,
                label: tr(lang, 'Déclaration annuelle des salaires (G29/G30)', 'التصريح السنوي للأجور (G29/G30)', 'Annual Payroll Return (G29/G30)'),
                icon: Users,
              },
              {
                id: 'cnrc_accounts' as HubSection,
                label: tr(lang, 'Comptes sociaux – CNRC', 'الحسابات الاجتماعية – CNRC', 'Statutory Accounts – CNRC'),
                icon: Landmark,
              },
              {
                id: 'company_profile' as HubSection,
                label: tr(lang, 'Profil & Applicabilité', 'الملف القانوني والقابلية', 'Profile & Applicability'),
                icon: ClipboardCheck,
              },
              {
                id: 'regulatory_kb' as HubSection,
                label: tr(lang, 'Référentiel fiscal', 'المرجع التنظيمي والجبائي', 'Regulatory Knowledge'),
                icon: BookOpen,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    section === item.id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* SECTION D: Tableau de bord des obligations */}
        {section === 'dashboard_obligations' && (
          <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'upcoming', label: tr(lang, 'Obligations à venir', 'الالتزامات القادمة', 'Upcoming') },
                  { id: 'in_preparation', label: tr(lang, 'En préparation', 'قيد التحضير', 'In Preparation') },
                  { id: 'pending_validation', label: tr(lang, 'En attente de validation', 'في انتظار المصادقة', 'Pending Validation') },
                  { id: 'validated', label: tr(lang, 'Validées / Prêtes', 'مصادق عليها / جاهزة', 'Validated / Ready') },
                  { id: 'filed', label: tr(lang, 'Déposées', 'مودعة', 'Filed') },
                  { id: 'overdue', label: tr(lang, 'En retard', 'متأخرة', 'Overdue') },
                  { id: 'history', label: tr(lang, 'Historique exercices précédents', 'أرشيف السنوات السابقة', 'Prior Years History') },
                ] as Array<{ id: DashboardFilter; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setDashFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    dashFilter === f.id
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  {tr(lang, 'Suivi Opérationnel des Échéances', 'المتابعة العملياتية للآجال القانونية', 'Operational Deadlines Tracker')} ({dashboardRows.length})
                </h3>
                <span className="text-[11px] text-slate-500">
                  {tr(lang, 'Entité :', 'الكيان:', 'Entity:')} {activeEntity.name}
                </span>
              </div>

              {dashboardRows.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  {tr(
                    lang,
                    'Aucune obligation dans ce filtre pour le moment.',
                    'لا توجد أي التزامات ضمن هذا التصنيف حالياً.',
                    'No obligations match this filter.'
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className={`w-full text-xs border-collapse ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-4 py-2.5 w-32">{tr(lang, 'Code', 'الرمز', 'Code')}</th>
                        <th className="px-4 py-2.5">{tr(lang, 'Obligation / Déclaration', 'الالتزام / التصريح', 'Obligation / Return')}</th>
                        <th className="px-4 py-2.5">{tr(lang, 'Période', 'الفترة', 'Period')}</th>
                        <th className="px-4 py-2.5">{tr(lang, 'Échéance', 'تاريخ الاستحقاق', 'Due Date')}</th>
                        <th className="px-4 py-2.5 text-right">{tr(lang, 'Net estimé / dû', 'الصافي المقدر / المستحق', 'Est. Net Payable')}</th>
                        <th className="px-4 py-2.5">{tr(lang, 'Statut', 'الحالة', 'Status')}</th>
                        <th className="px-4 py-2.5 text-right">{tr(lang, 'Action', 'الإجراء', 'Action')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dashboardRows.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-mono font-bold text-indigo-700">
                            {row.code}
                          </td>
                          <td className="px-4 py-3 font-semibold text-slate-900">{row.title}</td>
                          <td className="px-4 py-3 text-slate-600">{row.period}</td>
                          <td className="px-4 py-3 font-mono text-slate-700">{row.dueDate}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                            {row.amount > 0
                              ? `${row.amount.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD`
                              : '—'}
                          </td>
                          <td className="px-4 py-3">
                            {row.status === 'Déposée' || row.status === 'Validée' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {getWorkflowStatusLabel(row.status, lang)}
                              </span>
                            ) : row.status === 'À vérifier' || row.status === 'À corriger' ? (
                              <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {getWorkflowStatusLabel(row.status, lang)}
                              </span>
                            ) : (
                              <span className="font-semibold text-slate-700">
                                {getWorkflowStatusLabel(row.status, lang)}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                if (row.navCode) setPreselectedDeclCode(row.navCode);
                                setSection(row.targetSection);
                              }}
                              className="px-3 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 rounded-md font-semibold whitespace-nowrap"
                            >
                              {tr(lang, 'Traiter', 'معالجة', 'Open')}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {section === 'fiscal_declarations' && (
          <TaxDeclarationsPanel
            entity={activeEntity}
            evaluations={evaluations}
            definitions={definitions}
            rules={rules}
            entries={entries}
            contacts={contacts}
            payrollRecords={workspace.payrollRecords}
            liasseData={liasseData}
            declarations={workspace.declarations}
            user={user}
            lang={lang}
            preselectedCode={preselectedDeclCode}
            onSaveDeclaration={handleSaveDeclaration}
            onOpenPrintPreview={(decl) => setPrintPayload({ kind: 'tax', data: decl })}
            onNotify={onNotify}
          />
        )}

        {section === 'salary_g29' && (
          <SalaryG29Panel
            entity={activeEntity}
            employees={workspace.employees}
            payrollRecords={workspace.payrollRecords}
            entries={entries}
            declarations={workspace.declarations}
            g29Packages={workspace.g29Packages}
            rules={rules}
            user={user}
            lang={lang}
            onUpdateEmployees={(next) =>
              onUpdateWorkspace({ ...workspace, employees: next })
            }
            onUpdatePayrollRecords={(next) =>
              onUpdateWorkspace({ ...workspace, payrollRecords: next })
            }
            onSaveG29Package={handleSaveG29Package}
            onOpenPrintPreview={(pkg) => setPrintPayload({ kind: 'g29', data: pkg })}
            onNotify={onNotify}
          />
        )}

        {section === 'cnrc_accounts' && (
          <CnrcAccountsPanel
            entity={activeEntity}
            entries={entries}
            liasseData={liasseData}
            rules={rules}
            cnrcFilings={workspace.cnrcFilings}
            user={user}
            lang={lang}
            onSaveCnrcFiling={handleSaveCnrcFiling}
            onOpenPrintPreview={(pkg) => setPrintPayload({ kind: 'cnrc', data: pkg })}
            onNotify={onNotify}
          />
        )}

        {section === 'company_profile' && (
          <CompanyProfilePanel
            companies={companies}
            activeCompany={activeEntity}
            naeCatalog={workspace.naeCatalog}
            definitions={definitions}
            rules={rules}
            entries={entries}
            employees={workspace.employees}
            user={user}
            lang={lang}
            onSelectCompany={(id) =>
              onUpdateWorkspace({ ...workspace, activeCompanyId: id })
            }
            onSaveCompany={handleSaveCompany}
            onAddCompaniesBatch={handleAddCompaniesBatch}
            onAddNaeActivity={handleAddNae}
            onNavigateToDeclaration={openDeclarationFromAny}
            onNotify={onNotify}
          />
        )}

        {section === 'regulatory_kb' && (
          <RegulatoryKnowledgePanel
            rules={rules}
            docs={workspace.regulatoryDocs}
            user={user}
            lang={lang}
            onSaveRule={handleSaveRule}
            onSaveDoc={handleSaveRegDoc}
            onNotify={onNotify}
          />
        )}
      </div>

      {/* Bilingual Printable Official Document / PDF Preview Modal */}
      {printPayload && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto p-4 lg:p-8 flex justify-center items-start"
          dir={lang === 'ar' ? 'rtl' : 'ltr'}
        >
          <div className="print-only-container bg-white w-full max-w-4xl rounded-xl border border-slate-200 p-6 lg:p-10 space-y-6 text-slate-900">
            <div className="no-print flex items-center justify-between border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {tr(
                    lang,
                    'Aperçu Officiel d’Impression / Export PDF (FR & AR)',
                    'المعاينة الرسمية للطباعة / التصدير بصيغة PDF (FR & AR)',
                    'Official Print / PDF Export Preview (FR & AR)'
                  )}
                </h3>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Utilisez la fonction « Enregistrer au format PDF » dans le dialogue d’impression.',
                    'استخدم خيار «حفظ بصيغة PDF» في نافذة الطباعة.',
                    'Use "Save as PDF" in your browser print dialog.'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {tr(lang, 'Imprimer / PDF', 'طباعة / PDF', 'Print / PDF')}
                </button>
                <button
                  type="button"
                  onClick={() => setPrintPayload(null)}
                  className="p-2 text-slate-500 hover:text-slate-900 rounded-lg border border-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Official Algerian Entity Header */}
            <div className="border-b-2 border-slate-900 pb-4 flex flex-wrap justify-between gap-4 text-xs">
              <div>
                <p className="font-bold text-base uppercase">{activeEntity.name}</p>
                <p>
                  {tr(lang, 'Forme juridique :', 'الشكل القانوني:', 'Legal Form:')} {getLegalFormLabel(activeEntity.legalForm, lang)} ·{' '}
                  {tr(lang, 'Régime :', 'النظام الجبائي:', 'Tax Regime:')} {getTaxRegimeLabel(activeEntity.taxRegime, lang)}
                </p>
                <p>
                  {activeEntity.address} · {tr(lang, 'Wilaya', 'الولاية', 'Wilaya')} {activeEntity.wilaya}
                </p>
              </div>
              <div className={`font-mono ${lang === 'ar' ? 'text-left' : 'text-right'} space-y-0.5`}>
                <p>NIF : {activeEntity.nif || 'N/A'}</p>
                <p>RC : {activeEntity.rc || 'N/A'} · AI : {activeEntity.ai || 'N/A'}</p>
                <p>NIS : {activeEntity.nis || 'N/A'}</p>
              </div>
            </div>

            {printPayload.kind === 'tax' && (
              <div className="space-y-4 text-xs">
                <div className="flex justify-between items-center">
                  <div>
                    <h4 className="text-base font-bold">
                      {printPayload.data.declarationCode} — {printPayload.data.periodLabel}
                    </h4>
                    <p className="text-slate-500">{printPayload.data.legalReference}</p>
                  </div>
                  <div className={`${lang === 'ar' ? 'text-left' : 'text-right'} font-mono`}>
                    <p>
                      {tr(lang, 'Statut :', 'الحالة:', 'Status:')} {getWorkflowStatusLabel(printPayload.data.status, lang)}
                    </p>
                    <p>
                      {tr(lang, 'Échéance :', 'الأجل القانوني:', 'Due Date:')} {printPayload.data.dueDate}
                    </p>
                  </div>
                </div>

                <table className="w-full border-collapse border border-slate-400">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className={`border border-slate-400 px-3 py-2 ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                        {tr(lang, 'Code', 'الرمز', 'Code')}
                      </th>
                      <th className={`border border-slate-400 px-3 py-2 ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                        {tr(lang, 'Rubrique FR / AR', 'البند (FR / AR)', 'Line Item FR / AR')}
                      </th>
                      <th className="border border-slate-400 px-3 py-2 text-right">
                        {tr(lang, 'Montant (DZD)', 'المبلغ (دج)', 'Amount (DZD)')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {printPayload.data.fields.map((f) => (
                      <tr key={f.fieldCode}>
                        <td className="border border-slate-400 px-3 py-2 font-mono">{f.fieldCode}</td>
                        <td className="border border-slate-400 px-3 py-2">
                          <div>{f.labelFr}</div>
                          {f.labelAr && (
                            <div className="font-arabic text-slate-600" dir="rtl">
                              {f.labelAr}
                            </div>
                          )}
                          {f.textValue && <div className="font-mono mt-0.5">{f.textValue}</div>}
                        </td>
                        <td className="border border-slate-400 px-3 py-2 text-right font-mono tabular-nums font-bold">
                          {f.textValue
                            ? '—'
                            : f.finalAmount.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-900 text-white font-bold">
                      <td colSpan={2} className="border border-slate-400 px-3 py-2">
                        {tr(lang, 'NET À PAYER (DZD)', 'الصافي للدفع (دج)', 'NET PAYABLE (DZD)')}
                      </td>
                      <td className="border border-slate-400 px-3 py-2 text-right font-mono">
                        {printPayload.data.totals.netPayable.toLocaleString('fr-FR', {
                          minimumFractionDigits: 2,
                        })}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {printPayload.kind === 'g29' && (
              <div className="space-y-4 text-xs">
                <h4 className="text-base font-bold">
                  {tr(
                    lang,
                    `Série G n° 29 & G n° 30 — Traitements et Salaires (${printPayload.data.fiscalYear})`,
                    `الاستمارة G رقم 29 و G رقم 30 — المرتبات والأجور (${printPayload.data.fiscalYear})`,
                    `Series G No. 29 & G No. 30 — Salaries & Wages (${printPayload.data.fiscalYear})`
                  )}
                </h4>
                <div className="grid grid-cols-3 gap-3 border border-slate-300 p-3 rounded">
                  <div>
                    {tr(lang, 'Bénéficiaires :', 'المستفيدون:', 'Beneficiaries:')} {printPayload.data.totals.employeeCount}
                  </div>
                  <div>
                    {tr(lang, 'Brut Annuel :', 'الخام السنوي:', 'Annual Gross:')}{' '}
                    {printPayload.data.totals.totalGrossSalary.toLocaleString('fr-FR', {
                      minimumFractionDigits: 2,
                    })}{' '}
                    DZD
                  </div>
                  <div>
                    {tr(lang, 'Total IRG :', 'إجمالي IRG:', 'Total IRG:')}{' '}
                    {printPayload.data.totals.totalIrgWithheld.toLocaleString('fr-FR', {
                      minimumFractionDigits: 2,
                    })}{' '}
                    DZD
                  </div>
                </div>
                <table className="w-full border-collapse border border-slate-400 text-[11px]">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className={`border border-slate-400 px-2 py-1.5 ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                        {tr(lang, 'Nom & Prénom', 'اللقب والاسم', 'Full Name')}
                      </th>
                      <th className={`border border-slate-400 px-2 py-1.5 ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                        NIN
                      </th>
                      <th className="border border-slate-400 px-2 py-1.5 text-right">
                        {tr(lang, 'Brut Annuel', 'الخام السنوي', 'Annual Gross')}
                      </th>
                      <th className="border border-slate-400 px-2 py-1.5 text-right">
                        {tr(lang, 'Imposable', 'الخاضع للضريبة', 'Taxable')}
                      </th>
                      <th className="border border-slate-400 px-2 py-1.5 text-right">IRG</th>
                      <th className="border border-slate-400 px-2 py-1.5 text-right">
                        {tr(lang, 'Net Payé', 'الصافي المدفوع', 'Net Paid')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {printPayload.data.beneficiaries.map((b) => (
                      <tr key={b.employee.id}>
                        <td className="border border-slate-400 px-2 py-1.5">
                          {b.employee.lastName} {b.employee.firstName}
                        </td>
                        <td className="border border-slate-400 px-2 py-1.5 font-mono">
                          {b.employee.nin || tr(lang, 'MANQUANT', 'مفقود', 'MISSING')}
                        </td>
                        <td className="border border-slate-400 px-2 py-1.5 text-right font-mono">
                          {b.annualGrossSalary.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="border border-slate-400 px-2 py-1.5 text-right font-mono">
                          {b.annualTaxableSalary.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="border border-slate-400 px-2 py-1.5 text-right font-mono font-bold">
                          {b.annualIrgWithheld.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="border border-slate-400 px-2 py-1.5 text-right font-mono">
                          {b.annualNetPaid.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {printPayload.kind === 'cnrc' && (
              <div className="space-y-5 text-xs">
                <h4 className="text-base font-bold">
                  {tr(
                    lang,
                    `Dossier Comptes Sociaux CNRC (FR / AR) — Exercice ${printPayload.data.fiscalYear}`,
                    `ملف الحسابات الاجتماعية CNRC (FR / AR) — السنة المالية ${printPayload.data.fiscalYear}`,
                    `CNRC Statutory Financial Statements (FR / AR) — Fiscal Year ${printPayload.data.fiscalYear}`
                  )}
                </h4>
                {[
                  { title: 'Bilan Actif / الميزانية - الأصول', rows: printPayload.data.bilanActif },
                  { title: 'Bilan Passif / الميزانية - الخصوم', rows: printPayload.data.bilanPassif },
                  { title: 'TCR / جدول حسابات النتائج', rows: printPayload.data.tcr },
                ].map((sec) => (
                  <div key={sec.title} className="space-y-1.5">
                    <h5 className="font-bold text-xs">{sec.title}</h5>
                    <table className="w-full border-collapse border border-slate-400 text-[11px]">
                      <thead className="bg-slate-100">
                        <tr>
                          <th className="border border-slate-400 px-2 py-1">{tr(lang, 'Réf', 'المرجع', 'Ref')}</th>
                          <th className="border border-slate-400 px-2 py-1 text-left">
                            {tr(lang, 'Rubrique (FR)', 'البند (FR)', 'Line Item (FR)')}
                          </th>
                          <th className="border border-slate-400 px-2 py-1 text-right font-arabic" dir="rtl">
                            البيان (AR)
                          </th>
                          <th className="border border-slate-400 px-2 py-1 text-right">
                            {tr(lang, 'Net N (DZD)', 'الصافي N (دج)', 'Net N (DZD)')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {sec.rows.map((r) => (
                          <tr key={r.ref} className={r.isTotal ? 'bg-slate-100 font-bold' : ''}>
                            <td className="border border-slate-400 px-2 py-1 font-mono text-center">{r.ref}</td>
                            <td className="border border-slate-400 px-2 py-1">{r.labelFr}</td>
                            <td className="border border-slate-400 px-2 py-1 text-right font-arabic" dir="rtl">
                              {r.labelAr}
                            </td>
                            <td className="border border-slate-400 px-2 py-1 text-right font-mono">
                              {r.netN.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <pre className="whitespace-pre-wrap text-[11px] border border-slate-300 p-3 rounded font-sans">
                    {printPayload.data.pvMinutesFr}
                  </pre>
                  <pre
                    className="whitespace-pre-wrap text-[11px] border border-slate-300 p-3 rounded font-arabic"
                    dir="rtl"
                  >
                    {printPayload.data.pvMinutesAr}
                  </pre>
                </div>
              </div>
            )}

            <div className="pt-6 border-t border-slate-300 flex justify-between text-xs text-slate-600">
              <span>
                {tr(
                  lang,
                  'Établi par le service comptable · ComptaDZ SCF',
                  'أُعدّ من طرف مصلحة المحاسبة · ComptaDZ SCF',
                  'Prepared by Accounting Department · ComptaDZ SCF'
                )}
              </span>
              <span>
                {tr(
                  lang,
                  'Cachet et signature du représentant légal :',
                  'ختم وتوقيع الممثل القانوني:',
                  'Stamp & signature of legal representative:'
                )}
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
