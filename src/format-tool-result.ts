import type { CallToolResult } from "@modelcontextprotocol/server";
import { OutboundSyncApiError } from "./errors.js";

export function successResult(data: unknown): CallToolResult {
  // structuredContent for hosts that support it; text is the fallback.
  // Do not set resultType — the SDK stamps it on the 2026-07-28 wire.
  return {
    structuredContent: data as Record<string, unknown>,
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
}

// isError results skip outputSchema validation, so the error envelope need
// not match the tool's declared schema.
export function errorResult(err: unknown): CallToolResult {
  const payload =
    err instanceof OutboundSyncApiError
      ? {
          code: err.code,
          message: err.message,
          ...(err.status !== undefined && { status: err.status }),
          ...(err.retryAfterSeconds !== undefined && { retryAfterSeconds: err.retryAfterSeconds }),
          ...(err.remediation && { remediation: err.remediation }),
        }
      : {
          code: "internal_error",
          message: err instanceof Error ? err.message : String(err),
        };

  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ error: payload }, null, 2) }],
  };
}
