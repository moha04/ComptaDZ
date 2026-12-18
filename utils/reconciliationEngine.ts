import * as XLSX from 'xlsx';
import {
  AccountSCF,
  BankStatementLine,
  CompanyInfo,
  Contact,
  EntryStatus,
  JournalEntry,
  JournalLine,
  Language,
  TaxDeclarationInstance,
} from '../types';
import { computeAccountBalanceSummaries, inferJournalCode } from './accountingBooks';
import { round2 } from './assetsInventoryFxEngine';

// ============================================================================
// 1. CLIENT & SUPPLIER LETTRAGE ENGINE (411 / 401) + 3-LEVEL DUNNING
// ============================================================================

interface LettrageRow {
  entryId: string;
  lineId: string;
  date: string;
  dueDate?: string;
  journalCode: string;
  pieceRef: string;
  description: string;
  accountCode: string;
  auxiliaryCode: string;
  auxiliaryName: string;
  direction: 'client' | 'supplier';
  debit: number;
  credit: number;
  signedNet: number; // debit - credit
  lettrageCode?: string;
  lettrageDate?: string;
  daysOverdue: number;
}

export function extractLettrageRows(
  entries: JournalEntry[],
  contacts: Contact[],
  referenceDate: string = new Date().toISOString().slice(0, 10)
): LettrageRow[] {
  const refTime = Date.parse(referenceDate) || Date.now();
  const rows: LettrageRow[] = [];

  for (const entry of entries) {
    const jCode = inferJournalCode(entry);
    const pieceRef =
      entry.lineReference || entry.documentMetadata?.invoiceNumber || entry.id.slice(0, 8);

    for (const line of entry.lines || []) {
      const code = (line.accountCode || '').trim();
      const isClient = code.startsWith('41');
      const isSupplier = code.startsWith('40');
      if (!isClient && !isSupplier) continue;

      const matchedContact = line.auxiliaryCode
        ? contacts.find(
            (c) => (c.code || '').toUpperCase() === line.auxiliaryCode!.trim().toUpperCase()
          )
        : contacts.find((c) =>
            (line.auxiliaryName || entry.documentMetadata?.supplierOrClient || entry.description || '')
              .toLowerCase()
              .includes(c.name.toLowerCase())
          );

      const auxCode = line.auxiliaryCode || matchedContact?.code || code;
      const auxName =
        line.auxiliaryName ||
        matchedContact?.name ||
        entry.documentMetadata?.supplierOrClient ||
        line.accountName;

      const debit = round2(Number(line.debit) || 0);
      const credit = round2(Number(line.credit) || 0);
      const dueStr = line.dueDate || entry.date;
      const dueTime = Date.parse(dueStr) || refTime;
      const diffDays = Math.max(0, Math.floor((refTime - dueTime) / 86400000));

      rows.push({
        entryId: entry.id,
        lineId: line.id,
        date: entry.date,
        dueDate: line.dueDate,
        journalCode: jCode,
        pieceRef,
        description: entry.description,
        accountCode: code,
        auxiliaryCode: auxCode,
        auxiliaryName: auxName,
        direction: isClient ? 'client' : 'supplier',
        debit,
        credit,
        signedNet: round2(debit - credit),
        lettrageCode: line.lettrageCode,
        lettrageDate: line.lettrageDate,
        daysOverdue: diffDays,
      });
    }
  }

  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

function nextLettrageCode(usedCodes: Set<string>): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let i = 0; i < 26 * 26; i++) {
    const first = letters[Math.floor(i / 26)];
    const second = letters[i % 26];
    const code = `${first}${second}`;
    if (!usedCodes.has(code)) {
      usedCodes.add(code);
      return code;
    }
  }
  const fallback = `L${usedCodes.size + 1}`;
  usedCodes.add(fallback);
  return fallback;
}

export function applyLettrageToEntries(
  entries: JournalEntry[],
  selectedTargets: Array<{ entryId: string; lineId: string }>,
  lettrageCode: string,
  lettrageDate: string = new Date().toISOString().slice(0, 10)
): JournalEntry[] {
  const targetSet = new Set(selectedTargets.map((t) => `${t.entryId}::${t.lineId}`));
  return entries.map((e) => {
    if (!e.lines.some((l) => targetSet.has(`${e.id}::${l.id}`))) return e;
    return {
      ...e,
      lines: e.lines.map((l) =>
        targetSet.has(`${e.id}::${l.id}`)
          ? { ...l, lettrageCode, lettrageDate }
          : l
      ),
    };
  });
}

export function clearLettrageFromEntries(
  entries: JournalEntry[],
  lettrageCode: string
): JournalEntry[] {
  return entries.map((e) => ({
    ...e,
    lines: e.lines.map((l) =>
      l.lettrageCode === lettrageCode
        ? { ...l, lettrageCode: undefined, lettrageDate: undefined }
        : l
    ),
  }));
}

export function runAutoLettrage(
  entries: JournalEntry[],
  contacts: Contact[],
  lettrageDate: string = new Date().toISOString().slice(0, 10)
): {
  updatedEntries: JournalEntry[];
  matchedGroups: number;
  matchedLines: number;
} {
  const rows = extractLettrageRows(entries, contacts, lettrageDate);
  const usedCodes = new Set<string>(
    rows.map((r) => r.lettrageCode).filter((c): c is string => Boolean(c))
  );

  const openRows = rows.filter((r) => !r.lettrageCode);
  const byAux = new Map<string, LettrageRow[]>();
  for (const r of openRows) {
    const key = `${r.direction}::${r.auxiliaryCode}`;
    const list = byAux.get(key) || [];
    list.push(r);
    byAux.set(key, list);
  }

  let workingEntries = entries;
  let matchedGroups = 0;
  let matchedLines = 0;

  for (const [, group] of byAux.entries()) {
    const usedLineKeys = new Set<string>();

    // Pass 1: Total balance of auxiliary account is 0
    const totalNet = round2(group.reduce((s, r) => s + r.signedNet, 0));
    if (group.length >= 2 && Math.abs(totalNet) < 0.01) {
      const code = nextLettrageCode(usedCodes);
      const targets = group.map((r) => ({ entryId: r.entryId, lineId: r.lineId }));
      workingEntries = applyLettrageToEntries(workingEntries, targets, code, lettrageDate);
      matchedGroups += 1;
      matchedLines += targets.length;
      continue;
    }

    // Pass 2: Exact 1-to-1 invoice vs payment amount match
    const debits = group.filter((r) => r.signedNet > 0.01);
    const credits = group.filter((r) => r.signedNet < -0.01);

    for (const d of debits) {
      const dKey = `${d.entryId}::${d.lineId}`;
      if (usedLineKeys.has(dKey)) continue;

      const matchCredit = credits.find((c) => {
        const cKey = `${c.entryId}::${c.lineId}`;
        if (usedLineKeys.has(cKey)) return false;
        const refMatch =
          d.pieceRef &&
          c.pieceRef &&
          d.pieceRef === c.pieceRef &&
          Math.abs(d.signedNet + c.signedNet) < 0.01;
        const amtMatch = Math.abs(d.signedNet + c.signedNet) < 0.01;
        return refMatch || amtMatch;
      });

      if (matchCredit) {
        usedLineKeys.add(dKey);
        usedLineKeys.add(`${matchCredit.entryId}::${matchCredit.lineId}`);
        const code = nextLettrageCode(usedCodes);
        workingEntries = applyLettrageToEntries(
          workingEntries,
          [
            { entryId: d.entryId, lineId: d.lineId },
            { entryId: matchCredit.entryId, lineId: matchCredit.lineId },
          ],
          code,
          lettrageDate
        );
        matchedGroups += 1;
        matchedLines += 2;
      }
    }
  }

  return { updatedEntries: workingEntries, matchedGroups, matchedLines };
}

export type DunningLevel = 1 | 2 | 3;

interface CustomerDunningItem {
  auxiliaryCode: string;
  customerName: string;
  contact?: Contact;
  openReceivableDzd: number;
  maxDaysOverdue: number;
  suggestedLevel: DunningLevel;
  openLines: LettrageRow[];
}

export function buildCustomerDunningList(
  entries: JournalEntry[],
  contacts: Contact[],
  referenceDate: string = new Date().toISOString().slice(0, 10)
): CustomerDunningItem[] {
  const rows = extractLettrageRows(entries, contacts, referenceDate).filter(
    (r) => r.direction === 'client' && !r.lettrageCode
  );
  const grouped = new Map<string, LettrageRow[]>();
  for (const r of rows) {
    const list = grouped.get(r.auxiliaryCode) || [];
    list.push(r);
    grouped.set(r.auxiliaryCode, list);
  }

  const items: CustomerDunningItem[] = [];
  for (const [auxCode, list] of grouped.entries()) {
    const netBalance = round2(list.reduce((s, r) => s + r.signedNet, 0));
    if (netBalance <= 0.01) continue;
    const maxDays = Math.max(...list.map((r) => r.daysOverdue), 0);
    const level: DunningLevel = maxDays > 60 ? 3 : maxDays > 30 ? 2 : 1;
    const contact = contacts.find((c) => (c.code || '').toUpperCase() === auxCode.toUpperCase());
    items.push({
      auxiliaryCode: auxCode,
      customerName: contact?.name || list[0]?.auxiliaryName || auxCode,
      contact,
      openReceivableDzd: netBalance,
      maxDaysOverdue: maxDays,
      suggestedLevel: level,
      openLines: list.filter((l) => l.debit > 0),
    });
  }

  return items.sort((a, b) => b.openReceivableDzd - a.openReceivableDzd);
}

export function generateDunningLetterText(params: {
  item: CustomerDunningItem;
  level: DunningLevel;
  company: CompanyInfo;
  lang: Language;
  date: string;
}): { subject: string; body: string } {
  const { item, level, company, lang, date } = params;
  const fmt = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} DZD`;
  const linesStr = item.openLines
    .map(
      (l) =>
        `- ${l.date} | ${l.pieceRef} | ${l.description} : ${fmt(l.debit)}`
    )
    .join('\n');

  if (lang === 'ar') {
    const subjectMap: Record<DunningLevel, string> = {
      1: `تذكير ودي أول — تسوية الفواتير المستحقة (${item.auxiliaryCode})`,
      2: `تذكير ثانٍ وإشعار بالتأخر في الدفع — (${item.auxiliaryCode})`,
      3: `إعذار رسمي بالدفع قبل المتابعة القضائية — (${item.auxiliaryCode})`,
    };
    const introMap: Record<DunningLevel, string> = {
      1: `يشرفنا تذكيركم بأن حسابكم المفتوح لدينا يظهر رصيداً مديناً غير مسوى بمبلغ ${fmt(item.openReceivableDzd)}.`,
      2: `رغم تذكيرنا الأول، لا يزال رصيدكم المستحق بقيمة ${fmt(item.openReceivableDzd)} غير مسدد منذ ${item.maxDaysOverdue} يوماً. نرجو منكم التعجيل بالتسوية.`,
      3: `بموجب هذا الإعذار الرسمي، نطالبكم بتسوية المبلغ المستحق فوراً وقدره ${fmt(item.openReceivableDzd)} خلال أجل أقصاه 8 أيام تحت طائلة اتخاذ الإجراءات القانونية وتطبيق فوائد التأخير.`,
    };
    return {
      subject: subjectMap[level],
      body: [
        `${company.name} — NIF: ${company.nif} — RC: ${company.rc}`,
        `التاريخ: ${date}`,
        `إلى السادة: ${item.customerName} (${item.auxiliaryCode})`,
        ``,
        `الموضوع: ${subjectMap[level]}`,
        ``,
        `تحية طيبة وبعد،`,
        introMap[level],
        ``,
        `تفصيل الفواتير غير المطابقة:`,
        linesStr || `- رصيد إجمالي مستحق: ${fmt(item.openReceivableDzd)}`,
        ``,
        `تفضلوا بقبول فائق الاحترام.`,
        `الإدارة المالية — ${company.name}`,
      ].join('\n'),
    };
  }

  if (lang === 'en') {
    const subjectMap: Record<DunningLevel, string> = {
      1: `Level 1 Friendly Reminder — Overdue Invoices (${item.auxiliaryCode})`,
      2: `Level 2 Second Notice — Past-Due Account (${item.auxiliaryCode})`,
      3: `Level 3 Formal Demand Notice Prior to Legal Action (${item.auxiliaryCode})`,
    };
    const introMap: Record<DunningLevel, string> = {
      1: `We kindly remind you that your customer ledger shows an unsettled balance of ${fmt(item.openReceivableDzd)}.`,
      2: `Despite our previous reminder, your overdue balance of ${fmt(item.openReceivableDzd)} (${item.maxDaysOverdue} days overdue) remains unpaid. Please remit payment promptly.`,
      3: `This letter serves as a formal notice demanding full settlement of ${fmt(item.openReceivableDzd)} within 8 days, failing which legal collection proceedings will be initiated.`,
    };
    return {
      subject: subjectMap[level],
      body: [
        `${company.name} — NIF: ${company.nif} · RC: ${company.rc}`,
        `Date: ${date}`,
        `To: ${item.customerName} (${item.auxiliaryCode})`,
        ``,
        `Subject: ${subjectMap[level]}`,
        ``,
        `Dear Partner,`,
        introMap[level],
        ``,
        `Unmatched Invoices Detail:`,
        linesStr || `- Outstanding balance: ${fmt(item.openReceivableDzd)}`,
        ``,
        `Sincerely,`,
        `Finance Department — ${company.name}`,
      ].join('\n'),
    };
  }

  const subjectMap: Record<DunningLevel, string> = {
    1: `Niveau 1 — Rappel amiable de facture(s) échue(s) (${item.auxiliaryCode})`,
    2: `Niveau 2 — Relance ferme de règlement en retard (${item.auxiliaryCode})`,
    3: `Niveau 3 — Mise en demeure avant poursuites contentieuses (${item.auxiliaryCode})`,
  };
  const introMap: Record<DunningLevel, string> = {
    1: `Sauf erreur ou omission de notre part, votre compte client présente à ce jour un solde ouvert de ${fmt(item.openReceivableDzd)}.`,
    2: `Malgré notre précédent rappel, nous constatons que la somme de ${fmt(item.openReceivableDzd)} demeure impayée (${item.maxDaysOverdue} jours de retard). Nous vous prions de procéder au règlement sous 5 jours.`,
    3: `Par la présente mise en demeure, nous vous sommons de régler sous huitaine (8 jours) l'intégralité de la créance exigible de ${fmt(item.openReceivableDzd)}, à défaut de quoi le dossier sera transmis au service contentieux.`,
  };
  return {
    subject: subjectMap[level],
    body: [
      `${company.name} · NIF : ${company.nif} · RC : ${company.rc}`,
      `Date : ${date}`,
      `À l'attention de : ${item.customerName} (${item.auxiliaryCode})`,
      ``,
      `Objet : ${subjectMap[level]}`,
      ``,
      `Madame, Monsieur,`,
      introMap[level],
      ``,
      `Détail des pièces non lettrées :`,
      linesStr || `- Solde ouvert : ${fmt(item.openReceivableDzd)}`,
      ``,
      `Dans l'attente de votre règlement, veuillez agréer nos salutations distinguées.`,
      `Service Comptabilité & Recouvrement — ${company.name}`,
    ].join('\n'),
  };
}

// ============================================================================
// 2. BANK RECONCILIATION ENGINE (512 vs RELEVÉ BANCAIRE)
// ============================================================================

interface LedgerBankLine {
  entryId: string;
  lineId: string;
  date: string;
  journalCode: string;
  pieceRef: string;
  description: string;
  accountCode: string;
  debit: number;
  credit: number;
  reconciled: boolean;
}

interface BankReconciliationReport {
  bankAccountCode: string;
  statementDate: string;
  accountingBalance: number; // Debit - Credit in 512
  statementClosingBalance: number;
  unmatchedBankCredits: number; // Bank inflows not yet in books (+)
  unmatchedBankDebits: number; // Bank fees/outflows not yet in books (-)
  unmatchedBookDebits: number; // Remises non encaissées (-)
  unmatchedBookCredits: number; // Chèques émis non encaissés (+)
  adjustedAccountingBalance: number;
  adjustedBankBalance: number;
  reconciliationGap: number;
  isReconciled: boolean;
}

export function extractLedgerBankLines(
  entries: JournalEntry[],
  bankAccountCode: string,
  statementLines: BankStatementLine[]
): LedgerBankLine[] {
  const matchedBookKeys = new Set<string>(
    statementLines
      .filter((s) => s.reconciled && s.matchedEntryId && s.matchedLineId)
      .map((s) => `${s.matchedEntryId}::${s.matchedLineId}`)
  );

  const lines: LedgerBankLine[] = [];
  for (const entry of entries) {
    const jCode = inferJournalCode(entry);
    const pieceRef =
      entry.lineReference || entry.documentMetadata?.invoiceNumber || entry.id.slice(0, 8);
    for (const l of entry.lines || []) {
      const code = (l.accountCode || '').trim();
      if (!code.startsWith(bankAccountCode)) continue;
      lines.push({
        entryId: entry.id,
        lineId: l.id,
        date: entry.date,
        journalCode: jCode,
        pieceRef,
        description: entry.description,
        accountCode: code,
        debit: round2(Number(l.debit) || 0),
        credit: round2(Number(l.credit) || 0),
        reconciled: matchedBookKeys.has(`${entry.id}::${l.id}`),
      });
    }
  }
  return lines.sort((a, b) => a.date.localeCompare(b.date));
}

export function computeBankReconciliation(params: {
  entries: JournalEntry[];
  bankAccountCode: string;
  statementLines: BankStatementLine[];
  statementDate: string;
  statementClosingBalance: number;
}): BankReconciliationReport {
  const bookLines = extractLedgerBankLines(
    params.entries,
    params.bankAccountCode,
    params.statementLines
  ).filter((l) => !params.statementDate || l.date <= params.statementDate);

  const accountingBalance = round2(
    bookLines.reduce((s, l) => s + l.debit - l.credit, 0)
  );

  const unmatchedBank = params.statementLines.filter(
    (s) =>
      s.bankAccountCode === params.bankAccountCode &&
      !s.reconciled &&
      (!params.statementDate || s.date <= params.statementDate)
  );
  const unmatchedBook = bookLines.filter((b) => !b.reconciled);

  // Bank statement credit = inflow not yet recorded in accounting -> + to accounting balance
  const unmatchedBankCredits = round2(unmatchedBank.reduce((s, l) => s + l.credit, 0));
  // Bank statement debit = bank charge/outflow not yet recorded in accounting -> - from accounting balance
  const unmatchedBankDebits = round2(unmatchedBank.reduce((s, l) => s + l.debit, 0));

  // Book debit not yet cleared by bank = deposit in transit -> + to bank balance
  const unmatchedBookDebits = round2(unmatchedBook.reduce((s, l) => s + l.debit, 0));
  // Book credit not yet cleared by bank = uncashed cheque -> - from bank balance
  const unmatchedBookCredits = round2(unmatchedBook.reduce((s, l) => s + l.credit, 0));

  const adjustedAccountingBalance = round2(
    accountingBalance + unmatchedBankCredits - unmatchedBankDebits
  );
  const adjustedBankBalance = round2(
    params.statementClosingBalance + unmatchedBookDebits - unmatchedBookCredits
  );
  const reconciliationGap = round2(adjustedAccountingBalance - adjustedBankBalance);

  return {
    bankAccountCode: params.bankAccountCode,
    statementDate: params.statementDate,
    accountingBalance,
    statementClosingBalance: round2(params.statementClosingBalance),
    unmatchedBankCredits,
    unmatchedBankDebits,
    unmatchedBookDebits,
    unmatchedBookCredits,
    adjustedAccountingBalance,
    adjustedBankBalance,
    reconciliationGap,
    isReconciled: Math.abs(reconciliationGap) < 0.01,
  };
}

export function autoMatchBankStatementLines(
  entries: JournalEntry[],
  statementLines: BankStatementLine[],
  bankAccountCode: string
): { updatedStatementLines: BankStatementLine[]; matchedCount: number } {
  const bookLines = extractLedgerBankLines(entries, bankAccountCode, statementLines);
  const usedBookKeys = new Set<string>(
    statementLines
      .filter((s) => s.reconciled && s.matchedEntryId && s.matchedLineId)
      .map((s) => `${s.matchedEntryId}::${s.matchedLineId}`)
  );

  let matchedCount = 0;
  const updated = statementLines.map((st) => {
    if (st.reconciled || st.bankAccountCode !== bankAccountCode) return st;

    const stTime = Date.parse(st.date) || 0;
    // Bank statement credit matches Book debit; Bank statement debit matches Book credit
    const match = bookLines.find((b) => {
      const key = `${b.entryId}::${b.lineId}`;
      if (usedBookKeys.has(key)) return false;
      const amtMatches =
        (st.credit > 0 && Math.abs(b.debit - st.credit) < 0.01) ||
        (st.debit > 0 && Math.abs(b.credit - st.debit) < 0.01);
      if (!amtMatches) return false;
      const bTime = Date.parse(b.date) || 0;
      return Math.abs(stTime - bTime) <= 10 * 86400000;
    });

    if (!match) return st;
    usedBookKeys.add(`${match.entryId}::${match.lineId}`);
    matchedCount += 1;
    return {
      ...st,
      reconciled: true,
      matchedEntryId: match.entryId,
      matchedLineId: match.lineId,
    };
  });

  return { updatedStatementLines: updated, matchedCount };
}

export function buildBankAdjustmentEntryFromStatementLine(
  stLine: BankStatementLine,
  lang: Language = 'fr'
): JournalEntry {
  const isOutflow = stLine.debit > 0;
  const amt = round2(isOutflow ? stLine.debit : stLine.credit);
  const lines: JournalLine[] = isOutflow
    ? [
        {
          id: `ba_exp_${Date.now().toString(36)}`,
          accountCode: '627',
          accountName:
            lang === 'ar'
              ? 'خدمات مصرفية وما شابهها'
              : 'Services bancaires et assimilés',
          debit: amt,
          credit: 0,
        },
        {
          id: `ba_bnk_${Date.now().toString(36)}`,
          accountCode: stLine.bankAccountCode || '512',
          accountName: lang === 'ar' ? 'البنك' : 'Banques comptes courants',
          debit: 0,
          credit: amt,
        },
      ]
    : [
        {
          id: `ba_bnk_${Date.now().toString(36)}`,
          accountCode: stLine.bankAccountCode || '512',
          accountName: lang === 'ar' ? 'البنك' : 'Banques comptes courants',
          debit: amt,
          credit: 0,
        },
        {
          id: `ba_inc_${Date.now().toString(36)}`,
          accountCode: '768',
          accountName:
            lang === 'ar' ? 'إيرادات مالية أخرى' : 'Autres produits financiers',
          debit: 0,
          credit: amt,
        },
      ];

  return {
    id: `entry_bankadj_${Date.now().toString(36)}`,
    date: stLine.date,
    journalCode: 'B',
    folioNumber: 1,
    description: `${lang === 'ar' ? 'تسوية بنكية — ' : 'Régul. bancaire — '}${stLine.label}`,
    lineReference: stLine.reference || 'RAPR-BNQ',
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
    lines,
  };
}

// ============================================================================
// 3. TRIAL BALANCE VERIFICATION + MONTHLY / QUARTERLY EXCEL EXPORT
// ============================================================================

interface TrialBalanceAuditResult {
  totalMvmDebit: number;
  totalMvmCredit: number;
  totalSldDebit: number;
  totalSldCredit: number;
  isMvmBalanced: boolean;
  isSldBalanced: boolean;
  anomalies: Array<{
    code: string;
    accountCode: string;
    accountName: string;
    severity: 'error' | 'warning';
    messageFr: string;
    messageAr: string;
    messageEn: string;
    balance: number;
  }>;
}

export function verifyTrialBalance(
  entries: JournalEntry[],
  accounts: AccountSCF[],
  lang: Language = 'fr'
): TrialBalanceAuditResult {
  const report = computeAccountBalanceSummaries(entries, accounts, lang);
  const anomalies: TrialBalanceAuditResult['anomalies'] = [];

  for (const r of report.rows) {
    if (r.movementCount === 0) continue;
    // Caisse 53 cannot have a credit balance
    if (r.code.startsWith('53') && r.sldCredit > 0.01) {
      anomalies.push({
        code: 'CAISSE_CREDIT',
        accountCode: r.code,
        accountName: r.label,
        severity: 'error',
        messageFr: `Solde de caisse créditeur anormal (-${r.sldCredit.toLocaleString()} DZD).`,
        messageAr: `رصيد الصندوق دائن غير طبيعي (-${r.sldCredit.toLocaleString()} دج).`,
        messageEn: `Abnormal credit cash balance (-${r.sldCredit.toLocaleString()} DZD).`,
        balance: -r.sldCredit,
      });
    }
    // Class 6 charges normally debit
    if (r.code.startsWith('6') && r.sldCredit > 0.01) {
      anomalies.push({
        code: 'CHARGE_CREDITOR',
        accountCode: r.code,
        accountName: r.label,
        severity: 'warning',
        messageFr: `Compte de charge (Classe 6) à solde créditeur (${r.sldCredit.toLocaleString()} DZD).`,
        messageAr: `حساب أعباء (صنف 6) برصيد دائن (${r.sldCredit.toLocaleString()} دج).`,
        messageEn: `Expense account (Class 6) carries a credit balance (${r.sldCredit.toLocaleString()} DZD).`,
        balance: -r.sldCredit,
      });
    }
    // Class 7 produits normally credit
    if (r.code.startsWith('7') && r.sldDebit > 0.01) {
      anomalies.push({
        code: 'PRODUIT_DEBITOR',
        accountCode: r.code,
        accountName: r.label,
        severity: 'warning',
        messageFr: `Compte de produit (Classe 7) à solde débiteur (${r.sldDebit.toLocaleString()} DZD).`,
        messageAr: `حساب منتوجات (صنف 7) برصيد مدين (${r.sldDebit.toLocaleString()} دج).`,
        messageEn: `Revenue account (Class 7) carries a debit balance (${r.sldDebit.toLocaleString()} DZD).`,
        balance: r.sldDebit,
      });
    }
  }

  return {
    totalMvmDebit: report.totalMvmDebit,
    totalMvmCredit: report.totalMvmCredit,
    totalSldDebit: report.totalSldDebit,
    totalSldCredit: report.totalSldCredit,
    isMvmBalanced: Math.abs(report.totalMvmDebit - report.totalMvmCredit) < 0.01,
    isSldBalanced: Math.abs(report.totalSldDebit - report.totalSldCredit) < 0.01,
    anomalies,
  };
}

export function exportPeriodicBalancesToExcel(params: {
  entries: JournalEntry[];
  accounts: AccountSCF[];
  fiscalYear: string;
  periodicity: 'monthly' | 'quarterly';
  companyName: string;
  lang: Language;
}): void {
  const { entries, accounts, fiscalYear, periodicity, companyName, lang } = params;
  const wb = XLSX.utils.book_new();

  const periods =
    periodicity === 'monthly'
      ? Array.from({ length: 12 }, (_, i) => ({
          label: `${fiscalYear}-${String(i + 1).padStart(2, '0')}`,
          match: (date: string) => date.startsWith(`${fiscalYear}-${String(i + 1).padStart(2, '0')}`),
        }))
      : [
          {
            label: `T1 ${fiscalYear}`,
            match: (d: string) => d >= `${fiscalYear}-01-01` && d <= `${fiscalYear}-03-31`,
          },
          {
            label: `T2 ${fiscalYear}`,
            match: (d: string) => d >= `${fiscalYear}-04-01` && d <= `${fiscalYear}-06-30`,
          },
          {
            label: `T3 ${fiscalYear}`,
            match: (d: string) => d >= `${fiscalYear}-07-01` && d <= `${fiscalYear}-09-30`,
          },
          {
            label: `T4 ${fiscalYear}`,
            match: (d: string) => d >= `${fiscalYear}-10-01` && d <= `${fiscalYear}-12-31`,
          },
        ];

  // Comparative summary sheet
  const fullReport = computeAccountBalanceSummaries(entries, accounts, lang);
  const movedAccounts = fullReport.rows.filter((r) => r.movementCount > 0);

  const comparativeRows = movedAccounts.map((acc) => {
    const row: Record<string, string | number> = {
      COMPTE: acc.code,
      INTITULE: acc.label,
    };
    for (const p of periods) {
      const pEntries = entries.filter((e) => p.match(e.date));
      const pRep = computeAccountBalanceSummaries(pEntries, accounts, lang);
      const found = pRep.rows.find((x) => x.code === acc.code);
      const net = found ? round2(found.mvmDebit - found.mvmCredit) : 0;
      row[p.label] = net;
    }
    row['SOLDE FINAL (DZD)'] = round2(acc.sldDebit - acc.sldCredit);
    return row;
  });

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(comparativeRows),
    periodicity === 'monthly' ? 'Comparatif Mensuel' : 'Comparatif Trimestriel'
  );

  for (const p of periods) {
    const pEntries = entries.filter((e) => p.match(e.date));
    const pRep = computeAccountBalanceSummaries(pEntries, accounts, lang);
    const sheetRows = pRep.rows
      .filter((r) => r.movementCount > 0)
      .map((r) => ({
        CODE: r.code,
        LIBELLE: r.label,
        'MVM DEBIT': r.mvmDebit,
        'MVM CREDIT': r.mvmCredit,
        'SOLDE DEBIT': r.sldDebit,
        'SOLDE CREDIT': r.sldCredit,
      }));
    if (sheetRows.length > 0) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), p.label.slice(0, 31));
    }
  }

  const safeName = (companyName || 'ComptaDZ').replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(
    wb,
    `Balance_${periodicity === 'monthly' ? 'Mensuelle' : 'Trimestrielle'}_${fiscalYear}_${safeName}.xlsx`
  );
}

// ============================================================================
// 4. G50 TAX ACCOUNTS RECONCILIATION (COMPTABILITÉ SCF vs DÉCLARATIONS G50)
// ============================================================================

interface G50TaxAccountReconciliationRow {
  accountPrefix: string;
  taxLabelFr: string;
  taxLabelAr: string;
  taxLabelEn: string;
  ledgerDebit: number;
  ledgerCredit: number;
  ledgerNetDzd: number; // Credit - Debit for tax liabilities, Debit - Credit for 4456
  declaredG50Amount: number;
  varianceDzd: number;
  status: 'matched' | 'variance' | 'no_g50';
}

export function computeG50TaxReconciliation(params: {
  entries: JournalEntry[];
  declarations: TaxDeclarationInstance[];
  periodKey: string; // 'YYYY-MM' or 'YYYY' (annual)
}): {
  rows: G50TaxAccountReconciliationRow[];
  matchedG50Count: number;
  totalVarianceDzd: number;
} {
  const { entries, declarations, periodKey } = params;
  const scopedEntries = entries.filter((e) => e.date && e.date.startsWith(periodKey));

  const sumPrefix = (prefixes: string[]) => {
    let d = 0;
    let c = 0;
    for (const e of scopedEntries) {
      for (const l of e.lines || []) {
        const code = (l.accountCode || '').trim();
        if (prefixes.some((p) => code.startsWith(p))) {
          d += Number(l.debit) || 0;
          c += Number(l.credit) || 0;
        }
      }
    }
    return { d: round2(d), c: round2(c) };
  };

  const g50Decls = declarations.filter(
    (d) =>
      (d.declarationCode.includes('50') || d.declarationCode.toUpperCase().includes('G50')) &&
      d.periodKey &&
      d.periodKey.startsWith(periodKey)
  );
  const hasG50 = g50Decls.length > 0;

  const extractDeclField = (keys: string[]) => {
    let total = 0;
    for (const decl of g50Decls) {
      for (const field of decl.fields || []) {
        const fc = (field.fieldCode || '').toLowerCase();
        if (keys.some((k) => fc.includes(k))) {
          total += Number(field.finalAmount) || 0;
        }
      }
    }
    return round2(total);
  };

  const tvaColl = sumPrefix(['4457']);
  const tvaCollNet = round2(tvaColl.c - tvaColl.d);
  const g50TvaColl = extractDeclField(['g50-tvac', 'tva_coll', 'tva_collectee']);

  const tvaDed = sumPrefix(['4456']);
  const tvaDedNet = round2(tvaDed.d - tvaDed.c);
  const g50TvaDed = extractDeclField(['g50-tvad', 'tva_ded', 'tva_deductible']);

  const irgSal = sumPrefix(['442']);
  const irgSalNet = round2(irgSal.c - irgSal.d);
  const g50Irg = extractDeclField(['g50-irg', 'g50ter-irg', 'irg_sal']);

  const timbre = sumPrefix(['447', '4458']);
  const timbreNet = round2(timbre.c - timbre.d);
  const g50Timbre = extractDeclField(['g50-timbre', 'timbre']);

  const ibsAcompte = sumPrefix(['444']);
  const ibsNet = round2(ibsAcompte.c - ibsAcompte.d);
  const g50Ibs = extractDeclField(['g50-acompte-ibs', 'acompte', 'ibs']);

  const buildRow = (
    accountPrefix: string,
    taxLabelFr: string,
    taxLabelAr: string,
    taxLabelEn: string,
    sums: { d: number; c: number },
    ledgerNetDzd: number,
    declaredG50Amount: number
  ): G50TaxAccountReconciliationRow => {
    const varianceDzd = round2(ledgerNetDzd - declaredG50Amount);
    return {
      accountPrefix,
      taxLabelFr,
      taxLabelAr,
      taxLabelEn,
      ledgerDebit: sums.d,
      ledgerCredit: sums.c,
      ledgerNetDzd,
      declaredG50Amount,
      varianceDzd,
      status: !hasG50 ? 'no_g50' : Math.abs(varianceDzd) < 1 ? 'matched' : 'variance',
    };
  };

  const rows: G50TaxAccountReconciliationRow[] = [
    buildRow(
      '4457',
      'TVA Collectée sur Ventes',
      'الرسم على القيمة المضافة المحصّل',
      'Output VAT Collected',
      tvaColl,
      tvaCollNet,
      g50TvaColl
    ),
    buildRow(
      '4456',
      'TVA Déductible (Biens & Services / Immos)',
      'الرسم على القيمة المضافة القابل للاسترجاع',
      'Input Deductible VAT',
      tvaDed,
      tvaDedNet,
      g50TvaDed
    ),
    buildRow(
      '442',
      'IRG Retenu sur Traitements & Salaires',
      'الضريبة على الدخل الإجمالي للأجور (IRG)',
      'Payroll IRG Withholding Tax',
      irgSal,
      irgSalNet,
      g50Irg
    ),
    buildRow(
      '447',
      'Droits de Timbre & Taxes Spécifiques',
      'حقوق الطابع والرسوم المماثلة',
      'Fiscal Stamp Duties & Other Taxes',
      timbre,
      timbreNet,
      g50Timbre
    ),
    buildRow(
      '444',
      'IBS / Acomptes Provisionnels',
      'الضريبة على أرباح الشركات / التسبيقات',
      'Corporate Income Tax (IBS / Installments)',
      ibsAcompte,
      ibsNet,
      g50Ibs
    ),
  ];

  const totalVarianceDzd = round2(rows.reduce((s, r) => s + Math.abs(r.varianceDzd), 0));

  return {
    rows,
    matchedG50Count: g50Decls.length,
    totalVarianceDzd,
  };
}
