import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createDb, inRoomSql, migrate, schema } from "@dembrane/db";
import { eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { FRONT_DOOR, FRONT_DOOR_IDS, MILLBROOK_IDS, seedFrontDoor, seedMillbrook } from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;

run("the front door project", () => {
  setDefaultTimeout(60_000);
  const name = `samples_front_door_${process.pid}`;
  let database: ReturnType<typeof createDb>;
  const owner = { userId: crypto.randomUUID(), appUserId: crypto.randomUUID() };
  const now = new Date("2026-12-04T08:00:00Z");

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${name} with (force)`);
    await a.unsafe(`create database ${name}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${name}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 2 });
    await database.db
      .insert(schema.directus_users)
      .values({ id: owner.userId, email: "owner@example.test" });
    await database.db
      .insert(schema.app_user)
      .values({ id: owner.appUserId, directus_user_id: owner.userId, email: "owner@example.test" });
    await seedMillbrook(database.db, owner, now);
  });
  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${name} with (force)`);
    await a.end();
  });

  /**
   * The map's query as a visitor with a new conversation of their own sees it: verify's
   * projectPopcorns (packages/verify/src/storage.ts) with cross-pollination on.
   */
  async function othersOnTheMap(own: string) {
    const rows = await database.db.execute<{ conversation_id: string; kind: string }>(sql`
      SELECT c.id::text AS conversation_id, i->>'kind' AS kind, i->>'phrase' AS phrase
        FROM conversation_artifact a
        JOIN conversation c ON c.id = a.conversation_id
       CROSS JOIN LATERAL jsonb_array_elements(a.receipt->'items') AS i
       WHERE c.project_id = ${FRONT_DOOR_IDS.project} AND a.key = 'receipt'
         AND a.approved_at IS NOT NULL AND c.deleted_at IS NULL
         AND i->>'block' = 'popcorn' AND i->>'status' = 'approved'
         AND (c.id = ${own} OR ${sql.raw(inRoomSql("c"))})
       LIMIT 301`);
    return [...rows];
  }

  test("seeds a live portal with Verify, Popcorns and the shared map on", async () => {
    const out = await seedFrontDoor(database.db, owner, now);
    expect(out).toEqual({
      project_id: FRONT_DOOR_IDS.project,
      conversations: 12,
      popcorns: FRONT_DOOR.popcorns,
      portal_path: `/en-US/${FRONT_DOOR_IDS.project}/start`,
    });
    const [p] = await database.db
      .select()
      .from(schema.project)
      .where(eq(schema.project.id, FRONT_DOOR_IDS.project));
    expect(p).toMatchObject({
      name: "Where could collective intelligence actually help you?",
      default_conversation_title: "Where could collective intelligence actually help you?",
      workspace_id: MILLBROOK_IDS.workspace,
      is_conversation_allowed: true,
      is_get_reply_enabled: true,
      is_get_reply_cross_pollination_enabled: true,
      is_verify_enabled: true,
      is_dembrane_event_cta_enabled: true,
      is_sample: false,
    });
    expect(p?.receipt_template).toMatchObject({ popcorns: { on: true } });
    const template = p?.receipt_template as { popcorns: { kinds: string[] } } | undefined;
    expect(template?.popcorns.kinds).toHaveLength(9);
  });

  test("a new visitor's map holds every seeded Popcorn: all nine kinds, twelve conversations", async () => {
    const rows = await othersOnTheMap(crypto.randomUUID());
    expect(rows.length).toBeGreaterThanOrEqual(35);
    expect(rows.length).toBe(FRONT_DOOR.popcorns);
    expect(new Set(rows.map((r) => r.kind)).size).toBe(9);
    expect(new Set(rows.map((r) => r.conversation_id)).size).toBe(12);
  });

  test("a rerun keeps what visitors recorded and writes the same rows", async () => {
    const visitor = crypto.randomUUID();
    await database.db.insert(schema.conversation).values({
      id: visitor,
      project_id: FRONT_DOOR_IDS.project,
      participant_name: "Visitor",
      source: "PORTAL_AUDIO",
    });
    await seedFrontDoor(database.db, owner, new Date(now.getTime() + 3_600_000));
    const convs = await database.db
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(eq(schema.conversation.project_id, FRONT_DOOR_IDS.project));
    expect(convs.map((c) => c.id)).toContain(visitor);
    expect(convs).toHaveLength(13);
    expect(await othersOnTheMap(visitor)).toHaveLength(FRONT_DOOR.popcorns);
  });
});
