import { SCF_SYSTEM_INSTRUCTION, safeParseJsonResponse } from "../../accounting/prompts";
import {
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

export class OllamaAIProvider implements AIProviderAdapter {
  readonly id = "ollama" as const;
  readonly label = "Ollama (Local LLM / VLM)";

  getCapabilities(model: string): AICapabilities {
    return resolveModelCapabilities("ollama", model);
  }

  private getBaseUrl(): string {
    const cfg = runtimeConfig.getConfig();
    const url = validateServiceUrl(
      cfg.aiEndpoint || process.env.LOCAL_AI_BASE_URL || "http://localhost:11434",
      "Ollama URL"
    );
    if (!url) {
      throw new Error("LOCAL_AI_BASE_URL (Ollama) n'est pas configuré.");
    }
    return url;
  }

  async checkHealth(model: string): Promise<ProviderHealthStatus> {
    const caps = this.getCapabilities(model);
    try {
      const baseUrl = this.getBaseUrl();
      const res = await fetch(`${baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) {
        return {
          provider: "ollama",
          model,
          available: false,
          reason: `Ollama HTTP ${res.status}`,
          capabilities: caps,
        };
      }
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      const installed = (data.models || []).map((m) => m.name);
      const hasModel =
        installed.length === 0 ||
        installed.some((name) => name === model || name.startsWith(`${model}:`));
      return {
        provider: "ollama",
        model,
        available: true,
        reason: hasModel
          ? undefined
          : `Service joignable mais modèle '${model}' absent (installés: ${installed.join(", ")})`,
        capabilities: caps,
      };
    } catch (err: any) {
      return {
        provider: "ollama",
        model,
        available: false,
        reason: `Service local Ollama indisponible (${sanitizeErrorMessage(err)})`,
        capabilities: caps,
      };
    }
  }

  async analyzeStructured(payload: AIAnalyzePayload): Promise<AIAnalyzeRawOutput> {
    const started = Date.now();
    const cfg = runtimeConfig.getConfig();
    const baseUrl = this.getBaseUrl();
    const model = payload.modelOverride || cfg.aiModel || "qwen3-vl:8b";
    const temperature = payload.parameters?.temperature ?? cfg.aiParameters.temperature ?? 0.1;
    const maxTokens = payload.parameters?.maxTokens ?? cfg.aiParameters.maxTokens ?? 4096;
    const timeoutMs = payload.parameters?.timeoutMs ?? cfg.aiParameters.timeoutMs ?? 90000;

    const userMessage: Record<string, any> = {
      role: "user",
      content: payload.textPrompt,
    };

    if (payload.media) {
      if (!payload.media.mimeType.startsWith("image/")) {
        throw new Error(
          `Ollama ne supporte pas le binaire '${payload.media.mimeType}'. Utilisez une image ou l'extraction structurée préalable.`
        );
      }
      userMessage.images = [payload.media.data];
    }

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          stream: false,
          format: "json",
          options: {
            temperature,
            num_predict: maxTokens,
          },
          messages: [
            { role: "system", content: SCF_SYSTEM_INSTRUCTION },
            userMessage,
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err: any) {
      throw new Error(
        `Impossible de joindre le serveur local Ollama (${baseUrl}) : ${sanitizeErrorMessage(err)}`
      );
    }

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(
        `Erreur Ollama (${response.status}) pour le modèle '${model}': ${sanitizeErrorMessage(
          errBody.slice(0, 300)
        )}`
      );
    }

    const result = (await response.json()) as {
      model?: string;
      message?: { content?: string };
      response?: string;
    };
    const rawText = result?.message?.content || result?.response || "";
    if (!rawText.trim()) {
      throw new Error(`Réponse vide du modèle Ollama '${model}'.`);
    }

    const parsed = safeParseJsonResponse(rawText);
    return {
      parsed,
      provenance: {
        provider: "ollama",
        model,
        modelVersion: result?.model || model,
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - started,
        parameters: { temperature, maxTokens, timeoutMs },
      },
    };
  }
}
