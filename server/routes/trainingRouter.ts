import express from "express";
import { requireAdminAuth, requireCapability } from "../auth/sessionAuth";
import { sanitizeErrorMessage } from "../config/runtimeConfig";
import { storageRegistry } from "../storage/storageFactory";
import {
  DatasetSplit,
  buildVersionedDataset,
  formatDatasetAsJsonl,
  runModelEvaluation,
} from "../training/datasetService";

export function createTrainingRouter(): express.Router {
  const router = express.Router();

  // AI Training Dataset Export (JSONL / JSON with train/validation/test split) - Admin only
  router.get(
    "/training/datasets/export",
    requireCapability("settings:ai"),
    async (req, res) => {
      try {
        const format = String(req.query.format || "jsonl").toLowerCase();
        const split = String(req.query.split || "all").toLowerCase() as DatasetSplit | "all";
        const version = String(req.query.version || "v1.0.0");

        const dataset = await buildVersionedDataset(storageRegistry.repository, {
          version,
          split:
            split === "train" || split === "validation" || split === "test" ? split : "all",
        });

        if (format === "jsonl") {
          const jsonl = formatDatasetAsJsonl(dataset.examples);
          res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
          res.setHeader(
            "Content-Disposition",
            `attachment; filename="comptadz_${version}_${split}.jsonl"`
          );
          return res.send(jsonl);
        }

        return res.json(dataset);
      } catch (error: any) {
        return res.status(500).json({ error: sanitizeErrorMessage(error) });
      }
    }
  );

  // Model Evaluation against Accountant-Approved Ground Truth Entries - Admin only
  router.post("/training/evaluate", requireAdminAuth, async (req, res) => {
    try {
      const {
        datasetVersion = "v1.0.0",
        split = "all",
        providerOverride,
        modelOverride,
        maxSamples = 10,
        fiscalYear = 2024,
      } = req.body || {};

      const run = await runModelEvaluation(storageRegistry.repository, {
        datasetVersion,
        split,
        providerOverride,
        modelOverride,
        maxSamples,
        fiscalYear: Number(fiscalYear) || 2024,
      });
      return res.json(run);
    } catch (error: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(error) });
    }
  });

  router.get("/training/evaluations", requireCapability("settings:ai"), async (_req, res) => {
    try {
      const runs = await storageRegistry.repository.listEvaluationRuns(25);
      return res.json({ evaluations: runs });
    } catch (error: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(error) });
    }
  });

  return router;
}
