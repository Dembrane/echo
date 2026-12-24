import { describe, expect, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { NotFoundError, newId } from "@dembrane/core";
import { connect, createDb } from "@dembrane/db";
import { createLogger } from "@dembrane/observability";
import { bindAgentData } from "../src/runs/binding";
import { ids, prepareDb, seedRun } from "./fixtures/runs-db";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
run("the private Map in Ask", () => {
  test("a proposal rechecks access and cannot broaden a withdrawn chat selection", async () => {
    const name = `agentic_map_${process.pid}`;
    const url = await prepareDb(admin as string, name);
    const db = createDb({ url, poolMax: 2 });
    const sql = connect(url, { max: 1, onnotice: () => {} });
    try {
      await seedRun(url);
      const ws = newId(),
        org = newId(),
        account = newId(),
        conversation = newId();
      await sql`insert into org (id,name) values (${org},'Test')`;
      await sql`insert into billing_account (id,tier,org_id) values (${account},'pioneer',${org})`;
      await sql`insert into workspace (id,name,org_id,billing_account_id) values (${ws},'Test',${org},${account})`;
      await sql`insert into workspace_membership(id,workspace_id,user_id,role) values(${newId()},${ws},${ids.appUser},'member')`;
      await sql`update project set workspace_id=${ws} where id=${ids.project}`;
      const selections: (string[] | null)[] = [];
      const bind = (invited: boolean, projectId = ids.project) =>
        bindAgentData(
          {
            db: db.db,
            access: new Access(new DrizzleAccessStore(db.db)),
            enableCanvas: false,
            logger: createLogger({ service: "test", env: "test", level: "error", release: "test" }),
            openTicket: async () => {
              throw new Error("Unexpected support request");
            },
            map: {
              invited: () => invited,
              read: async (id, focus) => {
                expect(id).toBe(ids.project);
                selections.push(focus ? [...focus] : null);
                return { points: [], truncated: false };
              },
            },
          },
          { appUserId: ids.appUser, directusUserId: ids.user, isStaff: false },
          {
            projectId,
            appUserId: ids.appUser,
            chatId: ids.chat,
            threadId: ids.run,
            messageId: "1",
            canvasEnabled: false,
            docsBaseUrl: "",
            portalUrl: "",
          },
        );
      expect(bind(false).readMap).toBeUndefined();
      const read = bind(true).readMap;
      if (!read) throw new Error("Missing readMap");
      await read();
      await sql`insert into conversation(id,project_id) values(${conversation},${ids.project})`;
      await sql`insert into project_chat_conversation(project_chat_id,conversation_id) values (${ids.chat},${conversation})`;
      await read();
      await sql`update conversation set deleted_at=now() where id=${conversation}`;
      await read();
      await expect(bind(true, newId()).readMap?.()).rejects.toBeInstanceOf(NotFoundError);
      await sql`update project_chat set deleted_at=now() where id=${ids.chat}`;
      await expect(read()).rejects.toBeInstanceOf(NotFoundError);
      expect(selections).toEqual([null, [conversation], []]);
    } finally {
      await sql.end();
      await db.close();
      const a = connect(admin as string, { max: 1, onnotice: () => {} });
      try {
        await a.unsafe(`drop database if exists ${name} with (force)`);
      } finally {
        await a.end();
      }
    }
  }, 60000);
});
