import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { OutboundSyncApiError } from "./errors.js";
import { apiGet, apiRequest } from "./outboundsync-client.js";

const realFetch = globalThis.fetch;

type FetchStub = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;

function stubFetch(responses: Array<() => Response>): { calls: number } {
  const state = { calls: 0 };
  globalThis.fetch = (async () => {
    const make = responses[Math.min(state.calls, responses.length - 1)];
    state.calls += 1;
    return make();
  }) as FetchStub as typeof fetch;
  return state;
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

async function expectApiError(promise: Promise<unknown>): Promise<OutboundSyncApiError> {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof OutboundSyncApiError, `expected OutboundSyncApiError, got ${err}`);
    return err;
  }
  assert.fail("expected apiGet to throw");
}

describe("apiGet", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("returns parsed JSON on 200", async () => {
    const state = stubFetch([() => jsonResponse({ ok: true })]);
    assert.deepEqual(await apiGet("/me", "osapi_x"), { ok: true });
    assert.equal(state.calls, 1);
  });

  it("sends Authorization and User-Agent headers", async () => {
    let seen: Record<string, string> = {};
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      seen = init?.headers as Record<string, string>;
      return jsonResponse({});
    }) as typeof fetch;
    await apiGet("/me", "osapi_x");
    assert.equal(seen["Authorization"], "Bearer osapi_x");
    assert.match(seen["User-Agent"] ?? "", /^outboundsync-mcp\/\d+\.\d+\.\d+(\.\d+)?$/);
  });

  it("maps 401 to unauthorized without retrying", async () => {
    const state = stubFetch([() => jsonResponse({}, 401)]);
    const err = await expectApiError(apiGet("/me", "osapi_bad"));
    assert.equal(err.code, "unauthorized");
    assert.equal(state.calls, 1);
  });

  it("maps 403 to forbidden", async () => {
    stubFetch([() => jsonResponse({}, 403)]);
    const err = await expectApiError(apiGet("/me", "osapi_x"));
    assert.equal(err.code, "forbidden");
  });

  it("surfaces upstream 403 message (write scope / account-scoped key)", async () => {
    stubFetch([() => jsonResponse({ message: "Webhook endpoint management requires an account-scoped API key" }, 403)]);
    const err = await expectApiError(apiGet("/webhooks", "osapi_x"));
    assert.equal(err.code, "forbidden");
    assert.match(err.message, /account-scoped/);
    assert.match(err.remediation ?? "", /Platform access → API keys/, "remediation should not just repeat the message");
  });

  it("rejects a 2xx body that is not a JSON object", async () => {
    for (const make of [
      () => new Response("<html>maintenance</html>", { status: 200, headers: { "Content-Type": "text/html" } }),
      () => jsonResponse([1, 2, 3]),
      () => jsonResponse("just a string"),
    ]) {
      stubFetch([make]);
      const err = await expectApiError(apiGet("/me", "osapi_x"));
      assert.equal(err.code, "upstream_error");
      assert.match(err.message, /non-JSON/);
    }
  });

  it("returns { ok: true } on 204", async () => {
    stubFetch([() => new Response(null, { status: 204 })]);
    assert.deepEqual(await apiRequest({ method: "DELETE", path: "/webhooks/oswhk_x", apiKey: "osapi_x" }), {
      ok: true,
    });
  });

  it("sends POST JSON body", async () => {
    let seenMethod = "";
    let seenBody = "";
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      seenMethod = init?.method ?? "";
      seenBody = String(init?.body ?? "");
      return jsonResponse({ queued: true, syncId: 1 });
    }) as typeof fetch;
    await apiRequest({
      method: "POST",
      path: "/syncs/1/retry",
      apiKey: "osapi_x",
      body: undefined,
    });
    assert.equal(seenMethod, "POST");
    assert.equal(seenBody, "");
  });

  it("appends query strings on GET", async () => {
    let seenUrl = "";
    globalThis.fetch = (async (url: unknown) => {
      seenUrl = String(url);
      return jsonResponse({ count: 1 });
    }) as typeof fetch;
    await apiRequest({
      method: "GET",
      path: "/requests/metrics",
      apiKey: "osapi_x",
      query: { from: "2026-01-01", to: "2026-01-02" },
    });
    assert.match(seenUrl, /\/requests\/metrics\?from=2026-01-01&to=2026-01-02$/);
  });

  it("retries a 429 whose Retry-After fits the budget", async () => {
    const state = stubFetch([
      () => jsonResponse({}, 429, { "Retry-After": "0" }),
      () => jsonResponse({ ok: true }),
    ]);
    assert.deepEqual(await apiGet("/me", "osapi_x"), { ok: true });
    assert.equal(state.calls, 2);
  });

  it("returns rate_limited immediately when Retry-After exceeds the budget", async () => {
    const state = stubFetch([() => jsonResponse({}, 429, { "Retry-After": "3600" })]);
    const startedAt = Date.now();
    const err = await expectApiError(apiGet("/me", "osapi_x"));
    assert.equal(err.code, "rate_limited");
    assert.equal(err.retryAfterSeconds, 3600);
    assert.equal(state.calls, 1);
    assert.ok(Date.now() - startedAt < 1000, "must not sleep on an over-budget Retry-After");
  });

  it("retries a 5xx once, then succeeds", async () => {
    const state = stubFetch([() => jsonResponse({}, 500), () => jsonResponse({ ok: true })]);
    assert.deepEqual(await apiGet("/me", "osapi_x"), { ok: true });
    assert.equal(state.calls, 2);
  });

  it("gives up after the single 5xx retry", async () => {
    const state = stubFetch([() => jsonResponse({}, 500)]);
    const err = await expectApiError(apiGet("/me", "osapi_x"));
    assert.equal(err.code, "upstream_error");
    assert.equal(err.status, 500);
    assert.equal(state.calls, 2);
  });

  it("returns a 504 query-limit error without retrying", async () => {
    const body = {
      statusCode: 504,
      error: "Gateway Timeout",
      message: "Request exceeded the 20s query time limit. Narrow the from/to window or pass connectionId.",
    };
    const state = stubFetch([() => jsonResponse(body, 504)]);
    const err = await expectApiError(apiGet("/syncs/metrics", "osapi_x"));
    assert.equal(err.code, "upstream_error");
    assert.equal(err.status, 504);
    assert.match(err.message, /20s query time limit/);
    assert.match(err.remediation ?? "", /connectionId/);
    assert.equal(state.calls, 1);
  });

  // A 5xx can arrive after the API already committed the write. Retrying then
  // double-queues a CRM sync or creates a second webhook endpoint.
  it("does not retry a 5xx on non-idempotent methods", async () => {
    for (const method of ["POST", "PATCH", "DELETE"] as const) {
      const state = stubFetch([() => jsonResponse({}, 500)]);
      const err = await expectApiError(apiRequest({ method, path: "/webhooks", apiKey: "osapi_x" }));
      assert.equal(err.code, "upstream_error");
      assert.equal(state.calls, 1, `${method} must be attempted exactly once`);
    }
  });

  it("still retries a 5xx on GET", async () => {
    const state = stubFetch([() => jsonResponse({}, 500), () => jsonResponse({ ok: true })]);
    assert.deepEqual(await apiGet("/me", "osapi_x"), { ok: true });
    assert.equal(state.calls, 2);
  });

  // The query string carries prospect email / profileUrl on /contacts/outreach.
  it("keeps the query string out of network error messages", async () => {
    globalThis.fetch = (async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;
    const err = await expectApiError(
      apiRequest({
        method: "GET",
        path: "/contacts/outreach",
        apiKey: "osapi_x",
        query: { email: "jane@acme.com", profileUrl: "https://linkedin.com/in/jane" },
      }),
    );
    assert.doesNotMatch(err.message, /jane@acme\.com/);
    assert.doesNotMatch(err.message, /linkedin/);
    assert.match(err.message, /\/contacts\/outreach/);
  });

  it("maps 400 and 422 to bad_request without retrying, joining validation arrays", async () => {
    for (const status of [400, 422]) {
      const state = stubFetch([
        () => jsonResponse({ message: ["from must be a valid ISO 8601 date string", "to must be a valid ISO 8601 date string"] }, status),
      ]);
      const err = await expectApiError(apiGet("/syncs", "osapi_x"));
      assert.equal(err.code, "bad_request");
      assert.equal(err.status, status);
      assert.match(err.message, /from must be .*; to must be/);
      assert.equal(state.calls, 1);
    }
  });

  it("surfaces the bulk-retry window on a 409 SyncBulkRetryConflict", async () => {
    const state = stubFetch([
      () =>
        jsonResponse(
          {
            statusCode: 409,
            error: "Conflict",
            message: "Bulk retry already requested for this source",
            retryAvailableAt: "2026-11-17T10:00:00.000Z",
            retryAfterSeconds: 3600,
          },
          409,
        ),
    ]);
    const err = await expectApiError(
      apiRequest({ method: "POST", path: "/sources/7/syncs/retry", apiKey: "osapi_x" }),
    );
    assert.equal(err.code, "upstream_error");
    assert.equal(err.status, 409);
    assert.equal(err.retryAfterSeconds, 3600);
    assert.match(err.message, /Bulk retry already requested/);
    assert.match(err.remediation ?? "", /2026-11-17T10:00:00\.000Z/);
    assert.match(err.remediation ?? "", /retry_sync/);
    assert.equal(state.calls, 1);
  });

  it("keeps other 409s generic", async () => {
    stubFetch([() => jsonResponse({ statusCode: 409, message: "Sync is paused for this connection" }, 409)]);
    const err = await expectApiError(apiRequest({ method: "POST", path: "/syncs/1/retry", apiKey: "osapi_x" }));
    assert.equal(err.code, "upstream_error");
    assert.equal(err.status, 409);
    assert.equal(err.retryAfterSeconds, undefined);
    assert.equal(err.remediation, undefined);
    assert.match(err.message, /paused/);
  });

  it("maps 404 to not_found", async () => {
    stubFetch([() => jsonResponse({ message: "Sync 999999999 not found" }, 404)]);
    const err = await expectApiError(apiGet("/syncs/999999999", "osapi_x"));
    assert.equal(err.code, "not_found");
    assert.equal(err.status, 404);
    assert.match(err.remediation ?? "", /List the parent resource/);
  });

  it("maps a request timeout to timeout, not upstream_error", async () => {
    globalThis.fetch = (async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    }) as typeof fetch;
    const err = await expectApiError(
      apiRequest({ method: "GET", path: "/contacts/outreach", apiKey: "osapi_x", query: { email: "jane@acme.com" } }),
    );
    assert.equal(err.code, "timeout");
    assert.match(err.remediation ?? "", /unknown, not empty/);
    assert.doesNotMatch(err.message, /jane@acme\.com/);
  });

  it("tailors 403 remediation to the upstream cause", async () => {
    const cases: Array<[string, RegExp]> = [
      ["Platform webhooks are not enabled for this account", /admin or support/],
      ["Block lists are not enabled for this connection", /plan/],
      ["This action requires the write scope", /ask OutboundSync support to issue a write-scoped key/],
      ["API access is not enabled for this account", /ask OutboundSync support to enable it/],
    ];
    for (const [message, expected] of cases) {
      stubFetch([() => jsonResponse({ message }, 403)]);
      const err = await expectApiError(apiGet("/events", "osapi_x"));
      assert.equal(err.code, "forbidden");
      assert.match(err.remediation ?? "", expected, message);
    }
  });

  it("explains a non-JSON 2xx as a transient hosting-layer response, not an unshipped route", async () => {
    stubFetch([() => new Response("<!doctype html>", { status: 200, headers: { "Content-Type": "text/html" } })]);
    const err = await expectApiError(apiGet("/me", "osapi_x"));
    assert.equal(err.code, "upstream_error");
    assert.match(err.remediation ?? "", /hosting layer/);
    assert.match(err.remediation ?? "", /retry/);
    assert.doesNotMatch(err.remediation ?? "", /not shipped/);
  });

  it("maps an unshipped route's JSON 404 to not_found", async () => {
    stubFetch([
      () => jsonResponse({ statusCode: 404, error: "Not Found", message: "Cannot GET /api/v1/blocklists/1/entries" }, 404),
    ]);
    const err = await expectApiError(apiGet("/blocklists/1/entries", "osapi_x"));
    assert.equal(err.code, "not_found");
    assert.equal(err.status, 404);
    assert.match(err.message, /Cannot GET/);
    assert.match(err.remediation ?? "", /not shipped/);
  });

  it("maps network failures to upstream_error", async () => {
    globalThis.fetch = (async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;
    const err = await expectApiError(apiGet("/me", "osapi_x"));
    assert.equal(err.code, "upstream_error");
    assert.match(err.message, /ECONNREFUSED/);
  });
});
