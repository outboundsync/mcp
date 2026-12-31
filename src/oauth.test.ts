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

/** A well-formed `osoat_` token: the prefix + 43 base62 characters. */
const tok = (label: string) => `osoat_${label.padEnd(43, "x")}`;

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

    assert.equal(await exchangeAccessToken(settings, tok("a"), fetchImpl, 0), "osxat_one");
    assert.equal(await exchangeAccessToken(settings, tok("a"), fetchImpl, 500_000), "osxat_one");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://app.outboundsync.com/oauth2/token");
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(headers.Authorization, `Basic ${Buffer.from("outboundsync-mcp:mcp-secret").toString("base64")}`);
    const body = new URLSearchParams(String(calls[0].init.body));
    assert.equal(body.get("grant_type"), "urn:ietf:params:oauth:grant-type:token-exchange");
    assert.equal(body.get("subject_token"), tok("a"));
    assert.equal(body.get("resource"), "https://app.outboundsync.com/api/v1");

    // Within 30 s of expiry it exchanges again.
    await exchangeAccessToken(settings, tok("a"), fetchImpl, 580_000);
    assert.equal(calls.length, 2);
  });

  it("forgets only the exchanged token the API refused", async () => {
    let issued = 0;
    const fetchImpl = (async () => {
      issued += 1;
      return jsonResponse(200, { access_token: `osxat_${issued}`, expires_in: 600 });
    }) as unknown as typeof fetch;
    assert.equal(await exchangeAccessToken(settings, tok("a"), fetchImpl, 0), "osxat_1");
    assert.equal(await exchangeAccessToken(settings, tok("b"), fetchImpl, 0), "osxat_2");

    forgetExchangedToken("osxat_1");
    assert.equal(await exchangeAccessToken(settings, tok("b"), fetchImpl, 0), "osxat_2", "other callers keep theirs");
    assert.equal(await exchangeAccessToken(settings, tok("a"), fetchImpl, 0), "osxat_3");

    // A late 401 for the old token must not drop its replacement.
    forgetExchangedToken("osxat_1");
    assert.equal(await exchangeAccessToken(settings, tok("a"), fetchImpl, 0), "osxat_3");
  });

  it("treats a refused subject token as invalid (401) and anything else as unavailable (503)", async () => {
    const refuse = (async () => jsonResponse(400, { error: "invalid_grant" })) as unknown as typeof fetch;
    await assert.rejects(exchangeAccessToken(settings, tok("bad"), refuse), (err: unknown) => {
      return err instanceof TokenExchangeError && err.kind === "invalid";
    });
    const misconfigured = (async () => jsonResponse(401, { error: "invalid_client" })) as unknown as typeof fetch;
    await assert.rejects(exchangeAccessToken(settings, tok("x"), misconfigured), (err: unknown) => {
      return err instanceof TokenExchangeError && err.kind === "unavailable";
    });
    const down = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    await assert.rejects(exchangeAccessToken(settings, tok("y"), down), (err: unknown) => {
      return err instanceof TokenExchangeError && err.kind === "unavailable";
    });
    // A 200 that is not an exchanged token is never trusted.
    const odd = (async () => jsonResponse(200, { access_token: "osoat_same" })) as unknown as typeof fetch;
    await assert.rejects(exchangeAccessToken(settings, tok("z"), odd), TokenExchangeError);
  });
});

describe("exchangeAccessToken under a flood of made-up tokens (OS-2549)", () => {
  beforeEach(() => resetTokenExchangeCache());

  const isKind = (kind: TokenExchangeError["kind"]) => (err: unknown) =>
    err instanceof TokenExchangeError && err.kind === kind;

  function counting(answer: (subject: string) => Response) {
    const calls: string[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const subject = new URLSearchParams(String(init.body)).get("subject_token") ?? "";
      calls.push(subject);
      return answer(subject);
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  }
  const refuseAll = () => jsonResponse(400, { error: "invalid_grant" });

  it("refuses a token of the wrong shape without calling the authorization server", async () => {
    const { calls, fetchImpl } = counting(refuseAll);
    for (const bad of ["osoat_", "osoat_short", `${tok("a")}0`, `osoat_${"-".repeat(43)}`, `osoat_${"é".repeat(43)}`]) {
      await assert.rejects(exchangeAccessToken(settings, bad, fetchImpl, 0, "203.0.113.1"), isKind("invalid"), bad);
    }
    assert.equal(calls.length, 0);
  });

  it("remembers a refused token for a minute, so repeating it never reaches the authorization server", async () => {
    const { calls, fetchImpl } = counting(refuseAll);
    for (let i = 0; i < 5; i += 1) {
      await assert.rejects(exchangeAccessToken(settings, tok("bad"), fetchImpl, 1_000), isKind("invalid"));
    }
    assert.equal(calls.length, 1);
    await assert.rejects(exchangeAccessToken(settings, tok("bad"), fetchImpl, 61_001), isKind("invalid"));
    assert.equal(calls.length, 2, "asks again once the refusal expires");
  });

  it("shares one call between concurrent exchanges of the same token", async () => {
    const { calls, fetchImpl } = counting(() => jsonResponse(200, { access_token: "osxat_one", expires_in: 600 }));
    const results = await Promise.all(Array.from({ length: 5 }, () => exchangeAccessToken(settings, tok("a"), fetchImpl, 0)));
    assert.deepEqual(results, Array(5).fill("osxat_one"));
    assert.equal(calls.length, 1);
  });

  it("rate-limits a caller IP after 20 refusals in a minute, without blocking other callers or cached tokens", async () => {
    const { calls, fetchImpl } = counting((subject) =>
      subject === tok("good") || subject === tok("other")
        ? jsonResponse(200, { access_token: `osxat_${subject.slice(6, 11)}`, expires_in: 600 })
        : refuseAll(),
    );
    const attacker = "198.51.100.9";
    assert.equal(await exchangeAccessToken(settings, tok("good"), fetchImpl, 0, attacker), "osxat_goodx");
    for (let i = 0; i < 20; i += 1) {
      await assert.rejects(exchangeAccessToken(settings, tok(`r${i}`), fetchImpl, 0, attacker), isKind("invalid"));
    }
    assert.equal(calls.length, 21);

    await assert.rejects(exchangeAccessToken(settings, tok("r99"), fetchImpl, 0, attacker), isKind("rate_limited"));
    assert.equal(calls.length, 21, "a limited caller never reaches the authorization server");
    assert.equal(await exchangeAccessToken(settings, tok("good"), fetchImpl, 0, attacker), "osxat_goodx", "cached token still works");
    assert.equal(await exchangeAccessToken(settings, tok("other"), fetchImpl, 0, "203.0.113.5"), "osxat_other");

    await assert.rejects(exchangeAccessToken(settings, tok("r99"), fetchImpl, 60_001, attacker), isKind("invalid"));
    assert.equal(calls.length, 23, "the window resets after a minute");
  });

  it("caps exchanges waiting on the authorization server at once", { timeout: 5_000 }, async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { calls, fetchImpl } = counting(() => jsonResponse(200, { access_token: "osxat_ok", expires_in: 600 }));
    const slow = (async (url: string, init: RequestInit) => {
      await gate;
      return fetchImpl(url, init);
    }) as unknown as typeof fetch;

    assert.equal(await exchangeAccessToken(settings, tok("cached"), fetchImpl, 0), "osxat_ok");
    const waiting = Array.from({ length: 50 }, (_, i) => exchangeAccessToken(settings, tok(`w${i}`), slow, 0, `10.0.0.${i}`));
    await assert.rejects(exchangeAccessToken(settings, tok("w50"), slow, 0, "10.0.1.1"), isKind("unavailable"));
    assert.equal(await exchangeAccessToken(settings, tok("cached"), slow, 0), "osxat_ok", "a cached token skips the cap");

    release();
    await Promise.all(waiting);
    assert.equal(calls.length, 51);
    assert.equal(await exchangeAccessToken(settings, tok("w50"), fetchImpl, 0, "10.0.1.1"), "osxat_ok", "room again once they finish");
  });

  it("lets many valid sign-ins from one shared address wait at once, but not take every slot", { timeout: 5_000 }, async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { calls, fetchImpl } = counting(() => jsonResponse(200, { access_token: "osxat_ok", expires_in: 600 }));
    const slow = (async (url: string, init: RequestInit) => {
      await gate;
      return fetchImpl(url, init);
    }) as unknown as typeof fetch;
    const shared = "198.51.100.9";

    const waiting = Array.from({ length: 40 }, (_, i) => exchangeAccessToken(settings, tok(`c${i}`), slow, 0, shared));
    await assert.rejects(exchangeAccessToken(settings, tok("c40"), slow, 0, shared), isKind("unavailable"));
    const other = exchangeAccessToken(settings, tok("o"), slow, 0, "203.0.113.5");

    release();
    assert.deepEqual(await Promise.all(waiting), Array(40).fill("osxat_ok"));
    assert.equal(await other, "osxat_ok", "another address still gets a slot");
    assert.equal(await exchangeAccessToken(settings, tok("c40"), fetchImpl, 0, shared), "osxat_ok", "room again once they finish");
    assert.equal(calls.length, 42);
  });

  it("rate-limits an address once a burst of waiting exchanges is refused", { timeout: 5_000 }, async () => {
    const { calls, fetchImpl } = counting(refuseAll);
    const attacker = "198.51.100.9";
    await Promise.all(
      Array.from({ length: 40 }, (_, i) => assert.rejects(exchangeAccessToken(settings, tok(`c${i}`), fetchImpl, 0, attacker), isKind("invalid"))),
    );
    await assert.rejects(exchangeAccessToken(settings, tok("c41"), fetchImpl, 0, attacker), isKind("rate_limited"));
    assert.equal(calls.length, 40);
  });

  it("answers a cached token that is due for refresh from the cache when a limit stops the refresh", { timeout: 5_000 }, async () => {
    const { fetchImpl } = counting((subject) =>
      subject === tok("good") ? jsonResponse(200, { access_token: "osxat_good", expires_in: 60 }) : refuseAll(),
    );
    const caller = "198.51.100.9";
    assert.equal(await exchangeAccessToken(settings, tok("good"), fetchImpl, 0, caller), "osxat_good");
    for (let i = 0; i < 20; i += 1) {
      await assert.rejects(exchangeAccessToken(settings, tok(`r${i}`), fetchImpl, 10_000, caller), isKind("invalid"));
    }

    assert.equal(await exchangeAccessToken(settings, tok("good"), fetchImpl, 40_000, caller), "osxat_good", "rate-limited caller");

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = (async (url: string, init: RequestInit) => {
      await gate;
      return fetchImpl(url, init);
    }) as unknown as typeof fetch;
    const waiting = Array.from({ length: 50 }, (_, i) =>
      exchangeAccessToken(settings, tok(`w${i}`), slow, 40_000, `10.0.0.${i}`).catch(() => undefined),
    );
    assert.equal(await exchangeAccessToken(settings, tok("good"), slow, 40_000, "203.0.113.5"), "osxat_good", "in-flight cap full");
    release();
    await Promise.all(waiting);

    await assert.rejects(exchangeAccessToken(settings, tok("good"), fetchImpl, 60_001, caller), isKind("rate_limited"), "expired tokens are not served");
  });
});
