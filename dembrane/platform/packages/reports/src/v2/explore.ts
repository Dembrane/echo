/// <reference path="../text-modules.d.ts" />
import { dataBlock, jsonFromText } from "@dembrane/analysis";
import {
  type Completer,
  type Completion,
  isRetryable,
  type ModelGroup,
  modelErrorShape,
} from "@dembrane/llm";
import type { Logger } from "@dembrane/observability";
import { POPCORN_RUBRIC } from "@dembrane/projects";
import { z } from "zod";
import {
  type Chapter,
  type Dimension,
  ENTITY_MODES,
  type Measure,
  REF_PATTERN,
  type ReceiptKind,
  type ReportV2Spec,
  type StoryFrom,
  type ThemePosition,
  type ViewSpec,
} from "./contract";
import { sourceConversationNodeId, sourcePopcornNodeId } from "./keys";
import { themePosition, withoutHeadcounts } from "./positions";
import evidencePrompt from "./prompts/evidence.md" with { type: "text" };
import planPrompt from "./prompts/plan.md" with { type: "text" };
import proposePrompt from "./prompts/propose.md" with { type: "text" };
import scorePrompt from "./prompts/score.md" with { type: "text" };
import sourcesPrompt from "./prompts/sources.md" with { type: "text" };
import writeChapterPrompt from "./prompts/write-chapter.md" with { type: "text" };
import writeKindPrompt from "./prompts/write-kind.md" with { type: "text" };
import writeThemePrompt from "./prompts/write-theme.md" with { type: "text" };
import type {
  MeasuredCandidate,
  PlanAnswer,
  PlanSeeds,
  ProposeAnswer,
  Scope,
  ScoreAnswer,
  SourceConversation,
  SourcePopcorn,
  SourceSnapshot,
} from "./types";

const PROPOSE_TIMEOUT_MS = 180_000;
const SCORE_TIMEOUT_MS = 60_000;
const PLAN_TIMEOUT_MS = 120_000;
const WRITE_TIMEOUT_MS = 90_000;

export const ProposeAnswerSchema = z.object({
  tensions: z
    .array(
      z.object({
        title: z.string().min(1).max(120),
        left: z.string().min(1).max(80),
        right: z.string().min(1).max(80),
        horizon: z.string().min(1).max(240),
      }),
    )
    .max(3),
  triangle: z
    .object({
      title: z.string().min(1).max(120),
      a: z.string().min(1).max(80),
      b: z.string().min(1).max(80),
      c: z.string().min(1).max(80),
      horizon: z.string().min(1).max(240),
    })
    .nullable(),
  categorisations: z
    .array(
      z.object({
        title: z.string().min(1).max(120),
        buckets: z
          .array(
            z.object({
              label: z.string().min(1).max(80),
              description: z.string().min(1).max(200),
            }),
          )
          .min(3)
          .max(6),
      }),
    )
    .max(2),
  pair_tensions: z.boolean(),
  matrices: z
    .array(
      z.object({
        title: z.string().min(1).max(120),
        x: z.string().min(1).max(60),
        y: z.string().min(1).max(60),
      }),
    )
    .max(3),
  spotlights: z
    .array(
      z.object({
        code: z.string().min(1).max(16),
        why: z.string().min(1).max(240),
      }),
    )
    .max(3),
});

export const PlanAnswerSchema = z.object({
  chapters: z
    .array(
      z.object({
        kind: z.enum(["view", "bridge", "spotlight"]),
        ref: z.string().min(1).max(40),
        entity_mode: z.enum(ENTITY_MODES),
        color_by: z.string().min(1).max(40),
        // No item limits on these lists: Vertex refuses the plan schema with them (400),
        // and compose trims each list to its cap.
        focus_codes: z.array(z.string().min(1).max(16)),
        spotlight_codes: z.array(z.string().min(1).max(16)),
        filter_kinds: z.array(z.string().min(1).max(24)),
        filter_theme_ids: z.array(z.string().min(1).max(8)),
        below_horizon: z.enum(["dim", "hide"]),
        edge_label: z.string().max(80).nullable(),
      }),
    )
    .max(8),
});

export const ThemeProseSchema = z.object({
  position: z.object({ support: z.array(z.string()), oppose: z.array(z.string()) }).optional(),
  title: z.string().min(1).max(160),
  lead: z.string().min(1).max(500),
  synthesis: z.string().min(1).max(3200),
});

export const KindProseSchema = z.object({
  lead: z.string().min(1).max(500),
  synthesis: z.string().min(1).max(3200),
});

export const ChapterProseSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(2000),
});

export interface ThemeProseAnswer {
  readonly position?: ThemePosition;
  readonly title: string;
  readonly lead: string;
  readonly synthesis: string;
}

export interface KindProseAnswer {
  readonly lead: string;
  readonly synthesis: string;
}

export interface ChapterProseAnswer {
  readonly title: string;
  readonly body: string;
}

export interface UsageDelta {
  readonly calls: number;
  readonly tokens: number;
}

export interface ExploreResult<T> {
  readonly answer: T | null;
  readonly usage: UsageDelta;
}

export interface ExploreContext {
  readonly completer: Completer;
  readonly logger: Logger;
  readonly language: string;
  readonly userInstructions: string;
  readonly reportId: number;
  /** "Write the story from"; "all" when absent. */
  readonly storyFrom?: StoryFrom;
}

export interface ScoreBatchItem {
  readonly id: string;
  readonly code: string;
  readonly kind: ReceiptKind;
  readonly phrase: string;
}

/** Strips `$schema` and `additionalProperties` for Vertex AI `responseSchema`. */
function stripUnsupportedSchemaFields(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripUnsupportedSchemaFields);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === "$schema" || key === "additionalProperties") continue;
    out[key] = stripUnsupportedSchemaFields(value);
  }
  return out;
}

export function toResponseSchema(schema: z.ZodType): Record<string, unknown> {
  return stripUnsupportedSchemaFields(z.toJSONSchema(schema)) as Record<string, unknown>;
}

export const PROPOSE_JSON_SCHEMA = toResponseSchema(ProposeAnswerSchema);
export const PLAN_JSON_SCHEMA = toResponseSchema(PlanAnswerSchema);
export const THEME_PROSE_JSON_SCHEMA = toResponseSchema(ThemeProseSchema);
export const KIND_PROSE_JSON_SCHEMA = toResponseSchema(KindProseSchema);
export const CHAPTER_PROSE_JSON_SCHEMA = toResponseSchema(ChapterProseSchema);

function usageOf(completion: Completion): UsageDelta {
  const total =
    completion.usage.total_tokens ??
    (completion.usage.prompt_tokens ?? 0) + (completion.usage.completion_tokens ?? 0);
  return {
    calls: 1,
    tokens: Number.isFinite(total) ? Math.max(0, Math.trunc(total)) : 0,
  };
}

function truncateAtWordBoundary(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  let cut = text.slice(0, maxLength);
  const lastOpen = cut.lastIndexOf("[[");
  const lastClose = cut.lastIndexOf("]]");
  if (lastOpen !== -1 && lastOpen > lastClose) {
    cut = cut.slice(0, lastOpen);
  }
  const nextChar = text[cut.length];
  if (nextChar && !/\s/.test(nextChar)) {
    const wsMatch = cut.match(/[\s\S]*\s/);
    if (wsMatch) cut = wsMatch[0];
  }
  return cut.trimEnd();
}

function cleanScopedProse(
  text: string,
  allowedRefs: ReadonlySet<string>,
  maxLength: number,
): string {
  let out = withoutHeadcounts(text).replace(/[ \t]*[\u2014\u2013][ \t]*/g, ", ");
  out = out.replace(/\bdembrane\b/gi, "dembrane");
  out = out.replace(REF_PATTERN, (full, ref: string, label: string) =>
    allowedRefs.has(ref) ? full : label,
  );
  out = out.trim();
  if (out.length > maxLength) {
    out = truncateAtWordBoundary(out, maxLength);
  }
  return out;
}

function popcornLookup(source: SourceSnapshot): Map<string, SourcePopcorn> {
  const map = new Map<string, SourcePopcorn>();
  for (const p of source.popcorns) {
    map.set(sourcePopcornNodeId(source, p), p);
  }
  return map;
}

function conversationLookup(source: SourceSnapshot): Map<string, SourceConversation> {
  const map = new Map<string, SourceConversation>();
  for (const c of source.conversations) {
    map.set(sourceConversationNodeId(source, c), c);
  }
  return map;
}

function isDemographicDimension(dim: Dimension | undefined): boolean {
  return dim?.kind === "group" && dim.by === "demographic";
}

function isHostOnlyView(view: ViewSpec): boolean {
  if (view.origin === "host") return true;
  if (view.type === "grid") {
    return isDemographicDimension(view.x) || isDemographicDimension(view.y);
  }
  return false;
}

function measureIdsOfView(view: ViewSpec): string[] {
  const ids: string[] = [];
  if (view.type === "triangle") {
    ids.push(view.measureId);
  } else if (view.type === "grid") {
    for (const dim of [view.x, view.y]) {
      if (!dim) continue;
      if (dim.kind === "score") ids.push(dim.measureId);
      else if (dim.kind === "group" && dim.measureId) ids.push(dim.measureId);
    }
  }
  return ids;
}

function describeMeasure(measure: Measure): string {
  switch (measure.type) {
    case "scale":
      return `scale (${measure.id}): left="${measure.left}", right="${measure.right}", horizon="${measure.horizon}"`;
    case "triangle":
      return `triangle (${measure.id}): a="${measure.poles[0]}", b="${measure.poles[1]}", c="${measure.poles[2]}", horizon="${measure.horizon}"`;
    case "categories":
      return `categories (${measure.id}, "${measure.title}"): ${measure.buckets.map((b) => `${b.id}="${b.label}"`).join(", ")}`;
  }
}

export async function callModel<T>(
  ctx: ExploreContext,
  opts: {
    readonly step: string;
    readonly group: ModelGroup;
    readonly system: string;
    readonly user: string;
    readonly schema: z.ZodType<T>;
    readonly jsonSchema: Record<string, unknown>;
    readonly temperature: number;
    readonly timeoutMs: number;
    readonly thinkingBudget?: number;
    readonly maxTokens?: number;
  },
): Promise<ExploreResult<T>> {
  let completion: Completion;
  try {
    completion = await ctx.completer.complete({
      group: opts.group,
      system: opts.system,
      user: opts.user,
      temperature: opts.temperature,
      jsonSchema: opts.jsonSchema,
      timeoutMs: opts.timeoutMs,
      ...(opts.maxTokens !== undefined && { maxTokens: opts.maxTokens }),
      ...(opts.thinkingBudget !== undefined && { thinkingBudget: opts.thinkingBudget }),
    });
  } catch (err) {
    // A refused request (400) fails the same way for every report, so it is an error, not noise.
    const log = isRetryable(err) ? ctx.logger.warn : ctx.logger.error;
    log.call(
      ctx.logger,
      { error: modelErrorShape(err), reportId: ctx.reportId, step: opts.step },
      "report v2 explore call failed",
    );
    return { answer: null, usage: { calls: 0, tokens: 0 } };
  }

  const usage = usageOf(completion);
  let raw: unknown;
  try {
    raw = jsonFromText(completion.text);
  } catch (err) {
    ctx.logger.warn(
      { error: modelErrorShape(err), reportId: ctx.reportId, step: opts.step },
      "report v2 explore answer was not valid json",
    );
    return { answer: null, usage };
  }

  const parsed = opts.schema.safeParse(raw);
  if (!parsed.success) {
    ctx.logger.warn(
      {
        reportId: ctx.reportId,
        step: opts.step,
        issues: parsed.error.issues.slice(0, 5).map((issue) => issue.code),
      },
      "report v2 explore answer did not match schema",
    );
    return { answer: null, usage };
  }

  return { answer: parsed.data, usage };
}

/**
 * Builds the `propose` user prompt (spec 4.2, 4.3).
 *
 * Reads ONLY: project name and context, Popcorn codes/kinds/phrases grouped by theme,
 * conversation titles, aggregate tag counts, day span, offered matrix dimension refs.
 * Never receives quotes, transcript lines, conversation summaries, per-conversation tags,
 * or any demographic key/label/value.
 */
export function buildProposeUserPrompt(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  language: string,
  userInstructions: string,
): string {
  const byPopcornId = popcornLookup(source);
  const byConvId = conversationLookup(source);
  const specPopcornById = new Map(spec.popcorns.map((p) => [p.id, p]));

  const sections: string[] = [
    dataBlock("REPORT_LANGUAGE", language),
    dataBlock("PROJECT_NAME", source.projectName),
  ];

  if (source.projectContext?.trim()) {
    sections.push(dataBlock("PROJECT_CONTEXT", source.projectContext.trim()));
  }
  if (userInstructions.trim()) {
    sections.push(dataBlock("HOST_INSTRUCTIONS", userInstructions.trim()));
  }

  // Popcorns grouped by theme: code, kind, phrase only.
  const themeBlocks = spec.themes.map((theme) => {
    const lines = [`Theme ${theme.id} (${theme.popcornIds.length} Popcorns):`];
    for (const pid of theme.popcornIds) {
      const sp = specPopcornById.get(pid);
      const src = byPopcornId.get(pid);
      if (!sp || !src) continue;
      lines.push(`- ${sp.code} [${src.kind}${src.verified ? "" : ", unchecked"}]: ${src.phrase}`);
    }
    return lines.join("\n");
  });
  const unthemed = spec.popcorns.filter((p) => p.themeId === null);
  if (unthemed.length > 0) {
    const lines = [`None of the above (${unthemed.length} Popcorns):`];
    for (const sp of unthemed) {
      const src = byPopcornId.get(sp.id);
      if (src)
        lines.push(`- ${sp.code} [${src.kind}${src.verified ? "" : ", unchecked"}]: ${src.phrase}`);
    }
    themeBlocks.push(lines.join("\n"));
  }
  sections.push(dataBlock("THEMES_AND_POPCORNS", themeBlocks.join("\n\n")));

  // Conversation titles only (never summaries, never demographics, never per-conversation tags).
  const titleLines: string[] = [];
  const tagCounts = new Map<string, number>();
  const utcDays = new Set<string>();
  let minDay: string | null = null;
  let maxDay: string | null = null;

  for (const sc of spec.conversations) {
    const src = byConvId.get(sc.id);
    if (!src) continue;
    titleLines.push(`- ${src.title}`);
    for (const tag of src.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
    const day = src.recordedAt.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      utcDays.add(day);
      if (!minDay || day < minDay) minDay = day;
      if (!maxDay || day > maxDay) maxDay = day;
    }
  }
  sections.push(dataBlock("CONVERSATION_TITLES", titleLines.join("\n")));

  // Aggregate tag counts only (never which conversation has which tag).
  const sortedTags = [...tagCounts.entries()].sort((a, b) =>
    b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0]),
  );
  if (sortedTags.length > 0) {
    sections.push(
      dataBlock(
        "TAG_COUNTS",
        sortedTags.map(([tag, count]) => `- ${tag}: ${count} conversations`).join("\n"),
      ),
    );
  }

  sections.push(
    dataBlock(
      "DAY_SPAN",
      minDay && maxDay
        ? `From ${minDay} to ${maxDay} (${utcDays.size} distinct UTC days)`
        : "Single day or unknown dates",
    ),
  );

  // Offered matrix dimension refs: NEVER demographic dimensions.
  const matrixDimensions = ["theme", "kind"];
  if (sortedTags.length > 0) matrixDimensions.push("tag");
  matrixDimensions.push("category:c1", "category:c2");
  sections.push(dataBlock("MATRIX_DIMENSIONS", matrixDimensions.join(", ")));

  return sections.join("\n\n");
}

function buildScoreSchema(candidates: readonly MeasuredCandidate[]) {
  const itemShape: Record<string, z.ZodTypeAny> = {
    code: z.string().min(1).max(16),
  };
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i] as MeasuredCandidate;
    const slot = `v${i}`;
    if (c.type === "scale") {
      itemShape[slot] = z.enum(["-2", "-1", "0", "1", "2", "off"]);
    } else if (c.type === "triangle") {
      itemShape[slot] = z.enum(["a", "b", "c", "ab", "ac", "bc", "abc", "off"]);
    } else {
      const ids = c.buckets.map((_, idx) => `b${idx + 1}`);
      itemShape[slot] = z.enum(["other", ...ids]);
    }
  }
  return z.object({
    items: z.array(z.object(itemShape)),
  });
}

/**
 * Builds the `score` user prompt (spec 4.2, 4.4).
 *
 * Reads ONLY: up to 4 candidate definitions and up to 25 Popcorns' code, kind, phrase.
 * Never receives project context, host instructions, conversation titles/summaries, quotes,
 * tags, or demographics.
 */
export function buildScoreUserPrompt(
  candidates: readonly MeasuredCandidate[],
  items: readonly ScoreBatchItem[],
  prefilteredOff?: ReadonlyMap<string, ReadonlySet<string>>,
): string {
  const candidateLines = candidates.map((c, idx) => {
    const slot = `v${idx}`;
    if (c.type === "scale") {
      return `${slot} [scale] "${c.title}": left="${c.left}", right="${c.right}". Horizon: ${c.horizon}`;
    }
    if (c.type === "triangle") {
      return `${slot} [triangle] "${c.title}": a="${c.poles[0]}", b="${c.poles[1]}", c="${c.poles[2]}". Horizon: ${c.horizon}`;
    }
    const bucketText = c.buckets
      .map((b, bIdx) => `b${bIdx + 1}="${b.label}" (${b.description})`)
      .join("; ");
    return `${slot} [categories] "${c.title}": ${bucketText}`;
  });

  const popcornLines = items.map((item) => {
    const skipped: string[] = [];
    if (prefilteredOff) {
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i] as MeasuredCandidate;
        if (prefilteredOff.get(c.key)?.has(item.id)) {
          skipped.push(`v${i}`);
        }
      }
    }
    const skipNote = skipped.length > 0 ? ` [skip: ${skipped.join(", ")}]` : "";
    return `- ${item.code} [${item.kind}]: ${item.phrase}${skipNote}`;
  });

  return [
    dataBlock("CANDIDATES", candidateLines.join("\n")),
    dataBlock("POPCORNS", popcornLines.join("\n")),
  ].join("\n\n");
}

/**
 * Builds the `plan` user prompt (spec 4.2, 4.6).
 *
 * Host-only views NEVER reach `plan`. Never receives quotes, transcripts, or demographics.
 */
export function buildPlanUserPrompt(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  seeds: PlanSeeds,
  language: string,
  userInstructions: string,
): string {
  const byPopcornId = popcornLookup(source);
  const specPopcornById = new Map(spec.popcorns.map((p) => [p.id, p]));
  const measureById = new Map(spec.measures.map((m) => [m.id, m]));

  const sections: string[] = [dataBlock("REPORT_LANGUAGE", language)];
  if (userInstructions.trim()) {
    sections.push(dataBlock("HOST_INSTRUCTIONS", userInstructions.trim()));
  }

  // Filter out host-only views (decision 1A: host-only views never reach plan).
  const hostOnlyViewIds = new Set(spec.views.filter(isHostOnlyView).map((v) => v.id));
  const publicViews = spec.views.filter((v) => !hostOnlyViewIds.has(v.id));
  const viewLines = publicViews.map((v) => {
    const parts = [
      `${v.id} [${v.type}, origin=${v.origin}, modes=${v.entityModes.join("/")}] "${v.title ?? v.id}"`,
    ];
    if ("signal" in v && v.signal) {
      parts.push(`signal=${v.signal.metric}:${v.signal.value}`);
    }
    for (const mid of measureIdsOfView(v)) {
      const m = measureById.get(mid);
      if (m) parts.push(describeMeasure(m));
    }
    return `- ${parts.join(" | ")}`;
  });
  sections.push(dataBlock("VIEWS", viewLines.join("\n")));

  const themeLines = spec.themes.map(
    (t) => `- ${t.id}: ${t.popcornIds.length} Popcorns${t.title ? ` ("${t.title}")` : ""}`,
  );
  sections.push(dataBlock("THEMES", themeLines.join("\n")));

  if (seeds.bridges.length > 0) {
    const bridgeLines = seeds.bridges
      .map((b) => {
        const spA = specPopcornById.get(b.a);
        const spB = specPopcornById.get(b.b);
        const srcA = byPopcornId.get(b.a);
        const srcB = byPopcornId.get(b.b);
        if (!spA || !spB || !srcA || !srcB) return null;
        return `- ${b.key}: ${spA.code} (${spA.themeId}, "${srcA.phrase}") <-> ${spB.code} (${spB.themeId}, "${srcB.phrase}")`;
      })
      .filter((line): line is string => line !== null);
    if (bridgeLines.length > 0) {
      sections.push(dataBlock("BRIDGES", bridgeLines.join("\n")));
    }
  }

  if (seeds.spotlights.length > 0) {
    const spotlightLines = seeds.spotlights
      .map((s) => {
        const sp = specPopcornById.get(s.id);
        const src = byPopcornId.get(s.id);
        if (!sp || !src) return null;
        return `- ${sp.code} [${src.kind}]: ${src.phrase} (why: ${s.why})`;
      })
      .filter((line): line is string => line !== null);
    if (spotlightLines.length > 0) {
      sections.push(dataBlock("SPOTLIGHTS", spotlightLines.join("\n")));
    }
  }

  const existingLines = spec.chapters
    .filter((ch) => !hostOnlyViewIds.has(ch.viewId))
    .map((ch) => `- ${ch.id} [${ch.template}] view=${ch.viewId}`);
  sections.push(dataBlock("EXISTING_CHAPTERS", existingLines.join("\n")));

  return sections.join("\n\n");
}

function buildScopeBlocks(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  scope: Scope,
  storyFrom: StoryFrom,
): {
  readonly popcornBlock: string;
  readonly conversationBlock: string;
  readonly abridgedBlock: string;
} {
  const byPopcornId = popcornLookup(source);
  const byConvId = conversationLookup(source);
  const specPopcornById = new Map(spec.popcorns.map((p) => [p.id, p]));
  const specConvById = new Map(spec.conversations.map((c) => [c.id, c]));
  // Decision B: on a report of 2+ projects each conversation line names its project.
  const projectName = new Map((spec.projects ?? []).map((pr) => [pr.id, pr.name || pr.code]));
  const where = (sc: { projectId?: string | undefined }, when: string) => {
    const name = sc.projectId ? projectName.get(sc.projectId) : undefined;
    return name ? `${when}, ${name}` : when;
  };

  const popcornLines: string[] = [];
  for (const pid of scope.popcornIds) {
    const sp = specPopcornById.get(pid);
    const src = byPopcornId.get(pid);
    if (!sp || !src || (storyFrom === "verified" && !src.verified)) continue;
    popcornLines.push(
      `- ${sp.code} [${src.kind}${src.verified ? "" : ", unchecked"}]: ${src.phrase}`,
    );
  }

  const convLines: string[] = [];
  const included = new Set(scope.conversationIds);
  const shortened = new Set(
    storyFrom === "verified"
      ? []
      : (scope.abridgedIds ?? []).filter((cid) => included.has(cid) && byConvId.get(cid)?.abridged),
  );
  // Split a fixed text allowance across contributing conversations. Never
  // double-send the summary with an abridgement. Retain the closing words,
  // where decisions and reversals often appear.
  const perConversation = Math.floor(
    24_000 / Math.max(1, scope.withSummaries ? included.size : shortened.size),
  );
  const excerpt = (text: string) => {
    if (text.length <= perConversation) return text;
    const half = Math.floor((perConversation - 3) / 2);
    const head = text.slice(0, half).replace(/\S+$/u, "");
    const tail = text.slice(-half).replace(/^\S+/u, "");
    return `${head.trimEnd()} … ${tail.trimStart()}`;
  };
  for (const cid of included) {
    const sc = specConvById.get(cid);
    const src = byConvId.get(cid);
    if (!sc || !src || (storyFrom === "verified" && src.provenance !== "verified")) continue;
    const when = where(sc, src.recordedAt.slice(0, 10));
    if (scope.withSummaries && src.summary && !shortened.has(cid)) {
      convLines.push(`- ${sc.code} (${when}): ${src.title} | Summary: ${excerpt(src.summary)}`);
    } else {
      convLines.push(`- ${sc.code} (${when}): ${src.title}`);
    }
  }

  // Oldest first, so the writer reads the conversations in the order they happened.
  const abridgedLines = [...shortened]
    .map((cid) => ({ sc: specConvById.get(cid), src: byConvId.get(cid) }))
    .filter((x) => x.sc && x.src?.abridged)
    .sort((a, b) => (a.src?.recordedAt ?? "").localeCompare(b.src?.recordedAt ?? ""))
    .map((x) =>
      x.sc && x.src
        ? `- ${x.sc.code} (${where(x.sc, x.src.recordedAt.slice(0, 10))}): ${excerpt(x.src.abridged ?? "")}`
        : "",
    );

  return {
    popcornBlock: popcornLines.join("\n"),
    conversationBlock: convLines.join("\n"),
    abridgedBlock: abridgedLines.join("\n"),
  };
}

/**
 * Builds the `writeTheme` user prompt strictly from `scope` (spec 4.2, 4.6).
 * Never receives anything outside `scope`, never receives quotes, tags, or demographics.
 */
export function buildWriteThemeUserPrompt(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  themeId: string,
  scope: Scope,
  language: string,
  userInstructions: string,
  storyFrom: StoryFrom = "all",
): string {
  const { popcornBlock, conversationBlock, abridgedBlock } = buildScopeBlocks(
    spec,
    source,
    scope,
    storyFrom,
  );
  const sections: string[] = [
    dataBlock("REPORT_LANGUAGE", language),
    dataBlock("THEME_ID", themeId),
  ];
  if (userInstructions.trim()) {
    sections.push(dataBlock("HOST_INSTRUCTIONS", userInstructions.trim()));
  }
  if (storyFrom !== "all") sections.push(dataBlock("STORY_FROM", storyFrom));
  sections.push(dataBlock("POPCORNS", popcornBlock));
  if (conversationBlock) {
    sections.push(dataBlock("CONVERSATIONS", conversationBlock));
  }
  if (abridgedBlock) {
    sections.push(dataBlock("ABRIDGED_TRANSCRIPTS", abridgedBlock));
  }
  return sections.join("\n\n");
}

/**
 * Builds the `writeKind` user prompt strictly from `scope`: that kind's Popcorns and nothing else.
 * Never receives conversation text, quotes, tags, or demographics.
 */
export function buildWriteKindUserPrompt(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  kind: ReceiptKind,
  scope: Scope,
  language: string,
  userInstructions: string,
  storyFrom: StoryFrom = "all",
): string {
  const { popcornBlock } = buildScopeBlocks(
    spec,
    source,
    { ...scope, conversationIds: [], abridgedIds: [] },
    storyFrom,
  );
  const sections: string[] = [
    dataBlock("REPORT_LANGUAGE", language),
    dataBlock("KIND", kind),
    dataBlock("KIND_TEST", POPCORN_RUBRIC[kind]),
  ];
  if (userInstructions.trim()) {
    sections.push(dataBlock("HOST_INSTRUCTIONS", userInstructions.trim()));
  }
  if (storyFrom !== "all") sections.push(dataBlock("STORY_FROM", storyFrom));
  sections.push(dataBlock("POPCORNS", popcornBlock));
  return sections.join("\n\n");
}

/**
 * Builds the `writeChapter` user prompt strictly from `scope` (spec 4.2, 4.6).
 * Never receives anything outside `scope`, never receives quotes, tags, or demographics.
 */
export function buildWriteChapterUserPrompt(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  chapter: Chapter,
  scope: Scope,
  themeTitles: ReadonlyMap<string, string>,
  language: string,
  userInstructions: string,
  storyFrom: StoryFrom = "all",
): string {
  const { popcornBlock, conversationBlock, abridgedBlock } = buildScopeBlocks(
    spec,
    source,
    scope,
    storyFrom,
  );
  const view = spec.views.find((v) => v.id === chapter.viewId);
  const measureById = new Map(spec.measures.map((m) => [m.id, m]));
  const specPopcornById = new Map(spec.popcorns.map((p) => [p.id, p]));

  const sections: string[] = [dataBlock("REPORT_LANGUAGE", language)];
  if (userInstructions.trim()) {
    sections.push(dataBlock("HOST_INSTRUCTIONS", userInstructions.trim()));
  }
  if (storyFrom !== "all") sections.push(dataBlock("STORY_FROM", storyFrom));

  const visible = new Set(scope.popcornIds);
  const chapterMeta = [
    `id: ${chapter.id}`,
    `template: ${chapter.template}`,
    `viewId: ${chapter.viewId}`,
    `entityMode: ${chapter.stage.entityMode}`,
    `facts: ${JSON.stringify(chapter.facts)}`,
  ];
  const saved = chapter.stage.savedView;
  if (saved) {
    chapterMeta.push(
      `layout: ${saved.playback ? "slides" : saved.layout}`,
      `supplied points: ${scope.popcornIds.length} of ${saved.ids.length}`,
    );
  }
  if (chapter.stage.highlightThemeId) {
    chapterMeta.push(`highlightThemeId: ${chapter.stage.highlightThemeId}`);
  }
  if (chapter.stage.spotlightIds.length > 0) {
    const codes = chapter.stage.spotlightIds
      .filter((id) => visible.has(id))
      .map((id) => specPopcornById.get(id)?.code)
      .filter((c): c is string => Boolean(c));
    if (codes.length > 0) chapterMeta.push(`spotlightCodes: ${codes.join(", ")}`);
  }
  if (chapter.stage.highlightEdges.length > 0) {
    const edges = chapter.stage.highlightEdges
      .filter(({ a, b }) => visible.has(a) && visible.has(b))
      .map((e) => {
        const ca = specPopcornById.get(e.a)?.code;
        const cb = specPopcornById.get(e.b)?.code;
        if (!ca || !cb) return null;
        return e.label ? `${ca}<->${cb} ("${e.label}")` : `${ca}<->${cb}`;
      })
      .filter((s): s is string => Boolean(s));
    if (edges.length > 0) chapterMeta.push(`highlightEdges: ${edges.join(", ")}`);
  }
  sections.push(dataBlock("CHAPTER", chapterMeta.join("\n")));

  if (view && !isHostOnlyView(view)) {
    const viewLines = [`id: ${view.id}`, `type: ${view.type}`, `title: ${view.title ?? view.id}`];
    for (const mid of measureIdsOfView(view)) {
      const m = measureById.get(mid);
      if (m) viewLines.push(describeMeasure(m));
    }
    sections.push(dataBlock("VIEW", viewLines.join("\n")));
  }

  if (!saved) {
    const themeLines = spec.themes.map((t) => {
      const title = themeTitles.get(t.id) ?? t.title ?? t.id;
      return `- ${t.id}: ${title} (${t.popcornIds.length} Popcorns)`;
    });
    sections.push(dataBlock("THEMES", themeLines.join("\n")));
  }

  if (popcornBlock) {
    sections.push(dataBlock("POPCORNS", popcornBlock));
  }
  if (conversationBlock) {
    sections.push(dataBlock("CONVERSATIONS", conversationBlock));
  }
  if (abridgedBlock) {
    sections.push(dataBlock("ABRIDGED_TRANSCRIPTS", abridgedBlock));
  }

  return sections.join("\n\n");
}

function allowedRefsForScope(spec: ReportV2Spec, scope: Scope): Set<string> {
  const refs = new Set<string>();
  const specPopcornById = new Map(spec.popcorns.map((p) => [p.id, p]));
  const specConvById = new Map(spec.conversations.map((c) => [c.id, c]));
  for (const pid of scope.popcornIds) {
    const sp = specPopcornById.get(pid);
    if (sp) refs.add(sp.code);
  }
  for (const cid of scope.conversationIds) {
    const sc = specConvById.get(cid);
    if (sc) refs.add(sc.code);
  }
  for (const t of spec.themes) refs.add(t.id);
  return refs;
}

/** Step 6 (`propose`): proposes tensions, triangle, categorisations, matrices and spotlights. */
export async function proposeViews(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  ctx: ExploreContext,
): Promise<ExploreResult<ProposeAnswer>> {
  const user = buildProposeUserPrompt(spec, source, ctx.language, ctx.userInstructions);
  return callModel(ctx, {
    step: "propose",
    group: "multi_modal_pro",
    system: proposePrompt,
    user,
    schema: ProposeAnswerSchema,
    jsonSchema: PROPOSE_JSON_SCHEMA,
    temperature: 0.25,
    timeoutMs: PROPOSE_TIMEOUT_MS,
    thinkingBudget: 1024,
    maxTokens: 6144,
  });
}

/** Step 7 (`score:<pass>:<batch>`): scores up to 25 Popcorns on 1 to 4 measured candidates. */
export async function scoreBatch(
  candidates: readonly MeasuredCandidate[],
  items: readonly ScoreBatchItem[],
  ctx: ExploreContext,
  prefilteredOff?: ReadonlyMap<string, ReadonlySet<string>>,
): Promise<ExploreResult<ScoreAnswer>> {
  if (candidates.length === 0 || items.length === 0) {
    return {
      answer: { keys: candidates.map((c) => c.key), items: [] },
      usage: { calls: 0, tokens: 0 },
    };
  }

  const keys = candidates.map((c) => c.key);
  const allOffEntries: ScoreAnswer["items"] = [];
  const toScore: ScoreBatchItem[] = [];

  for (const item of items) {
    const allSkipped =
      prefilteredOff !== undefined &&
      candidates.every((c) => prefilteredOff.get(c.key)?.has(item.id) === true);
    if (allSkipped) {
      const entry: { code: string; v0?: string; v1?: string; v2?: string; v3?: string } = {
        code: item.code,
      };
      for (let i = 0; i < candidates.length; i++) {
        entry[`v${i}` as "v0" | "v1" | "v2" | "v3"] =
          candidates[i]?.type === "categories" ? "other" : "off";
      }
      allOffEntries.push(entry);
    } else {
      toScore.push(item);
    }
  }

  if (toScore.length === 0) {
    return {
      answer: { keys, items: allOffEntries },
      usage: { calls: 0, tokens: 0 },
    };
  }

  const schema = buildScoreSchema(candidates);
  const user = buildScoreUserPrompt(candidates, toScore, prefilteredOff);
  const res = await callModel(ctx, {
    step: "score",
    group: "text_fast",
    system: scorePrompt,
    user,
    schema,
    jsonSchema: toResponseSchema(schema),
    temperature: 0.1,
    timeoutMs: SCORE_TIMEOUT_MS,
    maxTokens: 4096,
    thinkingBudget: 0,
  });

  if (!res.answer) {
    return { answer: null, usage: res.usage };
  }

  const itemByCode = new Map(items.map((item) => [item.code, item]));
  const scoredEntries: ScoreAnswer["items"] = [];
  for (const rawItem of res.answer.items) {
    const code = String(rawItem.code);
    const matched = itemByCode.get(code);
    if (!matched) continue;
    const entry: { code: string; v0?: string; v1?: string; v2?: string; v3?: string } = { code };
    for (let i = 0; i < candidates.length; i++) {
      const slot = `v${i}` as "v0" | "v1" | "v2" | "v3";
      const candidate = candidates[i] as MeasuredCandidate;
      if (prefilteredOff?.get(candidate.key)?.has(matched.id)) {
        entry[slot] = candidate.type === "categories" ? "other" : "off";
      } else if (typeof rawItem[slot] === "string") {
        entry[slot] = rawItem[slot];
      }
    }
    scoredEntries.push(entry);
  }

  return {
    answer: { keys, items: [...allOffEntries, ...scoredEntries] },
    usage: res.usage,
  };
}

/** Step 9 (`plan`): selects and stages up to 8 additional chapters between `range` and `finale`. */
export async function planStory(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  seeds: PlanSeeds,
  ctx: ExploreContext,
): Promise<ExploreResult<PlanAnswer>> {
  const user = buildPlanUserPrompt(spec, source, seeds, ctx.language, ctx.userInstructions);
  return callModel(ctx, {
    step: "plan",
    group: "multi_modal_pro",
    system: planPrompt,
    user,
    schema: PlanAnswerSchema,
    jsonSchema: PLAN_JSON_SCHEMA,
    temperature: 0.25,
    timeoutMs: PLAN_TIMEOUT_MS,
    thinkingBudget: 1024,
    maxTokens: 4096,
  });
}

/** Step 10 (`write:theme:<id>`): writes sanitised title, lead and synthesis for one theme. */
export async function writeTheme(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  themeId: string,
  scope: Scope,
  ctx: ExploreContext,
): Promise<ExploreResult<ThemeProseAnswer>> {
  const user = buildWriteThemeUserPrompt(
    spec,
    source,
    themeId,
    scope,
    ctx.language,
    ctx.userInstructions,
    ctx.storyFrom,
  );
  const res = await callModel(ctx, {
    step: `write:theme:${themeId}`,
    group: "multi_modal_pro",
    system: [writeThemePrompt, evidencePrompt, sourcesPrompt].join("\n"),
    user,
    schema: ThemeProseSchema,
    jsonSchema: THEME_PROSE_JSON_SCHEMA,
    temperature: 0.35,
    timeoutMs: WRITE_TIMEOUT_MS,
    thinkingBudget: 512,
    maxTokens: 2048,
  });

  if (!res.answer) return { answer: null, usage: res.usage };
  const allowedRefs = allowedRefsForScope(spec, scope);
  const title = cleanScopedProse(res.answer.title, allowedRefs, 80);
  const lead = cleanScopedProse(res.answer.lead, allowedRefs, 300);
  const synthesis = cleanScopedProse(res.answer.synthesis, allowedRefs, 2400);
  if (!title) return { answer: null, usage: res.usage };
  const position =
    ctx.storyFrom === "unchecked"
      ? undefined
      : themePosition(
          spec,
          themeId,
          scope,
          popcornLookup(source),
          res.answer.position,
          source.capped,
        );
  return { answer: { title, lead, synthesis, ...(position && { position }) }, usage: res.usage };
}

/**
 * Step 10 (`write:kind:<kind>`): writes a sanitised lead and synthesis of one Popcorn kind across
 * the whole report. Only the scope's Popcorn codes survive as refs.
 */
export async function writeKind(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  kind: ReceiptKind,
  scope: Scope,
  ctx: ExploreContext,
): Promise<ExploreResult<KindProseAnswer>> {
  const user = buildWriteKindUserPrompt(
    spec,
    source,
    kind,
    scope,
    ctx.language,
    ctx.userInstructions,
    ctx.storyFrom,
  );
  const res = await callModel(ctx, {
    step: `write:kind:${kind}`,
    group: "multi_modal_pro",
    system: [writeKindPrompt, evidencePrompt].join("\n"),
    user,
    schema: KindProseSchema,
    jsonSchema: KIND_PROSE_JSON_SCHEMA,
    temperature: 0.35,
    timeoutMs: WRITE_TIMEOUT_MS,
    thinkingBudget: 512,
    maxTokens: 2048,
  });

  if (!res.answer) return { answer: null, usage: res.usage };
  const codeById = new Map(spec.popcorns.map((p) => [p.id, p.code]));
  const allowedRefs = new Set<string>();
  for (const pid of scope.popcornIds) {
    const code = codeById.get(pid);
    if (code) allowedRefs.add(code);
  }
  const lead = cleanScopedProse(res.answer.lead, allowedRefs, 300);
  const synthesis = cleanScopedProse(res.answer.synthesis, allowedRefs, 2400);
  if (!lead && !synthesis) return { answer: null, usage: res.usage };
  return { answer: { lead, synthesis }, usage: res.usage };
}

/** Step 10 (`write:chapter:<id>`): writes sanitised title and narrative body for one chapter. */
export async function writeChapter(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  chapter: Chapter,
  scope: Scope,
  themeTitles: ReadonlyMap<string, string>,
  ctx: ExploreContext,
): Promise<ExploreResult<ChapterProseAnswer>> {
  const user = buildWriteChapterUserPrompt(
    spec,
    source,
    chapter,
    scope,
    themeTitles,
    ctx.language,
    ctx.userInstructions,
    ctx.storyFrom,
  );
  const res = await callModel(ctx, {
    step: `write:chapter:${chapter.id}`,
    group: "multi_modal_pro",
    system: [writeChapterPrompt, evidencePrompt, sourcesPrompt].join("\n"),
    user,
    schema: ChapterProseSchema,
    jsonSchema: CHAPTER_PROSE_JSON_SCHEMA,
    temperature: 0.35,
    timeoutMs: WRITE_TIMEOUT_MS,
    thinkingBudget: 512,
    maxTokens: 2048,
  });

  if (!res.answer) return { answer: null, usage: res.usage };
  const allowedRefs = allowedRefsForScope(spec, scope);
  const title = cleanScopedProse(res.answer.title, allowedRefs, 120);
  const body = cleanScopedProse(res.answer.body, allowedRefs, 1200);
  if (!title || !body) return { answer: null, usage: res.usage };
  return { answer: { title, body }, usage: res.usage };
}
