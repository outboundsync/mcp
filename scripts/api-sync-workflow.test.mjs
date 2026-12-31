import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { hasKey, keyPieces } from "./check-agent-output.mjs";

// The agent step holds the Cursor key. Nothing the agent writes may run while a
// step can see that key, and the key must not leave in the patch (OS-2550).
const workflow = readFileSync(new URL("../.github/workflows/api-sync.yml", import.meta.url), "utf8");
const CHECKER = fileURLToPath(new URL("./check-agent-output.mjs", import.meta.url));

const steps = workflow
  .split(/\n(?= {6}- (?:name|uses):)/)
  .slice(1)
  .map((text) => ({ name: /name: (.+)/.exec(text)?.[1] ?? "", code: text.replace(/^\s*#.*$/gm, "") }));
const indexOf = (name) => {
  const i = steps.findIndex((step) => step.name.startsWith(name));
  assert.ok(i >= 0, `api-sync.yml has no "${name}" step; update this test`);
  return i;
};
const withKey = steps.filter((step) => /CURSOR_API_KEY: \$\{\{ secrets\.CURSOR_API_KEY \}\}/.test(step.code));

describe("API sync workflow", () => {
  it("gives the key to the agent and the leak check only", () => {
    assert.equal(withKey.length, 2);
    assert.equal(steps.indexOf(withKey[0]), indexOf("Update the "));
    assert.equal(steps.indexOf(withKey[1]), indexOf("Stop if the Cursor key leaked"));
    assert.doesNotMatch(workflow.slice(0, workflow.indexOf("\njobs:")), /secrets\./);
  });

  it("runs no repo code in a step that holds the key", () => {
    for (const { name, code } of withKey) assert.doesNotMatch(code, /\b(?:npm|npx|tsx|tsc)\b|node (?:scripts|src|test|dist)\//, name);
  });

  it("runs agent-written code only after the leak check, which can stop the run", () => {
    const agent = indexOf("Update the ");
    const guard = indexOf("Stop if the Cursor key leaked");
    assert.ok(indexOf("Keep only the agent's") < guard);
    assert.ok(guard < indexOf("Run the repo checks"));
    for (const { name, code } of steps.slice(agent, guard)) assert.doesNotMatch(code, /\b(?:npm|npx|tsx|tsc|node)\b/, name);
    assert.doesNotMatch(steps[guard].code, /continue-on-error/);
    // Nothing the agent hid in an ignored path (node_modules included) survives.
    assert.match(steps[indexOf("Keep only the agent's")].code, /git clean -ffdXq/);
    assert.equal(indexOf("Reinstall dependencies"), guard + 1);
  });

  it("gives the agent no shell, web or MCP access", () => {
    const json = /<<'JSON'\n([\s\S]+?)\n\s+JSON\n/.exec(workflow)?.[1];
    const { allow, deny } = JSON.parse(json).permissions;
    assert.deepEqual(allow.filter((rule) => !/^(?:Read|Write)\(/.test(rule)), []);
    for (const rule of ["Shell(*)", "WebFetch(*)", "Mcp(*:*)", "Read(/proc/**)"]) assert.ok(deny.includes(rule), rule);
  });

  it("installs a fixed Cursor CLI version and checks its hash", () => {
    assert.doesNotMatch(workflow.replace(/^\s*#.*$/gm, ""), /cursor\.com\/install|\|\s*(?:ba)?sh\b/);
    assert.match(workflow, /^ {2}CURSOR_CLI_SHA256: [0-9a-f]{64}$/m);
    assert.match(steps[indexOf("Install Cursor CLI")].code, /CURSOR_CLI_SHA256 .*\| sha256sum -c -/);
    assert.match(steps[indexOf("Update the ")].code, /agent --disable-auto-update -p/);
  });
});

describe("check-agent-output", () => {
  const KEY = "crsr_0123456789abcdefFEDCBA9876543210zyxwvutsrqponmlk";
  const pieces = keyPieces(KEY);
  const dirs = [];
  after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  function run(change, notes = "Summary: nothing.") {
    const dir = mkdtempSync(join(tmpdir(), "agent-output-"));
    dirs.push(dir);
    const repo = join(dir, "repo");
    mkdirSync(repo);
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo });
    git("init", "-q");
    writeFileSync(join(repo, "a.ts"), "export {};\n");
    git("add", ".");
    git("commit", "-qm", "x");
    change(repo);
    writeFileSync(join(dir, "notes.md"), notes);
    const result = spawnSync(process.execPath, [CHECKER, join(dir, "notes.md")], {
      cwd: repo,
      env: { ...process.env, CURSOR_API_KEY: KEY },
      encoding: "utf8",
    });
    assert.ok(!(result.stdout + result.stderr).includes(KEY), "the checker printed the key");
    return result;
  }

  it("finds the key plain, reversed, hex or base64, at any offset, whole or in part", () => {
    const reversed = [...KEY].reverse().join("");
    for (const text of [KEY, KEY.slice(8, 30), reversed, Buffer.from(KEY).toString("hex").toUpperCase(), `"${KEY.slice(0, 9)}" +\n  "${KEY.slice(9)}"`]) {
      assert.ok(hasKey(`x ${text} y`, pieces), text);
    }
    for (const prefix of ["", "a", "ab", "abc"]) {
      for (const encoding of ["base64", "base64url"]) assert.ok(hasKey(Buffer.from(`${prefix}${KEY}zz`).toString(encoding), pieces), prefix);
    }
  });

  it("passes ordinary edits", () => {
    const result = run((repo) => writeFileSync(join(repo, "a.ts"), readFileSync(CHECKER)));
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });

  it("fails on the key in a changed file, a new file with a space in its name, a file name or the message", () => {
    for (const result of [
      run((repo) => writeFileSync(join(repo, "a.ts"), `// ${KEY}\n`)),
      run((repo) => writeFileSync(join(repo, "b c.ts"), Buffer.from(KEY).toString("base64"))),
      run((repo) => writeFileSync(join(repo, `${KEY}.ts`), "")),
      run(() => {}, `Summary: ${KEY}`),
    ]) {
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, /contains the key/);
    }
  });

  it("fails on the key in a file that .gitignore hides", () => {
    const result = run((repo) => {
      writeFileSync(join(repo, ".gitignore"), "*.log\n");
      writeFileSync(join(repo, "hidden.log"), KEY);
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /hidden\.log/);
  });

  it("fails on a symlink", () => {
    assert.equal(run((repo) => symlinkSync("/etc/hosts", join(repo, "link.ts"))).status, 1);
  });

  it("refuses to run without a key", () => {
    assert.throws(() => keyPieces(""), /missing or too short/);
  });
});
