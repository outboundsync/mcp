#!/usr/bin/env node
/**
 * Calendar-version release helper (YYYY.MM.DD.N, UTC).
 * Dry-run by default; pass --apply to write version files and CHANGELOG.md.
 */
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const CALVER_RE = /^(\d{4})\.(\d{2})\.(\d{2})\.(\d+)$/;
const CHANGELOG_MARKER = "<!-- calver-releases -->";

const VERSION_FILES = [
  "package.json",
  "server.json",
  ".cursor-plugin/plugin.json",
];

const apply = process.argv.includes("--apply");
const skipChangelog = process.argv.includes("--no-changelog");

function run(cmd, opts = {}) {
  return execSync(cmd, { encoding: "utf8", stdio: opts.silent ? "pipe" : "inherit", ...opts });
}

function runQuiet(cmd) {
  try {
    return run(cmd, { silent: true }).trim();
  } catch {
    return "";
  }
}

function todayUtcPrefix() {
  const d = new Date();
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}.${mo}.${day}`;
}

function listCalVerTags() {
  const out = runQuiet("git tag -l 'v[0-9]*' '20[0-9][0-9].*'");
  const tags = out ? out.split("\n").filter(Boolean) : [];
  const versions = tags.map((t) => t.replace(/^v/, ""));
  return versions.filter((v) => CALVER_RE.test(v));
}

function nextCalVer(existingVersions) {
  const prefix = todayUtcPrefix();
  let maxSeq = 0;
  for (const v of existingVersions) {
    const m = v.match(CALVER_RE);
    if (!m) continue;
    const dayPrefix = `${m[1]}.${m[2]}.${m[3]}`;
    if (dayPrefix === prefix) {
      maxSeq = Math.max(maxSeq, Number(m[4]));
    }
  }
  return `${prefix}.${maxSeq + 1}`;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function writeJson(path, data) {
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function setPackageLockVersion(version) {
  const lockPath = "package-lock.json";
  const lock = readJson(lockPath);
  lock.version = version;
  if (lock.packages?.[""]) {
    lock.packages[""].version = version;
  }
  writeJson(lockPath, lock);
}

function setVersionInArtifacts(version) {
  for (const file of VERSION_FILES) {
    const data = readJson(file);
    data.version = version;
    writeJson(file, data);
  }
  setPackageLockVersion(version);
}

function lastReleaseTag() {
  const tags = runQuiet("git tag -l 'v20*'").split("\n").filter(Boolean);
  if (tags.length === 0) return null;
  const sorted = tags
    .map((t) => ({ tag: t, v: t.replace(/^v/, "") }))
    .filter(({ v }) => CALVER_RE.test(v))
    .sort((a, b) => compareCalVer(a.v, b.v));
  return sorted.length > 0 ? sorted[sorted.length - 1].tag : null;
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

const CONVENTIONAL = /^(feat|fix|docs|chore|refactor|test|perf|ci|build)(\([^)]+\))?!?:\s*(.+)$/i;

function groupCommits(sinceTag) {
  const range = sinceTag ? `${sinceTag}..HEAD` : "HEAD";
  const log = runQuiet(`git log ${range} --pretty=format:%s`);
  if (!log) return {};
  const groups = {
    Features: [],
    Fixes: [],
    Other: [],
  };
  for (const line of log.split("\n")) {
    const subject = line.trim();
    if (!subject || subject.startsWith("chore(release):")) continue;
    const m = subject.match(CONVENTIONAL);
    if (!m) {
      groups.Other.push(subject);
      continue;
    }
    const type = m[1].toLowerCase();
    const text = m[3];
    if (type === "feat") groups.Features.push(text);
    else if (type === "fix") groups.Fixes.push(text);
    else groups.Other.push(subject);
  }
  return groups;
}

function formatChangelogSection(version, groups) {
  const date = new Date().toISOString().slice(0, 10);
  const lines = [`## ${version} — ${date}`, ""];
  for (const [heading, items] of Object.entries(groups)) {
    if (items.length === 0) continue;
    lines.push(`### ${heading}`, "");
    for (const item of items) {
      lines.push(`- ${item}`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}

function prependChangelog(version, groups) {
  const path = "CHANGELOG.md";
  let body;
  try {
    body = readFileSync(path, "utf8");
  } catch {
    body = `# Changelog\n\n${CHANGELOG_MARKER}\n\n`;
  }
  if (!body.includes(CHANGELOG_MARKER)) {
    body = body.trimEnd() + `\n\n${CHANGELOG_MARKER}\n\n`;
  }
  const section = formatChangelogSection(version, groups);
  const updated = body.replace(CHANGELOG_MARKER, `${CHANGELOG_MARKER}\n\n${section}`);
  writeFileSync(path, updated, "utf8");
}

function main() {
  const existing = listCalVerTags();
  const next = nextCalVer(existing);
  const current = readJson("package.json").version;

  console.log(`Current package.json version: ${current}`);
  console.log(`Next CalVer (UTC ${todayUtcPrefix()}): ${next}`);

  const sinceTag = lastReleaseTag();
  const groups = groupCommits(sinceTag);
  if (sinceTag) {
    console.log(`Commits since ${sinceTag}:`);
  } else {
    console.log("Commits (no prior CalVer tag):");
  }
  for (const [heading, items] of Object.entries(groups)) {
    if (items.length === 0) continue;
    console.log(`  ${heading}: ${items.length}`);
  }

  if (!apply) {
    console.log("\nDry run — no files changed. Pass --apply to bump version artifacts and CHANGELOG.");
    console.log(`GitHub release tag: v${next}`);
    return;
  }

  setVersionInArtifacts(next);
  run("node scripts/check-versions.mjs", { silent: false });

  if (!skipChangelog) {
    prependChangelog(next, groups);
  }

  console.log(`\nApplied version ${next} to release artifacts.`);
  console.log(`Commit with: chore(release): ${next}`);
  console.log(
    `On main, Release (CalVer) commits this bump, tags v${next}, and opens a GitHub Release after CI.`,
  );
  console.log(`Then deploy: fly deploy (https://mcp.outboundsync.com/health should show ${next})`);
}

main();
