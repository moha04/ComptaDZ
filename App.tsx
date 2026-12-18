import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccountSCF,
  AssetsInventoryFxWorkspaceState,
  CabinetWorkspaceState,
  CollaborationComment,
  CompanyInfo,
  Contact,
  EntryStatus,
  FinancialRatios,
  JournalDefinition,
  JournalEntry,
  Language,
  LedgerAuditReport,
  LiasseData,
  StoredDocument,
  TaxWorkspaceState,
  User,
} from './types';
import { LIASSE_TABLES, TRANSLATIONS } from './constants';
import {
  OFFICIAL_SCF_ACCOUNTS,
  SCF_LEGAL_REFERENCE,
  getScfAccountLabel,
  mergeWithOfficialScfAccounts,
} from './data/scfChartOfAccounts';
import { EntryEditor } from './components/EntryEditor';
import { Login } from './components/Login';
import { CashFlowChart } from './components/CashFlowChart';
import { DocumentPipelinePanel } from './components/DocumentPipelinePanel';
import { VoiceCapturePanel } from './components/VoiceCapturePanel';
import { DocumentVerificationModal } from './components/DocumentVerificationModal';
import { AdminModelSettingsPanel } from './components/AdminModelSettingsPanel';
import { FinancialAnalysisPanel } from './components/FinancialAnalysisPanel';
import { JournalsManagerPanel } from './components/JournalsManagerPanel';
import { AccountsBalancePanel } from './components/AccountsBalancePanel';
import { AuxiliariesPanel } from './components/AuxiliariesPanel';
import { ObligationsHubPanel } from './components/ObligationsHubPanel';
import { ExpenseClaimsPanel } from './components/ExpenseClaimsPanel';
import { AssetsInventoryFxPanel } from './components/AssetsInventoryFxPanel';
import { CabinetCollaborationPanel } from './components/CabinetCollaborationPanel';
import { EntryCorrectionModal } from './components/EntryCorrectionModal';
import { FolioEntryWorkbench } from './components/FolioEntryWorkbench';
import { AutoAssetCardModal } from './components/InlineCreateModals';
import { ReconciliationAndAuditPanel } from './components/ReconciliationAndAuditPanel';
import { ReportsPrintClosingPanel } from './components/ReportsPrintClosingPanel';
import { DlgIntegrationsPanel } from './components/DlgIntegrationsPanel';
import { AppHeader } from './components/AppHeader';
import { AppSidebar } from './components/AppSidebar';
import { AppBanner } from './components/AppBanner';
import { CollaborationCommentModal } from './components/CollaborationCommentModal';
import { ensureEntryWritePermission } from './utils/permissionGuards';
import {
  computeFinancialAnalysis,
  getLiasseTableRowsFallback,
} from './utils/financialAnalysis';
import {
  DEFAULT_JOURNALS,
  DetectedAssetFromEntry,
  detectFixedAssetAccountsInEntry,
  getJournalDisplayLabel,
  inferJournalCode,
  mergeWithDefaultJournals,
  normalizeContactsWithCodes,
} from './utils/accountingBooks';
import {
  getExpenseStatusLabel,
  getLiasseTableTitle,
  tr,
} from './utils/i18n';
import {
  buildRegularizationEntryFrom47,
  findMatchingAccount47EntriesForDocument,
  getPaymentMethodLabel,
  isAccount47Code,
} from './utils/paymentJustificationEngine';
import {
  apiFetch,
  clearAuthToken,
  downloadAuthenticatedFile,
  getAuthToken,
  registerUnauthorizedHandler,
  setActiveDossierId,
} from './services/apiClient';
import {
  analyzeAccountingInput,
  auditLedgerWithPython,
  computeLiasseWithPython,
  verifyEntriesWithPython,
} from './services/geminiService';
import {
  deleteStoredDocument,
  loadServerState,
  storeJustifyingDocument,
  syncServerState,
} from './services/documentVaultService';
import {
  createDefaultTaxWorkspace,
  loadTaxWorkspace,
  normalizeTaxWorkspace,
  syncTaxWorkspace,
} from './services/taxWorkspaceService';
import {
  loadCabinetWorkspace,
  saveExpenseClaimOnServer,
  syncCabinetWorkspace,
  transitionExpenseClaimOnServer,
  verifyServerAuditChain,
} from './services/cabinetWorkspaceService';
import {
  loadOpsWorkspace,
  syncOpsWorkspace,
} from './services/assetsOpsService';
import { createDefaultAssetsInventoryFxWorkspace, round2 } from './utils/assetsInventoryFxEngine';
import {
  addCollaborationComment,
  createDefaultCabinetWorkspace,
  createIsolatedClientDossier,
  exportAuditTrailToCsv,
  hasPermission,
  resolveCollaborationComment,
  switchCabinetDossier,
} from './utils/governanceEngine';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Archive,
  ArrowDownToLine,
  BookMarked,
  BookOpen,
  Boxes,
  Download,
  FileCheck,
  FileSpreadsheet,
  FileText,
  FolderArchive,
  Landmark,
  LayoutDashboard,
  Link2,
  Loader2,
  MessageSquare,
  Paperclip,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  Users,
  Wrench,
} from 'lucide-react';

const DEFAULT_ACCOUNTS: AccountSCF[] = OFFICIAL_SCF_ACCOUNTS;

const DEFAULT_CONTACTS: Contact[] = normalizeContactsWithCodes([
  { id: '1', code: 'F0000001', name: 'SONELGAZ SPA', type: 'supplier', collectiveAccount: '401', balance: 25400, nif: '000116001234567' },
  { id: '2', code: 'F0000002', name: 'OOREDOO ALGERIE', type: 'supplier', collectiveAccount: '401', balance: 8500, nif: '000316001234568' },
  { id: '3', code: 'C0000001', name: 'SARL DISTRI DZ', type: 'client', collectiveAccount: '411', balance: 450000, nif: '000516001234569' },
]);

const getTextPresets = (lang: Language): string[] => {
  if (lang === 'ar') {
    return [
      'شراء بضائع من شركة أطلس (NIF 001916098765432) بمبلغ 150,000 دج خارج الرسم، TVA 19%، التسديد بشيك بنكي BNA.',
      'تسديد فاتورة سونلغاز بمبلغ 18,500 دج خارج الرسم + TVA 9% عن طريق التحويل البنكي.',
      'بيع بضائع للزبون شركة ديستري الجزائر: 240,000 دج خارج الرسم، TVA 19%، التحصيل نقداً مع طابع جبائي.',
    ];
  }
  if (lang === 'en') {
    return [
      'Purchase of merchandise from SARL Atlas (NIF 001916098765432) for 150,000 DZD excl. tax, VAT 19%, paid by BNA bank cheque.',
      'Payment of Sonelgaz utility invoice for 18,500 DZD excl. tax + VAT 9% via bank transfer.',
      'Sale of merchandise to client SARL Distri DZ: 240,000 DZD excl. tax, VAT 19%, collected in cash with fiscal stamp.',
    ];
  }
  return [
    'Achat de marchandises auprès de SARL Atlas (NIF 001916098765432) pour 150 000 DA HT, TVA 19%, règlement par chèque bancaire BNA.',
    'Paiement facture Sonelgaz de 18 500 DA HT + TVA 9% par virement bancaire.',
    'Vente de marchandises au client SARL Distri DZ : 240 000 DA HT, TVA 19%, encaissement en espèces avec timbre fiscal.',
  ];
};

type NavTab =
  | 'dashboard'
  | 'entries'
  | 'journals'
  | 'balances'
  | 'documents'
  | 'expenses'
  | 'assets_ops'
  | 'reconciliation'
  | 'reports'
  | 'financial_closing'
  | 'obligations'
  | 'dlg_integrations'
  | 'analysis'
  | 'scf'
  | 'contacts'
  | 'cabinet'
  | 'settings';

const SESSION_USER_KEY = 'comptadz_session_user';

const App: React.FC = () => {
  const [lang, setLang] = useState<Language>('fr');
  const [user, setUser] = useState<User | null>(() => {
    try {
      const savedUser = sessionStorage.getItem(SESSION_USER_KEY);
      const token = getAuthToken();
      if (!savedUser || !token) return null;
      return JSON.parse(savedUser) as User;
    } catch {
      return null;
    }
  });
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [documents, setDocuments] = useState<StoredDocument[]>([]);
  const [pendingEntries, setPendingEntries] = useState<JournalEntry[]>([]);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [entryMode, setEntryMode] = useState<'folios' | 'upload' | 'voice' | 'text' | 'manual'>('upload');
  const [folioInitialJournal, setFolioInitialJournal] = useState<string | undefined>(undefined);
  const [folioInitialSubMode, setFolioInitialSubMode] = useState<'folios' | 'opening'>('folios');
  const [correctionTarget, setCorrectionTarget] = useState<JournalEntry | null>(null);
  const [autoAssetTarget, setAutoAssetTarget] = useState<DetectedAssetFromEntry | null>(null);
  const [reportView, setReportView] = useState<number>(0);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [serverHydrated, setServerHydrated] = useState(false);

  // Text entry state
  const [textPrompt, setTextPrompt] = useState('');
  const [isAnalyzingText, setIsAnalyzingText] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);

  // Ledger search & filter
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerSourceFilter, setLedgerSourceFilter] = useState<string>('all');
  const [ledgerJournalFilter, setLedgerJournalFilter] = useState<string>('all');

  // Document Vault search & filter
  const [docSearch, setDocSearch] = useState('');
  const [docStatusFilter, setDocStatusFilter] = useState<string>('all');
  const vaultUploadRef = useRef<HTMLInputElement>(null);
  const [isUploadingVaultDoc, setIsUploadingVaultDoc] = useState(false);

  // Verification modal state
  const [inspectTarget, setInspectTarget] = useState<{
    entryId?: string;
    documentId?: string;
  } | null>(null);
  const [reconcilInitialSubTab, setReconcilInitialSubTab] = useState<
    'lettrage' | 'bank' | 'payments_47' | 'balance_check' | 'g50' | undefined
  >(undefined);
  const [pending47MatchNotice, setPending47MatchNotice] = useState<{
    doc: StoredDocument;
    matches: ReturnType<typeof findMatchingAccount47EntriesForDocument>;
  } | null>(null);

  // Python Liasse & Audit state
  const [liasseData, setLiasseData] = useState<LiasseData | null>(null);
  const [isGeneratingLiasse, setIsGeneratingLiasse] = useState(false);
  const [auditReport, setAuditReport] = useState<LedgerAuditReport | null>(null);
  const [isAuditing, setIsAuditing] = useState(false);

  // Notification banner
  const [banner, setBanner] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [confirmingCloseExercise, setConfirmingCloseExercise] = useState(false);

  // Inline forms for SCF sub-account creation
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [newAccCode, setNewAccCode] = useState('');
  const [newAccName, setNewAccName] = useState('');
  const [newAccNameAr, setNewAccNameAr] = useState('');
  const [newAccParent, setNewAccParent] = useState('60');
  const [scfSearch, setScfSearch] = useState('');
  const [scfClassFilter, setScfClassFilter] = useState<string>('all');

  const [company, setCompany] = useState<CompanyInfo>({
    name: 'SARL DZ PRODUCTION',
    address: '08 Rue Didouche Mourad, Alger Centre',
    rc: '24B0123456',
    nif: '002416012345678',
    ai: '160123456',
    nis: '002416001234567',
    fiscalYear: '2024',
  });

  const [accounts, setAccounts] = useState<AccountSCF[]>(DEFAULT_ACCOUNTS);
  const [contacts, setContacts] = useState<Contact[]>(DEFAULT_CONTACTS);
  const [journals, setJournals] = useState<JournalDefinition[]>(DEFAULT_JOURNALS);
  const [taxWorkspace, setTaxWorkspace] = useState<TaxWorkspaceState>(() =>
    createDefaultTaxWorkspace(company)
  );
  const [taxHydrated, setTaxHydrated] = useState(false);

  const [cabinetWorkspace, setCabinetWorkspace] = useState<CabinetWorkspaceState>(() =>
    createDefaultCabinetWorkspace(company, {
      entries: [],
      contacts: DEFAULT_CONTACTS,
      accounts: DEFAULT_ACCOUNTS,
      journals: DEFAULT_JOURNALS,
      company,
    })
  );
  const [cabinetHydrated, setCabinetHydrated] = useState(false);
  const [opsWorkspace, setOpsWorkspace] = useState<AssetsInventoryFxWorkspaceState>(() =>
    createDefaultAssetsInventoryFxWorkspace()
  );
  const [opsHydrated, setOpsHydrated] = useState(false);
  const [commentTarget, setCommentTarget] = useState<{
    targetType: CollaborationComment['targetType'];
    targetId: string;
    targetLabel: string;
  } | null>(null);

  const t = TRANSLATIONS[lang];
  const isRTL = lang === 'ar';

  // Hydrate persistent ledger & document vault from server (with localStorage fallback)
  const skipNextSyncRef = useRef(false);
  const skipNextTaxSyncRef = useRef(false);
  const skipNextCabinetSyncRef = useRef(false);
  const skipNextOpsSyncRef = useRef(false);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      clearAuthToken();
      setServerHydrated(false);
      setTaxHydrated(false);
      setCabinetHydrated(false);
      setOpsHydrated(false);
      setLiasseData(null);
      setIsGeneratingLiasse(false);
      setAuditReport(null);
      setUser(null);
    });
    return () => registerUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    setActiveDossierId(cabinetWorkspace.activeDossierId || 'dossier_primary');
  }, [cabinetWorkspace.activeDossierId]);

  useEffect(() => {
    if (!user) return;
    if (!getAuthToken()) {
      clearAuthToken();
      setUser(null);
      return;
    }

    let mounted = true;
    (async () => {
      let resolvedBootDossierId = 'dossier_primary';
      try {
        const sessRes = await apiFetch('/api/auth/session');
        if (!mounted || !sessRes.ok) return;
        const sessData = await sessRes.json().catch(() => null);
        const allowedDossiers: string[] = Array.isArray(sessData?.allowedDossiers)
          ? sessData.allowedDossiers
          : [];
        if (
          allowedDossiers.length > 0 &&
          !allowedDossiers.includes('*') &&
          !allowedDossiers.includes('dossier_primary')
        ) {
          resolvedBootDossierId = allowedDossiers[0];
          setActiveDossierId(resolvedBootDossierId);
        } else {
          setActiveDossierId('dossier_primary');
        }
      } catch {
        // Offline / unreachable server: continue with cached fallback if present
      }

      let hydratedCompany = company;
      let hydratedEntries: JournalEntry[] = [];
      let hydratedContacts: Contact[] = DEFAULT_CONTACTS;
      let hydratedAccounts: AccountSCF[] = DEFAULT_ACCOUNTS;
      let hydratedJournals: JournalDefinition[] = DEFAULT_JOURNALS;

      try {
        const snapshot = await loadServerState();
        if (!mounted) return;
        skipNextSyncRef.current = true;
        if (snapshot.documents) setDocuments(snapshot.documents);
        if (snapshot.entries && snapshot.entries.length > 0) {
          hydratedEntries = snapshot.entries;
          setEntries(snapshot.entries);
        } else {
          const saved = localStorage.getItem('dz_compta_v7');
          if (saved) {
            const p = JSON.parse(saved);
            if (Array.isArray(p.entries)) {
              hydratedEntries = p.entries;
              setEntries(p.entries);
            }
          }
        }
        if (snapshot.contacts && snapshot.contacts.length > 0) {
          hydratedContacts = normalizeContactsWithCodes(snapshot.contacts);
          setContacts(hydratedContacts);
        }
        if (snapshot.accounts && snapshot.accounts.length > 0) {
          hydratedAccounts = mergeWithOfficialScfAccounts(snapshot.accounts);
          setAccounts(hydratedAccounts);
        } else {
          const saved = localStorage.getItem('dz_compta_v7');
          if (saved) {
            const p = JSON.parse(saved);
            if (Array.isArray(p.accounts) && p.accounts.length > 0) {
              hydratedAccounts = mergeWithOfficialScfAccounts(p.accounts);
              setAccounts(hydratedAccounts);
            }
          }
        }
        if (snapshot.journals && snapshot.journals.length > 0) {
          hydratedJournals = mergeWithDefaultJournals(snapshot.journals);
          setJournals(hydratedJournals);
        } else {
          const saved = localStorage.getItem('dz_compta_v7');
          if (saved) {
            const p = JSON.parse(saved);
            if (Array.isArray(p.journals) && p.journals.length > 0) {
              hydratedJournals = mergeWithDefaultJournals(p.journals);
              setJournals(hydratedJournals);
            }
          }
        }
        if (snapshot.company) {
          setCompany(snapshot.company);
          hydratedCompany = snapshot.company;
        }
      } catch {
        const saved = localStorage.getItem('dz_compta_v7');
        if (saved && mounted) {
          try {
            const p = JSON.parse(saved);
            if (Array.isArray(p.entries)) {
              hydratedEntries = p.entries;
              setEntries(p.entries);
            }
            if (Array.isArray(p.accounts)) {
              hydratedAccounts = mergeWithOfficialScfAccounts(p.accounts);
              setAccounts(hydratedAccounts);
            }
            if (Array.isArray(p.contacts)) {
              hydratedContacts = normalizeContactsWithCodes(p.contacts);
              setContacts(hydratedContacts);
            }
            if (Array.isArray(p.journals)) {
              hydratedJournals = mergeWithDefaultJournals(p.journals);
              setJournals(hydratedJournals);
            }
            if (p.company) {
              setCompany(p.company);
              hydratedCompany = p.company;
            }
          } catch {
            // Ignore
          }
        }
      } finally {
        if (mounted) setServerHydrated(true);
      }

      try {
        const loadedTax = await loadTaxWorkspace(hydratedCompany);
        if (mounted) {
          skipNextTaxSyncRef.current = true;
          setTaxWorkspace(loadedTax);
        }
      } catch {
        // Fallback already handled inside loadTaxWorkspace
      } finally {
        if (mounted) setTaxHydrated(true);
      }

      try {
        const loadedCab = await loadCabinetWorkspace(hydratedCompany, {
          entries: hydratedEntries,
          contacts: hydratedContacts,
          accounts: hydratedAccounts,
          journals: hydratedJournals,
        });
        if (mounted) {
          skipNextCabinetSyncRef.current = true;
          setCabinetWorkspace(loadedCab);
          // If last active dossier differs from boot dossier, switch active dossier and load its isolated workspaces
          if (
            loadedCab.activeDossierId &&
            loadedCab.activeDossierId !== resolvedBootDossierId
          ) {
            setActiveDossierId(loadedCab.activeDossierId);
            if (loadedCab.dossierLedgers[loadedCab.activeDossierId]) {
              const iso = loadedCab.dossierLedgers[loadedCab.activeDossierId];
              skipNextSyncRef.current = true;
              setEntries(iso.entries || []);
              setContacts(normalizeContactsWithCodes(iso.contacts || []));
              setAccounts(mergeWithOfficialScfAccounts(iso.accounts || DEFAULT_ACCOUNTS));
              setJournals(mergeWithDefaultJournals(iso.journals || DEFAULT_JOURNALS));
              if (iso.company) {
                hydratedCompany = iso.company;
                setCompany(iso.company);
              }
            }
            try {
              const isoState = await loadServerState();
              if (mounted && isoState.documents) {
                setDocuments(isoState.documents);
              }
            } catch {
              // Ignore
            }
            try {
              const isoTax = await loadTaxWorkspace(hydratedCompany);
              if (mounted) {
                skipNextTaxSyncRef.current = true;
                setTaxWorkspace(isoTax);
              }
            } catch {
              // Ignore
            }
          }
        }
      } catch {
        // Fallback already handled
      } finally {
        if (mounted) setCabinetHydrated(true);
      }

      try {
        const loadedOps = await loadOpsWorkspace();
        if (mounted) {
          skipNextOpsSyncRef.current = true;
          setOpsWorkspace(loadedOps);
        }
      } catch {
        // Fallback already handled inside loadOpsWorkspace
      } finally {
        if (mounted) setOpsHydrated(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [user?.id, user?.username]);

  // Persist changes to server storage & localStorage (only sync legacy /api/state when active dossier is primary so client dossiers stay isolated)
  useEffect(() => {
    if (!serverHydrated) return;
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    if (cabinetHydrated && cabinetWorkspace.activeDossierId !== 'dossier_primary') {
      return;
    }
    localStorage.setItem(
      'dz_compta_v7',
      JSON.stringify({ entries, accounts, contacts, journals, company })
    );
    syncServerState({ entries, contacts, accounts, journals, company }).catch((err) =>
      console.error('Server state sync error:', err)
    );
  }, [entries, accounts, contacts, journals, company, serverHydrated, cabinetHydrated, cabinetWorkspace.activeDossierId]);

  // Keep primary entity synced with company header & persist taxWorkspace
  useEffect(() => {
    if (!taxHydrated) return;
    setTaxWorkspace((prev) => normalizeTaxWorkspace(prev, company));
  }, [
    company.name,
    company.address,
    company.rc,
    company.nif,
    company.ai,
    company.nis,
    company.fiscalYear,
    taxHydrated,
  ]);

  useEffect(() => {
    if (!taxHydrated) return;
    if (skipNextTaxSyncRef.current) {
      skipNextTaxSyncRef.current = false;
      return;
    }
    syncTaxWorkspace(taxWorkspace).catch((err) =>
      console.error('Tax workspace sync error:', err)
    );
  }, [taxWorkspace, taxHydrated]);

  // Keep active dossier ledger snapshot updated & sync cabinetWorkspace
  useEffect(() => {
    if (!cabinetHydrated) return;
    setCabinetWorkspace((prev) => ({
      ...prev,
      dossiers: prev.dossiers.map((d) =>
        d.id === prev.activeDossierId
          ? {
              ...d,
              name: company.name || d.name,
              nif: company.nif || d.nif,
              fiscalYear: company.fiscalYear || d.fiscalYear,
            }
          : d
      ),
      dossierLedgers: {
        ...prev.dossierLedgers,
        [prev.activeDossierId]: {
          entries,
          contacts,
          accounts,
          journals,
          company,
        },
      },
    }));
  }, [entries, contacts, accounts, journals, company, cabinetHydrated]);

  useEffect(() => {
    if (!cabinetHydrated) return;
    if (skipNextCabinetSyncRef.current) {
      skipNextCabinetSyncRef.current = false;
      return;
    }
    let cancelled = false;
    syncCabinetWorkspace(cabinetWorkspace)
      .then((savedCab) => {
        if (cancelled || !savedCab) return;
        setCabinetWorkspace((prev) => {
          const prevLast = prev.auditTrail[prev.auditTrail.length - 1];
          const nextLast = savedCab.auditTrail[savedCab.auditTrail.length - 1];
          if (
            prev.auditTrail.length === savedCab.auditTrail.length &&
            prevLast?.eventHash === nextLast?.eventHash &&
            prevLast?.hmacSignature === nextLast?.hmacSignature
          ) {
            return prev;
          }
          skipNextCabinetSyncRef.current = true;
          return {
            ...prev,
            auditTrail: savedCab.auditTrail,
          };
        });
      })
      .catch((err) => console.error('Cabinet workspace sync error:', err));
    return () => {
      cancelled = true;
    };
  }, [cabinetWorkspace, cabinetHydrated]);

  useEffect(() => {
    if (!opsHydrated) return;
    if (skipNextOpsSyncRef.current) {
      skipNextOpsSyncRef.current = false;
      return;
    }
    syncOpsWorkspace(opsWorkspace).catch((err) =>
      console.error('Ops workspace sync error:', err)
    );
  }, [opsWorkspace, opsHydrated]);

  // Desktop keyboard shortcuts (Alt+1..9, Alt+0 for tabs)
  useEffect(() => {
    const tabOrder: NavTab[] = [
      'dashboard',
      'entries',
      'journals',
      'balances',
      'documents',
      'reports',
      'analysis',
      'scf',
      'contacts',
      'settings',
    ];
    const handler = (e: KeyboardEvent) => {
      if (e.altKey && ((e.key >= '1' && e.key <= '9') || e.key === '0')) {
        const idx = e.key === '0' ? 9 : Number(e.key) - 1;
        if (tabOrder[idx]) {
          e.preventDefault();
          setActiveTab(tabOrder[idx]);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Live Python Liasse Fiscale automatic generation on entries / fiscal year changes
  useEffect(() => {
    if (!user || !getAuthToken() || !serverHydrated || !hasPermission(user.role, 'entries:read')) {
      setLiasseData(null);
      setIsGeneratingLiasse(false);
      return;
    }
    let active = true;
    setIsGeneratingLiasse(true);
    computeLiasseWithPython(entries, company.fiscalYear)
      .then((res) => {
        if (active) setLiasseData(res);
      })
      .catch((err) => {
        if (active) console.error('Liasse calculation failed:', err);
      })
      .finally(() => {
        if (active) setIsGeneratingLiasse(false);
      });
    return () => {
      active = false;
    };
  }, [entries, company.fiscalYear, user?.id, user?.role, serverHydrated]);

  const handleRegenerateLiasse = async () => {
    if (!user || !getAuthToken() || !hasPermission(user.role, 'entries:read')) {
      showBanner(
        'error',
        tr(
          lang,
          'Session authentifiée et accès aux écritures requis pour générer la liasse.',
          'مطلوب جلسة مصادق عليها وصلاحية الاطلاع على القيود لتوليد الحزمة الجبائية.',
          'Authenticated session and ledger read permission required to generate the tax bundle.'
        )
      );
      return;
    }
    setIsGeneratingLiasse(true);
    try {
      const res = await computeLiasseWithPython(entries, company.fiscalYear);
      setLiasseData(res);
      showBanner(
        'success',
        tr(
          lang,
          `Liasse Fiscale (${LIASSE_TABLES.length} tableaux) régénérée automatiquement.`,
          `تمت إعادة توليد الحزمة الجبائية (${LIASSE_TABLES.length} جدولاً) تلقائياً.`,
          `Tax bundle (${LIASSE_TABLES.length} tables) regenerated automatically.`
        )
      );
    } catch (err: any) {
      showBanner(
        'error',
        err.message ||
          tr(
            lang,
            'Erreur lors de la régénération de la liasse.',
            'خطأ أثناء إعادة توليد الحزمة الجبائية.',
            'Error regenerating tax bundle.'
          )
      );
    } finally {
      setIsGeneratingLiasse(false);
    }
  };

  const showBanner = (type: 'success' | 'error' | 'info', message: string) => {
    setBanner({ type, message });
    window.setTimeout(() => {
      setBanner((curr) => (curr?.message === message ? null : curr));
    }, 5000);
  };

  const handleInlineCreateAccount = (newAcc: AccountSCF) => {
    setAccounts((prev) => mergeWithOfficialScfAccounts([...prev, newAcc]));
    showBanner(
      'success',
      tr(
        lang,
        `Sous-compte SCF ${newAcc.code} (${newAcc.name}) créé sans quitter la saisie.`,
        `تم إنشاء الحساب الفرعي ${newAcc.code} (${newAcc.name}) دون مغادرة شاشة الإدخال.`,
        `SCF sub-account ${newAcc.code} (${newAcc.name}) created inline.`
      )
    );
  };

  const handleInlineCreateContact = (newContact: Contact) => {
    setContacts((prev) => normalizeContactsWithCodes([...prev, newContact]));
    showBanner(
      'success',
      tr(
        lang,
        `Tiers auxiliaire ${newContact.code} (${newContact.name}) créé et prêt à imputer.`,
        `تم إنشاء رمز المساعد ${newContact.code} (${newContact.name}) وهو جاهز للتوجيه.`,
        `Auxiliary party ${newContact.code} (${newContact.name}) created inline.`
      )
    );
  };

  const triggerAutoAssetCheck = (postedEntry: JournalEntry) => {
    const detected = detectFixedAssetAccountsInEntry(postedEntry);
    if (!detected) return;
    const alreadyLinked = (opsWorkspace.assets || []).some(
      (a) =>
        a.dossierId === cabinetWorkspace.activeDossierId &&
        a.acquisitionEntryId === postedEntry.id
    );
    if (!alreadyLinked) {
      setAutoAssetTarget(detected);
    }
  };

  const handleRunAudit = async () => {
    if (!user || !getAuthToken() || !hasPermission(user.role, 'entries:read')) {
      showBanner(
        'error',
        tr(
          lang,
          'Session authentifiée et accès aux écritures requis pour lancer l’audit.',
          'مطلوب جلسة مصادق عليها وصلاحية الاطلاع على القيود لتشغيل التدقيق.',
          'Authenticated session and ledger read permission required to run the audit.'
        )
      );
      return;
    }
    setIsAuditing(true);
    try {
      const report = await auditLedgerWithPython(entries, company.fiscalYear);
      setAuditReport(report);
      showBanner(
        report.compliant ? 'success' : 'error',
        report.compliant
          ? tr(
              lang,
              `Audit Python terminé : ${report.entriesChecked} écriture(s) conforme(s) SCF/DGI.`,
              `اكتمل تدقيق Python: ${report.entriesChecked} قيد(قيود) مطابقة للنظام المحاسبي والمديرية العامة للضرائب.`,
              `Python audit complete: ${report.entriesChecked} compliant SCF/DGI entry(ies).`
            )
          : tr(
              lang,
              `Audit Python : ${report.totalErrors} erreur(s) et ${report.totalWarnings} alerte(s) détectée(s).`,
              `تدقيق Python: تم رصد ${report.totalErrors} خطأ(أخطاء) و ${report.totalWarnings} تنبيه(تنبيهات).`,
              `Python audit: ${report.totalErrors} error(s) and ${report.totalWarnings} warning(s) detected.`
            )
      );
    } catch (err: any) {
      showBanner(
        'error',
        err.message ||
          tr(lang, "Erreur lors de l'audit Python.", 'خطأ أثناء تدقيق Python.', 'Error during Python audit.')
      );
    } finally {
      setIsAuditing(false);
    }
  };

  const handleTextAnalysis = async () => {
    if (!textPrompt.trim()) return;
    if (!aiEnabled) {
      setTextError(
        tr(
          lang,
          "L'analyse IA est désactivée dans les paramètres. Utilisez le mode manuel ou réactivez l'IA.",
          'تحليل الذكاء الاصطناعي معطّل في الإعدادات. استخدم الإدخال اليدوي أو فعّل الذكاء الاصطناعي.',
          'AI analysis is disabled in Settings. Use manual entry or re-enable AI.'
        )
      );
      return;
    }
    setTextError(null);
    setIsAnalyzingText(true);
    try {
      const result = await analyzeAccountingInput(textPrompt.trim(), {
        isMedia: false,
        sourceType: 'text',
        fiscalYear: company.fiscalYear,
      });
      if (result.entries.length > 0) {
        setPendingEntries((prev) => [...result.entries, ...prev]);
        setTextPrompt('');
      } else {
        setTextError(
          tr(
            lang,
            'Aucune écriture générée. Précisez les montants et comptes concernés.',
            'لم يتم إنشاء أي قيد. يرجى توضيح المبالغ والحسابات المعنية.',
            'No entries generated. Please specify the amounts and accounts involved.'
          )
        );
      }
    } catch (err: any) {
      setTextError(
        err.message ||
          tr(lang, "Erreur lors de l'analyse textuelle.", 'خطأ أثناء التحليل النصي.', 'Error during text analysis.')
      );
    } finally {
      setIsAnalyzingText(false);
    }
  };

  const handleVoiceTranscriptAnalysis = async (
    transcript: string,
    storedAudioDoc?: StoredDocument
  ) => {
    const result = await analyzeAccountingInput(transcript, {
      isMedia: false,
      sourceType: 'voice',
      fiscalYear: company.fiscalYear,
    });
    if (result.entries.length > 0) {
      if (storedAudioDoc) {
        setDocuments((prev) =>
          prev.some((d) => d.id === storedAudioDoc.id) ? prev : [storedAudioDoc, ...prev]
        );
      }
      const linked = result.entries.map((entry) => ({
        ...entry,
        documentId: storedAudioDoc?.id,
        documentUrl: storedAudioDoc?.fileUrl,
      }));
      setPendingEntries((prev) => [...linked, ...prev]);
      showBanner(
        'success',
        tr(
          lang,
          `${linked.length} écriture(s) extraite(s) et liée(s) à la preuve audio archivée.`,
          `تم استخراج ${linked.length} قيد(قيود) وربطها بالدليل الصوتي المؤرشف.`,
          `${linked.length} entry(ies) extracted and linked to the archived audio proof.`
        )
      );
    } else {
      throw new Error(
        tr(
          lang,
          'Aucune opération comptable reconnue dans la transcription.',
          'لم يتم التعرف على أي عملية محاسبية في النص المفرغ.',
          'No accounting operation recognized in the transcript.'
        )
      );
    }
  };

  const handleManualEntry = async () => {
    const newEntry: JournalEntry = {
      id: Math.random().toString(36).slice(2, 11),
      date: `${company.fiscalYear}-01-15`,
      journalCode: 'A',
      description: tr(
        lang,
        "Libellé de l'opération comptable",
        'بيان العملية المحاسبية',
        'Accounting entry description'
      ),
      status: EntryStatus.DRAFT,
      sourceType: 'manual',
      lines: [
        {
          id: '1',
          accountCode: '600',
          accountName: tr(lang, 'Achats de marchandises', 'مشتريات البضائع', 'Purchases of merchandise'),
          debit: 0,
          credit: 0,
        },
        {
          id: '2',
          accountCode: '401',
          accountName: tr(
            lang,
            'Fournisseurs de stocks et services',
            'موردو المخزونات والخدمات',
            'Suppliers of goods and services'
          ),
          debit: 0,
          credit: 0,
        },
      ],
    };
    try {
      const [validation] = await verifyEntriesWithPython([newEntry], company.fiscalYear);
      newEntry.validation = validation;
    } catch {
      // Ignore
    }
    setPendingEntries((prev) => [newEntry, ...prev]);
  };

  const handleDirectVaultUpload = async (file: File) => {
    setIsUploadingVaultDoc(true);
    try {
      const lower = file.name.toLowerCase();
      const sourceType = lower.endsWith('.pdf')
        ? 'pdf'
        : lower.endsWith('.docx')
        ? 'word'
        : lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')
        ? 'excel'
        : file.type.startsWith('audio/')
        ? 'voice'
        : 'ocr';

      const stored = await storeJustifyingDocument(file, {
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sourceType,
      });
      setDocuments((prev) => [stored, ...prev]);
      showBanner(
        'success',
        tr(
          lang,
          `Pièce "${stored.fileName}" archivée avec empreinte SHA-256.`,
          `تمت أرشفة الوثيقة "${stored.fileName}" ببصمة SHA-256.`,
          `Document "${stored.fileName}" archived with SHA-256 digest.`
        )
      );
    } catch (err: any) {
      showBanner(
        'error',
        err.message ||
          tr(lang, "Échec de l'archivage du document.", 'فشل في أرشفة الوثيقة.', 'Failed to archive document.')
      );
    } finally {
      setIsUploadingVaultDoc(false);
    }
  };

  const handleDeleteDocument = async (docId: string) => {
    try {
      await deleteStoredDocument(docId);
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      setEntries((prev) =>
        prev.map((e) =>
          e.documentId === docId ? { ...e, documentId: undefined, documentUrl: undefined } : e
        )
      );
      showBanner(
        'info',
        tr(
          lang,
          'Pièce supprimée du coffre documentaire.',
          'تم حذف الوثيقة من خزنة الوثائق.',
          'Document removed from the vault.'
        )
      );
    } catch (err: any) {
      showBanner(
        'error',
        err.message || tr(lang, 'Erreur lors de la suppression.', 'خطأ أثناء الحذف.', 'Error while deleting.')
      );
    }
  };

  const docById = useMemo(() => {
    const map = new Map<string, StoredDocument>();
    for (const d of documents) map.set(d.id, d);
    return map;
  }, [documents]);

  const entriesByDocId = useMemo(() => {
    const map = new Map<string, JournalEntry[]>();
    for (const e of entries) {
      if (!e.documentId) continue;
      const list = map.get(e.documentId) || [];
      list.push(e);
      map.set(e.documentId, list);
    }
    return map;
  }, [entries]);

  const entryByDocId = useMemo(() => {
    const map = new Map<string, JournalEntry>();
    for (const [docId, list] of entriesByDocId.entries()) {
      if (list[0]) map.set(docId, list[0]);
    }
    return map;
  }, [entriesByDocId]);

  const financialAnalysis = useMemo(
    () => computeFinancialAnalysis(entries, liasseData),
    [entries, liasseData]
  );

  const ratios: FinancialRatios = financialAnalysis.ratios;

  const getTableRows = (index: number) =>
    getLiasseTableRowsFallback(index, liasseData, financialAnalysis);

  const exportToExcel = () => {
    const rows = getTableRows(reportView);
    const worksheetData = rows.map((row) => ({
      REF: row.ref || '',
      RUBRIQUE: row.label,
      CODE: row.code || '',
      'MONTANT N (DZD)': Number(row.amount || 0),
      'MONTANT N-1 (DZD)': Number(row.previousAmount || 0),
    }));

    const ws = XLSX.utils.json_to_sheet(worksheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Rapport SCF');
    XLSX.writeFile(wb, `${LIASSE_TABLES[reportView].replace(/[^a-z0-9]/gi, '_')}.xlsx`);
    showBanner(
      'success',
      tr(
        lang,
        `Export Excel généré pour ${getLiasseTableTitle(reportView, lang)}.`,
        `تم إنشاء ملف Excel للجدول: ${getLiasseTableTitle(reportView, lang)}.`,
        `Excel export generated for ${getLiasseTableTitle(reportView, lang)}.`
      )
    );
  };

  const exportFullLiasseToExcel = () => {
    const wb = XLSX.utils.book_new();
    LIASSE_TABLES.forEach((title, idx) => {
      const rows = getTableRows(idx);
      const sheetData = rows.map((row) => ({
        REF: row.ref || '',
        RUBRIQUE: row.label,
        CODE: row.code || '',
        'MONTANT N (DZD)': Number(row.amount || 0),
        'MONTANT N-1 (DZD)': Number(row.previousAmount || 0),
      }));
      const ws = XLSX.utils.json_to_sheet(sheetData);
      // Excel sheet names max 31 chars, cannot contain []:*?/\
      const safeSheetName = title
        .replace(/[:\\/?*[\]]/g, '')
        .slice(0, 31);
      XLSX.utils.book_append_sheet(wb, ws, safeSheetName);
    });
    XLSX.writeFile(wb, `Liasse_Fiscale_Complete_${company.fiscalYear}.xlsx`);
    showBanner(
      'success',
      tr(
        lang,
        `Liasse Fiscale complète (${LIASSE_TABLES.length} tableaux) exportée en Excel.`,
        `تم تصدير الحزمة الجبائية الكاملة (${LIASSE_TABLES.length} جدولاً) إلى Excel.`,
        `Full tax bundle (${LIASSE_TABLES.length} tables) exported to Excel.`
      )
    );
  };

  const handleCloseExercise = () => {
    const nextYear = (parseInt(company.fiscalYear, 10) + 1).toString();
    setCompany((prev) => ({ ...prev, fiscalYear: nextYear }));
    setConfirmingCloseExercise(false);
    showBanner(
      'success',
      tr(
        lang,
        `Exercice clôturé. Passage à l'exercice fiscal ${nextYear} effectué.`,
        `تم إقفال السنة المالية والانتقال إلى السنة المالية ${nextYear}.`,
        `Fiscal year closed. Rolled forward to fiscal year ${nextYear}.`
      )
    );
  };

  const handleAddSubAccount = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = newAccCode.trim();
    if (!/^[1-7]\d{1,5}$/.test(cleanCode) || !newAccName.trim()) {
      showBanner(
        'error',
        tr(
          lang,
          'Code SCF invalide (doit commencer par 1–7, 2 à 6 chiffres) ou libellé vide.',
          'رمز SCF غير صالح (يجب أن يبدأ من 1 إلى 7 ويتكون من 2 إلى 6 أرقام) أو التسمية فارغة.',
          'Invalid SCF code (must start with 1–7, 2 to 6 digits) or empty label.'
        )
      );
      return;
    }
    if (accounts.some((a) => a.code === cleanCode)) {
      showBanner(
        'error',
        tr(
          lang,
          `Le compte ${cleanCode} existe déjà dans le plan SCF.`,
          `الحساب ${cleanCode} موجود مسبقاً في مدونة الحسابات SCF.`,
          `Account ${cleanCode} already exists in the SCF chart.`
        )
      );
      return;
    }
    const inferredParent =
      cleanCode.startsWith(newAccParent) && cleanCode !== newAccParent
        ? newAccParent
        : cleanCode.length > 3
          ? cleanCode.slice(0, 3)
          : cleanCode.slice(0, Math.max(1, cleanCode.length - 1));
    setAccounts((prev) =>
      mergeWithOfficialScfAccounts([
        ...prev,
        {
          code: cleanCode,
          name: newAccName.trim(),
          nameAr: newAccNameAr.trim() || undefined,
          level: Math.min(4, Math.max(1, cleanCode.length)) as 1 | 2 | 3 | 4,
          isSubAccount: true,
          parentId: inferredParent,
          isSystem: false,
        },
      ])
    );
    setNewAccCode('');
    setNewAccName('');
    setNewAccNameAr('');
    setShowAddAccount(false);
    showBanner(
      'success',
      tr(
        lang,
        `Compte SCF ${cleanCode} ajouté.`,
        `تمت إضافة الحساب SCF رقم ${cleanCode}.`,
        `SCF account ${cleanCode} added.`
      )
    );
  };

  const handleDeleteCustomAccount = (code: string) => {
    setAccounts((prev) => prev.filter((a) => a.code !== code || a.isSystem));
    showBanner(
      'info',
      tr(
        lang,
        `Sous-compte personnalisé ${code} supprimé.`,
        `تم حذف الحساب الفرعي المخصص ${code}.`,
        `Custom sub-account ${code} deleted.`
      )
    );
  };

  const filteredEntries = useMemo(() => {
    return entries.filter((e) => {
      if (ledgerSourceFilter !== 'all' && e.sourceType !== ledgerSourceFilter) return false;
      if (ledgerJournalFilter !== 'all' && inferJournalCode(e) !== ledgerJournalFilter) return false;
      if (!ledgerSearch.trim()) return true;
      const q = ledgerSearch.toLowerCase();
      return (
        e.description.toLowerCase().includes(q) ||
        e.date.includes(q) ||
        inferJournalCode(e).toLowerCase().includes(q) ||
        e.lines.some(
          (l) =>
            l.accountCode.toLowerCase().includes(q) ||
            l.accountName.toLowerCase().includes(q) ||
            (l.auxiliaryCode || '').toLowerCase().includes(q) ||
            (l.auxiliaryName || '').toLowerCase().includes(q)
        )
      );
    });
  }, [entries, ledgerSearch, ledgerSourceFilter, ledgerJournalFilter]);

  const filteredDocuments = useMemo(() => {
    return documents.filter((d) => {
      if (docStatusFilter !== 'all' && d.verificationStatus !== docStatusFilter) return false;
      if (!docSearch.trim()) return true;
      const q = docSearch.toLowerCase();
      return (
        d.fileName.toLowerCase().includes(q) ||
        d.sha256.toLowerCase().includes(q) ||
        (d.documentMetadata?.supplierOrClient || '').toLowerCase().includes(q) ||
        (d.documentMetadata?.nif || '').toLowerCase().includes(q)
      );
    });
  }, [documents, docSearch, docStatusFilter]);

  const justifiedEntriesCount = entries.filter((e) => Boolean(e.documentId)).length;
  const verifiedDocsCount = documents.filter((d) => d.verificationStatus === 'verified').length;
  const pendingDocsCount = documents.filter((d) => d.verificationStatus === 'pending').length;

  const handleLogin = (loggedUser: User) => {
    try {
      sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(loggedUser));
    } catch {
      // Ignore storage error
    }
    setUser(loggedUser);
  };

  const handleLogout = () => {
    apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    clearAuthToken();
    try {
      sessionStorage.removeItem(SESSION_USER_KEY);
    } catch {
      // Ignore storage error
    }
    setServerHydrated(false);
    setTaxHydrated(false);
    setCabinetHydrated(false);
    setOpsHydrated(false);
    setLiasseData(null);
    setIsGeneratingLiasse(false);
    setAuditReport(null);
    setUser(null);
  };

  const handleSwitchDossier = (targetDossierId: string) => {
    if (!user) return;
    const res = switchCabinetDossier(
      cabinetWorkspace,
      targetDossierId,
      { entries, contacts, accounts, journals, company },
      user.username,
      user.role
    );
    if (!res) return;
    setActiveDossierId(targetDossierId);
    skipNextSyncRef.current = true;
    setPendingEntries([]);
    setEntries(res.loadedLedger.entries || []);
    setContacts(normalizeContactsWithCodes(res.loadedLedger.contacts || []));
    setAccounts(mergeWithOfficialScfAccounts(res.loadedLedger.accounts || DEFAULT_ACCOUNTS));
    setJournals(mergeWithDefaultJournals(res.loadedLedger.journals || DEFAULT_JOURNALS));
    setCompany(res.loadedLedger.company);
    setCabinetWorkspace((prev) => ({
      ...res.updatedState,
      auditTrail: prev.auditTrail,
    }));
    loadServerState()
      .then((snapshot) => {
        if (Array.isArray(snapshot.documents)) {
          setDocuments(snapshot.documents);
        }
      })
      .catch(() => {});
    loadTaxWorkspace(res.loadedLedger.company)
      .then((nextTax) => {
        skipNextTaxSyncRef.current = true;
        setTaxWorkspace(nextTax);
      })
      .catch(() => {});
    loadOpsWorkspace()
      .then((nextOps) => {
        skipNextOpsSyncRef.current = true;
        setOpsWorkspace(nextOps);
      })
      .catch(() => {});
    const meta = res.updatedState.dossiers.find((d) => d.id === targetDossierId);
    showBanner(
      'success',
      tr(
        lang,
        `Dossier client "${meta?.name || targetDossierId}" activé.`,
        `تم تفعيل ملف الزبون "${meta?.name || targetDossierId}".`,
        `Client dossier "${meta?.name || targetDossierId}" activated.`
      )
    );
  };

  if (!user) return <Login lang={lang} onLanguageChange={setLang} onLogin={handleLogin} />;

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<any>; count?: number }> = [
    { id: 'dashboard', label: t.dashboard, icon: LayoutDashboard },
    { id: 'entries', label: t.operations, icon: BookOpen, count: entries.length },
    { id: 'journals', label: t.journals, icon: BookMarked, count: journals.length },
    { id: 'balances', label: t.accountsBalance, icon: Scale },
    { id: 'contacts', label: t.contacts, icon: Users, count: contacts.length },
    { id: 'documents', label: t.documentsVault, icon: FolderArchive, count: documents.length },
    {
      id: 'expenses',
      label: t.expenses,
      icon: Receipt,
      count: cabinetWorkspace.expenseClaims.filter((c) => c.dossierId === cabinetWorkspace.activeDossierId).length,
    },
    {
      id: 'assets_ops',
      label: t.assetsOps,
      icon: Boxes,
      count:
        opsWorkspace.assets.filter((a) => a.dossierId === cabinetWorkspace.activeDossierId).length +
        opsWorkspace.skus.filter((s) => s.dossierId === cabinetWorkspace.activeDossierId).length +
        opsWorkspace.fxInvoices.filter((f) => f.dossierId === cabinetWorkspace.activeDossierId).length,
    },
    {
      id: 'reconciliation',
      label: tr(lang, 'Lettrage, Banque & G50', 'المطابقة، البنك و G50', 'Reconciliation & G50'),
      icon: Link2,
    },
    { id: 'reports', label: t.reports, icon: FileSpreadsheet, count: LIASSE_TABLES.length },
    {
      id: 'financial_closing',
      label: tr(lang, 'Impression, TFT & Clôture', 'الطباعة، التدفقات والإقفال', 'Print, Cash Flow & Closing'),
      icon: Printer,
    },
    { id: 'obligations', label: t.obligations, icon: Landmark },
    {
      id: 'dlg_integrations',
      label: tr(lang, 'Intégrations DLG', 'التكامل مع DLG', 'DLG Integrations'),
      icon: ArrowDownToLine,
      count: (opsWorkspace.dlgBatches || []).filter((b) => b.dossierId === cabinetWorkspace.activeDossierId).length,
    },
    { id: 'analysis', label: t.financialAnalysis, icon: TrendingUp },
    { id: 'scf', label: t.scfAccounts, icon: Archive },
    { id: 'cabinet', label: t.cabinet, icon: MessageSquare, count: cabinetWorkspace.dossiers.length },
    { id: 'settings', label: t.settings, icon: Settings },
  ];

  const activeLabel = navItems.find((n) => n.id === activeTab)?.label || '';

  const inspectEntry = inspectTarget?.entryId
    ? entries.find((e) => e.id === inspectTarget.entryId)
    : inspectTarget?.documentId
    ? entryByDocId.get(inspectTarget.documentId)
    : undefined;

  const inspectDoc = inspectTarget?.documentId
    ? docById.get(inspectTarget.documentId)
    : inspectEntry?.documentId
    ? docById.get(inspectEntry.documentId)
    : undefined;

  const inspectLinkedEntries = inspectDoc ? entriesByDocId.get(inspectDoc.id) || [] : [];

  return (
    <div
      className={`h-screen w-screen overflow-hidden flex bg-slate-50 text-slate-900 ${
        isRTL ? 'rtl font-arabic' : ''
      }`}
    >
      <AppSidebar
        lang={lang}
        isRTL={isRTL}
        company={company}
        user={user}
        navItems={navItems}
        activeTab={activeTab}
        justifiedEntriesCount={justifiedEntriesCount}
        totalEntriesCount={entries.length}
        verifiedDocsCount={verifiedDocsCount}
        totalDocsCount={documents.length}
        logoutLabel={t.logout}
        isMobileSidebarOpen={isMobileSidebarOpen}
        onSelectTab={(tabId) => setActiveTab(tabId as NavTab)}
        onCloseMobileSidebar={() => setIsMobileSidebarOpen(false)}
        onLogout={handleLogout}
      />

      {/* Right Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Desktop Window Header / Breadcrumb Bar */}
        <AppHeader
          lang={lang}
          activeLabel={activeLabel}
          onOpenMobileMenu={() => setIsMobileSidebarOpen(true)}
          onLanguageChange={setLang}
          onNewDocumentClick={() => {
            setActiveTab('entries');
            setEntryMode('upload');
          }}
        />

        {/* Non-blocking status banner */}
        <AppBanner banner={banner} onClose={() => setBanner(null)} />

        {/* Scrollable Desktop Viewport */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {activeTab === 'reports' && (
            <aside className="hidden md:flex w-68 bg-white border-r border-slate-200 flex-col shrink-0 overflow-y-auto p-3 space-y-1">
              <div className="px-3 py-2 border-b border-slate-100 mb-1">
                <h3 className="text-xs font-semibold text-slate-900">
                  {tr(lang, 'Liasse Fiscale DGI', 'الحزمة الجبائية DGI', 'DGI Fiscal Tax Bundle')}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {tr(lang, 'Exercice', 'السنة المالية', 'Fiscal Year')} {company.fiscalYear} · DZD
                </p>
              </div>
              {LIASSE_TABLES.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setReportView(i)}
                  className={`${isRTL ? 'text-right' : 'text-left'} px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                    reportView === i
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {getLiasseTableTitle(i, lang)}
                </button>
              ))}
            </aside>
          )}

          <main className="flex-1 overflow-y-auto p-4 lg:p-6 space-y-6">
            {/* DASHBOARD */}
            {activeTab === 'dashboard' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                      {company.name}
                    </h1>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-0.5">
                      <span>{tr(lang, 'Exercice', 'السنة المالية', 'Fiscal Year')} {company.fiscalYear}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">NIF {company.nif}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {justifiedEntriesCount}/{entries.length}{' '}
                        {tr(lang, 'écriture(s) justifiée(s)', 'قيد(قيود) مبررة بوثائق', 'supported entry(ies)')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {pendingDocsCount}{' '}
                        {tr(lang, 'pièce(s) en attente de vérification', 'وثيقة(وثائق) في انتظار المراجعة', 'document(s) awaiting verification')}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleRunAudit}
                      disabled={isAuditing}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {isAuditing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                      )}
                      {t.runAudit}
                    </button>
                    {!confirmingCloseExercise ? (
                      <button
                        type="button"
                        onClick={() => setConfirmingCloseExercise(true)}
                        className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {t.closeExercise}
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg text-xs">
                        <span className="font-medium text-amber-900">
                          {tr(
                            lang,
                            `Clôturer ${company.fiscalYear} ?`,
                            `إقفال ${company.fiscalYear}؟`,
                            `Close ${company.fiscalYear}?`
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={handleCloseExercise}
                          className="px-2.5 py-1 bg-amber-600 text-white rounded font-semibold hover:bg-amber-700"
                        >
                          {t.confirm}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingCloseExercise(false)}
                          className="px-2 py-1 text-slate-600 hover:text-slate-900"
                        >
                          {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* 4-Column KPI Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    {
                      label: tr(lang, "Chiffre d'Affaires", 'رقم الأعمال', 'Revenue'),
                      val: `${(liasseData?.summary.chiffreAffaires ?? 0).toLocaleString()} DZD`,
                      sub: `${tr(lang, 'Marge nette', 'الهامش الصافي', 'Net margin')} ${ratios.netMargin.toFixed(1)}%`,
                    },
                    {
                      label: tr(lang, 'Trésorerie Nette (Cl. 5)', 'الخزينة الصافية (صنف 5)', 'Net Cash (Class 5)'),
                      val: `${(liasseData?.summary.tresorerieNette ?? 0).toLocaleString()} DZD`,
                      sub: `${tr(lang, 'Liquidité', 'السيولة', 'Liquidity')} ${ratios.liquidity.toFixed(2)}`,
                    },
                    {
                      label: tr(lang, 'TVA Nette (G50)', 'صافي الرسم على القيمة المضافة (G50)', 'Net VAT (G50)'),
                      val:
                        (liasseData?.summary.precompteTva ?? 0) > 0
                          ? `${tr(lang, 'Précompte', 'تسبيق ضريبي', 'VAT Credit')} ${(liasseData?.summary.precompteTva ?? 0).toLocaleString()} DZD`
                          : `${(liasseData?.summary.tvaAPayer ?? 0).toLocaleString()} DZD`,
                      sub: tr(lang, 'Calcul moteur Python DGI', 'حساب محرك Python DGI', 'Python DGI engine calculation'),
                    },
                    {
                      label: tr(lang, 'Coffre Justificatifs', 'خزنة الوثائق الثبوتية', 'Document Vault'),
                      val: `${verifiedDocsCount} / ${documents.length} ${tr(lang, 'vérifiées', 'مؤكدة', 'verified')}`,
                      sub: `${entries.length - justifiedEntriesCount} ${tr(lang, 'écriture(s) sans pièce', 'قيد(قيود) بدون وثيقة', 'entry(ies) without doc')}`,
                    },
                  ].map((kpi, idx) => (
                    <div
                      key={idx}
                      className="bg-white border border-slate-200 rounded-xl p-5 space-y-1.5"
                    >
                      <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                      <p className="text-xl font-bold text-slate-900 font-mono tabular-nums">
                        {kpi.val}
                      </p>
                      <p className="text-xs text-slate-500">{kpi.sub}</p>
                    </div>
                  ))}
                </div>

                {/* Chart + Verification Queue Split */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">
                        {tr(lang, "Flux de Trésorerie d'Exploitation", 'تدفقات خزينة الاستغلال', 'Operating Cash Flows')}
                      </h2>
                      <p className="text-xs text-slate-500">
                        {tr(
                          lang,
                          'Mouvements Banque (512) & Caisse (53) consolidés',
                          'حركات البنك (512) والصندوق (53) المجمعة',
                          'Consolidated Bank (512) & Cash (53) movements'
                        )}
                      </p>
                    </div>
                    {entries.length > 0 ? (
                      <CashFlowChart entries={entries} lang={lang} />
                    ) : (
                      <div className="h-64 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 rounded-lg p-6">
                        <p className="text-sm font-medium text-slate-700">
                          {tr(
                            lang,
                            'Aucune donnée de trésorerie enregistrée',
                            'لا توجد بيانات خزينة مسجلة حالياً',
                            'No cash flow data recorded'
                          )}
                        </p>
                        <p className="text-xs text-slate-500 mt-1 mb-4">
                          {tr(
                            lang,
                            'Importez une facture ou pièce comptable pour alimenter le journal et archiver le justificatif.',
                            'استورد فاتورة أو وثيقة محاسبية لتغذية اليومية وأرشفة الوثيقة الثبوتية.',
                            'Import an invoice or accounting voucher to populate the ledger and archive the supporting document.'
                          )}
                        </p>
                        <button
                          type="button"
                          onClick={() => setActiveTab('entries')}
                          className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors"
                        >
                          {tr(lang, 'Saisir la première opération', 'إدخال العملية الأولى', 'Enter first transaction')}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-4">
                    <div className="space-y-3">
                      <h2 className="text-sm font-semibold text-slate-900">
                        {tr(lang, 'Contrôle des Pièces Justificatives', 'مراقبة الوثائق الثبوتية', 'Supporting Document Review')}
                      </h2>
                      {documents.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          {tr(
                            lang,
                            'Aucune pièce justificative archivée pour le moment.',
                            'لا توجد أي وثيقة ثبوتية مؤرشفة حالياً.',
                            'No supporting documents archived yet.'
                          )}
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {documents.slice(0, 5).map((doc) => (
                            <div
                              key={doc.id}
                              className="py-2.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-slate-900 truncate">
                                  {doc.fileName}
                                </p>
                                <p className="text-[11px] text-slate-500 font-mono">
                                  {doc.sha256.slice(0, 12)}...
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setInspectTarget({ documentId: doc.id })}
                                className={`px-2.5 py-1 rounded text-[11px] font-semibold shrink-0 ${
                                  doc.verificationStatus === 'verified'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : doc.verificationStatus === 'flagged'
                                    ? 'bg-rose-50 text-rose-700'
                                    : 'bg-amber-50 text-amber-800'
                                }`}
                              >
                                {doc.verificationStatus === 'verified'
                                  ? tr(lang, 'Vérifiée', 'تم التحقق', 'Verified')
                                  : doc.verificationStatus === 'flagged'
                                  ? tr(lang, 'Anomalie', 'تنبيه', 'Flagged')
                                  : tr(lang, 'Vérifier', 'مراجعة', 'Verify')}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveTab('documents')}
                      className="w-full py-2.5 px-4 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-black transition-colors"
                    >
                      {tr(lang, 'Ouvrir les Archives', 'فتح الأرشيف', 'Open Vault')} ({documents.length})
                    </button>
                  </div>
                </div>

                {auditReport && (
                  <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          {tr(lang, "Rapport d'Audit Python SCF & DGI", 'تقرير التدقيق Python لـ SCF و DGI', 'Python SCF & DGI Audit Report')}
                        </h3>
                        <p className="text-xs text-slate-500">
                          {auditReport.entriesChecked} {tr(lang, 'écriture(s) vérifiée(s)', 'قيد(قيود) مدققة', 'entry(ies) checked')} ·{' '}
                          {auditReport.totalErrors} {tr(lang, 'erreur(s)', 'خطأ(أخطاء)', 'error(s)')} ·{' '}
                          {auditReport.totalWarnings} {tr(lang, 'alerte(s)', 'تنبيه(ات)', 'warning(s)')}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          auditReport.compliant ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {auditReport.compliant
                          ? tr(lang, 'Journal Conforme', 'اليومية مطابقة', 'Ledger Compliant')
                          : tr(lang, 'Corrections Requises', 'تصحيحات مطلوبة', 'Corrections Required')}
                      </span>
                    </div>

                    {auditReport.entryReports.map((rep, idx) => (
                      <div
                        key={idx}
                        className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1"
                      >
                        <div className="flex justify-between font-medium text-slate-900">
                          <span>
                            {rep.date} · {rep.description}
                          </span>
                          <span
                            className={
                              rep.validation.valid ? 'text-emerald-700' : 'text-rose-700'
                            }
                          >
                            {rep.validation.valid
                              ? tr(lang, 'Valide', 'صحيح', 'Valid')
                              : tr(lang, 'Non conforme', 'غير مطابق', 'Non-compliant')}
                          </span>
                        </div>
                        {rep.validation.errors.map((er, ei) => (
                          <p key={ei} className="text-rose-700">
                            {tr(lang, 'Erreur :', 'خطأ:', 'Error:')} {er.message}
                          </p>
                        ))}
                        {rep.validation.warnings.map((wa, wi) => (
                          <p key={wi} className="text-amber-800">
                            {tr(lang, 'Alerte :', 'تنبيه:', 'Warning:')} {wa.message}
                          </p>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ENTRIES & PIPELINE WORKBENCH */}
            {activeTab === 'entries' && (
              <div className="space-y-6">
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        {tr(
                          lang,
                          'Acquisition & Justification des Opérations',
                          'اقتناء وتبرير العمليات المحاسبية',
                          'Transaction Capture & Supporting Documents'
                        )}
                      </h2>
                      <p className="text-xs text-slate-500">
                        {tr(
                          lang,
                          'Les pièces importées sont archivées avec empreinte SHA-256 et liées aux écritures générées.',
                          'يتم حفظ الوثائق المستوردة ببصمة رقمية SHA-256 وربطها بالقيود المحاسبية المنشأة.',
                          'Imported documents are archived with a SHA-256 digest and linked to the generated journal entries.'
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                      {(
                        [
                          { id: 'folios', label: tr(lang, 'Folios & Ouverture', 'إدخال بالصفحات والافتتاحي', 'Folios & Opening') },
                          { id: 'upload', label: t.ocrUpload },
                          { id: 'voice', label: t.voiceInput },
                          { id: 'text', label: t.textInput },
                          { id: 'manual', label: t.manualInput },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setEntryMode(mode.id)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                            entryMode === mode.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {entryMode === 'folios' && (
                    <FolioEntryWorkbench
                      lang={lang}
                      fiscalYear={company.fiscalYear}
                      activeDossierId={cabinetWorkspace.activeDossierId}
                      entries={entries}
                      journals={journals}
                      accounts={accounts}
                      contacts={contacts}
                      openingInvoices={opsWorkspace.openingInvoices || []}
                      initialJournalCode={folioInitialJournal}
                      initialSubMode={folioInitialSubMode}
                      onPostEntry={(postedEntry, options) => {
                        if (!ensureEntryWritePermission(user, lang, showBanner)) return;
                        setEntries((prev) => [postedEntry, ...prev]);
                        const jCode = inferJournalCode(postedEntry);
                        const fNum = postedEntry.folioNumber ?? 1;
                        setJournals((prev) =>
                          prev.map((j) =>
                            j.code === jCode
                              ? { ...j, folio: Math.max(j.folio || 1, fNum) }
                              : j
                          )
                        );
                        showBanner(
                          'success',
                          tr(
                            lang,
                            `Écriture enregistrée dans le journal ${jCode} (Folio ${fNum}).`,
                            `تم تسجيل القيد في اليومية ${jCode} (الصفحة ${fNum}).`,
                            `Entry posted in journal ${jCode} (Folio ${fNum}).`
                          )
                        );
                        if (options?.autoOpenAssetCard !== false) {
                          triggerAutoAssetCheck(postedEntry);
                        }
                      }}
                      onPostOpeningBatch={(openingEntry, newInvoices) => {
                        if (!ensureEntryWritePermission(user, lang, showBanner)) return;
                        setEntries((prev) => [openingEntry, ...prev]);
                        setOpsWorkspace((prev) => ({
                          ...prev,
                          openingInvoices: [...newInvoices, ...(prev.openingInvoices || [])],
                        }));
                        showBanner(
                          'success',
                          tr(
                            lang,
                            `Bilan d'ouverture enregistré (${newInvoices.length} facture(s) suivie(s)).`,
                            `تم تسجيل الرصيد الافتتاحي (${newInvoices.length} فاتورة للمتابعة).`,
                            `Opening balance posted (${newInvoices.length} tracked invoice(s)).`
                          )
                        );
                      }}
                      onSettleOpeningInvoice={(invoiceId, settlementEntry, paidAmount) => {
                        if (!ensureEntryWritePermission(user, lang, showBanner)) return;
                        setEntries((prev) => [settlementEntry, ...prev]);
                        const nowIso = new Date().toISOString();
                        setOpsWorkspace((prev) => ({
                          ...prev,
                          openingInvoices: (prev.openingInvoices || []).map((inv) => {
                            if (inv.id !== invoiceId) return inv;
                            const nextPaid = round2(inv.paidAmount + paidAmount);
                            const nextRem = round2(Math.max(0, inv.originalAmount - nextPaid));
                            return {
                              ...inv,
                              paidAmount: nextPaid,
                              remainingAmount: nextRem,
                              status: nextRem <= 0.01 ? 'settled' : 'partial',
                              settlementEntryIds: [...inv.settlementEntryIds, settlementEntry.id],
                              updatedAt: nowIso,
                            };
                          }),
                        }));
                        showBanner(
                          'success',
                          tr(
                            lang,
                            'Règlement de facture d’ouverture comptabilisé.',
                            'تم تسجيل تسوية الفاتورة الافتتاحية بنجاح.',
                            'Opening invoice settlement posted.'
                          )
                        );
                      }}
                      onCreateAccount={handleInlineCreateAccount}
                      onCreateContact={handleInlineCreateContact}
                      onOpenCorrection={(entryToFix) => setCorrectionTarget(entryToFix)}
                      onInspectEntry={(entryToInspect) =>
                        setInspectTarget({ entryId: entryToInspect.id, documentId: entryToInspect.documentId })
                      }
                      onNotify={showBanner}
                    />
                  )}

                  {entryMode === 'upload' && (
                    <div className="space-y-4">
                      <DocumentPipelinePanel
                        lang={lang}
                        fiscalYear={company.fiscalYear}
                        aiEnabled={aiEnabled}
                        onEntriesExtracted={(newEntries, storedDoc) => {
                          setDocuments((prev) =>
                            prev.some((d) => d.id === storedDoc.id)
                              ? prev
                              : [storedDoc, ...prev]
                          );
                          const matches47 = findMatchingAccount47EntriesForDocument(storedDoc, entries);
                          setPending47MatchNotice(
                            matches47.length > 0 ? { doc: storedDoc, matches: matches47 } : null
                          );
                          if (newEntries.length > 0) {
                            setPendingEntries((prev) => [...newEntries, ...prev]);
                            showBanner(
                              'success',
                              tr(
                                lang,
                                `Pièce "${storedDoc.fileName}" archivée et ${newEntries.length} écriture(s) proposée(s).`,
                                `تمت أرشفة الوثيقة "${storedDoc.fileName}" واقتراح ${newEntries.length} قيد(قيود).`,
                                `Document "${storedDoc.fileName}" archived and ${newEntries.length} entry(ies) proposed.`
                              )
                            );
                          } else {
                            showBanner(
                              'info',
                              tr(
                                lang,
                                `Pièce "${storedDoc.fileName}" archivée dans le coffre documentaire.`,
                                `تمت أرشفة الوثيقة "${storedDoc.fileName}" في خزنة الوثائق.`,
                                `Document "${storedDoc.fileName}" archived in the document vault.`
                              )
                            );
                          }
                        }}
                      />

                      {pending47MatchNotice && (
                        <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-xl space-y-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-indigo-950">
                              {tr(
                                lang,
                                `Correspondance détectée avec ${pending47MatchNotice.matches.length} paiement(s) en attente (Compte 47) :`,
                                `تم رصد تطابق مع ${pending47MatchNotice.matches.length} دفعة(دفعات) معلقة في حساب 47:`,
                                `Detected match with ${pending47MatchNotice.matches.length} pending Account 47 payment(s):`
                              )}
                            </span>
                            <button
                              type="button"
                              onClick={() => setPending47MatchNotice(null)}
                              className="text-slate-500 hover:text-slate-900"
                            >
                              ✕
                            </button>
                          </div>
                          {pending47MatchNotice.matches.slice(0, 3).map((m) => (
                            <div
                              key={m.entry.id}
                              className="flex flex-wrap items-center justify-between gap-2 bg-white border border-indigo-200 rounded-lg px-3 py-2"
                            >
                              <div>
                                <div className="font-semibold text-slate-900">
                                  {m.entry.date} · {m.entry.description}
                                </div>
                                <div className="text-[11px] text-indigo-700 font-medium">
                                  {lang === 'ar' ? m.matchReasonAr : lang === 'en' ? m.matchReasonEn : m.matchReasonFr}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  const targetDoc = pending47MatchNotice.doc;
                                  setEntries((prev) =>
                                    prev.map((x) =>
                                      x.id === m.entry.id
                                        ? {
                                            ...x,
                                            justifyingDocumentId: targetDoc.id,
                                            documentId: x.documentId || targetDoc.id,
                                            documentUrl: x.documentUrl || targetDoc.fileUrl,
                                          }
                                        : x
                                    )
                                  );
                                  setReconcilInitialSubTab('payments_47');
                                  setActiveTab('reconciliation');
                                  setPending47MatchNotice(null);
                                  showBanner(
                                    'success',
                                    tr(
                                      lang,
                                      'Pièce liée à l’écriture en Compte 47. Confirmez pour solder le compte 47.',
                                      'تم ربط الوثيقة بقيد حساب 47. أكد لتسوية الحساب.',
                                      'Document linked to Account 47 entry. Confirm to clear Account 47.'
                                    )
                                  );
                                }}
                                className="px-3 py-1.5 font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md whitespace-nowrap"
                              >
                                {tr(lang, 'Lier & Régulariser 47', 'ربط وتسوية 47', 'Link & Regularize 47')}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {entryMode === 'voice' && (
                    <VoiceCapturePanel
                      lang={lang}
                      onGenerateFromTranscript={handleVoiceTranscriptAnalysis}
                    />
                  )}

                  {entryMode === 'text' && (
                    <div className={`space-y-4 ${isRTL ? 'text-right' : 'text-left'}`}>
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-slate-600 block">
                          {tr(
                            lang,
                            "Décrivez l'opération comptable en langage naturel",
                            'صف العملية المحاسبية بلغة طبيعية',
                            'Describe the accounting transaction in plain language'
                          )}
                        </label>
                        <textarea
                          rows={3}
                          value={textPrompt}
                          onChange={(e) => setTextPrompt(e.target.value)}
                          placeholder={tr(
                            lang,
                            'Ex : Achat de fournitures de bureau 25 000 DZD HT, TVA 19%, payé en espèces le 12/11/2024...',
                            'مثال: شراء لوازم مكتبية بمبلغ 25,000 دج خارج الرسم، TVA 19%، مسددة نقداً بتاريخ 12/11/2024...',
                            'e.g.: Purchase of office supplies 25,000 DZD excl. tax, VAT 19%, paid in cash on 12/11/2024...'
                          )}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-sm text-slate-900 outline-none focus:border-indigo-600 transition-colors"
                        />
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {getTextPresets(lang).map((preset, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setTextPrompt(preset)}
                            className={`${isRTL ? 'text-right' : 'text-left'} text-xs text-slate-600 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-lg transition-colors`}
                          >
                            {tr(lang, `Exemple ${idx + 1}`, `مثال ${idx + 1}`, `Example ${idx + 1}`)}
                          </button>
                        ))}
                      </div>

                      {textError && (
                        <div className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-4 py-3">
                          {textError}
                        </div>
                      )}

                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={!textPrompt.trim() || isAnalyzingText}
                          onClick={handleTextAnalysis}
                          className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors disabled:opacity-40"
                        >
                          {isAnalyzingText ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          {tr(lang, 'Analyser & Vérifier SCF', 'تحليل والتحقق حسب SCF', 'Analyze & Verify SCF')}
                        </button>
                      </div>
                    </div>
                  )}

                  {entryMode === 'manual' && (
                    <div className="py-5 flex flex-col items-center justify-center text-center space-y-3">
                      <p className="text-xs text-slate-500 max-w-md">
                        {tr(
                          lang,
                          "Créez une écriture multi-lignes manuellement et joignez sa pièce justificative directement dans l'éditeur.",
                          'أنشئ قيداً متعدد الأسطر يدوياً وأرفق الوثيقة الثبوتية مباشرة داخل المحرر.',
                          'Create a multi-line journal entry manually and attach its supporting document directly in the editor.'
                        )}
                      </p>
                      <button
                        type="button"
                        onClick={handleManualEntry}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        {tr(lang, 'Nouvelle écriture manuelle', 'قيد يدوي جديد', 'New Manual Entry')}
                      </button>
                    </div>
                  )}
                </div>

                {/* Pending Entries Review Queue */}
                {pendingEntries.length > 0 && (() => {
                  const confirmablePending = pendingEntries.filter((pe) => {
                    const td = pe.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
                    const tc = pe.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
                    const balanced = Math.abs(td - tc) < 0.01 && td > 0;
                    const noErrors = pe.validation ? pe.validation.errors.length === 0 : true;
                    return balanced && noErrors;
                  });
                  return (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <h3 className="text-sm font-semibold text-slate-900">
                          {tr(lang, 'Propositions à valider', 'المقترحات المطلوب تأكيدها', 'Proposals Pending Approval')} ({pendingEntries.length})
                        </h3>
                        {pendingEntries.length > 1 && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setPendingEntries([])}
                              className="px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors"
                            >
                              {tr(lang, 'Tout rejeter', 'رفض الكل', 'Reject All')}
                            </button>
                            {confirmablePending.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const ids = new Set(confirmablePending.map((c) => c.id));
                                  const newlyConfirmed = confirmablePending.map((c) => ({
                                    ...c,
                                    status: EntryStatus.CONFIRMED,
                                  }));
                                  setEntries((prev) => [...newlyConfirmed, ...prev]);
                                  setPendingEntries((prev) => prev.filter((x) => !ids.has(x.id)));
                                  if (newlyConfirmed.length > 0) {
                                    triggerAutoAssetCheck(newlyConfirmed[0]);
                                  }
                                  showBanner(
                                    'success',
                                    tr(
                                      lang,
                                      `${confirmablePending.length} écriture(s) équilibrée(s) enregistrée(s) au Livre Journal.`,
                                      `تم تسجيل ${confirmablePending.length} قيد(قيود) متوازنة في دفتر اليومية.`,
                                      `${confirmablePending.length} balanced entry(ies) posted to the Journal Book.`
                                    )
                                  );
                                }}
                                className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors"
                              >
                                {tr(
                                  lang,
                                  `Tout valider (${confirmablePending.length} équilibrées)`,
                                  `تأكيد الكل (${confirmablePending.length} متوازنة)`,
                                  `Approve All (${confirmablePending.length} balanced)`
                                )}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      {pendingEntries.map((e) => (
                        <EntryEditor
                          key={e.id}
                          entry={e}
                          lang={lang}
                          fiscalYear={company.fiscalYear}
                          accounts={accounts}
                          journals={journals}
                          contacts={contacts}
                          onCreateAccount={handleInlineCreateAccount}
                          onCreateContact={handleInlineCreateContact}
                          onDocumentStored={(doc) =>
                            setDocuments((prev) =>
                              prev.some((d) => d.id === doc.id) ? prev : [doc, ...prev]
                            )
                          }
                        onConfirm={(confirmed) => {
                          if (!ensureEntryWritePermission(user, lang, showBanner)) return;
                          const confirmedEntry = { ...confirmed, status: EntryStatus.CONFIRMED };
                          setEntries((prev) => [confirmedEntry, ...prev]);
                          setPendingEntries((prev) => prev.filter((x) => x.id !== e.id));
                          showBanner(
                            'success',
                            tr(
                              lang,
                              'Écriture enregistrée au Livre Journal.',
                              'تم تسجيل القيد في دفتر اليومية.',
                              'Entry posted to the Journal Book.'
                            )
                          );
                          triggerAutoAssetCheck(confirmedEntry);
                        }}
                        onCancel={() =>
                          setPendingEntries((prev) => prev.filter((x) => x.id !== e.id))
                        }
                      />
                    ))}
                    </div>
                  );
                })()}

                {/* Confirmed Journal Ledger */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        {t.journal} ({filteredEntries.length})
                      </h3>
                      <p className="text-xs text-slate-500">
                        {tr(
                          lang,
                          'Cliquez sur "Vérifier Pièce" pour inspecter la pièce justificative stockée et son empreinte SHA-256',
                          'انقر على "التحقق من الوثيقة" لمعاينة الوثيقة الثبوتية المحفوظة وبصمتها SHA-256',
                          'Click "Verify Document" to inspect the stored supporting file and its SHA-256 digest'
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={ledgerSearch}
                          onChange={(e) => setLedgerSearch(e.target.value)}
                          placeholder={tr(
                            lang,
                            'Rechercher compte ou libellé...',
                            'بحث بالحساب أو البيان...',
                            'Search account or description...'
                          )}
                          className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 outline-none focus:border-indigo-600"
                        />
                      </div>
                      <select
                        value={ledgerJournalFilter}
                        onChange={(e) => setLedgerJournalFilter(e.target.value)}
                        className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-indigo-600"
                      >
                        <option value="all">{tr(lang, 'Tous journaux', 'كل اليوميات', 'All Journals')}</option>
                        {journals.map((j) => (
                          <option key={j.code} value={j.code}>
                            {j.code} — {getJournalDisplayLabel(j, lang)}
                          </option>
                        ))}
                      </select>
                      <select
                        value={ledgerSourceFilter}
                        onChange={(e) => setLedgerSourceFilter(e.target.value)}
                        className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-indigo-600"
                      >
                        <option value="all">{tr(lang, 'Toutes sources', 'كل المصادر', 'All Sources')}</option>
                        <option value="ocr">{tr(lang, 'OCR Image', 'صورة OCR', 'Image OCR')}</option>
                        <option value="pdf">PDF</option>
                        <option value="excel">Excel</option>
                        <option value="word">Word</option>
                        <option value="voice">{tr(lang, 'Vocal', 'صوتي', 'Voice')}</option>
                        <option value="text">{tr(lang, 'Texte', 'نصي', 'Text')}</option>
                        <option value="manual">{tr(lang, 'Manuel', 'يدوي', 'Manual')}</option>
                      </select>
                    </div>
                  </div>

                  {filteredEntries.length === 0 ? (
                    <div className="p-10 text-center space-y-2">
                      <FileText className="w-8 h-8 text-slate-300 mx-auto" />
                      <p className="text-sm font-medium text-slate-700">{t.noEntries}</p>
                      <p className="text-xs text-slate-500">
                        {tr(
                          lang,
                          "Validez une proposition ci-dessus pour l'inscrire au journal.",
                          'قم بتأكيد مقترح أعلاه لتسجيله في دفتر اليومية.',
                          'Confirm a proposal above to post it to the ledger.'
                        )}
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className={`w-full ${isRTL ? 'text-right' : 'text-left'} text-xs`}>
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <tr>
                            <th className="px-4 py-3">{tr(lang, 'Date', 'التاريخ', 'Date')}</th>
                            <th className="px-3 py-3 w-24">{tr(lang, 'Jnl / Folio', 'اليومية / ص', 'Jnl / Folio')}</th>
                            <th className="px-4 py-3">{tr(lang, 'Libellé & Imputations SCF', 'البيان وتوجيهات SCF', 'Description & SCF Accounts')}</th>
                            <th className={`px-4 py-3 ${isRTL ? 'text-left' : 'text-right'}`}>{t.debit}</th>
                            <th className={`px-4 py-3 ${isRTL ? 'text-left' : 'text-right'}`}>{t.credit}</th>
                            <th className="px-4 py-3">{tr(lang, 'Pièce Justificative', 'الوثيقة الثبوتية', 'Supporting Doc')}</th>
                            <th className="px-4 py-3">{tr(lang, 'Conformité', 'المطابقة', 'Compliance')}</th>
                            <th className={`px-4 py-3 ${isRTL ? 'text-left' : 'text-right'}`}>{tr(lang, 'Actions', 'الإجراءات', 'Actions')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredEntries.map((entry) => {
                            const totD = entry.lines.reduce(
                              (s, l) => s + (Number(l.debit) || 0),
                              0
                            );
                            const totC = entry.lines.reduce(
                              (s, l) => s + (Number(l.credit) || 0),
                              0
                            );
                            const jCode = inferJournalCode(entry);
                            const doc = entry.documentId ? docById.get(entry.documentId) : undefined;
                            return (
                              <tr key={entry.id} className="hover:bg-slate-50/70">
                                <td className="px-4 py-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                  {entry.date}
                                </td>
                                <td className="px-3 py-3 whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    <span className="px-2 py-0.5 font-mono font-bold text-[11px] rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                      {jCode}
                                    </span>
                                    <span className="px-1.5 py-0.5 font-mono text-[10px] rounded bg-slate-100 text-slate-600">
                                      F{entry.folioNumber ?? 1}
                                    </span>
                                    {entry.correctionType && (
                                      <span
                                        className={`px-1.5 py-0.5 font-mono text-[10px] font-bold rounded ${
                                          entry.correctionType === 'negative_storno'
                                            ? 'bg-rose-100 text-rose-700'
                                            : entry.correctionType === 'reversal'
                                              ? 'bg-amber-100 text-amber-800'
                                              : 'bg-sky-100 text-sky-700'
                                        }`}
                                      >
                                        {entry.correctionType === 'negative_storno'
                                          ? '-S'
                                          : entry.correctionType === 'reversal'
                                            ? 'R'
                                            : 'M'}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-3">
                                  <div className="font-semibold text-slate-900">
                                    {entry.description}
                                  </div>
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    {entry.lines
                                      .map(
                                        (l) =>
                                          `${l.accountCode}${l.auxiliaryCode ? `/${l.auxiliaryCode}` : ''} (${l.accountName})`
                                      )
                                      .join(' · ')}
                                  </div>
                                  {(entry.paymentMethod || entry.paymentReference || entry.lines.some((l) => isAccount47Code(l.accountCode))) && (
                                    <div className="text-[11px] mt-1 flex flex-wrap items-center gap-2">
                                      {(entry.paymentMethod || entry.paymentReference) && (
                                        <span className="font-mono text-indigo-700 font-medium tabular-nums">
                                          {getPaymentMethodLabel(entry.paymentMethod, lang)}
                                          {entry.paymentReference ? ` · ${entry.paymentReference}` : ''}
                                        </span>
                                      )}
                                      {entry.lines.some((l) => isAccount47Code(l.accountCode)) && (
                                        <span
                                          className={`font-semibold ${
                                            entry.suspenseStatus === 'regularized_47'
                                              ? 'text-emerald-700'
                                              : 'text-amber-700'
                                          }`}
                                        >
                                          {entry.suspenseStatus === 'regularized_47'
                                            ? tr(lang, 'Cpt 47 régularisé', 'حساب 47 مسوى', 'Acc 47 cleared')
                                            : tr(lang, 'Cpt 47 en attente de justificatif vérifié', 'حساب 47 بانتظار وثيقة مؤكدة', 'Acc 47 awaiting verified doc')}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td
                                  className={`px-4 py-3 ${isRTL ? 'text-left' : 'text-right'} font-mono tabular-nums font-semibold whitespace-nowrap ${
                                    totD < 0 ? 'text-rose-600' : 'text-slate-900'
                                  }`}
                                >
                                  {totD.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                </td>
                                <td
                                  className={`px-4 py-3 ${isRTL ? 'text-left' : 'text-right'} font-mono tabular-nums font-semibold whitespace-nowrap ${
                                    totC < 0 ? 'text-rose-600' : 'text-slate-900'
                                  }`}
                                >
                                  {totC.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  {doc ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setInspectTarget({ entryId: entry.id, documentId: doc.id })
                                      }
                                      className={`inline-flex items-center gap-1.5 ${isRTL ? 'text-right' : 'text-left'} hover:underline`}
                                    >
                                      {doc.verificationStatus === 'verified' ? (
                                        <FileCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                      ) : doc.verificationStatus === 'flagged' ? (
                                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                      ) : (
                                        <Paperclip className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                      )}
                                      <span className="max-w-[140px] truncate font-medium text-slate-800">
                                        {doc.fileName}
                                      </span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setInspectTarget({ entryId: entry.id })}
                                      className="inline-flex items-center gap-1 text-amber-700 hover:underline font-medium"
                                    >
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                      {tr(lang, 'Joindre pièce', 'إرفاق وثيقة', 'Attach Doc')}
                                    </button>
                                  )}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  {entry.validation ? (
                                    <span
                                      className={`font-medium ${
                                        entry.validation.valid
                                          ? 'text-emerald-700'
                                          : 'text-rose-700'
                                      }`}
                                    >
                                      {entry.validation.valid
                                        ? tr(lang, 'Conforme', 'مطابق', 'Compliant')
                                        : tr(lang, 'Alerte', 'تنبيه', 'Warning')}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">
                                      {tr(lang, 'Confirmée', 'مؤكد', 'Confirmed')}
                                    </span>
                                  )}
                                </td>
                                <td className={`px-4 py-3 ${isRTL ? 'text-left' : 'text-right'} whitespace-nowrap`}>
                                  <div className="inline-flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCommentTarget({
                                          targetType: 'entry',
                                          targetId: entry.id,
                                          targetLabel: `${entry.date} · ${entry.description}`,
                                        })
                                      }
                                      className="p-1 text-slate-400 hover:text-indigo-600 transition-colors"
                                      title={tr(lang, 'Commentaires / révision', 'التعليقات / المراجعة', 'Comments / Review')}
                                    >
                                      <MessageSquare className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setInspectTarget({
                                          entryId: entry.id,
                                          documentId: doc?.id,
                                        })
                                      }
                                      className="px-2.5 py-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded transition-colors"
                                    >
                                      {t.verifyDocument}
                                    </button>
                                    {hasPermission(user.role, 'entries:write') && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => setCorrectionTarget(entry)}
                                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 rounded transition-colors"
                                          title={tr(lang, 'Corriger (3 méthodes)', 'تصحيح القيد (3 طرق)', 'Correct Entry (3 methods)')}
                                        >
                                          <Wrench className="w-3 h-3" />
                                          {tr(lang, 'Corriger', 'تصحيح', 'Correct')}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEntries((prev) => prev.filter((x) => x.id !== entry.id));
                                          }}
                                          className="p-1 text-slate-400 hover:text-rose-600 transition-colors"
                                          title={t.delete}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </>
                                    )}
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

            {/* JOURNAUX AUXILIAIRES */}
            {activeTab === 'journals' && (
              <JournalsManagerPanel
                journals={journals}
                entries={entries}
                lang={lang}
                onUpdateJournals={(next) => setJournals(mergeWithDefaultJournals(next))}
                onInspectEntry={(entry) =>
                  setInspectTarget({ entryId: entry.id, documentId: entry.documentId })
                }
                onOpenInLedger={(jCode) => {
                  setLedgerJournalFilter(jCode);
                  setActiveTab('entries');
                }}
                onOpenFolioEntry={(jCode) => {
                  setFolioInitialJournal(jCode);
                  setFolioInitialSubMode(jCode === 'O1' ? 'opening' : 'folios');
                  setEntryMode('folios');
                  setActiveTab('entries');
                }}
                onNotify={showBanner}
              />
            )}

            {/* BALANCE DES COMPTES & GRAND LIVRE */}
            {activeTab === 'balances' && (
              <AccountsBalancePanel
                accounts={accounts}
                entries={entries}
                lang={lang}
                onInspectEntry={(entryId) => {
                  const found = entries.find((x) => x.id === entryId);
                  setInspectTarget({ entryId, documentId: found?.documentId });
                }}
                onNotify={showBanner}
              />
            )}

            {/* DOCUMENT STORAGE VAULT */}
            {activeTab === 'documents' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h1 className="text-xl font-bold text-slate-900">
                      {tr(
                        lang,
                        "Coffre d'Archives & Pièces Justificatives",
                        'خزنة الأرشيف والوثائق الثبوتية',
                        'Document Archive & Supporting Vault'
                      )}
                    </h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {tr(
                        lang,
                        'Conservation persistante sur disque avec empreinte cryptographique SHA-256 et contrôle ultérieur des écritures.',
                        'حفظ دائم على القرص ببصمة رقمية SHA-256 وإمكانية المراجعة اللاحقة للقيود المحاسبية.',
                        'Persistent disk retention with SHA-256 cryptographic digest and downstream entry verification.'
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isUploadingVaultDoc}
                      onClick={() => vaultUploadRef.current?.click()}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      {isUploadingVaultDoc ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {tr(lang, 'Archiver une pièce', 'أرشفة وثيقة', 'Archive Document')}
                    </button>
                    <input
                      ref={vaultUploadRef}
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleDirectVaultUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>

                {/* Summary Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <p className="text-xs text-slate-500">
                      {tr(lang, 'Total pièces stockées', 'إجمالي الوثائق المحفوظة', 'Total Stored Documents')}
                    </p>
                    <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                      {documents.length}
                    </p>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <p className="text-xs text-slate-500">
                      {tr(lang, 'Pièces vérifiées & conformes', 'الوثائق المؤكدة والمطابقة', 'Verified & Compliant')}
                    </p>
                    <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                      {verifiedDocsCount}
                    </p>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <p className="text-xs text-slate-500">
                      {tr(lang, 'En attente de contrôle', 'في انتظار المراجعة', 'Pending Review')}
                    </p>
                    <p className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
                      {pendingDocsCount}
                    </p>
                  </div>
                </div>

                {/* Documents Table */}
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={docSearch}
                        onChange={(e) => setDocSearch(e.target.value)}
                        placeholder={tr(
                          lang,
                          'Rechercher fichier, NIF, tiers ou SHA-256...',
                          'بحث بالملف أو NIF أو الطرف أو SHA-256...',
                          'Search filename, NIF, party or SHA-256...'
                        )}
                        className="pl-8 pr-3 py-1.5 w-72 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 outline-none focus:border-indigo-600"
                      />
                    </div>
                    <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                      {(
                        [
                          { id: 'all', label: tr(lang, 'Toutes', 'الكل', 'All') },
                          { id: 'pending', label: tr(lang, 'En attente', 'قيد الانتظار', 'Pending') },
                          { id: 'verified', label: tr(lang, 'Vérifiées', 'مؤكدة', 'Verified') },
                          { id: 'flagged', label: tr(lang, 'Anomalies', 'تنبيهات', 'Flagged') },
                        ] as const
                      ).map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => setDocStatusFilter(st.id)}
                          className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                            docStatusFilter === st.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredDocuments.length === 0 ? (
                    <div className="p-12 text-center space-y-2">
                      <FolderArchive className="w-9 h-9 text-slate-300 mx-auto" />
                      <p className="text-sm font-medium text-slate-700">
                        {tr(lang, 'Aucune pièce justificative archivée', 'لا توجد وثائق ثبوتية مؤرشفة', 'No archived supporting documents')}
                      </p>
                      <p className="text-xs text-slate-500">
                        {tr(
                          lang,
                          'Importez des justificatifs depuis "Saisie & Opérations" ou archivez un fichier directement ici.',
                          'استورد الوثائق الثبوتية من "العمليات المحاسبية" أو قم بأرشفة ملف مباشرة هنا.',
                          'Import receipts from "Operations & Entry" or archive a file directly here.'
                        )}
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className={`w-full ${isRTL ? 'text-right' : 'text-left'} text-xs`}>
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <tr>
                            <th className="px-4 py-3">{tr(lang, 'Document', 'الوثيقة', 'Document')}</th>
                            <th className="px-4 py-3">{tr(lang, 'Type', 'النوع', 'Type')}</th>
                            <th className="px-4 py-3">{tr(lang, 'Empreinte SHA-256', 'بصمة SHA-256', 'SHA-256 Digest')}</th>
                            <th className="px-4 py-3">{tr(lang, 'Écriture Justifiée', 'القيد المبرر', 'Linked Entry')}</th>
                            <th className="px-4 py-3">{tr(lang, 'Statut Contrôle', 'حالة المراقبة', 'Verification')}</th>
                            <th className={`px-4 py-3 ${isRTL ? 'text-left' : 'text-right'}`}>{tr(lang, 'Actions', 'الإجراءات', 'Actions')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredDocuments.map((doc) => {
                            const linkedList = entriesByDocId.get(doc.id) || [];
                            const linkedEntry = linkedList[0];
                            return (
                              <tr key={doc.id} className="hover:bg-slate-50/70">
                                <td className="px-4 py-3">
                                  <div className="font-semibold text-slate-900">
                                    {doc.fileName}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {(doc.sizeBytes / 1024).toFixed(1)} {tr(lang, 'Ko', 'ك.ب', 'KB')} ·{' '}
                                    {new Date(doc.uploadedAt).toLocaleDateString()}
                                  </div>
                                </td>
                                <td className="px-4 py-3 uppercase font-mono text-[11px] text-slate-600">
                                  {doc.sourceType}
                                </td>
                                <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                                  {doc.sha256.slice(0, 16)}...
                                </td>
                                <td className="px-4 py-3">
                                  {linkedEntry ? (
                                    <div>
                                      <span className="font-medium text-slate-800 block truncate max-w-[200px]">
                                        {linkedList.length > 1
                                          ? `${linkedList.length} ${tr(lang, 'écritures liées', 'قيود مرتبطة', 'linked entries')} (${linkedEntry.description})`
                                          : linkedEntry.description}
                                      </span>
                                      <span className="text-[11px] font-mono text-slate-500">
                                        {linkedEntry.date}
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-slate-400">
                                      {tr(lang, 'Non liée', 'غير مرتبطة', 'Unlinked')}
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  <span
                                    className={`font-semibold ${
                                      doc.verificationStatus === 'verified'
                                        ? 'text-emerald-700'
                                        : doc.verificationStatus === 'flagged'
                                        ? 'text-rose-700'
                                        : 'text-amber-700'
                                    }`}
                                  >
                                    {doc.verificationStatus === 'verified'
                                      ? tr(lang, 'Vérifié', 'تم التحقق', 'Verified')
                                      : doc.verificationStatus === 'flagged'
                                      ? tr(lang, 'Anomalie', 'تنبيه', 'Flagged')
                                      : tr(lang, 'En attente', 'قيد الانتظار', 'Pending')}
                                  </span>
                                </td>
                                <td className={`px-4 py-3 ${isRTL ? 'text-left' : 'text-right'} whitespace-nowrap`}>
                                  <div className="inline-flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setInspectTarget({
                                          documentId: doc.id,
                                          entryId: linkedEntry?.id,
                                        })
                                      }
                                      className="px-3 py-1.5 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded transition-colors"
                                    >
                                      {tr(lang, 'Ouvrir & Vérifier', 'فتح ومراجعة', 'Open & Verify')}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        downloadAuthenticatedFile(doc.fileUrl, doc.fileName).catch((err) =>
                                          showBanner('error', err?.message || 'Erreur de téléchargement.')
                                        )
                                      }
                                      className="p-1.5 text-slate-500 hover:text-slate-900"
                                      title={tr(lang, 'Télécharger', 'تحميل', 'Download')}
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteDocument(doc.id)}
                                      className="p-1.5 text-slate-400 hover:text-rose-600"
                                      title={t.delete}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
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

            {/* REPORTS / LIASSE FISCALE */}
            {activeTab === 'reports' && (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-6 border-b border-slate-200 flex flex-wrap gap-4 justify-between items-center">
                  <div>
                    <p className="text-xs font-medium text-indigo-600">
                      {tr(
                        lang,
                        `Administration Fiscale · DGI Algérie · ${LIASSE_TABLES.length} Tableaux Générés Automatiquement`,
                        `الإدارة الجبائية · المديرية العامة للضرائب الجزائرية · ${LIASSE_TABLES.length} جدولاً مولداً تلقائياً`,
                        `Tax Administration · DGI Algeria · ${LIASSE_TABLES.length} Auto-Generated Schedules`
                      )}
                    </p>
                    <h2 className="text-xl font-bold text-slate-900 mt-0.5">
                      {getLiasseTableTitle(reportView, lang)}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      {tr(
                        lang,
                        `Exercice au 31/12/${company.fiscalYear} · Calcul automatique en temps réel par Python SCF Engine (DZD)`,
                        `السنة المالية المقفلة في 31/12/${company.fiscalYear} · حساب تلقائي فوري عبر محرك Python SCF (دج)`,
                        `Fiscal Year ended 31/12/${company.fiscalYear} · Real-time automated calculation by Python SCF Engine (DZD)`
                      )}
                      {liasseData?.generatedAt
                        ? ` · ${tr(lang, 'MAJ', 'تحديث', 'Updated')} ${new Date(liasseData.generatedAt).toLocaleTimeString()}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={reportView}
                      onChange={(e) => setReportView(Number(e.target.value))}
                      className="md:hidden bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium outline-none focus:border-indigo-600"
                    >
                      {LIASSE_TABLES.map((_, idx) => (
                        <option key={idx} value={idx}>
                          {getLiasseTableTitle(idx, lang)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleRegenerateLiasse}
                      disabled={isGeneratingLiasse}
                      className="inline-flex items-center gap-1.5 bg-slate-100 text-slate-700 px-3.5 py-2.5 rounded-lg text-xs font-semibold hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isGeneratingLiasse ? 'animate-spin' : ''}`} />
                      {tr(lang, 'Régénérer', 'إعادة التوليد', 'Regenerate')}
                    </button>
                    <button
                      type="button"
                      onClick={exportToExcel}
                      className="inline-flex items-center gap-2 bg-white border border-slate-200 text-slate-800 px-3.5 py-2.5 rounded-lg text-xs font-semibold hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Download className="w-4 h-4" />
                      {tr(lang, 'Exporter Tableau', 'تصدير الجدول', 'Export Table')}
                    </button>
                    <button
                      type="button"
                      onClick={exportFullLiasseToExcel}
                      className="inline-flex items-center gap-2 bg-slate-900 text-white px-4 py-2.5 rounded-lg text-xs font-semibold hover:bg-black transition-colors whitespace-nowrap shrink-0"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      {tr(
                        lang,
                        'Exporter Liasse Complète (17)',
                        'تصدير الحزمة الكاملة (17)',
                        'Export Full Tax Bundle (17)'
                      )}
                    </button>
                  </div>
                </div>

                <div className="p-6 overflow-x-auto">
                  <table className={`w-full ${isRTL ? 'text-right' : 'text-left'} text-xs border-collapse border border-slate-300`}>
                    <thead className="bg-slate-50 text-slate-700 font-semibold">
                      <tr>
                        <th className="px-4 py-3 border border-slate-300 w-20 text-center">
                          {tr(lang, 'REF', 'المرجع', 'REF')}
                        </th>
                        <th className="px-4 py-3 border border-slate-300">
                          {tr(lang, 'LIBELLÉ RUBRIQUE SCF', 'بيان البند المحاسبي (SCF)', 'SCF LINE ITEM')}
                        </th>
                        <th className={`px-4 py-3 border border-slate-300 ${isRTL ? 'text-left' : 'text-right'} w-44`}>
                          {tr(lang, 'MONTANT BRUT N (DZD)', 'المبلغ الإجمالي N (دج)', 'GROSS AMOUNT N (DZD)')}
                        </th>
                        <th className={`px-4 py-3 border border-slate-300 ${isRTL ? 'text-left' : 'text-right'} w-44`}>
                          {tr(lang, 'MONTANT N-1 (DZD)', 'المبلغ N-1 (دج)', 'AMOUNT N-1 (DZD)')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {getTableRows(reportView).map((row, idx) => (
                        <tr
                          key={idx}
                          className={
                            row.isTotal
                              ? 'bg-slate-900 text-white font-semibold'
                              : 'text-slate-800 hover:bg-slate-50'
                          }
                        >
                          <td className="px-4 py-3 border border-slate-300 text-center font-mono">
                            {row.ref}
                          </td>
                          <td className="px-4 py-3 border border-slate-300">
                            {row.label} {row.code ? `(${row.code})` : ''}
                          </td>
                          <td className={`px-4 py-3 border border-slate-300 ${isRTL ? 'text-left' : 'text-right'} font-mono tabular-nums`}>
                            {Number(row.amount || 0).toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                          <td className={`px-4 py-3 border border-slate-300 ${isRTL ? 'text-left' : 'text-right'} font-mono tabular-nums opacity-70`}>
                            {Number(row.previousAmount || 0).toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* DÉCLARATIONS ET OBLIGATIONS LÉGALES */}
            {activeTab === 'obligations' && (
              <ObligationsHubPanel
                workspace={taxWorkspace}
                legacyCompany={company}
                entries={entries}
                contacts={contacts}
                liasseData={liasseData}
                user={user}
                lang={lang}
                onUpdateWorkspace={setTaxWorkspace}
                onNotify={showBanner}
              />
            )}

            {/* FINANCIAL ANALYSIS & RATIOS */}
            {activeTab === 'analysis' && (
              <FinancialAnalysisPanel
                analysis={financialAnalysis}
                lang={lang}
                fiscalYear={company.fiscalYear}
                companyName={company.name}
                entriesCount={entries.length}
                onExportSuccess={(msg) => showBanner('success', msg)}
              />
            )}

            {/* SCF CHART OF ACCOUNTS */}
            {activeTab === 'scf' && (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-6 border-b border-slate-200 flex flex-wrap justify-between items-center gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-lg font-bold text-slate-900">
                        {lang === 'ar'
                          ? 'مدونة الحسابات للنظام المحاسبي المالي (SCF)'
                          : lang === 'en'
                            ? 'Algerian SCF Chart of Accounts'
                            : 'Nomenclature officielle des comptes SCF'}
                      </h2>
                      <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded">
                        {accounts.length} {tr(lang, 'comptes', 'حساب', 'accounts')}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {SCF_LEGAL_REFERENCE[lang]}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddAccount(!showAddAccount)}
                    className="inline-flex items-center gap-1.5 bg-slate-900 text-white px-4 py-2 rounded-lg text-xs font-semibold hover:bg-black transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {tr(lang, 'Subdiviser un compte', 'إضافة حساب فرعي', 'Add Sub-Account')}
                  </button>
                </div>

                {/* Search & Class Filter Bar */}
                <div className="px-6 py-3.5 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="relative flex-1 min-w-[220px] max-w-md">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={scfSearch}
                      onChange={(e) => setScfSearch(e.target.value)}
                      placeholder={tr(
                        lang,
                        'Rechercher par code (ex: 4456) ou intitulé FR / AR...',
                        'بحث برقم الحساب (مثال: 4456) أو التسمية...',
                        'Search by code (e.g. 4456) or account name...'
                      )}
                      className="w-full bg-white border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-xs outline-none focus:border-indigo-600"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setScfClassFilter('all')}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                        scfClassFilter === 'all'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {tr(lang, 'Toutes (1-7)', 'الكل (1-7)', 'All (1-7)')}
                    </button>
                    {['1', '2', '3', '4', '5', '6', '7'].map((cls) => (
                      <button
                        key={cls}
                        type="button"
                        onClick={() => setScfClassFilter(cls)}
                        className={`px-2.5 py-1 rounded-md text-xs font-mono font-semibold transition-colors ${
                          scfClassFilter === cls
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {tr(lang, `Cl. ${cls}`, `ص ${cls}`, `Class ${cls}`)}
                      </button>
                    ))}
                  </div>
                </div>

                {showAddAccount && (
                  <form
                    onSubmit={handleAddSubAccount}
                    className="p-6 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-5 gap-4 items-end"
                  >
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-600">
                        {tr(lang, 'Compte parent SCF', 'الحساب الرئيسي SCF', 'Parent SCF Account')}
                      </label>
                      <select
                        value={newAccParent}
                        onChange={(e) => setNewAccParent(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium outline-none focus:border-indigo-600"
                      >
                        {accounts
                          .filter((a) => a.code.length <= 3)
                          .map((p) => (
                            <option key={p.code} value={p.code}>
                              {p.code} · {getScfAccountLabel(p, lang)}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-600">
                        {tr(lang, 'Code sous-compte', 'رمز الحساب الفرعي', 'Sub-Account Code')}
                      </label>
                      <input
                        type="text"
                        value={newAccCode}
                        onChange={(e) => setNewAccCode(e.target.value)}
                        placeholder={`${tr(lang, 'ex:', 'مثال:', 'e.g.')} ${newAccParent}1`}
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-600">
                        {tr(lang, 'Intitulé (FR / EN)', 'التسمية (فرنسي / إنجليزي)', 'Account Label (FR / EN)')}
                      </label>
                      <input
                        type="text"
                        value={newAccName}
                        onChange={(e) => setNewAccName(e.target.value)}
                        placeholder={tr(
                          lang,
                          'ex: Banque BNA Agence Alger',
                          'مثال: Banque BNA Agence Alger',
                          'e.g.: BNA Bank Algiers Branch'
                        )}
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-600">
                        {tr(
                          lang,
                          'Libellé arabe (optionnel)',
                          'التسمية بالعربية (اختياري)',
                          'Arabic Label (optional)'
                        )}
                      </label>
                      <input
                        type="text"
                        dir="rtl"
                        value={newAccNameAr}
                        onChange={(e) => setNewAccNameAr(e.target.value)}
                        placeholder="مثال: البنك الوطني الجزائري"
                        className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                      />
                    </div>
                    <button
                      type="submit"
                      className="bg-indigo-600 text-white px-4 py-2 rounded-lg text-xs font-semibold hover:bg-indigo-700 transition-colors"
                    >
                      {tr(lang, 'Ajouter le sous-compte', 'إضافة الحساب الفرعي', 'Add Sub-Account')}
                    </button>
                  </form>
                )}

                <div className="p-6 space-y-6">
                  {accounts
                    .filter((a) => a.code.length === 1 && (scfClassFilter === 'all' || a.code === scfClassFilter))
                    .map((classAcc) => {
                      const q = scfSearch.trim().toLowerCase();
                      const classMatches = (acc: AccountSCF) =>
                        !q ||
                        acc.code.toLowerCase().includes(q) ||
                        acc.name.toLowerCase().includes(q) ||
                        (acc.nameAr || '').toLowerCase().includes(q) ||
                        (acc.nameEn || '').toLowerCase().includes(q);

                      const principals = accounts.filter(
                        (a) => a.code.length === 2 && a.code.startsWith(classAcc.code)
                      );

                      const visiblePrincipals = principals.filter((p) => {
                        if (classMatches(p)) return true;
                        return accounts.some(
                          (sub) =>
                            sub.code.length >= 3 &&
                            sub.code.startsWith(p.code) &&
                            classMatches(sub)
                        );
                      });

                      if (q && visiblePrincipals.length === 0 && !classMatches(classAcc)) {
                        return null;
                      }

                      return (
                        <div key={classAcc.code} className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900 text-white rounded-lg text-xs font-semibold">
                            <div className="flex items-center gap-3">
                              <span className="font-mono text-indigo-300">
                                {tr(lang, `Classe ${classAcc.code}`, `الصنف ${classAcc.code}`, `Class ${classAcc.code}`)}
                              </span>
                              <span>{getScfAccountLabel(classAcc, lang)}</span>
                            </div>
                            {lang !== 'ar' && classAcc.nameAr && (
                              <span className="text-[11px] font-normal text-slate-300" dir="rtl">
                                {classAcc.nameAr}
                              </span>
                            )}
                          </div>

                          <div className="space-y-3">
                            {visiblePrincipals.map((principal) => {
                              const subAccounts = accounts.filter(
                                (sub) =>
                                  sub.code.length >= 3 &&
                                  sub.code.startsWith(principal.code) &&
                                  (!q || classMatches(principal) || classMatches(sub))
                              );

                              return (
                                <div
                                  key={principal.code}
                                  className="border border-slate-200 rounded-lg overflow-hidden"
                                >
                                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                                    <div className="flex items-center gap-2.5 font-semibold text-slate-900">
                                      <span className="font-mono text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200">
                                        {principal.code}
                                      </span>
                                      <span>{getScfAccountLabel(principal, lang)}</span>
                                    </div>
                                    {lang !== 'ar' && principal.nameAr && (
                                      <span className="text-[11px] text-slate-500" dir="rtl">
                                        {principal.nameAr}
                                      </span>
                                    )}
                                  </div>

                                  {subAccounts.length > 0 && (
                                    <div className="p-3 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-white">
                                      {subAccounts.map((sub) => (
                                        <div
                                          key={sub.code}
                                          className="flex items-start justify-between gap-2 p-2.5 bg-white border border-slate-200 rounded-lg text-xs hover:border-indigo-300 transition-colors"
                                        >
                                          <div className="flex items-start gap-2.5 min-w-0">
                                            <span className="font-mono font-bold text-indigo-700 shrink-0">
                                              {sub.code}
                                            </span>
                                            <div className="min-w-0 space-y-0.5">
                                              <div className="text-slate-800 font-medium leading-snug">
                                                {getScfAccountLabel(sub, lang)}
                                              </div>
                                              {lang !== 'ar' && sub.nameAr && (
                                                <div
                                                  className="text-[11px] text-slate-500 leading-snug"
                                                  dir="rtl"
                                                >
                                                  {sub.nameAr}
                                                </div>
                                              )}
                                              {sub.description && (
                                                <div className="text-[10px] text-amber-700">
                                                  {sub.description}
                                                </div>
                                              )}
                                            </div>
                                          </div>
                                          {sub.isSystem === false && (
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteCustomAccount(sub.code)}
                                              title={tr(
                                                lang,
                                                'Supprimer ce sous-compte personnalisé',
                                                'حذف هذا الحساب الفرعي المخصص',
                                                'Delete this custom sub-account'
                                              )}
                                              className="p-1 text-slate-400 hover:text-rose-600 shrink-0"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* NOTES DE FRAIS & POLITIQUE */}
            {activeTab === 'expenses' && (
              <ExpenseClaimsPanel
                user={user}
                lang={lang}
                activeDossierId={cabinetWorkspace.activeDossierId}
                company={company}
                documents={documents}
                policy={cabinetWorkspace.expensePolicy}
                claims={cabinetWorkspace.expenseClaims}
                onUpdatePolicy={(nextPolicy) =>
                  setCabinetWorkspace((prev) => ({
                    ...prev,
                    expensePolicy: nextPolicy,
                  }))
                }
                onSaveClaim={async (claim, submitImmediately) => {
                  const res = await saveExpenseClaimOnServer(claim, submitImmediately);
                  skipNextCabinetSyncRef.current = true;
                  if (res.cabinetWorkspace) {
                    setCabinetWorkspace(res.cabinetWorkspace);
                  } else {
                    setCabinetWorkspace((prev) => ({
                      ...prev,
                      expenseClaims: [
                        res.claim,
                        ...prev.expenseClaims.filter((c) => c.id !== res.claim.id),
                      ],
                      auditTrail: res.latestAuditEvent
                        ? [...prev.auditTrail, res.latestAuditEvent]
                        : prev.auditTrail,
                    }));
                  }
                }}
                onTransitionClaim={async (claimId, nextStatus, extra) => {
                  const res = await transitionExpenseClaimOnServer({
                    claimId,
                    nextStatus,
                    rejectionReason: extra?.rejectionReason,
                    reimbursementRef: extra?.reimbursementRef,
                  });
                  skipNextCabinetSyncRef.current = true;
                  if (res.cabinetWorkspace) {
                    setCabinetWorkspace(res.cabinetWorkspace);
                  } else {
                    setCabinetWorkspace((prev) => ({
                      ...prev,
                      expenseClaims: prev.expenseClaims.map((c) =>
                        c.id === claimId ? res.claim : c
                      ),
                      auditTrail: res.latestAuditEvent
                        ? [...prev.auditTrail, res.latestAuditEvent]
                        : prev.auditTrail,
                    }));
                  }
                  showBanner(
                    'success',
                    tr(
                      lang,
                      `Statut note de frais mis à jour (${getExpenseStatusLabel(res.claim.status, lang)}).`,
                      `تم تحديث حالة طلب المصاريف (${getExpenseStatusLabel(res.claim.status, lang)}).`,
                      `Expense claim status updated (${getExpenseStatusLabel(res.claim.status, lang)}).`
                    )
                  );
                }}
                onPostToLedger={async (claim, journalEntry) => {
                  const res = await transitionExpenseClaimOnServer({
                    claimId: claim.id,
                    nextStatus: 'posted_scf',
                    postedEntryId: journalEntry.id,
                  });
                  setEntries((prev) => [journalEntry, ...prev]);
                  skipNextCabinetSyncRef.current = true;
                  if (res.cabinetWorkspace) {
                    setCabinetWorkspace(res.cabinetWorkspace);
                  } else {
                    setCabinetWorkspace((prev) => ({
                      ...prev,
                      expenseClaims: prev.expenseClaims.map((c) =>
                        c.id === claim.id ? res.claim : c
                      ),
                      auditTrail: res.latestAuditEvent
                        ? [...prev.auditTrail, res.latestAuditEvent]
                        : prev.auditTrail,
                    }));
                  }
                }}
                onStoreDocument={(doc) =>
                  setDocuments((prev) => (prev.some((d) => d.id === doc.id) ? prev : [doc, ...prev]))
                }
                onOpenComments={(target) => setCommentTarget(target)}
                onNotify={showBanner}
              />
            )}

            {/* IMMOBILISATIONS, STOCKS (CMP/FIFO) & DEVISES (666/766) */}
            {activeTab === 'assets_ops' && (
              <AssetsInventoryFxPanel
                user={user}
                lang={lang}
                activeDossierId={cabinetWorkspace.activeDossierId}
                company={company}
                opsState={opsWorkspace}
                onUpdateOpsState={setOpsWorkspace}
                onPostEntries={(newEntries) => {
                  if (!newEntries.length) return;
                  setEntries((prev) => [...newEntries, ...prev]);
                }}
                onNotify={showBanner}
              />
            )}

            {/* LETTRAGE, RAPPROCHEMENT BANCAIRE, SUIVI PAIEMENTS (CPT 47), BALANCE & G50 */}
            {activeTab === 'reconciliation' && (
              <ReconciliationAndAuditPanel
                lang={lang}
                activeDossierId={cabinetWorkspace.activeDossierId}
                company={company}
                entries={entries}
                accounts={accounts}
                contacts={contacts}
                declarations={taxWorkspace.declarations}
                documents={documents}
                opsState={opsWorkspace}
                username={user.username}
                initialSubTab={reconcilInitialSubTab}
                onUpdateEntries={setEntries}
                onPostEntry={(postedEntry) => {
                  setEntries((prev) => [postedEntry, ...prev]);
                }}
                onUpdateOpsState={setOpsWorkspace}
                onDocumentStored={(newDoc) =>
                  setDocuments((prev) =>
                    prev.some((d) => d.id === newDoc.id) ? prev : [newDoc, ...prev]
                  )
                }
                onDocumentUpdated={(updatedDoc) =>
                  setDocuments((prev) =>
                    prev.map((d) => (d.id === updatedDoc.id ? updatedDoc : d))
                  )
                }
                onInspectEntry={(entryToInspect, docId) =>
                  setInspectTarget({ entryId: entryToInspect.id, documentId: docId || entryToInspect.documentId })
                }
                onNotify={showBanner}
              />
            )}

            {/* IMPRESSION LÉGALE, FLUX INDIRECTS, BOAL EXCEL & CLÔTURE / OUVERTURE ANTICIPÉE */}
            {activeTab === 'financial_closing' && (
              <ReportsPrintClosingPanel
                lang={lang}
                company={company}
                entries={entries}
                journals={journals}
                accounts={accounts}
                contacts={contacts}
                liasseData={liasseData}
                opsState={opsWorkspace}
                onUpdateCompanyFiscalYear={(year) =>
                  setCompany((prev) => ({ ...prev, fiscalYear: year }))
                }
                onUpdateOpsState={setOpsWorkspace}
                onPostEntry={(postedEntry) => {
                  setEntries((prev) => [postedEntry, ...prev]);
                }}
                onNotify={showBanner}
              />
            )}

            {/* INTÉGRATIONS LOGICIELS DLG (PC PAIE, DLGCOM, MOTEUR AUTO) */}
            {activeTab === 'dlg_integrations' && (
              <DlgIntegrationsPanel
                lang={lang}
                activeDossierId={cabinetWorkspace.activeDossierId}
                company={company}
                entries={entries}
                opsState={opsWorkspace}
                contacts={contacts}
                onPostEntries={(newEntries) => {
                  if (!newEntries.length) return;
                  setEntries((prev) => [...newEntries, ...prev]);
                }}
                onUpdateOpsState={setOpsWorkspace}
                onAddContacts={(added) =>
                  setContacts((prev) => normalizeContactsWithCodes([...prev, ...added]))
                }
                onNotify={showBanner}
              />
            )}

            {/* CABINET COLLABORATION, DOSSIERS & AUDIT */}
            {activeTab === 'cabinet' && (
              <CabinetCollaborationPanel
                user={user}
                lang={lang}
                cabinetState={cabinetWorkspace}
                entries={entries}
                documents={documents}
                onSwitchDossier={handleSwitchDossier}
                onCreateDossier={(input) => {
                  const { updatedState, newDossier } = createIsolatedClientDossier({
                    state: cabinetWorkspace,
                    ...input,
                    baseAccounts: DEFAULT_ACCOUNTS,
                    baseJournals: DEFAULT_JOURNALS,
                    actorUsername: user.username,
                    actorRole: user.role,
                  });
                  setCabinetWorkspace((prev) => ({
                    ...updatedState,
                    auditTrail: prev.auditTrail,
                  }));
                  showBanner(
                    'success',
                    tr(
                      lang,
                      `Dossier isolé "${newDossier.code} · ${newDossier.name}" créé.`,
                      `تم إنشاء الملف المستقل "${newDossier.code} · ${newDossier.name}".`,
                      `Isolated dossier "${newDossier.code} · ${newDossier.name}" created.`
                    )
                  );
                }}
                onUpdateDossierStatus={(dossierId, status) => {
                  setCabinetWorkspace((prev) => ({
                    ...prev,
                    dossiers: prev.dossiers.map((d) =>
                      d.id === dossierId ? { ...d, status, updatedAt: new Date().toISOString() } : d
                    ),
                  }));
                }}
                onAddComment={(input) => {
                  const res = addCollaborationComment(
                    cabinetWorkspace.comments,
                    cabinetWorkspace.auditTrail,
                    {
                      dossierId: cabinetWorkspace.activeDossierId,
                      ...input,
                      authorUsername: user.username,
                      authorRole: user.role,
                    }
                  );
                  setCabinetWorkspace((prev) => ({
                    ...prev,
                    comments: res.comments,
                  }));
                  showBanner(
                    'success',
                    tr(
                      lang,
                      'Commentaire publié dans le fil de révision.',
                      'تم نشر التعليق في سجل المراجعة.',
                      'Comment posted to the review thread.'
                    )
                  );
                }}
                onToggleResolveComment={(commentId) => {
                  const res = resolveCollaborationComment(
                    cabinetWorkspace.comments,
                    cabinetWorkspace.auditTrail,
                    commentId,
                    user.username,
                    user.role
                  );
                  setCabinetWorkspace((prev) => ({
                    ...prev,
                    comments: res.comments,
                  }));
                }}
                onVerifyAuditChain={async () => verifyServerAuditChain()}
                onExportAuditCsv={() => {
                  const csv = exportAuditTrailToCsv(cabinetWorkspace.auditTrail);
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `Audit_Trail_${company.fiscalYear}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                  showBanner(
                    'success',
                    tr(
                      lang,
                      'Piste d’audit immuable exportée en CSV.',
                      'تم تصدير سجل التدقيق غير القابل للتعديل إلى CSV.',
                      'Tamper-evident audit trail exported to CSV.'
                    )
                  );
                }}
                onNotify={showBanner}
              />
            )}

            {/* AUXILIAIRES & TIERS */}
            {activeTab === 'contacts' && (
              <AuxiliariesPanel
                contacts={contacts}
                entries={entries}
                lang={lang}
                onUpdateContacts={(next) => setContacts(normalizeContactsWithCodes(next))}
                onInspectEntry={(entryId) => {
                  const found = entries.find((x) => x.id === entryId);
                  setInspectTarget({ entryId, documentId: found?.documentId });
                }}
                onNotify={showBanner}
              />
            )}

            {/* SETTINGS */}
            {activeTab === 'settings' && (
              <div className="max-w-4xl bg-white border border-slate-200 rounded-xl p-6 lg:p-8 space-y-8">
                <div className="border-b border-slate-200 pb-4">
                  <h2 className="text-lg font-bold text-slate-900">
                    {tr(
                      lang,
                      'Données du Siège Social & Moteur IA',
                      'بيانات المقر الرئيسي ومحرك الذكاء الاصطناعي',
                      'Head Office Tax Profile & AI Engine'
                    )}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {tr(
                      lang,
                      'Identifiants fiscaux utilisés pour les déclarations DGI et la validation Python.',
                      'المعرفات الجبائية المعتمدة في تصريحات المديرية العامة للضرائب والتدقيق عبر Python.',
                      'Fiscal identifiers used for DGI tax declarations and Python rule validation.'
                    )}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {[
                    {
                      label: tr(lang, 'Dénomination Commerciale', 'التسمية التجارية / اسم الشركة', 'Legal / Trade Name'),
                      key: 'name',
                    },
                    {
                      label: tr(lang, 'Adresse Principale', 'العنوان الرئيسي', 'Registered Address'),
                      key: 'address',
                    },
                    {
                      label: tr(lang, 'Registre de Commerce (RC)', 'السجل التجاري (RC)', 'Commercial Register (RC)'),
                      key: 'rc',
                    },
                    {
                      label: tr(lang, 'Identifiant Fiscal (NIF)', 'رقم التعريف الجبائي (NIF)', 'Tax Identification No. (NIF)'),
                      key: 'nif',
                    },
                    {
                      label: tr(lang, "Article d'Imposition (AI)", 'رقم المادة الضريبية (AI)', 'Tax Article No. (AI)'),
                      key: 'ai',
                    },
                    {
                      label: tr(lang, 'Identifiant Statistique (NIS)', 'رقم التعريف الإحصائي (NIS)', 'Statistical ID (NIS)'),
                      key: 'nis',
                    },
                    {
                      label: tr(lang, 'Exercice Fiscal Actif', 'السنة المالية النشطة', 'Active Fiscal Year'),
                      key: 'fiscalYear',
                    },
                  ].map((f) => (
                    <div key={f.key} className="space-y-1.5">
                      <label className="text-xs font-medium text-slate-600 block">{f.label}</label>
                      <input
                        type="text"
                        value={(company as any)[f.key]}
                        onChange={(e) => setCompany({ ...company, [f.key]: e.target.value })}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 text-sm font-medium text-slate-900 outline-none focus:border-indigo-600"
                      />
                    </div>
                  ))}
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {tr(
                        lang,
                        'Moteur Multimodal & Transcription Vocale IA',
                        'محرك الذكاء الاصطناعي متعدد الوسائط والتفريغ الصوتي',
                        'Multimodal AI & Voice Transcription Engine'
                      )}
                    </p>
                    <p className="text-xs text-slate-500">
                      {tr(
                        lang,
                        "Si désactivé, l'application bascule sur le moteur OCR local Tesseract 5 + parseur déterministe + règles Python.",
                        'في حالة التعطيل، ينتقل التطبيق إلى محرك OCR المحلي Tesseract 5 والمحلل الحتمي وقواعد Python.',
                        'When disabled, the app falls back to local Tesseract 5 OCR + deterministic parser + Python rules.'
                      )}
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={aiEnabled}
                      onChange={(e) => setAiEnabled(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                    />
                    {aiEnabled
                      ? tr(lang, 'Activé', 'مفعّل', 'Enabled')
                      : tr(lang, 'Secours local', 'الوضع المحلي', 'Local Fallback')}
                  </label>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      showBanner(
                        'success',
                        tr(
                          lang,
                          'Informations fiscales et préférences enregistrées.',
                          'تم حفظ المعلومات الجبائية والتفضيلات بنجاح.',
                          'Fiscal details and preferences saved.'
                        )
                      )
                    }
                    className="bg-indigo-600 text-white px-6 py-2.5 rounded-lg text-xs font-semibold hover:bg-indigo-700 transition-colors"
                  >
                    {tr(lang, 'Enregistrer les modifications', 'حفظ التعديلات', 'Save Changes')}
                  </button>
                </div>

                <AdminModelSettingsPanel
                  user={user}
                  lang={lang}
                  fiscalYear={company.fiscalYear}
                  onNotify={showBanner}
                />
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Split-Pane Document Verification & Integrity Modal */}
      {inspectTarget && (
        <DocumentVerificationModal
          document={inspectDoc}
          entry={inspectEntry}
          linkedEntries={inspectLinkedEntries}
          fiscalYear={company.fiscalYear}
          username={user.username}
          lang={lang}
          onClose={() => setInspectTarget(null)}
          onDocumentUpdated={(updatedDoc) => {
            setDocuments((prev) => {
              const exists = prev.some((d) => d.id === updatedDoc.id);
              return exists
                ? prev.map((d) => (d.id === updatedDoc.id ? updatedDoc : d))
                : [updatedDoc, ...prev];
            });
            setInspectTarget((prev) =>
              prev ? { ...prev, documentId: updatedDoc.id } : prev
            );
            showBanner(
              'success',
              tr(
                lang,
                `Statut du document "${updatedDoc.fileName}" mis à jour.`,
                `تم تحديث حالة الوثيقة "${updatedDoc.fileName}".`,
                `Status updated for document "${updatedDoc.fileName}".`
              )
            );
          }}
          onEntryUpdated={(updatedEntry) => {
            setEntries((prev) => prev.map((e) => (e.id === updatedEntry.id ? updatedEntry : e)));
            showBanner(
              'success',
              tr(lang, 'Écriture mise à jour.', 'تم تحديث القيد المحاسبي.', 'Journal entry updated.')
            );
          }}
          onConfirmRegularize47={(suspenseEntry, verifiedDoc) => {
            const targetCode = suspenseEntry.targetRegularizationAccount || '401';
            const accMatch = accounts.find((a) => a.code === targetCode);
            const { regularizationEntry, updatedSuspenseEntry } = buildRegularizationEntryFrom47({
              suspenseEntry,
              targetAccountCode: targetCode,
              targetAccountName: accMatch ? accMatch.name : targetCode,
              justifyingDoc: verifiedDoc,
              vatAmount: Number(verifiedDoc.documentMetadata?.tvaAmount || 0),
              lang,
            });
            setEntries((prev) => [
              regularizationEntry,
              ...prev.map((e) => (e.id === updatedSuspenseEntry.id ? updatedSuspenseEntry : e)),
            ]);
            setInspectTarget(null);
            showBanner(
              'success',
              tr(
                lang,
                `Compte 47 régularisé vers ${targetCode} avec pièce vérifiée "${verifiedDoc.fileName}".`,
                `تمت تسوية حساب 47 إلى ${targetCode} بناءً على الوثيقة المؤكدة "${verifiedDoc.fileName}".`,
                `Account 47 cleared to ${targetCode} using verified document "${verifiedDoc.fileName}".`
              )
            );
          }}
        />
      )}

      {/* In-Context Collaboration Comment Modal */}
      {commentTarget && (
        <CollaborationCommentModal
          commentTarget={commentTarget}
          lang={lang}
          comments={cabinetWorkspace.comments}
          auditTrail={cabinetWorkspace.auditTrail}
          user={user}
          activeDossierId={cabinetWorkspace.activeDossierId}
          onClose={() => setCommentTarget(null)}
          onCommentsChange={(newComments) => {
            setCabinetWorkspace((prev) => ({
              ...prev,
              comments: newComments,
            }));
          }}
        />
      )}
      {/* 3-Method Entry Correction Modal */}
      {correctionTarget && (
        <EntryCorrectionModal
          entry={correctionTarget}
          lang={lang}
          journals={journals}
          accounts={accounts}
          contacts={contacts}
          onClose={() => setCorrectionTarget(null)}
          onCreateAccount={handleInlineCreateAccount}
          onCreateContact={handleInlineCreateContact}
          onDirectEdit={(updatedEntry) => {
            setEntries((prev) => prev.map((x) => (x.id === updatedEntry.id ? updatedEntry : x)));
            showBanner(
              'success',
              tr(lang, 'Écriture corrigée directement et tracée dans l’audit.', 'تم تعديل القيد مباشرة وتوثيقه في سجل التدقيق.', 'Entry edited directly and logged to audit trail.')
            );
            triggerAutoAssetCheck(updatedEntry);
          }}
          onCreateCorrectionEntry={(corrEntry, mode, openReplacementAfter) => {
            setEntries((prev) => [corrEntry, ...prev]);
            if (openReplacementAfter) {
              const replacementDraft: JournalEntry = {
                ...correctionTarget,
                id: Math.random().toString(36).slice(2, 11),
                status: EntryStatus.DRAFT,
                correctionType: undefined,
                correctedEntryId: undefined,
                correctionReason: undefined,
                description: `${tr(lang, 'Remplacement : ', 'بديل: ', 'Replacement: ')}${correctionTarget.description}`,
              };
              setPendingEntries((prev) => [replacementDraft, ...prev]);
              setActiveTab('entries');
              setEntryMode('manual');
            }
            showBanner(
              'success',
              mode === 'negative_storno'
                ? tr(
                    lang,
                    'Écriture d’annulation en montant négatif enregistrée.',
                    'تم تسجيل قيد التصحيح بالمبلغ السالب بنجاح.',
                    'Negative storno correction entry posted.'
                  )
                : tr(
                    lang,
                    'Contre-passation (qeyd ‘aksi) enregistrée au Livre Journal.',
                    'تم تسجيل القيد العكسي بنجاح في دفتر اليومية.',
                    'Reversal entry posted to the Journal Book.'
                  )
            );
          }}
        />
      )}

      {/* Automatic Fixed Asset Card Modal (Class 2 Debit Detection) */}
      {autoAssetTarget && (
        <AutoAssetCardModal
          lang={lang}
          dossierId={cabinetWorkspace.activeDossierId}
          detected={autoAssetTarget}
          existingAssetCount={
            (opsWorkspace.assets || []).filter(
              (a) => a.dossierId === cabinetWorkspace.activeDossierId
            ).length
          }
          onClose={() => setAutoAssetTarget(null)}
          onSaveAsset={(asset) => {
            setOpsWorkspace((prev) => ({
              ...prev,
              assets: [asset, ...(prev.assets || [])],
            }));
            showBanner(
              'success',
              tr(
                lang,
                `Fiche immobilisation "${asset.assetCode} · ${asset.name}" enregistrée (Amortissement SCF prêt).`,
                `تم تسجيل بطاقة الأصل "${asset.assetCode} · ${asset.name}" وجدول الاهتلاك جاهز.`,
                `Fixed asset card "${asset.assetCode} · ${asset.name}" saved.`
              )
            );
          }}
        />
      )}
    </div>
  );
};

export default App;
