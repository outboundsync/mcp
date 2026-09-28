import { z } from "zod";

/**
 * Rebuild an output schema so that it can never withhold real API data.
 *
 * The MCP SDK hard-validates `structuredContent` against a tool's `outputSchema`
 * and, on any mismatch, replaces the whole result with a validation error — the
 * payload is discarded. This server is a thin proxy over an API it does not
 * version-lock against, and 19 of its routes are not in the published OpenAPI
 * document, so a strict schema turns any upstream drift into a broken tool.
 *
 * The permissive twin keeps the shape as documentation for the model while
 * degrading to pass-through instead of failure:
 *   - every object accepts unknown keys, at every depth (`.loose()`)
 *   - every property becomes optional and nullable (a field the API stops
 *     sending, or starts sending as null, still validates)
 *   - enums widen to `string` (a new upstream status value is not a failure)
 *
 * Inputs are deliberately left strict — we control what we send upstream.
 */
export function permissiveOutput<T extends z.ZodObject<z.ZodRawShape>>(
  schema: T,
): z.ZodObject<z.ZodRawShape> {
  return loosen(schema) as z.ZodObject<z.ZodRawShape>;
}

function loosen(schema: z.ZodType): z.ZodType {
  const def = schema._zod.def as { type: string; [key: string]: unknown };

  switch (def.type) {
    case "object": {
      const shape = def.shape as Record<string, z.ZodType>;
      const next: Record<string, z.ZodType> = {};
      for (const [key, value] of Object.entries(shape)) {
        next[key] = loosen(value).nullish();
      }
      return z.object(next).loose();
    }
    case "array":
      return z.array(loosen(def.element as z.ZodType));
    case "nullable":
    case "optional":
      // Re-wrapped by the caller via .nullish(); unwrap to avoid nesting.
      return loosen(def.innerType as z.ZodType);
    case "union":
      return z.union((def.options as z.ZodType[]).map(loosen) as [z.ZodType, z.ZodType]);
    case "enum": {
      // A value the API adds tomorrow must not break the tool today — but keep
      // the known values visible to the model, which reads them to branch.
      const values = Object.values(def.entries as Record<string, string>);
      return z.string().describe(`Known values: ${values.join(", ")}. New values may appear.`);
    }
    default:
      return schema;
  }
}
