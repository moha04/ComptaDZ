import { AssetsInventoryFxWorkspaceState, FxInvoiceItem, FxRateEntry, FxRevaluationPreviewRow } from '../types';
import {
  DEFAULT_FX_RATES,
  createDefaultAssetsInventoryFxWorkspace,
} from '../utils/assetsInventoryFxEngine';
import { apiFetch } from './apiClient';

const LOCAL_OPS_STORAGE_KEY = 'comptadz_ops_workspace_v1';

function normalizeOpsWorkspace(
  raw: Partial<AssetsInventoryFxWorkspaceState> | null | undefined
): AssetsInventoryFxWorkspaceState {
  if (!raw || typeof raw !== 'object') {
    return createDefaultAssetsInventoryFxWorkspace();
  }
  return {
    assets: Array.isArray(raw.assets) ? raw.assets : [],
    skus: Array.isArray(raw.skus) ? raw.skus : [],
    movements: Array.isArray(raw.movements) ? raw.movements : [],
    fxRates:
      Array.isArray(raw.fxRates) && raw.fxRates.length > 0
        ? raw.fxRates
        : DEFAULT_FX_RATES.map((r) => ({ ...r })),
    fxInvoices: Array.isArray(raw.fxInvoices) ? raw.fxInvoices : [],
    openingInvoices: Array.isArray(raw.openingInvoices) ? raw.openingInvoices : [],
    bankStatementLines: Array.isArray(raw.bankStatementLines) ? raw.bankStatementLines : [],
    bankReconciliations: Array.isArray(raw.bankReconciliations) ? raw.bankReconciliations : [],
    physicalCounts: Array.isArray(raw.physicalCounts) ? raw.physicalCounts : [],
    dlgBatches: Array.isArray(raw.dlgBatches) ? raw.dlgBatches : [],
    fiscalYears: Array.isArray(raw.fiscalYears) ? raw.fiscalYears : [],
  };
}

export async function loadOpsWorkspace(): Promise<AssetsInventoryFxWorkspaceState> {
  try {
    const res = await apiFetch('/api/ops/workspace');
    if (res.ok) {
      const data = await res.json();
      if (data?.opsWorkspace) {
        const normalized = normalizeOpsWorkspace(data.opsWorkspace);
        try {
          localStorage.setItem(LOCAL_OPS_STORAGE_KEY, JSON.stringify(normalized));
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
    const saved = localStorage.getItem(LOCAL_OPS_STORAGE_KEY);
    if (saved) {
      return normalizeOpsWorkspace(JSON.parse(saved));
    }
  } catch {
    // Ignore storage error
  }

  return createDefaultAssetsInventoryFxWorkspace();
}

export async function syncOpsWorkspace(workspace: AssetsInventoryFxWorkspaceState): Promise<void> {
  try {
    localStorage.setItem(LOCAL_OPS_STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore storage error
  }

  const res = await apiFetch('/api/ops/workspace/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ opsWorkspace: workspace }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Erreur synchronisation Immos/Stocks/Devises (${res.status})`);
  }
}

export async function previewServerFxRevaluation(
  fxInvoices: FxInvoiceItem[],
  fxRates: FxRateEntry[],
  dossierId: string
): Promise<FxRevaluationPreviewRow[]> {
  const res = await apiFetch('/api/ops/fx-revaluation/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fxInvoices, fxRates, dossierId }),
  });
  if (!res.ok) {
    throw new Error(`Erreur calcul réévaluation devises (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.rows) ? data.rows : [];
}
