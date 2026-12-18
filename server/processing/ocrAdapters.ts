import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import {
  OcrProviderId,
  runtimeConfig,
  sanitizeErrorMessage,
  validateServiceUrl,
} from "../config/runtimeConfig";
import { OcrEngineAdapter, OcrExtractionInput, OcrExtractionResult } from "./interfaces";

const execFileAsync = promisify(execFile);

class PaddleOcrAdapter implements OcrEngineAdapter {
  readonly id = "paddleocr" as const;

  private getEndpoint(): string {
    const cfg = runtimeConfig.getConfig();
    return validateServiceUrl(cfg.paddleOcrUrl, "PaddleOCR URL");
  }

  async checkHealth() {
    const endpoint = this.getEndpoint();
    if (!endpoint) {
      return { available: false, reason: "PADDLEOCR_URL non configuré" };
    }
    try {
      const urlObj = new URL(endpoint);
      const pingUrl = `${urlObj.origin}/health`;
      const res = await fetch(pingUrl, { signal: AbortSignal.timeout(2500) });
      return {
        available: res.ok,
        endpoint,
        reason: res.ok ? undefined : `PaddleOCR HTTP ${res.status}`,
      };
    } catch (err: any) {
      return {
        available: false,
        endpoint,
        reason: `Service PaddleOCR indisponible (${sanitizeErrorMessage(err)})`,
      };
    }
  }

  async extractText(input: OcrExtractionInput): Promise<OcrExtractionResult> {
    const started = Date.now();
    const endpoint = this.getEndpoint();
    if (!endpoint) {
      throw new Error("PADDLEOCR_URL n'est pas configuré.");
    }

    const apiKey = runtimeConfig.getSecret("paddleocr");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    let response: Response;
    try {
      // Compatible with PaddleHub Serving (/predict/ocr_system) and PaddleOCR microservice JSON payloads
      response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          images: [input.base64Data],
          mimeType: input.mimeType,
          lang: input.languageHint || "fr",
        }),
        signal: AbortSignal.timeout(30000),
      });
    } catch (err: any) {
      throw new Error(
        `Service local PaddleOCR injoignable (${endpoint}) : ${sanitizeErrorMessage(err)}`
      );
    }

    if (!response.ok) {
      const errTxt = await response.text().catch(() => "");
      throw new Error(
        `Erreur PaddleOCR (${response.status}): ${sanitizeErrorMessage(errTxt.slice(0, 200))}`
      );
    }

    const data = (await response.json()) as any;
    let lines: string[] = [];
    if (typeof data?.text === "string") {
      lines = [data.text];
    } else if (Array.isArray(data?.results)) {
      // PaddleHub format: results: [ [ { text, confidence }, ... ] ]
      const firstImg = Array.isArray(data.results[0]) ? data.results[0] : data.results;
      lines = firstImg
        .map((item: any) => (typeof item === "string" ? item : item?.text || ""))
        .filter(Boolean);
    }

    return {
      engine: "paddleocr",
      text: lines.join("\n").trim(),
      confidence: typeof data?.confidence === "number" ? data.confidence : undefined,
      latencyMs: Date.now() - started,
    };
  }
}

class LocalTesseractCliAdapter implements OcrEngineAdapter {
  readonly id = "tesseract" as const;

  async checkHealth() {
    try {
      await execFileAsync("tesseract", ["--version"], { timeout: 2500 });
      return { available: true, endpoint: "local-cli:tesseract" };
    } catch {
      return {
        available: true, // Client-side WASM Tesseract 5 fallback always exists in browser
        endpoint: "browser-wasm:tesseract.js",
        reason: "Binaire serveur 'tesseract' absent (utilisation WASM navigateur ou texte comparatif)",
      };
    }
  }

  async extractText(input: OcrExtractionInput): Promise<OcrExtractionResult> {
    const started = Date.now();
    if (input.comparativeText && input.comparativeText.trim()) {
      return {
        engine: "tesseract",
        text: input.comparativeText.trim(),
        latencyMs: Date.now() - started,
      };
    }

    const tmpFile = path.join(
      os.tmpdir(),
      `comptadz_ocr_${Date.now()}_${crypto.randomBytes(4).toString("hex")}.img`
    );
    try {
      fs.writeFileSync(tmpFile, Buffer.from(input.base64Data, "base64"));
      const lang = input.languageHint || runtimeConfig.getConfig().tesseractLang || "fra+eng";
      const { stdout } = await execFileAsync("tesseract", [tmpFile, "stdout", "-l", lang], {
        timeout: 25000,
      });
      return {
        engine: "tesseract",
        text: (stdout || "").trim(),
        latencyMs: Date.now() - started,
      };
    } catch (err: any) {
      throw new Error(
        `Exécution Tesseract CLI impossible (${sanitizeErrorMessage(
          err
        )}). Fournissez comparativeText depuis le navigateur ou activez PaddleOCR / Vision LLM.`
      );
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

class MockOcrAdapter implements OcrEngineAdapter {
  readonly id = "mock" as const;

  async checkHealth() {
    return { available: true, endpoint: "mock-ocr" };
  }

  async extractText(input: OcrExtractionInput): Promise<OcrExtractionResult> {
    return {
      engine: "mock",
      text:
        input.comparativeText ||
        "FACTURE TEST SARL DZ\n2024-05-15 | Achat fournitures | 10000 DZD",
      confidence: 99,
      latencyMs: 1,
    };
  }
}

class GeminiVisionOcrPlaceholder implements OcrEngineAdapter {
  readonly id = "gemini-vision" as const;

  async checkHealth() {
    const hasKey = Boolean(runtimeConfig.getSecret("gemini"));
    return {
      available: hasKey,
      endpoint: "gemini-vision-multimodal",
      reason: hasKey ? undefined : "GEMINI_API_KEY manquante",
    };
  }

  async extractText(input: OcrExtractionInput): Promise<OcrExtractionResult> {
    if (input.comparativeText?.trim()) {
      return {
        engine: "gemini-vision",
        text: input.comparativeText.trim(),
        latencyMs: 0,
      };
    }
    throw new Error(
      "OCR autonome requis : basculez OCR_PROVIDER vers paddleocr, tesseract ou utilisez un modèle Vision multimodal."
    );
  }
}

const ocrAdapters: Record<OcrProviderId, OcrEngineAdapter> = {
  "gemini-vision": new GeminiVisionOcrPlaceholder(),
  paddleocr: new PaddleOcrAdapter(),
  tesseract: new LocalTesseractCliAdapter(),
  mock: new MockOcrAdapter(),
};

export function getOcrAdapter(providerId?: OcrProviderId): OcrEngineAdapter {
  const id = providerId || runtimeConfig.getConfig().ocrProvider;
  return ocrAdapters[id] || ocrAdapters["gemini-vision"];
}

export async function extractOcrTextWithProvider(
  input: OcrExtractionInput,
  providerOverride?: OcrProviderId
): Promise<OcrExtractionResult> {
  const adapter = getOcrAdapter(providerOverride);
  return adapter.extractText(input);
}
