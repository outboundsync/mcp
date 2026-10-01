// The release version is duplicated across three published artifacts.
// A mismatch ships a server whose registry listing disagrees with its own /health.
import { readFileSync } from "node:fs";

const files = ["package.json", "server.json", ".cursor-plugin/plugin.json"];
const seen = files.map((file) => [file, JSON.parse(readFileSync(file, "utf8")).version]);

const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
seen.push(["package-lock.json (root)", lock.version]);
if (lock.packages?.[""]?.version) {
  seen.push(["package-lock.json (packages[\"\"])", lock.packages[""].version]);
}

const versions = new Set(seen.map(([, version]) => version));

if (versions.size !== 1) {
  console.error("Version mismatch across release artifacts:");
  for (const [file, version] of seen) console.error(`  ${file}: ${version}`);
  process.exit(1);
}
console.log(`version ${seen[0][1]} consistent across ${seen.length} version fields`);
