import { SCF_SYSTEM_INSTRUCTION, safeParseJsonResponse } from "../../accounting/prompts";
import {
  AIProviderId,
  runtimeConfig,
  sanitizeErrorMessage,
  validateServiceUrl,
} from "../../config/runtimeConfig";
import { resolveModelCapabilities } from "../capabilities";
import {
  AIAnalyzePayload,
  AIAnalyzeRawOutput,
  AICapabilities,
  AIProviderAdapter,
  ProviderHealthStatus,
} from "../types";

export class OpenAICompatibleAIProvider implements AIProviderAdapter {
  readonly id: AIProviderId;
  readonly label: string;

  constructor(providerId: "openai-compatible" | "custom" = "openai-compatible") {
    this.id = providerId;
    this.label =
      providerId === "custom"
        ? "Custom Inference Server (HTTP JSON)"
        : "OpenAI-Compatible Server (vLLM / LM Studio / Fine-Tuned)";
  }

  getCapabilities(model: string): AICapabilities {
    return resolveModelCapabilities(this.id, model);
  }

  private getBaseUrl(): string {
    const cfg = runtimeConfig.getConfig();
    const fallback =
      this.id === "custom"
        ? process.env.CUSTOM_AI_BASE_URL || ""
        : process.env.OPENAI_COMPAT_BASE_URL || "http://localhost:8000/v1";
    const url = validateServiceUrl(cfg.aiEndpoint || fallback, `${this.label} URL`);
    if (!url) {
      throw new Error(`L'endpoint du fournisseur '${this.id}' n'est pas configuré.`);
    }
    return url;
  }

  async checkHealth(model: string): Promise<ProviderHealthStatus> {
    const caps = this.getCapabilities(model);
    try {
      const baseUrl = this.getBaseUrl();
      const apiKey = runtimeConfig.getSecret(
        this.id === "custom" ? "custom" : "openai-compatible"
      );
      const headers: Record<string, string> = {};
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const modelsUrl = baseUrl.endsWith("/v1") ? `${baseUrl}/models` : `${baseUrl}/v1/models`;
      const res = await fetch(modelsUrl, {
        headers,
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) {
        return {
          provider: this.id,
          model,
          available: false,
          reason: `Endpoint HTTP ${res.status}`,
          capabilities: caps,
        };
      }
      return {
        provider: this.id,
        model,
        available: true,
        capabilities: caps,
      };
    } catch (err: any) {
      return {
        provider: this.id,
        model,
        available: false,
        reason: `Serveur d'inférence indisponible (${sanitizeErrorMessage(err)})`,
        capabilities: caps,
      };
    }
  }

  async analyzeStructured(payload: AIAnalyzePayload): Promise<AIAnalyzeRawOutput> {
    const started = Date.now();
    const cfg = runtimeConfig.getConfig();
    const baseUrl = this.getBaseUrl();
    const model = payload.modelOverride || cfg.aiModel || "default";
    const apiKey = runtimeConfig.getSecret(
      this.id === "custom" ? "custom" : "openai-compatible"
    );
    const temperature = payload.parameters?.temperature ?? cfg.aiParameters.temperature ?? 0.1;
    const maxTokens = payload.parameters?.maxTokens ?? cfg.aiParameters.maxTokens ?? 4096;
    const timeoutMs = payload.parameters?.timeoutMs ?? cfg.aiParameters.timeoutMs ?? 90000;

    const chatUrl = baseUrl.endsWith("/chat/completions")
      ? baseUrl
      : `${baseUrl}/chat/completions`;

    const userContent: any = payload.media
      ? [
          {
            type: "image_url",
            image_url: {
              url: `data:${payload.media.mimeType};base64,${payload.media.data}`,
            },
          },
          { type: "text", text: payload.textPrompt },
        ]
      : payload.textPrompt;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    let response: Response;
    try {
      response = await fetch(chatUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxTokens,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SCF_SYSTEM_INSTRUCTION },
            { role: "user", content: userContent },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err: any) {
      throw new Error(
        `Impossible de joindre le serveur d'inférence (${baseUrl}) : ${sanitizeErrorMessage(err)}`
      );
    }

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(
        `Erreur serveur d'inférence (${response.status}): ${sanitizeErrorMessage(
          errBody.slice(0, 300)
        )}`
      );
    }

    const result = (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawText = result?.choices?.[0]?.message?.content || "";
    if (!rawText.trim()) {
      throw new Error(`Réponse vide du serveur OpenAI-compatible pour '${model}'.`);
    }

    const parsed = safeParseJsonResponse(rawText);
    return {
      parsed,
      provenance: {
        provider: this.id,
        model,
        modelVersion: result?.model || model,
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - started,
        parameters: { temperature, maxTokens, timeoutMs },
      },
    };
  }
}
