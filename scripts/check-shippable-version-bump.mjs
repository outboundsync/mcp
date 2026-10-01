#!/usr/bin/env node
/**
 * On PRs: shippable diffs must bump package.json CalVer (or legacy → CalVer).
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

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

function run(cmd) {
  return execSync(cmd, { encoding: "utf8" }).trim();
}

function parseArgs() {
  const baseIdx = process.argv.indexOf("--base");
  const base = baseIdx >= 0 ? process.argv[baseIdx + 1] : "origin/main";
  return { base };
}

function changedFiles(base) {
  try {
    run(`git fetch origin ${base.replace(/^origin\//, "")} --depth=1 2>/dev/null || true`);
  } catch {
    // local-only
  }
  let out = "";
  try {
    out = run(`git diff --name-only ${base}...HEAD`);
  } catch {
    // Shallow clones or missing merge base — fall back to two-dot diff.
    out = run(`git diff --name-only ${base} HEAD`);
  }
  return out ? out.split("\n").filter(Boolean) : [];
}

function isShippable(path) {
  return SHIPPABLE_PREFIXES.some((p) => path === p || path.startsWith(p));
}

function versionAtRef(ref) {
  const raw = run(`git show ${ref}:package.json`);
  return JSON.parse(raw).version;
}

function compareVersion(a, b) {
  const pa = a.match(CALVER_RE);
  const pb = b.match(CALVER_RE);
  if (pa && pb) {
    for (let i = 1; i <= 4; i++) {
      const na = Number(pa[i]);
      const nb = Number(pb[i]);
      if (na !== nb) return na - nb;
    }
    return 0;
  }
  return a !== b ? 1 : 0;
}

function main() {
  const { base } = parseArgs();
  const files = changedFiles(base);
  const shippable = files.filter(isShippable);

  if (shippable.length === 0) {
    console.log("No shippable paths changed — version bump not required.");
    return;
  }

  let baseVersion;
  try {
    baseVersion = versionAtRef(base);
  } catch {
    console.log(`Could not read package.json at ${base} — skipping shippable version check.`);
    return;
  }

  const headVersion = JSON.parse(readFileSync("package.json", "utf8")).version;

  if (compareVersion(headVersion, baseVersion) <= 0) {
    console.error("Shippable files changed but release version was not bumped.");
    console.error(`  base (${base}): ${baseVersion}`);
    console.error(`  HEAD: ${headVersion}`);
    console.error("  Run: npm run release:apply — then commit the version bump.");
    console.error("  Shippable paths touched:");
    for (const f of shippable) console.error(`    ${f}`);
    process.exit(1);
  }

  console.log(
    `Shippable changes OK — version ${baseVersion} → ${headVersion} (${shippable.length} path(s)).`,
  );
}

main();
