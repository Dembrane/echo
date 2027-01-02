import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import postgres from "postgres";
import { tagsByConversation } from "../src/toolkit";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;

run("a conversation's tags for an agent", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  const [project, conversation, category, grouped, loose] = [
    newId(),
    newId(),
    newId(),
    newId(),
    newId(),
  ];

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, "agent_access_tag_categories_test");
    database = createDb({ url, poolMax: 2 });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    await sql`insert into project (id, name, is_conversation_allowed) values (${project}, 'P', true)`;
    await sql`insert into project_tag_category (id, project_id, name) values (${category}, ${project}, 'Level')`;
    await sql`insert into project_tag (id, project_id, text, category_id) values
      (${grouped}, ${project}, 'Beginner', ${category}), (${loose}, ${project}, 'Morning', null)`;
    await sql`insert into conversation (id, project_id, participant_name) values (${conversation}, ${project}, 'C')`;
    for (const tag of [grouped, loose])
      await sql`insert into conversation_project_tag (conversation_id, project_tag_id) values (${conversation}, ${tag})`;
  });
  afterAll(async () => {
    await sql.end();
    await database.close();
  });

  const read = async () =>
    (await tagsByConversation({ store: { sql } } as never, [conversation])).get(conversation);

  test("plain names while the project does not group its tags", async () => {
    expect(await read()).toEqual({ tags: ["Beginner", "Morning"] });
  });

  test("the category of each grouped tag while it does", async () => {
    await sql`update project set tag_categories_enabled = true where id = ${project}`;
    expect(await read()).toEqual({
      tags: ["Beginner", "Morning"],
      tag_categories: [{ tag: "Beginner", category: "Level" }],
    });
  });
});
