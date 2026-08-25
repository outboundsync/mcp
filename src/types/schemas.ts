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

export const dateRangeInput = z.object({
  from: isoDateTime.describe("Range start (inclusive). Max span 31 days with `to`."),
  to: isoDateTime.describe("Range end (inclusive)."),
  cursor: z.string().optional().describe("Opaque cursor from the previous page."),
  limit: z.number().int().min(1).max(500).optional().describe("Page size (default 100, max 500)."),
});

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

// code is a plain string (not BlockerCode/WarningCode) so new upstream codes
// don't fail validation; known codes are documented in types/api.ts.
export const issueDetail = z.object({
  code: z.string(),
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
    }),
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
        config: z.object({
          createOrUpdateCompany: z.boolean(),
          createOrUpdateTask: z.boolean(),
          assignContactOwner: z.boolean(),
          salesforceObjectType: z.string().nullable(),
        }),
        destinations: z.array(
          z.object({
            url: z.string(),
            description: z.string(),
            eventTypes: z.array(z.string()),
            isDelayed: z.boolean(),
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

export const accountMetricsResponse = z
  .object({
    from: z.string(),
    to: z.string(),
    requests: z.object({ count: z.number() }),
    syncs: z.object({
      success: z.number(),
      warning: z.number(),
      error: z.number(),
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

export const syncResource = z.object({
  id: z.number(),
  status: z.string(),
  connectionId: z.number().nullable(),
  sourceId: z.number().nullable(),
  eventType: z.string().nullable(),
  toEmail: z.string().nullable(),
  platform: z.string().nullable(),
  payloadId: z.number(),
  error: z.unknown().nullable(),
  createdAt: z.string(),
});

export const syncsResponse = cursorPage(syncResource);
export const syncMetricsResponse = z
  .object({
    success: z.number(),
    warning: z.number(),
    error: z.number(),
  })
  .loose();
export const syncRetryResponse = z.object({ queued: z.boolean(), syncId: z.number() }).loose();

export const destinationResource = z.object({
  id: z.number(),
  url: z.string(),
  description: z.string(),
  connectionId: z.number(),
  eventTypes: z.array(z.string()),
  isDelayed: z.boolean(),
  sourceIds: z.array(z.number()),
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

export const metricsQueryInput = z.object({
  from: isoDateTime,
  to: isoDateTime,
  connectionId: z.number().int().positive().optional(),
  sourceId: z.number().int().positive().optional(),
});

export const listRequestsInput = dateRangeInput.extend({
  sourceId: z.number().int().positive().optional(),
});

export const listSyncsInput = dateRangeInput.extend({
  status: z.enum(["success", "warning", "error"]).optional(),
  sourceId: z.number().int().positive().optional(),
  connectionId: z.number().int().positive().optional(),
});

export const listDeliveriesInput = dateRangeInput.extend({
  status: z.enum(["success", "error"]).optional(),
  destinationId: z.number().int().positive().optional(),
});

// Metrics endpoints return aggregate counts: no paging, no status filter.
// Verified against GET /destinations/{id}/deliveries/metrics in the v1 OpenAPI spec.
export const dateRangeOnlyInput = z.object({
  from: isoDateTime.describe("Range start (inclusive). Max span 31 days with `to`."),
  to: isoDateTime.describe("Range end (inclusive)."),
});

export const requestMetricsInput = dateRangeOnlyInput.extend({
  sourceId: z.number().int().positive().optional(),
});

export const syncMetricsInput = dateRangeOnlyInput.extend({
  sourceId: z.number().int().positive().optional(),
  connectionId: z.number().int().positive().optional(),
});

export const destinationDeliveryMetricsInput = dateRangeOnlyInput.extend({
  id: z.number().int().positive().describe("Destination id."),
});

export const idInput = z.object({ id: z.number().int().positive() });
export const webhookIdInput = z.object({ id: z.string().min(1).describe("Webhook id (oswhk_...)") });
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

export const createWebhookInput = z.object({
  url: httpsUrl.describe("HTTPS endpoint that receives platform events."),
  description: z.string().max(500).optional(),
  enabledEvents: z
    .array(z.string())
    .optional()
    .describe("Event types to subscribe to. Omit or empty for all events."),
});

export const updateWebhookInput = z.object({
  id: z.string().min(1),
  url: httpsUrl.optional().describe("HTTPS endpoint that receives platform events."),
  description: z.string().max(500).optional(),
  enabledEvents: z.array(z.string()).optional(),
  isActive: z.boolean().optional(),
});

export const listWebhookDeliveriesInput = z.object({
  id: z.string().min(1),
  status: z.enum(["PENDING", "SUCCEEDED", "FAILED", "DEAD"]).optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(500).optional().describe("Page size (default 100, max 500)."),
});

export const replayWebhookDeliveryInput = z.object({
  id: z.string().min(1).describe("Webhook id (oswhk_...)"),
  deliveryId: z.string().min(1).describe("Delivery id (oswhd_...)"),
});

export const listEventsInput = z.object({
  type: z.union([z.string(), z.array(z.string())]).optional().describe("Event type filter (repeatable)."),
  delivered: z.boolean().optional(),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(500).optional().describe("Page size (default 100, max 500)."),
});

export const listBlocklistsInput = z.object({
  connectionId: z.number().int().positive().optional(),
});

export const destinationIdInput = z.object({ id: z.number().int().positive() });

export const listDestinationDeliveriesInput = dateRangeInput.extend({
  id: z.number().int().positive().describe("Destination id."),
  status: z.enum(["success", "error"]).optional(),
});

export const replayDestinationDeliveryInput = z.object({
  id: z.number().int().positive().describe("Destination id."),
  deliveryId: z.number().int().positive().describe("Delivery id."),
});

export const listSourceRequestsInput = listRequestsInput.extend({
  sourceId: z.number().int().positive(),
});

export const listSourceSyncsInput = listSyncsInput.extend({
  sourceId: z.number().int().positive(),
});
