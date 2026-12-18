import { expect, test } from "bun:test";
import { Access, DrizzleAccessStore, MemoryStaffAudit } from "@dembrane/access";
import { errorBody, newId, PlatformError } from "@dembrane/core";
import {
  connect,
  createDb,
  createTestDatabase,
  readAbridgementSource,
  saveAbridgement,
} from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import { responseRoutes } from "../src/responses";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
test.skipIf(!admin)(
  "format feedback checks access and the exact outcome, and keeps transcripts out of staff feedback",
  async () => {
    const name = `format_feedback_${process.pid}_${newId().slice(0, 8)}`;
    const url = await createTestDatabase(admin as string, name);
    const { db, client: sql, close } = createDb({ url, poolMax: 4 });
    const pid = newId(),
      cid = newId(),
      chunk = newId();
    const source = (purpose: "host" | "report" = "host") =>
      readAbridgementSource(db, cid, [pid], purpose);
    try {
      await sql`insert into project (id,name,is_conversation_allowed) values (${pid},'Public space',true)`;
      await sql`insert into conversation (id,project_id) values (${cid},${pid})`;
      expect(await source()).toBeNull();
      await sql`insert into conversation_chunk (id,conversation_id,timestamp,transcript) values (${chunk},${cid},now(),'Shade helps. We need seats. We disagree on how many.')`;
      async function host(project: string, role = "owner") {
        const [person, directus, org, billing, ws] = [newId(), newId(), newId(), newId(), newId()];
        await sql`insert into directus_users (id) values (${directus})`;
        await sql`insert into app_user (id, directus_user_id) values (${person}, ${directus})`;
        await sql`insert into org (id,name) values (${org},'Org')`;
        await sql`insert into billing_account (id,org_id,tier) values (${billing},${org},'innovator')`;
        await sql`insert into workspace (id,name,org_id,billing_account_id) values (${ws},'Workspace',${org},${billing})`;
        await sql`insert into workspace_membership(id,workspace_id,user_id,role) values (${newId()},${ws},${person},${role})`;
        await sql`update project set workspace_id=${ws} where id=${project}`;
        return { "x-app": person, "x-directus": directus };
      }

      const owner = await host(pid);
      const backing = await source();
      if (!backing) throw new Error("Missing transcript");
      const saved = await saveAbridgement(db, backing, [1, 3]);
      if (!saved) throw new Error("Missing abridgement");
      const id = saved.id;
      const a = new Hono<Env>();
      a.use(async (c, next) => {
        c.set("principal", {
          appUserId: c.req.header("x-app"),
          directusUserId: c.req.header("x-directus"),
          isStaff: c.req.header("x-staff") === "yes",
        } as Signed);
        c.set("requestId", newId());
        await next();
      });
      a.route(
        "/",
        responseRoutes({
          db,
          access: new Access(new DrizzleAccessStore(db)),
          limiter: new RateLimiter(new MemoryRateCounter()),
          staffAudit: new MemoryStaffAudit(),
        }),
      );
      a.onError((err, c) =>
        err instanceof PlatformError
          ? c.json(errorBody(err), err.status as 400)
          : c.json({ detail: String(err) }, 500),
      );
      const base = "/api/v2/feedback/responses";
      const put = (headers: Record<string, string>, payload: Record<string, unknown> = {}) =>
        a.request(base, {
          method: "PUT",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            target_type: "abridged_transcript",
            target_id: id,
            rating: "down",
            reasons: ["missing_context", "missing_context"],
            comment: " Please keep the concern. ",
            session_replay_url: "https://eu.posthog.com/project/12/replay/12345",
            response_snapshot: saved.text,
            ...payload,
          }),
        });
      expect([403, 404]).toContain((await put({ "x-app": newId(), "x-directus": newId() })).status);
      expect((await put(owner, { reasons: ["wrong_sources"] })).status).toBe(400);
      expect((await put(owner, { target_id: cid })).status).toBe(404);
      const res = await put(owner);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        rating: "down",
        reasons: ["missing_context"],
        comment: "Please keep the concern.",
      });
      const adminPath = base + "/admin?target_type=abridged_transcript&reason=missing_context";
      expect((await a.request(adminPath, { headers: owner })).status).toBe(403);
      const staff = await a.request(adminPath, { headers: { ...owner, "x-staff": "yes" } });
      expect(await staff.json()).toMatchObject({
        total: 1,
        items: [{ project_id: pid, context: {}, response_snapshot: null, target_id: id }],
      });
      expect((await put(owner, { rating: "up", comment: null })).status).toBe(200);
      const read = async () =>
        await (
          await a.request(base + "?target_type=abridged_transcript&target_ids=" + id, {
            headers: owner,
          })
        ).json();
      expect(await read()).toMatchObject([{ rating: "up", reasons: [], comment: null }]);
      await sql`update conversation_chunk set transcript='Changed words.' where id=${chunk}`;
      expect((await put(owner)).status).toBe(404);
      expect(
        (await a.request(base + "/abridged_transcript/" + id, { method: "DELETE", headers: owner }))
          .status,
      ).toBe(204);
      expect(await read()).toEqual([]);
    } finally {
      await close();
      const client = connect(admin as string, { max: 1 });
      try {
        await client.unsafe(`drop database if exists "${name}" with (force)`);
      } finally {
        await client.end();
      }
    }
  },
  60000,
);
