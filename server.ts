import express from "express";
import http from "http";
import path from "path";
import { runtimeConfig, sanitizeErrorMessage } from "./server/config/runtimeConfig";
import { createApiRouter } from "./server/routes/apiRouter";
import { storageRegistry } from "./server/storage/storageFactory";

export function createServerApp() {
  const app = express();
  const cfg = runtimeConfig.getConfig();

  // Global security headers: prevent MIME sniffing and restrict active content/framing
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    const isProd = cfg.nodeEnv === "production";
    const scriptSrc = isProd
      ? "'self' 'wasm-unsafe-eval'"
      : "'self' 'unsafe-inline' 'wasm-unsafe-eval'";
    const connectSrc = isProd
      ? "'self' blob: https://cdn.jsdelivr.net"
      : "'self' blob: ws: wss: https://cdn.jsdelivr.net";
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        `script-src ${scriptSrc}`,
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob:",
        "frame-src 'self' blob:",
        `connect-src ${connectSrc}`,
        "worker-src 'self' blob:",
        "media-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join("; ")
    );
    next();
  });

  // Optional CORS headers when frontend runs on a separate local origin/port
  if (cfg.corsAllowedOrigins.length > 0) {
    app.use((req, res, next) => {
      const origin = req.headers.origin;
      if (
        origin &&
        !cfg.corsAllowedOrigins.includes("*") &&
        cfg.corsAllowedOrigins.includes(origin)
      ) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
        res.setHeader(
          "Access-Control-Allow-Headers",
          "Content-Type, Authorization, X-Dossier-Id"
        );
      }
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
      next();
    });
  }

  app.use(express.json({ limit: "30mb" }));
  app.use(express.urlencoded({ limit: "30mb", extended: true }));

  app.use("/api", createApiRouter());

  return app;
}

async function startServer() {
  if (!process.env.NODE_ENV && (process.argv[1]?.includes("dist") || __filename.includes("dist"))) {
    process.env.NODE_ENV = "production";
  }
  const cfg = runtimeConfig.getConfig();
  if (cfg.nodeEnv === "production") {
    try {
      runtimeConfig.getAuthSecret();
    } catch (err: any) {
      console.warn("Auth configuration warning:", sanitizeErrorMessage(err));
    }
  }
  try {
    await storageRegistry.init();
  } catch (err: any) {
    console.error("Storage initialization warning:", sanitizeErrorMessage(err));
  }

  const app = createServerApp();
  const httpServer = http.createServer(app);

  if (cfg.nodeEnv !== "production") {
    console.log("Starting in DEVELOPMENT mode with Vite dev middleware...");
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    console.log("Starting in PRODUCTION mode serving static bundle...");
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.use((_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(cfg.port, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${cfg.port}`);
  });
}

// Start HTTP server unless imported by test runner
const isTestEnv = Boolean(process.env.VITEST || process.env.COMPTADZ_TEST_MODE);
if (!isTestEnv) {
  startServer().catch((err) => {
    console.error("Failed to start ComptaDZ server:", sanitizeErrorMessage(err));
  });
}
