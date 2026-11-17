#!/usr/bin/env node
/**
 * API coverage check: the MCP tool table (src/tools/index.ts) must match the
 * OutboundSync OpenAPI snapshot (api-sync/openapi.snapshot.json) one to one.
 *
 *   - every non-discovery operation has exactly one tool with the same METHOD
 *     and path (tool paths are relative to /api/v1);
 *   - that tool is named snake_case(operationId), or the grandfathered alias;
 *   - no tool exists without an operation.
 *
 * With no snapshot yet (before the first API sync run) it prints a notice and
 * exits 0. `--spec <file>` checks against another spec file instead, e.g. the
 * live spec the API sync workflow fetched.
 *
 * Run through tsx (it imports the TypeScript tool table): npm run check:api-coverage
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SNAPSHOT_PATH = "api-sync/openapi.snapshot.json";

/** Tool paths are relative to the API base URL (https://app.outboundsync.com/api/v1). */
export const API_PREFIX = "/api/v1";

const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

/** Discovery operations are not API surface: never wrapped as tools. */
export const DISCOVERY_OPERATIONS = new Set([
  "GET /health/live",
  "GET /health/ready",
  "GET /api/v1/openapi.json",
  "GET /api/v1/openapi.yaml",
]);

/**
 * Tool names are snake_case(operationId). These three predate the rule and are
 * kept exactly (renaming a tool breaks clients). New tools must follow the rule;
 * do not add entries here.
 */
export const TOOL_NAME_ALIASES = Object.freeze({
  getRequestMetrics: "get_requests_metrics",
  getSyncMetrics: "get_syncs_metrics",
  listDestinationReplyRelays: "list_reply_relays",
});

/** camelCase / PascalCase operationId -> snake_case (getOpenApiJSON -> get_open_api_json). */
export function snakeCase(operationId) {
  return operationId
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

export function expectedToolName(operationId) {
  return Object.hasOwn(TOOL_NAME_ALIASES, operationId)
    ? TOOL_NAME_ALIASES[operationId]
    : snakeCase(operationId);
}

/** Every `paths.*.<method>` operation in the spec (path-level `parameters` etc. ignored). */
export function specOperations(spec) {
  const ops = [];
  for (const [path, item] of Object.entries(spec?.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const op = item?.[method];
      if (!op) continue;
      const key = `${method.toUpperCase()} ${path}`;
      ops.push({ key, method: method.toUpperCase(), path, operationId: op.operationId, discovery: DISCOVERY_OPERATIONS.has(key) });
    }
  }
  return ops;
}

/** Returns a list of human-readable problems; empty means the tool table matches the spec. */
export function checkApiCoverage(spec, tools) {
  const problems = [];
  const ops = specOperations(spec);
  if (ops.length === 0) problems.push("The spec has no operations under `paths`.");

  const toolsByKey = new Map();
  const seenNames = new Map();
  for (const tool of tools) {
    const key = `${String(tool.method).toUpperCase()} ${API_PREFIX}${tool.path}`;
    if (!toolsByKey.has(key)) toolsByKey.set(key, []);
    toolsByKey.get(key).push(tool);
    if (seenNames.has(tool.name)) problems.push(`Duplicate tool name \`${tool.name}\`.`);
    seenNames.set(tool.name, key);
  }

  const opKeys = new Set();
  for (const op of ops) {
    opKeys.add(op.key);
    const matches = toolsByKey.get(op.key) ?? [];
    if (op.discovery) {
      for (const tool of matches) {
        problems.push(`Tool \`${tool.name}\` wraps discovery operation ${op.key}; discovery operations must not be tools.`);
      }
      continue;
    }
    if (!op.operationId) {
      problems.push(`Operation ${op.key} has no operationId, so its tool name cannot be derived.`);
    }
    if (!op.path.startsWith(`${API_PREFIX}/`)) {
      problems.push(`Operation ${op.key} is outside ${API_PREFIX}; tool paths are relative to ${API_PREFIX}, so it cannot be wrapped as-is.`);
      continue;
    }
    const expected = op.operationId ? expectedToolName(op.operationId) : undefined;
    if (matches.length === 0) {
      problems.push(
        `Missing tool for ${op.key} (operationId \`${op.operationId}\`)` +
          (expected ? `: expected \`${expected}\` with method ${op.method} and path \`${op.path.slice(API_PREFIX.length)}\`.` : "."),
      );
      continue;
    }
    if (matches.length > 1) {
      problems.push(`${op.key} is wrapped by ${matches.length} tools (${matches.map((t) => `\`${t.name}\``).join(", ")}); expected exactly one.`);
    }
    if (expected) {
      for (const tool of matches) {
        if (tool.name !== expected) {
          problems.push(`Tool \`${tool.name}\` wraps ${op.key} (operationId \`${op.operationId}\`) but should be named \`${expected}\`.`);
        }
      }
    }
  }

  for (const [key, matches] of toolsByKey) {
    if (opKeys.has(key)) continue;
    for (const tool of matches) {
      problems.push(`Tool \`${tool.name}\` (${key}) has no matching operation in the spec. Remove it, or fix its method/path.`);
    }
  }
  return problems;
}

function parseArgs(argv) {
  const args = { spec: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--spec") args.spec = argv[++i];
    else if (argv[i].startsWith("--spec=")) args.spec = argv[i].slice("--spec=".length);
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const specPath = args.spec ?? join(ROOT, SNAPSHOT_PATH);
  if (!args.spec && !existsSync(specPath)) {
    console.log(
      `::notice title=API coverage check skipped::No ${SNAPSHOT_PATH} yet. The first "API sync" workflow run adds it; until then the tool table is not checked against the OpenAPI spec.`,
    );
    return 0;
  }
  const rel = relative(process.cwd(), specPath);
  const label = rel && !rel.startsWith("..") ? rel : specPath;
  let spec;
  try {
    spec = JSON.parse(readFileSync(specPath, "utf8"));
  } catch (err) {
    console.log(`::error title=API coverage check::Cannot read ${label}: ${err.message}`);
    return 1;
  }

  const { allTools } = await import(pathToFileURL(join(ROOT, "src/tools/index.ts")).href);
  const problems = checkApiCoverage(spec, allTools);
  const opCount = specOperations(spec).filter((op) => !op.discovery).length;
  if (problems.length === 0) {
    console.log(`API coverage OK: ${allTools.length} tools match the ${opCount} non-discovery operations in ${label}.`);
    return 0;
  }
  for (const problem of problems) console.log(`::error title=API coverage::${problem}`);
  console.log(`API coverage failed: ${problems.length} problem(s) between src/tools/index.ts and ${label}.`);
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
