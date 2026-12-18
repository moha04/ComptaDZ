import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import { isPlaceholderSecret, runtimeConfig } from "../config/runtimeConfig";
import { ClientDossierMeta, PermissionCapability, UserRole } from "../../types";
import { hasPermission } from "../../utils/governanceEngine";

export interface AuthenticatedSession {
  token: string;
  user: {
    id: string;
    username: string;
    role: UserRole;
  };
  expiresAt: number;
}

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

class LoginRateLimiter {
  private readonly attempts = new Map<string, number[]>();

  private getWindowMs(): number {
    return Math.max(1000, Number(process.env.LOGIN_RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000);
  }

  private getMaxAttempts(): number {
    return Math.max(1, Number(process.env.LOGIN_RATE_LIMIT_MAX) || 10);
  }

  private prune(key: string, now: number, windowMs: number): number[] {
    const existing = this.attempts.get(key) || [];
    const active = existing.filter((ts) => now - ts < windowMs);
    if (active.length > 0) this.attempts.set(key, active);
    else this.attempts.delete(key);
    return active;
  }

  check(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const windowMs = this.getWindowMs();
    const maxAttempts = this.getMaxAttempts();
    const active = this.prune(key, now, windowMs);
    if (active.length >= maxAttempts) {
      const oldest = active[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(key: string): void {
    const now = Date.now();
    const windowMs = this.getWindowMs();
    const active = this.prune(key, now, windowMs);
    active.push(now);
    this.attempts.set(key, active);
  }

  resetKey(key: string): void {
    this.attempts.delete(key);
  }

  resetAll(): void {
    this.attempts.clear();
  }
}

export const loginRateLimiter = new LoginRateLimiter();

export function resetLoginRateLimiter(): void {
  loginRateLimiter.resetAll();
}

export function getClientRateLimitKey(req: Request, username?: string): string {
  const ip = req.ip || req.socket?.remoteAddress || "unknown";
  const cleanUser = (username || "").trim().toLowerCase();
  return cleanUser ? `${ip}:${cleanUser}` : ip;
}

class SessionManager {
  private readonly sessions = new Map<string, AuthenticatedSession>();

  authenticateCredentials(
    usernameInput: string,
    passcodeInput: string
  ): AuthenticatedSession | null {
    const username = (usernameInput || "").trim().toLowerCase();
    const passcode = (passcodeInput || "").trim();
    if (!username || !passcode || isPlaceholderSecret(passcode)) {
      return null;
    }

    const adminCreds = runtimeConfig.getAdminAuthCredentials();
    const acctCreds = runtimeConfig.getAccountantAuthCredentials();
    const extraRoles = runtimeConfig.getAdditionalRoleCredentials();

    let role: UserRole | null = null;
    let id = "";
    let resolvedUser = username;

    if (
      adminCreds.passcode &&
      username === adminCreds.username.toLowerCase() &&
      timingSafeMatch(passcode, adminCreds.passcode)
    ) {
      role = "admin";
      id = "1";
      resolvedUser = adminCreds.username;
    } else if (
      acctCreds.passcode &&
      username === acctCreds.username.toLowerCase() &&
      timingSafeMatch(passcode, acctCreds.passcode)
    ) {
      role = "accountant";
      id = "2";
      resolvedUser = acctCreds.username;
    } else {
      for (const candidate of extraRoles) {
        if (
          candidate.passcode &&
          username === candidate.username.toLowerCase() &&
          timingSafeMatch(passcode, candidate.passcode)
        ) {
          role = candidate.role;
          id = candidate.id;
          resolvedUser = candidate.username;
          break;
        }
      }
    }

    if (!role) return null;

    const token = crypto.randomBytes(32).toString("hex");
    const session: AuthenticatedSession = {
      token,
      user: { id, username: resolvedUser, role },
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    };
    this.sessions.set(token, session);
    return session;
  }

  verifyToken(token: string | undefined): AuthenticatedSession | null {
    if (!token) return null;
    const sess = this.sessions.get(token);
    if (!sess) return null;
    if (Date.now() > sess.expiresAt) {
      this.sessions.delete(token);
      return null;
    }
    return sess;
  }

  revokeToken(token: string | undefined): void {
    if (token) this.sessions.delete(token);
  }

  clearAllSessions(): void {
    this.sessions.clear();
  }
}

export const sessionManager = new SessionManager();

export function extractBearerToken(req: Request): string | undefined {
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) {
    return auth.slice(7).trim();
  }
  return undefined;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const sess = sessionManager.verifyToken(token);
  if (!sess) {
    res.status(401).json({
      error: "Session authentifiée requise.",
    });
    return;
  }
  (req as any).authSession = sess;
  next();
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const sess = sessionManager.verifyToken(token);
  if (!sess) {
    res.status(401).json({
      error: "Authentification requise.",
    });
    return;
  }
  if (!hasPermission(sess.user.role, "settings:ai")) {
    res.status(403).json({
      error: `Accès refusé pour le rôle '${sess.user.role}' (permission requise : settings:ai).`,
    });
    return;
  }
  (req as any).authSession = sess;
  next();
}

export function requireCapability(capability: PermissionCapability) {
  return requireAnyCapability([capability]);
}

export function requireAnyCapability(capabilities: PermissionCapability[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    const sess = sessionManager.verifyToken(token);
    if (!sess) {
      res.status(401).json({
        error: "Session authentifiée requise pour cette opération.",
      });
      return;
    }
    const allowed = capabilities.some((cap) => hasPermission(sess.user.role, cap));
    if (!allowed) {
      res.status(403).json({
        error: `Accès refusé pour le rôle '${sess.user.role}' (permission requise : ${capabilities.join(" ou ")}).`,
      });
      return;
    }
    (req as any).authSession = sess;
    next();
  };
}

export function resolveRequestedDossierId(req: Request): string {
  const fromHeader = req.headers["x-dossier-id"];
  const headerVal = Array.isArray(fromHeader) ? fromHeader[0] : fromHeader;
  const fromQuery = typeof req.query?.dossierId === "string" ? req.query.dossierId : "";
  const fromBody =
    req.body && typeof req.body.dossierId === "string" ? req.body.dossierId : "";
  const candidate = (headerVal || fromQuery || fromBody || "dossier_primary").trim();
  return candidate || "dossier_primary";
}

export function userHasDossierAccess(
  user: AuthenticatedSession["user"],
  dossierId: string,
  cabinetWorkspace?: { dossiers?: ClientDossierMeta[] } | null
): boolean {
  if (user.role === "admin") return true;

  const targetId = (dossierId || "dossier_primary").trim();
  const usernameLower = user.username.trim().toLowerCase();

  const envMap = runtimeConfig.getUserDossierAssignments();
  const envAssigned = envMap[usernameLower];
  if (Array.isArray(envAssigned)) {
    return envAssigned.includes("*") || envAssigned.includes(targetId);
  }

  const dossiers = Array.isArray(cabinetWorkspace?.dossiers)
    ? cabinetWorkspace!.dossiers
    : [];
  const meta = dossiers.find((d) => d.id === targetId);

  if (meta) {
    if (Array.isArray(meta.memberUsernames) && meta.memberUsernames.length > 0) {
      return (
        meta.memberUsernames.some((m) => (m || "").trim().toLowerCase() === usernameLower) ||
        (meta.assignedAccountant || "").trim().toLowerCase() === usernameLower
      );
    }
    if (targetId !== "dossier_primary") {
      return (meta.assignedAccountant || "").trim().toLowerCase() === usernameLower;
    }
  } else if (targetId !== "dossier_primary") {
    return false;
  }

  // Legacy primary dossier without explicit memberUsernames restriction:
  // allow firm staff + auditor + client/employee on primary dossier.
  return targetId === "dossier_primary";
}

export function getAuthorizedDossierIds(
  user: AuthenticatedSession["user"],
  cabinetWorkspace?: { dossiers?: ClientDossierMeta[] } | null
): string[] {
  if (user.role === "admin") return ["*"];
  const envMap = runtimeConfig.getUserDossierAssignments();
  const usernameLower = user.username.trim().toLowerCase();
  if (Array.isArray(envMap[usernameLower])) {
    return envMap[usernameLower];
  }
  const dossiers = Array.isArray(cabinetWorkspace?.dossiers)
    ? cabinetWorkspace!.dossiers
    : [];
  if (dossiers.length === 0) return ["dossier_primary"];
  return dossiers
    .filter((d) => userHasDossierAccess(user, d.id, cabinetWorkspace))
    .map((d) => d.id);
}
