import { describe, expect, test } from "bun:test";
import { popcornShared } from "@dembrane/analysis";
import { translator } from "@dembrane/i18n";
import { DEFAULT_RECEIPT_TEMPLATE, type ReceiptTemplate } from "@dembrane/projects";
import { conversationHistory, type FlowEntry, receiptChanges } from "../src/flow-model";
import {
  applyUnlock,
  applyVersion,
  cutAtWord,
  deckOrder,
  HISTORY_MAX,
  isHeld,
  isTouched,
  landscapeTextOf,
  mergePopcorns,
  newDemographicsItem,
  newPopcornItem,
  newSummaryItem,
  newTitleItem,
  type PlanEntry,
  POPCORN_MAX,
  type PopcornItem,
  parseSummaryOutput,
  RECEIPT_KINDS,
  type Receipt,
  type ReceiptItem,
  releaseSeen,
  renderReceipt,
  resolvePlan,
  type ShapedPopcorn,
  shapeReceiptPopcorns,
  shapeTitle,
  stripFence,
  TITLE_MAX,
  toSharedView,
  toView,
  unlocks,
  upgradeDue,
} from "../src/receipt/model";

const T0 = "2026-12-01T10:00:00.000Z";
const T1 = "2026-12-01T10:01:00.000Z";
const T2 = "2026-12-01T10:02:00.000Z";
const NOW = new Date("2026-12-01T10:05:00.000Z");
const t = translator("en-US");

const receiptOf = (items: ReceiptItem[], over: Partial<Receipt> = {}): Receipt => ({
  v: 1,
  seq: 1,
  started_at: T0,
  plan: [
    { id: "title", block: "title" },
    { id: "summary:a", block: "summary", topic_key: "a", label: "Agreements" },
    { id: "summary:b", block: "summary", topic_key: "b", label: "Open questions" },
    { id: "demographics", block: "demographics" },
    { id: "popcorns", block: "popcorns" },
  ],
  blocks: {},
  upgrade: null,
  next_popcorn: items.filter((i) => i.block === "popcorn").length + 1,
  unlocked_at: null,
  items,
  ...over,
});

const pop = (n: number, phrase: string, over: Partial<PopcornItem> = {}): PopcornItem => ({
  ...newPopcornItem(`p${n}`, { phrase, kind: "idea", quote: null }, n, "ai_fast", T0),
  ...over,
});

const cand = (phrase: string, over: Partial<ShapedPopcorn> = {}): ShapedPopcorn => ({
  phrase,
  kind: "need",
  quote: null,
  importance: 3,
  replaces: null,
  ...over,
});

const deepFreeze = <V>(v: V): V => {
  if (typeof v === "object" && v !== null) {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
};

describe("applyVersion", () => {
  test("appends one entry, bumps rev and copies the snapshot onto the item", () => {
    const item = newTitleItem("First", "ai_fast", T0);
    expect(item.rev).toBe(1);
    expect(item.history).toEqual([
      { rev: 1, at: T0, source: "ai_fast", snapshot: { text: "First" } },
    ]);

    const next = applyVersion(item, "manual_edit", { text: "Second" }, T1);
    expect(next.text).toBe("Second");
    expect(next.rev).toBe(2);
    expect(next.history).toHaveLength(2);
    expect(next.history[1]).toEqual({
      rev: 2,
      at: T1,
      source: "manual_edit",
      snapshot: { text: "Second" },
    });
    expect(item.text).toBe("First");
    expect(item.history).toHaveLength(1);
  });

  test("a voice rewrite keeps its feedback window", () => {
    const item = pop(1, "More benches");
    const next = applyVersion(
      item,
      "voice_revise",
      { phrase: "More benches near the school", kind: "need", quote: null },
      T1,
      { from: T0, until: T1 },
    );
    expect(next.phrase).toBe("More benches near the school");
    expect(next.kind).toBe("need");
    expect(next.history[1]?.feedback_window).toEqual({ from: T0, until: T1 });
    expect(next.importance_rank).toBe(1);
  });

  test("keeps rev 1 and the newest versions once the history is full", () => {
    let item = newTitleItem("v1", "ai_fast", T0);
    for (let n = 2; n <= HISTORY_MAX + 10; n += 1)
      item = applyVersion(item, "manual_edit", { text: `v${n}` }, T1);
    expect(item.rev).toBe(HISTORY_MAX + 10);
    expect(item.text).toBe(`v${HISTORY_MAX + 10}`);
    expect(item.history).toHaveLength(HISTORY_MAX);
    expect(item.history[0]?.rev).toBe(1);
    expect(item.history[1]?.rev).toBe(12);
    expect(item.history.at(-1)?.rev).toBe(item.rev);
    const revs = item.history.map((v) => v.rev);
    expect(revs).toEqual([...revs].sort((a, b) => a - b));
  });

  test("the host can read every revision after the active receipt drops old snapshots", () => {
    let item = newTitleItem("v1", "ai_fast", T0);
    const log: FlowEntry[] = [];
    for (let n = 2; n <= HISTORY_MAX + 10; n++) {
      const updated = applyVersion(item, "manual_edit", { text: `v${n}` }, T1);
      log.push(...receiptChanges(receiptOf([item]), receiptOf([updated])));
      item = updated;
    }
    const host = conversationHistory(
      receiptOf([item]),
      log.map((payload, i) => ({ payload, occurred_at: T1, event_id: String(i) })),
      [],
      new Map(),
    );
    expect(log).toHaveLength(10);
    expect(host.outcomes[0]?.versions.map((v) => v.rev)).toEqual(
      Array.from({ length: HISTORY_MAX + 10 }, (_, i) => i + 1),
    );
    expect(host.events.filter((e) => e.type === "shown")).toHaveLength(0);
  });

  test("rows replace rows", () => {
    const item = newDemographicsItem([{ key: "age", label: "Age", value: "" }], "ai_fast", T0);
    const next = applyVersion(
      item,
      "ai_fast",
      { rows: [{ key: "age", label: "Age", value: "30s" }] },
      T1,
    );
    expect(next.rows).toEqual([{ key: "age", label: "Age", value: "30s" }]);
    expect(next.rev).toBe(2);
  });
});

describe("applyVersion keeps the item's own wording", () => {
  test("extra fields of a shaped candidate are not stored", () => {
    const shaped = cand("Benches", { importance: 5, replaces: "p1" });
    const next = applyVersion(pop(1, "Old"), "ai_pro", shaped, T1);
    expect(next.history[1]?.snapshot).toEqual({ phrase: "Benches", kind: "need", quote: null });
    expect("importance" in next).toBe(false);
    expect("replaces" in next).toBe(false);
  });

  test("a snapshot of another block's shape throws", () => {
    const anyItem = (): ReceiptItem => newTitleItem("T", "ai_fast", T0);
    const item = anyItem();
    expect(() =>
      applyVersion(item, "ai_fast", { phrase: "x", kind: "idea", quote: null }, T1),
    ).toThrow();
  });
});

describe("isHeld", () => {
  const fresh = () => newTitleItem("x", "ai_fast", T0);
  test("seen but not decided is not held", () =>
    expect(isHeld({ ...fresh(), shown_at: T1 })).toBe(false));
  test("decided, being rewritten, or reworded by a person is held", () => {
    expect(isHeld({ ...fresh(), status: "approved" })).toBe(true);
    expect(isHeld({ ...fresh(), status: "dropped" })).toBe(true);
    expect(isHeld({ ...fresh(), revising_at: T1 })).toBe(true);
    expect(isHeld(applyVersion(fresh(), "manual_edit", { text: "y" }, T1))).toBe(true);
    expect(isHeld(applyVersion(fresh(), "voice_revise", { text: "y" }, T1))).toBe(true);
    expect(isHeld(applyVersion(fresh(), "ai_pro", { text: "y" }, T1))).toBe(false);
  });
});

describe("releaseSeen", () => {
  const seen = <I extends ReceiptItem>(i: I): I => ({ ...i, shown_at: T1 });
  const items = (): ReceiptItem[] => [
    seen(newTitleItem("T", "ai_fast", T0)),
    seen(newSummaryItem("summary:a", "a", "Agreements", "A", "ai_fast", T0)),
    seen(newSummaryItem("summary:b", "b", "Open questions", "B", "ai_fast", T0)),
    seen(pop(1, "open")),
    seen(pop(2, "approved", { status: "approved" })),
    seen(pop(3, "dropped", { status: "dropped" })),
    seen(pop(4, "revising", { revising_at: T1 })),
    seen(
      applyVersion(pop(5, "edited"), "manual_edit", { phrase: "e", kind: "idea", quote: null }, T1),
    ),
    seen(
      applyVersion(
        pop(6, "voiced"),
        "voice_revise",
        { phrase: "v", kind: "idea", quote: null },
        T1,
      ),
    ),
  ];
  const shown = (r: Receipt) => r.items.filter((i) => i.shown_at !== null).map((i) => i.id);

  test("clears shown_at only on the named entry's unheld items", () => {
    const receipt = deepFreeze(receiptOf(items()));
    expect(shown(releaseSeen(receipt, "title"))).toEqual(
      shown(receipt).filter((id) => id !== "title"),
    );
    expect(shown(releaseSeen(receipt, "summary:a"))).toEqual(
      shown(receipt).filter((id) => id !== "summary:a"),
    );
    expect(shown(releaseSeen(receipt, "popcorns"))).toEqual(
      shown(receipt).filter((id) => id !== "p1"),
    );
  });

  test("a held item keeps shown_at, and nothing to release returns the receipt", () => {
    const decided = receiptOf([{ ...seen(newTitleItem("T", "ai_fast", T0)), status: "approved" }]);
    expect(releaseSeen(decided, "title")).toBe(decided);
    const unseen = receiptOf([newTitleItem("T", "ai_fast", T0)]);
    expect(releaseSeen(unseen, "title")).toBe(unseen);
  });
});

describe("isTouched", () => {
  const fresh = () => newTitleItem("x", "ai_fast", T0);
  test("a fresh AI item is open", () => expect(isTouched(fresh())).toBe(false));
  test("shown", () => expect(isTouched({ ...fresh(), shown_at: T1 })).toBe(true));
  test("decided", () => expect(isTouched({ ...fresh(), status: "dropped" })).toBe(true));
  test("being rewritten", () => expect(isTouched({ ...fresh(), revising_at: T1 })).toBe(true));
  test("edited or revised by a person, even when pending again", () => {
    expect(isTouched(applyVersion(fresh(), "manual_edit", { text: "y" }, T1))).toBe(true);
    expect(isTouched(applyVersion(fresh(), "voice_revise", { text: "y" }, T1))).toBe(true);
  });
  test("an AI rewrite leaves it open", () =>
    expect(isTouched(applyVersion(fresh(), "ai_pro", { text: "y" }, T1))).toBe(false));
});

describe("deckOrder", () => {
  test("title, summaries in plan order, who took part, popcorns", () => {
    const receipt = receiptOf([
      pop(1, "One", { importance_rank: 2 }),
      newSummaryItem("summary:b", "b", "Open questions", "B", "ai_fast", T0),
      newDemographicsItem([], "ai_fast", T0),
      pop(2, "Two", { importance_rank: 1 }),
      newTitleItem("Title", "ai_fast", T0),
      newSummaryItem("summary:a", "a", "Agreements", "A", "ai_fast", T0),
    ]);
    expect(deckOrder(receipt).map((i) => i.id)).toEqual([
      "title",
      "summary:a",
      "summary:b",
      "demographics",
      "p2",
      "p1",
    ]);
  });

  test("shown popcorns first by shown_at then numeric id, then the rest by rank", () => {
    const receipt = receiptOf([
      pop(2, "a", { importance_rank: 1 }),
      pop(10, "b", { importance_rank: 9, shown_at: T1 }),
      pop(3, "c", { importance_rank: 8, shown_at: T1 }),
      pop(4, "d", { importance_rank: 7, shown_at: T0 }),
      pop(5, "e", { importance_rank: 2 }),
    ]);
    expect(deckOrder(receipt).map((i) => i.id)).toEqual(["p4", "p3", "p10", "p2", "p5"]);
  });
});

describe("renderReceipt and landscapeTextOf", () => {
  const approved = <I extends ReceiptItem>(i: I): I => ({ ...i, status: "approved" });
  const receipt = receiptOf([
    approved(newTitleItem("Park plans", "ai_fast", T0)),
    approved(newSummaryItem("summary:a", "a", "Agreements", "We agree on trees.", "ai_fast", T0)),
    newSummaryItem("summary:b", "b", "Open questions", "Pending text", "ai_fast", T0),
    approved(
      newDemographicsItem(
        [
          { key: "age", label: "Age group", value: "30s" },
          { key: "area", label: "Area", value: "" },
        ],
        "ai_fast",
        T0,
      ),
    ),
    approved(pop(1, "More benches", { kind: "need", importance_rank: 2 })),
    approved(pop(2, "A weekly market", { importance_rank: 1 })),
    pop(3, "Pending moment"),
    pop(4, "Dropped moment", { status: "dropped" }),
  ]);

  test("approved items only, in deck order, with catalog headings", () => {
    expect(renderReceipt(receipt, t)).toBe(
      [
        "# Park plans",
        "## Agreements\n\nWe agree on trees.",
        "## Who took part\n\n- Age group: 30s",
        "## Popcorns\n\n- **Idea:** A weekly market\n- **Need:** More benches",
      ].join("\n\n"),
    );
  });

  test("the landscape text leaves out who took part", () => {
    expect(landscapeTextOf(receipt, t)).toBe(
      [
        "# Park plans",
        "## Agreements\n\nWe agree on trees.",
        "## Popcorns\n\n- **Idea:** A weekly market\n- **Need:** More benches",
      ].join("\n\n"),
    );
  });

  test("nothing approved renders empty", () => {
    expect(renderReceipt(receiptOf([pop(1, "x")]), t)).toBe("");
  });

  test("every kind has a catalog label", () => {
    expect(RECEIPT_KINDS.map((k) => t(`verify.receipt.kind.${k}`))).toEqual([
      "Need",
      "Observation",
      "Distinction",
      "Practice",
      "Idea",
      "Objection",
      "Question",
      "Decision",
      "To do",
    ]);
  });
});

describe("resolvePlan", () => {
  test("the default template: the title and one summary", () => {
    expect(resolvePlan(DEFAULT_RECEIPT_TEMPLATE)).toEqual([
      { id: "title", block: "title" },
      { id: "summary", block: "summary" },
    ]);
  });

  test("every block on, in order; blocks that are off are left out", () => {
    const all: ReceiptTemplate = {
      ...DEFAULT_RECEIPT_TEMPLATE,
      demographics: { on: true, fields: [{ key: "age", label: "Age" }] },
      popcorns: { on: true, prompt: null, kinds: ["need"] },
    };
    expect(resolvePlan(all).map((e) => e.id)).toEqual([
      "title",
      "summary",
      "demographics",
      "popcorns",
    ]);
    expect(resolvePlan({ ...all, title: { on: false, prompt: null } }).map((e) => e.id)).toEqual([
      "summary",
      "demographics",
      "popcorns",
    ]);
  });
});

describe("the composed summary", () => {
  test("one item with id summary and no topic", () => {
    const item = newSummaryItem("summary", "", "Summary", "- A\n- B", "ai_fast", T0);
    expect(item).toMatchObject({
      id: "summary",
      block: "summary",
      topic_key: "",
      label: "Summary",
    });
    const receipt = receiptOf([{ ...item, status: "approved" }], {
      plan: resolvePlan(DEFAULT_RECEIPT_TEMPLATE),
    });
    expect(renderReceipt(receipt, t)).toBe("## Summary\n\n- A\n- B");
  });

  test("a receipt created before v2 keeps one card per topic, each under its own label", () => {
    const plan: PlanEntry[] = [
      { id: "title", block: "title" },
      { id: "summary:agreements", block: "summary", topic_key: "agreements", label: "Agreements" },
      { id: "summary:actions", block: "summary", topic_key: "actions", label: "Actions" },
    ];
    const approved = <I extends ReceiptItem>(i: I): I => ({ ...i, status: "approved" });
    const receipt = receiptOf(
      [
        approved(newSummaryItem("summary:actions", "actions", "Actions", "Plant", "ai_fast", T0)),
        approved(newTitleItem("Trees", "ai_fast", T0)),
        approved(
          newSummaryItem("summary:agreements", "agreements", "Agreements", "Trees", "ai_fast", T0),
        ),
      ],
      { plan, blocks: { title: { at: T0, last_chunk_at: T0 } } },
    );
    expect(deckOrder(receipt).map((i) => i.id)).toEqual([
      "title",
      "summary:agreements",
      "summary:actions",
    ]);
    expect(renderReceipt(receipt, t)).toBe(
      ["# Trees", "## Agreements\n\nTrees", "## Actions\n\nPlant"].join("\n\n"),
    );
    const view = toView(
      receipt,
      { artifactId: "a1", conversationId: "c1", landscapeStatus: null },
      NOW,
    );
    expect(view.plan).toEqual(plan);
    expect(view.items.map((i) => [i.id, i.block === "summary" ? i.label : null])).toEqual([
      ["title", null],
      ["summary:agreements", "Agreements"],
      ["summary:actions", "Actions"],
    ]);
  });
});

describe("left-out points on the summary", () => {
  test("does not list an included point as missing, even with different bullets or punctuation", () => {
    expect(
      parseSummaryOutput(
        "- Keep the library open.\n---LEFT_OUT---\n* keep the library open\n- Open it on Sunday.",
      ),
    ).toEqual({
      text: "- Keep the library open.",
      leftOut: ["Open it on Sunday."],
    });
  });
  test("only the explicit marker moves points off the summary card", () => {
    expect(parseSummaryOutput("- A\n---\n- B\n---\n---LEFT_OUT---\n- C\n---")).toEqual({
      text: "- A\n- B",
      leftOut: ["C"],
    });
    expect(parseSummaryOutput("- A\n---\n- B")).toEqual({ text: "- A\n- B", leftOut: [] });
  });

  test("parseSummaryOutput splits the list from the points below the mark", () => {
    expect(
      parseSummaryOutput(
        "```markdown\n- A\n- B\n---LEFT_OUT---\n- Parking\n* parking\n1. Dogs  on  leads\n\n```",
      ),
    ).toEqual({ text: "- A\n- B", leftOut: ["Parking", "Dogs on leads"] });
  });

  test("without the mark the whole answer is the list", () =>
    expect(parseSummaryOutput("```\n- A\n```")).toEqual({ text: "- A", leftOut: [] }));

  test("a mark with nothing below it leaves nothing out; at most five points", () => {
    expect(parseSummaryOutput("- A\n--- LEFT_OUT ---")).toEqual({ text: "- A", leftOut: [] });
    const many = ["1", "2", "3", "4", "5", "6"].map((n) => `- P${n}`).join("\n");
    expect(parseSummaryOutput(`- A\n---LEFT_OUT---\n${many}`).leftOut).toHaveLength(5);
  });

  test("they are in the view but never in the approved markdown or a share", () => {
    const item = newSummaryItem("summary", "", "Summary", "- A", "ai_fast", T0, ["Parking"]);
    expect(item.left_out).toEqual(["Parking"]);
    expect(item.history[0]?.snapshot).toEqual({ text: "- A", left_out: ["Parking"] });
    const receipt = receiptOf([{ ...item, status: "approved" }], {
      plan: resolvePlan(DEFAULT_RECEIPT_TEMPLATE),
    });
    expect(renderReceipt(receipt, t)).toBe("## Summary\n\n- A");
    const view = toView(
      receipt,
      { artifactId: "a", conversationId: "c", landscapeStatus: null },
      NOW,
    );
    expect(view.items[0]).toMatchObject({ left_out: ["Parking"] });
    const shared = toSharedView(receipt, { approvedAt: null }, { language: "en" }, t);
    expect(JSON.stringify(shared)).not.toContain("Parking");
  });

  test("a version without them clears them; one with other points replaces them", () => {
    const item = newSummaryItem("summary", "", "Summary", "- A", "ai_fast", T0, ["Parking"]);
    const moved = applyVersion(item, "voice_revise", { text: "- A\n- Parking" }, T1);
    expect("left_out" in moved).toBe(false);
    const other = applyVersion(item, "ai_fast", { text: "- A", left_out: ["Dogs"] }, T1);
    expect(other.left_out).toEqual(["Dogs"]);
    // Only the points changed: still a new version.
    expect(other.rev).toBe(2);
  });

  test("a summary without them is stored as before", () => {
    const item = newSummaryItem("summary", "", "Summary", "- A", "ai_fast", T0);
    expect("left_out" in item).toBe(false);
    expect(item.history[0]?.snapshot).toEqual({ text: "- A" });
  });
});

describe("stripFence", () => {
  test("a markdown fence around the whole answer", () =>
    expect(stripFence("```markdown\n- A\n- B\n```")).toBe("- A\n- B"));
  test("a bare fence", () => expect(stripFence("  ```\n- A\n```\n")).toBe("- A"));
  test("a fence with trailing spaces after the language", () =>
    expect(stripFence("```md   \r\n- A\r\n```")).toBe("- A"));
  test("an inner fenced block with prose around it stays", () => {
    const text = "Before\n```\ncode\n```\nAfter";
    expect(stripFence(text)).toBe(text);
  });
  test("plain text is trimmed only", () => expect(stripFence("  - A  ")).toBe("- A"));
});

describe("shapeTitle", () => {
  test("rejects review labels without removing a real conversation about cards", () => {
    expect(shapeTitle("Check card 2: 5.30 for 4 weeks.")).toBe("");
    expect(shapeTitle("Hospital cleaners propose 00:15 bus; driver cites six-minute detour")).toBe(
      "Hospital cleaners propose 00:15 bus",
    );
    expect(shapeTitle("Later buses; earlier trams")).toBe("Later buses; earlier trams");
    expect(shapeTitle("DEMBRANE feedback")).toBe("dembrane feedback");
    expect(shapeTitle("Card 1: New bus route")).toBe("");
    expect(shapeTitle("Changes to the travel card for students")).toBe(
      "Changes to the travel card for students",
    );
  });

  test("plain text on one line", () => {
    expect(shapeTitle('"Park plans\nfor the north"')).toBe("Park plans for the north");
    expect(shapeTitle("# **Park plans**")).toBe("Park plans");
  });

  test("a title in a fence", () => {
    expect(shapeTitle("```\nPark plans\n```")).toBe("Park plans");
    expect(shapeTitle("```markdown\n# Park plans\n```")).toBe("Park plans");
  });

  test("cut to TITLE_MAX code points at a word boundary", () => {
    const long = "Benches and trees for the park near the school and the library on the hill";
    const shaped = shapeTitle(long);
    expect([...shaped].length).toBeLessThanOrEqual(TITLE_MAX);
    expect(long.startsWith(shaped)).toBe(true);
    expect(long[shaped.length]).toBe(" ");
  });

  test("cutAtWord counts code points and hard-cuts one long word", () => {
    expect(cutAtWord("ab cd", 4)).toBe("ab");
    expect(cutAtWord("ab cd", 5)).toBe("ab cd");
    expect(cutAtWord("abcdef", 3)).toBe("abc");
    expect(cutAtWord("😀😀 😀😀", 3)).toBe("😀😀");
  });
});

describe("shapeReceiptPopcorns", () => {
  const transcript = "We said   the Park needs more  BENCHES near the school.";
  const all = DEFAULT_RECEIPT_TEMPLATE.popcorns.kinds;

  test("cleans phrases and keeps a final question mark", () => {
    const out = shapeReceiptPopcorns(
      [
        { phrase: '  "More   benches."  ', kind: "need", importance: 3 },
        { phrase: "Who pays for it?", kind: "question", importance: 3 },
        { phrase: "Plant trees!", kind: "idea", importance: 3 },
        { phrase: "Fix the lights;", kind: "todo", importance: 3 },
      ],
      transcript,
      all,
    );
    expect(out.map((p) => p.phrase)).toEqual([
      "More benches",
      "Who pays for it?",
      "Plant trees",
      "Fix the lights",
    ]);
  });

  test("trims a long run of end marks and quotes", () => {
    const out = shapeReceiptPopcorns(
      [{ phrase: `"“Plant trees${"!.".repeat(50_000)}”"`, kind: "idea", importance: 3 }],
      transcript,
      all,
    );
    expect(out.map((p) => p.phrase)).toEqual(["Plant trees"]);
  });

  test("skips empty, too long, inner quotes and repeats", () => {
    const longPhrase = "x".repeat(popcornShared.MAX_POPCORN_PHRASE_CHARS + 1);
    const manyWords = Array.from({ length: 22 }, () => "w").join(" ");
    const out = shapeReceiptPopcorns(
      [
        { phrase: " . ", kind: "idea", importance: 5 },
        { phrase: longPhrase, kind: "idea", importance: 5 },
        { phrase: manyWords, kind: "idea", importance: 5 },
        { phrase: 'They said "no" to it', kind: "idea", importance: 5 },
        { phrase: "They said “no”", kind: "idea", importance: 5 },
        { phrase: "Same thing", kind: "idea", importance: 5 },
        { phrase: "same  THING.", kind: "idea", importance: 5 },
      ],
      transcript,
      all,
    );
    expect(out.map((p) => p.phrase)).toEqual(["Same thing"]);
  });

  test("21 words pass", () => {
    const words = Array.from({ length: 21 }, () => "w").join(" ");
    expect(
      shapeReceiptPopcorns([{ phrase: words, kind: "idea", importance: 1 }], "", all),
    ).toHaveLength(1);
  });

  test("keeps a quote only when the transcript holds it", () => {
    const out = shapeReceiptPopcorns(
      [
        { phrase: "Benches", kind: "need", importance: 2, quote: "the park needs more benches" },
        { phrase: "Lights", kind: "need", importance: 1, quote: "we need lights" },
      ],
      transcript,
      all,
    );
    expect(out.map((p) => p.quote)).toEqual(["the park needs more benches", null]);
    expect(out).toHaveLength(2);
  });

  test("never maps an unrecognised or disabled kind to an unrelated type", () => {
    const shaped = (kind: string, kinds: ReceiptTemplate["popcorns"]["kinds"]) =>
      shapeReceiptPopcorns([{ phrase: "x", kind, importance: 1 }], "", kinds)[0]?.kind;
    expect(shaped("tension", all)).toBeUndefined();
    expect(shaped("todo", ["need", "observation"])).toBeUndefined();
    expect(shaped("todo", ["decision"])).toBeUndefined();
    expect(shaped(" Idea ", ["idea", "need"])).toBe("idea");
    expect(shaped("idea", ["idea", "need"])).toBe("idea");
  });

  test("sorts by importance, stable among equals", () => {
    const out = shapeReceiptPopcorns(
      [
        { phrase: "a", kind: "idea", importance: 2 },
        { phrase: "b", kind: "idea", importance: 5 },
        { phrase: "c", kind: "idea", importance: 2 },
        { phrase: "d", kind: "idea", importance: 5, replaces: "p3" },
      ],
      "",
      all,
    );
    expect(out.map((p) => p.phrase)).toEqual(["b", "d", "a", "c"]);
    expect(out[1]?.replaces).toBe("p3");
    expect(out[0]?.replaces).toBeNull();
  });
});

describe("mergePopcorns", () => {
  const now = new Date(T2);
  const popcorns = (r: Receipt) => r.items.filter((i): i is PopcornItem => i.block === "popcorn");
  const byId = (r: Receipt, id: string) => popcorns(r).find((i) => i.id === id);

  test("a locked item is unchanged in every field; the input is not changed", () => {
    const locked = pop(1, "Shown one", { shown_at: T1, importance_rank: 5, quote: "q one" });
    const receipt = deepFreeze(
      receiptOf([newTitleItem("T", "ai_fast", T0), locked, pop(2, "Open one")]),
    );
    const before = structuredClone(receipt);
    const out = mergePopcorns(
      receipt,
      [cand("Rewrite", { replaces: "p1" }), cand("shown ONE"), cand("New", { quote: "Q  one" })],
      "ai_pro",
      now,
    );
    expect(byId(out, "p1")).toEqual(locked);
    expect(receipt).toEqual(before);
    expect(popcorns(out).map((i) => i.id)).toEqual(["p1", "p2"]);
  });

  test("every kind of touched item is locked", () => {
    const items = [
      pop(1, "shown", { shown_at: T1 }),
      pop(2, "approved", { status: "approved" }),
      pop(3, "dropped", { status: "dropped" }),
      pop(4, "revising", { revising_at: T1 }),
      applyVersion(
        pop(5, "edited"),
        "manual_edit",
        { phrase: "edited", kind: "idea", quote: null },
        T1,
      ),
      applyVersion(
        pop(6, "revised"),
        "voice_revise",
        { phrase: "revised", kind: "idea", quote: null },
        T1,
      ),
    ];
    const receipt = receiptOf(items);
    const out = mergePopcorns(
      receipt,
      items.map((i) => cand(`new for ${i.id}`, { replaces: i.id })),
      "ai_pro",
      now,
    );
    for (const i of items) expect(byId(out, i.id)).toEqual(i);
    expect(popcorns(out)).toHaveLength(items.length);
  });

  test("replaces on an open item rewrites it once, with a new version", () => {
    const receipt = receiptOf([
      pop(1, "Old", { importance_rank: 1 }),
      pop(2, "Other", { importance_rank: 2 }),
    ]);
    const out = mergePopcorns(
      receipt,
      [cand("Better", { replaces: "p2" }), cand("Also better", { replaces: "p2" })],
      "ai_pro",
      now,
    );
    const p2 = byId(out, "p2");
    expect(p2?.phrase).toBe("Better");
    expect(p2?.rev).toBe(2);
    expect(p2?.history[1]?.source).toBe("ai_pro");
    expect(popcorns(out)).toHaveLength(2);
    expect(p2?.importance_rank).toBe(1);
    expect(byId(out, "p1")?.importance_rank).toBe(2);
  });

  test("the same phrase targets the open item; an identical snapshot adds no version", () => {
    const receipt = receiptOf([
      pop(1, "Benches", { importance_rank: 1 }),
      pop(2, "Trees", { importance_rank: 2 }),
    ]);
    const out = mergePopcorns(
      receipt,
      [cand("trees", { kind: "idea" }), cand("Trees", { kind: "idea" })],
      "ai_fast",
      now,
    );
    expect(byId(out, "p2")?.phrase).toBe("trees");
    expect(byId(out, "p2")?.rev).toBe(2);

    const same = mergePopcorns(receipt, [cand("Trees", { kind: "idea" })], "ai_fast", now);
    expect(byId(same, "p2")?.rev).toBe(1);
    expect(byId(same, "p2")?.importance_rank).toBe(1);
    expect(byId(same, "p1")?.importance_rank).toBe(2);
  });

  test("an unknown replaces falls through to the phrase, then to a new item", () => {
    const receipt = receiptOf([pop(1, "Benches")]);
    const out = mergePopcorns(
      receipt,
      [cand("Benches", { replaces: "p99", kind: "todo" }), cand("Lights", { replaces: "p98" })],
      "ai_fast",
      now,
    );
    expect(byId(out, "p1")?.kind).toBe("todo");
    expect(byId(out, "p2")?.phrase).toBe("Lights");
  });

  test("duplicate phrase and duplicate quote of a locked item are dropped; null quotes never match", () => {
    const receipt = receiptOf([
      pop(1, "Benches", { shown_at: T1, quote: "we need benches" }),
      pop(2, "Lamps", { shown_at: T1 }),
    ]);
    const out = mergePopcorns(
      receipt,
      [cand("BENCHES"), cand("Seats", { quote: "We need  benches" }), cand("Lights")],
      "ai_fast",
      now,
    );
    expect(popcorns(out).map((i) => i.phrase)).toEqual(["Benches", "Lamps", "Lights"]);
  });

  test("new ids come from the counter, never reused", () => {
    const receipt = receiptOf([pop(1, "a")], { next_popcorn: 7 });
    const out = mergePopcorns(receipt, [cand("b"), cand("c")], "ai_fast", now);
    expect(popcorns(out).map((i) => i.id)).toEqual(["p1", "p7", "p8"]);
    expect(out.next_popcorn).toBe(9);
    const added = byId(out, "p7");
    expect(added?.status).toBe("pending");
    expect(added?.shown_at).toBeNull();
    expect(added?.history).toEqual([
      { rev: 1, at: T2, source: "ai_fast", snapshot: { phrase: "b", kind: "need", quote: null } },
    ]);
  });

  test("stops adding at POPCORN_MAX but still rewrites open items", () => {
    const items = Array.from({ length: POPCORN_MAX }, (_, i) =>
      pop(i + 1, `phrase ${i + 1}`, { importance_rank: i + 1 }),
    );
    const receipt = receiptOf(items);
    const out = mergePopcorns(
      receipt,
      [cand("brand new"), cand("rewritten", { replaces: "p40" })],
      "ai_fast",
      now,
    );
    expect(popcorns(out)).toHaveLength(POPCORN_MAX);
    expect(byId(out, "p40")?.phrase).toBe("rewritten");
    expect(out.next_popcorn).toBe(receipt.next_popcorn);
  });

  test("open items are ranked after the highest locked rank: named first, then the rest", () => {
    const receipt = receiptOf([
      pop(1, "locked low", { shown_at: T1, importance_rank: 4 }),
      pop(2, "locked high", { status: "approved", importance_rank: 2 }),
      pop(3, "open a", { importance_rank: 1 }),
      pop(4, "open b", { importance_rank: 3 }),
      pop(5, "open c", { importance_rank: 5 }),
    ]);
    const out = mergePopcorns(
      receipt,
      [cand("new one"), cand("open c better", { replaces: "p5" })],
      "ai_fast",
      now,
    );
    const rank = (id: string) => byId(out, id)?.importance_rank;
    expect(rank("p1")).toBe(4);
    expect(rank("p2")).toBe(2);
    expect(rank("p6")).toBe(5);
    expect(rank("p5")).toBe(6);
    expect(rank("p3")).toBe(7);
    expect(rank("p4")).toBe(8);
  });

  test("with no locked items ranks start at 1", () => {
    const out = mergePopcorns(receiptOf([]), [cand("a"), cand("b")], "ai_fast", now);
    expect(popcorns(out).map((i) => [i.id, i.importance_rank])).toEqual([
      ["p1", 1],
      ["p2", 2],
    ]);
  });

  test("other blocks are left alone", () => {
    const title = newTitleItem("T", "ai_fast", T0);
    const out = mergePopcorns(receiptOf([title]), [cand("a")], "ai_fast", now);
    expect(out.items[0]).toBe(title);
  });
});

describe("unlock", () => {
  const approved = (n: number) => pop(n, `p${n}`, { status: "approved" });

  test("three approvals unlock", () => {
    expect(applyUnlock(receiptOf([approved(1), approved(2)]), NOW).unlocked_at).toBeNull();
    expect(
      applyUnlock(receiptOf([approved(1), approved(2), approved(3), pop(4, "x")]), NOW).unlocked_at,
    ).toBe(NOW.toISOString());
  });

  test("everything written and decided unlocks", () => {
    const plan = [{ id: "title", block: "title" as const }];
    const decided = newTitleItem("T", "ai_fast", T0);
    const written = { title: { at: T0, last_chunk_at: T0 } };
    expect(
      applyUnlock(receiptOf([{ ...decided, status: "dropped" }], { plan, blocks: written }), NOW)
        .unlocked_at,
    ).toBe(NOW.toISOString());
    expect(
      applyUnlock(receiptOf([decided], { plan, blocks: written }), NOW).unlocked_at,
    ).toBeNull();
    expect(applyUnlock(receiptOf([], { plan, blocks: written }), NOW).unlocked_at).toBeNull();
    expect(
      applyUnlock(receiptOf([{ ...decided, status: "dropped" }], { plan, blocks: {} }), NOW)
        .unlocked_at,
    ).toBeNull();
  });

  describe("min(3, cards) decided once every block is written", () => {
    const plan = resolvePlan(DEFAULT_RECEIPT_TEMPLATE);
    const written = {
      title: { at: T0, last_chunk_at: T0 },
      summary: { at: T0, last_chunk_at: T0 },
    };
    const title = newTitleItem("T", "ai_fast", T0);
    const summary = newSummaryItem("summary", "", "Summary", "S", "ai_fast", T0);
    const r = (items: ReceiptItem[], over: Partial<Receipt> = {}) =>
      unlocks(receiptOf(items, { plan, blocks: written, ...over }));

    test("two cards both decided unlock", () =>
      expect(
        r([
          { ...title, status: "approved" },
          { ...summary, status: "approved" },
        ]),
      ).toBe(true));
    test("two cards with one pending do not", () =>
      expect(r([{ ...title, status: "approved" }, summary])).toBe(false));
    test("one approved and one dropped unlock", () =>
      expect(
        r([
          { ...title, status: "approved" },
          { ...summary, status: "dropped" },
        ]),
      ).toBe(true));
    test("three decided of ten unlock", () => {
      const cards = Array.from({ length: 10 }, (_, n) =>
        pop(n + 1, `p${n + 1}`, n < 3 ? { status: "dropped" } : {}),
      );
      const plan10: PlanEntry[] = [{ id: "popcorns", block: "popcorns" }];
      const fast = { popcorns: { at: T0, last_chunk_at: T0 } };
      expect(r(cards, { plan: plan10, blocks: fast })).toBe(true);
      expect(r(cards.slice(1), { plan: plan10, blocks: fast })).toBe(false);
    });
    test("title decided while the summary block is unwritten does not", () =>
      expect(r([{ ...title, status: "approved" }], { blocks: { title: written.title } })).toBe(
        false,
      ));
  });

  test("once set it stays", () => {
    const receipt = receiptOf([pop(1, "x")], { unlocked_at: T0 });
    expect(applyUnlock(receipt, NOW).unlocked_at).toBe(T0);
  });
});

describe("upgradeDue", () => {
  const fast = { popcorns: { at: T1, last_chunk_at: T0 } };
  const upgrade = (over: Partial<NonNullable<Receipt["upgrade"]>>): Receipt["upgrade"] => ({
    state: "done",
    last_chunk_at: T0,
    started_at: T1,
    finished_at: T2,
    attempts: 1,
    ...over,
  });

  test("needs popcorns in the plan and a fast pass", () => {
    expect(upgradeDue(receiptOf([]), NOW)).toBe(false);
    expect(upgradeDue(receiptOf([], { blocks: fast }), NOW)).toBe(true);
    expect(
      upgradeDue(receiptOf([], { blocks: fast, plan: [{ id: "title", block: "title" }] }), NOW),
    ).toBe(false);
  });

  test("due for a newer fast pass, a stale run, or a failure with attempts left", () => {
    const at = (u: Receipt["upgrade"]) =>
      upgradeDue(receiptOf([], { blocks: fast, upgrade: u }), NOW);
    expect(at(upgrade({}))).toBe(false);
    expect(at(upgrade({ last_chunk_at: "2026-12-01T09:00:00.000Z" }))).toBe(true);
    expect(at(upgrade({ state: "running", started_at: "2026-12-01T10:04:00.000Z" }))).toBe(false);
    expect(at(upgrade({ state: "running", started_at: "2026-12-01T10:03:00.000Z" }))).toBe(true);
    expect(at(upgrade({ state: "failed", attempts: 1 }))).toBe(true);
    expect(at(upgrade({ state: "failed", attempts: 2 }))).toBe(false);
    expect(at(upgrade({ state: "skipped", reason: "finished" }))).toBe(false);
  });
});

describe("toView", () => {
  test("deck order, no history, previous only after a voice rewrite, stale revising_at nulled", () => {
    const title = applyVersion(
      newTitleItem("Old", "ai_fast", T0),
      "voice_revise",
      { text: "New" },
      T1,
      {
        from: T0,
        until: T1,
      },
    );
    const edited = applyVersion(
      pop(1, "a"),
      "manual_edit",
      { phrase: "b", kind: "idea", quote: null },
      T1,
    );
    const revisingStale = pop(2, "c", { revising_at: "2026-12-01T10:00:00.000Z" });
    const revisingNow = pop(3, "d", {
      revising_at: "2026-12-01T10:04:30.000Z",
      importance_rank: 9,
    });
    const receipt = receiptOf([edited, revisingStale, revisingNow, title], {
      seq: 7,
      blocks: { title: { at: T1, last_chunk_at: T0 } },
      unlocked_at: T2,
    });
    const view = toView(
      receipt,
      { artifactId: "a1", conversationId: "c1", landscapeStatus: null },
      NOW,
    );

    expect(view.items.map((i) => i.id)).toEqual(["title", "p1", "p2", "p3"]);
    for (const i of view.items) expect("history" in i).toBe(false);
    expect(view.items[0]).toMatchObject({
      text: "New",
      last_source: "voice_revise",
      previous: { text: "Old" },
    });
    expect(view.items[1]).toMatchObject({
      phrase: "b",
      last_source: "manual_edit",
      previous: null,
    });
    expect(view.items[2]?.revising_at).toBeNull();
    expect(view.items[3]?.revising_at).toBe("2026-12-01T10:04:30.000Z");
    expect(view).toMatchObject({
      artifact_id: "a1",
      conversation_id: "c1",
      seq: 7,
      blocks: ["title"],
      upgrade: { state: null, due: false },
      finish_unlocked: true,
      title_max: 60,
      landscape_status: null,
    });
  });
});

describe("toSharedView", () => {
  const approved = <I extends ReceiptItem>(i: I): I => ({ ...i, status: "approved" });
  const receipt = receiptOf([
    pop(1, "More benches", { status: "approved", kind: "need", quote: "we need benches" }),
    approved(newSummaryItem("summary:a", "a", "Agreements", "We agree.", "ai_fast", T0)),
    newSummaryItem("summary:b", "b", "Open questions", "Pending", "ai_fast", T0),
    approved(
      newDemographicsItem([{ key: "age", label: "Age group", value: "30s" }], "ai_fast", T0),
    ),
    approved(newTitleItem("Park plans", "ai_fast", T0)),
    pop(2, "Dropped", { status: "dropped" }),
    pop(3, "Pending"),
  ]);
  const view = toSharedView(receipt, { approvedAt: T2 }, { language: "nl" }, t);

  test("approved items only, deck order, no who took part", () => {
    expect(view.items).toEqual([
      { id: "title", block: "title", text: "Park plans" },
      { id: "summary:a", block: "summary", label: "Agreements", text: "We agree." },
      {
        id: "p1",
        block: "popcorn",
        phrase: "More benches",
        kind: "need",
        quote: "we need benches",
      },
    ]);
  });

  test("the landscape markdown, the checked time and the language; nothing else", () => {
    expect(view.markdown).toBe(landscapeTextOf(receipt, t));
    expect(view.markdown).not.toContain("Who took part");
    expect(view.checked_at).toBe(T2);
    expect(view.language).toBe("nl");
    expect(Object.keys(view).sort()).toEqual(["checked_at", "items", "language", "markdown"]);
    const body = JSON.stringify(view);
    for (const leak of ["status", "rev", "shown_at", "history", "seq", "30s"])
      expect(body).not.toContain(`"${leak}"`);
    expect(body).not.toContain("30s");
  });
});

test("discussion is attached to a visit, never inferred after an open card or copied into the next version", () => {
  const at = (s: number) => new Date(Date.parse(T0) + s * 1000).toISOString();
  const shown = (id: string, second: number, rev: number) => ({
    event_id: id,
    occurred_at: at(second),
    payload: { type: "shown" as const, item_id: "title", rev },
  });
  const left = (id: string, second: number) => ({
    event_id: id + "end",
    occurred_at: at(second),
    payload: { type: "left" as const, visit: id },
  });
  const result = conversationHistory(
    null,
    [shown("a", 0, 1), shown("b", 10, 2), left("a", 14), left("b", 20), shown("c", 22, 3)],
    [
      {
        timestamp: at(20),
        transcript: "First. Second.",
        segments: {
          seconds: 20,
          sentences: [
            { text: "First.", start: 1, end: 10 },
            { text: "Second.", start: 12, end: 14 },
          ],
        },
      },
      { timestamp: at(25), transcript: "Unattributed." },
      {
        timestamp: at(15),
        transcript: null,
        segments: { seconds: 3, sentences: [{ text: "Hidden.", start: 1, end: 2 }] },
      },
    ],
    new Map(),
  );
  expect(result.events).toHaveLength(3);
  expect(result.events[0]?.discussion).toEqual({
    text: "First.",
    until: at(10),
    approximate: false,
  });
  expect(result.events[1]?.discussion).toEqual({
    text: "Second.",
    until: at(20),
    approximate: false,
  });
  expect(result.events[2]?.discussion).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain("Hidden");
});

test("explicit comments follow the disclosed visit, even when a question repeats", () => {
  const at = "2026-01-05T05:30:00.000Z";
  const visit = (id: string, disclosed = true) => ({
    event_id: id,
    occurred_at: at,
    payload: {
      type: "explore" as const,
      source: "host" as const,
      text: "What would you change?",
      feedback_disclosed: disclosed,
    },
  });
  const note = (id: string, signal: "positive" | "unclear") => ({
    event_id: id + signal,
    occurred_at: at,
    payload: { type: "question_feedback" as const, visit: id, signal },
  });
  const { events } = conversationHistory(
    null,
    [
      visit("first"),
      visit("second"),
      visit("old", false),
      note("first", "positive"),
      note("first", "positive"),
      note("first", "unclear"),
      note("old", "unclear"),
      note("unknown", "positive"),
    ],
    [],
    new Map(),
  );
  expect(events).toHaveLength(3);
  expect(events[0]).toMatchObject({ type: "explore", feedback: ["positive", "unclear"] });
  expect(events[1]).not.toHaveProperty("feedback");
  expect(events[2]).not.toHaveProperty("feedback");
});
