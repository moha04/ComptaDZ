import { AIModelParameters, AIProviderId } from "../config/runtimeConfig";

export interface AICapabilities {
  text: boolean;
  image: boolean;
  pdf: boolean;
  audio: boolean;
  structuredJson: boolean;
  toolCalling: boolean;
}

export interface AIModelProvenance {
  provider: AIProviderId;
  model: string;
  modelVersion?: string;
  timestamp: string;
  latencyMs: number;
  parameters: Partial<AIModelParameters>;
}

export interface AIAnalyzePayload {
  textPrompt: string;
  media?: {
    data: string;
    mimeType: string;
  };
  modelOverride?: string;
  parameters?: Partial<AIModelParameters>;
}

export interface AIAnalyzeRawOutput {
  parsed: {
    extractedText?: string;
    documentMetadata?: Record<string, any> | null;
    entries?: any[];
  };
  provenance: AIModelProvenance;
}

export interface AITranscribePayload {
  data: string;
  mimeType: string;
  languageHint?: string;
  timeoutMs?: number;
}

export interface AITranscribeResult {
  transcript: string;
  provenance: AIModelProvenance;
}

export interface ProviderHealthStatus {
  provider: AIProviderId;
  model: string;
  available: boolean;
  reason?: string;
  capabilities: AICapabilities;
}

export interface AIProviderAdapter {
  readonly id: AIProviderId;
  readonly label: string;
  getCapabilities(model: string): AICapabilities;
  checkHealth(model: string): Promise<ProviderHealthStatus>;
  analyzeStructured(payload: AIAnalyzePayload): Promise<AIAnalyzeRawOutput>;
  transcribeAudio?(payload: AITranscribePayload): Promise<AITranscribeResult>;
}
