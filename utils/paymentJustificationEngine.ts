import * as XLSX from 'xlsx';
import {
  BankStatementLine,
  EntryStatus,
  JournalEntry,
  JournalLine,
  Language,
  PaymentJustificationStatus,
  PaymentMethodType,
  StoredDocument,
} from '../types';
import { round2 } from './assetsInventoryFxEngine';

export interface DetectedPaymentInfo {
  paymentMethod?: PaymentMethodType;
  paymentReference?: string;
}

const PAYMENT_REF_STOPWORDS = new Set([
  'DE', 'DU', 'DES', 'LA', 'LE', 'LES', 'AU', 'AUX', 'EN', 'PAR', 'SUR', 'POUR',
  'BANK', 'BANQUE', 'CLIENT', 'FOURNISSEUR', 'PAYE', 'PAYEE', 'REGLEMENT',
  'RECU', 'EMIS', 'DZD', 'DA', 'EUR', 'USD', 'HT', 'TTC', 'TVA', 'FACTURE',
  'CHEQUE', 'VIREMENT', 'ESPECES', 'CAISSE', 'CCP', 'CIB', 'TPE', 'EFFET',
  'TRAITE', 'PRELEVEMENT', 'DATE', 'NUMERO', 'NUM', 'REF', 'NO',
]);

export function normalizePaymentMethod(raw?: string | null): PaymentMethodType | undefined {
  if (!raw) return undefined;
  const s = String(raw).toLowerCase().trim();
  if (!s) return undefined;
  if (/ch[eè]que|chq|chk|شيك|cheque|check/.test(s)) return 'cheque';
  if (/virement|\bvir\b|transfer|swift|rtgs|تحويل/.test(s)) return 'virement';
  if (/cib|edahabia|tpe|carte|pos\b|بطاقة/.test(s)) return 'carte_cib';
  if (/ccp|postal|alg[eé]rie\s*poste|بريدي/.test(s)) return 'ccp';
  if (/effet|traite|billet\s*[aà]\s*ordre|كمبيالة|سفتجة/.test(s)) return 'effet';
  if (/pr[eé]l[eè]vement|domiciliation|\blcr\b|اقتطاع/.test(s)) return 'prelevement';
  if (/esp[eè]ces|caisse|cash|comptant|نقد|صندوق/.test(s)) return 'especes';
  if (/[aà]\s*terme|cr[eé]dit|مؤجل|term/.test(s)) return 'a_terme';
  if (s === 'autre' || s === 'other') return 'autre';
  return undefined;
}

export function normalizePaymentReference(raw?: string | null): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function cleanCandidateRef(token?: string | null, requireDigit = false): string | undefined {
  if (!token) return undefined;
  const cleaned = token.trim().replace(/^[:#\-./]+|[:#\-.,;./]+$/g, '');
  if (!cleaned || cleaned.length < 3 || cleaned.length > 28) return undefined;
  if (PAYMENT_REF_STOPWORDS.has(cleaned.toUpperCase())) return undefined;
  if (requireDigit && !/\d/.test(cleaned)) return undefined;
  if (!/\d/.test(cleaned) && cleaned.length < 5) return undefined;
  if (/^(19|20)\d{2}$/.test(cleaned)) return undefined;
  return cleaned.toUpperCase();
}

/**
 * Deterministic extractor of payment method + payment reference (e.g. cheque number,
 * transfer ref, CIB/TPE authorization, CCP slip) from French/Arabic/English text
 * in invoices, receipts, and bank statements.
 */
export function detectPaymentMethodAndReference(
  text: string,
  existingMethod?: string | null,
  existingRef?: string | null
): DetectedPaymentInfo {
  const source = (text || '').replace(/\u00a0/g, ' ').trim();
  const normMethod = normalizePaymentMethod(existingMethod);

  // Regex rules ordered by specificity
  const patterns: Array<{
    method: PaymentMethodType;
    detectRe: RegExp;
    refRe: RegExp[];
  }> = [
    {
      method: 'cheque',
      detectRe: /(?:ch[eè]que|\bchq\b|\bchk\b|\bchq[-/]|شيك)/i,
      refRe: [
        /\b((?:chq|chk)[-/][A-Z0-9\-/]{2,22})\b/i,
        /(?:ch[eè]que|\bchq\b|\bchk\b|remise\s*ch[eè]que|شيك)\s*(?:bancaire|ccp)?\s*(?:n[°o]?|num(?:[eé]ro)?|r[eé]f(?:\.|[eé]rence)?|رقم)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-/]{2,24})/i,
      ],
    },
    {
      method: 'virement',
      detectRe: /(?:virement|\bvir\b|\bvir[-/]|transfer|swift|rtgs|تحويل)/i,
      refRe: [
        /\b(vir[-/][A-Z0-9\-/]{2,22})\b/i,
        /(?:virement|\bvir\b|ordre\s*de\s*virement|transfer|swift|تحويل(?:\s*بنكي)?)\s*(?:re[cç]u|[eé]mis|bancaire)?\s*(?:n[°o]?|num|r[eé]f(?:\.|[eé]rence)?|رقم)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-/]{2,24})/i,
      ],
    },
    {
      method: 'carte_cib',
      detectRe: /(?:\bcib\b|\bcib[-/]|edahabia|\btpe\b|\btpe[-/]|carte\s*bancaire|\bpos\b|بطاقة)/i,
      refRe: [
        /\b((?:cib|tpe)[-/][A-Z0-9\-/]{2,22})\b/i,
        /(?:\bcib\b|edahabia|\btpe\b|ticket|auth(?:orisation)?|carte|بطاقة)\s*(?:n[°o]?|r[eé]f|رقم)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-/]{2,24})/i,
      ],
    },
    {
      method: 'ccp',
      detectRe: /(?:\bccp\b|\bccp[-/]|mandat\s*poste|alg[eé]rie\s*poste|بريدي)/i,
      refRe: [
        /\b(ccp[-/][A-Z0-9\-/]{2,22})\b/i,
        /(?:\bccp\b|mandat(?:\s*carte)?|بريدي)\s*(?:n[°o]?|r[eé]f|رقم)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-/]{2,24})/i,
      ],
    },
    {
      method: 'effet',
      detectRe: /(?:effet\s*de\s*commerce|traite|billet\s*[aà]\s*ordre|كمبيالة|سفتجة)/i,
      refRe: [
        /(?:effet|traite|كمبيالة|سفتجة)\s*(?:n[°o]?|r[eé]f|رقم)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-/]{2,24})/i,
      ],
    },
    {
      method: 'prelevement',
      detectRe: /(?:pr[eé]l[eè]vement|domiciliation|\blcr\b|\blcr[-/]|اقتطاع)/i,
      refRe: [
        /\b(lcr[-/][A-Z0-9\-/]{2,22})\b/i,
        /(?:pr[eé]l[eè]vement|domiciliation|\blcr\b|اقتطاع)\s*(?:n[°o]?|r[eé]f|رقم)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-/]{2,24})/i,
      ],
    },
    {
      method: 'especes',
      detectRe: /(?:esp[eè]ces|caisse|\bcash\b|comptant|نقدا|نقداً|صندوق)/i,
      refRe: [
        /(?:re[cç]u|bon\s*de\s*caisse|pi[eè]ce\s*de\s*caisse|\bpc\b|وصل)\s*(?:n[°o]?|r[eé]f|رقم)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-/]{2,24})/i,
      ],
    },
    {
      method: 'a_terme',
      detectRe: /(?:[aà]\s*terme|cr[eé]dit\s*\d+\s*j|[aà]\s*\d+\s*jours|مؤجل)/i,
      refRe: [],
    },
  ];

  let detectedMethod: PaymentMethodType | undefined = normMethod;
  let detectedRef: string | undefined = cleanCandidateRef(existingRef, false);

  for (const rule of patterns) {
    const matchedMethod = rule.detectRe.test(source);
    if (!detectedMethod && matchedMethod) {
      detectedMethod = rule.method;
    }
    if (!detectedRef && (matchedMethod || detectedMethod === rule.method)) {
      for (const re of rule.refRe) {
        const m = source.match(re);
        const candidate = cleanCandidateRef(m?.[1], true);
        if (candidate) {
          detectedRef = candidate;
          if (!detectedMethod) detectedMethod = rule.method;
          break;
        }
      }
    }
  }

  // Generic explicit reference fallback (e.g., "Réf: 445512", "N° 884412") when payment method is known
  if (detectedMethod && !detectedRef) {
    const genericRef = source.match(
      /(?:r[eé]f(?:\.|[eé]rence)?|n[°o]\s*(?:pi[eè]ce|bordereau|op[eé]ration)?|رقم\s*(?:العملية|المرجع)?)\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-/]{3,22})/i
    );
    detectedRef = cleanCandidateRef(genericRef?.[1], true);
  }

  return {
    paymentMethod: detectedMethod,
    paymentReference: detectedRef,
  };
}

export function getPaymentMethodLabel(
  method: PaymentMethodType | string | undefined,
  lang: Language
): string {
  const norm = normalizePaymentMethod(method);
  const tr = (fr: string, ar: string, en: string) =>
    lang === 'ar' ? ar : lang === 'en' ? en : fr;
  switch (norm) {
    case 'cheque':
      return tr('Chèque', 'شيك', 'Cheque');
    case 'virement':
      return tr('Virement bancaire', 'تحويل بنكي', 'Bank Transfer');
    case 'especes':
      return tr('Espèces / Caisse', 'نقداً / الصندوق', 'Cash');
    case 'carte_cib':
      return tr('Carte CIB / TPE', 'بطاقة CIB / TPE', 'CIB Card / POS');
    case 'ccp':
      return tr('CCP / Algérie Poste', 'الحساب البريدي CCP', 'Postal CCP');
    case 'effet':
      return tr('Effet / Traite', 'سند تجاري / كمبيالة', 'Bill / Draft');
    case 'prelevement':
      return tr('Prélèvement / Domiciliation', 'اقتطاع آلي', 'Direct Debit');
    case 'a_terme':
      return tr('À terme / Crédit', 'آجل', 'On Credit');
    default:
      return method
        ? String(method)
        : tr('Non détecté', 'غير محدد', 'Not detected');
  }
}

export function isTreasuryAccountCode(code: string): boolean {
  const c = (code || '').trim();
  return (
    c.startsWith('512') ||
    c.startsWith('517') ||
    c.startsWith('511') ||
    c.startsWith('53') ||
    c.startsWith('515') ||
    c.startsWith('519')
  );
}

export function isAccount47Code(code: string): boolean {
  return (code || '').trim().startsWith('47');
}

export function isSelfEvidencedBankFeeEntry(entry: Pick<JournalEntry, 'description' | 'lines'>): boolean {
  const hasFeeAccount = (entry.lines || []).some(
    (l) =>
      l.accountCode.startsWith('627') ||
      l.accountCode.startsWith('661') ||
      l.accountCode.startsWith('645')
  );
  if (hasFeeAccount) return true;
  return /frais\s*banc|commission|agios|tenue\s*de\s*compte/i.test(entry.description || '');
}

/**
 * A bank statement document proves the bank movement occurred, NOT the underlying
 * commercial invoice/justification.
 */
export function isDocumentBankStatement(
  doc?: StoredDocument | null,
  entry?: Pick<JournalEntry, 'description' | 'documentMetadata'> | null
): boolean {
  const metaType = String(
    doc?.documentMetadata?.documentType || entry?.documentMetadata?.documentType || ''
  ).toLowerCase();
  if (/relev[eé]|extrait\s*de\s*compte|bank\s*statement|كشف\s*(بنكي|حساب)/i.test(metaType)) {
    return true;
  }
  const fileName = String(doc?.fileName || '').toLowerCase();
  if (/relev[eé]|bank[-_\s]*statement|extrait/i.test(fileName)) {
    return true;
  }
  const textSample = String(
    doc?.parsedMarkdown || doc?.extractedText || ''
  )
    .slice(0, 800)
    .toLowerCase();
  if (/relev[eé]\s*(de\s*compte|bancaire|ccp)|ancien\s*solde|nouveau\s*solde/i.test(textSample)) {
    return true;
  }
  return false;
}

/**
 * Evaluates whether an entry has an underlying VERIFIED justifying accounting document.
 */
export function evaluatePaymentJustification(
  entry: JournalEntry,
  documents: StoredDocument[]
): {
  status: PaymentJustificationStatus;
  linkedDoc?: StoredDocument;
  isBankStatementOnly: boolean;
  hasAccount47: boolean;
} {
  const docById = new Map<string, StoredDocument>(documents.map((d) => [d.id, d]));
  const hasAccount47 = (entry.lines || []).some((l) => isAccount47Code(l.accountCode));

  if (entry.suspenseStatus === 'regularized_47' || entry.regularizedByEntryId) {
    const jDoc = entry.justifyingDocumentId
      ? docById.get(entry.justifyingDocumentId)
      : entry.documentId
      ? docById.get(entry.documentId)
      : undefined;
    return {
      status: 'regularized_47',
      linkedDoc: jDoc,
      isBankStatementOnly: false,
      hasAccount47,
    };
  }

  // Prefer explicit justifyingDocumentId (e.g. uploaded invoice linked to a bank movement)
  const explicitJustifying = entry.justifyingDocumentId
    ? docById.get(entry.justifyingDocumentId)
    : undefined;
  if (explicitJustifying) {
    if (explicitJustifying.verificationStatus === 'verified') {
      return {
        status: hasAccount47 ? 'pending_verification' : 'justified_verified',
        linkedDoc: explicitJustifying,
        isBankStatementOnly: false,
        hasAccount47,
      };
    }
    return {
      status: 'pending_verification',
      linkedDoc: explicitJustifying,
      isBankStatementOnly: false,
      hasAccount47,
    };
  }

  const primaryDoc = entry.documentId ? docById.get(entry.documentId) : undefined;
  if (!primaryDoc) {
    return {
      status: 'unjustified_47',
      linkedDoc: undefined,
      isBankStatementOnly: false,
      hasAccount47,
    };
  }

  const bankStatementOnly = isDocumentBankStatement(primaryDoc, entry);
  if (bankStatementOnly && !isSelfEvidencedBankFeeEntry(entry)) {
    // Bank statement alone is NOT sufficient justification for a supplier/client/expense payment
    return {
      status: 'unjustified_47',
      linkedDoc: primaryDoc,
      isBankStatementOnly: true,
      hasAccount47,
    };
  }

  if (primaryDoc.verificationStatus === 'verified') {
    return {
      status: hasAccount47 ? 'pending_verification' : 'justified_verified',
      linkedDoc: primaryDoc,
      isBankStatementOnly: false,
      hasAccount47,
    };
  }

  return {
    status: 'pending_verification',
    linkedDoc: primaryDoc,
    isBankStatementOnly: bankStatementOnly,
    hasAccount47,
  };
}

/**
 * Reclassifies an unverified treasury/payment entry into Account 47
 * (`47 - Comptes transitoires ou d'attente`) while preserving the probable
 * target regularization account (`401`, `411`, `600`, etc.) and payment ref.
 */
export function routePaymentEntryToAccount47(
  entry: JournalEntry,
  options?: {
    lang?: Language;
    targetAccountHint?: string;
    force?: boolean;
  }
): JournalEntry {
  const lang = options?.lang || 'fr';
  const lines = entry.lines || [];
  const hasTreasury = lines.some((l) => isTreasuryAccountCode(l.accountCode));
  const already47 = lines.some((l) => isAccount47Code(l.accountCode));

  if (!hasTreasury && !options?.force) {
    return entry;
  }
  if (already47) {
    return {
      ...entry,
      suspenseStatus: entry.suspenseStatus === 'regularized_47' ? 'regularized_47' : 'pending_47',
    };
  }

  const nonTreasuryLines = lines.filter((l) => !isTreasuryAccountCode(l.accountCode));
  const inferredTarget =
    options?.targetAccountHint ||
    entry.targetRegularizationAccount ||
    nonTreasuryLines[0]?.accountCode ||
    '401';

  const account47Label =
    lang === 'ar'
      ? 'الحسابات الانتقالية أو حسابات الانتظار (في انتظار التبرير)'
      : lang === 'en'
      ? 'Suspense & Transitory Accounts (Awaiting Justification)'
      : "Comptes transitoires ou d'attente (Paiement sans justificatif vérifié)";

  // Preserve treasury line(s) exactly and collapse non-treasury lines into Account 47
  const treasuryLines = lines.filter((l) => isTreasuryAccountCode(l.accountCode));
  const treasuryDebit = round2(treasuryLines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const treasuryCredit = round2(treasuryLines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
  const netTreasuryOutflow = round2(treasuryCredit - treasuryDebit);

  const suspenseLine: JournalLine = {
    id: Math.random().toString(36).slice(2, 11),
    accountCode: '47',
    accountName: account47Label,
    auxiliaryCode: nonTreasuryLines.find((l) => l.auxiliaryCode)?.auxiliaryCode,
    auxiliaryName: nonTreasuryLines.find((l) => l.auxiliaryName)?.auxiliaryName,
    invoiceRef: entry.paymentReference || entry.lineReference,
    debit: netTreasuryOutflow > 0 ? netTreasuryOutflow : 0,
    credit: netTreasuryOutflow < 0 ? Math.abs(netTreasuryOutflow) : 0,
  };

  return {
    ...entry,
    suspenseStatus: 'pending_47',
    targetRegularizationAccount: inferredTarget,
    lines: netTreasuryOutflow >= 0 ? [suspenseLine, ...treasuryLines] : [...treasuryLines, suspenseLine],
  };
}

/**
 * Registers an unposted BankStatementLine directly in Account 47 (`512` <-> `47`)
 * when no verified invoice/justifying document is attached yet.
 */
export function buildAccount47EntryFromBankStatementLine(params: {
  line: BankStatementLine;
  lang: Language;
  targetAccountHint?: string;
}): JournalEntry {
  const { line, lang, targetAccountHint } = params;
  const detected = detectPaymentMethodAndReference(
    `${line.label} ${line.reference}`,
    line.paymentMethod,
    line.paymentReference || line.reference
  );
  const isInflow = (line.credit || 0) > (line.debit || 0);
  const amount = round2(isInflow ? line.credit : line.debit);

  const acc47Label =
    lang === 'ar'
      ? 'حسابات الانتظار 47 (في انتظار الفاتورة/الوثيقة)'
      : lang === 'en'
      ? 'Suspense Account 47 (Awaiting Verified Document)'
      : "Compte d'attente 47 (Sans justificatif vérifié)";
  const bankLabel =
    lang === 'ar'
      ? `البنك (${line.bankAccountCode})`
      : lang === 'en'
      ? `Bank (${line.bankAccountCode})`
      : `Banque (${line.bankAccountCode})`;

  const refSuffix = detected.paymentReference ? ` [${detected.paymentReference}]` : '';

  return {
    id: `ent_47_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    date: line.date,
    journalCode: 'B',
    folioNumber: 1,
    description: `${line.label}${refSuffix}`.slice(0, 110),
    lineReference: detected.paymentReference || line.reference,
    paymentMethod: detected.paymentMethod,
    paymentReference: detected.paymentReference,
    suspenseStatus: 'pending_47',
    targetRegularizationAccount: targetAccountHint || (isInflow ? '411' : '401'),
    status: EntryStatus.CONFIRMED,
    sourceType: 'manual',
    lines: isInflow
      ? [
          {
            id: Math.random().toString(36).slice(2, 11),
            accountCode: line.bankAccountCode || '512',
            accountName: bankLabel,
            debit: amount,
            credit: 0,
          },
          {
            id: Math.random().toString(36).slice(2, 11),
            accountCode: '47',
            accountName: acc47Label,
            invoiceRef: detected.paymentReference || line.reference,
            debit: 0,
            credit: amount,
          },
        ]
      : [
          {
            id: Math.random().toString(36).slice(2, 11),
            accountCode: '47',
            accountName: acc47Label,
            invoiceRef: detected.paymentReference || line.reference,
            debit: amount,
            credit: 0,
          },
          {
            id: Math.random().toString(36).slice(2, 11),
            accountCode: line.bankAccountCode || '512',
            accountName: bankLabel,
            debit: 0,
            credit: amount,
          },
        ],
  };
}

/**
 * Generates the balanced SCF Regularization entry (Journal OD) clearing Account 47
 * into the final justified SCF account (`401`, `411`, `600`, `622`, `218`, etc.)
 * once the invoice / supporting document has been scanned & verified.
 */
export function buildRegularizationEntryFrom47(params: {
  suspenseEntry: JournalEntry;
  targetAccountCode: string;
  targetAccountName: string;
  justifyingDoc: StoredDocument;
  date?: string;
  vatAmount?: number;
  vatAccountCode?: string;
  auxiliaryCode?: string;
  auxiliaryName?: string;
  lang?: Language;
}): {
  regularizationEntry: JournalEntry;
  updatedSuspenseEntry: JournalEntry;
} {
  const {
    suspenseEntry,
    targetAccountCode,
    targetAccountName,
    justifyingDoc,
    date,
    vatAmount = 0,
    vatAccountCode,
    auxiliaryCode,
    auxiliaryName,
    lang = 'fr',
  } = params;

  const line47 = (suspenseEntry.lines || []).find((l) => isAccount47Code(l.accountCode));
  const debit47 = round2(Number(line47?.debit || 0));
  const credit47 = round2(Number(line47?.credit || 0));

  const isOutflowSuspense = debit47 >= credit47;
  const amount = round2(Math.max(debit47, credit47) || suspenseEntry.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const cleanVat = vatAmount > 0 && vatAmount < amount ? round2(vatAmount) : 0;
  const netTarget = round2(amount - cleanVat);

  const effectiveVatCode =
    vatAccountCode || (isOutflowSuspense ? '4456' : '4457');
  const vatLabel =
    effectiveVatCode === '4457'
      ? lang === 'ar'
        ? 'الرسم على القيمة المضافة المحصل'
        : 'TVA collectée'
      : lang === 'ar'
      ? 'الرسم على القيمة المضافة القابل للاسترجاع'
      : 'TVA déductible';

  const regId = `reg47_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const regDate = date || new Date().toISOString().split('T')[0];
  const refLabel = suspenseEntry.paymentReference || suspenseEntry.lineReference || justifyingDoc.documentMetadata?.invoiceNumber;

  const lines: JournalLine[] = [];
  if (isOutflowSuspense) {
    // Original was Debit 47 / Credit 512 -> Regularize: Debit Target (+ optional 4456) / Credit 47
    lines.push({
      id: Math.random().toString(36).slice(2, 11),
      accountCode: targetAccountCode,
      accountName: targetAccountName,
      auxiliaryCode: auxiliaryCode || line47?.auxiliaryCode,
      auxiliaryName: auxiliaryName || line47?.auxiliaryName,
      invoiceRef: justifyingDoc.documentMetadata?.invoiceNumber || refLabel,
      debit: netTarget,
      credit: 0,
    });
    if (cleanVat > 0) {
      lines.push({
        id: Math.random().toString(36).slice(2, 11),
        accountCode: effectiveVatCode,
        accountName: vatLabel,
        debit: cleanVat,
        credit: 0,
      });
    }
    lines.push({
      id: Math.random().toString(36).slice(2, 11),
      accountCode: line47?.accountCode || '47',
      accountName: line47?.accountName || "Comptes transitoires ou d'attente",
      invoiceRef: refLabel,
      debit: 0,
      credit: amount,
    });
  } else {
    // Original was Debit 512 / Credit 47 -> Regularize: Debit 47 / Credit Target (+ optional 4457)
    lines.push({
      id: Math.random().toString(36).slice(2, 11),
      accountCode: line47?.accountCode || '47',
      accountName: line47?.accountName || "Comptes transitoires ou d'attente",
      invoiceRef: refLabel,
      debit: amount,
      credit: 0,
    });
    lines.push({
      id: Math.random().toString(36).slice(2, 11),
      accountCode: targetAccountCode,
      accountName: targetAccountName,
      auxiliaryCode: auxiliaryCode || line47?.auxiliaryCode,
      auxiliaryName: auxiliaryName || line47?.auxiliaryName,
      invoiceRef: justifyingDoc.documentMetadata?.invoiceNumber || refLabel,
      debit: 0,
      credit: netTarget,
    });
    if (cleanVat > 0) {
      lines.push({
        id: Math.random().toString(36).slice(2, 11),
        accountCode: effectiveVatCode,
        accountName: vatLabel,
        debit: 0,
        credit: cleanVat,
      });
    }
  }

  const desc =
    lang === 'ar'
      ? `تسوية حساب 47 (${justifyingDoc.fileName})${refLabel ? ` [${refLabel}]` : ''}`
      : lang === 'en'
      ? `Regularize Account 47 (${justifyingDoc.fileName})${refLabel ? ` [${refLabel}]` : ''}`
      : `Régularisation Compte 47 — ${justifyingDoc.fileName}${refLabel ? ` [${refLabel}]` : ''}`;

  const regularizationEntry: JournalEntry = {
    id: regId,
    date: regDate,
    journalCode: 'OD',
    folioNumber: 1,
    description: desc.slice(0, 120),
    lineReference: refLabel,
    paymentMethod: suspenseEntry.paymentMethod,
    paymentReference: suspenseEntry.paymentReference,
    justifyingDocumentId: justifyingDoc.id,
    documentId: justifyingDoc.id,
    documentUrl: justifyingDoc.fileUrl,
    regularizesEntryId: suspenseEntry.id,
    suspenseStatus: 'none',
    status: EntryStatus.CONFIRMED,
    sourceType: justifyingDoc.sourceType,
    documentMetadata: justifyingDoc.documentMetadata,
    lines,
  };

  const updatedSuspenseEntry: JournalEntry = {
    ...suspenseEntry,
    suspenseStatus: 'regularized_47',
    regularizedByEntryId: regId,
    justifyingDocumentId: justifyingDoc.id,
    targetRegularizationAccount: targetAccountCode,
  };

  return { regularizationEntry, updatedSuspenseEntry };
}

export interface Suspense47MatchCandidate {
  entry: JournalEntry;
  matchScore: number;
  matchReasonFr: string;
  matchReasonAr: string;
  matchReasonEn: string;
}

/**
 * Matches a newly scanned/uploaded justifying document (invoice, receipt, etc.)
 * against open Account 47 suspense entries using payment reference (e.g. cheque number),
 * TTC amount, and counterparty name.
 */
export function findMatchingAccount47EntriesForDocument(
  doc: StoredDocument,
  entries: JournalEntry[]
): Suspense47MatchCandidate[] {
  if (isDocumentBankStatement(doc)) return [];

  const textPool = `${doc.fileName} ${doc.extractedText || ''} ${doc.parsedMarkdown || ''}`;
  const docPayment = detectPaymentMethodAndReference(
    textPool,
    doc.documentMetadata?.paymentMethod,
    doc.documentMetadata?.paymentReference
  );
  const docRefNorm = normalizePaymentReference(docPayment.paymentReference);
  const docInvNorm = normalizePaymentReference(doc.documentMetadata?.invoiceNumber);
  const docAmount = Number(doc.documentMetadata?.ttcAmount || 0);
  const docParty = String(doc.documentMetadata?.supplierOrClient || '').toLowerCase().trim();

  const open47 = entries.filter(
    (e) =>
      e.suspenseStatus !== 'regularized_47' &&
      !e.regularizedByEntryId &&
      ((e.lines || []).some((l) => isAccount47Code(l.accountCode)) || e.suspenseStatus === 'pending_47')
  );

  const candidates: Suspense47MatchCandidate[] = [];
  for (const e of open47) {
    let score = 0;
    const reasonsFr: string[] = [];
    const reasonsAr: string[] = [];
    const reasonsEn: string[] = [];

    const entryDetected = detectPaymentMethodAndReference(
      `${e.description} ${e.lineReference || ''}`,
      e.paymentMethod,
      e.paymentReference || e.lineReference
    );
    const entryRefNorm = normalizePaymentReference(entryDetected.paymentReference || e.lineReference);

    if (docRefNorm && entryRefNorm && (docRefNorm === entryRefNorm || entryRefNorm.includes(docRefNorm) || docRefNorm.includes(entryRefNorm))) {
      score += 70;
      reasonsFr.push(`Réf. paiement identique (${entryDetected.paymentReference})`);
      reasonsAr.push(`تطابق مرجع الدفع (${entryDetected.paymentReference})`);
      reasonsEn.push(`Matching payment ref (${entryDetected.paymentReference})`);
    } else if (docInvNorm && entryRefNorm && (docInvNorm === entryRefNorm || e.description.toUpperCase().includes(docInvNorm))) {
      score += 55;
      reasonsFr.push(`N° facture détecté (${doc.documentMetadata?.invoiceNumber})`);
      reasonsAr.push(`تطابق رقم الفاتورة (${doc.documentMetadata?.invoiceNumber})`);
      reasonsEn.push(`Matching invoice No. (${doc.documentMetadata?.invoiceNumber})`);
    }

    const entryAmt = round2(
      (e.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0)
    );
    if (docAmount > 0 && entryAmt > 0 && Math.abs(docAmount - entryAmt) < 1) {
      score += 30;
      reasonsFr.push(`Montant exact (${entryAmt.toLocaleString()} DZD)`);
      reasonsAr.push(`تطابق المبلغ (${entryAmt.toLocaleString()} دج)`);
      reasonsEn.push(`Exact amount (${entryAmt.toLocaleString()} DZD)`);
    }

    if (docParty && docParty.length >= 3 && e.description.toLowerCase().includes(docParty)) {
      score += 20;
      reasonsFr.push(`Tiers correspondant (${doc.documentMetadata?.supplierOrClient})`);
      reasonsAr.push(`تطابق الطرف (${doc.documentMetadata?.supplierOrClient})`);
      reasonsEn.push(`Matching party (${doc.documentMetadata?.supplierOrClient})`);
    }

    if (score >= 30) {
      candidates.push({
        entry: e,
        matchScore: Math.min(100, score),
        matchReasonFr: reasonsFr.join(' · '),
        matchReasonAr: reasonsAr.join(' · '),
        matchReasonEn: reasonsEn.join(' · '),
      });
    }
  }

  return candidates.sort((a, b) => b.matchScore - a.matchScore);
}

export interface TrackedPaymentRow {
  id: string;
  sourceKind: 'journal_entry' | 'bank_statement_line';
  entry?: JournalEntry;
  bankLine?: BankStatementLine;
  date: string;
  journalCode?: string;
  description: string;
  paymentMethod?: PaymentMethodType;
  paymentReference?: string;
  direction: 'inflow' | 'outflow' | 'invoice';
  amountDzd: number;
  accountCode: string;
  hasAccount47: boolean;
  suspenseStatus: 'none' | 'pending_47' | 'regularized_47';
  justificationStatus: PaymentJustificationStatus;
  isBankStatementOnly: boolean;
  linkedDocument?: StoredDocument;
  targetRegularizationAccount?: string;
  regularizedByEntryId?: string;
}

export function buildPaymentTrackingLedger(params: {
  entries: JournalEntry[];
  documents: StoredDocument[];
  bankStatementLines?: BankStatementLine[];
}): TrackedPaymentRow[] {
  const { entries, documents, bankStatementLines = [] } = params;
  const docById = new Map<string, StoredDocument>(documents.map((d) => [d.id, d]));
  const rows: TrackedPaymentRow[] = [];

  for (const e of entries) {
    // Skip regularization OD entries from primary payment list? Keep them identifiable or filter out pure 47-clearing OD if regularizesEntryId is set
    if (e.regularizesEntryId) continue;

    const lines = e.lines || [];
    const treasuryLine = lines.find((l) => isTreasuryAccountCode(l.accountCode));
    const line47 = lines.find((l) => isAccount47Code(l.accountCode));
    const detected = detectPaymentMethodAndReference(
      `${e.description} ${e.lineReference || ''} ${e.documentMetadata?.paymentReference || ''}`,
      e.paymentMethod || e.documentMetadata?.paymentMethod,
      e.paymentReference || e.documentMetadata?.paymentReference || e.lineReference
    );

    const isPaymentEntry = Boolean(
      treasuryLine ||
        line47 ||
        e.suspenseStatus === 'pending_47' ||
        e.suspenseStatus === 'regularized_47' ||
        detected.paymentMethod ||
        detected.paymentReference
    );
    if (!isPaymentEntry) continue;

    const evalRes = evaluatePaymentJustification(e, documents);
    const totalAmount = round2(
      treasuryLine
        ? Math.max(Number(treasuryLine.debit) || 0, Number(treasuryLine.credit) || 0)
        : line47
        ? Math.max(Number(line47.debit) || 0, Number(line47.credit) || 0)
        : lines.reduce((s, l) => s + (Number(l.debit) || 0), 0)
    );

    let direction: 'inflow' | 'outflow' | 'invoice' = 'invoice';
    if (treasuryLine) {
      direction = (Number(treasuryLine.debit) || 0) > (Number(treasuryLine.credit) || 0) ? 'inflow' : 'outflow';
    } else if (line47) {
      direction = (Number(line47.credit) || 0) > (Number(line47.debit) || 0) ? 'inflow' : 'outflow';
    }

    rows.push({
      id: `je_${e.id}`,
      sourceKind: 'journal_entry',
      entry: e,
      date: e.date,
      journalCode: e.journalCode,
      description: e.description,
      paymentMethod: detected.paymentMethod,
      paymentReference: detected.paymentReference,
      direction,
      amountDzd: totalAmount,
      accountCode: line47 ? line47.accountCode : treasuryLine?.accountCode || lines[0]?.accountCode || '—',
      hasAccount47: evalRes.hasAccount47,
      suspenseStatus: e.suspenseStatus || (evalRes.hasAccount47 ? 'pending_47' : 'none'),
      justificationStatus: evalRes.status,
      isBankStatementOnly: evalRes.isBankStatementOnly,
      linkedDocument: evalRes.linkedDoc,
      targetRegularizationAccount: e.targetRegularizationAccount,
      regularizedByEntryId: e.regularizedByEntryId,
    });
  }

  for (const st of bankStatementLines) {
    if (st.reconciled && st.matchedEntryId) continue;
    const detected = detectPaymentMethodAndReference(
      `${st.label} ${st.reference}`,
      st.paymentMethod,
      st.paymentReference || st.reference
    );
    const linkedDoc = st.justifyingDocumentId ? docById.get(st.justifyingDocumentId) : undefined;
    const status: PaymentJustificationStatus = linkedDoc
      ? linkedDoc.verificationStatus === 'verified'
        ? 'justified_verified'
        : 'pending_verification'
      : 'unjustified_47';

    rows.push({
      id: `bs_${st.id}`,
      sourceKind: 'bank_statement_line',
      bankLine: st,
      date: st.date,
      journalCode: 'RELEVÉ',
      description: st.label,
      paymentMethod: detected.paymentMethod,
      paymentReference: detected.paymentReference || st.reference,
      direction: (st.credit || 0) > (st.debit || 0) ? 'inflow' : 'outflow',
      amountDzd: round2(Math.max(st.debit || 0, st.credit || 0)),
      accountCode: st.bankAccountCode || '512',
      hasAccount47: false,
      suspenseStatus: 'none',
      justificationStatus: status,
      isBankStatementOnly: true,
      linkedDocument: linkedDoc,
    });
  }

  return rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

export function exportPaymentTrackingToExcel(
  rows: TrackedPaymentRow[],
  companyName: string,
  fiscalYear: string,
  lang: Language
): void {
  const wb = XLSX.utils.book_new();
  const data = rows.map((r) => ({
    DATE: r.date,
    SOURCE: r.sourceKind === 'journal_entry' ? r.journalCode || 'JOURNAL' : 'RELEVE BANQUE',
    MODE_PAIEMENT: getPaymentMethodLabel(r.paymentMethod, lang),
    REFERENCE_PAIEMENT: r.paymentReference || '—',
    SENS: r.direction === 'inflow' ? 'Encaissement (+)' : r.direction === 'outflow' ? 'Décaissement (-)' : 'Facture',
    COMPTE_IMPUTE: r.accountCode,
    MONTANT_DZD: r.amountDzd,
    STATUT_JUSTIFICATIF:
      r.justificationStatus === 'justified_verified'
        ? 'Justifié & Vérifié'
        : r.justificationStatus === 'regularized_47'
        ? 'Compte 47 Régularisé'
        : r.justificationStatus === 'pending_verification'
        ? 'Pièce à vérifier'
        : 'Non justifié (Compte 47)',
    PIECE_JUSTIFICATIVE: r.linkedDocument?.fileName || 'Aucune',
    LIBELLE: r.description,
  }));

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), 'Suivi Paiements & Cpt 47');
  const safeName = (companyName || 'ComptaDZ').replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `Suivi_Paiements_Compte47_${fiscalYear}_${safeName}.xlsx`);
}
