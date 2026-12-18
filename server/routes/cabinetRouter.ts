import express from "express";
import {
  appendServerAuditEvent,
  migrateAuditTrailToHmac,
  verifyServerAuditChain,
} from "../auth/auditSigner";
import {
  AuthenticatedSession,
  getAuthorizedDossierIds,
  requireAdminAuth,
  requireAnyCapability,
  requireAuth,
  requireCapability,
  resolveRequestedDossierId,
  userHasDossierAccess,
} from "../auth/sessionAuth";
import { runtimeConfig, sanitizeErrorMessage } from "../config/runtimeConfig";
import { storageRegistry } from "../storage/storageFactory";
import {
  AuditTrailEvent,
  CabinetWorkspaceState,
  ClientDossierMeta,
  CollaborationComment,
  ExpenseClaim,
} from "../../types";
import {
  DEFAULT_EXPENSE_POLICY,
  computeClaimAmounts,
  evaluateExpensePolicy,
  transitionExpenseClaimStatus,
} from "../../utils/expenseClaimsEngine";
import {
  canonicalAuditPayload,
  computeFieldChanges,
  hasPermission,
  sha256Hex,
} from "../../utils/governanceEngine";
import {
  ensureMigratedTrailForServerWrite,
  filterCabinetWorkspaceForSession,
  sameStoredAuditEvent,
  stableJsonEqual,
} from "./routerHelpers";

export function createCabinetRouter(): express.Router {
  const router = express.Router();

  // Cabinet Collaboration, Isolated Dossiers, Expense Claims & Immutable Audit Trail
  router.get(
    "/cabinet/workspace",
    requireAnyCapability(["entries:read", "expenses:submit"]),
    async (req, res) => {
      try {
        const sess = (req as any).authSession as AuthenticatedSession;
        const store = await storageRegistry.repository.readAll();
        const cab = (store.cabinetWorkspace || null) as CabinetWorkspaceState | null;
        if (!cab) {
          return res.json({ cabinetWorkspace: null });
        }

        return res.json({
          cabinetWorkspace: filterCabinetWorkspaceForSession(cab, sess.user),
        });
      } catch (err: any) {
        return res.status(500).json({ error: sanitizeErrorMessage(err) });
      }
    }
  );

  router.post("/cabinet/workspace/sync", requireAuth, async (req, res) => {
    try {
      const authSecret = runtimeConfig.getAuthSecret();
      const sess = (req as any).authSession as AuthenticatedSession;
      const payload = req.body?.cabinetWorkspace ?? req.body;
      if (
        !payload ||
        typeof payload !== "object" ||
        !Array.isArray(payload.dossiers) ||
        typeof payload.activeDossierId !== "string"
      ) {
        return res.status(400).json({
          error: "Payload cabinetWorkspace invalide (dossiers et activeDossierId requis).",
        });
      }

      const existing = await storageRegistry.repository.readAll();
      const existingCab = (existing.cabinetWorkspace || null) as CabinetWorkspaceState | null;

      let mergedDossiers: ClientDossierMeta[] = payload.dossiers;
      let mergedLedgers: Record<string, any> = payload.dossierLedgers || {};
      let mergedPolicy = payload.expensePolicy || DEFAULT_EXPENSE_POLICY;
      let mergedClaims: ExpenseClaim[] = [];
      let mergedComments: CollaborationComment[] = [];

      const existingTrail: AuditTrailEvent[] = Array.isArray(existingCab?.auditTrail)
        ? existingCab!.auditTrail
        : [];
      const hasClientAuditField = payload.auditTrail !== undefined;
      const incomingTrail: AuditTrailEvent[] = Array.isArray(payload.auditTrail)
        ? payload.auditTrail
        : [];

      if (!existingCab) {
        if (
          !hasPermission(sess.user.role, "dossiers:manage") &&
          !hasPermission(sess.user.role, "entries:write")
        ) {
          return res.status(403).json({
            error: `Accès refusé pour le rôle '${sess.user.role}' (initialisation de l'espace cabinet non autorisée).`,
          });
        }
        if (!userHasDossierAccess(sess.user, payload.activeDossierId, payload)) {
          return res.status(403).json({
            error: `Accès refusé au dossier '${payload.activeDossierId}'.`,
          });
        }
        if (Array.isArray(payload.expenseClaims) && payload.expenseClaims.length > 0) {
          return res.status(400).json({
            error:
              "Les notes de frais doivent être créées via /api/cabinet/expenses/save et non lors de la synchronisation globale.",
          });
        }
        if (hasClientAuditField && incomingTrail.length > 0) {
          return res.status(400).json({
            error: "Les événements d'audit doivent être créés exclusivement par le serveur.",
          });
        }
        const incomingComments = Array.isArray(payload.comments) ? payload.comments : [];
        mergedComments = incomingComments.map((c: any) => ({
          ...c,
          dossierId: c.dossierId || payload.activeDossierId || "dossier_primary",
          authorUsername: sess.user.username,
          authorRole: sess.user.role,
        }));
      } else {
        const isAccessible = (dId: string) => userHasDossierAccess(sess.user, dId, existingCab);
        const visibleBefore = filterCabinetWorkspaceForSession(existingCab, sess.user);

        if (!isAccessible(payload.activeDossierId)) {
          return res.status(403).json({
            error: `Accès refusé au dossier '${payload.activeDossierId}'.`,
          });
        }

        // 1. Merge visible dossiers while preserving hidden dossiers
        const hiddenDossiers = (existingCab.dossiers || []).filter((d) => !isAccessible(d.id));
        const hiddenDossierIds = new Set(hiddenDossiers.map((d) => String(d.id)));
        for (const incDossier of payload.dossiers) {
          if (incDossier?.id && hiddenDossierIds.has(String(incDossier.id))) {
            return res.status(403).json({
              error: `Accès refusé au dossier '${incDossier.id}'.`,
            });
          }
        }
        if (!stableJsonEqual(visibleBefore.dossiers, payload.dossiers)) {
          if (!hasPermission(sess.user.role, "dossiers:manage")) {
            return res.status(403).json({
              error: `Accès refusé pour le rôle '${sess.user.role}' (permission requise : dossiers:manage).`,
            });
          }
          mergedDossiers = [...payload.dossiers, ...hiddenDossiers];
        } else {
          mergedDossiers = existingCab.dossiers || [];
        }

        // 2. Merge accessible dossier ledgers while preserving hidden dossier ledgers
        const existingLedgers = existingCab.dossierLedgers || {};
        mergedLedgers = { ...existingLedgers };
        if (payload.dossierLedgers !== undefined) {
          if (!payload.dossierLedgers || typeof payload.dossierLedgers !== "object") {
            return res.status(400).json({ error: "Format dossierLedgers invalide." });
          }
          const incomingLedgers = payload.dossierLedgers as Record<string, any>;
          const canReadLedgers = hasPermission(sess.user.role, "entries:read");
          const canWriteLedgers = hasPermission(sess.user.role, "entries:write");

          for (const [dId, incLedger] of Object.entries(incomingLedgers)) {
            if (!isAccessible(dId)) {
              return res.status(403).json({
                error: `Accès refusé aux écritures du dossier '${dId}'.`,
              });
            }
            if (!canReadLedgers || !canWriteLedgers) {
              if (!stableJsonEqual(visibleBefore.dossierLedgers?.[dId], incLedger)) {
                return res.status(403).json({
                  error: `Accès refusé pour le rôle '${sess.user.role}' (permission requise : entries:write).`,
                });
              }
            } else if (!stableJsonEqual(existingLedgers[dId], incLedger)) {
              mergedLedgers[dId] = incLedger;
            }
          }

          if (canReadLedgers) {
            for (const visibleId of Object.keys(visibleBefore.dossierLedgers || {})) {
              if (!(visibleId in incomingLedgers)) {
                if (!canWriteLedgers) {
                  return res.status(403).json({
                    error: `Accès refusé pour le rôle '${sess.user.role}' (permission requise : entries:write).`,
                  });
                }
                delete mergedLedgers[visibleId];
              }
            }
          }
        }

        // 3. Expense policy changes require expenses:approve
        if (
          payload.expensePolicy !== undefined &&
          !stableJsonEqual(existingCab.expensePolicy, payload.expensePolicy)
        ) {
          if (!hasPermission(sess.user.role, "expenses:approve")) {
            return res.status(403).json({
              error: `Accès refusé pour le rôle '${sess.user.role}' (permission requise : expenses:approve).`,
            });
          }
          mergedPolicy = payload.expensePolicy;
        } else {
          mergedPolicy = existingCab.expensePolicy || DEFAULT_EXPENSE_POLICY;
        }

        // 4. Expense claims must only be modified via /api/cabinet/expenses/*; preserve hidden & visible stored claims
        if (payload.expenseClaims !== undefined) {
          if (!Array.isArray(payload.expenseClaims)) {
            return res.status(400).json({ error: "Format expenseClaims invalide." });
          }
          for (const c of payload.expenseClaims) {
            const cid = c?.dossierId || "dossier_primary";
            if (!isAccessible(cid)) {
              return res.status(403).json({
                error: `Accès refusé aux notes de frais du dossier '${cid}'.`,
              });
            }
          }
          if (!stableJsonEqual(visibleBefore.expenseClaims || [], payload.expenseClaims)) {
            return res.status(400).json({
              error:
                "Les notes de frais doivent être créées ou modifiées via /api/cabinet/expenses/save et /api/cabinet/expenses/transition.",
            });
          }
        }
        mergedClaims = Array.isArray(existingCab.expenseClaims) ? existingCab.expenseClaims : [];

        // 5. Merge visible comments while preserving hidden dossier comments
        const existingComments = Array.isArray(existingCab.comments) ? existingCab.comments : [];
        const hiddenComments = existingComments.filter(
          (c) => !isAccessible(c?.dossierId || "dossier_primary")
        );
        if (payload.comments !== undefined) {
          if (!Array.isArray(payload.comments)) {
            return res.status(400).json({ error: "Format comments invalide." });
          }
          const incomingComments = payload.comments;
          for (const c of incomingComments) {
            const cid = c?.dossierId || payload.activeDossierId || "dossier_primary";
            if (!isAccessible(cid)) {
              return res.status(403).json({
                error: `Accès refusé aux commentaires du dossier '${cid}'.`,
              });
            }
          }
          if (!stableJsonEqual(visibleBefore.comments || [], incomingComments)) {
            if (!hasPermission(sess.user.role, "comments:write")) {
              return res.status(403).json({
                error: `Accès refusé pour le rôle '${sess.user.role}' (permission requise : comments:write).`,
              });
            }
            const existingCommentMap = new Map(existingComments.map((c) => [c.id, c]));
            const normalizedVisibleComments = incomingComments.map((c: any) => {
              const prevC = existingCommentMap.get(c.id);
              if (!prevC) {
                return {
                  ...c,
                  dossierId: c.dossierId || payload.activeDossierId || "dossier_primary",
                  authorUsername: sess.user.username,
                  authorRole: sess.user.role,
                };
              }
              if (prevC.resolved !== Boolean(c.resolved)) {
                return {
                  ...prevC,
                  resolved: Boolean(c.resolved),
                  resolvedBy: c.resolved ? sess.user.username : undefined,
                  resolvedAt: c.resolved ? new Date().toISOString() : undefined,
                };
              }
              return prevC;
            });
            mergedComments = [...normalizedVisibleComments, ...hiddenComments];
          } else {
            mergedComments = existingComments;
          }
        } else {
          mergedComments = existingComments;
        }

        // 6. Enforce strict server-owned audit trail immutability against the user's visible slice
        if (hasClientAuditField) {
          if (!hasPermission(sess.user.role, "audit:read")) {
            if (incomingTrail.length > 0) {
              return res.status(400).json({
                error: "Les événements d'audit doivent être créés exclusivement par le serveur.",
              });
            }
          } else {
            const visibleAudit = visibleBefore.auditTrail || [];
            if (visibleAudit.length === existingTrail.length) {
              if (existingTrail.length > 0 && incomingTrail.length < existingTrail.length) {
                return res.status(409).json({
                  error:
                    "Violation d'immuabilité : la piste d'audit existante ne peut pas être tronquée.",
                });
              }
              if (incomingTrail.length > 0) {
                const incomingCheck = verifyServerAuditChain(incomingTrail, authSecret);
                if (!incomingCheck.intact) {
                  return res.status(400).json({
                    error: `Piste d'audit invalide : ${incomingCheck.reason || "chaîne ou signature altérée"}`,
                  });
                }
              }
              for (let i = 0; i < existingTrail.length; i++) {
                if (!incomingTrail[i] || !sameStoredAuditEvent(existingTrail[i], incomingTrail[i])) {
                  return res.status(409).json({
                    error: `Violation d'immuabilité : l'événement d'audit #${existingTrail[i].sequence} ne peut pas être modifié.`,
                  });
                }
              }
              if (incomingTrail.length > existingTrail.length) {
                return res.status(400).json({
                  error:
                    "Les événements d'audit doivent être créés exclusivement par le serveur.",
                });
              }
            } else {
              if (visibleAudit.length > 0 && incomingTrail.length < visibleAudit.length) {
                return res.status(409).json({
                  error:
                    "Violation d'immuabilité : la piste d'audit visible ne peut pas être tronquée.",
                });
              }
              for (let i = 0; i < visibleAudit.length; i++) {
                const incEv = incomingTrail[i];
                if (!incEv) {
                  return res.status(409).json({
                    error: `Violation d'immuabilité : l'événement d'audit #${visibleAudit[i].sequence} est manquant.`,
                  });
                }
                const {
                  eventHash,
                  hmacSignature: _hmac,
                  signatureVersion: _ver,
                  ...rest
                } = incEv;
                if (sha256Hex(canonicalAuditPayload(rest)) !== eventHash) {
                  return res.status(400).json({
                    error: `Piste d'audit invalide : altération de l'événement #${incEv.sequence}.`,
                  });
                }
                if (!sameStoredAuditEvent(visibleAudit[i], incEv)) {
                  return res.status(409).json({
                    error: `Violation d'immuabilité : l'événement d'audit #${visibleAudit[i].sequence} ne peut pas être modifié.`,
                  });
                }
              }
              if (incomingTrail.length > visibleAudit.length) {
                return res.status(400).json({
                  error:
                    "Les événements d'audit doivent être créés exclusivement par le serveur.",
                });
              }
            }
          }
        }
      }

      let nextTrail = ensureMigratedTrailForServerWrite(
        existingTrail,
        sess.user.username,
        authSecret,
        existingCab?.activeDossierId || payload.activeDossierId
      );

      const existingComments = Array.isArray(existingCab?.comments) ? existingCab!.comments : [];
      const existingCommentMap = new Map(existingComments.map((c) => [c.id, c]));

      if (!existingCab) {
        const primaryDossier = mergedDossiers[0];
        nextTrail = appendServerAuditEvent(
          nextTrail,
          {
            dossierId: primaryDossier?.id || payload.activeDossierId || "dossier_primary",
            entityType: "dossier",
            entityId: primaryDossier?.id || payload.activeDossierId || "dossier_primary",
            entityLabel: primaryDossier?.name || "Dossier Principal",
            action: "created",
            actorUsername: sess.user.username,
            actorRole: sess.user.role,
            note: "Initialisation de l'espace cabinet et de la piste d'audit HMAC-SHA256.",
          },
          authSecret
        );
        for (const extraDossier of mergedDossiers.slice(1)) {
          nextTrail = appendServerAuditEvent(
            nextTrail,
            {
              dossierId: extraDossier.id,
              entityType: "dossier",
              entityId: extraDossier.id,
              entityLabel: `${extraDossier.code || ""} · ${extraDossier.name || extraDossier.id}`,
              action: "created",
              actorUsername: sess.user.username,
              actorRole: sess.user.role,
              note: `Création du dossier client isolé ${extraDossier.name || extraDossier.id}.`,
            },
            authSecret
          );
        }
      } else {
        // Dossier creations & status changes
        const prevDossiersMap = new Map((existingCab.dossiers || []).map((d) => [d.id, d]));
        for (const d of mergedDossiers) {
          const prevD = prevDossiersMap.get(d.id);
          if (!prevD) {
            nextTrail = appendServerAuditEvent(
              nextTrail,
              {
                dossierId: d.id,
                entityType: "dossier",
                entityId: d.id,
                entityLabel: `${d.code || ""} · ${d.name || d.id}`,
                action: "created",
                actorUsername: sess.user.username,
                actorRole: sess.user.role,
                note: `Création du dossier client isolé ${d.code || d.id} (${d.name}).`,
              },
              authSecret
            );
          } else if (prevD.status !== d.status) {
            nextTrail = appendServerAuditEvent(
              nextTrail,
              {
                dossierId: d.id,
                entityType: "dossier",
                entityId: d.id,
                entityLabel: d.name || d.id,
                action: "updated",
                actorUsername: sess.user.username,
                actorRole: sess.user.role,
                fieldChanges: [{ field: "status", before: prevD.status, after: d.status }],
              },
              authSecret
            );
          }
        }

        // Active dossier switch (only if user switches to a different accessible dossier)
        if (existingCab.activeDossierId !== payload.activeDossierId) {
          const targetMeta = mergedDossiers.find((d) => d.id === payload.activeDossierId);
          nextTrail = appendServerAuditEvent(
            nextTrail,
            {
              dossierId: payload.activeDossierId,
              entityType: "dossier",
              entityId: payload.activeDossierId,
              entityLabel: targetMeta
                ? `${targetMeta.code} · ${targetMeta.name}`
                : payload.activeDossierId,
              action: "switched_dossier",
              actorUsername: sess.user.username,
              actorRole: sess.user.role,
              fieldChanges: [
                {
                  field: "activeDossierId",
                  before: existingCab.activeDossierId,
                  after: payload.activeDossierId,
                },
              ],
            },
            authSecret
          );
        }

        // Expense policy changes
        if (!stableJsonEqual(existingCab.expensePolicy, mergedPolicy)) {
          nextTrail = appendServerAuditEvent(
            nextTrail,
            {
              dossierId: payload.activeDossierId,
              entityType: "settings",
              entityId: "expense_policy",
              entityLabel: "Barèmes & politique notes de frais",
              action: "updated",
              actorUsername: sess.user.username,
              actorRole: sess.user.role,
              fieldChanges: computeFieldChanges(
                existingCab.expensePolicy as any,
                mergedPolicy,
                [
                  "mileageRateDzdPerKm",
                  "dailyPerDiemMealDzd",
                  "dailyLodgingCapDzd",
                  "cashPaymentCeilingDzd",
                ]
              ),
            },
            authSecret
          );
        }

        // Comments additions & resolve toggles
        for (const nc of mergedComments) {
          const prevC = existingCommentMap.get(nc.id);
          if (!prevC) {
            nextTrail = appendServerAuditEvent(
              nextTrail,
              {
                dossierId: nc.dossierId || payload.activeDossierId,
                entityType: "comment",
                entityId: nc.id,
                entityLabel: nc.targetLabel || nc.targetId,
                action: "commented",
                actorUsername: sess.user.username,
                actorRole: sess.user.role,
                note: `Commentaire sur ${nc.targetType} : "${String(nc.message || "").slice(0, 80)}"`,
              },
              authSecret
            );
          } else if (prevC.resolved !== nc.resolved) {
            nextTrail = appendServerAuditEvent(
              nextTrail,
              {
                dossierId: nc.dossierId || payload.activeDossierId,
                entityType: "comment",
                entityId: nc.id,
                entityLabel: nc.targetLabel || nc.targetId,
                action: "resolved_comment",
                actorUsername: sess.user.username,
                actorRole: sess.user.role,
                fieldChanges: [
                  {
                    field: "resolved",
                    before: String(prevC.resolved),
                    after: String(nc.resolved),
                  },
                ],
              },
              authSecret
            );
          }
        }

        // Diff journal entries per merged dossier ledger
        const prevLedgers = existingCab.dossierLedgers || {};
        for (const dId of new Set([...Object.keys(prevLedgers), ...Object.keys(mergedLedgers)])) {
          const prevEntries = Array.isArray(prevLedgers[dId]?.entries)
            ? prevLedgers[dId].entries
            : [];
          const nextEntries = Array.isArray(mergedLedgers[dId]?.entries)
            ? mergedLedgers[dId].entries
            : [];
          const prevMap = new Map(prevEntries.map((e: any) => [e.id, e]));
          const nextMap = new Map(nextEntries.map((e: any) => [e.id, e]));

          for (const ne of nextEntries) {
            const pe = prevMap.get(ne.id);
            if (!pe) {
              nextTrail = appendServerAuditEvent(
                nextTrail,
                {
                  dossierId: dId,
                  entityType: "entry",
                  entityId: ne.id,
                  entityLabel: ne.description,
                  action: "confirmed",
                  actorUsername: sess.user.username,
                  actorRole: sess.user.role,
                  fieldChanges: [
                    {
                      field: "journalCode",
                      before: "",
                      after: `${ne.journalCode || "O"}${ne.folioNumber ? ` · F${ne.folioNumber}` : ""}`,
                    },
                  ],
                },
                authSecret
              );
            } else {
              const entryChanges = computeFieldChanges(pe, ne, [
                "date",
                "description",
                "documentId",
                "status",
                "folioNumber",
              ]);
              if (entryChanges.length > 0 || !stableJsonEqual(pe.lines, ne.lines)) {
                nextTrail = appendServerAuditEvent(
                  nextTrail,
                  {
                    dossierId: dId,
                    entityType: "entry",
                    entityId: ne.id,
                    entityLabel: ne.description,
                    action: "updated",
                    actorUsername: sess.user.username,
                    actorRole: sess.user.role,
                    fieldChanges: entryChanges,
                  },
                  authSecret
                );
              }
            }
          }

          for (const pe of prevEntries) {
            if (!nextMap.has(pe.id)) {
              nextTrail = appendServerAuditEvent(
                nextTrail,
                {
                  dossierId: dId,
                  entityType: "entry",
                  entityId: pe.id,
                  entityLabel: pe.description,
                  action: "deleted",
                  actorUsername: sess.user.username,
                  actorRole: sess.user.role,
                  note: `Suppression écriture du ${pe.date || ""}.`,
                },
                authSecret
              );
            }
          }
        }
      }

      const nextCab: CabinetWorkspaceState = {
        activeDossierId: payload.activeDossierId,
        dossiers: mergedDossiers,
        dossierLedgers: mergedLedgers,
        expensePolicy: mergedPolicy,
        expenseClaims: mergedClaims,
        comments: mergedComments,
        auditTrail: nextTrail,
      };

      await storageRegistry.repository.syncState({ cabinetWorkspace: nextCab });
      return res.json({
        ok: true,
        cabinetWorkspace: filterCabinetWorkspaceForSession(nextCab, sess.user),
      });
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  router.post(
    "/cabinet/expenses/policy-check",
    requireAnyCapability(["expenses:submit", "expenses:approve"]),
    async (req, res) => {
      try {
        const { claim, policy } = req.body || {};
        if (!claim || typeof claim !== "object") {
          return res.status(400).json({ error: "Objet note de frais requis." });
        }
        const result = evaluateExpensePolicy(claim, policy || DEFAULT_EXPENSE_POLICY);
        return res.json(result);
      } catch (err: any) {
        return res.status(500).json({ error: sanitizeErrorMessage(err) });
      }
    }
  );

  router.post(
    "/cabinet/expenses/save",
    requireAnyCapability(["expenses:submit", "expenses:approve"]),
    async (req, res) => {
      try {
        const authSecret = runtimeConfig.getAuthSecret();
        const sess = (req as any).authSession as AuthenticatedSession;
        const { claim: inputClaim, submitImmediately = true } = req.body || {};
        if (!inputClaim || typeof inputClaim !== "object" || !inputClaim.id) {
          return res.status(400).json({ error: "Données de note de frais invalides (id requis)." });
        }

        const store = await storageRegistry.repository.readAll();
        let cab = (store.cabinetWorkspace || null) as CabinetWorkspaceState | null;
        const dossierId = String(
          inputClaim.dossierId || req.headers["x-dossier-id"] || cab?.activeDossierId || "dossier_primary"
        ).trim();

        if (!userHasDossierAccess(sess.user, dossierId, cab)) {
          return res.status(403).json({ error: `Accès refusé au dossier '${dossierId}'.` });
        }

        if (!cab) {
          const fallbackCompany = store.company || {
            name: "Dossier Principal",
            address: "Alger, Algérie",
            rc: "",
            nif: "",
            ai: "",
            nis: "",
            fiscalYear: String(new Date().getFullYear()),
          };
          cab = {
            activeDossierId: "dossier_primary",
            dossiers: [
              {
                id: "dossier_primary",
                code: "DOS-001",
                name: fallbackCompany.name || "Dossier Principal",
                nif: fallbackCompany.nif,
                sector: "Principal · SCF",
                fiscalYear: fallbackCompany.fiscalYear || "2024",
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
                company: fallbackCompany,
              },
            },
            expensePolicy: DEFAULT_EXPENSE_POLICY,
            expenseClaims: [],
            comments: [],
            auditTrail: appendServerAuditEvent(
              [],
              {
                dossierId: "dossier_primary",
                entityType: "dossier",
                entityId: "dossier_primary",
                entityLabel: fallbackCompany.name || "Dossier Principal",
                action: "created",
                actorUsername: sess.user.username,
                actorRole: sess.user.role,
                note: "Initialisation automatique de l'espace cabinet HMAC-SHA256.",
              },
              authSecret
            ),
          };
        }

        const claims = Array.isArray(cab.expenseClaims) ? cab.expenseClaims : [];
        const existingIdx = claims.findIndex((c) => c.id === String(inputClaim.id));
        const existingClaim = existingIdx >= 0 ? claims[existingIdx] : null;
        if (existingClaim) {
          if (existingClaim.status !== "draft") {
            return res.status(400).json({
              error:
                "Seul un brouillon de note de frais peut être modifié directement ; utilisez /api/cabinet/expenses/transition pour changer son statut.",
            });
          }
          if (
            existingClaim.createdBy.toLowerCase() !== sess.user.username.toLowerCase() &&
            !hasPermission(sess.user.role, "expenses:approve")
          ) {
            return res.status(403).json({ error: "Accès refusé à cette note de frais." });
          }
        }

        const serverPolicy = cab.expensePolicy || DEFAULT_EXPENSE_POLICY;
        const expenseMode =
          inputClaim.expenseMode === "mileage" || inputClaim.expenseMode === "per_diem"
            ? inputClaim.expenseMode
            : "receipt";
        const category = inputClaim.category || "other";
        const amounts = computeClaimAmounts(
          {
            expenseMode,
            distanceKm: inputClaim.distanceKm,
            daysCount: inputClaim.daysCount,
            amountHt: inputClaim.amountHt,
            tvaAmount: inputClaim.tvaAmount,
            category,
          },
          serverPolicy
        );

        const now = new Date().toISOString();
        const baseClaim = {
          id: String(inputClaim.id),
          dossierId: existingClaim ? existingClaim.dossierId : dossierId,
          employeeId: inputClaim.employeeId ? String(inputClaim.employeeId) : undefined,
          employeeName: String(inputClaim.employeeName || sess.user.username).trim(),
          department: inputClaim.department ? String(inputClaim.department).trim() : undefined,
          title: String(inputClaim.title || "").trim(),
          date: String(inputClaim.date || now.slice(0, 10)),
          category,
          expenseMode,
          distanceKm: expenseMode === "mileage" ? Number(inputClaim.distanceKm) || 0 : undefined,
          mileageRateDzd: amounts.mileageRateDzd,
          daysCount:
            expenseMode === "per_diem" || category === "lodging"
              ? Number(inputClaim.daysCount) || 1
              : undefined,
          perDiemRateDzd: amounts.perDiemRateDzd,
          amountHt: amounts.amountHt,
          tvaAmount: amounts.tvaAmount,
          amountTtc: amounts.amountTtc,
          tvaRecoverable: Boolean(inputClaim.tvaRecoverable),
          paymentMethod:
            inputClaim.paymentMethod === "cash" || inputClaim.paymentMethod === "company_card"
              ? inputClaim.paymentMethod
              : "personal_card",
          merchant: inputClaim.merchant ? String(inputClaim.merchant).trim() : undefined,
          notes: inputClaim.notes ? String(inputClaim.notes).trim() : undefined,
          documentId: inputClaim.documentId ? String(inputClaim.documentId) : undefined,
          documentFileName: inputClaim.documentFileName
            ? String(inputClaim.documentFileName)
            : undefined,
        };

        const policyCheck = evaluateExpensePolicy(baseClaim, serverPolicy);
        if (submitImmediately && policyCheck.hasBlocking) {
          return res.status(400).json({
            error: "Corrigez les anomalies bloquantes avant soumission.",
            policyCheck,
          });
        }

        const nextStatus = !submitImmediately
          ? "draft"
          : policyCheck.compliant
          ? "submitted"
          : "policy_flagged";

        const savedClaim: ExpenseClaim = {
          ...baseClaim,
          policyCheck,
          status: nextStatus,
          submittedAt: submitImmediately ? now : undefined,
          createdBy: existingClaim ? existingClaim.createdBy : sess.user.username,
          createdAt: existingClaim ? existingClaim.createdAt : now,
          updatedAt: now,
        };

        const baseTrail = ensureMigratedTrailForServerWrite(
          Array.isArray(cab.auditTrail) ? cab.auditTrail : [],
          sess.user.username,
          authSecret,
          savedClaim.dossierId
        );
        const nextTrail = appendServerAuditEvent(
          baseTrail,
          {
            dossierId: savedClaim.dossierId,
            entityType: "expense",
            entityId: savedClaim.id,
            entityLabel: `${savedClaim.employeeName} · ${savedClaim.title}`,
            action: existingClaim ? "updated" : "created",
            actorUsername: sess.user.username,
            actorRole: sess.user.role,
            note: `Montant ${savedClaim.amountTtc} DZD (${savedClaim.status})`,
          },
          authSecret
        );

        const nextClaims = existingClaim
          ? claims.map((c) => (c.id === savedClaim.id ? savedClaim : c))
          : [savedClaim, ...claims];

        const nextCab: CabinetWorkspaceState = {
          ...cab,
          expenseClaims: nextClaims,
          auditTrail: nextTrail,
        };

        await storageRegistry.repository.syncState({ cabinetWorkspace: nextCab });

        return res.status(existingClaim ? 200 : 201).json({
          ok: true,
          claim: savedClaim,
          latestAuditEvent: nextTrail[nextTrail.length - 1],
          cabinetWorkspace: filterCabinetWorkspaceForSession(nextCab, sess.user),
        });
      } catch (err: any) {
        return res.status(500).json({ error: sanitizeErrorMessage(err) });
      }
    }
  );

  router.post(
    "/cabinet/expenses/transition",
    requireAnyCapability(["expenses:submit", "expenses:approve", "expenses:post"]),
    async (req, res) => {
      try {
        const authSecret = runtimeConfig.getAuthSecret();
        const sess = (req as any).authSession as AuthenticatedSession;
        const {
          claimId: rawClaimId,
          claim: bodyClaim,
          nextStatus,
          rejectionReason,
          reimbursementRef,
          postedEntryId,
        } = req.body || {};
        const claimId = String(rawClaimId || bodyClaim?.id || "").trim();
        if (!claimId || !nextStatus) {
          return res.status(400).json({ error: "Paramètres claimId et nextStatus requis." });
        }

        const store = await storageRegistry.repository.readAll();
        const cab = (store.cabinetWorkspace || null) as CabinetWorkspaceState | null;
        const claims = Array.isArray(cab?.expenseClaims) ? cab!.expenseClaims : [];
        const storedClaim = claims.find((c) => c.id === claimId);
        if (!storedClaim || !cab) {
          return res.status(404).json({ error: "Note de frais introuvable dans le stockage." });
        }

        const targetDossier = String(storedClaim.dossierId || "dossier_primary");
        if (!userHasDossierAccess(sess.user, targetDossier, cab)) {
          return res.status(403).json({ error: `Accès refusé au dossier '${targetDossier}'.` });
        }

        if (
          (nextStatus === "submitted" || nextStatus === "policy_flagged") &&
          (storedClaim.createdBy || "").toLowerCase() !== sess.user.username.toLowerCase() &&
          !hasPermission(sess.user.role, "expenses:approve")
        ) {
          return res.status(403).json({
            error: "Seul le propriétaire ou un approbateur peut soumettre cette note de frais.",
          });
        }

        const resTrans = transitionExpenseClaimStatus(
          storedClaim,
          nextStatus,
          sess.user.username,
          sess.user.role,
          { rejectionReason, reimbursementRef, postedEntryId }
        );
        if (resTrans.ok === false && "error" in resTrans) {
          const isPermissionError = /rôle ne permet|permission.*requise/i.test(resTrans.error);
          return res.status(isPermissionError ? 403 : 400).json({ error: resTrans.error });
        }
        if ("updated" in resTrans) {
          const currentTrail = ensureMigratedTrailForServerWrite(
            Array.isArray(cab.auditTrail) ? cab.auditTrail : [],
            sess.user.username,
            authSecret,
            targetDossier
          );
          const nextTrail = appendServerAuditEvent(
            currentTrail,
            {
              dossierId: resTrans.updated.dossierId || "dossier_primary",
              entityType: "expense",
              entityId: resTrans.updated.id,
              entityLabel: resTrans.updated.title,
              action:
                nextStatus === "approved"
                  ? "approved"
                  : nextStatus === "rejected"
                  ? "rejected"
                  : nextStatus === "reimbursed"
                  ? "reimbursed"
                  : nextStatus === "posted_scf"
                  ? "posted_scf"
                  : "updated",
              actorUsername: sess.user.username,
              actorRole: sess.user.role,
              fieldChanges: computeFieldChanges(storedClaim, resTrans.updated, [
                "status",
                "rejectionReason",
                "reimbursementRef",
                "postedEntryId",
              ]),
              note: `Transition serveur vérifiée (${sess.user.role}) -> ${resTrans.updated.status}`,
            },
            authSecret
          );

          const nextCab: CabinetWorkspaceState = {
            ...cab,
            expenseClaims: claims.map((c) => (c.id === claimId ? resTrans.updated : c)),
            auditTrail: nextTrail,
          };
          await storageRegistry.repository.syncState({ cabinetWorkspace: nextCab });

          return res.json({
            ok: true,
            claim: resTrans.updated,
            latestAuditEvent: nextTrail[nextTrail.length - 1],
            cabinetWorkspace: filterCabinetWorkspaceForSession(nextCab, sess.user),
          });
        }
        return res.status(400).json({ error: "Transition invalide." });
      } catch (err: any) {
        return res.status(500).json({ error: sanitizeErrorMessage(err) });
      }
    }
  );

  router.get("/cabinet/audit/verify", requireCapability("audit:read"), async (req, res) => {
    try {
      const authSecret = runtimeConfig.getAuthSecret();
      const sess = (req as any).authSession as AuthenticatedSession;
      const store = await storageRegistry.repository.readAll();
      const dossierId = resolveRequestedDossierId(req);
      if (
        (req.headers["x-dossier-id"] || req.query?.dossierId) &&
        !userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)
      ) {
        return res.status(403).json({ error: `Accès refusé au dossier '${dossierId}'.` });
      }

      const trail = Array.isArray(store.cabinetWorkspace?.auditTrail)
        ? store.cabinetWorkspace.auditTrail
        : [];
      const report = verifyServerAuditChain(trail, authSecret);
      return res.json({ ...report, checkedAt: new Date().toISOString() });
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  router.post("/cabinet/audit/migrate", requireAdminAuth, async (req, res) => {
    try {
      const authSecret = runtimeConfig.getAuthSecret();
      const sess = (req as any).authSession as AuthenticatedSession;
      const store = await storageRegistry.repository.readAll();
      const cab = (store.cabinetWorkspace || null) as CabinetWorkspaceState | null;
      if (!cab) {
        return res.status(404).json({ error: "Aucun espace cabinet stocké à migrer." });
      }
      const trail = Array.isArray(cab.auditTrail) ? cab.auditTrail : [];
      const result = migrateAuditTrailToHmac(
        trail,
        sess.user.username,
        authSecret,
        cab.activeDossierId || "dossier_primary"
      );
      if (result.migrated) {
        await storageRegistry.repository.syncState({
          cabinetWorkspace: {
            ...cab,
            auditTrail: result.trail,
          },
        });
      }
      return res.json({
        ok: true,
        migrated: result.migrated,
        verification: result.verification,
        auditTrail: result.trail,
      });
    } catch (err: any) {
      return res.status(400).json({ error: sanitizeErrorMessage(err) });
    }
  });

  router.get("/cabinet/rbac/me", requireAuth, async (req, res) => {
    const sess = (req as any).authSession;
    let allowedDossiers: string[] = sess.user.role === "admin" ? ["*"] : ["dossier_primary"];
    try {
      const store = await storageRegistry.repository.readAll();
      allowedDossiers = getAuthorizedDossierIds(sess.user, store.cabinetWorkspace);
    } catch {
      // Ignore storage read error
    }
    return res.json({
      authenticated: true,
      user: {
        ...sess.user,
        allowedDossiers,
      },
      allowedDossiers,
      canApproveExpenses: hasPermission(sess.user.role, "expenses:approve"),
      canManageDossiers: hasPermission(sess.user.role, "dossiers:manage"),
      canConfigureAi: hasPermission(sess.user.role, "settings:ai"),
    });
  });

  return router;
}
