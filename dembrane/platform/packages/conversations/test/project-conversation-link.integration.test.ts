import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore, STAFF_POLICIES } from "@dembrane/access";
import { ForbiddenError, newId } from "@dembrane/core";
import { createDb, schema } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import postgres from "postgres";
import { conversationForBff } from "../src/access";
import { bffStore } from "../src/bff/storage";
import { searchStorage } from "../src/search/storage";
import { admin, freshDatabase } from "./pipeline-harness";

const run = admin ? describe : describe.skip;

run("project_conversation_link live read-only shortcuts", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let database: ReturnType<typeof createDb>;
  let url: string;
  let access: Access;

  const staffOrgId = newId();
  const clientOrgId = newId();
  const staffWsId = newId();
  const sharedWsId = newId();
  const salesProjectId = newId();
  const sharedProjectId = newId();
  const linkedConvId = newId();
  const privateSiblingConvId = newId();

  const staffUser: Signed = {
    appUserId: newId(),
    directusUserId: newId(),
    isStaff: true,
    staffPolicies: STAFF_POLICIES,
  };
  const clientUser: Signed = {
    appUserId: newId(),
    directusUserId: newId(),
    isStaff: false,
  };

  beforeAll(async () => {
    url = await freshDatabase("proj_conv_link");
    database = createDb({ url, poolMax: 2 });
    sql = postgres(url, { max: 2 });
    access = new Access(new DrizzleAccessStore(database.db));

    for (const u of [staffUser, clientUser]) {
      await sql`insert into directus_users (id, email, status) values (${u.directusUserId}, ${`${u.appUserId}@test.local`}, 'active')`;
      await sql`insert into app_user (id, directus_user_id, email, created_at, updated_at) values (${u.appUserId}, ${u.directusUserId}, ${`${u.appUserId}@test.local`}, now(), now())`;
    }

    const billingId = newId();
    await sql`insert into org (id, name, created_at, updated_at) values (${staffOrgId}, 'dembrane internal', now(), now()), (${clientOrgId}, 'Gemeente Utrecht', now(), now())`;
    await sql`insert into billing_account (id, org_id, tier, payment_mode, status, created_at, updated_at) values (${billingId}, ${staffOrgId}, 'guardian', 'none', 'active', now(), now())`;
    await sql`insert into workspace (id, name, org_id, billing_account_id, visibility, created_at, updated_at) values (${staffWsId}, 'Sales Meetings', ${staffOrgId}, ${billingId}, 'private', now(), now()), (${sharedWsId}, 'dembrane x Gemeente Utrecht', ${staffOrgId}, ${billingId}, 'private', now(), now())`;
    await sql`insert into project (id, name, workspace_id, visibility, is_conversation_allowed, created_at, updated_at) values (${salesProjectId}, 'Internal Sales Calls', ${staffWsId}, 'workspace', true, now(), now()), (${sharedProjectId}, 'Shared Sales Recordings', ${sharedWsId}, 'workspace', true, now(), now())`;

    // Staff belongs to the internal sales workspace; client ONLY belongs to the shared workspace.
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, created_at) values (${newId()}, ${staffWsId}, ${staffUser.appUserId}, 'admin', now()), (${newId()}, ${sharedWsId}, ${clientUser.appUserId}, 'member', now())`;

    await sql`insert into conversation (id, project_id, title, participant_name, summary, created_at, updated_at) values
      (${linkedConvId}, ${salesProjectId}, 'Utrecht Discovery Call', 'Utrecht Buyer', 'Shared discovery summary', now(), now()),
      (${privateSiblingConvId}, ${salesProjectId}, 'Competitor Deal Call', 'Other Buyer', 'Confidential sibling recording', now(), now())`;

    await sql`insert into conversation_chunk (id, conversation_id, transcript, raw_transcript, timestamp) values
      (${newId()}, ${linkedConvId}, 'unique_utrecht_phrase discussed in discovery', null, now()),
      (${newId()}, ${privateSiblingConvId}, 'unique_sibling_secret never shared with utrecht', null, now())`;

    await sql`insert into account_shared_workspace(org_id,workspace_id) values(${clientOrgId},${sharedWsId})`;
    await database.db.insert(schema.project_conversation_link).values({
      id: newId(),
      projectId: sharedProjectId,
      conversationId: linkedConvId,
      linkedBy: staffUser.appUserId,
    });
  });

  afterAll(async () => {
    await database?.close();
    await sql?.end();
    if (admin && url) {
      const name = new URL(url).pathname.slice(1);
      const a = postgres(admin, { max: 1 });
      await a.unsafe(`drop database if exists "${name}" with (force)`);
      await a.end();
    }
  });

  test("client reads the single linked sales recording read-only, cannot mutate it, and cannot see sibling sales calls", async () => {
    // 1. Client CAN read the linked sales recording via conversationForBff.
    const readRes = await conversationForBff({ db: database.db, access }, clientUser, linkedConvId);
    expect(readRes.conversation.id).toBe(linkedConvId);
    expect(readRes.project.project.id).toBe(sharedProjectId);
    expect(readRes.readOnlyLink).toBe(true);

    // 2. Client CANNOT mutate or delete the linked recording even with workspace member role.
    await expect(
      conversationForBff({ db: database.db, access }, clientUser, linkedConvId, "project:update"),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      conversationForBff(
        { db: database.db, access },
        clientUser,
        linkedConvId,
        "conversation:delete",
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // 3. Client CANNOT read unlinked sibling sales calls in the internal sales project.
    await expect(
      conversationForBff({ db: database.db, access }, clientUser, privateSiblingConvId),
    ).rejects.toThrow();

    // 4. Project listing for the client's shared project includes ONLY the linked recording.
    const list = await bffStore(database.db).listConversations(
      { projectId: sharedProjectId },
      { sort: "-created_at", limit: 20, offset: 0, fields: ["id"] },
    );
    expect(list.map((r) => r.id)).toEqual([linkedConvId]);

    // 5. Home transcript search reaches ONLY the linked recording, never the private sibling.
    const searcher = {
      appUserId: clientUser.appUserId as string,
      directusUserId: clientUser.directusUserId,
    };
    const linkedHits = await searchStorage(database.db).chunks(
      "unique_utrecht_phrase",
      10,
      searcher,
    );
    expect(linkedHits.map((h) => h.conversation_id)).toEqual([linkedConvId]);
    const siblingHits = await searchStorage(database.db).chunks(
      "unique_sibling_secret",
      10,
      searcher,
    );
    expect(siblingHits).toEqual([]);
  });

  test("staff owner keeps full write access on the canonical recording in the internal sales project", async () => {
    const writeRes = await conversationForBff(
      { db: database.db, access },
      staffUser,
      linkedConvId,
      "conversation:delete",
    );
    expect(writeRes.conversation.id).toBe(linkedConvId);
    expect(writeRes.project.project.id).toBe(salesProjectId);
    expect(writeRes.readOnlyLink).toBe(false);
  });
});
