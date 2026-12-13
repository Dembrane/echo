import { afterAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import type { Env, Signed } from "@dembrane/http";
import { FilesystemStorage } from "@dembrane/storage";
import { Hono } from "hono";
import { reportAttachmentRoutes } from "../src";

const root = join(tmpdir(), `feedback-test-${process.pid}`);
afterAll(() => rm(root, { recursive: true, force: true }));

const alice: Signed = { appUserId: "a1", directusUserId: "d1", isStaff: false };
const staff: Signed = {
  appUserId: "a9",
  directusUserId: "d9",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

function app(who: Signed | null) {
  const audit = new MemoryStaffAudit();
  const storage = new FilesystemStorage(root, "http://api.test");
  const a = new Hono<Env>();
  a.use(async (c, next) => {
    c.set("principal", who);
    c.set("requestId", "req-1");
    await next();
  });
  a.route("/", reportAttachmentRoutes({ staffAudit: audit, storage }));
  a.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ detail: err.details ?? err.message }, err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );
  return { app: a, audit, storage };
}

test("staff read attachments through a short-lived redirect, audited", async () => {
  const { app: a, audit, storage } = app(staff);
  await storage.put("feedback/r1/0-a.png", "x");
  const res = await a.request("/api/v2/feedback/attachments/r1/0-a.png");
  expect(res.status).toBe(307);
  expect(res.headers.get("location")).toContain("feedback/r1/0-a.png");
  expect(audit.entries[0]).toMatchObject({
    permission: "staff:feedback",
    targetId: "r1",
    staffUserId: "d9",
  });
  expect((await a.request("/api/v2/feedback/attachments/r1/missing.png")).status).toBe(404);
  expect((await a.request("/api/v2/feedback/attachments/r1/a..png")).status).toBe(400);
});

test("customers cannot read attachments", async () => {
  const { app: a } = app(alice);
  const res = await a.request("/api/v2/feedback/attachments/r1/0-a.png");
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ detail: "Staff only." });
});
