import fs from "fs";
import path from "path";

export type AIProviderId =
  | "gemini"
  | "ollama"
  | "openai-compatible"
  | "mock"
  | "custom";

export type OcrProviderId = "gemini-vision" | "paddleocr" | "tesseract" | "mock";
export type SpeechProviderId = "gemini-transcribe" | "whisper" | "mock";
export type DbProviderId = "json" | "postgres";
export type StorageProviderId = "local" | "s3-compatible";

export interface AIModelParameters {
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  thinkingLevel?: "LOW" | "MEDIUM" | "HIGH" | "OFF";
}

interface RuntimeConfig {
  port: number;
  nodeEnv: string;
  aiProvider: AIProviderId;
  aiModel: string;
  aiFallbackModel: string;
  aiEndpoint: string;
  aiParameters: AIModelParameters;
  ocrProvider: OcrProviderId;
  paddleOcrUrl: string;
  tesseractLang: string;
  speechProvider: SpeechProviderId;
  whisperUrl: string;
  whisperModel: string;
  dbProvider: DbProviderId;
  storageProvider: StorageProviderId;
  storageDir: string;
  s3Endpoint: string;
  s3Bucket: string;
  s3Region: string;
  pythonBin: string;
  corsAllowedOrigins: string[];
}

export interface PublicConfigSnapshot {
  aiProvider: AIProviderId;
  aiModel: string;
  aiFallbackModel: string;
  aiEndpoint: string;
  aiParameters: AIModelParameters;
  ocrProvider: OcrProviderId;
  paddleOcrUrl: string;
  tesseractLang: string;
  speechProvider: SpeechProviderId;
  whisperUrl: string;
  whisperModel: string;
  dbProvider: DbProviderId;
  storageProvider: StorageProviderId;
  hasGeminiApiKey: boolean;
  hasOpenAiCompatApiKey: boolean;
  hasCustomAiApiKey: boolean;
  hasDatabaseUrl: boolean;
  hasS3Credentials: boolean;
  hasAdminPasscodeConfigured: boolean;
}

const ENV_EXAMPLE_PLACEHOLDERS = new Set([
  "change_me_admin_passcode",
  "change_me_accountant_passcode",
  "change_me_long_random_session_secret",
  "change_this_password",
  "your_gemini_api_key_here",
]);

export function isPlaceholderSecret(value?: string | null): boolean {
  const trimmed = String(value || "").trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (ENV_EXAMPLE_PLACEHOLDERS.has(lower)) return true;
  if (/^change[_-]?(me|this)/i.test(lower)) return true;
  if (/^your_.*_here$/i.test(lower)) return true;
  if (/^(placeholder|replace[_-]?me|example[_-]?(secret|password|key))/i.test(lower)) {
    return true;
  }
  return false;
}

function loadEnvFiles(): void {
  for (const envFile of [".env", ".env.local"]) {
    const fullPath = path.join(process.cwd(), envFile);
    if (!fs.existsSync(fullPath)) continue;
    try {
      const content = fs.readFileSync(fullPath, "utf-8");
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx <= 0) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (
          key &&
          val &&
          !isPlaceholderSecret(val) &&
          (!process.env[key] || !process.env[key]?.trim())
        ) {
          process.env[key] = val;
        }
      }
    } catch {
      // Ignore env read errors
    }
  }
}

loadEnvFiles();

/**
 * Masks any credentials or API keys from error messages or URLs before logging/returning.
 */
export function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "Unknown error");
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [REDACTED]")
    .replace(/(api[_-]?key|token|secret|password)=([^&\s]+)/gi, "$1=[REDACTED]")
    .replace(/postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/gi, "postgresql://[REDACTED]@")
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, "[REDACTED_KEY]")
    .replace(/sk-[0-9A-Za-z\-_]{16,}/g, "[REDACTED_KEY]");
}

/**
 * Validates service URLs configured by env/admin so only http/https schemes are allowed.
 */
export function validateServiceUrl(url: string, label: string): string {
  const trimmed = (url || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label} invalide : URL mal formée.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${label} invalide : seul http:// ou https:// est autorisé.`);
  }
  return trimmed;
}

function normalizeProviderId(raw?: string): AIProviderId {
  const v = (raw || "gemini").trim().toLowerCase();
  if (v === "ollama" || v === "openai-compatible" || v === "mock" || v === "custom") {
    return v;
  }
  return "gemini";
}

function normalizeOcrProvider(raw?: string): OcrProviderId {
  const v = (raw || "gemini-vision").trim().toLowerCase();
  if (v === "paddleocr" || v === "tesseract" || v === "mock") return v;
  return "gemini-vision";
}

function normalizeSpeechProvider(raw?: string): SpeechProviderId {
  const v = (raw || "gemini-transcribe").trim().toLowerCase();
  if (v === "whisper" || v === "faster-whisper") return "whisper";
  if (v === "mock") return "mock";
  return "gemini-transcribe";
}

function normalizeDbProvider(raw?: string): DbProviderId {
  return (raw || "").trim().toLowerCase() === "postgres" ? "postgres" : "json";
}

function normalizeStorageProvider(raw?: string): StorageProviderId {
  return (raw || "").trim().toLowerCase() === "s3-compatible" ? "s3-compatible" : "local";
}

function resolveDefaultEndpoint(provider: AIProviderId): string {
  if (provider === "ollama") {
    return (process.env.LOCAL_AI_BASE_URL || "http://localhost:11434").replace(/\/+$/, "");
  }
  if (provider === "openai-compatible") {
    return (process.env.OPENAI_COMPAT_BASE_URL || "http://localhost:8000/v1").replace(/\/+$/, "");
  }
  if (provider === "custom") {
    return (process.env.CUSTOM_AI_BASE_URL || "").replace(/\/+$/, "");
  }
  return "";
}

function resolveDefaultModel(provider: AIProviderId): string {
  if (process.env.AI_MODEL?.trim()) return process.env.AI_MODEL.trim();
  if (provider === "ollama") return process.env.LOCAL_AI_MODEL?.trim() || "qwen3-vl:8b";
  if (provider === "openai-compatible") {
    return process.env.OPENAI_COMPAT_MODEL?.trim() || "Qwen/Qwen2.5-VL-7B-Instruct";
  }
  if (provider === "custom") return process.env.CUSTOM_AI_MODEL?.trim() || "comptadz-scf-v1";
  if (provider === "mock") return "mock-scf-v1";
  return "gemini-4-hydrogen";
}

class RuntimeConfigManager {
  private config: RuntimeConfig;
  private runtimeSecrets: {
    geminiApiKey?: string;
    openAiCompatApiKey?: string;
    customAiApiKey?: string;
  } = {};

  constructor() {
    const provider = normalizeProviderId(process.env.AI_PROVIDER);
    const defaultPython = process.platform === "win32" ? "python" : "python3";

    this.config = {
      port: Number(process.env.PORT) || 3000,
      nodeEnv: process.env.NODE_ENV || "development",
      aiProvider: provider,
      aiModel: resolveDefaultModel(provider),
      aiFallbackModel:
        process.env.AI_FALLBACK_MODEL?.trim() ||
        (provider === "gemini" ? "gemini-3.1-flash-lite" : ""),
      aiEndpoint: resolveDefaultEndpoint(provider),
      aiParameters: {
        temperature: Number.isFinite(Number(process.env.AI_TEMPERATURE))
          ? Number(process.env.AI_TEMPERATURE)
          : 0.1,
        maxTokens: Number.isFinite(Number(process.env.AI_MAX_TOKENS))
          ? Number(process.env.AI_MAX_TOKENS)
          : 4096,
        timeoutMs: Number.isFinite(Number(process.env.AI_TIMEOUT_MS))
          ? Number(process.env.AI_TIMEOUT_MS)
          : 65000,
        thinkingLevel: (process.env.AI_THINKING_LEVEL?.toUpperCase() as any) || "LOW",
      },
      ocrProvider: normalizeOcrProvider(process.env.OCR_PROVIDER),
      paddleOcrUrl: (process.env.PADDLEOCR_URL || "http://localhost:8866/predict/ocr_system").replace(
        /\/+$/,
        ""
      ),
      tesseractLang: process.env.TESSERACT_LANG || "fra+eng",
      speechProvider: normalizeSpeechProvider(process.env.SPEECH_PROVIDER),
      whisperUrl: (process.env.WHISPER_URL || "http://localhost:8001/v1/audio/transcriptions").replace(
        /\/+$/,
        ""
      ),
      whisperModel: process.env.WHISPER_MODEL || "whisper-1",
      dbProvider: normalizeDbProvider(process.env.DB_PROVIDER),
      storageProvider: normalizeStorageProvider(process.env.STORAGE_PROVIDER),
      storageDir: path.resolve(process.cwd(), process.env.STORAGE_DIR || "storage"),
      s3Endpoint: (process.env.S3_ENDPOINT || "").replace(/\/+$/, ""),
      s3Bucket: process.env.S3_BUCKET || "comptadz-documents",
      s3Region: process.env.S3_REGION || "us-east-1",
      pythonBin: process.env.PYTHON_BIN?.trim() || defaultPython,
      corsAllowedOrigins: (process.env.CORS_ALLOWED_ORIGINS || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    };
  }

  getConfig(): RuntimeConfig {
    return {
      ...this.config,
      aiParameters: { ...this.config.aiParameters },
    };
  }

  getSecret(kind: "gemini" | "openai-compatible" | "custom" | "database" | "whisper" | "paddleocr"): string {
    if (kind === "gemini") {
      return this.runtimeSecrets.geminiApiKey || process.env.GEMINI_API_KEY || process.env.API_KEY || "";
    }
    if (kind === "openai-compatible") {
      return (
        this.runtimeSecrets.openAiCompatApiKey ||
        process.env.OPENAI_COMPAT_API_KEY ||
        process.env.LOCAL_AI_API_KEY ||
        ""
      );
    }
    if (kind === "custom") {
      return this.runtimeSecrets.customAiApiKey || process.env.CUSTOM_AI_API_KEY || "";
    }
    if (kind === "database") {
      return process.env.DATABASE_URL || "";
    }
    if (kind === "whisper") {
      return process.env.WHISPER_API_KEY || "";
    }
    return process.env.PADDLEOCR_API_KEY || "";
  }

  private resolveEnvPasscode(envValue?: string): string {
    const trimmed = (envValue || "").trim();
    if (!trimmed || isPlaceholderSecret(trimmed)) return "";
    return trimmed;
  }

  getAdminAuthCredentials(): { username: string; passcode: string } {
    return {
      username: (process.env.ADMIN_USERNAME || "admin").trim() || "admin",
      passcode: this.resolveEnvPasscode(process.env.ADMIN_PASSCODE),
    };
  }

  getAccountantAuthCredentials(): { username: string; passcode: string } {
    return {
      username: (process.env.ACCOUNTANT_USERNAME || "comptable").trim() || "comptable",
      passcode: this.resolveEnvPasscode(process.env.ACCOUNTANT_PASSCODE),
    };
  }

  getAdditionalRoleCredentials(): Array<{
    id: string;
    role: "reviewer" | "bookkeeper" | "client" | "auditor" | "employee";
    username: string;
    passcode: string;
  }> {
    return [
      {
        id: "3",
        role: "reviewer",
        username: (process.env.REVIEWER_USERNAME || "reviseur").trim() || "reviseur",
        passcode: this.resolveEnvPasscode(process.env.REVIEWER_PASSCODE),
      },
      {
        id: "4",
        role: "bookkeeper",
        username: (process.env.BOOKKEEPER_USERNAME || "operateur").trim() || "operateur",
        passcode: this.resolveEnvPasscode(process.env.BOOKKEEPER_PASSCODE),
      },
      {
        id: "5",
        role: "client",
        username: (process.env.CLIENT_USERNAME || "client").trim() || "client",
        passcode: this.resolveEnvPasscode(process.env.CLIENT_PASSCODE),
      },
      {
        id: "6",
        role: "auditor",
        username: (process.env.AUDITOR_USERNAME || "auditeur").trim() || "auditeur",
        passcode: this.resolveEnvPasscode(process.env.AUDITOR_PASSCODE),
      },
      {
        id: "7",
        role: "employee",
        username: (process.env.EMPLOYEE_USERNAME || "salarie").trim() || "salarie",
        passcode: this.resolveEnvPasscode(process.env.EMPLOYEE_PASSCODE),
      },
    ];
  }

  getAuthSecret(): string {
    const raw = (process.env.AUTH_SECRET || "").trim();
    if (!raw || isPlaceholderSecret(raw)) {
      throw new Error(
        "AUTH_SECRET est requis dans l'environnement et ne doit pas utiliser une valeur par défaut ou d'exemple."
      );
    }
    return raw;
  }

  getUserDossierAssignments(): Record<string, string[]> {
    const map: Record<string, string[]> = {};
    const rawJson = (process.env.DOSSIER_ACCESS_MAP || "").trim();
    if (rawJson) {
      try {
        const parsed = JSON.parse(rawJson);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed)) {
            if (Array.isArray(v)) {
              map[k.trim().toLowerCase()] = v
                .map((x) => String(x || "").trim())
                .filter(Boolean);
            }
          }
        }
      } catch {
        // Ignore invalid DOSSIER_ACCESS_MAP JSON
      }
    }
    return map;
  }

  applyPersistedOverrides(persisted: Partial<PublicConfigSnapshot> | null | undefined): void {
    if (!persisted || typeof persisted !== "object") return;
    if (persisted.aiProvider) {
      this.config.aiProvider = normalizeProviderId(persisted.aiProvider);
    }
    if (typeof persisted.aiModel === "string" && persisted.aiModel.trim()) {
      this.config.aiModel = persisted.aiModel.trim();
    }
    if (typeof persisted.aiFallbackModel === "string") {
      this.config.aiFallbackModel = persisted.aiFallbackModel.trim();
    }
    if (typeof persisted.aiEndpoint === "string" && persisted.aiEndpoint.trim()) {
      this.config.aiEndpoint = persisted.aiEndpoint.trim().replace(/\/+$/, "");
    }
    if (persisted.aiParameters) {
      this.config.aiParameters = {
        ...this.config.aiParameters,
        ...persisted.aiParameters,
      };
    }
    if (persisted.ocrProvider) {
      this.config.ocrProvider = normalizeOcrProvider(persisted.ocrProvider);
    }
    if (typeof persisted.paddleOcrUrl === "string" && persisted.paddleOcrUrl.trim()) {
      this.config.paddleOcrUrl = persisted.paddleOcrUrl.trim().replace(/\/+$/, "");
    }
    if (typeof persisted.tesseractLang === "string" && persisted.tesseractLang.trim()) {
      this.config.tesseractLang = persisted.tesseractLang.trim();
    }
    if (persisted.speechProvider) {
      this.config.speechProvider = normalizeSpeechProvider(persisted.speechProvider);
    }
    if (typeof persisted.whisperUrl === "string" && persisted.whisperUrl.trim()) {
      this.config.whisperUrl = persisted.whisperUrl.trim().replace(/\/+$/, "");
    }
    if (typeof persisted.whisperModel === "string" && persisted.whisperModel.trim()) {
      this.config.whisperModel = persisted.whisperModel.trim();
    }
  }

  updateConfig(patch: {
    aiProvider?: AIProviderId;
    aiModel?: string;
    aiFallbackModel?: string;
    aiEndpoint?: string;
    apiKey?: string;
    aiParameters?: Partial<AIModelParameters>;
    ocrProvider?: OcrProviderId;
    paddleOcrUrl?: string;
    tesseractLang?: string;
    speechProvider?: SpeechProviderId;
    whisperUrl?: string;
    whisperModel?: string;
  }): PublicConfigSnapshot {
    const nextProvider = patch.aiProvider
      ? normalizeProviderId(patch.aiProvider)
      : this.config.aiProvider;

    const providerChanged = nextProvider !== this.config.aiProvider;
    this.config.aiProvider = nextProvider;

    if (typeof patch.aiModel === "string" && patch.aiModel.trim()) {
      this.config.aiModel = patch.aiModel.trim();
    } else if (providerChanged) {
      if (nextProvider === "gemini") this.config.aiModel = "gemini-4-hydrogen";
      else if (nextProvider === "ollama") this.config.aiModel = process.env.LOCAL_AI_MODEL || "qwen3-vl:8b";
      else if (nextProvider === "openai-compatible") {
        this.config.aiModel = process.env.OPENAI_COMPAT_MODEL || "Qwen/Qwen2.5-VL-7B-Instruct";
      } else if (nextProvider === "mock") this.config.aiModel = "mock-scf-v1";
      else this.config.aiModel = process.env.CUSTOM_AI_MODEL || "comptadz-scf-v1";
    }

    if (typeof patch.aiFallbackModel === "string") {
      this.config.aiFallbackModel = patch.aiFallbackModel.trim();
    } else if (providerChanged) {
      this.config.aiFallbackModel = nextProvider === "gemini" ? "gemini-3.1-flash-lite" : "";
    }

    if (typeof patch.aiEndpoint === "string") {
      this.config.aiEndpoint = patch.aiEndpoint.trim()
        ? validateServiceUrl(patch.aiEndpoint, "AI Endpoint")
        : "";
    } else if (providerChanged) {
      this.config.aiEndpoint = resolveDefaultEndpoint(nextProvider);
    }

    if (typeof patch.apiKey === "string" && patch.apiKey.trim()) {
      const cleanKey = patch.apiKey.trim();
      if (nextProvider === "gemini") this.runtimeSecrets.geminiApiKey = cleanKey;
      else if (nextProvider === "openai-compatible") this.runtimeSecrets.openAiCompatApiKey = cleanKey;
      else if (nextProvider === "custom") this.runtimeSecrets.customAiApiKey = cleanKey;
    }

    if (patch.aiParameters) {
      const p = patch.aiParameters;
      this.config.aiParameters = {
        temperature:
          typeof p.temperature === "number" && Number.isFinite(p.temperature)
            ? Math.min(2, Math.max(0, p.temperature))
            : this.config.aiParameters.temperature,
        maxTokens:
          typeof p.maxTokens === "number" && Number.isFinite(p.maxTokens)
            ? Math.min(32768, Math.max(256, Math.round(p.maxTokens)))
            : this.config.aiParameters.maxTokens,
        timeoutMs:
          typeof p.timeoutMs === "number" && Number.isFinite(p.timeoutMs)
            ? Math.min(300000, Math.max(5000, Math.round(p.timeoutMs)))
            : this.config.aiParameters.timeoutMs,
        thinkingLevel: p.thinkingLevel || this.config.aiParameters.thinkingLevel,
      };
    }

    if (patch.ocrProvider) {
      this.config.ocrProvider = normalizeOcrProvider(patch.ocrProvider);
    }
    if (typeof patch.paddleOcrUrl === "string" && patch.paddleOcrUrl.trim()) {
      this.config.paddleOcrUrl = validateServiceUrl(patch.paddleOcrUrl, "PaddleOCR URL");
    }
    if (typeof patch.tesseractLang === "string" && patch.tesseractLang.trim()) {
      this.config.tesseractLang = patch.tesseractLang.trim();
    }
    if (patch.speechProvider) {
      this.config.speechProvider = normalizeSpeechProvider(patch.speechProvider);
    }
    if (typeof patch.whisperUrl === "string" && patch.whisperUrl.trim()) {
      this.config.whisperUrl = validateServiceUrl(patch.whisperUrl, "Whisper URL");
    }
    if (typeof patch.whisperModel === "string" && patch.whisperModel.trim()) {
      this.config.whisperModel = patch.whisperModel.trim();
    }

    return this.getPublicSnapshot();
  }

  getPublicSnapshot(): PublicConfigSnapshot {
    return {
      aiProvider: this.config.aiProvider,
      aiModel: this.config.aiModel,
      aiFallbackModel: this.config.aiFallbackModel,
      aiEndpoint: this.config.aiEndpoint,
      aiParameters: { ...this.config.aiParameters },
      ocrProvider: this.config.ocrProvider,
      paddleOcrUrl: this.config.paddleOcrUrl,
      tesseractLang: this.config.tesseractLang,
      speechProvider: this.config.speechProvider,
      whisperUrl: this.config.whisperUrl,
      whisperModel: this.config.whisperModel,
      dbProvider: this.config.dbProvider,
      storageProvider: this.config.storageProvider,
      hasGeminiApiKey: Boolean(this.getSecret("gemini")),
      hasOpenAiCompatApiKey: Boolean(this.getSecret("openai-compatible")),
      hasCustomAiApiKey: Boolean(this.getSecret("custom")),
      hasDatabaseUrl: Boolean(this.getSecret("database")),
      hasS3Credentials: Boolean(process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY),
      hasAdminPasscodeConfigured: Boolean(this.getAdminAuthCredentials().passcode),
    };
  }
}

export const runtimeConfig = new RuntimeConfigManager();
