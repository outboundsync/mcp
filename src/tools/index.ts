import type { ToolDefinition } from "../types/tool-definition.js";
import {
  accountMetricsResponse,
  accountStatusResponse,
  blocklistPauseResponse,
  blocklistIdInput,
  blocklistResyncResponse,
  blocklistsResponse,
  connectionsResponse,
  contactOutreachInput,
  contactOutreachResponse,
  createWebhookInput,
  destinationDeliveriesResponse,
  destinationDeliveryMetricsInput,
  destinationDeliveryMetricsResponse,
  destinationDeliveryReplayResponse,
  destinationIdInput,
  destinationResource,
  destinationsResponse,
  emptyInput,
  eventDetailResponse,
  eventIdInput,
  eventsResponse,
  listBlocklistsInput,
  listDeliveriesInput,
  listDestinationDeliveriesInput,
  listEventsInput,
  listRequestsInput,
  listSourceRequestsInput,
  listSourceSyncsInput,
  listSyncsInput,
  listWebhookDeliveriesInput,
  meResponse,
  metricsQueryInput,
  okResponse,
  platformEventDeliveryResource,
  replayDestinationDeliveryInput,
  replayWebhookDeliveryInput,
  replyRelaysResponse,
  requestMetricsInput,
  requestMetricsResponse,
  requestsResponse,
  sourcesResponse,
  syncMetricsInput,
  syncMetricsResponse,
  syncIdInput,
  syncResource,
  syncRetryResponse,
  syncsResponse,
  updateWebhookInput,
  webhookDeliveriesResponse,
  webhookEndpointResource,
  webhookEndpointWithSecret,
  webhookIdInput,
  webhookTestResponse,
  webhooksResponse,
} from "../types/schemas.js";

const WRITE =
  " Requires an API key with the write scope. 403 if the key is read-only.";
const ACCOUNT_WEBHOOKS =
  " Requires an account-scoped key (not connection-scoped) and platform webhooks enabled (canUseWebhooks).";
const EVENTS_ACCESS =
  " Requires platform webhooks enabled (canUseWebhooks); 403 otherwise. Connection-scoped keys only see their connection's events plus account-level events.";
const CONNECTION_SCOPED_OK = " Connection-scoped keys can call this.";
// These writes make OutboundSync POST to a customer-controlled URL.
const DELIVERS_EXTERNALLY = { openWorldHint: true } as const;

export const allTools: ToolDefinition[] = [
  {
    name: "get_me",
    title: "Get current account",
    description:
      "Identify the authenticated OutboundSync account: account id/email, API key metadata (scopes, connection scope), accessible CRM connections, and links to related endpoints. Call this first to confirm auth and discover what the key can access.",
    method: "GET",
    path: "/me",
    inputSchema: emptyInput,
    outputSchema: meResponse,
  },
  {
    name: "get_account_status",
    title: "Get pipeline status",
    description:
      'Point-in-time pipeline readiness across all accessible connections. Answers "is sync working right now?". blockers[] are hard failures that gate ready; warnings[] are optional gaps that never gate ready. Each includes a remediation step and doc link.',
    method: "GET",
    path: "/account/status",
    inputSchema: emptyInput,
    outputSchema: accountStatusResponse,
  },
  {
    name: "get_account_metrics",
    title: "Get account metrics",
    description:
      "One-shot volume rollup for a date range: inbound requests, CRM syncs, and destination deliveries. from/to are required (ISO-8601, max 31 days).",
    method: "GET",
    path: "/account/metrics",
    inputSchema: metricsQueryInput,
    outputSchema: accountMetricsResponse,
  },
  {
    name: "list_connections",
    title: "List CRM connections",
    description:
      "CRM connections (HubSpot, Salesforce, ...) with embedded status, organization identity, and plan capability flags (sync, destinations, blocklists).",
    method: "GET",
    path: "/connections",
    inputSchema: emptyInput,
    outputSchema: connectionsResponse,
  },
  {
    name: "list_sources",
    title: "List inbound sources",
    description:
      'Inbound sources with the exact URL to paste into a sequencer (Smartlead, Instantly, ...), platform, sync config, destination bindings, and bound reply relay. Use this to answer "what URL do I paste into my sequencer?".',
    method: "GET",
    path: "/sources",
    inputSchema: emptyInput,
    outputSchema: sourcesResponse,
  },
  {
    name: "get_contact_outreach",
    title: "Get contact prior outreach",
    description:
      "Prior outbound engagement for a person by email and/or LinkedIn/X profile URL: event counts, last touch, outcomes (replied/bounced/unsubscribed), and do-not-contact. Provide email and/or profileUrl. Spreadsheet tools (Clay, Databar, Freckle, ZoomInfo) use this. Blocklist matches are reserved (evaluated=false in this release).",
    method: "GET",
    path: "/contacts/outreach",
    inputSchema: contactOutreachInput,
    outputSchema: contactOutreachResponse,
  },
  {
    name: "list_requests",
    title: "List inbound requests",
    description:
      "Inbound webhook receipts accepted at source ingress URLs. Requires from and to (ISO-8601, max 31 days). Optional sourceId, cursor, limit.",
    method: "GET",
    path: "/requests",
    inputSchema: listRequestsInput,
    outputSchema: requestsResponse,
  },
  {
    name: "get_requests_metrics",
    title: "Get inbound request metrics",
    description:
      "Count of inbound requests in a date range. Requires from and to (ISO-8601, max 31 days). Optional sourceId. Aggregate only — not paginated.",
    method: "GET",
    path: "/requests/metrics",
    inputSchema: requestMetricsInput,
    outputSchema: requestMetricsResponse,
  },
  {
    name: "list_source_requests",
    title: "List requests for a source",
    description: "Inbound requests for one source. Requires sourceId, from, and to.",
    method: "GET",
    path: "/sources/{sourceId}/requests",
    inputSchema: listSourceRequestsInput,
    outputSchema: requestsResponse,
  },
  {
    name: "list_syncs",
    title: "List CRM syncs",
    description:
      "CRM sync attempts for accessible connections. Requires from and to. Optional status (success|warning|error), sourceId, connectionId, cursor, limit.",
    method: "GET",
    path: "/syncs",
    inputSchema: listSyncsInput,
    outputSchema: syncsResponse,
  },
  {
    name: "get_sync",
    title: "Get a CRM sync",
    description: "One CRM sync attempt by id.",
    method: "GET",
    path: "/syncs/{id}",
    inputSchema: syncIdInput,
    outputSchema: syncResource,
  },
  {
    name: "get_syncs_metrics",
    title: "Get CRM sync metrics",
    description:
      "Counts of sync success/warning/error in a date range. Requires from and to (ISO-8601, max 31 days). Optional sourceId, connectionId. Aggregate only — not paginated.",
    method: "GET",
    path: "/syncs/metrics",
    inputSchema: syncMetricsInput,
    outputSchema: syncMetricsResponse,
  },
  {
    name: "list_source_syncs",
    title: "List syncs for a source",
    description: "CRM sync attempts for one source. Requires sourceId, from, and to.",
    method: "GET",
    path: "/sources/{sourceId}/syncs",
    inputSchema: listSourceSyncsInput,
    outputSchema: syncsResponse,
  },
  {
    name: "retry_sync",
    title: "Retry a failed CRM sync",
    description:
      "Queue a new CRM sync attempt from a failed one (HubSpot/Salesforce only; Error-eligible). Original attempt is preserved." +
      WRITE +
      CONNECTION_SCOPED_OK,
    method: "POST",
    path: "/syncs/{id}/retry",
    inputSchema: syncIdInput,
    outputSchema: syncRetryResponse,
  },
  {
    name: "list_destinations",
    title: "List destinations",
    description: "Configured forwarding URLs (additional endpoints) bound to accessible sources.",
    method: "GET",
    path: "/destinations",
    inputSchema: emptyInput,
    outputSchema: destinationsResponse,
  },
  {
    name: "get_destination",
    title: "Get a destination",
    description: "One forwarding destination by id.",
    method: "GET",
    path: "/destinations/{id}",
    inputSchema: destinationIdInput,
    outputSchema: destinationResource,
  },
  {
    name: "list_destination_deliveries",
    title: "List deliveries for a destination",
    description:
      "Outbound delivery attempts to one forwarding URL. Requires destination id, from, and to. Optional status (success|error), cursor, limit.",
    method: "GET",
    path: "/destinations/{id}/deliveries",
    inputSchema: listDestinationDeliveriesInput,
    outputSchema: destinationDeliveriesResponse,
  },
  {
    name: "get_destination_delivery_metrics",
    title: "Get destination delivery metrics",
    description:
      "success/error/http2xx counts for one destination in a date range. Requires id, from, and to (ISO-8601). Aggregate only — not paginated.",
    method: "GET",
    path: "/destinations/{id}/deliveries/metrics",
    inputSchema: destinationDeliveryMetricsInput,
    outputSchema: destinationDeliveryMetricsResponse,
  },
  {
    name: "replay_destination_delivery",
    title: "Replay a destination delivery",
    description: "Re-queue an outbound delivery to a forwarding URL." + WRITE + CONNECTION_SCOPED_OK,
    method: "POST",
    path: "/destinations/{id}/deliveries/{deliveryId}/replay",
    inputSchema: replayDestinationDeliveryInput,
    outputSchema: destinationDeliveryReplayResponse,
    annotations: DELIVERS_EXTERNALLY,
  },
  {
    name: "list_deliveries",
    title: "List all destination deliveries",
    description:
      "Account-wide forwarding delivery export. Requires from and to. Optional destinationId, status, cursor, limit.",
    method: "GET",
    path: "/deliveries",
    inputSchema: listDeliveriesInput,
    outputSchema: destinationDeliveriesResponse,
  },
  {
    name: "list_reply_relays",
    title: "List reply relays",
    description: "Reply-CC catalog: ccEmail, delay, templates, category allowlist, and bound source ids.",
    method: "GET",
    path: "/destinations/reply-relays",
    inputSchema: emptyInput,
    outputSchema: replyRelaysResponse,
  },
  {
    name: "list_blocklists",
    title: "List blocklists",
    description:
      "CRM→SEP blocklist sync configs. Optional connectionId filter. pause/resync change OutboundSync only — they do not clear the sequencer blocklist.",
    method: "GET",
    path: "/blocklists",
    inputSchema: listBlocklistsInput,
    outputSchema: blocklistsResponse,
  },
  {
    name: "pause_blocklist",
    title: "Pause a blocklist",
    description:
      "Stop fetch and SEP push for a blocklist (isEnabled=false). Does not clear the sales engagement platform list." +
      WRITE,
    method: "POST",
    path: "/blocklists/{id}/pause",
    inputSchema: blocklistIdInput,
    outputSchema: blocklistPauseResponse,
    annotations: { idempotentHint: true },
  },
  {
    name: "resync_blocklist",
    title: "Resync a blocklist",
    description:
      "Full CRM reload: enable the list, queue FETCHING. 409 if already FETCHING/SYNCING or the connection has no CRM source. There is no incremental resume — re-enabling after pause is always a full resync." +
      WRITE,
    method: "POST",
    path: "/blocklists/{id}/resync",
    inputSchema: blocklistIdInput,
    outputSchema: blocklistResyncResponse,
  },
  {
    name: "list_webhooks",
    title: "List platform webhooks",
    description:
      "Registered OutboundSync platform webhook endpoints (oswhk_...). Account-level; distinct from sequencer source URLs." +
      ACCOUNT_WEBHOOKS,
    method: "GET",
    path: "/webhooks",
    inputSchema: emptyInput,
    outputSchema: webhooksResponse,
  },
  {
    name: "get_webhook",
    title: "Get a platform webhook",
    description: "One platform webhook endpoint by id (oswhk_...)." + ACCOUNT_WEBHOOKS,
    method: "GET",
    path: "/webhooks/{id}",
    inputSchema: webhookIdInput,
    outputSchema: webhookEndpointResource,
  },
  {
    name: "create_webhook",
    title: "Create a platform webhook",
    description:
      "Register a URL to receive OutboundSync platform events (sync.failed, sync.recovered, test.ping). Returns the signing secret once (oswhsec_...) — store it; it is not shown again." +
      WRITE +
      ACCOUNT_WEBHOOKS,
    method: "POST",
    path: "/webhooks",
    inputSchema: createWebhookInput,
    outputSchema: webhookEndpointWithSecret,
  },
  {
    name: "update_webhook",
    title: "Update a platform webhook",
    description: "Patch url, description, enabledEvents, and/or isActive." + WRITE + ACCOUNT_WEBHOOKS,
    method: "PATCH",
    path: "/webhooks/{id}",
    inputSchema: updateWebhookInput,
    outputSchema: webhookEndpointResource,
    // Explicit, not just the PATCH default: changing url/enabledEvents
    // irreversibly reroutes where lead data is delivered.
    annotations: { destructiveHint: true },
  },
  {
    name: "delete_webhook",
    title: "Delete a platform webhook",
    description:
      "Delete a platform webhook endpoint. The API soft-deletes it: it stops receiving deliveries at once and cannot be restored through the API (set isActive=false via update_webhook to pause instead)." +
      WRITE +
      ACCOUNT_WEBHOOKS,
    method: "DELETE",
    path: "/webhooks/{id}",
    inputSchema: webhookIdInput,
    outputSchema: okResponse,
  },
  {
    name: "rotate_webhook_secret",
    title: "Rotate a webhook signing secret",
    description:
      "Issue a new signing secret. The plaintext secret is returned once." + WRITE + ACCOUNT_WEBHOOKS,
    method: "POST",
    path: "/webhooks/{id}/rotate-secret",
    inputSchema: webhookIdInput,
    outputSchema: webhookEndpointWithSecret,
    annotations: { destructiveHint: true },
  },
  {
    name: "test_webhook",
    title: "Send a test ping to a webhook",
    description:
      "Queue a test.ping event to verify the endpoint. Returns eventId (202); a 502 means it could not be queued — retry." +
      WRITE +
      ACCOUNT_WEBHOOKS,
    method: "POST",
    path: "/webhooks/{id}/test",
    inputSchema: webhookIdInput,
    outputSchema: webhookTestResponse,
    annotations: DELIVERS_EXTERNALLY,
  },
  {
    name: "list_webhook_deliveries",
    title: "List deliveries for a platform webhook",
    description:
      "Delivery attempts for one platform webhook, newest first. Optional status (PENDING | SUCCEEDED | FAILED | DEAD), cursor, limit (default 25, max 100)." +
      ACCOUNT_WEBHOOKS,
    method: "GET",
    path: "/webhooks/{id}/deliveries",
    inputSchema: listWebhookDeliveriesInput,
    outputSchema: webhookDeliveriesResponse,
  },
  {
    name: "replay_webhook_delivery",
    title: "Replay a platform webhook delivery",
    description: "Re-send one platform event delivery." + WRITE + ACCOUNT_WEBHOOKS,
    method: "POST",
    path: "/webhooks/{id}/deliveries/{deliveryId}/replay",
    inputSchema: replayWebhookDeliveryInput,
    outputSchema: platformEventDeliveryResource,
    annotations: DELIVERS_EXTERNALLY,
  },
  {
    name: "list_events",
    title: "List platform events",
    description:
      "Queryable OutboundSync platform event log (osevt_...), newest first. Optional type[] filter, delivered boolean (true = at least one delivery SUCCEEDED), cursor, limit (default 25, max 100)." +
      EVENTS_ACCESS,
    method: "GET",
    path: "/events",
    inputSchema: listEventsInput,
    outputSchema: eventsResponse,
  },
  {
    name: "get_event",
    title: "Get a platform event",
    description: "One platform event (osevt_...) including its delivery attempts." + EVENTS_ACCESS,
    method: "GET",
    path: "/events/{id}",
    inputSchema: eventIdInput,
    outputSchema: eventDetailResponse,
  },
];
