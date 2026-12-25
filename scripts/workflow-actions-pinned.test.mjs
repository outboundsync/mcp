import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// Workflows hand actions repo write tokens and deploy secrets; a movable tag
// lets the action's owner change the code that runs with them.
const WORKFLOWS_DIR = fileURLToPath(new URL("../.github/workflows/", import.meta.url));
const USES_RE = /^\s*(?:-\s+)?uses:\s*["']?([^\s"'#]+)/;
const PINNED_RE = /^[^@\s]+@[0-9a-f]{40}$/;

function unpinnedUses() {
  const found = [];
  for (const file of readdirSync(WORKFLOWS_DIR)) {
    if (!/\.ya?ml$/.test(file)) continue;
    const lines = readFileSync(join(WORKFLOWS_DIR, file), "utf8").split("\n");
    lines.forEach((line, i) => {
      const ref = USES_RE.exec(line)?.[1];
      if (!ref || ref.startsWith("./") || ref.startsWith("docker://")) return;
      if (!PINNED_RE.test(ref)) found.push(`${file}:${i + 1} ${ref}`);
    });
  }
  return found;
}

describe("GitHub Actions workflows", () => {
  it("pin every third-party action to a full commit SHA", () => {
    assert.deepEqual(unpinnedUses(), []);
  });
});
