import type { ServerContext } from "@modelcontextprotocol/server";

export type ToolContext = ServerContext;

export function extractBearerToken(headerValue: string | null | undefined): string | null {
  const match = headerValue?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
}

/**
 * Whether the operator's own OUTBOUNDSYNC_API_KEY may stand in for a caller's
 * credential. Fail closed: two independent conditions must both hold, and
 * production is refused unconditionally regardless of the opt-in.
 *
 * Without the explicit opt-in, a deploy that merely forgets to set NODE_ENV
 * would serve every unauthenticated caller using the operator's own key.
 */
export function envKeyFallbackEnabled(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  if (process.env.OUTBOUNDSYNC_ALLOW_ENV_KEY !== "true") return false;
  return Boolean(process.env.OUTBOUNDSYNC_API_KEY);
}

/**
 * Resolution order:
 * 1. Authorization: Bearer <token> on the HTTP request that carried the tool call
 * 2. ctx.http.authInfo.token (pass-through when a verifier set req.auth)
 * 3. OUTBOUNDSYNC_API_KEY — only when envKeyFallbackEnabled(); never in production
 */
export function resolveApiKey(ctx: ToolContext): string | null {
  const fromHeader = extractBearerToken(ctx.http?.req?.headers.get("authorization") ?? undefined);
  if (fromHeader) return fromHeader;
  if (ctx.http?.authInfo?.token) return ctx.http.authInfo.token;
  if (envKeyFallbackEnabled()) return process.env.OUTBOUNDSYNC_API_KEY ?? null;
  return null;
}
