import { describe, expect, test } from "bun:test";
import {
  deadlines,
  NO_SESSION_POLICY,
  type SessionPolicy,
  strictest,
  verdict,
} from "../src/session-policy";

const NOW = new Date("2026-03-02T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const policy = (idleMinutes: number | null, absoluteMinutes: number | null): SessionPolicy => ({
  idleMinutes,
  absoluteMinutes,
  orgId: "org",
});

describe("verdict", () => {
  test("a session stands while no organisation limits it, however old", () => {
    const old = { createdAt: ago(60 * 24 * 30), lastActiveAt: ago(60 * 24 * 30) };
    expect(verdict(old, NO_SESSION_POLICY, NOW)).toBeNull();
  });

  test("idle runs from the last activity and ends the session on the minute", () => {
    const session = { createdAt: ago(600), lastActiveAt: ago(14) };
    expect(verdict(session, policy(15, null), NOW)).toBeNull();
    expect(verdict({ ...session, lastActiveAt: ago(15) }, policy(15, null), NOW)).toBe("idle");
  });

  test("absolute runs from the sign-in, whatever the activity", () => {
    const session = { createdAt: ago(479), lastActiveAt: NOW };
    expect(verdict(session, policy(null, 480), NOW)).toBeNull();
    expect(verdict({ ...session, createdAt: ago(480) }, policy(null, 480), NOW)).toBe("absolute");
  });

  test("a session with no recorded activity counts from its sign-in", () => {
    for (const lastActiveAt of [null, undefined]) {
      expect(verdict({ createdAt: ago(10), lastActiveAt }, policy(15, null), NOW)).toBeNull();
      expect(verdict({ createdAt: ago(16), lastActiveAt }, policy(15, null), NOW)).toBe("idle");
    }
  });

  test("past both limits, the reason is the one it passed first", () => {
    const workedAllDay = { createdAt: ago(600), lastActiveAt: ago(60) };
    expect(verdict(workedAllDay, policy(15, 480), NOW)).toBe("absolute");
    const leftOvernight = { createdAt: ago(600), lastActiveAt: ago(590) };
    expect(verdict(leftOvernight, policy(15, 480), NOW)).toBe("idle");
  });

  test("deadlines are absent where there is no limit", () => {
    const session = { createdAt: ago(30), lastActiveAt: ago(5) };
    expect(deadlines(session, policy(15, null))).toEqual({
      idleAt: new Date(NOW.getTime() + 10 * 60_000),
      absoluteAt: null,
    });
  });
});

describe("strictest", () => {
  const result = (
    idleMinutes: number | null,
    absoluteMinutes: number | null,
    orgId: string | null,
  ) => ({ idleMinutes, absoluteMinutes, orgId });
  const org = (orgId: string, idleMinutes: number | null, absoluteMinutes: number | null) => ({
    orgId,
    idleMinutes,
    absoluteMinutes,
  });

  test("no organisation, or none with a limit, is no policy", () => {
    expect(strictest([])).toEqual(NO_SESSION_POLICY);
    expect(strictest([org("a", null, null)])).toEqual(NO_SESSION_POLICY);
  });

  test("takes the shortest of each kind, and names an organisation that sets both", () => {
    expect(strictest([org("a", 60, 1440), org("b", 15, 480)])).toEqual(result(15, 480, "b"));
    expect(strictest([org("a", 15, null), org("b", null, null)])).toEqual(result(15, null, "a"));
  });

  test("names nobody when the two limits come from different organisations", () => {
    expect(strictest([org("a", 15, 1440), org("b", 60, 480)])).toEqual(result(15, 480, null));
    expect(strictest([org("a", 15, null), org("b", null, 480)])).toEqual(result(15, 480, null));
  });
});
