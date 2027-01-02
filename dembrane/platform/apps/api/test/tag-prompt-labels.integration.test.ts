import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chatReads } from "@dembrane/chats";
import { v1Store } from "@dembrane/conversations";
import { newId } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import { reportsStorage } from "@dembrane/reports";
import postgres from "postgres";

// A prompt reads a grouped tag as "Category: tag", and an ungrouped one as it was typed.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;

run("tags in prompts", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let database: ReturnType<typeof createDb>;
  const project = newId();
  const conversation = newId();
  const [category, grouped, loose] = [newId(), newId(), newId()];

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, "api_tag_prompt_labels_test");
    database = createDb({ url, poolMax: 2 });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    await sql`insert into project (id, name, is_conversation_allowed) values (${project}, 'Labels', true)`;
    await sql`insert into conversation (id, project_id, participant_name) values
      (${conversation}, ${project}, 'Table 1')`;
    await sql`insert into project_tag_category (id, project_id, name, sort) values
      (${category}, ${project}, 'Age group', 1)`;
    await sql`insert into project_tag (id, project_id, text, sort, category_id) values
      (${grouped}, ${project}, '30 to 50', 1, ${category}),
      (${loose}, ${project}, 'Morning', 2, null)`;
    await sql`insert into conversation_project_tag (conversation_id, project_tag_id) values
      (${conversation}, ${grouped}), (${conversation}, ${loose})`;
  });
  afterAll(async () => {
    await sql.end();
    await database.close();
  });

  /** Every read that puts tags in front of a model. */
  const read = async () => {
    const chat = chatReads(database.db);
    const v1 = v1Store(database.db);
    const [context] = await chat.listByIds([conversation], { forPrompt: true });
    const [report] = await reportsStorage(database.db).conversationsForReport(project);
    const contextTags = context?.tags as { project_tag_id: { text: string } }[];
    return {
      chat: contextTags.map((t) => t.project_tag_id.text),
      chatDraft: (await chat.projectTags(project)).map((t) => t.text),
      reply: (await v1.tagTexts([conversation])).get(conversation),
      replyDraft: (await v1.projectTags(project)).map((t) => t.text),
      report: report?.tag_texts,
    };
  };
  const everywhere = (tags: string[]) => ({
    chat: tags,
    chatDraft: tags,
    reply: tags,
    replyDraft: tags,
    report: tags,
  });
  const grouping = (on: boolean) =>
    sql`update project set tag_categories_enabled = ${on} where id = ${project}`;

  test("off: the tag as typed; on: with its category; the app's own reads never change", async () => {
    await grouping(false);
    expect(await read()).toEqual(everywhere(["30 to 50", "Morning"]));
    await grouping(true);
    expect(await read()).toEqual(everywhere(["Age group: 30 to 50", "Morning"]));
    const [shown] = await chatReads(database.db).listByIds([conversation]);
    const shownTags = shown?.tags as { project_tag_id: { text: string } }[];
    expect(shownTags.map((t) => t.project_tag_id.text)).toEqual(["30 to 50", "Morning"]);
  });
});
