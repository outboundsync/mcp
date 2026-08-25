export type ApiErrorCode =
  | "auth_required"
  | "unauthorized"
  | "forbidden"
  | "rate_limited"
  | "upstream_error";

export class OutboundSyncApiError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    message: string,
    public readonly status?: number,
    public readonly retryAfterSeconds?: number,
    public readonly remediation?: string,
  ) {
    super(message);
    this.name = "OutboundSyncApiError";
  }
}
