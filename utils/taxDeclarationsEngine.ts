import * as XLSX from 'xlsx';
import {
  ApplicabilityState,
  CompanyProfile,
  Contact,
  DeclarationAdjustmentLine,
  DeclarationDefinition,
  DeclarationFieldMappingValue,
  DeclarationFrequency,
  DeclarationStatusEvent,
  DeclarationWorkflowStatus,
  JournalEntry,
  LiasseData,
  MonthlyPayrollRecord,
  RegulatoryRuleVersion,
  TaxDeclarationInstance,
  ValidationIssue,
} from '../types';
import {
  DEFAULT_DECLARATION_DEFINITIONS,
  DEFAULT_REGULATORY_RULES,
} from '../data/regulatoryCatalog';
import {
  UNCERTAIN_OBLIGATION_LABEL,
  evaluateEntityObligations,
  resolveRuleForYear,
} from './applicabilityEngine';

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function getQuarterMonths(quarter: string): string[] {
  switch (quarter.toUpperCase()) {
    case 'T1':
      return ['01', '02', '03'];
    case 'T2':
      return ['04', '05', '06'];
    case 'T3':
      return ['07', '08', '09'];
    case 'T4':
      return ['10', '11', '12'];
    default:
      return ['01', '02', '03'];
  }
}

function computePeriodDueDate(
  code: string,
  fiscalYear: string,
  periodType: DeclarationFrequency,
  periodKey: string
): string {
  const y = Number(fiscalYear) || new Date().getFullYear();
  if (periodType === 'mensuelle') {
    const parts = periodKey.split('-');
    const year = Number(parts[0]) || y;
    const month = Number(parts[1]) || 1;
    const nextMonth = month === 12 ? 1 : month + 1;
    const nextYear = month === 12 ? year + 1 : year;
    return `${nextYear}-${String(nextMonth).padStart(2, '0')}-20`;
  }
  if (periodType === 'trimestrielle') {
    const q = periodKey.includes('T4')
      ? 4
      : periodKey.includes('T3')
      ? 3
      : periodKey.includes('T2')
      ? 2
      : 1;
    if (q === 1) return `${y}-04-20`;
    if (q === 2) return `${y}-07-20`;
    if (q === 3) return `${y}-10-20`;
    return `${y + 1}-01-20`;
  }
  if (code === 'GN°12') return `${y}-06-30`;
  if (code === 'GN°12_BIS') return `${y + 1}-01-20`;
  if (code === 'CNRC_COMPTES_SOCIAUX') return `${y + 1}-07-31`;
  if (code === 'GN°8') return 'Sous 30 jours du début d’activité';
  if (code === 'TAXE_DOMICILIATION') return 'Avant domiciliation bancaire';
  if (code === 'IRG_FONCIER_PV') return 'Sous 30 jours de l’acte';
  return `${y + 1}-04-30`;
}

function formatPeriodLabel(
  fiscalYear: string,
  periodType: DeclarationFrequency,
  periodKey: string
): string {
  const monthNames = [
    'Janvier',
    'Février',
    'Mars',
    'Avril',
    'Mai',
    'Juin',
    'Juillet',
    'Août',
    'Septembre',
    'Octobre',
    'Novembre',
    'Décembre',
  ];
  if (periodType === 'mensuelle') {
    const [, m] = periodKey.split('-');
    const idx = Math.max(0, Math.min(11, (Number(m) || 1) - 1));
    return `${monthNames[idx]} ${fiscalYear}`;
  }
  if (periodType === 'trimestrielle') {
    const q = periodKey.split('-')[1] || 'T1';
    return `${q} · Exercice ${fiscalYear}`;
  }
  if (periodType === 'ponctuelle') {
    return `Ponctuelle · ${periodKey || fiscalYear}`;
  }
  return `Exercice annuel ${fiscalYear}`;
}

function filterEntriesForPeriod(
  entries: JournalEntry[],
  fiscalYear: string,
  periodType: DeclarationFrequency,
  periodKey: string
): JournalEntry[] {
  const cleanYear = String(fiscalYear).trim();
  const yearFiltered = entries.filter((e) => !e.date || e.date.startsWith(cleanYear));

  if (periodType === 'mensuelle') {
    const monthPart = periodKey.includes('-') ? periodKey.split('-')[1] : periodKey;
    const prefix = `${cleanYear}-${monthPart.padStart(2, '0')}`;
    return yearFiltered.filter((e) => (e.date || '').startsWith(prefix));
  }
  if (periodType === 'trimestrielle') {
    const qPart = periodKey.includes('-') ? periodKey.split('-')[1] : periodKey;
    const months = getQuarterMonths(qPart);
    return yearFiltered.filter((e) => {
      const m = (e.date || '').slice(5, 7);
      return months.includes(m);
    });
  }
  return yearFiltered;
}

function sumScf(
  entries: JournalEntry[],
  prefixes: string[],
  mode: 'debit' | 'credit' | 'net_debit' | 'net_credit'
): number {
  let total = 0;
  for (const entry of entries) {
    for (const line of entry.lines || []) {
      const code = (line.accountCode || '').replace(/\s+/g, '');
      if (!code || !prefixes.some((p) => code.startsWith(p))) continue;
      const d = Number(line.debit) || 0;
      const c = Number(line.credit) || 0;
      if (mode === 'debit') total += d;
      else if (mode === 'credit') total += c;
      else if (mode === 'net_debit') total += d - c;
      else total += c - d;
    }
  }
  return round2(total);
}

/**
 * Progressive Algerian IRG Annual Scale (CIDTA Art. 104 - LF 2022+)
 */
function computeProgressiveAnnualIrg(taxableAnnualIncome: number): number {
  const inc = Math.max(0, taxableAnnualIncome);
  if (inc <= 240_000) return 0;
  let tax = 0;
  const brackets: Array<[number, number, number]> = [
    [240_000, 480_000, 0.23],
    [480_000, 960_000, 0.27],
    [960_000, 1_920_000, 0.3],
    [1_920_000, 3_840_000, 0.33],
    [3_840_000, Number.POSITIVE_INFINITY, 0.35],
  ];
  for (const [low, high, rate] of brackets) {
    if (inc > low) {
      tax += (Math.min(inc, high) - low) * rate;
    }
  }
  return round2(tax);
}

function buildDefaultAdjustments(
  declarationCode: string,
  entries: JournalEntry[],
  rule: RegulatoryRuleVersion,
  existingManual: DeclarationAdjustmentLine[]
): DeclarationAdjustmentLine[] {
  const autoLines: DeclarationAdjustmentLine[] = [];

  if (declarationCode === 'GN°4' || declarationCode === 'GN°11' || declarationCode === 'GN°13') {
    const fines656 = sumScf(entries, ['656'], 'net_debit');
    if (fines656 > 0) {
      autoLines.push({
        id: 'auto_fines_656',
        type: 'reintegration',
        label: 'Amendes, pénalités et majorations fiscales non déductibles (656)',
        legalReference: 'CIDTA Art. 141-6°',
        amount: fines656,
        source: 'auto_rule',
      });
    }

    const ibs695 = sumScf(entries, ['695', '698'], 'net_debit');
    if (ibs695 > 0 && declarationCode === 'GN°4') {
      autoLines.push({
        id: 'auto_ibs_695',
        type: 'reintegration',
        label: 'Impôt sur les bénéfices des sociétés comptabilisé en charge (695)',
        legalReference: 'CIDTA Art. 141-4°',
        amount: ibs695,
        source: 'auto_rule',
      });
    }

    // Check cash payment ceiling > 1,000,000 DZD on Class 6 expenses
    let excessCashAmount = 0;
    for (const e of entries) {
      const cashCredit = (e.lines || [])
        .filter((l) => (l.accountCode || '').startsWith('53'))
        .reduce((acc, l) => acc + (Number(l.credit) || 0), 0);
      const hasClass6 = (e.lines || []).some((l) => (l.accountCode || '').startsWith('6'));
      if (hasClass6 && cashCredit > rule.cashCeilingDzd) {
        excessCashAmount += cashCredit;
      }
    }
    if (excessCashAmount > 0) {
      autoLines.push({
        id: 'auto_cash_ceiling',
        type: 'reintegration',
        label: `Charges payées en espèces excédant le plafond légal de ${rule.cashCeilingDzd.toLocaleString()} DZD`,
        legalReference: 'CIDTA Art. 169-1°',
        amount: round2(excessCashAmount),
        source: 'auto_rule',
      });
    }

    if (declarationCode === 'GN°11') {
      const remunExploitant634 = sumScf(entries, ['634'], 'net_debit');
      if (remunExploitant634 > 0) {
        autoLines.push({
          id: 'auto_exploitant_634',
          type: 'reintegration',
          label: "Rémunération de l'exploitant individuel non déductible en BIC (634)",
          legalReference: 'CIDTA Art. 18 & 141',
          amount: remunExploitant634,
          source: 'auto_rule',
        });
      }
    }

    const dividends761 = sumScf(entries, ['761', '754'], 'net_credit');
    if (dividends761 > 0 && declarationCode === 'GN°4') {
      autoLines.push({
        id: 'auto_dividends_761',
        type: 'deduction',
        label: 'Produits des participations / dividendes perçus (à vérifier exonération Art. 147 bis)',
        legalReference: 'CIDTA Art. 147 bis',
        amount: dividends761,
        source: 'auto_rule',
      });
    }
  }

  return [...autoLines, ...existingManual.filter((a) => a.source !== 'auto_rule')];
}

function makeField(
  partial: Omit<DeclarationFieldMappingValue, 'finalAmount'> & {
    existingOverride?: number | null;
  }
): DeclarationFieldMappingValue {
  const override =
    partial.existingOverride !== undefined ? partial.existingOverride : partial.manualOverride;
  const finalAmount =
    override !== undefined && override !== null && Number.isFinite(Number(override))
      ? round2(Number(override))
      : round2(partial.computedAmount);

  return {
    fieldCode: partial.fieldCode,
    labelFr: partial.labelFr,
    labelAr: partial.labelAr,
    sourceKind: partial.sourceKind,
    sourceRef: partial.sourceRef,
    formulaDescription: partial.formulaDescription,
    computedAmount: round2(partial.computedAmount),
    manualOverride: override ?? null,
    textValue: partial.textValue,
    finalAmount,
    isManualRequired: partial.isManualRequired,
    legalReference: partial.legalReference,
    validationNote: partial.validationNote,
  };
}

function buildSupplierG9Rows(entries: JournalEntry[], contacts: Contact[]) {
  const byKey = new Map<
    string,
    {
      name: string;
      nif: string;
      rc: string;
      address: string;
      ht: number;
      tva: number;
      ttc: number;
      invoiceRefs: string[];
    }
  >();

  for (const e of entries) {
    const tvaIn = (e.lines || [])
      .filter((l) => (l.accountCode || '').startsWith('4456'))
      .reduce((acc, l) => acc + ((Number(l.debit) || 0) - (Number(l.credit) || 0)), 0);
    if (Math.abs(tvaIn) < 0.01) continue;

    const auxLine = (e.lines || []).find((l) => (l.accountCode || '').startsWith('401'));
    const contactMatch = contacts.find(
      (c) =>
        c.type === 'supplier' &&
        ((auxLine?.auxiliaryCode && c.code === auxLine.auxiliaryCode) ||
          (e.documentMetadata?.nif && c.nif === e.documentMetadata.nif) ||
          (e.documentMetadata?.supplierOrClient &&
            c.name.toLowerCase() === e.documentMetadata.supplierOrClient.toLowerCase()))
    );

    const name =
      e.documentMetadata?.supplierOrClient ||
      auxLine?.auxiliaryName ||
      contactMatch?.name ||
      e.description.slice(0, 40) ||
      'Fournisseur non identifié';
    const nif = e.documentMetadata?.nif || contactMatch?.nif || '';
    const rc = e.documentMetadata?.rc || '';
    const ht = (e.lines || [])
      .filter((l) => /^(60|61|62|38|20|21)/.test(l.accountCode || ''))
      .reduce((acc, l) => acc + ((Number(l.debit) || 0) - (Number(l.credit) || 0)), 0);
    const ttc = round2(ht + tvaIn);

    const key = nif || name.toUpperCase();
    const prev = byKey.get(key) || {
      name,
      nif,
      rc,
      address: '',
      ht: 0,
      tva: 0,
      ttc: 0,
      invoiceRefs: [],
    };
    prev.ht = round2(prev.ht + ht);
    prev.tva = round2(prev.tva + tvaIn);
    prev.ttc = round2(prev.ttc + ttc);
    if (e.documentMetadata?.invoiceNumber) {
      prev.invoiceRefs.push(e.documentMetadata.invoiceNumber);
    }
    byKey.set(key, prev);
  }

  return Array.from(byKey.values());
}

function buildClientG3Rows(entries: JournalEntry[], contacts: Contact[]) {
  const byKey = new Map<
    string,
    {
      name: string;
      nif: string;
      rc: string;
      caHt: number;
      tva: number;
      ttc: number;
    }
  >();

  for (const e of entries) {
    const rev = (e.lines || [])
      .filter((l) => (l.accountCode || '').startsWith('70'))
      .reduce((acc, l) => acc + ((Number(l.credit) || 0) - (Number(l.debit) || 0)), 0);
    if (Math.abs(rev) < 0.01) continue;

    const tvaOut = (e.lines || [])
      .filter((l) => (l.accountCode || '').startsWith('4457'))
      .reduce((acc, l) => acc + ((Number(l.credit) || 0) - (Number(l.debit) || 0)), 0);

    const clientLine = (e.lines || []).find((l) => (l.accountCode || '').startsWith('411'));
    const contactMatch = contacts.find(
      (c) =>
        c.type === 'client' &&
        ((clientLine?.auxiliaryCode && c.code === clientLine.auxiliaryCode) ||
          (e.documentMetadata?.nif && c.nif === e.documentMetadata.nif) ||
          (e.documentMetadata?.supplierOrClient &&
            c.name.toLowerCase() === e.documentMetadata.supplierOrClient.toLowerCase()))
    );

    const name =
      e.documentMetadata?.supplierOrClient ||
      clientLine?.auxiliaryName ||
      contactMatch?.name ||
      'Client divers';
    const nif = e.documentMetadata?.nif || contactMatch?.nif || '';
    const rc = e.documentMetadata?.rc || '';
    const key = nif || name.toUpperCase();
    const prev = byKey.get(key) || { name, nif, rc, caHt: 0, tva: 0, ttc: 0 };
    prev.caHt = round2(prev.caHt + rev);
    prev.tva = round2(prev.tva + tvaOut);
    prev.ttc = round2(prev.ttc + rev + tvaOut);
    byKey.set(key, prev);
  }

  return Array.from(byKey.values());
}

export function computeTaxDeclarationInstance(params: {
  entity: CompanyProfile;
  declarationCode: string;
  fiscalYear: string;
  periodType?: DeclarationFrequency;
  periodKey: string;
  entries: JournalEntry[];
  contacts?: Contact[];
  payrollRecords?: MonthlyPayrollRecord[];
  liasseData?: LiasseData | null;
  definitions?: DeclarationDefinition[];
  rules?: RegulatoryRuleVersion[];
  existing?: TaxDeclarationInstance | null;
  actor?: string;
}): TaxDeclarationInstance {
  const {
    entity,
    declarationCode,
    fiscalYear,
    periodKey,
    entries,
    contacts = [],
    payrollRecords = [],
    liasseData = null,
    definitions = DEFAULT_DECLARATION_DEFINITIONS,
    rules = DEFAULT_REGULATORY_RULES,
    existing = null,
    actor = 'system',
  } = params;

  const def =
    definitions.find((d) => d.code === declarationCode) ||
    DEFAULT_DECLARATION_DEFINITIONS.find((d) => d.code === declarationCode);
  const periodType = params.periodType || def?.frequency || 'annuelle';
  const rule = resolveRuleForYear(rules, fiscalYear);

  const evaluations = evaluateEntityObligations(entity, {
    entries,
    definitions,
    rules,
  });
  const evalItem = evaluations.find((ev) => ev.declarationCode === declarationCode);
  const applicabilityState: ApplicabilityState = evalItem?.state || 'to_verify';
  const applicabilityMessage =
    evalItem?.statusLabel === UNCERTAIN_OBLIGATION_LABEL
      ? `${UNCERTAIN_OBLIGATION_LABEL}: ${(evalItem.missingConditions || []).join(' ')}`
      : (evalItem?.reasons || []).join(' ') || def?.requiredConditionsSummary || '';

  const periodEntries = filterEntriesForPeriod(entries, fiscalYear, periodType, periodKey);
  const annualEntries = filterEntriesForPeriod(entries, fiscalYear, 'annuelle', fiscalYear);

  const existingOverride = (fieldCode: string): number | null | undefined =>
    existing?.fields.find((f) => f.fieldCode === fieldCode)?.manualOverride;

  const adjustments = buildDefaultAdjustments(
    declarationCode,
    annualEntries,
    rule,
    existing?.adjustments || []
  );

  const totalReintegrations = round2(
    adjustments.filter((a) => a.type === 'reintegration').reduce((s, a) => s + Number(a.amount || 0), 0)
  );
  const totalDeductions = round2(
    adjustments.filter((a) => a.type === 'deduction').reduce((s, a) => s + Number(a.amount || 0), 0)
  );
  const totalCreditsAdj = round2(
    adjustments.filter((a) => a.type === 'credit').reduce((s, a) => s + Number(a.amount || 0), 0)
  );

  const fields: DeclarationFieldMappingValue[] = [];
  let detailRows: Array<Record<string, any>> | undefined = existing?.detailRows;
  const validationErrors: ValidationIssue[] = [];
  const validationWarnings: ValidationIssue[] = [];

  if (applicabilityState === 'to_verify') {
    validationWarnings.push({
      code: 'APPLICABILITY_TO_VERIFY',
      field: 'companyProfile',
      message: applicabilityMessage || UNCERTAIN_OBLIGATION_LABEL,
    });
  }

  let baseImposable = 0;
  let taxDue = 0;
  let creditsOrAdvances = 0;
  let netPayable = 0;
  let precompteOrCreditReportable = 0;

  switch (declarationCode) {
    case 'GN°8': {
      fields.push(
        makeField({
          fieldCode: 'G8-DENOM',
          labelFr: 'Dénomination / Raison sociale',
          labelAr: 'التسمية الاجتماعية',
          sourceKind: 'company_profile',
          sourceRef: 'entity.name',
          formulaDescription: 'Identité légale de l’entité',
          computedAmount: 0,
          textValue: entity.name,
          legalReference: 'CIDTA Art. 183',
        }),
        makeField({
          fieldCode: 'G8-FORME',
          labelFr: 'Forme juridique & NAE',
          labelAr: 'الشكل القانوني والنشاط',
          sourceKind: 'company_profile',
          sourceRef: 'entity.legalForm / mainActivity',
          formulaDescription: 'Classification juridique et code NAE principal',
          computedAmount: 0,
          textValue: `${entity.legalForm} · ${entity.mainActivity.code} (${entity.mainActivity.labelFr})`,
          legalReference: 'CIDTA Art. 183',
        }),
        makeField({
          fieldCode: 'G8-NIF-RC',
          labelFr: 'NIF / RC / NIS / AI',
          labelAr: 'رقم التعريف الجبائي والسجل التجاري',
          sourceKind: 'company_profile',
          sourceRef: 'entity.nif / rc / nis / ai',
          formulaDescription: 'Numéros d’identification fiscale et statistique',
          computedAmount: 0,
          textValue: `NIF: ${entity.nif || 'Manquant'} · RC: ${entity.rc || 'N/A'} · AI: ${entity.ai || 'N/A'}`,
          legalReference: 'CIDTA Art. 183',
        })
      );
      if (!entity.nif || !entity.establishmentDate) {
        validationErrors.push({
          code: 'G8_MISSING_ID',
          field: 'nif',
          message: 'NIF et date de début d’activité obligatoires pour le formulaire GN°8.',
        });
      }
      break;
    }

    case 'GN°50':
    case 'GN°50_JIBAYATIC': {
      const caImposable = sumScf(periodEntries, ['70', '74'], 'net_credit');
      const tvaCollectee = Math.max(0, sumScf(periodEntries, ['4457'], 'net_credit'));
      const tvaDeductible = Math.max(0, sumScf(periodEntries, ['4456'], 'net_debit'));
      const precompteAnterieur = 0;
      const irgSalaires = Math.max(0, sumScf(periodEntries, ['4421', '442'], 'net_credit'));
      const acomptesIbs = Math.max(0, sumScf(periodEntries, ['444'], 'net_debit'));
      const timbre = Math.max(0, sumScf(periodEntries, ['645', '447'], 'net_debit'));

      const fCa = makeField({
        fieldCode: 'G50-CA',
        labelFr: "Chiffre d'affaires imposable de la période (70)",
        labelAr: 'رقم الأعمال الخاضع للرسم',
        sourceKind: 'period_movement',
        sourceRef: '70 / 74',
        formulaDescription: 'Crédit net des comptes de ventes 70x du mois',
        computedAmount: caImposable,
        existingOverride: existingOverride('G50-CA'),
        legalReference: 'CTCA Art. 1 / CIDTA',
      });
      const fTvaCol = makeField({
        fieldCode: 'G50-TVAC',
        labelFr: `TVA Collectée (${rule.tvaRates.normal}% / ${rule.tvaRates.reduced}%)`,
        labelAr: 'الرسم على القيمة المضافة المحصل',
        sourceKind: 'period_movement',
        sourceRef: '4457',
        formulaDescription: 'Crédit net du compte 4457 de la période',
        computedAmount: tvaCollectee,
        existingOverride: existingOverride('G50-TVAC'),
        legalReference: 'CTCA Art. 8 & 21',
      });
      const fTvaDed = makeField({
        fieldCode: 'G50-TVAD',
        labelFr: 'TVA Déductible sur achats & immobilisations',
        labelAr: 'الرسم على القيمة المضافة القابل للاسترجاع',
        sourceKind: 'period_movement',
        sourceRef: '4456',
        formulaDescription: 'Débit net du compte 4456 (justifié par état G9)',
        computedAmount: tvaDeductible,
        existingOverride: existingOverride('G50-TVAD'),
        legalReference: 'CTCA Art. 29',
      });
      const fPrecompteAnt = makeField({
        fieldCode: 'G50-PREC-ANT',
        labelFr: 'Précompte de TVA reporté du mois précédent',
        labelAr: 'التسبيق المرحل للشهر السابق',
        sourceKind: 'manual',
        sourceRef: '44568',
        formulaDescription: 'Crédit de TVA antérieur non imputé (saisie manuelle ou report)',
        computedAmount: precompteAnterieur,
        existingOverride: existingOverride('G50-PREC-ANT'),
        isManualRequired: true,
        legalReference: 'CTCA Art. 30',
      });
      const tvaBalance = round2(fTvaCol.finalAmount - fTvaDed.finalAmount - fPrecompteAnt.finalAmount);
      const tvaNet = Math.max(0, tvaBalance);
      const precompteReport = Math.max(0, round2(-tvaBalance));

      const fIrgSal = makeField({
        fieldCode: 'G50-IRG-SAL',
        labelFr: 'IRG / Traitements & salaires retenu à la source',
        labelAr: 'الضريبة على الدخل الإجمالي للأجور',
        sourceKind: 'period_movement',
        sourceRef: '442 / 4421',
        formulaDescription: 'Retenues IRG sur salaires comptabilisées en 442',
        computedAmount: irgSalaires,
        existingOverride: existingOverride('G50-IRG-SAL'),
        legalReference: 'CIDTA Art. 75',
      });
      const fAcompte = makeField({
        fieldCode: 'G50-ACOMPTE-IBS',
        labelFr: 'Acomptes provisionnels IBS / Versement spontané',
        labelAr: 'التسبيقات على الحساب للضريبة على أرباح الشركات',
        sourceKind: 'period_movement',
        sourceRef: '444',
        formulaDescription: 'Acompte IBS exigible (20 mars / 20 juin / 20 novembre)',
        computedAmount: acomptesIbs,
        existingOverride: existingOverride('G50-ACOMPTE-IBS'),
        legalReference: 'CIDTA Art. 356',
      });
      const fTimbre = makeField({
        fieldCode: 'G50-TIMBRE',
        labelFr: 'Droits de timbre perçus (ventes espèces)',
        labelAr: 'حقوق الطابع الجبائي',
        sourceKind: 'period_movement',
        sourceRef: '645 / 447',
        formulaDescription: 'Droits de timbre comptabilisés sur encaissements espèces',
        computedAmount: timbre,
        existingOverride: existingOverride('G50-TIMBRE'),
        legalReference: 'Code du Timbre',
      });

      fields.push(fCa, fTvaCol, fTvaDed, fPrecompteAnt, fIrgSal, fAcompte, fTimbre);
      baseImposable = fCa.finalAmount;
      taxDue = round2(fTvaCol.finalAmount + fIrgSal.finalAmount + fAcompte.finalAmount + fTimbre.finalAmount);
      creditsOrAdvances = round2(fTvaDed.finalAmount + fPrecompteAnt.finalAmount);
      netPayable = round2(tvaNet + fIrgSal.finalAmount + fAcompte.finalAmount + fTimbre.finalAmount);
      precompteOrCreditReportable = precompteReport;

      // Cross check TAP LF 2024
      const tap642 = sumScf(periodEntries, ['642'], 'net_debit');
      if (rule.tapAbolished && tap642 > 0) {
        validationErrors.push({
          code: 'G50_TAP_ABOLISHED',
          field: '642',
          message: `Compte 642 (TAP) mouvementé (${tap642.toLocaleString()} DZD) alors que la TAP est supprimée depuis LF 2024.`,
        });
      }
      // Cross check G9 NIFs
      const g9Rows = buildSupplierG9Rows(periodEntries, contacts);
      const missingNif = g9Rows.filter((r) => !r.nif);
      if (fTvaDed.finalAmount > 0 && missingNif.length > 0) {
        validationWarnings.push({
          code: 'G50_G9_MISSING_NIF',
          field: 'G50-TVAD',
          message: `${missingNif.length} fournisseur(s) déductibles n'ont pas de NIF renseigné pour l'état G9.`,
        });
      }
      if (!entity.nif) {
        validationErrors.push({
          code: 'MISSING_COMPANY_NIF',
          field: 'nif',
          message: "Le NIF de l'entreprise est requis pour éditer la G50.",
        });
      }
      break;
    }

    case 'GN°50_TER': {
      const qPart = periodKey.includes('-') ? periodKey.split('-')[1] : 'T1';
      const qMonths = getQuarterMonths(qPart).map((m) => Number(m));
      const qPayroll = payrollRecords.filter(
        (p) =>
          p.entityId === entity.id &&
          String(p.fiscalYear) === String(fiscalYear) &&
          qMonths.includes(Number(p.month))
      );
      const payrollIrg = round2(qPayroll.reduce((s, r) => s + Number(r.irgWithheld || 0), 0));
      const payrollTaxable = round2(qPayroll.reduce((s, r) => s + Number(r.taxableSalary || 0), 0));
      const scfIrg = Math.max(0, sumScf(periodEntries, ['4421', '442'], 'net_credit'));
      const scfSalaries = Math.max(0, sumScf(periodEntries, ['631'], 'net_debit'));

      const fBase = makeField({
        fieldCode: 'G50TER-BASE',
        labelFr: 'Masse salariale imposable du trimestre',
        labelAr: 'وعاء الأجور الخاضعة للضريبة للثلاثي',
        sourceKind: payrollTaxable > 0 ? 'payroll' : 'period_movement',
        sourceRef: 'Livre de paie / 631',
        formulaDescription: 'Cumul trimestriel des salaires imposables versés aux salariés',
        computedAmount: payrollTaxable > 0 ? payrollTaxable : scfSalaries,
        existingOverride: existingOverride('G50TER-BASE'),
        legalReference: 'CIDTA Art. 75',
      });
      const fIrg = makeField({
        fieldCode: 'G50TER-IRG',
        labelFr: 'IRG retenu sur salaires du trimestre (G50 Ter)',
        labelAr: 'الاقتطاع الثلاثي للضريبة على الدخل للأجور',
        sourceKind: payrollIrg > 0 ? 'payroll' : 'period_movement',
        sourceRef: 'Paie / 442',
        formulaDescription: 'Somme des retenues IRG salaires du trimestre (échéance 20 M+1)',
        computedAmount: payrollIrg > 0 ? payrollIrg : scfIrg,
        existingOverride: existingOverride('G50TER-IRG'),
        legalReference: 'CIDTA Art. 75 & 129',
      });
      fields.push(fBase, fIrg);
      baseImposable = fBase.finalAmount;
      taxDue = fIrg.finalAmount;
      netPayable = fIrg.finalAmount;

      if (payrollIrg > 0 && scfIrg > 0 && Math.abs(payrollIrg - scfIrg) > 1) {
        validationWarnings.push({
          code: 'G50TER_PAYROLL_LEDGER_GAP',
          field: 'G50TER-IRG',
          message: `Écart entre IRG paie (${payrollIrg.toLocaleString()} DZD) et compte 442 (${scfIrg.toLocaleString()} DZD).`,
        });
      }
      break;
    }

    case 'GN°9': {
      const rows = buildSupplierG9Rows(periodEntries, contacts);
      detailRows = rows;
      const totalHt = round2(rows.reduce((s, r) => s + r.ht, 0));
      const totalTva = round2(rows.reduce((s, r) => s + r.tva, 0));
      const totalTtc = round2(rows.reduce((s, r) => s + r.ttc, 0));

      fields.push(
        makeField({
          fieldCode: 'G9-COUNT',
          labelFr: 'Nombre de fournisseurs listés',
          labelAr: 'عدد الموردين',
          sourceKind: 'period_movement',
          sourceRef: '401 + 4456',
          formulaDescription: 'Nombre de fournisseurs distincts avec TVA déductible',
          computedAmount: rows.length,
          legalReference: 'CTCA Art. 29',
        }),
        makeField({
          fieldCode: 'G9-HT',
          labelFr: 'Total achats & charges HT',
          labelAr: 'مجموع المشتريات خارج الرسم',
          sourceKind: 'period_movement',
          sourceRef: '60 / 61 / 62 / 38 / 2x',
          formulaDescription: 'Cumul des bases HT facturées par les fournisseurs',
          computedAmount: totalHt,
          legalReference: 'CTCA Art. 29',
        }),
        makeField({
          fieldCode: 'G9-TVA',
          labelFr: 'Total TVA déductible justifiée (G9)',
          labelAr: 'مجموع الرسم على القيمة المضافة المبرر',
          sourceKind: 'period_movement',
          sourceRef: '4456',
          formulaDescription: 'Doit concorder strictement avec la ligne TVA déductible du G50',
          computedAmount: totalTva,
          legalReference: 'CTCA Art. 29',
        }),
        makeField({
          fieldCode: 'G9-TTC',
          labelFr: 'Total achats TTC',
          labelAr: 'مجموع المشتريات مع كل الرسوم',
          sourceKind: 'formula',
          sourceRef: 'HT + TVA',
          formulaDescription: 'Total HT + Total TVA',
          computedAmount: totalTtc,
          legalReference: 'CTCA Art. 29',
        })
      );
      baseImposable = totalHt;
      creditsOrAdvances = totalTva;
      const missing = rows.filter((r) => !r.nif);
      if (missing.length > 0) {
        validationWarnings.push({
          code: 'G9_MISSING_SUPPLIER_NIF',
          field: 'detailRows',
          message: `${missing.length} ligne(s) fournisseur sans NIF : risque de rejet de la déduction TVA en cas de contrôle.`,
        });
      }
      break;
    }

    case 'GN°3':
    case 'GN°3_BIS': {
      const allRows = buildClientG3Rows(annualEntries, contacts);
      const rows = declarationCode === 'GN°3_BIS' ? allRows.slice(15) : allRows;
      detailRows = rows;
      const totalCa = round2(rows.reduce((s, r) => s + r.caHt, 0));
      const totalTva = round2(rows.reduce((s, r) => s + r.tva, 0));
      const totalTtc = round2(rows.reduce((s, r) => s + r.ttc, 0));
      const ledger70 = sumScf(annualEntries, ['70'], 'net_credit');

      fields.push(
        makeField({
          fieldCode: 'G3-CLIENTS',
          labelFr: 'Nombre de clients déclarés',
          labelAr: 'عدد الزبائن المصرح بهم',
          sourceKind: 'scf_account',
          sourceRef: '411 / 70',
          formulaDescription:
            declarationCode === 'GN°3_BIS'
              ? 'Intercalaires clients à partir du 16e client'
              : 'Clients B2B / ventes en gros de l’exercice',
          computedAmount: rows.length,
          legalReference: 'CIDTA Art. 224',
        }),
        makeField({
          fieldCode: 'G3-CAHT',
          labelFr: "Total Chiffre d'Affaires HT ventilé",
          labelAr: 'إجمالي رقم الأعمال خارج الرسم حسب الزبائن',
          sourceKind: 'scf_account',
          sourceRef: '70',
          formulaDescription: 'Somme du CA HT par client',
          computedAmount: totalCa,
          legalReference: 'CIDTA Art. 224',
        }),
        makeField({
          fieldCode: 'G3-TVA',
          labelFr: 'Total TVA facturée (4457)',
          labelAr: 'إجمالي الرسم على القيمة المضافة المفوتر',
          sourceKind: 'scf_account',
          sourceRef: '4457',
          formulaDescription: 'Somme TVA collectée par client',
          computedAmount: totalTva,
          legalReference: 'CIDTA Art. 224',
        }),
        makeField({
          fieldCode: 'G3-TTC',
          labelFr: 'Total Ventes TTC',
          labelAr: 'إجمالي المبيعات مع كل الرسوم',
          sourceKind: 'formula',
          sourceRef: 'CA + TVA',
          formulaDescription: 'Total HT + TVA',
          computedAmount: totalTtc,
          legalReference: 'CIDTA Art. 224',
        })
      );
      baseImposable = totalCa;
      taxDue = totalTva;
      if (declarationCode === 'GN°3' && Math.abs(totalCa - ledger70) > 1) {
        validationWarnings.push({
          code: 'G3_TURNOVER_RECONCILIATION_GAP',
          field: 'G3-CAHT',
          message: `Écart entre CA détaillé clients (${totalCa.toLocaleString()} DZD) et compte 70 (${ledger70.toLocaleString()} DZD).`,
        });
      }
      if (rows.some((r) => !r.nif)) {
        validationWarnings.push({
          code: 'G3_MISSING_CLIENT_NIF',
          field: 'detailRows',
          message: 'Certains clients n’ont pas de NIF/RC renseigné (sanction Art. 194 CIDTA possible).',
        });
      }
      break;
    }

    case 'GN°2': {
      const totalActif = liasseData?.summary?.totalActif ?? sumScf(annualEntries, ['2', '3', '41', '5'], 'net_debit');
      const caNet = liasseData?.summary?.chiffreAffaires ?? sumScf(annualEntries, ['70', '71', '72', '73', '74'], 'net_credit');
      const chargesTotal = round2(
        sumScf(annualEntries, ['60', '61', '62', '63', '64', '65', '66', '68'], 'net_debit')
      );
      const produitsTotal = round2(sumScf(annualEntries, ['70', '71', '72', '73', '74', '75', '76', '78'], 'net_credit'));
      const resComptable = liasseData?.summary?.resultatNet ?? round2(produitsTotal - chargesTotal);

      fields.push(
        makeField({
          fieldCode: 'G2-ACTIF',
          labelFr: 'Total Bilan Actif Net (Tableau 1)',
          labelAr: 'إجمالي الأصول الصافية',
          sourceKind: 'scf_account',
          sourceRef: 'Liasse Table 1 / Cl. 2-5',
          formulaDescription: 'Reprise automatique depuis le Bilan Actif SCF',
          computedAmount: totalActif,
          legalReference: 'SCF / Liasse GN°2',
        }),
        makeField({
          fieldCode: 'G2-CA',
          labelFr: "Chiffre d'Affaires & Production (TCR)",
          labelAr: 'رقم الأعمال والإنتاج السنوي',
          sourceKind: 'scf_account',
          sourceRef: 'Liasse Table 3 / 70-74',
          formulaDescription: 'Total produits d’exploitation du TCR',
          computedAmount: caNet,
          legalReference: 'SCF / Liasse GN°2',
        }),
        makeField({
          fieldCode: 'G2-RES-COMPT',
          labelFr: 'Résultat Net Comptable avant réintégrations',
          labelAr: 'النتيجة المحاسبية الصافية',
          sourceKind: 'scf_account',
          sourceRef: 'Liasse TCR / Cl.7 - Cl.6',
          formulaDescription: 'Résultat comptable issu des écritures validées',
          computedAmount: resComptable,
          legalReference: 'SCF / CIDTA Art. 151',
        }),
        makeField({
          fieldCode: 'G2-RES-FISC',
          labelFr: 'Résultat Fiscal Net (Tableau Passage ERA)',
          labelAr: 'النتيجة الجبائية الصافية',
          sourceKind: 'tax_adjustment',
          sourceRef: 'Résultat comptable + Réint. - Déduct.',
          formulaDescription: 'Passage extra-comptable sans modification des écritures',
          computedAmount: round2(resComptable + totalReintegrations - totalDeductions),
          legalReference: 'CIDTA Art. 140 & 141',
        })
      );
      baseImposable = round2(resComptable + totalReintegrations - totalDeductions);
      if (annualEntries.length === 0) {
        validationWarnings.push({
          code: 'G2_NO_ENTRIES',
          field: 'entries',
          message: "Aucune écriture comptable enregistrée pour l'exercice.",
        });
      }
      break;
    }

    case 'GN°4': {
      const produits = sumScf(annualEntries, ['70', '71', '72', '73', '74', '75', '76', '78'], 'net_credit');
      const charges = sumScf(annualEntries, ['60', '61', '62', '63', '64', '65', '66', '68', '69'], 'net_debit');
      const resComptable = round2(produits - charges);
      const caNet = sumScf(annualEntries, ['70'], 'net_credit');
      const acomptes444 = Math.max(0, sumScf(annualEntries, ['444'], 'net_debit'));

      // Determine IBS rate from NAE + rules
      const secActs = [entity.mainActivity, ...(entity.secondaryActivities || [])].filter(Boolean);
      const rates = new Set(secActs.map((a) => a.ibsRateEligibility));
      let ibsRate = rule.ibsRates.commerceAndServices;
      if (entity.mainActivity.ibsRateEligibility === 19) ibsRate = rule.ibsRates.production;
      else if (entity.mainActivity.ibsRateEligibility === 23) ibsRate = rule.ibsRates.intermediate;
      else if (entity.mainActivity.ibsRateEligibility === 26) ibsRate = rule.ibsRates.commerceAndServices;

      if (entity.anadeCnacAngemExempt || entity.taxRegime === 'EXONERE_TEMPORAIRE') {
        ibsRate = 0;
        validationWarnings.push({
          code: 'G4_EXEMPTION_APPLIED',
          field: 'G4-RATE',
          message: 'Exonération temporaire IBS activée (0%) : vérifier l’attestation d’exonération DGI valide.',
        });
      }
      if (rates.size > 1) {
        validationWarnings.push({
          code: 'G4_MIXED_NAE_RATES',
          field: 'mainActivity',
          message:
            'Activités multiples avec taux IBS distincts (19%/23%/26%) : une comptabilité analytique séparée est requise (CIDTA Art. 150).',
        });
      }

      const fResCompt = makeField({
        fieldCode: 'G4-RES-COMPT',
        labelFr: 'Résultat Comptable de l’exercice (Cl. 7 - Cl. 6)',
        labelAr: 'النتيجة المحاسبية للسنة المالية',
        sourceKind: 'scf_account',
        sourceRef: '7x - 6x',
        formulaDescription: 'Produits comptabilisés moins charges comptabilisées',
        computedAmount: resComptable,
        existingOverride: existingOverride('G4-RES-COMPT'),
        legalReference: 'SCF / CIDTA Art. 140',
      });
      const fReint = makeField({
        fieldCode: 'G4-REINT',
        labelFr: 'Réintégrations fiscales extra-comptables',
        labelAr: 'الاستردادات الجبائية',
        sourceKind: 'tax_adjustment',
        sourceRef: 'Tableau passage ERA',
        formulaDescription: 'Amendes 656, IBS 695, espèces > plafond, réintégrations manuelles',
        computedAmount: totalReintegrations,
        existingOverride: existingOverride('G4-REINT'),
        legalReference: 'CIDTA Art. 141 & 169',
      });
      const fDed = makeField({
        fieldCode: 'G4-DEDUCT',
        labelFr: 'Déductions fiscales extra-comptables & déficits antérieurs',
        labelAr: 'التخفيضات الجبائية والعجز السابق',
        sourceKind: 'tax_adjustment',
        sourceRef: 'Tableau passage ERA',
        formulaDescription: 'Déficits reportables (max 4 ans) & produits exonérés',
        computedAmount: totalDeductions,
        existingOverride: existingOverride('G4-DEDUCT'),
        legalReference: 'CIDTA Art. 147 & 147 bis',
      });
      const fRate = makeField({
        fieldCode: 'G4-RATE',
        labelFr: `Taux IBS applicable (${entity.mainActivity.sectorCategory})`,
        labelAr: 'معدل الضريبة على أرباح الشركات المطبق (%)',
        sourceKind: 'company_profile',
        sourceRef: `NAE ${entity.mainActivity.code}`,
        formulaDescription: '19% Production/BTPH/Tourisme · 23% Intermédiaire · 26% Commerce/Services',
        computedAmount: ibsRate,
        existingOverride: existingOverride('G4-RATE'),
        legalReference: 'CIDTA Art. 150',
      });
      const resultatFiscal = round2(fResCompt.finalAmount + fReint.finalAmount - fDed.finalAmount);
      const ibsBrut = resultatFiscal > 0 ? round2((resultatFiscal * fRate.finalAmount) / 100) : 0;
      // Minimum IBS perception (CIDTA Art. 356 bis / minimum 10 000 DZD)
      const ibsLiquide = entity.anadeCnacAngemExempt ? 0 : Math.max(10_000, ibsBrut);
      const fIbsBrut = makeField({
        fieldCode: 'G4-IBS-BRUT',
        labelFr: 'IBS Liquidé (minimum légal 10 000 DZD hors exonération)',
        labelAr: 'الضريبة المستحقة على أرباح الشركات',
        sourceKind: 'formula',
        sourceRef: 'max(10 000, Résultat Fiscal × Taux)',
        formulaDescription: `Base ${resultatFiscal.toLocaleString()} × ${fRate.finalAmount}% (CA ${caNet.toLocaleString()})`,
        computedAmount: ibsLiquide,
        existingOverride: existingOverride('G4-IBS-BRUT'),
        legalReference: 'CIDTA Art. 150 & 356 bis',
      });
      const fAcomptes = makeField({
        fieldCode: 'G4-ACOMPTES',
        labelFr: 'Acomptes IBS déjà versés (444) + Crédits GN°5',
        labelAr: 'التسبيقات المدفوعة والقروض الضريبية',
        sourceKind: 'scf_account',
        sourceRef: '444 + Crédits GN°5',
        formulaDescription: 'Somme des acomptes provisionnels et crédits imputables',
        computedAmount: round2(acomptes444 + totalCreditsAdj),
        existingOverride: existingOverride('G4-ACOMPTES'),
        legalReference: 'CIDTA Art. 356',
      });

      fields.push(fResCompt, fReint, fDed, fRate, fIbsBrut, fAcomptes);
      baseImposable = resultatFiscal;
      taxDue = fIbsBrut.finalAmount;
      creditsOrAdvances = fAcomptes.finalAmount;
      const diff = round2(taxDue - creditsOrAdvances);
      netPayable = Math.max(0, diff);
      precompteOrCreditReportable = Math.max(0, round2(-diff));
      break;
    }

    case 'GN°5': {
      const avoirs761 = sumScf(annualEntries, ['761', '754'], 'net_credit');
      const acomptes444 = Math.max(0, sumScf(annualEntries, ['444'], 'net_debit'));
      fields.push(
        makeField({
          fieldCode: 'G5-BASE-DIV',
          labelFr: 'Revenus ouvrant droit à crédit / avoir fiscal',
          labelAr: 'المداخيل المانحة للقرض الضريبي',
          sourceKind: 'scf_account',
          sourceRef: '761 / 754',
          formulaDescription: 'Dividendes et revenus mobiliers soumis à retenue préalable',
          computedAmount: avoirs761,
          existingOverride: existingOverride('G5-BASE-DIV'),
          legalReference: 'CIDTA Art. 147 bis / Série G n° 5',
        }),
        makeField({
          fieldCode: 'G5-CREDITS',
          labelFr: 'Montant des crédits / retenues imputables sur GN°4',
          labelAr: 'مبلغ القرض الضريبي القابل للخصم',
          sourceKind: 'scf_account',
          sourceRef: '444 / Attestations',
          formulaDescription: 'Avoirs fiscaux et crédits justifiés par attestation',
          computedAmount: round2(acomptes444 + totalCreditsAdj),
          existingOverride: existingOverride('G5-CREDITS'),
          legalReference: 'CIDTA · Série G n° 5',
        })
      );
      baseImposable = fields[0].finalAmount;
      creditsOrAdvances = fields[1].finalAmount;
      break;
    }

    case 'GN°11':
    case 'GN°13':
    case 'GN°15': {
      const caNet = sumScf(annualEntries, ['70', '74', '75'], 'net_credit');
      const charges = sumScf(annualEntries, ['60', '61', '62', '63', '64', '65', '66', '68'], 'net_debit');
      const resCompt = round2(caNet - charges);
      const beneficeFiscal = Math.max(0, round2(resCompt + totalReintegrations - totalDeductions));

      fields.push(
        makeField({
          fieldCode: `${declarationCode}-RECETTES`,
          labelFr:
            declarationCode === 'GN°13'
              ? 'Recettes professionnelles encaissées (BNC)'
              : declarationCode === 'GN°15'
              ? 'Produits agricoles de l’exercice'
              : "Chiffre d'affaires et produits (BIC)",
          labelAr: 'الإيرادات ورقم الأعمال السنوي',
          sourceKind: 'scf_account',
          sourceRef: '70 / 74 / 75',
          formulaDescription: 'Total des produits d’exploitation comptabilisés',
          computedAmount: caNet,
          existingOverride: existingOverride(`${declarationCode}-RECETTES`),
          legalReference: declarationCode === 'GN°13' ? 'CIDTA Art. 28' : 'CIDTA Art. 18',
        }),
        makeField({
          fieldCode: `${declarationCode}-CHARGES`,
          labelFr: 'Dépenses et charges professionnelles déductibles',
          labelAr: 'النفقات والأعباء المهنية القابلة للخصم',
          sourceKind: 'scf_account',
          sourceRef: '60..68',
          formulaDescription: 'Charges d’exploitation hors réintégrations fiscales',
          computedAmount: charges,
          existingOverride: existingOverride(`${declarationCode}-CHARGES`),
          legalReference: 'CIDTA Art. 141',
        }),
        makeField({
          fieldCode: `${declarationCode}-BENEF`,
          labelFr: 'Bénéfice fiscal net catégoriel (à reporter sur GN°1)',
          labelAr: 'الربح الجبائي الصافي',
          sourceKind: 'tax_adjustment',
          sourceRef: 'Produits - Charges + Réint. - Déduct.',
          formulaDescription: 'Résultat fiscal reporté sur la déclaration globale GN°1',
          computedAmount: beneficeFiscal,
          existingOverride: existingOverride(`${declarationCode}-BENEF`),
          legalReference: 'CIDTA Art. 18 / 28 / 35',
        })
      );
      baseImposable = fields[2].finalAmount;
      taxDue = computeProgressiveAnnualIrg(baseImposable);
      netPayable = taxDue;
      break;
    }

    case 'GN°1': {
      const caNet = sumScf(annualEntries, ['70', '74', '75'], 'net_credit');
      const charges = sumScf(annualEntries, ['60', '61', '62', '63', '64', '65', '66', '68'], 'net_debit');
      const benefNet = Math.max(0, round2(caNet - charges + totalReintegrations - totalDeductions));
      const fBase = makeField({
        fieldCode: 'G1-REVENU-GLOBAL',
        labelFr: 'Revenu global net imposable (BIC / BNC / Agricole / Foncier)',
        labelAr: 'الدخل الإجمالي الصافي الخاضع للضريبة',
        sourceKind: 'scf_account',
        sourceRef: 'GN°11 / GN°13 / GN°15',
        formulaDescription: 'Cumul des revenus nets catégoriels déclarés',
        computedAmount: benefNet,
        existingOverride: existingOverride('G1-REVENU-GLOBAL'),
        legalReference: 'CIDTA Art. 85 & 99',
      });
      const irgBareme = computeProgressiveAnnualIrg(fBase.finalAmount);
      const fIrg = makeField({
        fieldCode: 'G1-IRG-BAREME',
        labelFr: 'IRG annuel liquidé (Barème progressif Art. 104 CIDTA)',
        labelAr: 'الضريبة السنوية على الدخل الإجمالي (السلم التصاعدي)',
        sourceKind: 'formula',
        sourceRef: 'CIDTA Art. 104',
        formulaDescription: 'Tranches 0% / 23% / 27% / 30% / 33% / 35%',
        computedAmount: irgBareme,
        existingOverride: existingOverride('G1-IRG-BAREME'),
        legalReference: 'CIDTA Art. 104',
      });
      const fRetenues = makeField({
        fieldCode: 'G1-CREDITS',
        labelFr: 'Acomptes & retenues à la source déjà acquittés',
        labelAr: 'التسبيقات والاقتطاعات المدفوعة مسبقاً',
        sourceKind: 'manual',
        sourceRef: '444 / Attestations',
        formulaDescription: 'Imputation des acomptes provisionnels et crédits IRG',
        computedAmount: totalCreditsAdj,
        existingOverride: existingOverride('G1-CREDITS'),
        isManualRequired: true,
        legalReference: 'CIDTA Art. 355',
      });
      fields.push(fBase, fIrg, fRetenues);
      baseImposable = fBase.finalAmount;
      taxDue = fIrg.finalAmount;
      creditsOrAdvances = fRetenues.finalAmount;
      netPayable = Math.max(0, round2(taxDue - creditsOrAdvances));
      precompteOrCreditReportable = Math.max(0, round2(creditsOrAdvances - taxDue));
      break;
    }

    case 'GN°12':
    case 'GN°12_BIS': {
      const caComptable = sumScf(annualEntries, ['70', '74'], 'net_credit');
      const caBaseDefault =
        declarationCode === 'GN°12'
          ? Number(entity.estimatedCurrentTurnover ?? (caComptable > 0 ? caComptable : entity.previousYearTurnover ?? 0))
          : Number(caComptable > 0 ? caComptable : entity.previousYearTurnover ?? 0);

      const isAutoEnt = entity.legalForm === 'AUTO_ENTREPRENEUR';
      const threshold = isAutoEnt
        ? rule.ifuThresholdAutoEntrepreneur
        : rule.ifuThresholdStandard;
      const ifuRate = isAutoEnt
        ? 0.5
        : entity.mainActivity.sectorCategory === 'services' ||
          entity.mainActivity.sectorCategory === 'professional_bnc'
        ? rule.ifuRateServices
        : rule.ifuRateGoods;

      const fCa = makeField({
        fieldCode: `${declarationCode}-CA`,
        labelFr:
          declarationCode === 'GN°12'
            ? "Chiffre d'affaires prévisionnel déclaré (G12)"
            : "Chiffre d'affaires définitif réellement réalisé (G12 Bis)",
        labelAr:
          declarationCode === 'GN°12'
            ? 'رقم الأعمال التقديري (ج 12)'
            : 'رقم الأعمال النهائي المحقق (ج 12 مكرر)',
        sourceKind: declarationCode === 'GN°12' ? 'company_profile' : 'scf_account',
        sourceRef: declarationCode === 'GN°12' ? 'entity.estimatedCurrentTurnover' : '70 / Registre recettes',
        formulaDescription: `Base IFU comparée au seuil légal de ${threshold.toLocaleString()} DZD`,
        computedAmount: caBaseDefault,
        existingOverride: existingOverride(`${declarationCode}-CA`),
        legalReference: 'CIDTA Art. 282 bis à quater',
      });
      const fRate = makeField({
        fieldCode: `${declarationCode}-RATE`,
        labelFr: `Taux IFU applicable (${isAutoEnt ? 'Auto-entrepreneur' : entity.mainActivity.sectorCategory})`,
        labelAr: 'معدل الضريبة الجزافية الوحيدة (%)',
        sourceKind: 'company_profile',
        sourceRef: 'CIDTA Art. 282 sexies',
        formulaDescription: '5% Production/Ventes · 12% Services · 0,5% Auto-entrepreneur',
        computedAmount: ifuRate,
        existingOverride: existingOverride(`${declarationCode}-RATE`),
        legalReference: 'CIDTA Art. 282 sexies',
      });
      const rawTax = round2((fCa.finalAmount * fRate.finalAmount) / 100);
      const ifuLiquide = entity.anadeCnacAngemExempt
        ? 0
        : Math.max(rule.ifuMinimumTax, rawTax);
      const fTax = makeField({
        fieldCode: `${declarationCode}-TAX`,
        labelFr: `Montant IFU liquidé (minimum ${rule.ifuMinimumTax.toLocaleString()} DZD)`,
        labelAr: 'مبلغ الضريبة الجزافية الوحيدة المستحق',
        sourceKind: 'formula',
        sourceRef: `max(${rule.ifuMinimumTax}, CA × Taux)`,
        formulaDescription: 'Montant brut comparé au minimum d’imposition annuel',
        computedAmount: ifuLiquide,
        existingOverride: existingOverride(`${declarationCode}-TAX`),
        legalReference: 'CIDTA Art. 282 septies',
      });
      const fPaid = makeField({
        fieldCode: `${declarationCode}-PAID`,
        labelFr:
          declarationCode === 'GN°12_BIS'
            ? 'IFU prévisionnel déjà acquitté sur G12'
            : 'Fractionnements ou acomptes déjà versés',
        labelAr: 'المبالغ المسددة مسبقاً',
        sourceKind: 'manual',
        sourceRef: 'Quittances G12 / 447',
        formulaDescription: 'À imputer pour déterminer le complément définitif G12 Bis',
        computedAmount: totalCreditsAdj,
        existingOverride: existingOverride(`${declarationCode}-PAID`),
        isManualRequired: declarationCode === 'GN°12_BIS',
        legalReference: 'CIDTA Art. 282 quater',
      });

      fields.push(fCa, fRate, fTax, fPaid);
      baseImposable = fCa.finalAmount;
      taxDue = fTax.finalAmount;
      creditsOrAdvances = fPaid.finalAmount;
      netPayable = Math.max(0, round2(taxDue - creditsOrAdvances));
      precompteOrCreditReportable = Math.max(0, round2(creditsOrAdvances - taxDue));

      if (fCa.finalAmount > threshold) {
        validationErrors.push({
          code: 'IFU_THRESHOLD_EXCEEDED',
          field: `${declarationCode}-CA`,
          message: `Chiffre d'affaires (${fCa.finalAmount.toLocaleString()} DZD) supérieur au seuil légal IFU (${threshold.toLocaleString()} DZD) : bascule obligatoire vers le Régime Réel.`,
        });
      }
      break;
    }

    case 'TAXE_DOMICILIATION': {
      const importPurchases = sumScf(periodEntries, ['38', '600', '601', '61', '62'], 'net_debit');
      const fBase = makeField({
        fieldCode: 'DOM-BASE',
        labelFr: 'Montant des factures domiciliées à l’importation',
        labelAr: 'قيمة فواتير الاستيراد الموطنة بنكياً',
        sourceKind: 'period_movement',
        sourceRef: 'Opérations import',
        formulaDescription: 'Base domiciliée (biens vs services)',
        computedAmount: entity.hasImports ? importPurchases : 0,
        existingOverride: existingOverride('DOM-BASE'),
        isManualRequired: true,
        legalReference: 'Loi de Finances · Taxe domiciliation bancaire',
      });
      const fRate = makeField({
        fieldCode: 'DOM-RATE',
        labelFr: 'Taux taxe de domiciliation (0,5% biens / 4% services)',
        labelAr: 'نسبة رسم التوطين البنكي (%)',
        sourceKind: 'manual',
        sourceRef: 'Tarif LF',
        formulaDescription: 'Taux applicable selon nature d’importation',
        computedAmount: 0.5,
        existingOverride: existingOverride('DOM-RATE'),
        legalReference: 'Lois de Finances',
      });
      const taxDom = round2((fBase.finalAmount * fRate.finalAmount) / 100);
      fields.push(fBase, fRate);
      baseImposable = fBase.finalAmount;
      taxDue = taxDom;
      netPayable = taxDom;
      break;
    }

    case 'TAXE_FORMATION_APPRENTISSAGE': {
      const payrollMass = sumScf(annualEntries, ['631'], 'net_debit');
      const fMass = makeField({
        fieldCode: 'TFA-MASS',
        labelFr: 'Masse salariale brute annuelle soumise (631)',
        labelAr: 'الكتلة الأجرية السنوية الخام',
        sourceKind: 'scf_account',
        sourceRef: '631',
        formulaDescription: 'Cumul annuel des rémunérations du personnel',
        computedAmount: payrollMass,
        existingOverride: existingOverride('TFA-MASS'),
        legalReference: 'Loi 90-30 / Lois de Finances',
      });
      const fForm = makeField({
        fieldCode: 'TFA-1PCT-FORM',
        labelFr: 'Contribution formation professionnelle (1%)',
        labelAr: 'مساهمة التكوين المهني (1%)',
        sourceKind: 'formula',
        sourceRef: '1% × 631',
        formulaDescription: '1% de la masse salariale moins dépenses de formation justifiées',
        computedAmount: round2(fMass.finalAmount * 0.01),
        existingOverride: existingOverride('TFA-1PCT-FORM'),
        legalReference: 'LF · Taxe Formation',
      });
      const fApp = makeField({
        fieldCode: 'TFA-1PCT-APP',
        labelFr: "Taxe d'apprentissage (1%)",
        labelAr: 'رسم التمهين (1%)',
        sourceKind: 'formula',
        sourceRef: '1% × 631',
        formulaDescription: '1% moins effort légal d’apprentissage',
        computedAmount: round2(fMass.finalAmount * 0.01),
        existingOverride: existingOverride('TFA-1PCT-APP'),
        legalReference: 'LF · Taxe Apprentissage',
      });
      fields.push(fMass, fForm, fApp);
      baseImposable = fMass.finalAmount;
      taxDue = round2(fForm.finalAmount + fApp.finalAmount);
      netPayable = taxDue;
      break;
    }

    case 'RAS_ETRANGERS': {
      const foreignServices = sumScf(periodEntries, ['61', '62'], 'net_debit');
      const fBase = makeField({
        fieldCode: 'RAS-BASE',
        labelFr: 'Montant brut des prestations de sociétés étrangères',
        labelAr: 'المبلغ الخام لخدمات الشركات الأجنبية',
        sourceKind: 'manual',
        sourceRef: 'Contrats étrangers / 62',
        formulaDescription: 'Montants réglés à des prestataires non-résidents',
        computedAmount: entity.paysForeignServices ? foreignServices : 0,
        existingOverride: existingOverride('RAS-BASE'),
        isManualRequired: true,
        legalReference: 'CIDTA Art. 156',
      });
      const fRate = makeField({
        fieldCode: 'RAS-RATE',
        labelFr: 'Taux retenue à la source IBSE (30% droit commun ou convention)',
        labelAr: 'نسبة الاقتطاع من المصدر (%)',
        sourceKind: 'manual',
        sourceRef: 'CIDTA Art. 150-3 / Convention',
        formulaDescription: '30% libératoire sauf taux conventionnel réduit avec attestation résidence',
        computedAmount: 30,
        existingOverride: existingOverride('RAS-RATE'),
        legalReference: 'CIDTA Art. 150 & 156',
      });
      fields.push(fBase, fRate);
      baseImposable = fBase.finalAmount;
      taxDue = round2((fBase.finalAmount * fRate.finalAmount) / 100);
      netPayable = taxDue;
      break;
    }

    case 'IRG_FONCIER_PV':
    default: {
      const rentalIncome = sumScf(periodEntries, ['752', '706'], 'net_credit');
      const fBase = makeField({
        fieldCode: 'FONC-BASE',
        labelFr: 'Revenu foncier brut ou plus-value imposable',
        labelAr: 'الدخل العقاري أو فائض القيمة الخاضع للضريبة',
        sourceKind: 'manual',
        sourceRef: 'Contrat de bail / Acte notarié',
        formulaDescription: 'Montant annuel des loyers ou plus-value immobilière nette',
        computedAmount: rentalIncome,
        existingOverride: existingOverride('FONC-BASE'),
        isManualRequired: true,
        legalReference: 'CIDTA Art. 42 & 77',
      });
      const fRate = makeField({
        fieldCode: 'FONC-RATE',
        labelFr: 'Taux libératoire IRG foncier (7% / 10% / 15%)',
        labelAr: 'معدل الضريبة المطبق (%)',
        sourceKind: 'manual',
        sourceRef: 'CIDTA Art. 104',
        formulaDescription: '7% habitation individuel · 15% usage commercial/société',
        computedAmount: 15,
        existingOverride: existingOverride('FONC-RATE'),
        legalReference: 'CIDTA Art. 104',
      });
      fields.push(fBase, fRate);
      baseImposable = fBase.finalAmount;
      taxDue = round2((fBase.finalAmount * fRate.finalAmount) / 100);
      netPayable = taxDue;
      break;
    }
  }

  const initialStatus: DeclarationWorkflowStatus =
    existing?.status ||
    (applicabilityState === 'non_applicable'
      ? 'Non applicable'
      : applicabilityState === 'to_verify'
      ? 'À vérifier'
      : 'En préparation');

  const statusHistory: DeclarationStatusEvent[] =
    existing?.statusHistory && existing.statusHistory.length > 0
      ? existing.statusHistory
      : [
          {
            id: `evt_${Date.now()}`,
            toStatus: initialStatus,
            changedBy: actor,
            changedAt: new Date().toISOString(),
            note: 'Initialisation et calcul automatique depuis le journal SCF.',
          },
        ];

  return {
    id: existing?.id || `decl_${entity.id}_${declarationCode}_${periodKey}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
    entityId: entity.id,
    declarationCode,
    fiscalYear,
    periodType,
    periodKey,
    periodLabel: formatPeriodLabel(fiscalYear, periodType, periodKey),
    dueDate: computePeriodDueDate(declarationCode, fiscalYear, periodType, periodKey),
    status: initialStatus,
    applicabilityState,
    applicabilityMessage,
    fields,
    detailRows,
    adjustments,
    totals: {
      baseImposable: round2(baseImposable),
      taxDue: round2(taxDue),
      creditsOrAdvances: round2(creditsOrAdvances),
      netPayable: round2(netPayable),
      precompteOrCreditReportable: round2(precompteOrCreditReportable),
    },
    validationErrors,
    validationWarnings,
    ruleVersion: rule.versionId,
    legalReference: def?.officialReference || rule.legalReference,
    calculatedAt: new Date().toISOString(),
    approvedBy: existing?.approvedBy,
    approvedAt: existing?.approvedAt,
    filedAt: existing?.filedAt,
    receiptReference: existing?.receiptReference,
    receiptDocumentId: existing?.receiptDocumentId,
    statusHistory,
  };
}

export const ALL_WORKFLOW_STATUSES: DeclarationWorkflowStatus[] = [
  'Non applicable',
  'À vérifier',
  'Brouillon',
  'En préparation',
  'À corriger',
  'En attente de validation',
  'Validée',
  'Prête au dépôt',
  'Déposée',
  'Rejetée',
  'Archivée',
];

export function transitionDeclarationStatus(
  instance: TaxDeclarationInstance,
  nextStatus: DeclarationWorkflowStatus,
  actor: string,
  options: {
    note?: string;
    filedAt?: string;
    receiptReference?: string;
    receiptDocumentId?: string;
  } = {}
): { ok: true; updated: TaxDeclarationInstance } | { ok: false; error: string } {
  const filedAt = options.filedAt ?? instance.filedAt;
  const receiptReference = (options.receiptReference ?? instance.receiptReference ?? '').trim();
  const receiptDocumentId = options.receiptDocumentId ?? instance.receiptDocumentId;

  if (nextStatus === 'Déposée') {
    if (!filedAt || !receiptReference) {
      return {
        ok: false,
        error:
          "Impossible de passer au statut 'Déposée' sans date de dépôt effective ET numéro de récépissé / quittance DGI ou CNRC.",
      };
    }
  }

  if (nextStatus === 'Validée' && instance.validationErrors.length > 0) {
    return {
      ok: false,
      error: `Validation bloquée : ${instance.validationErrors.length} erreur(s) bloquante(s) doivent être corrigées avant validation.`,
    };
  }

  const now = new Date().toISOString();
  const event: DeclarationStatusEvent = {
    id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    fromStatus: instance.status,
    toStatus: nextStatus,
    changedBy: actor || 'utilisateur',
    changedAt: now,
    note: options.note || `Transition vers ${nextStatus}`,
  };

  return {
    ok: true,
    updated: {
      ...instance,
      status: nextStatus,
      ...(nextStatus === 'Validée' ? { approvedBy: actor, approvedAt: now } : {}),
      ...(nextStatus === 'Déposée'
        ? {
            filedAt,
            receiptReference,
            receiptDocumentId,
          }
        : {}),
      statusHistory: [...(instance.statusHistory || []), event],
    },
  };
}

export function exportDeclarationToExcel(
  instance: TaxDeclarationInstance,
  entity: CompanyProfile
): void {
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    { Rubrique: 'Entreprise / Raison sociale', Valeur: entity.name },
    { Rubrique: 'Forme juridique', Valeur: entity.legalForm },
    { Rubrique: 'NIF', Valeur: entity.nif || '-' },
    { Rubrique: 'RC / AI / NIS', Valeur: `${entity.rc || '-'} / ${entity.ai || '-'} / ${entity.nis || '-'}` },
    { Rubrique: 'Déclaration', Valeur: instance.declarationCode },
    { Rubrique: 'Période / Exercice', Valeur: instance.periodLabel },
    { Rubrique: 'Échéance légale', Valeur: instance.dueDate },
    { Rubrique: 'Statut workflow', Valeur: instance.status },
    { Rubrique: 'Version règles DGI', Valeur: instance.ruleVersion },
    { Rubrique: 'Base imposable (DZD)', Valeur: instance.totals.baseImposable },
    { Rubrique: 'Impôt / Taxe brute (DZD)', Valeur: instance.totals.taxDue },
    { Rubrique: 'Crédits / Acomptes imputés (DZD)', Valeur: instance.totals.creditsOrAdvances },
    { Rubrique: 'Net à payer (DZD)', Valeur: instance.totals.netPayable },
    { Rubrique: 'Précompte / Crédit reportable (DZD)', Valeur: instance.totals.precompteOrCreditReportable },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Synthèse');

  const fieldRows = instance.fields.map((f) => ({
    Code: f.fieldCode,
    Libellé: f.labelFr,
    Source: `${f.sourceKind} (${f.sourceRef})`,
    'Calculé SCF (DZD)': f.computedAmount,
    'Saisie / Override (DZD)': f.manualOverride ?? '',
    'Montant Retenu (DZD)': f.finalAmount,
    'Valeur Texte': f.textValue || '',
    Référence: f.legalReference,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fieldRows), 'Champs_Mapping');

  if (instance.adjustments.length > 0) {
    const adjRows = instance.adjustments.map((a) => ({
      Type: a.type,
      Libellé: a.label,
      Montant: a.amount,
      Source: a.source || 'manual',
      Référence: a.legalReference,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(adjRows), 'Retraitements_ERA');
  }

  if (Array.isArray(instance.detailRows) && instance.detailRows.length > 0) {
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(instance.detailRows),
      'Detail_Lignes'
    );
  }

  const safeCode = instance.declarationCode.replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `${safeCode}_${instance.periodKey}_${entity.nif || 'DZ'}.xlsx`);
}
