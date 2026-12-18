# Guide des Fournisseurs IA, OCR & Parole — ComptaDZ

ComptaDZ isole entièrement les requêtes d'inférence IA côté backend dans `server/ai/` et `server/processing/`. Aucune clé API n'est exposée au navigateur.

---

## 1. Fournisseurs LLM / Vision Supportés

| Provider ID (`AI_PROVIDER`) | Cas d'usage | Variables clés `.env` |
| --- | --- | --- |
| `gemini` | Cloud Google Gemini (par défaut dans AI Studio) | `GEMINI_API_KEY`, `AI_MODEL=gemini-4-hydrogen`, `AI_FALLBACK_MODEL=gemini-3.1-flash-lite` |
| `ollama` | Inférence locale (Windows/Linux/GPU) | `LOCAL_AI_BASE_URL=http://localhost:11434`, `LOCAL_AI_MODEL=qwen3-vl:8b` |
| `openai-compatible` | vLLM, LM Studio, llama.cpp server, modèles fine-tunés | `OPENAI_COMPAT_BASE_URL=http://localhost:8000/v1`, `OPENAI_COMPAT_MODEL`, `OPENAI_COMPAT_API_KEY` |
| `custom` | Serveur HTTP JSON personnalisé compatible `/chat/completions` | `CUSTOM_AI_BASE_URL`, `CUSTOM_AI_MODEL`, `CUSTOM_AI_API_KEY` |
| `mock` | Tests automatisés & CI sans crédits API | Aucune |

---

## 2. Matrice des Capacités & Routage Automatique

Avant chaque traitement, `AIOrchestrator` vérifie les capacités du modèle actif (`server/ai/capabilities.ts`) :

| Capacité | Gemini | Ollama VLM (`qwen3-vl:8b`) | LLM Texte seul (`llama3.1`) | vLLM Vision | Mock |
| --- | :---: | :---: | :---: | :---: | :---: |
| `text` | Oui | Oui | Oui | Oui | Oui |
| `image` (Vision OCR) | Oui | Oui | Non* | Oui | Oui |
| `pdf` (PDF binaire natif) | Oui | Non* | Non* | Non* | Oui |
| `audio` | Oui | Non* | Non* | Non* | Oui |
| `structuredJson` | Oui | Oui | Oui | Oui | Oui |

\* **Routage automatique** :
- **PDF avec fournisseur local (`ollama` / `vLLM`)** : Le backend extrait d'abord le texte et les tableaux Markdown localement via `pdfjs-dist` (`extractPdfStructured`) puis transmet ce texte structuré au LLM.
- **Image avec LLM texte seul** : Le backend route l'image via `OCR_PROVIDER` (`paddleocr` ou `tesseract`), récupère le texte OCR et soumet ensuite ce texte au LLM pour la génération d'écritures SCF.
- **Audio** : Routé vers `SPEECH_PROVIDER` (`gemini-transcribe`, `whisper` ou `mock`).

---

## 3. Connexion à Ollama (Local)

```bash
ollama pull qwen3-vl:8b
ollama serve
```
Configuration dans `.env` ou via **Paramètres > Fournisseurs IA** (connecté en `admin`) :
```env
AI_PROVIDER=ollama
LOCAL_AI_BASE_URL=http://localhost:11434
LOCAL_AI_MODEL=qwen3-vl:8b
```

---

## 4. Connexion à vLLM / LM Studio (OpenAI-Compatible)

Exemple avec vLLM :
```bash
vllm serve Qwen/Qwen2.5-VL-7B-Instruct --host 0.0.0.0 --port 8000
```
Configuration `.env` :
```env
AI_PROVIDER=openai-compatible
OPENAI_COMPAT_BASE_URL=http://localhost:8000/v1
OPENAI_COMPAT_MODEL=Qwen/Qwen2.5-VL-7B-Instruct
OPENAI_COMPAT_API_KEY=optional_token
```

---

## 5. Connexion aux Services Spécialisés OCR & Parole

### PaddleOCR (`OCR_PROVIDER=paddleocr`)
Connecte ComptaDZ à un microservice HTTP PaddleOCR (ex. `http://localhost:8866/predict/ocr_system`) acceptant `{ "images": ["<base64>"], "lang": "fr" }`.

### Tesseract 5 (`OCR_PROVIDER=tesseract`)
Utilise le texte comparatif Tesseract 5 WASM du navigateur ou l'exécutable système `tesseract` sur le serveur (`TESSERACT_LANG=fra+eng`).

### Whisper / faster-whisper (`SPEECH_PROVIDER=whisper`)
Compatible avec `faster-whisper-server` et l'API OpenAI `/v1/audio/transcriptions` (multipart `file` + `model`). Définissez `WHISPER_URL=http://localhost:8001/v1/audio/transcriptions`.

---

## 6. Gestion des Erreurs de Service Indisponible

Si un service local (Ollama, vLLM, PaddleOCR, Whisper) est arrêté ou injoignable :
- `/api/health` retourne HTTP `200` avec l'état détaillé (`available: false`, `reason: ...`).
- Les routes `/api/analyze` et `/api/transcribe` renvoient une erreur explicite sans exposer de secrets ni faire planter le serveur Express.
- Le bouton **"Mode secours Tesseract seul"** dans l'interface permet toujours d'extraire des écritures de façon déterministe hors-ligne.
