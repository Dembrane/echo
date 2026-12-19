import { type QuestionReaction, REACTIONS } from "@dembrane/conversations";
import {
  type ItemStatus,
  type ItemVersion,
  type Receipt,
  type ReceiptItem,
  type Snapshot,
  snapshotOf,
} from "./receipt/model";
import { excerptDuring, type SpeechChunk, spokenParts } from "./speech";

type Ref = { item_id: string; rev: number };
type Kind = ReceiptItem["block"];
type Version = ItemVersion<Snapshot>;
type Rating = "good" | "bad";
type FormatReaction = { type: "format_feedback"; outcome_id: string; rating: "up" | "down" | null };
export type FlowEntry =
  | FormatReaction
  | { type: "question_feedback"; visit: string; signal: QuestionReaction }
  | {
      type: "explore";
      source: "host";
      text: string;
      feedback_disclosed?: boolean;
      host_id?: string;
      kind?: "question" | "demographics";
    }
  | { type: "explore"; source: "ai"; reply_id: string; feedback_disclosed?: boolean }
  | { type: "rating"; visit: string; rating: Rating }
  | { type: "left"; visit: string }
  | ({ type: "shown" | "skipped" } & Ref)
  | ({ type: "decision"; status: ItemStatus } & Ref)
  | { type: "archived"; item_id: string; block: Kind; label: string | null; versions: Version[] };

type Timed = { at: string; discussion?: { until: string; text: string; approximate: boolean } };
type TimelineEntry = Timed &
  (
    | {
        type: "explore";
        source: "host" | "ai";
        text: string | null;
        rating: Rating | null;
        feedback?: QuestionReaction[];
      }
    | FormatReaction
    | { type: "verify_started" }
    | ({ type: "shown" | "skipped" | "version" } & Ref)
    | ({ type: "decision"; status: ItemStatus } & Ref)
  );
type LogRow = { event_id: string; occurred_at: string; payload: FlowEntry };
const labelOf = (item: ReceiptItem) =>
  item.block === "summary" || item.block === "demographics" ? (item.label ?? null) : null;

/** Only the server can record a decision. A retry or a deck prefetch is not a decision.
 * The receipt retains a bounded edit history. Move versions about to fall out of it to
 * the host timeline in the same transaction, keeping ordinary snapshots in one place. */
export function receiptChanges(before: Receipt, after: Receipt): FlowEntry[] {
  const out: FlowEntry[] = [];
  const next = new Map(after.items.map((item) => [item.id, item]));
  for (const old of before.items) {
    const item = next.get(old.id);
    if (!item || item.rev !== old.rev) {
      const retained = new Set(item?.history.map((v) => v.rev));
      const versions = old.history.filter((v) => !retained.has(v.rev));
      if (versions.length)
        out.push({
          type: "archived",
          item_id: old.id,
          block: old.block,
          label: labelOf(old),
          versions,
        });
    }
    if (
      item &&
      (old.status !== item.status || (item.rev !== old.rev && item.status !== "pending"))
    ) {
      out.push({ type: "decision", item_id: item.id, rev: item.rev, status: item.status });
    }
  }
  return out;
}

/** Facts missing from an older recording stay unknown. A stored reply and a prefetched
 * card are not evidence of a visit. Only the final decision is recoverable on older rows. */
export function conversationHistory(
  receipt: Receipt | null,
  log: readonly LogRow[],
  speech: readonly SpeechChunk[],
  replies: ReadonlyMap<string, string>,
) {
  const events: TimelineEntry[] = [];
  const parts = speech.flatMap(spokenParts);
  const closed = new Map<string, string>();
  const ratings = new Map<string, Rating>();
  const feedback = new Map<string, Set<QuestionReaction>>();
  const decisions = new Set<string>();
  const histories = new Map<string, { block: Kind; label: string | null; versions: Version[] }>();
  const key = (id: string, rev: number, status: ItemStatus) => `${id}/${rev}/${status}`;
  if (receipt?.started_at && !receipt.preparing)
    events.push({ type: "verify_started", at: receipt.started_at });
  for (const row of log) {
    const p = row.payload;
    if (p.type === "rating") ratings.set(p.visit, p.rating);
    if (p.type === "question_feedback" && REACTIONS.includes(p.signal)) {
      const signals = feedback.get(p.visit) ?? new Set<QuestionReaction>();
      signals.add(p.signal);
      feedback.set(p.visit, signals);
    }
    if (p.type === "left" && !closed.has(p.visit)) closed.set(p.visit, row.occurred_at);
    if (p.type === "archived") {
      const history = histories.get(p.item_id) ?? { block: p.block, label: p.label, versions: [] };
      history.versions.push(...p.versions);
      histories.set(p.item_id, history);
    }
  }
  for (const item of receipt?.items ?? []) {
    const versions: Version[] = [
      ...(histories.get(item.id)?.versions ?? []),
      ...(item.history ?? []),
    ];
    histories.set(item.id, { block: item.block, label: labelOf(item), versions });
  }
  // Insert versions before decisions at the same instant, including a save-and-approve.
  const outcomes = Array.from(histories, ([id, history]) => {
    const current = receipt?.items.find((i) => i.id === id);
    const versions = history.versions
      .sort((a, b) => a.rev - b.rev)
      .map((v) => {
        events.push({ type: "version", item_id: id, rev: v.rev, at: v.at });
        const window = v.source === "voice_revise" ? v.feedback_window : undefined;
        return {
          rev: v.rev,
          at: v.at,
          source: v.source,
          snapshot: v.snapshot,
          ...(window
            ? {
                feedback: {
                  about_rev: v.rev - 1,
                  from: window.from,
                  until: window.until,
                  ...excerptDuring(parts, Date.parse(window.from), Date.parse(window.until)),
                },
              }
            : {}),
        };
      });
    return {
      id,
      block: history.block,
      label: history.label,
      status: current?.status ?? null,
      versions,
      // Receipts imported without history have wording, but no trustworthy creation time.
      ...(!versions.length && current
        ? { current: { rev: current.rev, snapshot: snapshotOf(current) } }
        : {}),
    };
  });
  // Only an explicit end establishes a viewing interval. A missing close
  // (old clients or a lost tab) must not pull in the rest of the recording.
  // Limit overlapping views to the next actual visit, e.g. on two devices.
  let nextStart = Number.POSITIVE_INFINITY;
  const discussions = new Map<string, NonNullable<Timed["discussion"]>>();
  for (let i = log.length - 1; i >= 0; i--) {
    const row = log[i];
    if (!row || (row.payload.type !== "explore" && row.payload.type !== "shown")) continue;
    const start = Date.parse(row.occurred_at);
    const end = closed.get(row.event_id);
    if (end) {
      const until = Math.min(nextStart, Date.parse(end));
      const { text, approximate } = excerptDuring(parts, start, until);
      if (text)
        discussions.set(row.event_id, { until: new Date(until).toISOString(), text, approximate });
    }
    nextStart = start;
  }
  for (const { payload: p, occurred_at: at, event_id } of log) {
    const discussion = discussions.get(event_id);
    if (p.type === "explore") {
      // A repeated question can have a different response on every visit.
      const signals = p.feedback_disclosed ? feedback.get(event_id) : undefined;
      events.push({
        type: p.type,
        source: p.source,
        text: p.source === "host" ? p.text : (replies.get(p.reply_id) ?? null),
        at,
        rating: ratings.get(event_id) ?? null,
        ...(signals && { feedback: [...signals] }),
        ...(discussion && { discussion }),
      });
    } else if (p.type === "format_feedback") {
      events.push({ ...p, at });
    } else if (p.type === "shown" || p.type === "skipped" || p.type === "decision") {
      if (p.type === "decision") decisions.add(key(p.item_id, p.rev, p.status));
      events.push({ ...p, at, ...(discussion && { discussion }) });
    }
  }
  for (const item of receipt?.items ?? []) {
    if (
      item.status !== "pending" &&
      item.decided_at &&
      !decisions.has(key(item.id, item.rev, item.status))
    )
      events.push({
        type: "decision",
        item_id: item.id,
        rev: item.rev,
        status: item.status,
        at: item.decided_at,
      });
  }
  events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { events, outcomes };
}
