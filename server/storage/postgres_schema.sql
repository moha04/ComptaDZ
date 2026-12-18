-- ComptaDZ Portable PostgreSQL Schema (SCF Accounting + Document Vault + AI Training Provenance)

CREATE TABLE IF NOT EXISTS app_kv_state (
  state_key TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  stored_file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  source_type TEXT NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verification_status TEXT NOT NULL DEFAULT 'pending',
  verified_at TIMESTAMPTZ,
  verified_by TEXT,
  verification_note TEXT,
  extracted_text TEXT,
  parsed_markdown TEXT,
  document_metadata JSONB,
  file_url TEXT NOT NULL,
  dossier_id TEXT DEFAULT 'dossier_primary',
  uploaded_by TEXT
);

ALTER TABLE documents ADD COLUMN IF NOT EXISTS dossier_id TEXT DEFAULT 'dossier_primary';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS uploaded_by TEXT;

CREATE INDEX IF NOT EXISTS idx_documents_uploaded_at ON documents (uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents (verification_status);
CREATE INDEX IF NOT EXISTS idx_documents_dossier_id ON documents (dossier_id);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  entry_date TEXT NOT NULL,
  journal_code TEXT,
  description TEXT NOT NULL,
  line_reference TEXT,
  status TEXT NOT NULL,
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  document_url TEXT,
  source_type TEXT NOT NULL,
  lines JSONB NOT NULL,
  document_metadata JSONB,
  ocr_comparison JSONB,
  parsed_markdown TEXT,
  validation JSONB,
  model_provenance JSONB,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS journal_code TEXT;

CREATE INDEX IF NOT EXISTS idx_entries_document_id ON journal_entries (document_id);
CREATE INDEX IF NOT EXISTS idx_entries_date ON journal_entries (entry_date DESC);

CREATE TABLE IF NOT EXISTS model_predictions (
  id TEXT PRIMARY KEY,
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  input_excerpt TEXT NOT NULL,
  extracted_text TEXT,
  document_metadata JSONB,
  predicted_entries JSONB NOT NULL,
  provenance JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_predictions_created_at ON model_predictions (created_at DESC);

CREATE TABLE IF NOT EXISTS evaluation_runs (
  id TEXT PRIMARY KEY,
  dataset_version TEXT NOT NULL,
  split TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  sample_count INTEGER NOT NULL,
  metrics JSONB NOT NULL,
  samples JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
