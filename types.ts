export type Language = 'fr' | 'ar' | 'en';

export enum EntryStatus {
  DRAFT = 'draft',
  CONFIRMED = 'confirmed',
}

export type SourceType = 'ocr' | 'pdf' | 'word' | 'excel' | 'voice' | 'text' | 'manual';

export type DocumentVerificationStatus = 'pending' | 'verified' | 'flagged';

export type JournalNature = 'achats' | 'ventes' | 'banque' | 'caisse' | 'divers' | 'reouverture';

export type JournalAutoMode = 'none' | 'auto_both' | 'auto_debit' | 'auto_credit';

export interface JournalDefinition {
  code: string;
  label: string;
  labelAr?: string;
  labelEn?: string;
  nature: JournalNature;
  autoMode?: JournalAutoMode;
  mainAccount?: string;
  closingDate?: string;
  folio?: number;
  isSystem?: boolean;
}

export interface JournalLine {
  id: string;
  accountCode: string;
  accountName: string;
  auxiliaryCode?: string;
  auxiliaryName?: string;
  invoiceRef?: string;
  dueDate?: string;
  lettrageCode?: string;
  lettrageDate?: string;
  debit: number;
  credit: number;
}

export type PaymentMethodType =
  | 'cheque'
  | 'virement'
  | 'especes'
  | 'carte_cib'
  | 'ccp'
  | 'effet'
  | 'prelevement'
  | 'a_terme'
  | 'autre';

export type PaymentJustificationStatus =
  | 'unjustified_47'
  | 'pending_verification'
  | 'justified_verified'
  | 'regularized_47';

export interface DocumentMetadata {
  documentType?: string;
  invoiceNumber?: string;
  supplierOrClient?: string;
  nif?: string;
  rc?: string;
  htAmount?: number;
  tvaRate?: number;
  tvaAmount?: number;
  timbreAmount?: number;
  ttcAmount?: number;
  currency?: string;
  paymentMethod?: PaymentMethodType | string;
  paymentReference?: string;
  hasSupportingDocument?: boolean;
}

export interface ValidationIssue {
  code: string;
  message: string;
  field: string;
}

export interface RuleValidationReport {
  valid: boolean;
  engine: string;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  passedChecks: string[];
  summary?: {
    totalDebit: number;
    totalCredit: number;
    tvaDeductible: number;
    tvaCollectee: number;
    cashAmount: number;
  };
}

interface OcrComparison {
  primaryEngine: string;
  primaryText: string;
  fallbackEngine: string;
  fallbackText: string;
  fallbackConfidence: number;
  similarityPercent: number;
}

export interface ParsedDocumentSummary {
  fileName: string;
  format: 'pdf' | 'excel' | 'word' | 'image';
  markdown: string;
  pages: number;
  tablesDetected: number;
  charCount: number;
  needsVisionOCR: boolean;
}

export interface StoredDocument {
  id: string;
  fileName: string;
  storedFileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  sourceType: SourceType;
  uploadedAt: string;
  verificationStatus: DocumentVerificationStatus;
  verifiedAt?: string;
  verifiedBy?: string;
  verificationNote?: string;
  extractedText?: string;
  parsedMarkdown?: string;
  documentMetadata?: DocumentMetadata;
  fileUrl: string;
  dossierId?: string;
  uploadedBy?: string;
}

export interface DocumentIntegrityResult {
  id: string;
  existsOnDisk: boolean;
  expectedSha256: string;
  actualSha256: string | null;
  intact: boolean;
  checkedAt: string;
}

export type AIProviderId = 'gemini' | 'ollama' | 'openai-compatible' | 'mock' | 'custom';
export type OcrProviderId = 'gemini-vision' | 'paddleocr' | 'tesseract' | 'mock';
export type SpeechProviderId = 'gemini-transcribe' | 'whisper' | 'mock';

interface AICapabilityMatrix {
  text: boolean;
  image: boolean;
  pdf: boolean;
  audio: boolean;
  structuredJson: boolean;
  toolCalling: boolean;
}

export interface AIModelProvenance {
  provider: AIProviderId;
  model: string;
  modelVersion?: string;
  timestamp: string;
  latencyMs: number;
  parameters?: Record<string, any>;
}

interface AIConfigSnapshot {
  aiProvider: AIProviderId;
  aiModel: string;
  aiFallbackModel: string;
  aiEndpoint: string;
  aiParameters: {
    temperature: number;
    maxTokens: number;
    timeoutMs: number;
    thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'OFF';
  };
  ocrProvider: OcrProviderId;
  paddleOcrUrl: string;
  tesseractLang: string;
  speechProvider: SpeechProviderId;
  whisperUrl: string;
  whisperModel: string;
  dbProvider: 'json' | 'postgres';
  storageProvider: 'local' | 's3-compatible';
  hasGeminiApiKey: boolean;
  hasOpenAiCompatApiKey: boolean;
  hasCustomAiApiKey: boolean;
  hasDatabaseUrl: boolean;
  hasS3Credentials: boolean;
}

export interface AIProvidersResponse {
  config: AIConfigSnapshot;
  capabilities: AICapabilityMatrix;
  health: {
    ai: { available: boolean; reason?: string; provider: string; model: string };
    ocr: { available: boolean; reason?: string; provider: string; endpoint?: string };
    speech: { available: boolean; reason?: string; provider: string; endpoint?: string };
  };
  availableProviders: Array<{
    id: AIProviderId;
    label: string;
    defaultModel: string;
    defaultEndpoint?: string;
    requiresEndpoint: boolean;
  }>;
}

export interface EvaluationRunReport {
  id: string;
  datasetVersion: string;
  split: string;
  provider: string;
  model: string;
  sampleCount: number;
  metrics: {
    accountCodeExactMatchRate: number;
    accountPrefixMatchRate: number;
    debitCreditBalanceAccuracy: number;
    amountExactMatchRate: number;
    pythonDgiComplianceRate: number;
  };
  createdAt: string;
}

export type EntryCorrectionType = 'direct_edit' | 'reversal' | 'negative_storno';

export interface JournalEntry {
  id: string;
  date: string;
  journalCode?: string;
  folioNumber?: number;
  isOpeningBalance?: boolean;
  correctionType?: EntryCorrectionType;
  correctedEntryId?: string;
  correctionReason?: string;
  description: string;
  lineReference?: string;
  paymentMethod?: PaymentMethodType | string;
  paymentReference?: string;
  justifyingDocumentId?: string;
  suspenseStatus?: 'none' | 'pending_47' | 'regularized_47';
  regularizedByEntryId?: string;
  regularizesEntryId?: string;
  targetRegularizationAccount?: string;
  lines: JournalLine[];
  status: EntryStatus;
  documentId?: string;
  documentUrl?: string;
  sourceType: SourceType;
  documentMetadata?: DocumentMetadata;
  ocrComparison?: OcrComparison;
  parsedMarkdown?: string;
  validation?: RuleValidationReport;
  modelProvenance?: AIModelProvenance;
}

export interface Contact {
  id: string;
  code?: string;
  name: string;
  type: 'client' | 'supplier';
  collectiveAccount?: string;
  nif?: string;
  balance: number;
  phone?: string;
  email?: string;
}

export interface AccountSCF {
  code: string;
  name: string;
  nameAr?: string;
  nameEn?: string;
  level?: 1 | 2 | 3 | 4;
  isSubAccount: boolean;
  supportsAuxiliary?: boolean;
  parentId?: string;
  description?: string;
  isSystem?: boolean;
}

export interface FinancialRatios {
  liquidity: number;
  solvability: number;
  profitability: number;
  workingCapital: number;
  debtRatio: number;
  ebitda: number;
  netMargin: number;
  returnOnEquity: number;
  currentRatio: number;
}

export interface LiasseRowItem {
  ref: string;
  label: string;
  code?: string;
  amount: number;
  previousAmount?: number;
  isTotal?: boolean;
  note?: string;
}

export interface LiasseData {
  bilanActif: Record<string, number>;
  bilanPassif: Record<string, number>;
  tcr: Record<string, number>;
  tft: Record<string, number>;
  tvcp: Record<string, number>;
  g50: Record<string, number>;
  tables?: Record<string, LiasseRowItem[]>;
  generatedAt?: string;
  summary: {
    totalActif: number;
    totalPassif: number;
    chiffreAffaires: number;
    resultatNet: number;
    tresorerieNette: number;
    tvaAPayer: number;
    precompteTva: number;
  };
}

export interface LedgerAuditReport {
  entriesChecked: number;
  totalErrors: number;
  totalWarnings: number;
  compliant: boolean;
  entryReports: Array<{
    entryId: string;
    description: string;
    date: string;
    validation: RuleValidationReport;
  }>;
  liasse: LiasseData;
}

export interface CompanyInfo {
  name: string;
  address: string;
  rc: string;
  nif: string;
  ai: string;
  nis: string;
  fiscalYear: string;
}

export type UserRole =
  | 'admin'
  | 'accountant'
  | 'reviewer'
  | 'bookkeeper'
  | 'client'
  | 'auditor'
  | 'employee';

export interface User {
  id: string;
  username: string;
  role: UserRole;
  displayName?: string;
  allowedDossiers?: string[];
}

export interface TranslationStrings {
  dashboard: string;
  journal: string;
  reports: string;
  financialAnalysis: string;
  balanceSheet: string;
  incomeStatement: string;
  ocrUpload: string;
  voiceInput: string;
  textInput: string;
  manualInput: string;
  confirm: string;
  edit: string;
  delete: string;
  addLine: string;
  save: string;
  recentEntries: string;
  scfCompliant: string;
  amount: string;
  description: string;
  account: string;
  debit: string;
  credit: string;
  language: string;
  uploadPrompt: string;
  voicePrompt: string;
  processing: string;
  noEntries: string;
  login: string;
  logout: string;
  username: string;
  password: string;
  cashFlow: string;
  export: string;
  contacts: string;
  settings: string;
  clients: string;
  suppliers: string;
  companyInfo: string;
  closeExercise: string;
  operations: string;
  journals: string;
  accountsBalance: string;
  scfAccounts: string;
  runAudit: string;
  verifyRules: string;
  documentsVault: string;
  attachDocument: string;
  verifyDocument: string;
  obligations: string;
  expenses: string;
  cabinet: string;
  assetsOps: string;
}

// ============================================================================
// Algerian Tax Declarations, G29/G30 Salary & CNRC Legal Reporting System
// ============================================================================

export type LegalFormCode =
  | 'EI'
  | 'AUTO_ENTREPRENEUR'
  | 'PROF_LIBERALE'
  | 'EXPLOITANT_AGRICOLE'
  | 'EURL'
  | 'SARL'
  | 'SPA'
  | 'SNC'
  | 'SCS'
  | 'SCA'
  | 'SUCCURSALE_ETRANGERE'
  | 'BANQUE_ETAB_FINANCIER'
  | 'OTHER';

export type SectorCategory =
  | 'commercial'
  | 'industrial_production'
  | 'services'
  | 'professional_bnc'
  | 'agricultural'
  | 'btph'
  | 'import_export'
  | 'tourism_thermalism'
  | 'banking_finance'
  | 'regulated_special';

export type TaxRegimeCode =
  | 'REEL'
  | 'REEL_SIMPLIFIE'
  | 'IFU'
  | 'IRG_AGRICOLE'
  | 'RETENUE_SOURCE_ETRANGERE'
  | 'EXONERE_TEMPORAIRE'
  | 'UNDETERMINED';

export type IncomeTaxCategory =
  | 'IBS'
  | 'IRG_BIC'
  | 'IRG_BNC'
  | 'IRG_AGRICOLE'
  | 'IFU'
  | 'MIXED'
  | 'UNDETERMINED';

export type VatStatus = 'assujetti' | 'non_assujetti' | 'exonere' | 'franchise' | 'unknown';
export type TaxOfficeType = 'DGE' | 'CDI' | 'CPI' | 'Inspection' | 'unknown';

export interface NaeActivityEntry {
  code: string;
  labelFr: string;
  labelAr?: string;
  sectorCategory: SectorCategory;
  ibsRateEligibility: 19 | 23 | 26 | 'exempt' | 'unknown';
  ifuExcluded: boolean;
  vatApplicableDefault: boolean;
  specialTaxes?: string[];
  isSystem?: boolean;
}

export interface CompanyProfile extends CompanyInfo {
  id: string;
  tradeName?: string;
  legalForm: LegalFormCode;
  wilaya: string;
  nin?: string;
  taxOfficeType: TaxOfficeType;
  jibayaticSubject: boolean | null;
  mainActivity: NaeActivityEntry;
  secondaryActivities: NaeActivityEntry[];
  establishmentDate: string;
  fiscalClosingDate: string; // MM-DD e.g. '12-31'
  taxRegime: TaxRegimeCode;
  incomeTaxCategory: IncomeTaxCategory;
  sncIbsOption?: boolean | null;
  previousYearTurnover?: number | null;
  estimatedCurrentTurnover?: number | null;
  vatStatus: VatStatus;
  hasEmployees: boolean | null;
  employeeCount?: number | null;
  cnasEmployerNumber?: string;
  cacobatphApplicable?: boolean;
  hasImports: boolean;
  hasExports: boolean;
  usesBankingDomiciliation?: boolean;
  ownsRealEstate: boolean;
  rentsCommercialProperty: boolean;
  distributesDividends?: boolean;
  paysForeignServices?: boolean;
  anadeCnacAngemExempt?: boolean;
  isBankOrFinancialInstitution?: boolean;
  updatedAt?: string;
}

export type DeclarationSubmenuCategory =
  | 'periodic'
  | 'annual'
  | 'ifu'
  | 'irg'
  | 'ibs'
  | 'tva'
  | 'clients_suppliers'
  | 'special'
  | 'salary_annual'
  | 'cnrc';

export type DeclarationFrequency = 'ponctuelle' | 'mensuelle' | 'trimestrielle' | 'annuelle';

export type ApplicabilityState = 'applicable' | 'non_applicable' | 'to_verify';

export type DeclarationWorkflowStatus =
  | 'Non applicable'
  | 'À vérifier'
  | 'Brouillon'
  | 'En préparation'
  | 'À corriger'
  | 'En attente de validation'
  | 'Validée'
  | 'Prête au dépôt'
  | 'Déposée'
  | 'Rejetée'
  | 'Archivée';

export interface DeclarationDefinition {
  code: string;
  officialTitleFr: string;
  officialTitleAr?: string;
  category: DeclarationSubmenuCategory;
  secondaryCategories?: DeclarationSubmenuCategory[];
  frequency: DeclarationFrequency;
  applicableLegalForms: LegalFormCode[] | 'ALL';
  applicableRegimes: TaxRegimeCode[] | 'ALL';
  requiredConditionsSummary: string;
  legalDeadlineRule: string;
  officialSourceUrl: string;
  officialReference: string;
  supportingDocuments: string[];
  calculationSummary: string;
  validationSummary: string;
  isActive: boolean;
  version: string;
}

export interface ApplicableObligationEvaluation {
  declarationCode: string;
  definition: DeclarationDefinition;
  state: ApplicabilityState;
  statusLabel: string; // 'Applicable' | 'Non applicable' | 'À vérifier – validation fiscale requise'
  reasons: string[];
  missingConditions: string[];
  nextDueDate?: string;
  ruleVersion: string;
  legalReference: string;
}

export interface DeclarationFieldMappingValue {
  fieldCode: string;
  labelFr: string;
  labelAr?: string;
  sourceKind:
    | 'scf_account'
    | 'period_movement'
    | 'document_metadata'
    | 'payroll'
    | 'company_profile'
    | 'tax_adjustment'
    | 'manual'
    | 'formula';
  sourceRef: string;
  formulaDescription: string;
  computedAmount: number;
  manualOverride?: number | null;
  textValue?: string;
  finalAmount: number;
  isManualRequired?: boolean;
  legalReference: string;
  validationNote?: string;
}

export interface DeclarationAdjustmentLine {
  id: string;
  type: 'reintegration' | 'deduction' | 'credit';
  label: string;
  legalReference: string;
  amount: number;
  source?: 'auto_rule' | 'manual';
}

export interface DeclarationStatusEvent {
  id: string;
  fromStatus?: DeclarationWorkflowStatus;
  toStatus: DeclarationWorkflowStatus;
  changedBy: string;
  changedAt: string;
  note?: string;
}

export interface TaxDeclarationInstance {
  id: string;
  entityId: string;
  declarationCode: string;
  fiscalYear: string;
  periodType: DeclarationFrequency;
  periodKey: string; // e.g. '2024', '2024-03', '2024-T1', 'creation'
  periodLabel: string;
  dueDate: string;
  status: DeclarationWorkflowStatus;
  applicabilityState: ApplicabilityState;
  applicabilityMessage: string;
  fields: DeclarationFieldMappingValue[];
  detailRows?: Array<Record<string, any>>;
  adjustments: DeclarationAdjustmentLine[];
  totals: {
    baseImposable: number;
    taxDue: number;
    creditsOrAdvances: number;
    netPayable: number;
    precompteOrCreditReportable: number;
  };
  validationErrors: ValidationIssue[];
  validationWarnings: ValidationIssue[];
  ruleVersion: string;
  legalReference: string;
  calculatedAt: string;
  aiAssistedModel?: string;
  approvedBy?: string;
  approvedAt?: string;
  filedAt?: string;
  receiptReference?: string;
  receiptDocumentId?: string;
  statusHistory: DeclarationStatusEvent[];
}

export interface EmployeeProfile {
  id: string;
  entityId: string;
  matricule: string;
  firstName: string;
  lastName: string;
  nin: string; // 18-digit NIN
  birthDate?: string;
  address: string;
  familyStatus: 'celibataire' | 'marie' | 'marie_enfants' | 'autre';
  employmentCategory: 'cadre' | 'maitrise' | 'execution' | 'dirigeant' | 'apprenti';
  jobTitle: string;
  hireDate: string;
  departureDate?: string;
  active: boolean;
}

export interface MonthlyPayrollRecord {
  id: string;
  entityId: string;
  employeeId: string;
  fiscalYear: string;
  month: number; // 1..12
  baseSalary: number;
  taxableBonuses: number;
  benefitsInKind: number;
  grossSalary: number;
  cnasEmployee9: number;
  taxableSalary: number;
  exemptAllowances: number;
  irgWithheld: number;
  netPaid: number;
}

export interface G30BeneficiarySummary {
  employee: EmployeeProfile;
  monthsWorked: number;
  annualBaseSalary: number;
  annualTaxableBonuses: number;
  annualBenefitsInKind: number;
  annualGrossSalary: number;
  annualCnasEmployee: number;
  annualTaxableSalary: number;
  annualExemptAllowances: number;
  annualIrgWithheld: number;
  annualNetPaid: number;
  missingFields: string[];
  duplicateWarning?: string;
}

export interface G29AnnualDeclarationPackage {
  id: string;
  entityId: string;
  fiscalYear: string;
  status: DeclarationWorkflowStatus;
  dueDate: string;
  beneficiaries: G30BeneficiarySummary[];
  totals: {
    employeeCount: number;
    totalGrossSalary: number;
    totalCnasEmployee: number;
    totalTaxableSalary: number;
    totalBenefitsInKind: number;
    totalExemptAllowances: number;
    totalIrgWithheld: number;
    totalNetPaid: number;
  };
  reconciliation: {
    ledgerAccount631: number;
    ledgerAccount442Irg: number;
    declaredPeriodicG50Irg: number;
    gapVs631: number;
    gapVs442: number;
    gapVsG50: number;
    reconciled: boolean;
    issues: ValidationIssue[];
  };
  ruleVersion: string;
  legalReference: string;
  calculatedAt: string;
  approvedBy?: string;
  approvedAt?: string;
  filedAt?: string;
  receiptReference?: string;
  statusHistory: DeclarationStatusEvent[];
}

export interface CnrcFinancialRow {
  ref: string;
  codeScf: string;
  labelFr: string;
  labelAr: string;
  brutN?: number;
  amortProvN?: number;
  netN: number;
  netN1: number;
  isTotal?: boolean;
}

export interface CnrcFilingPackage {
  id: string;
  entityId: string;
  fiscalYear: string;
  legalForm: LegalFormCode;
  isSubjectToCnrc: boolean;
  applicabilityReason: string;
  status: DeclarationWorkflowStatus;
  agType: 'AGO' | 'DECISION_ASSOCIE_UNIQUE';
  agDate: string;
  agLocation: string;
  attendeesSummary: string;
  bilanActif: CnrcFinancialRow[];
  bilanPassif: CnrcFinancialRow[];
  tcr: CnrcFinancialRow[];
  bankSpecificStatements?: {
    enabled: boolean;
    tft: CnrcFinancialRow[];
    tvcp: CnrcFinancialRow[];
    horsBilan: CnrcFinancialRow[];
    annexesNoteFr: string;
    annexesNoteAr: string;
  };
  profitAllocation: {
    netResult: number;
    priorRetained: number;
    legalReserve5Pct: number;
    dividendsDistributed: number;
    carriedForward: number;
  };
  pvMinutesFr: string;
  pvMinutesAr: string;
  reconciliationChecks: ValidationIssue[];
  accountantApprovedBy?: string;
  accountantApprovedAt?: string;
  representativeApprovedBy?: string;
  representativeApprovedAt?: string;
  filingDate?: string;
  cnrcReceiptNumber?: string;
  boalReference?: string;
  attachmentDocId?: string;
  ruleVersion: string;
  statusHistory: DeclarationStatusEvent[];
}

export interface RegulatoryRuleVersion {
  versionId: string;
  fiscalYear: string;
  effectiveDate: string;
  legalReference: string;
  ifuThresholdStandard: number;
  ifuThresholdAutoEntrepreneur: number;
  ifuRateGoods: number;
  ifuRateServices: number;
  ifuMinimumTax: number;
  ibsRates: {
    production: number;
    intermediate: number;
    commerceAndServices: number;
  };
  tvaRates: {
    normal: number;
    reduced: number;
  };
  cashCeilingDzd: number;
  tapAbolished: boolean;
  isActive: boolean;
  notes: string;
  updatedAt: string;
}

export interface RegulatoryReferenceDocument {
  id: string;
  title: string;
  authority: 'DGI' | 'CNRC' | 'MIN_COMMERCE' | 'JORADP' | 'AUTRE';
  linkedFormCodes: string[];
  sourceUrl: string;
  documentDate: string;
  fiscalYear: string;
  effectiveDate: string;
  verificationStatus: 'verified' | 'pending_verification' | 'outdated';
  version: string;
  isActive: boolean;
  notes?: string;
  uploadedFileName?: string;
  storedDocumentId?: string;
  updatedAt: string;
}

export interface TaxWorkspaceState {
  companies: CompanyProfile[];
  activeCompanyId: string;
  naeCatalog: NaeActivityEntry[];
  declarations: TaxDeclarationInstance[];
  employees: EmployeeProfile[];
  payrollRecords: MonthlyPayrollRecord[];
  g29Packages: G29AnnualDeclarationPackage[];
  cnrcFilings: CnrcFilingPackage[];
  regulatoryRules: RegulatoryRuleVersion[];
  regulatoryDocs: RegulatoryReferenceDocument[];
  declarationDefinitions?: DeclarationDefinition[];
}

// --- POINT 7: EMPLOYEE EXPENSE CLAIMS & POLICY ENFORCEMENT ---

export type ExpenseCategory =
  | 'transport_mileage'
  | 'meals_entertainment'
  | 'lodging'
  | 'supplies'
  | 'telecom'
  | 'other';

export type ExpenseClaimStatus =
  | 'draft'
  | 'submitted'
  | 'policy_flagged'
  | 'approved'
  | 'rejected'
  | 'reimbursed'
  | 'posted_scf';

export interface ExpensePolicyConfig {
  mileageRateDzdPerKm: number;
  dailyPerDiemMealDzd: number;
  dailyLodgingCapDzd: number;
  entertainmentMaxDzd: number;
  cashPaymentCeilingDzd: number;
  receiptRequiredAboveDzd: number;
  allowWeekendClaims: boolean;
  recoverableVatCategories: ExpenseCategory[];
}

export interface ExpensePolicyViolation {
  code: string;
  severity: 'blocking' | 'warning';
  message: string;
}

export interface ExpensePolicyCheckResult {
  compliant: boolean;
  hasBlocking: boolean;
  violations: ExpensePolicyViolation[];
}

export interface ExpenseClaim {
  id: string;
  dossierId: string;
  employeeId?: string;
  employeeName: string;
  department?: string;
  title: string;
  date: string;
  category: ExpenseCategory;
  expenseMode: 'receipt' | 'mileage' | 'per_diem';
  distanceKm?: number;
  mileageRateDzd?: number;
  daysCount?: number;
  perDiemRateDzd?: number;
  amountHt: number;
  tvaAmount: number;
  amountTtc: number;
  tvaRecoverable: boolean;
  paymentMethod: 'cash' | 'personal_card' | 'company_card';
  merchant?: string;
  notes?: string;
  documentId?: string;
  documentFileName?: string;
  policyCheck: ExpensePolicyCheckResult;
  status: ExpenseClaimStatus;
  submittedAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  reimbursedAt?: string;
  reimbursementRef?: string;
  postedEntryId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

// --- POINT 8: CABINET COLLABORATION, ISOLATED DOSSIERS, RBAC & AUDIT TRAIL ---

export type PermissionCapability =
  | 'entries:read'
  | 'entries:write'
  | 'entries:approve'
  | 'expenses:submit'
  | 'expenses:approve'
  | 'expenses:post'
  | 'dossiers:manage'
  | 'comments:write'
  | 'audit:read'
  | 'settings:ai';

export interface ClientDossierMeta {
  id: string;
  code: string;
  name: string;
  nif?: string;
  sector?: string;
  fiscalYear: string;
  assignedAccountant: string;
  memberUsernames?: string[];
  clientContactName?: string;
  clientContactEmail?: string;
  status: 'active' | 'review' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface IsolatedDossierLedger {
  entries: JournalEntry[];
  contacts: Contact[];
  accounts: AccountSCF[];
  journals: JournalDefinition[];
  company: CompanyInfo;
}

export interface CollaborationComment {
  id: string;
  dossierId: string;
  targetType: 'entry' | 'document' | 'expense' | 'dossier';
  targetId: string;
  targetLabel?: string;
  authorUsername: string;
  authorRole: UserRole;
  message: string;
  resolved: boolean;
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface AuditFieldChange {
  field: string;
  before: string;
  after: string;
}

export type AuditEntityType =
  | 'entry'
  | 'document'
  | 'expense'
  | 'dossier'
  | 'comment'
  | 'settings'
  | 'auth';

export type AuditActionType =
  | 'created'
  | 'updated'
  | 'confirmed'
  | 'approved'
  | 'rejected'
  | 'reimbursed'
  | 'posted_scf'
  | 'deleted'
  | 'commented'
  | 'resolved_comment'
  | 'switched_dossier';

export interface AuditTrailEvent {
  id: string;
  sequence: number;
  dossierId: string;
  entityType: AuditEntityType;
  entityId: string;
  entityLabel?: string;
  action: AuditActionType;
  actorUsername: string;
  actorRole: UserRole;
  timestamp: string;
  fieldChanges: AuditFieldChange[];
  note?: string;
  previousHash: string;
  eventHash: string;
  hmacSignature?: string;
  signatureVersion?: 'sha256-v1' | 'hmac-sha256-v1';
}

export interface CabinetWorkspaceState {
  activeDossierId: string;
  dossiers: ClientDossierMeta[];
  dossierLedgers: Record<string, IsolatedDossierLedger>;
  expensePolicy: ExpensePolicyConfig;
  expenseClaims: ExpenseClaim[];
  comments: CollaborationComment[];
  auditTrail: AuditTrailEvent[];
}

// --- POINT 6: FIXED ASSETS, PERPETUAL INVENTORY & MULTI-CURRENCY FX ---

export type AssetCategoryCode = '204' | '211' | '213' | '215' | '218';
export type DepreciationMethod = 'linear' | 'degressive';
type FixedAssetStatus = 'not_activated' | 'active' | 'fully_depreciated' | 'disposed';

export interface FixedAssetItem {
  id: string;
  dossierId: string;
  assetCode: string;
  barcode?: string;
  name: string;
  categoryCode: AssetCategoryCode;
  assetAccountCode: string;
  depreciationAccountCode: string;
  acquisitionDate: string;
  serviceStartDate?: string; // Empty until asset is activated / put into service
  activatedAt?: string;
  acquisitionCost: number;
  residualValue: number;
  usefulLifeYears: number;
  method: DepreciationMethod;
  status: FixedAssetStatus;
  postedPeriods: string[]; // e.g. ['2025-01', '2025-02']
  acquisitionEntryId?: string;
  disposalDate?: string;
  disposalProceeds?: number;
  disposalEntryId?: string;
  lastPhysicalCountDate?: string;
  physicalVerificationStatus?: 'unverified' | 'verified' | 'missing';
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DepreciationScheduleLine {
  periodKey: string; // 'YYYY-MM'
  openingNbv: number;
  monthlyCharge: number;
  accumulatedAfter: number;
  closingNbv: number;
  alreadyPosted: boolean;
}

export type InventoryCategory =
  | 'merchandise'
  | 'raw_material'
  | 'supplies'
  | 'finished_goods';

export type InventoryValuationMethod = 'cmp' | 'fifo';

export interface InventorySku {
  id: string;
  dossierId: string;
  skuCode: string;
  barcode?: string;
  name: string;
  category: InventoryCategory;
  unit: string;
  valuationMethod: InventoryValuationMethod;
  minStockAlert: number;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryMovement {
  id: string;
  dossierId: string;
  skuId: string;
  date: string;
  type: 'in' | 'out' | 'adjustment';
  quantity: number;
  unitCostDzd: number;
  totalCostDzd: number;
  reference?: string;
  counterparty?: string;
  notes?: string;
  postedEntryId?: string;
  createdAt: string;
}

export interface InventorySkuValuationSummary {
  sku: InventorySku;
  quantityOnHand: number;
  weightedAvgUnitCost: number;
  totalStockValueDzd: number;
  totalInQty: number;
  totalOutQty: number;
  totalCogsDzd: number;
  lowStock: boolean;
  fifoLots: Array<{ date: string; qtyRemaining: number; unitCostDzd: number }>;
}

export type CurrencyCode = 'DZD' | 'EUR' | 'USD' | 'GBP' | 'AED' | 'MAD' | 'TND' | 'CNY';

export interface FxRateEntry {
  currency: Exclude<CurrencyCode, 'DZD'>;
  rateToDzd: number;
  effectiveDate: string;
  source: string;
}

export interface FxInvoiceItem {
  id: string;
  dossierId: string;
  invoiceNumber: string;
  direction: 'receivable' | 'payable';
  counterpartyName: string;
  counterpartyAccount: string; // 411 or 401
  offsetAccountCode: string; // e.g. 700/706 or 600/622
  currency: Exclude<CurrencyCode, 'DZD'>;
  issueDate: string;
  dueDate: string;
  foreignAmount: number;
  paidForeignAmount: number;
  bookingRate: number;
  bookedDzdAmount: number;
  status: 'open' | 'partial' | 'settled';
  bookingEntryId?: string;
  settlements: Array<{
    id: string;
    date: string;
    foreignAmount: number;
    settlementRate: number;
    settledDzd: number;
    fxGainOrLossDzd: number;
    entryId?: string;
  }>;
  lastRevaluedAt?: string;
  lastRevaluationRate?: number;
  createdAt: string;
  updatedAt: string;
}

export interface FxRevaluationPreviewRow {
  invoiceId: string;
  invoiceNumber: string;
  direction: 'receivable' | 'payable';
  counterpartyName: string;
  currency: Exclude<CurrencyCode, 'DZD'>;
  openForeignAmount: number;
  bookingRate: number;
  closingRate: number;
  bookedOpenDzd: number;
  revaluedDzd: number;
  unrealizedFxDiffDzd: number; // positive = gain (766), negative = loss (666)
}

export interface OpeningInvoiceItem {
  id: string;
  dossierId: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  direction: 'receivable' | 'payable';
  accountCode: string; // e.g. 411 or 401
  auxiliaryCode: string;
  auxiliaryName: string;
  originalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: 'unpaid' | 'partial' | 'settled';
  openingEntryId?: string;
  settlementEntryIds?: string[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BankStatementLine {
  id: string;
  dossierId: string;
  bankAccountCode: string; // e.g. '512'
  date: string;
  reference: string;
  label: string;
  debit: number; // Outflow on bank statement (corresponds to Credit on 512)
  credit: number; // Inflow on bank statement (corresponds to Debit on 512)
  reconciled: boolean;
  matchedEntryId?: string;
  matchedLineId?: string;
  paymentMethod?: PaymentMethodType | string;
  paymentReference?: string;
  justifyingDocumentId?: string;
  justificationStatus?: 'missing' | 'pending_verification' | 'verified';
}

interface BankReconciliationSnapshot {
  id: string;
  dossierId: string;
  bankAccountCode: string;
  statementDate: string;
  statementClosingBalance: number;
  accountingClosingBalance: number;
  reconciledAt: string;
  preparedBy: string;
  notes?: string;
}

export interface PhysicalCountLine {
  targetId: string;
  code: string;
  barcode?: string;
  name: string;
  bookQty: number;
  countedQty: number;
  varianceQty: number;
  unitCostDzd: number;
  varianceDzd: number;
}

export interface PhysicalInventoryCountSession {
  id: string;
  dossierId: string;
  date: string;
  scope: 'inventory' | 'assets';
  reference: string;
  lines: PhysicalCountLine[];
  status: 'draft' | 'posted';
  adjustmentEntryId?: string;
  createdAt: string;
}

export interface DlgIntegrationBatch {
  id: string;
  dossierId: string;
  source: 'pc_paie' | 'dlg_com' | 'auto_engine';
  fileName?: string;
  period: string;
  entryCount: number;
  totalDebit: number;
  importedAt: string;
  entryIds: string[];
  notes?: string;
}

export interface FiscalYearRecord {
  year: string;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt?: string;
  closingEntryId?: string;
  openingCarryForwardEntryId?: string;
  notes?: string;
}

export interface AssetsInventoryFxWorkspaceState {
  assets: FixedAssetItem[];
  skus: InventorySku[];
  movements: InventoryMovement[];
  fxRates: FxRateEntry[];
  fxInvoices: FxInvoiceItem[];
  openingInvoices?: OpeningInvoiceItem[];
  bankStatementLines?: BankStatementLine[];
  bankReconciliations?: BankReconciliationSnapshot[];
  physicalCounts?: PhysicalInventoryCountSession[];
  dlgBatches?: DlgIntegrationBatch[];
  fiscalYears?: FiscalYearRecord[];
}
