import crypto from "crypto";
import {
  AuditActionType,
  AuditEntityType,
  AuditFieldChange,
  AuditTrailEvent,
  UserRole,
} from "../../types";
import { canonicalAuditPayload, sha256Hex } from "../../utils/governanceEngine";

const GENESIS_HMAC_MARKER = "GENESIS_HMAC_V1";

function canonicalHmacInput(
  event: Omit<AuditTrailEvent, "eventHash" | "hmacSignature" | "signatureVersion">,
  eventHash: string,
  previousHmac: string
): string {
  return `${canonicalAuditPayload(event)}|${eventHash}|${previousHmac}`;
}

function computeAuditEventHmac(
  event: Omit<AuditTrailEvent, "eventHash" | "hmacSignature" | "signatureVersion">,
  eventHash: string,
  previousHmac: string,
  authSecret: string
): string {
  if (!authSecret || !authSecret.trim()) {
    throw new Error("AUTH_SECRET est requis pour signer la piste d'audit.");
  }
  return crypto
    .createHmac("sha256", authSecret)
    .update(canonicalHmacInput(event, eventHash, previousHmac), "utf8")
    .digest("hex");
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length || a.length === 0) return false;
  try {
    const bufA = Buffer.from(a, "utf8");
    const bufB = Buffer.from(b, "utf8");
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

export function appendServerAuditEvent(
  trail: AuditTrailEvent[],
  params: {
    dossierId: string;
    entityType: AuditEntityType;
    entityId: string;
    entityLabel?: string;
    action: AuditActionType;
    actorUsername: string;
    actorRole: UserRole;
    fieldChanges?: AuditFieldChange[];
    note?: string;
    timestamp?: string;
  },
  authSecret: string
): AuditTrailEvent[] {
  if (!authSecret || !authSecret.trim()) {
    throw new Error("AUTH_SECRET est requis pour créer des événements d'audit signés.");
  }

  const prev = trail.length > 0 ? trail[trail.length - 1] : null;
  const sequence = prev ? prev.sequence + 1 : 1;
  const previousHash = prev ? prev.eventHash : "GENESIS_COMPTADZ_AUDIT_V1";
  const previousHmac = prev
    ? prev.hmacSignature || `LEGACY_SHA256:${prev.eventHash}`
    : GENESIS_HMAC_MARKER;
  const timestamp = params.timestamp || new Date().toISOString();
  const id = `aud_${sequence}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;

  const baseEvent: Omit<AuditTrailEvent, "eventHash" | "hmacSignature" | "signatureVersion"> = {
    id,
    sequence,
    dossierId: params.dossierId,
    entityType: params.entityType,
    entityId: params.entityId,
    entityLabel: params.entityLabel,
    action: params.action,
    actorUsername: params.actorUsername || "system",
    actorRole: params.actorRole || "accountant",
    timestamp,
    fieldChanges: params.fieldChanges || [],
    note: params.note,
    previousHash,
  };

  const eventHash = sha256Hex(canonicalAuditPayload(baseEvent));
  const hmacSignature = computeAuditEventHmac(baseEvent, eventHash, previousHmac, authSecret);

  return [
    ...trail,
    {
      ...baseEvent,
      eventHash,
      hmacSignature,
      signatureVersion: "hmac-sha256-v1",
    },
  ];
}

interface ServerAuditVerificationResult {
  intact: boolean;
  total: number;
  hmacSignedCount: number;
  legacyUnsignedCount: number;
  migratedToHmac: boolean;
  signatureAlgorithm: "HMAC-SHA256";
  brokenAtSequence?: number;
  reason?: string;
}

export function verifyServerAuditChain(
  trail: AuditTrailEvent[],
  authSecret: string
): ServerAuditVerificationResult {
  if (!authSecret || !authSecret.trim()) {
    throw new Error("AUTH_SECRET est requis pour vérifier la signature HMAC de l'audit.");
  }

  if (!Array.isArray(trail) || trail.length === 0) {
    return {
      intact: true,
      total: 0,
      hmacSignedCount: 0,
      legacyUnsignedCount: 0,
      migratedToHmac: true,
      signatureAlgorithm: "HMAC-SHA256",
    };
  }

  let expectedPrevHash = "GENESIS_COMPTADZ_AUDIT_V1";
  let sawHmacEvent = false;
  let hmacSignedCount = 0;
  let legacyUnsignedCount = 0;

  for (let i = 0; i < trail.length; i++) {
    const ev = trail[i];
    const expectedSeq = i + 1;
    if (ev.sequence !== expectedSeq) {
      return {
        intact: false,
        total: trail.length,
        hmacSignedCount,
        legacyUnsignedCount,
        migratedToHmac: false,
        signatureAlgorithm: "HMAC-SHA256",
        brokenAtSequence: ev.sequence,
        reason: `Rupture de séquence attendue #${expectedSeq}, reçue #${ev.sequence}.`,
      };
    }

    if (ev.previousHash !== expectedPrevHash) {
      return {
        intact: false,
        total: trail.length,
        hmacSignedCount,
        legacyUnsignedCount,
        migratedToHmac: false,
        signatureAlgorithm: "HMAC-SHA256",
        brokenAtSequence: ev.sequence,
        reason: `Chaînage cryptographique rompu à l'événement #${ev.sequence}.`,
      };
    }

    const { eventHash, hmacSignature, signatureVersion, ...rest } = ev;
    const recomputedHash = sha256Hex(canonicalAuditPayload(rest));
    if (recomputedHash !== eventHash) {
      return {
        intact: false,
        total: trail.length,
        hmacSignedCount,
        legacyUnsignedCount,
        migratedToHmac: false,
        signatureAlgorithm: "HMAC-SHA256",
        brokenAtSequence: ev.sequence,
        reason: `Altération détectée sur l'empreinte SHA-256 de l'événement #${ev.sequence}.`,
      };
    }

    const hasHmac = Boolean(hmacSignature) || signatureVersion === "hmac-sha256-v1";
    if (!hasHmac) {
      // Once the chain has transitioned to HMAC-SHA256, reject any subsequent unsigned events
      if (sawHmacEvent) {
        return {
          intact: false,
          total: trail.length,
          hmacSignedCount,
          legacyUnsignedCount,
          migratedToHmac: false,
          signatureAlgorithm: "HMAC-SHA256",
          brokenAtSequence: ev.sequence,
          reason: `Signature HMAC manquante après transition HMAC à l'événement #${ev.sequence}.`,
        };
      }
      legacyUnsignedCount++;
    } else {
      sawHmacEvent = true;
      const prevEv = i > 0 ? trail[i - 1] : null;
      const expectedPrevHmac = prevEv
        ? prevEv.hmacSignature || `LEGACY_SHA256:${prevEv.eventHash}`
        : GENESIS_HMAC_MARKER;
      const expectedHmac = computeAuditEventHmac(rest, eventHash, expectedPrevHmac, authSecret);
      if (!hmacSignature || !timingSafeHexEqual(hmacSignature, expectedHmac)) {
        return {
          intact: false,
          total: trail.length,
          hmacSignedCount,
          legacyUnsignedCount,
          migratedToHmac: false,
          signatureAlgorithm: "HMAC-SHA256",
          brokenAtSequence: ev.sequence,
          reason: `Signature HMAC-SHA256 invalide ou falsifiée à l'événement #${ev.sequence}.`,
        };
      }
      hmacSignedCount++;
    }

    expectedPrevHash = eventHash;
  }

  const last = trail[trail.length - 1];
  const tailSigned = Boolean(last?.hmacSignature) && last?.signatureVersion === "hmac-sha256-v1";

  return {
    intact: true,
    total: trail.length,
    hmacSignedCount,
    legacyUnsignedCount,
    migratedToHmac: tailSigned,
    signatureAlgorithm: "HMAC-SHA256",
  };
}

/**
 * Migrates an existing intact legacy SHA-256 audit trail to HMAC-SHA256 by verifying the
 * historical SHA-256 chain verbatim and appending an immutable server HMAC checkpoint event.
 * Throws if the existing trail is already tampered/corrupt.
 */
export function migrateAuditTrailToHmac(
  trail: AuditTrailEvent[],
  actorUsername: string,
  authSecret: string,
  dossierId: string = "dossier_primary"
): {
  migrated: boolean;
  trail: AuditTrailEvent[];
  verification: ServerAuditVerificationResult;
} {
  if (!authSecret || !authSecret.trim()) {
    throw new Error("AUTH_SECRET est requis pour migrer la piste d'audit vers HMAC-SHA256.");
  }

  const check = verifyServerAuditChain(trail, authSecret);
  if (!check.intact) {
    throw new Error(
      check.reason || "Migration impossible : la piste d'audit existante est altérée."
    );
  }

  if (trail.length === 0 || check.migratedToHmac) {
    return {
      migrated: false,
      trail,
      verification: check,
    };
  }

  const legacyTip = trail[trail.length - 1];
  const nextTrail = appendServerAuditEvent(
    trail,
    {
      dossierId: legacyTip.dossierId || dossierId,
      entityType: "settings",
      entityId: "audit_hmac_migration_v1",
      entityLabel: "Audit Chain HMAC-SHA256 Checkpoint",
      action: "updated",
      actorUsername: actorUsername || "system",
      actorRole: "admin",
      fieldChanges: [
        {
          field: "signatureVersion",
          before: "sha256-v1",
          after: "hmac-sha256-v1",
        },
        {
          field: "legacyTipHash",
          before: "GENESIS",
          after: legacyTip.eventHash,
        },
      ],
      note: `Migration vérifiée de ${check.legacyUnsignedCount} événement(s) SHA-256 hérité(s) vers le scellement HMAC-SHA256.`,
    },
    authSecret
  );

  return {
    migrated: true,
    trail: nextTrail,
    verification: verifyServerAuditChain(nextTrail, authSecret),
  };
}
