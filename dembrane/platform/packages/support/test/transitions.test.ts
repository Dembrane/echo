import { expect, test } from "bun:test";
import type { Clock } from "../src/model";
import { next, normalizeStatus } from "../src/transitions";

const T0 = "2026-01-01T00:00:00Z";
const T1 = "2026-01-02T00:00:00Z";
const T2 = "2026-01-03T00:00:00Z";
const T3 = "2026-01-04T00:00:00Z";
const T4 = "2026-01-05T00:00:00Z";
const T5 = "2026-01-06T00:00:00Z";
const open: Clock = { status: "waiting_on_dembrane", firstResponseAt: null, resolvedAt: null };

test("requester opens: waits on dembrane, no stamps", () =>
  expect(next(null, { type: "opened", by: "requester" }, T0, true)).toEqual(open));
test("staff reply stamps first response once", () => {
  const a = next(open, { type: "staff_replied" }, T1, true);
  expect(a).toEqual({ status: "waiting_on_customer", firstResponseAt: T1, resolvedAt: null });
  expect(
    next({ ...a, status: "waiting_on_dembrane" }, { type: "staff_replied" }, T2, true)
      .firstResponseAt,
  ).toBe(T1);
});
test("staff-opened ticket starts its clock at the first requester message", () => {
  const s = next(null, { type: "opened", by: "staff" }, T0, false);
  expect(s).toEqual({ status: "waiting_on_customer", firstResponseAt: null, resolvedAt: null });
  expect(next(s, { type: "staff_replied" }, T1, false).firstResponseAt).toBeNull();
  const r = next(s, { type: "requester_replied" }, T2, true);
  expect(next(r, { type: "staff_replied" }, T3, true).firstResponseAt).toBe(T3);
});
test("an internal ticket staff open waits on dembrane: it has no customer to wait for", () =>
  expect(next(null, { type: "opened", by: "staff", internal: true }, T0, false)).toEqual(open));
test("resolve stamps resolved time", () =>
  expect(next(open, { type: "resolved" }, T4, true)).toMatchObject({
    status: "resolved",
    resolvedAt: T4,
  }));
test("requester reply reopens without touching first response", () =>
  expect(
    next(
      { status: "resolved", firstResponseAt: T1, resolvedAt: T4 },
      { type: "requester_replied" },
      T5,
      true,
    ),
  ).toEqual({
    status: "waiting_on_dembrane",
    firstResponseAt: T1,
    resolvedAt: null,
  }));
const done: Clock = { status: "resolved", firstResponseAt: T1, resolvedAt: T4 };
test("staff reply on a resolved ticket reopens it, waiting on the customer", () =>
  expect(next(done, { type: "staff_replied" }, T5, true)).toEqual({
    status: "waiting_on_customer",
    firstResponseAt: T1,
    resolvedAt: null,
  }));
test("staff reply on a resolved ticket stamps a missing first response once the requester has written", () => {
  const unanswered: Clock = { status: "resolved", firstResponseAt: null, resolvedAt: T4 };
  const reopened = { status: "waiting_on_customer", resolvedAt: null } as const;
  expect(next(unanswered, { type: "staff_replied" }, T5, true)).toEqual({
    ...reopened,
    firstResponseAt: T5,
  });
  expect(next(unanswered, { type: "staff_replied" }, T5, false)).toEqual({
    ...reopened,
    firstResponseAt: null,
  });
});
test("internal note on a resolved ticket keeps it resolved", () =>
  expect(next(done, { type: "internal_note" }, T5, true)).toEqual(done));
test("resolving a resolved ticket keeps its resolve time", () =>
  expect(next(done, { type: "resolved" }, T5, true)).toEqual(done));
test("internal note changes nothing", () =>
  expect(next(open, { type: "internal_note" }, T5, true)).toEqual(open));
test("legacy closed normalizes to resolved", () =>
  expect(normalizeStatus("closed")).toBe("resolved"));
test("legacy open normalizes to waiting on dembrane", () =>
  expect(normalizeStatus("open")).toBe("waiting_on_dembrane"));
test("unknown status throws", () => expect(() => normalizeStatus("weird")).toThrow());
