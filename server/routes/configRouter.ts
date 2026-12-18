import express from "express";
import { aiOrchestrator } from "../ai/aiOrchestrator";
import { resolveModelCapabilities } from "../ai/capabilities";
import { requireAdminAuth, requireCapability } from "../auth/sessionAuth";
import { runtimeConfig, sanitizeErrorMessage } from "../config/runtimeConfig";
import { getOcrAdapter } from "../processing/ocrAdapters";
import { checkSpeechServiceHealth } from "../processing/speechAdapters";
import { storageRegistry } from "../storage/storageFactory";

export function createConfigRouter(): express.Router {
  const router = express.Router();

  // Model & Processing Configuration Routes (Admin only: settings:ai)
  router.get("/config/ai", requireCapability("settings:ai"), async (_req, res) => {
    const snapshot = runtimeConfig.getPublicSnapshot();
    const capabilities = resolveModelCapabilities(snapshot.aiProvider, snapshot.aiModel);
    const [aiHealth, ocrHealth, speechHealth] = await Promise.all([
      aiOrchestrator.checkActiveHealth(),
      getOcrAdapter(snapshot.ocrProvider).checkHealth(),
      checkSpeechServiceHealth(),
    ]);

    return res.json({
      config: snapshot,
      capabilities,
      health: {
        ai: aiHealth,
        ocr: { provider: snapshot.ocrProvider, ...ocrHealth },
        speech: speechHealth,
      },
      availableProviders: [
        {
          id: "gemini",
          label: "Google Gemini API (Cloud)",
          defaultModel: "gemini-4-hydrogen",
          requiresEndpoint: false,
        },
        {
          id: "ollama",
          label: "Ollama (Local LLM / VLM)",
          defaultModel: "qwen3-vl:8b",
          defaultEndpoint: "http://localhost:11434",
          requiresEndpoint: true,
        },
        {
          id: "openai-compatible",
          label: "OpenAI-Compatible (vLLM / LM Studio / Fine-Tuned)",
          defaultModel: "Qwen/Qwen2.5-VL-7B-Instruct",
          defaultEndpoint: "http://localhost:8000/v1",
          requiresEndpoint: true,
        },
        {
          id: "custom",
          label: "Custom Inference Server (HTTP JSON)",
          defaultModel: "comptadz-scf-v1",
          requiresEndpoint: true,
        },
        {
          id: "mock",
          label: "Mock AI Provider (Offline Test)",
          defaultModel: "mock-scf-v1",
          requiresEndpoint: false,
        },
      ],
    });
  });

  router.put("/config/ai", requireAdminAuth, async (req, res) => {
    try {
      const updated = runtimeConfig.updateConfig(req.body || {});
      await storageRegistry.repository.saveAiConfig(updated);
      const capabilities = resolveModelCapabilities(updated.aiProvider, updated.aiModel);
      const aiHealth = await aiOrchestrator.checkActiveHealth();
      return res.json({
        ok: true,
        config: updated,
        capabilities,
        health: { ai: aiHealth },
      });
    } catch (err: any) {
      return res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  return router;
}
