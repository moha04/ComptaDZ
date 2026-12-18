import {
  buildMediaAnalysisPrompt,
  buildTextChunkPrompt,
  splitTextForMultiLineAnalysis,
} from "../accounting/prompts";
import { validateEntriesDeterministic } from "../accounting/rulesService";
import {
  AIProviderId,
  runtimeConfig,
  sanitizeErrorMessage,
} from "../config/runtimeConfig";
import { extractOcrTextWithProvider } from "../processing/ocrAdapters";
import { transcribeAudioWithProvider } from "../processing/speechAdapters";
import { assertCapability } from "./capabilities";
import { GeminiAIProvider } from "./providers/geminiProvider";
import { MockAIProvider } from "./providers/mockProvider";
import { OllamaAIProvider } from "./providers/ollamaProvider";
import { OpenAICompatibleAIProvider } from "./providers/openaiCompatibleProvider";
import {
  AIAnalyzeRawOutput,
  AIModelProvenance,
  AIProviderAdapter,
  ProviderHealthStatus,
} from "./types";

interface OrchestratedAnalysisRequest {
  input: string | { data: string; mimeType: string };
  isMedia?: boolean;
  tesseractText?: string;
  structuredMarkdown?: string;
  fiscalYear?: number | string;
  providerOverride?: AIProviderId;
  modelOverride?: string;
}

interface OrchestratedAnalysisResponse {
  extractedText: string;
  documentMetadata: Record<string, any> | null;
  entries: any[];
  provenance: AIModelProvenance;
}

class AIOrchestrator {
  private readonly providers: Record<AIProviderId, AIProviderAdapter>;

  constructor() {
    this.providers = {
      gemini: new GeminiAIProvider(),
      ollama: new OllamaAIProvider(),
      "openai-compatible": new OpenAICompatibleAIProvider("openai-compatible"),
      custom: new OpenAICompatibleAIProvider("custom"),
      mock: new MockAIProvider(),
    };
  }

  getAdapter(providerId?: AIProviderId): AIProviderAdapter {
    const id = providerId || runtimeConfig.getConfig().aiProvider;
    const adapter = this.providers[id];
    if (!adapter) {
      throw new Error(`Fournisseur IA inconnu : ${id}`);
    }
    return adapter;
  }

  async checkActiveHealth(): Promise<ProviderHealthStatus> {
    const cfg = runtimeConfig.getConfig();
    const adapter = this.getAdapter(cfg.aiProvider);
    return adapter.checkHealth(cfg.aiModel);
  }

  async analyzeAccountingDocument(
    req: OrchestratedAnalysisRequest
  ): Promise<OrchestratedAnalysisResponse> {
    const cfg = runtimeConfig.getConfig();
    const providerId = req.providerOverride || cfg.aiProvider;
    const model = req.modelOverride || cfg.aiModel;
    const adapter = this.getAdapter(providerId);
    const caps = adapter.getCapabilities(model);
    const isGemini = providerId === "gemini";

    assertCapability(caps, "structuredJson", providerId, model);

    let extractedText = "";
    let documentMetadata: Record<string, any> | null = null;
    let rawEntries: any[] = [];
    let lastProvenance: AIModelProvenance = {
      provider: providerId,
      model,
      timestamp: new Date().toISOString(),
      latencyMs: 0,
      parameters: cfg.aiParameters,
    };

    if (req.isMedia && req.input && typeof req.input === "object" && req.input.data) {
      const mimeType = req.input.mimeType || "image/jpeg";
      const isPdf = mimeType === "application/pdf";
      const isImage = mimeType.startsWith("image/");

      if (isPdf && !caps.pdf) {
        // Provider cannot ingest native PDF bytes (e.g. Ollama / vLLM): route via extracted text/markdown
        if (req.structuredMarkdown && req.structuredMarkdown.trim().length > 20) {
          return this.analyzeAccountingDocument({
            ...req,
            input: req.structuredMarkdown,
            isMedia: false,
          });
        }
        assertCapability(caps, "pdf", providerId, model);
      }

      if (isImage && !caps.image) {
        // Active LLM lacks vision capability: route image through specialized OCR service first
        let routedText = (req.tesseractText || "").trim();
        if (!routedText) {
          try {
            const ocrRes = await extractOcrTextWithProvider({
              base64Data: req.input.data,
              mimeType,
              comparativeText: req.tesseractText,
            });
            routedText = ocrRes.text;
          } catch (ocrErr: any) {
            throw new Error(
              `Le modèle '${model}' ne supporte pas la vision et le service OCR de secours a échoué : ${sanitizeErrorMessage(
                ocrErr
              )}`
            );
          }
        }
        if (!routedText) {
          assertCapability(caps, "image", providerId, model);
        }
        return this.analyzeAccountingDocument({
          ...req,
          input: routedText,
          isMedia: false,
        });
      }

      const promptText = buildMediaAnalysisPrompt(
        req.structuredMarkdown || "",
        req.tesseractText || "",
        !isGemini
      );

      const res = await adapter.analyzeStructured({
        textPrompt: promptText,
        media: req.input,
        modelOverride: model,
        parameters: cfg.aiParameters,
      });
      extractedText = res.parsed.extractedText || "";
      documentMetadata = res.parsed.documentMetadata || null;
      rawEntries = Array.isArray(res.parsed.entries) ? res.parsed.entries : [];
      lastProvenance = res.provenance;
    } else {
      assertCapability(caps, "text", providerId, model);
      const sourceText =
        typeof req.input === "string" && req.input.trim()
          ? req.input.trim()
          : (req.structuredMarkdown || "").trim();

      if (!sourceText) {
        throw new Error("Aucun contenu textuel à analyser.");
      }

      const chunks = splitTextForMultiLineAnalysis(sourceText.slice(0, 45000), 22);
      extractedText = sourceText;
      const chunkResults: AIAnalyzeRawOutput[] = [];

      for (let i = 0; i < chunks.length; i += 2) {
        const batch = chunks.slice(i, i + 2);
        const batchRes = await Promise.all(
          batch.map((chunk, batchOffset) => {
            const idx = i + batchOffset;
            const promptText = buildTextChunkPrompt(
              chunk,
              idx,
              chunks.length,
              req.tesseractText || "",
              !isGemini
            );
            return adapter.analyzeStructured({
              textPrompt: promptText,
              modelOverride: model,
              parameters: cfg.aiParameters,
            });
          })
        );
        chunkResults.push(...batchRes);
      }

      for (const chunkOut of chunkResults) {
        lastProvenance = chunkOut.provenance;
        if (!documentMetadata && chunkOut.parsed.documentMetadata) {
          documentMetadata = chunkOut.parsed.documentMetadata;
        }
        if (Array.isArray(chunkOut.parsed.entries)) {
          rawEntries.push(...chunkOut.parsed.entries);
        }
      }
    }

    const docTextPool = `${extractedText || ""} ${req.structuredMarkdown || ""} ${req.tesseractText || ""}`;
    const detectedDocPayment = (await import("../../utils/paymentJustificationEngine")).detectPaymentMethodAndReference(
      docTextPool,
      documentMetadata?.paymentMethod,
      documentMetadata?.paymentReference
    );
    if (documentMetadata) {
      documentMetadata = {
        ...documentMetadata,
        paymentMethod: detectedDocPayment.paymentMethod || documentMetadata.paymentMethod,
        paymentReference: detectedDocPayment.paymentReference || documentMetadata.paymentReference,
      };
    }

    const {
      detectPaymentMethodAndReference,
      isAccount47Code,
      isSelfEvidencedBankFeeEntry,
      routePaymentEntryToAccount47,
    } = await import("../../utils/paymentJustificationEngine");

    const isBankStatementDoc = /relev[eé]\s*(de\s*compte|bancaire|ccp)|extrait\s*de\s*compte|bank\s*statement|كشف\s*(بنكي|حساب)/i.test(
      `${documentMetadata?.documentType || ""} ${docTextPool.slice(0, 1200)}`
    );

    const enrichedEntries = rawEntries.map((entry: any) => {
      const rowPayment = detectPaymentMethodAndReference(
        `${entry.description || ""} ${entry.lineReference || ""}`,
        entry.paymentMethod || detectedDocPayment.paymentMethod,
        entry.paymentReference || entry.lineReference || detectedDocPayment.paymentReference
      );

      let enriched: any = {
        ...entry,
        paymentMethod: rowPayment.paymentMethod || entry.paymentMethod || detectedDocPayment.paymentMethod,
        paymentReference: rowPayment.paymentReference || entry.paymentReference || detectedDocPayment.paymentReference,
        lineReference: entry.lineReference || rowPayment.paymentReference,
        documentMetadata: documentMetadata || undefined,
        modelProvenance: lastProvenance,
      };

      const has47Line = Array.isArray(enriched.lines) && enriched.lines.some((l: any) => isAccount47Code(l.accountCode));
      const needsSuspense47 =
        has47Line ||
        (entry.hasJustifyingDocument === false && !isSelfEvidencedBankFeeEntry(enriched)) ||
        (isBankStatementDoc && entry.hasJustifyingDocument !== true && !isSelfEvidencedBankFeeEntry(enriched));

      if (needsSuspense47) {
        enriched = routePaymentEntryToAccount47(enriched, {
          targetAccountHint: entry.targetRegularizationAccount,
        });
      }

      return enriched;
    });

    let validationReports: any[] = [];
    if (enrichedEntries.length > 0) {
      try {
        validationReports = await validateEntriesDeterministic(
          enrichedEntries,
          Number(req.fiscalYear) || 2024
        );
      } catch (pyErr) {
        console.error("Python rules validation error:", pyErr);
      }
    }

    const finalEntries = enrichedEntries.map((entry: any, idx: number) => ({
      ...entry,
      validation: validationReports[idx] || undefined,
    }));

    return {
      extractedText,
      documentMetadata: documentMetadata || null,
      entries: finalEntries,
      provenance: lastProvenance,
    };
  }

  async transcribeAudio(payload: {
    data: string;
    mimeType: string;
    languageHint?: string;
  }) {
    const cfg = runtimeConfig.getConfig();
    if (cfg.aiProvider === "mock" && cfg.speechProvider === "gemini-transcribe") {
      return this.providers.mock.transcribeAudio!(payload);
    }
    return transcribeAudioWithProvider(payload, this.providers.gemini, this.providers.mock);
  }
}

export const aiOrchestrator = new AIOrchestrator();
