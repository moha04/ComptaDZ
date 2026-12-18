import { CompanyInfo, TaxWorkspaceState } from '../types';
import {
  DEFAULT_DECLARATION_DEFINITIONS,
  DEFAULT_NAE_CATALOG,
  DEFAULT_REGULATORY_DOCUMENTS,
  DEFAULT_REGULATORY_RULES,
} from '../data/regulatoryCatalog';
import { buildCompanyProfileFromLegacy } from '../utils/applicabilityEngine';
import { apiFetch } from './apiClient';

const LOCAL_TAX_STORAGE_KEY = 'dz_compta_tax_workspace_v1';

export function createDefaultTaxWorkspace(legacyCompany: CompanyInfo): TaxWorkspaceState {
  const primary = buildCompanyProfileFromLegacy(legacyCompany, 'entity_primary');
  return {
    companies: [primary],
    activeCompanyId: primary.id,
    naeCatalog: DEFAULT_NAE_CATALOG,
    declarations: [],
    employees: [],
    payrollRecords: [],
    g29Packages: [],
    cnrcFilings: [],
    regulatoryRules: DEFAULT_REGULATORY_RULES,
    regulatoryDocs: DEFAULT_REGULATORY_DOCUMENTS,
    declarationDefinitions: DEFAULT_DECLARATION_DEFINITIONS,
  };
}

export function normalizeTaxWorkspace(
  raw: Partial<TaxWorkspaceState> | null | undefined,
  legacyCompany: CompanyInfo
): TaxWorkspaceState {
  const fallback = createDefaultTaxWorkspace(legacyCompany);
  if (!raw || typeof raw !== 'object') return fallback;

  const companies =
    Array.isArray(raw.companies) && raw.companies.length > 0
      ? raw.companies
      : fallback.companies;

  // Keep primary company synced with core fiscalYear/name/nif if entity_primary exists
  const syncedCompanies = companies.map((c) =>
    c.id === 'entity_primary'
      ? {
          ...c,
          name: legacyCompany.name || c.name,
          address: legacyCompany.address || c.address,
          rc: legacyCompany.rc ?? c.rc,
          nif: legacyCompany.nif ?? c.nif,
          ai: legacyCompany.ai ?? c.ai,
          nis: legacyCompany.nis ?? c.nis,
          fiscalYear: legacyCompany.fiscalYear || c.fiscalYear,
        }
      : c
  );

  const activeCompanyId = syncedCompanies.some((c) => c.id === raw.activeCompanyId)
    ? (raw.activeCompanyId as string)
    : syncedCompanies[0].id;

  return {
    companies: syncedCompanies,
    activeCompanyId,
    naeCatalog:
      Array.isArray(raw.naeCatalog) && raw.naeCatalog.length > 0
        ? raw.naeCatalog
        : DEFAULT_NAE_CATALOG,
    declarations: Array.isArray(raw.declarations) ? raw.declarations : [],
    employees: Array.isArray(raw.employees) ? raw.employees : [],
    payrollRecords: Array.isArray(raw.payrollRecords) ? raw.payrollRecords : [],
    g29Packages: Array.isArray(raw.g29Packages) ? raw.g29Packages : [],
    cnrcFilings: Array.isArray(raw.cnrcFilings) ? raw.cnrcFilings : [],
    regulatoryRules:
      Array.isArray(raw.regulatoryRules) && raw.regulatoryRules.length > 0
        ? raw.regulatoryRules
        : DEFAULT_REGULATORY_RULES,
    regulatoryDocs:
      Array.isArray(raw.regulatoryDocs) && raw.regulatoryDocs.length > 0
        ? raw.regulatoryDocs
        : DEFAULT_REGULATORY_DOCUMENTS,
    declarationDefinitions:
      Array.isArray(raw.declarationDefinitions) && raw.declarationDefinitions.length > 0
        ? raw.declarationDefinitions
        : DEFAULT_DECLARATION_DEFINITIONS,
  };
}

export async function loadTaxWorkspace(
  legacyCompany: CompanyInfo
): Promise<TaxWorkspaceState> {
  try {
    const res = await apiFetch('/api/tax/workspace');
    if (res.ok) {
      const data = await res.json();
      if (data?.taxWorkspace) {
        const normalized = normalizeTaxWorkspace(data.taxWorkspace, legacyCompany);
        try {
          localStorage.setItem(LOCAL_TAX_STORAGE_KEY, JSON.stringify(normalized));
        } catch {
          // Ignore storage error
        }
        return normalized;
      }
    }
  } catch {
    // Fallback to localStorage offline mode
  }

  try {
    const saved = localStorage.getItem(LOCAL_TAX_STORAGE_KEY);
    if (saved) {
      return normalizeTaxWorkspace(JSON.parse(saved), legacyCompany);
    }
  } catch {
    // Ignore storage error
  }

  return createDefaultTaxWorkspace(legacyCompany);
}

export async function syncTaxWorkspace(workspace: TaxWorkspaceState): Promise<void> {
  try {
    localStorage.setItem(LOCAL_TAX_STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore storage error
  }

  const res = await apiFetch('/api/tax/workspace/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taxWorkspace: workspace }),
  });
  if (!res.ok) {
    throw new Error(`Erreur synchronisation espace fiscal (${res.status})`);
  }
}
