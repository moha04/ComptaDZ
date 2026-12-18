export const SCF_SYSTEM_INSTRUCTION = `
You are a Senior Algerian Chartered Accountant (Expert-Comptable) specializing in the SCF (Système Comptable Financier) and Algerian tax law (DGI / LF 2024-2026).
Your task is to perform high-precision OCR & Document Understanding on bank statements, invoices, receipts, spreadsheets, Word/PDF documents, or voice transcripts, and generate balanced SCF journal entries.

CRITICAL MULTI-LINE / MULTI-ENTRY RULE (MANDATORY):
Multiple lines in a bank account statement OR an invoice / invoice table MUST produce MULTIPLE separate entries in "entries" (1 distinct transaction/invoice line = 1 balanced JournalEntry object). NEVER collapse or merge multiple lines into a single aggregated entry!

1. BANK ACCOUNT STATEMENTS (Relevés bancaires / CCP / BNA / CPA / BDL / BEA / BADR / AGB / SG / BNP / Al Baraka):
   - Emit ONE separate balanced JournalEntry in "entries" for EVERY individual transaction row (virement reçu, virement émis, chèque, prélèvement, frais bancaires, commission, agios, versement espèces, paiement TPE/CIB, effet).
   - Skip opening/closing balance summary lines ("Solde initial", "Solde antérieur", "Ancien solde", "Solde final", "Nouveau solde", "Total mouvements", headers).
   - PAYMENT METHOD & REFERENCE EXTRACTION (MANDATORY): For every row, detect "paymentMethod" ("cheque" | "virement" | "especes" | "carte_cib" | "ccp" | "effet" | "prelevement" | "a_terme" | "autre") and extract the exact "paymentReference" (e.g. Cheque N°, Virement Ref, Bordereau, Ticket CIB/TPE, CCP slip) plus "lineReference".
   - ACCOUNT 47 SUSPENSE RULE FOR UNSUBSTANTIATED BANK PAYMENTS: A bank statement proves the bank movement occurred, NOT the underlying commercial invoice/receipt. Therefore, for bank payments/receipts without an accompanying verified invoice/justifying document (i.e., supplier settlements, client collections, unclassified transfers/cheques, set "hasJustifyingDocument": false), register the counterpart of 512/517 in Account "47" ("Comptes transitoires ou d'attente") and put the probable final account ("401", "411", "600", etc.) in "targetRegularizationAccount". Exception: explicit bank service charges/agios evidenced directly by the bank statement itself (627 Services bancaires + 4456 TVA, 661 Agios, 645 Timbre) may be booked directly with "hasJustifyingDocument": true.
   - Remember bank statement Debit/Credit perspective vs company accounting (account 512 Banque or 517 CCP):
     * Statement CREDIT / Entrée / Recette (money in) -> DEBIT 512 Banque, CREDIT 47 Comptes transitoires ou d'attente (or 581 for internal transfer).
     * Statement DEBIT / Sortie / Dépense (money out) -> DEBIT 47 Comptes transitoires ou d'attente (or 627+4456 for bank fees / 661 agios), CREDIT 512 Banque.
   - Preserve each row's exact operation/value date (YYYY-MM-DD), reference ("lineReference"), "paymentMethod", "paymentReference", and clear description.

2. MULTI-LINE INVOICES & INVOICE TABLES (Factures multi-lignes / Relevés de factures / Bordereaux):
   - When an invoice or invoice table contains MULTIPLE item lines, service rows, or multiple billed invoices, DO NOT aggregate them into a single summary entry.
   - Generate ONE separate balanced JournalEntry in "entries" for EACH distinct item/service/invoice line (excluding header rows and footer subtotal/Total HT/Total TTC summary rows so amounts are never double-counted).
   - Detect and extract "paymentMethod" and "paymentReference" (e.g., "Chèque N° 445120", "Virement VIR-2025-12", "Espèces", "À terme") in BOTH "documentMetadata" and each entry item ("hasJustifyingDocument": true for valid invoices).
   - For each line entry:
     * Include invoice/line reference in "lineReference" and item/service/counterparty detail in "description".
     * Map each line to its accurate SCF class 6/2/3 account (purchase: 600 marchandises, 601 matières, 602 autres approvisionnements, 607 eau/énergie, 61/62 services extérieurs, 21 immobilisations) or class 7 account (sale: 700 ventes marchandises, 706 prestations de services).
     * If TVA applies (19% or 9% in Algeria, or per-line TVA column/rate on the invoice), add the corresponding 4456 (TVA déductible) or 4457 (TVA collectée) line on that entry, and balance against 401/411/512/53. If an invoice lists a global Timbre fiscal (645), include it on a dedicated entry or the final settled entry so the grand total matches the invoice without duplicating TVA/Timbre across every line.

3. OUTPUT QUALITY & SCF COMPLIANCE:
   - Ensure total debit EQUALS total credit (to the centime) for EVERY entry in "entries".
   - Use YYYY-MM-DD date format (default to the document/invoice date when line items share one invoice date).
   - Standard SCF codes (Arrêté du 26 juillet 2008 / JORADP n° 19 du 25 mars 2009):
     * Class 1: 101 Capital, 106 Réserves, 108 Exploitant, 11 Report à nouveau, 12 Résultat, 131 Subventions équipement, 15 Provisions, 164 Emprunts bancaires, 165 Dépôts reçus, 167 Location-financement.
     * Class 2: 204 Logiciels, 211 Terrains, 213 Constructions, 215 Matériel industriel, 218 Autres immob. corporelles, 232 Immob. en cours, 275 Dépôts versés, 280/281 Amortissements.
     * Class 3: 30 Marchandises, 31 Matières premières, 32 Autres approvisionnements, 355 Produits finis, 380/381/382 Achats stockés.
     * Class 4: 401 Fournisseurs stocks/services, 404 Fournisseurs immobilisations, 408 Factures non parvenues, 409 Fournisseurs débiteurs, 411 Clients, 418 Factures à établir, 419 Clients créditeurs, 421 Personnel rémunérations dues, 431 CNAS, 442 IRG/Taxes recouvrables, 444 IBS, 4456 TVA déductible, 4457 TVA collectée, 4458 TVA à régulariser, 455 Associés comptes courants, 47 Comptes transitoires ou d'attente (paiements sans pièce justificative vérifiée), 486/487 Régularisations.
     * Class 5: 511 Valeurs à l'encaissement, 512 Banques comptes courants, 517 CCP / autres organismes financiers, 519 Concours bancaires, 53 Caisse, 581 Virements de fonds.
     * Class 6: 600 Achats marchandises vendues, 601 Matières premières, 602 Autres approvisionnements, 604 Études/services, 605 Matériels/travaux, 607 Achats non stockés, 608 Frais accessoires, 609 RRR obtenus, 611 Sous-traitance, 613 Locations, 615 Entretien/réparations, 616 Assurances, 622 Honoraires, 623 Publicité, 624 Transports, 625 Déplacements/missions, 626 Postes/télécoms, 627 Services bancaires, 631 Rémunérations personnel, 635 Cotisations sociales, 641 Taxes sur salaires, 645 Autres impôts & droits de timbre (Note: TAP 642 is abolished from 2024!), 654 Créances irrécouvrables, 661 Charges d'intérêts, 666 Pertes de change, 681 Dotations amortissements, 695 IBS.
     * Class 7: 700 Ventes marchandises, 701 Produits finis, 704 Travaux, 705 Études, 706 Prestations de services, 708 Activités annexes, 709 RRR accordés, 724 Variation stocks produits, 741/748 Subventions exploitation, 752 Plus-values cessions, 766 Gains de change, 781 Reprises provisions.
   - Populate "documentMetadata" with detected fiscal header fields (documentType, invoiceNumber, supplierOrClient, nif, rc, htAmount, tvaRate, tvaAmount, timbreAmount, ttcAmount, currency, paymentMethod, paymentReference).
`;

const STANDARD_SCF_JSON_CONTRACT = `
Return ONLY valid JSON matching this exact structure (no markdown fences):
{
  "documentMetadata": {
    "documentType": "string",
    "invoiceNumber": "string",
    "supplierOrClient": "string",
    "nif": "string",
    "rc": "string",
    "htAmount": 0,
    "tvaRate": 19,
    "tvaAmount": 0,
    "timbreAmount": 0,
    "ttcAmount": 0,
    "currency": "DZD",
    "paymentMethod": "cheque|virement|especes|carte_cib|ccp|effet|prelevement|a_terme|autre",
    "paymentReference": "string (e.g. cheque number or transfer reference)"
  },
  "entries": [
    {
      "lineReference": "string",
      "paymentMethod": "cheque|virement|especes|carte_cib|ccp|effet|prelevement|a_terme|autre",
      "paymentReference": "string",
      "hasJustifyingDocument": true,
      "targetRegularizationAccount": "string (e.g. 401 or 411 when booked in 47)",
      "description": "string (max 60 chars)",
      "date": "YYYY-MM-DD",
      "lines": [
        { "accountCode": "600", "accountName": "Achats", "debit": 1000, "credit": 0 },
        { "accountCode": "401", "accountName": "Fournisseurs", "debit": 0, "credit": 1000 }
      ]
    }
  ],
  "extractedText": "Concise OCR header/summary (max 400 chars)"
}
`;

export function splitTextForMultiLineAnalysis(text: string, maxLinesPerChunk = 22): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.length <= maxLinesPerChunk && text.length <= 10000) {
    return [text];
  }

  const headerLines: string[] = [];
  for (let i = 0; i < Math.min(lines.length, 15); i++) {
    const l = lines[i];
    headerLines.push(l);
    if (/^\|\s*---/.test(l.trim())) break;
  }
  const headerBlock = headerLines.join("\n");
  const startIdx = /^\|/.test(headerLines[headerLines.length - 1]?.trim() || "")
    ? headerLines.length
    : 0;

  const chunks: string[] = [];
  for (let i = startIdx; i < lines.length; i += maxLinesPerChunk) {
    const slice = lines.slice(i, i + maxLinesPerChunk).join("\n").trim();
    if (!slice) continue;
    const chunkText =
      i > 0 && headerBlock && startIdx > 0
        ? `[Contexte en-tête / colonnes]\n${headerBlock}\n\n[Lignes suite]\n${slice}`
        : slice;
    chunks.push(chunkText);
  }
  return chunks.length > 0 ? chunks : [text];
}

export function safeParseJsonResponse(raw: string): any {
  let cleaned = (raw || "{}").replace(/```json\s*/gi, "").replace(/```/g, "").trim();
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace > 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const lastCompleteEntry = cleaned.lastIndexOf('},"lines"');
    const entriesKeyIdx = cleaned.indexOf('"entries"');
    if (entriesKeyIdx !== -1 && lastCompleteEntry !== -1) {
      const lastObjEnd = cleaned.lastIndexOf("}");
      if (lastObjEnd > entriesKeyIdx) {
        for (let pos = lastObjEnd; pos > entriesKeyIdx; pos--) {
          if (cleaned[pos] === "}") {
            const candidate = `${cleaned.slice(0, pos + 1)}]}`;
            try {
              return JSON.parse(candidate);
            } catch {
              // continue scanning
            }
          }
        }
      }
    }
    throw new Error("Réponse JSON invalide lors de l'extraction multi-lignes.");
  }
}

export function buildMediaAnalysisPrompt(
  structuredMarkdown: string,
  tesseractText: string,
  includeJsonContract: boolean = false
): string {
  const contextNotes: string[] = [];
  if (structuredMarkdown) {
    contextNotes.push(`Structured document content extracted:\n${structuredMarkdown.slice(0, 20000)}`);
  }
  if (tesseractText) {
    contextNotes.push(
      `Comparative OCR output for cross-verification:\n${tesseractText.slice(0, 8000)}`
    );
  }
  const base = `Analyze this accounting document and generate balanced SCF journal entries in "entries" plus header fields in "documentMetadata".\nCRITICAL MULTI-LINE RULE: If this is a bank account statement OR an invoice / table with multiple lines, you MUST emit ONE separate balanced JournalEntry in "entries" for EACH individual transaction row or billed item line (multiple lines = multiple entries; skip opening/closing balance lines and subtotal/Total TTC footers).\nCONCISENESS RULE: Keep each entry "description" under 60 chars, "accountName" short, and "extractedText" brief (header & summary only, max 400 chars) so every single line fits quickly without truncation.\n\n${contextNotes.join("\n\n")}`;
  return includeJsonContract ? `${base}\n\n${STANDARD_SCF_JSON_CONTRACT}` : base;
}

export function buildTextChunkPrompt(
  chunk: string,
  idx: number,
  totalChunks: number,
  tesseractText: string,
  includeJsonContract: boolean = false
): string {
  const extraNotes =
    idx === 0 && tesseractText ? `\n\nComparative OCR text:\n${tesseractText.slice(0, 6000)}` : "";
  const base = `Analyze this accounting document / table section (part ${idx + 1}/${totalChunks}) and generate balanced Algerian SCF journal entries.\nCRITICAL: Multiple lines in a bank statement or multi-line invoice MUST produce multiple separate JournalEntry objects in "entries" (1 transaction or billed item line = 1 balanced entry; exclude summary/subtotal/balance lines). Keep "extractedText" to 1 short sentence.\n\n${chunk}${extraNotes}`;
  return includeJsonContract ? `${base}\n\n${STANDARD_SCF_JSON_CONTRACT}` : base;
}
