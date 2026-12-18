import express from "express";
import {
  extractBearerToken,
  getAuthorizedDossierIds,
  getClientRateLimitKey,
  loginRateLimiter,
  requireAuth,
  sessionManager,
} from "../auth/sessionAuth";
import { storageRegistry } from "../storage/storageFactory";

export function createAuthRouter(): express.Router {
  const router = express.Router();

  // Public Authentication Route with sliding-window rate limiting
  router.post("/auth/login", async (req, res) => {
    const { username = "", password = "" } = req.body || {};
    const cleanUser = String(username || "").trim().toLowerCase();
    const ipKey = getClientRateLimitKey(req);
    const userKey = getClientRateLimitKey(req, cleanUser);

    const userLimit = loginRateLimiter.check(userKey);
    const ipLimit = loginRateLimiter.check(`ip_global:${ipKey}`);
    if (!userLimit.allowed || !ipLimit.allowed) {
      const retryAfter = Math.max(userLimit.retryAfterSec, ipLimit.retryAfterSec);
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({
        error: "Trop de tentatives de connexion. Veuillez patienter avant de réessayer.",
      });
    }

    const session = sessionManager.authenticateCredentials(String(username), String(password));
    if (!session) {
      loginRateLimiter.recordFailure(userKey);
      loginRateLimiter.recordFailure(`ip_global:${ipKey}`);
      return res.status(401).json({ error: "Identifiant ou mot de passe incorrect." });
    }

    loginRateLimiter.resetKey(userKey);

    let allowedDossiers: string[] = session.user.role === "admin" ? ["*"] : ["dossier_primary"];
    try {
      const store = await storageRegistry.repository.readAll();
      allowedDossiers = getAuthorizedDossierIds(session.user, store.cabinetWorkspace);
    } catch {
      // Fallback to default authorized dossier list
    }

    return res.json({
      token: session.token,
      user: {
        ...session.user,
        allowedDossiers,
      },
      allowedDossiers,
      expiresAt: session.expiresAt,
    });
  });

  router.post("/auth/logout", requireAuth, (req, res) => {
    sessionManager.revokeToken(extractBearerToken(req));
    return res.json({ ok: true });
  });

  router.get("/auth/session", requireAuth, async (req, res) => {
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
    });
  });

  return router;
}
