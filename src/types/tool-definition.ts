import type { ToolAnnotations } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { HttpMethod } from "../build-request.js";

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  method: HttpMethod;
  /** API v1 path relative to the base URL. `{id}` placeholders consume matching input fields. */
  path: string;
  inputSchema: z.ZodObject<z.ZodRawShape>;
  /** Standard Schema object (z.object) for structuredContent validation. */
  outputSchema: z.ZodObject<z.ZodRawShape>;
  /** Overrides the HTTP-method defaults (see create-mcp-server.ts). */
  annotations?: ToolAnnotations;
}
