import {
  AccountSCF,
  AssetCategoryCode,
  Contact,
  EntryStatus,
  JournalAutoMode,
  JournalDefinition,
  JournalEntry,
  JournalLine,
  JournalNature,
  Language,
  OpeningInvoiceItem,
} from '../types';
import {
  getScfAccountLabel,
  isAuxiliarySupportedCode,
} from '../data/scfChartOfAccounts';

export const DEFAULT_JOURNALS: JournalDefinition[] = [
  {
    code: 'A',
    label: 'ACHATS',
    labelAr: 'المشتريات',
    labelEn: 'PURCHASES',
    nature: 'achats',
    autoMode: 'auto_credit',
    mainAccount: '401',
    folio: 1,
    isSystem: true,
  },
  {
    code: 'B',
    label: 'BANQUE',
    labelAr: 'البنك',
    labelEn: 'BANK',
    nature: 'banque',
    autoMode: 'auto_both',
    mainAccount: '512',
    folio: 1,
    isSystem: true,
  },
  {
    code: 'C',
    label: 'CAISSE',
    labelAr: 'الصندوق',
    labelEn: 'CASH',
    nature: 'caisse',
    autoMode: 'auto_both',
    mainAccount: '53',
    folio: 1,
    isSystem: true,
  },
  {
    code: 'O',
    label: 'OPERATIONS DIVERS',
    labelAr: 'عمليات مختلفة',
    labelEn: 'MISCELLANEOUS',
    nature: 'divers',
    autoMode: 'none',
    folio: 1,
    isSystem: true,
  },
  {
    code: 'O1',
    label: 'REOUVERTURE',
    labelAr: 'إعادة الفتح (الرصيد الافتتاحي)',
    labelEn: 'OPENING BALANCE',
    nature: 'reouverture',
    autoMode: 'none',
    folio: 1,
    isSystem: true,
  },
  {
    code: 'V',
    label: 'VENTES',
    labelAr: 'المبيعات',
    labelEn: 'SALES',
    nature: 'ventes',
    autoMode: 'auto_debit',
    mainAccount: '411',
    folio: 1,
    isSystem: true,
  },
];

export const JOURNAL_NATURE_LABELS: Record<JournalNature, { fr: string; ar: string; en: string }> = {
  achats: { fr: 'Achats', ar: 'المشتريات', en: 'Purchases' },
  ventes: { fr: 'Ventes', ar: 'المبيعات', en: 'Sales' },
  banque: { fr: 'Banque', ar: 'البنك', en: 'Bank' },
  caisse: { fr: 'Caisse', ar: 'الصندوق', en: 'Cash' },
  divers: { fr: 'Divers', ar: 'عمليات مختلفة', en: 'Miscellaneous' },
  reouverture: { fr: 'Réouverture', ar: 'إعادة الفتح', en: 'Opening' },
};

export const JOURNAL_AUTO_MODE_LABELS: Record<JournalAutoMode, { fr: string; ar: string; en: string }> = {
  none: {
    fr: 'Saisie libre (équilibrage manuel)',
    ar: 'إدخال حر (موازنة يدوية)',
    en: 'Manual balancing',
  },
  auto_both: {
    fr: 'Débit / Crédit automatique (compte principal)',
    ar: 'خصم وإيداع تلقائي (الحساب الرئيسي)',
    en: 'Auto Debit & Credit (main account)',
  },
  auto_debit: {
    fr: 'Débit automatique (encaissement / client)',
    ar: 'إيداع / مدين تلقائي (تحصيل)',
    en: 'Auto Debit (receipt / receivable)',
  },
  auto_credit: {
    fr: 'Crédit automatique (décaissement / fournisseur)',
    ar: 'خصم / دائن تلقائي (دفع / مورد)',
    en: 'Auto Credit (payment / payable)',
  },
};

export function getJournalDisplayLabel(journal: JournalDefinition, lang: Language): string {
  if (lang === 'ar' && journal.labelAr) return journal.labelAr;
  if (lang === 'en' && journal.labelEn) return journal.labelEn;
  return journal.label;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function mergeWithDefaultJournals(persisted?: JournalDefinition[] | null): JournalDefinition[] {
  const byCode = new Map<string, JournalDefinition>();
  for (const def of DEFAULT_JOURNALS) {
    byCode.set(def.code.toUpperCase(), { ...def });
  }
  if (Array.isArray(persisted)) {
    for (const item of persisted) {
      if (!item || typeof item.code !== 'string' || !item.code.trim()) continue;
      const code = item.code.trim().toUpperCase();
      const existing = byCode.get(code);
      byCode.set(code, {
        ...(existing || {}),
        ...item,
        code,
        label: (item.label || existing?.label || code).trim(),
        labelAr: item.labelAr || existing?.labelAr,
        labelEn: item.labelEn || existing?.labelEn,
        nature: item.nature || existing?.nature || 'divers',
        autoMode: item.autoMode || existing?.autoMode || 'none',
        isSystem: existing ? existing.isSystem : Boolean(item.isSystem),
      });
    }
  }
  return Array.from(byCode.values()).sort((a, b) => a.code.localeCompare(b.code, 'en'));
}

export function inferJournalCode(entry: JournalEntry): string {
  if (entry.journalCode && entry.journalCode.trim()) {
    return entry.journalCode.trim().toUpperCase();
  }

  const desc = (entry.description || '').toLowerCase();
  const docType = (entry.documentMetadata?.documentType || '').toLowerCase();

  if (
    /r[eé]ouverture|a[-\s]?nouveau|ouverture|bilan\s+d['’]ouverture|capital\s+social/i.test(desc)
  ) {
    return 'O1';
  }

  const codes = (entry.lines || []).map((l) => (l.accountCode || '').trim());
  const hasRevenue = codes.some((c) => /^7[0-5]/.test(c));
  const hasPurchaseExpense = codes.some((c) => /^6[0-2]/.test(c) || /^38/.test(c));
  const hasSupplier = codes.some((c) => c.startsWith('401') || c.startsWith('404'));
  const hasClient = codes.some((c) => c.startsWith('411') || c.startsWith('413'));
  const hasBank = codes.some((c) => c.startsWith('512'));
  const hasCash = codes.some((c) => c.startsWith('53'));

  if (hasRevenue || (hasClient && !hasBank && !hasCash) || docType.includes('vente')) {
    return 'V';
  }
  if (hasPurchaseExpense || (hasSupplier && !hasBank && !hasCash) || docType.includes('achat')) {
    return 'A';
  }
  if (hasBank) {
    return 'B';
  }
  if (hasCash) {
    return 'C';
  }
  return 'O';
}

export function doesAccountSupportAuxiliary(code: string, catalog?: AccountSCF[]): boolean {
  const clean = (code || '').trim();
  if (!clean) return false;
  const exact = catalog?.find((a) => a.code === clean);
  if (exact && typeof exact.supportsAuxiliary === 'boolean') {
    return exact.supportsAuxiliary;
  }
  return clean.length >= 2 && isAuxiliarySupportedCode(clean);
}

export function formatAuxiliaryCode(type: 'client' | 'supplier', index: number): string {
  const prefix = type === 'supplier' ? 'F' : 'C';
  return `${prefix}${String(index).padStart(7, '0')}`;
}

export function normalizeContactsWithCodes(contacts: Contact[]): Contact[] {
  let maxSupplier = 0;
  let maxClient = 0;

  for (const c of contacts) {
    if (c.code) {
      const m = /^([FC])(\d+)$/i.exec(c.code.trim());
      if (m) {
        const num = parseInt(m[2], 10);
        if (m[1].toUpperCase() === 'F') maxSupplier = Math.max(maxSupplier, num);
        if (m[1].toUpperCase() === 'C') maxClient = Math.max(maxClient, num);
      }
    }
  }

  return contacts.map((c) => {
    let code = c.code?.trim().toUpperCase();
    if (!code) {
      if (c.type === 'supplier') {
        maxSupplier += 1;
        code = formatAuxiliaryCode('supplier', maxSupplier);
      } else {
        maxClient += 1;
        code = formatAuxiliaryCode('client', maxClient);
      }
    }
    const collectiveAccount =
      c.collectiveAccount?.trim() || (c.type === 'supplier' ? '401' : '411');

    return {
      ...c,
      code,
      collectiveAccount,
    };
  });
}

interface LedgerMovementItem {
  entryId: string;
  lineId: string;
  date: string;
  journalCode: string;
  pieceRef: string;
  description: string;
  accountCode: string;
  accountName: string;
  auxiliaryCode?: string;
  auxiliaryName?: string;
  debit: number;
  credit: number;
  runningBalance: number;
  runningAbs: number;
  runningSense: 'D' | 'C' | '';
}

interface JournalSummaryRow {
  journal: JournalDefinition;
  mvmDebit: number;
  mvmCredit: number;
  entryCount: number;
  isBalanced: boolean;
  entries: Array<
    JournalEntry & {
      resolvedJournalCode: string;
      totalDebit: number;
      totalCredit: number;
    }
  >;
}

interface JournalsReport {
  rows: JournalSummaryRow[];
  totalDebit: number;
  totalCredit: number;
  totalEntries: number;
}

export function computeJournalSummaries(
  entries: JournalEntry[],
  journals: JournalDefinition[]
): JournalsReport {
  const merged = mergeWithDefaultJournals(journals);
  const byCode = new Map<string, JournalDefinition>();
  for (const j of merged) {
    byCode.set(j.code.toUpperCase(), j);
  }

  const bucket = new Map<
    string,
    {
      mvmDebit: number;
      mvmCredit: number;
      entries: JournalSummaryRow['entries'];
    }
  >();

  for (const j of merged) {
    bucket.set(j.code.toUpperCase(), { mvmDebit: 0, mvmCredit: 0, entries: [] });
  }

  const sortedEntries = [...entries].sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  for (const entry of sortedEntries) {
    const code = inferJournalCode(entry);
    if (!byCode.has(code)) {
      byCode.set(code, {
        code,
        label: `JOURNAL ${code}`,
        nature: 'divers',
        folio: 1,
        isSystem: false,
      });
    }
    if (!bucket.has(code)) {
      bucket.set(code, { mvmDebit: 0, mvmCredit: 0, entries: [] });
    }
    const totalDebit = round2(
      (entry.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0)
    );
    const totalCredit = round2(
      (entry.lines || []).reduce((s, l) => s + (Number(l.credit) || 0), 0)
    );
    const rec = bucket.get(code)!;
    rec.mvmDebit = round2(rec.mvmDebit + totalDebit);
    rec.mvmCredit = round2(rec.mvmCredit + totalCredit);
    rec.entries.push({
      ...entry,
      resolvedJournalCode: code,
      totalDebit,
      totalCredit,
    });
  }

  const rows: JournalSummaryRow[] = Array.from(byCode.values())
    .sort((a, b) => a.code.localeCompare(b.code, 'en'))
    .map((journal) => {
      const rec = bucket.get(journal.code.toUpperCase()) || {
        mvmDebit: 0,
        mvmCredit: 0,
        entries: [],
      };
      return {
        journal,
        mvmDebit: rec.mvmDebit,
        mvmCredit: rec.mvmCredit,
        entryCount: rec.entries.length,
        isBalanced: Math.abs(rec.mvmDebit - rec.mvmCredit) < 0.01,
        entries: rec.entries,
      };
    });

  return {
    rows,
    totalDebit: round2(rows.reduce((s, r) => s + r.mvmDebit, 0)),
    totalCredit: round2(rows.reduce((s, r) => s + r.mvmCredit, 0)),
    totalEntries: entries.length,
  };
}

type BalancePolarity = 'debit' | 'credit' | 'zero';

interface AccountBalanceRow {
  code: string;
  label: string;
  labelAr?: string;
  supportsAuxiliary: boolean;
  isSystem: boolean;
  mvmDebit: number;
  mvmCredit: number;
  sldDebit: number;
  sldCredit: number;
  polarity: BalancePolarity;
  movementCount: number;
  movements: LedgerMovementItem[];
}

interface AccountsBalanceReport {
  rows: AccountBalanceRow[];
  totalMvmDebit: number;
  totalMvmCredit: number;
  totalSldDebit: number;
  totalSldCredit: number;
  activeAccountsCount: number;
  isBalanced: boolean;
}

export function computeAccountBalanceSummaries(
  entries: JournalEntry[],
  accounts: AccountSCF[],
  lang: Language = 'fr'
): AccountsBalanceReport {
  const byCode = new Map<
    string,
    {
      code: string;
      label: string;
      labelAr?: string;
      supportsAuxiliary: boolean;
      isSystem: boolean;
      mvmDebit: number;
      mvmCredit: number;
      rawMovements: Array<Omit<LedgerMovementItem, 'runningBalance' | 'runningAbs' | 'runningSense'>>;
    }
  >();

  for (const acc of accounts) {
    byCode.set(acc.code, {
      code: acc.code,
      label: getScfAccountLabel(acc, lang),
      labelAr: acc.nameAr,
      supportsAuxiliary: Boolean(acc.supportsAuxiliary ?? isAuxiliarySupportedCode(acc.code)),
      isSystem: acc.isSystem !== false,
      mvmDebit: 0,
      mvmCredit: 0,
      rawMovements: [],
    });
  }

  const sortedEntries = [...entries].sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  for (const entry of sortedEntries) {
    const jCode = inferJournalCode(entry);
    const pieceRef =
      entry.lineReference || entry.documentMetadata?.invoiceNumber || entry.id.slice(0, 8);

    for (const line of entry.lines || []) {
      const code = (line.accountCode || '').trim();
      if (!code) continue;

      if (!byCode.has(code)) {
        byCode.set(code, {
          code,
          label: line.accountName || `Compte ${code}`,
          supportsAuxiliary: isAuxiliarySupportedCode(code),
          isSystem: false,
          mvmDebit: 0,
          mvmCredit: 0,
          rawMovements: [],
        });
      }

      const debit = round2(Number(line.debit) || 0);
      const credit = round2(Number(line.credit) || 0);
      const rec = byCode.get(code)!;
      rec.mvmDebit = round2(rec.mvmDebit + debit);
      rec.mvmCredit = round2(rec.mvmCredit + credit);
      rec.rawMovements.push({
        entryId: entry.id,
        lineId: line.id,
        date: entry.date,
        journalCode: jCode,
        pieceRef,
        description: entry.description,
        accountCode: code,
        accountName: line.accountName || rec.label,
        auxiliaryCode: line.auxiliaryCode,
        auxiliaryName: line.auxiliaryName || entry.documentMetadata?.supplierOrClient,
        debit,
        credit,
      });
    }
  }

  const rows: AccountBalanceRow[] = Array.from(byCode.values())
    .sort((a, b) => a.code.localeCompare(b.code, 'en'))
    .map((rec) => {
      const diff = round2(rec.mvmDebit - rec.mvmCredit);
      const sldDebit = diff > 0.005 ? diff : 0;
      const sldCredit = diff < -0.005 ? Math.abs(diff) : 0;
      const polarity: BalancePolarity =
        sldDebit > 0 ? 'debit' : sldCredit > 0 ? 'credit' : 'zero';

      let running = 0;
      const movements: LedgerMovementItem[] = rec.rawMovements.map((m) => {
        running = round2(running + m.debit - m.credit);
        const abs = round2(Math.abs(running));
        const sense: 'D' | 'C' | '' = running > 0.005 ? 'D' : running < -0.005 ? 'C' : '';
        return {
          ...m,
          runningBalance: running,
          runningAbs: abs,
          runningSense: sense,
        };
      });

      return {
        code: rec.code,
        label: rec.label,
        labelAr: rec.labelAr,
        supportsAuxiliary: rec.supportsAuxiliary,
        isSystem: rec.isSystem,
        mvmDebit: rec.mvmDebit,
        mvmCredit: rec.mvmCredit,
        sldDebit,
        sldCredit,
        polarity,
        movementCount: movements.length,
        movements,
      };
    });

  const totalMvmDebit = round2(rows.reduce((s, r) => s + r.mvmDebit, 0));
  const totalMvmCredit = round2(rows.reduce((s, r) => s + r.mvmCredit, 0));
  const totalSldDebit = round2(rows.reduce((s, r) => s + r.sldDebit, 0));
  const totalSldCredit = round2(rows.reduce((s, r) => s + r.sldCredit, 0));

  return {
    rows,
    totalMvmDebit,
    totalMvmCredit,
    totalSldDebit,
    totalSldCredit,
    activeAccountsCount: rows.filter((r) => r.movementCount > 0).length,
    isBalanced:
      Math.abs(totalMvmDebit - totalMvmCredit) < 0.01 &&
      Math.abs(totalSldDebit - totalSldCredit) < 0.01,
  };
}

interface AuxiliarySummaryRow {
  contact: Contact & { code: string; collectiveAccount: string };
  mvmDebit: number;
  mvmCredit: number;
  sldDebit: number;
  sldCredit: number;
  polarity: BalancePolarity;
  movementCount: number;
  movements: LedgerMovementItem[];
}

interface AuxiliariesReport {
  rows: AuxiliarySummaryRow[];
  totalMvmDebit: number;
  totalMvmCredit: number;
  totalSldDebit: number;
  totalSldCredit: number;
}

function matchContactForLine(
  line: JournalLine,
  entry: JournalEntry,
  contacts: Array<Contact & { code: string; collectiveAccount: string }>
): (Contact & { code: string; collectiveAccount: string }) | undefined {
  if (line.auxiliaryCode) {
    const byExplicitCode = contacts.find(
      (c) => c.code.toUpperCase() === line.auxiliaryCode!.trim().toUpperCase()
    );
    if (byExplicitCode) return byExplicitCode;
  }

  const accCode = (line.accountCode || '').trim();
  if (!isAuxiliarySupportedCode(accCode)) return undefined;

  const entryNif = (entry.documentMetadata?.nif || '').trim();
  if (entryNif) {
    const byNif = contacts.find((c) => (c.nif || '').trim() === entryNif);
    if (byNif) return byNif;
  }

  const candidateText = [
    line.auxiliaryName || '',
    entry.documentMetadata?.supplierOrClient || '',
    entry.description || '',
  ]
    .join(' ')
    .toLowerCase();

  if (!candidateText.trim()) return undefined;

  // Prefer matching collective side (40x -> supplier, 41x -> client)
  const expectedType: 'supplier' | 'client' | null = accCode.startsWith('40')
    ? 'supplier'
    : accCode.startsWith('41')
    ? 'client'
    : null;

  const prioritized = expectedType
    ? [
        ...contacts.filter((c) => c.type === expectedType),
        ...contacts.filter((c) => c.type !== expectedType),
      ]
    : contacts;

  for (const contact of prioritized) {
    const nameLower = contact.name.trim().toLowerCase();
    if (nameLower.length >= 3 && candidateText.includes(nameLower)) {
      return contact;
    }
    const coreWords = nameLower
      .replace(/\b(sarl|eurl|spa|snc|ets|ste)\b/g, '')
      .trim();
    if (coreWords.length >= 4 && candidateText.includes(coreWords)) {
      return contact;
    }
  }

  return undefined;
}

export function computeAuxiliarySummaries(
  entries: JournalEntry[],
  contacts: Contact[]
): AuxiliariesReport {
  const normalized = normalizeContactsWithCodes(contacts) as Array<
    Contact & { code: string; collectiveAccount: string }
  >;

  const bucket = new Map<
    string,
    {
      contact: Contact & { code: string; collectiveAccount: string };
      mvmDebit: number;
      mvmCredit: number;
      rawMovements: Array<Omit<LedgerMovementItem, 'runningBalance' | 'runningAbs' | 'runningSense'>>;
    }
  >();

  for (const c of normalized) {
    bucket.set(c.code, {
      contact: c,
      mvmDebit: 0,
      mvmCredit: 0,
      rawMovements: [],
    });
  }

  const sortedEntries = [...entries].sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  for (const entry of sortedEntries) {
    const jCode = inferJournalCode(entry);
    const pieceRef =
      entry.lineReference || entry.documentMetadata?.invoiceNumber || entry.id.slice(0, 8);

    for (const line of entry.lines || []) {
      const matched = matchContactForLine(line, entry, normalized);
      if (!matched) continue;

      const debit = round2(Number(line.debit) || 0);
      const credit = round2(Number(line.credit) || 0);
      const rec = bucket.get(matched.code);
      if (!rec) continue;

      rec.mvmDebit = round2(rec.mvmDebit + debit);
      rec.mvmCredit = round2(rec.mvmCredit + credit);
      rec.rawMovements.push({
        entryId: entry.id,
        lineId: line.id,
        date: entry.date,
        journalCode: jCode,
        pieceRef,
        description: entry.description,
        accountCode: line.accountCode,
        accountName: line.accountName,
        auxiliaryCode: matched.code,
        auxiliaryName: matched.name,
        debit,
        credit,
      });
    }
  }

  const rows: AuxiliarySummaryRow[] = Array.from(bucket.values())
    .sort((a, b) => a.contact.code.localeCompare(b.contact.code, 'en'))
    .map((rec) => {
      const diff = round2(rec.mvmDebit - rec.mvmCredit);
      const sldDebit = diff > 0.005 ? diff : 0;
      const sldCredit = diff < -0.005 ? Math.abs(diff) : 0;
      const polarity: BalancePolarity =
        sldDebit > 0 ? 'debit' : sldCredit > 0 ? 'credit' : 'zero';

      let running = 0;
      const movements: LedgerMovementItem[] = rec.rawMovements.map((m) => {
        running = round2(running + m.debit - m.credit);
        const abs = round2(Math.abs(running));
        const sense: 'D' | 'C' | '' = running > 0.005 ? 'D' : running < -0.005 ? 'C' : '';
        return {
          ...m,
          runningBalance: running,
          runningAbs: abs,
          runningSense: sense,
        };
      });

      return {
        contact: rec.contact,
        mvmDebit: rec.mvmDebit,
        mvmCredit: rec.mvmCredit,
        sldDebit,
        sldCredit,
        polarity,
        movementCount: movements.length,
        movements,
      };
    });

  return {
    rows,
    totalMvmDebit: round2(rows.reduce((s, r) => s + r.mvmDebit, 0)),
    totalMvmCredit: round2(rows.reduce((s, r) => s + r.mvmCredit, 0)),
    totalSldDebit: round2(rows.reduce((s, r) => s + r.sldDebit, 0)),
    totalSldCredit: round2(rows.reduce((s, r) => s + r.sldCredit, 0)),
  };
}

// ============================================================================
// PC COMPTA / ALGERIAN WORKFLOW HELPERS:
// 1. Auto-counterpart balancing for journals (خصم/إيداع تلقائي)
// 2. Class 2 fixed asset detection (فتح بطاقة الأصل تلقائياً)
// 3. 3-Method entry correction builders (تعديل مباشر / قيد عكسي / مبلغ سالب)
// 4. Opening balance unpaid invoices & settlements (الرصيد الافتتاحي كفواتير غير مسددة)
// ============================================================================

export function buildAutoCounterpartLine(
  lines: JournalLine[],
  journal: JournalDefinition | undefined,
  accounts: AccountSCF[],
  lang: Language = 'fr'
): { lines: JournalLine[]; applied: boolean; error?: string } {
  if (!journal || !journal.mainAccount || !journal.autoMode || journal.autoMode === 'none') {
    return {
      lines,
      applied: false,
      error:
        lang === 'ar'
          ? 'هذه اليومية غير مضبوطة على الخصم/الإيداع التلقائي أو لا تحتوي على حساب رئيسي.'
          : lang === 'en'
          ? 'This journal is not configured with an automatic main account counterpart.'
          : 'Ce journal ne possède pas de compte principal ou de mode contrepartie automatique.',
    };
  }

  const mainCode = journal.mainAccount.trim();
  const nonEmptyLines = lines.filter(
    (l) => l.accountCode.trim() || (Number(l.debit) || 0) !== 0 || (Number(l.credit) || 0) !== 0
  );
  const baseLines = nonEmptyLines.length > 0 ? nonEmptyLines : lines;

  const totalDebit = round2(baseLines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const totalCredit = round2(baseLines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
  const diff = round2(totalDebit - totalCredit);

  if (Math.abs(diff) < 0.01) {
    return { lines: baseLines, applied: false };
  }

  // diff > 0 means Debit > Credit -> we need a Credit line on mainAccount
  // diff < 0 means Credit > Debit -> we need a Debit line on mainAccount
  const neededSide: 'debit' | 'credit' = diff > 0 ? 'credit' : 'debit';
  const amount = round2(Math.abs(diff));

  if (journal.autoMode === 'auto_debit' && neededSide !== 'debit') {
    return {
      lines: baseLines,
      applied: false,
      error:
        lang === 'ar'
          ? `اليومية ${journal.code} مضبوطة على الإيداع (المدين) التلقائي فقط للحساب ${mainCode}.`
          : lang === 'en'
          ? `Journal ${journal.code} is set to Auto Debit only for main account ${mainCode}.`
          : `Le journal ${journal.code} est configuré en Débit automatique uniquement pour ${mainCode}.`,
    };
  }
  if (journal.autoMode === 'auto_credit' && neededSide !== 'credit') {
    return {
      lines: baseLines,
      applied: false,
      error:
        lang === 'ar'
          ? `اليومية ${journal.code} مضبوطة على الخصم (الدائن) التلقائي فقط للحساب ${mainCode}.`
          : lang === 'en'
          ? `Journal ${journal.code} is set to Auto Credit only for main account ${mainCode}.`
          : `Le journal ${journal.code} est configuré en Crédit automatique uniquement pour ${mainCode}.`,
    };
  }

  const matchedAcc = accounts.find((a) => a.code === mainCode);
  const accName = matchedAcc
    ? getScfAccountLabel(matchedAcc, lang)
    : `${journal.label} (${mainCode})`;

  const counterpartLine: JournalLine = {
    id: `auto_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    accountCode: mainCode,
    accountName: accName,
    debit: neededSide === 'debit' ? amount : 0,
    credit: neededSide === 'credit' ? amount : 0,
  };

  return {
    lines: [...baseLines, counterpartLine],
    applied: true,
  };
}

export interface DetectedAssetFromEntry {
  assetAccountCode: string;
  categoryCode: AssetCategoryCode;
  acquisitionCost: number;
  suggestedName: string;
  acquisitionDate: string;
  entryId: string;
}

function inferAssetCategoryFromCode(accountCode: string): AssetCategoryCode {
  const code = (accountCode || '').trim();
  if (code.startsWith('20')) return '204';
  if (code.startsWith('211') || code.startsWith('212')) return '211';
  if (code.startsWith('213')) return '213';
  if (code.startsWith('215')) return '215';
  return '218';
}

export function detectFixedAssetAccountsInEntry(entry: JournalEntry): DetectedAssetFromEntry | null {
  if (entry.correctionType === 'reversal' || entry.correctionType === 'negative_storno') {
    return null;
  }
  const assetLines = (entry.lines || []).filter((l) => {
    const code = (l.accountCode || '').trim();
    const debit = Number(l.debit) || 0;
    // Class 2 immobilisations (20x or 21x), excluding depreciation 28x, impairment 29x, financial 26x/27x, advances 238
    return debit > 0 && (/^20\d*/.test(code) || /^21\d*/.test(code));
  });

  if (assetLines.length === 0) return null;

  const primary = assetLines[0];
  const totalCost = round2(assetLines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  return {
    assetAccountCode: primary.accountCode.trim(),
    categoryCode: inferAssetCategoryFromCode(primary.accountCode),
    acquisitionCost: totalCost,
    suggestedName:
      entry.description && !/^libellé/i.test(entry.description)
        ? entry.description
        : primary.accountName || `Immobilisation ${primary.accountCode}`,
    acquisitionDate: entry.date,
    entryId: entry.id,
  };
}

export function buildReversalEntry(
  original: JournalEntry,
  options: {
    date: string;
    journalCode?: string;
    folioNumber?: number;
    reason?: string;
    lang?: Language;
  }
): JournalEntry {
  const prefix =
    options.lang === 'ar'
      ? '[قيد عكسي]'
      : options.lang === 'en'
      ? '[REVERSAL]'
      : '[CONTRE-PASSATION]';
  const reasonSuffix = options.reason?.trim() ? ` — ${options.reason.trim()}` : '';

  return {
    id: `rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    date: options.date || original.date,
    journalCode: options.journalCode || original.journalCode || inferJournalCode(original),
    folioNumber: options.folioNumber ?? original.folioNumber ?? 1,
    correctionType: 'reversal',
    correctedEntryId: original.id,
    correctionReason: options.reason?.trim() || undefined,
    description: `${prefix} ${original.description}${reasonSuffix}`,
    lineReference: original.lineReference ? `REV-${original.lineReference}` : undefined,
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
    lines: (original.lines || []).map((l, idx) => ({
      ...l,
      id: `rl_${idx}_${Date.now().toString(36)}`,
      debit: round2(Number(l.credit) || 0),
      credit: round2(Number(l.debit) || 0),
    })),
  };
}

export function buildNegativeStornoEntry(
  original: JournalEntry,
  options: {
    date: string;
    journalCode?: string;
    folioNumber?: number;
    reason?: string;
    lang?: Language;
  }
): JournalEntry {
  const prefix =
    options.lang === 'ar'
      ? '[إبطال بمبلغ سالب]'
      : options.lang === 'en'
      ? '[NEGATIVE STORNO]'
      : '[ANNULATION NÉGATIVE]';
  const reasonSuffix = options.reason?.trim() ? ` — ${options.reason.trim()}` : '';

  return {
    id: `neg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    date: options.date || original.date,
    journalCode: options.journalCode || original.journalCode || inferJournalCode(original),
    folioNumber: options.folioNumber ?? original.folioNumber ?? 1,
    correctionType: 'negative_storno',
    correctedEntryId: original.id,
    correctionReason: options.reason?.trim() || undefined,
    description: `${prefix} ${original.description}${reasonSuffix}`,
    lineReference: original.lineReference ? `NEG-${original.lineReference}` : undefined,
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
    lines: (original.lines || []).map((l, idx) => ({
      ...l,
      id: `nl_${idx}_${Date.now().toString(36)}`,
      debit: round2(-(Number(l.debit) || 0)),
      credit: round2(-(Number(l.credit) || 0)),
    })),
  };
}

export function buildOpeningInvoicesEntry(
  invoices: OpeningInvoiceItem[],
  extraLines: JournalLine[],
  fiscalYear: string,
  date: string,
  lang: Language = 'fr'
): JournalEntry {
  const entryId = `open_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const invoiceLines: JournalLine[] = invoices.map((inv, idx) => ({
    id: `oi_${idx}_${Date.now().toString(36)}`,
    accountCode: inv.accountCode || (inv.direction === 'receivable' ? '411' : '401'),
    accountName:
      inv.direction === 'receivable'
        ? trLabel(lang, `Client à l'ouverture — ${inv.auxiliaryName}`, `رصيد افتتاحي زبون — ${inv.auxiliaryName}`, `Opening Client — ${inv.auxiliaryName}`)
        : trLabel(lang, `Fournisseur à l'ouverture — ${inv.auxiliaryName}`, `رصيد افتتاحي مورد — ${inv.auxiliaryName}`, `Opening Supplier — ${inv.auxiliaryName}`),
    auxiliaryCode: inv.auxiliaryCode,
    auxiliaryName: inv.auxiliaryName,
    invoiceRef: inv.invoiceNumber,
    dueDate: inv.dueDate,
    debit: inv.direction === 'receivable' ? round2(inv.originalAmount) : 0,
    credit: inv.direction === 'payable' ? round2(inv.originalAmount) : 0,
  }));

  const cleanedExtra = extraLines.filter(
    (l) => l.accountCode.trim() && ((Number(l.debit) || 0) > 0 || (Number(l.credit) || 0) > 0)
  );

  const combined = [...invoiceLines, ...cleanedExtra];
  const totD = round2(combined.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const totC = round2(combined.reduce((s, l) => s + (Number(l.credit) || 0), 0));
  const diff = round2(totD - totC);

  if (Math.abs(diff) >= 0.01) {
    combined.push({
      id: `oi_bal_${Date.now().toString(36)}`,
      accountCode: '890',
      accountName: trLabel(
        lang,
        "Bilan d'ouverture / Contrepartie A-Nouveaux",
        'الميزانية الافتتاحية / مقابل الأرصدة الافتتاحية',
        'Opening Balance Offset'
      ),
      debit: diff < 0 ? round2(Math.abs(diff)) : 0,
      credit: diff > 0 ? round2(Math.abs(diff)) : 0,
    });
  }

  return {
    id: entryId,
    date: date || `${fiscalYear}-01-01`,
    journalCode: 'O1',
    folioNumber: 1,
    isOpeningBalance: true,
    lineReference: `AN-${fiscalYear}`,
    description: trLabel(
      lang,
      `À-Nouveaux ${fiscalYear} — Reprise factures non soldées (${invoices.length})`,
      `الرصيد الافتتاحي ${fiscalYear} — فواتير غير مسددة (${invoices.length})`,
      `Opening Balance ${fiscalYear} — Unpaid Invoices (${invoices.length})`
    ),
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
    lines: combined,
  };
}

export function buildOpeningInvoiceSettlementEntry(
  invoice: OpeningInvoiceItem,
  journal: JournalDefinition,
  amount: number,
  date: string,
  lang: Language = 'fr'
): JournalEntry {
  const cleanAmt = round2(amount);
  const treasuryCode = journal.mainAccount?.trim() || (journal.nature === 'caisse' ? '53' : '512');
  const treasuryLabel =
    treasuryCode.startsWith('53')
      ? trLabel(lang, 'Caisse', 'الصندوق', 'Cash')
      : trLabel(lang, 'Banque', 'البنك', 'Bank');

  const thirdCode = invoice.accountCode || (invoice.direction === 'receivable' ? '411' : '401');
  const thirdLabel =
    invoice.direction === 'receivable'
      ? trLabel(lang, 'Clients', 'الزبائن', 'Clients')
      : trLabel(lang, 'Fournisseurs', 'الموردون', 'Suppliers');

  const lines: JournalLine[] =
    invoice.direction === 'receivable'
      ? [
          {
            id: `stl_t_${Date.now().toString(36)}`,
            accountCode: treasuryCode,
            accountName: treasuryLabel,
            debit: cleanAmt,
            credit: 0,
          },
          {
            id: `stl_c_${Date.now().toString(36)}`,
            accountCode: thirdCode,
            accountName: thirdLabel,
            auxiliaryCode: invoice.auxiliaryCode,
            auxiliaryName: invoice.auxiliaryName,
            invoiceRef: invoice.invoiceNumber,
            debit: 0,
            credit: cleanAmt,
          },
        ]
      : [
          {
            id: `stl_f_${Date.now().toString(36)}`,
            accountCode: thirdCode,
            accountName: thirdLabel,
            auxiliaryCode: invoice.auxiliaryCode,
            auxiliaryName: invoice.auxiliaryName,
            invoiceRef: invoice.invoiceNumber,
            debit: cleanAmt,
            credit: 0,
          },
          {
            id: `stl_t_${Date.now().toString(36)}`,
            accountCode: treasuryCode,
            accountName: treasuryLabel,
            debit: 0,
            credit: cleanAmt,
          },
        ];

  return {
    id: `stl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    date,
    journalCode: journal.code,
    folioNumber: journal.folio ?? 1,
    lineReference: invoice.invoiceNumber,
    description:
      invoice.direction === 'receivable'
        ? trLabel(
            lang,
            `Encaissement facture ouverture ${invoice.invoiceNumber} — ${invoice.auxiliaryName}`,
            `تحصيل فاتورة افتتاحية ${invoice.invoiceNumber} — ${invoice.auxiliaryName}`,
            `Collection of opening invoice ${invoice.invoiceNumber} — ${invoice.auxiliaryName}`
          )
        : trLabel(
            lang,
            `Règlement facture ouverture ${invoice.invoiceNumber} — ${invoice.auxiliaryName}`,
            `تسديد فاتورة افتتاحية ${invoice.invoiceNumber} — ${invoice.auxiliaryName}`,
            `Payment of opening invoice ${invoice.invoiceNumber} — ${invoice.auxiliaryName}`
          ),
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
    lines,
  };
}

function trLabel(lang: Language, fr: string, ar: string, en: string): string {
  if (lang === 'ar') return ar;
  if (lang === 'en') return en;
  return fr;
}

