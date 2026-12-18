import {
  AssetCategoryCode,
  DocumentVerificationStatus,
  ExpenseCategory,
  ExpenseClaimStatus,
  InventoryCategory,
  Language,
  LegalFormCode,
  PermissionCapability,
  TaxRegimeCode,
  UserRole,
} from '../types';

/**
 * Type-safe trilingual selector enforcing professional French, Arabic, and English copy.
 */
export function tr(lang: Language, fr: string, ar: string, en: string): string {
  if (lang === 'ar') return ar;
  if (lang === 'en') return en;
  return fr;
}

const LIASSE_TABLES_I18N: Array<{ fr: string; ar: string; en: string }> = [
  { fr: 'Tableau 01: Bilan Actif', ar: 'الجدول 01: الميزانية - الأصول', en: 'Table 01: Balance Sheet (Assets)' },
  { fr: 'Tableau 02: Bilan Passif', ar: 'الجدول 02: الميزانية - الخصوم', en: 'Table 02: Balance Sheet (Liabilities & Equity)' },
  { fr: 'Tableau 03: Compte de Résultats (TCR)', ar: 'الجدول 03: جدول حسابات النتائج (TCR)', en: 'Table 03: Income Statement (TCR)' },
  { fr: 'Tableau 04: Flux de Trésorerie (TFT)', ar: 'الجدول 04: جدول تدفقات الخزينة (TFT)', en: 'Table 04: Cash Flow Statement (TFT)' },
  { fr: 'Tableau 05: Variation des Capitaux Propres', ar: 'الجدول 05: جدول تغير رؤوس الأموال الخاصة', en: 'Table 05: Statement of Changes in Equity' },
  { fr: 'Tableau 06: Immobilisations', ar: 'الجدول 06: جدول التثبيتات', en: 'Table 06: Fixed Assets Schedule' },
  { fr: 'Tableau 07: Amortissements', ar: 'الجدول 07: جدول الاهتلاكات', en: 'Table 07: Depreciation Schedule' },
  { fr: 'Tableau 08: Pertes de Valeur', ar: 'الجدول 08: جدول خسائر القيمة', en: 'Table 08: Impairment Losses' },
  { fr: 'Tableau 09: Relevé des Créances', ar: 'الجدول 09: كشف الحقوق والذمم المدينة', en: 'Table 09: Receivables Schedule' },
  { fr: 'Tableau 10: Relevé des Dettes', ar: 'الجدول 10: كشف الديون والذمم الدائنة', en: 'Table 10: Payables Schedule' },
  { fr: 'Tableau 11: Détail Fiscalité (ERA)', ar: 'الجدول 11: تفاصيل الجباية وإعادة الإدماج (ERA)', en: 'Table 11: Tax Reconciliation (ERA)' },
  { fr: 'Tableau 12: Dividendes & Résultats', ar: 'الجدول 12: توزيع الأرباح والنتائج', en: 'Table 12: Dividends & Profit Allocation' },
  { fr: 'Tableau 13: Effectifs & Masse Salariale', ar: 'الجدول 13: التعداد وكتلة الأجور', en: 'Table 13: Headcount & Payroll Mass' },
  { fr: 'Déclaration G50 (Mensuelle)', ar: 'التصريح الشهري G50', en: 'G50 Monthly Tax Return' },
  { fr: 'État 104 (Honoraires)', ar: 'كشف 104 (الأتعاب والزبائن)', en: 'Statement 104 (Fees & Clients)' },
  { fr: 'Bilan Fiscal G09', ar: 'الميزانية الجبائية G09', en: 'G09 Fiscal Balance Sheet' },
  { fr: 'DAS (Déclaration Annuelle des Salaires)', ar: 'التصريح السنوي للأجور (DAS / G29)', en: 'Annual Payroll Declaration (DAS)' },
];

export function getLiasseTableTitle(index: number, lang: Language): string {
  const item = LIASSE_TABLES_I18N[index];
  if (!item) return `Tableau ${index + 1}`;
  return item[lang] || item.fr;
}

const ASSET_CATEGORY_LABELS_I18N: Record<AssetCategoryCode, { fr: string; ar: string; en: string }> = {
  '204': {
    fr: 'Logiciels informatiques & assimilés (204)',
    ar: 'برمجيات المعلوماتية وما شابهها (204)',
    en: 'Software & Intangible Licenses (204)',
  },
  '211': {
    fr: 'Terrains (211 · non amortissable)',
    ar: 'الأراضي (211 · غير قابلة للاهتلاك)',
    en: 'Land (211 · Non-depreciable)',
  },
  '213': {
    fr: 'Constructions & bâtiments (213)',
    ar: 'البناءات والمباني (213)',
    en: 'Buildings & Constructions (213)',
  },
  '215': {
    fr: 'Installations techniques, matériel & outillage (215)',
    ar: 'المنشآت التقنية والمعدات والأدوات الصناعية (215)',
    en: 'Plant, Machinery & Industrial Equipment (215)',
  },
  '218': {
    fr: 'Matériel de transport, bureau & informatique (218)',
    ar: 'معدات النقل والمكتب والإعلام الآلي (218)',
    en: 'Vehicles, Office & IT Equipment (218)',
  },
};

export function getAssetCategoryLabel(code: AssetCategoryCode, lang: Language): string {
  return ASSET_CATEGORY_LABELS_I18N[code]?.[lang] || code;
}

const INVENTORY_CATEGORY_LABELS_I18N: Record<InventoryCategory, { fr: string; ar: string; en: string }> = {
  merchandise: {
    fr: 'Marchandises (30 / 380 / 600)',
    ar: 'البضائع (30 / 380 / 600)',
    en: 'Merchandise (30 / 380 / 600)',
  },
  raw_material: {
    fr: 'Matières premières (31 / 381 / 601)',
    ar: 'المواد الأولية واللوازم (31 / 381 / 601)',
    en: 'Raw Materials (31 / 381 / 601)',
  },
  supplies: {
    fr: 'Autres approvisionnements (32 / 382 / 602)',
    ar: 'التموينات الأخرى (32 / 382 / 602)',
    en: 'Consumables & Supplies (32 / 382 / 602)',
  },
  finished_goods: {
    fr: 'Produits finis (355 / 724)',
    ar: 'المنتجات المصنعة (355 / 724)',
    en: 'Finished Goods (355 / 724)',
  },
};

export function getInventoryCategoryLabel(cat: InventoryCategory, lang: Language): string {
  return INVENTORY_CATEGORY_LABELS_I18N[cat]?.[lang] || cat;
}

const EXPENSE_CATEGORY_LABELS_I18N: Record<ExpenseCategory, { fr: string; ar: string; en: string }> = {
  transport_mileage: {
    fr: 'Déplacements, carburant & indemnités km',
    ar: 'التنقلات والوقود وتعويضات الكيلومتراج',
    en: 'Travel, Fuel & Mileage Allowance',
  },
  meals_entertainment: {
    fr: 'Repas d’affaires & réceptions',
    ar: 'وجبات العمل والاستقبالات',
    en: 'Business Meals & Hospitality',
  },
  lodging: {
    fr: 'Hébergement & hôtellerie mission',
    ar: 'الإيواء والفندقة أثناء المهام',
    en: 'Mission Lodging & Hotels',
  },
  supplies: {
    fr: 'Fournitures & petit matériel',
    ar: 'لوازم المكتب والمعدات الصغيرة',
    en: 'Office Supplies & Minor Equipment',
  },
  telecom: {
    fr: 'Télécoms, internet & affranchissement',
    ar: 'الاتصالات والإنترنت والمصاريف البريدية',
    en: 'Telecom, Internet & Postage',
  },
  other: {
    fr: 'Autres frais professionnels remboursables',
    ar: 'مصاريف مهنية أخرى قابلة للتعويض',
    en: 'Other Reimbursable Business Expenses',
  },
};

export function getExpenseCategoryLabel(cat: ExpenseCategory, lang: Language): string {
  return EXPENSE_CATEGORY_LABELS_I18N[cat]?.[lang] || cat;
}

const EXPENSE_STATUS_LABELS_I18N: Record<ExpenseClaimStatus, { fr: string; ar: string; en: string }> = {
  draft: { fr: 'Brouillon', ar: 'مسودة', en: 'Draft' },
  submitted: { fr: 'Soumise', ar: 'مقدمة للمراجعة', en: 'Submitted' },
  policy_flagged: { fr: 'Alerte politique', ar: 'تنبيه سياسة المصاريف', en: 'Policy Flagged' },
  approved: { fr: 'Approuvée', ar: 'معتمدة', en: 'Approved' },
  rejected: { fr: 'Rejetée', ar: 'مرفوضة', en: 'Rejected' },
  reimbursed: { fr: 'Remboursée', ar: 'معوضة', en: 'Reimbursed' },
  posted_scf: { fr: 'Comptabilisée SCF', ar: 'مرحّلة محاسبياً (SCF)', en: 'Posted to SCF' },
};

export function getExpenseStatusLabel(status: ExpenseClaimStatus, lang: Language): string {
  return EXPENSE_STATUS_LABELS_I18N[status]?.[lang] || status;
}

const ROLE_LABELS_I18N: Record<
  UserRole,
  { fr: string; ar: string; en: string; descFr: string; descAr: string; descEn: string }
> = {
  admin: {
    fr: 'Associé / Administrateur Cabinet',
    ar: 'شريك / مدير مكتب المحاسبة',
    en: 'Managing Partner / Firm Admin',
    descFr: 'Accès complet : dossiers clients, validation SCF, notes de frais, audit et configuration IA.',
    descAr: 'صلاحيات كاملة: ملفات الزبائن، اعتماد القيود، مصاريف الموظفين، سجل التدقيق وإعدادات الذكاء الاصطناعي.',
    descEn: 'Full access: client dossiers, SCF posting approval, expense claims, audit trail, and AI configuration.',
  },
  accountant: {
    fr: 'Expert / Comptable Senior',
    ar: 'محاسب رئيسي / خبير محاسبي',
    en: 'Senior Accountant',
    descFr: 'Tenue complète des écritures, validation, gestion des dossiers, approbation & comptabilisation des frais.',
    descAr: 'مسك شامل للقيود المحاسبية، المصادقة، تسيير الملفات، واعتماد وترحيل مصاريف الموظفين.',
    descEn: 'Full bookkeeping, entry approval, dossier management, and expense claim approval & SCF posting.',
  },
  reviewer: {
    fr: 'Chef de mission / Réviseur',
    ar: 'رئيس مهمة / مراجع حسابات',
    en: 'Engagement Manager / Reviewer',
    descFr: 'Supervision, approbation des écritures et notes de frais, commentaires et piste d’audit.',
    descAr: 'الإشراف والمراجعة، اعتماد القيود ومصاريف الموظفين، التعليقات والاطلاع على سجل التدقيق.',
    descEn: 'Supervision, journal & expense approval, review threads, and audit trail inspection.',
  },
  bookkeeper: {
    fr: 'Collaborateur / Opérateur Saisie',
    ar: 'معاون محاسب / مكلف بالإدخال',
    en: 'Bookkeeper / Entry Clerk',
    descFr: 'Saisie des pièces, écritures brouillon, soumission et comptabilisation des frais validés.',
    descAr: 'إدخال الوثائق، تحضير مسودات القيود، تقديم وترحيل المصاريف المصادق عليها.',
    descEn: 'Document capture, draft entries, expense submission, and posting of approved claims.',
  },
  client: {
    fr: 'Dirigeant / Client Dossier',
    ar: 'المسيّر / صاحب الملف',
    en: 'Client Executive',
    descFr: 'Consultation du dossier, dépôt de notes de frais et échanges directs avec le cabinet.',
    descAr: 'الاطلاع على الملف المحاسبي، إيداع مصاريف المهام والتواصل المباشر مع المكتب.',
    descEn: 'Read-only dossier access, expense submission, and direct collaboration with the firm.',
  },
  auditor: {
    fr: 'Commissaire aux comptes / Auditeur',
    ar: 'محافظ الحسابات / مدقق خارجي',
    en: 'Statutory / External Auditor',
    descFr: 'Lecture seule intégrale avec accès complet aux journaux, pièces et piste d’audit immuable.',
    descAr: 'قراءة شاملة فقط مع وصول كامل لليوميات والوثائق وسجل التدقيق غير القابل للتعديل.',
    descEn: 'Strict read-only access to all journals, source documents, and the tamper-evident audit trail.',
  },
  employee: {
    fr: 'Salarié (Notes de frais)',
    ar: 'موظف (مصاريف المهام)',
    en: 'Employee (Expense Claims)',
    descFr: 'Soumission de notes de frais avec justificatifs et commentaires.',
    descAr: 'تقديم طلبات تعويض المصاريف مع الوثائق الثبوتية والتعليقات.',
    descEn: 'Submit expense claims with supporting receipts and collaboration notes.',
  },
};

export function getRoleLabel(role: UserRole, lang: Language): string {
  const r = ROLE_LABELS_I18N[role];
  return r ? r[lang] : role;
}

const CAPABILITY_LABELS_I18N: Record<PermissionCapability, { fr: string; ar: string; en: string }> = {
  'entries:read': { fr: 'Lecture écritures & journaux', ar: 'قراءة القيود واليوميات', en: 'Read entries & journals' },
  'entries:write': { fr: 'Saisie & modification écritures', ar: 'إدخال وتعديل القيود', en: 'Create & edit entries' },
  'entries:approve': { fr: 'Validation définitive écritures', ar: 'الاعتماد النهائي للقيود', en: 'Confirm & post entries' },
  'expenses:submit': { fr: 'Soumission notes de frais', ar: 'تقديم مصاريف الموظفين', en: 'Submit expense claims' },
  'expenses:approve': { fr: 'Approbation / rejet frais & barèmes', ar: 'اعتماد/رفض المصاريف والسياسات', en: 'Approve/reject claims & policy' },
  'expenses:post': { fr: 'Comptabilisation SCF des frais', ar: 'ترحيل المصاريف للنظام المحاسبي', en: 'Post expenses to SCF' },
  'dossiers:manage': { fr: 'Création & gestion dossiers clients', ar: 'إنشاء وإدارة ملفات الزبائن', en: 'Manage client dossiers' },
  'comments:write': { fr: 'Commentaires & annotations', ar: 'كتابة التعليقات والملاحظات', en: 'Post review comments' },
  'audit:read': { fr: 'Piste d’audit SHA-256 & export', ar: 'سجل التدقيق SHA-256 والتصدير', en: 'Inspect & export SHA-256 audit' },
  'settings:ai': { fr: 'Configuration moteurs IA & règles', ar: 'إعدادات الذكاء الاصطناعي والقواعد', en: 'Configure AI & rule engines' },
};

export function getCapabilityLabel(cap: PermissionCapability, lang: Language): string {
  return CAPABILITY_LABELS_I18N[cap]?.[lang] || cap;
}

const WORKFLOW_STATUS_LABELS_I18N: Record<string, { fr: string; ar: string; en: string }> = {
  'Non applicable': { fr: 'Non applicable', ar: 'غير معني', en: 'Not Applicable' },
  'À vérifier': { fr: 'À vérifier', ar: 'للمراجعة والتحقق', en: 'To Verify' },
  'Brouillon': { fr: 'Brouillon', ar: 'مسودة', en: 'Draft' },
  'En préparation': { fr: 'En préparation', ar: 'قيد التحضير', en: 'In Preparation' },
  'En attente de validation': { fr: 'En attente de validation', ar: 'في انتظار المصادقة', en: 'Pending Validation' },
  'À corriger': { fr: 'À corriger', ar: 'يستوجب التصحيح', en: 'Needs Correction' },
  'Validée': { fr: 'Validée', ar: 'مصادق عليه', en: 'Validated' },
  'Prête au dépôt': { fr: 'Prête au dépôt', ar: 'جاهز للإيداع', en: 'Ready to File' },
  'Déposée': { fr: 'Déposée', ar: 'مودع', en: 'Filed' },
  'En retard': { fr: 'En retard', ar: 'متأخر', en: 'Overdue' },
  'Archivée': { fr: 'Archivée', ar: 'مؤرشف', en: 'Archived' },
};

export function getWorkflowStatusLabel(status: string, lang: Language): string {
  return WORKFLOW_STATUS_LABELS_I18N[status]?.[lang] || status;
}

const LEGAL_FORM_LABELS_I18N: Record<LegalFormCode, { fr: string; ar: string; en: string }> = {
  EI: {
    fr: 'Entreprise individuelle (Personne physique)',
    ar: 'مؤسسة فردية (شخص طبيعي)',
    en: 'Sole Proprietorship (Individual)',
  },
  AUTO_ENTREPRENEUR: {
    fr: 'Auto-entrepreneur',
    ar: 'المقاول الذاتي',
    en: 'Self-Employed (Auto-Entrepreneur)',
  },
  PROF_LIBERALE: {
    fr: 'Profession libérale / Activité non commerciale (BNC)',
    ar: 'مهنة حرة / نشاط غير تجاري (BNC)',
    en: 'Liberal Profession / Non-Commercial (BNC)',
  },
  EXPLOITANT_AGRICOLE: {
    fr: 'Exploitation agricole / Élevage',
    ar: 'مستثمرة فلاحية / تربية المواشي',
    en: 'Agricultural / Livestock Holding',
  },
  EURL: {
    fr: 'EURL (Entreprise Unipersonnelle à Responsabilité Limitée)',
    ar: 'شركة ذات مسؤولية محدودة بشخص وحيد (EURL)',
    en: 'Single-Member LLC (EURL)',
  },
  SARL: {
    fr: 'SARL (Société à Responsabilité Limitée)',
    ar: 'شركة ذات مسؤولية محدودة (SARL)',
    en: 'Limited Liability Company (SARL)',
  },
  SPA: {
    fr: 'SPA / SAS (Société Par Actions)',
    ar: 'شركة ذات أسهم (SPA / SAS)',
    en: 'Joint-Stock Company (SPA / SAS)',
  },
  SNC: {
    fr: 'SNC (Société en Nom Collectif)',
    ar: 'شركة التضامن (SNC)',
    en: 'General Partnership (SNC)',
  },
  SCS: {
    fr: 'SCS (Société en Commandite Simple)',
    ar: 'شركة التوصية البسيطة (SCS)',
    en: 'Limited Partnership (SCS)',
  },
  SCA: {
    fr: 'SCA (Société en Commandite par Actions)',
    ar: 'شركة التوصية بالأسهم (SCA)',
    en: 'Partnership Limited by Shares (SCA)',
  },
  SUCCURSALE_ETRANGERE: {
    fr: 'Succursale / Établissement stable de société étrangère',
    ar: 'فرع شركة أجنبية / منشأة دائمة',
    en: 'Foreign Branch / Permanent Establishment',
  },
  BANQUE_ETAB_FINANCIER: {
    fr: 'Banque ou Établissement Financier',
    ar: 'بنك أو مؤسسة مالية',
    en: 'Bank or Financial Institution',
  },
  OTHER: {
    fr: 'Association / Coopérative / Autre entité légale',
    ar: 'جمعية / تعاونية / كيان قانوني آخر',
    en: 'Association / Cooperative / Other Entity',
  },
};

export function getLegalFormLabel(code: LegalFormCode, lang: Language): string {
  return LEGAL_FORM_LABELS_I18N[code]?.[lang] || code;
}

const TAX_REGIME_LABELS_I18N: Record<TaxRegimeCode, { fr: string; ar: string; en: string }> = {
  REEL: { fr: 'Régime du Réel Normal', ar: 'النظام الحقيقي العادي', en: 'Standard Real Regime' },
  REEL_SIMPLIFIE: { fr: 'Régime du Réel Simplifié', ar: 'النظام الحقيقي المبسط', en: 'Simplified Real Regime' },
  IFU: { fr: 'Impôt Forfaitaire Unique (IFU)', ar: 'الضريبة الجزافية الوحيدة (IFU)', en: 'Single Flat Tax (IFU)' },
  EXONERE_TEMPORAIRE: { fr: 'Exonéré temporairement (ANADE / ANDI)', ar: 'معفى مؤقتاً (وكالة دعم/استثمار)', en: 'Temporarily Exempt (ANADE / ANDI)' },
  IRG_AGRICOLE: { fr: 'Régime Agricole (IRG / Bénéfice agricole)', ar: 'النظام الفلاحي (IRG)', en: 'Agricultural Income Regime' },
  RETENUE_SOURCE_ETRANGERE: { fr: 'Retenue à la source — Prestataires étrangers (24% / 30%)', ar: 'اقتطاع من المصدر — المتعاملون الأجانب (24% / 30%)', en: 'Foreign Contractor Withholding Tax (24% / 30%)' },
  UNDETERMINED: { fr: 'Régime à déterminer / À vérifier', ar: 'نظام جبائي قيد التحديد / للمراجعة', en: 'Regime Undetermined / To Verify' },
};

export function getTaxRegimeLabel(code: TaxRegimeCode, lang: Language): string {
  return TAX_REGIME_LABELS_I18N[code]?.[lang] || code;
}

const DOC_STATUS_LABELS_I18N: Record<DocumentVerificationStatus, { fr: string; ar: string; en: string }> = {
  pending: { fr: 'En attente', ar: 'قيد الانتظار', en: 'Pending' },
  verified: { fr: 'Vérifié', ar: 'تم التحقق', en: 'Verified' },
  flagged: { fr: 'Anomalie', ar: 'تنبيه / خلل', en: 'Flagged' },
};

export function getDocStatusLabel(status: DocumentVerificationStatus, lang: Language): string {
  return DOC_STATUS_LABELS_I18N[status]?.[lang] || status;
}
