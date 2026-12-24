import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { newId } from "@dembrane/core";
import { createDb } from "@dembrane/db";
import { type CompletionRequest, FakeCompleter } from "@dembrane/llm";
import type { Logger } from "@dembrane/observability";
import { freshDatabase } from "../../popcorn/test/fixtures/tick/seed";
import type { PilotSnapshot } from "../src/pilot/contract";
import { linkKinds } from "../src/pilot/links";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const project = newId();
setDefaultTimeout(60_000);

/** A chain of points, each linked to the next, one conversation per point. */
const chain = (links: number) => {
  const ids = Array.from({ length: links + 1 }, (_, i) => `p${i}`);
  const snapshot = {
    points: ids.map((id) => ({ id, conversationId: `c-${id}`, phrase: `Phrase ${id}` })),
    conversations: ids.map((id) => ({ id: `c-${id}`, title: `Title ${id}` })),
  } as unknown as PilotSnapshot;
  const pairs = ids.slice(1).map((id, i) => [ids[i], id] as [string, string]);
  return { snapshot, pairs };
};
const numbers = (r: CompletionRequest) =>
  [...String(r.user).matchAll(/"pair":(\d+)/g)].map((m) => Number(m[1]));
const all = (kind: string) => (r: CompletionRequest) =>
  JSON.stringify({ links: numbers(r).map((pair) => ({ pair, kind })) });

(admin ? describe : describe.skip)("reading the links of a Map", () => {
  let database: ReturnType<typeof createDb>;
  const read = (
    completer: FakeCompleter,
    { snapshot, pairs }: ReturnType<typeof chain>,
    { room = true, entity = "points" as "points" | "conversations" } = {},
  ) =>
    linkKinds(
      {
        db: database.db,
        completer,
        logger: { warn: () => {} } as unknown as Logger,
        mayRead: async () => room,
      },
      project,
      snapshot,
      { entity, pairs },
    );

  beforeAll(async () => {
    database = createDb({
      url: await freshDatabase(admin as string, `map_links_${process.pid}`),
      poolMax: 4,
    });
    await database.client`insert into project (id, name, language, is_conversation_allowed) values (${project}, 'Map', 'en', true)`;
  });
  beforeEach(async () => {
    await database.client`delete from project_map_link`;
  });
  afterAll(() => database?.close());

  test("a large Map is read a hundred links at a time until it is done", async () => {
    const model = new FakeCompleter().on("PAIRS", all("strong"));
    const map = chain(130);
    const first = await read(model, map);
    expect(first.more).toBe(true);
    expect(first.kinds.filter(Boolean)).toHaveLength(100);
    expect(model.calls).toHaveLength(4);
    const second = await read(model, map);
    expect(second).toEqual({ kinds: Array(130).fill("strong"), more: false });
    expect(model.calls).toHaveLength(6);
  });

  test("a failing model is not asked again in a loop", async () => {
    const model = new FakeCompleter().on("PAIRS", () => {
      throw new Error("down");
    });
    expect(await read(model, chain(130))).toEqual({ kinds: Array(130).fill(null), more: false });
    expect(model.calls).toHaveLength(4);
  });

  test("a used-up budget pays for nothing and still shows what was read before", async () => {
    const model = new FakeCompleter().on("PAIRS", all("duplicate"));
    await read(model, chain(1));
    expect(await read(model, chain(2), { room: false })).toEqual({
      kinds: ["duplicate", null],
      more: false,
    });
    expect(model.calls).toHaveLength(1);
  });

  test("rewritten words are read again", async () => {
    const model = new FakeCompleter().on("no shade", all("negation")).on("PAIRS", all("strong"));
    const map = chain(1);
    expect((await read(model, map)).kinds).toEqual(["strong"]);
    const points = map.snapshot.points.map((p, i) =>
      i ? { ...p, phrase: "There is no shade" } : p,
    );
    expect((await read(model, { ...map, snapshot: { ...map.snapshot, points } })).kinds).toEqual([
      "negation",
    ]);
  });

  test("conversations are compared on their title and key points", async () => {
    const model = new FakeCompleter().on("PAIRS", all("long_shot"));
    const { snapshot } = chain(1);
    const pairs: [string, string][] = [["c-p0", "c-p1"]];
    expect((await read(model, { snapshot, pairs }, { entity: "conversations" })).kinds).toEqual([
      "long_shot",
    ]);
    expect(String(model.calls[0]?.user)).toContain("Title p0\\nPhrase p0");
  });
});
