import { expect, test } from "bun:test";
import { newId } from "@dembrane/core";
import { connect, createDb, createTestDatabase, schema } from "@dembrane/db";
import { eq } from "drizzle-orm";
import { webhooksStorage } from "../src/storage";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? test : test.skip;

run(
  "only the current internal source may forward an active sales transcript",
  async () => {
    const name = `webhook_source_${process.pid}`;
    const url = await createTestDatabase(admin as string, name);
    const { db, close } = createDb({ url, poolMax: 2 });
    const org = newId(),
      client = newId(),
      account = newId(),
      workspace = newId(),
      project = newId(),
      call = newId(),
      hook = newId();
    const event = "conversation.transcribed";
    const values = { url: "sam-inbox:echo_sales_call_transcript_v1" };
    try {
      await db.insert(schema.org).values([
        { id: org, name: "Staff" },
        { id: client, name: "Client" },
      ]);
      await db
        .insert(schema.billing_account)
        .values({ id: account, org_id: org, tier: "changemaker", payment_mode: "none" });
      await db.insert(schema.workspace).values({
        id: workspace,
        org_id: org,
        name: "Sales",
        billing_account_id: account,
        usage_context: "internal",
      });
      await db.insert(schema.project).values({
        id: project,
        workspace_id: workspace,
        name: "Calls",
        is_conversation_allowed: true,
      });
      await db.insert(schema.conversation).values({ id: call, project_id: project });
      await db.insert(schema.project_webhook).values({
        id: hook,
        project_id: project,
        events: JSON.stringify([event]),
        status: "published",
        url: "https://hook.example",
      });
      const store = webhooksStorage(db, org);
      const allowed = () => store.allowsSalesTranscript(hook, project, call, event);
      const update = (host?: string) =>
        webhooksStorage(db, host).updateStaffTarget(hook, project, workspace, values);
      expect(await update()).toBeNull();
      expect(await update(client)).toBeNull();
      expect(await store.updateStaffTarget(hook, project, newId(), values)).toBeNull();
      expect(await allowed()).toBe(false);
      expect(await update(org)).toMatchObject(values);
      expect(await allowed()).toBe(true);
      expect(await store.allowsSalesTranscript(hook, project, newId(), event)).toBe(false);
      expect(
        await store.allowsSalesTranscript(hook, project, call, "conversation.summarized"),
      ).toBe(false);
      expect(await webhooksStorage(db).allowsSalesTranscript(hook, project, call, event)).toBe(
        false,
      );
      await db
        .update(schema.workspace)
        .set({ usage_context: "external", effective_client_team_id: client })
        .where(eq(schema.workspace.id, workspace));
      expect(await allowed()).toBe(false);
      expect(await update(org)).toBeNull();
      await db
        .update(schema.workspace)
        .set({ usage_context: "internal", effective_client_team_id: null })
        .where(eq(schema.workspace.id, workspace));
      await db
        .update(schema.project_webhook)
        .set({ status: "draft" })
        .where(eq(schema.project_webhook.id, hook));
      expect(await allowed()).toBe(false);
      await db
        .update(schema.project_webhook)
        .set({ status: "published" })
        .where(eq(schema.project_webhook.id, hook));
      await db
        .update(schema.conversation)
        .set({ deleted_at: new Date().toISOString() })
        .where(eq(schema.conversation.id, call));
      expect(await allowed()).toBe(false);
    } finally {
      await close();
      const pg = connect(admin as string, { max: 1, onnotice: () => {} });
      try {
        await pg.unsafe(`drop database if exists ${name} with (force)`);
      } finally {
        await pg.end();
      }
    }
  },
  60_000,
);
