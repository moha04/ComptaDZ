import { safeParseJsonResponse } from "../../accounting/prompts";
import { detectPaymentMethodAndReference } from "../../../utils/paymentJustificationEngine";
import { resolveModelCapabilities } from "../capabilities";
import {
  AIAnalyzePayload,
  AIAnalyzeRawOutput,
  AICapabilities,
  AIProviderAdapter,
  AITranscribePayload,
  AITranscribeResult,
  ProviderHealthStatus,
} from "../types";

function parseMockAmount(raw: string): number {
  const cleaned = raw.replace(/\u00a0/g, " ").replace(/\s/g, "").replace(",", ".");
  const n = parseFloat(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 10000;
}

function extractDocumentBodyForMock(prompt: string): string {
  // Strip JSON schema contract and prompt instructions added by orchestrator
  let body = prompt.split("Return ONLY valid JSON matching this exact structure")[0] || prompt;
  body = body
    .replace(/^Analyze this accounting.*$/gim, "")
    .replace(/^CRITICAL.*$/gim, "")
    .replace(/^CONCISENESS.*$/gim, "")
    .trim();
  return body;
}

export class MockAIProvider implements AIProviderAdapter {
  readonly id = "mock" as const;
  readonly label = "Mock AI Provider (Offline Test / Zero Credits)";

  getCapabilities(model: string): AICapabilities {
    return resolveModelCapabilities("mock", model);
  }

  async checkHealth(model: string): Promise<ProviderHealthStatus> {
    return {
      provider: "mock",
      model: model || "mock-scf-v1",
      available: true,
      capabilities: this.getCapabilities(model),
    };
  }

  async analyzeStructured(payload: AIAnalyzePayload): Promise<AIAnalyzeRawOutput> {
    const started = Date.now();
    const prompt = payload.textPrompt || "";

    // Allow automated tests to simulate invalid model JSON responses cleanly
    if (prompt.includes("__SIMULATE_INVALID_JSON__")) {
      safeParseJsonResponse("{ invalid_json_from_mock: [");
    }

    const body = extractDocumentBodyForMock(prompt);
    const lines = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const isBankStatement = /relev[eé]\s*bancaire|bank\s*statement|bna|cpa|ccp|iban|virement/i.test(
      body
    );
    const docPayment = detectPaymentMethodAndReference(body);
    const entries: any[] = [];

    for (const line of lines) {
      if (
        /^(#|\|\s*---)/i.test(line) ||
        /solde\s*(initial|final)|total\s*(ht|ttc)/i.test(line)
      ) {
        continue;
      }

      // Remove dates before matching monetary amounts so years (2024) are never treated as amounts
      const lineWithoutDates = line.replace(/\b\d{4}[-/]\d{2}[-/]\d{2}\b|\b\d{2}[-/]\d{2}[-/]\d{4}\b/g, " ");
      const amtMatches = Array.from(
        lineWithoutDates.matchAll(/(\d+(?:[.,]\d{1,2})?)\s*(?:dzd|da)?\b/gi)
      );
      const lastAmtRaw = amtMatches.length > 0 ? amtMatches[amtMatches.length - 1][1] : null;

      const isRow =
        line.startsWith("|") ||
        /\d{4}-\d{2}-\d{2}/.test(line) ||
        /(virement|frais|achat|vente|facture|service|ch[eè]que)/i.test(line);

      if (isRow && lastAmtRaw) {
        const amount = parseMockAmount(lastAmtRaw);
        const dateMatch = line.match(/(\d{4}-\d{2}-\d{2})/);
        const date = dateMatch ? dateMatch[1] : "2024-05-15";
        const isInflow = /re[cç]u|cr[eé]dit|vente|client|encaissement/i.test(line);
        const isFee = /frais|commission|agios/i.test(line);
        const rowPayment = detectPaymentMethodAndReference(line);
        const effectiveMethod = rowPayment.paymentMethod || docPayment.paymentMethod;
        const effectiveRef = rowPayment.paymentReference;

        if (isBankStatement) {
          entries.push({
            lineReference: effectiveRef || `MOCK-${entries.length + 1}`,
            paymentMethod: effectiveMethod,
            paymentReference: effectiveRef,
            hasJustifyingDocument: isFee,
            suspenseStatus: isFee ? "none" : "pending_47",
            targetRegularizationAccount: isFee ? undefined : isInflow ? "411" : "401",
            description: line.replace(/\|/g, " ").trim().slice(0, 58),
            date,
            lines: isInflow
              ? [
                  { accountCode: "512", accountName: "Banque", debit: amount, credit: 0 },
                  {
                    accountCode: "47",
                    accountName: "Comptes transitoires ou d'attente",
                    invoiceRef: effectiveRef,
                    debit: 0,
                    credit: amount,
                  },
                ]
              : isFee
              ? [
                  { accountCode: "627", accountName: "Services bancaires", debit: amount, credit: 0 },
                  { accountCode: "512", accountName: "Banque", debit: 0, credit: amount },
                ]
              : [
                  {
                    accountCode: "47",
                    accountName: "Comptes transitoires ou d'attente",
                    invoiceRef: effectiveRef,
                    debit: amount,
                    credit: 0,
                  },
                  { accountCode: "512", accountName: "Banque", debit: 0, credit: amount },
                ],
          });
        } else {
          const ht = Math.round((amount / 1.19) * 100) / 100;
          const tva = Math.round((amount - ht) * 100) / 100;
          entries.push({
            lineReference: effectiveRef || `MOCK-${entries.length + 1}`,
            paymentMethod: effectiveMethod,
            paymentReference: effectiveRef,
            hasJustifyingDocument: true,
            description: line.replace(/\|/g, " ").trim().slice(0, 58),
            date,
            lines: isInflow
              ? [
                  { accountCode: "411", accountName: "Clients", debit: amount, credit: 0 },
                  { accountCode: "700", accountName: "Ventes marchandises", debit: 0, credit: ht },
                  { accountCode: "4457", accountName: "TVA collectée", debit: 0, credit: tva },
                ]
              : [
                  { accountCode: "600", accountName: "Achats marchandises", debit: ht, credit: 0 },
                  { accountCode: "4456", accountName: "TVA déductible", debit: tva, credit: 0 },
                  { accountCode: "401", accountName: "Fournisseurs", debit: 0, credit: amount },
                ],
          });
        }
      }
    }

    if (entries.length === 0) {
      const ht = 10000;
      const tva = 1900;
      const ttc = 11900;
      entries.push({
        lineReference: docPayment.paymentReference || "MOCK-1",
        paymentMethod: docPayment.paymentMethod,
        paymentReference: docPayment.paymentReference,
        hasJustifyingDocument: true,
        description: payload.media
          ? "Facture test (Mock Vision OCR)"
          : "Opération comptable test (Mock AI)",
        date: "2024-05-15",
        lines: [
          { accountCode: "600", accountName: "Achats de marchandises", debit: ht, credit: 0 },
          { accountCode: "4456", accountName: "TVA déductible", debit: tva, credit: 0 },
          { accountCode: "401", accountName: "Fournisseurs", debit: 0, credit: ttc },
        ],
      });
    }

    return {
      parsed: {
        extractedText: payload.media
          ? "Mock OCR header — Fournisseur Test Alger"
          : body.slice(0, 200),
        documentMetadata: {
          documentType: isBankStatement ? "Relevé bancaire" : "Facture",
          supplierOrClient: "SARL Test Mock DZ",
          nif: "002416012345678",
          currency: "DZD",
          paymentMethod: docPayment.paymentMethod,
          paymentReference: docPayment.paymentReference,
        },
        entries,
      },
      provenance: {
        provider: "mock",
        model: payload.modelOverride || "mock-scf-v1",
        modelVersion: "1.0.0-deterministic",
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - started,
        parameters: { temperature: 0 },
      },
    };
  }

  async transcribeAudio(_payload: AITranscribePayload): Promise<AITranscribeResult> {
    const started = Date.now();
    return {
      transcript:
        "Achat de fournitures de bureau de 10 000 DA HT plus TVA 19% réglé par banque (Mock STT).",
      provenance: {
        provider: "mock",
        model: "mock-stt-v1",
        modelVersion: "1.0.0",
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - started,
        parameters: {},
      },
    };
  }
}
