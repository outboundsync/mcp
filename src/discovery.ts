/** Unauthenticated HTTP discovery documents for mcp.outboundsync.com */

import { SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/server";

export const MCP_ENDPOINT = "https://mcp.outboundsync.com/mcp";
export const MCP_HEALTH = "https://mcp.outboundsync.com/health";
export const MCP_DOCS = "https://outboundsync.com/docs/mcp/";

/**
 * MCP Server Card (SEP-2127, merged 2026-10-06). Wire format:
 * https://github.com/modelcontextprotocol/ext-server-card/blob/main/schema.ts
 *
 * The recommended location is `<streamable-http-url>/server-card`, and a domain
 * advertises it from `/.well-known/ai-catalog.json`. The legacy
 * `/.well-known/mcp/server-card.json` path serves the same card (the spec allows
 * any unreserved URI), so existing scanners and listings keep working.
 */
export const SERVER_CARD_PATH = "/mcp/server-card";
export const MCP_SERVER_CARD_URL = `${MCP_ENDPOINT}/server-card`;
export const SERVER_CARD_SCHEMA =
  "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json";
export const SERVER_CARD_MEDIA_TYPE = "application/mcp-server-card+json";
export const AI_CATALOG_MEDIA_TYPE = "application/ai-catalog+json";

/** Same name as the MCP Registry entry in server.json. */
export const SERVER_NAME = "com.outboundsync/mcp";

// createMcpHandler serves the modern era (2026-07-28) alongside the SDK's legacy
// versions. The SDK does not export its modern-version list, so name it here.
const MODERN_PROTOCOL_VERSION = "2026-07-28";

type ServerCardInput = {
  description?: string;
  isRequired?: boolean;
  isSecret?: boolean;
  value?: string;
};

export type McpServerCard = {
  $schema: typeof SERVER_CARD_SCHEMA;
  name: string;
  version: string;
  description: string;
  title?: string;
  websiteUrl?: string;
  remotes?: Array<{
    type: "streamable-http" | "sse";
    url: string;
    headers?: Array<ServerCardInput & { name: string; variables?: Record<string, ServerCardInput> }>;
    supportedProtocolVersions?: string[];
  }>;
};

export type AiCatalog = {
  specVersion: string;
  host: { displayName: string; identifier: string; documentationUrl: string };
  entries: Array<{ identifier: string; type: typeof SERVER_CARD_MEDIA_TYPE; url: string }>;
};

export type OAuthProtectedResourceMetadata = {
  resource: string;
  bearer_methods_supported: ["header"];
  scopes_supported: ["read", "write"];
  resource_documentation: string;
};

export function supportedProtocolVersions(): string[] {
  return [
    MODERN_PROTOCOL_VERSION,
    ...SUPPORTED_PROTOCOL_VERSIONS.filter((v) => v !== MODERN_PROTOCOL_VERSION),
  ];
}

export function buildMcpServerCard(version: string): McpServerCard {
  return {
    $schema: SERVER_CARD_SCHEMA,
    name: SERVER_NAME,
    version,
    description:
      "OutboundSync API v1 tools: pipeline status, prior outreach, sync observability, and write actions.",
    title: "OutboundSync",
    websiteUrl: MCP_DOCS,
    remotes: [
      {
        type: "streamable-http",
        url: MCP_ENDPOINT,
        headers: [
          {
            name: "Authorization",
            description: "OutboundSync API key sent as a Bearer token. Not needed when the client signs in with OAuth.",
            isRequired: false,
            isSecret: true,
            value: "Bearer {api_key}",
            variables: {
              api_key: {
                description: "osapi_... key from Platform access → API keys in the OutboundSync dashboard.",
                isRequired: true,
                isSecret: true,
              },
            },
          },
        ],
        supportedProtocolVersions: supportedProtocolVersions(),
      },
    ],
  };
}

/** AI Catalog (spec v0.9) whose one entry points at the canonical Server Card. */
export function buildAiCatalog(): AiCatalog {
  return {
    specVersion: "0.9",
    host: {
      displayName: "OutboundSync",
      identifier: "outboundsync.com",
      documentationUrl: MCP_DOCS,
    },
    entries: [
      {
        identifier: "urn:air:outboundsync.com:outboundsync:mcp",
        type: SERVER_CARD_MEDIA_TYPE,
        url: MCP_SERVER_CARD_URL,
      },
    ],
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
