import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { permissiveOutput } from "./types/permissive.js";
import { allTools } from "./tools/index.js";
import {
  connectionsResponse,
  meResponse,
  setupStatusResponse,
  destinationResource,
  destinationsResponse,
  sourcesResponse,
  syncsResponse,
} from "./types/schemas.js";

// The SDK discards a tool's entire payload when structuredContent fails
// outputSchema validation. These cases are the upstream drift that must NOT
// cost a customer their data.
const SYNC = {
  id: 1,
  status: "success",
  connectionId: 1,
  sourceId: 1,
  eventType: "EMAIL_SENT",
  toEmail: "a@b.c",
  platform: "smartlead",
  payloadId: 1,
  error: null,
  notes: [{ code: "FREE_EMAIL_DOMAIN_COMPANY_SKIPPED", message: "Skipped gmail.com" }],
  createdAt: "2026-08-01T00:00:00Z",
};

function page(item: unknown): Record<string, unknown> {
  return { data: [item], hasMore: false, nextCursor: null };
}

describe("documented shapes (strict)", () => {
  it("sync with notes", () => {
    assert.equal(syncsResponse.safeParse(page(SYNC)).success, true);
  });

  it("source with syncEnabled and free-domain config", () => {
    const source = {
      id: 1,
      url: "https://app.outboundsync.com/webhooks/x",
      platform: "smartlead",
      connectionId: 1,
      crm: "salesforce",
      syncEnabled: false,
      config: {
        createOrUpdateCompany: true,
        createOrUpdateTask: false,
        assignContactOwner: false,
        salesforceObjectType: "Contact",
        excludeFreeEmailDomains: true,
        salesforceNoCompanyAccount: "SHARED",
      },
      destinations: [
        {
          url: "https://example.com/hook",
          description: "Clay",
          eventTypes: ["EMAIL_SENT"],
          isDelayed: false,
          forwarding: "immediate",
          includeSyncContext: true,
        },
      ],
      replyRelay: null,
      createdAt: "2026-08-01T00:00:00Z",
    };
    assert.equal(sourcesResponse.safeParse({ sources: [source] }).success, true);
  });

  it("destination with per-source bindings", () => {
    const destination = {
      id: 1,
      url: "https://example.com/hook",
      description: "Clay",
      connectionId: 1,
      eventTypes: ["EMAIL_SENT", "EMAIL_REPLY"],
      isDelayed: true,
      includeSyncContext: false,
      sourceIds: [9],
      bindings: [
        {
          sourceId: 9,
          eventTypes: ["EMAIL_SENT"],
          isDelayed: true,
          includeSyncContext: false,
          forwarding: "delayed",
        },
      ],
      createdAt: "2026-08-01T00:00:00Z",
    };
    assert.equal(destinationResource.safeParse(destination).success, true);
    assert.equal(destinationsResponse.safeParse({ destinations: [destination] }).success, true);
  });

  it("setup status", () => {
    const step = { id: "source.test", status: "waiting", message: "Send a test", docUrl: "https://x" };
    const setup = {
      checkedAt: "2026-11-16T00:00:00Z",
      wizardDisabled: false,
      step0: false,
      connections: [
        {
          connectionId: 1,
          crm: "hubspot",
          crmConnected: true,
          syncEntitled: true,
          sources: [
            {
              sourceId: 1,
              platform: "smartlead",
              code: "abc",
              test: { status: "ready", lastSucceededAt: "2026-11-15T00:00:00Z", lastAttemptedAt: null },
              sepInbound: { status: "waiting", lastReceivedAt: null, blocker: step },
              steps: [step],
            },
          ],
          softAcks: [],
        },
      ],
      steps: [{ id: "crm.oauth", status: "ready" }],
    };
    assert.equal(setupStatusResponse.safeParse(setup).success, true);
    assert.equal(permissiveOutput(setupStatusResponse).safeParse(setup).success, true);
  });
});

describe("permissiveOutput", () => {
  const schema = permissiveOutput(syncsResponse);

  it("accepts the documented shape", () => {
    assert.equal(schema.safeParse(page(SYNC)).success, true);
  });

  it("accepts a field the API adds later, and preserves it", () => {
    const result = schema.safeParse(page({ ...SYNC, brandNewField: "kept" }));
    assert.equal(result.success, true);
    assert.match(JSON.stringify(result.data), /kept/);
  });

  it("preserves an added top-level field", () => {
    const result = schema.safeParse({ ...page(SYNC), totalCount: 5 });
    assert.equal(result.success, true);
    assert.match(JSON.stringify(result.data), /totalCount/);
  });

  it("accepts a field the API stops sending", () => {
    const { payloadId, ...withoutPayloadId } = SYNC;
    assert.equal(schema.safeParse(page(withoutPayloadId)).success, true);
  });

  it("accepts null where a concrete type was declared", () => {
    assert.equal(schema.safeParse(page({ ...SYNC, payloadId: null })).success, true);
  });

  it("accepts an enum value the API adds later", () => {
    // GET /connections types `status` as a plain string upstream; the source
    // schema narrows it to five values.
    const connections = permissiveOutput(connectionsResponse);
    const result = connections.safeParse({
      connections: [
        {
          id: 1,
          crm: "hubspot",
          status: "pending_reauth",
          organizationId: null,
          organizationDomain: null,
          capabilities: { sync: true, destinations: true, blocklists: true },
          createdAt: "2026-08-01T00:00:00Z",
        },
      ],
    });
    assert.equal(result.success, true);
  });

  it("tolerates drift nested several levels deep", () => {
    const me = permissiveOutput(meResponse);
    const result = me.safeParse({
      account: { id: 1, email: null, newlyAddedField: "x" },
      apiKey: { name: "k", scopes: ["read"], connectionScope: "account", connectionId: null },
      connections: [],
      links: {},
    });
    assert.equal(result.success, true);
  });

  it("accepts a null workspace and a workspace object on get_me", () => {
    const me = permissiveOutput(meResponse);
    assert.equal(me.safeParse({ workspace: null }).success, true);
    assert.equal(
      me.safeParse({
        workspace: { id: "ws_0123456789abcdefghij", name: "North Studio", role: "OWNER" },
        links: { workspace: { href: "/api/v1/workspace", description: "Workspace" } },
      }).success,
      true,
    );
    assert.match(JSON.stringify(z.toJSONSchema(me)), /Known values: OWNER, ADMIN, MEMBER, VIEWER/);
  });

  it("still documents property names for the model", () => {
    const json = JSON.stringify(z.toJSONSchema(permissiveOutput(syncsResponse)));
    assert.match(json, /payloadId/);
    // A closed object would make strict clients reject additive fields.
    assert.equal(json.includes('"additionalProperties":false'), false);
  });

  it("leaves no tool's output schema closed", () => {
    for (const tool of allTools) {
      const json = JSON.stringify(z.toJSONSchema(permissiveOutput(tool.outputSchema)));
      assert.equal(
        json.includes('"additionalProperties":false'),
        false,
        `${tool.name} has a closed output schema`,
      );
    }
  });
});

describe("permissive enum descriptions", () => {
  it("keeps known enum values in the description after widening to string", () => {
    const schema = permissiveOutput(z.object({ status: z.enum(["ready", "disabled"]) }));
    assert.match(JSON.stringify(z.toJSONSchema(schema)), /Known values: ready, disabled/);
    assert.equal(schema.safeParse({ status: "brand_new" }).success, true);
  });
});
