import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { newId } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import postgres from "postgres";
import { cloneProject, type ProjectDeps } from "../src/projects";
import { projectsStorage } from "../src/storage";
import {
  createTag,
  createTagCategory,
  deleteTagCategory,
  listTagCategories,
  renameTagCategory,
  reorderTagCategories,
  updateTag,
} from "../src/tags";

// Categories group tags. Conversations keep pointing at tags, so nothing done to a category
// changes what a conversation carries.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = "projects_tag_categories_test";

run("tag categories", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let d: ProjectDeps;
  const owner: Signed = { appUserId: newId(), directusUserId: newId(), isStaff: false };
  const stranger: Signed = { appUserId: newId(), directusUserId: newId(), isStaff: false };
  const [project, other, conversation] = [newId(), newId(), newId()];
  const [young, old, loose, theirs] = [newId(), newId(), newId(), newId()];

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, DB);
    database = createDb({ url, poolMax: 3 });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    const [org, billing, ws] = [newId(), newId(), newId()];
    for (const who of [owner, stranger])
      await sql`insert into app_user (id, directus_user_id) values (${who.appUserId}, ${who.directusUserId})`;
    await sql`insert into org (id, name) values (${org}, 'Org')`;
    await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${org}, 'changemaker')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${ws}, 'W', ${org}, ${billing})`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role) values (${newId()}, ${ws}, ${owner.appUserId}, 'owner')`;
    for (const id of [project, other])
      await sql`insert into project (id, name, workspace_id, is_conversation_allowed) values (${id}, 'P', ${ws}, true)`;
    d = {
      db: database.db,
      store: projectsStorage(database.db),
      access: new Access(new DrizzleAccessStore(database.db)),
      jobs: { enqueue: async () => "job" },
      now: () => new Date(),
    };
  });
  beforeEach(async () => {
    await sql`delete from conversation`;
    await sql`delete from project_tag`;
    await sql`delete from project_tag_category`;
    for (const [id, owning, text, sort] of [
      [young, project, "18 to 30", 1],
      [old, project, "31 and older", 2],
      [loose, project, "Morning", 3],
      [theirs, other, "Elsewhere", 1],
    ] as const)
      await sql`insert into project_tag (id, project_id, text, sort) values (${id}, ${owning}, ${text}, ${sort})`;
    await sql`insert into conversation (id, project_id, participant_name) values (${conversation}, ${project}, 'C')`;
    for (const tag of [young, loose])
      await sql`insert into conversation_project_tag (conversation_id, project_tag_id) values (${conversation}, ${tag})`;
  });
  afterAll(async () => {
    await sql.end();
    await database.close();
  });

  const category = (name: string, projectId = project, who = owner) =>
    createTagCategory(d, who, { project_id: projectId, name });
  const move = (tagId: string, categoryId: string | null) =>
    updateTag(d, owner, tagId, { text: null, sort: null, category_id: categoryId });
  const mapping = async () =>
    Object.fromEntries(
      (await sql`select text, category_id from project_tag where project_id = ${project}`).map(
        (r) => [r.text, r.category_id],
      ),
    );
  const links = async () =>
    (await sql`select project_tag_id from conversation_project_tag order by id`).map(
      (r) => r.project_tag_id,
    );

  test("categories are listed in the host's order, renamed and reordered", async () => {
    const age = await category("Age group");
    const level = await category("  Level  ");
    await renameTagCategory(d, owner, level.id, { name: "Playing level" });
    await reorderTagCategories(d, owner, { project_id: project, category_ids: [level.id, age.id] });
    expect((await listTagCategories(d, owner, project)).map((c) => c.name)).toEqual([
      "Playing level",
      "Age group",
    ]);
  });

  test("a name of only spaces is refused", async () => {
    await expect(category("   ")).rejects.toMatchObject({ code: "request.field_empty" });
  });

  test("a tag is created in a category, moved, and taken out again", async () => {
    const age = await category("Age group");
    const made = await createTag(d, owner, {
      project_id: project,
      text: "Under 18",
      sort: 4,
      category_id: age.id,
    });
    expect(made).toMatchObject({ category_id: age.id });
    await move(young, age.id);
    expect((await mapping())["18 to 30"]).toBe(age.id);
    await updateTag(d, owner, young, { text: "18 to 29", sort: null });
    expect((await mapping())["18 to 29"]).toBe(age.id);
    await move(young, null);
    expect((await mapping())["18 to 29"]).toBeNull();
  });

  test("deleting a category keeps its tags and every conversation's tags", async () => {
    const age = await category("Age group");
    await move(young, age.id);
    await deleteTagCategory(d, owner, age.id);
    expect(await mapping()).toEqual({ "18 to 30": null, "31 and older": null, Morning: null });
    expect(await links()).toEqual([young, loose]);
  });

  test("another project's category cannot be given to a tag", async () => {
    const foreign = await category("Theirs", other);
    await expect(move(young, foreign.id)).rejects.toMatchObject({
      code: "tag.category_not_found",
    });
    await expect(
      createTag(d, owner, { project_id: project, text: "X", sort: null, category_id: foreign.id }),
    ).rejects.toMatchObject({ code: "tag.category_not_found" });
    await expect(
      createTag(d, owner, { project_id: project, text: "X", sort: null, category_id: "nonsense" }),
    ).rejects.toMatchObject({ code: "tag.category_not_found" });
    expect(Object.keys(await mapping())).toHaveLength(3);
    expect((await mapping())["18 to 30"]).toBeNull();
  });

  test("someone without access to the project can do nothing with its categories", async () => {
    const age = await category("Age group");
    for (const attempt of [
      () => category("Mine", project, stranger),
      () => listTagCategories(d, stranger, project),
      () => renameTagCategory(d, stranger, age.id, { name: "Mine" }),
      () => reorderTagCategories(d, stranger, { project_id: project, category_ids: [age.id] }),
      () => deleteTagCategory(d, stranger, age.id),
    ])
      await expect(attempt()).rejects.toThrow();
    expect((await listTagCategories(d, owner, project)).map((c) => c.name)).toEqual(["Age group"]);
  });

  test("a clone gets its own categories, the switch, the order and the same grouping", async () => {
    const age = await category("Age group");
    const level = await category("Level");
    await move(young, age.id);
    await move(old, age.id);
    await sql`update project set tag_categories_enabled = true where id = ${project}`;
    const id = await cloneProject(d, owner, project, { name: "Copy", language: null });
    const [copy] = await sql`select tag_categories_enabled from project where id = ${id}`;
    expect(copy?.tag_categories_enabled).toBe(true);
    const copied = await sql`select t.text, t.sort, c.name as category, c.id as category_id, t.id
      from project_tag t left join project_tag_category c on c.id = t.category_id
      where t.project_id = ${id} order by t.sort`;
    expect(copied.map((t) => [t.text, t.sort, t.category])).toEqual([
      ["18 to 30", 1, "Age group"],
      ["31 and older", 2, "Age group"],
      ["Morning", 3, null],
    ]);
    const copies = await listTagCategories(d, owner, id);
    expect(copies.map((c) => c.name)).toEqual(["Age group", "Level"]);
    for (const c of copies) expect([age.id, level.id]).not.toContain(c.id);
    expect(copied[0]?.category_id).toBe(copies[0]?.id);
    await sql`delete from project where id = ${id}`;
  });
});
