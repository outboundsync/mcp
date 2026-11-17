# api-sync

Keeps this MCP server's tools in step with the OutboundSync REST API.

- `openapi.snapshot.json` is the live spec (`https://app.outboundsync.com/api/v1/openapi.json`) canonicalised with `jq -S .`. It is written only by the `API sync` workflow ([`.github/workflows/api-sync.yml`](../.github/workflows/api-sync.yml)); don't edit it by hand. It does not exist until the first sync PR is merged.
- Every 6 hours the workflow fetches the spec and compares it to the snapshot. When it differs, a Cursor CLI agent updates the tool table and schemas ([`.github/prompts/api-sync.md`](../.github/prompts/api-sync.md)), and the workflow opens or updates the PR on branch `chore/api-sync` with the new snapshot (skipped while an open sync PR already carries the live spec, unless run with `force`). The agent and checks run in a read-only job; only a patch of the allowed paths reaches the job that opens the PR. A human reviews and merges it.
- `npm run check:api-coverage` ([`scripts/check-api-coverage.mjs`](../scripts/check-api-coverage.mjs)) fails CI when `src/tools/index.ts` doesn't match the snapshot: a missing or extra tool, two tools for one operation, or a name that breaks the `snake_case(operationId)` rule. It skips with a notice while there is no snapshot.
- Discovery operations (`/health/*`, `/api/v1/openapi.{json,yaml}`) are never tools.
