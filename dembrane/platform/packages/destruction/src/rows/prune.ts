/**
 * Takes destroyed conversations out of stored JSON and text: their quotes, evidence and
 * links go, everything made from other conversations stays.
 */

/** The keys under which an entry of a list says what it is about. */
const ABOUT = [
  "conversationId",
  "conversation_id",
  "transcript",
  "scopeKey",
  "objectId",
  "revisionId",
  "relationId",
  "scopeId",
  "runId",
  "from",
  "to",
  "targetRevisionId",
  "pinnedRevisionId",
  "displayedRevisionId",
] as const;

const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const GONE = "deleted";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

const names = (text: string, ids: ReadonlySet<string>) =>
  (text.match(UUIDS) ?? []).some((x) => ids.has(x));

export const withoutIds = (text: string, ids: ReadonlySet<string>) =>
  text.replace(UUIDS, (x) => (ids.has(x) ? GONE : x));

/** A string that is nothing but the reference: an id, or `conversation:<id>`. */
const isReference = (v: unknown, refs: ReadonlySet<string>) =>
  typeof v === "string" && refs.has(v.replace(/^conversation:/, ""));

function isAbout(v: unknown, refs: ReadonlySet<string>): boolean {
  if (isReference(v, refs)) return true;
  if (!isRecord(v)) return false;
  return [v, v.source].some((x) => isRecord(x) && ABOUT.some((k) => isReference(x[k], refs)));
}

/**
 * `ids` are the destroyed conversations; `refs` is those and every row destroyed with them.
 * A list loses its entries about any of `refs`. Elsewhere only the conversations' ids go: a
 * field that holds just the id is dropped, an id inside other words becomes "deleted".
 */
export function prune(value: unknown, ids: ReadonlySet<string>, refs = ids): unknown {
  if (Array.isArray(value))
    return value.filter((v) => !isAbout(v, refs)).map((v) => prune(v, ids, refs));
  if (isRecord(value))
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k, v]) => !names(k, ids) && !isReference(v, ids))
        .map(([k, v]) => [k, prune(v, ids, refs)]),
    );
  return typeof value === "string" ? withoutIds(value, ids) : value;
}

/**
 * A report without its links to these conversations: a link keeps its words, a reference
 * mark and a bare address go. What the report says in its own words stays.
 */
export function uncite(text: string, ids: ReadonlySet<string>): string {
  const cleaned = text
    .replace(/!?\[([^[\]]*)\]\(([^()\s]*)\)/g, (all, words: string, url: string) =>
      names(url, ids) ? words : all,
    )
    .replace(/\[\[?[^[\]]*\]\]?/g, (all) => (names(all, ids) ? "" : all))
    .replace(/https?:\/\/[^\s<>()[\]"']+/g, (url) => (names(url, ids) ? "" : url));
  return withoutIds(cleaned, ids);
}
