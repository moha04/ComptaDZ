import { createWorker } from 'tesseract.js';
import { EntryStatus, JournalEntry } from '../types';
import { detectPaymentMethodAndReference } from '../utils/paymentJustificationEngine';

interface TesseractResult {
  text: string;
  confidence: number;
}

export async function runTesseractOCR(
  imageSource: File | Blob | string,
  langPack: string = 'fra+eng',
  onProgress?: (progress: number) => void,
  timeoutMs: number = 15000
): Promise<TesseractResult> {
  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  let settled = false;
  let timerId: number | undefined;

  const terminateQuietly = async () => {
    if (worker) {
      const w = worker;
      worker = null;
      await w.terminate().catch(() => {});
    }
  };

  try {
    const workPromise = new Promise<TesseractResult>((resolve, reject) => {
      const env = ((import.meta as any).env || {}) as Record<string, string | undefined>;
      const workerOpts: Record<string, any> = {
        logger: (m: any) => {
          if (!onProgress || typeof m.progress !== 'number') return;
          if (m.status === 'loading tesseract core' || m.status === 'initializing tesseract') {
            onProgress(Math.max(5, Math.round(m.progress * 20)));
          } else if (m.status === 'loading language traineddata') {
            onProgress(20 + Math.round(m.progress * 30));
          } else if (m.status === 'recognizing text') {
            onProgress(50 + Math.round(m.progress * 50));
          }
        },
        errorHandler: (err: any) => {
          if (!settled) {
            settled = true;
            reject(
              new Error(typeof err === 'string' ? err : err?.message || 'Erreur worker Tesseract 5.')
            );
          }
        },
      };
      if (env.VITE_TESSERACT_WORKER_PATH) workerOpts.workerPath = env.VITE_TESSERACT_WORKER_PATH;
      if (env.VITE_TESSERACT_CORE_PATH) workerOpts.corePath = env.VITE_TESSERACT_CORE_PATH;
      if (env.VITE_TESSERACT_LANG_PATH) workerOpts.langPath = env.VITE_TESSERACT_LANG_PATH;

      createWorker(langPack, 1, workerOpts)
        .then(async (created) => {
          if (settled) {
            await created.terminate().catch(() => {});
            return;
          }
          worker = created;
          const {
            data: { text, confidence },
          } = await created.recognize(imageSource);
          if (!settled) {
            settled = true;
            resolve({
              text: (text || '').trim(),
              confidence: Math.round(confidence || 0),
            });
          }
        })
        .catch((err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error(`Tesseract 5 OCR dépassé (${Math.round(timeoutMs / 1000)}s).`));
        }
      }, timeoutMs);
    });

    return await Promise.race([workPromise, timeoutPromise]);
  } finally {
    if (timerId !== undefined) window.clearTimeout(timerId);
    await terminateQuietly();
  }
}

/**
 * Downscale very large camera images (>2.5 MB) for faster OCR transmission
 * while keeping the original file untouched in the Document Vault.
 */
export async function prepareImageBase64ForOcr(
  file: File
): Promise<{ data: string; mimeType: string }> {
  const readOriginal = () =>
    new Promise<{ data: string; mimeType: string }>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve({
          data: ((reader.result as string) || '').split(',')[1] || '',
          mimeType: file.type || 'image/jpeg',
        });
      reader.onerror = () => reject(new Error('Lecture du fichier image échouée.'));
      reader.readAsDataURL(file);
    });

  if (file.size <= 2.5 * 1024 * 1024) {
    return readOriginal();
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Décodage image impossible.'));
        el.src = objectUrl;
      });
      const maxDim = 2000;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return readOriginal();
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      return {
        data: dataUrl.split(',')[1] || '',
        mimeType: 'image/jpeg',
      };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return readOriginal();
  }
}

export function computeTextSimilarity(textA: string, textB: string): number {
  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .split(/\s+/)
        .filter((t) => t.length > 1)
    );

  const a = tokenize(textA);
  const b = tokenize(textB);
  if (a.size === 0 && b.size === 0) return 100;
  if (a.size === 0 || b.size === 0) return 0;

  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return Math.round((intersection / union) * 100);
}

function parseLocalizedAmount(raw: string): number | null {
  const cleaned = raw
    .replace(/\u00a0/g, ' ')
    .replace(/\s+(?=\d{3}(?:[.,\s]|$))/g, '')
    .replace(/\s/g, '')
    .trim();
  if (!cleaned) return null;
  // Handle European comma decimal (e.g. 12500,50) vs thousands comma (12,500.50)
  let normalized = cleaned;
  if (/,\d{1,2}$/.test(cleaned) && !/\.\d{1,2}$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else {
    normalized = cleaned.replace(/,/g, '');
  }
  const num = parseFloat(normalized);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : null;
}

function normalizeIsoDate(raw: string, fallbackIso: string): string {
  const m =
    raw.match(/(\d{4})[-/](\d{2})[-/](\d{2})/) ||
    raw.match(/(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (!m) return fallbackIso;
  if (m[1].length === 4) return `${m[1]}-${m[2]}-${m[3]}`;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function buildSingleLineEntry(params: {
  date: string;
  description: string;
  amount: number;
  tvaAmount?: number;
  isBankStatement: boolean;
  isCreditInflow: boolean;
  isCash: boolean;
  isBankFee: boolean;
  lineReference?: string;
  paymentMethod?: string;
  paymentReference?: string;
}): JournalEntry {
  const {
    date,
    description,
    amount,
    tvaAmount = 0,
    isBankStatement,
    isCreditInflow,
    isCash,
    isBankFee,
    lineReference,
    paymentMethod,
    paymentReference,
  } = params;

  const netHt =
    tvaAmount > 0 && amount > tvaAmount
      ? Math.round((amount - tvaAmount) * 100) / 100
      : amount;

  let lines;
  if (isBankStatement) {
    if (isCreditInflow) {
      lines = [
        {
          id: Math.random().toString(36).slice(2, 11),
          accountCode: '512',
          accountName: 'Banque',
          debit: amount,
          credit: 0,
        },
        {
          id: Math.random().toString(36).slice(2, 11),
          accountCode: '47',
          accountName: "Comptes transitoires ou d'attente (sans justificatif vérifié)",
          invoiceRef: paymentReference || lineReference,
          debit: 0,
          credit: amount,
        },
      ];
    } else if (isBankFee) {
      lines = [
        {
          id: Math.random().toString(36).slice(2, 11),
          accountCode: '627',
          accountName: 'Services bancaires et assimilés',
          debit: netHt,
          credit: 0,
        },
        ...(tvaAmount > 0
          ? [
              {
                id: Math.random().toString(36).slice(2, 11),
                accountCode: '4456',
                accountName: 'TVA déductible',
                debit: tvaAmount,
                credit: 0,
              },
            ]
          : []),
        {
          id: Math.random().toString(36).slice(2, 11),
          accountCode: '512',
          accountName: 'Banque',
          debit: 0,
          credit: amount,
        },
      ];
    } else {
      lines = [
        {
          id: Math.random().toString(36).slice(2, 11),
          accountCode: '47',
          accountName: "Comptes transitoires ou d'attente (sans justificatif vérifié)",
          invoiceRef: paymentReference || lineReference,
          debit: amount,
          credit: 0,
        },
        {
          id: Math.random().toString(36).slice(2, 11),
          accountCode: '512',
          accountName: 'Banque',
          debit: 0,
          credit: amount,
        },
      ];
    }
  } else if (isCreditInflow) {
    lines = [
      {
        id: Math.random().toString(36).slice(2, 11),
        accountCode: isCash ? '53' : '411',
        accountName: isCash ? 'Caisse' : 'Clients',
        debit: amount,
        credit: 0,
      },
      {
        id: Math.random().toString(36).slice(2, 11),
        accountCode: '700',
        accountName: 'Ventes de marchandises',
        debit: 0,
        credit: netHt,
      },
      ...(tvaAmount > 0
        ? [
            {
              id: Math.random().toString(36).slice(2, 11),
              accountCode: '4457',
              accountName: 'TVA collectée',
              debit: 0,
              credit: tvaAmount,
            },
          ]
        : []),
    ];
  } else {
    lines = [
      {
        id: Math.random().toString(36).slice(2, 11),
        accountCode: '600',
        accountName: 'Achats de marchandises',
        debit: netHt,
        credit: 0,
      },
      ...(tvaAmount > 0
        ? [
            {
              id: Math.random().toString(36).slice(2, 11),
              accountCode: '4456',
              accountName: 'TVA déductible',
              debit: tvaAmount,
              credit: 0,
            },
          ]
        : []),
      {
        id: Math.random().toString(36).slice(2, 11),
        accountCode: isCash ? '53' : '401',
        accountName: isCash ? 'Caisse' : 'Fournisseurs de stocks et services',
        debit: 0,
        credit: amount,
      },
    ];
  }

  const isSuspense47 = isBankStatement && !isBankFee;
  return {
    id: Math.random().toString(36).slice(2, 11),
    date,
    description,
    lineReference: paymentReference || lineReference,
    paymentMethod,
    paymentReference,
    suspenseStatus: isSuspense47 ? 'pending_47' : 'none',
    targetRegularizationAccount: isSuspense47 ? (isCreditInflow ? '411' : '401') : undefined,
    status: EntryStatus.DRAFT,
    sourceType: 'ocr',
    lines,
  };
}

/**
 * Multi-line deterministic fallback parser for bank statements, multi-line invoices,
 * and structured Markdown tables when operating in offline / Tesseract-only mode.
 */
export function parseMultiLineOcrTextFallback(
  rawText: string,
  fileName: string = 'Document OCR'
): JournalEntry[] {
  const normalized = rawText.replace(/\u00a0/g, ' ');
  const docDate = normalizeIsoDate(normalized, new Date().toISOString().split('T')[0]);
  const isBankStatement = /relev[eé]\s*(de\s*compte|bancaire|ccp)|iban|rib|ancien\s*solde|nouveau\s*solde|solde\s*(initial|final|ant[eé]rieur)|mouvements|agios|virement/i.test(
    normalized
  );
  const isDocSale = /facture\s*client|doit\s*:|vente\s*de/i.test(normalized);
  const isCashDoc = /esp[eè]ces|caisse|cash/i.test(normalized);

  const summarySkipRe =
    /\b(total(\s+(ht|ttc|tva|g[eé]n[eé]ral|mouvements|d[eé]bit|cr[eé]dit))?|sous[-\s]*total|solde\s*(initial|final|ant[eé]rieur|d'ouverture|de\s*cl[oô]ture|cr[eé]diteur|d[eé]biteur)|ancien\s*solde|nouveau\s*solde|a\s*reporter|report\s*[aà]\s*nouveau|net\s*[aà]\s*payer|tva\s*totale|arr[eê]t[eé]\s*la\s*pr[eé]sente)\b/i;

  const rawLines = normalized.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const multiEntries: JournalEntry[] = [];

  // Track Markdown table column headers if present (e.g. | Date | Libellé | Débit | Crédit |)
  let debitColIdx = -1;
  let creditColIdx = -1;

  for (const line of rawLines) {
    if (/^\|\s*---/.test(line) || /^#{1,6}\s/.test(line)) continue;

    // Detect table header columns
    if (line.startsWith('|') && /(date|libell[eé]|d[eé]signation|d[eé]bit|cr[eé]dit|montant|ht|ttc)/i.test(line)) {
      const cols = line
        .split('|')
        .map((c) => c.trim().toLowerCase())
        .filter((_, idx, arr) => idx > 0 && idx < arr.length - 1);
      const dIdx = cols.findIndex((c) => /d[eé]bit|retrait|sortie/.test(c));
      const cIdx = cols.findIndex((c) => /cr[eé]dit|versement|entr[eé]e|recette/.test(c));
      if (dIdx !== -1 || cIdx !== -1) {
        debitColIdx = dIdx;
        creditColIdx = cIdx;
        continue;
      }
      if (/^(date|n[°o]|r[eé]f|code|article|d[eé]signation)/i.test(cols[0] || '')) {
        continue;
      }
    }

    const cells = line.startsWith('|')
      ? line
          .split('|')
          .map((c) => c.trim())
          .filter((_, idx, arr) => idx > 0 && idx < arr.length - 1)
      : [line];

    const joined = cells.join(' ').trim();
    if (!joined || summarySkipRe.test(joined) || cells.some((c) => summarySkipRe.test(c))) {
      continue;
    }

    // Extract candidate amounts on the line
    let amount: number | null = null;
    let rowIsCreditInflow = isDocSale;

    if (cells.length >= 3 && (debitColIdx !== -1 || creditColIdx !== -1)) {
      const debAmt = debitColIdx >= 0 ? parseLocalizedAmount(cells[debitColIdx] || '') : null;
      const credAmt = creditColIdx >= 0 ? parseLocalizedAmount(cells[creditColIdx] || '') : null;
      if (credAmt && (!debAmt || credAmt >= debAmt)) {
        amount = credAmt;
        rowIsCreditInflow = true;
      } else if (debAmt) {
        amount = debAmt;
        rowIsCreditInflow = false;
      }
    }

    if (amount === null) {
      const amountMatches = Array.from(
        joined.matchAll(/(?:^|\s)(\d{1,3}(?:[\s.,]\d{3})*(?:[.,]\d{2})|\d{3,}(?:[.,]\d{1,2})?)\s*(?:dzd|da)?(?=\s|$)/gi)
      )
        .map((m) => parseLocalizedAmount(m[1]))
        .filter((v): v is number => v !== null && v >= 10 && v < 1e11);

      if (amountMatches.length === 0) continue;

      // For invoice rows like "Qty | Unit Price | Total HT", take the trailing total amount on the row
      amount = amountMatches[amountMatches.length - 1];

      if (isBankStatement) {
        rowIsCreditInflow =
          /virement\s*re[cç]u|remise\s*ch[eè]que|versement|encaissement|avoir|cr[eé]dit|recette/i.test(
            joined
          );
      }
    }

    const rowDate = normalizeIsoDate(joined, docDate);
    const hasRowDate = /(\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2}[-/]\d{4})/.test(joined);
    const isTableRow = line.startsWith('|') && cells.length >= 2;

    // Only treat as a multi-line transaction/invoice row if it looks like a table row or dated bank/invoice line
    if (!isTableRow && !hasRowDate && !/(frais|commission|virement|ch[eè]que|facture|achat|vente|prestation|article)/i.test(joined)) {
      continue;
    }

    const isBankFee = /frais\s*banc|commission|agios|tenue\s*de\s*compte|tva\s*s\/com/i.test(joined);
    const rowPayment = detectPaymentMethodAndReference(joined);
    const cleanDesc = cells
      .filter((c) => !/^\d{2,4}[-/]\d{2}[-/]\d{2,4}$/.test(c) && !/^[\d\s.,]+(da|dzd)?$/i.test(c))
      .join(' — ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);

    multiEntries.push(
      buildSingleLineEntry({
        date: rowDate,
        description: cleanDesc || `Ligne ${multiEntries.length + 1} — ${fileName}`,
        amount,
        isBankStatement,
        isCreditInflow: rowIsCreditInflow,
        isCash: isCashDoc,
        isBankFee,
        lineReference: rowPayment.paymentReference || `L${multiEntries.length + 1}`,
        paymentMethod: rowPayment.paymentMethod,
        paymentReference: rowPayment.paymentReference,
      })
    );
  }

  if (multiEntries.length >= 2) {
    return multiEntries;
  }

  // Single-entry fallback if document is a simple single-total receipt/invoice
  const extractNumber = (pattern: RegExp): number | null => {
    const match = normalized.match(pattern);
    if (!match) return null;
    return parseLocalizedAmount(match[1]);
  };

  const ttc =
    extractNumber(/(?:total\s*ttc|net\s*[aà]\s*payer|ttc)\s*[:=]?\s*([\d\s.,]+)/i) ??
    extractNumber(/([\d\s.,]+)\s*(?:dzd|da)\b/i) ??
    0;
  const tva = extractNumber(/(?:tva\s*(?:19|9)?%?|montant\s*tva)\s*[:=]?\s*([\d\s.,]+)/i) ?? 0;
  const ht =
    extractNumber(/(?:total\s*ht|montant\s*ht|hors\s*taxe)\s*[:=]?\s*([\d\s.,]+)/i) ??
    (ttc > 0 && tva > 0 ? Math.max(0, Number((ttc - tva).toFixed(2))) : ttc);

  const nifMatch = normalized.match(/(?:nif|n\.i\.f)\s*[:#-]?\s*(\d{15,20})/i);
  const docPayment = detectPaymentMethodAndReference(normalized);
  const single = buildSingleLineEntry({
    date: docDate,
    description: `Extraction Tesseract 5 — ${fileName}`,
    amount: ttc || ht,
    tvaAmount: tva,
    isBankStatement,
    isCreditInflow: isDocSale,
    isCash: isCashDoc,
    isBankFee: false,
    paymentMethod: docPayment.paymentMethod || (isCashDoc ? 'especes' : undefined),
    paymentReference: docPayment.paymentReference,
  });
  single.documentMetadata = {
    nif: nifMatch?.[1],
    htAmount: ht,
    tvaAmount: tva,
    ttcAmount: ttc || ht,
    currency: 'DZD',
    paymentMethod: docPayment.paymentMethod || (isCashDoc ? 'Espèces' : 'À terme / Banque'),
    paymentReference: docPayment.paymentReference,
  };
  return [single];
}
