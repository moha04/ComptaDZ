import * as XLSX from 'xlsx';
import {
  EntryStatus,
  ExpenseCategory,
  ExpenseClaim,
  ExpenseClaimStatus,
  ExpensePolicyCheckResult,
  ExpensePolicyConfig,
  ExpensePolicyViolation,
  JournalEntry,
  JournalLine,
  UserRole,
} from '../types';
import { hasPermission } from './governanceEngine';

export {
  DEFAULT_EXPENSE_POLICY,
  EXPENSE_CATEGORY_META,
  EXPENSE_STATUS_LABELS,
} from './expensePolicyConfig';
import {
  EXPENSE_CATEGORY_META,
  EXPENSE_STATUS_LABELS,
} from './expensePolicyConfig';

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function computeClaimAmounts(
  input: {
    expenseMode: 'receipt' | 'mileage' | 'per_diem';
    distanceKm?: number;
    daysCount?: number;
    amountHt?: number;
    tvaAmount?: number;
    category: ExpenseCategory;
  },
  policy: ExpensePolicyConfig
): {
  amountHt: number;
  tvaAmount: number;
  amountTtc: number;
  mileageRateDzd?: number;
  perDiemRateDzd?: number;
} {
  if (input.expenseMode === 'mileage') {
    const km = Math.max(0, Number(input.distanceKm) || 0);
    const rate = Math.max(0, Number(policy.mileageRateDzdPerKm) || 0);
    const total = round2(km * rate);
    return {
      amountHt: total,
      tvaAmount: 0,
      amountTtc: total,
      mileageRateDzd: rate,
    };
  }
  if (input.expenseMode === 'per_diem') {
    const days = Math.max(0, Number(input.daysCount) || 0);
    const rate = Math.max(0, Number(policy.dailyPerDiemMealDzd) || 0);
    const total = round2(days * rate);
    return {
      amountHt: total,
      tvaAmount: 0,
      amountTtc: total,
      perDiemRateDzd: rate,
    };
  }
  const ht = round2(Math.max(0, Number(input.amountHt) || 0));
  const tva = round2(Math.max(0, Number(input.tvaAmount) || 0));
  return {
    amountHt: ht,
    tvaAmount: tva,
    amountTtc: round2(ht + tva),
  };
}

export function evaluateExpensePolicy(
  claim: Pick<
    ExpenseClaim,
    | 'employeeName'
    | 'title'
    | 'date'
    | 'category'
    | 'expenseMode'
    | 'daysCount'
    | 'amountHt'
    | 'tvaAmount'
    | 'amountTtc'
    | 'tvaRecoverable'
    | 'paymentMethod'
    | 'documentId'
    | 'documentFileName'
  >,
  policy: ExpensePolicyConfig
): ExpensePolicyCheckResult {
  const violations: ExpensePolicyViolation[] = [];

  if (!claim.employeeName?.trim()) {
    violations.push({
      code: 'MISSING_EMPLOYEE',
      severity: 'blocking',
      message: "Nom du salarié / bénéficiaire obligatoire.",
    });
  }
  if (!claim.title?.trim()) {
    violations.push({
      code: 'MISSING_TITLE',
      severity: 'blocking',
      message: 'Objet / motif de la note de frais obligatoire.',
    });
  }
  if (!Number.isFinite(claim.amountTtc) || claim.amountTtc <= 0) {
    violations.push({
      code: 'INVALID_AMOUNT',
      severity: 'blocking',
      message: 'Le montant total de la dépense doit être strictement positif.',
    });
  }

  // Receipt requirement check
  if (
    claim.expenseMode === 'receipt' &&
    claim.amountTtc > policy.receiptRequiredAboveDzd &&
    !claim.documentId &&
    !claim.documentFileName
  ) {
    violations.push({
      code: 'MISSING_RECEIPT',
      severity: 'warning',
      message: `Justificatif manquant : toute dépense > ${policy.receiptRequiredAboveDzd.toLocaleString()} DZD requiert un reçu numérisé.`,
    });
  }

  // Cash ceiling check
  if (claim.paymentMethod === 'cash' && claim.amountTtc > policy.cashPaymentCeilingDzd) {
    violations.push({
      code: 'CASH_CEILING_EXCEEDED',
      severity: 'warning',
      message: `Paiement en espèces (${claim.amountTtc.toLocaleString()} DZD) supérieur au plafond interne de ${policy.cashPaymentCeilingDzd.toLocaleString()} DZD.`,
    });
  }

  // Lodging cap
  if (claim.category === 'lodging') {
    const days = Math.max(1, Number(claim.daysCount) || 1);
    const perNight = claim.amountTtc / days;
    if (perNight > policy.dailyLodgingCapDzd) {
      violations.push({
        code: 'LODGING_CAP_EXCEEDED',
        severity: 'warning',
        message: `Coût hébergement (${round2(perNight).toLocaleString()} DZD/nuit) supérieur au plafond (${policy.dailyLodgingCapDzd.toLocaleString()} DZD/nuit).`,
      });
    }
  }

  // Entertainment / Meals cap
  if (claim.category === 'meals_entertainment' && claim.amountTtc > policy.entertainmentMaxDzd) {
    violations.push({
      code: 'ENTERTAINMENT_CAP_EXCEEDED',
      severity: 'warning',
      message: `Frais de réception/repas (${claim.amountTtc.toLocaleString()} DZD) dépassant le plafond de ${policy.entertainmentMaxDzd.toLocaleString()} DZD.`,
    });
  }

  // Non-recoverable VAT check (CTCA / DGI rules on entertainment / passenger transport)
  if (
    claim.tvaRecoverable &&
    claim.tvaAmount > 0 &&
    !policy.recoverableVatCategories.includes(claim.category)
  ) {
    violations.push({
      code: 'NON_RECOVERABLE_VAT_CATEGORY',
      severity: 'warning',
      message: `TVA marquée récupérable sur la catégorie "${EXPENSE_CATEGORY_META[claim.category].labelFr}" alors qu'elle est exclue du droit à déduction par défaut (CTCA Art. 41).`,
    });
  }

  // Weekend check (Algeria Friday = 5, Saturday = 6)
  if (!policy.allowWeekendClaims && claim.date) {
    const parsed = new Date(`${claim.date}T12:00:00`);
    if (!Number.isNaN(parsed.getTime())) {
      const day = parsed.getDay();
      if (day === 5 || day === 6) {
        violations.push({
          code: 'WEEKEND_EXPENSE',
          severity: 'warning',
          message: 'Dépense datée d’un jour de week-end (Vendredi/Samedi) : validation managériale requise.',
        });
      }
    }
  }

  const hasBlocking = violations.some((v) => v.severity === 'blocking');
  return {
    compliant: violations.length === 0,
    hasBlocking,
    violations,
  };
}

export function transitionExpenseClaimStatus(
  claim: ExpenseClaim,
  nextStatus: ExpenseClaimStatus,
  actor: string,
  role: UserRole,
  options: { rejectionReason?: string; reimbursementRef?: string; postedEntryId?: string } = {}
): { ok: true; updated: ExpenseClaim } | { ok: false; error: string } {
  const now = new Date().toISOString();

  if (nextStatus === 'submitted' || nextStatus === 'policy_flagged') {
    if (!hasPermission(role, 'expenses:submit')) {
      return { ok: false, error: 'Votre rôle ne permet pas de soumettre une note de frais.' };
    }
    if (claim.policyCheck.hasBlocking) {
      return {
        ok: false,
        error: 'Corrigez les anomalies bloquantes avant de soumettre la note de frais.',
      };
    }
    const target: ExpenseClaimStatus = claim.policyCheck.compliant ? 'submitted' : 'policy_flagged';
    return {
      ok: true,
      updated: {
        ...claim,
        status: target,
        submittedAt: now,
        updatedAt: now,
      },
    };
  }

  if (nextStatus === 'approved' || nextStatus === 'rejected') {
    if (!hasPermission(role, 'expenses:approve')) {
      return {
        ok: false,
        error: 'Permission requise (Réviseur / Comptable / Admin) pour approuver ou rejeter.',
      };
    }
    if (nextStatus === 'rejected' && !options.rejectionReason?.trim()) {
      return { ok: false, error: 'Motif de rejet obligatoire.' };
    }
    return {
      ok: true,
      updated: {
        ...claim,
        status: nextStatus,
        reviewedBy: actor,
        reviewedAt: now,
        rejectionReason: nextStatus === 'rejected' ? options.rejectionReason?.trim() : undefined,
        updatedAt: now,
      },
    };
  }

  if (nextStatus === 'reimbursed') {
    if (!hasPermission(role, 'expenses:approve')) {
      return { ok: false, error: 'Permission requise pour enregistrer un remboursement.' };
    }
    if (claim.status !== 'approved' && claim.status !== 'posted_scf') {
      return {
        ok: false,
        error: 'La note de frais doit être approuvée avant remboursement.',
      };
    }
    return {
      ok: true,
      updated: {
        ...claim,
        status: claim.postedEntryId ? 'posted_scf' : 'reimbursed',
        reimbursedAt: now,
        reimbursementRef: options.reimbursementRef?.trim() || `RMB-${Date.now().toString().slice(-6)}`,
        updatedAt: now,
      },
    };
  }

  if (nextStatus === 'posted_scf') {
    if (!hasPermission(role, 'expenses:post')) {
      return {
        ok: false,
        error: 'Permission comptable requise pour comptabiliser en journal SCF.',
      };
    }
    if (claim.postedEntryId) {
      return { ok: false, error: 'Cette note de frais est déjà comptabilisée au Livre Journal.' };
    }
    if (claim.status !== 'approved' && claim.status !== 'reimbursed') {
      return {
        ok: false,
        error: 'Seule une note de frais approuvée ou remboursée peut être générée en écriture SCF.',
      };
    }
    return {
      ok: true,
      updated: {
        ...claim,
        status: 'posted_scf',
        postedEntryId: options.postedEntryId,
        updatedAt: now,
      },
    };
  }

  return { ok: false, error: `Transition non supportée vers ${nextStatus}.` };
}

export function buildScfJournalEntryForExpense(
  claim: ExpenseClaim,
  fiscalYear: string
): JournalEntry {
  const meta = EXPENSE_CATEGORY_META[claim.category] || EXPENSE_CATEGORY_META.other;
  const deductVat = claim.tvaRecoverable && claim.tvaAmount > 0;
  const chargeAmount = deductVat ? round2(claim.amountHt) : round2(claim.amountTtc);
  const vatAmount = deductVat ? round2(claim.tvaAmount) : 0;
  const totalCredit = round2(chargeAmount + vatAmount);

  const creditAccount =
    claim.paymentMethod === 'company_card'
      ? { code: '512', name: 'Banques comptes courants' }
      : { code: '421', name: 'Personnel, rémunérations dues' };

  const lines: JournalLine[] = [
    {
      id: `exp_l1_${Date.now()}`,
      accountCode: meta.scfAccountCode,
      accountName: meta.scfAccountName,
      debit: chargeAmount,
      credit: 0,
    },
  ];

  if (vatAmount > 0) {
    lines.push({
      id: `exp_l2_${Date.now()}`,
      accountCode: '4456',
      accountName: 'TVA déductible sur biens et services',
      debit: vatAmount,
      credit: 0,
    });
  }

  lines.push({
    id: `exp_l3_${Date.now()}`,
    accountCode: creditAccount.code,
    accountName: creditAccount.name,
    auxiliaryName: claim.paymentMethod === 'company_card' ? undefined : claim.employeeName,
    debit: 0,
    credit: totalCredit,
  });

  const entryDate =
    claim.date && claim.date.startsWith(fiscalYear)
      ? claim.date
      : claim.date || `${fiscalYear}-12-31`;

  return {
    id: `entry_exp_${claim.id}_${Date.now()}`,
    date: entryDate,
    journalCode: meta.defaultJournal,
    description: `Note de frais · ${claim.employeeName} — ${claim.title}${claim.merchant ? ` (${claim.merchant})` : ''}`,
    lineReference: claim.id,
    lines,
    status: EntryStatus.CONFIRMED,
    documentId: claim.documentId,
    sourceType: 'manual',
    documentMetadata: {
      documentType: 'Note de frais',
      supplierOrClient: claim.merchant || claim.employeeName,
      htAmount: claim.amountHt,
      tvaAmount: vatAmount,
      ttcAmount: claim.amountTtc,
      paymentMethod: claim.paymentMethod,
    },
    validation: {
      valid: true,
      engine: 'expense-policy-scf',
      errors: [],
      warnings: claim.policyCheck.violations
        .filter((v) => v.severity === 'warning')
        .map((v) => ({ code: v.code, field: 'expense', message: v.message })),
      passedChecks: ['BALANCE_OK', 'EXPENSE_POLICY_VERIFIED'],
    },
  };
}

export function exportExpenseClaimsToExcel(claims: ExpenseClaim[], companyName: string): void {
  const wb = XLSX.utils.book_new();
  const rows = claims.map((c) => ({
    ID: c.id,
    Date: c.date,
    Salarié: c.employeeName,
    Département: c.department || '-',
    Objet: c.title,
    Catégorie: EXPENSE_CATEGORY_META[c.category]?.labelFr || c.category,
    Mode: c.expenseMode,
    'Km / Jours': c.distanceKm ?? c.daysCount ?? '-',
    'Montant HT (DZD)': c.amountHt,
    'TVA (DZD)': c.tvaAmount,
    'Montant TTC (DZD)': c.amountTtc,
    'TVA Récupérable': c.tvaRecoverable ? 'Oui' : 'Non',
    Règlement: c.paymentMethod,
    Statut: EXPENSE_STATUS_LABELS[c.status] || c.status,
    'Alertes Politique': c.policyCheck.violations.map((v) => v.message).join(' | ') || 'Conforme',
    'Réf. Écriture SCF': c.postedEntryId || '-',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Notes_de_frais');
  const safeName = (companyName || 'ComptaDZ').replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `Notes_de_frais_${safeName}.xlsx`);
}
