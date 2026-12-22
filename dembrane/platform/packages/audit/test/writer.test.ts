import { expect, test } from "bun:test";
import { Writable } from "node:stream";
import type { Db } from "@dembrane/db";
import { createLogger } from "@dembrane/observability";
import { type AuditEntry, auditWriter } from "../src/writer";

const entry = (action = "project.delete"): AuditEntry => ({
  id: crypto.randomUUID(),
  eventId: crypto.randomUUID(),
  occurredAt: new Date(),
  actorKind: "user",
  action,
  status: 200,
  result: "ok",
  host: "localhost",
  application: "api",
});

/** A database that refuses its next `down` inserts. */
function flaky(down: number) {
  const state = { down, tries: 0, written: [] as AuditEntry[] };
  const db = {
    insert: () => ({
      values: (rows: AuditEntry[]) => ({
        onConflictDoNothing: async () => {
          state.tries++;
          if (state.down-- > 0) throw new Error("connection refused");
          state.written.push(...rows);
        },
      }),
    }),
  } as unknown as Db;
  return { db, state };
}

function logged() {
  const lines: Record<string, unknown>[] = [];
  const logger = createLogger(
    { service: "t", release: "r", env: "test", level: "info" },
    new Writable({
      write: (chunk, _enc, done) => {
        lines.push(JSON.parse(chunk.toString()));
        done();
      },
    }),
  );
  const signals = (name: string) => lines.filter((l) => l.signal === name);
  return { logger, signals };
}

const until = async (done: () => boolean) => {
  for (let i = 0; i < 500 && !done(); i++) await Bun.sleep(2);
};

test("an entry the database refuses for a while is written once it is back", async () => {
  const { db, state } = flaky(4);
  const { logger, signals } = logged();
  const writer = auditWriter(db, logger, { attempts: 1, retryMs: [2, 2, 2, 2, 2] });
  writer.record(async () => [entry()], { requestId: "r1" });
  await until(() => state.written.length > 0);
  expect(state.written.map((e) => e.action)).toEqual(["project.delete"]);
  expect(signals("audit.write_failed")).toEqual([]);
  // Said while it waits, with the entry, so a process that stops has not lost it unseen.
  expect(signals("audit.write_retrying")).toHaveLength(1);
});

test("an entry given up on raises the one signal, once, with the entry to write back", async () => {
  const { db, state } = flaky(Number.POSITIVE_INFINITY);
  const { logger, signals } = logged();
  const writer = auditWriter(db, logger, { attempts: 1, retryMs: [1, 1] });
  writer.record(async () => [entry("role.assign")], { requestId: "r2" });
  await until(() => signals("audit.write_failed").length > 0);
  await Bun.sleep(20);
  expect(signals("audit.write_failed")).toHaveLength(1);
  expect(JSON.stringify(signals("audit.write_failed"))).toContain("role.assign");
  expect(state.tries).toBe(3);
});

test("a response waits for one try, never for the retries", async () => {
  const { db, state } = flaky(1);
  const { logger } = logged();
  const writer = auditWriter(db, logger, { retryMs: [60_000] });
  const started = performance.now();
  await writer.write(async () => [entry()], {});
  expect(performance.now() - started).toBeLessThan(1_000);
  expect(state.written).toEqual([]);
  // Shutting down tries what waits once more.
  await writer.flush();
  expect(state.written).toHaveLength(1);
});

test("a lookup that fails is tried again with the write", async () => {
  const { db, state } = flaky(0);
  const { logger } = logged();
  const writer = auditWriter(db, logger, { retryMs: [2] });
  let calls = 0;
  writer.record(async () => {
    if (++calls === 1) throw new Error("connection refused");
    return [entry()];
  }, {});
  await until(() => state.written.length > 0);
  expect(state.written).toHaveLength(1);
});

test("what waits is bounded: past the bound an entry raises the signal at once", async () => {
  const { db } = flaky(Number.POSITIVE_INFINITY);
  const { logger, signals } = logged();
  const writer = auditWriter(db, logger, { attempts: 1, retryMs: [60_000], maxWaiting: 2 });
  for (const action of ["one", "two", "three"]) await writer.write(async () => [entry(action)], {});
  expect(signals("audit.write_failed")).toHaveLength(1);
  expect(JSON.stringify(signals("audit.write_failed"))).toContain("three");
  await writer.flush();
  expect(signals("audit.write_failed")).toHaveLength(3);
});

/** A database that answers each insert as `answer` says, by the action written. */
function answering(answer: (action: string) => Promise<void>) {
  const state = { tries: [] as string[], written: [] as string[] };
  const db = {
    insert: () => ({
      values: (rows: AuditEntry[]) => ({
        onConflictDoNothing: async () => {
          const action = rows[0]?.action as string;
          state.tries.push(action);
          await answer(action);
          state.written.push(action);
        },
      }),
    }),
  } as unknown as Db;
  return { db, state };
}

const refusal = (code: string) =>
  Object.assign(new Error("query failed"), {
    cause: Object.assign(new Error("refused"), { code }),
  });

const waitingWriter = async (db: Db, logger: ReturnType<typeof logged>["logger"]) => {
  const writer = auditWriter(db, logger, { attempts: 1, retryMs: [60_000] });
  for (const action of ["one", "two", "three"]) await writer.write(async () => [entry(action)], {});
  return writer;
};

test("an entry the database always refuses costs only itself at shutdown", async () => {
  let up = false;
  const { db, state } = answering(async (action) => {
    if (!up) throw refusal("ECONNREFUSED");
    // A check constraint: trying again will not help this one.
    if (action === "one") throw refusal("23514");
  });
  const { logger, signals } = logged();
  const writer = await waitingWriter(db, logger);
  up = true;
  await writer.flush();
  expect(state.written).toEqual(["two", "three"]);
  expect(signals("audit.write_failed")).toHaveLength(1);
  expect(JSON.stringify(signals("audit.write_failed"))).toContain('"one"');
});

test("a database that cannot be reached is not tried for each entry", async () => {
  const { db, state } = answering(async () => {
    throw refusal("CONNECTION_CLOSED");
  });
  const { logger, signals } = logged();
  const writer = await waitingWriter(db, logger);
  await writer.flush();
  expect(state.tries).toEqual(["one", "two", "three", "one"]);
  expect(signals("audit.write_failed")).toHaveLength(3);
});

test("shutting down does not wait for a database that never answers", async () => {
  const { db } = answering(() => new Promise<void>(() => {}));
  const { logger, signals } = logged();
  const writer = auditWriter(db, logger, { flushMs: 30 });
  // A read, still on its first try.
  writer.record(async () => [entry("transcript.view")], { requestId: "r9" });
  const started = performance.now();
  await writer.flush();
  expect(performance.now() - started).toBeLessThan(1_000);
  expect(signals("audit.write_failed")).toHaveLength(1);
  expect(JSON.stringify(signals("audit.write_failed"))).toContain("transcript.view");
});

test("an organisation's log gets no address or browser of someone without an account", async () => {
  const { db, state } = flaky(0);
  const writer = auditWriter(db, logged().logger);
  const from = { ip: "198.51.100.7", userAgent: "TestBrowser/1.0" };
  const orgId = crypto.randomUUID();
  await writer.write(
    async () => [
      { ...entry("sso.setup_link_use"), ...from, orgId },
      { ...entry("auth.sign_in"), ...from, orgId, actorAccountId: crypto.randomUUID() },
      { ...entry("auth.sign_in"), ...from, orgId: null },
      { ...entry("conversation.start"), ...from, actorKind: "participant", orgId: null },
    ],
    {},
  );
  expect(state.written.map((e) => [e.ip, e.userAgent])).toEqual([
    [null, null],
    [from.ip, from.userAgent],
    [from.ip, from.userAgent],
    [null, null],
  ]);
});
