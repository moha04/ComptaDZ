import * as XLSX from 'xlsx';
import {
  CnrcFilingPackage,
  CnrcFinancialRow,
  CompanyProfile,
  DeclarationStatusEvent,
  DeclarationWorkflowStatus,
  EntryStatus,
  JournalEntry,
  LiasseData,
  RegulatoryRuleVersion,
  ValidationIssue,
} from '../types';
import { DEFAULT_REGULATORY_RULES, LEGAL_FORM_LABELS } from '../data/regulatoryCatalog';
import { resolveRuleForYear } from './applicabilityEngine';

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

interface BalMap {
  [code: string]: { debit: number; credit: number };
}

function accumulateBalances(entries: JournalEntry[], fiscalYear: string, upToYear: boolean): BalMap {
  const map: BalMap = {};
  const targetYear = Number(fiscalYear) || new Date().getFullYear();
  for (const entry of entries) {
    const entryYear = entry.date ? Number(entry.date.slice(0, 4)) : targetYear;
    if (upToYear) {
      if (entryYear > targetYear) continue;
    } else if (entry.date && !entry.date.startsWith(String(fiscalYear))) {
      continue;
    }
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

function sumBal(map: BalMap, prefixes: string[], mode: 'net_debit' | 'net_credit'): number {
  let total = 0;
  for (const [code, b] of Object.entries(map)) {
    if (!prefixes.some((p) => code.startsWith(p))) continue;
    total += mode === 'net_debit' ? b.debit - b.credit : b.credit - b.debit;
  }
  return round2(total);
}

function generatePvMinutesText(params: {
  entity: CompanyProfile;
  fiscalYear: string;
  agType: 'AGO' | 'DECISION_ASSOCIE_UNIQUE';
  agDate: string;
  agLocation: string;
  attendeesSummary: string;
  totalActif: number;
  chiffreAffaires: number;
  netResult: number;
  legalReserve5Pct: number;
  dividendsDistributed: number;
  carriedForward: number;
}): { pvMinutesFr: string; pvMinutesAr: string } {
  const {
    entity,
    fiscalYear,
    agType,
    agDate,
    agLocation,
    attendeesSummary,
    totalActif,
    chiffreAffaires,
    netResult,
    legalReserve5Pct,
    dividendsDistributed,
    carriedForward,
  } = params;

  const isUnique = agType === 'DECISION_ASSOCIE_UNIQUE';
  const fmt = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD`;
  const fmtAr = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} دج`;

  const pvMinutesFr = [
    isUnique
      ? `PROCÈS-VERBAL DES DÉCISIONS DE L'ASSOCIÉ UNIQUE`
      : `PROCÈS-VERBAL DE L'ASSEMBLÉE GÉNÉRALE ORDINAIRE ANNUELLE (AGO)`,
    `Entité : ${entity.name} (${entity.legalForm})`,
    `RC : ${entity.rc || 'N/A'} · NIF : ${entity.nif || 'N/A'} · Siège : ${entity.address}`,
    `Date de tenue : ${agDate} · Lieu : ${agLocation}`,
    `Participants / Organe : ${attendeesSummary}`,
    ``,
    `ORDRE DU JOUR :`,
    `1. Examen et approbation des comptes sociaux de l'exercice clos le 31/12/${fiscalYear} (Bilan et TCR SCF).`,
    `2. Affectation du résultat net de l'exercice ${fiscalYear}.`,
    `3. Quitus à la gérance / conseil d'administration et pouvoirs pour dépôt légal au CNRC (Sidjilcom) et publication au BOAL.`,
    ``,
    `PREMIÈRE RÉSOLUTION – APPROBATION DES COMPTES SOCIAUX :`,
    `${isUnique ? "L'Associé Unique approuve" : "L'Assemblée Générale Ordinaire approuve"} les comptes sociaux de l'exercice clos le 31/12/${fiscalYear} tels qu'arrêtés selon le Système Comptable Financier (SCF), faisant ressortir :`,
    `- Total du Bilan (Actif = Passif) : ${fmt(totalActif)}`,
    `- Chiffre d'Affaires / Production : ${fmt(chiffreAffaires)}`,
    `- Résultat Net de l'Exercice : ${fmt(netResult)}`,
    ``,
    `DEUXIÈME RÉSOLUTION – AFFECTATION DU RÉSULTAT :`,
    `${isUnique ? "L'Associé Unique décide" : "L'Assemblée décide"} d'affecter le résultat net de ${fmt(netResult)} comme suit :`,
    `- Dotation à la Réserve Légale (5%, Art. 721 Code de Commerce) : ${fmt(legalReserve5Pct)}`,
    `- Distribution de dividendes : ${fmt(dividendsDistributed)}`,
    `- Affectation au compte Report à Nouveau : ${fmt(carriedForward)}`,
    ``,
    `TROISIÈME RÉSOLUTION – QUITUS ET DÉPÔT LÉGAL CNRC :`,
    `Quitus entier et sans réserve est donné au représentant légal pour sa gestion au titre de l'exercice ${fiscalYear}. Tous pouvoirs sont conférés au porteur d'un original pour accomplir le dépôt légal des comptes sociaux auprès du CNRC (portail Sidjilcom) et la publicité légale au BOAL conformément à l'article 717 du Code de Commerce.`,
  ].join('\n');

  const pvMinutesAr = [
    isUnique
      ? `محضر قرارات الشريك الوحيد`
      : `محضر اجتماع الجمعية العامة العادية السنوية`,
    `المؤسسة: ${entity.name} (${entity.legalForm})`,
    `السجل التجاري: ${entity.rc || 'غير متوفر'} · رقم التعريف الجبائي: ${entity.nif || 'غير متوفر'}`,
    `المقر الاجتماعي: ${entity.address}`,
    `تاريخ الانعقاد: ${agDate} · المكان: ${agLocation}`,
    `الحضور: ${attendeesSummary}`,
    ``,
    `جدول الأعمال:`,
    `1. دراسة والمصادقة على الحسابات الاجتماعية للسنة المالية المختتمة في 31/12/${fiscalYear} (الميزانية وجدول حسابات النتائج).`,
    `2. تخصيص النتيجة الصافية للسنة المالية ${fiscalYear}.`,
    `3. إبراء ذمة المسير / مجلس الإدارة ومنح الصلاحيات للإيداع القانوني لدى المركز الوطني للسجل التجاري (CNRC) والنشر في النشرة الرسمية للإعلانات القانونية (BOAL).`,
    ``,
    `القرار الأول – المصادقة على الحسابات الاجتماعية:`,
    `${isUnique ? 'يصادق الشريك الوحيد' : 'تصادق الجمعية العامة العادية'} على الحسابات الاجتماعية للسنة المالية ${fiscalYear} المعدة وفق النظام المحاسبي المالي (SCF)، والتي تظهر:`,
    `- مجموع الميزانية (الأصول = الخصوم): ${fmtAr(totalActif)}`,
    `- رقم الأعمال السنوي: ${fmtAr(chiffreAffaires)}`,
    `- النتيجة الصافية للسنة المالية: ${fmtAr(netResult)}`,
    ``,
    `القرار الثاني – تخصيص النتيجة:`,
    `تخصيص النتيجة الصافية البالغة ${fmtAr(netResult)} كما يلي:`,
    `- الاحتياطي القانوني (5% طبقاً للمادة 721 من القانون التجاري): ${fmtAr(legalReserve5Pct)}`,
    `- الأرباح الموزعة: ${fmtAr(dividendsDistributed)}`,
    `- الترحيل من جديد: ${fmtAr(carriedForward)}`,
    ``,
    `القرار الثالث – إبراء الذمة والإيداع القانوني:`,
    `تمنح ${isUnique ? 'الشريك الوحيد' : 'الجمعية العامة'} إبراء الذمة الكامل للممثل القانوني عن تسييره للسنة المالية ${fiscalYear}، وتخول له كافة الصلاحيات لإيداع الحسابات الاجتماعية لدى المركز الوطني للسجل التجاري (بوابة Sidjilcom) طبقاً للمادة 717 من القانون التجاري.`,
  ].join('\n');

  return { pvMinutesFr, pvMinutesAr };
}

export function buildCnrcFilingPackage(params: {
  entity: CompanyProfile;
  fiscalYear: string;
  entries: JournalEntry[];
  liasseData?: LiasseData | null;
  rules?: RegulatoryRuleVersion[];
  existing?: CnrcFilingPackage | null;
  actor?: string;
}): CnrcFilingPackage {
  const {
    entity,
    fiscalYear,
    entries,
    liasseData = null,
    rules = DEFAULT_REGULATORY_RULES,
    existing = null,
    actor = 'system',
  } = params;

  const rule = resolveRuleForYear(rules, fiscalYear);
  const formMeta = LEGAL_FORM_LABELS[entity.legalForm];
  const isMoral = formMeta?.isCommercialPersonneMorale ?? false;
  const isBank =
    entity.legalForm === 'BANQUE_ETAB_FINANCIER' || entity.isBankOrFinancialInstitution === true;

  const estYear = entity.establishmentDate?.slice(0, 4);
  const firstYearNote =
    estYear && estYear === String(fiscalYear)
      ? ' (Attention : premier exercice social — vérifier exonération légale du 1er dépôt RC)'
      : '';

  const isSubjectToCnrc = isMoral;
  const applicabilityReason = isSubjectToCnrc
    ? `Société commerciale (${entity.legalForm}) dotée de la personnalité morale : dépôt annuel obligatoire au CNRC / Sidjilcom (Art. 717 Code de commerce)${firstYearNote}.`
    : `Forme juridique (${entity.legalForm}) non soumise au dépôt légal des comptes sociaux au CNRC.`;

  const bal = accumulateBalances(entries, fiscalYear, true);
  const pnl = accumulateBalances(entries, fiscalYear, false);

  // Bilan Actif components (SCF)
  const incBrut = Math.max(0, sumBal(bal, ['20'], 'net_debit'));
  const incAmort = Math.max(0, sumBal(bal, ['280', '290'], 'net_credit'));
  const incNet = round2(Math.max(0, incBrut - incAmort));

  const corpBrut = Math.max(0, sumBal(bal, ['21', '22', '23'], 'net_debit'));
  const corpAmort = Math.max(0, sumBal(bal, ['281', '282', '291', '292', '293'], 'net_credit'));
  const corpNet = round2(Math.max(0, corpBrut - corpAmort));

  const finBrut = Math.max(0, sumBal(bal, ['26', '27'], 'net_debit'));
  const finAmort = Math.max(0, sumBal(bal, ['296', '297'], 'net_credit'));
  const finNet = round2(Math.max(0, finBrut - finAmort));

  const totalNonCourantBrut = round2(incBrut + corpBrut + finBrut);
  const totalNonCourantAmort = round2(incAmort + corpAmort + finAmort);
  const totalNonCourantNet = round2(
    liasseData
      ? (liasseData.bilanActif.AA || 0) +
          (liasseData.bilanActif.AB || 0) +
          (liasseData.bilanActif.AC || 0)
      : incNet + corpNet + finNet
  );

  const stocksBrut = Math.max(0, sumBal(bal, ['30', '31', '32', '33', '34', '35', '37', '38'], 'net_debit'));
  const stocksAmort = Math.max(0, sumBal(bal, ['39'], 'net_credit'));
  const stocksNet = round2(liasseData ? liasseData.bilanActif.AD ?? Math.max(0, stocksBrut - stocksAmort) : Math.max(0, stocksBrut - stocksAmort));

  const clientsBrut = Math.max(0, sumBal(bal, ['411', '413', '416', '417', '418'], 'net_debit'));
  const clientsAmort = Math.max(0, sumBal(bal, ['491'], 'net_credit'));
  const clientsNet = round2(Math.max(0, clientsBrut - clientsAmort));
  const autresCreances = Math.max(
    0,
    sumBal(bal, ['409', '425', '441', '442', '444', '4456', '4458', '45', '462', '465', '467', '486'], 'net_debit')
  );
  const creancesNet = round2(liasseData ? liasseData.bilanActif.AE ?? clientsNet + autresCreances : clientsNet + autresCreances);

  const tresoActif = round2(
    liasseData
      ? liasseData.bilanActif.AF ??
          Math.max(
            0,
            sumBal(bal, ['50', '511', '512', '515', '517', '518', '52', '53', '54', '58'], 'net_debit') -
              Math.max(0, sumBal(bal, ['59'], 'net_credit'))
          )
      : Math.max(
          0,
          sumBal(bal, ['50', '511', '512', '515', '517', '518', '52', '53', '54', '58'], 'net_debit') -
            Math.max(0, sumBal(bal, ['59'], 'net_credit'))
        )
  );

  const totalCourantBrut = round2(stocksBrut + clientsBrut + autresCreances + tresoActif);
  const totalCourantAmort = round2(stocksAmort + clientsAmort);
  const totalCourantNet = round2(stocksNet + creancesNet + tresoActif);
  const totalActif = round2(totalNonCourantNet + totalCourantNet);

  const bilanActif: CnrcFinancialRow[] = [
    {
      ref: 'AA',
      codeScf: '20 / 280 / 290',
      labelFr: 'Immobilisations incorporelles',
      labelAr: 'التثبيتات المعنوية',
      brutN: incBrut,
      amortProvN: incAmort,
      netN: liasseData?.bilanActif.AA ?? incNet,
      netN1: 0,
    },
    {
      ref: 'AB',
      codeScf: '21-23 / 281-293',
      labelFr: 'Immobilisations corporelles & en cours',
      labelAr: 'التثبيتات العينية والجاري إنجازها',
      brutN: corpBrut,
      amortProvN: corpAmort,
      netN: liasseData?.bilanActif.AB ?? corpNet,
      netN1: 0,
    },
    {
      ref: 'AC',
      codeScf: '26-27 / 296-297',
      labelFr: 'Immobilisations financières',
      labelAr: 'التثبيتات المالية',
      brutN: finBrut,
      amortProvN: finAmort,
      netN: liasseData?.bilanActif.AC ?? finNet,
      netN1: 0,
    },
    {
      ref: 'ANC',
      codeScf: 'Cl. 2',
      labelFr: 'TOTAL ACTIF NON COURANT',
      labelAr: 'مجموع الأصول غير الجارية',
      brutN: totalNonCourantBrut,
      amortProvN: totalNonCourantAmort,
      netN: totalNonCourantNet,
      netN1: 0,
      isTotal: true,
    },
    {
      ref: 'AD',
      codeScf: '30-38 / 39',
      labelFr: 'Stocks et en-cours',
      labelAr: 'المخزونات والمنتجات قيد التنفيذ',
      brutN: stocksBrut,
      amortProvN: stocksAmort,
      netN: stocksNet,
      netN1: 0,
    },
    {
      ref: 'AE',
      codeScf: '41 / 4456 / 486',
      labelFr: 'Clients, impôts et emplois assimilés',
      labelAr: 'الزبائن والحسابات المدينة الأخرى',
      brutN: round2(clientsBrut + autresCreances),
      amortProvN: clientsAmort,
      netN: creancesNet,
      netN1: 0,
    },
    {
      ref: 'AF',
      codeScf: '50-54 / 58',
      labelFr: 'Disponibilités et assimilés',
      labelAr: 'الأموال الجاهزة وما يماثلها',
      brutN: tresoActif,
      amortProvN: 0,
      netN: tresoActif,
      netN1: 0,
    },
    {
      ref: 'ACOUR',
      codeScf: 'Cl. 3-5',
      labelFr: 'TOTAL ACTIF COURANT',
      labelAr: 'مجموع الأصول الجارية',
      brutN: totalCourantBrut,
      amortProvN: totalCourantAmort,
      netN: totalCourantNet,
      netN1: 0,
      isTotal: true,
    },
    {
      ref: 'AG',
      codeScf: 'ACTIF',
      labelFr: "TOTAL GÉNÉRAL DE L'ACTIF",
      labelAr: 'المجموع العام للأصول',
      brutN: round2(totalNonCourantBrut + totalCourantBrut),
      amortProvN: round2(totalNonCourantAmort + totalCourantAmort),
      netN: totalActif,
      netN1: 0,
      isTotal: true,
    },
  ];

  // TCR (Compte de Résultats)
  const caVentes = round2(liasseData ? liasseData.tcr.RA ?? sumBal(pnl, ['70', '71', '72', '73', '74'], 'net_credit') : sumBal(pnl, ['70', '71', '72', '73', '74'], 'net_credit'));
  const achatsCons = round2(liasseData ? liasseData.tcr.RB ?? sumBal(pnl, ['60'], 'net_debit') : sumBal(pnl, ['60'], 'net_debit'));
  const servExt = round2(liasseData ? liasseData.tcr.RC ?? sumBal(pnl, ['61', '62'], 'net_debit') : sumBal(pnl, ['61', '62'], 'net_debit'));
  const valeurAjoutee = round2(caVentes - achatsCons - servExt);
  const chgPers = round2(liasseData ? liasseData.tcr.RD ?? sumBal(pnl, ['63'], 'net_debit') : sumBal(pnl, ['63'], 'net_debit'));
  const impotsTaxes = round2(liasseData ? liasseData.tcr.RE ?? sumBal(pnl, ['64'], 'net_debit') : sumBal(pnl, ['64'], 'net_debit'));
  const ebe = round2(valeurAjoutee - chgPers - impotsTaxes);
  const autresProdOp = sumBal(pnl, ['75', '78', '79'], 'net_credit');
  const autresChgOp = sumBal(pnl, ['65'], 'net_debit');
  const dotations = sumBal(pnl, ['68'], 'net_debit');
  const resOp = round2(ebe + autresProdOp - autresChgOp - dotations);
  const resFin = round2(sumBal(pnl, ['76', '77'], 'net_credit') - sumBal(pnl, ['66', '67'], 'net_debit'));
  const ibsCharge = sumBal(pnl, ['69'], 'net_debit');
  const tcrNetResult = round2(liasseData ? liasseData.tcr.RH ?? resOp + resFin - ibsCharge : resOp + resFin - ibsCharge);

  const tcr: CnrcFinancialRow[] = [
    { ref: 'RA', codeScf: '70-74', labelFr: "Chiffre d'affaires & production de l'exercice", labelAr: 'رقم الأعمال وإنتاج السنة المالية', netN: caVentes, netN1: 0 },
    { ref: 'RB', codeScf: '60', labelFr: 'Achats consommés', labelAr: 'المشتريات المستهلكة', netN: achatsCons, netN1: 0 },
    { ref: 'RC', codeScf: '61-62', labelFr: 'Services extérieurs et autres consommations', labelAr: 'الخدمات الخارجية والاستهلاكات الأخرى', netN: servExt, netN1: 0 },
    { ref: 'RF', codeScf: 'VA', labelFr: "Valeur Ajoutée d'Exploitation", labelAr: 'القيمة المضافة للاستغلال', netN: valeurAjoutee, netN1: 0, isTotal: true },
    { ref: 'RD', codeScf: '63', labelFr: 'Charges de personnel', labelAr: 'أعباء المستخدمين', netN: chgPers, netN1: 0 },
    { ref: 'RE', codeScf: '64', labelFr: 'Impôts, taxes et versements assimilés', labelAr: 'الضرائب والرسوم والمدفوعات المماثلة', netN: impotsTaxes, netN1: 0 },
    { ref: 'RG', codeScf: 'EBE', labelFr: "Excédent Brut d'Exploitation", labelAr: 'إجمالي فائض الاستغلال', netN: ebe, netN1: 0, isTotal: true },
    { ref: 'RO', codeScf: '75/78-65/68', labelFr: 'Autres produits/charges op. & dotations amort.', labelAr: 'المنتوجات والأعباء العملياتية الأخرى والمخصصات', netN: round2(autresProdOp - autresChgOp - dotations), netN1: 0 },
    { ref: 'ROP', codeScf: 'EBIT', labelFr: 'Résultat Opérationnel', labelAr: 'النتيجة العملياتية', netN: resOp, netN1: 0, isTotal: true },
    { ref: 'RFIN', codeScf: '76-66', labelFr: 'Résultat Financier', labelAr: 'النتيجة المالية', netN: resFin, netN1: 0 },
    { ref: 'IBS', codeScf: '69', labelFr: 'Impôts exigibles et différés sur résultats', labelAr: 'الضرائب المستحقة على النتائج', netN: ibsCharge, netN1: 0 },
    { ref: 'RH', codeScf: '12', labelFr: "RÉSULTAT NET DE L'EXERCICE", labelAr: 'النتيجة الصافية للسنة المالية', netN: tcrNetResult, netN1: 0, isTotal: true },
  ];

  // Bilan Passif
  const capital = round2(liasseData ? liasseData.bilanPassif.BA ?? sumBal(bal, ['101', '103', '108'], 'net_credit') : sumBal(bal, ['101', '103', '108'], 'net_credit'));
  const reserves = round2(liasseData ? liasseData.bilanPassif.BB ?? sumBal(bal, ['104', '105', '106', '107', '11'], 'net_credit') : sumBal(bal, ['104', '105', '106', '107', '11'], 'net_credit'));
  const passifNetResult = round2(liasseData ? liasseData.bilanPassif.BC ?? tcrNetResult : tcrNetResult);
  const capitauxPropres = round2(capital + reserves + passifNetResult);
  const passifNonCourant = round2(liasseData ? liasseData.bilanPassif.BD ?? Math.max(0, sumBal(bal, ['13', '15', '16', '17'], 'net_credit')) : Math.max(0, sumBal(bal, ['13', '15', '16', '17'], 'net_credit')));
  const fournisseurs = round2(liasseData ? liasseData.bilanPassif.BE ?? Math.max(0, sumBal(bal, ['401', '403', '404', '405', '408'], 'net_credit')) : Math.max(0, sumBal(bal, ['401', '403', '404', '405', '408'], 'net_credit')));
  const autresDettesCour = round2(liasseData ? liasseData.bilanPassif.BF ?? Math.max(0, sumBal(bal, ['419', '421', '422', '428', '43', '442', '444', '4457', '447', '455', '457', '464', '467', '487', '519'], 'net_credit')) : Math.max(0, sumBal(bal, ['419', '421', '422', '428', '43', '442', '444', '4457', '447', '455', '457', '464', '467', '487', '519'], 'net_credit')));
  const totalPassifCourant = round2(fournisseurs + autresDettesCour);
  const totalPassif = round2(capitauxPropres + passifNonCourant + totalPassifCourant);

  const bilanPassif: CnrcFinancialRow[] = [
    { ref: 'BA', codeScf: '101/103/108', labelFr: 'Capital émis / Capital social', labelAr: 'رأس المال الصادر', netN: capital, netN1: 0 },
    { ref: 'BB', codeScf: '106 / 11', labelFr: 'Primes, réserves & report à nouveau', labelAr: 'العلاوات والاحتياطات والترحيل من جديد', netN: reserves, netN1: 0 },
    { ref: 'BC', codeScf: '12', labelFr: "Résultat net de l'exercice", labelAr: 'النتيجة الصافية للسنة المالية', netN: passifNetResult, netN1: 0 },
    { ref: 'BCP', codeScf: 'Cl. 1', labelFr: 'TOTAL CAPITAUX PROPRES', labelAr: 'مجموع رؤوس الأموال الخاصة', netN: capitauxPropres, netN1: 0, isTotal: true },
    { ref: 'BD', codeScf: '13/15/16/17', labelFr: 'Passifs non courants (Emprunts & provisions)', labelAr: 'الخصوم غير الجارية', netN: passifNonCourant, netN1: 0 },
    { ref: 'BE', codeScf: '40', labelFr: 'Fournisseurs et comptes rattachés', labelAr: 'الموردون والحسابات الملحقة', netN: fournisseurs, netN1: 0 },
    { ref: 'BF', codeScf: '42-48 / 519', labelFr: 'Impôts, dettes sociales & autres dettes courantes', labelAr: 'الضرائب والديون الجارية الأخرى', netN: autresDettesCour, netN1: 0 },
    { ref: 'BPC', codeScf: 'Cl. 4-5', labelFr: 'TOTAL PASSIF COURANT', labelAr: 'مجموع الخصوم الجارية', netN: totalPassifCourant, netN1: 0, isTotal: true },
    { ref: 'BG', codeScf: 'PASSIF', labelFr: 'TOTAL GÉNÉRAL DU PASSIF', labelAr: 'المجموع العام للخصوم', netN: totalPassif, netN1: 0, isTotal: true },
  ];

  // Profit allocation & PV
  const priorRetained = sumBal(bal, ['11'], 'net_credit');
  const legalReserve5Pct = passifNetResult > 0 ? round2(passifNetResult * 0.05) : 0;
  const dividendsDistributed = existing?.profitAllocation?.dividendsDistributed ?? 0;
  const carriedForward = round2(passifNetResult + priorRetained - legalReserve5Pct - dividendsDistributed);

  const agType = entity.legalForm === 'EURL' ? 'DECISION_ASSOCIE_UNIQUE' : 'AGO';
  const agDate = existing?.agDate || `${Number(fiscalYear) + 1}-06-15`;
  const agLocation = existing?.agLocation || entity.address || 'Siège social';
  const attendeesSummary =
    existing?.attendeesSummary ||
    (agType === 'DECISION_ASSOCIE_UNIQUE'
      ? `Associé Unique et Gérant de ${entity.name}`
      : `Associés / Actionnaires représentant 100% du capital social de ${entity.name}`);

  const { pvMinutesFr, pvMinutesAr } = generatePvMinutesText({
    entity,
    fiscalYear,
    agType,
    agDate,
    agLocation,
    attendeesSummary,
    totalActif,
    chiffreAffaires: caVentes,
    netResult: passifNetResult,
    legalReserve5Pct,
    dividendsDistributed,
    carriedForward,
  });

  // Conditional Bank-Specific Statements (ONLY for Banques & Établissements Financiers)
  const bankSpecificStatements = isBank
    ? {
        enabled: true,
        tft: [
          { ref: 'TFT1', codeScf: 'Flux Op.', labelFr: "Flux nets de trésorerie liés aux activités d'exploitation bancaire", labelAr: 'صافي تدفقات الخزينة من أنشطة الاستغلال البنكي', netN: round2(tcrNetResult + dotations), netN1: 0 },
          { ref: 'TFT2', codeScf: 'Flux Inv.', labelFr: "Flux nets de trésorerie liés aux opérations d'investissement", labelAr: 'صافي تدفقات الخزينة من عمليات الاستثمار', netN: round2(-totalNonCourantBrut), netN1: 0 },
          { ref: 'TFT3', codeScf: 'Flux Fin.', labelFr: 'Flux nets de trésorerie liés aux opérations de financement', labelAr: 'صافي تدفقات الخزينة من عمليات التمويل', netN: round2(capital + passifNonCourant), netN1: 0 },
          { ref: 'TFTT', codeScf: 'Tréso', labelFr: 'Trésorerie et équivalents à la clôture', labelAr: 'الخزينة وما يعادلها في نهاية السنة', netN: tresoActif, netN1: 0, isTotal: true },
        ],
        tvcp: [
          { ref: 'TV1', codeScf: '101', labelFr: 'Capital social émis', labelAr: 'رأس المال الصادر', netN: capital, netN1: 0 },
          { ref: 'TV2', codeScf: '106/11', labelFr: 'Réserves légales, réglementaires & report à nouveau', labelAr: 'الاحتياطات القانونية والتنظيمية', netN: reserves, netN1: 0 },
          { ref: 'TV3', codeScf: '12', labelFr: "Résultat net de l'exercice", labelAr: 'النتيجة الصافية', netN: passifNetResult, netN1: 0 },
          { ref: 'TVT', codeScf: 'CP', labelFr: 'Total Capitaux Propres à la clôture', labelAr: 'مجموع الأموال الخاصة', netN: capitauxPropres, netN1: 0, isTotal: true },
        ],
        horsBilan: [
          { ref: 'HB1', codeScf: '90', labelFr: 'Engagements de financement donnés (lignes de crédit)', labelAr: 'تعهدات التمويل الممنوحة', netN: 0, netN1: 0 },
          { ref: 'HB2', codeScf: '91', labelFr: 'Engagements de garantie donnés (cautions & avals)', labelAr: 'تعهدات الضمان الممنوحة', netN: 0, netN1: 0 },
          { ref: 'HB3', codeScf: '92', labelFr: 'Engagements et garanties reçus', labelAr: 'التعهدات والضمانات المستلمة', netN: 0, netN1: 0 },
        ],
        annexesNoteFr: `États réglementaires complémentaires Banque d'Algérie activés pour ${entity.name} (TFT, Tableau de variation des capitaux propres, Engagements Hors-Bilan et Annexe prudentielle).`,
        annexesNoteAr: `الكشوف التنظيمية التكميلية لبنك الجزائر مفعلة للمؤسسة المالية ${entity.name} (جدول تدفقات الخزينة، تغير الأموال الخاصة، وخارج الميزانية).`,
      }
    : undefined;

  // Reconciliation & compliance checks
  const reconciliationChecks: ValidationIssue[] = [];
  if (Math.abs(totalActif - totalPassif) > 1) {
    reconciliationChecks.push({
      code: 'CNRC_BILAN_UNBALANCED',
      field: 'bilanActif',
      message: `Déséquilibre Bilan : Total Actif (${totalActif.toLocaleString()} DZD) ≠ Total Passif (${totalPassif.toLocaleString()} DZD).`,
    });
  }
  if (Math.abs(tcrNetResult - passifNetResult) > 1) {
    reconciliationChecks.push({
      code: 'CNRC_TCR_MISMATCH',
      field: 'tcr',
      message: `Incohérence Résultat Net : TCR (${tcrNetResult.toLocaleString()} DZD) ≠ Passif BC (${passifNetResult.toLocaleString()} DZD).`,
    });
  }
  const draftCount = entries.filter((e) => e.status === EntryStatus.DRAFT).length;
  if (draftCount > 0) {
    reconciliationChecks.push({
      code: 'CNRC_DRAFT_ENTRIES',
      field: 'entries',
      message: `${draftCount} écriture(s) comptable(s) sont encore au statut Brouillon (à confirmer avant arrêté définitif).`,
    });
  }
  if (!entity.rc || !entity.nif) {
    reconciliationChecks.push({
      code: 'CNRC_MISSING_IDENTIFIERS',
      field: 'rc',
      message: 'Numéro de Registre de Commerce (RC) ou NIF manquant pour le dépôt Sidjilcom.',
    });
  }

  const initialStatus: DeclarationWorkflowStatus =
    existing?.status || (!isSubjectToCnrc ? 'Non applicable' : 'En préparation');
  const statusHistory: DeclarationStatusEvent[] =
    existing?.statusHistory && existing.statusHistory.length > 0
      ? existing.statusHistory
      : [
          {
            id: `evt_cnrc_${Date.now()}`,
            toStatus: initialStatus,
            changedBy: actor,
            changedAt: new Date().toISOString(),
            note: 'Génération des comptes sociaux CNRC (FR & AR) depuis le grand livre SCF.',
          },
        ];

  return {
    id: existing?.id || `cnrc_${entity.id}_${fiscalYear}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
    entityId: entity.id,
    fiscalYear: String(fiscalYear),
    legalForm: entity.legalForm,
    isSubjectToCnrc,
    applicabilityReason,
    status: initialStatus,
    agType,
    agDate,
    agLocation,
    attendeesSummary,
    bilanActif,
    bilanPassif,
    tcr,
    bankSpecificStatements,
    profitAllocation: {
      netResult: passifNetResult,
      priorRetained,
      legalReserve5Pct,
      dividendsDistributed,
      carriedForward,
    },
    pvMinutesFr,
    pvMinutesAr,
    reconciliationChecks,
    accountantApprovedBy: existing?.accountantApprovedBy,
    accountantApprovedAt: existing?.accountantApprovedAt,
    representativeApprovedBy: existing?.representativeApprovedBy,
    representativeApprovedAt: existing?.representativeApprovedAt,
    filingDate: existing?.filingDate,
    cnrcReceiptNumber: existing?.cnrcReceiptNumber,
    boalReference: existing?.boalReference,
    attachmentDocId: existing?.attachmentDocId,
    ruleVersion: rule.versionId,
    statusHistory,
  };
}

export function transitionCnrcStatus(
  pkg: CnrcFilingPackage,
  nextStatus: DeclarationWorkflowStatus,
  actor: string,
  options: {
    note?: string;
    filingDate?: string;
    cnrcReceiptNumber?: string;
    boalReference?: string;
    attachmentDocId?: string;
  } = {}
): { ok: true; updated: CnrcFilingPackage } | { ok: false; error: string } {
  const filingDate = options.filingDate ?? pkg.filingDate;
  const cnrcReceiptNumber = (options.cnrcReceiptNumber ?? pkg.cnrcReceiptNumber ?? '').trim();

  if (nextStatus === 'Déposée' && (!filingDate || !cnrcReceiptNumber)) {
    return {
      ok: false,
      error:
        "Le statut 'Déposée' CNRC exige la date de dépôt effective et le numéro de récépissé Sidjilcom / CNRC.",
    };
  }

  const now = new Date().toISOString();
  const event: DeclarationStatusEvent = {
    id: `evt_cnrc_${Date.now()}`,
    fromStatus: pkg.status,
    toStatus: nextStatus,
    changedBy: actor || 'utilisateur',
    changedAt: now,
    note: options.note || `Transition dossier CNRC vers ${nextStatus}`,
  };

  return {
    ok: true,
    updated: {
      ...pkg,
      status: nextStatus,
      ...(nextStatus === 'Déposée'
        ? {
            filingDate,
            cnrcReceiptNumber,
            boalReference: options.boalReference ?? pkg.boalReference,
            attachmentDocId: options.attachmentDocId ?? pkg.attachmentDocId,
          }
        : {}),
      statusHistory: [...(pkg.statusHistory || []), event],
    },
  };
}

export function exportCnrcToExcel(pkg: CnrcFilingPackage, entity: CompanyProfile): void {
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      pkg.bilanActif.map((r) => ({
        Ref: r.ref,
        SCF: r.codeScf,
        'Rubrique (FR)': r.labelFr,
        'البيان (AR)': r.labelAr,
        'Brut N (DZD)': r.brutN ?? r.netN,
        'Amort/Prov N': r.amortProvN ?? 0,
        'Net N (DZD)': r.netN,
        'Net N-1 (DZD)': r.netN1,
      }))
    ),
    'Bilan_Actif'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      pkg.bilanPassif.map((r) => ({
        Ref: r.ref,
        SCF: r.codeScf,
        'Rubrique (FR)': r.labelFr,
        'البيان (AR)': r.labelAr,
        'Net N (DZD)': r.netN,
        'Net N-1 (DZD)': r.netN1,
      }))
    ),
    'Bilan_Passif'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      pkg.tcr.map((r) => ({
        Ref: r.ref,
        SCF: r.codeScf,
        'Rubrique (FR)': r.labelFr,
        'البيان (AR)': r.labelAr,
        'Exercice N (DZD)': r.netN,
        'Exercice N-1 (DZD)': r.netN1,
      }))
    ),
    'TCR_Resultats'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      { Langue: 'Français (FR)', Contenu: pkg.pvMinutesFr },
      { Langue: 'العربية (AR)', Contenu: pkg.pvMinutesAr },
    ]),
    'PV_Assemblee'
  );

  if (pkg.bankSpecificStatements?.enabled) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet([
        ...pkg.bankSpecificStatements.tft,
        ...pkg.bankSpecificStatements.tvcp,
        ...pkg.bankSpecificStatements.horsBilan,
      ]),
      'Etats_Bancaires'
    );
  }

  XLSX.writeFile(wb, `CNRC_Comptes_Sociaux_${pkg.fiscalYear}_${entity.rc || entity.nif || 'DZ'}.xlsx`);
}
