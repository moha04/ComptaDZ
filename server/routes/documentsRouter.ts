import crypto from "crypto";
import express from "express";
import { appendServerAuditEvent } from "../auth/auditSigner";
import {
  AuthenticatedSession,
  requireAnyCapability,
  requireCapability,
  resolveRequestedDossierId,
  userHasDossierAccess,
} from "../auth/sessionAuth";
import { runtimeConfig, sanitizeErrorMessage } from "../config/runtimeConfig";
import { parseDocumentBuffer } from "../processing/documentParsers";
import {
  buildContentDispositionHeader,
  detectAllowedVaultFileType,
} from "../processing/fileTypeDetector";
import { storageRegistry } from "../storage/storageFactory";
import { hasPermission } from "../../utils/governanceEngine";
import { ensureMigratedTrailForServerWrite, sanitizeFileName } from "./routerHelpers";

export function createDocumentsRouter(): express.Router {
  const router = express.Router();

  // Document Vault: Store Justifying Document via Storage Adapter with SHA-256 Checksum
  router.post(
    "/documents",
    requireAnyCapability(["entries:write", "expenses:submit"]),
    async (req, res) => {
      try {
        const sess = (req as any).authSession as AuthenticatedSession;
        const {
          fileName = "justificatif.bin",
          data,
          sourceType = "ocr",
          extractedText = "",
          parsedMarkdown = "",
          documentMetadata = null,
          purpose,
        } = req.body || {};

        // Non-accounting expense submitters (client / employee) may only upload expense receipts
        if (!hasPermission(sess.user.role, "entries:write") && purpose !== "expense_receipt") {
          return res.status(403).json({
            error: `Accès refusé pour le rôle '${sess.user.role}' (permission requise : entries:write).`,
          });
        }

        const dossierId = resolveRequestedDossierId(req);
        const store = await storageRegistry.repository.readAll();
        if (!userHasDossierAccess(sess.user, dossierId, store.cabinetWorkspace)) {
          return res.status(403).json({
            error: `Accès refusé au dossier '${dossierId}'.`,
          });
        }

        if (!data || typeof data !== "string") {
          return res.status(400).json({ error: "Missing base64 file data." });
        }

        const buffer = Buffer.from(data, "base64");
        const detected = detectAllowedVaultFileType(buffer);
        if (!detected) {
          return res.status(400).json({
            error:
              "Format de fichier refusé par inspection du contenu. Seuls PDF, PNG, JPEG, WEBP, XLSX et DOCX sont autorisés dans le coffre.",
          });
        }

        const id = `doc_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
        const safeName = sanitizeFileName(fileName);
        const storedFileName = `${id}_${safeName}`;
        const canonicalMimeType = detected.mimeType;

        const blobRes = await storageRegistry.blobStorage.saveFile(
          storedFileName,
          buffer,
          canonicalMimeType
        );

        const docRecord = {
          id,
          fileName,
          storedFileName,
          mimeType: canonicalMimeType,
          sizeBytes: blobRes.sizeBytes,
          sha256: blobRes.sha256,
          sourceType,
          uploadedAt: new Date().toISOString(),
          verificationStatus: "pending",
          extractedText: extractedText || undefined,
          parsedMarkdown: parsedMarkdown || undefined,
          documentMetadata: documentMetadata || undefined,
          fileUrl: `/api/documents/${id}/file`,
          dossierId,
          uploadedBy: sess.user.username,
        };

        await storageRegistry.repository.addDocument(docRecord);

        if (store.cabinetWorkspace) {
          const authSecret = runtimeConfig.getAuthSecret();
          const currentTrail = ensureMigratedTrailForServerWrite(
            Array.isArray(store.cabinetWorkspace.auditTrail)
              ? store.cabinetWorkspace.auditTrail
              : [],
            sess.user.username,
            authSecret,
            dossierId
          );
          const nextTrail = appendServerAuditEvent(
            currentTrail,
            {
              dossierId,
              entityType: "document",
              entityId: docRecord.id,
              entityLabel: docRecord.fileName,
              action: "created",
              actorUsername: sess.user.username,
              actorRole: sess.user.role,
              note: `Archivage coffre (${detected.kind.toUpperCase()}, SHA-256 ${blobRes.sha256.slice(0, 12)})`,
            },
            authSecret
          );
          await storageRegistry.repository.syncState({
            cabinetWorkspace: {
              ...store.cabinetWorkspace,
              auditTrail: nextTrail,
            },
          });
        }

        return res.status(201).json(docRecord);
      } catch (err: any) {
        console.error("Failed to store document:", sanitizeErrorMessage(err));
        return res.status(500).json({ error: sanitizeErrorMessage(err) });
      }
    }
  );

  router.get("/documents", requireCapability("entries:read"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const store = await storageRegistry.repository.readAll();
      const requestedDossier =
        req.headers["x-dossier-id"] || req.query?.dossierId
          ? resolveRequestedDossierId(req)
          : null;

      if (
        requestedDossier &&
        !userHasDossierAccess(sess.user, requestedDossier, store.cabinetWorkspace)
      ) {
        return res.status(403).json({
          error: `Accès refusé au dossier '${requestedDossier}'.`,
        });
      }

      const docs = await storageRegistry.repository.listDocuments();
      const filtered = docs.filter((doc: any) => {
        const docDossier = doc?.dossierId || "dossier_primary";
        if (requestedDossier && docDossier !== requestedDossier) return false;
        return userHasDossierAccess(sess.user, docDossier, store.cabinetWorkspace);
      });
      return res.json(filtered);
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  router.get(
    "/documents/:id/file",
    requireAnyCapability(["entries:read", "expenses:submit"]),
    async (req, res) => {
      try {
        const sess = (req as any).authSession as AuthenticatedSession;
        const doc = await storageRegistry.repository.getDocumentById(String(req.params.id));
        if (!doc) {
          return res.status(404).json({ error: "Document not found." });
        }

        const store = await storageRegistry.repository.readAll();
        const docDossier = doc.dossierId || "dossier_primary";
        if (!userHasDossierAccess(sess.user, docDossier, store.cabinetWorkspace)) {
          return res.status(403).json({
            error: `Accès refusé au document du dossier '${docDossier}'.`,
          });
        }

        // Employees without entries:read may only download receipts they uploaded or own via an expense claim
        if (!hasPermission(sess.user.role, "entries:read")) {
          const usernameLower = sess.user.username.toLowerCase();
          const isUploader = (doc.uploadedBy || "").toLowerCase() === usernameLower;
          const ownsClaim = (store.cabinetWorkspace?.expenseClaims || []).some(
            (c: any) =>
              c?.documentId === doc.id &&
              (c?.createdBy || "").toLowerCase() === usernameLower
          );
          if (!isUploader && !ownsClaim) {
            return res.status(403).json({ error: "Accès refusé à cette pièce justificative." });
          }
        }

        const buffer = await storageRegistry.blobStorage.readFile(doc.storedFileName);
        if (!buffer) {
          return res.status(404).json({ error: "Stored document file missing." });
        }

        const detected = detectAllowedVaultFileType(buffer);
        const contentType = detected ? detected.mimeType : "application/octet-stream";
        const dispositionType: "inline" | "attachment" =
          !detected || detected.isOffice ? "attachment" : "inline";

        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("Content-Type", contentType);
        res.setHeader(
          "Content-Disposition",
          buildContentDispositionHeader(dispositionType, doc.fileName)
        );
        return res.send(buffer);
      } catch (err: any) {
        return res.status(500).json({ error: sanitizeErrorMessage(err) });
      }
    }
  );

  router.get(
    "/documents/:id/verify-integrity",
    requireCapability("entries:approve"),
    async (req, res) => {
      try {
        const sess = (req as any).authSession as AuthenticatedSession;
        const doc = await storageRegistry.repository.getDocumentById(String(req.params.id));
        if (!doc) {
          return res.status(404).json({ error: "Document not found." });
        }

        const store = await storageRegistry.repository.readAll();
        const docDossier = doc.dossierId || "dossier_primary";
        if (!userHasDossierAccess(sess.user, docDossier, store.cabinetWorkspace)) {
          return res.status(403).json({
            error: `Accès refusé au dossier '${docDossier}'.`,
          });
        }

        const buffer = await storageRegistry.blobStorage.readFile(doc.storedFileName);
        const existsOnDisk = buffer !== null;
        const actualSha256 = buffer
          ? crypto.createHash("sha256").update(buffer).digest("hex")
          : null;

        return res.json({
          id: doc.id,
          existsOnDisk,
          expectedSha256: doc.sha256,
          actualSha256,
          intact: existsOnDisk && actualSha256 === doc.sha256,
          checkedAt: new Date().toISOString(),
        });
      } catch (err: any) {
        return res.status(500).json({ error: sanitizeErrorMessage(err) });
      }
    }
  );

  router.patch("/documents/:id/verify", requireCapability("entries:approve"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const docId = String(req.params.id);
      const existingDoc = await storageRegistry.repository.getDocumentById(docId);
      if (!existingDoc) {
        return res.status(404).json({ error: "Document not found." });
      }

      const store = await storageRegistry.repository.readAll();
      const docDossier = existingDoc.dossierId || "dossier_primary";
      if (!userHasDossierAccess(sess.user, docDossier, store.cabinetWorkspace)) {
        return res.status(403).json({
          error: `Accès refusé au dossier '${docDossier}'.`,
        });
      }

      const {
        verificationStatus = "verified",
        verificationNote = "",
        extractedText,
        parsedMarkdown,
        documentMetadata,
      } = req.body || {};

      // Always take verifiedBy from the authenticated session, never from req.body
      const updated = await storageRegistry.repository.updateDocument(docId, {
        verificationStatus,
        verifiedAt: new Date().toISOString(),
        verifiedBy: sess.user.username,
        verificationNote,
        ...(extractedText !== undefined ? { extractedText } : {}),
        ...(parsedMarkdown !== undefined ? { parsedMarkdown } : {}),
        ...(documentMetadata !== undefined ? { documentMetadata } : {}),
      });

      if (!updated) {
        return res.status(404).json({ error: "Document not found." });
      }

      if (store.cabinetWorkspace) {
        const authSecret = runtimeConfig.getAuthSecret();
        const currentTrail = ensureMigratedTrailForServerWrite(
          Array.isArray(store.cabinetWorkspace.auditTrail)
            ? store.cabinetWorkspace.auditTrail
            : [],
          sess.user.username,
          authSecret,
          docDossier
        );
        const nextTrail = appendServerAuditEvent(
          currentTrail,
          {
            dossierId: docDossier,
            entityType: "document",
            entityId: updated.id,
            entityLabel: updated.fileName,
            action: verificationStatus === "verified" ? "confirmed" : "updated",
            actorUsername: sess.user.username,
            actorRole: sess.user.role,
            fieldChanges: [
              {
                field: "verificationStatus",
                before: existingDoc.verificationStatus || "pending",
                after: String(verificationStatus),
              },
            ],
            note: verificationNote ? String(verificationNote) : undefined,
          },
          authSecret
        );
        await storageRegistry.repository.syncState({
          cabinetWorkspace: {
            ...store.cabinetWorkspace,
            auditTrail: nextTrail,
          },
        });
      }

      return res.json(updated);
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  router.delete("/documents/:id", requireCapability("entries:write"), async (req, res) => {
    try {
      const sess = (req as any).authSession as AuthenticatedSession;
      const doc = await storageRegistry.repository.getDocumentById(String(req.params.id));
      if (!doc) {
        return res.status(404).json({ error: "Document not found." });
      }

      const store = await storageRegistry.repository.readAll();
      const docDossier = doc.dossierId || "dossier_primary";
      if (!userHasDossierAccess(sess.user, docDossier, store.cabinetWorkspace)) {
        return res.status(403).json({
          error: `Accès refusé au dossier '${docDossier}'.`,
        });
      }

      await storageRegistry.blobStorage.deleteFile(doc.storedFileName);
      await storageRegistry.repository.deleteDocument(doc.id);

      if (store.cabinetWorkspace) {
        const authSecret = runtimeConfig.getAuthSecret();
        const currentTrail = ensureMigratedTrailForServerWrite(
          Array.isArray(store.cabinetWorkspace.auditTrail)
            ? store.cabinetWorkspace.auditTrail
            : [],
          sess.user.username,
          authSecret,
          docDossier
        );
        const nextTrail = appendServerAuditEvent(
          currentTrail,
          {
            dossierId: docDossier,
            entityType: "document",
            entityId: doc.id,
            entityLabel: doc.fileName,
            action: "deleted",
            actorUsername: sess.user.username,
            actorRole: sess.user.role,
            note: `Suppression pièce justificative (${doc.fileName}).`,
          },
          authSecret
        );
        await storageRegistry.repository.syncState({
          cabinetWorkspace: {
            ...store.cabinetWorkspace,
            auditTrail: nextTrail,
          },
        });
      }

      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ error: sanitizeErrorMessage(err) });
    }
  });

  // Unified PDF / Excel / Word structured document parser
  router.post(
    "/parse-document",
    requireAnyCapability(["entries:write", "expenses:submit"]),
    async (req, res) => {
      try {
        const { data, fileName = "", mimeType = "" } = req.body || {};
        if (!data) {
          return res.status(400).json({ error: "Missing base64 file data." });
        }
        const buffer = Buffer.from(data, "base64");
        const parsed = await parseDocumentBuffer(buffer, fileName, mimeType);
        return res.json(parsed);
      } catch (error: any) {
        const msg = sanitizeErrorMessage(error);
        const status = msg.includes("Unsupported document format") ? 400 : 500;
        return res.status(status).json({ error: msg });
      }
    }
  );

  return router;
}
