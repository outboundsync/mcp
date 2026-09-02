import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import http from "node:http";
import type { Server } from "node:http";
import { app } from "./server.js";

function postMcp(opts: {
  port: number;
  hostHeader: string;
  authorization?: string;
  body: string;
}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: opts.port,
        path: "/mcp",
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          host: opts.hostHeader,
          "content-length": Buffer.byteLength(opts.body),
          ...(opts.authorization ? { authorization: opts.authorization } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") });
        });
      },
    );
    req.on("error", reject);
    req.write(opts.body);
    req.end();
  });
}

describe("Express /mcp auth gate", () => {
  let server: Server;
  let port: number;
  let baseUrl: string;

  before(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    port = addr.port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("returns 401 when Authorization is missing", async () => {
    const res = await postMcp({
      port,
      hostHeader: "localhost",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "server/discover",
        params: {},
      }),
    });
    assert.equal(res.status, 401);
    assert.match(res.body, /Missing Authorization header/);
  });

  it("serves MCP Server Card and OAuth PRM without auth", async () => {
    for (const discoveryPath of [
      "/.well-known/mcp/server-card.json",
      "/.well-known/mcp/server-cards.json",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource.json",
    ]) {
      const res = await fetch(`${baseUrl}${discoveryPath}`);
      assert.equal(res.status, 200, discoveryPath);
      assert.match(res.headers.get("content-type") ?? "", /application\/json/);
      const body = (await res.json()) as Record<string, unknown>;
      if (discoveryPath.includes("server-cards")) {
        assert.ok(Array.isArray(body));
      } else if (discoveryPath.includes("server-card")) {
        assert.equal((body.serverInfo as { name?: string })?.name, "OutboundSync");
        assert.equal(body.endpoint, "https://mcp.outboundsync.com/mcp");
      } else {
        assert.equal(body.resource, "https://mcp.outboundsync.com/mcp");
        assert.deepEqual(body.bearer_methods_supported, ["header"]);
        assert.equal(body.authorization_servers, undefined);
      }
    }
  });

  it("serves /health without auth or Host allowlist", async () => {
    // Platform probes often use an internal Host — must not 403.
    // undici may ignore Host overrides; use node:http so the header is real.
    const res = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: "/health",
          method: "GET",
          headers: { host: "internal-health-check.local" },
        },
        (r) => {
          const chunks: Buffer[] = [];
          r.on("data", (c) => chunks.push(c));
          r.on("end", () => {
            resolve({ status: r.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") });
          });
        },
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(res.status, 200);
    const body = JSON.parse(res.body) as { ok?: boolean; service?: string };
    assert.equal(body.ok, true);
    assert.equal(body.service, "outboundsync-mcp");
  });

  it("answers an oversized body with JSON and no stack trace", async () => {
    const res = await postMcp({
      port,
      hostHeader: "localhost",
      authorization: "Bearer osapi_test",
      body: JSON.stringify({ x: "a".repeat(200_000) }),
    });
    assert.equal(res.status, 413);
    const body = JSON.parse(res.body) as { error?: { message?: string } };
    assert.equal(body.error?.message, "Request body too large");
    // Express's default handler answers in HTML and embeds filesystem paths.
    assert.doesNotMatch(res.body, /at \w+ \(/);
    assert.doesNotMatch(res.body, /node_modules/);
  });

  it("answers unknown routes with JSON, not HTML", async () => {
    const res = await fetch(`${baseUrl}/nope`);
    assert.equal(res.status, 404);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  });

  it("still 401s when an env key is present but the opt-in is not", async () => {
    // Fail-closed: forgetting NODE_ENV must not hand out the operator's key.
    process.env.OUTBOUNDSYNC_API_KEY = "osapi_operator";
    delete process.env.OUTBOUNDSYNC_ALLOW_ENV_KEY;
    try {
      const res = await postMcp({
        port,
        hostHeader: "localhost",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover", params: {} }),
      });
      assert.equal(res.status, 401);
    } finally {
      delete process.env.OUTBOUNDSYNC_API_KEY;
    }
  });

  it("rejects /mcp with a disallowed Host", async () => {
    // undici fetch cannot override Host; use node:http so the middleware sees evil.example.
    const res = await postMcp({
      port,
      hostHeader: "evil.example",
      authorization: "Bearer osapi_test",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "t", version: "0" },
        },
      }),
    });
    assert.equal(res.status, 403);
  });
});
