import {
  AIModelProvenance,
  AIProvidersResponse,
  EntryStatus,
  EvaluationRunReport,
  JournalEntry,
  LedgerAuditReport,
  LiasseData,
  ParsedDocumentSummary,
  RuleValidationReport,
  SourceType,
} from '../types';
import { apiFetch, apiUrl } from './apiClient';

interface AnalyzeResponse {
  extractedText: string;
  documentMetadata: Record<string, any> | null;
  entries: JournalEntry[];
  provenance?: AIModelProvenance;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = 140000,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await apiFetch(url, { ...init, signal: controller.signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error(
        externalSignal?.aborted
          ? 'Traitement annulé par l’utilisateur.'
          : 'Délai d’attente dépassé lors de la communication avec le serveur OCR.'
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

export async function parseDocumentFile(
  file: File,
  signal?: AbortSignal
): Promise<ParsedDocumentSummary> {
  const base64Data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(((reader.result as string) || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('Échec de lecture du fichier.'));
    reader.readAsDataURL(file);
  });

  const response = await fetchWithTimeout(
    apiUrl('/api/parse-document'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: base64Data,
        fileName: file.name,
        mimeType: file.type,
      }),
    },
    60000,
    signal
  );

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur parsing document (${response.status})`);
  }

  return response.json();
}

export async function analyzeAccountingInput(
  input: string | { data: string; mimeType: string },
  options: {
    isMedia?: boolean;
    sourceType?: SourceType;
    tesseractText?: string;
    structuredMarkdown?: string;
    fiscalYear?: string | number;
    documentId?: string;
    signal?: AbortSignal;
  } = {}
): Promise<AnalyzeResponse> {
  const {
    isMedia = false,
    sourceType = isMedia ? 'ocr' : 'text',
    tesseractText = '',
    structuredMarkdown = '',
    fiscalYear = 2024,
    documentId,
    signal,
  } = options;

  const response = await fetchWithTimeout(
    apiUrl('/api/analyze'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input,
        isMedia,
        tesseractText,
        structuredMarkdown,
        fiscalYear,
        documentId,
      }),
    },
    140000,
    signal
  );

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `Erreur serveur: ${response.status}`);
  }

  const data = await response.json();
  const rawEntries = Array.isArray(data.entries) ? data.entries : [];

  const entries: JournalEntry[] = rawEntries.map((entry: any) => ({
    ...entry,
    id: Math.random().toString(36).slice(2, 11),
    status: EntryStatus.DRAFT,
    sourceType,
    parsedMarkdown: structuredMarkdown || undefined,
    modelProvenance: entry.modelProvenance || data.provenance || undefined,
    lines: (entry.lines || []).map((l: any) => ({
      ...l,
      id: Math.random().toString(36).slice(2, 11),
    })),
  }));

  return {
    extractedText: data.extractedText || '',
    documentMetadata: data.documentMetadata || null,
    entries,
    provenance: data.provenance || undefined,
  };
}

export async function transcribeAudioBlob(
  audioBlob: Blob,
  languageHint: string = 'fr'
): Promise<string> {
  const base64Data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(((reader.result as string) || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error("Échec de lecture de l'audio."));
    reader.readAsDataURL(audioBlob);
  });

  const mimeType = audioBlob.type || 'audio/webm';
  const response = await fetchWithTimeout(
    apiUrl('/api/transcribe'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: base64Data,
        mimeType,
        languageHint,
      }),
    },
    45000
  );

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(errorFromPayload(err, `Erreur transcription audio (${response.status})`));
  }

  const data = await response.json();
  return data.transcript || '';
}

function errorFromPayload(err: any, fallback: string): string {
  return err?.error || fallback;
}

export async function verifyEntriesWithPython(
  entries: JournalEntry[],
  fiscalYear: string | number = 2024
): Promise<RuleValidationReport[]> {
  const response = await apiFetch('/api/verify-rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'validate_entries',
      entries,
      fiscalYear,
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur moteur Python (${response.status})`);
  }

  const data = await response.json();
  return data.reports || [];
}

export async function computeLiasseWithPython(
  entries: JournalEntry[],
  fiscalYear: string | number = 2024
): Promise<LiasseData> {
  const response = await apiFetch('/api/verify-rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'compute_liasse',
      entries,
      fiscalYear,
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur calcul liasse (${response.status})`);
  }

  return response.json();
}

export async function auditLedgerWithPython(
  entries: JournalEntry[],
  fiscalYear: string | number = 2024
): Promise<LedgerAuditReport> {
  const response = await apiFetch('/api/verify-rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'audit_ledger',
      entries,
      fiscalYear,
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur audit Python (${response.status})`);
  }

  return response.json();
}

export async function fetchAiConfig(): Promise<AIProvidersResponse> {
  const response = await apiFetch('/api/config/ai');
  if (!response.ok) {
    throw new Error(`Erreur chargement configuration IA (${response.status})`);
  }
  return response.json();
}

export async function updateAiConfig(patch: Record<string, any>): Promise<AIProvidersResponse> {
  const response = await apiFetch('/api/config/ai', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur sauvegarde configuration IA (${response.status})`);
  }
  return response.json();
}

export function getTrainingDatasetExportUrl(
  split: 'all' | 'train' | 'validation' | 'test' = 'all',
  version: string = 'v1.0.0',
  format: 'jsonl' | 'json' = 'jsonl'
): string {
  return apiUrl(
    `/api/training/datasets/export?format=${encodeURIComponent(format)}&split=${encodeURIComponent(
      split
    )}&version=${encodeURIComponent(version)}`
  );
}

export async function triggerModelEvaluation(options: {
  split?: 'all' | 'train' | 'validation' | 'test';
  datasetVersion?: string;
  fiscalYear?: string | number;
  maxSamples?: number;
}): Promise<EvaluationRunReport> {
  const response = await apiFetch('/api/training/evaluate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur évaluation modèle (${response.status})`);
  }
  return response.json();
}

export async function fetchEvaluationRuns(): Promise<EvaluationRunReport[]> {
  const response = await apiFetch('/api/training/evaluations');
  if (!response.ok) return [];
  const data = await response.json();
  return Array.isArray(data.evaluations) ? data.evaluations : [];
}
