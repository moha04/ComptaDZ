import { FinancialRatios, JournalEntry, LiasseData, LiasseRowItem } from '../types';

export interface RatioDiagnosticItem {
  id: string;
  category: 'liquidity' | 'solvency' | 'profitability' | 'activity' | 'structure';
  labelFr: string;
  labelAr: string;
  labelEn: string;
  formula: string;
  value: number;
  unit: 'ratio' | 'percent' | 'currency' | 'days';
  benchmark: string;
  status: 'healthy' | 'warning' | 'critical' | 'neutral';
}

export interface FinancialAnalysisReport {
  ratios: FinancialRatios;
  aggregates: {
    totalActif: number;
    actifsNonCourants: number;
    actifsCourants: number;
    stocks: number;
    creancesClients: number;
    creancesTotales: number;
    disponibilites: number;
    capitauxPropres: number;
    capitauxPermanents: number;
    passifsNonCourants: number;
    dettesFinancieres: number;
    passifsCourants: number;
    dettesFournisseurs: number;
    chiffreAffaires: number;
    achatsConsommes: number;
    servicesExterieurs: number;
    valeurAjoutee: number;
    chargesPersonnel: number;
    ebe: number;
    dotationsAmortissements: number;
    resultatExploitation: number;
    resultatFinancier: number;
    resultatNet: number;
    capaciteAutofinancement: number;
    frng: number;
    bfr: number;
    tresorerieNette: number;
  };
  sigRows: Array<{
    code: string;
    labelFr: string;
    labelAr: string;
    labelEn: string;
    amount: number;
    percentOfCa: number;
    highlight?: boolean;
  }>;
  expenseBreakdown: Array<{
    code: string;
    label: string;
    amount: number;
    sharePercent: number;
  }>;
  ratioCards: RatioDiagnosticItem[];
  insights: Array<{
    severity: 'healthy' | 'warning' | 'critical' | 'info';
    titleFr: string;
    titleAr: string;
    titleEn: string;
    detailFr: string;
    detailAr: string;
    detailEn: string;
  }>;
}

interface AccountBal {
  debit: number;
  credit: number;
}

function buildBalances(entries: JournalEntry[]): Record<string, AccountBal> {
  const map: Record<string, AccountBal> = {};
  for (const entry of entries) {
    for (const line of entry.lines || []) {
      const code = (line.accountCode || '').replace(/\s+/g, '');
      if (!code) continue;
      if (!map[code]) map[code] = { debit: 0, credit: 0 };
      map[code].debit += Number(line.debit) || 0;
      map[code].credit += Number(line.credit) || 0;
    }
  }
  return map;
}

function sumPrefix(
  balances: Record<string, AccountBal>,
  prefixes: string[],
  mode: 'net_debit' | 'net_credit' | 'debit' | 'credit'
): number {
  let total = 0;
  for (const [code, bal] of Object.entries(balances)) {
    if (prefixes.some((p) => code.startsWith(p))) {
      if (mode === 'net_debit') total += bal.debit - bal.credit;
      else if (mode === 'net_credit') total += bal.credit - bal.debit;
      else if (mode === 'debit') total += bal.debit;
      else total += bal.credit;
    }
  }
  return Math.round(total * 100) / 100;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function computeFinancialAnalysis(
  entries: JournalEntry[],
  liasseData?: LiasseData | null
): FinancialAnalysisReport {
  const balances = buildBalances(entries);

  // Use exact net ledger balances aligned with SCF & Python Liasse
  const immoIncorp = Math.max(
    0,
    sumPrefix(balances, ['20'], 'net_debit') -
      Math.max(0, sumPrefix(balances, ['280', '290'], 'net_credit'))
  );
  const immoCorp = Math.max(
    0,
    sumPrefix(balances, ['21', '22', '23'], 'net_debit') -
      Math.max(0, sumPrefix(balances, ['281', '282', '291', '292', '293'], 'net_credit'))
  );
  const immoFin = Math.max(
    0,
    sumPrefix(balances, ['26', '27'], 'net_debit') -
      Math.max(0, sumPrefix(balances, ['296', '297'], 'net_credit'))
  );
  const actifsNonCourants = round2(
    liasseData
      ? (liasseData.bilanActif.AA || 0) +
          (liasseData.bilanActif.AB || 0) +
          (liasseData.bilanActif.AC || 0)
      : immoIncorp + immoCorp + immoFin
  );

  const stocks = round2(
    liasseData
      ? liasseData.bilanActif.AD || 0
      : Math.max(
          0,
          sumPrefix(balances, ['30', '31', '32', '33', '34', '35', '37', '38'], 'net_debit') -
            Math.max(0, sumPrefix(balances, ['39'], 'net_credit'))
        )
  );
  const creancesClients = round2(
    Math.max(
      0,
      sumPrefix(balances, ['411', '413', '416', '417', '418'], 'net_debit') -
        Math.max(0, sumPrefix(balances, ['491'], 'net_credit'))
    )
  );
  const creancesTotales = round2(
    liasseData
      ? liasseData.bilanActif.AE || 0
      : Math.max(
          0,
          creancesClients +
            Math.max(0, sumPrefix(balances, ['409', '441', '442', '4456', '4458', '425', '45', '462', '465', '467', '486'], 'net_debit'))
        )
  );
  const disponibilites = round2(
    liasseData
      ? liasseData.bilanActif.AF || 0
      : Math.max(
          0,
          sumPrefix(balances, ['50', '511', '512', '515', '517', '518', '52', '53', '54', '58'], 'net_debit') -
            Math.max(0, sumPrefix(balances, ['59'], 'net_credit'))
        )
  );

  const actifsCourants = round2(stocks + creancesTotales + disponibilites);
  const totalActif = round2(actifsNonCourants + actifsCourants);

  // Passif & Capitaux
  const chiffreAffaires = round2(
    liasseData ? liasseData.tcr.RA || 0 : sumPrefix(balances, ['70', '71', '72', '73', '74'], 'net_credit')
  );
  const ventesMarchandises = round2(sumPrefix(balances, ['700'], 'net_credit'));
  const achatsMarchandises = round2(sumPrefix(balances, ['600'], 'net_debit'));
  const achatsConsommes = round2(liasseData ? liasseData.tcr.RB || 0 : sumPrefix(balances, ['60'], 'net_debit'));
  const servicesExterieurs = round2(liasseData ? liasseData.tcr.RC || 0 : sumPrefix(balances, ['61', '62'], 'net_debit'));
  const valeurAjoutee = round2(chiffreAffaires - achatsConsommes - servicesExterieurs);
  const chargesPersonnel = round2(liasseData ? liasseData.tcr.RD || 0 : sumPrefix(balances, ['63'], 'net_debit'));
  const impotsTaxes = round2(liasseData ? liasseData.tcr.RE || 0 : sumPrefix(balances, ['64'], 'net_debit'));
  const ebe = round2(valeurAjoutee - chargesPersonnel - impotsTaxes);

  const autresProdOp = round2(sumPrefix(balances, ['75', '78', '79'], 'net_credit'));
  const autresChgOp = round2(sumPrefix(balances, ['65'], 'net_debit'));
  const dotationsAmortissements = round2(sumPrefix(balances, ['68'], 'net_debit'));
  const resultatExploitation = round2(ebe + autresProdOp - autresChgOp - dotationsAmortissements);

  const prodFin = round2(sumPrefix(balances, ['76', '77'], 'net_credit'));
  const chgFin = round2(sumPrefix(balances, ['66', '67'], 'net_debit'));
  const resultatFinancier = round2(prodFin - chgFin);
  const ibs = round2(sumPrefix(balances, ['69'], 'net_debit'));
  const resultatNet = round2(
    liasseData ? liasseData.tcr.RH ?? resultatExploitation + resultatFinancier - ibs : resultatExploitation + resultatFinancier - ibs
  );

  const capital = round2(sumPrefix(balances, ['101', '103', '108'], 'net_credit'));
  const reserves = round2(sumPrefix(balances, ['104', '105', '106', '107', '11'], 'net_credit'));
  const capitauxPropres = round2(
    liasseData
      ? (liasseData.bilanPassif.BA || 0) + (liasseData.bilanPassif.BB || 0) + (liasseData.bilanPassif.BC || 0)
      : capital + reserves + resultatNet
  );
  const passifsNonCourants = round2(
    liasseData
      ? liasseData.bilanPassif.BD || 0
      : Math.max(0, sumPrefix(balances, ['13', '15', '16', '17'], 'net_credit'))
  );
  const capitauxPermanents = round2(capitauxPropres + passifsNonCourants);

  const dettesFournisseurs = round2(
    liasseData
      ? liasseData.bilanPassif.BE || 0
      : Math.max(0, sumPrefix(balances, ['401', '403', '404', '405', '408'], 'net_credit'))
  );
  const autresPassifsCourants = round2(
    liasseData
      ? liasseData.bilanPassif.BF || 0
      : Math.max(
          0,
          sumPrefix(balances, ['419', '421', '422', '428', '43', '442', '444', '4457', '447', '455', '457', '464', '467', '487', '519'], 'net_credit')
        )
  );
  const passifsCourants = round2(dettesFournisseurs + autresPassifsCourants);
  const totalPassif = round2(capitauxPermanents + passifsCourants);

  const concoursBancaires = round2(Math.max(0, sumPrefix(balances, ['519'], 'net_credit')));
  const dettesFinancieres = round2(
    Math.max(0, sumPrefix(balances, ['16', '17'], 'net_credit')) + concoursBancaires
  );
  const totalDettes = round2(passifsNonCourants + passifsCourants);

  // FRNG, BFR, Trésorerie Nette
  const frng = round2(capitauxPermanents - actifsNonCourants);
  const bfr = round2((stocks + creancesTotales) - Math.max(0, passifsCourants - concoursBancaires));
  const tresorerieNette = round2(disponibilites - concoursBancaires);

  const capaciteAutofinancement = round2(resultatNet + dotationsAmortissements);

  // Ratios
  const currentRatio =
    passifsCourants > 0
      ? round2(actifsCourants / passifsCourants)
      : actifsCourants > 0
        ? 2.0
        : 0;
  const quickRatio =
    passifsCourants > 0
      ? round2((creancesTotales + disponibilites) / passifsCourants)
      : creancesTotales + disponibilites > 0
        ? 1.5
        : 0;
  const cashRatio =
    passifsCourants > 0
      ? round2(disponibilites / passifsCourants)
      : disponibilites > 0
        ? 1.0
        : 0;

  const equityBase = totalPassif > 0 ? totalPassif : totalActif;
  const autonomieFinanciere = equityBase > 0 ? round2((capitauxPropres / equityBase) * 100) : 0;
  const debtRatioPct = equityBase > 0 ? round2((totalDettes / equityBase) * 100) : 0;
  const gearing = capitauxPropres > 0 ? round2(dettesFinancieres / capitauxPropres) : 0;
  const couvertureEmplois =
    actifsNonCourants > 0 ? round2(capitauxPermanents / actifsNonCourants) : capitauxPermanents > 0 ? 1.5 : 0;

  const netMarginPct = chiffreAffaires > 0 ? round2((resultatNet / chiffreAffaires) * 100) : 0;
  const ebeMarginPct = chiffreAffaires > 0 ? round2((ebe / chiffreAffaires) * 100) : 0;
  const vaRatePct = chiffreAffaires > 0 ? round2((valeurAjoutee / chiffreAffaires) * 100) : 0;
  const roePct = capitauxPropres > 0 ? round2((resultatNet / capitauxPropres) * 100) : 0;
  const roaPct = totalActif > 0 ? round2((resultatNet / totalActif) * 100) : 0;

  const dsoDays =
    chiffreAffaires > 0 ? round2((creancesClients / (chiffreAffaires * 1.19)) * 360) : 0;
  const achatsEtServices = achatsConsommes + servicesExterieurs;
  const dpoDays =
    achatsEtServices > 0 ? round2((dettesFournisseurs / (achatsEtServices * 1.19)) * 360) : 0;
  const stockDays = achatsConsommes > 0 ? round2((stocks / achatsConsommes) * 360) : 0;

  const ratios: FinancialRatios = {
    liquidity: currentRatio,
    solvability: autonomieFinanciere / 100,
    profitability: netMarginPct / 100,
    workingCapital: frng,
    debtRatio: debtRatioPct / 100,
    ebitda: ebe,
    netMargin: netMarginPct,
    returnOnEquity: roePct / 100,
    currentRatio,
  };

  const margeCommerciale = round2(ventesMarchandises - achatsMarchandises);
  const sigRows = [
    {
      code: '700-600',
      labelFr: 'Marge commerciale (Ventes - Achats marchandises)',
      labelAr: 'الهامش التجاري',
      labelEn: 'Gross Trade Margin',
      amount: margeCommerciale,
      percentOfCa: chiffreAffaires > 0 ? round2((margeCommerciale / chiffreAffaires) * 100) : 0,
    },
    {
      code: '70-74',
      labelFr: "Production de l'exercice / Chiffre d'affaires",
      labelAr: 'إنتاج السنة المالية / رقم الأعمال',
      labelEn: 'Operating Revenue / Turnover',
      amount: chiffreAffaires,
      percentOfCa: chiffreAffaires > 0 ? 100 : 0,
    },
    {
      code: 'VA',
      labelFr: "Valeur Ajoutée d'Exploitation (VA)",
      labelAr: 'القيمة المضافة للاستغلال',
      labelEn: 'Value Added (VA)',
      amount: valeurAjoutee,
      percentOfCa: vaRatePct,
      highlight: true,
    },
    {
      code: 'EBE',
      labelFr: "Excédent Brut d'Exploitation (EBE / EBITDA)",
      labelAr: 'إجمالي فائض الاستغلال',
      labelEn: 'Gross Operating Surplus (EBITDA)',
      amount: ebe,
      percentOfCa: ebeMarginPct,
      highlight: true,
    },
    {
      code: 'RE',
      labelFr: "Résultat d'Exploitation (EBIT)",
      labelAr: 'نتيجة الاستغلال',
      labelEn: 'Operating Profit (EBIT)',
      amount: resultatExploitation,
      percentOfCa: chiffreAffaires > 0 ? round2((resultatExploitation / chiffreAffaires) * 100) : 0,
    },
    {
      code: 'RF',
      labelFr: 'Résultat Financier (Produits 76 - Charges 66)',
      labelAr: 'النتيجة المالية',
      labelEn: 'Financial Result',
      amount: resultatFinancier,
      percentOfCa: chiffreAffaires > 0 ? round2((resultatFinancier / chiffreAffaires) * 100) : 0,
    },
    {
      code: 'RN',
      labelFr: "Résultat Net de l'Exercice",
      labelAr: 'النتيجة الصافية للسنة المالية',
      labelEn: 'Net Income',
      amount: resultatNet,
      percentOfCa: netMarginPct,
      highlight: true,
    },
    {
      code: 'CAF',
      labelFr: "Capacité d'Autofinancement (CAF)",
      labelAr: 'القدرة على التمويل الذاتي',
      labelEn: 'Cash Flow Capacity (CAF)',
      amount: capaciteAutofinancement,
      percentOfCa: chiffreAffaires > 0 ? round2((capaciteAutofinancement / chiffreAffaires) * 100) : 0,
      highlight: true,
    },
  ];

  const totalCharges6 = round2(
    achatsConsommes +
      servicesExterieurs +
      chargesPersonnel +
      impotsTaxes +
      autresChgOp +
      chgFin +
      dotationsAmortissements +
      ibs
  );
  const rawExpenses = [
    { code: '60', label: 'Achats consommés', amount: achatsConsommes },
    { code: '61/62', label: 'Services extérieurs', amount: servicesExterieurs },
    { code: '63', label: 'Charges de personnel', amount: chargesPersonnel },
    { code: '64', label: 'Impôts, taxes & timbre', amount: impotsTaxes },
    { code: '65/67', label: 'Autres charges opérationnelles', amount: autresChgOp },
    { code: '66', label: 'Charges financières', amount: chgFin },
    { code: '68', label: 'Dotations amort. & provisions', amount: dotationsAmortissements },
    { code: '69', label: 'Impôt sur les bénéfices (IBS)', amount: ibs },
  ];
  const expenseBreakdown = rawExpenses.map((e) => ({
    ...e,
    sharePercent: totalCharges6 > 0 ? round2((e.amount / totalCharges6) * 100) : 0,
  }));

  const ratioCards: RatioDiagnosticItem[] = [
    {
      id: 'frng',
      category: 'structure',
      labelFr: 'Fonds de Roulement Net Global (FRNG)',
      labelAr: 'رأس المال العامل الصافي الإجمالي',
      labelEn: 'Net Working Capital (FRNG)',
      formula: 'Capitaux permanents - Actifs non courants',
      value: frng,
      unit: 'currency',
      benchmark: '> 0 DZD',
      status: frng > 0 ? 'healthy' : frng === 0 ? 'neutral' : 'critical',
    },
    {
      id: 'bfr',
      category: 'structure',
      labelFr: 'Besoin en Fonds de Roulement (BFR)',
      labelAr: 'احتياج رأس المال العامل',
      labelEn: 'Working Capital Requirement (BFR)',
      formula: '(Stocks + Créances) - Dettes circulantes HT',
      value: bfr,
      unit: 'currency',
      benchmark: 'BFR ≤ FRNG',
      status: frng >= bfr ? 'healthy' : 'warning',
    },
    {
      id: 'couverture_emplois',
      category: 'structure',
      labelFr: 'Couverture des Emplois Stables',
      labelAr: 'تغطية الاستخدامات الثابتة',
      labelEn: 'Fixed Asset Coverage',
      formula: 'Capitaux permanents / Actifs non courants',
      value: couvertureEmplois,
      unit: 'ratio',
      benchmark: '≥ 1.00x',
      status:
        actifsNonCourants === 0 && capitauxPermanents === 0
          ? 'neutral'
          : couvertureEmplois >= 1
            ? 'healthy'
            : 'warning',
    },
    {
      id: 'current_ratio',
      category: 'liquidity',
      labelFr: 'Ratio de Liquidité Générale',
      labelAr: 'نسبة السيولة العامة',
      labelEn: 'Current Ratio',
      formula: 'Actif circulant / Passif circulant',
      value: currentRatio,
      unit: 'ratio',
      benchmark: '≥ 1.50x',
      status:
        actifsCourants === 0 && passifsCourants === 0
          ? 'neutral'
          : currentRatio >= 1.5
            ? 'healthy'
            : currentRatio >= 1.0
              ? 'warning'
              : 'critical',
    },
    {
      id: 'quick_ratio',
      category: 'liquidity',
      labelFr: 'Ratio de Liquidité Réduite',
      labelAr: 'نسبة السيولة المختصرة',
      labelEn: 'Quick Ratio',
      formula: '(Créances + Disponibilités) / Passif circulant',
      value: quickRatio,
      unit: 'ratio',
      benchmark: '≥ 1.00x',
      status:
        actifsCourants === 0 && passifsCourants === 0
          ? 'neutral'
          : quickRatio >= 1.0
            ? 'healthy'
            : quickRatio >= 0.7
              ? 'warning'
              : 'critical',
    },
    {
      id: 'cash_ratio',
      category: 'liquidity',
      labelFr: 'Ratio de Liquidité Immédiate',
      labelAr: 'نسبة السيولة الفورية',
      labelEn: 'Cash Ratio',
      formula: 'Disponibilités (Cl. 5) / Passif circulant',
      value: cashRatio,
      unit: 'ratio',
      benchmark: '≥ 0.25x',
      status:
        disponibilites === 0 && passifsCourants === 0
          ? 'neutral'
          : cashRatio >= 0.25
            ? 'healthy'
            : 'warning',
    },
    {
      id: 'autonomie',
      category: 'solvency',
      labelFr: 'Autonomie Financière',
      labelAr: 'الاستقلالية المالية',
      labelEn: 'Equity-to-Assets Ratio',
      formula: 'Capitaux propres / Total Passif',
      value: autonomieFinanciere,
      unit: 'percent',
      benchmark: '≥ 30%',
      status:
        equityBase === 0
          ? 'neutral'
          : autonomieFinanciere >= 30
            ? 'healthy'
            : autonomieFinanciere >= 15
              ? 'warning'
              : 'critical',
    },
    {
      id: 'debt_ratio',
      category: 'solvency',
      labelFr: "Taux d'Endettement Global",
      labelAr: 'نسبة المديونية الإجمالية',
      labelEn: 'Debt Ratio',
      formula: 'Total Dettes / Total Actif',
      value: debtRatioPct,
      unit: 'percent',
      benchmark: '≤ 70%',
      status:
        equityBase === 0
          ? 'neutral'
          : debtRatioPct <= 70
            ? 'healthy'
            : debtRatioPct <= 85
              ? 'warning'
              : 'critical',
    },
    {
      id: 'gearing',
      category: 'solvency',
      labelFr: 'Levier Financier (Gearing)',
      labelAr: 'الرافعة المالية',
      labelEn: 'Financial Leverage (Debt/Equity)',
      formula: 'Dettes financières (16/17/519) / Capitaux propres',
      value: gearing,
      unit: 'ratio',
      benchmark: '≤ 1.00x',
      status:
        dettesFinancieres === 0
          ? 'healthy'
          : gearing <= 1.0
            ? 'healthy'
            : gearing <= 2.0
              ? 'warning'
              : 'critical',
    },
    {
      id: 'net_margin',
      category: 'profitability',
      labelFr: 'Marge Nette',
      labelAr: 'هامش الربح الصافي',
      labelEn: 'Net Profit Margin',
      formula: 'Résultat Net / Chiffre d’Affaires',
      value: netMarginPct,
      unit: 'percent',
      benchmark: '≥ 5%',
      status:
        chiffreAffaires === 0
          ? 'neutral'
          : netMarginPct >= 5
            ? 'healthy'
            : netMarginPct > 0
              ? 'warning'
              : 'critical',
    },
    {
      id: 'ebe_margin',
      category: 'profitability',
      labelFr: "Taux de Marge Brute d'Exploitation (EBE)",
      labelAr: 'معدل إجمالي فائض الاستغلال',
      labelEn: 'EBITDA Margin',
      formula: 'EBE / Chiffre d’Affaires',
      value: ebeMarginPct,
      unit: 'percent',
      benchmark: '≥ 10%',
      status:
        chiffreAffaires === 0
          ? 'neutral'
          : ebeMarginPct >= 10
            ? 'healthy'
            : ebeMarginPct > 0
              ? 'warning'
              : 'critical',
    },
    {
      id: 'roe',
      category: 'profitability',
      labelFr: 'Rentabilité des Capitaux Propres (ROE)',
      labelAr: 'مردودية الأموال الخاصة (ROE)',
      labelEn: 'Return on Equity (ROE)',
      formula: 'Résultat Net / Capitaux Propres',
      value: roePct,
      unit: 'percent',
      benchmark: '≥ 10%',
      status:
        capitauxPropres <= 0
          ? 'neutral'
          : roePct >= 10
            ? 'healthy'
            : roePct > 0
              ? 'warning'
              : 'critical',
    },
    {
      id: 'roa',
      category: 'profitability',
      labelFr: 'Rentabilité Économique (ROA)',
      labelAr: 'المردودية الاقتصادية (ROA)',
      labelEn: 'Return on Assets (ROA)',
      formula: 'Résultat Net / Total Actif',
      value: roaPct,
      unit: 'percent',
      benchmark: '≥ 5%',
      status:
        totalActif === 0
          ? 'neutral'
          : roaPct >= 5
            ? 'healthy'
            : roaPct > 0
              ? 'warning'
              : 'critical',
    },
    {
      id: 'dso',
      category: 'activity',
      labelFr: 'Délai Moyen Recouvrement Clients (DSO)',
      labelAr: 'متوسط مهلة تحصيل الزبائن',
      labelEn: 'Days Sales Outstanding (DSO)',
      formula: '(Clients 41 / CA TTC) × 360 j',
      value: dsoDays,
      unit: 'days',
      benchmark: '≤ 60 j',
      status:
        chiffreAffaires === 0
          ? 'neutral'
          : dsoDays <= 60
            ? 'healthy'
            : dsoDays <= 90
              ? 'warning'
              : 'critical',
    },
    {
      id: 'dpo',
      category: 'activity',
      labelFr: 'Délai Moyen Règlement Fournisseurs (DPO)',
      labelAr: 'متوسط مهلة تسديد الموردين',
      labelEn: 'Days Payable Outstanding (DPO)',
      formula: '(Fournisseurs 40 / Achats TTC) × 360 j',
      value: dpoDays,
      unit: 'days',
      benchmark: '30 – 90 j',
      status:
        achatsEtServices === 0
          ? 'neutral'
          : dpoDays <= 90
            ? 'healthy'
            : 'warning',
    },
    {
      id: 'stock_days',
      category: 'activity',
      labelFr: 'Rotation des Stocks',
      labelAr: 'مدة دوران المخزون',
      labelEn: 'Inventory Turnover (Days)',
      formula: '(Stocks 3 / Achats consommés 60) × 360 j',
      value: stockDays,
      unit: 'days',
      benchmark: '≤ 90 j',
      status:
        achatsConsommes === 0
          ? 'neutral'
          : stockDays <= 90
            ? 'healthy'
            : 'warning',
    },
  ];

  const insights: FinancialAnalysisReport['insights'] = [];
  if (entries.length === 0) {
    insights.push({
      severity: 'info',
      titleFr: 'En attente d’écritures comptables',
      titleAr: 'في انتظار تسجيل القيود المحاسبية',
      titleEn: 'Awaiting journal entries',
      detailFr:
        'Saisissez ou importez des pièces comptables dans le Livre Journal pour déclencher automatiquement le diagnostic financier et les ratios SCF.',
      detailAr:
        'قم بإدخال أو استيراد الوثائق المحاسبية ليتم حساب النسب المالية والتشخيص المالي تلقائياً.',
      detailEn:
        'Add or import accounting documents in the Journal to automatically compute financial ratios and diagnostics.',
    });
  } else {
    if (frng < 0) {
      insights.push({
        severity: 'critical',
        titleFr: 'Fonds de Roulement Net Global négatif',
        titleAr: 'رأس المال العامل الصافي سلبي',
        titleEn: 'Negative Net Working Capital (FRNG)',
        detailFr: `Les capitaux permanents (${capitauxPermanents.toLocaleString()} DZD) ne couvrent pas intégralement les actifs non courants (${actifsNonCourants.toLocaleString()} DZD). Envisagez un renforcement des fonds propres ou un financement LMT.`,
        detailAr: `الأموال الدائمة (${capitauxPermanents.toLocaleString()} دج) لا تغطي الأصول غير الجارية بالكامل.`,
        detailEn: `Permanent capital (${capitauxPermanents.toLocaleString()} DZD) does not fully cover non-current assets (${actifsNonCourants.toLocaleString()} DZD).`,
      });
    } else if (frng >= bfr) {
      insights.push({
        severity: 'healthy',
        titleFr: 'Équilibre financier structurel sain (FRNG ≥ BFR)',
        titleAr: 'توازن مالي هيكلي سليم',
        titleEn: 'Healthy Structural Balance (FRNG ≥ BFR)',
        detailFr: `Le FRNG (${frng.toLocaleString()} DZD) couvre le Besoin en Fonds de Roulement (${bfr.toLocaleString()} DZD), dégageant une trésorerie nette positive de ${tresorerieNette.toLocaleString()} DZD.`,
        detailAr: `رأس المال العامل يغطي احتياج رأس المال العامل ويحقق خزينة صافية إيجابية قدرها ${tresorerieNette.toLocaleString()} دج.`,
        detailEn: `FRNG covers working capital requirements, maintaining positive net cash of ${tresorerieNette.toLocaleString()} DZD.`,
      });
    }

    if (passifsCourants > 0 && currentRatio < 1.0) {
      insights.push({
        severity: 'critical',
        titleFr: 'Tension de liquidité à court terme',
        titleAr: 'ضغط في السيولة قصيرة الأجل',
        titleEn: 'Short-Term Liquidity Pressure',
        detailFr: `Le ratio de liquidité générale (${currentRatio.toFixed(2)}x) est inférieur à 1.00x. Accélérez le recouvrement clients (${dsoDays.toFixed(0)} j) ou échelonnez les dettes fournisseurs.`,
        detailAr: `نسبة السيولة العامة (${currentRatio.toFixed(2)}) أقل من 1.00، مما يستوجب تسريع تحصيل ديون الزبائن.`,
        detailEn: `Current ratio (${currentRatio.toFixed(2)}x) is below 1.00x. Consider accelerating receivables collection.`,
      });
    }

    if (chiffreAffaires > 0 && resultatNet < 0) {
      insights.push({
        severity: 'warning',
        titleFr: 'Résultat net déficitaire sur la période',
        titleAr: 'نتيجة صافية سلبية خلال الفترة',
        titleEn: 'Net Loss in Current Period',
        detailFr: `Le résultat net s'établit à ${resultatNet.toLocaleString()} DZD (marge nette ${netMarginPct.toFixed(1)}%). Vérifiez le poids des achats consommés et charges externes.`,
        detailAr: `النتيجة الصافية تبلغ ${resultatNet.toLocaleString()} دج بهامش صافي ${netMarginPct.toFixed(1)}%.`,
        detailEn: `Net income is ${resultatNet.toLocaleString()} DZD (${netMarginPct.toFixed(1)}% net margin). Review cost structure.`,
      });
    } else if (chiffreAffaires > 0 && netMarginPct >= 5) {
      insights.push({
        severity: 'healthy',
        titleFr: 'Rentabilité d’exploitation satisfaisante',
        titleAr: 'مردودية استغلال مرضية',
        titleEn: 'Healthy Operating Profitability',
        detailFr: `La marge nette atteint ${netMarginPct.toFixed(1)}% avec une CAF de ${capaciteAutofinancement.toLocaleString()} DZD.`,
        detailAr: `يبلغ هامش الربح الصافي ${netMarginPct.toFixed(1)}% مع قدرة تمويل ذاتي قدرها ${capaciteAutofinancement.toLocaleString()} دج.`,
        detailEn: `Net margin reached ${netMarginPct.toFixed(1)}% with cash flow capacity of ${capaciteAutofinancement.toLocaleString()} DZD.`,
      });
    }
  }

  return {
    ratios,
    aggregates: {
      totalActif,
      actifsNonCourants,
      actifsCourants,
      stocks,
      creancesClients,
      creancesTotales,
      disponibilites,
      capitauxPropres,
      capitauxPermanents,
      passifsNonCourants,
      dettesFinancieres,
      passifsCourants,
      dettesFournisseurs,
      chiffreAffaires,
      achatsConsommes,
      servicesExterieurs,
      valeurAjoutee,
      chargesPersonnel,
      ebe,
      dotationsAmortissements,
      resultatExploitation,
      resultatFinancier,
      resultatNet,
      capaciteAutofinancement,
      frng,
      bfr,
      tresorerieNette,
    },
    sigRows,
    expenseBreakdown,
    ratioCards,
    insights,
  };
}

/**
 * Fallback deterministic builder for all 17 Liasse Fiscale tables if Python engine has not yet responded.
 */
export function getLiasseTableRowsFallback(
  index: number,
  liasseData: LiasseData | null,
  analysis: FinancialAnalysisReport
): LiasseRowItem[] {
  const fromPython = liasseData?.tables?.[String(index)];
  if (Array.isArray(fromPython) && fromPython.length > 0) {
    return fromPython;
  }

  const a = analysis.aggregates;
  switch (index) {
    case 0:
      return [
        { ref: 'AA', label: 'Immobilisations incorporelles (net)', code: '20-280', amount: liasseData?.bilanActif?.AA ?? 0 },
        { ref: 'AB', label: 'Immobilisations corporelles & en cours (net)', code: '21/22/23', amount: liasseData?.bilanActif?.AB ?? a.actifsNonCourants },
        { ref: 'AC', label: 'Immobilisations financières (net)', code: '26/27', amount: liasseData?.bilanActif?.AC ?? 0 },
        { ref: 'AD', label: 'Stocks et en-cours (net)', code: '3-39', amount: a.stocks },
        { ref: 'AE', label: 'Clients, État & créances assimilées (net)', code: '41/4456', amount: a.creancesTotales },
        { ref: 'AF', label: 'Disponibilités (Banque / CCP / Caisse)', code: '5', amount: a.disponibilites },
        { ref: 'AG', label: "TOTAL DE L'ACTIF", isTotal: true, amount: a.totalActif },
      ];
    case 1:
      return [
        { ref: 'BA', label: 'Capital social & primes', code: '101/103/108', amount: liasseData?.bilanPassif?.BA ?? 0 },
        { ref: 'BB', label: 'Réserves & report à nouveau', code: '106/11', amount: liasseData?.bilanPassif?.BB ?? 0 },
        { ref: 'BC', label: "Résultat net de l'exercice", code: '12', amount: a.resultatNet },
        { ref: 'BD', label: 'Passifs non courants (emprunts, provisions)', code: '13/15/16/17', amount: a.passifsNonCourants },
        { ref: 'BE', label: 'Fournisseurs et comptes rattachés', code: '40', amount: a.dettesFournisseurs },
        { ref: 'BF', label: 'Dettes fiscales, sociales & autres', code: '42-48/519', amount: Math.max(0, a.passifsCourants - a.dettesFournisseurs) },
        { ref: 'BG', label: 'TOTAL DU PASSIF', isTotal: true, amount: liasseData?.bilanPassif?.BG ?? a.totalActif },
      ];
    case 2:
      return [
        { ref: 'RA', label: "Production / Chiffre d'affaires", code: '70-74', amount: a.chiffreAffaires },
        { ref: 'RB', label: 'Achats consommés', code: '60', amount: a.achatsConsommes },
        { ref: 'RC', label: 'Services extérieurs', code: '61/62', amount: a.servicesExterieurs },
        { ref: 'RF', label: 'Valeur ajoutée (VA)', isTotal: true, amount: a.valeurAjoutee },
        { ref: 'RD', label: 'Charges de personnel', code: '63', amount: a.chargesPersonnel },
        { ref: 'RG', label: "Excédent Brut d'Exploitation (EBE)", isTotal: true, amount: a.ebe },
        { ref: 'RH', label: 'RÉSULTAT NET', isTotal: true, amount: a.resultatNet },
      ];
    default:
      return [
        { ref: 'X1', label: 'Total Actif Net', code: 'AG', amount: a.totalActif },
        { ref: 'X2', label: "Chiffre d'Affaires HT", code: '70', amount: a.chiffreAffaires },
        { ref: 'XT', label: 'RÉSULTAT NET', isTotal: true, amount: a.resultatNet },
      ];
  }
}
