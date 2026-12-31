import { McpServer, type ToolAnnotations } from "@modelcontextprotocol/server";
import { resolveApiKey } from "./auth.js";
import type { HttpMethod } from "./build-request.js";
import { isEmptyRecord, substitutePath } from "./build-request.js";
import { OutboundSyncApiError } from "./errors.js";
import { errorResult, successResult } from "./format-tool-result.js";
import { apiRequest } from "./outboundsync-client.js";
import {
  CLIENT_IP_HEADER,
  forgetExchangedToken,
  READ_ONLY_CONNECTION_MESSAGE,
  toolAuthChallengeMeta,
  toolSecuritySchemes,
  type OAuthSettings,
} from "./oauth.js";
import { permissiveOutput } from "./types/permissive.js";
import { allTools } from "./tools/index.js";
import { VERSION } from "./version.js";

const INSTRUCTIONS = `OutboundSync syncs outbound sequencer events (Smartlead, Instantly, etc.) to your CRM.

Always call get_me first (auth, key scope, connections). Then:
- Readiness / paste URLs: get_account_status, list_connections, list_sources
- Setup progress (did the test go through, is the sequencer sending yet?): get_setup_status — account-status ready does not mean the sequencer webhook is wired
- Prior outreach on a lead: get_contact_outreach (email and/or LinkedIn/X URL)
- Volume and debugging: get_account_metrics, list_requests, list_syncs, list_deliveries, list_destinations, list_blocklists, list_reply_relays
- Platform webhooks (account-scoped key + platform webhooks enabled): list_webhooks, list_webhook_deliveries, list_events
- Writes (retry sync, bulk retry a source's syncs, replay delivery, pause/resync blocklist, webhook CRUD) require the write scope: an API key that has it, or a sign-in that allows changes. Confirm with the user before mutating. retry_source_syncs is allowed once per source per 24 hours — retry_sync one error and confirm it succeeds first.
- Sync status held means the source had CRM sync turned off when the event arrived. It is not a failure, and status=error leaves it out. HubSpot and Salesforce held syncs can be retried once sync is back on.

Date ranges (from/to) must be full ISO-8601 timestamps such as 2026-08-01T00:00:00Z, max 31 days apart — resolve phrases like "last week" into concrete timestamps yourself. The *_metrics tools return aggregate counts only and take no cursor/limit/status. List tools page with hasMore/nextCursor — keep paging until hasMore is false; a short page does not mean the end.

An error, timeout, or 403 means the answer is unknown — never report it as "none found" or zero.

Do not invent write operations that have no tool (creating sources, destination bindings, or connections). Those API endpoints are not live yet.

Example prompts:
- "Is my OutboundSync pipeline ready to sync?"
- "What webhook URL should I paste into Smartlead?"
- "Has anyone emailed jane@acme.com before?"
- "Show CRM sync failures in the last 7 days and retry the latest one if I confirm."`;

/** Static tool catalog — clients may cache tools/list across reconnects. */
const TOOLS_LIST_TTL_MS = 5 * 60 * 1000;

const AUTH_REQUIRED = new OutboundSyncApiError(
  "auth_required",
  "No OutboundSync API key provided.",
  undefined,
  undefined,
  'Send an "Authorization: Bearer osapi_..." header with the MCP request.',
);

// destructiveHint defaults to true in the MCP spec whenever readOnlyHint is
// false, so every write must state it explicitly or clients treat a retry or a
// test ping like a delete. Tools override these defaults in tools/index.ts.
function defaultAnnotations(method: HttpMethod): ToolAnnotations {
  switch (method) {
    case "GET":
      return { readOnlyHint: true, idempotentHint: true, openWorldHint: false };
    case "POST":
      return { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
    case "PATCH":
      return { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
    case "DELETE":
      return { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
    default: {
      const _exhaustive: never = method;
      return _exhaustive;
    }
  }
}

function queryOrBody(
  method: HttpMethod,
  rest: Record<string, unknown>,
): { query?: Record<string, unknown>; body?: Record<string, unknown> } {
  switch (method) {
    case "GET":
    case "DELETE":
      return isEmptyRecord(rest) ? {} : { query: rest };
    case "POST":
    case "PATCH":
      return isEmptyRecord(rest) ? {} : { body: rest };
    default: {
      const _exhaustive: never = method;
      return _exhaustive;
    }
  }
}

export interface CreateMcpServerOptions {
  /** Set when the request authenticated with OAuth (OS-2312): ChatGPT tool auth metadata. */
  oauth?: OAuthSettings | null;
}

// Called once per HTTP request — never share an instance across requests.
export function createMcpServer(options: CreateMcpServerOptions = {}): McpServer {
  const oauth = options.oauth ?? null;
  const server = new McpServer(
    { name: "outboundsync", version: VERSION },
    {
      instructions: INSTRUCTIONS,
      cacheHints: {
        "tools/list": { ttlMs: TOOLS_LIST_TTL_MS, cacheScope: "private" },
        "server/discover": { ttlMs: TOOLS_LIST_TTL_MS, cacheScope: "private" },
      },
    },
  );

  for (const tool of allTools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        // Loosened at registration so upstream drift degrades to pass-through
        // instead of the SDK discarding the payload. See types/permissive.ts.
        outputSchema: permissiveOutput(tool.outputSchema),
        annotations: { ...defaultAnnotations(tool.method), ...tool.annotations },
        // ChatGPT shows tool-level sign-in only for tools that declare their OAuth scopes.
        ...(oauth ? { _meta: { securitySchemes: toolSecuritySchemes(tool.method !== "GET") } } : {}),
      },
      async (args, ctx) => {
        const apiKey = resolveApiKey(ctx);
        if (!apiKey) return errorResult(AUTH_REQUIRED);
        try {
          const { path, rest } = substitutePath(tool.path, args as Record<string, unknown>);
          return successResult(
            await apiRequest({
              method: tool.method,
              path,
              apiKey,
              clientIp: ctx.http?.req?.headers.get(CLIENT_IP_HEADER) ?? undefined,
              ...queryOrBody(tool.method, rest),
            }),
          );
        } catch (err) {
          const result = errorResult(err);
          const status = err instanceof OutboundSyncApiError ? err.status : undefined;
          if (oauth && status === 401) {
            forgetExchangedToken(apiKey);
          }
          // ChatGPT re-offers sign-in when a failed tool result carries the challenge, so only send it
          // when signing in again can help: a dead sign-in (401) or a missing scope.
          return oauth && err instanceof OutboundSyncApiError && (status === 401 || (status === 403 && err.message === READ_ONLY_CONNECTION_MESSAGE))
            ? { ...result, _meta: toolAuthChallengeMeta(oauth, status) }
            : result;
        }
      },
    );
  }

  if (oauth) {
    advertiseTopLevelSecuritySchemes(server);
  }
  return server;
}

type RequestHandler = (request: unknown, extra: unknown) => Promise<unknown>;

/**
 * OpenAI reads `securitySchemes` on the tool descriptor itself, with `_meta.securitySchemes`
 * as the mirror (https://developers.openai.com/plugins/reference). The SDK passes only
 * `_meta` through, so copy it up in the tools/list result. Throws if the SDK stops exposing
 * the handler, so an SDK upgrade fails the tests instead of silently breaking ChatGPT.
 */
function advertiseTopLevelSecuritySchemes(server: McpServer): void {
  const handlers = (server.server as unknown as { _requestHandlers?: Map<string, RequestHandler> })._requestHandlers;
  const listTools = handlers?.get("tools/list");
  if (!handlers || !listTools) {
    throw new Error("MCP SDK tools/list handler not found");
  }
  handlers.set("tools/list", async (request, extra) => {
    const result = (await listTools(request, extra)) as {
      tools: Array<Record<string, unknown> & { _meta?: Record<string, unknown> }>;
    };
    return {
      ...result,
      tools: result.tools.map((tool) =>
        tool._meta?.securitySchemes ? { ...tool, securitySchemes: tool._meta.securitySchemes } : tool,
      ),
    };
  });
}
