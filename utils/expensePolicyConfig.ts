import { ExpenseCategory, ExpenseClaimStatus, ExpensePolicyConfig } from '../types';

export const DEFAULT_EXPENSE_POLICY: ExpensePolicyConfig = {
  mileageRateDzdPerKm: 18,
  dailyPerDiemMealDzd: 2500,
  dailyLodgingCapDzd: 14000,
  entertainmentMaxDzd: 15000,
  cashPaymentCeilingDzd: 100000,
  receiptRequiredAboveDzd: 1500,
  allowWeekendClaims: false,
  recoverableVatCategories: ['lodging', 'supplies', 'telecom'],
};

export const EXPENSE_CATEGORY_META: Record<
  ExpenseCategory,
  {
    labelFr: string;
    labelEn: string;
    scfAccountCode: string;
    scfAccountName: string;
    defaultJournal: string;
  }
> = {
  transport_mileage: {
    labelFr: 'Déplacements, carburant & indemnités km',
    labelEn: 'Travel & Mileage',
    scfAccountCode: '625',
    scfAccountName: 'Déplacements, missions et réceptions',
    defaultJournal: 'O',
  },
  meals_entertainment: {
    labelFr: 'Repas d’affaires & réceptions',
    labelEn: 'Meals & Entertainment',
    scfAccountCode: '625',
    scfAccountName: 'Déplacements, missions et réceptions',
    defaultJournal: 'O',
  },
  lodging: {
    labelFr: 'Hébergement & hôtellerie mission',
    labelEn: 'Lodging & Hotels',
    scfAccountCode: '625',
    scfAccountName: 'Déplacements, missions et réceptions',
    defaultJournal: 'O',
  },
  supplies: {
    labelFr: 'Fournitures & petit matériel',
    labelEn: 'Office Supplies & Equipment',
    scfAccountCode: '606',
    scfAccountName: 'Achats non stockés de matières et fournitures',
    defaultJournal: 'A',
  },
  telecom: {
    labelFr: 'Télécoms, internet & affranchissement',
    labelEn: 'Telecom & Postal',
    scfAccountCode: '626',
    scfAccountName: 'Frais postaux et de télécommunications',
    defaultJournal: 'A',
  },
  other: {
    labelFr: 'Autres frais professionnels remboursables',
    labelEn: 'Other Business Expenses',
    scfAccountCode: '628',
    scfAccountName: 'Cotisations et divers',
    defaultJournal: 'O',
  },
};

export const EXPENSE_STATUS_LABELS: Record<ExpenseClaimStatus, string> = {
  draft: 'Brouillon',
  submitted: 'Soumise',
  policy_flagged: 'Alerte politique',
  approved: 'Approuvée',
  rejected: 'Rejetée',
  reimbursed: 'Remboursée',
  posted_scf: 'Comptabilisée SCF',
};
