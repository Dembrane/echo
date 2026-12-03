import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { AudioUrls, ParticipantTokens } from "@dembrane/conversations";
import { createDb } from "@dembrane/db";
import { fakeModels } from "@dembrane/llm";
import { createLogger } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { FilesystemStorage } from "@dembrane/storage";
import { type UpdateArtifactCtx, updateArtifact } from "../src/service";
import type { ArtifactRow } from "../src/storage";

const PROJECT_ID = "f9100000-0000-4000-8000-000000000001";
const CONVERSATION_ID = "c9200000-0000-4000-8000-000000000001";
const ARTIFACT_ID = "a9300000-0000-4000-8000-000000000001";

const PII_INPUT =
  "Contact jan@example.nl or +31 6 12345678 (alt 06-87654321), postcode 1234 AB, IBAN NL91 ABNA 0417 1643 0012, BSN 123456789.";
const PII_REDACTED =
  "Contact <redacted_email> or <redacted_phone> (alt <redacted_phone>), postcode <redacted_postcode>, IBAN <redacted_iban>, BSN <redacted_bsn>.";

const database = createDb({ url: "postgres://unused:unused@127.0.0.1:1/unused", poolMax: 1 });
const audio = new FilesystemStorage(
  mkdtempSync(join(tmpdir(), "verify-redact-")),
  "http://t",
  "/a",
);
const logger = createLogger(
  { service: "t", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);

afterAll(async () => {
  await database.close();
});

/** A model that names "Jan de Vries" when it is in the text, and records what it read. */
function namingModel(seen: string[], answer?: (text: string) => string | null) {
  return fakeModels({
    text: (prompt) => {
      const user = prompt.find((m) => m.role === "user");
      const text =
        user && Array.isArray(user.content)
          ? user.content.map((c) => ("text" in c ? c.text : "")).join("")
          : "";
      seen.push(text);
      if (answer) return answer(text);
      return JSON.stringify({
        spans: text.includes("Jan de Vries") ? [{ text: "Jan de Vries", kind: "name" }] : [],
      });
    },
  });
}

function setup(anonymizeTranscripts: boolean | null, models = namingModel([])) {
  let stored: ArtifactRow = {
    id: ARTIFACT_ID,
    conversation_id: CONVERSATION_ID,
    key: "agreements",
    topic_label: "Agreements",
    content: "Initial draft",
    approved_at: null,
    date_created: "2026-11-30T10:00:00.000Z",
    last_updated_at: null,
    read_aloud_stream_url: "",
    receipt: null,
    user_created: null,
    user_updated: null,
  };
  let lastWrite: { content?: string; approved_at?: string } | null = null;

  const ctx: UpdateArtifactCtx = {
    d: {
      db: database.db,
      audio,
      audioUrls: new AudioUrls("http://s3.test", "bucket"),
      models,
      limiter: new RateLimiter(new MemoryRateCounter()),
      tokens: new ParticipantTokens("s".repeat(48), false),
      logger,
      now: () => new Date("2026-11-30T12:00:00Z"),
    },
    store: {
      async artifact(id) {
        return id === ARTIFACT_ID ? stored : null;
      },
      async conversation(id) {
        if (id !== CONVERSATION_ID) return null;
        return {
          conversation: { id: CONVERSATION_ID, deleted_at: null },
          project: {
            id: PROJECT_ID,
            name: "Park feedback",
            language: "en",
            context: null,
            default_conversation_transcript_prompt: null,
            anonymize_transcripts: anonymizeTranscripts,
            template_key: null,
            deleted_at: null,
            is_verify_enabled: true,
          },
        };
      },
      async chunks() {
        return [];
      },
      async updateArtifact(id, fields) {
        if (id !== ARTIFACT_ID) return null;
        lastWrite = { ...fields };
        stored = {
          ...stored,
          ...(fields.content !== undefined ? { content: fields.content } : {}),
          ...(fields.approved_at !== undefined ? { approved_at: fields.approved_at } : {}),
        };
        return stored;
      },
    },
  };

  return {
    ctx,
    stored: () => stored,
    lastWrite: () => lastWrite,
  };
}

const EDIT = `Draft for you to correct.

* Benches along the **Lindenpad**.
* My name is Jan de Vries. ${PII_INPUT}

Is this right?`;
const EDIT_REDACTED = `Draft for you to correct.

* Benches along the **Lindenpad**.
* My name is <redacted_name>. ${PII_REDACTED}

Is this right?`;

const edit = (content: string, approvedAt: string | null = "2026-11-30T12:00:00Z") => ({
  useConversation: null,
  content,
  approvedAt,
});

describe("manual Verify artifact edit PII redaction", () => {
  test("an edit on an anonymised project loses names and contact details, keeps the markdown", async () => {
    const seen: string[] = [];
    const { ctx, stored, lastWrite } = setup(true, namingModel(seen));
    const result = await updateArtifact(ctx, ARTIFACT_ID, edit(EDIT), undefined);

    expect(lastWrite()?.content).toBe(EDIT_REDACTED);
    expect(stored().content).toBe(EDIT_REDACTED);
    expect(result.content).toBe(EDIT_REDACTED);
    // The model reads the text after the regex pass, never the raw contact details.
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toContain("jan@example.nl");
    expect(seen[0]).toContain("Jan de Vries");
  });

  test.each([false, null])("anonymize_transcripts %p keeps the edit as typed", async (flag) => {
    const seen: string[] = [];
    const { ctx, stored } = setup(flag, namingModel(seen));
    const result = await updateArtifact(ctx, ARTIFACT_ID, edit(EDIT, null), undefined);

    expect(seen).toHaveLength(0);
    expect(stored().content).toBe(EDIT);
    expect(result.content).toBe(EDIT);
  });

  test("approving the unedited draft makes no model call", async () => {
    const seen: string[] = [];
    const { ctx, lastWrite } = setup(true, namingModel(seen));
    await updateArtifact(ctx, ARTIFACT_ID, edit("Initial draft"), undefined);

    expect(seen).toHaveLength(0);
    expect(lastWrite()).toEqual({ content: "Initial draft", approved_at: "2026-11-30T12:00:00Z" });
  });

  test("spans the text does not hold, and placeholders, change nothing", async () => {
    const answer = () =>
      JSON.stringify({
        spans: [
          { text: "Piet Jansen", kind: "name" },
          { text: "<redacted_email>", kind: "email" },
          { text: "Jan de Vries", kind: "name" },
        ],
      });
    const { ctx, stored } = setup(true, namingModel([], answer));
    await updateArtifact(ctx, ARTIFACT_ID, edit(EDIT), undefined);

    expect(stored().content).toBe(EDIT_REDACTED);
  });

  test("other casings, a bare first name and a possessive go too; words that merely contain a span stay", async () => {
    const text =
      "Jan de Vries said so. Later JAN DE VRIES and jan de vries agreed, and Jan's dog too. vries came, jan stayed. Also Alma.";
    const answer = () =>
      JSON.stringify({
        spans: [
          { text: "Jan de Vries", kind: "name" },
          { text: "Al", kind: "name" },
        ],
      });
    const { ctx, stored } = setup(true, namingModel([], answer));
    await updateArtifact(ctx, ARTIFACT_ID, edit(text), undefined);

    expect(stored().content).toBe(
      "<redacted_name> said so. Later <redacted_name> and <redacted_name> agreed, and <redacted_name>'s dog too. <redacted_name> came, <redacted_name> stayed. Also Alma.",
    );
  });

  test("particles of a name stay when they stand alone", async () => {
    const answer = () => JSON.stringify({ spans: [{ text: "Joost van der Berg", kind: "name" }] });
    const { ctx, stored } = setup(true, namingModel([], answer));
    await updateArtifact(
      ctx,
      ARTIFACT_ID,
      edit(
        "Joost van der Berg wants a park. Berg says the van der Pek market moved; joost agrees.",
      ),
      undefined,
    );

    expect(stored().content).toBe(
      "<redacted_name> wants a park. <redacted_name> says the van der Pek market moved; <redacted_name> agrees.",
    );
  });

  test.each([
    [
      "Carlos de los Santos",
      "Carlos de los Santos lo dijo. Todos los vecinos y santos estuvieron.",
      "<redacted_name> lo dijo. Todos los vecinos y <redacted_name> estuvieron.",
    ],
    [
      "Pierre des Champs",
      "Pierre des Champs parle des parcs. pierre aussi.",
      "<redacted_name> parle des parcs. <redacted_name> aussi.",
    ],
    [
      "Giovanni dei Medici",
      "Giovanni dei Medici e i parchi dei quartieri.",
      "<redacted_name> e i parchi dei quartieri.",
    ],
    [
      "Anna von und zu Lichtenstein",
      "Anna von und zu Lichtenstein kam und blieb.",
      "<redacted_name> kam und blieb.",
    ],
  ])("joining words of %s stay elsewhere in the text", async (name, text, expected) => {
    const answer = () => JSON.stringify({ spans: [{ text: name, kind: "name" }] });
    const { ctx, stored } = setup(true, namingModel([], answer));
    await updateArtifact(ctx, ARTIFACT_ID, edit(text), undefined);

    expect(stored().content).toBe(expected);
  });

  test("a lowercase part of a name is a joining word, wherever it comes from", async () => {
    const answer = () =>
      JSON.stringify({ spans: [{ text: "Maria da Silva e Souza", kind: "name" }] });
    const { ctx, stored } = setup(true, namingModel([], answer));
    await updateArtifact(
      ctx,
      ARTIFACT_ID,
      edit("Maria da Silva e Souza falou. Silva concorda e souza também."),
      undefined,
    );

    expect(stored().content).toBe(
      "<redacted_name> falou. <redacted_name> concorda e <redacted_name> também.",
    );
  });

  test("a kind outside the list still redacts, as a name", async () => {
    const answer = () => JSON.stringify({ spans: [{ text: "Jan de Vries", kind: "constructor" }] });
    const { ctx, stored } = setup(true, namingModel([], answer));
    await updateArtifact(ctx, ARTIFACT_ID, edit(EDIT), undefined);

    expect(stored().content).toBe(EDIT_REDACTED);
  });

  test("a second answer is used when the first is not JSON", async () => {
    let n = 0;
    const answer = () =>
      ++n === 1
        ? "Sure! Here you go"
        : JSON.stringify({ spans: [{ text: "Jan de Vries", kind: "name" }] });
    const { ctx, stored } = setup(true, namingModel([], answer));
    await updateArtifact(ctx, ARTIFACT_ID, edit(EDIT), undefined);

    expect(n).toBe(2);
    expect(stored().content).toBe(EDIT_REDACTED);
  });

  test("edit checks are rate limited per conversation", async () => {
    const seen: string[] = [];
    const { ctx } = setup(true, namingModel(seen));
    for (let i = 0; i < 20; i++)
      await updateArtifact(ctx, ARTIFACT_ID, edit(`${EDIT} ${i}`, null), undefined);

    await expect(
      updateArtifact(ctx, ARTIFACT_ID, edit(`${EDIT} again`, null), undefined),
    ).rejects.toMatchObject({ code: "rate_limit.exceeded" });
    expect(seen).toHaveLength(20);
  });

  test("a receipt row is not an artifact this route can write", async () => {
    const { ctx, lastWrite } = setup(true);
    const read = ctx.store.artifact;
    ctx.store.artifact = async (id) => {
      const row = await read(id);
      return row && { ...row, key: "receipt" };
    };

    await expect(updateArtifact(ctx, ARTIFACT_ID, edit(EDIT), undefined)).rejects.toMatchObject({
      status: 404,
      code: "verify.artifact_not_found",
    });
    expect(lastWrite()).toBeNull();
  });

  test("a fenced JSON answer is read too", async () => {
    const answer = () => '```json\n{"spans":[{"text":"Jan de Vries","kind":"name"}]}\n```';
    const { ctx, stored } = setup(true, namingModel([], answer));
    await updateArtifact(ctx, ARTIFACT_ID, edit(EDIT), undefined);

    expect(stored().content).toBe(EDIT_REDACTED);
  });

  test("a failing model saves nothing and answers verify.generation_failed", async () => {
    const { ctx, stored, lastWrite } = setup(true, fakeModels({ fail: new Error("model down") }));

    await expect(updateArtifact(ctx, ARTIFACT_ID, edit(EDIT), undefined)).rejects.toMatchObject({
      status: 500,
      code: "verify.generation_failed",
    });
    expect(lastWrite()).toBeNull();
    expect(stored().content).toBe("Initial draft");
  });

  test("an answer that is not the JSON asked for, twice, saves nothing", async () => {
    const seen: string[] = [];
    const { ctx, lastWrite } = setup(
      true,
      namingModel(seen, () => "Sorry, I cannot help."),
    );

    await expect(updateArtifact(ctx, ARTIFACT_ID, edit(EDIT), undefined)).rejects.toMatchObject({
      code: "verify.generation_failed",
    });
    expect(seen).toHaveLength(2);
    expect(lastWrite()).toBeNull();
  });
});
