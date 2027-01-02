import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import postgres from "postgres";

// The tag categories migration on a database that already holds tags and tagged
// conversations: nothing existing changes, and the release before it keeps writing.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = "mig_tag_categories";

const journal = (await Bun.file(
  new URL("../migrations/meta/_journal.json", import.meta.url),
).json()) as { entries: { tag: string }[] };
const MIGRATION = "0074_expand_tag_categories";
const apply = async (db: postgres.Sql, tag: string) => {
  const file = await Bun.file(new URL(`../migrations/${tag}.sql`, import.meta.url)).text();
  // One transaction per file, as the runner applies it, except the concurrent index builds.
  const statements = file.split("--> statement-breakpoint").filter((s) => s.trim());
  if (tag.includes("concurrently")) for (const s of statements) await db.unsafe(s);
  else
    await db.begin(async (tx) => {
      for (const s of statements) await tx.unsafe(s);
    });
};

run("tag categories migration", () => {
  setDefaultTimeout(120_000);
  const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${DB}` : "";
  let db: postgres.Sql;
  const project = "a1000000-0000-4000-8000-000000000001";
  const tag = "a2000000-0000-4000-8000-000000000001";
  const conversation = "a3000000-0000-4000-8000-000000000001";

  beforeAll(async () => {
    const server = postgres(admin as string, { max: 1, onnotice: () => {} });
    await server.unsafe(`drop database if exists ${DB} with (force)`);
    await server.unsafe(`create database ${DB}`);
    await server.end();
    db = postgres(url, { max: 1, onnotice: () => {} });
    for (const { tag: name } of journal.entries) {
      if (name === MIGRATION) break;
      await apply(db, name);
    }
    await db`insert into project (id, name, is_conversation_allowed) values (${project}, 'P', true)`;
    await db`insert into project_tag (id, project_id, text, sort) values (${tag}, ${project}, 'Morning', 1)`;
    await db`insert into conversation (id, project_id, participant_name) values (${conversation}, ${project}, 'C')`;
    await db`insert into conversation_project_tag (conversation_id, project_tag_id) values (${conversation}, ${tag})`;
  });
  afterAll(() => db.end());

  test("leaves existing tags and links as they were, with grouping off", async () => {
    const tags = () => db`select id, project_id, text, sort from project_tag`;
    const links = () => db`select conversation_id, project_tag_id from conversation_project_tag`;
    const before = { tags: [...(await tags())], links: [...(await links())] };
    await apply(db, MIGRATION);
    expect({ tags: [...(await tags())], links: [...(await links())] }).toEqual(before);
    const [row] = await db`select p.tag_categories_enabled, t.category_id
      from project p join project_tag t on t.project_id = p.id`;
    expect(row).toEqual({ tag_categories_enabled: false, category_id: null });
  });

  test("is safe to run again, and keeps accepting the previous release's writes", async () => {
    await apply(db, MIGRATION);
    const later = "a1000000-0000-4000-8000-000000000002";
    await db`insert into project (id, name, is_conversation_allowed) values (${later}, 'Q', true)`;
    await db`insert into project_tag (id, project_id, text) values (gen_random_uuid(), ${later}, 'Evening')`;
    const [row] = await db`select tag_categories_enabled from project where id = ${later}`;
    expect(row?.tag_categories_enabled).toBe(false);
  });

  test("removing a project takes its categories and tags with it", async () => {
    const category = "a4000000-0000-4000-8000-000000000001";
    await db`insert into project_tag_category (id, project_id, name) values (${category}, ${project}, 'Level')`;
    await db`update project_tag set category_id = ${category} where id = ${tag}`;
    await db`delete from conversation where id = ${conversation}`;
    await db`delete from project where id = ${project}`;
    expect(await db`select 1 from project_tag_category`).toHaveLength(0);
  });
});
