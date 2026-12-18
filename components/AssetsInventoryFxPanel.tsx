import React, { useMemo, useState } from 'react';
import {
  AssetCategoryCode,
  AssetsInventoryFxWorkspaceState,
  CompanyInfo,
  CurrencyCode,
  DepreciationMethod,
  FixedAssetItem,
  FxInvoiceItem,
  FxRevaluationPreviewRow,
  InventoryCategory,
  InventorySku,
  InventoryValuationMethod,
  JournalEntry,
  Language,
  PhysicalCountLine,
  User,
} from '../types';
import {
  ASSET_CATEGORY_META,
  INVENTORY_CATEGORY_META,
  activateFixedAsset,
  buildAnnualDepreciationForYear,
  buildAssetAcquisitionEntry,
  buildAssetDisposalEntry,
  buildDefaultBarcode,
  buildDepreciationJournalEntriesForPeriod,
  buildFxInvoiceBookingEntry,
  buildFxRevaluationJournalEntry,
  buildPhysicalInventoryAdjustmentBundle,
  computeAccumulatedDepreciationUpTo,
  computeAndBuildFxSettlement,
  computeAssetSchedule,
  computePeriodEndFxRevaluation,
  computeSkuValuation,
  exportFixedAssetsToExcel,
  exportInventoryToExcel,
  getLatestFxRate,
  recordAndValueMovement,
  round2,
} from '../utils/assetsInventoryFxEngine';
import { getAssetCategoryLabel, getInventoryCategoryLabel, tr } from '../utils/i18n';
import { hasPermission } from '../utils/governanceEngine';
import { previewServerFxRevaluation } from '../services/assetsOpsService';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Barcode,
  Boxes,
  Building,
  Calculator,
  Calendar,
  CheckCircle2,
  Coins,
  Download,
  Eye,
  FileText,
  Plus,
  RefreshCw,
  ScanLine,
  X,
} from 'lucide-react';

interface Props {
  user: User;
  lang: Language;
  activeDossierId: string;
  company: CompanyInfo;
  opsState: AssetsInventoryFxWorkspaceState;
  onUpdateOpsState: (
    updater: (prev: AssetsInventoryFxWorkspaceState) => AssetsInventoryFxWorkspaceState
  ) => void;
  onPostEntries: (entries: JournalEntry[], auditNote: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

type OpsSubTab = 'assets' | 'inventory' | 'fx';

export const AssetsInventoryFxPanel: React.FC<Props> = ({
  user,
  lang,
  activeDossierId,
  company,
  opsState,
  onUpdateOpsState,
  onPostEntries,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<OpsSubTab>('assets');
  const canWrite = hasPermission(user.role, 'entries:write');

  // --- FIXED ASSETS STATE ---
  const [showNewAsset, setShowNewAsset] = useState(false);
  const [assetCode, setAssetCode] = useState('IMM-001');
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] = useState<AssetCategoryCode>('218');
  const [assetAcqDate, setAssetAcqDate] = useState(`${company.fiscalYear}-01-15`);
  const [assetCost, setAssetCost] = useState<number>(350000);
  const [assetResidual, setAssetResidual] = useState<number>(0);
  const [assetLife, setAssetLife] = useState<number>(5);
  const [assetMethod, setAssetMethod] = useState<DepreciationMethod>('linear');
  const [assetActivated, setAssetActivated] = useState(true);
  const [assetServiceDate, setAssetServiceDate] = useState(`${company.fiscalYear}-01-15`);
  const [postAcqImmediately, setPostAcqImmediately] = useState(true);
  const [acqVat, setAcqVat] = useState<number>(0);
  const [depPeriod, setDepPeriod] = useState(`${company.fiscalYear}-01`);
  const [inspectScheduleAssetId, setInspectScheduleAssetId] = useState<string | null>(null);
  const [activatingAssetId, setActivatingAssetId] = useState<string | null>(null);
  const [activationDate, setActivationDate] = useState(`${company.fiscalYear}-01-15`);
  const [disposingAssetId, setDisposingAssetId] = useState<string | null>(null);
  const [disposalDate, setDisposalDate] = useState(`${company.fiscalYear}-12-15`);
  const [disposalProceeds, setDisposalProceeds] = useState<number>(0);
  const [assetBarcode, setAssetBarcode] = useState('');
  const [ficheAssetId, setFicheAssetId] = useState<string | null>(null);
  const [showDepWizard, setShowDepWizard] = useState(false);
  const [depWizardMode, setDepWizardMode] = useState<'monthly' | 'annual'>('annual');
  const [depWizardPeriod, setDepWizardPeriod] = useState(`${company.fiscalYear}-01`);
  const [depWizardYear, setDepWizardYear] = useState(company.fiscalYear);

  // --- INVENTORY STATE ---
  const [showNewSku, setShowNewSku] = useState(false);
  const [skuCode, setSkuCode] = useState('ART-001');
  const [skuBarcode, setSkuBarcode] = useState('');
  const [skuName, setSkuName] = useState('');
  const [skuCategory, setSkuCategory] = useState<InventoryCategory>('merchandise');
  const [skuUnit, setSkuUnit] = useState('u');
  const [skuMethod, setSkuMethod] = useState<InventoryValuationMethod>('cmp');
  const skuMinAlert = 5;

  const [movementSkuId, setMovementSkuId] = useState<string>('');
  const [mvDate, setMvDate] = useState(`${company.fiscalYear}-03-10`);
  const [mvType, setMvType] = useState<'in' | 'out'>('in');
  const [mvQty, setMvQty] = useState<number>(10);
  const [mvUnitCost, setMvUnitCost] = useState<number>(1200);
  const [mvRef, setMvRef] = useState('');

  // --- PHYSICAL INVENTORY (BARCODE) STATE ---
  const [showPhysicalCountModal, setShowPhysicalCountModal] = useState(false);
  const [physScope, setPhysScope] = useState<'inventory' | 'assets'>('inventory');
  const [physScanCode, setPhysScanCode] = useState('');
  const [physRef, setPhysRef] = useState(`INV-${company.fiscalYear}-01`);
  const [physDate, setPhysDate] = useState(`${company.fiscalYear}-12-31`);
  const [physCountMap, setPhysCountMap] = useState<Record<string, number>>({});
  const [physAssetScannedIds, setPhysAssetScannedIds] = useState<Record<string, boolean>>({});

  // --- FX STATE ---
  const [showNewFxInvoice, setShowNewFxInvoice] = useState(false);
  const [fxInvNum, setFxInvNum] = useState('EXP-2025-01');
  const [fxDirection, setFxDirection] = useState<'receivable' | 'payable'>('receivable');
  const [fxCounterparty, setFxCounterparty] = useState('');
  const [fxCurrency, setFxCurrency] = useState<Exclude<CurrencyCode, 'DZD'>>('EUR');
  const [fxIssueDate, setFxIssueDate] = useState(`${company.fiscalYear}-02-01`);
  const [fxDueDate, setFxDueDate] = useState(`${company.fiscalYear}-03-01`);
  const [fxForeignAmt, setFxForeignAmt] = useState<number>(5000);
  const [fxBookingRate, setFxBookingRate] = useState<number>(() =>
    getLatestFxRate(opsState.fxRates, 'EUR')
  );

  const [settlingInvoiceId, setSettlingInvoiceId] = useState<string | null>(null);
  const [settleDate, setSettleDate] = useState(`${company.fiscalYear}-02-25`);
  const [settleForeignAmt, setSettleForeignAmt] = useState<number>(0);
  const [settleRate, setSettleRate] = useState<number>(148.5);

  const [rateEditCurrency, setRateEditCurrency] = useState<Exclude<CurrencyCode, 'DZD'>>('EUR');
  const [rateEditValue, setRateEditValue] = useState<number>(() =>
    getLatestFxRate(opsState.fxRates, 'EUR')
  );
  const [revalDate, setRevalDate] = useState(`${company.fiscalYear}-12-31`);
  const [revalPreview, setRevalPreview] = useState<FxRevaluationPreviewRow[] | null>(null);
  const [isPreviewingReval, setIsPreviewingReval] = useState(false);

  // Scoped data for active dossier
  const dossierAssets = useMemo(
    () => opsState.assets.filter((a) => a.dossierId === activeDossierId),
    [opsState.assets, activeDossierId]
  );

  const dossierSkus = useMemo(
    () => opsState.skus.filter((s) => s.dossierId === activeDossierId),
    [opsState.skus, activeDossierId]
  );

  const dossierMovements = useMemo(
    () => opsState.movements.filter((m) => m.dossierId === activeDossierId),
    [opsState.movements, activeDossierId]
  );

  const dossierFxInvoices = useMemo(
    () => opsState.fxInvoices.filter((f) => f.dossierId === activeDossierId),
    [opsState.fxInvoices, activeDossierId]
  );

  const skuSummaries = useMemo(
    () => dossierSkus.map((sku) => computeSkuValuation(sku, dossierMovements)),
    [dossierSkus, dossierMovements]
  );

  // Asset KPIs
  const assetStats = useMemo(() => {
    let gross = 0;
    let postedAmort = 0;
    for (const a of dossierAssets) {
      if (a.status === 'disposed') continue;
      gross += a.acquisitionCost;
      const sched = computeAssetSchedule(a);
      postedAmort += sched
        .filter((s) => (a.postedPeriods || []).includes(s.periodKey))
        .reduce((acc, s) => acc + s.monthlyCharge, 0);
    }
    const pendingDep = buildDepreciationJournalEntriesForPeriod(
      dossierAssets,
      depPeriod,
      company.fiscalYear
    );
    return {
      gross: round2(gross),
      postedAmort: round2(postedAmort),
      nbv: round2(gross - postedAmort),
      periodPendingCharge: pendingDep.totalCharge,
      periodPendingCount: pendingDep.postedAssetIds.length,
    };
  }, [dossierAssets, depPeriod, company.fiscalYear]);

  // Inventory KPIs
  const inventoryStats = useMemo(() => {
    const totalValue = skuSummaries.reduce((s, x) => s + x.totalStockValueDzd, 0);
    const totalCogs = skuSummaries.reduce((s, x) => s + x.totalCogsDzd, 0);
    const lowStockCount = skuSummaries.filter((x) => x.lowStock).length;
    return {
      skuCount: skuSummaries.length,
      totalValue: round2(totalValue),
      totalCogs: round2(totalCogs),
      lowStockCount,
    };
  }, [skuSummaries]);

  // FX KPIs
  const fxStats = useMemo(() => {
    const openDzd = dossierFxInvoices
      .filter((f) => f.status !== 'settled')
      .reduce((s, f) => s + (f.foreignAmount - f.paidForeignAmount) * f.bookingRate, 0);
    const realizedNet = dossierFxInvoices.reduce(
      (s, f) => s + f.settlements.reduce((a, stl) => a + stl.fxGainOrLossDzd, 0),
      0
    );
    const liveReval = computePeriodEndFxRevaluation(
      dossierFxInvoices,
      opsState.fxRates,
      activeDossierId
    );
    const unrealizedNet = liveReval.reduce((s, r) => s + r.unrealizedFxDiffDzd, 0);
    return {
      openDzd: round2(openDzd),
      realizedNet: round2(realizedNet),
      unrealizedNet: round2(unrealizedNet),
      eurRate: getLatestFxRate(opsState.fxRates, 'EUR'),
      usdRate: getLatestFxRate(opsState.fxRates, 'USD'),
    };
  }, [dossierFxInvoices, opsState.fxRates, activeDossierId]);

  // --- HANDLERS: FIXED ASSETS ---
  const handleCreateAsset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) {
      onNotify(
        'error',
        tr(
          lang,
          'Permission écriture requise pour enregistrer une immobilisation.',
          'تتطلب هذه العملية صلاحية الكتابة لتسجيل أصل ثابت.',
          'Write permission required to register a fixed asset.'
        )
      );
      return;
    }
    if (!assetName.trim() || assetCost <= 0) {
      onNotify(
        'error',
        tr(
          lang,
          "Désignation et valeur d'acquisition positives requises.",
          'مطلوب اسم الأصل وقيمة اقتناء موجبة.',
          'Asset description and positive acquisition cost are required.'
        )
      );
      return;
    }
    const meta = ASSET_CATEGORY_META[assetCategory];
    const now = new Date().toISOString();
    const newAsset: FixedAssetItem = {
      id: `ast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      dossierId: activeDossierId,
      assetCode: assetCode.trim() || `IMM-${dossierAssets.length + 1}`,
      barcode: assetBarcode.trim() || buildDefaultBarcode('AST', assetCode.trim() || `IMM-${dossierAssets.length + 1}`),
      name: assetName.trim(),
      categoryCode: assetCategory,
      assetAccountCode: meta.assetAccountCode,
      depreciationAccountCode: meta.depreciationAccountCode,
      acquisitionDate: assetAcqDate,
      serviceStartDate: assetActivated ? (assetServiceDate || assetAcqDate) : '',
      activatedAt: assetActivated ? now : undefined,
      acquisitionCost: round2(assetCost),
      residualValue: round2(Math.max(0, assetResidual)),
      usefulLifeYears: meta.depreciable ? Math.max(1, assetLife) : 0,
      method: assetMethod,
      status: assetActivated ? 'active' : 'not_activated',
      postedPeriods: [],
      physicalVerificationStatus: 'unverified',
      createdAt: now,
      updatedAt: now,
    };

    if (postAcqImmediately) {
      const acqEntry = buildAssetAcquisitionEntry(newAsset, {
        supplierAccountCode: '404',
        vatAmount: acqVat,
      });
      newAsset.acquisitionEntryId = acqEntry.id;
      onPostEntries([acqEntry], `Acquisition immobilisation ${newAsset.assetCode} (${newAsset.name})`);
    }

    onUpdateOpsState((prev) => ({
      ...prev,
      assets: [newAsset, ...prev.assets],
    }));

    setAssetCode(`IMM-${String(dossierAssets.length + 2).padStart(3, '0')}`);
    setAssetBarcode('');
    setAssetName('');
    setShowNewAsset(false);
    onNotify(
      'success',
      assetActivated
        ? tr(
            lang,
            `Immobilisation ${newAsset.assetCode} activée et ajoutée au registre.`,
            `تم تفعيل الأصل الثابت ${newAsset.assetCode} وإضافته إلى السجل.`,
            `Fixed asset ${newAsset.assetCode} activated and added to register.`
          )
        : tr(
            lang,
            `Immobilisation ${newAsset.assetCode} enregistrée en attente d'activation (amortissement bloqué jusqu'à mise en service).`,
            `تم تسجيل الأصل ${newAsset.assetCode} في انتظار التفعيل (لن يبدأ الاهتلاك حتى تاريخ الاستخدام).`,
            `Fixed asset ${newAsset.assetCode} saved as not activated (depreciation will not start until activated).`
          )
    );
  };

  const handleActivateAsset = (asset: FixedAssetItem) => {
    if (!canWrite) {
      onNotify(
        'error',
        tr(
          lang,
          'Permission écriture requise pour activer une immobilisation.',
          'تتطلب هذه العملية صلاحية الكتابة لتفعيل أصل ثابت.',
          'Write permission required to activate an asset.'
        )
      );
      return;
    }
    const targetDate = activationDate || new Date().toISOString().slice(0, 10);
    const updated = activateFixedAsset(asset, targetDate);
    onUpdateOpsState((prev) => ({
      ...prev,
      assets: prev.assets.map((a) => (a.id === asset.id ? updated : a)),
    }));
    setActivatingAssetId(null);
    onNotify(
      'success',
      tr(
        lang,
        `Actif ${asset.assetCode} activé le ${targetDate} — l'amortissement démarre à partir de cette période.`,
        `تم تفعيل الأصل ${asset.assetCode} بتاريخ ${targetDate} — يبدأ الاهتلاك من هذه الفترة.`,
        `Asset ${asset.assetCode} activated on ${targetDate} — depreciation starts from this period.`
      )
    );
  };

  const handlePostPeriodDepreciation = () => {
    if (!canWrite) {
      onNotify(
        'error',
        tr(
          lang,
          'Permission écriture requise pour comptabiliser les dotations.',
          'تتطلب هذه العملية صلاحية الكتابة لترحيل مخصصات الاهتلاك.',
          'Write permission required to post depreciation.'
        )
      );
      return;
    }
    const res = buildDepreciationJournalEntriesForPeriod(
      dossierAssets,
      depPeriod,
      company.fiscalYear
    );
    if (!res.entry) {
      onNotify(
        'info',
        tr(
          lang,
          `Aucune dotation restante à comptabiliser pour ${depPeriod}.`,
          `لا توجد أي مخصصات متبقية للترحيل لفترة ${depPeriod}.`,
          `No remaining depreciation to post for ${depPeriod}.`
        )
      );
      return;
    }
    onPostEntries(
      [res.entry],
      `Dotation amortissements ${depPeriod} : ${res.totalCharge.toLocaleString()} DZD`
    );
    const postedIds = new Set(res.postedAssetIds);
    onUpdateOpsState((prev) => ({
      ...prev,
      assets: prev.assets.map((a) =>
        postedIds.has(a.id)
          ? {
              ...a,
              postedPeriods: Array.from(new Set([...a.postedPeriods, depPeriod])),
              updatedAt: new Date().toISOString(),
            }
          : a
      ),
    }));
    onNotify(
      'success',
      tr(
        lang,
        `Dotation ${depPeriod} (${res.totalCharge.toLocaleString()} DZD) comptabilisée en 681 / 28x.`,
        `تم ترحيل مخصص الاهتلاك ${depPeriod} (${res.totalCharge.toLocaleString()} دج) في الحسابين 681 / 28x.`,
        `Depreciation ${depPeriod} (${res.totalCharge.toLocaleString()} DZD) posted to 681 / 28x.`
      )
    );
  };

  const handleDisposeAsset = (asset: FixedAssetItem) => {
    if (!canWrite) {
      onNotify(
        'error',
        tr(
          lang,
          'Permission écriture requise pour céder une immobilisation.',
          'تتطلب هذه العملية صلاحية الكتابة للتنازل عن أصل ثابت.',
          'Write permission required to dispose of an asset.'
        )
      );
      return;
    }
    const res = buildAssetDisposalEntry(asset, disposalDate, disposalProceeds, '462');
    onPostEntries(
      [res.entry],
      `Cession ${asset.assetCode} (${res.gainOrLoss >= 0 ? '+752' : '-652'} : ${Math.abs(res.gainOrLoss)} DZD)`
    );
    onUpdateOpsState((prev) => ({
      ...prev,
      assets: prev.assets.map((a) =>
        a.id === asset.id
          ? {
              ...a,
              status: 'disposed',
              disposalDate,
              disposalProceeds: round2(disposalProceeds),
              disposalEntryId: res.entry.id,
              updatedAt: new Date().toISOString(),
            }
          : a
      ),
    }));
    setDisposingAssetId(null);
    onNotify(
      'success',
      tr(
        lang,
        `Sortie ${asset.assetCode} comptabilisée (VNC ${res.netBookValue.toLocaleString()} DZD · ${
          res.gainOrLoss >= 0 ? 'Plus-value 752' : 'Moins-value 652'
        } ${Math.abs(res.gainOrLoss).toLocaleString()} DZD).`,
        `تم تسجيل خروج الأصل ${asset.assetCode} (القيمة المحاسبية الصافية ${res.netBookValue.toLocaleString()} دج · ${
          res.gainOrLoss >= 0 ? 'فائض قيمة 752' : 'ناقص قيمة 652'
        } ${Math.abs(res.gainOrLoss).toLocaleString()} دج).`,
        `Disposal of ${asset.assetCode} posted (NBV ${res.netBookValue.toLocaleString()} DZD · ${
          res.gainOrLoss >= 0 ? 'Gain 752' : 'Loss 652'
        } ${Math.abs(res.gainOrLoss).toLocaleString()} DZD).`
      )
    );
  };

  // --- HANDLERS: INVENTORY ---
  const handleCreateSku = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) {
      onNotify('error', tr(lang, 'Permission écriture requise.', 'صلاحية الكتابة مطلوبة.', 'Write permission required.'));
      return;
    }
    if (!skuName.trim() || !skuCode.trim()) {
      onNotify('error', tr(lang, 'Code SKU et désignation obligatoires.', 'رمز المادة (SKU) والتسمية إلزاميان.', 'SKU code and description are required.'));
      return;
    }
    const now = new Date().toISOString();
    const newSku: InventorySku = {
      id: `sku_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      dossierId: activeDossierId,
      skuCode: skuCode.trim().toUpperCase(),
      barcode: skuBarcode.trim() || buildDefaultBarcode('SKU', skuCode.trim().toUpperCase()),
      name: skuName.trim(),
      category: skuCategory,
      unit: skuUnit.trim() || 'u',
      valuationMethod: skuMethod,
      minStockAlert: Math.max(0, skuMinAlert),
      createdAt: now,
      updatedAt: now,
    };
    onUpdateOpsState((prev) => ({ ...prev, skus: [newSku, ...prev.skus] }));
    setMovementSkuId(newSku.id);
    setSkuCode(`ART-${String(dossierSkus.length + 2).padStart(3, '0')}`);
    setSkuBarcode('');
    setSkuName('');
    setShowNewSku(false);
    onNotify(
      'success',
      tr(
        lang,
        `Article ${newSku.skuCode} (${newSku.valuationMethod.toUpperCase()}) créé.`,
        `تم إنشاء المادة ${newSku.skuCode} (${newSku.valuationMethod.toUpperCase()}).`,
        `SKU ${newSku.skuCode} (${newSku.valuationMethod.toUpperCase()}) created.`
      )
    );
  };

  const handleRecordMovement = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) {
      onNotify('error', tr(lang, 'Permission écriture requise.', 'صلاحية الكتابة مطلوبة.', 'Write permission required.'));
      return;
    }
    const targetSku = dossierSkus.find((s) => s.id === (movementSkuId || dossierSkus[0]?.id));
    if (!targetSku) {
      onNotify('error', tr(lang, 'Créez ou sélectionnez un article SKU.', 'أنشئ أو اختر مادة مخزون (SKU).', 'Create or select an inventory SKU.'));
      return;
    }
    const res = recordAndValueMovement({
      sku: targetSku,
      existingMovements: dossierMovements,
      dossierId: activeDossierId,
      date: mvDate,
      type: mvType,
      quantity: mvQty,
      unitCostDzd: mvType === 'in' ? mvUnitCost : undefined,
      reference: mvRef,
    });
    if (res.ok === false && 'error' in res) {
      onNotify('error', res.error);
      return;
    }
    if ('movement' in res) {
      onPostEntries(
        [res.entry],
        `Mouvement stock ${res.movement.type.toUpperCase()} ${targetSku.skuCode} (${res.movement.totalCostDzd} DZD)`
      );
      onUpdateOpsState((prev) => ({
        ...prev,
        movements: [res.movement, ...prev.movements],
      }));
      setMvRef('');
      onNotify(
        'success',
        tr(
          lang,
          `Mouvement ${mvType === 'in' ? "d'entrée" : 'de sortie (CMV)'} valorisé à ${res.movement.totalCostDzd.toLocaleString()} DZD et comptabilisé.`,
          `تم تقييم حركة ${mvType === 'in' ? 'الإدخال' : 'الإخراج (تكلفة المبيعات CMV)'} بمبلغ ${res.movement.totalCostDzd.toLocaleString()} دج وترحيلها محاسبياً.`,
          `${mvType === 'in' ? 'Inbound' : 'Outbound (COGS)'} movement valued at ${res.movement.totalCostDzd.toLocaleString()} DZD and posted.`
        )
      );
    }
  };

  // --- HANDLERS: FX ---
  const handleUpdateFxRate = () => {
    if (!canWrite) {
      onNotify('error', tr(lang, 'Permission écriture requise.', 'صلاحية الكتابة مطلوبة.', 'Write permission required.'));
      return;
    }
    if (rateEditValue <= 0) {
      onNotify('error', tr(lang, 'Le cours doit être strictement positif.', 'يجب أن يكون سعر الصرف موجباً تماماً.', 'Exchange rate must be strictly positive.'));
      return;
    }
    const newEntry = {
      currency: rateEditCurrency,
      rateToDzd: Number(rateEditValue),
      effectiveDate: new Date().toISOString().slice(0, 10),
      source: `Manual (${user.username})`,
    };
    onUpdateOpsState((prev) => ({
      ...prev,
      fxRates: [newEntry, ...prev.fxRates.filter((r) => r.currency !== rateEditCurrency)],
    }));
    onNotify(
      'success',
      tr(
        lang,
        `Cours ${rateEditCurrency}/DZD mis à jour à ${rateEditValue}.`,
        `تم تحديث سعر صرف ${rateEditCurrency}/DZD إلى ${rateEditValue}.`,
        `Exchange rate ${rateEditCurrency}/DZD updated to ${rateEditValue}.`
      )
    );
  };

  const handleCreateFxInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) {
      onNotify('error', tr(lang, 'Permission écriture requise.', 'صلاحية الكتابة مطلوبة.', 'Write permission required.'));
      return;
    }
    if (!fxCounterparty.trim() || fxForeignAmt <= 0 || fxBookingRate <= 0) {
      onNotify(
        'error',
        tr(
          lang,
          'Tiers, montant en devise et cours de change positifs requis.',
          'الطرف المقابل والمبلغ بالعملة الأجنبية وسعر الصرف الإيجابي مطلوبة.',
          'Counterparty, positive foreign amount, and exchange rate are required.'
        )
      );
      return;
    }
    const now = new Date().toISOString();
    const inv: FxInvoiceItem = {
      id: `fxi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      dossierId: activeDossierId,
      invoiceNumber: fxInvNum.trim() || `FX-${dossierFxInvoices.length + 1}`,
      direction: fxDirection,
      counterpartyName: fxCounterparty.trim(),
      counterpartyAccount: fxDirection === 'receivable' ? '411' : '401',
      offsetAccountCode: fxDirection === 'receivable' ? '700' : '600',
      currency: fxCurrency,
      issueDate: fxIssueDate,
      dueDate: fxDueDate,
      foreignAmount: round2(fxForeignAmt),
      paidForeignAmount: 0,
      bookingRate: fxBookingRate,
      bookedDzdAmount: round2(fxForeignAmt * fxBookingRate),
      status: 'open',
      settlements: [],
      createdAt: now,
      updatedAt: now,
    };
    const bookingEntry = buildFxInvoiceBookingEntry(inv);
    inv.bookingEntryId = bookingEntry.id;

    onPostEntries(
      [bookingEntry],
      `Facture devise ${inv.invoiceNumber} (${inv.foreignAmount} ${inv.currency} = ${inv.bookedDzdAmount} DZD)`
    );
    onUpdateOpsState((prev) => ({ ...prev, fxInvoices: [inv, ...prev.fxInvoices] }));
    setFxCounterparty('');
    setFxInvNum(`FX-${company.fiscalYear}-${String(dossierFxInvoices.length + 2).padStart(2, '0')}`);
    setShowNewFxInvoice(false);
    onNotify(
      'success',
      tr(
        lang,
        `Facture ${inv.invoiceNumber} comptabilisée pour ${inv.bookedDzdAmount.toLocaleString()} DZD.`,
        `تم ترحيل الفاتورة ${inv.invoiceNumber} بمبلغ ${inv.bookedDzdAmount.toLocaleString()} دج.`,
        `Invoice ${inv.invoiceNumber} posted for ${inv.bookedDzdAmount.toLocaleString()} DZD.`
      )
    );
  };

  const handleSettleFxInvoice = (invoice: FxInvoiceItem) => {
    if (!canWrite) {
      onNotify('error', tr(lang, 'Permission écriture requise.', 'صلاحية الكتابة مطلوبة.', 'Write permission required.'));
      return;
    }
    const res = computeAndBuildFxSettlement({
      invoice,
      date: settleDate,
      foreignAmount: settleForeignAmt,
      settlementRate: settleRate,
    });
    if (res.ok === false && 'error' in res) {
      onNotify('error', res.error);
      return;
    }
    if ('updatedInvoice' in res) {
      onPostEntries(
        [res.entry],
        `Règlement devise ${invoice.invoiceNumber} · Écart ${res.fxGainOrLossDzd} DZD`
      );
      onUpdateOpsState((prev) => ({
        ...prev,
        fxInvoices: prev.fxInvoices.map((f) => (f.id === invoice.id ? res.updatedInvoice : f)),
      }));
      setSettlingInvoiceId(null);
      onNotify(
        'success',
        tr(
          lang,
          `Règlement enregistré (${
            res.fxGainOrLossDzd >= 0 ? 'Gain de change 766' : 'Perte de change 666'
          } : ${Math.abs(res.fxGainOrLossDzd).toLocaleString()} DZD).`,
          `تم تسجيل التسوية (${
            res.fxGainOrLossDzd >= 0 ? 'ربح صرف 766' : 'خسارة صرف 666'
          } : ${Math.abs(res.fxGainOrLossDzd).toLocaleString()} دج).`,
          `Settlement recorded (${
            res.fxGainOrLossDzd >= 0 ? 'FX Gain 766' : 'FX Loss 666'
          }: ${Math.abs(res.fxGainOrLossDzd).toLocaleString()} DZD).`
        )
      );
    }
  };

  const handlePreviewRevaluation = async () => {
    setIsPreviewingReval(true);
    try {
      const rows = await previewServerFxRevaluation(
        dossierFxInvoices,
        opsState.fxRates,
        activeDossierId
      );
      setRevalPreview(rows);
    } catch {
      const rows = computePeriodEndFxRevaluation(
        dossierFxInvoices,
        opsState.fxRates,
        activeDossierId
      );
      setRevalPreview(rows);
    } finally {
      setIsPreviewingReval(false);
    }
  };

  const handlePostRevaluation = () => {
    if (!canWrite) {
      onNotify('error', tr(lang, 'Permission écriture requise.', 'صلاحية الكتابة مطلوبة.', 'Write permission required.'));
      return;
    }
    const rows =
      revalPreview ||
      computePeriodEndFxRevaluation(dossierFxInvoices, opsState.fxRates, activeDossierId);
    const entry = buildFxRevaluationJournalEntry(rows, revalDate);
    if (!entry) {
      onNotify(
        'info',
        tr(
          lang,
          'Aucun écart de réévaluation latent à comptabiliser.',
          'لا توجد فروقات تقييم كامنة للترحيل.',
          'No unrealized FX revaluation differences to post.'
        )
      );
      return;
    }
    onPostEntries(
      [entry],
      `Réévaluation de clôture devises au ${revalDate} (${rows.length} facture(s))`
    );
    const revalByInv = new Map(rows.map((r) => [r.invoiceId, r.closingRate]));
    onUpdateOpsState((prev) => ({
      ...prev,
      fxInvoices: prev.fxInvoices.map((inv) =>
        revalByInv.has(inv.id)
          ? {
              ...inv,
              lastRevaluedAt: revalDate,
              lastRevaluationRate: revalByInv.get(inv.id),
              updatedAt: new Date().toISOString(),
            }
          : inv
      ),
    }));
    setRevalPreview(null);
    onNotify(
      'success',
      tr(
        lang,
        'Écriture de réévaluation clôture (666 / 766) générée au Livre Journal.',
        'تم إنشاء قيد إعادة التقييم عند الإقفال (666 / 766) في دفتر اليومية.',
        'Period-end FX revaluation entry (666 / 766) posted to Journal Ledger.'
      )
    );
  };

  // --- HANDLERS: DEPRECIATION WIZARD & BARCODE PHYSICAL INVENTORY ---
  const ficheAsset = useMemo(
    () => dossierAssets.find((a) => a.id === ficheAssetId) || null,
    [dossierAssets, ficheAssetId]
  );

  const wizardDepPreview = useMemo(() => {
    if (!showDepWizard) return null;
    if (depWizardMode === 'monthly') {
      const m = buildDepreciationJournalEntriesForPeriod(
        dossierAssets,
        depWizardPeriod,
        company.fiscalYear
      );
      return {
        entries: m.entry ? [m.entry] : [],
        totalAmount: m.totalCharge,
        periodCount: m.entry ? 1 : 0,
        assetCount: m.postedAssetIds.length,
        monthlyPostedIds: m.postedAssetIds,
        annualUpdatedAssets: null as FixedAssetItem[] | null,
      };
    }
    const ann = buildAnnualDepreciationForYear(dossierAssets, depWizardYear);
    return {
      entries: ann.entries,
      totalAmount: ann.totalAnnualAmount,
      periodCount: ann.postedPeriodCount,
      assetCount: dossierAssets.filter(
        (a) => a.status !== 'disposed' && a.status !== 'not_activated' && Boolean(a.serviceStartDate?.trim())
      ).length,
      monthlyPostedIds: [] as string[],
      annualUpdatedAssets: ann.updatedAssets,
    };
  }, [showDepWizard, depWizardMode, depWizardPeriod, depWizardYear, dossierAssets, company.fiscalYear]);

  const handleConfirmDepWizard = () => {
    if (!canWrite) {
      onNotify('error', tr(lang, 'Permission écriture requise.', 'صلاحية الكتابة مطلوبة.', 'Write permission required.'));
      return;
    }
    if (!wizardDepPreview || wizardDepPreview.entries.length === 0) {
      onNotify('info', tr(lang, 'Aucune dotation restante à générer.', 'لا توجد أي مخصصات متبقية للتوليد.', 'No remaining depreciation to generate.'));
      return;
    }
    onPostEntries(
      wizardDepPreview.entries,
      depWizardMode === 'monthly'
        ? `Dotation amortissements ${depWizardPeriod} (${wizardDepPreview.totalAmount.toLocaleString()} DZD)`
        : `Dotations annuelles ${depWizardYear} (${wizardDepPreview.periodCount} mois · ${wizardDepPreview.totalAmount.toLocaleString()} DZD)`
    );

    if (depWizardMode === 'monthly') {
      const idSet = new Set(wizardDepPreview.monthlyPostedIds);
      onUpdateOpsState((prev) => ({
        ...prev,
        assets: prev.assets.map((a) =>
          idSet.has(a.id)
            ? {
                ...a,
                postedPeriods: Array.from(new Set([...(a.postedPeriods || []), depWizardPeriod])),
                updatedAt: new Date().toISOString(),
              }
            : a
        ),
      }));
    } else if (wizardDepPreview.annualUpdatedAssets) {
      const updatedMap = new Map(wizardDepPreview.annualUpdatedAssets.map((a) => [a.id, a]));
      onUpdateOpsState((prev) => ({
        ...prev,
        assets: prev.assets.map((a) => updatedMap.get(a.id) || a),
      }));
    }

    setShowDepWizard(false);
    onNotify(
      'success',
      tr(
        lang,
        `${wizardDepPreview.entries.length} écriture(s) d'amortissement générée(s) (${wizardDepPreview.totalAmount.toLocaleString()} DZD).`,
        `تم توليد ${wizardDepPreview.entries.length} قيد(قيود) اهتلاك (${wizardDepPreview.totalAmount.toLocaleString()} دج).`,
        `${wizardDepPreview.entries.length} depreciation entry(ies) generated (${wizardDepPreview.totalAmount.toLocaleString()} DZD).`
      )
    );
  };

  const openPhysicalInventoryModal = (scope: 'inventory' | 'assets') => {
    setPhysScope(scope);
    setPhysScanCode('');
    if (scope === 'inventory') {
      const init: Record<string, number> = {};
      for (const s of skuSummaries) {
        init[s.sku.id] = s.quantityOnHand;
      }
      setPhysCountMap(init);
    } else {
      const initAssets: Record<string, boolean> = {};
      for (const a of dossierAssets) {
        if (a.physicalVerificationStatus === 'verified') initAssets[a.id] = true;
      }
      setPhysAssetScannedIds(initAssets);
    }
    setShowPhysicalCountModal(true);
  };

  const handleBarcodeScanSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const code = physScanCode.trim().toLowerCase();
    if (!code) return;

    if (physScope === 'inventory') {
      const matched = skuSummaries.find(
        (s) =>
          (s.sku.barcode || '').toLowerCase() === code ||
          s.sku.skuCode.toLowerCase() === code
      );
      if (!matched) {
        onNotify(
          'error',
          tr(lang, `Code-barres "${physScanCode}" introuvable dans les SKUs.`, `الباركود "${physScanCode}" غير موجود في المخزون.`, `Barcode "${physScanCode}" not found in SKUs.`)
        );
        return;
      }
      setPhysCountMap((prev) => ({
        ...prev,
        [matched.sku.id]: round2((prev[matched.sku.id] ?? 0) + 1),
      }));
      setPhysScanCode('');
      onNotify('info', `${matched.sku.skuCode} · ${matched.sku.name} (+1)`);
    } else {
      const matched = dossierAssets.find(
        (a) =>
          (a.barcode || '').toLowerCase() === code ||
          a.assetCode.toLowerCase() === code
      );
      if (!matched) {
        onNotify(
          'error',
          tr(lang, `Code-barres "${physScanCode}" introuvable dans les immobilisations.`, `الباركود "${physScanCode}" غير موجود في الأصول الثابتة.`, `Barcode "${physScanCode}" not found in assets.`)
        );
        return;
      }
      setPhysAssetScannedIds((prev) => ({ ...prev, [matched.id]: true }));
      setPhysScanCode('');
      onNotify('success', `${matched.assetCode} · ${matched.name} ✓`);
    }
  };

  const handleCommitPhysicalCount = () => {
    if (!canWrite) {
      onNotify('error', tr(lang, 'Permission écriture requise.', 'صلاحية الكتابة مطلوبة.', 'Write permission required.'));
      return;
    }

    if (physScope === 'inventory') {
      const countLines: PhysicalCountLine[] = skuSummaries.map((s) => {
        const counted = round2(physCountMap[s.sku.id] ?? s.quantityOnHand);
        const varianceQty = round2(counted - s.quantityOnHand);
        return {
          targetId: s.sku.id,
          code: s.sku.skuCode,
          barcode: s.sku.barcode,
          name: s.sku.name,
          bookQty: s.quantityOnHand,
          countedQty: counted,
          varianceQty,
          unitCostDzd: s.weightedAvgUnitCost || 0,
          varianceDzd: round2(varianceQty * (s.weightedAvgUnitCost || 0)),
        };
      });

      const bundle = buildPhysicalInventoryAdjustmentBundle({
        dossierId: activeDossierId,
        date: physDate,
        reference: physRef.trim() || `INV-${physDate}`,
        lines: countLines,
        skus: dossierSkus,
      });

      if (bundle.entry) {
        onPostEntries(
          [bundle.entry],
          `Régularisation inventaire physique par code-barres (${bundle.session.reference})`
        );
      }

      onUpdateOpsState((prev) => ({
        ...prev,
        movements: [...bundle.movements, ...prev.movements],
        physicalCounts: [bundle.session, ...(prev.physicalCounts || [])],
      }));

      setShowPhysicalCountModal(false);
      onNotify(
        'success',
        tr(
          lang,
          `Inventaire physique validé (${bundle.movements.length} écart(s) régularisé(s)).`,
          `تم اعتماد الجرد الفعلي بالباركود (تسوية ${bundle.movements.length} فارق).`,
          `Physical barcode count saved (${bundle.movements.length} variance adjustment(s)).`
        )
      );
    } else {
      const countLines: PhysicalCountLine[] = dossierAssets
        .filter((a) => a.status !== 'disposed')
        .map((a) => {
          const verified = Boolean(physAssetScannedIds[a.id]);
          return {
            targetId: a.id,
            code: a.assetCode,
            barcode: a.barcode,
            name: a.name,
            bookQty: 1,
            countedQty: verified ? 1 : 0,
            varianceQty: verified ? 0 : -1,
            unitCostDzd: a.acquisitionCost,
            varianceDzd: verified ? 0 : -a.acquisitionCost,
          };
        });

      const session = {
        id: `phys_ast_${Date.now().toString(36)}`,
        dossierId: activeDossierId,
        date: physDate,
        scope: 'assets' as const,
        reference: physRef.trim() || `INV-AST-${physDate}`,
        lines: countLines,
        status: 'posted' as const,
        createdAt: new Date().toISOString(),
      };

      onUpdateOpsState((prev) => ({
        ...prev,
        assets: prev.assets.map((a) =>
          a.dossierId === activeDossierId && a.status !== 'disposed'
            ? {
                ...a,
                lastPhysicalCountDate: physDate,
                physicalVerificationStatus: physAssetScannedIds[a.id] ? 'verified' : 'missing',
                updatedAt: new Date().toISOString(),
              }
            : a
        ),
        physicalCounts: [session, ...(prev.physicalCounts || [])],
      }));

      setShowPhysicalCountModal(false);
      onNotify(
        'success',
        tr(
          lang,
          `Inventaire physique des immobilisations enregistré (${countLines.filter((l) => l.countedQty === 1).length}/${countLines.length} scannées).`,
          `تم تسجيل الجرد الفعلي للأصول الثابتة (${countLines.filter((l) => l.countedQty === 1).length}/${countLines.length} تم مسحها).`,
          `Fixed assets physical inventory saved (${countLines.filter((l) => l.countedQty === 1).length}/${countLines.length} scanned).`
        )
      );
    }
  };

  return (
    <div className="space-y-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            {tr(
              lang,
              'Immobilisations, Stocks (CMP/FIFO) & Multi-Devises',
              'التثبيتات، المخزونات (CMP/FIFO) وتعدد العملات',
              'Fixed Assets, Inventory (CMP/FIFO) & Multi-Currency'
            )}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(
              lang,
              'Registre des immobilisations et dotations mensuelles (681/28x), inventaire permanent avec coût des ventes (600/30) et comptabilité en devises avec écarts 666/766.',
              'سجل التثبيتات والاهتلاكات الشهرية (681/28x)، الجرد الدائم مع تكلفة المبيعات (600/30) ومحاسبة العملات الأجنبية وفروقات الصرف 666/766.',
              'Fixed assets register and monthly depreciation (681/28x), perpetual inventory with COGS (600/30), and multi-currency accounting with FX diffs (666/766).'
            )}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              {
                id: 'assets',
                label: `${tr(lang, 'Immobilisations', 'التثبيتات', 'Fixed Assets')} (${dossierAssets.length})`,
                icon: Building,
              },
              {
                id: 'inventory',
                label: `${tr(lang, 'Stocks & CMV', 'المخزونات والتكلفة', 'Inventory & COGS')} (${dossierSkus.length})`,
                icon: Boxes,
              },
              {
                id: 'fx',
                label: `${tr(lang, 'Devises & Change', 'العملات والصرف', 'FX & Currencies')} (${dossierFxInvoices.length})`,
                icon: Coins,
              },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  subTab === t.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: FIXED ASSETS REGISTER & DEPRECIATION                           */}
      {/* ===================================================================== */}
      {subTab === 'assets' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Valeur Brute Active (Cl. 2)', 'القيمة الإجمالية النشطة (صنف 2)', 'Active Gross Value (Cl. 2)')}
              </p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {assetStats.gross.toLocaleString()} DZD
              </p>
              <p className="text-xs text-slate-500">
                {dossierAssets.filter((a) => a.status === 'active' || a.status === 'fully_depreciated').length}{' '}
                {tr(lang, 'activé(s)', 'مفعّل', 'activated')}
                {dossierAssets.some((a) => a.status === 'not_activated')
                  ? ` · ${dossierAssets.filter((a) => a.status === 'not_activated').length} ${tr(lang, 'non activé(s)', 'غير مفعّل', 'not activated')}`
                  : ''}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Amortissements Comptabilisés (28x)', 'الاهتلاكات المسجلة (28x)', 'Posted Depreciation (28x)')}
              </p>
              <p className="text-xl font-bold font-mono tabular-nums text-amber-700">
                {assetStats.postedAmort.toLocaleString()} DZD
              </p>
              <p className="text-xs text-slate-500">
                {tr(lang, 'Dotations passées en 681', 'مخصصات مرحلة إلى 681', 'Charges posted to 681')}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Valeur Nette Comptable (VNC)', 'القيمة المحاسبية الصافية (VNC)', 'Net Book Value (NBV)')}
              </p>
              <p className="text-xl font-bold font-mono tabular-nums text-indigo-700">
                {assetStats.nbv.toLocaleString()} DZD
              </p>
              <p className="text-xs text-slate-500">
                {tr(lang, 'Actif net immobilisé', 'صافي الأصول الثابتة', 'Net fixed assets')}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, `À doter sur ${depPeriod}`, `للاهتلاك في ${depPeriod}`, `To Depreciate (${depPeriod})`)}
              </p>
              <p className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                {assetStats.periodPendingCharge.toLocaleString()} DZD
              </p>
              <p className="text-xs text-slate-500">
                {assetStats.periodPendingCount}{' '}
                {tr(lang, 'actif(s) éligible(s)', 'أصل(أصول) مؤهلة', 'eligible asset(s)')}
              </p>
            </div>
          </div>

          {/* Action Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <Calendar className="w-4 h-4 text-slate-400" />
              <label className="text-xs font-medium text-slate-600">
                {tr(lang, 'Période de dotation :', 'فترة الاهتلاك:', 'Depreciation period:')}
              </label>
              <input
                type="month"
                value={depPeriod}
                onChange={(e) => setDepPeriod(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono outline-none focus:border-indigo-600"
              />
              <button
                type="button"
                disabled={!canWrite || assetStats.periodPendingCount === 0}
                onClick={handlePostPeriodDepreciation}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
              >
                <Calculator className="w-3.5 h-3.5" />
                {tr(lang, 'Comptabiliser dotation 681/28x', 'ترحيل مخصص الاهتلاك 681/28x', 'Post Depreciation 681/28x')}{' '}
                ({assetStats.periodPendingCharge.toLocaleString()} DZD)
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowDepWizard(true)}
                disabled={dossierAssets.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg disabled:opacity-50"
              >
                <Calculator className="w-3.5 h-3.5" />
                {tr(lang, 'Générateur Amortissements', 'نافذة توليد الاهتلاكات', 'Depreciation Wizard')}
              </button>
              <button
                type="button"
                onClick={() => openPhysicalInventoryModal('assets')}
                disabled={dossierAssets.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg disabled:opacity-50"
              >
                <ScanLine className="w-3.5 h-3.5" />
                {tr(lang, 'Inventaire Code-barres', 'جرد فيزيائي بالباركود', 'Barcode Asset Count')}
              </button>
              <button
                type="button"
                onClick={() => exportFixedAssetsToExcel(dossierAssets, company.name)}
                disabled={dossierAssets.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                Excel
              </button>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => setShowNewAsset((p) => !p)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {tr(lang, 'Nouvelle immobilisation', 'أصل ثابت جديد', 'New Fixed Asset')}
                </button>
              )}
            </div>
          </div>

          {showNewAsset && canWrite && (
            <form
              onSubmit={handleCreateAsset}
              className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
            >
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Code fiche actif & Code-barres', 'رمز الأصل والباركود', 'Asset Code & Barcode')}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={assetCode}
                    onChange={(e) => setAssetCode(e.target.value)}
                    className="w-1/2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                  />
                  <input
                    type="text"
                    value={assetBarcode}
                    onChange={(e) => setAssetBarcode(e.target.value)}
                    placeholder="AST-..."
                    className="w-1/2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                  />
                </div>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Désignation du bien *', 'تعيين الأصل الثابت *', 'Asset Description *')}
                </label>
                <input
                  type="text"
                  required
                  value={assetName}
                  onChange={(e) => setAssetName(e.target.value)}
                  placeholder={tr(
                    lang,
                    'ex: Véhicule utilitaire Renault Kangoo / Serveur Dell',
                    'مثال: سيارة نفعية / خادم إعلام آلي',
                    'e.g. Utility Van / Dell Rack Server'
                  )}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Catégorie SCF', 'الفئة المحاسبية SCF', 'SCF Category')}
                </label>
                <select
                  value={assetCategory}
                  onChange={(e) => {
                    const c = e.target.value as AssetCategoryCode;
                    setAssetCategory(c);
                    setAssetLife(ASSET_CATEGORY_META[c].defaultLifeYears);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                >
                  {(Object.keys(ASSET_CATEGORY_META) as AssetCategoryCode[]).map((c) => (
                    <option key={c} value={c}>
                      {getAssetCategoryLabel(c, lang)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, "Date d'acquisition", 'تاريخ الاقتناء', 'Acquisition Date')}
                </label>
                <input
                  type="date"
                  value={assetAcqDate}
                  onChange={(e) => {
                    setAssetAcqDate(e.target.value);
                    if (assetActivated) setAssetServiceDate(e.target.value);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="flex items-center justify-between text-xs font-medium text-slate-600">
                  <span>{tr(lang, 'Mise en service (Activation)', 'تاريخ التفعيل / الاستغلال', 'Activation / In-Service')}</span>
                  <input
                    type="checkbox"
                    checked={assetActivated}
                    onChange={(e) => setAssetActivated(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600"
                  />
                </label>
                {assetActivated ? (
                  <input
                    type="date"
                    value={assetServiceDate}
                    onChange={(e) => setAssetServiceDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                  />
                ) : (
                  <div className="w-full bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2 text-[11px] font-medium">
                    {tr(lang, 'Non activée (Amort. bloqué)', 'غير مفعّل (لا يبدأ الاهتلاك)', 'Not activated (No depr.)')}
                  </div>
                )}
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Valeur brute HT (DZD)', 'القيمة الإجمالية HT (DZD)', 'Gross Cost Excl. VAT (DZD)')}
                </label>
                <input
                  type="number"
                  min={1}
                  value={assetCost}
                  onChange={(e) => setAssetCost(Number(e.target.value) || 0)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Durée (ans) & Méthode', 'المدة (سنوات) وطريقة الاهتلاك', 'Life (yrs) & Method')}
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={assetLife}
                    disabled={assetCategory === '211'}
                    onChange={(e) => setAssetLife(Number(e.target.value) || 0)}
                    className="w-20 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                  />
                  <select
                    value={assetMethod}
                    onChange={(e) => setAssetMethod(e.target.value as DepreciationMethod)}
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs outline-none focus:border-indigo-600"
                  >
                    <option value="linear">{tr(lang, 'Linéaire', 'خطي (ثابت)', 'Straight-Line')}</option>
                    <option value="degressive">{tr(lang, 'Dégressif (DGI)', 'متناقص (DGI)', 'Declining Balance (DGI)')}</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Valeur résiduelle / TVA immo', 'القيمة المتبقية / TVA التثبيت', 'Residual Value / Asset VAT')}
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
                    value={assetResidual}
                    onChange={(e) => setAssetResidual(Number(e.target.value) || 0)}
                    placeholder={tr(lang, 'Résid.', 'المتبقية', 'Resid.')}
                    className="w-1/2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono outline-none"
                  />
                  <input
                    type="number"
                    min={0}
                    value={acqVat}
                    onChange={(e) => setAcqVat(Number(e.target.value) || 0)}
                    placeholder="TVA 44562"
                    className="w-1/2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono outline-none"
                  />
                </div>
              </div>

              <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={postAcqImmediately}
                    onChange={(e) => setPostAcqImmediately(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                  />
                  {tr(
                    lang,
                    `Générer automatiquement l'écriture d'acquisition au Livre Journal (${assetCategory} / 404)`,
                    `توليد قيد الاقتناء تلقائياً في دفتر اليومية (${assetCategory} / 404)`,
                    `Automatically post acquisition journal entry to Ledger (${assetCategory} / 404)`
                  )}
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewAsset(false)}
                    className="px-3 py-1.5 text-xs text-slate-600"
                  >
                    {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                  >
                    {tr(lang, "Enregistrer l'immobilisation", 'حفظ الأصل الثابت', 'Save Fixed Asset')}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Assets Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {dossierAssets.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Building className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">
                  {tr(lang, 'Aucune immobilisation enregistrée', 'لا توجد أي تثبيتات مسجلة', 'No fixed assets registered')}
                </p>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Ajoutez vos biens (204, 213, 215, 218) pour générer automatiquement les dotations mensuelles 681/28x et calculer les plus/moins-values de cession 652/752.',
                    'أضف ممتلكاتك (204، 213، 215، 218) لتوليد مخصصات الاهتلاك الشهرية 681/28x تلقائياً وحساب فوائض أو نواقص التنازل 652/752.',
                    'Add fixed assets (204, 213, 215, 218) to automate monthly 681/28x depreciation and compute 652/752 disposal gains/losses.'
                  )}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={`w-full text-xs ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-4 py-3">{tr(lang, 'Fiche & Bien', 'البطاقة والأصل', 'Code & Asset')}</th>
                      <th className="px-4 py-3">{tr(lang, 'Méthode & Durée', 'الطريقة والمدة', 'Method & Life')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Brut (DZD)', 'القيمة الإجمالية (DZD)', 'Gross Cost (DZD)')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Amort. Comptabilisé', 'الاهتلاك المسجل', 'Posted Depr.')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'VNC (DZD)', 'القيمة الصافية (VNC)', 'NBV (DZD)')}</th>
                      <th className="px-4 py-3">{tr(lang, 'Statut', 'الحالة', 'Status')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Actions', 'الإجراءات', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dossierAssets.map((asset) => {
                      const sched = computeAssetSchedule(asset);
                      const postedAmort = round2(
                        sched
                          .filter((s) => (asset.postedPeriods || []).includes(s.periodKey))
                          .reduce((acc, s) => acc + s.monthlyCharge, 0)
                      );
                      const nbv = round2(asset.acquisitionCost - postedAmort);
                      return (
                        <React.Fragment key={asset.id}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="px-4 py-3">
                              <div className="font-semibold text-slate-900">
                                <span className="font-mono text-indigo-700 mr-1.5">{asset.assetCode}</span>
                                {asset.name}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {tr(lang, 'Compte', 'حساب', 'Acc.')} {asset.assetAccountCode} ·{' '}
                                {tr(lang, 'Amort', 'اهتلاك', 'Depr.')} {asset.depreciationAccountCode} ·{' '}
                                {tr(lang, 'Acq.', 'اقتناء', 'Acq.')} {asset.acquisitionDate} ·{' '}
                                {asset.status === 'not_activated' || !asset.serviceStartDate
                                  ? tr(lang, 'En attente activation', 'غير مفعّل بعد', 'Awaiting activation')
                                  : `${tr(lang, 'MES', 'الاستغلال', 'Active')} ${asset.serviceStartDate}`}
                                {asset.barcode ? ` · CB: ${asset.barcode}` : ''}
                              </div>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div>
                                {asset.method === 'degressive'
                                  ? tr(lang, 'Dégressif DGI', 'متناقص DGI', 'Declining Balance')
                                  : tr(lang, 'Linéaire', 'خطي', 'Straight-Line')}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {asset.status === 'not_activated'
                                  ? tr(
                                      lang,
                                      'Amort. bloqué jusqu’à activation',
                                      'الاهتلاك متوقف حتى التفعيل',
                                      'Depr. paused until activated'
                                    )
                                  : asset.usefulLifeYears > 0
                                  ? tr(
                                      lang,
                                      `${asset.usefulLifeYears} ans (${asset.postedPeriods.length} mois dotés)`,
                                      `${asset.usefulLifeYears} سنوات (${asset.postedPeriods.length} أشهر مهتلكة)`,
                                      `${asset.usefulLifeYears} yrs (${asset.postedPeriods.length} mos posted)`
                                    )
                                  : tr(lang, 'Non amortissable', 'غير قابل للاهتلاك', 'Non-depreciable')}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                              {asset.acquisitionCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700">
                              {postedAmort.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                              {nbv.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span
                                className={`font-semibold ${
                                  asset.status === 'disposed'
                                    ? 'text-slate-500'
                                    : asset.status === 'not_activated'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {asset.status === 'disposed'
                                  ? `${tr(lang, 'Cédée', 'متنازل عنها', 'Disposed')} (${asset.disposalDate})`
                                  : asset.status === 'not_activated'
                                  ? tr(lang, 'Non activée (Hors service)', 'غير مفعّل (خارج الخدمة)', 'Not Activated (Unused)')
                                  : tr(lang, 'Activée', 'مفعّل', 'Activated')}
                              </span>
                              {asset.physicalVerificationStatus && asset.physicalVerificationStatus !== 'unverified' && (
                                <div className={`text-[10px] font-medium ${asset.physicalVerificationStatus === 'verified' ? 'text-indigo-700' : 'text-rose-700'}`}>
                                  {asset.physicalVerificationStatus === 'verified'
                                    ? tr(lang, 'Inventoriée ✓', 'مجرود ✓', 'Verified ✓')
                                    : tr(lang, 'Manquante !', 'مفقود !', 'Missing !')}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {asset.status === 'not_activated' && canWrite && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActivatingAssetId(asset.id);
                                      setActivationDate(asset.acquisitionDate || `${company.fiscalYear}-01-01`);
                                    }}
                                    className="px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100"
                                  >
                                    {tr(lang, 'Activer / MES', 'تفعيل الاستخدام', 'Activate')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setFicheAssetId(asset.id)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                                >
                                  <FileText className="w-3 h-3" />
                                  {tr(lang, 'Fiche', 'البطاقة', 'Card')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setInspectScheduleAssetId(
                                      inspectScheduleAssetId === asset.id ? null : asset.id
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 rounded hover:bg-indigo-100"
                                >
                                  <Eye className="w-3 h-3" />
                                  {tr(lang, 'Tableau', 'الجدول', 'Schedule')}
                                </button>
                                {asset.status !== 'disposed' && canWrite && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDisposingAssetId(asset.id);
                                      setDisposalProceeds(round2(nbv));
                                    }}
                                    className="px-2 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100"
                                  >
                                    {tr(lang, 'Céder / Sortir', 'تنازل / إخراج', 'Dispose')}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {activatingAssetId === asset.id && (
                            <tr className="bg-emerald-50/70">
                              <td colSpan={7} className="px-4 py-3">
                                <div className="flex flex-wrap items-center gap-3">
                                  <span className="font-semibold text-emerald-900">
                                    {tr(
                                      lang,
                                      `Activer ${asset.assetCode} (Date de mise en service effective) :`,
                                      `تفعيل الأصل ${asset.assetCode} (تاريخ بدء الاستخدام الفعلي):`,
                                      `Activate ${asset.assetCode} (Effective In-Service Date):`
                                    )}
                                  </span>
                                  <input
                                    type="date"
                                    value={activationDate}
                                    onChange={(e) => setActivationDate(e.target.value)}
                                    className="bg-white border border-emerald-200 rounded px-2.5 py-1 text-xs font-mono"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleActivateAsset(asset)}
                                    className="px-3 py-1 text-xs font-semibold text-white bg-emerald-700 rounded hover:bg-emerald-800"
                                  >
                                    {tr(lang, "Confirmer l'activation", 'تأكيد التفعيل وبدء الاهتلاك', 'Confirm Activation')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setActivatingAssetId(null)}
                                    className="px-2 py-1 text-xs text-slate-600"
                                  >
                                    {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )}

                          {disposingAssetId === asset.id && (
                            <tr className="bg-amber-50/60">
                              <td colSpan={7} className="px-4 py-3">
                                <div className="flex flex-wrap items-center gap-3">
                                  <span className="font-semibold text-amber-900">
                                    {tr(lang, 'Cession', 'تنازل عن', 'Disposal')} {asset.assetCode} (
                                    {tr(
                                      lang,
                                      'Amort. théorique à date :',
                                      'الاهتلاك النظري إلى غاية التاريخ:',
                                      'Theoretical depr. to date:'
                                    )}{' '}
                                    {computeAccumulatedDepreciationUpTo(asset, disposalDate).toLocaleString()} DZD)
                                  </span>
                                  <input
                                    type="date"
                                    value={disposalDate}
                                    onChange={(e) => setDisposalDate(e.target.value)}
                                    className="bg-white border border-amber-200 rounded px-2.5 py-1 text-xs font-mono"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    value={disposalProceeds}
                                    onChange={(e) => setDisposalProceeds(Number(e.target.value) || 0)}
                                    placeholder={tr(lang, 'Prix de cession HT', 'سعر التنازل HT', 'Sale Proceeds Excl. VAT')}
                                    className="w-40 bg-white border border-amber-200 rounded px-2.5 py-1 text-xs font-mono"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleDisposeAsset(asset)}
                                    className="px-3 py-1 text-xs font-semibold text-white bg-amber-700 rounded hover:bg-amber-800"
                                  >
                                    {tr(lang, 'Comptabiliser sortie (652/752)', 'ترحيل الخروج (652/752)', 'Post Disposal (652/752)')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDisposingAssetId(null)}
                                    className="px-2 py-1 text-xs text-slate-600"
                                  >
                                    {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )}

                          {inspectScheduleAssetId === asset.id && (
                            <tr className="bg-slate-50/70">
                              <td colSpan={7} className="px-4 py-3">
                                <div className="text-[11px] font-semibold text-slate-700 mb-2">
                                  {tr(
                                    lang,
                                    `Plan d'amortissement mensuel (12 premières échéances affichées sur ${sched.length})`,
                                    `جدول الاهتلاك الشهري (أول 12 قسطاً من أصل ${sched.length})`,
                                    `Monthly Depreciation Schedule (First 12 of ${sched.length} periods)`
                                  )}
                                </div>
                                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                                  {sched.slice(0, 12).map((line) => (
                                    <div
                                      key={line.periodKey}
                                      className={`p-2 rounded border text-[11px] font-mono ${
                                        line.alreadyPosted
                                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                          : 'bg-white border-slate-200 text-slate-700'
                                      }`}
                                    >
                                      <div className="font-bold flex justify-between">
                                        <span>{line.periodKey}</span>
                                        {line.alreadyPosted && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                                      </div>
                                      <div>{tr(lang, 'Dot:', 'قسط:', 'Depr:')} {line.monthlyCharge.toLocaleString()}</div>
                                      <div className="text-slate-400">{tr(lang, 'VNC:', 'صافي:', 'NBV:')} {line.closingNbv.toLocaleString()}</div>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: PERPETUAL INVENTORY & COGS (CMP / FIFO)                        */}
      {/* ===================================================================== */}
      {subTab === 'inventory' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Articles gérés (SKU)', 'المواد المُدارة (SKU)', 'Managed SKUs')}
              </p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {inventoryStats.skuCount}
              </p>
              <p className="text-xs text-slate-500">
                {tr(lang, 'Valorisation CMP & FIFO SCF', 'تقييم CMP و FIFO وفق SCF', 'SCF CMP & FIFO Valuation')}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Valeur Stock Actuel (Cl. 3)', 'قيمة المخزون الحالي (صنف 3)', 'Current Stock Value (Cl. 3)')}
              </p>
              <p className="text-xl font-bold font-mono tabular-nums text-indigo-700">
                {inventoryStats.totalValue.toLocaleString()} DZD
              </p>
              <p className="text-xs text-slate-500">
                {tr(lang, 'Inventaire permanent', 'جرد دائم', 'Perpetual inventory')}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Coût des Ventes / CMV (60x)', 'تكلفة المبيعات / CMV (60x)', 'Cost of Goods Sold (60x)')}
              </p>
              <p className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                {inventoryStats.totalCogs.toLocaleString()} DZD
              </p>
              <p className="text-xs text-slate-500">
                {tr(lang, 'Sorties imputées au résultat', 'مخرجات محمّلة على النتيجة', 'Outbound cost charged to P&L')}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Alertes Seuil Stock Bas', 'تنبيهات تدني المخزون', 'Low Stock Alerts')}
              </p>
              <p className="text-xl font-bold font-mono tabular-nums text-amber-700">
                {inventoryStats.lowStockCount}
              </p>
              <p className="text-xs text-slate-500">
                {tr(lang, 'Articles à réapprovisionner', 'مواد تستدعي إعادة التموين', 'Items to reorder')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500">
              {tr(
                lang,
                'Chaque entrée débite 30/31/32 et chaque sortie calcule automatiquement le coût de revient (CMP ou FIFO) en 600/601/602.',
                'كل إدخال يسجل في مدين 30/31/32 وكل إخراج يحسب تلقائياً تكلفة الخروج (CMP أو FIFO) في 600/601/602.',
                'Each inbound debits 30/31/32 and each outbound automatically computes COGS (CMP or FIFO) in 600/601/602.'
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openPhysicalInventoryModal('inventory')}
                disabled={skuSummaries.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg disabled:opacity-50"
              >
                <ScanLine className="w-3.5 h-3.5" />
                {tr(lang, 'Inventaire Physique Code-barres', 'جرد فيزيائي بالباركود', 'Barcode Physical Count')}
              </button>
              <button
                type="button"
                onClick={() => exportInventoryToExcel(skuSummaries, company.name)}
                disabled={skuSummaries.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {tr(lang, 'Export Stock Excel', 'تصدير المخزون Excel', 'Export Inventory Excel')}
              </button>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => setShowNewSku((p) => !p)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {tr(lang, 'Nouvel article SKU', 'مادة مخزون جديدة (SKU)', 'New SKU')}
                </button>
              )}
            </div>
          </div>

          {showNewSku && canWrite && (
            <form
              onSubmit={handleCreateSku}
              className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 items-end"
            >
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Code SKU & Barres', 'رمز المادة والباركود', 'SKU & Barcode')}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    required
                    value={skuCode}
                    onChange={(e) => setSkuCode(e.target.value)}
                    className="w-1/2 bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                  />
                  <input
                    type="text"
                    value={skuBarcode}
                    onChange={(e) => setSkuBarcode(e.target.value)}
                    placeholder="SKU-..."
                    className="w-1/2 bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                  />
                </div>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Désignation article *', 'تسمية المادة *', 'Item Description *')}
                </label>
                <input
                  type="text"
                  required
                  value={skuName}
                  onChange={(e) => setSkuName(e.target.value)}
                  placeholder={tr(
                    lang,
                    'ex: Boîte Paracétamol 500mg / Ramette Papier A4',
                    'مثال: علبة باراسيتامول / رزمة ورق A4',
                    'e.g. A4 Paper Ream / Spare Parts Kit'
                  )}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Catégorie SCF', 'الفئة المحاسبية SCF', 'SCF Category')}
                </label>
                <select
                  value={skuCategory}
                  onChange={(e) => setSkuCategory(e.target.value as InventoryCategory)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none"
                >
                  {(Object.keys(INVENTORY_CATEGORY_META) as InventoryCategory[]).map((k) => (
                    <option key={k} value={k}>
                      {getInventoryCategoryLabel(k, lang)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Valorisation & Unité', 'التقييم والوحدة', 'Valuation & Unit')}
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={skuMethod}
                    onChange={(e) => setSkuMethod(e.target.value as InventoryValuationMethod)}
                    className="w-2/3 bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-semibold outline-none"
                  >
                    <option value="cmp">CMP</option>
                    <option value="fifo">FIFO</option>
                  </select>
                  <input
                    type="text"
                    value={skuUnit}
                    onChange={(e) => setSkuUnit(e.target.value)}
                    placeholder="u"
                    className="w-1/3 bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs text-center outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
              >
                {tr(lang, 'Créer SKU', 'إنشاء المادة', 'Create SKU')}
              </button>
            </form>
          )}

          {/* Movement Entry Bar + SKUs Table */}
          {dossierSkus.length > 0 && canWrite && (
            <form
              onSubmit={handleRecordMovement}
              className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end"
            >
              <div className="space-y-1 lg:col-span-2">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Article SKU', 'المادة (SKU)', 'SKU Item')}
                </label>
                <select
                  value={movementSkuId || dossierSkus[0]?.id || ''}
                  onChange={(e) => setMovementSkuId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                >
                  {dossierSkus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.skuCode} · {s.name} ({s.valuationMethod.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Type mouvement', 'نوع الحركة', 'Movement Type')}
                </label>
                <select
                  value={mvType}
                  onChange={(e) => setMvType(e.target.value as 'in' | 'out')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold outline-none"
                >
                  <option value="in">{tr(lang, 'Entrée (Réception)', 'إدخال (استلام)', 'Inbound (Receipt)')}</option>
                  <option value="out">{tr(lang, 'Sortie (Vente / CMV)', 'إخراج (بيع / تكلفة)', 'Outbound (Sale / COGS)')}</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Date', 'التاريخ', 'Date')}
                </label>
                <input
                  type="date"
                  value={mvDate}
                  onChange={(e) => setMvDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Quantité', 'الكمية', 'Quantity')}
                </label>
                <input
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={mvQty}
                  onChange={(e) => setMvQty(Number(e.target.value) || 0)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {mvType === 'in'
                    ? tr(lang, 'Coût unitaire (DZD)', 'تكلفة الوحدة (DZD)', 'Unit Cost (DZD)')
                    : tr(lang, 'Coût sortie', 'تكلفة الإخراج', 'Issue Cost')}
                </label>
                {mvType === 'in' ? (
                  <input
                    type="number"
                    min={0.01}
                    step="0.01"
                    value={mvUnitCost}
                    onChange={(e) => setMvUnitCost(Number(e.target.value) || 0)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono outline-none"
                  />
                ) : (
                  <div className="bg-slate-100 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-600">
                    {tr(lang, 'Auto CMP/FIFO', 'تلقائي CMP/FIFO', 'Auto CMP/FIFO')}
                  </div>
                )}
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                {tr(lang, 'Valider & Poster', 'تأكيد وترحيل', 'Confirm & Post')}
              </button>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {skuSummaries.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Boxes className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">
                  {tr(lang, 'Aucun article en inventaire', 'لا توجد مواد في المخزون', 'No inventory items')}
                </p>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Créez des fiches SKU (CMP ou FIFO) pour suivre le stock valorisé et comptabiliser automatiquement le coût des ventes (600/30).',
                    'أنشئ بطاقات المواد (CMP أو FIFO) لمتابعة قيمة المخزون وترحيل تكلفة المبيعات تلقائياً (600/30).',
                    'Create SKU records (CMP or FIFO) to track valued stock and automate COGS accounting (600/30).'
                  )}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={`w-full text-xs ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-4 py-3">{tr(lang, 'SKU & Désignation', 'الرمز والتسمية', 'SKU & Description')}</th>
                      <th className="px-4 py-3">{tr(lang, 'Méthode', 'الطريقة', 'Method')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Stock', 'المخزون', 'On Hand')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Coût Moy. (DZD)', 'التكلفة المتوسطة (DZD)', 'Avg Cost (DZD)')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Valeur Stock', 'قيمة المخزون', 'Stock Value')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'CMV Cumulé', 'تكلفة المبيعات المتراكمة', 'Cumul. COGS')}</th>
                      <th className="px-4 py-3">{tr(lang, 'État', 'الحالة', 'Status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {skuSummaries.map((sum) => (
                      <tr key={sum.sku.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">
                            <span className="font-mono text-indigo-700 mr-1.5">{sum.sku.skuCode}</span>
                            {sum.sku.name}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {getInventoryCategoryLabel(sum.sku.category, lang)}
                            {sum.sku.barcode ? ` · CB: ${sum.sku.barcode}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono font-bold uppercase text-slate-700">
                          {sum.sku.valuationMethod}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                          {sum.quantityOnHand} {sum.sku.unit}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {sum.weightedAvgUnitCost.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-indigo-700">
                          {sum.totalStockValueDzd.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">
                          {sum.totalCogsDzd.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-3">
                          {sum.lowStock ? (
                            <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              {tr(lang, 'Stock bas', 'مخزون منخفض', 'Low stock')}
                            </span>
                          ) : (
                            <span className="text-emerald-700 font-medium">
                              {tr(lang, 'Disponible', 'متوفر', 'In stock')}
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
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: MULTI-CURRENCY ACCOUNTING & FX REVALUATION (666 / 766)         */}
      {/* ===================================================================== */}
      {subTab === 'fx' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Encours Devises Ouverts (DZD)', 'الأرصدة المفتوحة بالعملة الأجنبية (DZD)', 'Open FX Balances (DZD)')}
              </p>
              <p className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {fxStats.openDzd.toLocaleString()} DZD
              </p>
              <p className="text-xs text-slate-500">
                {tr(lang, '411 Export / 401 Import ouverts', '411 تصدير / 401 استيراد مفتوحة', 'Open 411 Export / 401 Import')}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Écarts Réalisés Net (766 - 666)', 'صافي فروقات الصرف المحققة (766 - 666)', 'Net Realized FX (766 - 666)')}
              </p>
              <p
                className={`text-xl font-bold font-mono tabular-nums ${
                  fxStats.realizedNet >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {fxStats.realizedNet >= 0 ? '+' : ''}
                {fxStats.realizedNet.toLocaleString()} DZD
              </p>
              <p className="text-xs text-slate-500">
                {tr(lang, 'Lors des règlements bancaires 512', 'عند التسويات البنكية 512', 'Upon 512 bank settlements')}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Écart Latent au Cours Actuel', 'فارق الصرف الكامن بالسعر الحالي', 'Unrealized FX Diff at Spot')}
              </p>
              <p
                className={`text-xl font-bold font-mono tabular-nums ${
                  fxStats.unrealizedNet >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {fxStats.unrealizedNet >= 0 ? '+' : ''}
                {fxStats.unrealizedNet.toLocaleString()} DZD
              </p>
              <p className="text-xs text-slate-500">
                {tr(lang, 'Impact potentiel clôture 31/12', 'الأثر المحتمل عند إقفال 31/12', 'Potential 31/12 closing impact')}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
              <p className="text-xs font-medium text-slate-500">
                {tr(lang, 'Cours Référence Actifs', 'أسعار الصرف المرجعية النشطة', 'Active Reference Rates')}
              </p>
              <p className="text-sm font-bold font-mono tabular-nums text-indigo-700 pt-1">
                EUR {fxStats.eurRate} · USD {fxStats.usdRate}
              </p>
              <p className="text-xs text-slate-500">
                {tr(lang, 'Devise légale : DZD (SCF Art. 13)', 'العملة القانونية: الدينار الجزائري (SCF المادة 13)', 'Functional currency: DZD (SCF Art. 13)')}
              </p>
            </div>
          </div>

          {/* Exchange Rates Editor + New Invoice Button */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700">
                {tr(lang, 'Cours de clôture / jour :', 'سعر الإقفال / اليوم:', 'Spot / Closing rate:')}
              </span>
              <select
                value={rateEditCurrency}
                onChange={(e) => {
                  const c = e.target.value as Exclude<CurrencyCode, 'DZD'>;
                  setRateEditCurrency(c);
                  setRateEditValue(getLatestFxRate(opsState.fxRates, c));
                }}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold outline-none"
              >
                {(['EUR', 'USD', 'GBP', 'AED', 'CNY', 'TND', 'MAD'] as const).map((c) => (
                  <option key={c} value={c}>
                    {c}/DZD
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.01"
                value={rateEditValue}
                onChange={(e) => setRateEditValue(Number(e.target.value) || 0)}
                className="w-28 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono outline-none focus:border-indigo-600"
              />
              {canWrite && (
                <button
                  type="button"
                  onClick={handleUpdateFxRate}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  {tr(lang, 'Actualiser cours', 'تحديث السعر', 'Update Rate')}
                </button>
              )}
            </div>

            {canWrite && (
              <button
                type="button"
                onClick={() => {
                  setFxBookingRate(getLatestFxRate(opsState.fxRates, fxCurrency));
                  setShowNewFxInvoice((p) => !p);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                {tr(lang, 'Nouvelle facture en devise', 'فاتورة جديدة بالعملة الأجنبية', 'New Foreign Currency Invoice')}
              </button>
            )}
          </div>

          {showNewFxInvoice && canWrite && (
            <form
              onSubmit={handleCreateFxInvoice}
              className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
            >
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, "Type d'opération", 'نوع العملية', 'Operation Type')}
                </label>
                <select
                  value={fxDirection}
                  onChange={(e) => setFxDirection(e.target.value as 'receivable' | 'payable')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold outline-none"
                >
                  <option value="receivable">
                    {tr(lang, 'Client Export (Créance 411 / 700)', 'زبون تصدير (ذمة مدينة 411 / 700)', 'Export Customer (Receivable 411 / 700)')}
                  </option>
                  <option value="payable">
                    {tr(lang, 'Fournisseur Import (Dette 600 / 401)', 'مورد استيراد (دين 600 / 401)', 'Import Supplier (Payable 600 / 401)')}
                  </option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'N° Facture', 'رقم الفاتورة', 'Invoice No.')}
                </label>
                <input
                  type="text"
                  required
                  value={fxInvNum}
                  onChange={(e) => setFxInvNum(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Tiers étranger *', 'الطرف الأجنبي *', 'Foreign Counterparty *')}
                </label>
                <input
                  type="text"
                  required
                  value={fxCounterparty}
                  onChange={(e) => setFxCounterparty(e.target.value)}
                  placeholder="ex: Marseille Logistics SAS / Shenzhen Tech Ltd"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Devise & Montant', 'العملة والمبلغ', 'Currency & Amount')}
                </label>
                <div className="flex gap-2">
                  <select
                    value={fxCurrency}
                    onChange={(e) => {
                      const c = e.target.value as Exclude<CurrencyCode, 'DZD'>;
                      setFxCurrency(c);
                      setFxBookingRate(getLatestFxRate(opsState.fxRates, c));
                    }}
                    className="w-24 bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-mono font-bold outline-none"
                  >
                    {(['EUR', 'USD', 'GBP', 'AED', 'CNY', 'TND', 'MAD'] as const).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0.01}
                    step="0.01"
                    value={fxForeignAmt}
                    onChange={(e) => setFxForeignAmt(Number(e.target.value) || 0)}
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono outline-none"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Cours historique (DZD)', 'سعر الصرف التاريخي (DZD)', 'Booking Rate (DZD)')}
                </label>
                <input
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={fxBookingRate}
                  onChange={(e) => setFxBookingRate(Number(e.target.value) || 0)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Date facture / Échéance', 'تاريخ الفاتورة / الاستحقاق', 'Invoice / Due Date')}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="date"
                    value={fxIssueDate}
                    onChange={(e) => setFxIssueDate(e.target.value)}
                    className="w-1/2 bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-[11px] font-mono outline-none"
                  />
                  <input
                    type="date"
                    value={fxDueDate}
                    onChange={(e) => setFxDueDate(e.target.value)}
                    className="w-1/2 bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-[11px] font-mono outline-none"
                  />
                </div>
              </div>
              <div className="flex items-end justify-between gap-2">
                <div className="text-xs font-mono text-indigo-700 font-bold">
                  = {round2(fxForeignAmt * fxBookingRate).toLocaleString()} DZD
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                >
                  {tr(lang, 'Enregistrer & Poster', 'حفظ وترحيل', 'Save & Post')}
                </button>
              </div>
            </form>
          )}

          {/* FX Invoices Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {dossierFxInvoices.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Coins className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">
                  {tr(lang, 'Aucune facture en devise étrangère', 'لا توجد فواتير بالعملة الأجنبية', 'No foreign currency invoices')}
                </p>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Enregistrez vos factures import/export en EUR, USD ou autres devises : les gains (766) et pertes de change (666) sont calculés automatiquement au règlement et à la clôture.',
                    'سجّل فواتير الاستيراد والتصدير بـ EUR أو USD أو غيرها: تُحسب أرباح الصرف (766) وخسائره (666) تلقائياً عند التسوية والإقفال.',
                    'Record import/export invoices in EUR, USD, or other currencies: FX gains (766) and losses (666) are automatically computed at settlement and closing.'
                  )}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={`w-full text-xs ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-4 py-3">{tr(lang, 'Facture & Tiers', 'الفاتورة والطرف المقابل', 'Invoice & Counterparty')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Montant Devise', 'المبلغ بالعملة', 'Foreign Amt')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Cours Initial', 'سعر الصرف الأولي', 'Initial Rate')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Contre-valeur DZD', 'المقابل بالدينار DZD', 'DZD Equivalent')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Écart Réalisé (666/766)', 'الفارق المحقق (666/766)', 'Realized FX (666/766)')}</th>
                      <th className="px-4 py-3">{tr(lang, 'Statut', 'الحالة', 'Status')}</th>
                      <th className="px-4 py-3 text-right">{tr(lang, 'Actions', 'الإجراءات', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dossierFxInvoices.map((inv) => {
                      const remaining = round2(inv.foreignAmount - inv.paidForeignAmount);
                      const realized = round2(
                        inv.settlements.reduce((s, x) => s + x.fxGainOrLossDzd, 0)
                      );
                      return (
                        <React.Fragment key={inv.id}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="px-4 py-3">
                              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                                {inv.direction === 'receivable' ? (
                                  <ArrowDownRight className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <ArrowUpRight className="w-3.5 h-3.5 text-amber-600" />
                                )}
                                <span className="font-mono text-indigo-700">{inv.invoiceNumber}</span>
                                <span>· {inv.counterpartyName}</span>
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {inv.direction === 'receivable'
                                  ? tr(lang, 'Client 411', 'زبون 411', 'Customer 411')
                                  : tr(lang, 'Fournisseur 401', 'مورد 401', 'Supplier 401')}{' '}
                                · {tr(lang, 'Émise', 'صادرة في', 'Issued')} {inv.issueDate}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              <div className="font-bold text-slate-900">
                                {inv.foreignAmount.toLocaleString()} {inv.currency}
                              </div>
                              {remaining > 0 && remaining < inv.foreignAmount && (
                                <div className="text-[11px] text-amber-700">
                                  {tr(lang, 'Reste :', 'المتبقي:', 'Remaining:')} {remaining.toLocaleString()} {inv.currency}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                              {inv.bookingRate.toFixed(2)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                              {inv.bookedDzdAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                                realized > 0
                                  ? 'text-emerald-700'
                                  : realized < 0
                                  ? 'text-rose-700'
                                  : 'text-slate-400'
                              }`}
                            >
                              {realized === 0
                                ? '—'
                                : `${realized > 0 ? '+' : ''}${realized.toLocaleString(undefined, {
                                    minimumFractionDigits: 2,
                                  })}`}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span
                                className={`font-semibold ${
                                  inv.status === 'settled'
                                    ? 'text-emerald-700'
                                    : inv.status === 'partial'
                                    ? 'text-amber-700'
                                    : 'text-indigo-700'
                                }`}
                              >
                                {inv.status === 'settled'
                                  ? tr(lang, 'Soldée', 'مسوّاة بالكامل', 'Settled')
                                  : inv.status === 'partial'
                                  ? tr(lang, 'Partielle', 'جزئية', 'Partial')
                                  : tr(lang, 'Ouverte', 'مفتوحة', 'Open')}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {inv.status !== 'settled' && canWrite && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSettlingInvoiceId(inv.id);
                                    setSettleForeignAmt(remaining);
                                    setSettleRate(getLatestFxRate(opsState.fxRates, inv.currency));
                                  }}
                                  className="px-3 py-1 text-[11px] font-semibold bg-emerald-600 text-white rounded hover:bg-emerald-700"
                                >
                                  {tr(lang, 'Régler (666/766)', 'تسوية (666/766)', 'Settle (666/766)')}
                                </button>
                              )}
                            </td>
                          </tr>

                          {settlingInvoiceId === inv.id && (
                            <tr className="bg-emerald-50/50">
                              <td colSpan={7} className="px-4 py-3">
                                <div className="flex flex-wrap items-center gap-3">
                                  <span className="font-semibold text-emerald-950">
                                    {tr(lang, 'Règlement', 'تسوية', 'Settlement')} {inv.invoiceNumber} ({inv.currency}) :
                                  </span>
                                  <input
                                    type="date"
                                    value={settleDate}
                                    onChange={(e) => setSettleDate(e.target.value)}
                                    className="bg-white border border-emerald-200 rounded px-2.5 py-1 text-xs font-mono"
                                  />
                                  <input
                                    type="number"
                                    min={0.01}
                                    step="0.01"
                                    value={settleForeignAmt}
                                    onChange={(e) => setSettleForeignAmt(Number(e.target.value) || 0)}
                                    className="w-32 bg-white border border-emerald-200 rounded px-2.5 py-1 text-xs font-mono"
                                  />
                                  <span className="text-xs text-slate-600">
                                    {tr(lang, '@ cours', 'بسعر صرف', '@ rate')}
                                  </span>
                                  <input
                                    type="number"
                                    min={0.01}
                                    step="0.01"
                                    value={settleRate}
                                    onChange={(e) => setSettleRate(Number(e.target.value) || 0)}
                                    className="w-28 bg-white border border-emerald-200 rounded px-2.5 py-1 text-xs font-mono"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleSettleFxInvoice(inv)}
                                    className="px-3 py-1 text-xs font-semibold text-white bg-emerald-700 rounded hover:bg-emerald-800"
                                  >
                                    {tr(lang, 'Comptabiliser règlement 512', 'ترحيل التسوية 512', 'Post Settlement 512')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setSettlingInvoiceId(null)}
                                    className="px-2 py-1 text-xs text-slate-600"
                                  >
                                    {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Period-End Revaluation Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {tr(
                    lang,
                    'Réévaluation de Clôture des Créances & Dettes en Devises (SCF 666 / 766)',
                    'إعادة تقييم الذمم المدينة والدائنة بالعملة الأجنبية عند الإقفال (SCF 666 / 766)',
                    'Period-End FX Receivables & Payables Revaluation (SCF 666 / 766)'
                  )}
                </h3>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Recalcule les écarts latents sur toutes les factures ouvertes au dernier cours de clôture enregistré.',
                    'إعادة حساب الفروقات الكامنة لجميع الفواتير المفتوحة وفق آخر سعر إقفال مسجل.',
                    'Recalculates unrealized FX variances on all open invoices at the latest closing rate.'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={revalDate}
                  onChange={(e) => setRevalDate(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={handlePreviewRevaluation}
                  disabled={isPreviewingReval || dossierFxInvoices.length === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isPreviewingReval ? 'animate-spin' : ''}`} />
                  {tr(lang, 'Simuler réévaluation', 'محاكاة إعادة التقييم', 'Simulate Revaluation')}
                </button>
                {canWrite && (
                  <button
                    type="button"
                    onClick={handlePostRevaluation}
                    disabled={dossierFxInvoices.filter((f) => f.status !== 'settled').length === 0}
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-black rounded-lg disabled:opacity-50"
                  >
                    {tr(lang, 'Comptabiliser clôture 666/766', 'ترحيل قيد الإقفال 666/766', 'Post Closing 666/766')}
                  </button>
                )}
              </div>
            </div>

            {revalPreview && (
              <div className="border-t border-slate-100 pt-3">
                {revalPreview.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {tr(
                      lang,
                      'Aucun écart latent constaté au cours actuel sur les factures ouvertes.',
                      'لا يوجد أي فارق تقييم كامن بالسعر الحالي للفواتير المفتوحة.',
                      'No unrealized FX difference detected at current rates on open invoices.'
                    )}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className={`w-full text-xs ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                      <thead className="bg-slate-50 text-slate-600 font-semibold">
                        <tr>
                          <th className="px-3 py-2">{tr(lang, 'Facture', 'الفاتورة', 'Invoice')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'Solde Devise', 'الرصيد بالعملة', 'Open Foreign')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'Cours Initial', 'السعر الأولي', 'Initial Rate')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'Cours Clôture', 'سعر الإقفال', 'Closing Rate')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'Écart Latent (DZD)', 'الفارق الكامن (DZD)', 'Unrealized FX (DZD)')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {revalPreview.map((r) => (
                          <tr key={r.invoiceId}>
                            <td className="px-3 py-2 font-medium">
                              {r.invoiceNumber} · {r.counterpartyName}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {r.openForeignAmount.toLocaleString()} {r.currency}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">{r.bookingRate}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                              {r.closingRate}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-mono tabular-nums font-bold ${
                                r.unrealizedFxDiffDzd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {r.unrealizedFxDiffDzd >= 0 ? '+' : ''}
                              {r.unrealizedFxDiffDzd.toLocaleString(undefined, {
                                minimumFractionDigits: 2,
                              })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 1: FICHE D'IMMOBILISATION (FIXED ASSET CARD)                    */}
      {/* ===================================================================== */}
      {ficheAsset && (() => {
        const sched = computeAssetSchedule(ficheAsset);
        const postedAmt = round2(
          sched
            .filter((s) => (ficheAsset.postedPeriods || []).includes(s.periodKey))
            .reduce((acc, s) => acc + s.monthlyCharge, 0)
        );
        const nbv = round2(ficheAsset.acquisitionCost - postedAmt);
        return (
          <div
            className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4"
            onClick={() => setFicheAssetId(null)}
          >
            <div
              className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-mono uppercase text-indigo-600">
                    {tr(lang, "Fiche d'Immobilisation SCF", 'بطاقة الأصل الثابت SCF', 'SCF Fixed Asset Card')}
                  </p>
                  <h3 className="text-base font-bold text-slate-900">
                    {ficheAsset.assetCode} · {ficheAsset.name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setFicheAssetId(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <p className="text-slate-500">{tr(lang, 'Code-barres', 'الباركود', 'Barcode')}</p>
                    <p className="font-mono font-bold text-slate-900 flex items-center gap-1 mt-0.5">
                      <Barcode className="w-3.5 h-3.5 text-indigo-600" />
                      {ficheAsset.barcode || buildDefaultBarcode('AST', ficheAsset.assetCode)}
                    </p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <p className="text-slate-500">{tr(lang, 'Comptes SCF', 'حسابات SCF', 'SCF Accounts')}</p>
                    <p className="font-mono font-bold text-slate-900 mt-0.5">
                      {ficheAsset.assetAccountCode} / {ficheAsset.depreciationAccountCode}
                    </p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <p className="text-slate-500">{tr(lang, 'Valeur Brute', 'القيمة الإجمالية', 'Gross Cost')}</p>
                    <p className="font-mono font-bold text-slate-900 mt-0.5">
                      {ficheAsset.acquisitionCost.toLocaleString()} DZD
                    </p>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                    <p className="text-slate-500">{tr(lang, 'VNC Actuelle', 'القيمة الصافية', 'Current NBV')}</p>
                    <p className="font-mono font-bold text-indigo-700 mt-0.5">{nbv.toLocaleString()} DZD</p>
                  </div>
                </div>

                <div className="text-xs text-slate-600 flex flex-wrap gap-4 border-y border-slate-100 py-2.5">
                  <span>{tr(lang, 'Mise en service :', 'تاريخ الاستغلال:', 'In-service:')} <strong>{ficheAsset.status === 'not_activated' || !ficheAsset.serviceStartDate ? tr(lang, 'Non activé (Amort. bloqué)', 'غير مفعّل', 'Not activated') : ficheAsset.serviceStartDate}</strong></span>
                  <span>{tr(lang, 'Méthode :', 'الطريقة:', 'Method:')} <strong>{ficheAsset.method}</strong></span>
                  <span>{tr(lang, 'Durée :', 'المدة:', 'Life:')} <strong>{ficheAsset.usefulLifeYears} {tr(lang, 'ans', 'سنوات', 'yrs')}</strong></span>
                  <span>{tr(lang, 'Amort. cumulé :', 'الاهتلاك المتراكم:', 'Posted depr.:')} <strong>{postedAmt.toLocaleString()} DZD</strong></span>
                  {ficheAsset.lastPhysicalCountDate && (
                    <span>{tr(lang, 'Dernier inventaire :', 'آخر جرد:', 'Last count:')} <strong>{ficheAsset.lastPhysicalCountDate}</strong></span>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-slate-800 mb-2">
                    {ficheAsset.status === 'not_activated'
                      ? tr(lang, 'Plan d’amortissement suspendu : actif non encore mis en service.', 'جدول الاهتلاك متوقف: الأصل غير مفعّل للاستخدام بعد.', 'Depreciation schedule paused: asset is not activated yet.')
                      : `${tr(lang, 'Plan d’amortissement prévisionnel', 'جدول الاهتلاك المتوقع', 'Depreciation Schedule')} (${sched.length} ${tr(lang, 'mois', 'شهر', 'mos')})`}
                  </h4>
                  <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-lg">
                    <table className={`w-full text-xs ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                      <thead className="bg-slate-50 text-slate-600 font-semibold sticky top-0 border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-2">{tr(lang, 'Période', 'الفترة', 'Period')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'Dotation', 'القسط', 'Charge')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'Cumul', 'المتراكم', 'Accum.')}</th>
                          <th className="px-3 py-2 text-right">{tr(lang, 'VNC Clôture', 'القيمة الصافية', 'Closing NBV')}</th>
                          <th className="px-3 py-2">{tr(lang, 'État', 'الحالة', 'Status')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono">
                        {sched.map((row) => (
                          <tr key={row.periodKey}>
                            <td className="px-3 py-1.5">{row.periodKey}</td>
                            <td className="px-3 py-1.5 text-right">{row.monthlyCharge.toLocaleString()}</td>
                            <td className="px-3 py-1.5 text-right">{row.accumulatedAfter.toLocaleString()}</td>
                            <td className="px-3 py-1.5 text-right font-semibold">{row.closingNbv.toLocaleString()}</td>
                            <td className="px-3 py-1.5">
                              {row.alreadyPosted ? (
                                <span className="text-emerald-700 font-sans font-semibold">
                                  {tr(lang, 'Comptabilisée', 'مرحّلة', 'Posted')}
                                </span>
                              ) : (
                                <span className="text-slate-400 font-sans">
                                  {tr(lang, 'À doter', 'مجدولة', 'Pending')}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ===================================================================== */}
      {/* MODAL 2: DEPRECIATION GENERATOR WIZARD (MONTHLY / ANNUAL BATCH)       */}
      {/* ===================================================================== */}
      {showDepWizard && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4"
          onClick={() => setShowDepWizard(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl w-full max-w-xl overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {tr(lang, 'Assistant de Génération des Dotations aux Amortissements', 'نافذة توليد قيود الاهتلاكات (شهري / سنوي)', 'Depreciation Entries Generator Wizard')}
                </h3>
                <p className="text-xs text-slate-500">
                  {tr(lang, 'Génère les écritures 681 / 28x sans doublon sur les périodes déjà dotées.', 'يولّد قيود الاهتلاك 681 / 28x تلقائياً دون تكرار الفترات المرحلة مسبقاً.', 'Generates 681 / 28x entries automatically without duplicating posted periods.')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDepWizard(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDepWizardMode('annual')}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold border ${
                    depWizardMode === 'annual'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  {tr(lang, 'Lot Annuel (12 mois)', 'دفعة سنوية (12 شهراً)', 'Annual Batch (12 Months)')}
                </button>
                <button
                  type="button"
                  onClick={() => setDepWizardMode('monthly')}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold border ${
                    depWizardMode === 'monthly'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  {tr(lang, 'Période Mensuelle', 'فترة شهرية واحدة', 'Single Month')}
                </button>
              </div>

              {depWizardMode === 'annual' ? (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {tr(lang, 'Exercice fiscal à doter', 'السنة المالية للاهتلاك', 'Target Fiscal Year')}
                  </label>
                  <input
                    type="text"
                    value={depWizardYear}
                    onChange={(e) => setDepWizardYear(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {tr(lang, 'Mois à doter (AAAA-MM)', 'الشهر المستهدف (YYYY-MM)', 'Target Month (YYYY-MM)')}
                  </label>
                  <input
                    type="month"
                    value={depWizardPeriod}
                    onChange={(e) => setDepWizardPeriod(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                  />
                </div>
              )}

              {wizardDepPreview && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-600">{tr(lang, 'Écritures à générer :', 'القيود المولّدة:', 'Entries to generate:')}</span>
                    <span className="font-mono font-bold text-slate-900">{wizardDepPreview.entries.length}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">{tr(lang, 'Montant total dotations (681) :', 'إجمالي مخصص الاهتلاك (681):', 'Total depreciation (681):')}</span>
                    <span className="font-mono font-bold text-emerald-700">{wizardDepPreview.totalAmount.toLocaleString()} DZD</span>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowDepWizard(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600"
                >
                  {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                </button>
                <button
                  type="button"
                  disabled={!canWrite || !wizardDepPreview || wizardDepPreview.entries.length === 0}
                  onClick={handleConfirmDepWizard}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
                >
                  {tr(lang, 'Générer & Comptabiliser (681/28x)', 'توليد وترحيل القيود (681/28x)', 'Generate & Post (681/28x)')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 3: PHYSICAL INVENTORY COUNT WITH BARCODE SCANNER                */}
      {/* ===================================================================== */}
      {showPhysicalCountModal && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4"
          onClick={() => setShowPhysicalCountModal(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <ScanLine className="w-4 h-4 text-indigo-600" />
                  {physScope === 'inventory'
                    ? tr(lang, 'Inventaire Physique des Stocks par Code-Barres', 'الجرد الفعلي للمخزونات بالباركود', 'Barcode Physical Inventory Count')
                    : tr(lang, 'Pointage Physique des Immobilisations par Code-Barres', 'الجرد الفعلي للأصول الثابتة بالباركود', 'Barcode Fixed Assets Verification')}
                </h3>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Scannez un code-barres (douchette ou saisie + Entrée) pour incrémenter le comptage réel ou pointer un actif.',
                    'امسح الباركود أو أدخله واضغط Enter لتحديث الكمية الفعلية أو تأكيد وجود الأصل الثابت.',
                    'Scan or enter a barcode + Enter to increment counted stock or mark a fixed asset verified.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPhysicalCountModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <form onSubmit={handleBarcodeScanSubmit} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {tr(lang, 'Scanner Code-Barres / Code Article', 'مسح الباركود / الرمز', 'Scan Barcode / Code')}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={physScanCode}
                      onChange={(e) => setPhysScanCode(e.target.value)}
                      placeholder={physScope === 'inventory' ? 'SKU-ART001 / ART-001' : 'AST-IMM001 / IMM-001'}
                      className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg whitespace-nowrap"
                    >
                      {tr(lang, 'Scanner', 'مسح', 'Scan')}
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {tr(lang, 'Référence Inventaire', 'مرجع الجرد', 'Count Reference')}
                  </label>
                  <input
                    type="text"
                    value={physRef}
                    onChange={(e) => setPhysRef(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {tr(lang, 'Date inventaire', 'تاريخ الجرد', 'Count Date')}
                  </label>
                  <input
                    type="date"
                    value={physDate}
                    onChange={(e) => setPhysDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                  />
                </div>
              </form>

              {physScope === 'inventory' ? (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className={`w-full text-xs ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2">{tr(lang, 'SKU & Code-barres', 'المادة والباركود', 'SKU & Barcode')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Stock Théorique', 'المخزون الدفتري', 'Book Qty')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Qté Comptée', 'الكمية الفعلية', 'Counted Qty')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Écart Qté', 'فارق الكمية', 'Variance Qty')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Écart Valeur (DZD)', 'فارق القيمة (DZD)', 'Variance (DZD)')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {skuSummaries.map((s) => {
                        const counted = physCountMap[s.sku.id] ?? s.quantityOnHand;
                        const diff = round2(counted - s.quantityOnHand);
                        const diffDzd = round2(diff * s.weightedAvgUnitCost);
                        return (
                          <tr key={s.sku.id}>
                            <td className="px-3 py-2">
                              <div className="font-semibold text-slate-900">{s.sku.skuCode} · {s.sku.name}</div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {s.sku.barcode || buildDefaultBarcode('SKU', s.sku.skuCode)}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{s.quantityOnHand}</td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={counted}
                                onChange={(e) =>
                                  setPhysCountMap((prev) => ({
                                    ...prev,
                                    [s.sku.id]: Number(e.target.value) || 0,
                                  }))
                                }
                                className="w-24 text-right bg-slate-50 border border-slate-200 rounded px-2 py-1 text-xs font-mono"
                              />
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-mono font-bold ${
                                diff > 0 ? 'text-emerald-700' : diff < 0 ? 'text-rose-700' : 'text-slate-400'
                              }`}
                            >
                              {diff > 0 ? '+' : ''}{diff}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-mono font-bold ${
                                diffDzd > 0 ? 'text-emerald-700' : diffDzd < 0 ? 'text-rose-700' : 'text-slate-400'
                              }`}
                            >
                              {diffDzd > 0 ? '+' : ''}{diffDzd.toLocaleString()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className={`w-full text-xs ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2">{tr(lang, 'Actif & Code-barres', 'الأصل والباركود', 'Asset & Barcode')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Valeur Brute', 'القيمة الإجمالية', 'Gross Cost')}</th>
                        <th className="px-3 py-2 text-center">{tr(lang, 'Présence physique', 'التحقق الفعلي', 'Physically Verified')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dossierAssets
                        .filter((a) => a.status !== 'disposed')
                        .map((a) => {
                          const isVerified = Boolean(physAssetScannedIds[a.id]);
                          return (
                            <tr key={a.id}>
                              <td className="px-3 py-2">
                                <div className="font-semibold text-slate-900">{a.assetCode} · {a.name}</div>
                                <div className="text-[11px] font-mono text-slate-500">
                                  {a.barcode || buildDefaultBarcode('AST', a.assetCode)}
                                </div>
                              </td>
                              <td className="px-3 py-2 text-right font-mono">{a.acquisitionCost.toLocaleString()} DZD</td>
                              <td className="px-3 py-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={isVerified}
                                  onChange={(e) =>
                                    setPhysAssetScannedIds((prev) => ({
                                      ...prev,
                                      [a.id]: e.target.checked,
                                    }))
                                  }
                                  className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                                />
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 flex justify-end gap-2 bg-slate-50">
              <button
                type="button"
                onClick={() => setShowPhysicalCountModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600"
              >
                {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={!canWrite}
                onClick={handleCommitPhysicalCount}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
              >
                {physScope === 'inventory'
                  ? tr(lang, 'Comptabiliser écarts d’inventaire (30/600)', 'اعتماد الجرد وترحيل الفروقات (30/600)', 'Post Inventory Variances (30/600)')
                  : tr(lang, 'Valider le pointage des immobilisations', 'اعتماد الجرد الفعلي للأصول', 'Save Asset Verification')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
