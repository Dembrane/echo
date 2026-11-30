import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { AudioUrls, ParticipantTokens } from "@dembrane/conversations";
import { createDb } from "@dembrane/db";
import { fakeModels } from "@dembrane/llm";
import { createLogger } from "@dembrane/observability";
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

function setup(anonymizeTranscripts: boolean | null) {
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
    user_created: null,
    user_updated: null,
  };
  let lastWrite: { content?: string; approved_at?: string } | null = null;

  const ctx: UpdateArtifactCtx = {
    d: {
      db: database.db,
      audio,
      audioUrls: new AudioUrls("http://s3.test", "bucket"),
      models: fakeModels({ text: "unused" }),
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

describe("manual Verify artifact edit PII redaction", () => {
  test("redacts PII before storing and returning when anonymize_transcripts is true", async () => {
    const { ctx, stored, lastWrite } = setup(true);
    const result = await updateArtifact(
      ctx,
      ARTIFACT_ID,
      {
        useConversation: null,
        content: PII_INPUT,
        approvedAt: "2026-11-30T12:00:00Z",
      },
      undefined,
    );

    expect(lastWrite()?.content).toBe(PII_REDACTED);
    expect(stored().content).toBe(PII_REDACTED);
    expect(result.content).toBe(PII_REDACTED);
    expect(result.content).not.toContain("jan@example.nl");
    expect(result.content).not.toContain("12345678");
    expect(result.content).not.toContain("87654321");
    expect(result.content).not.toContain("1234 AB");
    expect(result.content).not.toContain("NL91 ABNA");
    expect(result.content).not.toContain("123456789");
  });

  test("leaves manual edits unchanged when anonymize_transcripts is false", async () => {
    const { ctx, stored, lastWrite } = setup(false);
    const result = await updateArtifact(
      ctx,
      ARTIFACT_ID,
      {
        useConversation: null,
        content: PII_INPUT,
        approvedAt: null,
      },
      undefined,
    );

    expect(lastWrite()?.content).toBe(PII_INPUT);
    expect(stored().content).toBe(PII_INPUT);
    expect(result.content).toBe(PII_INPUT);
  });

  test("leaves manual edits unchanged when anonymize_transcripts is null", async () => {
    const { ctx, stored, lastWrite } = setup(null);
    const result = await updateArtifact(
      ctx,
      ARTIFACT_ID,
      {
        useConversation: null,
        content: PII_INPUT,
        approvedAt: null,
      },
      undefined,
    );

    expect(lastWrite()?.content).toBe(PII_INPUT);
    expect(stored().content).toBe(PII_INPUT);
    expect(result.content).toBe(PII_INPUT);
  });
});
