#!/usr/bin/env node
/**
 * Decide whether main needs an automated CalVer release after CI.
 * Used by .github/workflows/release-calver.yml (not PR checks).
 *
 * Exit 0 + prints "proceed=true"  — run release:apply, commit, tag
 * Exit 0 + prints "proceed=false" — skip (not an error)
 * Exit 1 — unexpected failure
 */
import { execSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

const CALVER_RE = /^(\d{4})\.(\d{2})\.(\d{2})\.(\d+)$/;

const SHIPPABLE_PREFIXES = [
  "src/",
  "Dockerfile",
  "fly.toml",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "tsconfig.build.json",
];

const VERSION_ONLY = new Set([
  "package.json",
  "package-lock.json",
  "server.json",
  ".cursor-plugin/plugin.json",
  "CHANGELOG.md",
]);

function run(cmd) {
  return execSync(cmd, { encoding: "utf8" }).trim();
}

function runQuiet(cmd) {
  try {
    return run(cmd);
  } catch {
    return "";
  }
}

function compareCalVer(a, b) {
  const pa = a.match(CALVER_RE);
  const pb = b.match(CALVER_RE);
  if (!pa || !pb) return a.localeCompare(b);
  for (let i = 1; i <= 4; i++) {
    const na = Number(pa[i]);
    const nb = Number(pb[i]);
    if (na !== nb) return na - nb;
  }
  return 0;
}

function isShippable(path) {
  return SHIPPABLE_PREFIXES.some((p) => path === p || path.startsWith(p));
}

function lastCalVerTag() {
  const tags = runQuiet("git tag -l 'v20*'")
    .split("\n")
    .filter(Boolean)
    .map((t) => ({ tag: t, v: t.replace(/^v/, "") }))
    .filter(({ v }) => CALVER_RE.test(v))
    .sort((a, b) => compareCalVer(a.v, b.v));
  return tags.length > 0 ? tags[tags.length - 1] : null;
}

function tagExists(tag) {
  return runQuiet(`git rev-parse -q --verify "refs/tags/${tag}^{commit}"`) !== "";
}

function changedFilesSince(ref) {
  const range = ref ? `${ref}..HEAD` : "4b825dc642cb6eb9a060e54bf8d69288fbee4904..HEAD";
  const out = runQuiet(`git diff --name-only ${range}`);
  return out ? out.split("\n").filter(Boolean) : [];
}

function emit(result) {
  const out = process.env.GITHUB_OUTPUT;
  if (out) {
    for (const [k, v] of Object.entries(result)) {
      appendFileSync(out, `${k}=${v}\n`);
    }
  }
  for (const [k, v] of Object.entries(result)) {
    console.log(`${k}=${v}`);
  }
}

function main() {
  const current = JSON.parse(readFileSync("package.json", "utf8")).version;
  if (!CALVER_RE.test(current)) {
    emit({ proceed: "false", reason: "package.json is not CalVer" });
    return;
  }

  const last = lastCalVerTag();
  const lastVersion = last ? last.v : null;

  if (last && tagExists(`v${current}`) && compareCalVer(current, lastVersion) === 0) {
    const count = Number(runQuiet(`git rev-list --count ${last.tag}..HEAD`) || "0");
    if (count === 0) {
      emit({ proceed: "false", reason: "no commits since last release tag" });
      return;
    }
  }

  if (lastVersion && compareCalVer(current, lastVersion) > 0 && !tagExists(`v${current}`)) {
    emit({ proceed: "true", mode: "tag_existing", version: current });
    return;
  }

  const files = changedFilesSince(last?.tag ?? null);
  if (files.length === 0 && last) {
    emit({ proceed: "false", reason: "no file changes since last release tag" });
    return;
  }

  const shippable = files.filter(isShippable);
  const nonVersionShippable = shippable.filter((f) => !VERSION_ONLY.has(f));

  if (nonVersionShippable.length === 0) {
    emit({ proceed: "false", reason: "only version or changelog since last tag" });
    return;
  }

  emit({ proceed: "true", mode: "bump" });
}

try {
  main();
} catch (err) {
  console.error(err);
  process.exit(1);
}
