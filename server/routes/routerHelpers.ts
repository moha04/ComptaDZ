import { AuthenticatedSession, userHasDossierAccess } from "../auth/sessionAuth";
import { migrateAuditTrailToHmac, verifyServerAuditChain } from "../auth/auditSigner";
import { AuditTrailEvent, CabinetWorkspaceState } from "../../types";
import { canonicalAuditPayload, hasPermission } from "../../utils/governanceEngine";

export function sanitizeFileName(name: string): string {
  return (name || "document")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 80);
}

export function stableJsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function filterCabinetWorkspaceForSession(
  cab: CabinetWorkspaceState,
  user: AuthenticatedSession["user"]
): CabinetWorkspaceState {
  const allowedDossiers = (cab.dossiers || []).filter((d) =>
    userHasDossierAccess(user, d.id, cab)
  );
  const allowedIds = new Set<string>(allowedDossiers.map((d) => String(d.id)));
  const canReadLedgers = hasPermission(user.role, "entries:read");
  const canReadAudit = hasPermission(user.role, "audit:read");
  const canApproveExpenses = hasPermission(user.role, "expenses:approve");

  const filteredLedgers: Record<string, any> = {};
  if (canReadLedgers && cab.dossierLedgers) {
    for (const id of allowedIds) {
      if (cab.dossierLedgers[id]) {
        filteredLedgers[id] = cab.dossierLedgers[id];
      }
    }
  }

  const filteredClaims = (cab.expenseClaims || []).filter((c) => {
    const cid = c?.dossierId || "dossier_primary";
    if (!allowedIds.has(cid)) return false;
    if (!canReadLedgers && !canApproveExpenses) {
      return (c?.createdBy || "").toLowerCase() === user.username.toLowerCase();
    }
    return true;
  });

  const filteredComments = (cab.comments || []).filter((c) =>
    allowedIds.has(c?.dossierId || "dossier_primary")
  );

  const filteredAudit = canReadAudit
    ? (cab.auditTrail || []).filter((ev) =>
        allowedIds.has(ev?.dossierId || "dossier_primary")
      )
    : [];

  const activeDossierId = allowedIds.has(cab.activeDossierId)
    ? cab.activeDossierId
    : allowedDossiers[0]?.id || "dossier_primary";

  return {
    ...cab,
    activeDossierId,
    dossiers: allowedDossiers,
    dossierLedgers: filteredLedgers,
    expenseClaims: filteredClaims,
    comments: filteredComments,
    auditTrail: filteredAudit,
  };
}

export function ensureMigratedTrailForServerWrite(
  existingTrail: AuditTrailEvent[],
  actorUsername: string,
  authSecret: string,
  dossierId: string = "dossier_primary"
): AuditTrailEvent[] {
  if (existingTrail.length === 0) return [];
  const check = verifyServerAuditChain(existingTrail, authSecret);
  if (!check.intact) {
    throw new Error(check.reason || "La piste d'audit existante est altérée.");
  }
  if (!check.migratedToHmac) {
    const res = migrateAuditTrailToHmac(existingTrail, actorUsername, authSecret, dossierId);
    return res.trail;
  }
  return existingTrail;
}

export function sameStoredAuditEvent(a: AuditTrailEvent, b: AuditTrailEvent): boolean {
  const payloadA = canonicalAuditPayload(a);
  const payloadB = canonicalAuditPayload(b);
  return (
    payloadA === payloadB &&
    a.eventHash === b.eventHash &&
    (a.hmacSignature || "") === (b.hmacSignature || "") &&
    (a.signatureVersion || "sha256-v1") === (b.signatureVersion || "sha256-v1")
  );
}
