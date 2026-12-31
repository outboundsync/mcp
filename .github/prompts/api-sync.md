# Update the OutboundSync MCP tools after an API spec change

You run inside the `API sync` workflow. It has fetched the live OutboundSync OpenAPI spec (`https://app.outboundsync.com/api/v1/openapi.json`) and found that it differs from the snapshot this repo last synced to. Your job is to bring the MCP server's tools in line with the live spec. A later step writes the new snapshot, runs the repo checks, commits the result and opens a pull request that a human reviews and merges.

The workflow's message tells you whether this is a bootstrap run.

## What changed

- **Live spec:** `api-sync/openapi.live.json`, the canonical (`jq -S .`) copy of the live spec. This is the source of truth. (The workflow deletes it after you finish.)
- **Previous snapshot:** `api-sync/openapi.snapshot.json`. The diff from it to the live spec is `api-sync/openapi.diff`. Use it to see which operations, parameters, request bodies and responses were added, removed or changed.
- **Coverage report:** `api-sync/coverage.txt`, what `npm run check:api-coverage` says about today's tool table against the live spec (one tool per operation, names per the rule). Fix everything it lists.
- **Bootstrap run** (the message says "bootstrap", and there is no previous snapshot): audit the whole tool table against the whole live spec. Today's tools were written by hand, so expect drift in parameters, descriptions of fields and response shapes, and possibly in the set of tools.

An operation is every `paths.<path>.<method>` in the spec (ignore path-level `parameters`). Tool paths in `src/tools/index.ts` are relative to `/api/v1`, so the operation `GET /api/v1/syncs/{id}` is the tool with `method: "GET"` and `path: "/syncs/{id}"`.

## What to update

Only edit these files:

- `src/tools/index.ts` (the `allTools` table). Make it match the spec by METHOD + path, one tool per operation:
  - **Added operation:** add a tool. Name it `snake_case(operationId)` (camelCase to snake_case: `listWebhookDeliveries` becomes `list_webhook_deliveries`). Set `method` and `path` exactly as in the spec (minus `/api/v1`), keeping `{param}` names as the spec spells them. Write `title` and `description` in the style of the existing tools, from the spec's `summary`/`description`, and append the existing suffix constants where they apply (`WRITE` for operations that need the `write` scope, `ACCOUNT_WEBHOOKS`, `EVENTS_ACCESS`, `CONNECTION_SCOPED_OK`). Writes need explicit `annotations` the way existing writes have them (`destructiveHint`, and `DELIVERS_EXTERNALLY` when OutboundSync calls a customer URL). Add new tools at the end of the array: tool order is fixed for client prompt caches.
  - **Removed operation:** remove its tool, and any schema in `src/types/` only that tool used.
  - **Changed method or path:** update the tool in place; keep its name unless the operationId changed.
  - **Renamed operationId:** rename the tool to the new `snake_case(operationId)`.
  - **Grandfathered names, keep exactly:** `getRequestMetrics` is `get_requests_metrics`, `getSyncMetrics` is `get_syncs_metrics`, `listDestinationReplyRelays` is `list_reply_relays` (see `TOOL_NAME_ALIASES` in `scripts/check-api-coverage.mjs`). Every other tool follows the rule.
  - **Discovery operations never get tools:** `GET /health/live`, `GET /health/ready`, `GET /api/v1/openapi.json`, `GET /api/v1/openapi.yaml`.
- `src/types/**` (mainly `src/types/schemas.ts`, plus `permissive.ts` / `api.ts` if a change needs it). Keep each tool's `inputSchema` aligned with the operation's path and query parameters and request body (names, types, required vs optional, enums, min/max, formats, defaults described in `.describe()`), and its `outputSchema` aligned with the 2xx response schema. Follow the patterns already there: reuse shared pieces (cursor pages, ISO-8601 range inputs, id inputs), keep output schemas permissive as `src/types/permissive.ts` explains, and keep local validation that mirrors an upstream rule (for example the 31-day range limit).
- `src/tool-inputs.test.ts`, `src/permissive.test.ts`, `src/server-handler.test.ts`: only the assertions that a tool change makes wrong (tool count, tool order, names, annotations, input rules), and new assertions for new tools in the same style. Never weaken or delete tests about auth, Host/Origin guards, errors or retries.
- `README.md`: only the `## Tools` section (the tool table and the sentences about which routes are wrapped and which writes need the `write` scope). Add, remove or reword rows to match the tool table.

Do not edit:

- `api-sync/` (the workflow writes the snapshot), `scripts/`, `.github/`, `.cursor/`, `package.json`, `package-lock.json`, `server.json`, `.cursor-plugin/`, `CHANGELOG.md`, `Dockerfile`, `fly.toml`, or any other file under `src/` (including `src/create-mcp-server.ts` and its server `INSTRUCTIONS`). Version fields are bumped by the release workflow after merge, never in this PR.
- `AGENTS.md`. If its tool guidance, the server `INSTRUCTIONS` in `src/create-mcp-server.ts`, or another file now looks out of date (for example it names a removed tool, or says an endpoint is "not live" that now exists), don't change it. Mention it in your final message instead.

## Rules

- Read `AGENTS.md` and `README.md` first and follow them (tool conventions, annotations, error and pagination notes, "do not bump versions in feature PRs").
- Describe only what the spec says. Never invent endpoints, tools, parameters, fields or limits. If the spec is ambiguous or looks wrong (for example an operation without an `operationId`, or a response with no schema), make the conservative change and flag it in your summary.
- If the spec change doesn't affect any tool (for example only `info`, examples or prose changed), change nothing.
- Don't commit, push, create branches or open pull requests.
- You have no shell: you can only read files and edit the ones listed above. The workflow runs the coverage check, typecheck and tests after you finish and puts the results in the pull request, so before you end, re-read your edits against the spec, the types they use and the assertions in the tests you may edit.
- End your last message with a line that starts `Summary:`, followed by a short plain-text summary: which tools you added, removed or changed and why, which schemas changed, and anything a human should check (including out-of-date files you were not allowed to edit). The workflow puts it in the pull request.
