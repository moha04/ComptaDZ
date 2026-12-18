import * as XLSX from 'xlsx';
import {
  AccountSCF,
  CompanyInfo,
  Contact,
  EntryStatus,
  FiscalYearRecord,
  JournalEntry,
  JournalLine,
  Language,
  LiasseData,
} from '../types';
import {
  computeAccountBalanceSummaries,
  computeAuxiliarySummaries,
} from './accountingBooks';
import { round2 } from './assetsInventoryFxEngine';

// ============================================================================
// 1. ANALYTICAL TRIAL BALANCE (CLASSES 6 & 7 BY NATURE & JOURNAL CENTER)
// ============================================================================

interface AnalyticalBalanceRow {
  code: string;
  label: string;
  nature: 'charge' | 'produit';
  totalDebit: number;
  totalCredit: number;
  netAmount: number;
  percentOfRevenue: number;
}

interface AnalyticalBalanceReport {
  rows: AnalyticalBalanceRow[];
  totalCharges: number;
  totalProduits: number;
  chiffreAffaires: number;
  valeurAjoutee: number;
  ebe: number;
  resultatNet: number;
}

export function computeAnalyticalBalance(
  entries: JournalEntry[],
  accounts: AccountSCF[],
  lang: Language = 'fr'
): AnalyticalBalanceReport {
  const full = computeAccountBalanceSummaries(entries, accounts, lang);
  const pnlRows = full.rows.filter(
    (r) => r.movementCount > 0 && (r.code.startsWith('6') || r.code.startsWith('7'))
  );

  const sumPrefix = (prefixes: string[], side: 'charge' | 'produit') => {
    let t = 0;
    for (const r of pnlRows) {
      if (!prefixes.some((p) => r.code.startsWith(p))) continue;
      t += side === 'charge' ? r.mvmDebit - r.mvmCredit : r.mvmCredit - r.mvmDebit;
    }
    return round2(t);
  };

  const ca = Math.max(0, sumPrefix(['70'], 'produit'));
  const prod = round2(ca + sumPrefix(['72', '73', '74'], 'produit'));
  const conso = sumPrefix(['60', '61', '62'], 'charge');
  const valeurAjoutee = round2(prod - conso);
  const ebe = round2(valeurAjoutee - sumPrefix(['63', '64'], 'charge'));

  const totalCharges = round2(
    pnlRows.filter((r) => r.code.startsWith('6')).reduce((s, r) => s + r.mvmDebit - r.mvmCredit, 0)
  );
  const totalProduits = round2(
    pnlRows.filter((r) => r.code.startsWith('7')).reduce((s, r) => s + r.mvmCredit - r.mvmDebit, 0)
  );
  const resultatNet = round2(totalProduits - totalCharges);

  const rows: AnalyticalBalanceRow[] = pnlRows.map((r) => {
    const nature = r.code.startsWith('6') ? 'charge' : 'produit';
    const netAmount = nature === 'charge' ? round2(r.mvmDebit - r.mvmCredit) : round2(r.mvmCredit - r.mvmDebit);
    return {
      code: r.code,
      label: r.label,
      nature,
      totalDebit: r.mvmDebit,
      totalCredit: r.mvmCredit,
      netAmount,
      percentOfRevenue: ca > 0 ? round2((netAmount / ca) * 100) : 0,
    };
  });

  return {
    rows,
    totalCharges,
    totalProduits,
    chiffreAffaires: ca,
    valeurAjoutee,
    ebe,
    resultatNet,
  };
}

// ============================================================================
// 2. INDIRECT CASH FLOW STATEMENT (TFT MÉTHODE INDIRECTE - SCF ALGÉRIE)
// ============================================================================

interface CashFlowIndirectLine {
  ref: string;
  section: 'operating' | 'investing' | 'financing' | 'summary';
  labelFr: string;
  labelAr: string;
  labelEn: string;
  amount: number;
  isSubtotal?: boolean;
}

interface CashFlowIndirectReport {
  lines: CashFlowIndirectLine[];
  operatingCashFlow: number;
  investingCashFlow: number;
  financingCashFlow: number;
  netCashChange: number;
  openingCash: number;
  closingCash: number;
  reconciled: boolean;
}

export function computeIndirectCashFlow(
  entries: JournalEntry[],
  fiscalYear: string,
  liasseData?: LiasseData | null
): CashFlowIndirectReport {
  const yearEntries = entries.filter((e) => !e.date || e.date.startsWith(fiscalYear));
  const openingEntries = entries.filter(
    (e) =>
      e.isOpeningBalance === true ||
      e.journalCode === 'O1' ||
      (e.date && e.date < `${fiscalYear}-01-01`)
  );

  const netSum = (subset: JournalEntry[], prefixes: string[], mode: 'debit' | 'credit') => {
    let total = 0;
    for (const e of subset) {
      for (const l of e.lines || []) {
        const code = (l.accountCode || '').trim();
        if (!prefixes.some((p) => code.startsWith(p))) continue;
        total += mode === 'debit' ? (Number(l.debit) || 0) - (Number(l.credit) || 0) : (Number(l.credit) || 0) - (Number(l.debit) || 0);
      }
    }
    return round2(total);
  };

  // Net Profit (Resultat net)
  const totalRev = netSum(yearEntries, ['7'], 'credit');
  const totalExp = netSum(yearEntries, ['6'], 'debit');
  const netProfit = liasseData?.summary?.resultatNet ?? round2(totalRev - totalExp);

  // Non-cash adjustments: Depreciation & Provisions (68x - 78x)
  const depAndProv = netSum(yearEntries, ['68'], 'debit');
  const reversals = netSum(yearEntries, ['78'], 'credit');
  const nonCashAdjust = round2(depAndProv - reversals);

  // Disposal gains/losses adjustment: + 652 (loss added back), - 752 (gain subtracted)
  const disposalAdj = round2(
    netSum(yearEntries, ['652'], 'debit') - netSum(yearEntries, ['752'], 'credit')
  );

  // Working capital variations over current fiscal year (movements within fiscalYear excluding opening)
  const periodNonOpening = yearEntries.filter((e) => !e.isOpeningBalance && e.journalCode !== 'O1');
  const deltaStocks = netSum(periodNonOpening, ['30', '31', '32', '33', '34', '35'], 'debit');
  const deltaReceivables = netSum(periodNonOpening, ['41', '409', '425', '4456', '46'], 'debit');
  const deltaPayables = netSum(periodNonOpening, ['401', '421', '43', '442', '444', '4457', '447'], 'credit');

  const workingCapitalChange = round2(-deltaStocks - deltaReceivables + deltaPayables);
  const operatingCashFlow = round2(netProfit + nonCashAdjust + disposalAdj + workingCapitalChange);

  // Investing activities: acquisitions of Class 2 (20x, 21x, 23x, 26x, 27x) & disposal proceeds
  const capexOutflow = Math.max(0, netSum(periodNonOpening, ['20', '21', '22', '23', '26', '27'], 'debit'));
  const disposalProceeds = Math.max(0, netSum(periodNonOpening, ['752'], 'credit'));
  const investingCashFlow = round2(-capexOutflow + disposalProceeds);

  // Financing activities: Capital increase (10x), Loans (16x), Dividends/Distribution
  const capitalInflow = netSum(periodNonOpening, ['101', '103', '108'], 'credit');
  const loansDelta = netSum(periodNonOpening, ['16'], 'credit');
  const dividendsPaid = Math.max(0, netSum(periodNonOpening, ['457'], 'debit'));
  const financingCashFlow = round2(capitalInflow + loansDelta - dividendsPaid);

  const openingCash = netSum(openingEntries, ['50', '51', '52', '53', '54', '58'], 'debit');
  const closingCashActual = netSum(entries, ['50', '51', '52', '53', '54', '58'], 'debit');
  const netCashChange = round2(operatingCashFlow + investingCashFlow + financingCashFlow);
  const reconciled = Math.abs(openingCash + netCashChange - closingCashActual) < 1;

  const lines: CashFlowIndirectLine[] = [
    {
      ref: 'I.1',
      section: 'operating',
      labelFr: 'Résultat net de l’exercice',
      labelAr: 'النتيجة الصافية للسنة المالية',
      labelEn: 'Net Profit / (Loss) for the Period',
      amount: netProfit,
    },
    {
      ref: 'I.2',
      section: 'operating',
      labelFr: 'Dotations aux amortissements & provisions (68x - 78x)',
      labelAr: 'إلغاء مخصصات الاهتلاكات والمؤونات (68x - 78x)',
      labelEn: 'Depreciation & Provisions Add-Back (68x - 78x)',
      amount: nonCashAdjust,
    },
    {
      ref: 'I.3',
      section: 'operating',
      labelFr: 'Ajustement plus/moins-values de cession (652 - 752)',
      labelAr: 'تسوية فوائض/نواقص التنازل عن الأصول (652 - 752)',
      labelEn: 'Loss / (Gain) on Asset Disposals (652 - 752)',
      amount: disposalAdj,
    },
    {
      ref: 'I.4',
      section: 'operating',
      labelFr: 'Variation des stocks (Classe 3)',
      labelAr: 'التغير في المخزونات (الصنف 3)',
      labelEn: 'Change in Inventories (Class 3)',
      amount: round2(-deltaStocks),
    },
    {
      ref: 'I.5',
      section: 'operating',
      labelFr: 'Variation des créances clients & autres créances (41x)',
      labelAr: 'التغير في حسابات الزبائن والحقوق المدينـة (41x)',
      labelEn: 'Change in Trade & Other Receivables (41x)',
      amount: round2(-deltaReceivables),
    },
    {
      ref: 'I.6',
      section: 'operating',
      labelFr: 'Variation des dettes fournisseurs, sociales & fiscales (40x/43x/44x)',
      labelAr: 'التغير في ديون الموردين والضرائب والضمان الاجتماعي',
      labelEn: 'Change in Payables, Payroll & Tax Liabilities',
      amount: deltaPayables,
    },
    {
      ref: 'A',
      section: 'operating',
      labelFr: 'Flux net de trésorerie généré par l’activité opérationnelle (A)',
      labelAr: 'صافي التدفقات النقدية المتأتية من الأنشطة التشغيلية (أ)',
      labelEn: 'Net Cash Flow from Operating Activities (A)',
      amount: operatingCashFlow,
      isSubtotal: true,
    },
    {
      ref: 'II.1',
      section: 'investing',
      labelFr: 'Décaissements sur acquisitions d’immobilisations (Classe 2)',
      labelAr: 'المدفوعات لاقتناء التثبيتات (الصنف 2)',
      labelEn: 'Acquisitions of Fixed & Financial Assets (Class 2)',
      amount: round2(-capexOutflow),
    },
    {
      ref: 'II.2',
      section: 'investing',
      labelFr: 'Encaissements sur cessions d’immobilisations',
      labelAr: 'المتحصلات من التنازل عن التثبيتات',
      labelEn: 'Proceeds from Asset Disposals',
      amount: disposalProceeds,
    },
    {
      ref: 'B',
      section: 'investing',
      labelFr: 'Flux net de trésorerie lié aux opérations d’investissement (B)',
      labelAr: 'صافي التدفقات النقدية المتأتية من الأنشطة الاستثمارية (ب)',
      labelEn: 'Net Cash Flow from Investing Activities (B)',
      amount: investingCashFlow,
      isSubtotal: true,
    },
    {
      ref: 'III.1',
      section: 'financing',
      labelFr: 'Apports en capital & comptes courants associés (10x)',
      labelAr: 'الزيادات في رأس المال والحسابات الجارية للشركاء',
      labelEn: 'Capital Contributions (10x)',
      amount: capitalInflow,
    },
    {
      ref: 'III.2',
      section: 'financing',
      labelFr: 'Variation nette des emprunts & dettes financières (16x)',
      labelAr: 'صافي التغير في القروض والديون المالية (16x)',
      labelEn: 'Net Proceeds / Repayments of Borrowings (16x)',
      amount: loansDelta,
    },
    {
      ref: 'III.3',
      section: 'financing',
      labelFr: 'Dividendes et distributions versés (457)',
      labelAr: 'الأرباح الموزعة المدفوعة (457)',
      labelEn: 'Dividends Paid (457)',
      amount: round2(-dividendsPaid),
    },
    {
      ref: 'C',
      section: 'financing',
      labelFr: 'Flux net de trésorerie lié aux opérations de financement (C)',
      labelAr: 'صافي التدفقات النقدية المتأتية من الأنشطة التمويلية (ج)',
      labelEn: 'Net Cash Flow from Financing Activities (C)',
      amount: financingCashFlow,
      isSubtotal: true,
    },
    {
      ref: 'D',
      section: 'summary',
      labelFr: 'Variation nette de trésorerie de l’exercice (A + B + C)',
      labelAr: 'صافي التغير في الخزينة للسنة المالية (أ + ب + ج)',
      labelEn: 'Net Change in Cash & Equivalents (A + B + C)',
      amount: netCashChange,
      isSubtotal: true,
    },
    {
      ref: 'E',
      section: 'summary',
      labelFr: 'Trésorerie et équivalents à l’ouverture (Cl. 5)',
      labelAr: 'الخزينة وما يعادلها في بداية السنة',
      labelEn: 'Opening Cash & Cash Equivalents (Class 5)',
      amount: openingCash,
    },
    {
      ref: 'F',
      section: 'summary',
      labelFr: 'Trésorerie et équivalents à la clôture (Cl. 5)',
      labelAr: 'الخزينة وما يعادلها عند الإقفال',
      labelEn: 'Closing Cash & Cash Equivalents (Class 5)',
      amount: closingCashActual,
      isSubtotal: true,
    },
  ];

  return {
    lines,
    operatingCashFlow,
    investingCashFlow,
    financingCashFlow,
    netCashChange,
    openingCash,
    closingCash: closingCashActual,
    reconciled,
  };
}

// ============================================================================
// 3. BOAL LEGAL PUBLICATION EXCEL EXPORT (CNRC / BOAL)
// ============================================================================

export function exportBoalPublicationExcel(params: {
  company: CompanyInfo;
  entries: JournalEntry[];
  liasseData: LiasseData | null;
  cashFlowIndirect: CashFlowIndirectReport;
}): void {
  const { company, liasseData, cashFlowIndirect } = params;
  const wb = XLSX.utils.book_new();

  // Sheet 1: Identification Légale BOAL
  const idSheet = XLSX.utils.json_to_sheet([
    { RUBRIQUE: 'Dénomination Sociale', VALEUR: company.name },
    { RUBRIQUE: 'Registre de Commerce (RC)', VALEUR: company.rc },
    { RUBRIQUE: 'NIF', VALEUR: company.nif },
    { RUBRIQUE: 'NIS', VALEUR: company.nis },
    { RUBRIQUE: "Article d'Imposition (AI)", VALEUR: company.ai },
    { RUBRIQUE: 'Siège Social', VALEUR: company.address },
    { RUBRIQUE: 'Exercice Clos le', VALEUR: `31/12/${company.fiscalYear}` },
    { RUBRIQUE: 'Unité Monétaire', VALEUR: 'DZD (Dinars Algériens)' },
    { RUBRIQUE: 'Total Actif = Passif', VALEUR: liasseData?.summary?.totalActif || 0 },
    { RUBRIQUE: "Chiffre d'Affaires", VALEUR: liasseData?.summary?.chiffreAffaires || 0 },
    { RUBRIQUE: 'Résultat Net Exercice', VALEUR: liasseData?.summary?.resultatNet || 0 },
  ]);
  XLSX.utils.book_append_sheet(wb, idSheet, 'BOAL_Identification');

  // Sheet 2: Bilan Actif BOAL
  const actifRows = (liasseData?.tables?.bilanActif || []).map((r) => ({
    REF: r.ref,
    'ACTIF (SCF ALGÉRIE)': r.label,
    'CODE COMPTE': r.code || '',
    'NET N (DZD)': Number(r.amount || 0),
    'NET N-1 (DZD)': Number(r.previousAmount || 0),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(actifRows), 'BOAL_Bilan_Actif');

  // Sheet 3: Bilan Passif BOAL
  const passifRows = (liasseData?.tables?.bilanPassif || []).map((r) => ({
    REF: r.ref,
    'PASSIF (SCF ALGÉRIE)': r.label,
    'CODE COMPTE': r.code || '',
    'N (DZD)': Number(r.amount || 0),
    'N-1 (DZD)': Number(r.previousAmount || 0),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(passifRows), 'BOAL_Bilan_Passif');

  // Sheet 4: TCR BOAL
  const tcrRows = (liasseData?.tables?.tcr || []).map((r) => ({
    REF: r.ref,
    'COMPTE DE RÉSULTATS (TCR)': r.label,
    'CODE COMPTE': r.code || '',
    'EXERCICE N (DZD)': Number(r.amount || 0),
    'EXERCICE N-1 (DZD)': Number(r.previousAmount || 0),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tcrRows), 'BOAL_TCR');

  // Sheet 5: Flux de Trésorerie (Méthode Indirecte)
  const tftRows = cashFlowIndirect.lines.map((l) => ({
    REF: l.ref,
    'FLUX DE TRÉSORERIE (MÉTHODE INDIRECTE)': l.labelFr,
    'MONTANT N (DZD)': l.amount,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tftRows), 'BOAL_TFT_Indirect');

  const safeName = (company.name || 'Societe').replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `BOAL_Publication_Legale_${company.fiscalYear}_${safeName}.xlsx`);
}

// ============================================================================
// 4. FISCAL YEAR LIFECYCLE: OPEN NEW YEAR EARLY + YEAR-END P&L CLOSING
// ============================================================================

export function buildProfitAndLossClosingEntry(
  entries: JournalEntry[],
  fiscalYear: string,
  lang: Language = 'fr'
): { entry: JournalEntry | null; netResult: number } {
  const yearEntries = entries.filter(
    (e) =>
      (!e.date || e.date.startsWith(fiscalYear)) &&
      !e.lineReference?.startsWith(`CLOT-${fiscalYear}`)
  );

  const accTotals = new Map<string, { name: string; netDebit: number }>();
  for (const e of yearEntries) {
    for (const l of e.lines || []) {
      const code = (l.accountCode || '').trim();
      if (!code.startsWith('6') && !code.startsWith('7')) continue;
      const cur = accTotals.get(code) || { name: l.accountName, netDebit: 0 };
      cur.netDebit = round2(cur.netDebit + (Number(l.debit) || 0) - (Number(l.credit) || 0));
      accTotals.set(code, cur);
    }
  }

  const lines: JournalLine[] = [];
  let sumCharges = 0;
  let sumProduits = 0;

  for (const [code, info] of Array.from(accTotals.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    if (Math.abs(info.netDebit) < 0.01) continue;
    if (info.netDebit > 0) {
      // Credit to zero out debit balance
      if (code.startsWith('6')) sumCharges = round2(sumCharges + info.netDebit);
      else sumProduits = round2(sumProduits - info.netDebit);
      lines.push({
        id: `cl_${code}_${Date.now().toString(36)}`,
        accountCode: code,
        accountName: info.name,
        debit: 0,
        credit: round2(info.netDebit),
      });
    } else {
      const absCred = round2(Math.abs(info.netDebit));
      if (code.startsWith('7')) sumProduits = round2(sumProduits + absCred);
      else sumCharges = round2(sumCharges - absCred);
      lines.push({
        id: `cl_${code}_${Date.now().toString(36)}`,
        accountCode: code,
        accountName: info.name,
        debit: absCred,
        credit: 0,
      });
    }
  }

  if (lines.length === 0) {
    return { entry: null, netResult: 0 };
  }

  const netResult = round2(sumProduits - sumCharges);
  const isProfit = netResult >= 0;
  lines.push({
    id: `cl_res_${Date.now().toString(36)}`,
    accountCode: isProfit ? '120' : '129',
    accountName: isProfit
      ? lang === 'ar'
        ? 'نتيجة السنة المالية (ربح)'
        : 'Résultat de l’exercice (Bénéfice)'
      : lang === 'ar'
      ? 'نتيجة السنة المالية (خسارة)'
      : 'Résultat de l’exercice (Perte)',
    debit: isProfit ? 0 : round2(Math.abs(netResult)),
    credit: isProfit ? round2(netResult) : 0,
  });

  return {
    netResult,
    entry: {
      id: `entry_close_${fiscalYear}_${Date.now().toString(36)}`,
      date: `${fiscalYear}-12-31`,
      journalCode: 'O',
      folioNumber: 1,
      lineReference: `CLOT-${fiscalYear}`,
      description:
        lang === 'ar'
          ? `قيد إقفال حسابات التسيير وترحيل النتيجة للسنة ${fiscalYear}`
          : lang === 'en'
          ? `Year-End P&L Closing Entry for FY ${fiscalYear}`
          : `Écriture de clôture des comptes de gestion (6/7 -> 12) Exercice ${fiscalYear}`,
      status: EntryStatus.CONFIRMED,
      sourceType: 'manual',
      lines,
    },
  };
}

export function buildCarryForwardOpeningEntry(
  entries: JournalEntry[],
  fromYear: string,
  toYear: string,
  accounts: AccountSCF[],
  lang: Language = 'fr'
): JournalEntry | null {
  const upToFromEntries = entries.filter(
    (e) => !e.date || e.date <= `${fromYear}-12-31`
  );
  const report = computeAccountBalanceSummaries(upToFromEntries, accounts, lang);

  // Balance sheet accounts only (Classes 1–5)
  const bsRows = report.rows.filter(
    (r) =>
      r.movementCount > 0 &&
      /^[1-5]/.test(r.code) &&
      (r.sldDebit > 0.01 || r.sldCredit > 0.01)
  );

  if (bsRows.length === 0) return null;

  const lines: JournalLine[] = bsRows.map((r, idx) => ({
    id: `cf_${idx}_${r.code}`,
    accountCode: r.code,
    accountName: r.label,
    debit: round2(r.sldDebit),
    credit: round2(r.sldCredit),
  }));

  // Ensure exact double-entry balance if rounding occurs
  const totD = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totC = round2(lines.reduce((s, l) => s + l.credit, 0));
  const diff = round2(totD - totC);
  if (Math.abs(diff) >= 0.01) {
    lines.push({
      id: `cf_890_${Date.now().toString(36)}`,
      accountCode: '890',
      accountName:
        lang === 'ar' ? 'رصيد افتتاحي مقابل' : 'Bilan d’ouverture / Contrepartie A-Nouveaux',
      debit: diff < 0 ? round2(Math.abs(diff)) : 0,
      credit: diff > 0 ? round2(Math.abs(diff)) : 0,
    });
  }

  return {
    id: `entry_an_${toYear}_${Date.now().toString(36)}`,
    date: `${toYear}-01-01`,
    journalCode: 'O1',
    folioNumber: 1,
    isOpeningBalance: true,
    lineReference: `AN-${toYear}`,
    description:
      lang === 'ar'
        ? `قيود الأرصدة الافتتاحية المرحّلة من ${fromYear} إلى ${toYear}`
        : lang === 'en'
        ? `Opening Balance Carry-Forward from ${fromYear} to ${toYear}`
        : `À-Nouveaux d'ouverture reportés (${fromYear} -> ${toYear})`,
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
    lines,
  };
}

export function ensureFiscalYearsList(
  existing: FiscalYearRecord[] | undefined,
  activeYear: string
): FiscalYearRecord[] {
  const list = [...(existing || [])];
  if (!list.some((y) => y.year === activeYear)) {
    list.push({
      year: activeYear,
      status: 'open',
      openedAt: `${activeYear}-01-01`,
    });
  }
  return list.sort((a, b) => a.year.localeCompare(b.year));
}

export function exportAuxiliaryBalanceToExcel(
  entries: JournalEntry[],
  contacts: Contact[],
  fiscalYear: string
): void {
  const aux = computeAuxiliarySummaries(entries, contacts);
  const rows = aux.rows.map((r) => ({
    'CODE S/AUX': r.contact.code,
    TYPE: r.contact.type === 'client' ? 'Client (411)' : 'Fournisseur (401)',
    'RAISON SOCIALE': r.contact.name,
    NIF: r.contact.nif || '',
    'MVM DEBIT': r.mvmDebit,
    'MVM CREDIT': r.mvmCredit,
    'SOLDE DEBIT': r.sldDebit,
    'SOLDE CREDIT': r.sldCredit,
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Balance Auxiliaire');
  XLSX.writeFile(wb, `Balance_Auxiliaire_Tiers_${fiscalYear}.xlsx`);
}

// ============================================================================
// 5. CESSATION / LIQUIDATION BALANCE SHEET FOR TAX DIRECTION (DGI ALGÉRIE)
// ============================================================================

interface CessationBalanceSheetAssetRow {
  ref: string;
  codeScf: string;
  labelFr: string;
  labelAr: string;
  labelEn: string;
  brut: number;
  amortProv: number;
  net: number;
  isSubtotal?: boolean;
}

interface CessationBalanceSheetPassifRow {
  ref: string;
  codeScf: string;
  labelFr: string;
  labelAr: string;
  labelEn: string;
  net: number;
  isSubtotal?: boolean;
}

interface CessationBalanceSheetReport {
  cessationDate: string;
  actifRows: CessationBalanceSheetAssetRow[];
  passifRows: CessationBalanceSheetPassifRow[];
  totalActifBrut: number;
  totalAmortProv: number;
  totalActifNet: number;
  totalPassif: number;
  isBalanced: boolean;
  cessationResult: number;
  remainingTaxPayableDzd: number;
  taxReceivableCreditDzd: number;
  remainingCashDzd: number;
}

export function computeCessationBalanceSheet(params: {
  entries: JournalEntry[];
  cessationDate: string;
}): CessationBalanceSheetReport {
  const { entries, cessationDate } = params;
  const scoped = entries.filter((e) => !e.date || !cessationDate || e.date <= cessationDate);

  // Compute netDebit (debit - credit) per SCF code
  const accountNetDebit = new Map<string, number>();
  for (const e of scoped) {
    for (const l of e.lines || []) {
      const code = (l.accountCode || '').replace(/\s+/g, '');
      if (!code) continue;
      const cur = accountNetDebit.get(code) || 0;
      accountNetDebit.set(code, round2(cur + (Number(l.debit) || 0) - (Number(l.credit) || 0)));
    }
  }

  const sumNetWhere = (pred: (code: string, netDebit: number) => boolean): number => {
    let total = 0;
    for (const [code, net] of accountNetDebit.entries()) {
      if (pred(code, net)) total += net;
    }
    return round2(total);
  };

  // --- ACTIF ---
  const immoIncorpBrut = sumNetWhere((c) => c.startsWith('20'));
  const immoIncorpAmort = round2(-sumNetWhere((c) => c.startsWith('280') || c.startsWith('290')));
  const immoIncorpNet = round2(immoIncorpBrut - immoIncorpAmort);

  const immoCorpBrut = sumNetWhere(
    (c) => c.startsWith('21') || c.startsWith('22') || c.startsWith('23') || c.startsWith('24')
  );
  const immoCorpAmort = round2(
    -sumNetWhere(
      (c) =>
        c.startsWith('281') ||
        c.startsWith('282') ||
        c.startsWith('291') ||
        c.startsWith('292') ||
        c.startsWith('293')
    )
  );
  const immoCorpNet = round2(immoCorpBrut - immoCorpAmort);

  const immoFinBrut = sumNetWhere((c) => c.startsWith('26') || c.startsWith('27') || c.startsWith('25'));
  const immoFinProv = round2(-sumNetWhere((c) => c.startsWith('296') || c.startsWith('297') || c.startsWith('295')));
  const immoFinNet = round2(immoFinBrut - immoFinProv);

  const totalActifNonCourantBrut = round2(immoIncorpBrut + immoCorpBrut + immoFinBrut);
  const totalActifNonCourantAmort = round2(immoIncorpAmort + immoCorpAmort + immoFinProv);
  const totalActifNonCourantNet = round2(immoIncorpNet + immoCorpNet + immoFinNet);

  const stocksBrut = sumNetWhere((c) => /^3[0-8]/.test(c));
  const stocksProv = round2(-sumNetWhere((c) => c.startsWith('39')));
  const stocksNet = round2(stocksBrut - stocksProv);

  const clientsOnlyBrut = sumNetWhere(
    (c, n) => ((c.startsWith('41') && !c.startsWith('419')) || c.startsWith('409')) && n > 0.005
  );
  const clientsProv = round2(-sumNetWhere((c) => c.startsWith('49')));
  const clientsNet = round2(clientsOnlyBrut - clientsProv);

  // Tax receivables (4456, 44567, or any 44x with debit balance -> e.g. excess Acompte IBS 444 or Précompte TVA)
  const taxReceivablesBrut = sumNetWhere((c, n) => c.startsWith('44') && n > 0.005);
  const otherReceivablesBrut = sumNetWhere(
    (c, n) =>
      (c.startsWith('40') ||
        c.startsWith('419') ||
        c.startsWith('42') ||
        c.startsWith('43') ||
        c.startsWith('45') ||
        c.startsWith('46') ||
        c.startsWith('47') ||
        c.startsWith('48')) &&
      !c.startsWith('409') &&
      !c.startsWith('49') &&
      n > 0.005
  );

  // Cash & equivalents (all Class 5 debit balances)
  const cashActifBrut = sumNetWhere((c, n) => c.startsWith('5') && n > 0.005);

  const totalActifCourantBrut = round2(stocksBrut + clientsOnlyBrut + taxReceivablesBrut + otherReceivablesBrut + cashActifBrut);
  const totalActifCourantAmort = round2(stocksProv + clientsProv);
  const totalActifCourantNet = round2(totalActifCourantBrut - totalActifCourantAmort);

  const totalActifBrut = round2(totalActifNonCourantBrut + totalActifCourantBrut);
  const totalAmortProv = round2(totalActifNonCourantAmort + totalActifCourantAmort);
  const totalActifNet = round2(totalActifNonCourantNet + totalActifCourantNet);

  // --- PASSIF ---
  const capitalPassif = round2(-sumNetWhere((c) => c.startsWith('101') || c.startsWith('108') || c.startsWith('109')));
  const reservesPassif = round2(-sumNetWhere((c) => /^10[2-7]/.test(c) || c.startsWith('11')));
  const bookedResult12 = round2(-sumNetWhere((c) => c.startsWith('12')));
  const unclosedPnl = round2(-sumNetWhere((c) => c.startsWith('6') || c.startsWith('7')));
  const openingCounter89 = round2(-sumNetWhere((c) => c.startsWith('8')));
  const cessationResult = round2(bookedResult12 + unclosedPnl);
  const totalCapitauxPropres = round2(capitalPassif + reservesPassif + cessationResult + openingCounter89);

  const loansAndProvisionsPassif = round2(
    -sumNetWhere((c) => /^1[3-9]/.test(c))
  );

  const suppliersPassif = round2(
    -sumNetWhere((c, n) => c.startsWith('40') && !c.startsWith('409') && n < -0.005)
  );
  const taxLiabilitiesPassif = round2(
    -sumNetWhere((c, n) => c.startsWith('44') && n < -0.005)
  );
  const socialLiabilitiesPassif = round2(
    -sumNetWhere((c, n) => (c.startsWith('42') || c.startsWith('43')) && n < -0.005)
  );
  const otherLiabilitiesPassif = round2(
    -sumNetWhere(
      (c, n) =>
        (c.startsWith('41') ||
          c.startsWith('45') ||
          c.startsWith('46') ||
          c.startsWith('47') ||
          c.startsWith('48') ||
          c.startsWith('409') ||
          c.startsWith('5')) &&
        !c.startsWith('49') &&
        n < -0.005
    )
  );

  const totalPassifCourant = round2(
    suppliersPassif + taxLiabilitiesPassif + socialLiabilitiesPassif + otherLiabilitiesPassif
  );
  const totalPassif = round2(totalCapitauxPropres + loansAndProvisionsPassif + totalPassifCourant);

  // Reconcile tiny non-standard 41x credit or 40x debit edge cases if any Class 4 didn't match above
  const actifRows: CessationBalanceSheetAssetRow[] = [
    {
      ref: 'A.I.1',
      codeScf: '20 / 280',
      labelFr: 'Immobilisations incorporelles (valeur de liquidation)',
      labelAr: 'التثبيتات المعنوية (قيمة التصفية)',
      labelEn: 'Intangible Fixed Assets (Liquidation Value)',
      brut: immoIncorpBrut,
      amortProv: immoIncorpAmort,
      net: immoIncorpNet,
    },
    {
      ref: 'A.I.2',
      codeScf: '21-23 / 281',
      labelFr: 'Immobilisations corporelles restantes',
      labelAr: 'التثبيتات العينية المتبقية',
      labelEn: 'Remaining Tangible Fixed Assets',
      brut: immoCorpBrut,
      amortProv: immoCorpAmort,
      net: immoCorpNet,
    },
    {
      ref: 'A.I.3',
      codeScf: '26-27 / 296',
      labelFr: 'Immobilisations financières & dépôts de garantie',
      labelAr: 'التثبيتات المالية والكفالات',
      labelEn: 'Financial Assets & Security Deposits',
      brut: immoFinBrut,
      amortProv: immoFinProv,
      net: immoFinNet,
    },
    {
      ref: 'TA.NC',
      codeScf: 'Cl. 2',
      labelFr: 'TOTAL ACTIF NON COURANT (IMMOBILISÉ)',
      labelAr: 'مجموع الأصول غير الجارية',
      labelEn: 'TOTAL NON-CURRENT ASSETS',
      brut: totalActifNonCourantBrut,
      amortProv: totalActifNonCourantAmort,
      net: totalActifNonCourantNet,
      isSubtotal: true,
    },
    {
      ref: 'A.C.1',
      codeScf: '30-38 / 39',
      labelFr: 'Stocks et en-cours restants à la cessation',
      labelAr: 'المخزونات المتبقية عند التوقف',
      labelEn: 'Remaining Inventories at Cessation',
      brut: stocksBrut,
      amortProv: stocksProv,
      net: stocksNet,
    },
    {
      ref: 'A.C.2',
      codeScf: '41 / 49',
      labelFr: 'Créances clients & comptes rattachés',
      labelAr: 'حسابات الزبائن والحقوق المدينة',
      labelEn: 'Trade Receivables',
      brut: clientsOnlyBrut,
      amortProv: clientsProv,
      net: clientsNet,
    },
    {
      ref: 'A.C.3',
      codeScf: '4456 / 444',
      labelFr: 'Créances fiscales sur le Trésor (Précompte TVA / Acomptes)',
      labelAr: 'الديون الجبائية المستحقة لدى الخزينة (فائض TVA / تسبيقات)',
      labelEn: 'Tax Receivables / VAT Credit Carryforward',
      brut: taxReceivablesBrut,
      amortProv: 0,
      net: taxReceivablesBrut,
    },
    {
      ref: 'A.C.4',
      codeScf: '45 / 46',
      labelFr: 'Autres créances et débiteurs divers',
      labelAr: 'حقوق وذمم مدينة أخرى',
      labelEn: 'Other Receivables & Sundry Debtors',
      brut: otherReceivablesBrut,
      amortProv: 0,
      net: otherReceivablesBrut,
    },
    {
      ref: 'A.C.5',
      codeScf: '512 / 53',
      labelFr: 'Disponibilités (Banques & Caisses à la clôture)',
      labelAr: 'الخزينة المتاحة (البنك والصندوق عند الإقفال)',
      labelEn: 'Cash & Bank Balances at Cessation',
      brut: cashActifBrut,
      amortProv: 0,
      net: cashActifBrut,
    },
    {
      ref: 'TA.C',
      codeScf: 'Cl. 3-5',
      labelFr: 'TOTAL ACTIF COURANT DE CESSATION',
      labelAr: 'مجموع الأصول الجارية عند التوقف',
      labelEn: 'TOTAL CURRENT ASSETS',
      brut: totalActifCourantBrut,
      amortProv: totalActifCourantAmort,
      net: totalActifCourantNet,
      isSubtotal: true,
    },
    {
      ref: 'TOTAL',
      codeScf: 'ACTIF',
      labelFr: 'TOTAL GÉNÉRAL ACTIF (BILAN DE CESSATION)',
      labelAr: 'المجموع العام للأصول (ميزانية التوقف)',
      labelEn: 'TOTAL ASSETS (CESSATION BALANCE SHEET)',
      brut: totalActifBrut,
      amortProv: totalAmortProv,
      net: totalActifNet,
      isSubtotal: true,
    },
  ];

  const passifRows: CessationBalanceSheetPassifRow[] = [
    {
      ref: 'P.CP.1',
      codeScf: '101 / 108',
      labelFr: 'Capital émis / Fonds de l’exploitant',
      labelAr: 'رأس المال الاجتماعي / أموال المستغل',
      labelEn: 'Share Capital / Owner Equity',
      net: capitalPassif,
    },
    {
      ref: 'P.CP.2',
      codeScf: '106 / 11',
      labelFr: 'Réserves légales, facultatives & report à nouveau',
      labelAr: 'الاحتياطات القانونية والترحيل من جديد',
      labelEn: 'Reserves & Retained Earnings',
      net: reservesPassif,
    },
    {
      ref: 'P.CP.3',
      codeScf: '12 / (7-6)',
      labelFr: 'Résultat net de cessation / liquidation (à imposer DGI)',
      labelAr: 'النتيجة الصافية للتوقف / التصفية (خاضعة للضريبة)',
      labelEn: 'Net Cessation / Liquidation Profit (Loss)',
      net: round2(cessationResult + openingCounter89),
    },
    {
      ref: 'TP.CP',
      codeScf: 'Cl. 10-12',
      labelFr: 'TOTAL CAPITAUX PROPRES',
      labelAr: 'مجموع رؤوس الأموال الخاصة',
      labelEn: 'TOTAL SHAREHOLDERS EQUITY',
      net: totalCapitauxPropres,
      isSubtotal: true,
    },
    {
      ref: 'P.NC.1',
      codeScf: '15 / 16',
      labelFr: 'Emprunts, dettes financières & provisions restantes',
      labelAr: 'القروض والديون المالية والمؤونات المتبقية',
      labelEn: 'Borrowings & Remaining Provisions',
      net: loansAndProvisionsPassif,
    },
    {
      ref: 'P.C.1',
      codeScf: '401 / 404',
      labelFr: 'Dettes fournisseurs & comptes rattachés',
      labelAr: 'ديون الموردين والحسابات الملحقة',
      labelEn: 'Trade & Asset Supplier Payables',
      net: suppliersPassif,
    },
    {
      ref: 'P.C.2',
      codeScf: '442 / 444 / 445 / 447',
      labelFr: 'Dettes fiscales envers la Direction des Impôts (DGI)',
      labelAr: 'الديون الجبائية المستحقة لمديرية الضرائب (TVA / IRG / IBS)',
      labelEn: 'Tax Liabilities Due to Tax Direction (DGI)',
      net: taxLiabilitiesPassif,
    },
    {
      ref: 'P.C.3',
      codeScf: '42 / 43',
      labelFr: 'Dettes sociales & personnel (CNAS / Salaires)',
      labelAr: 'الديون الاجتماعية والأجور المستحقة (CNAS)',
      labelEn: 'Payroll & Social Security Liabilities',
      net: socialLiabilitiesPassif,
    },
    {
      ref: 'P.C.4',
      codeScf: '45 / 46 / 519',
      labelFr: 'Autres dettes (associés, créditeurs divers, concours bancaires)',
      labelAr: 'ديون أخرى (حسابات الشركاء / دائنون مختلفون)',
      labelEn: 'Other Liabilities & Bank Overdrafts',
      net: otherLiabilitiesPassif,
    },
    {
      ref: 'TP.C',
      codeScf: 'Cl. 4-5',
      labelFr: 'TOTAL PASSIF COURANT (DETTES À SOLDER)',
      labelAr: 'مجموع الخصوم الجارية (الديون الواجب تصفيتها)',
      labelEn: 'TOTAL CURRENT LIABILITIES',
      net: totalPassifCourant,
      isSubtotal: true,
    },
    {
      ref: 'TOTAL',
      codeScf: 'PASSIF',
      labelFr: 'TOTAL GÉNÉRAL PASSIF (BILAN DE CESSATION)',
      labelAr: 'المجموع العام للخصوم (ميزانية التوقف)',
      labelEn: 'TOTAL EQUITY & LIABILITIES (CESSATION)',
      net: totalPassif,
      isSubtotal: true,
    },
  ];

  return {
    cessationDate,
    actifRows,
    passifRows,
    totalActifBrut,
    totalAmortProv,
    totalActifNet,
    totalPassif,
    isBalanced: Math.abs(totalActifNet - totalPassif) < 0.05,
    cessationResult,
    remainingTaxPayableDzd: taxLiabilitiesPassif,
    taxReceivableCreditDzd: taxReceivablesBrut,
    remainingCashDzd: cashActifBrut,
  };
}

export function exportCessationBalanceToExcel(params: {
  company: CompanyInfo;
  report: CessationBalanceSheetReport;
  taxDirectionName: string;
  cessationReason: string;
  liquidatorName: string;
}): void {
  const { company, report, taxDirectionName, cessationReason, liquidatorName } = params;
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      { RUBRIQUE: 'Raison Sociale', VALEUR: company.name },
      { RUBRIQUE: 'NIF', VALEUR: company.nif },
      { RUBRIQUE: 'NIS', VALEUR: company.nis },
      { RUBRIQUE: "Article d'Imposition (AI)", VALEUR: company.ai },
      { RUBRIQUE: 'Registre de Commerce (RC)', VALEUR: company.rc },
      { RUBRIQUE: 'Direction / Inspection des Impôts (DGI)', VALEUR: taxDirectionName },
      { RUBRIQUE: 'Motif de Cessation / Dissolution', VALEUR: cessationReason },
      { RUBRIQUE: 'Date Effet Cessation', VALEUR: report.cessationDate },
      { RUBRIQUE: 'Liquidateur / Gérant', VALEUR: liquidatorName },
      { RUBRIQUE: 'Résultat Net de Cessation (DZD)', VALEUR: report.cessationResult },
      { RUBRIQUE: 'Dettes Fiscales DGI Restantes (DZD)', VALEUR: report.remainingTaxPayableDzd },
    ]),
    'DGI_Identification'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      report.actifRows.map((r) => ({
        REF: r.ref,
        'COMPTE SCF': r.codeScf,
        'ACTIF DE CESSATION': r.labelFr,
        'BRUT (DZD)': r.brut,
        'AMORT & PROV (DZD)': r.amortProv,
        'NET LIQUIDATION (DZD)': r.net,
      }))
    ),
    'Bilan_Cessation_Actif'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      report.passifRows.map((r) => ({
        REF: r.ref,
        'COMPTE SCF': r.codeScf,
        'PASSIF DE CESSATION': r.labelFr,
        'MONTANT NET (DZD)': r.net,
      }))
    ),
    'Bilan_Cessation_Passif'
  );

  const safeName = (company.name || 'Societe').replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `Bilan_Cessation_DGI_${report.cessationDate}_${safeName}.xlsx`);
}

