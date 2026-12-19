import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "@dembrane/db";
import { fakeModels, ModelRefusalError } from "@dembrane/llm";
import { withPayer } from "@dembrane/observability";
import { FilesystemStorage } from "@dembrane/storage";
import postgres from "postgres";
import { AudioUrls } from "../src";
import { replyProtocol } from "../src/v1/reply";
import { admin, freshDatabase, quiet } from "./pipeline-harness";

/**
 * ECHO-1052, Explore's cross-pollination: on (every project, new or existing, until a
 * host turns it off), the model reads the project's other conversations too, as "another
 * group", never by name; off, it reads this conversation only. No participant's name or
 * email reaches the model either way. Captured from the model call itself.
 */
const run = admin ? describe : describe.skip;
const DB = `reply_cross_${process.pid}`;
const project = "f7100000-0000-4000-8000-000000000001";
const current = "c7100000-0000-4000-8000-000000000001";
const other = "c7100000-0000-4000-8000-000000000002";
const SAID_HERE = "The bus stop by the school floods every winter.";
const SAID_THERE = "Our table wants a footbridge over the canal.";

setDefaultTimeout(60_000);

run("Explore cross-pollination", () => {
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  const calls: unknown[] = [];

  beforeAll(async () => {
    const url = await freshDatabase(DB);
    database = createDb({ url, poolMax: 2 });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    await sql`insert into project (id, name, language, is_conversation_allowed, is_get_reply_enabled, is_card_portal_enabled,
        get_reply_mode, context, default_conversation_transcript_prompt)
      values (${project}, 'Getting around', 'en', true, true, false, 'summarize',
        'How people in the north of town get around.', 'Noorderkade')`;
    await sql`insert into conversation (id, project_id, participant_name, participant_email)
      values (${current}, ${project}, 'Willa Brightmoor', 'willa@example.org')`;
    await sql`insert into conversation (id, project_id, participant_name, participant_email, summary)
      values (${other}, ${project}, 'Osric Fenwhistle', 'osric@example.org', ${SAID_THERE})`;
    await sql`insert into conversation_chunk (id, conversation_id, transcript, timestamp)
      values ('c7200000-0000-4000-8000-000000000001', ${current}, ${SAID_HERE}, '2026-11-10T10:00:00Z')`;
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.end();
  });

  let sequence = 0;
  async function linesFor(
    slot: { id: string; round: number } | undefined,
    models: ReturnType<typeof fakeModels>,
  ) {
    const d = {
      db: database.db,
      models,
      audio: new FilesystemStorage(mkdtempSync(join(tmpdir(), "reply-cross-")), "http://t"),
      audioUrls: new AudioUrls("http://t", "local"),
      logger: quiet,
      now: () => new Date("2026-11-10T12:00:00Z"),
    };
    const lines: string[] = [];
    await withPayer({ ref: "conversation", id: current }, async () => {
      for await (const l of replyProtocol(d, current, "en", slot)) lines.push(l);
    });
    return lines.join("");
  }

  async function reply(slot?: { id: string; round: number }): Promise<string> {
    calls.length = 0;
    const lines = await linesFor(
      slot,
      fakeModels({
        text: `What would change if it did not flood for ${++sequence} days?`,
        calls: calls as never,
      }),
    );
    expect(lines).toContain("What would change");
    expect(calls).toHaveLength(1);
    return JSON.stringify(calls);
  }

  const noPeople = (payload: string) => {
    for (const s of [
      "Willa Brightmoor",
      "Osric Fenwhistle",
      "willa@example.org",
      "osric@example.org",
      "example.org",
    ])
      expect(payload).not.toContain(s);
  };

  test("on by default: other conversations come in as another group, without names", async () => {
    const [row] =
      await sql`select is_get_reply_cross_pollination_enabled as on from project where id = ${project}`;
    expect(row?.on).toBe(true);
    const payload = await reply();
    expect(payload).toContain(SAID_HERE);
    expect(payload).toContain(SAID_THERE);
    expect(payload).toContain("<name>another group</name>");
    expect(payload).toContain("<name>this conversation</name>");
    noPeople(payload);
  });

  test("a recording keeps its own anonymisation rule when project settings change", async () => {
    await sql`update conversation set is_anonymized = true where id = ${current}`;
    try {
      expect(await reply()).toContain("This conversation is anonymized");
    } finally {
      await sql`update conversation set is_anonymized = false where id = ${current}`;
    }
  });

  test("off: only this conversation, plus context and key terms", async () => {
    await sql`update project set is_get_reply_cross_pollination_enabled = false where id = ${project}`;
    const payload = await reply();
    expect(payload).toContain(SAID_HERE);
    expect(payload).not.toContain(SAID_THERE);
    expect(payload).not.toContain("another group");
    expect(payload).toContain("How people in the north of town get around.");
    expect(payload).toContain("Key terms (for names and spelling only): Noorderkade");
    noPeople(payload);
    // The tests below ran with it on before the default turned: keep that.
    await sql`update project set is_get_reply_cross_pollination_enabled = true where id = ${project}`;
  });

  test("the live prompt recognises earlier questions without attributing them to participants", async () => {
    await sql`insert into conversation_reply(id,conversation_id,reply,type,content_text,date_created)
 values(gen_random_uuid(),${current},null,'assistant_reply','Which crossing is unsafe?',now()),
 (gen_random_uuid(),${other},${current},'assistant_reply','Never include this stale relation',now())`;
    const prompt = await reply();
    expect(prompt).toContain("[Assistant Reply at this point in time: Which crossing is unsafe?]");
    expect(prompt).not.toContain("Never include this stale relation");
    expect(prompt).toContain("Earlier assistant replies are questions");
    expect(prompt).toContain("Avoid repeating a question");
  });

  test("the default mode asks one question and drops the 1-3 sentences and we/our lines", async () => {
    const payload = await reply();
    expect(payload).toContain("Ask the group one open question, at most 25 words");
    expect(payload).not.toContain("1-3 sentences");
    expect(payload).not.toContain("we/our");
  });

  test("each card chooses its own prompt, mode and access to other groups even after reordering", async () => {
    const mine = {
      id: "cc56eaee-ddf1-4803-9c70-4c5ed0081cbe",
      mode: "custom",
      prompt: "Ask about bus lanes.",
      crossPollination: false,
      rounds: 2,
      endsAt: null,
    };
    const peers = {
      ...mine,
      id: "8c7c40e5-5f34-4dd9-9cb4-ee2c290dbf31",
      mode: "summarize",
      prompt: "",
      crossPollination: true,
      endsAt: "2026-11-10T12:15:00Z",
    };
    const save = async (reorder = false) => {
      const cards = { explore: reorder ? [peers, mine] : [mine, peers], hostImages: [] };
      await sql`update project set is_card_portal_enabled=true,portal_card_settings=${sql.json(cards)},explore_card_positions=ARRAY[0,1] where id=${project}`;
    };
    await save();
    try {
      const payload = await reply({ id: mine.id, round: 1 });
      expect(payload).toContain(mine.prompt);
      expect(payload).not.toContain(SAID_THERE);
      await save(true);
      const next = await reply({ id: peers.id, round: 1 });
      expect(next).toContain("Ask one open question that helps the group go deeper");
      expect(next).toContain(SAID_THERE);
      expect(next).not.toContain(mine.prompt);
      noPeople(next);
      const again = await reply({ id: mine.id, round: 2 });
      expect(again).toContain(mine.prompt);
      expect(again).not.toContain(SAID_THERE);
    } finally {
      await sql`update project set is_card_portal_enabled=false,portal_card_settings=null,explore_card_positions=null where id=${project}`;
    }
  });

  test("saves fallback questions in their round, reuses them on Back, and recovers", async () => {
    const card = {
      id: "db3482eb-606c-43fa-b06a-1e4fbd668374",
      mode: "custom",
      prompt: "Ask why.",
      crossPollination: false,
      rounds: 5,
      endsAt: null,
    };
    const plan = { explore: [card], hostImages: [] };
    await sql`update project set is_card_portal_enabled=true, portal_card_settings=${sql.json(plan)},explore_card_positions=ARRAY[0] where id=${project}`;
    try {
      const slot = (round: number) => ({ id: card.id, round });
      const offline = fakeModels({ fail: new Error("network unavailable") });
      const healthy = fakeModels({ text: "What would a dry crossing mean for the school?" });
      const first = await linesFor(slot(1), offline);
      expect(first).toContain('8:["explore_fallback"]');
      expect(first).toContain("one moment");
      expect(await linesFor(slot(1), healthy)).toBe(first);
      expect(await linesFor(slot(2), fakeModels({ text: " " }))).toContain("see this differently");
      expect(await linesFor(slot(3), fakeModels({ text: "Here is an incomplete" }))).toContain(
        "one week",
      );
      expect(await linesFor(slot(4), healthy)).toContain("a dry crossing");
      expect(await linesFor(slot(5), fakeModels({ text: () => null }))).toContain(
        "CONTENT_POLICY_VIOLATION",
      );
      const refused = fakeModels({ fail: new ModelRefusalError("text_fast", "safety") });
      expect(await linesFor(slot(5), refused)).toContain("CONTENT_POLICY_VIOLATION");
      expect(await linesFor(slot(6), offline)).toContain("3:");
      const rows =
        await sql`select explore_round from conversation_reply where explore_card_id=${card.id} order by explore_round`;
      expect(rows.map((r) => r.explore_round)).toEqual([1, 2, 3, 4]);
    } finally {
      await sql`update project set is_card_portal_enabled=false,portal_card_settings=null,explore_card_positions=null where id=${project}`;
    }
  });

  test("a custom prompt keeps the wrapper it had", async () => {
    await sql`update project set get_reply_mode = 'custom', get_reply_prompt = 'Our own prompt.' where id = ${project}`;
    const payload = await reply();
    expect(payload).toContain("Our own prompt.");
    expect(payload).toContain("1-3 sentences");
    expect(payload).toContain("Default Conversation Transcript Prompt: Noorderkade");
    noPeople(payload);
  });
});
