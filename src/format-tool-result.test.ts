import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OutboundSyncApiError } from "./errors.js";
import { errorResult, successResult } from "./format-tool-result.js";

function textPayload(result: { content: Array<{ type: string; text?: string }> }): unknown {
  assert.equal(result.content[0]?.type, "text");
  return JSON.parse(result.content[0]?.text ?? "");
}

describe("successResult", () => {
  it("returns structuredContent plus a JSON text fallback", () => {
    const data = { ready: true, connections: [] };
    const result = successResult(data);
    assert.equal(result.isError, undefined);
    assert.deepEqual(result.structuredContent, data);
    assert.deepEqual(textPayload(result as never), data);
  });
});

describe("errorResult", () => {
  it("serializes an OutboundSyncApiError with retryAfterSeconds and remediation", () => {
    const result = errorResult(
      new OutboundSyncApiError("rate_limited", "Too many requests.", 429, 30, "Wait 30s."),
    );
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent, undefined);
    assert.deepEqual(textPayload(result as never), {
      error: {
        code: "rate_limited",
        message: "Too many requests.",
        status: 429,
        retryAfterSeconds: 30,
        remediation: "Wait 30s.",
      },
    });
  });

  it("omits optional fields when unset", () => {
    const result = errorResult(new OutboundSyncApiError("auth_required", "No key."));
    assert.deepEqual(textPayload(result as never), {
      error: { code: "auth_required", message: "No key." },
    });
  });

  // Upstream messages rarely name the status; the agent needs it to tell a
  // 409 (already syncing) or 404 from a retryable 5xx.
  it("includes the upstream HTTP status", () => {
    const result = errorResult(
      new OutboundSyncApiError("upstream_error", "Blocklist is already syncing.", 409),
    );
    assert.deepEqual(textPayload(result as never), {
      error: { code: "upstream_error", message: "Blocklist is already syncing.", status: 409 },
    });
  });

  it("wraps unexpected errors as internal_error", () => {
    const result = errorResult(new Error("boom"));
    assert.equal(result.isError, true);
    assert.deepEqual(textPayload(result as never), {
      error: { code: "internal_error", message: "boom" },
    });
  });
});
