import { hostHeaderValidation, originValidation } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import express, { type Request, type Response, type NextFunction } from "express";
import { pathToFileURL } from "node:url";
import { envKeyFallbackEnabled, extractBearerToken } from "./auth.js";
import { createMcpServer } from "./create-mcp-server.js";
import {
  AI_CATALOG_MEDIA_TYPE,
  SERVER_CARD_MEDIA_TYPE,
  SERVER_CARD_PATH,
  buildAiCatalog,
  buildMcpServerCard,
  buildOAuthProtectedResource,
} from "./discovery.js";
import { VERSION } from "./version.js";

const PORT = Number(process.env.PORT ?? 3000);
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const SHUTDOWN_DRAIN_MS = 10_000;

const DOCS_URL = "https://outboundsync.com/docs/api/v1/";

function csv(value: string | undefined): string[] | null {
  const items = value?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  return items.length > 0 ? items : null;
}

const allowedHosts = csv(process.env.MCP_ALLOWED_HOSTS) ??
  (IS_PRODUCTION ? ["mcp.outboundsync.com"] : ["localhost", "127.0.0.1", "[::1]"]);

// Browser clients are unsupported until OAuth lands: the default allowlist admits
// no origin a browser would actually send. Override only deliberately.
const allowedOrigins = csv(process.env.MCP_ALLOWED_ORIGINS) ??
  (IS_PRODUCTION ? ["mcp.outboundsync.com"] : ["localhost", "127.0.0.1", "[::1]"]);

// Dual-era by default (legacy: 'stateless') — serves 2026-07-28 and 2025 clients.
export const mcpHandler = createMcpHandler(() => createMcpServer());
const nodeHandler = toNodeHandler(mcpHandler);

// Host/Origin guards are scoped to /mcp only — /health must stay reachable for
// platform probes that use an internal Host header.
export const app = express();

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
app.use(express.json({ limit: "100kb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "outboundsync-mcp", version: VERSION });
});

app.get("/", (_req, res) => {
  res.json({
    name: "outboundsync-mcp",
    version: VERSION,
    docs: DOCS_URL,
    protocol: "2026-07-28",
  });
});

const mcpServerCard = buildMcpServerCard(VERSION);
const aiCatalog = buildAiCatalog();
const oauthProtectedResource = buildOAuthProtectedResource();

// SEP-2127 discovery.md: public read-only metadata, so open CORS and an hour of
// caching. Express adds a weak ETag and answers If-None-Match with 304.
function setDiscoveryHeaders(res: Response, mediaType: string): void {
  res.setHeader("Content-Type", `${mediaType}; charset=utf-8`);
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, If-None-Match");
  res.setHeader("Access-Control-Expose-Headers", "ETag");
}

const SERVER_CARD_PATHS = [SERVER_CARD_PATH, "/.well-known/mcp/server-card.json"];
const DISCOVERY_PATHS = [...SERVER_CARD_PATHS, "/.well-known/ai-catalog.json"];

// If-None-Match is not CORS-safelisted, so browsers preflight revalidations.
app.options(DISCOVERY_PATHS, (_req, res) => {
  setDiscoveryHeaders(res, SERVER_CARD_MEDIA_TYPE);
  res.status(204).end();
});

app.get(SERVER_CARD_PATHS, (_req, res) => {
  setDiscoveryHeaders(res, SERVER_CARD_MEDIA_TYPE);
  res.json(mcpServerCard);
});

app.get("/.well-known/ai-catalog.json", (_req, res) => {
  setDiscoveryHeaders(res, AI_CATALOG_MEDIA_TYPE);
  res.json(aiCatalog);
});

// Pre-merge draft path; the AI Catalog above replaces it.
app.get("/.well-known/mcp/server-cards.json", (_req, res) => {
  res.json([mcpServerCard]);
});

app.get(
  ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource.json"],
  (_req, res) => {
    res.json(oauthProtectedResource);
  },
);

function requireBearerUnlessDevFallback(req: Request, res: Response, next: NextFunction): void {
  // Dev may fall back to OUTBOUNDSYNC_API_KEY (see auth.ts); production never does,
  // and the fallback additionally requires an explicit OUTBOUNDSYNC_ALLOW_ENV_KEY opt-in.
  // Modern clients probe server/discover with the same Authorization header —
  // a 401 here is never treated as "legacy server".
  if (!extractBearerToken(req.headers.authorization) && !envKeyFallbackEnabled()) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="OutboundSync API"');
    res.status(401).json({ error: "Missing Authorization header" });
    return;
  }
  next();
}

app.all(
  "/mcp",
  hostHeaderValidation(allowedHosts),
  originValidation(allowedOrigins),
  requireBearerUnlessDevFallback,
  // Return the promise: Express 5 routes a rejection to the error handler
  // below. A floating promise would surface as an unhandledRejection and take
  // the whole process (and every in-flight call) down.
  (req, res) => nodeHandler(req, res, req.body),
);

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Terminal error handler. Bodies that fail to parse (oversized, malformed JSON)
// otherwise reach Express's default handler, which answers in HTML and — outside
// production — embeds a stack trace with filesystem paths.
app.use((err: unknown, _req: Request, res: Response, next: NextFunction): void => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status = typeof (err as { status?: unknown })?.status === "number"
    ? (err as { status: number }).status
    : 500;
  const message = status === 413
    ? "Request body too large"
    : status >= 400 && status < 500
      ? "Malformed request"
      : "Internal server error";
  res.status(status).json({
    jsonrpc: "2.0",
    error: { code: status >= 500 ? -32603 : -32700, message },
    id: null,
  });
});

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && import.meta.url === pathToFileURL(entry).href;
}

if (isMainModule()) {
  if (envKeyFallbackEnabled()) {
    console.warn(
      "WARNING: OUTBOUNDSYNC_ALLOW_ENV_KEY=true — unauthenticated requests will use the " +
        "operator's OUTBOUNDSYNC_API_KEY. Never enable this in a deployed environment.",
    );
  }
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`outboundsync-mcp v${VERSION} listening on port ${PORT} (/mcp)`);
  });

  // Containers send SIGTERM on redeploy; drain in-flight tool calls rather than
  // dropping them, but never hang the rollout.
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      console.log(`${signal} received — draining connections`);
      const forced = setTimeout(() => process.exit(0), SHUTDOWN_DRAIN_MS);
      forced.unref();
      server.close(() => process.exit(0));
    });
  }
}
