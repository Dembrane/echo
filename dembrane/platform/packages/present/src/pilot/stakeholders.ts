import { dict, isRecord, type Json, list } from "@dembrane/popcorn";
import type { StakeholderData } from "./contract";
import { opaqueKey, type PresentationSources, textOf } from "./projection";

type RosterEntry = StakeholderData["stakeholders"][number];
type Relation = StakeholderData["relations"][number];
type Passage = StakeholderData["quotes"][number];

/** The private heatmap and network share a keyword and the relationship
 * ratings. Only the slides receive the full interpretation and its aspects. */
export function projectCitations(
  files: Json,
  sources: PresentationSources,
  view: "pairs" | "slides" = "pairs",
): StakeholderData {
  const conversations = new Map(
    sources.conversations.map((c, index) => [c.dbId, { ...c, number: index + 1 }]),
  );
  const slide = dict(files["stakeholders.json"]);
  const passages = new Map<string, Passage>();
  for (const q of list(dict(files["quotes.json"]).quotes).filter(isRecord)) {
    const conversation = conversations.get(String(q.transcript));
    const text = textOf(q.text);
    if (!conversation || !text || !textOf(q.id)) continue;
    // A replacement for accepted text may already have removed the passage.
    if (conversation.acceptedText !== null && !conversation.acceptedText.includes(text)) continue;
    const id = opaqueKey("passage", conversation.id, text);
    passages.set(String(q.id), {
      id,
      conversationId: conversation.id,
      conversationNumber: conversation.number,
      text,
    });
  }

  const people = new Map<string, RosterEntry>();
  for (const person of (conversations.size ? list(slide.stakeholders) : []).filter(isRecord)) {
    const rawId = textOf(person.id);
    const name = textOf(person.name);
    if (!rawId || !name) continue;
    const cited = list(person.quoteIds);
    if (cited.length && !cited.some((k) => passages.has(String(k)))) continue;
    const complete = cited.every((k) => passages.has(String(k)));
    const describe = view === "slides" && complete && cited.length > 0;
    const rung = complete ? dict(person.evidence).rung : "unknown";
    people.set(rawId, {
      id: opaqueKey("stakeholder", rawId),
      name,
      ...(describe && textOf(person.role) ? { role: textOf(person.role) as string } : {}),
      ...(describe && textOf(person.stake) ? { stake: textOf(person.stake) as string } : {}),
      rung: rung === "voiced" || rung === "named" || rung === "inferred" ? rung : "unknown",
    });
  }

  const quotes = new Map<string, Passage>();
  const pairs = new Map<string, Relation>();
  for (const raw of list(slide.relations).filter(isRecord)) {
    const ends = list(raw.between);
    const a = people.get(String(ends[0]));
    const b = people.get(String(ends[1]));
    if (ends.length !== 2 || !a || !b || a.id === b.id) continue;
    const ids = [
      ...list(raw.quoteIds),
      ...list(raw.aspects).flatMap((aspect) => list(dict(aspect).quoteIds)),
    ];
    const found = ids.flatMap((key) => passages.get(String(key)) ?? []);
    // A withdrawn citation cannot turn a relationship into a new, uncited claim.
    if (ids.length && !found.length) continue;
    const complete = found.length === ids.length;
    const label = complete ? (textOf(raw.label) ?? "") : "";
    const id = opaqueKey("pair", label, ...[a.id, b.id].sort());
    let pair = pairs.get(id);
    if (!pair) {
      // Only carry the description and ratings with their complete supporting set.
      // A filtered or newly withdrawn source must not leave uncited notes behind.
      const supported = ids.length > 0 && complete;
      const described = view === "slides" && supported;
      const keyword = supported ? textOf(raw.keyword) : null;
      const aspects = (described ? list(raw.aspects) : []).filter(isRecord).flatMap((aspect) => {
        const quoteIds = list(aspect.quoteIds).flatMap(
          (key) => passages.get(String(key))?.id ?? [],
        );
        const kind = textOf(aspect.kind),
          note = textOf(aspect.note);
        return kind && note && quoteIds.length && quoteIds.length === list(aspect.quoteIds).length
          ? [{ kind, note, quoteIds }]
          : [];
      });
      pair = {
        id,
        between: [a.id, b.id],
        label,
        ...(keyword && keyword.length <= 24 ? { keyword } : {}),
        quoteIds: [],
        ...(described && textOf(raw.detail) ? { detail: textOf(raw.detail) as string } : {}),
        ...(supported && typeof raw.sentiment === "number" && Math.abs(raw.sentiment) <= 1
          ? { sentiment: raw.sentiment }
          : {}),
        ...(supported &&
        typeof raw.intensity === "number" &&
        raw.intensity >= 0 &&
        raw.intensity <= 1
          ? { intensity: raw.intensity }
          : {}),
        ...(described && raw.unowned === true ? { unowned: true } : {}),
        ...(described && aspects.length ? { aspects } : {}),
      };
      pairs.set(id, pair);
    }
    for (const passage of found) {
      quotes.set(passage.id, passage);
      if (!pair.quoteIds.includes(passage.id)) pair.quoteIds.push(passage.id);
    }
  }
  return {
    conversationCount: conversations.size,
    stakeholders: [...people.values()],
    relations: [...pairs.values()],
    quotes: [...quotes.values()].sort((a, b) => a.conversationNumber - b.conversationNumber),
  };
}
