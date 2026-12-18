import {
  SpeechProviderId,
  runtimeConfig,
  sanitizeErrorMessage,
  validateServiceUrl,
} from "../config/runtimeConfig";
import { AIProviderAdapter } from "../ai/types";
import { SpeechToTextAdapter, SpeechTranscriptionInput, SpeechTranscriptionOutput } from "./interfaces";

class WhisperHttpAdapter implements SpeechToTextAdapter {
  readonly id = "whisper" as const;

  private getEndpoint(): string {
    const cfg = runtimeConfig.getConfig();
    return validateServiceUrl(cfg.whisperUrl, "Whisper URL");
  }

  async checkHealth() {
    const endpoint = this.getEndpoint();
    if (!endpoint) {
      return { available: false, reason: "WHISPER_URL non configuré" };
    }
    try {
      const urlObj = new URL(endpoint);
      const res = await fetch(`${urlObj.origin}/health`, {
        signal: AbortSignal.timeout(2500),
      });
      return {
        available: res.ok,
        endpoint,
        reason: res.ok ? undefined : `Whisper HTTP ${res.status}`,
      };
    } catch (err: any) {
      return {
        available: false,
        endpoint,
        reason: `Service local Whisper indisponible (${sanitizeErrorMessage(err)})`,
      };
    }
  }

  async transcribe(input: SpeechTranscriptionInput): Promise<SpeechTranscriptionOutput> {
    const started = Date.now();
    const cfg = runtimeConfig.getConfig();
    const endpoint = this.getEndpoint();
    if (!endpoint) {
      throw new Error("WHISPER_URL n'est pas configuré.");
    }

    const buffer = Buffer.from(input.data, "base64");
    const ext = input.mimeType.includes("wav")
      ? "wav"
      : input.mimeType.includes("mp3") || input.mimeType.includes("mpeg")
      ? "mp3"
      : input.mimeType.includes("mp4") || input.mimeType.includes("m4a")
      ? "m4a"
      : "webm";

    const form = new FormData();
    const blob = new Blob([buffer], { type: input.mimeType || "audio/webm" });
    form.append("file", blob, `audio.${ext}`);
    form.append("model", cfg.whisperModel || "whisper-1");
    if (input.languageHint) {
      form.append("language", input.languageHint.slice(0, 2));
    }

    const apiKey = runtimeConfig.getSecret("whisper");
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: form,
        signal: AbortSignal.timeout(input.timeoutMs || 45000),
      });
    } catch (err: any) {
      throw new Error(
        `Impossible de joindre le service local Whisper / faster-whisper (${endpoint}) : ${sanitizeErrorMessage(
          err
        )}`
      );
    }

    if (!response.ok) {
      const errTxt = await response.text().catch(() => "");
      throw new Error(
        `Erreur service Whisper (${response.status}): ${sanitizeErrorMessage(errTxt.slice(0, 200))}`
      );
    }

    const contentType = response.headers.get("content-type") || "";
    const transcript = contentType.includes("application/json")
      ? String(((await response.json()) as any)?.text || "").trim()
      : (await response.text()).trim();

    return {
      transcript,
      provenance: {
        provider: "custom",
        model: cfg.whisperModel || "whisper-1",
        modelVersion: "whisper-local",
        timestamp: new Date().toISOString(),
        latencyMs: Date.now() - started,
        parameters: {},
      },
    };
  }
}

const whisperAdapter = new WhisperHttpAdapter();

export async function checkSpeechServiceHealth(): Promise<{
  provider: SpeechProviderId;
  available: boolean;
  endpoint?: string;
  reason?: string;
}> {
  const cfg = runtimeConfig.getConfig();
  if (cfg.speechProvider === "whisper") {
    const h = await whisperAdapter.checkHealth();
    return { provider: "whisper", ...h };
  }
  if (cfg.speechProvider === "mock") {
    return { provider: "mock", available: true, endpoint: "mock-stt" };
  }
  const hasGeminiKey = Boolean(runtimeConfig.getSecret("gemini"));
  return {
    provider: "gemini-transcribe",
    available: hasGeminiKey,
    endpoint: "gemini-3.5-transcribe",
    reason: hasGeminiKey ? undefined : "GEMINI_API_KEY non configurée",
  };
}

export async function transcribeAudioWithProvider(
  input: SpeechTranscriptionInput,
  geminiProvider: AIProviderAdapter,
  mockProvider: AIProviderAdapter
): Promise<SpeechTranscriptionOutput> {
  const cfg = runtimeConfig.getConfig();
  if (cfg.speechProvider === "mock") {
    return mockProvider.transcribeAudio!(input);
  }
  if (cfg.speechProvider === "whisper") {
    return whisperAdapter.transcribe(input);
  }
  return geminiProvider.transcribeAudio!(input);
}
