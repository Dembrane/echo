import { expect, test } from "bun:test";
import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { type AuditEntry, auditWriter } from "../src/writer";

const entry = { action: "project.delete" } as AuditEntry;

/** A writer over a database whose every insert runs `insert`. */
function writer(insert: () => Promise<void>, waitMs?: number) {
  const logged: Record<string, unknown>[] = [];
  let tries = 0;
  const db = {
    insert: () => ({
      values: () => ({
        onConflictDoNothing: () => {
          tries++;
          return insert();
        },
      }),
    }),
  } as unknown as Db;
  const logger = {
    error: (line: Record<string, unknown>) => logged.push(line),
  } as unknown as Logger;
  return {
    ...auditWriter(db, logger, { backoffMs: 1, ...(waitMs && { waitMs }) }),
    logged,
    tries: () => tries,
  };
}

const failing = async () => {
  throw new Error("down");
};

test("a write that is waited for inserts once, and logs the request when it fails", async () => {
  const w = writer(failing);
  await w.write(async () => [entry], { requestId: "r-1" });
  expect(w.tries()).toBe(1);
  expect(w.logged).toMatchObject([{ signal: "audit.write_failed", requestId: "r-1" }]);
});

test("a write nobody waits for is retried before it is logged", async () => {
  const w = writer(failing);
  w.record(async () => [entry], { requestId: "r-2" });
  await w.flush();
  expect(w.tries()).toBe(4);
  expect(w.logged).toHaveLength(1);
});

test("a response is not held past the wait when the database does not answer", async () => {
  const w = writer(() => new Promise<void>(() => {}), 20);
  const started = performance.now();
  await w.write(async () => [entry], {});
  expect(performance.now() - started).toBeLessThan(1_000);
});

test("a participant's address is shortened before it reaches the table or the log", async () => {
  const w = writer(failing);
  const from = (actorKind: string) => ({ actorKind, ip: "198.51.100.23" }) as AuditEntry;
  await w.write(async () => [from("participant"), from("user")], {});
  expect(w.logged).toMatchObject([{ entries: [{ ip: "198.51.100.0" }, { ip: "198.51.100.23" }] }]);
});
