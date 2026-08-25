// TS types for the API v1 contract, derived from the zod schemas in
// schemas.ts (the single source of truth) so they cannot drift from what is
// validated at runtime. Re-diff schemas.ts against outboundsync/docs/api/v1.md
// and packages/models/src/api/v1 before deploy (contract-drift guard).

import type { z } from "zod";
import type {
  accountStatusResponse,
  componentStatus,
  connectionStatus,
  connectionsResponse,
  issueDetail,
  meResponse,
  sourcesResponse,
} from "./schemas.js";

export type ComponentStatus = z.infer<typeof componentStatus>;

// Known issue codes per v1.md. IssueDetail.code is validated as a plain string
// for forward compatibility, so treat these unions as documentation of the
// codes upstream emits today, not an exhaustive runtime guarantee.
export type BlockerCode = "crm_disconnected" | "sync_not_enabled" | "no_sources";

export type WarningCode =
  | "destinations_not_configured"
  | "blocklists_not_configured"
  | "blocklists_error";

export type IssueDetail = z.infer<typeof issueDetail>;
export type ConnectionStatus = z.infer<typeof connectionStatus>;

export type MeResponse = z.infer<typeof meResponse>;
export type AccountStatusResponse = z.infer<typeof accountStatusResponse>;
export type ConnectionsResponse = z.infer<typeof connectionsResponse>;
export type SourcesResponse = z.infer<typeof sourcesResponse>;
