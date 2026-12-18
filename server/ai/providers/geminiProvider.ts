import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { SCF_SYSTEM_INSTRUCTION, safeParseJsonResponse } from "../../accounting/prompts";
import { runtimeConfig, sanitizeErrorMessage } from "../../config/runtimeConfig";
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

const GEMINI_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    documentMetadata: {
      type: Type.OBJECT,
      properties: {
        documentType: { type: Type.STRING },
        invoiceNumber: { type: Type.STRING },
        supplierOrClient: { type: Type.STRING },
        nif: { type: Type.STRING },
        rc: { type: Type.STRING },
        htAmount: { type: Type.NUMBER },
        tvaRate: { type: Type.NUMBER },
        tvaAmount: { type: Type.NUMBER },
        timbreAmount: { type: Type.NUMBER },
        ttcAmount: { type: Type.NUMBER },
        currency: { type: Type.STRING },
        paymentMethod: { type: Type.STRING },
        paymentReference: { type: Type.STRING },
      },
    },
    entries: {
      type: Type.ARRAY,
      description:
        "One balanced SCF JournalEntry for EACH detected transaction line in bank statements or EACH line item/row in multi-line invoices.",
      items: {
        type: Type.OBJECT,
        properties: {
          lineReference: { type: Type.STRING },
          paymentMethod: { type: Type.STRING },
          paymentReference: { type: Type.STRING },
          hasJustifyingDocument: { type: Type.BOOLEAN },
          targetRegularizationAccount: { type: Type.STRING },
          description: { type: Type.STRING },
          date: { type: Type.STRING },
          lines: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                accountCode: { type: Type.STRING },
                accountName: { type: Type.STRING },
                debit: { type: Type.NUMBER },
                credit: { type: Type.NUMBER },
              },
              required: ["accountCode", "accountName", "debit", "credit"],
            },
          },
        },
        required: ["description", "date", "lines"],
      },
    },
    extractedText: {
      type: Type.STRING,
      description:
        "Concise OCR header/summary (max 400 chars; do not duplicate all rows already listed in entries).",
    },
  },
  required: ["entries", "extractedText"],
};

function isTransientAiError(err: any): boolean {
  const msg = String(err?.message || err || "");
  const status = err?.status || err?.code;
  return (
    err?.name === "AbortError" ||
    err?.name === "TimeoutError" ||
    status === 503 ||
    status === 429 ||
    msg.includes("503") ||
    msg.includes("429") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("high demand") ||
    msg.includes("aborted") ||
    msg.includes("timeout")
  );
}

export class GeminiAIProvider implements AIProviderAdapter {
  readonly id = "gemini" as const;
  readonly label = "Google Gemini API";

  private getClient(): GoogleGenAI {
    const apiKey = runtimeConfig.getSecret("gemini");
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY n'est pas configurée côté serveur. Ajoutez-la dans .env ou basculez vers un fournisseur local (Ollama / Mock)."
      );
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }

  getCapabilities(model: string): AICapabilities {
    return resolveModelCapabilities("gemini", model);
  }

  async checkHealth(model: string): Promise<ProviderHealthStatus> {
    const apiKey = runtimeConfig.getSecret("gemini");
    return {
      provider: "gemini",
      model,
      available: Boolean(apiKey),
      reason: apiKey ? undefined : "GEMINI_API_KEY non configurée",
      capabilities: this.getCapabilities(model),
    };
  }

  async analyzeStructured(payload: AIAnalyzePayload): Promise<AIAnalyzeRawOutput> {
    const started = Date.now();
    const cfg = runtimeConfig.getConfig();
    const ai = this.getClient();

    const primaryModel = payload.modelOverride || cfg.aiModel || "gemini-4-hydrogen";
    const fallbackModel = cfg.aiFallbackModel || "gemini-3.1-flash-lite";
    const timeoutMs = payload.parameters?.timeoutMs || cfg.aiParameters.timeoutMs || 65000;
    const thinkingLevel = payload.parameters?.thinkingLevel || cfg.aiParameters.thinkingLevel || "LOW";

    const attempts: Array<{ model: string; useLowThinking: boolean; timeoutMs: number }> = [
      {
        model: primaryModel,
        useLowThinking: primaryModel.includes("gemini-4") && thinkingLevel !== "OFF",
        timeoutMs,
      },
    ];
    if (fallbackModel && fallbackModel !== primaryModel) {
      attempts.push({
        model: fallbackModel,
        useLowThinking: false,
        timeoutMs,
      });
    }

    const parts: any[] = [];
    if (payload.media) {
      parts.push({ inlineData: payload.media });
    }
    parts.push({ text: payload.textPrompt });

    let lastErr: any;
    let usedModel = primaryModel;
    for (let idx = 0; idx < attempts.length; idx++) {
      const attempt = attempts[idx];
      usedModel = attempt.model;
      try {
        const config: any = {
          systemInstruction: SCF_SYSTEM_INSTRUCTION,
          responseMimeType: "application/json",
          responseSchema: GEMINI_RESPONSE_SCHEMA,
          abortSignal: AbortSignal.timeout(attempt.timeoutMs),
        };
        if (attempt.useLowThinking) {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }
        const response = await ai.models.generateContent({
          model: attempt.model,
          contents: { parts },
          config,
        });

        const parsed = safeParseJsonResponse(response.text || "{}");
        return {
          parsed,
          provenance: {
            provider: "gemini",
            model: attempt.model,
            modelVersion: attempt.model,
            timestamp: new Date().toISOString(),
            latencyMs: Date.now() - started,
            parameters: {
              thinkingLevel: attempt.useLowThinking ? "LOW" : "OFF",
              timeoutMs: attempt.timeoutMs,
            },
          },
        };
      } catch (err: any) {
        lastErr = err;
        const hasFallback = idx < attempts.length - 1;
        if (!isTransientAiError(err) || !hasFallback) {
          throw new Error(sanitizeErrorMessage(err));
        }
      }
    }

    throw new Error(sanitizeErrorMessage(lastErr || `Échec modèle ${usedModel}`));
  }

  async transcribeAudio(payload: AITranscribePayload): Promise<AITranscribeResult> {
    const started = Date.now();
    const ai = this.getClient();
    const model = "gemini-3.5-transcribe";
    const timeoutMs = payload.timeoutMs || 30000;

    const response = await ai.models.generateContent({
      model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: payload.mimeType,
              data: payload.data,
            },
          },
          {
            text: `Transcribe this accounting voice memo accurately in its spoken language (French, Algerian Arabic, or English; hint: ${
              payload.languageHint || "fr"
            }). Preserve exact numbers, currency amounts (DZD/DA), dates, supplier/client names, and SCF account references.`,
          },
        ],
      },
      config: {
        abortSignal: AbortSignal.timeout(timeoutMs),
      },
    });

    return {
      transcript: (response.text || "").trim(),
      provenance: {
        provider: "gemini",
        model,
        modelVersion: model,
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - started,
        parameters: { timeoutMs },
      },
    };
  }
}
