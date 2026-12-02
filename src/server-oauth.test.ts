// OS-2312: /mcp with OAuth on. Env is set before the server module loads (it reads it once).
process.env.OAUTH_ENABLED = "true";
process.env.OAUTH_MCP_CLIENT_SECRET = "mcp-secret";
process.env.OAUTH_ISSUER = "https://app.outboundsync.com";
process.env.OPENAI_APPS_CHALLENGE = "challenge-token";

import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import type { Server } from "node:http";
import { resetTokenExchangeCache } from "./oauth.js";

const { app } = await import("./server.js");

const realFetch = globalThis.fetch;
const MODERN = "2026-07-28";

describe("Express /mcp with OAuth on", () => {
  let server: Server;
  let baseUrl: string;
  let tokenCalls = 0;
  let apiAuthorizations: string[] = [];
  let apiHeaders: Headers[] = [];
  let exchangeAnswer: () => Response;
  let apiStatus = 200;

  before(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    baseUrl = `http://127.0.0.1:${addr.port}`;
    // Stub only the outbound calls to the OutboundSync AS and API.
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === "https://app.outboundsync.com/oauth2/token") {
        tokenCalls += 1;
        return exchangeAnswer();
      }
      if (url.startsWith("https://app.outboundsync.com/api/v1/")) {
        const headers = new Headers(init?.headers);
        apiAuthorizations.push(headers.get("authorization") ?? "");
        apiHeaders.push(headers);
        return new Response(JSON.stringify(apiStatus === 200 ? { account: { id: 1 } } : { message: "Invalid API key" }), {
          status: apiStatus,
          headers: { "content-type": "application/json" },
        });
      }
      return realFetch(input, init);
    }) as typeof fetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  afterEach(() => {
    tokenCalls = 0;
    apiAuthorizations = [];
    apiHeaders = [];
    apiStatus = 200;
    resetTokenExchangeCache();
  });

  async function mcp(method: string, authorization?: string, params: Record<string, unknown> = {}, extra: Record<string, string> = {}) {
    return realFetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        host: "localhost",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": MODERN,
        "mcp-method": method,
        ...(params.name ? { "mcp-name": String(params.name) } : {}),
        ...(authorization ? { authorization } : {}),
        ...extra,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": MODERN,
            "io.modelcontextprotocol/clientInfo": { name: "t", version: "0" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
  }

  async function rpcResult(res: Response): Promise<Record<string, unknown>> {
    const text = await res.text();
    const line = text.includes("data:") ? text.split("\n").find((l) => l.startsWith("data:"))!.slice(5) : text;
    return (JSON.parse(line) as { result: Record<string, unknown> }).result;
  }

  it("serves protected-resource metadata naming the authorization server, at the root and path-insert URLs", async () => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const res = await realFetch(`${baseUrl}${path}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("access-control-allow-origin"), "*");
      const body = (await res.json()) as Record<string, unknown>;
      assert.deepEqual(body.authorization_servers, ["https://app.outboundsync.com"]);
      assert.equal(body.resource, "https://mcp.outboundsync.com/mcp");
    }
  });

  it("answers an unauthenticated request (discover, initialize, tools/list) with 401 + resource_metadata", async () => {
    for (const method of ["server/discover", "initialize", "tools/list"]) {
      const res = await mcp(method);
      assert.equal(res.status, 401);
      assert.match(
        res.headers.get("www-authenticate") ?? "",
        /resource_metadata="https:\/\/mcp\.outboundsync\.com\/\.well-known\/oauth-protected-resource\/mcp"/,
      );
    }
  });

  it("refuses a bad OAuth token with 401 invalid_token before the SDK runs", async () => {
    exchangeAnswer = () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    const res = await mcp("tools/list", "Bearer osoat_revoked");
    assert.equal(res.status, 401);
    assert.match(res.headers.get("www-authenticate") ?? "", /error="invalid_token"/);
  });

  it("answers 503 (never a pass) when the authorization server is down", async () => {
    exchangeAnswer = () => new Response("bad gateway", { status: 502 });
    const res = await mcp("tools/list", "Bearer osoat_any");
    assert.equal(res.status, 503);
  });

  it("exchanges an OAuth token once, calls the API with the exchanged token only, and relays the caller IP", async () => {
    exchangeAnswer = () =>
      new Response(JSON.stringify({ access_token: "osxat_exchanged", expires_in: 600 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const list = await mcp("tools/list", "Bearer osoat_good");
    assert.equal(list.status, 200);
    const tools = (await rpcResult(list)).tools as Array<Record<string, unknown>>;
    const getMe = tools.find((tool) => tool.name === "get_me")!;
    assert.deepEqual(getMe.securitySchemes, [{ type: "oauth2", scopes: ["read"] }]);
    const retry = tools.find((tool) => tool.name === "retry_sync")!;
    assert.deepEqual((retry._meta as Record<string, unknown>).securitySchemes, [{ type: "oauth2", scopes: ["read", "write"] }]);

    const call = await mcp("tools/call", "Bearer osoat_good", { name: "get_me", arguments: {} }, {
      "fly-client-ip": "203.0.113.7",
      "x-outboundsync-client-ip": "6.6.6.6",
    });
    assert.equal(call.status, 200);
    assert.equal(tokenCalls, 1, "cached after the first exchange");
    assert.deepEqual(apiAuthorizations, ["Bearer osxat_exchanged"]);
    assert.equal(apiHeaders[0].get("x-outboundsync-mcp-auth"), "mcp-secret");
    assert.equal(apiHeaders[0].get("x-outboundsync-client-ip"), "203.0.113.7", "a client-sent IP header is replaced");
  });

  it("puts ChatGPT's sign-in challenge on a tool result the API refused", async () => {
    exchangeAnswer = () =>
      new Response(JSON.stringify({ access_token: "osxat_x", expires_in: 600 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    apiStatus = 401;
    const call = await mcp("tools/call", "Bearer osoat_good", { name: "get_me", arguments: {} });
    const result = await rpcResult(call);
    assert.equal(result.isError, true);
    const meta = result._meta as Record<string, string[]>;
    assert.match(meta["mcp/www_authenticate"][0], /error="invalid_token"/);
  });

  it("forwards osapi_ keys unchanged and without OAuth tool metadata", async () => {
    const list = await mcp("tools/list", "Bearer osapi_key");
    assert.equal(list.status, 200);
    const tools = (await rpcResult(list)).tools as Array<Record<string, unknown>>;
    assert.equal(tools.find((tool) => tool.name === "get_me")!.securitySchemes, undefined);
    await mcp("tools/call", "Bearer osapi_key", { name: "get_me", arguments: {} });
    assert.deepEqual(apiAuthorizations, ["Bearer osapi_key"]);
    assert.equal(tokenCalls, 0);
  });

  it("serves the OpenAI domain-verification token as plain text", async () => {
    const res = await realFetch(`${baseUrl}/.well-known/openai-apps-challenge`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "challenge-token");
  });
});
