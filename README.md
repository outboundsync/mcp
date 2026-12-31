# OutboundSync MCP

Remote [MCP](https://modelcontextprotocol.io) server for [OutboundSync](https://outboundsync.com) — tools over the live OutboundSync API v1, built with the [MCP TypeScript SDK v2](https://github.com/modelcontextprotocol/typescript-sdk) (`@modelcontextprotocol/server`).

**Endpoint:** `https://mcp.outboundsync.com/mcp` (streamable HTTP)

**Documentation:** https://outboundsync.com/docs/mcp/

**This is the product MCP** — authenticated (OAuth sign-in or `Authorization: Bearer osapi_…`) and it operates on **your** OutboundSync account data. The marketing site runs a separate, public, read-only [website MCP](https://outboundsync.com/docs/integrations/ai-and-agents/webmcp-and-site-actions/) at `https://outboundsync.com/api/mcp/` for site lookups (integrations, pricing, comparisons, docs) — no API key, no account data.

**Protocol:** Serves [MCP `2026-07-28`](https://modelcontextprotocol.io/specification/2026-07-28) and legacy 2025-era clients from the same URL (`createMcpHandler` dual-era / `legacy: 'stateless'`).

## Tools

Every live `/api/v1` resource route is a tool. `GET /openapi.json` and `GET /openapi.yaml` are omitted (auth-free spec documents, not account resources).

Writes (`retry_sync`, `retry_source_syncs`, destination/webhook replay, blocklist pause/resync, webhook create/update/delete/rotate/test, workspace rename, domain allow/update/remove, invitation create/cancel, and member role change/removal) require the `write` scope (an API key that has it, or a sign-in with **Allow changes** ticked). Workspace writes also need the matching role permission (`workspace.update`, `domains.manage`, `members.invite`, `members.update_role`, or `members.remove`). Confirm with the user before calling them.

| Tool | API | Use it for |
|---|---|---|
| `get_me` | `GET /me` | Auth check, key scope, accessible connections, and workspace (null for a legacy key). Call first. |
| `get_account_status` | `GET /account/status` | "Is sync working?" — blockers, warnings, per-connection readiness |
| `get_account_metrics` | `GET /account/metrics` | Volume rollup (`from`+`to`) |
| `list_connections` | `GET /connections` | CRM connection status and plan capabilities |
| `list_sources` | `GET /sources` | Sequencer paste URLs, config, destinations, reply relay |
| `get_contact_outreach` | `GET /contacts/outreach` | Prior outreach by email and/or LinkedIn/X URL |
| `list_requests` / `get_requests_metrics` / `list_source_requests` | `GET /requests*` | Inbound receipts |
| `list_syncs` / `get_sync` / `get_syncs_metrics` / `list_source_syncs` | `GET /syncs*` | CRM sync attempts, including `held` (source sync off; not a failure) |
| `retry_sync` | `POST /syncs/:id/retry` | Re-queue one failed or held CRM sync; no daily limit (`write`) |
| `list_destinations` / `get_destination` | `GET /destinations*` | Forwarding URLs and per-source bindings |
| `list_destination_deliveries` / `get_destination_delivery_metrics` / `list_deliveries` | `GET .../deliveries*` | Forwarding delivery log |
| `replay_destination_delivery` | `POST .../deliveries/:id/replay` | Re-send a forwarding delivery (`write`). 409 when destinations are off the connection's plan |
| `list_reply_relays` | `GET /destinations/reply-relays` | Reply-CC catalog |
| `list_blocklists` | `GET /blocklists` | Blocklist configs |
| `pause_blocklist` / `resync_blocklist` | `POST /blocklists/:id/*` | Pause or full CRM reload (`write`) |
| `list_webhooks` / `get_webhook` / `create_webhook` / `update_webhook` / `delete_webhook` | `/webhooks` | Platform webhook endpoints (account-scoped key) |
| `rotate_webhook_secret` / `test_webhook` / `list_webhook_deliveries` / `replay_webhook_delivery` | `/webhooks/:id/*` | Secrets, ping, deliveries (`write` where noted) |
| `list_events` / `get_event` | `GET /events*` | Platform event log |
| `get_setup_status` | `GET /setup` | Setup wizard progress: test sent, live sequencer traffic received |
| `retry_source_syncs` | `POST /sources/:sourceId/syncs/retry` | Bulk re-queue a source's errors and held syncs from the last 30 days; once per 24h (`write`) |
| `get_workspace` / `update_workspace` | `GET` / `PATCH /workspace` | Workspace id, role, and permissions; rename (`write`, `workspace.update`) |
| `list_workspace_domains` / `create_workspace_domain` / `update_workspace_domain` / `remove_workspace_domain` | `/workspace/domains` | Allowed email domains (`write` + `domains.manage` to change) |
| `list_workspace_invitations` / `create_workspace_invitation` / `revoke_workspace_invitation` | `/workspace/invitations` | Invite or cancel (`write` + `members.invite` to change) |
| `list_workspace_members` / `update_workspace_member` / `remove_workspace_member` | `/workspace/members` | Members and roles (`write` + `members.update_role` / `members.remove`) |

Tool order is fixed for stable client/LLM prompt caches. Read tools set `readOnlyHint: true`; every write sets `destructiveHint` explicitly (destructive: `update_webhook`, `delete_webhook`, `rotate_webhook_secret`, `update_workspace_member`, `remove_workspace_domain`, `revoke_workspace_invitation`, and `remove_workspace_member`). Observability list tools require `from` and `to` — full ISO-8601 timestamps (`2026-08-01T00:00:00Z`), max 31 days apart, validated locally — and page at most 500 records per call. The three `*_metrics` tools return aggregate counts and accept a date range only, no paging.

## Authentication

Two ways in: sign in with OAuth (Claude, ChatGPT, Cursor on the web; see [OAuth](#oauth-directory-clients)), or send an API key. Step-by-step setup for each app: https://outboundsync.com/docs/mcp/setup/

For API keys, the server is a thin auth-forwarding proxy: your `Authorization: Bearer osapi_<key>` header is passed through to the OutboundSync API, which validates it. Requests without a token get HTTP 401 with `WWW-Authenticate: Bearer realm="OutboundSync API"`.

Modern (`2026-07-28`) clients probe `server/discover` first — send the same Bearer header on that request. A 401 on discover is **not** treated as "legacy server"; credentials must be present on every call.

### OAuth (directory clients)

On in production since 2026-12-15, behind `OAUTH_ENABLED` (OS-1370 / OS-2312). The server is an OAuth 2.1 resource server for claude.ai, ChatGPT/Codex and Cursor. The authorization server is the OutboundSync app (`https://app.outboundsync.com`, RFC 8414 metadata at `/.well-known/oauth-authorization-server`).

- `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` (RFC 9728) name that authorization server.
- Every unauthenticated `/mcp` request gets `401` with `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource/mcp", scope="read write"`, which starts the client's sign-in.
- An OAuth access token (`osoat_…`) is **never forwarded** to the API (MCP spec: no token passthrough). The server exchanges it (RFC 8693, as the internal `outboundsync-mcp` client) for a short-lived API token (`osxat_…`), caches it, and calls the API with that. A refused exchange is a `401` with `error="invalid_token"`; an authorization-server outage is a `503`. A token that isn't `osoat_` + 43 base62 characters is refused without an exchange, a refused token is refused from memory for a minute, and an address with 20 exchanges refused in a minute gets `429` (`Retry-After: 60`); already-exchanged tokens are unaffected, including while they are due for refresh. At most 50 exchanges wait on the authorization server at once, 40 of them from one address (`503` with `Retry-After: 5` beyond that; waiting exchanges don't count as refusals, because directory clients share a few addresses).
- `osapi_` keys work exactly as before.
- For ChatGPT, OAuth callers' tools carry `securitySchemes`, and auth failures carry `_meta["mcp/www_authenticate"]`. `GET /.well-known/openai-apps-challenge` serves the `OPENAI_APPS_CHALLENGE` token.

| Env (Fly secrets) | Notes |
|---|---|
| `OAUTH_ENABLED` | `true` turns the above on. Off: today's bearer-only behavior. |
| `OAUTH_MCP_CLIENT_SECRET` | Same value as the app's `OAUTH_MCP_CLIENT_SECRET`. Also sent to the API (`X-OutboundSync-MCP-Auth`) with the caller's `Fly-Client-IP` so the API rate-limits per caller. |
| `OAUTH_ISSUER` | Default `https://app.outboundsync.com`. |
| `OPENAI_APPS_CHALLENGE` | OpenAI portal domain-verification token. |

### Client compatibility

| Client | Sign-in (OAuth) | API key | Notes |
|---|---|---|---|
| **claude.ai / Claude Desktop connectors** | ✅ | Not tested | Add the endpoint as a custom connector. Tested on claude.ai |
| **ChatGPT** | ✅ | Not tested | Plugins → Add → Add custom MCP server |
| **Cursor on the web** | ✅ | Not tested | Needs the public client ID `outboundsync-cursor`, no secret |
| **Cursor desktop** | Not tested | ✅ | `headers` in `mcp.json` with `${env:OUTBOUNDSYNC_API_KEY}` — see [examples/mcp.json](examples/mcp.json) |
| **Claude Code** | Not tested | ✅ | `claude mcp add --transport http` with `--header` — see [examples/claude-code.sh](examples/claude-code.sh) |
| **MCP Inspector / direct HTTP** | — | ✅ | Send the header directly |

### Security notes

- Configure keys via environment variables (`${env:...}` interpolation), not inline — inline keys land in shell history and config files.
- Treat API keys like secrets: anyone with `read` access can obtain source paste URLs.
- The server never logs tokens.

## Development

Requires **Node.js 22+** (ESM, matching CI and the Docker image). The package uses `"type": "module"`.

```bash
npm install
npm run dev          # tsx watch src/server.ts (port 3000, override with PORT)
npm test             # node:test via tsx (auth, retry budget, schemas, dual-era handler)
npm run typecheck    # tsc --noEmit (includes tests)
npm run build        # tsc -> dist/ (tests excluded)
npm run check:versions  # package.json / server.json / plugin.json / lockfile agree
npm run check:api-coverage  # tool table matches api-sync/openapi.snapshot.json (see api-sync/README.md)
npm run release         # dry-run next CalVer; release:apply writes bumps + CHANGELOG
npm start            # node dist/server.js
```

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the version and API coverage checks, typecheck, tests, build, and `npm audit` on every PR.

The tool table is kept in step with the live OpenAPI spec by the **API sync** workflow, which opens a PR for a human to merge — see [api-sync/README.md](api-sync/README.md).

Local endpoint: `http://localhost:3000/mcp`. Health check: `GET /health`.

Unauthenticated discovery (no Bearer required): the [SEP-2127](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2127) Server Card at `GET /mcp/server-card` (also served at the legacy `/.well-known/mcp/server-card.json`), the AI Catalog at `GET /.well-known/ai-catalog.json`, and `GET /.well-known/oauth-protected-resource`.

For local testing you can put `OUTBOUNDSYNC_API_KEY=osapi_...` in your environment **and** set `OUTBOUNDSYNC_ALLOW_ENV_KEY=true`; requests without an Authorization header then fall back to that key.

Both are required, and the fallback is refused outright when `NODE_ENV=production`. The opt-in exists so that a deploy which merely forgets to set `NODE_ENV` cannot silently serve every unauthenticated caller using the operator's own API key. Never set `OUTBOUNDSYNC_ALLOW_ENV_KEY` in a deployed environment — the server logs a warning at boot when it is active.

Environment variables:

| Var | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Listen port |
| `OUTBOUNDSYNC_API_BASE_URL` | `https://app.outboundsync.com/api/v1` | Upstream API base |
| `OUTBOUNDSYNC_API_KEY` | — | Dev-only auth fallback; inert without `OUTBOUNDSYNC_ALLOW_ENV_KEY` |
| `OUTBOUNDSYNC_ALLOW_ENV_KEY` | — | Must be exactly `true` to enable the dev fallback. Never in production |
| `MCP_ALLOWED_HOSTS` | per `NODE_ENV` | Comma-separated `Host` allowlist for `/mcp` |
| `MCP_ALLOWED_ORIGINS` | per `NODE_ENV` | Comma-separated `Origin` allowlist for `/mcp` (see below) |
| `NODE_ENV` | — | `production` enables Host/Origin allowlists on `/mcp` for `mcp.outboundsync.com` and disables the env-key fallback |

## Deployment

### Versioning

Releases use **calendar versioning** `YYYY.MM.DD.N` (UTC date + daily sequence). The Fly image bakes in `package.json`’s `version`; `GET /health` and the MCP discovery card report that value.

**Do not bump versions in PRs** — after merge to `main` and green CI, the Release (CalVer) workflow bumps all version artifacts on `main`, tags `v<version>`, and publishes a GitHub Release (multiple releases the same UTC day increment `N`). CI enforces `check:versions` only.

After a release, the **Deploy** workflow ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)) checks out the new release tag, runs `flyctl deploy --remote-only`, and waits until `/health` reports the new version. It needs the `FLY_API_TOKEN` repository secret (`fly tokens create deploy -a outboundsync-mcp`); without it the job warns and skips. To deploy by hand:

```bash
fly deploy
curl -sS https://mcp.outboundsync.com/health | jq .version
```

See [CHANGELOG.md](CHANGELOG.md) and [AGENTS.md](AGENTS.md) for the full release workflow.

```bash
docker build -t outboundsync-mcp .
docker run -p 3000:3000 outboundsync-mcp
```

The image runs with `NODE_ENV=production` (Host/Origin validation on `/mcp` for `mcp.outboundsync.com`, env-key fallback off) as the non-root `node` user. Hosting target for `mcp.outboundsync.com` is still TBD.

DNS-rebinding guards (`Host` / `Origin`) apply only to `/mcp`. `/health` and `/` stay open so platform probes can use an internal `Host`. Local/dev allows loopback hostnames on `/mcp` only. Both lists are overridable via `MCP_ALLOWED_HOSTS` / `MCP_ALLOWED_ORIGINS` without a code change.

**Browser clients are not supported.** The default `Origin` allowlist admits no origin a browser would send, and CORS preflight is not handled — so the browser MCP Inspector and web-based clients cannot connect. Claude, ChatGPT and Cursor connect from their own servers, so they don't need it. Non-browser clients (Cursor, Claude Code, CLI, server-to-server) send no `Origin` header and are unaffected.

Requests that fail to parse (oversized or malformed bodies) and unknown routes answer with JSON, never HTML, and never include a stack trace.

## Error handling

Tool errors return `isError: true` with a machine-readable body: `auth_required`, `unauthorized`, `forbidden` (remediation matches the cause: key scope, account-scoped key, or platform webhooks off), `rate_limited` (includes `retryAfterSeconds`), `bad_request` (400/422), `not_found` (404), `timeout`, or `upstream_error`. Every error carries the upstream HTTP `status` when there was one. Retries use an overall ~30s budget per call — a 429 whose `Retry-After` exceeds the remaining budget returns immediately instead of hanging.

**5xx responses are retried on `GET` only.** A 5xx can arrive after the API has already committed a write, so retrying a `POST`/`PATCH`/`DELETE` would risk double-queuing a CRM sync or creating a duplicate webhook endpoint. A `504` is never retried: it means the API already spent its 20s query budget, so the agent should narrow `from`/`to` or pass `connectionId` instead. 429s are retried on every method (a 429 means the request was not processed).

Output schemas are deliberately permissive (see [src/types/permissive.ts](src/types/permissive.ts)): they document the response shape for the model, but an added, removed, or retyped upstream field degrades to pass-through rather than causing the SDK to discard the payload.

## Discovery listings (after production URL is live)

Registry/directory artifacts are in-repo; submit only after `https://mcp.outboundsync.com/health` is up. Checklist and paste-ready copy: [docs/listing-kit.md](docs/listing-kit.md).

| Artifact | Purpose |
|---|---|
| [`server.json`](server.json) | Official MCP Registry (`com.outboundsync/mcp`, remote + optional Bearer header) |
| [`.cursor-plugin/plugin.json`](.cursor-plugin/plugin.json) + [`mcp.json`](mcp.json) | Cursor plugin / cursor.directory |
| [`glama.json`](glama.json) | Glama ownership claim |

Claude and ChatGPT users can add the server by URL today. The directory listings ([OS-1371](https://linear.app/outboundsync/issue/OS-1371), [OS-1372](https://linear.app/outboundsync/issue/OS-1372)) are separate; see [docs/directory-submissions.md](docs/directory-submissions.md). Broader GTM MCP patterns (Databar / ZoomInfo) are pinned in [docs/FUTURE-gtm-mcp-patterns.md](docs/FUTURE-gtm-mcp-patterns.md); revisit [OS-1377](https://linear.app/outboundsync/issue/OS-1377) when more API endpoints exist.

## Pre-deploy checklist

- [x] **`mcp.outboundsync.com` is live** — Fly `iad`, cert issued, Cursor `get_me` verified (OS-1254–1258). DNS-AID `_mcp._agents` is published from the website repo (`npm run publish:dns-aid`) after OS-754 docs merge.
- [ ] **Coordinate upstream rate limiting** — the API guard limits per IP (120/min) and all MCP traffic egresses from one IP, so one heavy client can rate-limit every other customer. Per-key limiting (or an egress allowlist) must land upstream before GA
- [x] `NODE_ENV=production` set (Host/Origin validation on, env-key fallback off)
- [x] `OUTBOUNDSYNC_ALLOW_ENV_KEY` **not** set in the deployed environment
- [x] Smoke-test with a real key: `get_me` → `get_account_status` → `list_sources`, and confirm no tool returns an output validation error
- [ ] Re-diff `src/types/schemas.ts` against the v1 OpenAPI document. Drift is no longer fatal (output schemas are permissive), but the declared shapes are what the model reads
- [ ] After deploy: run [docs/listing-kit.md](docs/listing-kit.md) (registry → aggregators → Cursor plugin)

Note: the published OpenAPI document covers every wrapped route. Once `api-sync/openapi.snapshot.json` exists, `npm run check:api-coverage` enforces one tool per non-discovery operation.
