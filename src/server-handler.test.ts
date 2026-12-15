import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
  SERVER_INFO_META_KEY,
  createMcpHandler,
} from "@modelcontextprotocol/server";
import { createMcpServer } from "./create-mcp-server.js";
import { allTools } from "./tools/index.js";

const MODERN = "2026-07-28";
const TOOLS_LIST_TTL_MS = 5 * 60 * 1000;

const clientEnvelope = {
  [PROTOCOL_VERSION_META_KEY]: MODERN,
  [CLIENT_INFO_META_KEY]: { name: "outboundsync-mcp-test", version: "0.0.0" },
  [CLIENT_CAPABILITIES_META_KEY]: {},
};

function modernHeaders(method: string, name?: string): Headers {
  const headers = new Headers({
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: "Bearer osapi_test",
    "mcp-protocol-version": MODERN,
    "mcp-method": method,
  });
  if (name !== undefined) headers.set("mcp-name", name);
  return headers;
}

async function parseMcpHttpResponse(res: Response): Promise<{
  status: number;
  contentType: string | null;
  body: unknown;
}> {
  const contentType = res.headers.get("content-type");
  const text = await res.text();
  let body: unknown = text;
  if (contentType?.includes("application/json")) {
    body = JSON.parse(text) as unknown;
  } else if (contentType?.includes("text/event-stream")) {
    const dataLine = text
      .split("\n")
      .map((l) => l.trimEnd())
      .find((l) => l.startsWith("data:"));
    assert.ok(dataLine, `expected SSE data line, got: ${text.slice(0, 200)}`);
    body = JSON.parse(dataLine.slice("data:".length).trim()) as unknown;
  }
  return { status: res.status, contentType, body };
}

type JsonRpcBody = {
  result?: Record<string, unknown>;
  error?: { code?: number };
};

function asRpc(body: unknown): JsonRpcBody {
  assert.ok(body && typeof body === "object");
  return body as JsonRpcBody;
}

describe("createMcpHandler dual-era smoke", () => {
  const handler = createMcpHandler(() => createMcpServer());

  afterEach(() => {
    delete process.env.OUTBOUNDSYNC_API_KEY;
    delete process.env.NODE_ENV;
  });

  async function postModern(
    method: string,
    id: number,
    options: {
      name?: string;
      params?: Record<string, unknown>;
      headers?: Headers;
      bodyMethod?: string;
    } = {},
  ): Promise<{ status: number; rpc: JsonRpcBody }> {
    const { name, params = {}, headers = modernHeaders(method, name), bodyMethod = method } = options;
    const res = await handler.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: bodyMethod,
          params: { ...params, _meta: clientEnvelope },
        }),
      }),
    );
    const { status, body } = await parseMcpHttpResponse(res);
    return { status, rpc: asRpc(body) };
  }

  it("serves server/discover on 2026-07-28 with tools capability", async () => {
    const { status, rpc } = await postModern("server/discover", 1);
    assert.equal(status, 200);
    assert.equal(rpc.error, undefined);
    const capabilities = rpc.result?.capabilities as { tools?: unknown } | undefined;
    assert.ok(capabilities?.tools !== undefined);
    assert.equal(rpc.result?.cacheScope, "private");
    assert.equal(rpc.result?.ttlMs, TOOLS_LIST_TTL_MS);
  });

  it("lists tools in deterministic order with cache hints", async () => {
    const { status, rpc } = await postModern("tools/list", 2);
    assert.equal(status, 200);
    assert.equal(rpc.error, undefined);
    const tools = rpc.result?.tools as Array<{ name: string }> | undefined;
    assert.deepEqual(
      tools?.map((t) => t.name),
      allTools.map((tool) => tool.name),
    );
    const names = allTools.map((tool) => tool.name);
    assert.equal(new Set(names).size, names.length, "tool names must be unique");
    assert.equal(allTools.length, 49);
    // New tools are appended so the existing prefix stays cache-stable.
    assert.deepEqual(names.slice(35, 37), ["get_setup_status", "retry_source_syncs"]);
    assert.deepEqual(names.slice(-12), [
      "get_workspace",
      "update_workspace",
      "list_workspace_domains",
      "create_workspace_domain",
      "remove_workspace_domain",
      "update_workspace_domain",
      "list_workspace_invitations",
      "create_workspace_invitation",
      "revoke_workspace_invitation",
      "list_workspace_members",
      "remove_workspace_member",
      "update_workspace_member",
    ]);
    assert.equal(rpc.result?.cacheScope, "private");
    assert.equal(rpc.result?.ttlMs, TOOLS_LIST_TTL_MS);
  });

  it("advertises accurate safety annotations", async () => {
    const { rpc } = await postModern("tools/list", 6);
    const tools = rpc.result?.tools as Array<{ name: string; annotations?: Record<string, unknown> }>;
    const annotations = (name: string) => tools.find((t) => t.name === name)?.annotations;

    assert.deepEqual(annotations("get_me"), { readOnlyHint: true, idempotentHint: true, openWorldHint: false });
    // destructiveHint defaults to true in the spec, so writes must opt out explicitly.
    assert.deepEqual(annotations("retry_sync"), {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    // These writes make OutboundSync send something outside the account: a POST to a
    // customer-controlled URL, or an invitation email to an outside address.
    for (const name of ["test_webhook", "replay_webhook_delivery", "replay_destination_delivery", "create_workspace_invitation"]) {
      assert.equal(annotations(name)?.openWorldHint, true, name);
    }
    assert.equal(annotations("update_webhook")?.destructiveHint, true);
    assert.equal(annotations("delete_webhook")?.destructiveHint, true);
    assert.equal(annotations("rotate_webhook_secret")?.destructiveHint, true);
    assert.equal(annotations("update_workspace")?.destructiveHint, false);
    assert.equal(annotations("update_workspace_domain")?.destructiveHint, false);
    assert.equal(annotations("update_workspace_member")?.destructiveHint, true);
    assert.equal(annotations("remove_workspace_member")?.destructiveHint, true);
    assert.equal(annotations("revoke_workspace_invitation")?.destructiveHint, true);
    assert.equal(annotations("remove_workspace_domain")?.destructiveHint, true);
    assert.equal(annotations("get_workspace")?.readOnlyHint, true);
    assert.equal(annotations("pause_blocklist")?.idempotentHint, true);
    assert.deepEqual(annotations("retry_source_syncs"), annotations("retry_sync"));
    assert.equal(annotations("get_setup_status")?.readOnlyHint, true);

    for (const tool of tools) {
      const a = tool.annotations;
      assert.ok(a && typeof a.readOnlyHint === "boolean", `${tool.name}: readOnlyHint must be set`);
      assert.equal(typeof a.openWorldHint, "boolean", `${tool.name}: openWorldHint must be set`);
      if (a.readOnlyHint === false) {
        assert.equal(typeof a.destructiveHint, "boolean", `${tool.name}: writes must set destructiveHint`);
      }
    }
  });

  it("rejects header mismatch with HTTP 400 / -32020", async () => {
    const { status, rpc } = await postModern("tools/list", 3, {
      bodyMethod: "server/discover",
    });
    assert.equal(status, 400);
    assert.equal(rpc.error?.code, -32020);
  });

  it("returns 405 for GET and DELETE on the MCP endpoint", async () => {
    const getRes = await handler.fetch(new Request("http://localhost/mcp", { method: "GET" }));
    assert.equal(getRes.status, 405);

    const deleteRes = await handler.fetch(new Request("http://localhost/mcp", { method: "DELETE" }));
    assert.equal(deleteRes.status, 405);
  });

  it("serves legacy initialize without modern envelope", async () => {
    const res = await handler.fetch(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: "Bearer osapi_test",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 10,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "legacy-test", version: "0.0.0" },
          },
        }),
      }),
    );

    const { status, body } = await parseMcpHttpResponse(res);
    assert.equal(status, 200);
    const rpc = asRpc(body);
    assert.equal(rpc.error, undefined);
    assert.ok(String(rpc.result?.protocolVersion ?? "").startsWith("2025"));
    const serverInfo = rpc.result?.serverInfo as { name?: string } | undefined;
    assert.equal(serverInfo?.name, "outboundsync");
    const capabilities = rpc.result?.capabilities as { tools?: unknown } | undefined;
    assert.ok(capabilities?.tools !== undefined);
  });

  it("returns auth_required when tools/call has no API key", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.OUTBOUNDSYNC_API_KEY;

    const headers = new Headers({
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": MODERN,
      "mcp-method": "tools/call",
      "mcp-name": "get_me",
    });

    const { status, rpc } = await postModern("tools/call", 4, {
      name: "get_me",
      headers,
      params: { name: "get_me", arguments: {} },
    });

    assert.equal(status, 200);
    assert.equal(rpc.error, undefined);
    assert.equal(rpc.result?.isError, true);
    const content = rpc.result?.content as Array<{ text?: string }> | undefined;
    const payload = JSON.parse(content?.[0]?.text ?? "{}") as {
      error?: { code?: string };
    };
    assert.equal(payload.error?.code, "auth_required");
  });

  it("stamps serverInfo on modern responses", async () => {
    const { rpc } = await postModern("tools/list", 5);
    const meta = rpc.result?._meta as Record<string, unknown> | undefined;
    const serverInfo = meta?.[SERVER_INFO_META_KEY] as { name?: string } | undefined;
    assert.equal(serverInfo?.name, "outboundsync");
  });
});
