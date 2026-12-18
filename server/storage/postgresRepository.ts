import fs from "fs";
import path from "path";
import { Pool } from "pg";
import { PublicConfigSnapshot, runtimeConfig, sanitizeErrorMessage } from "../config/runtimeConfig";
import {
  AccountingRepository,
  EvaluationRunRecord,
  LedgerStoreData,
  ModelPredictionRecord,
} from "./interfaces";

export class PostgresRepository implements AccountingRepository {
  readonly provider = "postgres" as const;
  private pool: Pool | null = null;
  private initialized = false;

  private getPool(): Pool {
    if (this.pool) return this.pool;
    const connectionString = runtimeConfig.getSecret("database");
    if (!connectionString) {
      throw new Error(
        "DATABASE_URL est requis lorsque DB_PROVIDER=postgres."
      );
    }
    this.pool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
    return this.pool;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const pool = this.getPool();
    const schemaPath = path.join(process.cwd(), "server", "storage", "postgres_schema.sql");
    const sql = fs.readFileSync(schemaPath, "utf-8");
    await pool.query(sql);
    this.initialized = true;
  }

  private mapDocRow(r: any) {
    return {
      id: r.id,
      fileName: r.file_name,
      storedFileName: r.stored_file_name,
      mimeType: r.mime_type,
      sizeBytes: Number(r.size_bytes),
      sha256: r.sha256,
      sourceType: r.source_type,
      uploadedAt: r.uploaded_at instanceof Date ? r.uploaded_at.toISOString() : r.uploaded_at,
      verificationStatus: r.verification_status,
      verifiedAt: r.verified_at instanceof Date ? r.verified_at.toISOString() : r.verified_at || undefined,
      verifiedBy: r.verified_by || undefined,
      verificationNote: r.verification_note || undefined,
      extractedText: r.extracted_text || undefined,
      parsedMarkdown: r.parsed_markdown || undefined,
      documentMetadata: r.document_metadata || undefined,
      fileUrl: r.file_url,
      dossierId: r.dossier_id || "dossier_primary",
      uploadedBy: r.uploaded_by || undefined,
    };
  }

  private mapEntryRow(r: any) {
    return {
      id: r.id,
      date: r.entry_date,
      journalCode: r.journal_code || undefined,
      description: r.description,
      lineReference: r.line_reference || undefined,
      status: r.status,
      documentId: r.document_id || undefined,
      documentUrl: r.document_url || undefined,
      sourceType: r.source_type,
      lines: r.lines || [],
      documentMetadata: r.document_metadata || undefined,
      ocrComparison: r.ocr_comparison || undefined,
      parsedMarkdown: r.parsed_markdown || undefined,
      validation: r.validation || undefined,
      modelProvenance: r.model_provenance || undefined,
    };
  }

  async readAll(): Promise<LedgerStoreData> {
    await this.init();
    const pool = this.getPool();

    const [docsRes, entriesRes, kvRes] = await Promise.all([
      pool.query("SELECT * FROM documents ORDER BY uploaded_at DESC"),
      pool.query("SELECT * FROM journal_entries ORDER BY sort_order ASC, created_at DESC"),
      pool.query(
        "SELECT state_key, payload FROM app_kv_state WHERE state_key IN ('contacts', 'accounts', 'journals', 'company', 'tax_workspace', 'cabinet_workspace', 'ops_workspace', 'tax_workspaces_by_dossier', 'ops_workspaces_by_dossier')"
      ),
    ]);

    const kvMap: Record<string, any> = {};
    for (const row of kvRes.rows) {
      kvMap[row.state_key] = row.payload;
    }

    return {
      entries: entriesRes.rows.map((r) => this.mapEntryRow(r)),
      documents: docsRes.rows.map((r) => this.mapDocRow(r)),
      contacts: Array.isArray(kvMap.contacts) ? kvMap.contacts : null,
      accounts: Array.isArray(kvMap.accounts) ? kvMap.accounts : null,
      journals: Array.isArray(kvMap.journals) ? kvMap.journals : null,
      company: kvMap.company || null,
      taxWorkspace: kvMap.tax_workspace || null,
      cabinetWorkspace: kvMap.cabinet_workspace || null,
      opsWorkspace: kvMap.ops_workspace || null,
      taxWorkspacesByDossier: kvMap.tax_workspaces_by_dossier || null,
      opsWorkspacesByDossier: kvMap.ops_workspaces_by_dossier || null,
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
    await this.init();
    const pool = this.getPool();
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      if (Array.isArray(patch.entries)) {
        await client.query("DELETE FROM journal_entries");
        for (let idx = 0; idx < patch.entries.length; idx++) {
          const e = patch.entries[idx];
          await client.query(
            `INSERT INTO journal_entries (
              id, entry_date, journal_code, description, line_reference, status,
              document_id, document_url, source_type, lines,
              document_metadata, ocr_comparison, parsed_markdown,
              validation, model_provenance, sort_order
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
            [
              String(e.id),
              String(e.date || ""),
              e.journalCode || null,
              String(e.description || ""),
              e.lineReference || null,
              String(e.status || "draft"),
              e.documentId || null,
              e.documentUrl || null,
              String(e.sourceType || "manual"),
              JSON.stringify(e.lines || []),
              e.documentMetadata ? JSON.stringify(e.documentMetadata) : null,
              e.ocrComparison ? JSON.stringify(e.ocrComparison) : null,
              e.parsedMarkdown || null,
              e.validation ? JSON.stringify(e.validation) : null,
              e.modelProvenance ? JSON.stringify(e.modelProvenance) : null,
              idx,
            ]
          );
        }
      }

      for (const key of ["contacts", "accounts", "journals", "company"] as const) {
        const val = patch[key];
        if (val !== undefined && val !== null) {
          await client.query(
            `INSERT INTO app_kv_state (state_key, payload, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
            [key, JSON.stringify(val)]
          );
        }
      }

      if (patch.taxWorkspace !== undefined && patch.taxWorkspace !== null) {
        await client.query(
          `INSERT INTO app_kv_state (state_key, payload, updated_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
          ["tax_workspace", JSON.stringify(patch.taxWorkspace)]
        );
      }

      if (patch.cabinetWorkspace !== undefined && patch.cabinetWorkspace !== null) {
        await client.query(
          `INSERT INTO app_kv_state (state_key, payload, updated_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
          ["cabinet_workspace", JSON.stringify(patch.cabinetWorkspace)]
        );
      }

      if (patch.opsWorkspace !== undefined && patch.opsWorkspace !== null) {
        await client.query(
          `INSERT INTO app_kv_state (state_key, payload, updated_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
          ["ops_workspace", JSON.stringify(patch.opsWorkspace)]
        );
      }

      if (patch.taxWorkspacesByDossier !== undefined && patch.taxWorkspacesByDossier !== null) {
        await client.query(
          `INSERT INTO app_kv_state (state_key, payload, updated_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
          ["tax_workspaces_by_dossier", JSON.stringify(patch.taxWorkspacesByDossier)]
        );
      }

      if (patch.opsWorkspacesByDossier !== undefined && patch.opsWorkspacesByDossier !== null) {
        await client.query(
          `INSERT INTO app_kv_state (state_key, payload, updated_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
          ["ops_workspaces_by_dossier", JSON.stringify(patch.opsWorkspacesByDossier)]
        );
      }

      const [entriesCountRes, docsCountRes] = await Promise.all([
        client.query("SELECT COUNT(*)::int AS cnt FROM journal_entries"),
        client.query("SELECT COUNT(*)::int AS cnt FROM documents"),
      ]);

      await client.query("COMMIT");
      return {
        entriesCount: entriesCountRes.rows[0]?.cnt || 0,
        documentsCount: docsCountRes.rows[0]?.cnt || 0,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async addDocument(doc: any) {
    await this.init();
    const pool = this.getPool();
    await pool.query(
      `INSERT INTO documents (
        id, file_name, stored_file_name, mime_type, size_bytes, sha256,
        source_type, uploaded_at, verification_status, extracted_text,
        parsed_markdown, document_metadata, file_url, dossier_id, uploaded_by
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        doc.id,
        doc.fileName,
        doc.storedFileName,
        doc.mimeType,
        doc.sizeBytes,
        doc.sha256,
        doc.sourceType,
        doc.uploadedAt,
        doc.verificationStatus || "pending",
        doc.extractedText || null,
        doc.parsedMarkdown || null,
        doc.documentMetadata ? JSON.stringify(doc.documentMetadata) : null,
        doc.fileUrl,
        doc.dossierId || "dossier_primary",
        doc.uploadedBy || null,
      ]
    );
    return doc;
  }

  async listDocuments() {
    await this.init();
    const res = await this.getPool().query("SELECT * FROM documents ORDER BY uploaded_at DESC");
    return res.rows.map((r) => this.mapDocRow(r));
  }

  async getDocumentById(id: string) {
    await this.init();
    const res = await this.getPool().query("SELECT * FROM documents WHERE id = $1", [id]);
    return res.rows[0] ? this.mapDocRow(res.rows[0]) : null;
  }

  async updateDocument(id: string, patch: Record<string, any>) {
    await this.init();
    const current = await this.getDocumentById(id);
    if (!current) return null;
    const merged = { ...current, ...patch };
    await this.getPool().query(
      `UPDATE documents
       SET verification_status = $1,
           verified_at = $2,
           verified_by = $3,
           verification_note = $4,
           extracted_text = $5,
           parsed_markdown = $6,
           document_metadata = $7
       WHERE id = $8`,
      [
        merged.verificationStatus || "pending",
        merged.verifiedAt || null,
        merged.verifiedBy || null,
        merged.verificationNote || null,
        merged.extractedText || null,
        merged.parsedMarkdown || null,
        merged.documentMetadata ? JSON.stringify(merged.documentMetadata) : null,
        id,
      ]
    );
    return merged;
  }

  async deleteDocument(id: string) {
    await this.init();
    const res = await this.getPool().query("DELETE FROM documents WHERE id = $1", [id]);
    return (res.rowCount || 0) > 0;
  }

  async saveAiConfig(config: Partial<PublicConfigSnapshot>) {
    await this.init();
    const sanitized = {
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
    await this.getPool().query(
      `INSERT INTO app_kv_state (state_key, payload, updated_at)
       VALUES ('aiConfig', $1, NOW())
       ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
      [JSON.stringify(sanitized)]
    );
  }

  async getAiConfig() {
    await this.init();
    const res = await this.getPool().query(
      "SELECT payload FROM app_kv_state WHERE state_key = 'aiConfig'"
    );
    return res.rows[0]?.payload || null;
  }

  async addPrediction(record: ModelPredictionRecord) {
    await this.init();
    await this.getPool().query(
      `INSERT INTO model_predictions (
        id, document_id, input_excerpt, extracted_text, document_metadata,
        predicted_entries, provenance, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        record.id,
        record.documentId || null,
        record.inputExcerpt,
        record.extractedText || null,
        record.documentMetadata ? JSON.stringify(record.documentMetadata) : null,
        JSON.stringify(record.predictedEntries),
        JSON.stringify(record.provenance),
        record.createdAt,
      ]
    );
  }

  async listPredictions(limit: number = 100): Promise<ModelPredictionRecord[]> {
    await this.init();
    const res = await this.getPool().query(
      "SELECT * FROM model_predictions ORDER BY created_at DESC LIMIT $1",
      [limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      documentId: r.document_id || undefined,
      inputExcerpt: r.input_excerpt,
      extractedText: r.extracted_text || undefined,
      documentMetadata: r.document_metadata || null,
      predictedEntries: r.predicted_entries || [],
      provenance: r.provenance,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
    }));
  }

  async addEvaluationRun(run: EvaluationRunRecord) {
    await this.init();
    await this.getPool().query(
      `INSERT INTO evaluation_runs (
        id, dataset_version, split, provider, model, sample_count, metrics, samples, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        run.id,
        run.datasetVersion,
        run.split,
        run.provider,
        run.model,
        run.sampleCount,
        JSON.stringify(run.metrics),
        JSON.stringify(run.samples),
        run.createdAt,
      ]
    );
  }

  async listEvaluationRuns(limit: number = 50): Promise<EvaluationRunRecord[]> {
    await this.init();
    const res = await this.getPool().query(
      "SELECT * FROM evaluation_runs ORDER BY created_at DESC LIMIT $1",
      [limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      datasetVersion: r.dataset_version,
      split: r.split,
      provider: r.provider,
      model: r.model,
      sampleCount: Number(r.sample_count),
      metrics: r.metrics,
      samples: r.samples,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
    }));
  }

  async checkHealth() {
    try {
      await this.getPool().query("SELECT 1");
      return { available: true, provider: "postgres" as const };
    } catch (err: any) {
      return {
        available: false,
        provider: "postgres" as const,
        reason: sanitizeErrorMessage(err),
      };
    }
  }
}
