import { createHash } from "node:crypto";
import { dict, isRecord, type Json, list, type readRehearsalDeck } from "@dembrane/popcorn";
import type { PilotConversation, PilotPoint, PilotSnapshot } from "./contract";

/** Only the report reader knows how receipts are stored. No raw IDs leave this boundary. */
export interface PresentationSources {
  conversations: {
    dbId: string;
    id: string;
    title: string | null;
    summary?: string | null;
    textIds?: string[];
    recordedAt: string | null;
    /** Null for legacy recordings. A gated read must still match this text. */
    acceptedText: string | null;
  }[];
  points: {
    id: string;
    conversationId: string;
    phrase: string;
    rev: number;
    kind: string;
    quote: string | null;
  }[];
}
export type RehearsalDeck = Awaited<ReturnType<typeof readRehearsalDeck>>;

/** Ask can compose views from approved receipt points. The Map is still the
 * authority for their ids and revisions. Never return the deck, notes, names,
 * supporting quotations, timestamps or the original conversation ids. */
export function approvedMapForAsk(sources: PresentationSources, focus: ReadonlySet<string> | null) {
  const conversations =
    focus === null ? sources.conversations : sources.conversations.filter((c) => focus.has(c.dbId));
  const snapshot = projectResults({ ...sources, conversations }, null, "host", false);
  // A focused chat still cites the numbers shown on the full map.
  const numberOf = new Map(sources.conversations.map((c, i) => [c.id, i + 1]));
  return {
    truncated: snapshot.truncated,
    points: snapshot.points.map(({ id, revision, conversationId, phrase, kind }) => ({
      id,
      revision,
      conversation: numberOf.get(conversationId) ?? 0,
      phrase,
      kind,
    })),
  };
}

export const opaqueKey = (...parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("base64url").slice(0, 20);

export const textOf = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const MAX_CONVERSATIONS = 1000;
const MAX_POINTS = 3000;

/** Project only canonical instants. Never copy arbitrary deck metadata. */
function instant(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// The live extractor strips punctuation. The question-form flag, separate
// from the kind, is the signal to restore the mark on each language face.
const questionText = (phrase: string, item: Json) =>
  item.question === true && !/[?？؟][”"»’]*$/u.test(phrase) ? `${phrase}?` : phrase;

/** Reuse the deck's language choices. Never project its translation cache,
 * source keys, transcript ids or item metadata. */
function languageFaces(item: Json, original: string) {
  const stack = list(item.translations);
  const candidates = stack.length
    ? stack
    : [{ language: item.translation_language, text: item.translation }];
  const result = new Map<string, string>();
  for (const entry of candidates) {
    const { language, text } = dict(entry);
    const phrase = textOf(text);
    if (
      typeof language !== "string" ||
      !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(language) ||
      !phrase ||
      questionText(phrase, item) === questionText(original, item) ||
      result.has(language)
    )
      continue;
    result.set(language, questionText(phrase, item));
  }
  return [...result].map(([language, text]) => ({ language, text }));
}

/**
 * Resolve the live deck and approved points independently. Identical words do
 * not establish identity or approval. Build each audience by allowlist so a
 * later addition to a deck file cannot put private metadata on a projector.
 */
export function projectResults(
  sources: PresentationSources,
  deck: RehearsalDeck,
  audience: PilotSnapshot["audience"],
  canProject: boolean,
  conversationOpening = false,
): PilotSnapshot {
  const host = audience === "host";
  const points: PilotPoint[] = [];
  const conversations: PilotConversation[] = [];
  const session = dict(deck?.files["session.json"]);
  const durations = new Map<string, number>();
  if (host) {
    for (const t of list(session.transcripts).filter(isRecord)) {
      if (typeof t.duration === "number" && t.duration > 0 && Number.isFinite(t.duration))
        durations.set(String(t.id), t.duration);
    }
  }
  const seen = new Set<string>();
  const receipts = new Map<string, PresentationSources["points"]>();
  for (const p of sources.points) {
    const group = receipts.get(p.conversationId);
    if (group) group.push(p);
    else receipts.set(p.conversationId, [p]);
  }
  const quotes = new Map<string, Json>();
  if (host) {
    for (const q of list(dict(deck?.files["quotes.json"]).quotes)) {
      if (isRecord(q) && typeof q.id === "string") quotes.set(q.id, q);
    }
  }

  let truncated = false;
  let staleConversations = 0;
  for (const [index, c] of sources.conversations.entries()) {
    const before = points.length;
    const add = (point: Omit<PilotPoint, "revision" | "conversationId">, version: unknown) => {
      if ((!host && !point.roomEligible) || seen.has(point.id) || !point.phrase) return;
      if (points.length >= MAX_POINTS || conversations.length >= MAX_CONVERSATIONS) {
        truncated = true;
        return;
      }
      seen.add(point.id);
      points.push({
        ...point,
        conversationId: c.id,
        revision: opaqueKey(
          point.id,
          version,
          point.phrase,
          point.kind,
          point.verbatim,
          c.title,
          c.recordedAt,
        ),
      });
    };

    for (const item of receipts.get(c.id) ?? []) {
      add(
        {
          id: item.id,
          phrase: item.phrase,
          kind: item.kind,
          origin: "receipt",
          verified: true,
          verbatim: false,
          evidence: host ? item.quote : null,
          // Approval alone cannot create a presentation or grant its audience access.
          roomEligible: canProject && !!deck && !deck.hidden.has(item.id),
        },
        item.rev,
      );
    }

    const file = dict(deck?.files[`popcorn/${c.dbId}.json`]);
    if (deck && c.acceptedText !== null && !deck.matchesAcceptedText(c.dbId, c.acceptedText)) {
      if (list(file.items).length) staleConversations++;
    } else if (deck) {
      for (const item of list(file.items).filter(isRecord)) {
        const key = textOf(item.objectId) ?? textOf(item.id);
        const phrase = textOf(item.phrase);
        if (!key || !phrase || item.synthetic === true) continue;
        const translations = languageFaces(item, phrase);
        const spokenAt = host ? instant(item.at) : null;
        const quote = quotes.get(String(item.quoteId));
        const evidence = item.quoteId
          ? quote?.transcript === c.dbId
            ? textOf(quote.text)
            : null
          : // The legacy deck may match a fallback passage by phrase. Only
            // accept an inline source on its own original session item.
            item.objectId
            ? null
            : textOf(dict(item.source).text);
        // Keep provisional material and qualifications the room viewer cannot
        // yet convey private. Hiding a slide never withdraws the host's result.
        const eligible =
          canProject &&
          !deck.hidden.has(key) &&
          !deck.hidden.has(String(item.id)) &&
          file.provisional !== true &&
          !list(item.qualifiers).length;
        add(
          {
            // The shared Map chapter contract uses 12-character node IDs.
            id: opaqueKey("present", c.id, key).slice(0, 12),
            phrase: questionText(phrase, item),
            kind: textOf(item.kind),
            origin: "present",
            verified: false,
            verbatim: item.verbatim === true,
            ...(spokenAt ? { spokenAt } : {}),
            ...(translations.length ? { translations } : {}),
            evidence: host ? evidence : null,
            ...(host && evidence && !item.quoteId ? { possibleSource: true as const } : {}),
            roomEligible: eligible,
          },
          [
            item.revisionId ?? file.revision,
            item.qualifiers,
            ...(translations.length ? [translations] : []),
          ],
        );
      }
    }
    if (points.length > before) {
      // Number the room subset first. The same point keeps its label in a
      // single-point step, and no gaps on the projector disclose hidden items.
      let number = 0;
      const current = points.slice(before);
      for (const point of current) if (point.roomEligible) point.number = ++number;
      for (const point of current) if (!point.roomEligible) point.number = ++number;
      const durationSeconds = durations.get(c.dbId);
      conversations.push({
        id: c.id,
        title: c.title,
        // Keep Present's numbering even when the room omits an entire conversation.
        number: index + 1,
        recordedAt: host ? c.recordedAt : (c.recordedAt?.slice(0, 10) ?? null),
        ...(durationSeconds === undefined ? {} : { durationSeconds }),
      });
    }
    if (truncated) break;
  }
  // An approved title or summary can arrive before any key point. Keep it
  // as a conversation. It cannot count as a point, support an old story or
  // replace material that was deliberately hidden from the audience.
  const canOpenConversations =
    !points.length &&
    !sources.points.length &&
    canProject &&
    !!deck &&
    !staleConversations &&
    deck.beforeFirstPhrase &&
    !sources.conversations.some((c) =>
      [c.dbId, c.id, ...(c.textIds ?? [])].some((id) => deck.hidden.has(id)),
    );
  // Give key points first use of the screen budget. A title in a different
  // conversation should still be there when the host returns to Conversations.
  if (!truncated && (host || (conversationOpening && canOpenConversations))) {
    const represented = new Set(conversations.map((c) => c.id));
    for (const [index, c] of sources.conversations.entries()) {
      if (represented.has(c.id) || (!c.title && !c.summary)) continue;
      if (conversations.length >= MAX_CONVERSATIONS) {
        truncated = true;
        break;
      }
      conversations.push({
        id: c.id,
        number: index + 1,
        recordedAt: host ? c.recordedAt : (c.recordedAt?.slice(0, 10) ?? null),
        title: c.title,
        ...(c.summary ? { summary: c.summary } : {}),
        ...(host
          ? { revision: opaqueKey("receipt", c.id, c.textIds, c.title, c.summary, c.recordedAt) }
          : {}),
      });
    }
    if (represented.size && represented.size !== conversations.length)
      conversations.sort((a, b) => a.number - b.number);
  }
  const pending = host ? dict(session.waiting) : {};
  const awaiting =
    Number(pending.being_read) > 0
      ? "reading"
      : Number(pending.recording) > 0
        ? "recording"
        : "first";
  return {
    audience,
    ...(deck?.opening && canProject && !conversations.length && !staleConversations
      ? { awaiting }
      : {}),
    ...(host && canOpenConversations && conversations.length
      ? { canOpenConversations: true as const }
      : {}),
    conversations,
    points,
    truncated,
    ...(host && staleConversations ? { staleConversations } : {}),
  };
}
