import { z } from "zod";

// Single source of truth aligned with outboundsync/packages/models/src/api/v1
// and the published v1 OpenAPI document.
//
// These schemas describe the contract as we understand it today. They are NOT
// what gates a tool response: every outputSchema is rebuilt permissively at
// registration (see types/permissive.ts) so upstream drift degrades to
// pass-through rather than discarding a customer's data. Inputs stay strict —
// we control what we send upstream, and rejecting a bad argument locally is
// cheaper and clearer than an opaque 400.

export const emptyInput = z.object({});

export const isoDateTime = z.iso
  .datetime({ offset: true })
  .describe("ISO-8601 timestamp, e.g. 2026-08-01T00:00:00Z");

/**
 * Mirrors parseRequiredDateRange in outboundsync/apps/server/src/api/v1/
 * v1-observability.util.ts: a flat 31 × 24h cap (inclusive), from <= to.
 * Checked locally for a clearer error; keep in sync if upstream changes.
 */
export const MAX_RANGE_DAYS = 31;
const DAY_MS = 24 * 60 * 60 * 1000;

const positiveId = (description: string) => z.number().int().positive().describe(description);
const sourceIdFilter = positiveId("Only this inbound source (id from list_sources).").optional();
const connectionIdFilter = positiveId("Only this CRM connection (id from list_connections).").optional();
const webhookId = z.string().min(1).describe("Webhook id (oswhk_...)");

const pageInput = z.object({
  cursor: z.string().optional().describe("Opaque nextCursor from the previous page."),
  limit: z.number().int().min(1).max(500).optional().describe("Page size (default 100, max 500)."),
});

// Platform webhook deliveries and events page smaller upstream (OpenAPI:
// default 25, max 100) than the observability lists.
const webhookPageInput = z.object({
  cursor: z.string().optional().describe("Opaque nextCursor from the previous page."),
  limit: z.number().int().min(1).max(100).optional().describe("Page size (default 25, max 100)."),
});

// Metrics endpoints return aggregate counts: no paging, no status filter.
// Verified against GET /destinations/{id}/deliveries/metrics in the v1 OpenAPI spec.
export const dateRangeOnlyInput = z.object({
  from: isoDateTime.describe(`Range start (inclusive). Max span ${MAX_RANGE_DAYS} days with \`to\`.`),
  to: isoDateTime.describe("Range end (inclusive)."),
});

export const dateRangeInput = dateRangeOnlyInput.extend(pageInput.shape);

/**
 * Reject reversed or over-wide ranges before they reach the API. Apply to leaf
 * schemas only: zod refuses to .extend() an object that carries checks.
 */
function withDateRangeCheck<T extends z.ZodObject<z.ZodRawShape>>(schema: T): T {
  return schema.check((ctx) => {
    const { from, to } = ctx.value as { from?: unknown; to?: unknown };
    // Malformed timestamps are already reported by isoDateTime; NaN falls through.
    const spanMs = Date.parse(String(to)) - Date.parse(String(from));
    if (spanMs < 0) {
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        path: ["to"],
        message: "`to` must be on or after `from`.",
      });
    } else if (spanMs > MAX_RANGE_DAYS * DAY_MS) {
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        path: ["to"],
        message: `Range spans ${(spanMs / DAY_MS).toFixed(1)} days; the maximum is ${MAX_RANGE_DAYS}. Split it into smaller windows.`,
      });
    }
  });
}

export const componentStatus = z.enum([
  "ready",
  "not_configured",
  "disconnected",
  "disabled",
  "error",
]);

const link = z.object({
  href: z.string(),
  description: z.string(),
});

// Blocker and warning codes share one field. permissiveOutput widens the enum
// to a string, so a code the API adds later still validates; the known codes
// stay in the tool's output schema description (see types/api.ts).
export const issueDetail = z.object({
  code: z.enum([
    "crm_disconnected",
    "sync_not_enabled",
    "no_sources",
    "destinations_not_configured",
    "blocklists_not_configured",
    "blocklists_error",
  ]),
  connectionId: z.number(),
  crm: z.string(),
  message: z.string(),
  remediation: z.string(),
  docUrl: z.string(),
});

export const connectionStatus = z.object({
  connectionId: z.number(),
  crm: z.string(),
  ready: z.boolean(),
  crmConnection: z.object({
    status: componentStatus,
    crm: z.string(),
    organizationId: z.string().nullable(),
    organizationDomain: z.string().nullable(),
  }),
  sources: z.object({
    status: componentStatus,
    count: z.number(),
    platforms: z.array(z.string()),
  }),
  destinations: z.object({
    status: componentStatus,
    count: z.number(),
    eventTypes: z.array(z.string()),
    forwardingCount: z.number(),
    replyRelayCount: z.number(),
  }),
  blocklists: z.object({
    status: componentStatus,
    enabledCount: z.number(),
    lastError: z.string().nullable(),
    lastFetchedAt: z.string().nullable(),
  }),
});

export const workspaceRole = z.enum(["OWNER", "ADMIN", "MEMBER", "VIEWER"]);

export const meResponse = z
  .object({
    account: z.object({ id: z.number(), email: z.string().nullable() }),
    apiKey: z.object({
      name: z.string(),
      scopes: z.array(z.string()),
      connectionScope: z.string(),
      connectionId: z.number().nullable(),
    }),
    connections: z.array(
      z.object({
        id: z.number(),
        crm: z.string(),
        organizationId: z.string().nullable(),
        organizationDomain: z.string().nullable(),
      }),
    ),
    links: z.object({
      accountStatus: link,
      accountMetrics: link,
      connections: link,
      contactsOutreach: link,
      destinations: link,
      requests: link,
      destinationsReplyRelays: link,
      sources: link,
      syncs: link,
      documentation: link,
      openapi: link,
      // Present exactly when `workspace` is not null.
      workspace: link.optional(),
    }),
    workspace: z
      .object({
        id: z.string().describe("Public workspace id (`ws_` plus 20 base62 characters)."),
        name: z.string(),
        role: workspaceRole,
      })
      .nullable()
      .describe("The key's workspace, or null for a legacy key."),
  })
  .loose();

export const accountStatusResponse = z
  .object({
    ready: z.boolean(),
    checkedAt: z.string(),
    connections: z.array(connectionStatus),
    blockers: z.array(issueDetail),
    warnings: z.array(issueDetail),
  })
  .loose();

export const connectionsResponse = z
  .object({
    connections: z.array(
      z.object({
        id: z.number(),
        crm: z.string(),
        status: componentStatus,
        organizationId: z.string().nullable(),
        organizationDomain: z.string().nullable(),
        capabilities: z.object({
          sync: z.boolean(),
          destinations: z.boolean(),
          blocklists: z.boolean(),
        }),
        createdAt: z.string(),
      }),
    ),
  })
  .loose();

export const sourcesResponse = z
  .object({
    sources: z.array(
      z.object({
        id: z.number(),
        url: z.string(),
        platform: z.string(),
        connectionId: z.number(),
        crm: z.string(),
        // Per-source CRM sync switch. false: inbound events are logged but
        // not synced; they are `held`, or `error` if the connection is unpaid
        // or paused. Retry returns 409 while sync is off.
        syncEnabled: z.boolean(),
        config: z.object({
          createOrUpdateCompany: z.boolean(),
          createOrUpdateTask: z.boolean(),
          assignContactOwner: z.boolean(),
          salesforceObjectType: z.string().nullable(),
          excludeFreeEmailDomains: z.boolean(),
          salesforceNoCompanyAccount: z.enum(["DEDICATED", "NONE", "SHARED"]),
        }),
        destinations: z.array(
          z.object({
            url: z.string(),
            description: z.string(),
            eventTypes: z.array(z.string()),
            isDelayed: z.boolean(),
            forwarding: z
              .enum(["immediate", "delayed"])
              .describe(
                "Immediate or delayed forwarding — same value as outboundsync.forwarding on POSTs to this binding.",
              ),
            includeSyncContext: z
              .boolean()
              .describe(
                "Per-binding. When true, destination POSTs include an additive outboundsync sibling.",
              ),
          }),
        ),
        replyRelay: z
          .object({
            id: z.number(),
            description: z.string(),
            ccEmail: z.string(),
            delayMinutes: z.number(),
          })
          .nullable(),
        createdAt: z.string(),
      }),
    ),
  })
  .loose();

// GET /setup — setup wizard progress, distinct from account/status readiness.
const setupStepStatus = z.enum(["pending", "ready", "waiting", "error", "skipped", "blocked"]);
const setupStep = z.object({
  id: z.string(),
  status: setupStepStatus,
  message: z.string().optional(),
  remediation: z.string().optional(),
  docUrl: z.string().optional(),
  blockerCode: z.string().optional(),
});

export const setupStatusResponse = z
  .object({
    checkedAt: z.string(),
    wizardDisabled: z.boolean(),
    step0: z.boolean(),
    connections: z.array(
      z.object({
        connectionId: z.number(),
        crm: z.string(),
        crmConnected: z.boolean(),
        syncEntitled: z.boolean(),
        sources: z.array(
          z.object({
            sourceId: z.number(),
            platform: z.string(),
            code: z.string(),
            test: z.object({
              status: z.enum(["pending", "ready", "error"]),
              lastSucceededAt: z.string().nullable(),
              lastAttemptedAt: z.string().nullable(),
            }),
            sepInbound: z.object({
              status: z.enum(["waiting", "ready"]),
              lastReceivedAt: z.string().nullable(),
              blocker: setupStep.optional(),
            }),
            steps: z.array(setupStep),
          }),
        ),
        softAcks: z.array(z.string()),
      }),
    ),
    steps: z.array(setupStep),
  })
  .loose();

export const accountMetricsResponse = z
  .object({
    from: z.string(),
    to: z.string(),
    requests: z.object({ count: z.number() }),
    syncs: z.object({
      success: z.number(),
      warning: z.number(),
      error: z.number(),
      held: z.number().describe("Events received while their source had CRM sync turned off. Not failures."),
    }),
    destinationDeliveries: z.object({
      success: z.number(),
      error: z.number(),
      http2xx: z.number(),
    }),
  })
  .loose();

export const contactOutreachResponse = z
  .object({
    email: z.string().nullable(),
    query: z.object({
      email: z.string().nullable(),
      profileUrls: z.array(z.string()),
    }),
    found: z.boolean(),
    summary: z.object({
      everContacted: z.boolean(),
      everEmailed: z.boolean(),
      everOpened: z.boolean(),
      everCalled: z.boolean(),
      everSocialTouched: z.boolean(),
      totalEvents: z.number(),
      firstTouchAt: z.string().nullable(),
      lastTouchAt: z.string().nullable(),
      daysSinceLastTouch: z.number().nullable(),
      lastEventType: z.string().nullable(),
      lastPlatform: z.string().nullable(),
    }),
    eventTypes: z.array(
      z.object({
        eventType: z.string(),
        count: z.number(),
        firstAt: z.string(),
        lastAt: z.string(),
      }),
    ),
    platforms: z.array(
      z.object({
        platform: z.string(),
        count: z.number(),
        lastAt: z.string(),
        lastEventType: z.string(),
      }),
    ),
    outcomes: z.object({
      replied: z.boolean(),
      lastReplyAt: z.string().nullable(),
      bounced: z.boolean(),
      unsubscribed: z.boolean(),
      lastCategoryName: z.string().nullable(),
      lastCategoryAt: z.string().nullable(),
    }),
    doNotContact: z.object({
      value: z.boolean(),
      reasons: z.array(z.string()),
    }),
    blocklists: z.object({
      evaluated: z.boolean(),
      matched: z.boolean(),
      matches: z.array(z.unknown()),
    }),
  })
  .loose();

const cursorPage = <T extends z.ZodType>(item: T) =>
  z
    .object({
      data: z.array(item),
      hasMore: z.boolean(),
      nextCursor: z.string().nullable(),
    })
    .loose();

export const requestResource = z.object({
  id: z.number(),
  sourceId: z.number().nullable(),
  connectionId: z.number().nullable(),
  path: z.string(),
  createdAt: z.string(),
});

export const requestsResponse = cursorPage(requestResource);
export const requestMetricsResponse = z.object({ count: z.number() }).loose();

export const syncStatus = z
  .enum(["success", "warning", "error", "held"])
  .describe(
    "`held` means the source had CRM sync turned off when the event arrived, so nothing was sent to the CRM. It is not a failure. Turning sync back on does not send held events; HubSpot and Salesforce syncs can be retried. Events blocked by billing or a paused connection are `error`, as are events held before this status existed.",
  );

export const syncResource = z.object({
  id: z.number(),
  status: syncStatus,
  connectionId: z.number().nullable(),
  sourceId: z.number().nullable(),
  eventType: z.string().nullable(),
  toEmail: z.string().nullable(),
  platform: z.string().nullable(),
  payloadId: z.number(),
  error: z
    .unknown()
    .nullable()
    .describe(
      'CRM result payload when present; otherwise null. For a `held` sync it is the reason, `{ "code": "SOURCE_SYNC_OFF", "message": "Sync is turned off for this source" }`.',
    ),
  // Informational decisions made during the sync (status unaffected), e.g.
  // FREE_EMAIL_DOMAIN_COMPANY_SKIPPED. Empty when none.
  notes: z.array(z.object({ code: z.string(), message: z.string() })),
  createdAt: z.string(),
});

export const syncsResponse = cursorPage(syncResource);
export const syncMetricsResponse = z
  .object({
    success: z.number(),
    warning: z.number(),
    error: z.number(),
    held: z.number().describe("Events received while their source had CRM sync turned off. Not failures."),
  })
  .loose();
export const syncRetryResponse = z.object({ queued: z.boolean(), syncId: z.number() }).loose();
export const syncBulkRetryResponse = z
  .object({
    queued: z.boolean(),
    sourceId: z.number(),
    retryAvailableAt: z.string().nullable(),
    retryAfterSeconds: z.number().nullable(),
  })
  .loose();

const forwardingTimingKind = z
  .enum(["immediate", "delayed"])
  .describe("Immediate or delayed forwarding. Same value as outboundsync.forwarding on a destination POST.");

const destinationSourceBinding = z.object({
  sourceId: z.number(),
  eventTypes: z.array(z.string()),
  isDelayed: z.boolean(),
  includeSyncContext: z.boolean(),
  forwarding: forwardingTimingKind,
});

export const destinationResource = z.object({
  id: z.number(),
  url: z.string(),
  description: z.string(),
  connectionId: z.number(),
  eventTypes: z.array(z.string()).describe("Union of event types across source bindings."),
  isDelayed: z.boolean().describe("True if any binding is delayed."),
  includeSyncContext: z
    .boolean()
    .describe("True if any binding has includeSyncContext (same any-binding aggregation as isDelayed)."),
  sourceIds: z.array(z.number()),
  bindings: z
    .array(destinationSourceBinding)
    .describe(
      "Per-source bindings for this URL. Use this for includeSyncContext and forwarding; the top-level flags are any-binding aggregates.",
    ),
  createdAt: z.string(),
});

export const destinationsResponse = z.object({ destinations: z.array(destinationResource) }).loose();

export const destinationDeliveryResource = z.object({
  id: z.number(),
  destinationId: z.number().nullable(),
  destinationUrl: z.string(),
  status: z.string(),
  httpStatus: z.number().nullable(),
  connectionId: z.number(),
  sourceId: z.number().nullable(),
  eventType: z.string().nullable(),
  toEmail: z.string().nullable(),
  payloadId: z.number(),
  error: z.unknown().nullable(),
  createdAt: z.string(),
});

export const destinationDeliveriesResponse = cursorPage(destinationDeliveryResource);
export const destinationDeliveryMetricsResponse = z
  .object({
    success: z.number(),
    error: z.number(),
    http2xx: z.number(),
  })
  .loose();
export const destinationDeliveryReplayResponse = z
  .object({
    queued: z.boolean(),
    destinationId: z.number(),
    payloadId: z.number(),
  })
  .loose();

export const replyRelaysResponse = z
  .object({
    replyRelays: z.array(
      z.object({
        id: z.number(),
        connectionId: z.number(),
        description: z.string(),
        ccEmail: z.string(),
        delayMinutes: z.number(),
        bodyTemplates: z.array(z.string()),
        categoryAllowlist: z.array(z.object({ id: z.string(), name: z.string() })),
        sourceIds: z.array(z.number()),
        createdAt: z.string(),
      }),
    ),
  })
  .loose();

export const blocklistResource = z.object({
  id: z.number(),
  connectionId: z.number(),
  listName: z.string(),
  crm: z.string().nullable(),
  platform: z.string(),
  blockType: z.string(),
  status: z.string(),
  isEnabled: z.boolean(),
  clientId: z.number().nullable(),
  syncedCount: z.number(),
  pendingCount: z.number(),
  lastFetchedAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastAttemptedAt: z.string().nullable(),
  createdAt: z.string(),
});

export const blocklistsResponse = z.object({ blocklists: z.array(blocklistResource) }).loose();
export const blocklistPauseResponse = z
  .object({
    id: z.number(),
    isEnabled: z.boolean(),
    status: z.string(),
  })
  .loose();
export const blocklistResyncResponse = z
  .object({
    id: z.number(),
    queued: z.boolean(),
    isEnabled: z.boolean(),
    status: z.string(),
  })
  .loose();

export const webhookEndpointResource = z.object({
  id: z.string(),
  url: z.string(),
  description: z.string().nullable(),
  enabledEvents: z.array(z.string()),
  isActive: z.boolean(),
  autoDisabledAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const webhookEndpointWithSecret = webhookEndpointResource.extend({ secret: z.string() });
export const webhooksResponse = z.object({ webhooks: z.array(webhookEndpointResource) }).loose();
export const webhookTestResponse = z.object({ eventId: z.string() }).loose();
export const okResponse = z.object({ ok: z.boolean() }).loose();

export const platformEventDeliveryResource = z.object({
  id: z.string(),
  endpointId: z.string(),
  status: z.string(),
  attemptCount: z.number(),
  lastAttemptAt: z.string().nullable(),
  lastHttpStatus: z.number().nullable(),
  lastError: z.string().nullable(),
  replayOfDeliveryId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const platformEventResource = z.object({
  id: z.string(),
  type: z.string(),
  summary: z.string(),
  data: z.unknown(),
  connectionId: z.number().nullable(),
  sourceId: z.number().nullable(),
  delivered: z.boolean(),
  createdAt: z.string(),
});

export const eventsResponse = cursorPage(platformEventResource);
export const eventDetailResponse = platformEventResource
  .extend({ deliveries: z.array(platformEventDeliveryResource) })
  .loose();
export const webhookDeliveriesResponse = cursorPage(platformEventDeliveryResource);

// Unrefined bases, so per-source variants can extend them.
const requestsQuery = dateRangeInput.extend({ sourceId: sourceIdFilter });
const syncsQuery = dateRangeInput.extend({
  status: syncStatus
    .optional()
    .describe(
      "Filter by sync outcome. `error` does not include events held while a source had CRM sync turned off; use `held` for those.",
    ),
  sourceId: sourceIdFilter,
  connectionId: connectionIdFilter,
});

export const listRequestsInput = withDateRangeCheck(requestsQuery);
export const listSyncsInput = withDateRangeCheck(syncsQuery);

export const listSourceRequestsInput = withDateRangeCheck(
  requestsQuery.extend({ sourceId: positiveId("Inbound source id (from list_sources).") }),
);
export const listSourceSyncsInput = withDateRangeCheck(
  syncsQuery.extend({ sourceId: positiveId("Inbound source id (from list_sources).") }),
);

export const listDeliveriesInput = withDateRangeCheck(
  dateRangeInput.extend({
    status: z.enum(["success", "error"]).optional(),
    destinationId: positiveId("Only this destination (id from list_destinations).").optional(),
  }),
);

export const listDestinationDeliveriesInput = withDateRangeCheck(
  dateRangeInput.extend({
    id: positiveId("Destination id (from list_destinations)."),
    status: z.enum(["success", "error"]).optional(),
  }),
);

export const metricsQueryInput = withDateRangeCheck(
  dateRangeOnlyInput.extend({ connectionId: connectionIdFilter, sourceId: sourceIdFilter }),
);

export const requestMetricsInput = withDateRangeCheck(
  dateRangeOnlyInput.extend({ sourceId: sourceIdFilter }),
);

export const syncMetricsInput = withDateRangeCheck(
  dateRangeOnlyInput.extend({ sourceId: sourceIdFilter, connectionId: connectionIdFilter }),
);

export const destinationDeliveryMetricsInput = withDateRangeCheck(
  dateRangeOnlyInput.extend({ id: positiveId("Destination id (from list_destinations).") }),
);

export const syncIdInput = z.object({ id: positiveId("CRM sync id (from list_syncs).") });
export const sourceIdInput = z.object({ sourceId: positiveId("Inbound source id (from list_sources).") });
export const blocklistIdInput = z.object({ id: positiveId("Blocklist id (from list_blocklists).") });
export const destinationIdInput = z.object({ id: positiveId("Destination id (from list_destinations).") });
export const webhookIdInput = z.object({ id: webhookId });
export const eventIdInput = z.object({ id: z.string().min(1).describe("Event id (osevt_...)") });

export const contactOutreachInput = z
  .object({
    email: z.email().optional().describe("Contact email. Provide email and/or profileUrl."),
    profileUrl: z
      .union([z.string(), z.array(z.string())])
      .optional()
      .describe("LinkedIn and/or X profile URL(s). Provide email and/or profileUrl."),
  })
  .check((ctx) => {
    const { email, profileUrl } = ctx.value;
    const hasProfile = Array.isArray(profileUrl) ? profileUrl.length > 0 : Boolean(profileUrl);
    if (!email && !hasProfile) {
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        message: "Provide at least one of email or profileUrl.",
      });
    }
  });

const httpsUrl = z
  .url()
  .refine((value) => value.startsWith("https://"), { message: "URL must use https://" });

const enabledEvents = z
  .array(z.string())
  .optional()
  .describe("Event types to subscribe to (e.g. sync.failed, sync.recovered). Omit or empty for all events.");

export const createWebhookInput = z.object({
  url: httpsUrl.describe("HTTPS endpoint that receives platform events."),
  description: z.string().max(500).optional(),
  enabledEvents,
});

export const updateWebhookInput = z.object({
  id: webhookId,
  url: httpsUrl.optional().describe("HTTPS endpoint that receives platform events."),
  description: z.string().max(500).optional(),
  enabledEvents,
  isActive: z.boolean().optional().describe("false pauses delivery without deleting the endpoint."),
});

export const listWebhookDeliveriesInput = webhookPageInput.extend({
  id: webhookId,
  status: z.enum(["PENDING", "SUCCEEDED", "FAILED", "DEAD"]).optional(),
});

export const replayWebhookDeliveryInput = z.object({
  id: webhookId,
  deliveryId: z.string().min(1).describe("Delivery id (oswhd_...)"),
});

export const listEventsInput = webhookPageInput.extend({
  type: z.union([z.string(), z.array(z.string())]).optional().describe("Event type filter (repeatable)."),
  delivered: z.boolean().optional().describe("Only events that were (true) or were not (false) delivered."),
});

export const listBlocklistsInput = z.object({ connectionId: connectionIdFilter });

export const replayDestinationDeliveryInput = z.object({
  id: positiveId("Destination id (from list_destinations)."),
  deliveryId: positiveId("Delivery id (from list_destination_deliveries or list_deliveries)."),
});

export const workspacePermission = z.enum([
  "workspace.read",
  "workspace.update",
  "workspace.delete",
  "members.invite",
  "members.update_role",
  "members.remove",
  "domains.manage",
  "ownership.transfer",
  "connections.create",
  "connections.manage",
  "sources.write",
  "sources.delete",
  "blocklists.write",
  "reply_relays.write",
  "destinations.write",
  "blocklists.delete",
  "reply_relays.delete",
  "destinations.delete",
  "external_api_keys.read",
  "external_api_keys.create",
  "external_api_keys.manage",
  "api_keys.manage",
  "platform_webhooks.manage",
  "billing.read",
  "billing.manage",
  "setup.write",
  "audit.read",
]);

const workspaceSummary = z.object({
  id: z.string().describe("Public workspace id (`ws_` plus 20 base62 characters)."),
  name: z.string(),
  role: workspaceRole,
});

export const workspaceResponse = workspaceSummary
  .extend({
    permissions: z.array(workspacePermission),
  })
  .loose();

export const workspaceDomainResource = z
  .object({
    domain: z.string(),
    verified: z.boolean(),
    discoverable: z.boolean(),
    autoJoinEnabled: z.boolean(),
  })
  .loose();

export const workspaceDomainsResponse = z
  .object({ domains: z.array(workspaceDomainResource) })
  .loose();

const workspaceInvitationStatus = z.enum(["pending", "expired", "accepted", "revoked"]);

export const workspaceInvitationResource = z
  .object({
    id: z.string().describe("Invitation id (`wsi_...`)."),
    email: z.string(),
    role: workspaceRole,
    status: workspaceInvitationStatus.describe(
      "`pending` can be accepted. `expired` can be sent again by inviting the same address. `accepted` and `revoked` are final.",
    ),
    invitedBy: z.string().nullable().describe("Email of whoever sent it last."),
    createdAt: z.string(),
    lastSentAt: z.string(),
    expiresAt: z.string(),
    sendCount: z.number().int(),
    acceptedAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
  })
  .loose();

export const workspaceInvitationsResponse = z
  .object({ invitations: z.array(workspaceInvitationResource) })
  .loose();

export const workspaceInvitationResponse = z
  .object({
    id: z.string().describe("Invitation id. Use it to cancel the invitation."),
    email: z.string(),
    role: workspaceRole,
    resent: z.boolean().describe("True when an invitation to this address was already open and was sent again."),
    expiresAt: z.string(),
  })
  .loose();

export const workspaceMemberResource = z
  .object({
    email: z.string().nullable(),
    role: workspaceRole,
  })
  .loose();

export const workspaceMembersResponse = z
  .object({ members: z.array(workspaceMemberResource) })
  .loose();

export const updateWorkspaceInput = z.object({
  name: z
    .string()
    .min(1)
    .max(80)
    .describe(
      'Workspace name. A blank name is NAME_REQUIRED, more than 80 characters is NAME_TOO_LONG, and the name "Create new workspace" is NAME_RESERVED.',
    ),
});

export const createWorkspaceDomainInput = z.object({
  domain: z.string().min(1).describe("Registrable domain, such as acme.com."),
});

export const workspaceDomainPathInput = z.object({
  domain: z.string().min(1).describe("Registrable domain, such as acme.com."),
});

export const updateWorkspaceDomainInput = workspaceDomainPathInput
  .extend({
    discoverable: z
      .boolean()
      .optional()
      .describe("When false, auto-join is also turned off. An unverified domain cannot turn this on."),
    autoJoinEnabled: z
      .boolean()
      .optional()
      .describe("When true, people on this domain can join as Members. An unverified domain cannot turn this on."),
  })
  .check((ctx) => {
    const { discoverable, autoJoinEnabled } = ctx.value;
    if (typeof discoverable !== "boolean" && typeof autoJoinEnabled !== "boolean") {
      ctx.issues.push({
        code: "custom",
        input: ctx.value,
        message: "Send discoverable, autoJoinEnabled, or both. Neither flag being a boolean is DOMAIN_PATCH_EMPTY.",
      });
    }
  });

const invitationStatusFilter = z
  .enum(["open", "pending", "expired", "accepted", "revoked", "all"])
  .optional()
  .describe(
    "`open` (the default) is pending and expired together. `all` includes accepted and cancelled (`revoked`) invitations.",
  );

export const listWorkspaceInvitationsInput = z.object({
  status: invitationStatusFilter,
});

export const createWorkspaceInvitationInput = z.object({
  email: z.string().min(1).describe("Address that receives the invitation email."),
  role: workspaceRole.optional().describe("Defaults to MEMBER when omitted."),
});

export const invitationIdInput = z.object({
  invitationId: z.string().min(1).describe("Invitation id (`wsi_...`) from the list or the invite call."),
});

export const workspaceMemberEmailInput = z.object({
  email: z
    .string()
    .min(1)
    .describe("Member email. Pass the plain address; `@` is percent-encoded in the path."),
});

export const updateWorkspaceMemberInput = workspaceMemberEmailInput.extend({
  role: workspaceRole.describe("New role for this member."),
});
