# MCP discovery listing kit

Paste-ready copy and post-deploy checklist for directory listings.
**Do not submit until** `https://mcp.outboundsync.com/health` returns ok and a smoke `get_me` succeeds with a real key.

Claude Connectors and OpenAI Plugins are **out of scope** until [OS-1370](https://linear.app/outboundsync/issue/OS-1370) ships.

## Shared listing copy

| Field | Value |
|---|---|
| **Name** | OutboundSync |
| **Tagline** (≤55 chars) | Sync outbound sequencers to HubSpot & Salesforce |
| **Short description** (≤100 chars) | OutboundSync API v1 tools: status, outreach, observability, and writes. |
| **Long description** | OutboundSync MCP wraps the live OutboundSync API v1: pipeline readiness, sequencer paste URLs, prior-outreach lookup, observability (requests/syncs/deliveries), blocklists, and platform webhooks. Write tools (retry, replay, pause/resync, webhook CRUD) require a dashboard API key with the write scope (`Authorization: Bearer osapi_...`). |
| **MCP URL** | `https://mcp.outboundsync.com/mcp` |
| **Transport** | Streamable HTTP |
| **Auth** | Bearer API key (`osapi_...`) via `Authorization` header |
| **Categories** | CRM, Sales, Productivity, Developer tools |
| **Homepage** | https://outboundsync.com |
| **Documentation** | https://outboundsync.com/docs/mcp/ |
| **Privacy policy** | https://outboundsync.com/privacy-policy/ |
| **Support** | support@outboundsync.com |
| **Registry name** | `com.outboundsync/mcp` |
| **Version** | Match [`package.json`](../package.json) / [`server.json`](../server.json) |

### Tools (for forms that ask)

See [README.md](../README.md) for the full tool list (37 tools covering live API v1). Not all tools are zero-argument. Writes require a `write`-scoped key.

---

## HTTP discovery (shipped)

Unauthenticated on `mcp.outboundsync.com` and `outboundsync.com`:

| Path | Purpose |
|---|---|
| `/mcp/server-card` | MCP Server Card ([SEP-2127](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2127), `application/mcp-server-card+json`). MCP host only; this is the recommended location. |
| `/.well-known/mcp/server-card.json` | Same card at the pre-SEP path, kept for scanners and older listings |
| `/.well-known/ai-catalog.json` | AI Catalog (v0.9) whose entry points at `https://mcp.outboundsync.com/mcp/server-card` |
| `/.well-known/oauth-protected-resource` | RFC 9728 PRM — Bearer API keys only (no AS yet) |
| `GET /health` | Liveness |

Apex also serves `/auth.md`, `/.well-known/api-catalog` (RFC 9727), and the agent discovery manifest. Re-scan with [isitagentready.com](https://isitagentready.com/). Card aligned with the merged SEP-2127 in [OS-1376](https://linear.app/outboundsync/issue/OS-1376).

---

## D1 — Official MCP Registry

> **Live and automated (2026-12-02).** `com.outboundsync/mcp` is published. After each successful `Deploy`, [`registry-publish.yml`](../.github/workflows/registry-publish.yml) publishes the newest release tag's `server.json` (if the registry doesn't already list that version). It uses the `MCP_REGISTRY_PRIVATE_KEY` secret, which matches the apex TXT record `v=MCPv1; k=ed25519; …`. The registry rejects a `description` longer than 100 characters; `src/discovery.test.ts` checks that. The manual steps below are only for first-time setup or key rotation.

Prerequisite: production URL live.

1. Confirm schema date still matches [`server.json`](../server.json) `$schema` (or update to the live dated URL under https://static.modelcontextprotocol.io/schemas/).
2. Install publisher: `brew install mcp-publisher` (or binary from https://github.com/modelcontextprotocol/registry/releases).
3. DNS auth (one-time for `com.outboundsync/*`):

```bash
mcp-publisher login dns --domain outboundsync.com
# Follow prompts: add the TXT record on outboundsync.com, then continue
```

4. Publish from repo root:

```bash
mcp-publisher publish
```

5. Verify:

```bash
curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=com.outboundsync/mcp"
```

Artifacts: [`server.json`](../server.json) (already in repo). No npm package required — this server is remote-only.

---

## D2 — Aggregator directories

Use the shared copy table above. Submit only after D1 (or at least after the production URL is live).

### PulseMCP

- Form: https://www.pulsemcp.com/submit
- Paste name, description, MCP URL, homepage, docs.

### Glama

- Add/claim connector: https://glama.ai/mcp/servers → Add MCP Server / Connector
- Ownership claim uses [`glama.json`](../glama.json) (`maintainers` must include your GitHub username). Update that array if `harriskenny` is wrong, then re-run claim.
- Prefer claiming an auto-crawled listing over creating a duplicate.

### mcpservers.org (or mcp.so)

- Submit via site form (nav “Submit”).
- Fields: name, description, connection URL `https://mcp.outboundsync.com/mcp`, category, logo if requested.

### Smithery

- https://smithery.ai/new — paste remote HTTPS URL.
- Declare auth: bearer / API key (`Authorization: Bearer osapi_...`).
- If tool auto-scan fails without a key, point at `https://mcp.outboundsync.com/mcp/server-card` (the same card is at `/.well-known/mcp/server-card.json` on the MCP host and the apex).

### GitHub topics (when repo is public)

`mcp-server`, `mcp`, `model-context-protocol`

---

## D3 — Cursor plugin listing

Artifacts already in repo:

- [`.cursor-plugin/plugin.json`](../.cursor-plugin/plugin.json)
- [`mcp.json`](../mcp.json) — uses plugin variable `${OUTBOUNDSYNC_API_KEY}` (set in Cursor dashboard under Plugins → Configure)

Submit once production URL is stable (not staging):

1. https://cursor.directory/plugins/new — paste public GitHub repo URL
2. and/or https://cursor.com/marketplace/publish

Checklist: valid `plugin.json` `name`, description, `variables` schema matches `${OUTBOUNDSYNC_API_KEY}` in `mcp.json`.

---

## Explicitly deferred (needs OAuth)

The full submission packets for these (readiness checklist, copy, test cases, demo script, data handling, and per-tool annotation justifications) are in [directory-submissions.md](directory-submissions.md).

| Shelf | Linear | Why deferred |
|---|---|---|
| MCP OAuth + AS metadata | [OS-1370](https://linear.app/outboundsync/issue/OS-1370) | Real authorize/token before RFC 8414 / OIDC discovery |
| Claude Connectors Directory / platform.claude.com | [OS-1371](https://linear.app/outboundsync/issue/OS-1371) | Authenticated connectors require OAuth 2.0 |
| OpenAI Plugins (platform.openai.com/plugins) | [OS-1372](https://linear.app/outboundsync/issue/OS-1372) | OAuth 2.1 + domain verification + review demo account |

Revisit parent [OS-1369](https://linear.app/outboundsync/issue/OS-1369). Tool annotations (`title`, `readOnlyHint`) are already in place.

## Distribution order (post OS-754)

1. **This listing kit** — registry + aggregators once docs URL is live (`/docs/mcp/`).
2. **Harness plugins** (same hosted URL): [OS-1251](https://linear.app/outboundsync/issue/OS-1251) Cursor → [OS-1249](https://linear.app/outboundsync/issue/OS-1249) Claude Code, [OS-1250](https://linear.app/outboundsync/issue/OS-1250) Codex, [OS-1252](https://linear.app/outboundsync/issue/OS-1252) Grok Build.
3. **[OS-1253](https://linear.app/outboundsync/issue/OS-1253) CLI** after plugins.
4. Optional later: [OS-753](https://linear.app/outboundsync/issue/OS-753) skills-pack plugins (not required for MCP).

Databar / Freckle / ZoomInfo remain API consumers and partnership content — not GTM MCP clones (see [FUTURE-gtm-mcp-patterns.md](FUTURE-gtm-mcp-patterns.md); product revisit [OS-1377](https://linear.app/outboundsync/issue/OS-1377)).
