import { type Db, schema } from "@dembrane/db";
import { and, inArray, notInArray, sql } from "drizzle-orm";
import conversations from "../fixtures/front-door/conversations.json";
import project from "../fixtures/front-door/project.json";
import { MILLBROOK_IDS, type SampleOwner } from "./millbrook";

/**
 * The "front door to dembrane" project every PR preview carries: a live portal people record
 * into, with Verify, Popcorns and the shared map on, and twelve invented conversations whose
 * approved receipts already put 42 Popcorns on that map. A visitor who records sees their own
 * Popcorns land among everyone else's. It sits in the Millbrook (sample) workspace, so the
 * preview admin opens it without switching organisations. No real people or organisations.
 *
 * Every id derives from a fixed name. A rerun puts the project's settings and the twelve
 * seeded conversations back, and touches nothing else: conversations people recorded on the
 * preview stay as they are.
 */

const id = (kind: string) => Bun.randomUUIDv5(`dembrane:sample:front-door:${kind}`, "url");

export const FRONT_DOOR_IDS = {
  project: id("project"),
  goal: id("goal"),
  conversation: (key: string) => id(`conversation:${key}`),
  receipt: (key: string) => id(`receipt:${key}`),
};

export const FRONT_DOOR = {
  project: project.project,
  conversations: conversations.length,
  popcorns: conversations.reduce((n, c) => n + c.popcorns.length, 0),
} as const;

const KINDS = [
  "need",
  "observation",
  "distinction",
  "practice",
  "idea",
  "objection",
  "question",
  "decision",
  "todo",
] as const;

/** The receipt template with every block a visitor approves on, and every Popcorn kind. */
export const FRONT_DOOR_RECEIPT_TEMPLATE = {
  v: 1,
  title: { on: true, prompt: null },
  summary: { on: true },
  demographics: { on: false, fields: [] },
  popcorns: { on: true, prompt: null, kinds: [...KINDS] },
};

/** en-US labels, as verify's renderReceipt writes them. */
const KIND_LABEL: Record<string, string> = {
  need: "Need",
  observation: "Observation",
  distinction: "Distinction",
  practice: "Practice",
  idea: "Idea",
  objection: "Objection",
  question: "Question",
  decision: "Decision",
  todo: "To do",
};

export interface FrontDoorSummary {
  readonly project_id: string;
  readonly conversations: number;
  readonly popcorns: number;
  /** The participant portal path, after the portal's origin. */
  readonly portal_path: string;
}

const DAY = 86_400_000;
const STEP_S = 25;
const iso = (ms: number) => new Date(ms).toISOString();

type Fixture = (typeof conversations)[number];

/**
 * An approved v2 receipt as verify writes one: title, summary and Popcorns, each decided once
 * and with one version, and `content` as renderReceipt renders it. Mirrors verify's
 * receipt/model.ts, which samples does not import.
 */
export function approvedReceipt(c: Fixture, startMs: number) {
  const end = startMs + c.chunks.length * STEP_S * 1000;
  const [started, written, decided] = [iso(startMs), iso(end), iso(end + 120_000)];
  const item = <S extends object>(itemId: string, snapshot: S, extra: object) => ({
    id: itemId,
    ...extra,
    ...snapshot,
    status: "approved",
    decided_at: decided,
    shown_at: written,
    revising_at: null,
    rev: 1,
    history: [{ rev: 1, at: written, source: "ai_fast", snapshot }],
  });
  const popcorns = c.popcorns.map((p, i) =>
    item(
      `p${i + 1}`,
      { phrase: p.phrase, kind: p.kind, quote: p.quote },
      { block: "popcorn", importance_rank: i + 1 },
    ),
  );
  const receipt = {
    v: 1,
    seq: 1,
    started_at: started,
    plan: [
      { id: "title", block: "title" },
      { id: "summary", block: "summary" },
      { id: "popcorns", block: "popcorns" },
    ],
    blocks: Object.fromEntries(
      ["title", "summary", "popcorns"].map((b) => [b, { at: written, last_chunk_at: written }]),
    ),
    upgrade: {
      state: "done",
      last_chunk_at: written,
      started_at: written,
      finished_at: written,
      attempts: 1,
    },
    next_popcorn: popcorns.length + 1,
    unlocked_at: decided,
    items: [
      item("title", { text: c.title }, { block: "title" }),
      item("summary", { text: c.summary }, { block: "summary", topic_key: "", label: "Summary" }),
      ...popcorns,
    ],
  };
  const content = [
    `# ${c.title}`,
    `## Summary\n\n${c.summary}`,
    `## Popcorns\n\n${c.popcorns.map((p) => `- **${KIND_LABEL[p.kind]}:** ${p.phrase}`).join("\n")}`,
  ].join("\n\n");
  return { receipt, content, approved_at: decided, last_updated_at: decided };
}

export async function seedFrontDoor(
  db: Db,
  owner: SampleOwner,
  now: Date,
): Promise<FrontDoorSummary> {
  const nowIso = now.toISOString();
  const I = FRONT_DOOR_IDS;
  return db.transaction(async (tx) => {
    const proj = {
      name: project.project,
      language: project.language,
      context: project.context,
      workspace_id: MILLBROOK_IDS.workspace,
      directus_user_id: owner.userId,
      default_conversation_title: project.project,
      default_conversation_description: project.description,
      default_conversation_transcript_prompt: project.key_terms.join(", "),
      selected_verification_key_list: project.summary_topics,
      is_conversation_allowed: true,
      is_get_reply_enabled: true,
      is_get_reply_cross_pollination_enabled: true,
      is_verify_enabled: true,
      is_verify_on_finish_enabled: true,
      is_dembrane_event_cta_enabled: true,
      receipt_template: FRONT_DOOR_RECEIPT_TEMPLATE,
      deleted_at: null,
    };
    await tx
      .insert(schema.project)
      .values({ id: I.project, created_at: nowIso, ...proj })
      .onConflictDoUpdate({ target: schema.project.id, set: proj });
    const goal = { content: project.goal, set_by: "host-edit", project_id: I.project };
    await tx
      .insert(schema.project_goal_revision)
      .values({ id: I.goal, created_at: nowIso, ...goal })
      .onConflictDoUpdate({ target: schema.project_goal_revision.id, set: goal });

    // Spread over the last two weeks, counted from the seed, so the map's dates stay recent.
    const startOf = (c: Fixture) => {
      const day = new Date(now.getTime() - c.days_ago * DAY);
      day.setUTCHours(c.hour, 0, 0, 0);
      return day.getTime();
    };
    const convRows = conversations.map((c) => {
      const start = startOf(c);
      const duration = c.chunks.length * STEP_S;
      return {
        id: I.conversation(c.key),
        project_id: I.project,
        participant_name: c.name,
        title: c.title,
        source: "DASHBOARD_UPLOAD",
        is_finished: true,
        is_all_chunks_transcribed: true,
        is_audio_processing_finished: true,
        is_over_cap: false,
        merged_transcript: c.chunks.join("\n"),
        summary: c.summary,
        duration,
        created_at: iso(start),
        updated_at: iso(start + duration * 1000),
        recording_started_at: iso(start),
        landscape_status: null,
        landscape_entered_at: null,
        deleted_at: null,
      };
    });
    const { id: _id, ...convUpdate } = Object.fromEntries(
      Object.keys(convRows[0] as object).map((k) => [k, sql.raw(`excluded.${k}`)]),
    );
    await tx
      .insert(schema.conversation)
      .values(convRows)
      .onConflictDoUpdate({ target: schema.conversation.id, set: convUpdate });

    const chunkRows = conversations.flatMap((c) =>
      c.chunks.map((text, i) => ({
        id: id(`chunk:${c.key}:${i}`),
        conversation_id: I.conversation(c.key),
        transcript: text,
        timestamp: iso(startOf(c) + i * STEP_S * 1000),
        created_at: iso(startOf(c) + i * STEP_S * 1000),
      })),
    );
    await tx.delete(schema.conversation_chunk).where(
      and(
        inArray(
          schema.conversation_chunk.conversation_id,
          convRows.map((c) => c.id),
        ),
        notInArray(
          schema.conversation_chunk.id,
          chunkRows.map((c) => c.id),
        ),
      ),
    );
    await tx
      .insert(schema.conversation_chunk)
      .values(chunkRows)
      .onConflictDoUpdate({
        target: schema.conversation_chunk.id,
        set: {
          conversation_id: sql`excluded.conversation_id`,
          transcript: sql`excluded.transcript`,
          timestamp: sql`excluded.timestamp`,
          created_at: sql`excluded.created_at`,
        },
      });

    // One receipt per seeded conversation (a unique index on conversation_id for key
    // "receipt"): replace whatever receipt a seeded conversation holds.
    await tx.delete(schema.conversation_artifact).where(
      and(
        inArray(
          schema.conversation_artifact.conversation_id,
          convRows.map((c) => c.id),
        ),
        sql`${schema.conversation_artifact.key} = 'receipt'`,
      ),
    );
    await tx.insert(schema.conversation_artifact).values(
      conversations.map((c) => ({
        id: I.receipt(c.key),
        conversation_id: I.conversation(c.key),
        key: "receipt",
        date_created: nowIso,
        user_created: owner.userId,
        ...approvedReceipt(c, startOf(c)),
      })),
    );

    return {
      project_id: I.project,
      conversations: convRows.length,
      popcorns: FRONT_DOOR.popcorns,
      portal_path: `/en-US/${I.project}/start`,
    };
  });
}
