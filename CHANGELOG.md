# Changelog

<!-- calver-releases -->

## 2026.12.31.2 — 2026-12-31

### Fixes

- pin actions, limit fake OAuth tokens, protect the Cursor key (P-OS-24) (#28)


## 2026.12.31.1 — 2026-12-31

### Other

- chore(api): sync MCP tools with OutboundSync OpenAPI (c22ed06) (#25)


## 2026.12.17.1 — 2026-12-17

### Other

- docs: OAuth sign-in is live; make the API key optional in the listing (OS-2474) (#24)


## 2026.12.15.2 — 2026-12-15

### Features

- [OS-2312] MCP OAuth resource server behind OAUTH_ENABLED (#18)


## 2026.12.15.1 — 2026-12-15

### Other

- chore(api): sync MCP tools with OutboundSync OpenAPI (c540413) (#23)


## 2026.12.03.1 — 2026-12-03

### Features

- [OS-1251] add logo and plugin README for Marketplace review (#21)

### Other

- docs(directory): [OS-1371][OS-1372] submission packets + invitation openWorldHint (#22)
- ci(registry): [OS-1386] publish to the MCP Registry after each deploy (#20)


## 2026.12.02.3 — 2026-12-02

### Fixes

- [OS-1386] shorten server.json description to the 100-char Registry limit (#19)


## 2026.12.02.2 — 2026-12-02

### Features

- align Server Card with merged SEP-2127 [OS-1376] (#17)


## 2026.12.02.1 — 2026-12-02

### Other

- chore(api): sync MCP tools with OutboundSync OpenAPI (1e7762d) (#16)
- chore(api): sync MCP tools with OutboundSync OpenAPI (263b2cb) (#15)
- chore(api): sync MCP tools with OutboundSync OpenAPI (c500c3b) (#14)
- ci: API sync workflow, API coverage check, and Fly auto-deploy (#13)


## 2026.11.16.1 — 2026-11-16

### Features

- Wrap GET /setup and per-source bulk sync retry; catch up with API v1

### Fixes

- Bump MCP SDK and transitive deps to clear npm audit

### Other

- Merge pull request #12 from outboundsync/harris/api-v1-catchup-setup-bulk-retry


## 2026.10.01.2 — 2026-10-01

### Fixes

- Point key remediations at Platform access → API keys (OS-1378)
- calver gate diff from empty tree when no prior tag

### Other

- Merge pull request #11 from outboundsync/harris/os-1378-platform-access-remediations
- Merge pull request #10 from outboundsync/cursor/auto-calver-release-3375
- ci: automate CalVer bump and release on main after CI


## 2026.10.01.1 — 2026-10-01

### Features

- OutboundSync MCP server v0.3.0

### Other

- Align error remediation with the API's JSON 404 and 504 responses (#8)
- Merge pull request #7 from outboundsync/harris/contract-accuracy
- Align MCP tool contracts with API v1: limits, annotations, errors.
- Merge pull request #6 from outboundsync/harris/release-0.4.0
- Release 0.4.0.
- Merge pull request #5 from outboundsync/harris/mcp-tightening
- Pin update_webhook as destructive explicitly.
- Document the upstream source of the 31-day range limit.
- Tighten tool annotations, error payloads, and input validation.
- Merge pull request #4 from outboundsync/harris/readme-product-vs-website-mcp
- Clarify this repo is the product MCP, not the website's public site MCP.
- Merge pull request #3 from outboundsync/harris/mcp-docs-promotion
- Point MCP discovery docs at the new /docs/mcp/ section.
- Merge pull request #2 from outboundsync/harris/honest-agent-discovery
- Serve MCP Server Card and Bearer-only OAuth PRM on the MCP host.
- Merge pull request #1 from outboundsync/harris/os-754-listing-kit
- Point listing kit at the MCP setup docs and mark stand-up complete.
- Add Fly.io config for always-on iad deploy.


