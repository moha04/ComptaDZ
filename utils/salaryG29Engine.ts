import * as XLSX from 'xlsx';
import {
  CompanyProfile,
  DeclarationStatusEvent,
  DeclarationWorkflowStatus,
  EmployeeProfile,
  G29AnnualDeclarationPackage,
  G30BeneficiarySummary,
  JournalEntry,
  MonthlyPayrollRecord,
  RegulatoryRuleVersion,
  TaxDeclarationInstance,
  ValidationIssue,
} from '../types';
import { DEFAULT_REGULATORY_RULES } from '../data/regulatoryCatalog';
import { resolveRuleForYear } from './applicabilityEngine';

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function computeMonthlyPayrollDerived(input: {
  baseSalary: number;
  taxableBonuses: number;
  benefitsInKind: number;
  exemptAllowances: number;
  irgWithheld: number;
}): {
  grossSalary: number;
  cnasEmployee9: number;
  taxableSalary: number;
  netPaid: number;
} {
  const grossSalary = round2(
    Number(input.baseSalary || 0) +
      Number(input.taxableBonuses || 0) +
      Number(input.benefitsInKind || 0)
  );
  const cnasEmployee9 = round2(grossSalary * 0.09);
  const taxableSalary = round2(Math.max(0, grossSalary - cnasEmployee9));
  const netPaid = round2(
    taxableSalary + Number(input.exemptAllowances || 0) - Number(input.irgWithheld || 0)
  );
  return { grossSalary, cnasEmployee9, taxableSalary, netPaid };
}

function sumYearAccount(
  entries: JournalEntry[],
  fiscalYear: string,
  prefixes: string[],
  mode: 'net_debit' | 'net_credit'
): number {
  let total = 0;
  for (const e of entries) {
    if (e.date && !e.date.startsWith(String(fiscalYear))) continue;
    for (const l of e.lines || []) {
      const code = (l.accountCode || '').replace(/\s+/g, '');
      if (!prefixes.some((p) => code.startsWith(p))) continue;
      const d = Number(l.debit) || 0;
      const c = Number(l.credit) || 0;
      total += mode === 'net_debit' ? d - c : c - d;
    }
  }
  return round2(Math.max(0, total));
}

export function buildG29G30Package(params: {
  entity: CompanyProfile;
  fiscalYear: string;
  employees: EmployeeProfile[];
  payrollRecords: MonthlyPayrollRecord[];
  entries: JournalEntry[];
  declarations: TaxDeclarationInstance[];
  rules?: RegulatoryRuleVersion[];
  existing?: G29AnnualDeclarationPackage | null;
  actor?: string;
}): G29AnnualDeclarationPackage {
  const {
    entity,
    fiscalYear,
    employees,
    payrollRecords,
    entries,
    declarations,
    rules = DEFAULT_REGULATORY_RULES,
    existing = null,
    actor = 'system',
  } = params;

  const rule = resolveRuleForYear(rules, fiscalYear);
  const entityEmployees = employees.filter((e) => e.entityId === entity.id);
  const yearPayroll = payrollRecords.filter(
    (r) => r.entityId === entity.id && String(r.fiscalYear) === String(fiscalYear)
  );

  // Track duplicates by NIN and Name+BirthDate
  const ninCounts = new Map<string, number>();
  const identityCounts = new Map<string, number>();
  for (const emp of entityEmployees) {
    const cleanNin = (emp.nin || '').replace(/\s+/g, '');
    if (cleanNin) ninCounts.set(cleanNin, (ninCounts.get(cleanNin) || 0) + 1);
    const idKey = `${(emp.firstName || '').trim().toLowerCase()}|${(emp.lastName || '').trim().toLowerCase()}|${(emp.birthDate || '').trim()}`;
    identityCounts.set(idKey, (identityCounts.get(idKey) || 0) + 1);
  }

  const issues: ValidationIssue[] = [];
  const beneficiaries: G30BeneficiarySummary[] = entityEmployees.map((emp) => {
    const recs = yearPayroll.filter((r) => r.employeeId === emp.id);
    const uniqueMonths = new Set(recs.filter((r) => r.grossSalary > 0 || r.netPaid > 0).map((r) => r.month));

    const annualBaseSalary = round2(recs.reduce((s, r) => s + (Number(r.baseSalary) || 0), 0));
    const annualTaxableBonuses = round2(recs.reduce((s, r) => s + (Number(r.taxableBonuses) || 0), 0));
    const annualBenefitsInKind = round2(recs.reduce((s, r) => s + (Number(r.benefitsInKind) || 0), 0));
    const annualGrossSalary = round2(recs.reduce((s, r) => s + (Number(r.grossSalary) || 0), 0));
    const annualCnasEmployee = round2(recs.reduce((s, r) => s + (Number(r.cnasEmployee9) || 0), 0));
    const annualTaxableSalary = round2(recs.reduce((s, r) => s + (Number(r.taxableSalary) || 0), 0));
    const annualExemptAllowances = round2(recs.reduce((s, r) => s + (Number(r.exemptAllowances) || 0), 0));
    const annualIrgWithheld = round2(recs.reduce((s, r) => s + (Number(r.irgWithheld) || 0), 0));
    const annualNetPaid = round2(recs.reduce((s, r) => s + (Number(r.netPaid) || 0), 0));

    const missingFields: string[] = [];
    const cleanNin = (emp.nin || '').replace(/\s+/g, '');
    if (!cleanNin) {
      missingFields.push('NIN');
    } else if (!/^\d{18}$/.test(cleanNin)) {
      missingFields.push('NIN (18 chiffres requis)');
    }
    if (!emp.firstName?.trim() || !emp.lastName?.trim()) missingFields.push('Nom/Prénom');
    if (!emp.address?.trim()) missingFields.push('Adresse');
    if (!emp.hireDate?.trim()) missingFields.push("Date d'entrée");
    if (!emp.employmentCategory) missingFields.push('Catégorie');

    if (missingFields.length > 0) {
      issues.push({
        code: 'G30_MISSING_FIELDS',
        field: emp.matricule || emp.id,
        message: `Bénéficiaire ${emp.lastName} ${emp.firstName} : champs obligatoires manquants (${missingFields.join(', ')}).`,
      });
    }

    const idKey = `${(emp.firstName || '').trim().toLowerCase()}|${(emp.lastName || '').trim().toLowerCase()}|${(emp.birthDate || '').trim()}`;
    let duplicateWarning: string | undefined;
    if (cleanNin && (ninCounts.get(cleanNin) || 0) > 1) {
      duplicateWarning = `NIN en doublon détecté (${cleanNin})`;
    } else if ((identityCounts.get(idKey) || 0) > 1) {
      duplicateWarning = `Doublon identité détecté (${emp.lastName} ${emp.firstName})`;
    }
    if (duplicateWarning) {
      issues.push({
        code: 'G30_DUPLICATE_EMPLOYEE',
        field: emp.matricule || emp.id,
        message: `${emp.lastName} ${emp.firstName} : ${duplicateWarning}.`,
      });
    }

    return {
      employee: emp,
      monthsWorked: uniqueMonths.size,
      annualBaseSalary,
      annualTaxableBonuses,
      annualBenefitsInKind,
      annualGrossSalary,
      annualCnasEmployee,
      annualTaxableSalary,
      annualExemptAllowances,
      annualIrgWithheld,
      annualNetPaid,
      missingFields,
      duplicateWarning,
    };
  });

  const totalGrossSalary = round2(beneficiaries.reduce((s, b) => s + b.annualGrossSalary, 0));
  const totalCnasEmployee = round2(beneficiaries.reduce((s, b) => s + b.annualCnasEmployee, 0));
  const totalTaxableSalary = round2(beneficiaries.reduce((s, b) => s + b.annualTaxableSalary, 0));
  const totalBenefitsInKind = round2(beneficiaries.reduce((s, b) => s + b.annualBenefitsInKind, 0));
  const totalExemptAllowances = round2(beneficiaries.reduce((s, b) => s + b.annualExemptAllowances, 0));
  const totalIrgWithheld = round2(beneficiaries.reduce((s, b) => s + b.annualIrgWithheld, 0));
  const totalNetPaid = round2(beneficiaries.reduce((s, b) => s + b.annualNetPaid, 0));

  const ledgerAccount631 = sumYearAccount(entries, fiscalYear, ['631'], 'net_debit');
  const ledgerAccount442Irg = sumYearAccount(entries, fiscalYear, ['4421', '442'], 'net_credit');

  const periodicSalaryDecls = declarations.filter(
    (d) =>
      d.entityId === entity.id &&
      String(d.fiscalYear) === String(fiscalYear) &&
      (d.declarationCode === 'GN°50' ||
        d.declarationCode === 'GN°50_JIBAYATIC' ||
        d.declarationCode === 'GN°50_TER')
  );

  const declaredPeriodicG50Irg = round2(
    periodicSalaryDecls.reduce((sum, decl) => {
      const irgField = decl.fields.find(
        (f) => f.fieldCode === 'G50-IRG-SAL' || f.fieldCode === 'G50TER-IRG'
      );
      return sum + (Number(irgField?.finalAmount) || 0);
    }, 0)
  );

  const gapVs631 = round2(totalGrossSalary - ledgerAccount631);
  const gapVs442 = round2(totalIrgWithheld - ledgerAccount442Irg);
  const gapVsG50 = round2(totalIrgWithheld - declaredPeriodicG50Irg);

  if (Math.abs(gapVs631) > 1) {
    issues.push({
      code: 'G29_GAP_631',
      field: 'ledgerAccount631',
      message: `Écart masse salariale : G29 Brut (${totalGrossSalary.toLocaleString()} DZD) vs Compte 631 (${ledgerAccount631.toLocaleString()} DZD) = ${gapVs631.toLocaleString()} DZD.`,
    });
  }
  if (Math.abs(gapVs442) > 1) {
    issues.push({
      code: 'G29_GAP_442',
      field: 'ledgerAccount442Irg',
      message: `Écart IRG comptable : G29 IRG (${totalIrgWithheld.toLocaleString()} DZD) vs Compte 442 (${ledgerAccount442Irg.toLocaleString()} DZD) = ${gapVs442.toLocaleString()} DZD.`,
    });
  }
  if (periodicSalaryDecls.length > 0 && Math.abs(gapVsG50) > 1) {
    issues.push({
      code: 'G29_GAP_G50',
      field: 'declaredPeriodicG50Irg',
      message: `Écart IRG déclaratif : G29 (${totalIrgWithheld.toLocaleString()} DZD) vs Somme G50/G50 Ter (${declaredPeriodicG50Irg.toLocaleString()} DZD) = ${gapVsG50.toLocaleString()} DZD.`,
    });
  }

  const blockingCount = issues.length;
  const reconciled = blockingCount === 0 && beneficiaries.length > 0;

  const initialStatus: DeclarationWorkflowStatus =
    existing?.status || (beneficiaries.length === 0 ? 'Brouillon' : 'En préparation');

  const statusHistory: DeclarationStatusEvent[] =
    existing?.statusHistory && existing.statusHistory.length > 0
      ? existing.statusHistory
      : [
          {
            id: `evt_g29_${Date.now()}`,
            toStatus: initialStatus,
            changedBy: actor,
            changedAt: new Date().toISOString(),
            note: 'Calcul initial G29/G30 et rapprochement 631/442/G50.',
          },
        ];

  return {
    id: existing?.id || `g29_${entity.id}_${fiscalYear}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
    entityId: entity.id,
    fiscalYear: String(fiscalYear),
    status: initialStatus,
    dueDate: `${Number(fiscalYear) + 1}-04-30`,
    beneficiaries,
    totals: {
      employeeCount: beneficiaries.length,
      totalGrossSalary,
      totalCnasEmployee,
      totalTaxableSalary,
      totalBenefitsInKind,
      totalExemptAllowances,
      totalIrgWithheld,
      totalNetPaid,
    },
    reconciliation: {
      ledgerAccount631,
      ledgerAccount442Irg,
      declaredPeriodicG50Irg,
      gapVs631,
      gapVs442,
      gapVsG50,
      reconciled,
      issues,
    },
    ruleVersion: rule.versionId,
    legalReference: 'CIDTA Art. 75 · Série G n° 29 & G n° 30',
    calculatedAt: new Date().toISOString(),
    approvedBy: existing?.approvedBy,
    approvedAt: existing?.approvedAt,
    filedAt: existing?.filedAt,
    receiptReference: existing?.receiptReference,
    statusHistory,
  };
}

export function transitionG29Status(
  pkg: G29AnnualDeclarationPackage,
  nextStatus: DeclarationWorkflowStatus,
  actor: string,
  options: { note?: string; filedAt?: string; receiptReference?: string } = {}
): { ok: true; updated: G29AnnualDeclarationPackage } | { ok: false; error: string } {
  const filedAt = options.filedAt ?? pkg.filedAt;
  const receiptReference = (options.receiptReference ?? pkg.receiptReference ?? '').trim();

  if (nextStatus === 'Déposée' && (!filedAt || !receiptReference)) {
    return {
      ok: false,
      error:
        "Le statut 'Déposée' pour le G29/G30 exige la date de dépôt effective et la référence du récépissé DGI/Jibayatic.",
    };
  }

  const now = new Date().toISOString();
  const event: DeclarationStatusEvent = {
    id: `evt_g29_${Date.now()}`,
    fromStatus: pkg.status,
    toStatus: nextStatus,
    changedBy: actor || 'utilisateur',
    changedAt: now,
    note: options.note || `Transition G29/G30 vers ${nextStatus}`,
  };

  return {
    ok: true,
    updated: {
      ...pkg,
      status: nextStatus,
      ...(nextStatus === 'Validée' ? { approvedBy: actor, approvedAt: now } : {}),
      ...(nextStatus === 'Déposée' ? { filedAt, receiptReference } : {}),
      statusHistory: [...(pkg.statusHistory || []), event],
    },
  };
}

export function parsePayrollExcelFile(
  buffer: ArrayBuffer,
  entityId: string,
  fiscalYear: string
): { employees: EmployeeProfile[]; records: MonthlyPayrollRecord[] } {
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });

  const employeesMap = new Map<string, EmployeeProfile>();
  const records: MonthlyPayrollRecord[] = [];

  rows.forEach((row, idx) => {
    const getVal = (keys: string[]) => {
      for (const k of Object.keys(row)) {
        const clean = k.trim().toLowerCase();
        if (keys.some((target) => clean.includes(target))) return row[k];
      }
      return '';
    };

    const matricule = String(getVal(['matricule', 'mat']) || `EMP-${String(idx + 1).padStart(3, '0')}`).trim();
    const lastName = String(getVal(['nom', 'last']) || 'SALARIE').trim();
    const firstName = String(getVal(['prénom', 'prenom', 'first']) || `${idx + 1}`).trim();
    const nin = String(getVal(['nin', 'identifiant']) || '').replace(/\s+/g, '');
    const address = String(getVal(['adresse', 'address']) || 'Alger').trim();
    const jobTitle = String(getVal(['poste', 'fonction', 'job']) || 'Employé').trim();
    const monthNum = Math.max(1, Math.min(12, Number(getVal(['mois', 'month'])) || 12));

    const baseSalary = Number(getVal(['salaire de base', 'base', 'salaire_base'])) || 0;
    const taxableBonuses = Number(getVal(['prime', 'indemnite imposable', 'bonus'])) || 0;
    const benefitsInKind = Number(getVal(['avantage', 'nature'])) || 0;
    const exemptAllowances = Number(getVal(['exonéré', 'exonere', 'panier', 'transport'])) || 0;
    const irgWithheld = Number(getVal(['irg', 'retenue irg'])) || 0;

    const derived = computeMonthlyPayrollDerived({
      baseSalary,
      taxableBonuses,
      benefitsInKind,
      exemptAllowances,
      irgWithheld,
    });
    const grossSalary = Number(getVal(['brut', 'gross'])) || derived.grossSalary;
    const cnasEmployee9 = Number(getVal(['cnas', 'retenue ss', 'ss'])) || round2(grossSalary * 0.09);
    const taxableSalary = Number(getVal(['imposable', 'taxable'])) || round2(Math.max(0, grossSalary - cnasEmployee9));
    const netPaid = Number(getVal(['net', 'payé'])) || round2(taxableSalary + exemptAllowances - irgWithheld);

    const empKey = nin || `${matricule}_${lastName}_${firstName}`;
    let emp = employeesMap.get(empKey);
    if (!emp) {
      emp = {
        id: `emp_${entityId}_${matricule.replace(/[^a-zA-Z0-9]/g, '')}_${employeesMap.size + 1}`,
        entityId,
        matricule,
        firstName,
        lastName,
        nin,
        address,
        familyStatus: 'marie',
        employmentCategory: 'execution',
        jobTitle,
        hireDate: `${fiscalYear}-01-01`,
        active: true,
      };
      employeesMap.set(empKey, emp);
    }

    records.push({
      id: `pay_${emp.id}_${fiscalYear}_${monthNum}`,
      entityId,
      employeeId: emp.id,
      fiscalYear,
      month: monthNum,
      baseSalary,
      taxableBonuses,
      benefitsInKind,
      grossSalary,
      cnasEmployee9,
      taxableSalary,
      exemptAllowances,
      irgWithheld,
      netPaid,
    });
  });

  return {
    employees: Array.from(employeesMap.values()),
    records,
  };
}

export function exportG29G30ToExcel(
  pkg: G29AnnualDeclarationPackage,
  entity: CompanyProfile
): void {
  const wb = XLSX.utils.book_new();

  const g29Sheet = [
    { Rubrique: 'Raison sociale / Employeur', Valeur: entity.name },
    { Rubrique: 'NIF Employeur', Valeur: entity.nif || '-' },
    { Rubrique: 'Numéro Employeur CNAS', Valeur: entity.cnasEmployerNumber || '-' },
    { Rubrique: 'Exercice fiscal', Valeur: pkg.fiscalYear },
    { Rubrique: 'Échéance légale G29/G30', Valeur: pkg.dueDate },
    { Rubrique: 'Nombre de bénéficiaires (G30)', Valeur: pkg.totals.employeeCount },
    { Rubrique: 'Total Salaires Bruts Annuels (DZD)', Valeur: pkg.totals.totalGrossSalary },
    { Rubrique: 'Total Retenue CNAS 9% (DZD)', Valeur: pkg.totals.totalCnasEmployee },
    { Rubrique: 'Total Salaires Imposables (DZD)', Valeur: pkg.totals.totalTaxableSalary },
    { Rubrique: 'Total Avantages en Nature (DZD)', Valeur: pkg.totals.totalBenefitsInKind },
    { Rubrique: 'Total Indemnités Exonérées (DZD)', Valeur: pkg.totals.totalExemptAllowances },
    { Rubrique: 'Total IRG Retenu à la Source (DZD)', Valeur: pkg.totals.totalIrgWithheld },
    { Rubrique: 'Total Net Payé (DZD)', Valeur: pkg.totals.totalNetPaid },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(g29Sheet), 'G29_Recapitulatif');

  const g30Rows = pkg.beneficiaries.map((b, i) => ({
    'N°': i + 1,
    Matricule: b.employee.matricule,
    Nom: b.employee.lastName,
    Prénom: b.employee.firstName,
    NIN: b.employee.nin || 'MANQUANT',
    Situation: b.employee.familyStatus,
    Catégorie: b.employee.employmentCategory,
    Adresse: b.employee.address,
    'Date Entrée': b.employee.hireDate,
    'Mois Travaillés': b.monthsWorked,
    'Salaire Base': b.annualBaseSalary,
    'Primes Imposables': b.annualTaxableBonuses,
    'Avantages Nature': b.annualBenefitsInKind,
    'Brut Annuel': b.annualGrossSalary,
    'CNAS 9%': b.annualCnasEmployee,
    'Net Imposable': b.annualTaxableSalary,
    'Indemnités Exonérées': b.annualExemptAllowances,
    'IRG Retenu': b.annualIrgWithheld,
    'Net Payé': b.annualNetPaid,
    Alertes: [...b.missingFields, ...(b.duplicateWarning ? [b.duplicateWarning] : [])].join(' ; '),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(g30Rows), 'G30_Beneficiaires');

  const recRows = [
    {
      Contrôle: 'G29 Brut vs Compte 631',
      'Montant G29 (DZD)': pkg.totals.totalGrossSalary,
      'Référence Comptable / G50 (DZD)': pkg.reconciliation.ledgerAccount631,
      'Écart (DZD)': pkg.reconciliation.gapVs631,
    },
    {
      Contrôle: 'G29 IRG vs Compte 442',
      'Montant G29 (DZD)': pkg.totals.totalIrgWithheld,
      'Référence Comptable / G50 (DZD)': pkg.reconciliation.ledgerAccount442Irg,
      'Écart (DZD)': pkg.reconciliation.gapVs442,
    },
    {
      Contrôle: 'G29 IRG vs Cumul G50 / G50 Ter',
      'Montant G29 (DZD)': pkg.totals.totalIrgWithheld,
      'Référence Comptable / G50 (DZD)': pkg.reconciliation.declaredPeriodicG50Irg,
      'Écart (DZD)': pkg.reconciliation.gapVsG50,
    },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(recRows), 'Reconciliation');

  XLSX.writeFile(wb, `G29_G30_${pkg.fiscalYear}_${entity.nif || 'DZ'}.xlsx`);
}
