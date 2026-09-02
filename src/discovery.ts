/** Unauthenticated HTTP discovery documents for mcp.outboundsync.com */

export const MCP_ENDPOINT = "https://mcp.outboundsync.com/mcp";
export const MCP_HEALTH = "https://mcp.outboundsync.com/health";
export const MCP_DOCS = "https://outboundsync.com/docs/integrations/ai-and-agents/mcp/";

export type McpServerCard = {
  serverInfo: { name: string; version: string };
  endpoint: string;
  transport: "streamable-http";
  capabilities: {
    tools: Record<string, never>;
    resources: Record<string, never>;
    prompts: Record<string, never>;
  };
};

export type OAuthProtectedResourceMetadata = {
  resource: string;
  bearer_methods_supported: ["header"];
  scopes_supported: ["read", "write"];
  resource_documentation: string;
};

export function buildMcpServerCard(version: string): McpServerCard {
  return {
    serverInfo: { name: "OutboundSync", version },
    endpoint: MCP_ENDPOINT,
    transport: "streamable-http",
    capabilities: {
      tools: {},
      resources: {},
      prompts: {},
    },
  };
}

export function buildOAuthProtectedResource(): OAuthProtectedResourceMetadata {
  return {
    resource: MCP_ENDPOINT,
    bearer_methods_supported: ["header"],
    scopes_supported: ["read", "write"],
    resource_documentation: MCP_DOCS,
  };
}
