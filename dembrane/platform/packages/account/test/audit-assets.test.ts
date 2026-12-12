import { expect, test } from "bun:test";
import { STAFF_POLICIES } from "@dembrane/access";
import type { Signed } from "@dembrane/http";
import { mayRead } from "../src/assets";
import { auditOptions, auditPage, auditScope, csv } from "../src/audit";
import type { AuditScope, AuditStorage } from "../src/audit-storage";

const me = "d0000000-0000-4000-8000-000000000002";
const user: Signed = { appUserId: "x", directusUserId: me, isStaff: false };
const staff: Signed = { ...user, isStaff: true, staffPolicies: STAFF_POLICIES };

test("audit scope: everyone, staff included, sees the rows by or about themselves (H-14)", () => {
  expect(auditScope(staff)).toEqual({ all: false, userId: me });
  expect(auditScope(user)).toEqual({ all: false, userId: me });
});

test("csv filters drop blanks", () => {
  expect(csv("create, update,,")).toEqual(["create", "update"]);
  expect(csv(null)).toEqual([]);
});

function row(id: number) {
  return {
    id,
    action: "update",
    collection: "directus_users",
    item: me,
    timestamp: "2026-09-27 10:00:00+00",
    ip: "10.0.0.1",
    user_agent: "ua",
    userId: me,
    email: "a@example.com",
    first_name: "A",
    last_name: null,
  };
}

function fakeStore(scopes: AuditScope[], ids: number[] = [7]): AuditStorage {
  return {
    async page(scope, _f, opts) {
      scopes.push(scope);
      return ids.slice(0, opts.limit).map(row);
    },
    async counts() {
      return [
        { action: "create", collection: "project", count: 2 },
        { action: "create", collection: "directus_users", count: 1 },
        { action: " ", collection: " ", count: 1 },
        { action: "update", collection: "project", count: 4 },
      ];
    },
    async deltas() {
      return [{ activity: 7, delta: { first_name: "A" } }];
    },
  };
}

test("audit page: the page the settings card renders, deltas for staff only", async () => {
  const scopes: AuditScope[] = [];
  const q = { page_size: 20, sort: "desc" as const };
  const f = { actions: [], collections: [] };
  const mine = await auditPage(fakeStore(scopes), user, f, q);
  expect(mine.has_more).toBe(false);
  expect(mine.next_cursor).toBeNull();
  expect(mine.items[0]).toEqual({
    id: 7,
    action: "update",
    collection: "directus_users",
    item: me,
    timestamp: "2026-09-27T10:00:00.000Z",
    ip: "10.0.0.1",
    user_agent: "ua",
    user: { id: me, email: "a@example.com", first_name: "A", last_name: null },
    revisions: [],
  });
  const unrelated = await auditPage(
    fakeStore([]),
    { ...staff, staffPolicies: ["staff:accounts"] },
    f,
    q,
  );
  expect(unrelated.items[0]?.revisions).toEqual([]);
  const all = await auditPage(fakeStore(scopes), staff, f, q);
  expect(all.items[0]?.revisions).toEqual([{ delta: { first_name: "A" } }]);
  expect(scopes).toEqual([
    { all: false, userId: me },
    { all: false, userId: me },
  ]);
});

test("audit page: one extra row says more is coming, and its predecessor is the cursor", async () => {
  const f = { actions: [], collections: [] };
  const page = await auditPage(fakeStore([], [9, 8, 7]), user, f, { page_size: 2, sort: "desc" });
  expect(page.items.map((i) => i.id)).toEqual([9, 8]);
  expect(page.has_more).toBe(true);
  expect(page.next_cursor).toBe(8);
  const last = await auditPage(fakeStore([], [9, 8]), user, f, { page_size: 2, sort: "desc" });
  expect(last.has_more).toBe(false);
  expect(last.next_cursor).toBeNull();
});

test("audit options add the pairs up per value and skip blank values", async () => {
  expect(await auditOptions(fakeStore([]), user)).toEqual({
    actions: [
      { value: "create", label: "create", count: 3 },
      { value: "update", label: "update", count: 4 },
    ],
    collections: [
      { value: "directus_users", label: "directus_users", count: 1 },
      { value: "project", label: "project", count: 6 },
    ],
  });
});

test("file reads follow Directus's rules: logos and Public for anyone, avatars signed in", () => {
  expect(mayRead(null, ["custom_logos"])).toBe(true);
  expect(mayRead(null, ["2026", "Public"])).toBe(true);
  expect(mayRead(null, ["avatars"])).toBe(false);
  expect(mayRead(user, ["avatars"])).toBe(true);
  expect(mayRead(user, ["reports"])).toBe(false);
  expect(mayRead(user, [])).toBe(false);
  // H-14: staff get no blanket read of every file.
  expect(mayRead(staff, ["reports"])).toBe(false);
});
