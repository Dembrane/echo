import { expect, test } from "bun:test";
import { staffPoliciesOf } from "@dembrane/access";
import { Hono } from "hono";
import type { Deps, Env, Signed } from "../src/deps";
import { session } from "../src/middleware/session";

async function visit(isStaff: boolean, key: boolean, separate = true) {
  const who: Signed = { directusUserId: "user", appUserId: "member", isStaff };
  const deps = {
    auth: {
      api: {
        getSession: async () => ({
          user: { id: "user" },
          session: {
            id: "s",
            lastSeenAt: new Date(),
            createdAt: new Date(),
            userAgent: key ? "staff-api-key:old" : "browser",
          },
        }),
      },
    },
    principalFor: async () => who,
  } as unknown as Deps;
  const app = new Hono<Env>();
  app.use(session(deps, separate ? "external" : "local"));
  app.get("/", (c) => c.json(c.get("principal")));
  return (await (await app.request("/")).json()) as Signed | null;
}

test("external staff access leaves a person's customer identity intact and removes all local staff authority", async () => {
  const person = await visit(true, false);
  expect(person).toMatchObject({
    directusUserId: "user",
    appUserId: "member",
    isStaff: false,
    canOpenStaff: true,
  });
  expect(staffPoliciesOf(person).size).toBe(0);
  expect((await visit(false, false))?.canOpenStaff).toBe(false);
  expect(await visit(true, true)).toBeNull();
  expect(await visit(false, true)).toBeNull();
});

test("installations that still run locally keep their existing API permissions", async () => {
  expect((await visit(true, false, false))?.isStaff).toBe(true);
  expect(staffPoliciesOf(await visit(true, true, false)).size).toBeGreaterThan(0);
  expect(staffPoliciesOf(await visit(false, false, false)).size).toBe(0);
});
