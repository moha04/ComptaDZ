# Guide d'Installation Locale — ComptaDZ (Windows & Linux)

Ce guide explique comment exporter et exécuter **ComptaDZ** sur un poste local ou un serveur d'entreprise (Windows 10/11 ou Linux Ubuntu/Debian), avec ou sans Docker.

---

## 1. Prérequis Système

- **Node.js** `v20.x` ou `v22.x` LTS + `npm`
- **Python** `3.10+` (`python3` sur Linux, `python` sur Windows)
- *(Optionnel - Base Production)* **PostgreSQL 15+**
- *(Optionnel - IA Locale)* **Ollama**, **vLLM**, **faster-whisper**, **PaddleOCR**

Vérifiez vos versions :
```bash
node -v
npm -v
python3 --version   # Sur Windows: python --version
```

---

## 2. Installation Directe (Bare Metal — Windows & Linux)

### Étape 1 : Copier le projet et installer les dépendances
```bash
npm install
```

### Étape 2 : Configurer les variables d'environnement
Copiez le modèle `.env.example` vers `.env` :
- **Linux / macOS** :
  ```bash
  cp .env.example .env
  ```
- **Windows (PowerShell)** :
  ```powershell
  Copy-Item .env.example .env
  ```

Éditez `.env` selon votre scénario :
- Sur **Windows**, définissez `PYTHON_BIN=python` (si l'exécutable s'appelle `python.exe`).
- Pour une base JSON locale rapide : `DB_PROVIDER=json` et `STORAGE_PROVIDER=local`.
- Pour PostgreSQL : `DB_PROVIDER=postgres` et renseignez `DATABASE_URL=postgresql://user:pass@localhost:5432/comptadz`.
- Pour déconnecter le Cloud Gemini et utiliser Ollama en local :
  ```env
  AI_PROVIDER=ollama
  LOCAL_AI_BASE_URL=http://localhost:11434
  LOCAL_AI_MODEL=qwen3-vl:8b
  OCR_PROVIDER=tesseract
  SPEECH_PROVIDER=whisper
  WHISPER_URL=http://localhost:8001/v1/audio/transcriptions
  ```
- En production (`NODE_ENV=production`), modifiez obligatoirement `ADMIN_PASSCODE`, `ACCOUNTANT_PASSCODE` et `AUTH_SECRET`.

### Étape 3 : Initialiser PostgreSQL (si `DB_PROVIDER=postgres`)
Créez la base de données PostgreSQL :
```bash
createdb comptadz
```
*(Les tables définies dans `server/storage/postgres_schema.sql` sont créées automatiquement au démarrage de l'application, ou peuvent être appliquées manuellement via `psql -d comptadz -f server/storage/postgres_schema.sql`.)*

### Étape 4 : Démarrer en Développement ou Production

**Mode Développement (Vite + Express sur le port 3000) :**
```bash
npm run dev
```

**Mode Production :**
```bash
npm run build
NODE_ENV=production npm start
```

Sur Windows PowerShell :
```powershell
npm run build
$env:NODE_ENV="production"
npm start
```

Ouvrez ensuite : `http://localhost:3000`

### Étape 5 : Vérification Santé & Tests
```bash
curl http://localhost:3000/api/health
npm test
npm run typecheck
```

---

## 3. Déploiement Docker & Docker Compose

### Démarrage Standard (App + PostgreSQL 16)
1. Préparez votre `.env` depuis `.env.example`.
2. Lancez les services :
   ```bash
   docker compose up -d --build
   ```

### Démarrage Complet 100% Local Hors-Ligne (App + PostgreSQL + Ollama + Whisper)
```bash
docker compose --profile local-ai up -d --build
# Téléchargez un modèle VLM dans Ollama :
docker exec -it comptadz-ollama ollama pull qwen3-vl:8b
```

Dans `.env` ou l'interface **Paramètres > Fournisseurs IA**, sélectionnez :
- `AI Provider` = `ollama`
- `AI Model` = `qwen3-vl:8b`
- `Endpoint` = `http://ollama:11434` (dans Docker) ou `http://localhost:11434` (en bare metal).

---

## 4. Mode Hors-Ligne Total (Tesseract WASM local)
Par défaut, `tesseract.js` charge ses fichiers WASM et `.traineddata` (`fra`, `eng`, `ara`) depuis un CDN public. Pour un réseau d'entreprise 100% isolé :
1. Placez `worker.min.js`, `tesseract-core.wasm.js` et `fra.traineddata.gz` dans `public/tesseract/`.
2. Définissez dans `.env` avant `npm run build` :
   ```env
   VITE_TESSERACT_WORKER_PATH=/tesseract/worker.min.js
   VITE_TESSERACT_CORE_PATH=/tesseract/tesseract-core.wasm.js
   VITE_TESSERACT_LANG_PATH=/tesseract
   ```
