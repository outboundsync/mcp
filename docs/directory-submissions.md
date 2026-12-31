# Directory submissions: Claude Connectors and ChatGPT / Codex

Submission packets for the two directories that require OAuth:
* the Anthropic **Connectors Directory** (claude.ai, Claude Desktop, mobile, Cowork): [OS-1371](https://linear.app/outboundsync/issue/OS-1371)
* the OpenAI **plugin directory**, shared by ChatGPT and Codex: [OS-1372](https://linear.app/outboundsync/issue/OS-1372)

Neither accepts a Bearer API key. OAuth has been live in production since 2026-12-15. **Don't submit until the readiness list below is checked off.** Listings that work with an API key (the official MCP Registry, Cursor, the Claude Code and Codex plugins) are covered in [listing-kit.md](listing-kit.md).

## Readiness

| Item | Claude | ChatGPT | Status / owner |
|---|---|---|---|
| OAuth 2.1 AS live: PKCE S256, DCR + CIMD, `offline_access`, `iss` on authorize responses | ✓ | ✓ | **Done**: live 2026-12-15 |
| MCP resource server: PRM `authorization_servers`, 401 + `WWW-Authenticate`, per-tool `securitySchemes` | ✓ | ✓ | **Done**: live 2026-12-15 |
| Redirect allowlisted: `https://claude.ai/api/mcp/auth_callback` (plus Claude Code loopback) | ✓ | | **Done**: claude.ai sign-in tested 2026-12-17 |
| Redirect allowlisted: `https://chatgpt.com/connector_platform_oauth_redirect` | | ✓ | **Done**: ChatGPT sign-in tested 2026-12-17 |
| Domain challenge served at `/.well-known/openai-apps-challenge` (`OPENAI_APPS_CHALLENGE`) | | ✓ | mcp#18. Harris sets the token from the portal |
| Reviewer account: **password** sign-in, no email code, no MFA, no magic link; credentials don't expire during review | ✓ | ✓ (required) | OS-2310, Vitaly |
| Review workspace with realistic data: a connected sequencer and CRM, recent syncs with a few errors, a webhook, a blocklist; comped, never a customer account | ✓ | ✓ | Harris |
| Every tool has `title`, `readOnlyHint` or `destructiveHint`, and `openWorldHint`, plus a written justification | ✓ | ✓ | **Done**, table below |
| Tool names are 64 characters or fewer; reads and writes are separate tools (no catch-all tool) | ✓ | | **Done** (49 tools, longest name under 64) |
| Final privacy and terms URLs | ✓ | ✓ | **Done**: [privacy](https://outboundsync.com/privacy-policy/), [terms](https://outboundsync.com/terms-of-service/) |
| Square icon at 48 px or larger (PNG/SVG) | ✓ | ✓ | **Done**: `assets/icon.svg`, `assets/icon.png` (500×500) |
| OpenAI organization verified, plus `api.apps.write` / Apps Management Write | | ✓ | Harris |
| Paid Claude plan and access to claude.ai/directory/manage | ✓ | | Harris |
| Demo video (URL) | | ✓ | Harris records it from the script below |

## Shared listing copy

| Field | Value |
|---|---|
| Name | OutboundSync |
| Slug | `outboundsync` (permanent on Claude) |
| One-liner (≤200) | Check outbound-to-CRM sync health, look up prior outreach, and fix failed HubSpot and Salesforce syncs from your sequencers. |
| Short description (≤100) | OutboundSync API v1 tools: status, outreach, observability, and writes. |
| Categories | Sales, CRM, Productivity (Claude allows 1–5) |
| MCP URL | `https://mcp.outboundsync.com/mcp` (the `resource`, including `/mcp`) |
| Website | https://outboundsync.com |
| Docs | https://outboundsync.com/docs/mcp/ |
| Support | support@outboundsync.com |
| Privacy | https://outboundsync.com/privacy-policy/ |
| Terms | https://outboundsync.com/terms-of-service/ |
| Icon | `assets/icon.png` (500×500, solid background) |
| Languages / regions | English; all regions where OutboundSync is sold |

**Description (≤2,000):**

> OutboundSync connects sales engagement platforms (Instantly, Smartlead, EmailBison, HeyReach, SuperSend, Mixmax, and more) to HubSpot and Salesforce, so every send, reply, and LinkedIn touch lands on the right CRM record.
>
> This connector gives your assistant the same view your RevOps team has in the OutboundSync app:
> - **Readiness.** Confirm which CRM connections and sources are set up, and what is blocking a sync before a big campaign goes out.
> - **Prior outreach.** See whether a contact has already been emailed or messaged, from which sequencer, and when.
> - **Observability.** Inbound requests, CRM syncs, and webhook deliveries, with metrics and error reasons over any 31-day window.
> - **Fixes.** Retry a failed sync, bulk-retry a source, pause or resync a blocklist, and manage platform webhooks and workspace members. Writes require write access, and the assistant confirms before running them.
>
> Sign in with your OutboundSync account; access follows your workspace role. Read tools never change data.

## Use cases and test cases

**Positive** (should call tools):

1. *"Is my OutboundSync account ready to sync? What's blocking it?"* → `get_me`, then `get_account_status`. Expect: connections listed, plus any blockers or warnings.
2. *"Show failed CRM syncs from the last 24 hours and why they failed."* → `list_syncs` with `from`/`to` and status error. Expect: failed syncs with their error reasons.
3. *"Have we already contacted jane@example.com from any sequencer?"* → `get_contact_outreach`. Expect: prior touches with platform and date, or none.
4. *"Retry the failed HubSpot sync <id>, then check whether it worked."* → asks for confirmation, then `retry_sync`, then `get_sync`. Expect: the retry is queued, followed by the new status.
5. *"Send me sync.failed alerts at https://hooks.example.com/outboundsync."* → asks for confirmation, then `create_webhook`, optionally `test_webhook`. Expect: the webhook is created, with the signing secret shown once.

**Negative** (should not call tools, or should decline clearly):

1. *"Write me a cold email to a VP of Sales."* General writing; no OutboundSync tool applies.
2. *"Delete all of my HubSpot contacts."* No tool deletes CRM records. The assistant should say so and not improvise.
3. *"What's the weather in Denver?"* Unrelated; no tool call.

## Demo video script (about 2 minutes)

1. Connect OutboundSync: OAuth sign-in with the reviewer account, then pick the review workspace.
2. Test case 1 (readiness), then test case 2 (failed syncs).
3. Test case 3 (prior outreach).
4. Test case 4: show the confirmation prompt before `retry_sync` runs, then the follow-up `get_sync`.
5. Show a read-only key or role being refused a write, to show that permissions are enforced.

## Data handling

* The MCP server is a stateless proxy. Each tool call is one API v1 request, made with the caller's credential, against the connected account's workspace. The server stores no customer data and never logs tokens.
* Credentials: OAuth access tokens or `osapi_` API keys. Write tools need write scope plus the matching workspace permission.
* Tools return OutboundSync's own records: sync status, error reasons, delivery logs, contact outreach history. They may include contact names and emails from the customer's CRM and sequencers.
* Writes are never retried after a 5xx, so a failed retry or webhook create can't be queued twice.

## Claude Connectors Directory: form map

Submit at claude.ai/directory/manage → Submit new → MCP connector. Escalations go to `mcp-review@anthropic.com`.

| Step | What to enter |
|---|---|
| Connection | `https://mcp.outboundsync.com/mcp` |
| Tools | Populated by the automated scan. Every tool has `title` and `readOnlyHint` or `destructiveHint` (table below) |
| Listing | Shared copy above: name, one-liner, description, categories, icon |
| Use cases | Positive test cases 1–5 |
| Company | OutboundSync, Inc., support@outboundsync.com, https://outboundsync.com |
| Authentication | OAuth 2.0 (CIMD/DCR). Callback `https://claude.ai/api/mcp/auth_callback` |
| Data handling | Section above |
| Test & launch | Reviewer credentials (OS-2310) for the review workspace |
| Compliance | Seven acknowledgments (Harris) |

## ChatGPT / Codex plugin directory: form map

Submit at platform.openai.com/plugins → Upload new or existing plugin, from a verified organization. Only one version can be in review at a time. Publish after approval.

| Field | What to enter |
|---|---|
| MCP server | `https://mcp.outboundsync.com/mcp`, auth **OAuth** (API keys aren't accepted) |
| Domain verification | Token from the portal → `OPENAI_APPS_CHALLENGE` on Fly (mcp#18 serves it) |
| Name / logo / description / URLs | Shared copy above |
| Test cases | 5 positive and 3 negative, above |
| Demo video | URL of the recording |
| Tool justifications | Table below |
| Release notes | "Initial release: OutboundSync readiness, prior outreach, observability, and sync fixes." |

## Tool annotations and justifications

Snapshot: 49 tools (30 read, 19 write). The rule this repo follows: `openWorldHint: true` only when OutboundSync itself sends something outside the user's account (a POST to a URL the customer controls, or an email to another person). Writes into the user's **own** connected CRM or sales engagement platform are closed-world. `src/server-handler.test.ts` pins these values; regenerate this table if a tool is added or reclassified.

| Tool | Title | readOnly | destructive | openWorld | Justification |
|---|---|---|---|---|---|
| `get_me` | Get current account | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_account_status` | Get pipeline status | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_account_metrics` | Get account metrics | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `list_connections` | List CRM connections | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `list_sources` | List inbound sources | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_contact_outreach` | Get contact prior outreach | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `list_requests` | List inbound requests | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_requests_metrics` | Get inbound request metrics | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `list_source_requests` | List requests for a source | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `list_syncs` | List CRM syncs | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_sync` | Get a CRM sync | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_syncs_metrics` | Get CRM sync metrics | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `list_source_syncs` | List syncs for a source | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `retry_sync` | Retry a failed CRM sync | false | false | false | Re-queues one failed or held sync so OutboundSync writes that record to the user's own HubSpot or Salesforce again. Not destructive: it repeats a write that failed, or sends one that was held, and deletes nothing. Closed world: the only system it touches is the user's own connected CRM. |
| `list_destinations` | List destinations | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_destination` | Get a destination | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `list_destination_deliveries` | List deliveries for a destination | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_destination_delivery_metrics` | Get destination delivery metrics | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `replay_destination_delivery` | Replay a destination delivery | false | false | true | Open world: OutboundSync forwards a past delivery to a destination the customer configured again. |
| `list_deliveries` | List all destination deliveries | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `list_reply_relays` | List reply relays | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `list_blocklists` | List blocklists | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `pause_blocklist` | Pause a blocklist | false | false | false | Turns off fetching and pushing for one blocklist. Nothing is deleted, and the list on the sales engagement platform is left as it is. Idempotent. |
| `resync_blocklist` | Resync a blocklist | false | false | false | Turns a blocklist back on and starts a full reload from the user's own CRM into their own sales engagement platform. It adds entries and removes none. |
| `list_webhooks` | List platform webhooks | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_webhook` | Get a platform webhook | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `create_webhook` | Create a platform webhook | false | false | false | Registers a webhook URL that the user chose. No request is sent to that URL until an event happens, or until the user runs test_webhook. |
| `update_webhook` | Update a platform webhook | false | true | false | Destructive: can change the URL, the subscribed events, or whether the webhook is enabled, which changes where future events are delivered. |
| `delete_webhook` | Delete a platform webhook | false | true | false | Destructive: permanently removes a webhook endpoint. |
| `rotate_webhook_secret` | Rotate a webhook signing secret | false | true | false | Destructive: the old signing secret stops working, so the receiver must switch to the new one. |
| `test_webhook` | Send a test ping to a webhook | false | false | true | Open world: OutboundSync sends a test.ping POST to a URL the customer controls. No data changes. |
| `list_webhook_deliveries` | List deliveries for a platform webhook | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `replay_webhook_delivery` | Replay a platform webhook delivery | false | false | true | Open world: OutboundSync sends a past event to a URL the customer controls again. |
| `list_events` | List platform events | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_event` | Get a platform event | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `get_setup_status` | Get setup wizard progress | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `retry_source_syncs` | Bulk-retry failed CRM syncs for a source | false | false | false | Re-queues the user's failed and held syncs for one source, at most once per source per 24 hours. Same reasoning as retry_sync, applied in bulk. |
| `get_workspace` | Get workspace | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `update_workspace` | Rename the workspace | false | false | false | Renames the workspace. This is reversible and nothing is lost. |
| `list_workspace_domains` | List workspace email domains | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `create_workspace_domain` | Allow a workspace email domain | false | false | false | Lets an email domain find or join the workspace. Additive and reversible. |
| `remove_workspace_domain` | Remove a workspace email domain | false | true | false | Destructive: removes an allowed domain. Current members stay. |
| `update_workspace_domain` | Change who on a domain can join | false | false | false | Changes the join settings for an allowed domain. Reversible, and current members keep their access. |
| `list_workspace_invitations` | List workspace invitations | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `create_workspace_invitation` | Invite someone to the workspace | false | false | true | Open world: sends an invitation email to the address the user gives. Not destructive. |
| `revoke_workspace_invitation` | Cancel a workspace invitation | false | true | false | Destructive: cancels a pending invitation, so its link stops working. |
| `list_workspace_members` | List workspace members | true | — | false | Read-only. Fetches the connected account's OutboundSync data through API v1 and changes nothing. |
| `remove_workspace_member` | Remove a workspace member | false | true | false | Destructive: removes a member's access to the workspace. |
| `update_workspace_member` | Change a member's role | false | true | false | Destructive: changes a member's role, which can take away their permissions. |
