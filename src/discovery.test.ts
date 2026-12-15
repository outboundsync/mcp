import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  MCP_ENDPOINT,
  MCP_SERVER_CARD_URL,
  SERVER_CARD_SCHEMA,
  buildAiCatalog,
  buildMcpServerCard,
  supportedProtocolVersions,
} from "./discovery.js";

// Constraints from the SEP-2127 ServerCard schema
// (https://github.com/modelcontextprotocol/ext-server-card/blob/main/schema.ts).
// The card is advisory but must stay valid: crawlers and registries reject it otherwise.
describe("MCP Server Card (SEP-2127)", () => {
  const card = buildMcpServerCard("2026.12.2.1");

  it("has the required fields within the schema limits", () => {
    assert.match(card.$schema, /^https:\/\/static\.modelcontextprotocol\.io\/schemas\/v1\/server-card\.schema\.json$/);
    assert.equal(card.$schema, SERVER_CARD_SCHEMA);
    assert.match(card.name, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    assert.ok(card.name.length >= 3 && card.name.length <= 200);
    assert.equal(card.version, "2026.12.2.1");
    assert.ok(card.description.length >= 1 && card.description.length <= 100, `description is ${card.description.length} chars`);
    assert.ok(card.title && card.title.length <= 100);
  });

  it("only uses fields the schema defines", () => {
    const allowed = new Set(["$schema", "name", "version", "description", "title", "websiteUrl", "repository", "icons", "remotes", "_meta"]);
    for (const key of Object.keys(card)) assert.ok(allowed.has(key), `unexpected top-level field ${key}`);
    const remoteAllowed = new Set(["type", "url", "headers", "variables", "supportedProtocolVersions", "extensionsInfo"]);
    for (const remote of card.remotes ?? []) {
      for (const key of Object.keys(remote)) assert.ok(remoteAllowed.has(key), `unexpected remote field ${key}`);
    }
  });

  it("matches the Registry name and points at the live endpoint", () => {
    const serverJson = JSON.parse(readFileSync(new URL("../server.json", import.meta.url), "utf8")) as { name: string };
    assert.equal(card.name, serverJson.name);
    assert.deepEqual(card.remotes?.map((r) => [r.type, r.url]), [["streamable-http", MCP_ENDPOINT]]);
    assert.match(MCP_ENDPOINT, /^(https?:\/\/[^\s]+|\{[a-zA-Z_][a-zA-Z0-9_]*\}[^\s]*)$/);
  });

  it("keeps server.json within MCP Registry limits", () => {
    const serverJson = JSON.parse(readFileSync(new URL("../server.json", import.meta.url), "utf8")) as { description: string };
    // registry.modelcontextprotocol.io rejects a publish (422) when description is over 100 characters.
    assert.ok(serverJson.description.length <= 100, `server.json description is ${serverJson.description.length} chars (max 100)`);
  });

  it("declares the Bearer header without a secret value", () => {
    const [header] = card.remotes?.[0]?.headers ?? [];
    assert.equal(header?.name, "Authorization");
    assert.equal(header?.isSecret, true);
    assert.equal(header?.value, "Bearer {api_key}");
    assert.ok(header?.variables?.api_key?.isSecret);
    assert.doesNotMatch(JSON.stringify(card), /osapi_[A-Za-z0-9]{4,}/);
  });

  it("lists the modern protocol version first, then the SDK's legacy versions", () => {
    const versions = supportedProtocolVersions();
    assert.equal(versions[0], "2026-07-28");
    assert.ok(versions.includes("2025-11-25"));
    assert.equal(new Set(versions).size, versions.length);
    for (const v of versions) assert.match(v, /^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("AI Catalog", () => {
  it("has one Server Card entry at the recommended location", () => {
    const catalog = buildAiCatalog();
    assert.equal(catalog.specVersion, "0.9");
    assert.equal(catalog.entries.length, 1);
    const [entry] = catalog.entries;
    assert.equal(entry?.type, "application/mcp-server-card+json");
    assert.equal(entry?.url, `${MCP_ENDPOINT}/server-card`);
    assert.equal(entry?.url, MCP_SERVER_CARD_URL);
    assert.match(entry?.identifier ?? "", /^urn:air:outboundsync\.com:/);
  });
});
