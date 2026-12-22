import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { conv, costSession, summarize } from "./fixtures/tick/cost-session";

// What a read of a seeded session asks of the model: how many requests, and on which group.
// A table says some sixty sentences (about 9,000 characters) and its first ten phrases are judged.
// Needs a scratch Postgres with pgvector: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;

run("what a popcorn read asks of the model", () => {
  setDefaultTimeout(300_000);
  const open: { close(): Promise<void> }[] = [];
  afterAll(async () => {
    for (const s of open) await s.close();
  });

  for (const [tables, cold, again] of [
    [30, 350, 120],
    [100, 800, 120],
  ] as const) {
    test(`a session of ${tables}: the first read, then a read after one table spoke`, async () => {
      const s = await costSession(
        admin as string,
        `popcorn_costs_${tables}_${process.pid}`,
        tables,
      );
      open.push(s);
      const first = summarize((await s.read("manual")).calls);
      // One request a kind for each ten phrases a table holds, not one a phrase.
      expect(first.by.validate?.calls).toBeLessThanOrEqual(tables * 2);
      expect(first.by.classify?.calls).toBeLessThanOrEqual(tables);
      expect(first.total.calls).toBeLessThanOrEqual(cold);
      // Every request is a light one: the fast text group, never the smart one.
      expect(Object.keys(first.groups)).toEqual(["text_fast"]);
      // Every request of the read is answered without thinking: evidence and tensions too.
      expect(Object.keys(first.by)).toEqual(expect.arrayContaining(["validate", "positions"]));
      for (const [kind, asked] of Object.entries(first.by))
        expect([kind, first.thinkingOff[kind] ?? 0]).toEqual([kind, asked.calls]);

      await s.say(1, 3);
      const next = summarize((await s.read("manual")).calls);
      expect(next.total.calls).toBeLessThanOrEqual(again);
      // Only the table that spoke is read again and its phrases judged again.
      expect(next.by.extract?.calls).toBe(1);
      expect(next.by.positions?.calls).toBe(1);
      expect(next.by.collisions?.calls ?? 0).toBeLessThanOrEqual(1);
      for (const [kind, asked] of Object.entries(next.by))
        expect([kind, next.thinkingOff[kind] ?? 0]).toEqual([kind, asked.calls]);
    });
  }

  test("a live finish read judges the table that finished and nothing more", async () => {
    const s = await costSession(admin as string, `popcorn_costs_live_${process.pid}`, 30);
    open.push(s);
    await s.read("manual");
    await s.goLive();
    await s.say(1, 2);
    const finish = summarize((await s.read("finish", [conv(1)])).calls);
    expect(finish.by.extract?.calls).toBe(1);
    expect(finish.total.calls).toBeLessThanOrEqual(10);
  });
});
