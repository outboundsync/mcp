import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import { allTools } from "./tools/index.js";

function inputFor(name: string) {
  const tool = allTools.find((t) => t.name === name);
  assert.ok(tool, `no tool named ${name}`);
  return tool.inputSchema;
}

const FROM = "2026-08-01T00:00:00Z";
const TO = "2026-08-08T00:00:00Z";

describe("tool catalog", () => {
  it("has unique names and a required arg for every path placeholder", () => {
    const names = allTools.map((t) => t.name);
    assert.equal(new Set(names).size, names.length);

    for (const tool of allTools) {
      const shape = tool.inputSchema.shape as unknown as Record<string, z.ZodType>;
      for (const [, placeholder] of tool.path.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)) {
        const field = shape[placeholder];
        assert.ok(field, `${tool.name}: path needs "${placeholder}" but the schema has no such field`);
        assert.equal(
          field.safeParse(undefined).success,
          false,
          `${tool.name}: path parameter "${placeholder}" must be required`,
        );
      }
    }
  });
});

describe("date ranges", () => {
  it("rejects values that are not ISO-8601 timestamps", () => {
    const schema = inputFor("list_syncs");
    for (const from of ["last tuesday", "2026-08-01", "now", ""]) {
      assert.equal(schema.safeParse({ from, to: TO }).success, false, `should reject ${from}`);
    }
  });

  it("accepts a real ISO-8601 range", () => {
    assert.equal(inputFor("list_syncs").safeParse({ from: FROM, to: TO }).success, true);
  });

  it("caps page size at 500 on every paginated tool", () => {
    for (const name of ["list_syncs", "list_requests", "list_events", "list_webhook_deliveries"]) {
      const args =
        name === "list_events"
          ? { limit: 999_999 }
          : name === "list_webhook_deliveries"
            ? { id: "oswhk_x", limit: 999_999 }
            : { from: FROM, to: TO, limit: 999_999 };
      assert.equal(inputFor(name).safeParse(args).success, false, `${name} must cap limit`);
    }
  });
});

describe("date range bounds", () => {
  const rangeTools = allTools.filter((tool) => {
    const keys = Object.keys(tool.inputSchema.shape);
    return keys.includes("from") && keys.includes("to");
  });

  // Fill the non-range required args so only from/to decide the outcome.
  function argsFor(name: string, from: string, to: string): Record<string, unknown> {
    const tool = allTools.find((t) => t.name === name)!;
    const args: Record<string, unknown> = { from, to };
    for (const placeholder of tool.path.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)) {
      args[placeholder[1]!] = 1;
    }
    return args;
  }

  it("covers every range tool", () => {
    assert.equal(rangeTools.length, 10);
  });

  for (const tool of rangeTools) {
    it(`${tool.name} rejects a reversed range`, () => {
      const result = tool.inputSchema.safeParse(argsFor(tool.name, TO, FROM));
      assert.equal(result.success, false);
      assert.match(result.error!.issues[0]!.message, /on or after/);
    });

    it(`${tool.name} rejects a span over 31 days and accepts exactly 31`, () => {
      const over = tool.inputSchema.safeParse(argsFor(tool.name, FROM, "2026-09-01T00:00:01Z"));
      assert.equal(over.success, false);
      assert.match(over.error!.issues[0]!.message, /maximum is 31/);
      assert.equal(
        tool.inputSchema.safeParse(argsFor(tool.name, FROM, "2026-09-01T00:00:00Z")).success,
        true,
      );
    });
  }

  it("respects timezone offsets when measuring the span", () => {
    // 23:00-01:00 on Aug 31 is 00:00Z on Sep 1 (exactly 31 days); an hour's
    // offset a day later is over the limit.
    const args = { from: "2026-08-01T00:00:00Z", to: "2026-09-01T23:00:00-01:00" };
    assert.equal(inputFor("list_syncs").safeParse(args).success, false);
    assert.equal(
      inputFor("list_syncs").safeParse({ ...args, to: "2026-08-31T23:00:00-01:00" }).success,
      true,
    );
  });
});

describe("sync status filter", () => {
  it("accepts held and rejects an unknown status", () => {
    const list = inputFor("list_syncs");
    assert.equal(list.safeParse({ from: FROM, to: TO, status: "held" }).success, true);
    assert.equal(list.safeParse({ from: FROM, to: TO, status: "error" }).success, true);
    assert.equal(list.safeParse({ from: FROM, to: TO, status: "paused" }).success, false);
    const source = inputFor("list_source_syncs");
    assert.equal(source.safeParse({ sourceId: 1, from: FROM, to: TO, status: "held" }).success, true);
  });
});

describe("metrics tools", () => {
  // These endpoints return aggregate counts; the API accepts only a date range.
  it("do not accept paging or status filters", () => {
    for (const name of ["get_requests_metrics", "get_syncs_metrics"]) {
      const shape = Object.keys(inputFor(name).shape);
      assert.ok(!shape.includes("cursor"), `${name} should not offer cursor`);
      assert.ok(!shape.includes("limit"), `${name} should not offer limit`);
    }
    const deliveries = Object.keys(inputFor("get_destination_delivery_metrics").shape);
    assert.deepEqual(deliveries.sort(), ["from", "id", "to"]);
    assert.ok(!Object.keys(inputFor("get_syncs_metrics").shape).includes("status"));
  });

  it("still accept the documented filters", () => {
    assert.equal(
      inputFor("get_syncs_metrics").safeParse({ from: FROM, to: TO, connectionId: 1 }).success,
      true,
    );
  });
});

describe("retry_source_syncs", () => {
  const schema = inputFor("retry_source_syncs");

  it("requires a positive integer sourceId", () => {
    assert.equal(schema.safeParse({ sourceId: 12 }).success, true);
    for (const sourceId of [undefined, 0, -1, 1.5, "12"]) {
      assert.equal(schema.safeParse({ sourceId }).success, false, `should reject ${sourceId}`);
    }
  });
});

describe("get_setup_status", () => {
  it("takes no arguments", () => {
    assert.equal(inputFor("get_setup_status").safeParse({}).success, true);
  });
});

describe("get_contact_outreach", () => {
  const schema = inputFor("get_contact_outreach");

  it("rejects an empty argument object", () => {
    assert.equal(schema.safeParse({}).success, false);
    assert.equal(schema.safeParse({ profileUrl: [] }).success, false);
  });

  it("accepts either identifier", () => {
    assert.equal(schema.safeParse({ email: "jane@acme.com" }).success, true);
    assert.equal(schema.safeParse({ profileUrl: "https://linkedin.com/in/jane" }).success, true);
  });

  it("rejects a malformed email", () => {
    assert.equal(schema.safeParse({ email: "not-an-email" }).success, false);
  });
});

describe("webhook endpoints", () => {
  // Platform events carry lead PII — never deliver them over plaintext.
  it("reject non-HTTPS URLs", () => {
    assert.equal(inputFor("create_webhook").safeParse({ url: "http://x.example/h" }).success, false);
    assert.equal(
      inputFor("update_webhook").safeParse({ id: "oswhk_x", url: "http://x.example/h" }).success,
      false,
    );
  });

  it("accept HTTPS URLs", () => {
    assert.equal(inputFor("create_webhook").safeParse({ url: "https://x.example/h" }).success, true);
  });
});

describe("workspace", () => {
  it("rejects a blank or over-long workspace name and accepts 80 characters", () => {
    const schema = inputFor("update_workspace");
    assert.equal(schema.safeParse({ name: "" }).success, false);
    assert.equal(schema.safeParse({ name: "a".repeat(81) }).success, false);
    assert.equal(schema.safeParse({ name: "a".repeat(80) }).success, true);
    assert.equal(schema.safeParse({ name: "North Studio" }).success, true);
  });

  it("requires at least one domain flag", () => {
    const schema = inputFor("update_workspace_domain");
    assert.equal(schema.safeParse({ domain: "acme.com" }).success, false);
    assert.equal(schema.safeParse({ domain: "acme.com", discoverable: false }).success, true);
    assert.equal(schema.safeParse({ domain: "acme.com", autoJoinEnabled: true }).success, true);
  });

  it("accepts the invitation status filter and rejects an unknown status", () => {
    const schema = inputFor("list_workspace_invitations");
    assert.equal(schema.safeParse({}).success, true);
    assert.equal(schema.safeParse({ status: "open" }).success, true);
    assert.equal(schema.safeParse({ status: "cancelled" }).success, false);
  });

  it("requires an invitation email and accepts a role", () => {
    const schema = inputFor("create_workspace_invitation");
    assert.equal(schema.safeParse({}).success, false);
    assert.equal(schema.safeParse({ email: "teammate@acme.com" }).success, true);
    assert.equal(schema.safeParse({ email: "teammate@acme.com", role: "MEMBER" }).success, true);
    assert.equal(schema.safeParse({ email: "teammate@acme.com", role: "owner" }).success, false);
  });

  it("requires a member email and a role to change a role", () => {
    assert.equal(inputFor("remove_workspace_member").safeParse({ email: "teammate@acme.com" }).success, true);
    assert.equal(inputFor("update_workspace_member").safeParse({ email: "teammate@acme.com" }).success, false);
    assert.equal(
      inputFor("update_workspace_member").safeParse({ email: "teammate@acme.com", role: "ADMIN" }).success,
      true,
    );
  });
});

describe("platform webhook page sizes", () => {
  it("caps list_events and list_webhook_deliveries at the upstream max of 100", () => {
    assert.equal(inputFor("list_events").safeParse({ limit: 100 }).success, true);
    assert.equal(inputFor("list_events").safeParse({ limit: 101 }).success, false);
    assert.equal(inputFor("list_webhook_deliveries").safeParse({ id: "oswhk_x", limit: 101 }).success, false);
    // Observability lists keep their larger cap.
    assert.equal(inputFor("list_syncs").safeParse({ from: FROM, to: "2026-08-02T00:00:00Z", limit: 500 }).success, true);
  });
});
