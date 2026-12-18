import {
  AccountSCF,
  CompanyInfo,
  Contact,
  DocumentIntegrityResult,
  DocumentMetadata,
  DocumentVerificationStatus,
  JournalDefinition,
  JournalEntry,
  SourceType,
  StoredDocument,
} from '../types';
import { apiFetch } from './apiClient';

interface ServerStateSnapshot {
  entries: JournalEntry[];
  documents: StoredDocument[];
  contacts: Contact[] | null;
  accounts: AccountSCF[] | null;
  journals?: JournalDefinition[] | null;
  company: CompanyInfo | null;
}

export async function fileOrBlobToBase64(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(((reader.result as string) || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('Échec de lecture du fichier.'));
    reader.readAsDataURL(file);
  });
}

export async function storeJustifyingDocument(
  file: File | Blob,
  options: {
    fileName: string;
    mimeType: string;
    sourceType: SourceType;
    extractedText?: string;
    parsedMarkdown?: string;
    documentMetadata?: DocumentMetadata | null;
    purpose?: 'accounting' | 'expense_receipt';
  }
): Promise<StoredDocument> {
  const data = await fileOrBlobToBase64(file);
  const response = await apiFetch('/api/documents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: options.fileName,
      mimeType: options.mimeType,
      data,
      sourceType: options.sourceType,
      extractedText: options.extractedText || '',
      parsedMarkdown: options.parsedMarkdown || '',
      documentMetadata: options.documentMetadata || null,
      purpose: options.purpose || 'accounting',
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur archivage document (${response.status})`);
  }

  return response.json();
}

export async function verifyDocumentIntegrity(id: string): Promise<DocumentIntegrityResult> {
  const response = await apiFetch(
    `/api/documents/${encodeURIComponent(id)}/verify-integrity`
  );
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur contrôle intégrité (${response.status})`);
  }
  return response.json();
}

export async function updateDocumentVerification(
  id: string,
  payload: {
    verificationStatus: DocumentVerificationStatus;
    verifiedBy?: string;
    verificationNote: string;
    extractedText?: string;
    parsedMarkdown?: string;
    documentMetadata?: DocumentMetadata;
  }
): Promise<StoredDocument> {
  const { verifiedBy: _ignored, ...safePayload } = payload;
  const response = await apiFetch(`/api/documents/${encodeURIComponent(id)}/verify`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(safePayload),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur mise à jour vérification (${response.status})`);
  }
  return response.json();
}

export async function deleteStoredDocument(id: string): Promise<void> {
  const response = await apiFetch(`/api/documents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error || `Erreur suppression document (${response.status})`);
  }
}

export async function loadServerState(): Promise<ServerStateSnapshot> {
  const response = await apiFetch('/api/state');
  if (!response.ok) {
    throw new Error(`Erreur chargement état serveur (${response.status})`);
  }
  return response.json();
}

export async function syncServerState(payload: {
  entries: JournalEntry[];
  contacts: Contact[];
  accounts: AccountSCF[];
  journals?: JournalDefinition[];
  company: CompanyInfo;
}): Promise<void> {
  const response = await apiFetch('/api/state/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`Erreur sauvegarde état serveur (${response.status})`);
  }
}
