import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  TokenExchangeError,
  bearerChallenge,
  exchangeAccessToken,
  forgetExchangedToken,
  oauthSettings,
  protectedResourceMetadata,
  resetTokenExchangeCache,
  toolAuthChallengeMeta,
  toolSecuritySchemes,
  type OAuthSettings,
} from "./oauth.js";

const settings: OAuthSettings = {
  issuer: "https://app.outboundsync.com",
  resource: "https://mcp.outboundsync.com/mcp",
  metadataUrl: "https://mcp.outboundsync.com/.well-known/oauth-protected-resource/mcp",
  clientSecret: "mcp-secret",
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("oauthSettings", () => {
  it("is off unless both OAUTH_ENABLED and the client secret are set", () => {
    assert.equal(oauthSettings({}), null);
    assert.equal(oauthSettings({ OAUTH_ENABLED: "true" }), null);
    assert.equal(oauthSettings({ OAUTH_MCP_CLIENT_SECRET: "s" }), null);
    assert.deepEqual(oauthSettings({ OAUTH_ENABLED: "true", OAUTH_MCP_CLIENT_SECRET: "s", OAUTH_ISSUER: "http://localhost:3001/" }), {
      issuer: "http://localhost:3001",
      resource: "https://mcp.outboundsync.com/mcp",
      metadataUrl: "https://mcp.outboundsync.com/.well-known/oauth-protected-resource/mcp",
      clientSecret: "s",
    });
  });
});

describe("protected-resource metadata and challenges", () => {
  it("names the authorization server only when OAuth is on", () => {
    assert.deepEqual(protectedResourceMetadata(settings).authorization_servers, ["https://app.outboundsync.com"]);
    assert.equal(protectedResourceMetadata(null).authorization_servers, undefined);
    assert.equal(protectedResourceMetadata(settings).resource, "https://mcp.outboundsync.com/mcp");
  });

  it("builds an RFC 6750 challenge with resource_metadata and scope", () => {
    assert.equal(
      bearerChallenge(settings),
      'Bearer realm="OutboundSync", resource_metadata="https://mcp.outboundsync.com/.well-known/oauth-protected-resource/mcp", scope="read write"',
    );
    assert.match(bearerChallenge(settings, "invalid_token", "x"), /error="invalid_token", error_description="x"$/);
  });

  it("gives ChatGPT per-tool schemes and an auth-failure challenge", () => {
    assert.deepEqual(toolSecuritySchemes(false), [{ type: "oauth2", scopes: ["read"] }]);
    assert.deepEqual(toolSecuritySchemes(true), [{ type: "oauth2", scopes: ["read", "write"] }]);
    assert.match(toolAuthChallengeMeta(settings, 401)["mcp/www_authenticate"][0], /error="invalid_token"/);
    assert.match(toolAuthChallengeMeta(settings, 403)["mcp/www_authenticate"][0], /error="insufficient_scope"/);
  });
});

describe("exchangeAccessToken (RFC 8693)", () => {
  beforeEach(() => resetTokenExchangeCache());

  it("exchanges with the internal client's Basic credentials and caches until shortly before expiry", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return jsonResponse(200, { access_token: "osxat_one", expires_in: 600, token_type: "Bearer" });
    }) as unknown as typeof fetch;

    assert.equal(await exchangeAccessToken(settings, "osoat_a", fetchImpl, 0), "osxat_one");
    assert.equal(await exchangeAccessToken(settings, "osoat_a", fetchImpl, 500_000), "osxat_one");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://app.outboundsync.com/oauth2/token");
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(headers.Authorization, `Basic ${Buffer.from("outboundsync-mcp:mcp-secret").toString("base64")}`);
    const body = new URLSearchParams(String(calls[0].init.body));
    assert.equal(body.get("grant_type"), "urn:ietf:params:oauth:grant-type:token-exchange");
    assert.equal(body.get("subject_token"), "osoat_a");
    assert.equal(body.get("resource"), "https://app.outboundsync.com/api/v1");

    // Within 30 s of expiry it exchanges again.
    await exchangeAccessToken(settings, "osoat_a", fetchImpl, 580_000);
    assert.equal(calls.length, 2);
  });

  it("forgets only the exchanged token the API refused", async () => {
    let issued = 0;
    const fetchImpl = (async () => {
      issued += 1;
      return jsonResponse(200, { access_token: `osxat_${issued}`, expires_in: 600 });
    }) as unknown as typeof fetch;
    assert.equal(await exchangeAccessToken(settings, "osoat_a", fetchImpl, 0), "osxat_1");
    assert.equal(await exchangeAccessToken(settings, "osoat_b", fetchImpl, 0), "osxat_2");

    forgetExchangedToken("osxat_1");
    assert.equal(await exchangeAccessToken(settings, "osoat_b", fetchImpl, 0), "osxat_2", "other callers keep theirs");
    assert.equal(await exchangeAccessToken(settings, "osoat_a", fetchImpl, 0), "osxat_3");

    // A late 401 for the old token must not drop its replacement.
    forgetExchangedToken("osxat_1");
    assert.equal(await exchangeAccessToken(settings, "osoat_a", fetchImpl, 0), "osxat_3");
  });

  it("treats a refused subject token as invalid (401) and anything else as unavailable (503)", async () => {
    const refuse = (async () => jsonResponse(400, { error: "invalid_grant" })) as unknown as typeof fetch;
    await assert.rejects(exchangeAccessToken(settings, "osoat_bad", refuse), (err: unknown) => {
      return err instanceof TokenExchangeError && err.kind === "invalid";
    });
    const misconfigured = (async () => jsonResponse(401, { error: "invalid_client" })) as unknown as typeof fetch;
    await assert.rejects(exchangeAccessToken(settings, "osoat_x", misconfigured), (err: unknown) => {
      return err instanceof TokenExchangeError && err.kind === "unavailable";
    });
    const down = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    await assert.rejects(exchangeAccessToken(settings, "osoat_y", down), (err: unknown) => {
      return err instanceof TokenExchangeError && err.kind === "unavailable";
    });
    // A 200 that is not an exchanged token is never trusted.
    const odd = (async () => jsonResponse(200, { access_token: "osoat_same" })) as unknown as typeof fetch;
    await assert.rejects(exchangeAccessToken(settings, "osoat_z", odd), TokenExchangeError);
  });
});
