# OutboundSync for Cursor

OutboundSync syncs sales engagement platforms (Instantly, Smartlead, EmailBison, HeyReach, and more) to HubSpot and Salesforce. This plugin connects Cursor (and Grok Bot **Connect apps**, which uses the same catalog) to the hosted OutboundSync MCP server at `https://mcp.outboundsync.com/mcp`.

## Connect

1. In the OutboundSync dashboard, create an API key under **Platform access → API keys** (`osapi_...`). Give it the `write` scope only if you want the agent to retry syncs, replay deliveries, or change webhooks and blocklists.
2. Install **OutboundSync** from the Cursor Marketplace.
3. Under **Plugins → OutboundSync → Configure**, set `OUTBOUNDSYNC_API_KEY` to that key.
4. Ask something like "is my OutboundSync account ready to sync?" or "show failed syncs from the last 24 hours".

The key is sent as `Authorization: Bearer <key>` to `mcp.outboundsync.com` only. This plugin connects with an API key. To sign in instead from Cursor on the web, see [MCP setup](https://outboundsync.com/docs/mcp/setup/#cursor-on-the-web).

## What it can do

- Check the key, its scope, and which CRM connections it can see; check account readiness before a big run.
- Get sequencer paste URLs, look up prior outreach on a contact, and read requests, syncs, and webhook deliveries.
- With `write` access: retry failed syncs, replay deliveries, pause or resync blocklists, manage platform webhooks, and manage your workspace (members, invitations, allowed domains). Every write tool is marked destructive or not, and the agent should confirm before calling one.

The full tool list is in the [README](../README.md). Docs: <https://outboundsync.com/docs/mcp/>.

## Files

| File | Purpose |
| --- | --- |
| `.cursor-plugin/plugin.json` | Cursor plugin manifest (`name: outboundsync`, logo `assets/icon.svg`, `OUTBOUNDSYNC_API_KEY` variable). The release workflow bumps `version`. |
| `mcp.json` | Remote server URL plus the `Authorization` header built from the plugin variable. |

Support: <support@outboundsync.com> · Privacy: <https://outboundsync.com/privacy-policy/> · Terms: <https://outboundsync.com/terms-of-service/>
