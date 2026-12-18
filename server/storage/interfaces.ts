import { DbProviderId, PublicConfigSnapshot, StorageProviderId } from "../config/runtimeConfig";
import { AIModelProvenance } from "../ai/types";

export interface ModelPredictionRecord {
  id: string;
  documentId?: string;
  inputExcerpt: string;
  extractedText?: string;
  documentMetadata?: Record<string, any> | null;
  predictedEntries: any[];
  provenance: AIModelProvenance;
  createdAt: string;
}

export interface EvaluationRunRecord {
  id: string;
  datasetVersion: string;
  split: string;
  provider: string;
  model: string;
  sampleCount: number;
  metrics: {
    accountCodeExactMatchRate: number;
    accountPrefixMatchRate: number;
    debitCreditBalanceAccuracy: number;
    amountExactMatchRate: number;
    pythonDgiComplianceRate: number;
  };
  samples: Array<{
    entryId: string;
    documentId?: string;
    expectedAccounts: string[];
    predictedAccounts: string[];
    accountExactMatch: boolean;
    balanced: boolean;
    amountMatch: boolean;
    dgiCompliant: boolean;
  }>;
  createdAt: string;
}

export interface LedgerStoreData {
  entries: any[];
  documents: any[];
  contacts: any[] | null;
  accounts: any[] | null;
  journals?: any[] | null;
  company: any | null;
  taxWorkspace?: any | null;
  cabinetWorkspace?: any | null;
  opsWorkspace?: any | null;
  taxWorkspacesByDossier?: Record<string, any> | null;
  opsWorkspacesByDossier?: Record<string, any> | null;
  aiConfig?: Partial<PublicConfigSnapshot> | null;
  predictions?: ModelPredictionRecord[];
  evaluations?: EvaluationRunRecord[];
}

export interface AccountingRepository {
  readonly provider: DbProviderId;
  init(): Promise<void>;
  readAll(): Promise<LedgerStoreData>;
  syncState(patch: {
    entries?: any[];
    contacts?: any[] | null;
    accounts?: any[] | null;
    journals?: any[] | null;
    company?: any | null;
    taxWorkspace?: any | null;
    cabinetWorkspace?: any | null;
    opsWorkspace?: any | null;
    taxWorkspacesByDossier?: Record<string, any> | null;
    opsWorkspacesByDossier?: Record<string, any> | null;
  }): Promise<{ entriesCount: number; documentsCount: number }>;
  addDocument(doc: any): Promise<any>;
  listDocuments(): Promise<any[]>;
  getDocumentById(id: string): Promise<any | null>;
  updateDocument(id: string, patch: Record<string, any>): Promise<any | null>;
  deleteDocument(id: string): Promise<boolean>;
  saveAiConfig(config: Partial<PublicConfigSnapshot>): Promise<void>;
  getAiConfig(): Promise<Partial<PublicConfigSnapshot> | null>;
  addPrediction(record: ModelPredictionRecord): Promise<void>;
  listPredictions(limit?: number): Promise<ModelPredictionRecord[]>;
  addEvaluationRun(run: EvaluationRunRecord): Promise<void>;
  listEvaluationRuns(limit?: number): Promise<EvaluationRunRecord[]>;
  checkHealth(): Promise<{ available: boolean; provider: DbProviderId; reason?: string }>;
}

export interface StoredBlobResult {
  storedFileName: string;
  sizeBytes: number;
  sha256: string;
}

export interface BlobStorageAdapter {
  readonly provider: StorageProviderId;
  init(): Promise<void>;
  saveFile(storedFileName: string, buffer: Buffer, mimeType?: string): Promise<StoredBlobResult>;
  readFile(storedFileName: string): Promise<Buffer | null>;
  exists(storedFileName: string): Promise<boolean>;
  deleteFile(storedFileName: string): Promise<void>;
  checkHealth(): Promise<{ available: boolean; provider: StorageProviderId; location: string; reason?: string }>;
}
