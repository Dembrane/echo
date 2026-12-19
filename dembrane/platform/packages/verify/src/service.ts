import type { Policy } from "@dembrane/access";
import {
  type AnalysisClip,
  audioForAnalysis,
  type ConversationsDeps,
  PARTICIPANT_TOKEN_HEADER,
  requirePortalAi,
} from "@dembrane/conversations";
import {
  BadRequestError,
  contextForPrompt,
  ForbiddenError,
  NotFoundError,
  newId,
  StatusError,
} from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { directusRow, isoTimestamp } from "@dembrane/legacy-shape";
import { attemptTimeout, type ModelGroup, modelErrorShape, speechHint } from "@dembrane/llm";
import { withPayer } from "@dembrane/observability";
import { PROJECT_TEMPLATES } from "@dembrane/projects";
import { renderPrompt } from "@dembrane/prompts";
import type { Limit } from "@dembrane/ratelimit";
import { regexRedactPii } from "@dembrane/transcription";
import { type FilePart, generateText, NoObjectGeneratedError, Output, type TextPart } from "ai";
import type { z } from "zod";
import { DEFAULT_TOPIC_KEY, defaultTopicPrompt } from "./defaults";
import { RECEIPT_KEY } from "./receipt/model";
import type { PhraseVectors } from "./receipt/vectors";
import { type ArtifactRow, type VerifyStorage, verifyStorage } from "./storage";

export type VerifyDeps = Pick<
  ConversationsDeps,
  | "db"
  | "access"
  | "audio"
  | "audioUrls"
  | "models"
  | "tokens"
  | "limiter"
  | "logger"
  | "now"
  | "speech"
> & {
  /** Popcorn phrase vectors for the map; without it the map draws the distance-1 chain. */
  readonly vectors?: PhraseVectors;
};

export interface TopicView {
  key: string;
  prompt: string | null;
  icon: string | null;
  sort: number | null;
  is_custom: boolean;
  translations: Record<string, { label: string }>;
}

export interface Ctx {
  readonly d: VerifyDeps;
  readonly store: VerifyStorage;
}

export function verifyContext(d: VerifyDeps): Ctx {
  return { d, store: verifyStorage(d.db) };
}

const iso = (v: string | null | undefined) => isoTimestamp(v ?? null);

// ── topics ────────────────────────────────────────────────────────────

/** Defaults by (sort, key), then the project's own topics oldest first. */
export async function topicsFor(
  ctx: { readonly store: Pick<VerifyStorage, "topics"> },
  projectId: string,
): Promise<TopicView[]> {
  const rows = await ctx.store.topics(projectId);
  const views = rows.map(({ topic, translations }) => {
    const map: Record<string, { label: string }> = {};
    for (const t of translations)
      if (t.languages_code && t.label) map[t.languages_code] = { label: t.label };
    return {
      view: {
        key: topic.key,
        prompt: topic.prompt,
        icon: topic.icon,
        sort: topic.sort,
        is_custom: topic.project_id !== null,
        translations: map,
      } satisfies TopicView,
      created: iso(topic.date_created) ?? "",
    };
  });
  const defaults = views
    .filter((v) => !v.view.is_custom)
    .sort((a, b) => (a.view.sort ?? 0) - (b.view.sort ?? 0) || cmp(a.view.key, b.view.key));
  const customs = views.filter((v) => v.view.is_custom).sort((a, b) => cmp(a.created, b.created));
  return [...defaults, ...customs].map((v) => v.view);
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The stored selection limited to topics that exist. Nothing valid selected means the
 * table check alone (ECHO-1052; before, it meant every topic): one topic, so the portal
 * starts generating at once instead of showing a picker of seven.
 */
export function selected(raw: string | null, topics: readonly { key: string }[]): string[] {
  const keys = new Set(topics.map((t) => t.key).filter(Boolean));
  const picked = (raw ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter((k) => k && keys.has(k));
  if (picked.length) return picked;
  if (keys.has(DEFAULT_TOPIC_KEY)) return [DEFAULT_TOPIC_KEY];
  return topics.map((t) => t.key).filter(Boolean);
}

export async function projectOr404(ctx: Ctx, projectId: string) {
  const project = await ctx.store.project(projectId);
  if (!project) throw new NotFoundError("project.not_found");
  return project;
}

async function topicsResponse(ctx: Ctx, projectId: string) {
  const project = await projectOr404(ctx, projectId);
  const topics = await topicsFor(ctx, projectId);
  return {
    selected_topics: selected(project.selected_verification_key_list, topics),
    available_topics: topics,
  };
}

export function getTopics(ctx: Ctx, projectId: string) {
  return topicsResponse(ctx, projectId);
}

/**
 * The host's gate on topic settings. The Python API admitted any role on the project
 * (and PUT /topics nobody at all, H-1); the intent is project:update (M-1). Refusals
 * keep the old text. Staff act through their own workspace role (H-14).
 */
export async function requireUpdate(ctx: Ctx, who: Signed, projectId: string) {
  if (!who.appUserId)
    throw new ForbiddenError("project.no_access", { message: "Not authorized for this project" });
  const policy: Policy = "project:update";
  try {
    await ctx.d.access.project(who, projectId, policy);
  } catch (err) {
    if (err instanceof NotFoundError || err instanceof ForbiddenError)
      throw new ForbiddenError("project.no_access", { message: "Not authorized for this project" });
    throw err;
  }
}

/** _slugify: word characters, spaces and dashes; runs of space or underscore become one dash. */
export function slugify(text: string): string {
  const s = text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}_\s-]/gu, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return s ? [...s].slice(0, 60).join("") : "custom";
}

export async function createCustomTopic(
  ctx: Ctx,
  who: Signed,
  projectId: string,
  body: {
    label: string;
    prompt: string;
    icon: string | null;
    translations: Record<string, string>;
  },
) {
  const project = await projectOr404(ctx, projectId);
  await requireUpdate(ctx, who, projectId);
  const key = `${slugify(body.label)}-${newId().replace(/-/g, "").slice(-8)}`;
  const labels = [{ languages_code: "en-US", label: body.label }];
  for (const [code, label] of Object.entries(body.translations))
    if (code !== "en-US" && label?.trim())
      labels.push({ languages_code: code, label: label.trim() });
  await ctx.store.createTopic(
    { key, prompt: body.prompt, icon: body.icon || null, projectId, userId: who.directusUserId },
    labels,
    ctx.d.now(),
  );
  const existing = project.selected_verification_key_list;
  if (existing) {
    const list = existing
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    if (!list.includes(key)) list.push(key);
    await ctx.store.setSelected(projectId, list.join(","), ctx.d.now());
  }
  return topicsResponse(ctx, projectId);
}

export async function updateCustomTopic(
  ctx: Ctx,
  who: Signed,
  projectId: string,
  key: string,
  body: {
    label: string | null;
    prompt: string | null;
    icon: string | null;
    translations: Record<string, string> | null;
  },
) {
  await projectOr404(ctx, projectId);
  await requireUpdate(ctx, who, projectId);
  const found = await ctx.store.customTopic(projectId, key);
  if (!found) throw new NotFoundError("verify.topic_not_found");
  const fields: { prompt?: string; icon?: string | null } = {};
  if (body.prompt !== null) fields.prompt = body.prompt;
  if (body.icon !== null) fields.icon = body.icon || null;
  const updates: { id: number; label: string }[] = [];
  const creates: { languages_code: string; label: string }[] = [];
  // As before, a new label only lands when translations are sent too.
  if (body.translations !== null) {
    const byLang = new Map<string, number>();
    for (const t of found.translations)
      if (t.languages_code && t.id) byLang.set(t.languages_code, t.id);
    const merged = { ...body.translations };
    if (body.label !== null) merged["en-US"] = body.label;
    for (const [code, label] of Object.entries(merged)) {
      const id = byLang.get(code);
      if (id !== undefined) updates.push({ id, label: label ? label.trim() : "" });
      else if (label?.trim()) creates.push({ languages_code: code, label: label.trim() });
    }
  }
  if (Object.keys(fields).length || updates.length || creates.length)
    await ctx.store.updateTopic(key, fields, updates, creates, who.directusUserId, ctx.d.now());
  return topicsResponse(ctx, projectId);
}

export async function deleteCustomTopic(ctx: Ctx, who: Signed, projectId: string, key: string) {
  const project = await projectOr404(ctx, projectId);
  await requireUpdate(ctx, who, projectId);
  if (!(await ctx.store.customTopic(projectId, key)))
    throw new NotFoundError("verify.topic_not_found");
  await ctx.store.deleteTopic(key);
  const existing = project.selected_verification_key_list ?? "";
  const list = existing
    .split(",")
    .map((k) => k.trim())
    .filter((k) => k && k !== key);
  await ctx.store.setSelected(projectId, list.join(",") || null, ctx.d.now());
  return topicsResponse(ctx, projectId);
}

// ── artifacts ─────────────────────────────────────────────────────────

export function artifactView(a: ArtifactRow, fallbackConversation: string) {
  const r = directusRow(a);
  return {
    id: a.id,
    key: a.key,
    topic_label: a.topic_label,
    content: a.content || "",
    conversation_id: a.conversation_id || fallbackConversation,
    approved_at: (r.approved_at as string | null) ?? null,
    date_created: (r.date_created as string | null) ?? null,
    read_aloud_stream_url: a.read_aloud_stream_url || "",
  };
}

/**
 * The portal's capability on a conversation (Q7): a participant token, when sent, must
 * name it; without one the conversation id still works unless tokens are required.
 */
export function checkToken(
  ctx: { readonly d: Pick<VerifyDeps, "tokens"> },
  header: string | undefined,
  conversationId: string,
) {
  ctx.d.tokens.check(header, conversationId);
}

export async function listArtifacts(ctx: Ctx, conversationId: string, token: string | undefined) {
  const row = await ctx.store.conversation(conversationId);
  if (!row) throw new NotFoundError("conversation.not_found");
  checkToken(ctx, token, conversationId);
  const approved = (await ctx.store.artifacts(conversationId)).filter((a) => a.approved_at);
  // Newest approval first, compared as the timestamps Directus printed.
  approved.sort((a, b) => cmp(iso(b.approved_at) ?? "", iso(a.approved_at) ?? ""));
  return approved.map((a) => {
    const v = artifactView(a, conversationId);
    // The list read no conversation_id; the path's id stood in.
    return { ...v, conversation_id: conversationId };
  });
}

export async function getArtifact(ctx: Ctx, artifactId: string, token: string | undefined) {
  if (!artifactId.trim()) throw new BadRequestError("verify.artifact_id_required");
  const a = await ctx.store.artifact(artifactId);
  if (!a) throw new NotFoundError("verify.artifact_not_found");
  if (a.conversation_id) checkToken(ctx, token, a.conversation_id);
  const v = artifactView(a, "");
  return {
    id: v.id,
    key: a.key || "",
    topic_label: v.topic_label,
    content: v.content,
    date_created: v.date_created,
    approved_at: v.approved_at,
    read_aloud_stream_url: v.read_aloud_stream_url,
  };
}

/**
 * The conversation a verify write acts on (H-2): it must exist and not be deleted, its
 * project too, and the project must have verify switched on. The Python API checked
 * none of these.
 */
export async function verifiableConversation<
  R extends {
    conversation: { readonly deleted_at: string | null; readonly is_anonymized?: boolean | null };
    project: {
      readonly deleted_at: string | null;
      readonly is_verify_enabled: boolean | null;
    } | null;
  },
>(
  ctx: {
    readonly d: Pick<VerifyDeps, "tokens">;
    readonly store: { conversation(id: string): Promise<R | null> };
  },
  conversationId: string,
  token: string | undefined,
): Promise<R & { project: NonNullable<R["project"]> }> {
  const row = await ctx.store.conversation(conversationId);
  if (!row || row.conversation.deleted_at || !row.project || row.project.deleted_at)
    throw new NotFoundError("conversation.not_found");
  checkToken(ctx, token, conversationId);
  if (!row.project.is_verify_enabled) throw new ForbiddenError("verify.not_enabled");
  // A recording keeps its privacy setting across a move or a later settings change.
  const resolved = row.conversation.is_anonymized
    ? { ...row, project: { ...row.project, anonymize_transcripts: true } }
    : row;
  return resolved as R & { project: NonNullable<R["project"]> };
}

/** Python's datetime.isoformat() of a Directus timestamp: microseconds only when present. */
export function pyIsoformat(v: string | null): string {
  if (!v) return "unknown";
  const d = new Date(isoTimestamp(v) ?? v);
  const ms = d.getUTCMilliseconds();
  return d
    .toISOString()
    .replace(/\.\d{3}Z$/, ms ? `.${String(ms).padStart(3, "0")}000+00:00` : "+00:00");
}

export type Chunk = Awaited<ReturnType<VerifyStorage["chunks"]>>[number];
/** A stored timestamp in milliseconds; every receipt time comparison goes through this. */
export const time = (v: string | null) => (v ? new Date(isoTimestamp(v) ?? v).getTime() : null);

export function transcriptText(chunks: Chunk[]): string {
  return chunks
    .map((c) => (c.transcript ?? "").trim())
    .filter(Boolean)
    .join("\n");
}

/** Chunks with audio but no transcript after the reference time: sent to the model as sound. */
export function audioChunks(chunks: Chunk[], after: number | null): Chunk[] {
  return chunks.filter((c) => {
    if ((c.transcript ?? "").trim()) return false;
    const t = time(c.timestamp);
    if (after !== null && t !== null && t <= after) return false;
    return Boolean(c.path);
  });
}

/**
 * The audio of a draft or revision as parts of its request. One provider with both jobs gets
 * the recordings themselves; two providers get their transcripts, read by the conversation's
 * transcription provider, so the draft's prompt only reaches the analysis provider.
 */
export async function audioParts(
  ctx: { readonly d: Pick<VerifyDeps, "audio" | "audioUrls" | "logger" | "speech"> },
  conversationId: string,
  project: VerifyProject,
  chunks: Chunk[],
) {
  const clips: AnalysisClip[] = [];
  for (const c of chunks) {
    if (!c.path) continue;
    try {
      const blob = await ctx.d.audio.get(ctx.d.audioUrls.keyOf(c.path));
      if (!blob) throw new Error("audio object missing");
      clips.push({
        label: `Audio chunk ${c.id} captured at ${pyIsoformat(c.timestamp)}`,
        audio: new Uint8Array(await blob.arrayBuffer()),
      });
    } catch (err) {
      ctx.d.logger.warn({ err, chunk: c.id }, "failed to attach audio chunk");
    }
  }
  const terms = project.default_conversation_transcript_prompt;
  return audioForAnalysis(
    ctx.d,
    { ref: "conversation", id: conversationId },
    clips,
    {
      language: project.language || "en",
      hotwords: terms ? terms.split(",").map((w) => w.trim()) : null,
      anonymize: Boolean(project.anonymize_transcripts),
      customGuidancePrompt: terms,
    },
    // Labelled audio/mp3 whatever the container, as the Python API sent it.
    (clip) => ({ type: "file", data: clip.audio, mediaType: "audio/mp3" }),
  );
}

export interface CompleteRequest<T> {
  /** Live receipt calls may repair a malformed answer once. Transport retries belong to the model. */
  readonly draft?: { readonly acceptText?: (text: string) => boolean };
  readonly system: string;
  readonly content: (TextPart | FilePart)[];
  /** The message returned when the model call fails. */
  readonly failure: string;
  readonly language?: string;
  /** multi_modal_pro with a thinking budget of 2048 unless said otherwise. */
  readonly group?: ModelGroup;
  readonly thinking?: number;
  readonly maxOutputTokens?: number;
  /** A structured answer, parsed and checked; without one the answer is the text. */
  readonly schema?: z.ZodType<T>;
  /** Aborts the call early; it is cut off after COMPLETE_TIMEOUT_MS regardless. */
  readonly signal?: AbortSignal;
}

/** A stalled model call fails before the portal's 90s request timeout. */
const COMPLETE_TIMEOUT_MS = 75_000;

class InvalidDraft extends Error {}

export async function complete<T = string>(
  ctx: { readonly d: Pick<VerifyDeps, "models" | "logger"> },
  req: CompleteRequest<T>,
): Promise<T> {
  const deadline = AbortSignal.timeout(COMPLETE_TIMEOUT_MS);
  const signal = req.signal ? AbortSignal.any([req.signal, deadline]) : deadline;
  // Keep the same overall deadline, metering and model route across both attempts.
  // Never send the bad answer back or retry a refusal.
  const attempt = async (repair: boolean) => {
    const res = await generateText({
      model: ctx.d.models.model(req.group ?? "multi_modal_pro"),
      system: repair
        ? `${req.system}\nReturn only the requested answer in the specified format. Omit interface labels and instructions.`
        : req.system,
      maxRetries: 0,
      ...(req.maxOutputTokens && { maxOutputTokens: req.maxOutputTokens }),
      messages: [{ role: "user", content: req.content }],
      providerOptions: {
        vertex: { thinkingConfig: { thinkingBudget: req.thinking ?? 2048 } },
        ...speechHint(ctx.d.models, req.language),
        ...(req.draft && attemptTimeout(25_000, COMPLETE_TIMEOUT_MS)),
      },
      ...(req.schema && { output: Output.object({ schema: req.schema }) }),
      abortSignal: signal,
    });
    if (req.draft && res.finishReason === "content-filter") throw new Error("Filtered draft");
    if (
      req.draft &&
      !req.schema &&
      (!res.text.trim() || req.draft.acceptText?.(res.text) === false)
    )
      throw new InvalidDraft();
    return (req.schema ? res.output : res.text) as T;
  };
  try {
    try {
      return await attempt(false);
    } catch (error) {
      const malformed =
        error instanceof InvalidDraft ||
        (NoObjectGeneratedError.isInstance(error) && error.finishReason !== "content-filter");
      if (!req.draft || signal.aborted || !malformed) throw error;
      return await attempt(true);
    }
  } catch (err) {
    // Never the error itself: the model SDK's errors carry the request body, which holds
    // the transcript. Its name and status say enough to find the call.
    ctx.d.logger.error({ error: modelErrorShape(err) }, "verify completion failed");
    // Keep the existing message when the model provider fails.
    throw new StatusError(502, "verify.generation_failed", { message: req.failure });
  }
}

/** The project fields a Verify prompt reads. Never the participant's name or email. */
export interface VerifyProject {
  readonly id: string;
  readonly name: string | null;
  readonly language: string | null;
  readonly context: string | null;
  readonly default_conversation_transcript_prompt: string | null;
  readonly anonymize_transcripts: boolean | null;
  readonly template_key?: string | null;
}

/** Key terms as stored (comma-separated), one list without blanks or repeats. */
export function keyTermList(raw: string | null | undefined): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of (raw ?? "").split(",")) {
    const t = part.replace(/\s+/g, " ").trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out.join(", ");
}

/** Templates no longer offered (ECHO-1053) keep the wording their projects always had. */
const RETIRED_AUDIENCE: Readonly<Record<string, "table" | "single">> = {
  event: "table",
  conversation: "single",
};

/**
 * Who the draft speaks to, from the project's template. A template the picker offers as a
 * card says how it is recorded: many groups at once read the draft as a table, one phone
 * or file (an interview, a meeting) as "you". A retired template keeps its old wording
 * (RETIRED_AUDIENCE). Anything else (no template, upload, blank, series) gets the neutral
 * wording, because the code cannot tell how many people spoke.
 */
export function audienceOf(templateKey: string | null | undefined): "table" | "single" | "neutral" {
  const template = PROJECT_TEMPLATES.find((t) => t.key === templateKey);
  if (!template) return "neutral";
  if (template.card.offer === "card")
    return template.card.setup === "many_groups" ? "table" : "single";
  return RETIRED_AUDIENCE[template.key] ?? "neutral";
}

/** The wrapper's language: Dutch has its own approved text; every other language reads English. */
const wrapperLanguage = (language: string | null) =>
  (language ?? "").toLowerCase().startsWith("nl") ? "nl" : "en";

export function referenceVars(project: VerifyProject) {
  return {
    language: project.language || "en",
    pii_redaction: Boolean(project.anonymize_transcripts),
    project_context: contextForPrompt(project.context)?.trim() ?? "",
    key_terms: keyTermList(project.default_conversation_transcript_prompt),
    audience: audienceOf(project.template_key),
  };
}

/**
 * Everything a Verify generation sends the model, as text. The participant's name and
 * email are not read (ECHO-1052): the draft is written for the table, not to a person, so
 * the model has no use for either, and the email used to reach the model and, on a failed
 * call, the logs.
 */
export function generationInput(i: {
  project: VerifyProject;
  conversationId: string;
  topicPrompt: string;
  artifacts: readonly { date_created: string | null; key: string | null; content: string | null }[];
  transcript: string;
  audio: readonly { id: string; timestamp: string | null }[];
}): { system: string; text: string } {
  const previous = i.artifacts.length
    ? [
        "Previous artifacts:",
        ...i.artifacts.map(
          (a) =>
            `- [${iso(a.date_created) ?? "unknown"}] (${a.key || "unknown key"}) ${a.content ?? ""}`,
        ),
        "",
      ].join("\n")
    : "Previous artifacts: None\n";
  const lines = [
    `Project: ${i.project.name || i.project.id}`,
    `Conversation ID: ${i.conversationId}`,
    "",
    previous,
    "Conversation transcript:",
    i.transcript || "No transcript available.",
    "",
    i.audio.length
      ? [
          "Audio attachments for chunks without transcripts after the last artifact:",
          ...i.audio.map((c) => `- chunk_id=${c.id} timestamp=${pyIsoformat(c.timestamp)}`),
        ].join("\n")
      : "Audio attachments: None.",
  ];
  const system = renderPrompt("generate_artifact", wrapperLanguage(i.project.language), {
    ...referenceVars(i.project),
    prompt: i.topicPrompt,
  });
  return { system, text: lines.join("\n") };
}

/** The system prompt of a Verify revision: the same reference material, no participant details. */
export function revisionSystem(i: {
  project: VerifyProject;
  transcript: string;
  outcome: string;
  feedback: string;
}): string {
  return renderPrompt("revise_artifact", wrapperLanguage(i.project.language), {
    ...referenceVars(i.project),
    transcript: i.transcript || "No transcript available.",
    outcome: i.outcome,
    feedback: i.feedback || "No textual feedback available.",
  });
}

/** The prompt a topic asks the model: a built-in topic's approved text, a host's own as written. */
export function topicPromptOf(
  topic: Pick<TopicView, "key" | "prompt" | "is_custom">,
  language: string | null,
): string {
  const prompt = topic.prompt ?? "";
  if (topic.is_custom) return prompt;
  return defaultTopicPrompt(topic.key, prompt, language) ?? prompt;
}

/**
 * A legacy Verify draft (POST /api/verify/generate, kept for portal bundles still open):
 * the prompt generationInput builds, then the model call. "Try it" now writes the receipt's
 * summary card instead (receipt/service.ts, writeSummaryCard).
 */
export function writeDraft(
  ctx: Ctx,
  input: Parameters<typeof generationInput>[0],
  audio: readonly (TextPart | FilePart)[] = [],
): Promise<string> {
  const { system, text } = generationInput(input);
  return complete(ctx, {
    system,
    content: [{ type: "text", text }, ...audio],
    failure: "Failed to generate verification artifact",
    language: input.project.language || "en",
  });
}

export async function generateArtifact(
  ctx: Ctx,
  body: { topic_list: string[]; conversation_id: string },
  token: string | undefined,
) {
  const row = await verifiableConversation(ctx, body.conversation_id, token);
  const project = row.project as NonNullable<typeof row.project>;
  await requirePortalAi(ctx.d.db, project.id, ctx.d.now());
  const conv = row.conversation;
  const topics = await topicsFor(ctx, project.id);
  const targetKey = body.topic_list[0] ?? "";
  const target = topics.find((t) => t.key === targetKey);
  if (!target?.prompt)
    throw new BadRequestError("verify.topic_unknown", { params: { topic: targetKey } });

  const artifacts = await ctx.store.artifacts(conv.id);
  const last = artifacts.at(-1);
  const lastTime = last ? time(last.date_created) : null;
  const chunks = await ctx.store.chunks(conv.id);
  if (!chunks.length) {
    ctx.d.logger.error({ conversation: conv.id }, "verify blocked: conversation has no chunks yet");
    throw new BadRequestError("verify.no_chunks", {
      details: { code: "NO_CHUNKS", message: "Conversation has no chunks yet" },
    });
  }
  const audio = audioChunks(chunks, lastTime);
  // The body names the conversation, so the payer middleware cannot.
  const text = await withPayer({ ref: "conversation", id: conv.id }, async () =>
    writeDraft(
      ctx,
      {
        project,
        conversationId: conv.id,
        topicPrompt: topicPromptOf(target, project.language),
        artifacts,
        transcript: transcriptText(chunks),
        audio: audio.map((c) => ({ id: c.id, timestamp: c.timestamp })),
      },
      await audioParts(ctx, conv.id, project, audio),
    ),
  );
  const created = await ctx.store.createArtifact({
    id: newId(),
    conversationId: conv.id,
    key: targetKey,
    topicLabel: target.translations["en-US"]?.label || targetKey,
    content: text,
    now: ctx.d.now(),
  });
  return { artifact_list: [artifactView(created, conv.id)] };
}

export interface VerifiableProject extends VerifyProject {
  readonly deleted_at: string | null;
  readonly is_verify_enabled: boolean | null;
}

export interface UpdateArtifactCtx {
  readonly d: Pick<
    VerifyDeps,
    "db" | "audio" | "audioUrls" | "models" | "tokens" | "limiter" | "logger" | "now" | "speech"
  >;
  readonly store: {
    artifact(id: string): Promise<ArtifactRow | null>;
    conversation(id: string): Promise<{
      conversation: { readonly id: string; readonly deleted_at: string | null };
      project: VerifiableProject | null;
    } | null>;
    chunks(conversationId: string): ReturnType<VerifyStorage["chunks"]>;
    updateArtifact(
      id: string,
      fields: { content?: string; approved_at?: string },
    ): Promise<ArtifactRow | null>;
  };
}

export async function updateArtifact(
  ctx: UpdateArtifactCtx,
  artifactId: string,
  body: {
    useConversation: { conversationId: string; timestamp: Date } | null;
    content: string | null;
    approvedAt: string | null;
  },
  token: string | undefined,
) {
  if (!body.useConversation && body.content === null)
    throw new BadRequestError("request.nothing_to_update", { message: "No updates provided" });
  if (body.useConversation && body.content !== null)
    throw new BadRequestError("verify.content_conflict");
  const artifact = await ctx.store.artifact(artifactId);
  // The receipt row is written through the receipt routes only; here it does not exist.
  if (!artifact || artifact.key === RECEIPT_KEY)
    throw new NotFoundError("verify.artifact_not_found");
  // H-2: the artifact's own conversation is the one that must be open for verify.
  if (!artifact.conversation_id) throw new NotFoundError("conversation.not_found");
  const row = await verifiableConversation(ctx, artifact.conversation_id, token);
  const project = row.project as NonNullable<typeof row.project>;
  // Only a revision spends the AI allowance; hand edits and approvals always work.
  if (body.useConversation) await requirePortalAi(ctx.d.db, project.id, ctx.d.now());
  const updates: { content?: string; approved_at?: string } = {};
  if (body.approvedAt !== null) updates.approved_at = body.approvedAt;
  if (body.useConversation) {
    // H-2: revising could pull another conversation's transcript into this artifact.
    if (body.useConversation.conversationId !== artifact.conversation_id)
      throw new BadRequestError("verify.artifact_wrong_conversation");
    const chunks = await ctx.store.chunks(artifact.conversation_id);
    const ref = body.useConversation.timestamp.getTime();
    const feedback = chunks
      .filter((c) => {
        const t = time(c.timestamp);
        return t !== null && t > ref && (c.transcript ?? "").trim();
      })
      .map((c) => `[${pyIsoformat(c.timestamp)}] ${(c.transcript ?? "").trim()}`)
      .join("\n");
    const audio = audioChunks(chunks, ref);
    if (!feedback && !audio.length)
      throw new BadRequestError("verify.no_new_feedback", {
        details: {
          code: "NO_NEW_FEEDBACK",
          message: "No new feedback found since provided timestamp",
        },
      });
    const system = revisionSystem({
      project,
      transcript: transcriptText(chunks),
      outcome: artifact.content || "",
      feedback,
    });
    updates.content = await complete(ctx, {
      system,
      content: [
        {
          type: "text",
          text: "Please revise the outcome using the feedback provided. Audio clips accompany segments without transcripts.",
        },
        ...(await withPayer({ ref: "conversation", id: artifact.conversation_id }, () =>
          audioParts(ctx, artifact.conversation_id as string, project, audio),
        )),
      ],
      failure: "Failed to revise verification artifact",
      language: project.language || "en",
    });
  } else if (body.content !== null) {
    // The stored text is the model's draft or an edit already redacted, so only a change
    // needs the check.
    const edited = body.content !== (artifact.content ?? "") && body.content.trim() !== "";
    updates.content =
      edited && project.anonymize_transcripts === true
        ? await redactEdit(ctx, artifact.conversation_id, body.content, EDIT_REDACTION_LIMIT)
        : body.content;
  }
  if (!Object.keys(updates).length)
    throw new BadRequestError("request.nothing_to_update", {
      message: "No valid fields to update",
    });
  const updated = (await ctx.store.updateArtifact(artifactId, updates)) ?? artifact;
  const v = artifactView(updated, artifact.conversation_id);
  return {
    ...v,
    topic_label: updated.topic_label || artifact.topic_label,
    content: updated.content || updates.content || artifact.content || "",
  };
}

const EDIT_PII_SYSTEM = `You find personal details in text a participant typed.
Answer with JSON only: {"spans":[{"text":"...","kind":"..."}]}
- "text" is copied exactly from the input, character for character, without the surrounding words.
- "kind" is one of: name, email, phone, address, username, id, iban, card, license_plate.
- Include names of people (first, last or full names), email addresses, phone numbers, street addresses and postcodes, usernames and handles, national ID or passport numbers, IBANs, card numbers and licence plates.
- Leave out names of places, organisations, products and events, job titles, dates, years, amounts and counts.
- Placeholders such as <redacted_email> are already safe; leave them out.
- When there are none, answer {"spans":[]}.`;

export const EDIT_REDACTION_LIMIT: Limit = {
  name: "verify.edit_redaction",
  capacity: 20,
  windowSeconds: 600,
};

// Joining words of names (Dutch, German, Spanish, Portuguese, French, Italian, Arabic),
// never redacted on their own: "los" of "Carlos de los Santos" stays elsewhere.
const NAME_PARTICLES = new Set(
  (
    "van von der den ter ten het aan uit vom zum zur und " +
    "del los las dos das des les une " +
    "dei dal dai dall dalla dalle degli delle della dello " +
    "bin ibn bint abu"
  ).split(" "),
);

const PLACEHOLDER: Record<string, string> = {
  name: "<redacted_name>",
  email: "<redacted_email>",
  phone: "<redacted_phone>",
  address: "<redacted_address>",
  username: "<redacted_username>",
  id: "<redacted_id>",
  iban: "<redacted_iban>",
  card: "<redacted_card>",
  license_plate: "<redacted_license_plate>",
};

/** The spans the model named, or null when its answer is not the JSON asked for. */
function parseSpans(raw: string): { text: string; kind: string }[] | null {
  const body = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/, "");
  try {
    const spans = (JSON.parse(body) as { spans?: unknown }).spans;
    if (!Array.isArray(spans)) return null;
    return spans.filter(
      (x): x is { text: string; kind: string } =>
        typeof x?.text === "string" && typeof x?.kind === "string",
    );
  } catch {
    return null;
  }
}

/**
 * A participant's hand edit on an anonymised project: the regex pass transcripts get, then
 * the model names the personal details left (names above all) and code replaces exactly
 * those, so the markdown and the rest of the words stay as typed. Not gated on the AI
 * allowance: privacy is not a feature. Any failure saves nothing, so raw text never lands.
 */
export async function redactEdit(
  ctx: { readonly d: Pick<VerifyDeps, "models" | "limiter" | "logger"> },
  conversationId: string,
  text: string,
  limit: Limit,
): Promise<string> {
  // Each check is a model call outside the AI allowance; cap them per conversation.
  await ctx.d.limiter.check(limit, conversationId);
  const fail = () =>
    new StatusError(502, "verify.generation_failed", {
      message: "Failed to redact the edited verification artifact",
    });
  let out = regexRedactPii(text);
  let spans: { text: string; kind: string }[] | null = null;
  for (let attempt = 0; attempt < 2 && spans === null; attempt++) {
    try {
      const { text: raw } = await withPayer({ ref: "conversation", id: conversationId }, () =>
        generateText({
          model: ctx.d.models.model("text_fast"),
          system: EDIT_PII_SYSTEM,
          messages: [{ role: "user", content: [{ type: "text", text: out }] }],
          providerOptions: { vertex: { thinkingConfig: { thinkingBudget: 0 } } },
        }),
      );
      spans = parseSpans(raw);
    } catch (err) {
      ctx.d.logger.error({ error: modelErrorShape(err) }, "verify edit redaction failed");
      throw fail();
    }
  }
  if (spans === null) {
    ctx.d.logger.error({ conversationId }, "verify edit redaction answered no JSON");
    throw fail();
  }
  // A span in any casing, then each capitalised part of a name ("Jan" of "Jan de Vries")
  // in any casing too, but never a joining word alone, so "van" or "los" in a sentence
  // stays. Whole words only, longest first.
  const swaps: { value: string; placeholder: string }[] = [];
  for (const span of spans) {
    const value = span.text.trim();
    if (value.length < 2 || /^<redacted_\w+>$/.test(value)) continue;
    const placeholder = Object.hasOwn(PLACEHOLDER, span.kind)
      ? (PLACEHOLDER[span.kind] as string)
      : "<redacted_name>";
    swaps.push({ value, placeholder });
    if (span.kind === "name")
      // A part written lowercase inside the name is a joining word too.
      for (const part of value.split(/\s+/))
        if (part.length >= 3 && /^\p{Lu}/u.test(part) && !NAME_PARTICLES.has(part.toLowerCase()))
          swaps.push({ value: part, placeholder });
  }
  for (const { value, placeholder } of swaps.sort((a, b) => b.value.length - a.value.length)) {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu"),
      () => placeholder,
    );
  }
  return out;
}

export { PARTICIPANT_TOKEN_HEADER };
