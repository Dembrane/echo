import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { createDb, readAbridgementSource } from "@dembrane/db";
import { withPayer } from "@dembrane/observability";
import postgres from "postgres";
import { v1Store } from "../src/v1/storage";
import { summarizeAndStore } from "../src/v1/summary";
import { admin, fakeModels, freshDatabase, PROJECT, quiet, seed } from "./pipeline-harness";

// Spec 3.12: the AI title made after summarising never replaces a title the participant
// approved on their receipt; a conversation without one still gets its AI title.
const run = admin ? describe : describe.skip;

run("summarizeAndStore and a verified receipt title", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let close: () => Promise<void>;
  let db: ReturnType<typeof createDb>["db"];

  beforeAll(async () => {
    const url = await freshDatabase("conv_title_guard_test");
    const database = createDb({ url, poolMax: 2 });
    db = database.db;
    close = () => database.close();
    sql = postgres(url, { max: 1, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end();
    await close();
  });

  const deps = () => ({
    db,
    models: fakeModels("Grid delays").models,
    logger: quiet,
    now: () => new Date(),
  });

  const summarize = (cid: string) =>
    withPayer({ ref: "conversation", id: cid }, () => summarizeAndStore(deps(), cid));

  async function conversationWith(title: string, receiptTitleStatus: string | null) {
    const cid = newId();
    await seed(sql, cid);
    await sql`update project set enable_ai_title_and_tags = true where id = ${PROJECT}`;
    await sql`update conversation set title = ${title} where id = ${cid}`;
    await sql`insert into conversation_chunk (id, conversation_id, timestamp, transcript, source)
      values (${newId()}, ${cid}, now(), 'we want buses', 'PORTAL_AUDIO')`;
    if (receiptTitleStatus) {
      const receipt = {
        v: 1,
        items: [{ id: "title", block: "title", status: receiptTitleStatus }],
      };
      await sql`insert into conversation_artifact (id, conversation_id, key, topic_label, content, receipt, approved_at, read_aloud_stream_url)
        values (${newId()}, ${cid}, 'receipt', 'Receipt', '# Buses for the north', ${sql.json(receipt)},
          ${receiptTitleStatus === "approved" ? new Date().toISOString() : null}, '')`;
    }
    return cid;
  }

  test("the summary call can produce both outcomes without putting IDs in a title or a summary", async () => {
    const cid = await conversationWith("Our priority", "approved");
    await sql`update project set enable_ai_title_and_tags=false where id=${PROJECT}`;
    const model = fakeModels("Better transport.\n---PASSAGES---\n1");
    const out = await withPayer({ ref: "conversation", id: cid }, () =>
      summarizeAndStore({ ...deps(), models: model.models }, cid),
    );
    expect(out.summary).toBe("Better transport.");
    expect((await readAbridgementSource(db, cid, [PROJECT], "host"))?.outcome?.text).toBe(
      "we want buses",
    );
    const [saved] = await sql`select summary from conversation where id=${cid}`;
    expect(saved?.summary).toBe("Better transport.");
  });
  test("an approved receipt title survives a summarise run with AI titles on", async () => {
    const cid = await conversationWith("Buses for the north", "approved");
    const out = await summarize(cid);
    expect(out.title).toBeUndefined();
    const [row] = await sql`select title, summary from conversation where id = ${cid}`;
    expect(row?.title).toBe("Buses for the north");
    expect(row?.summary).toBe("Grid delays");
  });

  test("a conversation whose receipt title is not approved gets its AI title", async () => {
    const cid = await conversationWith("Draft title", "pending");
    const out = await summarize(cid);
    expect(out.title).toBe("Grid delays");
    const [row] = await sql`select title from conversation where id = ${cid}`;
    expect(row?.title).toBe("Grid delays");
  });

  test("the title write itself skips a title approved while the summariser ran", async () => {
    const cid = await conversationWith("Buses for the north", "approved");
    expect(await v1Store(db).setGeneratedTitle(cid, "Grid delays", new Date())).toBe(false);
    const [row] = await sql`select title from conversation where id = ${cid}`;
    expect(row?.title).toBe("Buses for the north");
  });

  test("a conversation without a receipt gets its AI title", async () => {
    const cid = await conversationWith("Old title", null);
    await summarize(cid);
    const [row] = await sql`select title from conversation where id = ${cid}`;
    expect(row?.title).toBe("Grid delays");
  });
});
