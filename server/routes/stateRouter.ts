import express from "express";
import {
  AuthenticatedSession,
  requireCapability,
  resolveRequestedDossierId,
  userHasDossierAccess,
} from "../auth/sessionAuth";
import { sanitizeErrorMessage } from "../config/runtimeConfig";
import { storageRegistry } from "../storage/storageFactory";
import { CabinetWorkspaceState } from "../../types";
import { DEFAULT_EXPENSE_POLICY } from "../../utils/expenseClaimsEngine";

export function createStateRouter(): express.Router {
  const router = express.Router();

  // Persistent Application State scoped strictly to the authorized X-Dossier-Id
  router.get("/state", requireCapability("entries:read"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const store = await storageRegistry.repository.readAll();
      const dossierId = resolveRequestedDossierId(req);

      if (!userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)) {
        return res.status(403).json({
          error: `Accès refusé au dossier '${dossierId}'.`,
        });
      }

      const dossierDocs = (store.documents || []).filter(
        (doc: any) => (doc?.dossierId || "dossier_primary") === dossierId
      );

      if (dossierId === "dossier_primary") {
        return res.json({
          entries: Array.isArray(store.entries) ? store.entries : [],
          documents: dossierDocs,
          contacts: store.contacts ?? null,
          accounts: store.accounts ?? null,
          journals: store.journals ?? null,
          company: store.company ?? null,
        });
      }

      const iso = store.cabinetWorkspace?.dossierLedgers?.[dossierId];
      return res.json({
        entries: Array.isArray(iso?.entries) ? iso.entries : [],
        documents: dossierDocs,
        contacts: Array.isArray(iso?.contacts) ? iso.contacts : [],
        accounts: iso?.accounts ?? null,
        journals: iso?.journals ?? null,
        company: iso?.company ?? null,
      });
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // Sync Application State scoped strictly to X-Dossier-Id
  router.post("/state/sync", requireCapability("entries:write"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const store = await storageRegistry.repository.readAll();
      const dossierId = resolveRequestedDossierId(req);

      if (!userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)) {
        return res.status(403).json({
          error: `Accès refusé au dossier '${dossierId}'.`,
        });
      }

      const { entries, contacts, accounts, journals, company } = req.body || {};

      if (dossierId === "dossier_primary") {
        const existingCab = store.cabinetWorkspace as CabinetWorkspaceState | null | undefined;
        let nextCabinetWorkspace: CabinetWorkspaceState | undefined;
        if (existingCab) {
          const prevPrimary = existingCab.dossierLedgers?.dossier_primary || {
            entries: store.entries || [],
            contacts: store.contacts || [],
            accounts: store.accounts || [],
            journals: store.journals || [],
            company: store.company || company,
          };
          nextCabinetWorkspace = {
            ...existingCab,
            dossierLedgers: {
              ...(existingCab.dossierLedgers || {}),
              dossier_primary: {
                entries: Array.isArray(entries) ? entries : prevPrimary.entries || [],
                contacts: Array.isArray(contacts) ? contacts : prevPrimary.contacts || [],
                accounts: Array.isArray(accounts) ? accounts : prevPrimary.accounts || [],
                journals: Array.isArray(journals) ? journals : prevPrimary.journals || [],
                company: company !== undefined ? company : prevPrimary.company,
              },
            },
          };
        }

        const result = await storageRegistry.repository.syncState({
          entries,
          contacts,
          accounts,
          journals,
          company,
          ...(nextCabinetWorkspace ? { cabinetWorkspace: nextCabinetWorkspace } : {}),
        });
        return res.json({ ok: true, ...result });
      }

      // Secondary / client dossier: NEVER mutate dossier_primary top-level store fields
      const existingCab = store.cabinetWorkspace as CabinetWorkspaceState | null | undefined;
      const prevLedger = existingCab?.dossierLedgers?.[dossierId];
      const nextLedger = {
        entries: Array.isArray(entries) ? entries : prevLedger?.entries || [],
        contacts: Array.isArray(contacts) ? contacts : prevLedger?.contacts || [],
        accounts: Array.isArray(accounts) ? accounts : prevLedger?.accounts || [],
        journals: Array.isArray(journals) ? journals : prevLedger?.journals || [],
        company: company !== undefined ? company : prevLedger?.company || null,
      };

      const nextCabinetWorkspace: CabinetWorkspaceState = existingCab
        ? {
            ...existingCab,
            dossierLedgers: {
              ...(existingCab.dossierLedgers || {}),
              [dossierId]: nextLedger,
            },
          }
        : {
            activeDossierId: "dossier_primary",
            dossiers: [
              {
                id: "dossier_primary",
                code: "DOS-001",
                name: store.company?.name || "Dossier Principal",
                nif: store.company?.nif,
                sector: "Principal · SCF",
                fiscalYear: store.company?.fiscalYear || "2024",
                assignedAccountant: "comptable",
                status: "active",
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
            dossierLedgers: {
              dossier_primary: {
                entries: store.entries || [],
                contacts: store.contacts || [],
                accounts: store.accounts || [],
                journals: store.journals || [],
                company: store.company,
              },
              [dossierId]: nextLedger,
            },
            expensePolicy: DEFAULT_EXPENSE_POLICY,
            expenseClaims: [],
            comments: [],
            auditTrail: [],
          };

      await storageRegistry.repository.syncState({
        cabinetWorkspace: nextCabinetWorkspace,
      });

      return res.json({
        ok: true,
        entriesCount: nextLedger.entries.length,
        dossierId,
      });
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  return router;
}
