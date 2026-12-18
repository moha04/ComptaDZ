import { OcrProviderId, SpeechProviderId } from "../config/runtimeConfig";
import { AIModelProvenance } from "../ai/types";

export interface ParsedDocumentOutput {
  fileName: string;
  format: "pdf" | "excel" | "word" | "image";
  markdown: string;
  pages: number;
  tablesDetected: number;
  charCount: number;
  needsVisionOCR: boolean;
}

export interface OcrExtractionInput {
  base64Data: string;
  mimeType: string;
  languageHint?: string;
  comparativeText?: string;
}

export interface OcrExtractionResult {
  engine: OcrProviderId;
  text: string;
  confidence?: number;
  latencyMs: number;
}

export interface OcrEngineAdapter {
  readonly id: OcrProviderId;
  checkHealth(): Promise<{ available: boolean; endpoint?: string; reason?: string }>;
  extractText(input: OcrExtractionInput): Promise<OcrExtractionResult>;
}

export interface SpeechTranscriptionInput {
  data: string;
  mimeType: string;
  languageHint?: string;
  timeoutMs?: number;
}

export interface SpeechTranscriptionOutput {
  transcript: string;
  provenance: AIModelProvenance;
}

export interface SpeechToTextAdapter {
  readonly id: SpeechProviderId;
  checkHealth(): Promise<{ available: boolean; endpoint?: string; reason?: string }>;
  transcribe(input: SpeechTranscriptionInput): Promise<SpeechTranscriptionOutput>;
}
