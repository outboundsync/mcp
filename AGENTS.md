# OutboundSync MCP — agent guide

## Release versioning (hard rule)

CalVer is `YYYY.MM.DD.N` (UTC). **Do not** bump version fields in feature PRs — automation owns the bump on `main`.

Release artifacts must stay in sync: `package.json`, `server.json`, `.cursor-plugin/plugin.json`, and the root `packages[""]` / top-level fields in `package-lock.json`. CI runs `npm run check:versions` on every push/PR.

**Workflow:**

1. Merge shippable changes (`src/`, `Dockerfile`, `fly.toml`, `tsconfig*.json`, etc.) to `main` and wait for CI to pass.
2. [`.github/workflows/release-calver.yml`](.github/workflows/release-calver.yml) computes the next CalVer (multiple releases per UTC day increment `N`), commits `chore(release): <version>` on `main` with all version fields updated, then tags `v<version>` and opens a GitHub Release. Docs-only merges do not trigger a release. The release commit does not loop: after the tag, there are no commits since `v<version>`.
3. Deploy manually: `fly deploy`. After deploy, `GET https://mcp.outboundsync.com/health` **must** show the new `version` (read from `package.json` via `src/version.ts`).

`npm run release` / `npm run release:apply` remain for local dry-runs or emergencies. Do **not** add Fly auto-deploy or secrets in this repo unless explicitly requested.

**Deferred (do not implement):** GTM MCP patterns from Databar and ZoomInfo — workflow tools, spend guardrails, Agent Skills, context agents, OAuth. Revisit when more *create/provision* API endpoints exist (e.g. `POST /sources`). See [docs/FUTURE-gtm-mcp-patterns.md](docs/FUTURE-gtm-mcp-patterns.md).

OutboundSync syncs outbound sequencer events (Smartlead, Instantly, etc.) to a CRM (HubSpot, Salesforce). This MCP server wraps **every live OutboundSync API v1 resource route** (OpenAPI discovery documents are omitted). Writes require a key with the `write` scope.

## Recommended call order

1. **`get_me`** — always call first. Confirms the API key works, shows its scope (account-wide vs single-connection, `read` vs `write`), and lists accessible CRM connections.
2. **`get_account_status`** — answers "is sync working right now?". Interpret it in three layers:
   - `blockers[]` — hard failures; sync cannot work until resolved. These gate the top-level `ready` flag. Codes: `crm_disconnected`, `sync_not_enabled` (plan lacks sync, or sync is paused for the connection), `no_sources`.
   - `warnings[]` — optional gaps or non-fatal issues; never gate `ready`. Codes: `destinations_not_configured`, `blocklists_not_configured`, `blocklists_error`.
   - `connections[].*.status` — per-component detail (`ready` / `not_configured` / `disconnected` / `disabled` / `error`). `disabled` means the plan doesn't include the feature — do not suggest fixing it.
   - Every blocker and warning carries `message`, `remediation` (with dashboard deep links), and `docUrl` — relay these to the user rather than inventing steps.
   - `ready: true` does **not** mean the sequencer webhook is wired. For "did my test go through?" / "is Smartlead sending to OutboundSync yet?", call **`get_setup_status`**: per-source `test` (OutboundSync test succeeded) and `sepInbound` (`waiting` until live sequencer traffic arrives), plus `steps[]` with `message` / `remediation` / `docUrl`.
3. **`list_sources`** — the answer to "what URL do I paste into Smartlead/Instantly?" is `sources[].url`. Call this proactively for any paste-URL question, not only when a `no_sources` blocker fires.
4. **`list_connections`** — CRM OAuth status and plan capability flags.

Then pick by job:

| Job | Tools |
|---|---|
| Prior outreach on a lead | `get_contact_outreach` (`email` and/or `profileUrl`) |
| Did events arrive / did CRM writes fail? | `list_requests`, `list_syncs`, `get_account_metrics` (require `from`+`to` as full ISO-8601 timestamps, max 31 days) |
| Additional endpoints | `list_destinations`, `list_deliveries`, `list_reply_relays` |
| Blocklists | `list_blocklists`; `pause_blocklist` / `resync_blocklist` (`write`) |
| Platform webhooks | `list_webhooks`, `list_events` (account-scoped key); CRUD/test/rotate/replay (`write`) |
| Repair | `retry_sync`, `retry_source_syncs`, `replay_destination_delivery`, `replay_webhook_delivery` (`write`) — confirm with the user first |

Do not invent tools for `POST /sources`, connection test, or destination create — those API endpoints are not live.

## Error handling

Errors come back as `isError: true` with a JSON body `{ error: { code, message, status?, retryAfterSeconds?, remediation? } }`. `status` is the upstream HTTP status when there was one — use it to tell a 409 or 404 from a retryable 5xx.

| `code` | Meaning | What to do |
|---|---|---|
| `auth_required` | No API key on the request | Ask the user to configure `Authorization: Bearer osapi_...` |
| `unauthorized` | Key invalid or revoked | Point to Platform access → API keys in the dashboard to verify/rotate the key |
| `forbidden` | Key valid but API access not enabled, missing `write` scope, webhook routes need an account-scoped key, or platform webhooks are off (`canUseWebhooks` — also blocks `list_events` / `get_event`) | Relay the upstream `message` and the cause-specific `remediation`; do not guess |
| `rate_limited` | Upstream rate limit; includes `retryAfterSeconds` | Wait that long before retrying — do not hammer |
| `bad_request` | Upstream 400/422 — invalid arguments; `message` joins every validation error | Fix the named arguments; retrying unchanged fails the same way |
| `not_found` | Upstream 404 — the id does not exist or is outside this key's access, or the route is not shipped (`Cannot GET …`) | List the parent resource for a valid id; never retry an unshipped route |
| `timeout` | The API did not answer within the ~30s budget (slowest: `/contacts/outreach`, `/account/metrics`) | Treat the result as **unknown, not empty**; retry once or narrow the date range |
| `upstream_error` | Any other upstream 4xx/5xx (including 409 on blocklist resync, and 504 when a heavy read hits the API's 20s query limit), a network failure, or a non-JSON 2xx body (the hosting layer answering during a deploy or incident) | Relay `message`; retry only when `status` is 5xx — on 504, narrow `from`/`to` or pass `connectionId` first |

## Notes

- Data is point-in-time and DB-derived; `checkedAt` on account status tells you when.
- Connection-scoped keys see exactly one connection everywhere; that's expected, not an error. They cannot manage platform webhooks.
- `sources[].url` values contain webhook ingress codes — treat them as secrets, don't echo them into logs or public places unnecessarily.
- Observability lists are newest-first cursor pages (`data`, `hasMore`, `nextCursor`). Paginate until `hasMore` is false when the user needs a complete window — never stop on a short page. `limit` caps at 500, except `list_events` and `list_webhook_deliveries` (default 25, max 100).
- `from` / `to` must be full ISO-8601 timestamps (`2026-08-01T00:00:00Z`), not bare dates or relative phrases. Resolve the user's "last 7 days" into concrete timestamps yourself. Reversed ranges and spans over 31 days are rejected locally — split longer windows into ≤31-day chunks.
- The `*_metrics` tools return aggregate counts for a date range. They take no `cursor`, `limit`, or `status` — use the matching `list_*` tool when you need records.
- Sync retry: `retry_sync` re-queues one error and updates that same sync id (re-read it with `get_sync`); it has no daily limit. `retry_source_syncs` re-queues a source's errors from the last 30 days but is allowed **once per source per 24 hours**, and the window is spent even if the root cause is still broken. Always `retry_sync` one error and confirm it succeeds before a bulk retry. A 409 inside the window comes back as `upstream_error` with `status: 409` and `retryAfterSeconds`; do not retry before then.
- A source with `syncEnabled: false` is paused: inbound events are held, not synced, and retry returns 409.
- `get_contact_outreach` requires at least one of `email` or `profileUrl`.
- Platform webhook URLs must be `https://` — events carry lead data.
- Response fields are documented but not guaranteed: the API may add fields, and a field shown as non-null may be absent. Read defensively rather than assuming every key is present.
