import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allTools } from "../src/tools/index.ts";
import { checkApiCoverage, expectedToolName, snakeCase } from "./check-api-coverage.mjs";

const op = (operationId) => ({ operationId, responses: {} });

function specFor(tools) {
  const paths = {
    "/health/live": { get: op("getHealthLive") },
    "/api/v1/openapi.json": { get: op("getOpenApiJson") },
  };
  for (const tool of tools) {
    const path = `/api/v1${tool.path}`;
    paths[path] ??= { parameters: [] };
    paths[path][tool.method.toLowerCase()] = op(tool.operationId);
  }
  return { openapi: "3.1.0", paths };
}

const tools = [
  { name: "get_me", method: "GET", path: "/me", operationId: "getMe" },
  { name: "retry_sync", method: "POST", path: "/syncs/{id}/retry", operationId: "retrySync" },
  { name: "get_requests_metrics", method: "GET", path: "/requests/metrics", operationId: "getRequestMetrics" },
];

describe("API coverage check", () => {
  it("derives tool names from operationIds, keeping the grandfathered aliases", () => {
    assert.equal(snakeCase("getContactOutreach"), "get_contact_outreach");
    assert.equal(snakeCase("getOpenAPIJson"), "get_open_api_json");
    assert.equal(expectedToolName("listDestinationReplyRelays"), "list_reply_relays");
    assert.equal(expectedToolName("getSyncMetrics"), "get_syncs_metrics");
    assert.equal(expectedToolName("getRequestMetrics"), "get_requests_metrics");
    assert.equal(expectedToolName("listSyncs"), "list_syncs");
  });

  it("passes when every non-discovery operation has exactly one well-named tool", () => {
    assert.deepEqual(checkApiCoverage(specFor(tools), tools), []);
  });

  it("reports a missing tool", () => {
    const spec = specFor(tools);
    spec.paths["/api/v1/events"] = { get: op("listEvents") };
    const problems = checkApiCoverage(spec, tools);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /Missing tool for GET \/api\/v1\/events.*`list_events`/);
  });

  it("reports a tool with no operation (removed or wrong method/path)", () => {
    const extra = [...tools, { name: "delete_me", method: "DELETE", path: "/me" }];
    const problems = checkApiCoverage(specFor(tools), extra);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /`delete_me` \(DELETE \/api\/v1\/me\) has no matching operation/);
  });

  it("reports a tool whose name breaks the naming rule", () => {
    const renamed = tools.map((t) => (t.name === "retry_sync" ? { ...t, name: "retry_crm_sync" } : t));
    const problems = checkApiCoverage(specFor(tools), renamed);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /`retry_crm_sync`.*should be named `retry_sync`/);
  });

  it("reports two tools for one operation", () => {
    const doubled = [...tools, { name: "get_me", method: "GET", path: "/me" }];
    const problems = checkApiCoverage(specFor(tools), doubled);
    assert.ok(problems.some((p) => /wrapped by 2 tools/.test(p)));
    assert.ok(problems.some((p) => /Duplicate tool name `get_me`/.test(p)));
  });

  it("rejects tools for discovery operations", () => {
    const withSpec = [...tools, { name: "get_open_api_json", method: "GET", path: "/openapi.json" }];
    const problems = checkApiCoverage(specFor(tools), withSpec);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /discovery operation GET \/api\/v1\/openapi\.json/);
  });

  it("matches the real tool table against a spec built from it", () => {
    const operationIds = { get_requests_metrics: "getRequestMetrics", get_syncs_metrics: "getSyncMetrics", list_reply_relays: "listDestinationReplyRelays" };
    const camel = (name) => name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    const real = allTools.map((t) => ({ ...t, operationId: operationIds[t.name] ?? camel(t.name) }));
    assert.deepEqual(checkApiCoverage(specFor(real), allTools), []);
  });
});
