export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

export function omitUndefined(
  args: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Replace `{id}` segments; remaining args are query (GET/DELETE) or JSON body (POST/PATCH). */
export function substitutePath(
  template: string,
  args: Record<string, unknown>,
): { path: string; rest: Record<string, unknown> } {
  const rest = omitUndefined({ ...args });
  const path = template.replace(PLACEHOLDER, (_match, key: string) => {
    const value = rest[key];
    delete rest[key];
    if (value === undefined || value === null || value === "") {
      throw new Error(`Missing path parameter "${key}"`);
    }
    return encodeURIComponent(String(value));
  });
  return { path, rest };
}

export function toQueryString(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(omitUndefined(params))) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null) search.append(key, String(item));
      }
      continue;
    }
    if (typeof value === "boolean") {
      search.set(key, value ? "true" : "false");
      continue;
    }
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded.length > 0 ? `?${encoded}` : "";
}

export function isEmptyRecord(value: Record<string, unknown>): boolean {
  return Object.keys(value).length === 0;
}
