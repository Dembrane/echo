import { createHash } from "node:crypto";
import { requireAiBudget } from "@dembrane/allowance";
import {
  collectQuestionFeedback,
  conversationForBff,
  conversationLock,
} from "@dembrane/conversations";
import {
  ABRIDGE_SYSTEM,
  abridgementInput,
  BadRequestError,
  NotFoundError,
  numberedPassages,
  PaymentRequiredError,
  StatusError,
  selectPassages,
} from "@dembrane/core";
import {
  type AbridgedTranscript,
  type AbridgementSource,
  readAbridgementSource,
  saveAbridgement,
  schema,
} from "@dembrane/db";
import { projectFor, type Signed } from "@dembrane/http";
import { withPayer } from "@dembrane/observability";
import { orderedHostCards, publicPortalCards } from "@dembrane/projects";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { conversationHistory, type FlowEntry } from "./flow-model";
import { RECEIPT_KEY, type Receipt } from "./receipt/model";
import { artifactView, type Ctx, complete } from "./service";

const { conversation_flow_event: events, conversation_reply: reply } = schema;
const notFound = () => new NotFoundError("conversation.not_found");
const invalid = () => new BadRequestError("request.invalid");
const event = z.object({
  event_id: z.string().uuid(),
  at: z.string().datetime(),
  data: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("explore"),
      source: z.enum(["host", "ai"]),
      host_id: z.uuid().optional(),
      feedback_disclosed: z.boolean().optional(),
      text: z.string().trim().min(1).max(10000).optional(),
      fingerprint: z
        .string()
        .regex(/^[\da-f]{64}$/)
        .optional(),
    }),
    z.object({
      type: z.literal("format_feedback"),
      outcome_id: z.string().uuid(),
      rating: z.enum(["up", "down"]).nullable(),
    }),
    z.object({ type: z.literal("left"), visit: z.string().uuid() }),
    z.object({
      type: z.literal("rating"),
      visit: z.string().uuid(),
      rating: z.enum(["good", "bad"]),
    }),
    z.object({
      type: z.enum(["shown", "skipped"]),
      item_id: z.string().min(1).max(255),
      rev: z.number().int().positive(),
    }),
  ]),
});

const replyScope = (id: string) =>
  or(
    and(
      eq(reply.conversation_id, id),
      inArray(reply.type, ["assistant_reply", "fallback_question"]),
    ),
    and(isNull(reply.conversation_id), eq(reply.reply, id), eq(reply.type, "assistant_reply")),
  );

const fingerprint = (text: string) => createHash("sha256").update(text.trim()).digest("hex");

async function privateOutcome(ctx: Ctx, id: string, projectId: string, enabled: boolean | null) {
  if (!enabled) throw notFound();
  const receipt = (await ctx.store.receipt(id))?.receipt as Receipt | undefined;
  if (!receipt?.items.some((i) => i.block === "summary" && i.id === "summary")) throw notFound();
  const source = await readAbridgementSource(ctx.d.db, id, [projectId], "host");
  return source?.outcome ?? null;
}

/** Even projects still accepting legacy tokenless writes need a valid
 * recording token for this private companion. Shared receipt links never work. */
export async function readPrivateOutcome(ctx: Ctx, id: string, token: string | undefined) {
  const claims = ctx.d.tokens.require(token, id);
  await ctx.d.limiter.check(
    { name: "conversation.private_outcome", capacity: 30, windowSeconds: 60 },
    id,
  );
  const found = await ctx.store.conversation(id);
  if (
    !found?.project ||
    found.project.deleted_at ||
    found.conversation.deleted_at ||
    found.project.id !== claims.projectId
  )
    throw notFound();
  const outcome = await privateOutcome(ctx, id, claims.projectId, found.project.is_verify_enabled);
  if (!outcome) return null;
  const [last] = await ctx.d.db
    .select({ payload: events.payload })
    .from(events)
    .where(
      and(
        eq(events.conversation_id, id),
        sql`${events.payload}->>'type' = 'format_feedback' and ${events.payload}->>'outcome_id' = ${outcome.id}`,
      ),
    )
    .orderBy(desc(events.seq))
    .limit(1);
  const data = last?.payload as FlowEntry | undefined;
  return { outcome, rating: data?.type === "format_feedback" ? data.rating : null };
}

/** Portal tokens can only add visits, skips and reactions. A host session alone
 * cannot submit a visit. Decisions and revisions come from receipt mutations. */
export async function recordVisit(ctx: Ctx, id: string, token: string | undefined, raw: unknown) {
  const parsed = event.safeParse(raw);
  if (!parsed.success) throw invalid();
  const { event_id, at, data } = parsed.data;
  const claims = ctx.d.tokens.require(token, id);
  await ctx.d.limiter.check({ name: "conversation.visit", capacity: 180, windowSeconds: 60 }, id);
  const found = await ctx.store.conversation(id);
  if (
    !found?.project ||
    found.project.deleted_at ||
    found.conversation.deleted_at ||
    found.project.id !== claims.projectId
  )
    throw notFound();
  const { db } = ctx.d;
  let payload: FlowEntry;
  if (data.type === "explore") {
    const digest = data.fingerprint ?? (data.text && fingerprint(data.text));
    if (!digest) throw invalid();
    if (data.source === "host") {
      const cards = publicPortalCards(found.project.portal_card_settings);
      const candidates = orderedHostCards(found.project.default_conversation_description, cards);
      const matches = candidates.filter(
        ({ text, host }) =>
          fingerprint(text) === digest && (!data.host_id || host?.id === data.host_id),
      );
      const match = matches[0];
      if (!match) throw invalid();
      // An older portal may send a fingerprint shared by two equal questions.
      // Keep that visit in history without attributing it to either answer.
      const host = matches.length === 1 ? match.host : undefined;
      payload = {
        type: "explore",
        source: "host",
        text: match.text,
        ...(host && { host_id: host.id, kind: host.kind }),
      };
    } else {
      const [matched] = await db
        .select({ id: reply.id })
        .from(reply)
        .where(
          and(
            replyScope(id),
            sql`encode(sha256(convert_to(btrim(${reply.content_text}), 'UTF8')), 'hex') = ${digest}`,
          ),
        )
        .orderBy(desc(reply.date_created))
        .limit(1);
      if (!matched) throw invalid();
      payload = { type: "explore", source: "ai", reply_id: matched.id };
    }
    if (data.feedback_disclosed) payload.feedback_disclosed = true;
  } else if (data.type === "format_feedback") {
    const outcome = await privateOutcome(
      ctx,
      id,
      claims.projectId,
      found.project.is_verify_enabled,
    );
    if (outcome?.id !== data.outcome_id) throw invalid();
    payload = data;
  } else if (data.type === "rating" || data.type === "left") {
    const [visit] = await db
      .select({ id: events.event_id })
      .from(events)
      .where(
        and(
          eq(events.conversation_id, id),
          eq(events.event_id, data.visit),
          data.type === "rating"
            ? sql`${events.payload}->>'type' = 'explore'`
            : sql`${events.payload}->>'type' in ('explore','shown')`,
        ),
      );
    if (!visit) throw invalid();
    payload = data;
  } else {
    const receipt = (await ctx.store.receipt(id))?.receipt as Receipt | undefined;
    const item = receipt?.items.find((i) => i.id === data.item_id);
    if (!item || !(item.rev === data.rev || item.history.some((h) => h.rev === data.rev)))
      throw invalid();
    payload = data;
  }
  const now = ctx.d.now();
  // Keep the tap order across a short network delay. Server-authored decisions
  // always use the server clock.
  const stamp = Date.parse(at);
  // Delayed visits can arrive after a network outage in this recording.
  const earliest = Math.min(
    now.getTime() - 120_000,
    Date.parse(found.conversation.created_at ?? now.toISOString()) - 120_000,
  );
  const occurred_at =
    stamp >= earliest && stamp <= now.getTime() + 120_000 ? at : now.toISOString();
  await db
    .insert(events)
    .values({ conversation_id: id, event_id, occurred_at, payload })
    .onConflictDoNothing({
      target: [events.conversation_id, events.event_id],
    });
  if (data.type === "left") {
    // The transcript can arrive first or the worker can finish after this visit.
    await collectQuestionFeedback(db, id, { visit: data.visit }).catch(() =>
      ctx.d.logger.warn({ conversationId: id }, "question feedback unavailable"),
    );
  }
}

/** A host sees counts per question. No transcript excerpts, generated
 * question text, recording identifiers, or individual visitor records. */
export async function questionFeedback(ctx: Ctx, who: Signed, projectId: string) {
  await projectFor(ctx.d.access, who, projectId, "conversation:read");
  const visit = alias(events, "visit");
  const conv = schema.conversation;
  const source = sql<string>`${visit.payload}->>'source'`;
  const label = sql<string | null>`${visit.payload}->>'text'`;
  const step = sql<
    string | null
  >`coalesce(${visit.payload}->>'host_id',${reply.explore_card_id}::text)`;
  const signal = sql<string>`${events.payload}->>'signal'`;
  const rows = await ctx.d.db
    .select({
      source,
      label,
      step,
      round: reply.explore_round,
      signal,
      count: sql<number>`count(distinct ${conv.id})::int`,
    })
    .from(events)
    .innerJoin(conv, eq(events.conversation_id, conv.id))
    .innerJoin(
      visit,
      and(
        eq(visit.conversation_id, conv.id),
        sql`${events.payload}->>'visit' = ${visit.event_id}::text`,
      ),
    )
    .leftJoin(reply, sql`${visit.payload}->>'reply_id'=${reply.id}::text`)
    .where(
      and(
        eq(conv.project_id, projectId),
        isNull(conv.deleted_at),
        eq(conv.is_over_cap, false),
        sql`${events.payload}->>'type'='question_feedback' and ${visit.payload}->>'type'='explore'`,
      ),
    )
    .groupBy(source, label, step, reply.explore_round, signal)
    .orderBy(desc(sql`count(distinct ${conv.id})`), label, step, reply.explore_round, signal)
    .limit(500);
  return { rows };
}

async function authorized(ctx: Ctx, who: Signed, id: string, write = false) {
  const { conversation, project } = await conversationForBff(
    ctx.d,
    who,
    id,
    write ? "project:update" : "conversation:read",
  );
  if (conversationLock(conversation, project.tier, false).locked)
    throw new PaymentRequiredError("conversation.locked");
  return conversation;
}

/** No participant or public route ever returns this projection. */
export async function readFlow(ctx: Ctx, who: Signed, id: string) {
  const conv = await authorized(ctx, who, id);
  const { db } = ctx.d;
  const [artifacts, source, log, answers] = await Promise.all([
    ctx.store.artifacts(id),
    readAbridgementSource(db, id, [conv.project_id], "host"),
    db
      .select({
        event_id: events.event_id,
        occurred_at: events.occurred_at,
        payload: events.payload,
      })
      .from(events)
      .where(eq(events.conversation_id, id))
      .orderBy(asc(events.occurred_at), asc(events.seq)),
    db.select({ id: reply.id, text: reply.content_text }).from(reply).where(replyScope(id)),
  ]);
  const receipt = (artifacts.find((a) => a.key === RECEIPT_KEY)?.receipt ?? null) as Receipt | null;
  const rows = log.map((row) => ({ ...row, payload: row.payload as FlowEntry }));
  const needsSpeech =
    receipt?.items.some((i) => i.history?.some((v) => v.feedback_window)) ||
    rows.some(
      (r) =>
        r.payload.type === "left" ||
        (r.payload.type === "archived" && r.payload.versions.some((v) => v.feedback_window)),
    );
  const chunk = schema.conversation_chunk;
  const chunks = needsSpeech
    ? await db
        .select({
          timestamp: chunk.timestamp,
          transcript: chunk.transcript,
          segments: chunk.segments,
        })
        .from(chunk)
        .where(eq(chunk.conversation_id, id))
        .orderBy(asc(chunk.timestamp), asc(chunk.id))
    : [];
  return {
    abridged_transcript: source?.outcome ?? null,
    has_transcript: !!source,
    artifacts: artifacts.filter((a) => a.approved_at).map((a) => artifactView(a, id)),
    ...conversationHistory(
      receipt,
      rows,
      chunks,
      new Map(answers.map((r) => [r.id, r.text ?? ""])),
    ),
  };
}

const pending = new Map<string, Promise<AbridgedTranscript>>();
const failed = () =>
  new StatusError(502, "verify.generation_failed", {
    message: "Could not select passages from this transcript.",
  });
async function generate(ctx: Ctx, who: Signed, source: AbridgementSource) {
  const { plan, id, projectId } = source;
  const offered = numberedPassages(plan);
  if (!offered.size) throw invalid();
  await ctx.d.limiter.checkUser(
    { name: "conversation.abridge", capacity: 20, windowSeconds: 600 },
    who.directusUserId,
  );
  await ctx.d.limiter.check(
    { name: "conversation.abridge_source", capacity: 4, windowSeconds: 600 },
    id,
  );
  await requireAiBudget(ctx.d.db, projectId, ctx.d.now());
  const result = await withPayer({ ref: "conversation", id }, () =>
    complete(ctx, {
      group: "text_fast",
      thinking: 0,
      maxOutputTokens: 1536,
      system: ABRIDGE_SYSTEM,
      content: [{ type: "text", text: abridgementInput(plan, offered) }],
      schema: z.object({ passages: z.array(z.number().int()) }),
      failure: "Could not select passages from this transcript.",
    }),
  );
  const selection = selectPassages(plan, result.passages, offered);
  const saved = await saveAbridgement(ctx.d.db, source, selection.passages);
  if (!saved) throw failed();
  return saved;
}

/** Reading a conversation never triggers a billable call. Editors can generate
 * the first abridgement of a recording here. Duplicate clicks share the work. */
export async function makeAbridgement(ctx: Ctx, who: Signed, id: string) {
  const conv = await authorized(ctx, who, id, true);
  const source = await readAbridgementSource(ctx.d.db, id, [conv.project_id], "host");
  if (!source) throw invalid();
  if (source.outcome) return source.outcome;
  const key = `${source.projectId}:${id}:${source.plan.key}`;
  const existing = pending.get(key);
  if (existing) return existing;
  const task = generate(ctx, who, source).finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}
