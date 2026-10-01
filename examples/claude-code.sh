#!/usr/bin/env bash
# Add the OutboundSync MCP server to Claude Code.
#
# Use env interpolation — an inline key would land in your shell history.
# Get a key (osapi_...) from Platform access → API keys in the OutboundSync dashboard.

export OUTBOUNDSYNC_API_KEY=osapi_...  # or set in your shell profile / secret manager

claude mcp add --transport http outboundsync https://mcp.outboundsync.com/mcp \
  --header "Authorization: Bearer ${OUTBOUNDSYNC_API_KEY}"
