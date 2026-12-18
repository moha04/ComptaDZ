import fs from "fs";
import path from "path";
import { PublicConfigSnapshot, runtimeConfig } from "../config/runtimeConfig";
import {
  AccountingRepository,
  EvaluationRunRecord,
  LedgerStoreData,
  ModelPredictionRecord,
} from "./interfaces";

export class JsonFileRepository implements AccountingRepository {
  readonly provider = "json" as const;
  private readonly ledgerFile: string;

  constructor(storageDir?: string) {
    const base = path.resolve(storageDir || runtimeConfig.getConfig().storageDir);
    this.ledgerFile = path.join(base, "ledger.json");
  }

  private ensureFile(): void {
    fs.mkdirSync(path.dirname(this.ledgerFile), { recursive: true });
    if (!fs.existsSync(this.ledgerFile)) {
      const initialData: LedgerStoreData = {
        entries: [],
        documents: [],
        contacts: null,
        accounts: null,
        journals: null,
        company: null,
        taxWorkspace: null,
        cabinetWorkspace: null,
        opsWorkspace: null,
        taxWorkspacesByDossier: null,
        opsWorkspacesByDossier: null,
        aiConfig: null,
        predictions: [],
        evaluations: [],
      };
      fs.writeFileSync(this.ledgerFile, JSON.stringify(initialData, null, 2), "utf-8");
    }
  }

  async init(): Promise<void> {
    this.ensureFile();
  }

  private readSync(): LedgerStoreData {
    this.ensureFile();
    try {
      const raw = fs.readFileSync(this.ledgerFile, "utf-8");
      const parsed = JSON.parse(raw);
      return {
        entries: Array.isArray(parsed.entries) ? parsed.entries : [],
        documents: Array.isArray(parsed.documents) ? parsed.documents : [],
        contacts: Array.isArray(parsed.contacts) ? parsed.contacts : null,
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts : null,
        journals: Array.isArray(parsed.journals) ? parsed.journals : null,
        company: parsed.company || null,
        taxWorkspace: parsed.taxWorkspace || null,
        cabinetWorkspace: parsed.cabinetWorkspace || null,
        opsWorkspace: parsed.opsWorkspace || null,
        taxWorkspacesByDossier:
          parsed.taxWorkspacesByDossier && typeof parsed.taxWorkspacesByDossier === "object"
            ? parsed.taxWorkspacesByDossier
            : null,
        opsWorkspacesByDossier:
          parsed.opsWorkspacesByDossier && typeof parsed.opsWorkspacesByDossier === "object"
            ? parsed.opsWorkspacesByDossier
            : null,
        aiConfig: parsed.aiConfig || null,
        predictions: Array.isArray(parsed.predictions) ? parsed.predictions : [],
        evaluations: Array.isArray(parsed.evaluations) ? parsed.evaluations : [],
      };
    } catch {
      return {
        entries: [],
        documents: [],
        contacts: null,
        accounts: null,
        journals: null,
        company: null,
        taxWorkspace: null,
        cabinetWorkspace: null,
        opsWorkspace: null,
        taxWorkspacesByDossier: null,
        opsWorkspacesByDossier: null,
        aiConfig: null,
        predictions: [],
        evaluations: [],
      };
    }
  }

  private writeSync(data: LedgerStoreData): void {
    this.ensureFile();
    const tmpFile = `${this.ledgerFile}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), "utf-8");
    fs.renameSync(tmpFile, this.ledgerFile);
  }

  async readAll(): Promise<LedgerStoreData> {
    const data = this.readSync();
    return {
      entries: data.entries,
      documents: data.documents,
      contacts: data.contacts,
      accounts: data.accounts,
      journals: data.journals ?? null,
      company: data.company,
      taxWorkspace: data.taxWorkspace ?? null,
      cabinetWorkspace: data.cabinetWorkspace ?? null,
      opsWorkspace: data.opsWorkspace ?? null,
      taxWorkspacesByDossier: data.taxWorkspacesByDossier ?? null,
      opsWorkspacesByDossier: data.opsWorkspacesByDossier ?? null,
    };
  }

  async syncState(patch: {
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
  }) {
    const store = this.readSync();
    const updated: LedgerStoreData = {
      ...store,
      entries: Array.isArray(patch.entries) ? patch.entries : store.entries,
      contacts: Array.isArray(patch.contacts) ? patch.contacts : store.contacts,
      accounts: Array.isArray(patch.accounts) ? patch.accounts : store.accounts,
      journals: Array.isArray(patch.journals) ? patch.journals : store.journals ?? null,
      company: patch.company || store.company,
      taxWorkspace:
        patch.taxWorkspace !== undefined && patch.taxWorkspace !== null
          ? patch.taxWorkspace
          : store.taxWorkspace ?? null,
      cabinetWorkspace:
        patch.cabinetWorkspace !== undefined && patch.cabinetWorkspace !== null
          ? patch.cabinetWorkspace
          : store.cabinetWorkspace ?? null,
      opsWorkspace:
        patch.opsWorkspace !== undefined && patch.opsWorkspace !== null
          ? patch.opsWorkspace
          : store.opsWorkspace ?? null,
      taxWorkspacesByDossier:
        patch.taxWorkspacesByDossier !== undefined && patch.taxWorkspacesByDossier !== null
          ? patch.taxWorkspacesByDossier
          : store.taxWorkspacesByDossier ?? null,
      opsWorkspacesByDossier:
        patch.opsWorkspacesByDossier !== undefined && patch.opsWorkspacesByDossier !== null
          ? patch.opsWorkspacesByDossier
          : store.opsWorkspacesByDossier ?? null,
    };
    this.writeSync(updated);
    return {
      entriesCount: updated.entries.length,
      documentsCount: updated.documents.length,
    };
  }

  async addDocument(doc: any) {
    const store = this.readSync();
    store.documents.unshift(doc);
    this.writeSync(store);
    return doc;
  }

  async listDocuments() {
    return this.readSync().documents;
  }

  async getDocumentById(id: string) {
    return this.readSync().documents.find((d) => d.id === id) || null;
  }

  async updateDocument(id: string, patch: Record<string, any>) {
    const store = this.readSync();
    const idx = store.documents.findIndex((d) => d.id === id);
    if (idx === -1) return null;
    store.documents[idx] = {
      ...store.documents[idx],
      ...patch,
    };
    this.writeSync(store);
    return store.documents[idx];
  }

  async deleteDocument(id: string) {
    const store = this.readSync();
    const idx = store.documents.findIndex((d) => d.id === id);
    if (idx === -1) return false;
    store.documents.splice(idx, 1);
    store.entries = store.entries.map((e) =>
      e.documentId === id ? { ...e, documentId: undefined, documentUrl: undefined } : e
    );
    this.writeSync(store);
    return true;
  }

  async saveAiConfig(config: Partial<PublicConfigSnapshot>) {
    const store = this.readSync();
    store.aiConfig = {
      aiProvider: config.aiProvider,
      aiModel: config.aiModel,
      aiFallbackModel: config.aiFallbackModel,
      aiEndpoint: config.aiEndpoint,
      aiParameters: config.aiParameters,
      ocrProvider: config.ocrProvider,
      paddleOcrUrl: config.paddleOcrUrl,
      tesseractLang: config.tesseractLang,
      speechProvider: config.speechProvider,
      whisperUrl: config.whisperUrl,
      whisperModel: config.whisperModel,
    };
    this.writeSync(store);
  }

  async getAiConfig() {
    return this.readSync().aiConfig || null;
  }

  async addPrediction(record: ModelPredictionRecord) {
    const store = this.readSync();
    const list = Array.isArray(store.predictions) ? store.predictions : [];
    list.unshift(record);
    store.predictions = list.slice(0, 500);
    this.writeSync(store);
  }

  async listPredictions(limit: number = 100) {
    const list = this.readSync().predictions || [];
    return list.slice(0, limit);
  }

  async addEvaluationRun(run: EvaluationRunRecord) {
    const store = this.readSync();
    const list = Array.isArray(store.evaluations) ? store.evaluations : [];
    list.unshift(run);
    store.evaluations = list.slice(0, 100);
    this.writeSync(store);
  }

  async listEvaluationRuns(limit: number = 50) {
    const list = this.readSync().evaluations || [];
    return list.slice(0, limit);
  }

  async checkHealth() {
    try {
      this.ensureFile();
      return { available: true, provider: "json" as const };
    } catch (err: any) {
      return {
        available: false,
        provider: "json" as const,
        reason: err?.message || "JSON ledger file inaccessible",
      };
    }
  }
}
