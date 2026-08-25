# DEFERRED: GTM MCP patterns (Databar + ZoomInfo)

> **Status:** research pin. Do not implement from this file.
> **Trigger:** expanding past live v1 wrappers — workflow composition, spend caps, OAuth, Agent Skills. Wait for create/provision API endpoints (e.g. `POST /sources`).
> **Pinned:** 2026-08-19 from Databar (founder post + docs) and ZoomInfo MCP (gtm.ai + live tool schemas).

This server already wraps every live API v1 resource route (reads plus existing writes: retry, replay, blocklist pause/resync, webhook management). Databar and ZoomInfo both went past “ask, fetch, answer” into **provisioning and workflow orchestration**. They disagree on *how*. Steal with intent; do not copy both. Do not treat this memo as a reason to skip wrapping new API endpoints when they ship.

---

## Databar — workflow, not query

**Bet:** an MCP that only reads GTM data is not enough. The agent should build and run the entire workflow.

**Sources:** [founder post (LinkedIn, 2026)](https://github.com/databar-ai/databar-mcp-server) (repo + product claim), [MCP server](https://docs.databar.ai/mcp-server), [tools](https://docs.databar.ai/mcp-tools.md), [configuration](https://docs.databar.ai/mcp-configuration.md), [Agent Skills](https://docs.databar.ai/mcp-skills.md), [GitHub](https://github.com/databar-ai/databar-mcp-server).

### What they shipped

- **Execute the job.** One instruction can create a table, add columns, attach enrichments, run waterfalls, and push results to a CRM. Example they advertise: “Find 200 Series A fintechs in Germany, get verified emails, push them to HubSpot.”
- **Two run modes.** Durable workspace artifacts (tables, Flows canvas, team-built flows as tools) vs headless one-shot (run an enrichment/waterfall and return results with no table).
- **MCP as the product surface.** Discover → inspect (params, **pricing**, remote choice lists) → run. Plus exporters (CRM/destinations) and custom HTTP APIs. Hosted `https://mcp.databar.ai/mcp` leads; npm/GitHub lag.
- **Spend safety** (the part they are proudest of): `get_user_balance`; safe mode checks balance *before* spending; `DATABAR_MAX_COST_PER_REQUEST`; min-balance block; 24h result cache so repeats do not re-bill; skills that **confirm cost before bulk**.
- **OAuth + revoke** for Claude Connectors; API key as fallback. Maps to our README: claude.ai remote connectors are blocked until OAuth.
- **Agent Skills** (`SKILL.md`, [agentskills.io](https://agentskills.io/)): teach *composition* (search → details → confirm cost → run), not just tool names. Three-phase load (discovery ~100 tokens, activation under 5k, then execute) so they stay cheap until relevant. We already have a lighter version in [`AGENTS.md`](../AGENTS.md) for the current four tools.
- **Async hidden in the server.** Poll `task_id` internally; the agent gets results.

Published MCP tools list is ~40 (enrichments, waterfalls, tables, rows, exporters, folders, balance). LinkedIn claims 60+. REST already has `GET/POST /v1/flows` even if the published MCP tools page did not list flow tools when this was pinned.

### Skill composition (example)

`databar-enrichment`: extract intent → `search_enrichments` → `get_enrichment_details` (params + **pricing**) → `get_param_choices` if remote → **confirm cost** → `run_enrichment`.

`databar-bulk-enrichment`: estimate `item_count × price`, confirm, run (max 100), align results to inputs by position. Larger lists get steered to the table skill.

---

## ZoomInfo — two layers, not “more CRUD”

**Bet:** “does more” is not 60 workflow tools. It is (1) free explore + paid enrich the orchestrator chains, plus (2) **context agents** that synthesize third-party data with the user’s first-party CRM and conversations, grounded in org GTM context.

**Sources:** [tools](https://gtm.ai/docs/mcp/tools), [credits](https://gtm.ai/docs/mcp/credits), [GTM Context](https://gtm.ai/docs/mcp/tools/gtm-context), [FAQ](https://gtm.ai/docs/mcp/faq), live `user-zoominfo` tool schemas (2026-08-19).

```
get_gtm_context (free)
        │
        ▼
Search / Lookup / Discover (free) ──► Enrich (data credits)
        │
        └──► Context agents (AI credits)
                    ▲
                    │
         First-party CRM + conversations
```

### Layer 1 — Direct tools the orchestrator chains

Lookup (valid filter values) → Search companies/contacts → Enrich (capped, e.g. 25). Search, lookup, find-similar, recommended contacts are **free**. Enrich companies/contacts/signals consume **bulk data credits**. Batch size is the natural spend cap per call.

### Layer 2 — Context agents (the actual “more”)

`account_research`, `contact_research`, `conversation_intelligence` run a sub-agent that synthesizes large payloads into a targeted answer for a framed natural-language `query`. They blend ZoomInfo third-party data with **the user’s CRM and conversation history**. Tool copy is explicit: use these for orientation / call prep / objections; use Enrich for structured export fields; use Browse Engagements for timelines.

This is the difference vs a thin REST wrapper that dumps JSON.

### Layer 3 — Org grounding

- `get_gtm_context` (free, call first): who the user is, what they sell, ICPs, personas, competitors. Compressed ~1k tokens; `detailed=true` expands. Downstream search/research is supposed to scope to this.
- `update_gtm_context` (AI credits, admin): synthesize unstructured notes into that config; archive vs delete is spelled out in the tool description.
- Onboarding prompt they publish: ground → say it back → save → offer 3–4 actions → **preview cost** → then spend.

### Other ZoomInfo practices

- **Tool descriptions as routing docs.** USE THIS WHEN / DO NOT USE / DOES NOT HANDLE / CREDITS / “get the ZoomInfo id from Search first.” Extremely long, on purpose.
- **Spend bounding without a preflight quote.** Docs say there is no cost preview before a call. Bounding is batch caps + per-user admin limits + RUM (12-month no double-charge). Opposite of Databar’s explicit pre-check (though their onboarding prompt *does* tell the agent to state cost before running).
- **Per-user auth.** Shared logins lose CRM/relationship personalization. Entitlements match the web app.
- **Explicit non-goals** ([FAQ](https://gtm.ai/docs/mcp/faq)): MCP is interactive research, **not** CRM write-back, batch enrichment pipelines, or admin tasks — use the REST API / web app. Databar takes the opposite bet. Pick deliberately.
- `userIntent` audit field on many tools. New tools appear at the next session with no client upgrade.

---

## What to steal later (OutboundSync)

Not a backlog. A filter for when write/workflow APIs land.

| Pattern | Why it matters here |
|---|---|
| Skills / `AGENTS.md` composition | Already started. Expand when tools can *do* work, not only report status. |
| Discover → inspect → act | Valid platforms, connection ids, paste URLs — do not make the model guess. |
| When/when-not tool copy | ZoomInfo-style routing so agents do not call the wrong tool. |
| Grounding first (`get_me`) | Keep as session start; analog of `get_gtm_context`. |
| Context-agent vs dump JSON | “Is this launchable?” synthesis vs raw `/account/status` — only if the API can support it. |
| Mutating tools only with guardrails | Databar-style confirm + cost/impact before enable/create/export. |
| OAuth + revoke | Required for Claude Connectors (already deferred in README). |
| Do not ship 60 tools | Prefer primitives + skills; expose team-built workflows as tools if we ever have that API. |
| Pick a write-back stance | Databar: MCP pushes to CRM. ZoomInfo: MCP does not. OutboundSync’s product is sync — likely closer to Databar *once those endpoints exist*. Still read-only until then. |

Until those endpoints exist, this file is a reminder, not a spec.
