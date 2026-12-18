import express from "express";
import { storageRegistry } from "../storage/storageFactory";

export function createHealthRouter(): express.Router {
  const router = express.Router();

  // Minimal public health endpoint exposing no runtime/config/provider internals
  router.get("/health", async (_req, res) => {
    const [dbHealth, storageHealth] = await Promise.all([
      storageRegistry.repository.checkHealth(),
      storageRegistry.blobStorage.checkHealth(),
    ]);

    res.json({
      status: dbHealth.available && storageHealth.available ? "healthy" : "degraded",
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
