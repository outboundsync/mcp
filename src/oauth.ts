/**
 * MCP OAuth resource-server side (OS-2312; design: OS-1370 · MCP OAuth 2.1 design §8).
 *
 * - RFC 9728 protected-resource metadata naming the OutboundSync authorization server.
 * - 401 + `WWW-Authenticate: Bearer resource_metadata=…` on every unauthenticated /mcp
 *   request, so directory clients (claude.ai, ChatGPT, Cursor) start their sign-in.
 * - An OAuth access token (`osoat_`, issued for this MCP) is never forwarded to API v1
 *   (MCP spec: no token passthrough). It is exchanged (RFC 8693) for a short-lived
 *   API-audience token (`osxat_`) that only this server holds. The exchange is also the
 *   validation: a refused exchange is a 401 challenge before the MCP SDK runs.
 * - `osapi_` API keys keep today's forward-to-API path unchanged.
 *
 * Off unless OAUTH_ENABLED=true and OAUTH_MCP_CLIENT_SECRET is set.
 */
import { createHash } from "node:crypto";
import { MCP_DOCS, MCP_ENDPOINT } from "./discovery.js";

export const OAUTH_ACCESS_TOKEN_PREFIX = "osoat_";
export const OAUTH_EXCHANGED_TOKEN_PREFIX = "osxat_";
export const PRM_PATH = "/.well-known/oauth-protected-resource";
/** RFC 9728 §3.1 path-insert form for the resource https://mcp.outboundsync.com/mcp. */
export const PRM_PATH_INSERT = "/.well-known/oauth-protected-resource/mcp";
export const OPENAI_APPS_CHALLENGE_PATH = "/.well-known/openai-apps-challenge";
/** Sent to the API on every call when OAuth is configured, so it trusts the relayed client IP. */
export const MCP_AUTH_HEADER = "X-OutboundSync-MCP-Auth";
export const CLIENT_IP_HEADER = "X-OutboundSync-Client-IP";

export const MCP_CLIENT_ID = "outboundsync-mcp";
const DEFAULT_ISSUER = "https://app.outboundsync.com";
const TOKEN_EXCHANGE_GRANT = "urn:ietf:params:oauth:grant-type:token-exchange";
const ACCESS_TOKEN_TYPE = "urn:ietf:params:oauth:token-type:access_token";
const EXCHANGE_TIMEOUT_MS = 10_000;
/** Refresh an exchanged token this long before it expires. */
const EXPIRY_SKEW_MS = 30_000;
const MAX_CACHE_ENTRIES = 5_000;

export const OAUTH_SCOPES = ["read", "write"] as const;

export interface OAuthSettings {
  issuer: string;
  resource: string;
  metadataUrl: string;
  clientSecret: string;
}

function flag(value: string | undefined): boolean {
  const raw = (value ?? "").trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "on";
}

/** Null when OAuth is off: no authorization server in the metadata, today's bearer-only /mcp. */
export function oauthSettings(env: NodeJS.ProcessEnv = process.env): OAuthSettings | null {
  const clientSecret = (env.OAUTH_MCP_CLIENT_SECRET ?? "").trim();
  if (!flag(env.OAUTH_ENABLED) || !clientSecret) {
    return null;
  }
  const resource = MCP_ENDPOINT;
  return {
    issuer: (env.OAUTH_ISSUER ?? DEFAULT_ISSUER).trim().replace(/\/+$/, ""),
    resource,
    metadataUrl: `${new URL(resource).origin}${PRM_PATH_INSERT}`,
    clientSecret,
  };
}

/** RFC 9728 metadata. Without settings it is today's document (no authorization server). */
export function protectedResourceMetadata(settings: OAuthSettings | null): Record<string, unknown> {
  return {
    resource: MCP_ENDPOINT,
    ...(settings ? { authorization_servers: [settings.issuer] } : {}),
    bearer_methods_supported: ["header"],
    scopes_supported: [...OAUTH_SCOPES],
    resource_name: "OutboundSync",
    resource_documentation: MCP_DOCS,
  };
}

export type BearerChallengeError = "invalid_token" | "insufficient_scope";

/**
 * RFC 6750 §3 challenge. The HTTP 401 on /mcp and the ChatGPT tool-result
 * `_meta["mcp/www_authenticate"]` share it, so they never drift. Fixed copy only.
 */
export function bearerChallenge(
  settings: OAuthSettings,
  error?: BearerChallengeError,
  errorDescription?: string,
): string {
  const parts = [
    'realm="OutboundSync"',
    `resource_metadata="${settings.metadataUrl}"`,
    `scope="${OAUTH_SCOPES.join(" ")}"`,
  ];
  if (error) parts.push(`error="${error}"`);
  if (errorDescription) parts.push(`error_description="${errorDescription}"`);
  return `Bearer ${parts.join(", ")}`;
}

/** ChatGPT tool-level auth policy (https://developers.openai.com/plugins/build/auth). */
export function toolSecuritySchemes(write: boolean): Array<{ type: "oauth2"; scopes: string[] }> {
  return [{ type: "oauth2", scopes: write ? ["read", "write"] : ["read"] }];
}

/**
 * Whether an API 403 is a missing OAuth scope ("This endpoint requires the 'write' scope"), which
 * reconnecting can fix. Plan, entitlement and role refusals are not: never ask for sign-in on those.
 */
export function isScopeRefusal(message: string | undefined): boolean {
  return /\bscope\b/i.test(message ?? "");
}

/** What a signed-in caller sees for a scope refusal; the API's own copy talks about API keys. */
export const READ_ONLY_CONNECTION_MESSAGE = "This OutboundSync connection is read-only.";

/** Tool-result `_meta` that makes ChatGPT offer to sign in again after an auth failure. */
export function toolAuthChallengeMeta(
  settings: OAuthSettings,
  status: 401 | 403,
): { "mcp/www_authenticate": string[] } {
  return {
    "mcp/www_authenticate": [
      status === 401
        ? bearerChallenge(settings, "invalid_token", "Your OutboundSync sign-in expired or was revoked. Sign in again.")
        : bearerChallenge(
            settings,
            "insufficient_scope",
            "Your OutboundSync connection does not allow this. Reconnect with changes allowed, or ask a workspace admin.",
          ),
    ],
  };
}

export class TokenExchangeError extends Error {
  constructor(
    /** `invalid`: the token is bad, expired or revoked (401). `unavailable`: the AS could not answer (503). */
    readonly kind: "invalid" | "unavailable",
    message: string,
  ) {
    super(message);
  }
}

type CachedToken = { token: string; expiresAt: number };
const cache = new Map<string, CachedToken>();

function cacheKey(subjectToken: string): string {
  return createHash("sha256").update(subjectToken).digest("hex");
}

export function resetTokenExchangeCache(): void {
  cache.clear();
}

/**
 * Drop a cached exchanged token the API just refused (401: the connection was revoked or its user
 * lost access). The next /mcp request then exchanges again and gets the HTTP 401 that makes clients
 * restart sign-in, instead of tool errors until the cached token expires. Matches on the exchanged
 * token, so a newer one cached by a concurrent request is kept. No-op for anything not cached.
 */
export function forgetExchangedToken(exchangedToken: string): void {
  for (const [key, entry] of cache) {
    if (entry.token === exchangedToken) {
      cache.delete(key);
    }
  }
}

/**
 * RFC 8693 exchange of an MCP-audience `osoat_` for an API-audience `osxat_`, cached per
 * subject token until shortly before it expires. Never logs either token.
 */
export async function exchangeAccessToken(
  settings: OAuthSettings,
  subjectToken: string,
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
): Promise<string> {
  const key = cacheKey(subjectToken);
  const cached = cache.get(key);
  if (cached && cached.expiresAt - EXPIRY_SKEW_MS > now) {
    return cached.token;
  }
  cache.delete(key);

  const body = new URLSearchParams({
    grant_type: TOKEN_EXCHANGE_GRANT,
    subject_token: subjectToken,
    subject_token_type: ACCESS_TOKEN_TYPE,
    requested_token_type: ACCESS_TOKEN_TYPE,
    resource: `${settings.issuer}/api/v1`,
  });
  const basic = Buffer.from(
    `${encodeURIComponent(MCP_CLIENT_ID)}:${encodeURIComponent(settings.clientSecret)}`,
  ).toString("base64");

  let res: Response;
  try {
    res = await fetchImpl(`${settings.issuer}/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
      signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
    });
  } catch {
    throw new TokenExchangeError("unavailable", "The OutboundSync authorization server did not answer.");
  }

  const payload = (await res.json().catch(() => null)) as
    | { access_token?: unknown; expires_in?: unknown; error?: unknown }
    | null;
  if (res.ok && typeof payload?.access_token === "string" && payload.access_token.startsWith(OAUTH_EXCHANGED_TOKEN_PREFIX)) {
    const ttlSeconds = typeof payload.expires_in === "number" && payload.expires_in > 0 ? payload.expires_in : 60;
    if (cache.size >= MAX_CACHE_ENTRIES) {
      // Drop the oldest entry (Map keeps insertion order).
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { token: payload.access_token, expiresAt: now + ttlSeconds * 1000 });
    return payload.access_token;
  }
  // A refused subject token is the user's to fix (sign in again). Our own client being
  // refused (invalid_client) or a 5xx is ours: 503, never a silent pass.
  if (res.status === 400 && (payload?.error === "invalid_grant" || payload?.error === "invalid_request")) {
    throw new TokenExchangeError("invalid", "The OutboundSync sign-in is invalid, expired or revoked.");
  }
  throw new TokenExchangeError("unavailable", `Token exchange failed with HTTP ${res.status}.`);
}
