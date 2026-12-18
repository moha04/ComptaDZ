import {
  ApplicableObligationEvaluation,
  CompanyInfo,
  CompanyProfile,
  DeclarationDefinition,
  EmployeeProfile,
  JournalEntry,
  LegalFormCode,
  RegulatoryRuleVersion,
} from '../types';
import {
  DEFAULT_DECLARATION_DEFINITIONS,
  DEFAULT_NAE_CATALOG,
  DEFAULT_REGULATORY_RULES,
  LEGAL_FORM_LABELS,
} from '../data/regulatoryCatalog';

export const UNCERTAIN_OBLIGATION_LABEL = 'À vérifier – validation fiscale requise';

export function buildCompanyProfileFromLegacy(
  legacy: CompanyInfo,
  existingId: string = 'entity_primary'
): CompanyProfile {
  const upperName = (legacy.name || '').toUpperCase();
  let legalForm: LegalFormCode = 'SARL';
  if (/\bEURL\b/.test(upperName)) legalForm = 'EURL';
  else if (/\bSPA\b|\bSAS\b/.test(upperName)) legalForm = 'SPA';
  else if (/\bSNC\b/.test(upperName)) legalForm = 'SNC';
  else if (/\bSCS\b/.test(upperName)) legalForm = 'SCS';
  else if (/\bSCA\b/.test(upperName)) legalForm = 'SCA';
  else if (/\bBANQUE\b|\bBANK\b/.test(upperName)) legalForm = 'BANQUE_ETAB_FINANCIER';
  else if (/\bETS\b|\bINDIVID/.test(upperName)) legalForm = 'EI';

  const defaultActivity =
    DEFAULT_NAE_CATALOG.find((a) => a.sectorCategory === 'industrial_production') ||
    DEFAULT_NAE_CATALOG[0];

  return {
    ...legacy,
    id: existingId,
    tradeName: legacy.name,
    legalForm,
    wilaya: '16',
    nin: '',
    taxOfficeType: 'CDI',
    jibayaticSubject: legalForm === 'SPA' || legalForm === 'BANQUE_ETAB_FINANCIER',
    mainActivity: defaultActivity,
    secondaryActivities: [],
    establishmentDate: `${legacy.fiscalYear || '2024'}-01-01`,
    fiscalClosingDate: '12-31',
    taxRegime: 'REEL',
    incomeTaxCategory: LEGAL_FORM_LABELS[legalForm].isCommercialPersonneMorale
      ? 'IBS'
      : 'IRG_BIC',
    sncIbsOption: legalForm === 'SNC' || legalForm === 'SCS' ? null : false,
    previousYearTurnover: null,
    estimatedCurrentTurnover: null,
    vatStatus: 'assujetti',
    hasEmployees: null,
    employeeCount: 0,
    cnasEmployerNumber: '',
    cacobatphApplicable: false,
    hasImports: false,
    hasExports: false,
    usesBankingDomiciliation: false,
    ownsRealEstate: false,
    rentsCommercialProperty: true,
    distributesDividends: false,
    paysForeignServices: false,
    anadeCnacAngemExempt: false,
    isBankOrFinancialInstitution: legalForm === 'BANQUE_ETAB_FINANCIER',
  };
}

export function resolveRuleForYear(
  rules: RegulatoryRuleVersion[],
  fiscalYear: string
): RegulatoryRuleVersion {
  const active = rules.filter((r) => r.isActive);
  const exact = active.find((r) => r.fiscalYear === String(fiscalYear));
  if (exact) return exact;
  return active[0] || DEFAULT_REGULATORY_RULES[0];
}

function getAllEntityActivities(company: CompanyProfile) {
  return [company.mainActivity, ...(company.secondaryActivities || [])].filter(Boolean);
}

function hasAccountingCodePrefix(entries: JournalEntry[], prefixes: string[]): boolean {
  for (const e of entries) {
    for (const l of e.lines || []) {
      const code = (l.accountCode || '').trim();
      if (prefixes.some((p) => code.startsWith(p))) return true;
    }
  }
  return false;
}

function computeNextDueDate(def: DeclarationDefinition, fiscalYear: string): string {
  const y = Number(fiscalYear) || 2025;
  switch (def.code) {
    case 'GN°8':
      return 'Dans les 30 jours du début d’activité';
    case 'GN°50':
    case 'GN°50_JIBAYATIC':
    case 'GN°9':
      return `Le 20 de chaque mois (${y})`;
    case 'GN°50_TER':
      return `20 avr / 20 juil / 20 oct ${y} & 20 janv ${y + 1}`;
    case 'GN°12':
      return `${y}-06-30`;
    case 'GN°12_BIS':
      return `${y + 1}-01-20`;
    case 'CNRC_COMPTES_SOCIAUX':
      return `${y + 1}-07-31`;
    case 'TAXE_DOMICILIATION':
      return 'Avant domiciliation bancaire';
    case 'RAS_ETRANGERS':
      return 'Le 20 du mois suivant le règlement';
    case 'IRG_FONCIER_PV':
      return 'Sous 30 jours de l’acte / échéance';
    default:
      return `${y + 1}-04-30`;
  }
}

export function evaluateEntityObligations(
  company: CompanyProfile,
  options: {
    entries?: JournalEntry[];
    employees?: EmployeeProfile[];
    definitions?: DeclarationDefinition[];
    rules?: RegulatoryRuleVersion[];
    referenceDate?: string;
  } = {}
): ApplicableObligationEvaluation[] {
  const entries = options.entries || [];
  const employees = (options.employees || []).filter((e) => e.entityId === company.id);
  const definitions = (options.definitions || DEFAULT_DECLARATION_DEFINITIONS).filter(
    (d) => d.isActive
  );
  const rule = resolveRuleForYear(
    options.rules || DEFAULT_REGULATORY_RULES,
    company.fiscalYear
  );

  const activities = getAllEntityActivities(company);
  const hasPayrollEntries = hasAccountingCodePrefix(entries, ['631', '634', '421', '442']);
  const hasVatInputEntries = hasAccountingCodePrefix(entries, ['4456']);
  const hasB2BClients = hasAccountingCodePrefix(entries, ['411', '700', '701', '706']);
  const hasDividendOrTaxCredit = hasAccountingCodePrefix(entries, ['761', '444']);
  const hasEmployeesResolved =
    company.hasEmployees === true || employees.length > 0;
  const employeeCount = Math.max(
    Number(company.employeeCount || 0),
    employees.length
  );

  const isMoralPerson =
    LEGAL_FORM_LABELS[company.legalForm]?.isCommercialPersonneMorale ?? false;
  const isPartnership = company.legalForm === 'SNC' || company.legalForm === 'SCS';
  const hasIfuExcludedActivity = activities.some((a) => a.ifuExcluded);
  const turnoverCheck =
    company.previousYearTurnover ?? company.estimatedCurrentTurnover ?? null;
  const ifuLimit =
    company.legalForm === 'AUTO_ENTREPRENEUR'
      ? rule.ifuThresholdAutoEntrepreneur
      : rule.ifuThresholdStandard;

  const isNewlyCreated = (() => {
    if (!company.establishmentDate) return null;
    const est = new Date(company.establishmentDate);
    const ref = options.referenceDate ? new Date(options.referenceDate) : new Date();
    if (Number.isNaN(est.getTime()) || Number.isNaN(ref.getTime())) return null;
    const diffDays = (ref.getTime() - est.getTime()) / (1000 * 60 * 60 * 24);
    return diffDays >= -7 && diffDays <= 45;
  })();

  const evaluations: ApplicableObligationEvaluation[] = [];

  for (const def of definitions) {
    const reasons: string[] = [];
    const missingConditions: string[] = [];
    let state: ApplicableObligationEvaluation['state'] = 'non_applicable';

    const regimeUndetermined = company.taxRegime === 'UNDETERMINED';

    switch (def.code) {
      case 'GN°8': {
        if (!company.establishmentDate) {
          state = 'to_verify';
          missingConditions.push("Date de création d'entreprise manquante pour vérifier le délai légal de 30 jours.");
        } else if (isNewlyCreated) {
          state = 'applicable';
          reasons.push("Entité créée récemment (fenêtre des 30 jours pour déclaration d'existence).");
        } else {
          state = 'non_applicable';
          reasons.push("Entité déjà établie au-delà de la période initiale d'existence (sauf modification substantielle).");
        }
        break;
      }

      case 'GN°50': {
        if (regimeUndetermined) {
          state = 'to_verify';
          missingConditions.push('Régime fiscal non déterminé (Réel vs Simplifié vs IFU).');
        } else if (company.taxRegime === 'IFU' || company.taxRegime === 'IRG_AGRICOLE') {
          state = 'non_applicable';
          reasons.push(`Entité au régime ${company.taxRegime} : non soumise au G50 mensuel.`);
        } else if (company.jibayaticSubject === null) {
          state = 'to_verify';
          missingConditions.push('Rattachement télédéclaration Jibayatic / CDI / DGE non précisé (GN°50 papier vs SI Jibayatic).');
        } else if (!company.jibayaticSubject) {
          state = 'applicable';
          reasons.push(`Régime ${company.taxRegime} sans portail Jibayatic : bordereau G50 mensuel applicable.`);
        } else {
          state = 'non_applicable';
          reasons.push('Remplacé par la télédéclaration GN°50 SI Jibayatic.');
        }
        break;
      }

      case 'GN°50_JIBAYATIC': {
        if (regimeUndetermined) {
          state = 'to_verify';
          missingConditions.push('Régime fiscal non précisé.');
        } else if (company.taxRegime === 'IFU' || company.taxRegime === 'IRG_AGRICOLE') {
          state = 'non_applicable';
          reasons.push(`Non applicable au régime ${company.taxRegime}.`);
        } else if (company.jibayaticSubject === null) {
          state = 'to_verify';
          missingConditions.push('Statut d’assujettissement au portail SI Jibayatic non confirmé.');
        } else if (company.jibayaticSubject === true) {
          state = 'applicable';
          reasons.push(`Entité rattachée ${company.taxOfficeType} avec télédéclaration Jibayatic active.`);
        } else {
          state = 'non_applicable';
          reasons.push('Télédéclaration Jibayatic non activée sur le profil.');
        }
        break;
      }

      case 'GN°50_TER': {
        if (company.taxRegime !== 'IFU') {
          state = 'non_applicable';
          reasons.push('Réservé aux contribuables soumis à l’IFU employant des salariés.');
        } else if (company.hasEmployees === null && !hasEmployeesResolved && hasPayrollEntries) {
          state = 'to_verify';
          missingConditions.push('Écritures de paie détectées en comptabilité mais statut employeur (hasEmployees) non confirmé.');
        } else if (company.hasEmployees === null && !hasEmployeesResolved) {
          state = 'to_verify';
          missingConditions.push('Présence de salariés non précisée pour cet assujetti IFU.');
        } else if (hasEmployeesResolved) {
          state = 'applicable';
          reasons.push('Contribuable IFU avec personnel salarié : versement trimestriel IRG salaires.');
        } else {
          state = 'non_applicable';
          reasons.push('Aucun salarié déclaré sous le régime IFU.');
        }
        break;
      }

      case 'GN°9': {
        if (company.taxRegime === 'IFU' || company.taxRegime === 'IRG_AGRICOLE') {
          state = 'non_applicable';
          reasons.push('Non assujetti à la TVA sous régime IFU / agricole.');
        } else if (company.vatStatus === 'unknown') {
          state = 'to_verify';
          missingConditions.push('Statut TVA (assujetti / exonéré / non assujetti) manquant.');
        } else if (company.vatStatus === 'assujetti') {
          state = 'applicable';
          reasons.push('Assujetti à la TVA : état G9 des fournisseurs requis à l’appui de la TVA déductible.');
          if (hasVatInputEntries && entries.some((e) => !e.documentMetadata?.nif)) {
            missingConditions.push('Certaines écritures avec TVA 4456 n’ont pas de NIF fournisseur renseigné.');
          }
        } else {
          state = 'non_applicable';
          reasons.push(`Statut TVA = ${company.vatStatus} : aucune déduction de TVA sur G9.`);
        }
        break;
      }

      case 'GN°2': {
        if (regimeUndetermined) {
          state = 'to_verify';
          missingConditions.push('Régime fiscal non déterminé pour vérifier l’exigence de liasse complète.');
        } else if (company.taxRegime === 'REEL' || company.taxRegime === 'EXONERE_TEMPORAIRE') {
          state = 'applicable';
          reasons.push('Comptabilité SCF au régime du bénéfice réel : liasse fiscale annuelle GN°2 obligatoire.');
        } else if (company.taxRegime === 'REEL_SIMPLIFIE') {
          state = 'to_verify';
          missingConditions.push('Régime réel simplifié : confirmer format liasse SCF adaptée vs états simplifiés DGI.');
        } else {
          state = 'non_applicable';
          reasons.push(`Régime ${company.taxRegime} : dispensé de la liasse fiscale GN°2.`);
        }
        break;
      }

      case 'GN°4': {
        if (!isMoralPerson) {
          state = 'non_applicable';
          reasons.push('Les entreprises individuelles et personnes physiques ne relèvent pas de l’IBS.');
        } else if (isPartnership && company.sncIbsOption === null) {
          state = 'to_verify';
          missingConditions.push(`Forme ${company.legalForm} : préciser l’option fiscale (IRG des associés vs option IBS).`);
        } else if (
          company.incomeTaxCategory === 'IBS' ||
          (isMoralPerson && !isPartnership) ||
          (isPartnership && company.sncIbsOption === true)
        ) {
          state = 'applicable';
          reasons.push(`Personne morale (${company.legalForm}) soumise à l’IBS.`);
        } else {
          state = 'non_applicable';
          reasons.push('Société de personnes imposée à l’IRG entre les mains des associés.');
        }
        break;
      }

      case 'GN°5': {
        const ibsApplicable =
          isMoralPerson &&
          (!isPartnership || company.sncIbsOption === true) &&
          company.taxRegime === 'REEL';
        if (!ibsApplicable) {
          state = 'non_applicable';
          reasons.push('Annexe réservée aux sociétés soumises à l’IBS.');
        } else if (hasDividendOrTaxCredit) {
          state = 'applicable';
          reasons.push("Crédits d'impôt ou acomptes IBS (444 / 761) détectés dans la comptabilité.");
        } else {
          state = 'non_applicable';
          reasons.push("Aucun crédit d'impôt ou avoir fiscal identifié sur l'exercice.");
        }
        break;
      }

      case 'GN°3':
      case 'GN°3_BIS': {
        if (company.taxRegime === 'IFU' || company.taxRegime === 'IRG_AGRICOLE') {
          state = 'non_applicable';
          reasons.push('Entité hors régime réel / simplifié.');
        } else if (
          company.mainActivity.sectorCategory === 'commercial' ||
          company.mainActivity.sectorCategory === 'industrial_production' ||
          company.mainActivity.sectorCategory === 'import_export' ||
          hasB2BClients
        ) {
          state = 'applicable';
          reasons.push('Activité commerciale/production ou opérations clients B2B (Art. 224 CIDTA).');
        } else if (company.mainActivity.sectorCategory === 'services' || company.mainActivity.sectorCategory === 'btph') {
          state = 'to_verify';
          missingConditions.push('Vérifier si des ventes en gros ou prestations à des clients assujettis imposent l’état GN°3.');
        } else {
          state = 'non_applicable';
          reasons.push('Activité non soumise à l’état détaillé des clients en gros.');
        }
        break;
      }

      case 'GN°1': {
        if (isMoralPerson && !isPartnership) {
          state = 'non_applicable';
          reasons.push('Les sociétés de capitaux / EURL relèvent de l’IBS et non de la déclaration IRG globale GN°1.');
        } else if (isPartnership && company.sncIbsOption === true) {
          state = 'non_applicable';
          reasons.push('SNC/SCS ayant opté pour l’IBS.');
        } else if (isPartnership && company.sncIbsOption === null) {
          state = 'to_verify';
          missingConditions.push('Confirmer si la SNC/SCS est imposée à l’IRG au nom des associés (GN°1 associés).');
        } else if (company.taxRegime === 'IFU') {
          state = 'non_applicable';
          reasons.push('Sous IFU pur, l’impôt est libératoire (sauf autres revenus catégoriels externes).');
        } else {
          state = 'applicable';
          reasons.push('Personne physique soumise à l’IRG global annuel (GN°1).');
        }
        break;
      }

      case 'GN°11': {
        if (
          (company.legalForm === 'EI' || (isPartnership && company.sncIbsOption === false)) &&
          (company.taxRegime === 'REEL' || company.taxRegime === 'REEL_SIMPLIFIE')
        ) {
          state = 'applicable';
          reasons.push('Activité commerciale/industrielle de personne physique ou société de personnes au régime réel/simplifié.');
        } else if (isPartnership && company.sncIbsOption === null) {
          state = 'to_verify';
          missingConditions.push('Option IRG BIC vs IBS non renseignée pour SNC/SCS.');
        } else {
          state = 'non_applicable';
          reasons.push('Non applicable à cette forme juridique ou à ce régime.');
        }
        break;
      }

      case 'GN°13': {
        if (
          company.legalForm === 'PROF_LIBERALE' ||
          company.mainActivity.sectorCategory === 'professional_bnc'
        ) {
          if (company.taxRegime === 'IFU') {
            state = 'to_verify';
            missingConditions.push('Activité BNC enregistrée en IFU : vérifier l’exclusion légale des professions libérales de l’IFU selon LF en vigueur.');
          } else if (isMoralPerson) {
            state = 'non_applicable';
            reasons.push('Société de capitaux/personne morale imposée à l’IBS, non à l’IRG BNC.');
          } else {
            state = 'applicable';
            reasons.push('Profession libérale / activité non commerciale soumise à l’IRG BNC (GN°13).');
          }
        } else {
          state = 'non_applicable';
          reasons.push('Activité non classée en profession non commerciale (BNC).');
        }
        break;
      }

      case 'GN°15': {
        if (
          company.legalForm === 'EXPLOITANT_AGRICOLE' ||
          company.mainActivity.sectorCategory === 'agricultural'
        ) {
          if (isMoralPerson) {
            state = 'non_applicable';
            reasons.push('Personne morale commerciale : relève de l’IBS/GN°4 et non de GN°15.');
          } else {
            state = 'applicable';
            reasons.push('Activité agricole individuelle : déclaration des revenus agricoles (GN°15).');
          }
        } else {
          state = 'non_applicable';
          reasons.push('Activité non agricole.');
        }
        break;
      }

      case 'GN°12':
      case 'GN°12_BIS': {
        if (isMoralPerson) {
          state = 'non_applicable';
          reasons.push('Les sociétés commerciales (SARL, EURL, SPA, SNC…) sont exclues du régime de l’IFU.');
        } else if (company.taxRegime !== 'IFU') {
          state = 'non_applicable';
          reasons.push(`Régime actif = ${company.taxRegime} (hors IFU).`);
        } else if (hasIfuExcludedActivity) {
          state = 'to_verify';
          missingConditions.push(`L'activité NAE "${company.mainActivity.labelFr}" est marquée exclue de l'IFU : requalification au Régime Réel à vérifier.`);
        } else if (turnoverCheck !== null && turnoverCheck > ifuLimit) {
          state = 'to_verify';
          missingConditions.push(`Chiffre d'affaires (${turnoverCheck.toLocaleString()} DZD) > seuil IFU (${ifuLimit.toLocaleString()} DZD) : bascule au Régime Réel requise.`);
        } else {
          state = 'applicable';
          reasons.push(`Personne physique éligible à l’IFU (seuil ≤ ${ifuLimit.toLocaleString()} DZD).`);
        }
        break;
      }

      case 'TAXE_DOMICILIATION': {
        if (company.hasImports || company.usesBankingDomiciliation) {
          state = 'applicable';
          reasons.push('Activité d’importation ou domiciliation bancaire activée sur le profil.');
        } else if (activities.some((a) => a.sectorCategory === 'import_export')) {
          state = 'to_verify';
          missingConditions.push('Secteur import/export sélectionné : confirmer si des opérations de domiciliation sont réalisées.');
        } else {
          state = 'non_applicable';
          reasons.push('Aucune opération d’importation déclarée.');
        }
        break;
      }

      case 'TAXE_FORMATION_APPRENTISSAGE': {
        if (company.taxRegime === 'IFU') {
          state = 'non_applicable';
          reasons.push('Hors champ sous régime IFU.');
        } else if (employeeCount >= 20) {
          state = 'applicable';
          reasons.push(`Effectif ≥ 20 salariés (${employeeCount}) : taxes de formation et d'apprentissage applicables.`);
        } else if (company.hasEmployees === null) {
          state = 'to_verify';
          missingConditions.push('Effectif salarié non renseigné pour évaluer le seuil des 20 salariés.');
        } else {
          state = 'non_applicable';
          reasons.push(`Effectif déclaré (${employeeCount}) inférieur au seuil de 20 salariés.`);
        }
        break;
      }

      case 'RAS_ETRANGERS': {
        if (company.legalForm === 'SUCCURSALE_ETRANGERE' || company.paysForeignServices) {
          state = 'applicable';
          reasons.push('Succursale étrangère ou recours à des prestations de sociétés étrangères.');
        } else {
          state = 'non_applicable';
          reasons.push('Aucun contrat de prestation étrangère déclaré.');
        }
        break;
      }

      case 'IRG_FONCIER_PV': {
        if (company.ownsRealEstate) {
          state = 'to_verify';
          missingConditions.push('Bien immobilier détenu : applicable uniquement en cas de mise en location ou de cession imposable.');
        } else {
          state = 'non_applicable';
          reasons.push('Aucun bien immobilier locatif/cessible signalé.');
        }
        break;
      }

      case 'G29':
      case 'G30': {
        if (hasEmployeesResolved) {
          state = 'applicable';
          reasons.push(`Employeur actif (${employeeCount || 1} salarié(s) ou plus) : déclaration annuelle G29 + état nominatif G30 obligatoires.`);
        } else if (company.hasEmployees === false && !hasPayrollEntries) {
          state = 'non_applicable';
          reasons.push('Aucun personnel salarié ni charge salariale comptabilisée.');
        } else {
          state = 'to_verify';
          missingConditions.push(
            hasPayrollEntries
              ? 'Des écritures de salaires (631/421/442) existent sans confirmation du statut employeur / fiches salariés.'
              : 'Statut employeur (hasEmployees) non renseigné.'
          );
        }
        break;
      }

      case 'CNRC_COMPTES_SOCIAUX': {
        if (!isMoralPerson) {
          state = 'non_applicable';
          reasons.push(`Forme juridique (${company.legalForm}) non soumise à la publication légale des comptes sociaux au CNRC.`);
        } else {
          const estYear = company.establishmentDate?.slice(0, 4);
          if (estYear && estYear === String(company.fiscalYear)) {
            state = 'to_verify';
            missingConditions.push('Premier exercice de création : vérifier l’exonération légale du 1er dépôt selon la date d’immatriculation RC.');
          } else {
            state = 'applicable';
            reasons.push(`Société commerciale (${company.legalForm}) soumise au dépôt légal annuel des comptes sociaux au CNRC / Sidjilcom (Art. 717 Code de commerce).`);
          }
        }
        break;
      }

      default:
        state = 'to_verify';
        missingConditions.push('Conditions d’applicabilité personnalisées à vérifier.');
    }

    evaluations.push({
      declarationCode: def.code,
      definition: def,
      state,
      statusLabel:
        state === 'applicable'
          ? 'Applicable'
          : state === 'non_applicable'
          ? 'Non applicable'
          : UNCERTAIN_OBLIGATION_LABEL,
      reasons,
      missingConditions,
      nextDueDate: state === 'non_applicable' ? undefined : computeNextDueDate(def, company.fiscalYear),
      ruleVersion: rule.versionId,
      legalReference: def.officialReference,
    });
  }

  return evaluations;
}

export function createTestEntityScenarios(fiscalYear: string = '2025'): CompanyProfile[] {
  const findNae = (prefix: string) =>
    DEFAULT_NAE_CATALOG.find((n) => n.code.startsWith(prefix)) || DEFAULT_NAE_CATALOG[0];

  const base = {
    fiscalYear,
    fiscalClosingDate: '12-31',
    wilaya: '16',
    establishmentDate: '2020-01-15',
    secondaryActivities: [],
    hasExports: false,
    ownsRealEstate: false,
    rentsCommercialProperty: true,
    anadeCnacAngemExempt: false,
  };

  return [
    {
      ...base,
      id: 'test_sarl_reel',
      name: 'SARL ATLAS DISTRIBUTION',
      tradeName: 'Atlas Distri',
      address: 'Zone Industrielle Rouiba, Alger',
      rc: '20B0912345',
      nif: '002016091234567',
      ai: '160912345',
      nis: '002016009123456',
      legalForm: 'SARL',
      taxOfficeType: 'CDI',
      jibayaticSubject: false,
      mainActivity: findNae('301'),
      taxRegime: 'REEL',
      incomeTaxCategory: 'IBS',
      previousYearTurnover: 85_000_000,
      estimatedCurrentTurnover: 92_000_000,
      vatStatus: 'assujetti',
      hasEmployees: true,
      employeeCount: 12,
      hasImports: false,
    },
    {
      ...base,
      id: 'test_eurl',
      name: 'EURL DIGITAL SERVICES DZ',
      tradeName: 'Digital DZ',
      address: 'Hydra, Alger',
      rc: '21B0543210',
      nif: '002116054321098',
      ai: '160543210',
      nis: '002116005432109',
      legalForm: 'EURL',
      taxOfficeType: 'CDI',
      jibayaticSubject: true,
      mainActivity: findNae('401'),
      taxRegime: 'REEL',
      incomeTaxCategory: 'IBS',
      previousYearTurnover: 24_000_000,
      vatStatus: 'assujetti',
      hasEmployees: true,
      employeeCount: 4,
      hasImports: false,
    },
    {
      ...base,
      id: 'test_spa',
      name: 'SPA EL DJAZAIR INDUSTRIE',
      tradeName: 'El Djazair Ind.',
      address: 'Zone Industrielle Oued Smar, Alger',
      rc: '15B0111222',
      nif: '001516011122233',
      ai: '160111222',
      nis: '001516001112223',
      legalForm: 'SPA',
      taxOfficeType: 'DGE',
      jibayaticSubject: true,
      mainActivity: findNae('101'),
      taxRegime: 'REEL',
      incomeTaxCategory: 'IBS',
      previousYearTurnover: 420_000_000,
      vatStatus: 'assujetti',
      hasEmployees: true,
      employeeCount: 48,
      hasImports: true,
      usesBankingDomiciliation: true,
    },
    {
      ...base,
      id: 'test_snc',
      name: 'SNC FRERES BENALI',
      tradeName: 'Benali & Cie',
      address: 'Boulevard Mohamed V, Oran',
      wilaya: '31',
      rc: '19B0777888',
      nif: '001931077788899',
      ai: '310777888',
      nis: '001931007778889',
      legalForm: 'SNC',
      taxOfficeType: 'CDI',
      jibayaticSubject: false,
      mainActivity: findNae('302'),
      taxRegime: 'REEL',
      incomeTaxCategory: 'UNDETERMINED',
      sncIbsOption: null,
      previousYearTurnover: 18_000_000,
      vatStatus: 'assujetti',
      hasEmployees: true,
      employeeCount: 6,
      hasImports: false,
    },
    {
      ...base,
      id: 'test_ei_ifu',
      name: 'ETS KARIM ALIMENTATION GENERALE',
      tradeName: 'Supérette Karim',
      address: 'Rue Larbi Ben Mhidi, Constantine',
      wilaya: '25',
      rc: '22A0333444',
      nif: '198825033344455',
      ai: '250333444',
      nis: '198825003334445',
      nin: '109880250001234567',
      legalForm: 'EI',
      taxOfficeType: 'CPI',
      jibayaticSubject: false,
      mainActivity: findNae('302'),
      taxRegime: 'IFU',
      incomeTaxCategory: 'IFU',
      previousYearTurnover: 5_200_000,
      estimatedCurrentTurnover: 5_800_000,
      vatStatus: 'non_assujetti',
      hasEmployees: true,
      employeeCount: 2,
      hasImports: false,
    },
    {
      ...base,
      id: 'test_bnc',
      name: 'CABINET DR. SAMIRA MANSOURI',
      tradeName: 'Cabinet Mansouri',
      address: 'Sétif Centre',
      wilaya: '19',
      rc: '',
      nif: '198419066677788',
      ai: '190666777',
      nis: '',
      nin: '109840190009876543',
      legalForm: 'PROF_LIBERALE',
      taxOfficeType: 'CPI',
      jibayaticSubject: false,
      mainActivity: findNae('601'),
      taxRegime: 'REEL_SIMPLIFIE',
      incomeTaxCategory: 'IRG_BNC',
      previousYearTurnover: 4_500_000,
      vatStatus: 'non_assujetti',
      hasEmployees: false,
      employeeCount: 0,
      hasImports: false,
    },
    {
      ...base,
      id: 'test_agricole',
      name: 'EXPLOITATION AGRICOLE MITIDJA',
      tradeName: 'Ferme Mitidja',
      address: 'Boufarik, Blida',
      wilaya: '09',
      rc: '',
      nif: '197909022233344',
      ai: '090222333',
      nis: '',
      nin: '109790090005556667',
      legalForm: 'EXPLOITANT_AGRICOLE',
      taxOfficeType: 'Inspection',
      jibayaticSubject: false,
      mainActivity: findNae('701'),
      taxRegime: 'IRG_AGRICOLE',
      incomeTaxCategory: 'IRG_AGRICOLE',
      previousYearTurnover: 12_000_000,
      vatStatus: 'exonere',
      hasEmployees: true,
      employeeCount: 3,
      hasImports: false,
    },
    {
      ...base,
      id: 'test_industrie',
      name: 'SARL MAGHREB PLASTIQUE INDUSTRIE',
      tradeName: 'Maghreb Plastique',
      address: 'Zone Industrielle Sétif',
      wilaya: '19',
      rc: '18B0888999',
      nif: '001819088899911',
      ai: '190888999',
      nis: '001819008889991',
      legalForm: 'SARL',
      taxOfficeType: 'CDI',
      jibayaticSubject: true,
      mainActivity: findNae('101'),
      taxRegime: 'REEL',
      incomeTaxCategory: 'IBS',
      previousYearTurnover: 135_000_000,
      vatStatus: 'assujetti',
      hasEmployees: true,
      employeeCount: 25,
      hasImports: true,
      usesBankingDomiciliation: true,
    },
    {
      ...base,
      id: 'test_services',
      name: 'SARL NUMEDIA CONSEIL & IT',
      tradeName: 'Numedia IT',
      address: 'Bab Ezzouar, Alger',
      rc: '22B0444555',
      nif: '002216044455566',
      ai: '160444555',
      nis: '002216004445556',
      legalForm: 'SARL',
      taxOfficeType: 'CDI',
      jibayaticSubject: false,
      mainActivity: findNae('401'),
      taxRegime: 'REEL',
      incomeTaxCategory: 'IBS',
      previousYearTurnover: 32_000_000,
      vatStatus: 'assujetti',
      hasEmployees: true,
      employeeCount: 8,
      hasImports: false,
    },
    {
      ...base,
      id: 'test_banque',
      name: 'BANQUE ALGERIENNE DU COMMERCE (BAC SPA)',
      tradeName: 'BAC Banque',
      address: 'Boulevard Hassiba Ben Bouali, Alger',
      rc: '10B0001001',
      nif: '001016000100100',
      ai: '160001001',
      nis: '001016000010010',
      legalForm: 'BANQUE_ETAB_FINANCIER',
      taxOfficeType: 'DGE',
      jibayaticSubject: true,
      mainActivity: findNae('801'),
      taxRegime: 'REEL',
      incomeTaxCategory: 'IBS',
      previousYearTurnover: 2_500_000_000,
      vatStatus: 'assujetti',
      hasEmployees: true,
      employeeCount: 180,
      hasImports: false,
      isBankOrFinancialInstitution: true,
    },
  ];
}
