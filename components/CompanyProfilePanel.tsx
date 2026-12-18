import React, { useMemo, useState } from 'react';
import {
  CompanyProfile,
  DeclarationDefinition,
  IncomeTaxCategory,
  Language,
  LegalFormCode,
  NaeActivityEntry,
  RegulatoryRuleVersion,
  SectorCategory,
  TaxOfficeType,
  TaxRegimeCode,
  User,
  VatStatus,
} from '../types';
import {
  ALGERIA_WILAYAS,
  LEGAL_FORM_LABELS,
} from '../data/regulatoryCatalog';
import {
  createTestEntityScenarios,
  evaluateEntityObligations,
} from '../utils/applicabilityEngine';
import { getLegalFormLabel, tr } from '../utils/i18n';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FlaskConical,
  Plus,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';

interface Props {
  companies: CompanyProfile[];
  activeCompany: CompanyProfile;
  naeCatalog: NaeActivityEntry[];
  definitions: DeclarationDefinition[];
  rules: RegulatoryRuleVersion[];
  entries: any[];
  employees: any[];
  user: User;
  lang?: Language;
  onSelectCompany: (id: string) => void;
  onSaveCompany: (company: CompanyProfile) => void;
  onAddCompaniesBatch: (newCompanies: CompanyProfile[]) => void;
  onAddNaeActivity: (entry: NaeActivityEntry) => void;
  onNavigateToDeclaration: (code: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const CompanyProfilePanel: React.FC<Props> = ({
  companies,
  activeCompany,
  naeCatalog,
  definitions,
  rules,
  entries,
  employees,
  user,
  lang = 'fr' as Language,
  onSelectCompany,
  onSaveCompany,
  onAddCompaniesBatch,
  onAddNaeActivity,
  onNavigateToDeclaration,
  onNotify,
}) => {
  const [draft, setDraft] = useState<CompanyProfile>(activeCompany);
  const [showNonApplicable, setShowNonApplicable] = useState(false);
  const [showNewNaeForm, setShowNewNaeForm] = useState(false);
  const [newNaeCode, setNewNaeCode] = useState('');
  const [newNaeLabel, setNewNaeLabel] = useState('');
  const [newNaeSector, setNewNaeSector] = useState<SectorCategory>('services');
  const [newNaeIbs, setNewNaeIbs] = useState<'19' | '23' | '26' | 'exempt'>('26');
  const newNaeIfuExcluded = false;

  // Sync draft when activeCompany switches
  React.useEffect(() => {
    setDraft(activeCompany);
  }, [activeCompany]);

  const evaluations = useMemo(
    () =>
      evaluateEntityObligations(draft, {
        entries,
        employees,
        definitions,
        rules,
      }),
    [draft, entries, employees, definitions, rules]
  );

  const applicableCount = evaluations.filter((e) => e.state === 'applicable').length;
  const toVerifyCount = evaluations.filter((e) => e.state === 'to_verify').length;
  const nonAppCount = evaluations.filter((e) => e.state === 'non_applicable').length;

  const visibleEvaluations = useMemo(() => {
    if (showNonApplicable) return evaluations;
    return evaluations.filter((e) => e.state !== 'non_applicable');
  }, [evaluations, showNonApplicable]);

  const handleLoadTestScenarios = () => {
    const scenarios = createTestEntityScenarios(draft.fiscalYear || '2025');
    onAddCompaniesBatch(scenarios);
    onNotify(
      'success',
      tr(
        lang,
        "10 profils de test (SARL, EURL, SPA, SNC, EI IFU, BNC, Agricole, Industrie, Services, Banque) chargés dans le sélecteur d'entités.",
        'تم تحميل 10 ملفات تجريبية (SARL، EURL، SPA، SNC، مؤسسة فردية IFU، مهن حرة، فلاحية، صناعية، خدمات، بنك) في قائمة الكيانات.',
        '10 test entity profiles (SARL, EURL, SPA, SNC, Sole Prop IFU, BNC, Agro, Industry, Services, Bank) loaded.'
      )
    );
  };

  const handleCreateNewEntity = () => {
    const id = `entity_${Date.now()}`;
    const blank: CompanyProfile = {
      ...draft,
      id,
      name: tr(lang, 'NOUVELLE ENTITE ALGERIE', 'كيان جزائري جديد', 'NEW ALGERIAN ENTITY'),
      tradeName: '',
      rc: '',
      nif: '',
      ai: '',
      nis: '',
      nin: '',
      establishmentDate: `${draft.fiscalYear || '2025'}-01-01`,
      updatedAt: new Date().toISOString(),
    };
    onSaveCompany(blank);
    onSelectCompany(id);
    onNotify(
      'info',
      tr(
        lang,
        'Nouvelle entité créée. Complétez son profil fiscal.',
        'تم إنشاء كيان جديد. يرجى استكمال ملفه الجبائي.',
        'New entity created. Complete its tax profile.'
      )
    );
  };

  const handleCreateNae = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNaeCode.trim() || !newNaeLabel.trim()) return;
    const item: NaeActivityEntry = {
      code: newNaeCode.trim(),
      labelFr: newNaeLabel.trim(),
      sectorCategory: newNaeSector,
      ibsRateEligibility: newNaeIbs === 'exempt' ? 'exempt' : (Number(newNaeIbs) as 19 | 23 | 26),
      ifuExcluded: newNaeIfuExcluded,
      vatApplicableDefault: newNaeSector !== 'agricultural',
      isSystem: false,
    };
    onAddNaeActivity(item);
    setDraft((prev) => ({ ...prev, mainActivity: item }));
    setNewNaeCode('');
    setNewNaeLabel('');
    setShowNewNaeForm(false);
    onNotify(
      'success',
      tr(
        lang,
        `Activité NAE ${item.code} ajoutée au catalogue.`,
        `تمت إضافة النشاط NAE ${item.code} إلى الدليل.`,
        `NAE activity ${item.code} added to catalog.`
      )
    );
  };

  const toggleSecondaryActivity = (act: NaeActivityEntry) => {
    const exists = (draft.secondaryActivities || []).some((a) => a.code === act.code);
    const next = exists
      ? (draft.secondaryActivities || []).filter((a) => a.code !== act.code)
      : [...(draft.secondaryActivities || []), act];
    setDraft({ ...draft, secondaryActivities: next });
  };

  return (
    <div className="space-y-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Entity Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">
              {tr(lang, 'Entité active & profil fiscal', 'الكيان النشط والملف الجبائي', 'Active Entity & Tax Profile')}
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-0.5">
              <select
                value={activeCompany.id}
                onChange={(e) => onSelectCompany(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-600"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.legalForm} · {c.taxRegime})
                  </option>
                ))}
              </select>
              <span className="text-[11px] font-mono text-slate-500">
                {companies.length} {tr(lang, 'entité(s)', 'كيان(ات)', 'entity(ies)')}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleLoadTestScenarios}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            {tr(lang, 'Charger 10 profils de test', 'تحميل 10 ملفات تجريبية', 'Load 10 Test Profiles')}
          </button>
          <button
            type="button"
            onClick={handleCreateNewEntity}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {tr(lang, 'Nouvelle entité', 'كيان جديد', 'New Entity')}
          </button>
          <button
            type="button"
            onClick={() => {
              onSaveCompany({ ...draft, updatedAt: new Date().toISOString() });
              onNotify(
                'success',
                tr(
                  lang,
                  `Profil fiscal de "${draft.name}" enregistré et matrice recalculée.`,
                  `تم حفظ الملف الجبائي لـ "${draft.name}" وإعادة حساب مصفوفة الالتزامات.`,
                  `Tax profile for "${draft.name}" saved and applicability matrix updated.`
                )
              );
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap"
          >
            {tr(lang, 'Enregistrer le profil', 'حفظ الملف', 'Save Profile')}
          </button>
        </div>
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500 font-medium">
            {tr(lang, 'Obligations applicables', 'الالتزامات المطبقة', 'Applicable Obligations')}
          </p>
          <p className="text-2xl font-bold text-emerald-700 font-mono tabular-nums mt-1">
            {applicableCount}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {tr(
              lang,
              `Déclarations déclenchées pour ${draft.legalForm} / ${draft.taxRegime}`,
              `التصريحات المفعّلة لـ ${draft.legalForm} / ${draft.taxRegime}`,
              `Declarations triggered for ${draft.legalForm} / ${draft.taxRegime}`
            )}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500 font-medium">
            {tr(lang, 'À vérifier – validation fiscale requise', 'للتحقق – يتطلب مصادقة جبائية', 'To Verify – Tax Validation Required')}
          </p>
          <p className="text-2xl font-bold text-amber-600 font-mono tabular-nums mt-1">
            {toVerifyCount}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {tr(
              lang,
              'Conditions manquantes ou ambiguïté juridique détectée',
              'شروط ناقصة أو غموض قانوني مكتشف',
              'Missing conditions or legal ambiguity detected'
            )}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500 font-medium">
            {tr(lang, 'Masquées (Non applicables)', 'مخفية (غير مطبقة)', 'Hidden (Not Applicable)')}
          </p>
          <p className="text-2xl font-bold text-slate-700 font-mono tabular-nums mt-1">
            {nonAppCount}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {tr(
              lang,
              'Exclues automatiquement du menu opérationnel',
              'مستبعدة تلقائياً من القائمة العملياتية',
              'Automatically excluded from operational workspace'
            )}
          </p>
        </div>
      </div>

      {/* Profile Configuration Form */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {tr(
                lang,
                'Paramétrage Universel de l’Entité & Moteur d’Applicabilité',
                'الإعداد الشامل للكيان ومحرك القابلية للتطبيق',
                'Universal Entity Setup & Applicability Engine'
              )}
            </h3>
            <p className="text-xs text-slate-500">
              {tr(
                lang,
                'Aucune obligation n’est présumée sans vérification de la forme juridique, du secteur NAE et du régime fiscal.',
                'لا يُفترض أي التزام دون التحقق من الشكل القانوني، قطاع النشاط NAE والنظام الجبائي.',
                'No obligation is assumed without verifying legal form, NAE activity sector, and tax regime.'
              )}
            </p>
          </div>
        </div>

        {/* 2.1 Legal identification */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Dénomination / Raison sociale', 'التسمية / الغرض الاجتماعي', 'Legal Name')}
            </label>
            <input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Nom commercial (Enseigne)', 'الاسم التجاري (العلامة)', 'Trade Name')}
            </label>
            <input
              type="text"
              value={draft.tradeName || ''}
              onChange={(e) => setDraft({ ...draft, tradeName: e.target.value })}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Forme juridique', 'الشكل القانوني', 'Legal Form')}
            </label>
            <select
              value={draft.legalForm}
              onChange={(e) => {
                const lf = e.target.value as LegalFormCode;
                setDraft({
                  ...draft,
                  legalForm: lf,
                  isBankOrFinancialInstitution: lf === 'BANQUE_ETAB_FINANCIER',
                });
              }}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium"
            >
              {Object.keys(LEGAL_FORM_LABELS).map((code) => (
                <option key={code} value={code}>
                  {code} · {getLegalFormLabel(code as LegalFormCode, lang)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'NIF (Identifiant Fiscal)', 'الرقم الجبائي (NIF)', 'Tax ID (NIF)')}
            </label>
            <input
              type="text"
              value={draft.nif}
              onChange={(e) => setDraft({ ...draft, nif: e.target.value })}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Registre de Commerce (RC)', 'السجل التجاري (RC)', 'Commercial Register (RC)')}
            </label>
            <input
              type="text"
              value={draft.rc}
              onChange={(e) => setDraft({ ...draft, rc: e.target.value })}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'NIS / Article Imposition (AI) / NIN', 'NIS / مادة الضريبة (AI) / NIN', 'NIS / Tax Article (AI) / NIN')}
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="text"
                placeholder="NIS"
                value={draft.nis}
                onChange={(e) => setDraft({ ...draft, nis: e.target.value })}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-[11px] font-mono"
              />
              <input
                type="text"
                placeholder="AI"
                value={draft.ai}
                onChange={(e) => setDraft({ ...draft, ai: e.target.value })}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-[11px] font-mono"
              />
              <input
                type="text"
                placeholder="NIN"
                value={draft.nin || ''}
                onChange={(e) => setDraft({ ...draft, nin: e.target.value })}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-[11px] font-mono"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Wilaya', 'الولاية', 'Wilaya (Province)')}
            </label>
            <select
              value={draft.wilaya}
              onChange={(e) => setDraft({ ...draft, wilaya: e.target.value })}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
            >
              {ALGERIA_WILAYAS.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.code} – {w.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Adresse du siège / activité', 'عنوان المقر / النشاط', 'Registered / Business Address')}
            </label>
            <input
              type="text"
              value={draft.address}
              onChange={(e) => setDraft({ ...draft, address: e.target.value })}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {tr(lang, 'Création', 'التأسيس', 'Est. Date')}
              </label>
              <input
                type="date"
                value={draft.establishmentDate}
                onChange={(e) => setDraft({ ...draft, establishmentDate: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-[11px] font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {tr(lang, 'Clôture', 'تاريخ الإقفال', 'Closing')}
              </label>
              <input
                type="text"
                value={draft.fiscalClosingDate}
                onChange={(e) => setDraft({ ...draft, fiscalClosingDate: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-[11px] font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {tr(lang, 'Exercice', 'السنة المالية', 'Fiscal Year')}
              </label>
              <input
                type="text"
                value={draft.fiscalYear}
                onChange={(e) => setDraft({ ...draft, fiscalYear: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-[11px] font-mono"
              />
            </div>
          </div>
        </div>

        {/* 2.3 & 2.4 Tax Regime, Tax Office, NAE */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-4 border-t border-slate-100">
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Régime fiscal', 'النظام الجبائي', 'Tax Regime')}
            </label>
            <select
              value={draft.taxRegime}
              onChange={(e) => setDraft({ ...draft, taxRegime: e.target.value as TaxRegimeCode })}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium"
            >
              <option value="REEL">{tr(lang, 'Régime du Bénéfice Réel (Normal)', 'النظام الحقيقي العادي', 'Standard Real Profit Regime')}</option>
              <option value="REEL_SIMPLIFIE">{tr(lang, 'Régime Réel Simplifié', 'النظام الحقيقي المبسط', 'Simplified Real Regime')}</option>
              <option value="IFU">{tr(lang, 'Impôt Forfaitaire Unique (IFU)', 'الضريبة الجزافية الوحيدة (IFU)', 'Single Flat Tax (IFU)')}</option>
              <option value="IRG_AGRICOLE">{tr(lang, 'Régime IRG Revenus Agricoles', 'نظام الضريبة على الدخل الفلاحي', 'Agricultural Income Regime')}</option>
              <option value="RETENUE_SOURCE_ETRANGERE">{tr(lang, 'Retenue à la source (Étrangers)', 'الاقتطاع من المصدر (الأجانب)', 'Foreign Withholding Tax')}</option>
              <option value="EXONERE_TEMPORAIRE">{tr(lang, 'Exonéré temporaire (ANADE/CNAC/ANGEM)', 'إعفاء مؤقت (وكالة دعم/تشغيل)', 'Temporarily Exempt (ANADE/CNAC/ANGEM)')}</option>
              <option value="UNDETERMINED">{tr(lang, 'À déterminer (validation fiscale)', 'قيد التحديد (يتطلب مراجعة جبائية)', 'Undetermined (Tax Review)')}</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Catégorie impôt sur revenu/bénéfices', 'صنف الضريبة على الدخل / الأرباح', 'Income / Profit Tax Category')}
            </label>
            <select
              value={draft.incomeTaxCategory}
              onChange={(e) =>
                setDraft({ ...draft, incomeTaxCategory: e.target.value as IncomeTaxCategory })
              }
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
            >
              <option value="IBS">{tr(lang, 'IBS (Sociétés)', 'ضريبة أرباح الشركات (IBS)', 'Corporate Tax (IBS)')}</option>
              <option value="IRG_BIC">IRG – BIC</option>
              <option value="IRG_BNC">IRG – BNC</option>
              <option value="IRG_AGRICOLE">{tr(lang, 'IRG – Agricole', 'IRG – فلاحي', 'IRG – Agricultural')}</option>
              <option value="IFU">IFU</option>
              <option value="MIXED">{tr(lang, 'Mixte', 'مختلط', 'Mixed')}</option>
              <option value="UNDETERMINED">{tr(lang, 'Non déterminé', 'غير محدد', 'Undetermined')}</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Statut TVA', 'وضعية الرسم على القيمة المضافة (TVA)', 'VAT Status')}
            </label>
            <select
              value={draft.vatStatus}
              onChange={(e) => setDraft({ ...draft, vatStatus: e.target.value as VatStatus })}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
            >
              <option value="assujetti">{tr(lang, 'Assujetti à la TVA (Collecte & Déduction)', 'خاضع لـ TVA (تحصيل واسترجاع)', 'VAT Taxable (Collect & Deduct)')}</option>
              <option value="non_assujetti">{tr(lang, 'Non assujetti (Hors champ / IFU)', 'غير خاضع (خارج المجال / IFU)', 'Non-Taxable (Exempt / IFU)')}</option>
              <option value="exonere">{tr(lang, 'Exonéré légalement', 'معفى قانونياً', 'Legally Exempt')}</option>
              <option value="franchise">{tr(lang, 'Franchise TVA', 'إعفاء بالحد (Franchise)', 'VAT Franchise')}</option>
              <option value="unknown">{tr(lang, 'À vérifier', 'للتحقق', 'To Verify')}</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Centre DGI & Jibayatic', 'مركز الضرائب وجباياتيك (Jibayatic)', 'Tax Office & Jibayatic')}
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={draft.taxOfficeType}
                onChange={(e) =>
                  setDraft({ ...draft, taxOfficeType: e.target.value as TaxOfficeType })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs"
              >
                <option value="DGE">DGE</option>
                <option value="CDI">CDI</option>
                <option value="CPI">CPI</option>
                <option value="Inspection">{tr(lang, 'Inspection', 'مفتشية الضرائب', 'Inspection')}</option>
                <option value="unknown">{tr(lang, 'Inconnu', 'غير محدد', 'Unknown')}</option>
              </select>
              <select
                value={draft.jibayaticSubject === null ? 'null' : String(draft.jibayaticSubject)}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    jibayaticSubject:
                      e.target.value === 'null' ? null : e.target.value === 'true',
                  })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs"
              >
                <option value="true">{tr(lang, 'Jibayatic: Oui', 'جباياتيك: نعم', 'Jibayatic: Yes')}</option>
                <option value="false">{tr(lang, 'G50 Papier', 'تصريح G50 ورقي', 'Paper G50')}</option>
                <option value="null">{tr(lang, 'À vérifier', 'للتحقق', 'To Verify')}</option>
              </select>
            </div>
          </div>
        </div>

        {/* Activity NAE & Turnovers */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-100">
          <div className="md:col-span-2 space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-600">
                {tr(lang, 'Activité principale (Nomenclature NAE)', 'النشاط الرئيسي (مدونة الأنشطة NAE)', 'Main Economic Activity (NAE)')}
              </label>
              <button
                type="button"
                onClick={() => setShowNewNaeForm(!showNewNaeForm)}
                className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800"
              >
                + {tr(lang, 'Ajouter un code NAE personnalisé', 'إضافة رمز نشاط NAE مخصص', 'Add Custom NAE Code')}
              </button>
            </div>
            <select
              value={draft.mainActivity.code}
              onChange={(e) => {
                const found = naeCatalog.find((n) => n.code === e.target.value);
                if (found) setDraft({ ...draft, mainActivity: found });
              }}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium"
            >
              {naeCatalog.map((n) => (
                <option key={n.code} value={n.code}>
                  {n.code} · {n.labelFr} (IBS:{' '}
                  {n.ibsRateEligibility === 'exempt'
                    ? tr(lang, 'Exonéré/IRG', 'معفى/IRG', 'Exempt/IRG')
                    : `${n.ibsRateEligibility}%`}{' '}
                  · IFU: {n.ifuExcluded ? tr(lang, 'Exclu', 'مستبعد', 'Excluded') : tr(lang, 'Éligible', 'مؤهل', 'Eligible')})
                </option>
              ))}
            </select>

            {showNewNaeForm && (
              <form
                onSubmit={handleCreateNae}
                className="mt-2 p-3 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-5 gap-2 items-end"
              >
                <input
                  type="text"
                  placeholder={tr(lang, 'Code NAE (ex: 402.01)', 'رمز NAE (مثال: 402.01)', 'NAE Code (e.g. 402.01)')}
                  value={newNaeCode}
                  onChange={(e) => setNewNaeCode(e.target.value)}
                  className="bg-white border border-slate-200 rounded px-2 py-1.5 text-xs font-mono"
                  required
                />
                <input
                  type="text"
                  placeholder={tr(lang, 'Libellé activité', 'تسمية النشاط', 'Activity Title')}
                  value={newNaeLabel}
                  onChange={(e) => setNewNaeLabel(e.target.value)}
                  className="sm:col-span-2 bg-white border border-slate-200 rounded px-2 py-1.5 text-xs"
                  required
                />
                <select
                  value={newNaeSector}
                  onChange={(e) => setNewNaeSector(e.target.value as SectorCategory)}
                  className="bg-white border border-slate-200 rounded px-2 py-1.5 text-xs"
                >
                  <option value="services">{tr(lang, 'Services', 'خدمات', 'Services')}</option>
                  <option value="commercial">{tr(lang, 'Commerce', 'تجارة', 'Commerce')}</option>
                  <option value="industrial_production">{tr(lang, 'Industrie/Prod', 'صناعة وإنتاج', 'Industry/Mfg')}</option>
                  <option value="btph">{tr(lang, 'BTPH', 'بناء وأشغال', 'Construction')}</option>
                  <option value="import_export">{tr(lang, 'Import/Export', 'استيراد/تصدير', 'Import/Export')}</option>
                </select>
                <div className="flex items-center gap-1.5">
                  <select
                    value={newNaeIbs}
                    onChange={(e) => setNewNaeIbs(e.target.value as any)}
                    className="bg-white border border-slate-200 rounded px-2 py-1.5 text-xs"
                  >
                    <option value="19">19%</option>
                    <option value="23">23%</option>
                    <option value="26">26%</option>
                    <option value="exempt">{tr(lang, 'Exonéré', 'معفى', 'Exempt')}</option>
                  </select>
                  <button
                    type="submit"
                    className="px-2.5 py-1.5 bg-indigo-600 text-white rounded text-xs font-semibold"
                  >
                    OK
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {tr(lang, 'CA N-1 (DZD)', 'رقم الأعمال N-1 (DZD)', 'Prior Yr Turnover')}
              </label>
              <input
                type="number"
                value={draft.previousYearTurnover ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    previousYearTurnover: e.target.value ? Number(e.target.value) : null,
                  })
                }
                placeholder="ex: 8000000"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {tr(lang, 'CA Prév. N (DZD)', 'رقم الأعمال التقديري N', 'Est. Turnover N')}
              </label>
              <input
                type="number"
                value={draft.estimatedCurrentTurnover ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    estimatedCurrentTurnover: e.target.value ? Number(e.target.value) : null,
                  })
                }
                placeholder="ex: 5500000"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono"
              />
            </div>
          </div>
        </div>

        {/* Secondary Activities */}
        <div className="pt-2">
          <p className="text-xs font-medium text-slate-600 mb-1.5">
            {tr(
              lang,
              'Activités secondaires (détecte automatiquement les taux IBS multiples)',
              'الأنشطة الثانوية (تكتشف تلقائياً معدلات IBS المتعددة)',
              'Secondary Activities (automatically detects multiple IBS rates)'
            )}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {naeCatalog
              .filter((a) => a.code !== draft.mainActivity.code)
              .map((act) => {
                const selected = (draft.secondaryActivities || []).some((s) => s.code === act.code);
                return (
                  <button
                    key={act.code}
                    type="button"
                    onClick={() => toggleSecondaryActivity(act)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                      selected
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {act.code} · {act.labelFr.slice(0, 34)}
                  </button>
                );
              })}
          </div>
        </div>

        {/* Structural Flags & Payroll / SNC */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-4 border-t border-slate-100">
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Employeur (Salariés)', 'صاحب عمل (أجراء)', 'Employer (Employees)')}
            </label>
            <select
              value={draft.hasEmployees === null ? 'null' : String(draft.hasEmployees)}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  hasEmployees: e.target.value === 'null' ? null : e.target.value === 'true',
                })
              }
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
            >
              <option value="true">{tr(lang, 'Oui – Personnel salarié', 'نعم – مستخدمون أجراء', 'Yes – Salaried Staff')}</option>
              <option value="false">{tr(lang, 'Non – Aucun salarié', 'لا – بدون أجراء', 'No – No Employees')}</option>
              <option value="null">{tr(lang, 'À vérifier', 'للتحقق', 'To Verify')}</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {tr(lang, 'Effectif & N° Employeur CNAS', 'التعداد ورقم المشترك CNAS', 'Headcount & CNAS Employer No.')}
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                placeholder={tr(lang, 'Effectif', 'التعداد', 'Count')}
                value={draft.employeeCount ?? ''}
                onChange={(e) =>
                  setDraft({ ...draft, employeeCount: Number(e.target.value) || 0 })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono"
              />
              <input
                type="text"
                placeholder="N° CNAS"
                value={draft.cnasEmployerNumber || ''}
                onChange={(e) => setDraft({ ...draft, cnasEmployerNumber: e.target.value })}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono"
              />
            </div>
          </div>

          {(draft.legalForm === 'SNC' || draft.legalForm === 'SCS') && (
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {tr(lang, 'Option SNC/SCS (IRG vs IBS)', 'خيار شركة التضامن/التوصية (IRG مقابل IBS)', 'SNC/SCS Election (IRG vs IBS)')}
              </label>
              <select
                value={draft.sncIbsOption === null || draft.sncIbsOption === undefined ? 'null' : String(draft.sncIbsOption)}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    sncIbsOption: e.target.value === 'null' ? null : e.target.value === 'true',
                  })
                }
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
              >
                <option value="null">{tr(lang, 'À vérifier (Option non précisée)', 'للتحقق (الخيار غير محدد)', 'To Verify (Option unspecified)')}</option>
                <option value="false">{tr(lang, 'IRG entre les mains des associés (défaut)', 'IRG لدى الشركاء (افتراضي)', 'IRG on Partners (Default)')}</option>
                <option value="true">{tr(lang, 'Option irrévocable pour l’IBS', 'اختيار نهائي للخضوع لـ IBS', 'Irrevocable IBS Election')}</option>
              </select>
            </div>
          )}

          <div className="md:col-span-2 flex flex-wrap items-center gap-4 pt-3">
            {[
              { key: 'hasImports', label: tr(lang, 'Importations / Domiciliation', 'الاستيراد / التوطين البنكي', 'Imports / Bank Domiciliation') },
              { key: 'paysForeignServices', label: tr(lang, 'Prestataires étrangers (RAS)', 'مقدمو خدمات أجانب (RAS)', 'Foreign Providers (WHT)') },
              { key: 'ownsRealEstate', label: tr(lang, 'Biens immobiliers (Foncier/PV)', 'أملاك عقارية (عقاري/فوائض قيمة)', 'Real Estate Holdings') },
              { key: 'anadeCnacAngemExempt', label: tr(lang, 'Exonération ANADE / CNAC / ANGEM', 'إعفاء ANADE / CNAC / ANGEM', 'ANADE / CNAC / ANGEM Exemption') },
            ].map((flag) => (
              <label key={flag.key} className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean((draft as any)[flag.key])}
                  onChange={(e) => setDraft({ ...draft, [flag.key]: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                />
                {flag.label}
              </label>
            ))}
          </div>
        </div>
      </div>

      {/* Live Applicability Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {tr(
                lang,
                `Matrice Dynamique des Obligations Applicables (${draft.name})`,
                `المصفوفة الديناميكية للالتزامات المطبقة (${draft.name})`,
                `Dynamic Applicability Matrix (${draft.name})`
              )}
            </h3>
            <p className="text-xs text-slate-500">
              {tr(
                lang,
                'Évaluation en temps réel selon la forme juridique, le secteur NAE, le régime et les seuils LF.',
                'تقييم فوري حسب الشكل القانوني، نشاط NAE، النظام الجبائي وسقوف قانون المالية.',
                'Real-time evaluation by legal form, NAE activity sector, tax regime, and Finance Law thresholds.'
              )}
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={showNonApplicable}
              onChange={(e) => setShowNonApplicable(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600"
            />
            {tr(
              lang,
              `Afficher les obligations non applicables (${nonAppCount})`,
              `عرض الالتزامات غير المطبقة (${nonAppCount})`,
              `Show non-applicable obligations (${nonAppCount})`
            )}
            {user.role === 'admin' ? tr(lang, ' · Mode Admin', ' · وضع المدير', ' · Admin Mode') : ''}
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className={`w-full text-xs border-collapse ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="px-4 py-3 w-36">{tr(lang, 'Formulaire', 'الاستمارة', 'Form')}</th>
                <th className="px-4 py-3">{tr(lang, 'Intitulé & Base légale', 'التسمية والأساس القانوني', 'Title & Legal Basis')}</th>
                <th className="px-4 py-3 w-32">{tr(lang, 'Périodicité', 'الدورية', 'Frequency')}</th>
                <th className="px-4 py-3 w-48">{tr(lang, 'Statut d’applicabilité', 'حالة القابلية للتطبيق', 'Applicability')}</th>
                <th className="px-4 py-3">{tr(lang, 'Motifs / Conditions', 'الأسباب / الشروط', 'Reasons / Conditions')}</th>
                <th className="px-4 py-3 w-32 text-right">{tr(lang, 'Action', 'الإجراء', 'Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleEvaluations.map((ev) => (
                <tr key={ev.declarationCode} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-mono font-bold text-slate-900">
                    {ev.declarationCode}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">
                      {lang === 'ar' ? ev.definition.officialTitleAr || ev.definition.officialTitleFr : ev.definition.officialTitleFr}
                    </div>
                    <div className="text-[11px] text-slate-500">{ev.legalReference}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700 capitalize">
                    <div>{ev.definition.frequency}</div>
                    {ev.nextDueDate && (
                      <div className="text-[11px] font-mono text-slate-500">{ev.nextDueDate}</div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {ev.state === 'applicable' ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        {tr(lang, 'Applicable', 'مطبق', 'Applicable')}
                      </span>
                    ) : ev.state === 'to_verify' ? (
                      <span className="inline-flex items-center gap-1.5 text-amber-700 font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        {tr(lang, 'À vérifier – validation requise', 'للتحقق – مصادقة جبائية مطلوبة', 'To Verify – Review Required')}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-slate-400 font-medium">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        {tr(lang, 'Non applicable', 'غير معني', 'Not Applicable')}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600 space-y-1">
                    {ev.reasons.map((r, i) => (
                      <div key={i}>{r}</div>
                    ))}
                    {ev.missingConditions.map((m, i) => (
                      <div key={i} className="text-amber-700 font-medium">
                        {m}
                      </div>
                    ))}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {ev.state !== 'non_applicable' && (
                      <button
                        type="button"
                        onClick={() => onNavigateToDeclaration(ev.declarationCode)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 rounded-md font-semibold whitespace-nowrap"
                      >
                        <Sparkles className="w-3 h-3" />
                        {tr(lang, 'Ouvrir', 'فتح', 'Open')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
