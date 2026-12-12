import { expect, test } from "bun:test";
import type { Json } from "../src/contracts";
import {
  type ArgumentRevision,
  runTensions,
  type SourcePassages,
} from "../src/recipes/tensions-pipeline";

// A project of 600 conversations, one argument each, with long recordings.
const N = 600;
const said = (i: number) => `Table ${i} says the night bus number ${i} must stay.`;
const sources: SourcePassages[] = Array.from({ length: N }, (_, i) => ({
  conversationId: `c${i}`,
  label: `Conversation ${i}`,
  transcript: `${said(i)} ${"and more was said about it. ".repeat(100)}`,
}));
const args: ArgumentRevision[] = Array.from({ length: N }, (_, i) => ({
  revisionId: `r${i}`,
  objectId: `o${i}`,
  type: "argument",
  statement: `The night bus ${i} must stay`,
  epistemicKind: "claim",
  evidence: [{ conversationId: `c${i}`, quote: said(i), location: null }],
  memberRevisionIds: [],
}));

test("a large project's tensions stay within their ceilings", async () => {
  const asked: { label: string; chars: number }[] = [];
  const generate = async (o: { userText: string; schema: Json }) => {
    const keys = ((o.schema.required as string[] | undefined) ?? []).join(",");
    const label = o.userText.includes("FOCAL POSITIONS:")
      ? "collisions"
      : o.userText.includes("THE PAIR:")
        ? "verify"
        : keys.includes("handed")
          ? "handed"
          : keys;
    asked.push({ label, chars: o.userText.length });
    if (label !== "collisions") return {};
    // Every focal position collides with the one after it.
    const focal = (o.userText.split("FOCAL POSITIONS: ")[1] ?? "").split(", ");
    return {
      collisions: focal.map((id) => ({
        focal: id,
        other: `P${(Number(id.slice(1)) % 240) + 1}`,
        zero_sum: 0.9,
        question: "Keep the bus?",
        why: "opposed",
      })),
    };
  };
  const result = await runTensions(args, sources, { generate, clock: () => 0 });
  const by = (label: string) => asked.filter((a) => a.label === label);
  expect(result.counts.positions).toBe(240);
  expect(by("collisions").length).toBe(24);
  expect(by("verify").length).toBe(80);
  // One prompt over every transcript, held to the session budget plus its framing lines.
  expect(Math.max(...by("handed").map((a) => a.chars))).toBeLessThan(620_000);
});
