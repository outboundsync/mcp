import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { substitutePath, toQueryString } from "./build-request.js";

describe("substitutePath", () => {
  it("replaces placeholders and leaves remaining args", () => {
    const result = substitutePath("/destinations/{id}/deliveries/{deliveryId}/replay", {
      id: 9,
      deliveryId: 12,
      extra: "nope",
    });
    assert.equal(result.path, "/destinations/9/deliveries/12/replay");
    assert.deepEqual(result.rest, { extra: "nope" });
  });

  it("omits undefined args from rest", () => {
    const result = substitutePath("/syncs", { from: "a", to: "b", cursor: undefined });
    assert.equal(result.path, "/syncs");
    assert.deepEqual(result.rest, { from: "a", to: "b" });
  });
});

describe("toQueryString", () => {
  it("repeats array values and stringifies booleans", () => {
    assert.equal(
      toQueryString({ profileUrl: ["https://x.com/a", "https://linkedin.com/in/b"], delivered: true }),
      "?profileUrl=https%3A%2F%2Fx.com%2Fa&profileUrl=https%3A%2F%2Flinkedin.com%2Fin%2Fb&delivered=true",
    );
  });
});
