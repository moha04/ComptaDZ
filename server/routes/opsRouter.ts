import express from "express";
import {
  AuthenticatedSession,
  requireCapability,
  resolveRequestedDossierId,
  userHasDossierAccess,
} from "../auth/sessionAuth";
import { sanitizeErrorMessage } from "../config/runtimeConfig";
import { storageRegistry } from "../storage/storageFactory";
import { computePeriodEndFxRevaluation } from "../../utils/assetsInventoryFxEngine";

export function createOpsRouter(): express.Router {
  const router = express.Router();

  // Fixed Assets, Perpetual Inventory & Multi-Currency FX Workspace (per-dossier isolated)
  router.get("/ops/workspace", requireCapability("entries:read"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const store = await storageRegistry.repository.readAll();
      const dossierId = resolveRequestedDossierId(req);
      if (!userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)) {
        return res.status(403).json({ error: `Accès refusé au dossier '${dossierId}'.` });
      }

      const byDossier = store.opsWorkspacesByDossier || {};
      const opsWorkspace =
        byDossier[dossierId] ??
        (dossierId === "dossier_primary" ? store.opsWorkspace || null : null);

      return res.json({ opsWorkspace });
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  router.post("/ops/workspace/sync", requireCapability("entries:write"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const store = await storageRegistry.repository.readAll();
      const dossierId = resolveRequestedDossierId(req);
      if (!userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)) {
        return res.status(403).json({ error: `Accès refusé au dossier '${dossierId}'.` });
      }

      const payload = req.body?.opsWorkspace ?? req.body;
      if (
        !payload ||
        typeof payload !== "object" ||
        !Array.isArray(payload.assets) ||
        !Array.isArray(payload.skus) ||
        !Array.isArray(payload.movements) ||
        !Array.isArray(payload.fxRates) ||
        !Array.isArray(payload.fxInvoices)
      ) {
        return res.status(400).json({
          error:
            "Payload opsWorkspace invalide (assets, skus, movements, fxRates et fxInvoices requis).",
        });
      }

      const prevByDossier = store.opsWorkspacesByDossier || {};
      const nextByDossier = {
        ...prevByDossier,
        [dossierId]: payload,
      };

      await storageRegistry.repository.syncState({
        opsWorkspacesByDossier: nextByDossier,
        ...(dossierId === "dossier_primary" ? { opsWorkspace: payload } : {}),
      });
      return res.json({ ok: true, dossierId });
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  router.post(
    "/ops/fx-revaluation/preview",
    requireCapability("entries:read"),
    async (req, res) => {
      try {
        const sess = (req as any).authSession as AuthenticatedSession;
        const headerDossierId = resolveRequestedDossierId(req);
        const { fxInvoices = [], fxRates = [], dossierId = headerDossierId } = req.body || {};
        if (!Array.isArray(fxInvoices) || !Array.isArray(fxRates)) {
          return res.status(400).json({ error: "Tableaux fxInvoices et fxRates requis." });
        }
        const store = await storageRegistry.repository.readAll();
        const targetDossier = String(dossierId || headerDossierId);
        if (
          !userHasDossierAccess(sess.user, headerDossierId, store.cabinetWorkspace) ||
          !userHasDossierAccess(sess.user, targetDossier, store.cabinetWorkspace)
        ) {
          return res.status(403).json({ error: `Accès refusé au dossier '${targetDossier}'.` });
        }
        const rows = computePeriodEndFxRevaluation(fxInvoices, fxRates, targetDossier);
        return res.json({ rows });
      } catch (err: any) {
        return res.status(500).json({ error: sanitizeErrorMessage(err) });
      }
    }
  );

  return router;
}
