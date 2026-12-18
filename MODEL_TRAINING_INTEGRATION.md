# Intégration Entraînement & Évaluation de Modèles — ComptaDZ

ComptaDZ sépare strictement **l'inférence en production** (dans l'application web) de **l'entraînement / fine-tuning** (exécuté hors-ligne sur GPU avec Unsloth, Axolotl, HuggingFace TRL, LoRA, etc.).

---

## 1. Traçabilité & Provenance Enregistrée

Chaque exécution de `/api/analyze` :
1. Attache `modelProvenance` aux écritures générées (`provider`, `model`, `modelVersion`, `timestamp`, `latencyMs`, `parameters`).
2. Archive un enregistrement dans `model_predictions` (JSON ou table PostgreSQL `model_predictions`) reliant `documentId`, extrait source, métadonnées fiscales et sortie prédite.
3. Conserve le fichier original intact dans le coffre (`documents` + SHA-256) ainsi que l'écriture finale corrigée et validée (`status: "confirmed"`) par le comptable.

---

## 2. Export de Dataset Versionné (JSONL) avec Splits

Seules les écritures confirmées (`status === "confirmed"`) sont exportées comme vérité terrain (*ground truth*) pour éviter de polluer le fine-tuning avec des brouillons non révisés.

### Endpoints d'export
- **Tout le dataset JSONL** :
  `GET /api/training/datasets/export?format=jsonl&version=v1.0.0&split=all`
- **Split Entraînement (70%)** :
  `GET /api/training/datasets/export?format=jsonl&version=v1.0.0&split=train`
- **Split Validation (15%)** :
  `GET /api/training/datasets/export?format=jsonl&version=v1.0.0&split=validation`
- **Split Test (15%)** :
  `GET /api/training/datasets/export?format=jsonl&version=v1.0.0&split=test`

Les splits sont assignés de manière **déterministe** par hachage SHA-256 de `documentId || entryId` afin qu'un même document reste toujours dans le même split lors des exports ultérieurs.

### Structure d'une ligne JSONL
```json
{
  "datasetVersion": "v1.0.0",
  "split": "train",
  "entryId": "abc123",
  "documentId": "doc_1795200...",
  "documentRef": {
    "fileName": "facture_sonelgaz.pdf",
    "fileUrl": "/api/documents/doc_1795200.../file",
    "sha256": "...",
    "mimeType": "application/pdf",
    "sourceType": "pdf"
  },
  "input": {
    "systemPrompt": "...",
    "extractedText": "...",
    "parsedMarkdown": "...",
    "description": "...",
    "documentMetadata": { "nif": "...", "tvaRate": 19 }
  },
  "targetOutput": {
    "date": "2024-05-15",
    "description": "Facture énergie Sonelgaz",
    "lines": [
      { "accountCode": "607", "accountName": "Achats non stockés", "debit": 18500, "credit": 0 },
      { "accountCode": "4456", "accountName": "TVA déductible", "debit": 1665, "credit": 0 },
      { "accountCode": "401", "accountName": "Fournisseurs", "debit": 0, "credit": 20165 }
    ]
  },
  "modelProvenance": { "provider": "gemini", "model": "gemini-4-hydrogen" }
}
```

---

## 3. Connecter un Modèle Fine-Tuné

Une fois votre modèle LoRA/SFT entraîné hors-ligne :
1. Déployez-le dans **Ollama** (`ollama create comptadz-scf-v1 -f Modelfile`) ou **vLLM** (`vllm serve ./merged-comptadz-qwen --port 8000`).
2. Dans **Paramètres > Fournisseurs IA** (ou `.env`), sélectionnez `ollama` ou `openai-compatible` / `custom` avec l'URL et le nom de votre modèle.
3. Toutes les écritures générées continuent d'être vérifiées de façon déterministe par `python/scf_rules_engine.py`.

---

## 4. Interface d'Évaluation Automatisée

Avant de basculer un modèle fine-tuné en production, lancez une évaluation sur le split `test` :

- **Via l'interface** : `Paramètres > Export Dataset Fine-Tuning & Évaluation Modèles > Évaluer modèle actif`.
- **Via l'API** :
  ```bash
  curl -X POST http://localhost:3000/api/training/evaluate \
    -H "Authorization: Bearer <ADMIN_TOKEN>" \
    -H "Content-Type: application/json" \
    -d '{"datasetVersion":"v1.0.0","split":"test","providerOverride":"ollama","modelOverride":"comptadz-scf-v1","maxSamples":20}'
  ```

Métriques calculées :
- `accountCodeExactMatchRate` : % d'écritures dont l'ensemble exact des comptes SCF correspond au comptable.
- `accountPrefixMatchRate` : % d'écritures dont les classes/racines à 2 chiffres correspondent.
- `debitCreditBalanceAccuracy` : % d'écritures strictement équilibrées (`Débit == Crédit`).
- `amountExactMatchRate` : % d'écritures dont le montant total correspond à 0.05 DZD près.
- `pythonDgiComplianceRate` : % d'écritures validées sans erreur bloquante par le moteur déterministe Python SCF/DGI.
