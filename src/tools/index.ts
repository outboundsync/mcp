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
  setupStatusResponse,
  requestMetricsInput,
  requestMetricsResponse,
  requestsResponse,
  sourceIdInput,
  sourcesResponse,
  syncMetricsInput,
  syncMetricsResponse,
  syncBulkRetryResponse,
  syncIdInput,
  syncResource,
  syncRetryResponse,
  syncsResponse,
  updateWebhookInput,
  updateWorkspaceDomainInput,
  updateWorkspaceInput,
  updateWorkspaceMemberInput,
  webhookDeliveriesResponse,
  webhookEndpointResource,
  webhookEndpointWithSecret,
  webhookIdInput,
  webhookTestResponse,
  webhooksResponse,
  workspaceDomainPathInput,
  workspaceDomainResource,
  workspaceDomainsResponse,
  workspaceInvitationResource,
  workspaceInvitationResponse,
  workspaceInvitationsResponse,
  workspaceMemberEmailInput,
  workspaceMemberResource,
  workspaceMembersResponse,
  workspaceResponse,
  createWorkspaceDomainInput,
  createWorkspaceInvitationInput,
  invitationIdInput,
  listWorkspaceInvitationsInput,
} from "../types/schemas.js";

const WRITE =
  " Requires the write scope (an API key that has it, or a sign-in that allows changes). 403 if the connection is read-only.";
const ACCOUNT_WEBHOOKS =
  " Requires an account-scoped key (not connection-scoped) and platform webhooks enabled (canUseWebhooks).";
const EVENTS_ACCESS =
  " Requires platform webhooks enabled (canUseWebhooks); 403 otherwise. Connection-scoped keys only see their connection's events plus account-level events.";
const CONNECTION_SCOPED_OK = " Connection-scoped keys can call this.";
const WORKSPACE_ACCOUNT_KEY =
  " A connection-scoped key cannot call this (403 FORBIDDEN). A legacy key returns 409 WORKSPACE_REQUIRED.";
// These writes make OutboundSync POST to a customer-controlled URL.
const DELIVERS_EXTERNALLY = { openWorldHint: true } as const;

export const allTools: ToolDefinition[] = [
  {
    name: "get_me",
    title: "Get current account",
    description:
      "Identify the authenticated OutboundSync account: account id/email, API key metadata (scopes, connection scope), accessible CRM connections, the key's workspace (`{ id, name, role }`, or null for a legacy key), and links to related endpoints. `links.workspace` is present only when workspace is not null. Call this first to confirm auth and discover what the key can access.",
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
      "One-shot volume rollup for a date range: inbound requests, CRM syncs (success, warning, error, held), and destination deliveries. from/to are required (ISO-8601, max 31 days). `held` is events received while the source had CRM sync turned off; not failures.",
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
      'Inbound sources with the exact URL to paste into a sequencer (Smartlead, Instantly, ...), platform, sync config, destination bindings (including forwarding and includeSyncContext), and bound reply relay. Use this to answer "what URL do I paste into my sequencer?". When syncEnabled is false, inbound events are logged but not synced: they are held, or error if the connection is unpaid or paused.',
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
      "CRM sync attempts for accessible connections. Requires from and to. Optional status (success|warning|error|held), sourceId, connectionId, cursor, limit. `error` does not include events held while a source had CRM sync turned off; use `held` for those. `held` is not a failure.",
    method: "GET",
    path: "/syncs",
    inputSchema: listSyncsInput,
    outputSchema: syncsResponse,
  },
  {
    name: "get_sync",
    title: "Get a CRM sync",
    description:
      "One CRM sync attempt by id. Status may be success, warning, error, or held. A held sync was received while the source had CRM sync turned off; it is not a failure.",
    method: "GET",
    path: "/syncs/{id}",
    inputSchema: syncIdInput,
    outputSchema: syncResource,
  },
  {
    name: "get_syncs_metrics",
    title: "Get CRM sync metrics",
    description:
      "Counts of sync success/warning/error/held in a date range. Requires from and to (ISO-8601, max 31 days). Optional sourceId, connectionId. Aggregate only — not paginated. `held` is events received while the source had CRM sync turned off; not failures. success + warning + error + held equals the number of syncs listed for the same filters.",
    method: "GET",
    path: "/syncs/metrics",
    inputSchema: syncMetricsInput,
    outputSchema: syncMetricsResponse,
  },
  {
    name: "list_source_syncs",
    title: "List syncs for a source",
    description:
      "CRM sync attempts for one source. Requires sourceId, from, and to. Optional status (success|warning|error|held), connectionId, cursor, limit. `error` does not include held events; use `held` for those.",
    method: "GET",
    path: "/sources/{sourceId}/syncs",
    inputSchema: listSourceSyncsInput,
    outputSchema: syncsResponse,
  },
  {
    name: "retry_sync",
    title: "Retry a failed CRM sync",
    description:
      "Re-queue one failed or held CRM sync (HubSpot/Salesforce only; status error or held — success and warning are not eligible). A held sync can be retried once CRM sync is back on for its source. Enqueue only: the retry updates this same sync id, so read it again with get_sync after the worker runs. No daily limit. Use this on one recorded error to confirm a fix before retry_source_syncs. 409 when not eligible (e.g. sync turned off for this source, payload no longer available)." +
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
    description:
      "Configured forwarding URLs (additional endpoints) bound to accessible sources. Per-source truth is bindings[] (sourceId, eventTypes, isDelayed, includeSyncContext, forwarding). Top-level isDelayed and includeSyncContext are any-binding aggregates. forwarding is immediate or delayed.",
    method: "GET",
    path: "/destinations",
    inputSchema: emptyInput,
    outputSchema: destinationsResponse,
  },
  {
    name: "get_destination",
    title: "Get a destination",
    description:
      "One forwarding destination by id, including per-source bindings (includeSyncContext and forwarding).",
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
    description:
      "Re-queue an outbound delivery to a forwarding URL. 409 when destinations are not enabled for the destination's connection (`connections[].capabilities.destinations` is false); nothing is queued." +
      WRITE +
      CONNECTION_SCOPED_OK,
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
  // Appended (not grouped by topic) so the existing tools/list prefix stays
  // stable for client prompt caches.
  {
    name: "get_setup_status",
    title: "Get setup wizard progress",
    description:
      "Setup progress per connection and source: whether sources exist, whether an OutboundSync test succeeded (test.lastSucceededAt), and whether live traffic from the sequencer has arrived (sepInbound: waiting|ready), plus account-level steps (billing, CRM connect/OAuth). Use it to answer \"is my Smartlead/Instantly webhook wired?\" or \"did my test go through?\". Distinct from get_account_status, which answers whether a connection may live-sync — account-status ready does NOT mean the sequencer webhook is wired. Relay each step's message/remediation/docUrl rather than inventing steps." +
      CONNECTION_SCOPED_OK,
    method: "GET",
    path: "/setup",
    inputSchema: emptyInput,
    outputSchema: setupStatusResponse,
  },
  {
    name: "retry_source_syncs",
    title: "Bulk-retry failed CRM syncs for a source",
    description:
      "Re-queue recorded errors and held syncs from the last 30 days for one source (HubSpot/Salesforce only). Warnings are skipped; syncs with no result yet are not included (use retry_sync). Limited to one bulk retry per source per 24 hours — the window is spent even if the underlying issue is still broken, and a later failure does not return it. Before calling, retry_sync one recorded error and confirm with get_sync that it succeeds. queued: true means the batch was accepted (even with nothing eligible), not a count. retryAvailableAt / retryAfterSeconds give the next allowed bulk retry; a 409 inside the window returns them too. 409 also when sync is turned off for this source." +
      WRITE +
      CONNECTION_SCOPED_OK,
    method: "POST",
    path: "/sources/{sourceId}/syncs/retry",
    inputSchema: sourceIdInput,
    outputSchema: syncBulkRetryResponse,
  },
  {
    name: "get_workspace",
    title: "Get workspace",
    description:
      "The workspace this key belongs to: public id (`ws_...`), the key owner's role, and that role's permissions. A legacy key returns 409 WORKSPACE_REQUIRED. A workspace key still requires its creator to have api_keys.manage and the workspace to have at least one API-enabled connection. This is the only workspace route a connection-scoped key can call." +
      CONNECTION_SCOPED_OK,
    method: "GET",
    path: "/workspace",
    inputSchema: emptyInput,
    outputSchema: workspaceResponse,
  },
  {
    name: "update_workspace",
    title: "Rename the workspace",
    description:
      "Rename the workspace. Requires the workspace.update permission." + WRITE + WORKSPACE_ACCOUNT_KEY,
    method: "PATCH",
    path: "/workspace",
    inputSchema: updateWorkspaceInput,
    outputSchema: workspaceResponse,
    // A rename is reversible. PATCH would otherwise be marked destructive.
    annotations: { destructiveHint: false },
  },
  {
    name: "list_workspace_domains",
    title: "List workspace email domains",
    description:
      "Company email domains that can see this workspace. autoJoinEnabled lets people on that domain join as Members; otherwise they email an owner. Requires workspace.read. The domain row id is not returned." +
      WORKSPACE_ACCOUNT_KEY,
    method: "GET",
    path: "/workspace/domains",
    inputSchema: emptyInput,
    outputSchema: workspaceDomainsResponse,
  },
  {
    name: "create_workspace_domain",
    title: "Allow a workspace email domain",
    description:
      "Allow a company email domain to see this workspace. Stored only when the key owner's own email is on that domain; anything else, including a free or consumer domain, is DOMAIN_NOT_ELIGIBLE. A domain claimed by another workspace is DOMAIN_TAKEN. Requires domains.manage." +
      WRITE +
      WORKSPACE_ACCOUNT_KEY,
    method: "POST",
    path: "/workspace/domains",
    inputSchema: createWorkspaceDomainInput,
    outputSchema: workspaceDomainResource,
  },
  {
    name: "remove_workspace_domain",
    title: "Remove a workspace email domain",
    description:
      "Remove an allowed email domain. People who already belong to the workspace stay members. Requires domains.manage." +
      WRITE +
      WORKSPACE_ACCOUNT_KEY,
    method: "DELETE",
    path: "/workspace/domains/{domain}",
    inputSchema: workspaceDomainPathInput,
    outputSchema: workspaceDomainResource,
  },
  {
    name: "update_workspace_domain",
    title: "Change who on a domain can join",
    description:
      "Change discoverable and/or autoJoinEnabled for an allowed email domain. autoJoinEnabled lets people on the domain join as Members. Setting discoverable to false also turns auto-join off. An unverified domain cannot turn either flag on (DOMAIN_UNVERIFIED). Send at least one flag. Requires domains.manage." +
      WRITE +
      WORKSPACE_ACCOUNT_KEY,
    method: "PATCH",
    path: "/workspace/domains/{domain}",
    inputSchema: updateWorkspaceDomainInput,
    outputSchema: workspaceDomainResource,
    // Toggling join flags is reversible. PATCH would otherwise be marked destructive.
    annotations: { destructiveHint: false },
  },
  {
    name: "list_workspace_invitations",
    title: "List workspace invitations",
    description:
      "Invitations for this workspace, newest first. Without status, returns the ones that still need someone to act (pending and expired). The accept token is never returned. Requires members.invite." +
      WORKSPACE_ACCOUNT_KEY,
    method: "GET",
    path: "/workspace/invitations",
    inputSchema: listWorkspaceInvitationsInput,
    outputSchema: workspaceInvitationsResponse,
  },
  {
    name: "create_workspace_invitation",
    title: "Invite someone to the workspace",
    description:
      "Invite an email address. role defaults to MEMBER. The invitation email is sent to that address; the accept token is not returned. An address that already has an open invitation is sent again (resent is true) with the role from this call. An invitation is recorded only when the email was sent. A 429 RESEND_LIMIT means wait before sending that address again. Requires members.invite." +
      WRITE +
      WORKSPACE_ACCOUNT_KEY,
    method: "POST",
    path: "/workspace/invitations",
    inputSchema: createWorkspaceInvitationInput,
    outputSchema: workspaceInvitationResponse,
    // Sends an invitation email to an outside address.
    annotations: DELIVERS_EXTERNALLY,
  },
  {
    name: "revoke_workspace_invitation",
    title: "Cancel a workspace invitation",
    description:
      "Cancel a pending or expired invitation (`wsi_...`). Its link stops working. The response is the invitation that was cancelled. Requires members.invite." +
      WRITE +
      WORKSPACE_ACCOUNT_KEY,
    method: "DELETE",
    path: "/workspace/invitations/{invitationId}",
    inputSchema: invitationIdInput,
    outputSchema: workspaceInvitationResource,
  },
  {
    name: "list_workspace_members",
    title: "List workspace members",
    description:
      "Email and role for each member. Requires workspace.read. Integer login ids are not returned." +
      WORKSPACE_ACCOUNT_KEY,
    method: "GET",
    path: "/workspace/members",
    inputSchema: emptyInput,
    outputSchema: workspaceMembersResponse,
  },
  {
    name: "remove_workspace_member",
    title: "Remove a workspace member",
    description:
      "Remove a member by email. Does not remove an allowed domain. Requires members.remove. 409 LAST_OWNER when this would remove the last owner." +
      WRITE +
      WORKSPACE_ACCOUNT_KEY,
    method: "DELETE",
    path: "/workspace/members/{email}",
    inputSchema: workspaceMemberEmailInput,
    outputSchema: workspaceMemberResource,
  },
  {
    name: "update_workspace_member",
    title: "Change a member's role",
    description:
      "Change a member's role. ROLE_CEILING when the role outranks the caller or an admin tries to change an owner. LAST_OWNER when the change would leave the workspace with no owner. Requires members.update_role." +
      WRITE +
      WORKSPACE_ACCOUNT_KEY,
    method: "PATCH",
    path: "/workspace/members/{email}",
    inputSchema: updateWorkspaceMemberInput,
    outputSchema: workspaceMemberResource,
    // A role change can remove someone's access, including an owner's.
    annotations: { destructiveHint: true },
  },
];
