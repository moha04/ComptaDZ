import {
  AccountSCF,
  AuditTrailEvent,
  CabinetWorkspaceState,
  CompanyInfo,
  Contact,
  ExpenseClaim,
  ExpenseClaimStatus,
  JournalDefinition,
  JournalEntry,
} from '../types';
import { DEFAULT_EXPENSE_POLICY } from '../utils/expenseClaimsEngine';
import { createDefaultCabinetWorkspace } from '../utils/governanceEngine';
import { apiFetch } from './apiClient';

const LOCAL_CABINET_STORAGE_KEY = 'comptadz_cabinet_workspace_v1';

function normalizeCabinetWorkspace(
  raw: Partial<CabinetWorkspaceState> | null | undefined,
  primaryCompany: CompanyInfo,
  primaryLedger: {
    entries: JournalEntry[];
    contacts: Contact[];
    accounts: AccountSCF[];
    journals: JournalDefinition[];
  }
): CabinetWorkspaceState {
  const fallback = createDefaultCabinetWorkspace(primaryCompany, {
    ...primaryLedger,
    company: primaryCompany,
  });
  if (!raw || typeof raw !== 'object') return fallback;

  const dossiers =
    Array.isArray(raw.dossiers) && raw.dossiers.length > 0
      ? raw.dossiers.map((d) =>
          d.id === 'dossier_primary'
            ? {
                ...d,
                name: primaryCompany.name || d.name,
                nif: primaryCompany.nif || d.nif,
                fiscalYear: primaryCompany.fiscalYear || d.fiscalYear,
              }
            : d
        )
      : fallback.dossiers;

  const activeDossierId = dossiers.some((d) => d.id === raw.activeDossierId)
    ? (raw.activeDossierId as string)
    : dossiers[0].id;

  return {
    activeDossierId,
    dossiers,
    dossierLedgers:
      raw.dossierLedgers && typeof raw.dossierLedgers === 'object'
        ? raw.dossierLedgers
        : fallback.dossierLedgers,
    expensePolicy:
      raw.expensePolicy && typeof raw.expensePolicy === 'object'
        ? { ...DEFAULT_EXPENSE_POLICY, ...raw.expensePolicy }
        : DEFAULT_EXPENSE_POLICY,
    expenseClaims: Array.isArray(raw.expenseClaims) ? raw.expenseClaims : [],
    comments: Array.isArray(raw.comments) ? raw.comments : [],
    auditTrail: Array.isArray(raw.auditTrail) ? raw.auditTrail : [],
  };
}

export async function loadCabinetWorkspace(
  primaryCompany: CompanyInfo,
  primaryLedger: {
    entries: JournalEntry[];
    contacts: Contact[];
    accounts: AccountSCF[];
    journals: JournalDefinition[];
  }
): Promise<CabinetWorkspaceState> {
  try {
    const res = await apiFetch('/api/cabinet/workspace');
    if (res.ok) {
      const data = await res.json();
      if (data?.cabinetWorkspace) {
        const normalized = normalizeCabinetWorkspace(
          data.cabinetWorkspace,
          primaryCompany,
          primaryLedger
        );
        try {
          localStorage.setItem(LOCAL_CABINET_STORAGE_KEY, JSON.stringify(normalized));
        } catch {
          // Ignore storage error
        }
        return normalized;
      }
    }
  } catch {
    // Offline fallback
  }

  try {
    const saved = localStorage.getItem(LOCAL_CABINET_STORAGE_KEY);
    if (saved) {
      return normalizeCabinetWorkspace(JSON.parse(saved), primaryCompany, primaryLedger);
    }
  } catch {
    // Ignore storage error
  }

  return createDefaultCabinetWorkspace(primaryCompany, {
    ...primaryLedger,
    company: primaryCompany,
  });
}

export async function syncCabinetWorkspace(
  workspace: CabinetWorkspaceState
): Promise<CabinetWorkspaceState | null> {
  try {
    localStorage.setItem(LOCAL_CABINET_STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore storage error
  }

  // Never send client-created/cached auditTrail arrays on regular workspace sync:
  // the server owns, creates, and HMAC-signs all audit trail events.
  const { auditTrail: _ignoredAudit, ...domainWorkspace } = workspace;

  const res = await apiFetch('/api/cabinet/workspace/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cabinetWorkspace: domainWorkspace }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Erreur synchronisation espace cabinet (${res.status})`);
  }
  const data = await res.json().catch(() => ({}));
  return data?.cabinetWorkspace || null;
}

export async function saveExpenseClaimOnServer(
  claim: ExpenseClaim,
  submitImmediately: boolean
): Promise<{
  claim: ExpenseClaim;
  latestAuditEvent?: AuditTrailEvent;
  cabinetWorkspace?: CabinetWorkspaceState;
}> {
  const res = await apiFetch('/api/cabinet/expenses/save', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Dossier-Id': claim.dossierId || 'dossier_primary',
    },
    body: JSON.stringify({ claim, submitImmediately }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Erreur enregistrement note de frais (${res.status})`);
  }
  return res.json();
}

export async function transitionExpenseClaimOnServer(params: {
  claimId: string;
  nextStatus: ExpenseClaimStatus;
  rejectionReason?: string;
  reimbursementRef?: string;
  postedEntryId?: string;
}): Promise<{
  claim: ExpenseClaim;
  latestAuditEvent?: AuditTrailEvent;
  cabinetWorkspace?: CabinetWorkspaceState;
}> {
  const res = await apiFetch('/api/cabinet/expenses/transition', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Erreur transition note de frais (${res.status})`);
  }
  return res.json();
}

export async function verifyServerAuditChain(): Promise<{
  intact: boolean;
  total: number;
  hmacSignedCount?: number;
  legacyUnsignedCount?: number;
  migratedToHmac?: boolean;
  signatureAlgorithm?: string;
  brokenAtSequence?: number;
  reason?: string;
  checkedAt?: string;
}> {
  const res = await apiFetch('/api/cabinet/audit/verify');
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Erreur vérification piste d'audit (${res.status})`);
  }
  return res.json();
}
