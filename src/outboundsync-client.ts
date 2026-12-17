import type { HttpMethod } from "./build-request.js";
import { toQueryString } from "./build-request.js";
import { OutboundSyncApiError } from "./errors.js";
import { OAUTH_EXCHANGED_TOKEN_PREFIX, READ_ONLY_CONNECTION_MESSAGE, isScopeRefusal } from "./oauth.js";
import { VERSION } from "./version.js";

const DEFAULT_BASE_URL = "https://app.outboundsync.com/api/v1";
// Dashboard: Platform access → API keys (osapi_ keys only; SEP secrets live under External API keys).
const API_KEYS_URL = "https://app.outboundsync.com/admin/dashboard/api-keys";
const REQUEST_TIMEOUT_MS = 30_000;
// Overall budget across all attempts for one logical call — not per-attempt.
const RETRY_BUDGET_MS = 30_000;

const USER_AGENT = `outboundsync-mcp/${VERSION}`;

function baseUrl(): string {
  return (process.env.OUTBOUNDSYNC_API_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/$/, "");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfter(res: Response): number {
  const raw = res.headers.get("retry-after");
  const seconds = raw ? Number(raw) : NaN;
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : 60;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nestMessage(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const message = (body as { message?: unknown }).message;
  if (typeof message === "string" && message.length > 0) return message;
  if (Array.isArray(message) && message.every((item) => typeof item === "string")) {
    return message.join("; ");
  }
  return undefined;
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (text.length === 0) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** OAuth callers have no API key to fix: they reconnect the app instead. */
function isOAuthCaller(apiKey: string): boolean {
  return apiKey.startsWith(OAUTH_EXCHANGED_TOKEN_PREFIX);
}

// Each 403 cause has a different fix; match the upstream message so the model
// relays the right one instead of a generic list.
function forbiddenRemediation(detail: string | undefined, oauthCaller: boolean): string {
  const text = detail ?? "";
  if (!oauthCaller && /account-scoped/i.test(text)) {
    return `Create an account-scoped key under Platform access → API keys (${API_KEYS_URL}); connection-scoped keys cannot manage platform webhooks.`;
  }
  if (/platform webhooks are not enabled/i.test(text)) {
    return "Platform webhooks (Sync Monitoring) are not enabled for this account. Ask an OutboundSync admin or support to enable them; there is no API call for this.";
  }
  if (/block ?lists are not enabled/i.test(text)) {
    return "Block lists are not enabled for this connection's plan. Enable them in the OutboundSync dashboard before resyncing.";
  }
  if (oauthCaller) {
    return isScopeRefusal(detail)
      ? "Reconnect OutboundSync in this app and leave \"Allow changes\" ticked. Creating an API key will not help."
      : "The workspace or your role does not allow this. Ask a workspace admin, or OutboundSync support if API access is not enabled for the workspace. Creating an API key will not help.";
  }
  if (/write/i.test(text)) {
    return `This tool needs an API key with the write scope. Create a new key under Platform access → API keys (${API_KEYS_URL}); keys created there include write, but some older keys are read-only.`;
  }
  return "If API access is not enabled for any connection on this account, ask OutboundSync support to enable it; there is no API call for this. Write tools also require a key with the write scope; webhook management requires an account-scoped key.";
}

function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

export interface ApiRequestOptions {
  method: HttpMethod;
  path: string;
  apiKey: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  /** The MCP caller's address (Fly-Client-IP), relayed so the API rate-limits per caller (OS-2309). */
  clientIp?: string;
}

/**
 * The internal OAuth client secret, sent on every API call when OAuth is configured so the
 * API trusts the relayed client IP (OS-2309). Same value as OAUTH_MCP_CLIENT_SECRET on the API.
 */
function mcpServiceSecret(): string | undefined {
  const enabled = ["true", "1", "on"].includes((process.env.OAUTH_ENABLED ?? "").trim().toLowerCase());
  const secret = process.env.OAUTH_MCP_CLIENT_SECRET?.trim();
  return enabled && secret ? secret : undefined;
}

export async function apiRequest(options: ApiRequestOptions): Promise<unknown> {
  const { method, path, apiKey, query, body, clientIp } = options;
  const serviceSecret = mcpServiceSecret();
  const url = `${baseUrl()}${path}${query ? toQueryString(query) : ""}`;
  // Never interpolate `url` into an error: the query string carries prospect
  // email / profileUrl on /contacts/outreach and would leak into model output.
  const safeUrl = `${baseUrl()}${path}`;
  const startedAt = Date.now();
  let retried5xx = false;
  let retried429 = false;

  for (;;) {
    const remainingBudget = RETRY_BUDGET_MS - (Date.now() - startedAt);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (serviceSecret && clientIp) {
      headers["X-OutboundSync-MCP-Auth"] = serviceSecret;
      headers["X-OutboundSync-Client-IP"] = clientIp;
    }

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(Math.max(1, Math.min(REQUEST_TIMEOUT_MS, remainingBudget))),
      });
    } catch (err) {
      if (isTimeout(err)) {
        throw new OutboundSyncApiError(
          "timeout",
          `The OutboundSync API did not answer ${method} ${path} in time.`,
          undefined,
          undefined,
          "Treat the result as unknown, not empty. Retry once; for date-range tools, narrow the range. /contacts/outreach and /account/metrics are the slowest routes.",
        );
      }
      throw new OutboundSyncApiError(
        "upstream_error",
        `Could not reach the OutboundSync API at ${safeUrl}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (res.ok) {
      if (res.status === 204 || res.status === 205) return { ok: true };
      const parsed = await readBody(res);
      if (parsed === undefined) return { ok: true };
      // Every v1 route answers with a JSON object, and unknown routes are a JSON
      // 404 (OS-1603). Anything else (an HTML page from the hosting layer during a
      // deploy or incident, a bare string) cannot be structuredContent — fail
      // loudly rather than hand the model garbage.
      if (!isPlainObject(parsed)) {
        throw new OutboundSyncApiError(
          "upstream_error",
          `OutboundSync API returned a non-JSON response for ${method} ${path}.`,
          res.status,
          undefined,
          "The hosting layer answered instead of the API, which happens briefly during a deploy or incident. Treat the result as unknown, not empty, and retry shortly.",
        );
      }
      return parsed;
    }

    const errorBody = await readBody(res);
    const detail = nestMessage(errorBody);

    if (res.status === 401 && isOAuthCaller(apiKey)) {
      // The API's uniform 401 copy says "Invalid API key", which is wrong for this caller.
      throw new OutboundSyncApiError(
        "unauthorized",
        "Your OutboundSync sign-in expired or was revoked.",
        401,
        undefined,
        "Reconnect OutboundSync in this app and sign in again. Creating an API key will not help.",
      );
    }

    if (res.status === 401) {
      throw new OutboundSyncApiError(
        "unauthorized",
        detail ?? "Invalid API key.",
        401,
        undefined,
        `Verify the key (osapi_...) under Platform access → API keys (${API_KEYS_URL}) and that it has not been revoked.`,
      );
    }

    if (res.status === 403) {
      const oauthCaller = isOAuthCaller(apiKey);
      throw new OutboundSyncApiError(
        "forbidden",
        // The API's scope copy says "API key requires the "write" scope", which is wrong for a signed-in app.
        oauthCaller && isScopeRefusal(detail)
          ? READ_ONLY_CONNECTION_MESSAGE
          : (detail ?? "API access is not enabled for this account."),
        403,
        undefined,
        forbiddenRemediation(detail, oauthCaller),
      );
    }

    if (res.status === 429) {
      const retryAfterSeconds = parseRetryAfter(res);
      const elapsed = Date.now() - startedAt;
      if (!retried429 && elapsed + retryAfterSeconds * 1000 <= RETRY_BUDGET_MS) {
        retried429 = true;
        await sleep(retryAfterSeconds * 1000);
        continue;
      }
      throw new OutboundSyncApiError(
        "rate_limited",
        detail ?? "OutboundSync API rate limit exceeded.",
        429,
        retryAfterSeconds,
        `Wait ${retryAfterSeconds}s and retry. Limits are shared per account.`,
      );
    }

    // POST /sources/{sourceId}/syncs/retry inside its 24h window answers 409
    // SyncBulkRetryConflict, which carries when the next bulk retry is allowed.
    // Other 409s (sync not eligible, blocklist resync) keep the generic mapping.
    if (res.status === 409 && isPlainObject(errorBody) && typeof errorBody.retryAfterSeconds === "number") {
      const at = typeof errorBody.retryAvailableAt === "string" ? ` at ${errorBody.retryAvailableAt}` : "";
      throw new OutboundSyncApiError(
        "upstream_error",
        detail ?? `A bulk retry was already requested for this source in the last 24 hours.`,
        409,
        errorBody.retryAfterSeconds,
        `The bulk retry window for this source is spent; the next one is accepted${at} (in ${errorBody.retryAfterSeconds}s). Do not retry before then. retry_sync on individual sync ids has no daily limit.`,
      );
    }

    // GET only: a 5xx can arrive after the API already committed a write, so
    // retrying POST/PATCH/DELETE risks duplicating it. Never a 504: the API
    // already spent its 20s query budget, so the same window would time out
    // again and the retry would usually run into our own timeout instead.
    if (
      res.status >= 500 &&
      res.status !== 504 &&
      method === "GET" &&
      !retried5xx &&
      Date.now() - startedAt + 1000 <= RETRY_BUDGET_MS
    ) {
      retried5xx = true;
      await sleep(1000);
      continue;
    }

    if (res.status === 400 || res.status === 422) {
      throw new OutboundSyncApiError(
        "bad_request",
        detail ?? `OutboundSync API rejected the ${method} ${path} request.`,
        res.status,
        undefined,
        "Fix the arguments named in the message and call again; retrying unchanged will fail the same way.",
      );
    }

    if (res.status === 404) {
      throw new OutboundSyncApiError(
        "not_found",
        detail ?? `Not found: ${method} ${path}.`,
        404,
        undefined,
        "The id does not exist or is outside this key's access, or the route is not shipped (\"Cannot GET …\"). List the parent resource to find a valid id; do not retry an unshipped route.",
      );
    }

    if (res.status === 504) {
      throw new OutboundSyncApiError(
        "upstream_error",
        detail ?? `OutboundSync API exceeded its query time limit for ${method} ${path}.`,
        504,
        undefined,
        "The API cancelled the query at its 20s limit; nothing was written. Treat the result as unknown, not empty. Narrow from/to or pass connectionId, then retry.",
      );
    }

    throw new OutboundSyncApiError(
      "upstream_error",
      detail ?? `OutboundSync API returned HTTP ${res.status} for ${method} ${path}.`,
      res.status,
    );
  }
}

export async function apiGet(path: string, apiKey: string): Promise<unknown> {
  return apiRequest({ method: "GET", path, apiKey });
}

export { USER_AGENT, VERSION };
