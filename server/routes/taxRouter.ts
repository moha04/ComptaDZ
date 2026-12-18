import express from "express";
import {
  AuthenticatedSession,
  requireCapability,
  resolveRequestedDossierId,
  userHasDossierAccess,
} from "../auth/sessionAuth";
import { sanitizeErrorMessage } from "../config/runtimeConfig";
import { storageRegistry } from "../storage/storageFactory";
import { evaluateEntityObligations } from "../../utils/applicabilityEngine";

export function createTaxRouter(): express.Router {
  const router = express.Router();

  // Tax Declarations, G29/G30 Salary, CNRC & Regulatory Workspace Persistence (per-dossier isolated)
  router.get("/tax/workspace", requireCapability("entries:read"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const store = await storageRegistry.repository.readAll();
      const dossierId = resolveRequestedDossierId(req);
      if (!userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)) {
        return res.status(403).json({ error: `Accès refusé au dossier '${dossierId}'.` });
      }

      const byDossier = store.taxWorkspacesByDossier || {};
      const taxWorkspace =
        byDossier[dossierId] ??
        (dossierId === "dossier_primary" ? store.taxWorkspace || null : null);

      return res.json({ taxWorkspace });
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  router.post("/tax/workspace/sync", requireCapability("entries:write"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const store = await storageRegistry.repository.readAll();
      const dossierId = resolveRequestedDossierId(req);
      if (!userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)) {
        return res.status(403).json({ error: `Accès refusé au dossier '${dossierId}'.` });
      }

      const payload = req.body?.taxWorkspace ?? req.body;
      if (!payload || typeof payload !== "object" || !Array.isArray(payload.companies)) {
        return res.status(400).json({
          error: "Payload taxWorkspace invalide (tableau companies requis).",
        });
      }

      const prevByDossier = store.taxWorkspacesByDossier || {};
      const nextByDossier = {
        ...prevByDossier,
        [dossierId]: payload,
      };

      await storageRegistry.repository.syncState({
        taxWorkspacesByDossier: nextByDossier,
        ...(dossierId === "dossier_primary" ? { taxWorkspace: payload } : {}),
      });
      return res.json({ ok: true, dossierId });
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  router.post(
    "/tax/evaluate-applicability",
    requireCapability("entries:read"),
    async (req, res) => {
      try {
        const sess = (req as any).authSession as AuthenticatedSession;
        const dossierId = resolveRequestedDossierId(req);
        const store = await storageRegistry.repository.readAll();
        if (!userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)) {
          return res.status(403).json({ error: `Accès refusé au dossier '${dossierId}'.` });
        }

        const { company, entries = [], employees = [], definitions, rules } = req.body || {};
        if (!company || typeof company !== "object" || !company.legalForm) {
          return res.status(400).json({
            error: "Profil entreprise invalide pour l'évaluation d'applicabilité.",
          });
        }
        const evaluations = evaluateEntityObligations(company, {
          entries: Array.isArray(entries) ? entries : [],
          employees: Array.isArray(employees) ? employees : [],
          definitions: Array.isArray(definitions) ? definitions : undefined,
          rules: Array.isArray(rules) ? rules : undefined,
        });
        return res.json({ evaluations });
      } catch (err: any) {
        return res.status(500).json({ error: sanitizeErrorMessage(err) });
      }
    }
  );

  return router;
}
