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
/** The only shape the authorization server issues: the prefix + 43 base62 characters. */
const ACCESS_TOKEN_SHAPE = /^osoat_[A-Za-z0-9]{43}$/;
/** A refused token is refused from memory for this long, so repeating it never reaches the AS. */
const REFUSED_TTL_MS = 60_000;
/** Refused exchanges one caller IP may cause per window before /mcp answers 429. */
const MAX_REFUSALS_PER_CALLER = 20;
export const REFUSAL_WINDOW_SECONDS = 60;
/** Distinct exchanges waiting on the AS at once, across all callers. The AS exempts this client from its per-IP limit. */
const MAX_IN_FLIGHT_EXCHANGES = 50;
/** How many of those one caller IP may have, so a single address can't take them all. */
const MAX_IN_FLIGHT_PER_CALLER = 40;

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
    /**
     * `invalid`: the token is bad, expired or revoked (401). `unavailable`: the AS could not answer,
     * or too many exchanges are already waiting on it (503). `rate_limited`: this caller had too many
     * tokens refused recently (429).
     */
    readonly kind: "invalid" | "unavailable" | "rate_limited",
    message: string,
  ) {
    super(message);
  }
}

type CachedToken = { token: string; expiresAt: number };
const cache = new Map<string, CachedToken>();
/** Subject-token hash → when the refusal stops being answered from memory. */
const refused = new Map<string, number>();
/** Caller IP → refused exchanges in the current window. */
const callerRefusals = new Map<string, { count: number; windowEndsAt: number }>();
/** Caller IP → exchanges it started that are still waiting on the AS. */
const callerPending = new Map<string, number>();
const inFlight = new Map<string, Promise<string>>();

function cacheKey(subjectToken: string): string {
  return createHash("sha256").update(subjectToken).digest("hex");
}

/** Map keeps insertion order, so the first key is the oldest. */
function setBounded<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function callerLimited(caller: string | undefined, now: number): boolean {
  if (!caller) return false;
  const entry = callerRefusals.get(caller);
  return entry !== undefined && entry.windowEndsAt > now && entry.count >= MAX_REFUSALS_PER_CALLER;
}

/**
 * Not the refusal limit: claude.ai and other directory clients connect from a few shared addresses,
 * so many waiting exchanges from one of them can all be valid sign-ins. This only keeps one address
 * from taking every slot.
 */
function callerBusy(caller: string | undefined): boolean {
  return caller !== undefined && (callerPending.get(caller) ?? 0) >= MAX_IN_FLIGHT_PER_CALLER;
}

function trackPending(caller: string | undefined, delta: 1 | -1): void {
  if (!caller) return;
  const count = (callerPending.get(caller) ?? 0) + delta;
  if (count > 0) callerPending.set(caller, count);
  else callerPending.delete(caller);
}

function recordRefusal(key: string, caller: string | undefined, now: number): void {
  setBounded(refused, key, now + REFUSED_TTL_MS);
  if (!caller) return;
  const entry = callerRefusals.get(caller);
  if (entry && entry.windowEndsAt > now) {
    entry.count += 1;
  } else {
    setBounded(callerRefusals, caller, { count: 1, windowEndsAt: now + REFUSAL_WINDOW_SECONDS * 1000 });
  }
}

export function resetTokenExchangeCache(): void {
  cache.clear();
  refused.clear();
  callerRefusals.clear();
  callerPending.clear();
  inFlight.clear();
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
 *
 * Anyone can send a made-up `osoat_` token, and each exchange holds an AS call for up to 10 s.
 * So a malformed token never reaches the AS, a refused one is refused from memory for a minute,
 * concurrent exchanges of one token share a call, a `caller` IP with too many refusals is
 * rate-limited, and at most MAX_IN_FLIGHT_EXCHANGES calls wait on the AS at once, of which one
 * `caller` IP gets at most MAX_IN_FLIGHT_PER_CALLER. A token that is already cached is answered before any of those limits, and one that is due
 * for refresh but not yet expired is answered from the cache when a limit stops the refresh.
 */
export async function exchangeAccessToken(
  settings: OAuthSettings,
  subjectToken: string,
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
  caller?: string,
): Promise<string> {
  if (!ACCESS_TOKEN_SHAPE.test(subjectToken)) {
    throw new TokenExchangeError("invalid", "The OutboundSync sign-in is invalid, expired or revoked.");
  }
  const key = cacheKey(subjectToken);
  const cached = cache.get(key);
  if (cached && cached.expiresAt - EXPIRY_SKEW_MS > now) {
    return cached.token;
  }
  const stillValid = cached && cached.expiresAt > now ? cached.token : undefined;
  if (!stillValid) cache.delete(key);

  const refusedUntil = refused.get(key);
  if (refusedUntil !== undefined && refusedUntil > now) {
    throw new TokenExchangeError("invalid", "The OutboundSync sign-in is invalid, expired or revoked.");
  }
  refused.delete(key);

  const pending = inFlight.get(key);
  if (pending) {
    return pending;
  }
  if (callerLimited(caller, now)) {
    if (stillValid) return stillValid;
    throw new TokenExchangeError("rate_limited", "Too many invalid OutboundSync sign-ins from this address.");
  }
  if (inFlight.size >= MAX_IN_FLIGHT_EXCHANGES || callerBusy(caller)) {
    if (stillValid) return stillValid;
    throw new TokenExchangeError("unavailable", "Too many OutboundSync sign-ins are being checked right now.");
  }

  cache.delete(key);
  const exchange = requestExchange(settings, subjectToken, key, fetchImpl, now).catch((err: unknown) => {
    if (err instanceof TokenExchangeError && err.kind === "invalid") {
      recordRefusal(key, caller, now);
    }
    throw err;
  });
  inFlight.set(key, exchange);
  trackPending(caller, 1);
  try {
    return await exchange;
  } finally {
    trackPending(caller, -1);
    if (inFlight.get(key) === exchange) inFlight.delete(key);
  }
}

async function requestExchange(
  settings: OAuthSettings,
  subjectToken: string,
  key: string,
  fetchImpl: typeof fetch,
  now: number,
): Promise<string> {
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
    setBounded(cache, key, { token: payload.access_token, expiresAt: now + ttlSeconds * 1000 });
    return payload.access_token;
  }
  // A refused subject token is the user's to fix (sign in again). Our own client being
  // refused (invalid_client) or a 5xx is ours: 503, never a silent pass.
  if (res.status === 400 && (payload?.error === "invalid_grant" || payload?.error === "invalid_request")) {
    throw new TokenExchangeError("invalid", "The OutboundSync sign-in is invalid, expired or revoked.");
  }
  throw new TokenExchangeError("unavailable", `Token exchange failed with HTTP ${res.status}.`);
}
