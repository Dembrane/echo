import { describe, expect, test } from "bun:test";
import { PLATFORM_GRACE_MS, SHUTDOWN_MS, shutDown } from "../src/shutdown";

const never = () => new Promise<never>(() => {});

/** The steps of a shutdown, noting when each was started. */
const steps = (
  over: Partial<Record<"drain" | "usage" | "audit" | "close", () => Promise<unknown>>>,
) => {
  const seen: string[] = [];
  const step = (name: "drain" | "usage" | "audit" | "close") => () => {
    seen.push(name);
    return over[name]?.() ?? Promise.resolve();
  };
  return {
    seen,
    steps: {
      drain: step("drain"),
      usage: step("usage"),
      audit: step("audit"),
      close: step("close"),
    },
  };
};
const quiet = { warn: () => {} };

describe("shutting down", () => {
  test("every step together fits within the time the platform allows", () => {
    const worst = Object.values(SHUTDOWN_MS).reduce((sum, ms) => sum + ms, 0);
    expect(worst).toBeLessThan(PLATFORM_GRACE_MS - 500);
  });

  test("usage records are saved before waiting for requests or the audit log", async () => {
    const s = steps({ drain: never, audit: never });
    await shutDown(s.steps, quiet, { usage: 20, drain: 20, audit: 20, last: 20, close: 20 });
    expect(s.seen).toEqual(["drain", "usage", "audit", "usage", "close"]);
  });

  test("steps that never end are left behind", async () => {
    const s = steps({ drain: never, usage: never, audit: never, close: never });
    const from = Date.now();
    await shutDown(s.steps, quiet, { usage: 30, drain: 30, audit: 30, last: 30, close: 30 });
    expect(Date.now() - from).toBeLessThan(1_000);
    expect(s.seen).toContain("close");
  });
});
