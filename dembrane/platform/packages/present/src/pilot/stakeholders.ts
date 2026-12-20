import { dict, isRecord, type Json, list } from "@dembrane/popcorn";
import type { StakeholderData } from "./contract";
import { opaqueKey, type PresentationSources, textOf } from "./projection";

type RosterEntry = StakeholderData["stakeholders"][number];
type Relation = StakeholderData["relations"][number];
type Passage = StakeholderData["quotes"][number];

/** Private Analysis uses distinct conversations cited, never inferred intensity. */
export function projectCitations(files: Json, sources: PresentationSources): StakeholderData {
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
    const rung = dict(person.evidence).rung;
    people.set(rawId, {
      id: opaqueKey("stakeholder", rawId),
      name,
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
    const label = textOf(raw.label) ?? "";
    const id = opaqueKey("pair", label, ...[a.id, b.id].sort());
    let pair = pairs.get(id);
    if (!pair) {
      pair = { id, between: [a.id, b.id], label, quoteIds: [] };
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
