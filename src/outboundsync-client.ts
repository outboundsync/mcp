import type { HttpMethod } from "./build-request.js";
import { toQueryString } from "./build-request.js";
import { OutboundSyncApiError } from "./errors.js";
import { VERSION } from "./version.js";

const DEFAULT_BASE_URL = "https://app.outboundsync.com/api/v1";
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

export interface ApiRequestOptions {
  method: HttpMethod;
  path: string;
  apiKey: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
}

export async function apiRequest(options: ApiRequestOptions): Promise<unknown> {
  const { method, path, apiKey, query, body } = options;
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

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(Math.max(1, Math.min(REQUEST_TIMEOUT_MS, remainingBudget))),
      });
    } catch (err) {
      throw new OutboundSyncApiError(
        "upstream_error",
        `Could not reach the OutboundSync API at ${safeUrl}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (res.ok) {
      if (res.status === 204 || res.status === 205) return { ok: true };
      const parsed = await readBody(res);
      if (parsed === undefined) return { ok: true };
      // Every v1 route answers with a JSON object. Anything else (an HTML page
      // from a proxy, a bare string) cannot be structuredContent — fail loudly
      // rather than hand the model garbage.
      if (!isPlainObject(parsed)) {
        throw new OutboundSyncApiError(
          "upstream_error",
          `OutboundSync API returned a non-JSON response for ${method} ${path}.`,
          res.status,
        );
      }
      return parsed;
    }

    const errorBody = await readBody(res);
    const detail = nestMessage(errorBody);

    if (res.status === 401) {
      throw new OutboundSyncApiError(
        "unauthorized",
        detail ?? "Invalid API key.",
        401,
        undefined,
        "Verify the key (osapi_...) in the OutboundSync dashboard at https://app.outboundsync.com and that it has not been revoked.",
      );
    }

    if (res.status === 403) {
      throw new OutboundSyncApiError(
        "forbidden",
        detail ?? "API access is not enabled for this account.",
        403,
        undefined,
        "Enable API access for at least one connection in the OutboundSync dashboard at https://app.outboundsync.com. Write tools also require a key with the write scope; webhook management requires an account-scoped key.",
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

    // GET only: a 5xx can arrive after the API already committed a write, so
    // retrying POST/PATCH/DELETE risks duplicating it.
    if (
      res.status >= 500 &&
      method === "GET" &&
      !retried5xx &&
      Date.now() - startedAt + 1000 <= RETRY_BUDGET_MS
    ) {
      retried5xx = true;
      await sleep(1000);
      continue;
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
