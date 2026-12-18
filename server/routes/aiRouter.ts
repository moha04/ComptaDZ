import crypto from "crypto";
import express from "express";
import { runPythonRulesEngine } from "../accounting/rulesService";
import { aiOrchestrator } from "../ai/aiOrchestrator";
import {
  AuthenticatedSession,
  requireCapability,
  resolveRequestedDossierId,
  userHasDossierAccess,
} from "../auth/sessionAuth";
import { AIProviderId, sanitizeErrorMessage } from "../config/runtimeConfig";
import { storageRegistry } from "../storage/storageFactory";

export function createAiRouter(): express.Router {
  const router = express.Router();

  // Modular AI Analysis + Deterministic Python SCF/DGI Validation + Provenance Logging
  router.post("/analyze", requireCapability("entries:write"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const dossierId = resolveRequestedDossierId(req);
      const store = await storageRegistry.repository.readAll();
      if (!userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)) {
        return res.status(403).json({ error: `Accès refusé au dossier '${dossierId}'.` });
      }

      const {
        input,
        isMedia = false,
        tesseractText = "",
        structuredMarkdown = "",
        fiscalYear = 2024,
        documentId,
        providerOverride,
        modelOverride,
      } = req.body || {};

      const result = await aiOrchestrator.analyzeAccountingDocument({
        input,
        isMedia,
        tesseractText,
        structuredMarkdown,
        fiscalYear,
        providerOverride: providerOverride as AIProviderId | undefined,
        modelOverride,
      });

      // Record AI prediction provenance for future dataset export & model evaluation
      storageRegistry.repository
        .addPrediction({
          id: `pred_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          documentId: typeof documentId === "string" ? documentId : undefined,
          inputExcerpt:
            typeof input === "string"
              ? input.slice(0, 300)
              : (structuredMarkdown || result.extractedText || "media").slice(0, 300),
          extractedText: result.extractedText?.slice(0, 1000),
          documentMetadata: result.documentMetadata,
          predictedEntries: result.entries,
          provenance: result.provenance,
          createdAt: new Date().toISOString(),
        })
        .catch(() => {});

      return res.json(result);
    } catch (error: any) {
      const msg = sanitizeErrorMessage(error);
      console.error("Error in AI document analysis:", msg);
      return res.status(500).json({ error: msg });
    }
  });

  // Audio transcription endpoint routing via SpeechProvider (Gemini Transcribe / Whisper / Mock)
  router.post("/transcribe", requireCapability("entries:write"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const dossierId = resolveRequestedDossierId(req);
      const store = await storageRegistry.repository.readAll();
      if (!userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)) {
        return res.status(403).json({ error: `Accès refusé au dossier '${dossierId}'.` });
      }

      const { data, mimeType = "audio/webm", languageHint = "fr" } = req.body || {};
      if (!data) {
        return res.status(400).json({ error: "Missing base64 audio data." });
      }
      const result = await aiOrchestrator.transcribeAudio({
        data,
        mimeType,
        languageHint,
      });
      return res.json(result);
    } catch (error: any) {
      const msg = sanitizeErrorMessage(error);
      console.error("Audio transcription error:", msg);
      return res.status(500).json({ error: msg });
    }
  });

  // Deterministic Python SCF & DGI Rules Engine endpoint (independent of AI models)
  router.post("/verify-rules", requireCapability("entries:read"), async (req, res) => {
    try {
      const { action = "validate_entries", entries = [], fiscalYear = 2024 } = req.body || {};
      const result = await runPythonRulesEngine({
        action,
        entries,
        fiscalYear: Number(fiscalYear) || 2024,
      });
      return res.json(result);
    } catch (error: any) {
      const msg = sanitizeErrorMessage(error);
      console.error("Python rules engine API error:", msg);
      return res.status(500).json({ error: msg });
    }
  });

  return router;
}
