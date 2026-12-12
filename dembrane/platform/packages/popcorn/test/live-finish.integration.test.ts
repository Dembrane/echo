import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { conv, SESSION_WIDE, session } from "./fixtures/tick/session";

// A finish read of a live session reads what finished; the scheduled reads do the rest.
// Needs a scratch Postgres with pgvector: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const WIDE = [...SESSION_WIDE, "stakeholders,relations", "handed"];

run("finish reads of a live session of 100 tables", () => {
  setDefaultTimeout(120_000);
  let s: Awaited<ReturnType<typeof session>>;

  beforeAll(async () => {
    s = await session(admin as string, "popcorn_live_finish_test", 100);
    await s.read("manual");
    await s.goLive();
    s.maps.length = 0;
  });
  afterAll(async () => {
    await s?.close();
  });

  test("one finished table is read alone, while others keep talking", async () => {
    for (let i = 1; i <= 21; i++) await s.say(i);
    const got = await s.read("finish", [conv(1)]);
    expect(got.out.status).toBe("ok");
    expect(got.by.extract).toBe(1);
    for (const label of WIDE) expect(got.by[label]).toBeUndefined();
    expect(got.total).toBeLessThanOrEqual(10);
    expect(s.maps).toEqual([]);
  });

  test("the booked read stays where it is however many finishes come", async () => {
    const before = await s.booked();
    expect(before.length).toBe(1);
    for (const i of [2, 3]) await s.read("finish", [conv(i)]);
    expect(await s.booked()).toEqual(before);
  });

  test("the scheduled read then does the session-wide views and the map", async () => {
    const got = await s.read("scheduled");
    expect(got.out.status).toBe("ok");
    expect(got.by["stakeholders,relations"]).toBe(1);
    expect(got.by.handed).toBe(1);
    expect(s.maps.length).toBe(1);
  });

  test("many tables finishing at once are held to the call cap; the schedule reads the rest", async () => {
    for (let i = 31; i <= 90; i++) await s.say(i);
    const burst = await s.read(
      "finish",
      Array.from({ length: 60 }, (_, i) => conv(i + 31)),
    );
    expect(burst.total).toBeLessThanOrEqual(80);
    expect(burst.by.extract).toBe(20);
    const rest = await s.read("scheduled");
    expect(rest.by.extract).toBe(40);
  });

  test("a scheduled read that finds the loop busy comes back shortly", async () => {
    await s.raw`delete from scheduled_task`;
    await s.hold();
    const before = Date.now();
    const got = await s.read("scheduled");
    expect(got.out.status).toBe("duplicate");
    const [at] = await s.booked();
    expect(new Date(at as string).getTime() - before).toBeLessThan(60_000);
  });
});
