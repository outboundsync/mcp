import { createRequire } from "node:module";

// createRequire so the path resolves at runtime relative to the executing
// file — dist/ and src/ both sit one level below package.json. A static JSON
// import would break rootDir / bake the JSON into dist.
const require = createRequire(import.meta.url);

export const VERSION = (require("../package.json") as { version: string }).version;
