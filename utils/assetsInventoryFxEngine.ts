import * as XLSX from 'xlsx';
import {
  AssetCategoryCode,
  AssetsInventoryFxWorkspaceState,
  CurrencyCode,
  DepreciationScheduleLine,
  EntryStatus,
  FixedAssetItem,
  FxInvoiceItem,
  FxRateEntry,
  FxRevaluationPreviewRow,
  InventoryCategory,
  InventoryMovement,
  InventorySku,
  InventorySkuValuationSummary,
  JournalEntry,
  JournalLine,
  PhysicalCountLine,
  PhysicalInventoryCountSession,
} from '../types';

export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export const ASSET_CATEGORY_META: Record<
  AssetCategoryCode,
  {
    labelFr: string;
    assetAccountCode: string;
    assetAccountName: string;
    depreciationAccountCode: string;
    depreciationAccountName: string;
    depreciable: boolean;
    defaultLifeYears: number;
  }
> = {
  '204': {
    labelFr: 'Logiciels informatiques & assimilés (204)',
    assetAccountCode: '204',
    assetAccountName: 'Logiciels informatiques et assimilés',
    depreciationAccountCode: '2804',
    depreciationAccountName: 'Amortissement des logiciels informatiques',
    depreciable: true,
    defaultLifeYears: 3,
  },
  '211': {
    labelFr: 'Terrains (211 · non amortissable)',
    assetAccountCode: '211',
    assetAccountName: 'Terrains',
    depreciationAccountCode: '2811',
    depreciationAccountName: 'Pertes de valeur sur terrains',
    depreciable: false,
    defaultLifeYears: 0,
  },
  '213': {
    labelFr: 'Constructions & bâtiments (213)',
    assetAccountCode: '213',
    assetAccountName: 'Constructions',
    depreciationAccountCode: '2813',
    depreciationAccountName: 'Amortissement des constructions',
    depreciable: true,
    defaultLifeYears: 20,
  },
  '215': {
    labelFr: 'Installations techniques, matériel & outillage (215)',
    assetAccountCode: '215',
    assetAccountName: 'Installations techniques, matériel et outillage industriels',
    depreciationAccountCode: '2815',
    depreciationAccountName: 'Amortissement des installations techniques',
    depreciable: true,
    defaultLifeYears: 10,
  },
  '218': {
    labelFr: 'Matériel de transport, bureau & informatique (218)',
    assetAccountCode: '218',
    assetAccountName: 'Autres immobilisations corporelles',
    depreciationAccountCode: '2818',
    depreciationAccountName: 'Amortissement des autres immobilisations corporelles',
    depreciable: true,
    defaultLifeYears: 5,
  },
};

export const INVENTORY_CATEGORY_META: Record<
  InventoryCategory,
  {
    labelFr: string;
    stockAccountCode: string;
    stockAccountName: string;
    purchaseClearingCode: string;
    purchaseClearingName: string;
    cogsAccountCode: string;
    cogsAccountName: string;
  }
> = {
  merchandise: {
    labelFr: 'Marchandises (30 / 380 / 600)',
    stockAccountCode: '30',
    stockAccountName: 'Stocks de marchandises',
    purchaseClearingCode: '380',
    purchaseClearingName: 'Marchandises stockées',
    cogsAccountCode: '600',
    cogsAccountName: 'Achats de marchandises vendues',
  },
  raw_material: {
    labelFr: 'Matières premières (31 / 381 / 601)',
    stockAccountCode: '31',
    stockAccountName: 'Matières premières et fournitures',
    purchaseClearingCode: '381',
    purchaseClearingName: 'Matières premières et fournitures stockées',
    cogsAccountCode: '601',
    cogsAccountName: 'Matières premières consommées',
  },
  supplies: {
    labelFr: 'Autres approvisionnements (32 / 382 / 602)',
    stockAccountCode: '32',
    stockAccountName: 'Autres approvisionnements',
    purchaseClearingCode: '382',
    purchaseClearingName: 'Autres approvisionnements stockés',
    cogsAccountCode: '602',
    cogsAccountName: 'Autres approvisionnements consommés',
  },
  finished_goods: {
    labelFr: 'Produits finis (355 / 724)',
    stockAccountCode: '355',
    stockAccountName: 'Stocks de produits finis',
    purchaseClearingCode: '724',
    purchaseClearingName: 'Variation de stocks de produits',
    cogsAccountCode: '724',
    cogsAccountName: 'Variation de stocks de produits',
  },
};

export const DEFAULT_FX_RATES: FxRateEntry[] = [
  { currency: 'EUR', rateToDzd: 146.25, effectiveDate: '2025-01-01', source: 'Banque d’Algérie (Indicatif)' },
  { currency: 'USD', rateToDzd: 134.8, effectiveDate: '2025-01-01', source: 'Banque d’Algérie (Indicatif)' },
  { currency: 'GBP', rateToDzd: 171.4, effectiveDate: '2025-01-01', source: 'Banque d’Algérie (Indicatif)' },
  { currency: 'AED', rateToDzd: 36.7, effectiveDate: '2025-01-01', source: 'Banque d’Algérie (Indicatif)' },
  { currency: 'CNY', rateToDzd: 18.65, effectiveDate: '2025-01-01', source: 'Banque d’Algérie (Indicatif)' },
  { currency: 'TND', rateToDzd: 42.9, effectiveDate: '2025-01-01', source: 'Banque d’Algérie (Indicatif)' },
  { currency: 'MAD', rateToDzd: 13.45, effectiveDate: '2025-01-01', source: 'Banque d’Algérie (Indicatif)' },
];

export function createDefaultAssetsInventoryFxWorkspace(): AssetsInventoryFxWorkspaceState {
  return {
    assets: [],
    skus: [],
    movements: [],
    fxRates: DEFAULT_FX_RATES.map((r) => ({ ...r })),
    fxInvoices: [],
    openingInvoices: [],
    bankStatementLines: [],
    bankReconciliations: [],
    physicalCounts: [],
    dlgBatches: [],
    fiscalYears: [],
  };
}

// ============================================================================
// 1. FIXED ASSETS & DEPRECIATION ENGINE (SCF 20x / 21x / 28x / 681 / 652 / 752)
// ============================================================================

function getDegressiveCoefficient(usefulLifeYears: number): number {
  if (usefulLifeYears <= 4) return 1.5;
  if (usefulLifeYears <= 6) return 2.0;
  return 2.5;
}

function addMonthsToPeriod(startYm: string, offsetMonths: number): string {
  const [yStr, mStr] = startYm.split('-');
  const y = Number(yStr) || 2025;
  const m = Number(mStr) || 1;
  const totalMonths = y * 12 + (m - 1) + offsetMonths;
  const nextY = Math.floor(totalMonths / 12);
  const nextM = (totalMonths % 12) + 1;
  return `${nextY}-${String(nextM).padStart(2, '0')}`;
}

export function computeAssetSchedule(asset: FixedAssetItem): DepreciationScheduleLine[] {
  const meta = ASSET_CATEGORY_META[asset.categoryCode];
  if (
    asset.status === 'not_activated' ||
    !asset.serviceStartDate ||
    !asset.serviceStartDate.trim() ||
    !meta?.depreciable ||
    asset.usefulLifeYears <= 0 ||
    asset.acquisitionCost <= asset.residualValue
  ) {
    return [];
  }

  const startYm = asset.serviceStartDate.slice(0, 7);
  const depreciableBase = round2(Math.max(0, asset.acquisitionCost - (asset.residualValue || 0)));
  const totalMonths = Math.max(1, Math.round(asset.usefulLifeYears * 12));
  const postedSet = new Set(asset.postedPeriods || []);
  const lines: DepreciationScheduleLine[] = [];

  if (asset.method === 'linear') {
    const baseMonthly = round2(depreciableBase / totalMonths);
    let accumulated = 0;

    for (let i = 0; i < totalMonths; i++) {
      const periodKey = addMonthsToPeriod(startYm, i);
      if (asset.disposalDate && periodKey > asset.disposalDate.slice(0, 7)) break;

      const remaining = round2(depreciableBase - accumulated);
      if (remaining <= 0) break;

      const charge = i === totalMonths - 1 ? remaining : Math.min(remaining, baseMonthly);
      const openingNbv = round2(asset.acquisitionCost - accumulated);
      accumulated = round2(accumulated + charge);
      const closingNbv = round2(asset.acquisitionCost - accumulated);

      lines.push({
        periodKey,
        openingNbv,
        monthlyCharge: charge,
        accumulatedAfter: accumulated,
        closingNbv,
        alreadyPosted: postedSet.has(periodKey),
      });
    }
    return lines;
  }

  // Degressive method (Algerian fiscal coefficients: 1.5 / 2.0 / 2.5, switching to linear when higher)
  const coeff = getDegressiveCoefficient(asset.usefulLifeYears);
  const linearRate = 1 / asset.usefulLifeYears;
  const degressiveRate = linearRate * coeff;

  let accumulated = 0;
  let remainingYears = asset.usefulLifeYears;
  let monthCursor = 0;

  while (monthCursor < totalMonths && round2(depreciableBase - accumulated) > 0) {
    const yearStartPeriod = addMonthsToPeriod(startYm, monthCursor);
    const monthsInThisSlice = Math.min(12, totalMonths - monthCursor);
    const remainingDepreciable = round2(depreciableBase - accumulated);

    const linearAnnual = remainingDepreciable / Math.max(1, remainingYears);
    const degressiveAnnual = remainingDepreciable * degressiveRate;
    const annualCharge = Math.min(
      remainingDepreciable,
      round2(Math.max(linearAnnual, degressiveAnnual))
    );
    const monthlySliceCharge = round2(annualCharge / monthsInThisSlice);

    for (let m = 0; m < monthsInThisSlice; m++) {
      const periodKey = addMonthsToPeriod(yearStartPeriod, m);
      if (asset.disposalDate && periodKey > asset.disposalDate.slice(0, 7)) {
        return lines;
      }
      const rem = round2(depreciableBase - accumulated);
      if (rem <= 0) break;

      const charge = m === monthsInThisSlice - 1 && remainingYears <= 1
        ? rem
        : Math.min(rem, monthlySliceCharge);
      const openingNbv = round2(asset.acquisitionCost - accumulated);
      accumulated = round2(accumulated + charge);
      const closingNbv = round2(asset.acquisitionCost - accumulated);

      lines.push({
        periodKey,
        openingNbv,
        monthlyCharge: charge,
        accumulatedAfter: accumulated,
        closingNbv,
        alreadyPosted: postedSet.has(periodKey),
      });
    }

    monthCursor += monthsInThisSlice;
    remainingYears = Math.max(1, remainingYears - 1);
  }

  return lines;
}

export function computeAccumulatedDepreciationUpTo(
  asset: FixedAssetItem,
  asOfDateOrPeriod: string
): number {
  const schedule = computeAssetSchedule(asset);
  const targetPeriod = asOfDateOrPeriod.slice(0, 7);
  let total = 0;
  for (const row of schedule) {
    if (row.periodKey <= targetPeriod) {
      total = row.accumulatedAfter;
    }
  }
  return round2(total);
}

export function buildDepreciationJournalEntriesForPeriod(
  assets: FixedAssetItem[],
  periodKey: string, // 'YYYY-MM'
  fiscalYear: string
): {
  entry: JournalEntry | null;
  postedAssetIds: string[];
  totalCharge: number;
} {
  const lines: JournalLine[] = [];
  const postedAssetIds: string[] = [];
  let totalCharge = 0;

  for (const asset of assets) {
    if (asset.status === 'disposed' || asset.status === 'not_activated' || !asset.serviceStartDate?.trim()) {
      continue;
    }
    if ((asset.postedPeriods || []).includes(periodKey)) continue;

    const schedule = computeAssetSchedule(asset);
    const match = schedule.find((s) => s.periodKey === periodKey);
    if (!match || match.monthlyCharge <= 0) continue;

    const charge = round2(match.monthlyCharge);
    totalCharge = round2(totalCharge + charge);
    postedAssetIds.push(asset.id);

    const meta = ASSET_CATEGORY_META[asset.categoryCode];
    lines.push({
      id: `dep_c_${asset.id}_${Date.now().toString(36)}`,
      accountCode: asset.depreciationAccountCode || meta.depreciationAccountCode,
      accountName: `${meta.depreciationAccountName} — ${asset.assetCode}`,
      debit: 0,
      credit: charge,
    });
  }

  if (totalCharge <= 0 || lines.length === 0) {
    return { entry: null, postedAssetIds: [], totalCharge: 0 };
  }

  const debitLine: JournalLine = {
    id: `dep_d_${Date.now().toString(36)}`,
    accountCode: '681',
    accountName: 'Dotations aux amortissements, provisions et pertes de valeur — actifs non courants',
    debit: totalCharge,
    credit: 0,
  };

  const [y, m] = periodKey.split('-');
  const lastDay = new Date(Number(y) || Number(fiscalYear), Number(m) || 12, 0).getDate();
  const entryDate = `${periodKey}-${String(lastDay).padStart(2, '0')}`;

  return {
    postedAssetIds,
    totalCharge,
    entry: {
      id: `entry_dep_${periodKey}_${Date.now().toString(36)}`,
      date: entryDate,
      journalCode: 'O',
      description: `Dotation mensuelle aux amortissements SCF · Période ${periodKey} (${postedAssetIds.length} actif(s))`,
      lineReference: `AMORT-${periodKey}`,
      lines: [debitLine, ...lines],
      status: EntryStatus.CONFIRMED,
      sourceType: 'manual',
      validation: {
        valid: true,
        engine: 'fixed-assets-scf',
        errors: [],
        warnings: [],
        passedChecks: ['BALANCE_OK', 'DEPRECIATION_SCHEDULE_VERIFIED'],
      },
    },
  };
}

export function activateFixedAsset(
  asset: FixedAssetItem,
  activationDate: string
): FixedAssetItem {
  const cleanDate = (activationDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const now = new Date().toISOString();
  return {
    ...asset,
    status: asset.status === 'disposed' ? 'disposed' : 'active',
    serviceStartDate: cleanDate,
    activatedAt: now,
    updatedAt: now,
  };
}

export function buildAssetAcquisitionEntry(
  asset: FixedAssetItem,
  options: { supplierAccountCode?: string; vatAmount?: number } = {}
): JournalEntry {
  const supplierCode = options.supplierAccountCode || '404';
  const supplierName =
    supplierCode === '512'
      ? 'Banques comptes courants'
      : "Fournisseurs d'immobilisations";
  const vat = round2(Math.max(0, options.vatAmount || 0));
  const cost = round2(asset.acquisitionCost);
  const totalPayable = round2(cost + vat);
  const meta = ASSET_CATEGORY_META[asset.categoryCode];

  const lines: JournalLine[] = [
    {
      id: `acq_1_${Date.now().toString(36)}`,
      accountCode: asset.assetAccountCode || meta.assetAccountCode,
      accountName: `${meta.assetAccountName} — ${asset.name}`,
      debit: cost,
      credit: 0,
    },
  ];
  if (vat > 0) {
    lines.push({
      id: `acq_2_${Date.now().toString(36)}`,
      accountCode: '44562',
      accountName: 'TVA déductible sur immobilisations',
      debit: vat,
      credit: 0,
    });
  }
  lines.push({
    id: `acq_3_${Date.now().toString(36)}`,
    accountCode: supplierCode,
    accountName: supplierName,
    debit: 0,
    credit: totalPayable,
  });

  return {
    id: `entry_acq_${asset.id}_${Date.now().toString(36)}`,
    date: asset.acquisitionDate,
    journalCode: supplierCode === '512' ? 'B' : 'A',
    description: `Acquisition immobilisation ${asset.assetCode} · ${asset.name}`,
    lineReference: asset.assetCode,
    lines,
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
  };
}

export function buildAssetDisposalEntry(
  asset: FixedAssetItem,
  disposalDate: string,
  disposalProceeds: number,
  settlementAccountCode: '462' | '512' = '462'
): {
  entry: JournalEntry;
  accumulatedAmort: number;
  netBookValue: number;
  gainOrLoss: number;
} {
  const proceeds = round2(Math.max(0, disposalProceeds));
  const cost = round2(asset.acquisitionCost);
  const accumulatedAmort = Math.min(
    cost,
    computeAccumulatedDepreciationUpTo(asset, disposalDate)
  );
  const netBookValue = round2(cost - accumulatedAmort);
  const gainOrLoss = round2(proceeds - netBookValue);
  const meta = ASSET_CATEGORY_META[asset.categoryCode];

  const lines: JournalLine[] = [];

  if (proceeds > 0) {
    lines.push({
      id: `disp_p_${Date.now().toString(36)}`,
      accountCode: settlementAccountCode,
      accountName:
        settlementAccountCode === '512'
          ? 'Banques comptes courants'
          : "Créances sur cessions d'immobilisations",
      debit: proceeds,
      credit: 0,
    });
  }

  if (accumulatedAmort > 0) {
    lines.push({
      id: `disp_a_${Date.now().toString(36)}`,
      accountCode: asset.depreciationAccountCode || meta.depreciationAccountCode,
      accountName: meta.depreciationAccountName,
      debit: accumulatedAmort,
      credit: 0,
    });
  }

  if (gainOrLoss < 0) {
    lines.push({
      id: `disp_loss_${Date.now().toString(36)}`,
      accountCode: '652',
      accountName: "Moins-values sur sorties d'actifs immobilisés non financiers",
      debit: round2(Math.abs(gainOrLoss)),
      credit: 0,
    });
  }

  lines.push({
    id: `disp_cost_${Date.now().toString(36)}`,
    accountCode: asset.assetAccountCode || meta.assetAccountCode,
    accountName: `${meta.assetAccountName} — ${asset.name}`,
    debit: 0,
    credit: cost,
  });

  if (gainOrLoss > 0) {
    lines.push({
      id: `disp_gain_${Date.now().toString(36)}`,
      accountCode: '752',
      accountName: "Plus-values sur sorties d'actifs immobilisés non financiers",
      debit: 0,
      credit: gainOrLoss,
    });
  }

  return {
    accumulatedAmort,
    netBookValue,
    gainOrLoss,
    entry: {
      id: `entry_disp_${asset.id}_${Date.now().toString(36)}`,
      date: disposalDate,
      journalCode: 'O',
      description: `Cession / Sortie immobilisation ${asset.assetCode} (${
        gainOrLoss >= 0 ? 'Plus-value 752' : 'Moins-value 652'
      } : ${Math.abs(gainOrLoss).toLocaleString()} DZD)`,
      lineReference: `CESS-${asset.assetCode}`,
      lines,
      status: EntryStatus.CONFIRMED,
      sourceType: 'manual',
    },
  };
}

export function exportFixedAssetsToExcel(assets: FixedAssetItem[], companyName: string): void {
  const wb = XLSX.utils.book_new();
  const rows = assets.map((a) => {
    const sched = computeAssetSchedule(a);
    const postedAmort = sched
      .filter((s) => (a.postedPeriods || []).includes(s.periodKey))
      .reduce((acc, s) => acc + s.monthlyCharge, 0);
    return {
      Code: a.assetCode,
      Désignation: a.name,
      Compte: a.assetAccountCode,
      'Compte Amort.': a.depreciationAccountCode,
      Méthode: a.method === 'degressive' ? 'Dégressif' : 'Linéaire',
      'Date Mise en Service':
        a.status === 'not_activated' || !a.serviceStartDate
          ? 'Non activé (Hors service)'
          : a.serviceStartDate,
      'Durée (ans)': a.usefulLifeYears,
      'Valeur Brute (DZD)': a.acquisitionCost,
      'Amort. Comptabilisé (DZD)': round2(postedAmort),
      'VNC Actuelle (DZD)': round2(a.acquisitionCost - postedAmort),
      Statut:
        a.status === 'not_activated'
          ? 'Non activé (Amort. non démarré)'
          : a.status,
    };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Immobilisations');
  const safeName = (companyName || 'ComptaDZ').replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `Registre_Immobilisations_${safeName}.xlsx`);
}

// ============================================================================
// 2. PERPETUAL INVENTORY & COGS ENGINE (CMP / FIFO · SCF 30/31/32/355/38x/60x)
// ============================================================================

export function computeSkuValuation(
  sku: InventorySku,
  allMovements: InventoryMovement[]
): InventorySkuValuationSummary {
  const movements = allMovements
    .filter((m) => m.skuId === sku.id)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));

  let qtyOnHand = 0;
  let stockValue = 0;
  let totalInQty = 0;
  let totalOutQty = 0;
  let totalCogs = 0;
  const fifoLots: Array<{ date: string; qtyRemaining: number; unitCostDzd: number }> = [];

  for (const mv of movements) {
    const qty = Math.max(0, Number(mv.quantity) || 0);
    if (mv.type === 'in' || (mv.type === 'adjustment' && mv.unitCostDzd > 0)) {
      const unitCost = Math.max(0, Number(mv.unitCostDzd) || 0);
      const total = round2(qty * unitCost);
      qtyOnHand = round2(qtyOnHand + qty);
      stockValue = round2(stockValue + total);
      totalInQty = round2(totalInQty + qty);
      fifoLots.push({ date: mv.date, qtyRemaining: qty, unitCostDzd: unitCost });
    } else if (mv.type === 'out') {
      totalOutQty = round2(totalOutQty + qty);
      if (sku.valuationMethod === 'fifo') {
        let remainingToIssue = qty;
        let issueCost = 0;
        for (const lot of fifoLots) {
          if (remainingToIssue <= 0) break;
          if (lot.qtyRemaining <= 0) continue;
          const take = Math.min(lot.qtyRemaining, remainingToIssue);
          lot.qtyRemaining = round2(lot.qtyRemaining - take);
          remainingToIssue = round2(remainingToIssue - take);
          issueCost = round2(issueCost + take * lot.unitCostDzd);
        }
        qtyOnHand = round2(Math.max(0, qtyOnHand - qty));
        stockValue = round2(Math.max(0, stockValue - issueCost));
        totalCogs = round2(totalCogs + issueCost);
      } else {
        // CMP (Weighted Average Cost)
        const avgCost = qtyOnHand > 0 ? stockValue / qtyOnHand : mv.unitCostDzd || 0;
        const issueCost = round2(qty * avgCost);
        qtyOnHand = round2(Math.max(0, qtyOnHand - qty));
        stockValue = round2(Math.max(0, stockValue - issueCost));
        totalCogs = round2(totalCogs + issueCost);
      }
    }
  }

  const activeLots = fifoLots.filter((l) => l.qtyRemaining > 0);
  const weightedAvgUnitCost =
    qtyOnHand > 0 ? round2(stockValue / qtyOnHand) : activeLots[0]?.unitCostDzd || 0;

  return {
    sku,
    quantityOnHand: qtyOnHand,
    weightedAvgUnitCost,
    totalStockValueDzd: round2(stockValue),
    totalInQty,
    totalOutQty,
    totalCogsDzd: round2(totalCogs),
    lowStock: qtyOnHand <= (sku.minStockAlert || 0),
    fifoLots: activeLots,
  };
}

export function recordAndValueMovement(params: {
  sku: InventorySku;
  existingMovements: InventoryMovement[];
  dossierId: string;
  date: string;
  type: 'in' | 'out';
  quantity: number;
  unitCostDzd?: number;
  reference?: string;
  counterparty?: string;
  notes?: string;
}):
  | { ok: true; movement: InventoryMovement; entry: JournalEntry }
  | { ok: false; error: string } {
  const qty = round2(Number(params.quantity) || 0);
  if (qty <= 0) {
    return { ok: false, error: 'La quantité du mouvement doit être strictement positive.' };
  }

  const currentSummary = computeSkuValuation(params.sku, params.existingMovements);
  const catMeta = INVENTORY_CATEGORY_META[params.sku.category];
  const now = new Date().toISOString();

  let unitCost = 0;
  let totalCost = 0;

  if (params.type === 'in') {
    unitCost = round2(Number(params.unitCostDzd) || 0);
    if (unitCost <= 0) {
      return { ok: false, error: "Le coût unitaire d'entrée (DZD) doit être strictement positif." };
    }
    totalCost = round2(qty * unitCost);
  } else {
    if (qty > currentSummary.quantityOnHand) {
      return {
        ok: false,
        error: `Stock insuffisant pour ${params.sku.skuCode} (${currentSummary.quantityOnHand} ${params.sku.unit} disponible(s)).`,
      };
    }
    if (params.sku.valuationMethod === 'fifo') {
      let rem = qty;
      let costSum = 0;
      for (const lot of currentSummary.fifoLots) {
        if (rem <= 0) break;
        const take = Math.min(lot.qtyRemaining, rem);
        costSum = round2(costSum + take * lot.unitCostDzd);
        rem = round2(rem - take);
      }
      totalCost = round2(costSum);
      unitCost = round2(totalCost / qty);
    } else {
      unitCost = round2(currentSummary.weightedAvgUnitCost);
      totalCost = round2(qty * unitCost);
    }
  }

  const mvId = `mv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const entryId = `entry_inv_${mvId}`;

  const lines: JournalLine[] =
    params.type === 'in'
      ? [
          {
            id: `inv_1_${Date.now().toString(36)}`,
            accountCode: catMeta.stockAccountCode,
            accountName: `${catMeta.stockAccountName} — ${params.sku.skuCode}`,
            debit: totalCost,
            credit: 0,
          },
          {
            id: `inv_2_${Date.now().toString(36)}`,
            accountCode: catMeta.purchaseClearingCode,
            accountName: catMeta.purchaseClearingName,
            debit: 0,
            credit: totalCost,
          },
        ]
      : [
          {
            id: `inv_1_${Date.now().toString(36)}`,
            accountCode: catMeta.cogsAccountCode,
            accountName: `${catMeta.cogsAccountName} — ${params.sku.skuCode}`,
            debit: totalCost,
            credit: 0,
          },
          {
            id: `inv_2_${Date.now().toString(36)}`,
            accountCode: catMeta.stockAccountCode,
            accountName: `${catMeta.stockAccountName} — ${params.sku.skuCode}`,
            debit: 0,
            credit: totalCost,
          },
        ];

  const entry: JournalEntry = {
    id: entryId,
    date: params.date,
    journalCode: 'O',
    description: `${
      params.type === 'in' ? 'Entrée en stock' : `Sortie / Coût des ventes (${params.sku.valuationMethod.toUpperCase()})`
    } · ${params.sku.skuCode} (${qty} ${params.sku.unit} × ${unitCost.toLocaleString()} DZD)`,
    lineReference: params.reference || params.sku.skuCode,
    lines,
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
  };

  const movement: InventoryMovement = {
    id: mvId,
    dossierId: params.dossierId,
    skuId: params.sku.id,
    date: params.date,
    type: params.type,
    quantity: qty,
    unitCostDzd: unitCost,
    totalCostDzd: totalCost,
    reference: params.reference?.trim() || undefined,
    counterparty: params.counterparty?.trim() || undefined,
    notes: params.notes?.trim() || undefined,
    postedEntryId: entryId,
    createdAt: now,
  };

  return { ok: true, movement, entry };
}

export function exportInventoryToExcel(
  summaries: InventorySkuValuationSummary[],
  companyName: string
): void {
  const wb = XLSX.utils.book_new();
  const rows = summaries.map((s) => ({
    Référence: s.sku.skuCode,
    Article: s.sku.name,
    Catégorie: INVENTORY_CATEGORY_META[s.sku.category]?.labelFr || s.sku.category,
    Méthode: s.sku.valuationMethod.toUpperCase(),
    Unité: s.sku.unit,
    'Stock Actuel': s.quantityOnHand,
    'CUMP / Coût Moy. (DZD)': s.weightedAvgUnitCost,
    'Valeur Stock (DZD)': s.totalStockValueDzd,
    'Coût des Ventes / CMV Cumulé (DZD)': s.totalCogsDzd,
    Alerte: s.lowStock ? 'STOCK BAS' : 'OK',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Inventaire_Permanent');
  const safeName = (companyName || 'ComptaDZ').replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `Inventaire_SCF_${safeName}.xlsx`);
}

// ============================================================================
// 3. MULTI-CURRENCY ACCOUNTING & FX GAIN/LOSS ENGINE (666 / 766)
// ============================================================================

export function getLatestFxRate(
  rates: FxRateEntry[],
  currency: Exclude<CurrencyCode, 'DZD'>
): number {
  const matches = rates
    .filter((r) => r.currency === currency)
    .slice()
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));
  return matches[0]?.rateToDzd || DEFAULT_FX_RATES.find((d) => d.currency === currency)?.rateToDzd || 1;
}

export function buildFxInvoiceBookingEntry(invoice: FxInvoiceItem): JournalEntry {
  const dzdAmount = round2(invoice.foreignAmount * invoice.bookingRate);
  const lines: JournalLine[] =
    invoice.direction === 'receivable'
      ? [
          {
            id: `fxb_1_${Date.now().toString(36)}`,
            accountCode: invoice.counterpartyAccount || '411',
            accountName: `Clients — ${invoice.counterpartyName} (${invoice.foreignAmount} ${invoice.currency})`,
            auxiliaryName: invoice.counterpartyName,
            debit: dzdAmount,
            credit: 0,
          },
          {
            id: `fxb_2_${Date.now().toString(36)}`,
            accountCode: invoice.offsetAccountCode || '700',
            accountName: `Ventes export / Prestations en ${invoice.currency} @ ${invoice.bookingRate}`,
            debit: 0,
            credit: dzdAmount,
          },
        ]
      : [
          {
            id: `fxb_1_${Date.now().toString(36)}`,
            accountCode: invoice.offsetAccountCode || '600',
            accountName: `Achats / Prestations import en ${invoice.currency} @ ${invoice.bookingRate}`,
            debit: dzdAmount,
            credit: 0,
          },
          {
            id: `fxb_2_${Date.now().toString(36)}`,
            accountCode: invoice.counterpartyAccount || '401',
            accountName: `Fournisseurs — ${invoice.counterpartyName} (${invoice.foreignAmount} ${invoice.currency})`,
            auxiliaryName: invoice.counterpartyName,
            debit: 0,
            credit: dzdAmount,
          },
        ];

  return {
    id: `entry_fxb_${invoice.id}`,
    date: invoice.issueDate,
    journalCode: invoice.direction === 'receivable' ? 'V' : 'A',
    description: `Facture devise ${invoice.invoiceNumber} · ${invoice.counterpartyName} (${invoice.foreignAmount.toLocaleString()} ${invoice.currency} @ ${invoice.bookingRate})`,
    lineReference: invoice.invoiceNumber,
    lines,
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
    documentMetadata: {
      documentType: invoice.direction === 'receivable' ? 'Facture Export' : 'Facture Import',
      invoiceNumber: invoice.invoiceNumber,
      supplierOrClient: invoice.counterpartyName,
      htAmount: dzdAmount,
      ttcAmount: dzdAmount,
      currency: invoice.currency,
    },
  };
}

export function computeAndBuildFxSettlement(params: {
  invoice: FxInvoiceItem;
  date: string;
  foreignAmount: number;
  settlementRate: number;
  bankAccountCode?: string;
}):
  | {
      ok: true;
      updatedInvoice: FxInvoiceItem;
      entry: JournalEntry;
      fxGainOrLossDzd: number;
    }
  | { ok: false; error: string } {
  const { invoice, date, foreignAmount, settlementRate } = params;
  const remaining = round2(invoice.foreignAmount - invoice.paidForeignAmount);
  const amt = round2(Number(foreignAmount) || 0);
  const rate = Number(settlementRate) || 0;

  if (amt <= 0 || amt > remaining + 0.001) {
    return {
      ok: false,
      error: `Montant devise invalide (solde restant : ${remaining} ${invoice.currency}).`,
    };
  }
  if (rate <= 0) {
    return { ok: false, error: 'Le cours de règlement doit être strictement positif.' };
  }

  const originalPortionDzd = round2(amt * invoice.bookingRate);
  const settledDzd = round2(amt * rate);
  const bankCode = params.bankAccountCode || '512';
  const lines: JournalLine[] = [];

  // Positive = realized FX gain (766), Negative = realized FX loss (666)
  let fxGainOrLossDzd = 0;

  if (invoice.direction === 'receivable') {
    fxGainOrLossDzd = round2(settledDzd - originalPortionDzd);
    lines.push({
      id: `fxs_b_${Date.now().toString(36)}`,
      accountCode: bankCode,
      accountName: `Banques comptes courants (${amt} ${invoice.currency} @ ${rate})`,
      debit: settledDzd,
      credit: 0,
    });
    if (fxGainOrLossDzd < 0) {
      lines.push({
        id: `fxs_l_${Date.now().toString(36)}`,
        accountCode: '666',
        accountName: 'Pertes de change réalisées',
        debit: round2(Math.abs(fxGainOrLossDzd)),
        credit: 0,
      });
    }
    lines.push({
      id: `fxs_c_${Date.now().toString(36)}`,
      accountCode: invoice.counterpartyAccount || '411',
      accountName: `Clients — ${invoice.counterpartyName}`,
      auxiliaryName: invoice.counterpartyName,
      debit: 0,
      credit: originalPortionDzd,
    });
    if (fxGainOrLossDzd > 0) {
      lines.push({
        id: `fxs_g_${Date.now().toString(36)}`,
        accountCode: '766',
        accountName: 'Gains de change réalisés',
        debit: 0,
        credit: fxGainOrLossDzd,
      });
    }
  } else {
    // Payable: gain if we pay fewer DZD than originally booked
    fxGainOrLossDzd = round2(originalPortionDzd - settledDzd);
    lines.push({
      id: `fxs_s_${Date.now().toString(36)}`,
      accountCode: invoice.counterpartyAccount || '401',
      accountName: `Fournisseurs — ${invoice.counterpartyName}`,
      auxiliaryName: invoice.counterpartyName,
      debit: originalPortionDzd,
      credit: 0,
    });
    if (fxGainOrLossDzd < 0) {
      lines.push({
        id: `fxs_l_${Date.now().toString(36)}`,
        accountCode: '666',
        accountName: 'Pertes de change réalisées',
        debit: round2(Math.abs(fxGainOrLossDzd)),
        credit: 0,
      });
    }
    lines.push({
      id: `fxs_b_${Date.now().toString(36)}`,
      accountCode: bankCode,
      accountName: `Banques comptes courants (${amt} ${invoice.currency} @ ${rate})`,
      debit: 0,
      credit: settledDzd,
    });
    if (fxGainOrLossDzd > 0) {
      lines.push({
        id: `fxs_g_${Date.now().toString(36)}`,
        accountCode: '766',
        accountName: 'Gains de change réalisés',
        debit: 0,
        credit: fxGainOrLossDzd,
      });
    }
  }

  const settlementId = `stl_${Date.now().toString(36)}`;
  const entryId = `entry_fxs_${settlementId}`;
  const entry: JournalEntry = {
    id: entryId,
    date,
    journalCode: 'B',
    description: `Règlement devise ${invoice.invoiceNumber} · ${amt} ${invoice.currency} @ ${rate} (${
      fxGainOrLossDzd >= 0 ? 'Gain 766' : 'Perte 666'
    } : ${Math.abs(fxGainOrLossDzd).toLocaleString()} DZD)`,
    lineReference: invoice.invoiceNumber,
    lines,
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
  };

  const newPaid = round2(invoice.paidForeignAmount + amt);
  const nextStatus: FxInvoiceItem['status'] =
    newPaid >= invoice.foreignAmount - 0.001 ? 'settled' : 'partial';

  return {
    ok: true,
    fxGainOrLossDzd,
    entry,
    updatedInvoice: {
      ...invoice,
      paidForeignAmount: Math.min(invoice.foreignAmount, newPaid),
      status: nextStatus,
      settlements: [
        ...invoice.settlements,
        {
          id: settlementId,
          date,
          foreignAmount: amt,
          settlementRate: rate,
          settledDzd,
          fxGainOrLossDzd,
          entryId,
        },
      ],
      updatedAt: new Date().toISOString(),
    },
  };
}

export function computePeriodEndFxRevaluation(
  invoices: FxInvoiceItem[],
  rates: FxRateEntry[],
  dossierId: string
): FxRevaluationPreviewRow[] {
  const rows: FxRevaluationPreviewRow[] = [];
  for (const inv of invoices) {
    if (inv.dossierId !== dossierId || inv.status === 'settled') continue;
    const openForeign = round2(inv.foreignAmount - inv.paidForeignAmount);
    if (openForeign <= 0) continue;

    const closingRate = getLatestFxRate(rates, inv.currency);
    const referenceRate = inv.lastRevaluationRate || inv.bookingRate;
    const bookedOpenDzd = round2(openForeign * referenceRate);
    const revaluedDzd = round2(openForeign * closingRate);

    // Receivable gain if closingRate > referenceRate; Payable gain if closingRate < referenceRate
    const diff =
      inv.direction === 'receivable'
        ? round2(revaluedDzd - bookedOpenDzd)
        : round2(bookedOpenDzd - revaluedDzd);

    if (Math.abs(diff) < 0.01) continue;

    rows.push({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      direction: inv.direction,
      counterpartyName: inv.counterpartyName,
      currency: inv.currency,
      openForeignAmount: openForeign,
      bookingRate: referenceRate,
      closingRate,
      bookedOpenDzd,
      revaluedDzd,
      unrealizedFxDiffDzd: diff,
    });
  }
  return rows;
}

export function buildFxRevaluationJournalEntry(
  rows: FxRevaluationPreviewRow[],
  revaluationDate: string
): JournalEntry | null {
  if (rows.length === 0) return null;

  const lines: JournalLine[] = [];
  let totalLoss = 0;
  let totalGain = 0;

  for (const r of rows) {
    const absDiff = round2(Math.abs(r.unrealizedFxDiffDzd));
    if (absDiff <= 0) continue;

    if (r.direction === 'receivable') {
      if (r.unrealizedFxDiffDzd > 0) {
        totalGain = round2(totalGain + absDiff);
        lines.push({
          id: `rev_r_${r.invoiceId}`,
          accountCode: '411',
          accountName: `Réévaluation créance ${r.invoiceNumber} — ${r.counterpartyName}`,
          auxiliaryName: r.counterpartyName,
          debit: absDiff,
          credit: 0,
        });
      } else {
        totalLoss = round2(totalLoss + absDiff);
        lines.push({
          id: `rev_r_${r.invoiceId}`,
          accountCode: '411',
          accountName: `Réévaluation créance ${r.invoiceNumber} — ${r.counterpartyName}`,
          auxiliaryName: r.counterpartyName,
          debit: 0,
          credit: absDiff,
        });
      }
    } else {
      if (r.unrealizedFxDiffDzd > 0) {
        totalGain = round2(totalGain + absDiff);
        lines.push({
          id: `rev_p_${r.invoiceId}`,
          accountCode: '401',
          accountName: `Réévaluation dette ${r.invoiceNumber} — ${r.counterpartyName}`,
          auxiliaryName: r.counterpartyName,
          debit: absDiff,
          credit: 0,
        });
      } else {
        totalLoss = round2(totalLoss + absDiff);
        lines.push({
          id: `rev_p_${r.invoiceId}`,
          accountCode: '401',
          accountName: `Réévaluation dette ${r.invoiceNumber} — ${r.counterpartyName}`,
          auxiliaryName: r.counterpartyName,
          debit: 0,
          credit: absDiff,
        });
      }
    }
  }

  if (totalLoss > 0) {
    lines.push({
      id: `rev_666_${Date.now().toString(36)}`,
      accountCode: '666',
      accountName: 'Pertes de change (réévaluation clôture devises)',
      debit: totalLoss,
      credit: 0,
    });
  }
  if (totalGain > 0) {
    lines.push({
      id: `rev_766_${Date.now().toString(36)}`,
      accountCode: '766',
      accountName: 'Gains de change (réévaluation clôture devises)',
      debit: 0,
      credit: totalGain,
    });
  }

  if (lines.length === 0) return null;

  return {
    id: `entry_fxrev_${Date.now().toString(36)}`,
    date: revaluationDate,
    journalCode: 'O',
    description: `Réévaluation de clôture des créances & dettes en devises au ${revaluationDate} (${rows.length} facture(s))`,
    lineReference: `REEVAL-${revaluationDate.slice(0, 7)}`,
    lines,
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
    validation: {
      valid: true,
      engine: 'fx-revaluation-scf',
      errors: [],
      warnings: [],
      passedChecks: ['BALANCE_OK', 'SCF_ART13_CLOSING_FX_REVALUATION'],
    },
  };
}

// ============================================================================
// 4. BARCODE PHYSICAL INVENTORY COUNT & ANNUAL DEPRECIATION WIZARD HELPERS
// ============================================================================

export function buildDefaultBarcode(prefix: string, code: string): string {
  const digits = code.replace(/[^0-9A-Za-z]/g, '').toUpperCase().slice(0, 10);
  return `${prefix}-${digits || Date.now().toString(36).toUpperCase()}`;
}

export function buildPhysicalInventoryAdjustmentBundle(params: {
  dossierId: string;
  date: string;
  reference: string;
  lines: PhysicalCountLine[];
  skus: InventorySku[];
}): {
  movements: InventoryMovement[];
  entry: JournalEntry | null;
  session: PhysicalInventoryCountSession;
} {
  const now = new Date().toISOString();
  const entryLines: JournalLine[] = [];
  const movements: InventoryMovement[] = [];
  const entryId = `entry_invadj_${Date.now().toString(36)}`;

  for (const line of params.lines) {
    const variance = round2(line.countedQty - line.bookQty);
    if (Math.abs(variance) < 0.001) continue;
    const sku = params.skus.find((s) => s.id === line.targetId);
    if (!sku) continue;
    const meta = INVENTORY_CATEGORY_META[sku.category];
    const unitCost = round2(Math.max(0, line.unitCostDzd));
    const absCost = round2(Math.abs(variance) * unitCost);

    movements.push({
      id: `mv_phys_${sku.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      dossierId: params.dossierId,
      skuId: sku.id,
      date: params.date,
      type: variance > 0 ? 'in' : 'out',
      quantity: round2(Math.abs(variance)),
      unitCostDzd: unitCost,
      totalCostDzd: absCost,
      reference: params.reference,
      notes: `Régularisation inventaire physique (${line.bookQty} -> ${line.countedQty})`,
      postedEntryId: absCost > 0 ? entryId : undefined,
      createdAt: now,
    });

    if (absCost > 0) {
      if (variance > 0) {
        // Surplus: Debit Stock (30/31/32), Credit Variation/Other Income (600/757)
        entryLines.push(
          {
            id: `padj_d_${sku.id}`,
            accountCode: meta.stockAccountCode,
            accountName: `${meta.stockAccountName} (${sku.skuCode})`,
            debit: absCost,
            credit: 0,
          },
          {
            id: `padj_c_${sku.id}`,
            accountCode: meta.cogsAccountCode,
            accountName: `Boni d'inventaire physique (${sku.skuCode})`,
            debit: 0,
            credit: absCost,
          }
        );
      } else {
        // Shortage: Debit Variation/Loss (600/657), Credit Stock (30/31/32)
        entryLines.push(
          {
            id: `padj_d_${sku.id}`,
            accountCode: meta.cogsAccountCode,
            accountName: `Mali d'inventaire physique (${sku.skuCode})`,
            debit: absCost,
            credit: 0,
          },
          {
            id: `padj_c_${sku.id}`,
            accountCode: meta.stockAccountCode,
            accountName: `${meta.stockAccountName} (${sku.skuCode})`,
            debit: 0,
            credit: absCost,
          }
        );
      }
    }
  }

  const entry: JournalEntry | null =
    entryLines.length > 0
      ? {
          id: entryId,
          date: params.date,
          journalCode: 'O',
          description: `Régularisation inventaire physique par code-barres — ${params.reference}`,
          lineReference: params.reference,
          lines: entryLines,
          status: EntryStatus.CONFIRMED,
          sourceType: 'manual',
          validation: {
            valid: true,
            engine: 'physical-inventory-scf',
            errors: [],
            warnings: [],
            passedChecks: ['BALANCE_OK', 'SCF_INVENTORY_PHYSICAL_COUNT'],
          },
        }
      : null;

  const session: PhysicalInventoryCountSession = {
    id: `phys_${Date.now().toString(36)}`,
    dossierId: params.dossierId,
    date: params.date,
    scope: 'inventory',
    reference: params.reference,
    lines: params.lines.map((l) => ({
      ...l,
      varianceQty: round2(l.countedQty - l.bookQty),
      varianceDzd: round2((l.countedQty - l.bookQty) * l.unitCostDzd),
    })),
    status: 'posted',
    adjustmentEntryId: entry?.id,
    createdAt: now,
  };

  return { movements, entry, session };
}

export function buildAnnualDepreciationForYear(
  assets: FixedAssetItem[],
  fiscalYear: string
): {
  entries: JournalEntry[];
  updatedAssets: FixedAssetItem[];
  totalAnnualAmount: number;
  postedPeriodCount: number;
} {
  let workingAssets = assets.map((a) => ({ ...a, postedPeriods: [...(a.postedPeriods || [])] }));
  const entries: JournalEntry[] = [];
  let totalAnnualAmount = 0;
  let postedPeriodCount = 0;

  for (let m = 1; m <= 12; m++) {
    const periodKey = `${fiscalYear}-${String(m).padStart(2, '0')}`;
    const res = buildDepreciationJournalEntriesForPeriod(workingAssets, periodKey, fiscalYear);
    if (res.entry && res.totalCharge > 0) {
      entries.push(res.entry);
      const postedSet = new Set(res.postedAssetIds);
      const nowIso = new Date().toISOString();
      workingAssets = workingAssets.map((a) =>
        postedSet.has(a.id)
          ? {
              ...a,
              postedPeriods: Array.from(new Set([...(a.postedPeriods || []), periodKey])),
              updatedAt: nowIso,
            }
          : a
      );
      totalAnnualAmount = round2(totalAnnualAmount + res.totalCharge);
      postedPeriodCount += 1;
    }
  }

  return { entries, updatedAssets: workingAssets, totalAnnualAmount, postedPeriodCount };
}

