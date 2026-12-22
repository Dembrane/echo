/**
 * Postgres cannot hold U+0000 in text. A json column stores the escape `\u0000` as written,
 * but the row then fails wherever it is cast to jsonb or read as text (`->>`, the analysis
 * guard triggers), with "unsupported Unicode escape sequence". Model output and pasted
 * text sometimes carry the character, so JSON bound for the database drops it.
 */
const NUL = "\u0000";

const clean = (s: string) => (s.includes(NUL) ? s.replaceAll(NUL, "") : s);

function isPlain(v: object): boolean {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * The value with U+0000 removed from every string and key of its arrays and plain objects.
 * Other objects (dates, values with their own toJSON) are kept as they are. Use it where a
 * value is hashed before it is stored, so the hash is of what the row will hold.
 */
export function withoutNul<T>(value: T): T {
  if (typeof value === "string") return clean(value) as T;
  if (Array.isArray(value)) return value.map(withoutNul) as T;
  if (value && typeof value === "object" && isPlain(value))
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [clean(k), withoutNul(v)]),
    ) as T;
  return value;
}

/** JSON.stringify for a json or jsonb parameter: null stays null, U+0000 is dropped. */
export function jsonText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return JSON.stringify(value, (_key, v) => {
    if (typeof v === "string") return clean(v);
    if (
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      Object.keys(v).some((k) => k.includes(NUL))
    )
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [clean(k), x]));
    return v;
  });
}
