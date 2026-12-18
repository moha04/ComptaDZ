# Architecture Technique — ComptaDZ (Algerian SCF Expert)

## 1. Phase 1 Audit Summary (Existing Stack & Cloud Dependencies)

| Layer | Technology | Portability Notes |
| --- | --- | --- |
| **Frontend SPA** | React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + `vite-plugin-pwa` | Configurable backend URL via `VITE_API_BASE_URL` (defaults to same-origin `/api`). Browser-only `tesseract.js` WASM paths configurable via `VITE_TESSERACT_*` for air-gapped environments. |
| **Backend Runtime** | Node.js + Express 5 (`server.ts` + `server/`) | Serves API on port `3000` (configurable via `PORT`) and serves either Vite middleware (dev) or static `dist/` bundle (prod). |
| **Authentication** | Server-issued Bearer sessions (`/api/auth/login`) + client session cache | Credentials read from `ADMIN_PASSCODE` / `ACCOUNTANT_PASSCODE` env vars (`admin/admin123` dev default only). No secrets stored in browser `localStorage` or frontend bundle. |
| **AI Inference Layer** | Modular `AIOrchestrator` (`server/ai/`) | Cloud Gemini (`@google/genai`), Ollama (`LOCAL_AI_BASE_URL`), OpenAI-compatible servers (vLLM, LM Studio, llama.cpp), Custom HTTP servers, and Offline Mock provider. |
| **OCR & Speech Services** | Pluggable adapters (`server/processing/`) | Gemini Vision / Transcribe, PaddleOCR HTTP microservice (`PADDLEOCR_URL`), Tesseract 5 (CLI or browser WASM), Whisper / faster-whisper HTTP API (`WHISPER_URL`), and Mock. |
| **Document Parsing** | `pdfjs-dist` (2.5pt Y-clustering), `xlsx`, `mammoth` | Runs 100% locally inside Node.js without external cloud APIs. |
| **Accounting & Tax Rules** | `python/scf_rules_engine.py` via `server/accounting/rulesService.ts` | Deterministic Algerian SCF (classes 1–7) and DGI fiscal logic (LF 2024 TAP 642 abolition, 19%/9% TVA, 1M DZD cash ceiling, Liasse Fiscale, G50). **Completely isolated from AI providers.** |
| **Database & File Vault** | Repository & Blob Storage Adapters (`server/storage/`) | `DB_PROVIDER=json` (`storage/ledger.json`) or `DB_PROVIDER=postgres` (`DATABASE_URL` + `pg` + `postgres_schema.sql`). Binary vault uses `STORAGE_PROVIDER=local` (`STORAGE_DIR/documents`) or `s3-compatible`. |

### Remaining Google AI Studio / Cloud Dependencies & Local Alternatives
1. **Google Gemini API (`GEMINI_API_KEY`)**: Used when `AI_PROVIDER=gemini`, `OCR_PROVIDER=gemini-vision`, or `SPEECH_PROVIDER=gemini-transcribe`. Replace locally with `AI_PROVIDER=ollama` (`qwen3-vl:8b`) or `openai-compatible` (vLLM), `OCR_PROVIDER=paddleocr`/`tesseract`, and `SPEECH_PROVIDER=whisper`.
2. **Browser CDN Assets**:
   - `index.html` loads Google Fonts (`Inter`, `JetBrains Mono`, `Noto Sans Arabic`) when online; falls back cleanly to system fonts offline.
   - `tesseract.js` defaults to jsDelivr CDN for WASM core/traineddata unless `VITE_TESSERACT_CORE_PATH`, `VITE_TESSERACT_WORKER_PATH`, and `VITE_TESSERACT_LANG_PATH` point to locally hosted static files.

---

## 2. Decoupled 7-Stage Pipeline

```
1. Document Ingestion & Preprocessing   -->  server/processing/documentParsers.ts (PDF/XLSX/DOCX/Images)
2. OCR & Speech Extraction              -->  server/processing/ocrAdapters.ts & speechAdapters.ts
3. AI Accounting Suggestions            -->  server/ai/aiOrchestrator.ts (Gemini | Ollama | vLLM | Mock)
4. Deterministic Algerian SCF Rules     -->  server/accounting/rulesService.ts -> python/scf_rules_engine.py
5. Tax Validation (TVA/Timbre/TAP/NIF)  -->  python/scf_rules_engine.py (independent of AI model)
6. Liasse Fiscale & G50 Reporting       -->  python/scf_rules_engine.py (compute_liasse / audit_ledger)
7. Human Review, Vault & Training Data  -->  DocumentVerificationModal + EntryEditor + datasetService.ts
```

Switching AI models (`PUT /api/config/ai` or `.env`) only affects Stage 3 (and Stage 2 if using multimodal LLM OCR). Stages 1, 4, 5, 6, and 7 remain strictly deterministic and invariant across models.

---

## 3. Repository Structure

```
server/
  config/runtimeConfig.ts         # Env loading, secret isolation, credential redaction
  auth/sessionAuth.ts             # Server bearer sessions & admin route protection
  accounting/
    prompts.ts                    # SCF prompt templates, chunking & JSON recovery
    rulesService.ts               # Python rules engine wrapper
  ai/
    types.ts                      # Provider-agnostic AI interfaces & provenance
    capabilities.ts               # Capability matrix & multimodal verification
    aiOrchestrator.ts             # Routing, OCR fallback for text-only LLMs, provenance logging
    providers/
      geminiProvider.ts           # Google Gemini (@google/genai)
      ollamaProvider.ts           # Local Ollama (/api/chat)
      openaiCompatibleProvider.ts # vLLM / LM Studio / custom OpenAI-compatible servers
      mockProvider.ts             # Offline zero-credit deterministic test provider
  processing/
    documentParsers.ts            # pdfjs-dist, xlsx, mammoth structural parsers
    ocrAdapters.ts                # PaddleOCR HTTP, Tesseract CLI/WASM, Gemini Vision, Mock
    speechAdapters.ts             # Whisper / faster-whisper HTTP, Gemini Transcribe, Mock
  storage/
    interfaces.ts                 # AccountingRepository & BlobStorageAdapter contracts
    jsonRepository.ts             # Atomic JSON persistence (storage/ledger.json)
    postgresRepository.ts         # Parameterized PostgreSQL repository (pg)
    postgres_schema.sql           # Relational schema migration
    localBlobStorage.ts           # Traversal-safe disk storage with SHA-256 checksums
    s3BlobStorage.ts              # Optional S3-compatible / MinIO gateway adapter
    storageFactory.ts             # Dynamic DB & Blob adapter instantiation
  training/
    datasetService.ts             # Versioned JSONL export (train/val/test) & model evaluation
  routes/apiRouter.ts             # Express REST API (/api/*)
```
