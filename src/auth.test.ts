import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { envKeyFallbackEnabled, extractBearerToken, resolveApiKey, type ToolContext } from "./auth.js";

function ctxWithAuthHeader(authorization: string | null): ToolContext {
  const headers = new Headers();
  if (authorization !== null) headers.set("authorization", authorization);
  return {
    http: { req: new Request("http://localhost/mcp", { headers }) },
  } as unknown as ToolContext;
}

function ctxWithAuthInfo(token: string): ToolContext {
  return {
    http: { authInfo: { token, clientId: "test", scopes: [] } },
  } as unknown as ToolContext;
}

describe("extractBearerToken", () => {
  it("extracts a bearer token", () => {
    assert.equal(extractBearerToken("Bearer osapi_abc"), "osapi_abc");
  });

  it("is case-insensitive on the scheme", () => {
    assert.equal(extractBearerToken("bearer osapi_abc"), "osapi_abc");
  });

  it("rejects missing, empty, and non-bearer values", () => {
    assert.equal(extractBearerToken(undefined), null);
    assert.equal(extractBearerToken(null), null);
    assert.equal(extractBearerToken(""), null);
    assert.equal(extractBearerToken("Basic dXNlcjpwYXNz"), null);
    assert.equal(extractBearerToken("Bearer"), null);
  });
});

describe("resolveApiKey", () => {
  const savedNodeEnv = process.env.NODE_ENV;
  const savedKey = process.env.OUTBOUNDSYNC_API_KEY;
  const savedOptIn = process.env.OUTBOUNDSYNC_ALLOW_ENV_KEY;

  afterEach(() => {
    process.env.NODE_ENV = savedNodeEnv;
    if (savedKey === undefined) delete process.env.OUTBOUNDSYNC_API_KEY;
    else process.env.OUTBOUNDSYNC_API_KEY = savedKey;
    if (savedOptIn === undefined) delete process.env.OUTBOUNDSYNC_ALLOW_ENV_KEY;
    else process.env.OUTBOUNDSYNC_ALLOW_ENV_KEY = savedOptIn;
  });

  it("prefers the Authorization header", () => {
    process.env.OUTBOUNDSYNC_API_KEY = "osapi_env";
    assert.equal(resolveApiKey(ctxWithAuthHeader("Bearer osapi_header")), "osapi_header");
  });

  it("uses authInfo.token when no Authorization header", () => {
    delete process.env.OUTBOUNDSYNC_API_KEY;
    assert.equal(resolveApiKey(ctxWithAuthInfo("osapi_authinfo")), "osapi_authinfo");
  });

  it("falls back to the env key only with the explicit opt-in", () => {
    delete process.env.NODE_ENV;
    process.env.OUTBOUNDSYNC_API_KEY = "osapi_env";
    process.env.OUTBOUNDSYNC_ALLOW_ENV_KEY = "true";
    assert.equal(resolveApiKey(ctxWithAuthHeader(null)), "osapi_env");
  });

  // Fail-closed: a deploy that merely forgets NODE_ENV must not hand out the
  // operator's own key to unauthenticated callers.
  it("ignores the env key when the opt-in is absent", () => {
    delete process.env.NODE_ENV;
    delete process.env.OUTBOUNDSYNC_ALLOW_ENV_KEY;
    process.env.OUTBOUNDSYNC_API_KEY = "osapi_env";
    assert.equal(resolveApiKey(ctxWithAuthHeader(null)), null);
  });

  it("ignores a non-'true' opt-in value", () => {
    delete process.env.NODE_ENV;
    process.env.OUTBOUNDSYNC_API_KEY = "osapi_env";
    for (const value of ["1", "yes", "TRUE", ""]) {
      process.env.OUTBOUNDSYNC_ALLOW_ENV_KEY = value;
      assert.equal(resolveApiKey(ctxWithAuthHeader(null)), null, `opt-in value ${value}`);
    }
  });

  it("ignores the env key in production even with the opt-in", () => {
    process.env.NODE_ENV = "production";
    process.env.OUTBOUNDSYNC_API_KEY = "osapi_env";
    process.env.OUTBOUNDSYNC_ALLOW_ENV_KEY = "true";
    assert.equal(resolveApiKey(ctxWithAuthHeader(null)), null);
    assert.equal(envKeyFallbackEnabled(), false);
  });

  it("still prefers a caller header over the opted-in env key", () => {
    delete process.env.NODE_ENV;
    process.env.OUTBOUNDSYNC_API_KEY = "osapi_env";
    process.env.OUTBOUNDSYNC_ALLOW_ENV_KEY = "true";
    assert.equal(resolveApiKey(ctxWithAuthHeader("Bearer osapi_caller")), "osapi_caller");
  });

  it("returns null with no header and no env key", () => {
    delete process.env.OUTBOUNDSYNC_API_KEY;
    assert.equal(resolveApiKey(ctxWithAuthHeader(null)), null);
  });
});
