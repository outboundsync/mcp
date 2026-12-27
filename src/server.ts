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
import {
  CLIENT_IP_HEADER,
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_EXCHANGED_TOKEN_PREFIX,
  OPENAI_APPS_CHALLENGE_PATH,
  PRM_PATH,
  PRM_PATH_INSERT,
  REFUSAL_WINDOW_SECONDS,
  TokenExchangeError,
  bearerChallenge,
  exchangeAccessToken,
  oauthSettings,
  protectedResourceMetadata,
  type OAuthSettings,
} from "./oauth.js";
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

// Browser clients are not supported on /mcp: directory clients (claude.ai, ChatGPT,
// Cursor) call it server-side, even with OAuth. The default allowlist admits no origin a
// browser would actually send. Override only deliberately (e.g. a local MCP Inspector).
const allowedOrigins = csv(process.env.MCP_ALLOWED_ORIGINS) ??
  (IS_PRODUCTION ? ["mcp.outboundsync.com"] : ["localhost", "127.0.0.1", "[::1]"]);

// OS-2312: null unless OAUTH_ENABLED=true and OAUTH_MCP_CLIENT_SECRET are set.
const oauth = oauthSettings();

function isOAuthRequest(request: globalThis.Request | undefined): boolean {
  return (request?.headers.get("authorization") ?? "").startsWith(`Bearer ${OAUTH_EXCHANGED_TOKEN_PREFIX}`);
}

// Dual-era by default (legacy: 'stateless') — serves 2026-07-28 and 2025 clients.
// An OAuth caller's tools carry ChatGPT's securitySchemes and auth-failure _meta.
export const mcpHandler = createMcpHandler((ctx) =>
  createMcpServer({ oauth: oauth && isOAuthRequest(ctx?.requestInfo) ? oauth : null }),
);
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

// RFC 9728. With OAuth on it names the authorization server, at the root and at the
// path-insert URL for the /mcp resource; browser clients read it, so CORS is open.
const PRM_PATHS = [PRM_PATH, `${PRM_PATH}.json`, ...(oauth ? [PRM_PATH_INSERT] : [])];
app.options(PRM_PATHS, (_req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET");
  res.status(204).end();
});
app.get(PRM_PATHS, (_req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.json(oauth ? protectedResourceMetadata(oauth) : oauthProtectedResource);
});

// OpenAI app-submission domain verification: the exact portal token as plain text.
// 404 until OPENAI_APPS_CHALLENGE is set. Never logged.
app.get(OPENAI_APPS_CHALLENGE_PATH, (_req, res) => {
  const token = process.env.OPENAI_APPS_CHALLENGE?.trim();
  if (!token) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.type("text/plain").send(token);
});

function challenge(settings: OAuthSettings | null, error?: "invalid_token"): string {
  return settings
    ? bearerChallenge(settings, error, error ? "Sign in to OutboundSync again." : undefined)
    : 'Bearer realm="OutboundSync API"';
}

/** The caller's address as Fly saw it. Anything the client sent under our header is replaced. */
function relayClientIp(req: Request): void {
  const fly = req.headers["fly-client-ip"];
  const ip = (typeof fly === "string" && fly.trim()) || req.socket.remoteAddress || "";
  req.headers[CLIENT_IP_HEADER.toLowerCase()] = ip;
}

/**
 * Auth gate for /mcp, before the MCP SDK runs.
 * - No bearer → 401 with the challenge (with OAuth on, it carries resource_metadata so
 *   claude.ai / ChatGPT / Cursor start their sign-in; a 200 would not).
 * - OAuth access token (osoat_) → exchanged for an API-audience token that replaces the
 *   header for this request only. Refused → 401 challenge; AS down → 503, never a pass.
 * - Anything else (osapi_ keys) → forwarded as before; the API validates it.
 */
async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  relayClientIp(req);
  const token = extractBearerToken(req.headers.authorization);
  // Dev may fall back to OUTBOUNDSYNC_API_KEY (see auth.ts); production never does,
  // and the fallback additionally requires an explicit OUTBOUNDSYNC_ALLOW_ENV_KEY opt-in.
  // Modern clients probe server/discover with the same Authorization header —
  // a 401 here is never treated as "legacy server".
  if (!token && !envKeyFallbackEnabled()) {
    res.setHeader("WWW-Authenticate", challenge(oauth));
    res.status(401).json({ error: "Missing Authorization header" });
    return;
  }
  if (oauth && token?.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) {
    const callerIp = req.headers[CLIENT_IP_HEADER.toLowerCase()];
    try {
      const exchanged = await exchangeAccessToken(
        oauth,
        token,
        fetch,
        Date.now(),
        typeof callerIp === "string" && callerIp ? callerIp : undefined,
      );
      req.headers.authorization = `Bearer ${exchanged}`;
    } catch (err) {
      const kind = err instanceof TokenExchangeError ? err.kind : "unavailable";
      switch (kind) {
        case "invalid":
          res.setHeader("WWW-Authenticate", challenge(oauth, "invalid_token"));
          res.status(401).json({ error: "Invalid or expired OutboundSync sign-in" });
          return;
        case "rate_limited":
          res
            .status(429)
            .setHeader("Retry-After", String(REFUSAL_WINDOW_SECONDS))
            .json({ error: "Too many invalid OutboundSync sign-ins. Try again later." });
          return;
        case "unavailable":
          res.status(503).setHeader("Retry-After", "5").json({ error: "OutboundSync sign-in is temporarily unavailable" });
          return;
        default: {
          const unhandled: never = kind;
          throw new Error(`Unhandled token exchange error: ${String(unhandled)}`);
        }
      }
    }
  }
  next();
}

app.all(
  "/mcp",
  hostHeaderValidation(allowedHosts),
  originValidation(allowedOrigins),
  authenticate,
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
