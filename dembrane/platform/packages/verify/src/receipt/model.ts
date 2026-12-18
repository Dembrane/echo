/**
 * The receipt: one conversation_artifact row (key "receipt") whose `receipt` column holds
 * every card with its version history. Everything here is pure: the routes in
 * receipt/service.ts read the row, run these under the row lock, and write the result.
 */
import { popcornShared } from "@dembrane/analysis";
import type { Translate } from "@dembrane/i18n";
import {
  isReceiptKind,
  orderedHostCards,
  type PortalCardSettings,
  RECEIPT_KINDS,
  type ReceiptKind,
  type ReceiptTemplate,
} from "@dembrane/projects";

export { RECEIPT_KINDS, type ReceiptKind };

// ── constants ────────────────────────────────────────────────────────

/** New audio needed before a block is refreshed. */
export const REFRESH_MIN_NEW_MS = 20_000;
/** Below this, title and demographics also get audio. */
export const TEXT_MIN_CHARS = 200;
/** Asked of the fast popcorn pass. */
export const FAST_POPCORN_MAX = 8;
/** Popcorns per receipt. */
export const POPCORN_MAX = 40;
/** A running upgrade older than this can be claimed again. */
export const UPGRADE_STALE_MS = 90_000;
/** A `revising_at` older than this counts as not set. */
export const REVISE_STALE_MS = 90_000;
/** Title length in code points. */
export const TITLE_MAX = 60;
/** The most versions an item keeps: rev 1 and the newest. */
export const HISTORY_MAX = 50;
/** A popcorn phrase longer than this many words is skipped. */
export const POPCORN_MAX_WORDS = 21;
/** A failed upgrade is tried again until this many attempts were made for one fast pass. */
export const UPGRADE_MAX_ATTEMPTS = 2;
/** The line that ends a summary answer's list and starts its left-out points. */
export const LEFT_OUT_MARK = "---LEFT_OUT---";
/** Left-out points kept on a summary. */
export const LEFT_OUT_MAX = 5;
/** Approvals that unlock Finish on their own. */
export const UNLOCK_APPROVALS = 3;
/** Decided cards (approved or dropped) that unlock Finish once every block is written. */
export const UNLOCK_DECIDED = 3;

export const RECEIPT_KEY = "receipt";

// ── types ────────────────────────────────────────────────────────────

export type ItemStatus = "pending" | "approved" | "dropped";
export type VersionSource = "ai_fast" | "ai_pro" | "voice_revise" | "manual_edit";
export interface DemographicRow {
  key: string;
  label: string;
  value: string;
}

export interface TextSnapshot {
  text: string;
}
/**
 * A summary's wording. `left_out`: points heard but not in the summary, shown on the card
 * for reference only; never rendered into the approved markdown. Absent when there are none.
 */
export interface SummarySnapshot extends TextSnapshot {
  left_out?: string[];
}
export interface PopcornSnapshot {
  phrase: string;
  kind: ReceiptKind;
  quote: string | null;
}
export interface RowsSnapshot {
  rows: DemographicRow[];
}
export type Snapshot = TextSnapshot | SummarySnapshot | PopcornSnapshot | RowsSnapshot;

/** One version of an item. `history` is append-only, kept to HISTORY_MAX entries. */
export interface ItemVersion<S> {
  /** 1 for the first version, +1 for each later one. */
  rev: number;
  at: string;
  source: VersionSource;
  /** The wording as stored: after shaping, after redaction. */
  snapshot: S;
  /** voice_revise only, on the portal's clock. */
  feedback_window?: { from: string; until: string };
}

interface ItemBase<S> {
  id: string;
  status: ItemStatus;
  /** Time of the last approve or drop. */
  decided_at: string | null;
  /** Set once, when the portal takes the item for display. */
  shown_at: string | null;
  /** Set while a voice rewrite runs. */
  revising_at: string | null;
  /** Always history[history.length - 1].rev. */
  rev: number;
  history: ItemVersion<S>[];
}

export type TitleItem = ItemBase<TextSnapshot> & { block: "title"; text: string };
export type SummaryItem = ItemBase<SummarySnapshot> & {
  block: "summary";
  topic_key: string;
  label: string;
  text: string;
  left_out?: string[];
};
export type DemographicsItem = ItemBase<RowsSnapshot> & {
  block: "demographics";
  label?: string;
  rows: DemographicRow[];
};
export type PopcornItem = ItemBase<PopcornSnapshot> & {
  block: "popcorn";
  phrase: string;
  kind: ReceiptKind;
  quote: string | null;
  /** 1 is the strongest. */
  importance_rank: number;
};
export type ReceiptItem = TitleItem | SummaryItem | DemographicsItem | PopcornItem;

type SnapshotOf<T extends ReceiptItem> = T extends ItemBase<infer S> ? S : never;

export interface PlanEntry {
  /**
   * "title", "summary", "demographics", "popcorns". A receipt created before v2 holds one
   * "summary:<topic_key>" entry per selected topic in place of "summary".
   */
  id: string;
  block: "title" | "summary" | "demographics" | "popcorns";
  /** A linked review uses the stable question UUID as its plan and item id. */
  source?: "points" | "answer" | "fields";
  fields?: { key: string; label: string }[];
  /** Only on a "summary:<topic_key>" entry of a receipt created before v2. */
  topic_key?: string;
  /** Only on a "summary:<topic_key>" entry: the topic's label in the project language. */
  label?: string;
}

export type UpgradeState = "running" | "done" | "skipped" | "failed";
export type UpgradeReason =
  | "ai_unavailable"
  | "finished"
  | "rate_limited"
  | "nothing_to_upgrade"
  | "model_failed";

export interface Receipt {
  v: 1;
  /** +1 on every write, so the portal can tell which view is newer. */
  seq: number;
  started_at: string;
  preparing?: boolean;
  /** Resolved once, when the receipt is created. */
  plan: PlanEntry[];
  /** Plan id -> last pass. */
  blocks: Record<
    string,
    { at: string; last_chunk_at: string | null; evidence?: string; provisional?: boolean }
  >;
  upgrade: {
    state: UpgradeState;
    /** The fast popcorn pass this upgrade belongs to. */
    last_chunk_at: string | null;
    started_at: string;
    finished_at: string | null;
    attempts: number;
    reason?: UpgradeReason;
  } | null;
  /** The next popcorn id number; starts at 1, only goes up. */
  next_popcorn: number;
  /** When Finish unlocked; never cleared. */
  unlocked_at: string | null;
  items: ReceiptItem[];
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An item as the portal gets it: no history, and `block` still narrows. */
export type ReceiptItemView = DistributiveOmit<ReceiptItem, "history"> & {
  last_source: VersionSource;
  /** The wording before the last change, only when that change was a voice rewrite. */
  previous: Snapshot | null;
};

export interface ReceiptView {
  /** Final start only. Drafts that already cover the last answer, in plan order. */
  ready_blocks?: string[];
  preparing?: boolean;
  artifact_id: string;
  conversation_id: string;
  seq: number;
  plan: PlanEntry[];
  /** Prepared plan ids during Talk, then only those ready for review. */
  blocks: string[];
  /** Deck order. */
  items: ReceiptItemView[];
  upgrade: { state: UpgradeState | null; due: boolean };
  finish_unlocked: boolean;
  title_max: typeof TITLE_MAX;
  /** conversation.landscape_status, read only. */
  landscape_status: string | null;
}

/** One approved card as a read-only share shows it. */
export type SharedReceiptItem =
  | { id: string; block: "title"; text: string }
  | { id: string; block: "summary"; label: string; text: string }
  | { id: string; block: "popcorn"; phrase: string; kind: ReceiptKind; quote: string | null };

/** What the read-only share route answers. No ids, revisions, statuses or history. */
export interface SharedReceiptView {
  map_enabled?: boolean;
  /** Approved only, deck order, never "demographics". */
  items: SharedReceiptItem[];
  /** The approved markdown without who took part. */
  markdown: string;
  /** The row's approved_at. */
  checked_at: string | null;
  /** The project's language. */
  language: string | null;
}

// ── small helpers ────────────────────────────────────────────────────

const codePoints = (s: string) => [...s].length;
const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
/** Lowercased with whitespace collapsed: how phrases and quotes are compared. */
const fold = (s: string) => collapse(s).toLowerCase();
const ms = (iso: string) => Date.parse(iso);
const popcornNumber = (id: string) => Number(id.slice(1));

/** `s` cut to at most `max` code points, at a word boundary when there is one. */
export function cutAtWord(s: string, max: number): string {
  const chars = [...s];
  if (chars.length <= max) return s;
  const head = chars.slice(0, max).join("");
  if (/\s/.test(chars[max] ?? "")) return head.trimEnd();
  const lastSpace = head.search(/\s\S*$/);
  return (lastSpace > 0 ? head.slice(0, lastSpace) : head).trimEnd();
}

// ── versions ─────────────────────────────────────────────────────────

/** The item's current wording, in the shape its history stores. */
export function snapshotOf(item: ReceiptItem): Snapshot {
  switch (item.block) {
    case "title":
      return { text: item.text };
    case "summary":
      return summarySnapshot(item.text, item.left_out);
    case "demographics":
      return { rows: item.rows.map((r) => ({ key: r.key, label: r.label, value: r.value })) };
    case "popcorn":
      return { phrase: item.phrase, kind: item.kind, quote: item.quote };
  }
}

/** `{ text }`, with `left_out` only when it holds a point. */
const summarySnapshot = (text: string, leftOut?: readonly string[]): SummarySnapshot =>
  leftOut?.length ? { text, left_out: [...leftOut] } : { text };

const canonical = (s: Snapshot): string => {
  if ("text" in s)
    return JSON.stringify("left_out" in s && s.left_out?.length ? [s.text, s.left_out] : [s.text]);
  if ("rows" in s) return JSON.stringify(s.rows.map((r) => [r.key, r.label, r.value]));
  return JSON.stringify([s.phrase, s.kind, s.quote]);
};

export const sameSnapshot = (a: Snapshot, b: Snapshot): boolean => canonical(a) === canonical(b);

/**
 * The only way wording changes: one history entry with `rev = item.rev + 1`, the snapshot
 * copied onto the item. Returns a new item; the input is not changed.
 */
export function applyVersion<T extends ReceiptItem>(
  item: T,
  source: VersionSource,
  snapshot: SnapshotOf<T>,
  at: string,
  feedbackWindow?: { from: string; until: string },
): T {
  const clean = ownSnapshot(item.block, snapshot);
  const rev = item.rev + 1;
  const entry: ItemVersion<Snapshot> = feedbackWindow
    ? { rev, at, source, snapshot: clean, feedback_window: feedbackWindow }
    : { rev, at, source, snapshot: clean };
  const history = [...item.history, entry];
  // The first version and the newest ones: typed edits never stop, the row stays bounded.
  if (history.length > HISTORY_MAX) history.splice(1, history.length - HISTORY_MAX);
  const next = { ...item, ...clean, rev, history };
  // A summary version without left-out points clears the item's.
  if (next.block === "summary" && !("left_out" in clean)) delete next.left_out;
  return next;
}

/** Only the wording fields of the item's block; a snapshot of another block's shape throws. */
function ownSnapshot(block: ReceiptItem["block"], s: Snapshot): Snapshot {
  if (block === "title" && "text" in s) return { text: s.text };
  if (block === "summary" && "text" in s)
    return summarySnapshot(s.text, "left_out" in s ? s.left_out : undefined);
  if (block === "demographics" && "rows" in s)
    return { rows: s.rows.map((r) => ({ key: r.key, label: r.label, value: r.value })) };
  if (block === "popcorn" && "phrase" in s)
    return { phrase: s.phrase, kind: s.kind, quote: s.quote };
  throw new Error(`a ${block} item cannot take this snapshot`);
}

const firstVersion = <S>(source: VersionSource, snapshot: S, at: string) => ({
  status: "pending" as const,
  decided_at: null,
  shown_at: null,
  revising_at: null,
  rev: 1,
  history: [{ rev: 1, at, source, snapshot }],
});

export const newTitleItem = (text: string, source: VersionSource, at: string): TitleItem => ({
  id: "title",
  block: "title",
  text,
  ...firstVersion(source, { text }, at),
});

/**
 * `id` is the plan entry's: "summary", or "summary:<topic_key>" on a receipt created before
 * v2. `topicKey` is "" for the composed summary.
 */
export const newSummaryItem = (
  id: string,
  topicKey: string,
  label: string,
  text: string,
  source: VersionSource,
  at: string,
  leftOut: readonly string[] = [],
): SummaryItem => {
  const snapshot = summarySnapshot(text, leftOut);
  return {
    id,
    block: "summary",
    topic_key: topicKey,
    label,
    ...snapshot,
    ...firstVersion(source, snapshot, at),
  };
};

export const newDemographicsItem = (
  rows: DemographicRow[],
  source: VersionSource,
  at: string,
): DemographicsItem => ({
  id: "demographics",
  block: "demographics",
  rows,
  ...firstVersion(source, { rows }, at),
});

export const newPopcornItem = (
  id: string,
  snapshot: PopcornSnapshot,
  importanceRank: number,
  source: VersionSource,
  at: string,
): PopcornItem => ({
  id,
  block: "popcorn",
  phrase: snapshot.phrase,
  kind: snapshot.kind,
  quote: snapshot.quote,
  importance_rank: importanceRank,
  ...firstVersion(source, snapshot, at),
});

const lastVersion = (item: ReceiptItem) => item.history[item.history.length - 1];

/** A person fixed this item: decided, being rewritten, or reworded by voice or by hand. */
export const isHeld = (item: ReceiptItem): boolean =>
  item.status !== "pending" ||
  item.revising_at !== null ||
  item.history.some((v) => v.source === "voice_revise" || v.source === "manual_edit");

/** Whether a pass may no longer change the item: held, or seen. */
export const isTouched = (item: ReceiptItem): boolean => item.shown_at !== null || isHeld(item);

/** The items a plan entry writes: its own id, or every popcorn for "popcorns". */
const ofEntry = (item: ReceiptItem, planId: string): boolean =>
  planId === "popcorns" ? item.block === "popcorn" : item.id === planId;

/**
 * The receipt with `shown_at` cleared on the items of one plan entry that nobody holds, so a
 * refresh may rewrite a card that was seen but not decided. Returns the input when nothing
 * changes; the input is never changed.
 */
export function releaseSeen(receipt: Receipt, planId: string): Receipt {
  let changed = false;
  const items = receipt.items.map((i) => {
    if (i.shown_at === null || !ofEntry(i, planId) || isHeld(i)) return i;
    changed = true;
    return { ...i, shown_at: null };
  });
  return changed ? { ...receipt, items } : receipt;
}

// ── plan and order ───────────────────────────────────────────────────

/**
 * The plan, resolved once when the receipt is created: the title, one summary, who took part,
 * popcorns, each when the template has it on. The selected topics steer the summary's prompt;
 * they are not part of the plan.
 */
export function resolvePlan(
  template: ReceiptTemplate,
  cards: PortalCardSettings | null = null,
  description: string | null = null,
): PlanEntry[] {
  const plan: PlanEntry[] = [];
  if (template.title.on) plan.push({ id: "title", block: "title" });
  if (template.summary.on) plan.push({ id: "summary", block: "summary" });
  if (template.demographics.on) plan.push({ id: "demographics", block: "demographics" });
  if (template.popcorns.on) plan.push({ id: "popcorns", block: "popcorns" });
  if (!cards) return plan;
  for (const { text, host } of orderedHostCards(description, cards)) {
    if (!host?.verify) continue;
    plan.push({
      id: host.id,
      label: text,
      source: host.verify,
      block: host.kind === "demographics" ? "demographics" : "summary",
      ...(host.kind === "demographics" && { fields: host.fields }),
    });
  }
  const order = cards.journey?.order ?? [];
  const rank = (id: string) => {
    const index = order.indexOf(id);
    return index < 0 ? order.length : index;
  };
  return plan.sort((a, b) => rank(a.id) - rank(b.id));
}

const byPopcorn = (a: PopcornItem, b: PopcornItem): number => {
  if (a.shown_at !== null && b.shown_at !== null)
    return ms(a.shown_at) - ms(b.shown_at) || popcornNumber(a.id) - popcornNumber(b.id);
  if (a.shown_at !== null) return -1;
  if (b.shown_at !== null) return 1;
  return a.importance_rank - b.importance_rank || popcornNumber(a.id) - popcornNumber(b.id);
};

/** Hosts order review blocks. A key point keeps its own position within its block. */
export function deckOrder(receipt: Receipt): ReceiptItem[] {
  const positions = new Map(receipt.plan.map((entry, index) => [entry.id, index]));
  const rank = (item: ReceiptItem) =>
    positions.get(item.block === "popcorn" ? "popcorns" : item.id) ?? receipt.plan.length;
  return [...receipt.items].sort(
    (a, b) =>
      rank(a) - rank(b) || (a.block === "popcorn" && b.block === "popcorn" ? byPopcorn(a, b) : 0),
  );
}

// ── rendering ────────────────────────────────────────────────────────

const KIND_LABEL: Record<ReceiptKind, string> = {
  need: "verify.receipt.kind.need",
  observation: "verify.receipt.kind.observation",
  distinction: "verify.receipt.kind.distinction",
  practice: "verify.receipt.kind.practice",
  idea: "verify.receipt.kind.idea",
  objection: "verify.receipt.kind.objection",
  question: "verify.receipt.kind.question",
  decision: "verify.receipt.kind.decision",
  todo: "verify.receipt.kind.todo",
};

function render(receipt: Receipt, t: Translate, withWhoTookPart: boolean): string {
  const approved = deckOrder(receipt).filter((i) => i.status === "approved");
  const parts: string[] = [];
  const popcorns: string[] = [];
  for (const item of approved) {
    switch (item.block) {
      case "title":
        parts.push(`# ${item.text}`);
        break;
      case "summary":
        parts.push(`## ${item.label}\n\n${item.text}`);
        break;
      case "demographics": {
        if (!withWhoTookPart) break;
        const rows = item.rows.filter((r) => r.value.trim());
        if (rows.length)
          parts.push(
            `## ${item.label || t("verify.receipt.who_took_part")}\n\n${rows.map((r) => `- ${r.label}: ${r.value}`).join("\n")}`,
          );
        break;
      }
      case "popcorn":
        popcorns.push(`- **${t(KIND_LABEL[item.kind])}:** ${item.phrase}`);
        break;
    }
  }
  if (popcorns.length) parts.push(`## ${t("verify.receipt.popcorns")}\n\n${popcorns.join("\n")}`);
  return parts.join("\n\n");
}

/** The `content` column: markdown of approved items only, in deck order. */
export const renderReceipt = (receipt: Receipt, t: Translate): string => render(receipt, t, true);

/** `renderReceipt` without the "Who took part" section. */
export const landscapeTextOf = (receipt: Receipt, t: Translate): string =>
  render(receipt, t, false);

// ── shaping model output ─────────────────────────────────────────────

const DOUBLE_QUOTES = `"“”„«»`;
const SINGLE_QUOTES = "'‘’";

/** `s` without any run of `chars` at either end. A loop, so model output cannot make it slow. */
function trimChars(s: string, chars: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && chars.includes(s[start] as string)) start++;
  while (end > start && chars.includes(s[end - 1] as string)) end--;
  return s.slice(start, end);
}

/** `s` without any run of `chars` at its end. */
function trimEndChars(s: string, chars: string): string {
  let end = s.length;
  while (end > 0 && chars.includes(s[end - 1] as string)) end--;
  return s.slice(0, end);
}

function stripSurroundingQuotes(s: string): string {
  let out = trimChars(s.trim(), DOUBLE_QUOTES).trim();
  const first = out[0] ?? "";
  const last = out[out.length - 1] ?? "";
  if (out.length > 1 && SINGLE_QUOTES.includes(first) && SINGLE_QUOTES.includes(last))
    out = out.slice(1, -1).trim();
  return out;
}

/** The text inside one fence that wraps the whole answer (```markdown ... ``` or ``` ... ```), else the text. */
export function stripFence(text: string): string {
  const m = text.trim().match(/^```[a-zA-Z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/);
  return (m?.[1] ?? text).trim();
}

/**
 * A summary answer split at its LEFT_OUT_MARK line: the list above it, and the points below
 * it (bullets stripped, whitespace collapsed, repeats and fences skipped, at most
 * LEFT_OUT_MAX). Without the mark, the whole answer is the list and nothing was left out.
 */
export function parseSummaryOutput(raw: string): { text: string; leftOut: string[] } {
  // Some models add a Markdown divider around the marker. Only the explicit
  // marker moves points off the summary card.
  const clean = stripFence(raw)
    .split("\n")
    .filter((line) => line.trim() !== "---")
    .join("\n")
    .trim();
  const mark = clean.match(/^[ \t]*-{3}[ \t]*LEFT[_ ]OUT[ \t]*-{3}[ \t]*$/im);
  if (mark?.index === undefined) return { text: clean, leftOut: [] };
  const normal = (line: string) =>
    collapse(line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""))
      .replace(/[.!?。！？]+$/, "")
      .toLowerCase();
  const text = stripFence(clean.slice(0, mark.index));
  const seen = new Set(text.split("\n").map(normal));
  const leftOut: string[] = [];
  for (const line of clean.slice(mark.index + mark[0].length).split("\n")) {
    const point = collapse(line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""));
    if (!point || point.startsWith("```") || seen.has(normal(point))) continue;
    seen.add(normal(point));
    leftOut.push(point);
  }
  return { text, leftOut: leftOut.slice(0, LEFT_OUT_MAX) };
}

/** A model's title as stored: plain text on one line, at most TITLE_MAX code points. */
export function shapeTitle(raw: string): string {
  const plain = collapse(
    stripFence(raw)
      .replace(/\bdembrane\b/giu, "dembrane")
      .replace(/^\s*#+\s*/, "")
      .replace(/\*\*/g, ""),
  );
  const unquoted = stripSurroundingQuotes(plain).replace(/["“”„«»]/g, "");
  // A copied interface heading is not a title. Ask for a clean draft rather
  // than guessing the intended subject by deleting words from this one.
  if (
    /^(?:(?:check|review|verify|title)\s+)?card\s*#?\d+\s*[:·-]/i.test(unquoted) ||
    /\bcard\s*#?\d+\s*[:·-]\s*(?:title|summary|popcorns?)(?:\s+card)?\s*$/i.test(unquoted)
  )
    return "";
  // If a second clause overflows, keep the complete headline before it.
  const title = collapse(unquoted);
  const headline = title.split(/[;；]/u, 1)[0]?.trim();
  return cutAtWord([...title].length > TITLE_MAX && headline ? headline : title, TITLE_MAX);
}

/** One popcorn as the model returns it. */
export interface ModelPopcorn {
  phrase: string;
  kind: string;
  quote?: string | null;
  importance: number;
  replaces?: string | null;
}

/** A popcorn after the gates of shapeReceiptPopcorns, ready for mergePopcorns. */
export interface ShapedPopcorn {
  phrase: string;
  kind: ReceiptKind;
  quote: string | null;
  importance: number;
  replaces: string | null;
}

/** Never turn an unknown label into a commitment by picking the first enabled kind. */
export function kindWithin(raw: string, kinds: readonly ReceiptKind[]): ReceiptKind | null {
  const key = raw.trim().toLowerCase();
  return isReceiptKind(key) && kinds.includes(key) ? key : null;
}

/** A popcorn phrase as stored, or null when the gates skip it. */
export function shapePhrase(raw: string): string | null {
  const phrase = trimEndChars(stripSurroundingQuotes(collapse(raw)), ".!;:").trim();
  if (!phrase) return null;
  if (codePoints(phrase) > popcornShared.MAX_POPCORN_PHRASE_CHARS) return null;
  if (phrase.split(" ").length > POPCORN_MAX_WORDS) return null;
  if (/["“”]/.test(phrase)) return null;
  return phrase;
}

/** The quote when the transcript holds it (lowercased, whitespace collapsed), else null. */
export function keptQuote(raw: string | null | undefined, transcript: string): string | null {
  if (!raw) return null;
  const quote = collapse(stripSurroundingQuotes(raw));
  if (!quote) return null;
  return fold(transcript).includes(quote.toLowerCase()) ? quote : null;
}

/**
 * The model's popcorns through the gates: whitespace collapsed, surrounding quotes and a
 * final `.`, `!`, `;` or `:` stripped; empty, too long, quoted and repeated phrases
 * skipped; a quote kept only when the transcript holds it; a kind outside the template's
 * skipped; sorted by importance, highest first, keeping the model's order among equals.
 */
export function shapeReceiptPopcorns(
  items: readonly ModelPopcorn[],
  transcript: string,
  kinds: readonly ReceiptKind[],
): ShapedPopcorn[] {
  const seen = new Set<string>();
  const out: ShapedPopcorn[] = [];
  for (const item of items) {
    const phrase = shapePhrase(item.phrase);
    const kind = kindWithin(item.kind, kinds);
    if (phrase === null || !kind) continue;
    const key = phrase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      phrase,
      kind,
      quote: keptQuote(item.quote, transcript),
      importance: Number.isFinite(item.importance)
        ? Math.min(5, Math.max(1, Math.round(item.importance)))
        : 1,
      replaces: item.replaces || null,
    });
  }
  return out.sort((a, b) => b.importance - a.importance);
}

// ── popcorn merge ────────────────────────────────────────────────────

/**
 * The only way a model adds or rewrites popcorns. Touched popcorns are locked and never
 * change in any field; a candidate repeating one is dropped. A candidate rewrites the open
 * item it `replaces`, or the open one with the same phrase, once; otherwise it is added
 * while there are fewer than POPCORN_MAX. Open items are ranked after the locked ones:
 * those the candidates named first, in candidate order, then the rest as they were.
 * No item is ever removed. Returns a new receipt; the input is not changed.
 */
export function mergePopcorns(
  receipt: Receipt,
  candidates: readonly ShapedPopcorn[],
  source: VersionSource,
  now: Date,
): Receipt {
  const at = now.toISOString();
  const popcorns = receipt.items.filter((i): i is PopcornItem => i.block === "popcorn");
  const locked = popcorns.filter(isTouched);
  const open = popcorns
    .filter((i) => !isTouched(i))
    .sort(
      (a, b) => a.importance_rank - b.importance_rank || popcornNumber(a.id) - popcornNumber(b.id),
    );

  const lockedIds = new Set(locked.map((i) => i.id));
  const lockedPhrases = new Set(locked.map((i) => fold(i.phrase)));
  const lockedQuotes = new Set(locked.flatMap((i) => (i.quote === null ? [] : [fold(i.quote)])));
  const openById = new Map(open.map((i) => [i.id, i]));
  const openByPhrase = new Map(open.map((i) => [fold(i.phrase), i]));

  const updated = new Map<string, PopcornItem>();
  const named: string[] = [];
  const added: PopcornItem[] = [];
  let next = receipt.next_popcorn;
  let count = popcorns.length;

  for (const c of candidates) {
    if (lockedPhrases.has(fold(c.phrase))) continue;
    if (c.quote !== null && lockedQuotes.has(fold(c.quote))) continue;
    if (c.replaces !== null && lockedIds.has(c.replaces)) continue;
    const snapshot: PopcornSnapshot = { phrase: c.phrase, kind: c.kind, quote: c.quote };
    const target =
      (c.replaces !== null ? openById.get(c.replaces) : undefined) ??
      openByPhrase.get(fold(c.phrase));
    if (target) {
      if (named.includes(target.id)) continue;
      named.push(target.id);
      if (!sameSnapshot(snapshotOf(target), snapshot))
        updated.set(target.id, applyVersion(target, source, snapshot, at));
      continue;
    }
    if (count >= POPCORN_MAX) continue;
    const item = newPopcornItem(`p${next}`, snapshot, 0, source, at);
    next += 1;
    count += 1;
    named.push(item.id);
    added.push(item);
  }

  const order = [...named, ...open.map((i) => i.id).filter((id) => !named.includes(id))];
  const base = locked.reduce((max, i) => Math.max(max, i.importance_rank), 0);
  const rank = new Map(order.map((id, i) => [id, base + 1 + i]));
  const ranked = (i: PopcornItem): PopcornItem => ({
    ...i,
    importance_rank: rank.get(i.id) ?? i.importance_rank,
  });

  const items = receipt.items.map((i) => {
    if (i.block !== "popcorn" || lockedIds.has(i.id)) return i;
    return ranked(updated.get(i.id) ?? i);
  });
  return { ...receipt, next_popcorn: next, items: [...items, ...added.map(ranked)] };
}

// ── unlock, upgrade, view ────────────────────────────────────────────

/**
 * Whether Finish unlocks: at least UNLOCK_APPROVALS items approved, or every plan entry
 * written, at least one item, and min(UNLOCK_DECIDED, items) of them decided. A skipped card
 * stays pending, so it does not count.
 */
export function unlocks(receipt: Receipt): boolean {
  const approved = receipt.items.filter((i) => i.status === "approved").length;
  if (approved >= UNLOCK_APPROVALS) return true;
  const decided = receipt.items.filter((i) => i.status !== "pending").length;
  return (
    receipt.plan.every((e) => e.id in receipt.blocks) &&
    receipt.items.length > 0 &&
    decided >= Math.min(UNLOCK_DECIDED, receipt.items.length)
  );
}

/** Sets `unlocked_at` once, when the receipt unlocks; it is never cleared. */
export function applyUnlock(receipt: Receipt, now: Date): Receipt {
  if (receipt.unlocked_at !== null || !unlocks(receipt)) return receipt;
  return { ...receipt, unlocked_at: now.toISOString() };
}

/** Whether a call to the upgrade route would start a pass (3.7, step 2). */
export function upgradeDue(receipt: Receipt, now: Date): boolean {
  const fast = receipt.blocks.popcorns;
  if (!receipt.plan.some((e) => e.id === "popcorns") || !fast) return false;
  const u = receipt.upgrade;
  if (u === null || u.last_chunk_at !== fast.last_chunk_at) return true;
  if (u.state === "running") return now.getTime() - ms(u.started_at) > UPGRADE_STALE_MS;
  return u.state === "failed" && u.attempts < UPGRADE_MAX_ATTEMPTS;
}

/** Whether a `revising_at` still counts as set. */
export const revisingNow = (revisingAt: string | null, now: Date): boolean =>
  revisingAt !== null && now.getTime() - ms(revisingAt) <= REVISE_STALE_MS;

type ViewExtra = Pick<ReceiptItemView, "last_source" | "previous" | "revising_at">;

function withoutHistory<T extends ReceiptItem>(item: T, extra: ViewExtra) {
  const { history: _history, ...rest } = item;
  return { ...rest, ...extra };
}

function itemView(item: ReceiptItem, now: Date): ReceiptItemView {
  const last = lastVersion(item);
  const before = item.history[item.history.length - 2];
  const extra: ViewExtra = {
    last_source: last?.source ?? "ai_fast",
    previous: last?.source === "voice_revise" && before ? before.snapshot : null,
    revising_at: revisingNow(item.revising_at, now) ? item.revising_at : null,
  };
  switch (item.block) {
    case "title":
      return withoutHistory(item, extra);
    case "summary":
      return withoutHistory(item, extra);
    case "demographics":
      return withoutHistory(item, extra);
    case "popcorn":
      return withoutHistory(item, extra);
  }
}

/** What every receipt route answers. History never leaves the server. */
export function toView(
  receipt: Receipt,
  row: { artifactId: string; conversationId: string; landscapeStatus: string | null },
  now: Date,
): ReceiptView {
  return {
    artifact_id: row.artifactId,
    conversation_id: row.conversationId,
    seq: receipt.seq,
    ...(receipt.preparing && { preparing: true }),
    plan: receipt.plan,
    blocks: receipt.plan
      .map((e) => e.id)
      .filter((id) => {
        const block = receipt.blocks[id];
        return block && (receipt.preparing || !block.provisional);
      }),
    items: deckOrder(receipt).map((i) => itemView(i, now)),
    upgrade: { state: receipt.upgrade?.state ?? null, due: upgradeDue(receipt, now) },
    finish_unlocked: receipt.unlocked_at !== null,
    title_max: TITLE_MAX,
    landscape_status: row.landscapeStatus,
  };
}

/**
 * The read-only view a share link shows: approved cards in deck order, without who took part
 * (its rows can single out people in a small group). `row.approvedAt` is passed as the
 * caller wants it answered (an ISO timestamp).
 */
export function toSharedView(
  receipt: Receipt,
  row: { approvedAt: string | null },
  project: { language: string | null },
  t: Translate,
): SharedReceiptView {
  const items: SharedReceiptItem[] = [];
  for (const i of deckOrder(receipt)) {
    if (i.status !== "approved") continue;
    if (i.block === "title") items.push({ id: i.id, block: "title", text: i.text });
    else if (i.block === "summary")
      items.push({ id: i.id, block: "summary", label: i.label, text: i.text });
    else if (i.block === "popcorn")
      items.push({ id: i.id, block: "popcorn", phrase: i.phrase, kind: i.kind, quote: i.quote });
  }
  return {
    items,
    markdown: landscapeTextOf(receipt, t),
    checked_at: row.approvedAt,
    language: project.language,
  };
}
