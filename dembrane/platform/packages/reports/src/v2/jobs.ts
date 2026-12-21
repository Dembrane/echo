import type { Db } from "@dembrane/db";
import type { Completer } from "@dembrane/llm";
import type { Logger } from "@dembrane/observability";
import { defineJob, type Parsed, step } from "@dembrane/queue";
import type { PhraseVectors } from "@dembrane/verify";
import { z } from "zod";
import type { budgetLeft, markError } from "../jobs";
import type { ReportsStorage } from "../storage";
import {
  ABRIDGE_CONCURRENCY,
  abridgeCandidates,
  abridgedHomes,
  reportAbridgement,
} from "./abridge";
import { buildSkeleton, embeddingTexts } from "./build";
import { CLUSTER_MIN_POPCORNS, clusterPopcorns } from "./cluster";
import { chapterScope, composeStory, kindScope, planChapters, themeScope } from "./compose";
import {
  type Chapter,
  type Dimension,
  type Measure,
  POPCORN_MAX,
  REPORT_V2_KIND,
  type ReceiptKind,
  type ReportV2ProgressEvent,
  type ReportV2Spec,
  STORY_FROM,
  type ViewSpec,
} from "./contract";
import {
  type ExploreContext,
  planStory,
  proposeViews,
  type ScoreBatchItem,
  scoreBatch,
  type UsageDelta,
  writeChapter,
  writeKind,
  writeTheme,
} from "./explore";
import { hydrateReportV2 } from "./hydrate";
import { otherProjectIds, sourceConversationNodeId, sourcePopcornNodeId } from "./keys";
import { lexicalVectors } from "./lexical";
import { placeNewNodes } from "./place";
import { composeViews, selectSavedSource, ViewPlan } from "./saved-views";
import { aggregateLabels, anchorTexts, checkSignals, prefilterOff } from "./signal";
import { readLiveSnapshot, readSourceSnapshot } from "./source";
import { reportV2Storage } from "./storage";
import { parseStored } from "./stored";
import type {
  Candidate,
  EmbeddingAssist,
  Embeddings,
  LiveSnapshot,
  MeasuredCandidate,
  PlanAnswer,
  PlanSeeds,
  ProposeAnswer,
  Prose,
  Scope,
  ScoreAnswer,
  SourcePopcorn,
  SourceSnapshot,
} from "./types";
import { validateSpec } from "./validate";
import { applyViews, deterministicCandidates, validateProposal } from "./views";

// ponytail: waves of 4 durable steps; sequential if replay misbehaves
export const AI_CONCURRENCY = 4;

const SCORE_PASS_SIZE = 4;
const SCORE_BATCH_SIZE = 25;

export const generateReportV2 = defineJob(
  "reports.generate-v2",
  z.object({
    projectId: z.string(),
    reportId: z.number().int(),
    language: z.string().default("en"),
    userInstructions: z.string().default(""),
    storyFrom: z.enum(STORY_FROM).default("all"),
    savedViews: ViewPlan.optional(),
    /** The other projects the map covers, in the workspace of `projectId` (decision B). */
    otherProjectIds: z.array(z.string()).optional(),
  }),
  {
    retryLimit: 3,
    // Worst case at POPCORN_MAX = 3,000, every step running to its timeout, AI_CONCURRENCY = 4:
    // embedding 3 tries of 5 minutes (15); designing themes 33.5 (CLUSTER_BUDGET_MS plus one
    // round on 600, then the final sort); propose 4; scoring at most 6 measured views in 2 passes
    // of 120 batches of 25, 240 steps in 60 waves of 1.5 minutes (90); plan 2.5; abridging
    // ABRIDGE_MAX / ABRIDGE_CONCURRENCY = 8 waves of 2 minutes (16); writers in waves of 2
    // minutes: THEME_MAX 7 in 2, 9 kinds in 3, CHAPTER_MAX 24 in 6 (22). 183 minutes.
    expireInSeconds: 185 * 60,
    payer: (p) => ({ ref: "report", id: String(p.reportId) }),
  },
);

export type GenerateV2Payload = Parsed<typeof generateReportV2>;

export const extendReportV2 = defineJob(
  "reports.extend-v2",
  z.object({
    projectId: z.string(),
    reportId: z.number().int(),
    // Jobs queued before the publication check may only update a private map.
    targetStatus: z.enum(["archived", "published"]).optional(),
  }),
  {
    retryLimit: 3,
    // Worst case: embedding 3 tries of 5 minutes, then scoring up to 3,000 new Popcorns like a
    // new report (60 waves of 1.5 minutes): 105 minutes.
    expireInSeconds: 110 * 60,
    payer: (p) => ({ ref: "report", id: String(p.reportId) }),
  },
);

export type ExtendV2Payload = Parsed<typeof extendReportV2>;

export interface GenerateV2Ops {
  readonly runStep?: <R>(name: string, fn: () => Promise<R>, opts?: unknown) => Promise<R>;
  readonly emitProgress?: (
    reportId: number,
    type: string,
    message: string,
    detail?: Record<string, unknown>,
  ) => Promise<void>;
  readonly markError?: typeof markError;
  readonly budgetLeft?: typeof budgetLeft;
  readonly readSourceSnapshot?: typeof readSourceSnapshot;
  readonly readLiveSnapshot?: typeof readLiveSnapshot;
  readonly v2Storage?: () => ReturnType<typeof reportV2Storage>;
  readonly buildSkeleton?: typeof buildSkeleton;
  readonly embeddingTexts?: typeof embeddingTexts;
  readonly validateSpec?: typeof validateSpec;
  readonly deterministicCandidates?: typeof deterministicCandidates;
  readonly validateProposal?: typeof validateProposal;
  readonly applyViews?: typeof applyViews;
  readonly anchorTexts?: typeof anchorTexts;
  readonly prefilterOff?: typeof prefilterOff;
  readonly aggregateLabels?: typeof aggregateLabels;
  readonly checkSignals?: typeof checkSignals;
  readonly planChapters?: typeof planChapters;
  readonly themeScope?: typeof themeScope;
  readonly kindScope?: typeof kindScope;
  readonly chapterScope?: typeof chapterScope;
  readonly composeStory?: typeof composeStory;
  readonly hydrateReportV2?: typeof hydrateReportV2;
  readonly placeNewNodes?: typeof placeNewNodes;
  readonly reportAbridgement?: typeof reportAbridgement;
}

export interface GenerateV2Deps {
  readonly db: Db;
  readonly store: ReportsStorage;
  readonly completer: Completer;
  readonly vectors: PhraseVectors;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly budgetLeft: (projectId: string) => Promise<boolean>;
  /** Tests shorten DBOS embed retry delays; production defaults to 3 attempts, 5s, 2x backoff. */
  readonly embedRetry?: {
    readonly maxAttempts: number;
    readonly intervalSeconds: number;
    readonly backoffRate: number;
  };
  /** Tests stretch or crash inside a step by name. */
  readonly pause?: (step: string) => Promise<void>;
  /** Test seam to avoid process-global module mocks. */
  readonly ops?: GenerateV2Ops;
}

const DEFAULT_EMBED_RETRY = {
  maxAttempts: 3,
  intervalSeconds: 5,
  backoffRate: 2,
} as const;

const PROPOSE_STEP_OPTIONS = {
  retriesAllowed: false,
  timeoutMS: 240_000,
} as const;

const SCORE_STEP_OPTIONS = {
  retriesAllowed: false,
  timeoutMS: 90_000,
} as const;

const PLAN_STEP_OPTIONS = {
  retriesAllowed: false,
  timeoutMS: 150_000,
} as const;

const WRITE_STEP_OPTIONS = {
  retriesAllowed: false,
  timeoutMS: 120_000,
} as const;

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = String((err as { name?: unknown }).name ?? "");
  const message = String((err as { message?: unknown }).message ?? "");
  return (
    name.includes("Timeout") ||
    name.includes("Cancelled") ||
    /timed?\s*out|aborted|deadline/i.test(message)
  );
}

function isMeasuredCandidate(c: Candidate): c is MeasuredCandidate {
  return c.type === "scale" || c.type === "triangle" || c.type === "categories";
}

function isDemographicDimension(dim: Dimension | undefined): boolean {
  return dim?.kind === "group" && dim.by === "demographic";
}

function isHostOnlyView(view: ViewSpec | undefined): boolean {
  if (!view) return false;
  if (view.origin === "host") return true;
  if (view.type === "grid") {
    return isDemographicDimension(view.x) || isDemographicDimension(view.y);
  }
  return false;
}

function candidateTitle(candidate: Candidate, spec: ReportV2Spec): string {
  if (candidate.type !== "bridge") return candidate.title.slice(0, 80);
  const byId = new Map(spec.popcorns.map((p) => [p.id, p.code]));
  const a = byId.get(candidate.a) ?? candidate.a;
  const b = byId.get(candidate.b) ?? candidate.b;
  return `Bridge ${a} and ${b}`.slice(0, 80);
}

function formatSignalValue(metric: string, value: number): string {
  if (metric === "coverage" || metric === "concentration") {
    return `${Math.round(value * 100)}%`;
  }
  return String(Math.round(value * 100) / 100);
}

async function emitProgress(
  d: GenerateV2Deps,
  reportId: number,
  event: ReportV2ProgressEvent,
  message: string,
): Promise<void> {
  if (d.ops?.emitProgress) {
    await d.ops.emitProgress(reportId, event.type, message, event.detail);
    return;
  }
  const { progress } = await import("../jobs");
  await progress(d, reportId, event.type, message, event.detail);
}

async function emitRawProgress(
  d: GenerateV2Deps,
  reportId: number,
  type: string,
  message: string,
): Promise<void> {
  if (d.ops?.emitProgress) {
    await d.ops.emitProgress(reportId, type, message);
    return;
  }
  const { progress } = await import("../jobs");
  await progress(d, reportId, type, message);
}

async function runInWaves<T, R>(
  items: readonly T[],
  runItem: (item: T, index: number) => Promise<R>,
  onWaveDone?: (done: number, total: number) => Promise<void>,
  concurrency = AI_CONCURRENCY,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = [];
  for (let start = 0; start < items.length; start += concurrency) {
    const wave = items.slice(start, start + concurrency);
    const settled = await Promise.allSettled(
      wave.map((item, offset) => runItem(item, start + offset)),
    );
    results.push(...settled);
    if (onWaveDone) {
      await onWaveDone(results.length, items.length);
    }
  }
  return results;
}

function addUsage(acc: { calls: number; tokens: number }, delta: UsageDelta | undefined): void {
  if (!delta) return;
  acc.calls += delta.calls;
  acc.tokens += delta.tokens;
}

interface SerializedLiveSnapshot {
  popcorns: [string, LiveSnapshot["popcorns"] extends ReadonlyMap<string, infer V> ? V : never][];
  conversations: [
    string,
    LiveSnapshot["conversations"] extends ReadonlyMap<string, infer V> ? V : never,
  ][];
}

function serializeLive(live: LiveSnapshot): SerializedLiveSnapshot {
  return {
    popcorns: [...live.popcorns.entries()],
    conversations: [...live.conversations.entries()],
  };
}

function deserializeLive(raw: SerializedLiveSnapshot): LiveSnapshot {
  return {
    popcorns: new Map(raw.popcorns),
    conversations: new Map(raw.conversations),
  };
}

function viewTitleForMeasure(spec: ReportV2Spec, measure: Measure): string {
  for (const v of spec.views) {
    if (!v.title) continue;
    if (v.type === "triangle" && v.measureId === measure.id) return v.title;
    if (v.type === "grid") {
      for (const dim of [v.x, v.y]) {
        if (!dim) continue;
        if (dim.kind === "score" && dim.measureId === measure.id) return v.title;
        if (dim.kind === "group" && dim.measureId === measure.id) return v.title;
      }
    }
  }
  if (measure.type === "scale") return `${measure.left} vs ${measure.right}`;
  if (measure.type === "triangle") return measure.poles.join(" / ");
  return measure.title;
}

function measuresToCandidates(spec: ReportV2Spec): MeasuredCandidate[] {
  return spec.measures.map((m) => {
    if (m.type === "scale") {
      return {
        type: "scale" as const,
        key: m.id,
        title: viewTitleForMeasure(spec, m),
        left: m.left,
        right: m.right,
        horizon: m.horizon,
      };
    }
    if (m.type === "triangle") {
      return {
        type: "triangle" as const,
        key: m.id,
        title: viewTitleForMeasure(spec, m),
        poles: [...m.poles] as [string, string, string],
        horizon: m.horizon,
      };
    }
    return {
      type: "categories" as const,
      key: m.id,
      title: m.title,
      buckets: m.buckets.map((b) => ({ label: b.label, description: b.description })),
    };
  });
}

function buildEmbeddingAssist(
  spec: ReportV2Spec,
  source: SourceSnapshot,
  embeddings: Embeddings,
  anchorRecord: Record<string, number[]> | null,
): EmbeddingAssist | undefined {
  if (spec.meta.vectorSource !== "embedding" || !embeddings || !anchorRecord) return undefined;
  const popcorns = new Map<string, readonly number[]>();
  const sourceById = new Map<string, SourcePopcorn>();
  for (const p of source.popcorns) {
    sourceById.set(sourcePopcornNodeId(source, p), p);
  }
  for (const sp of spec.popcorns) {
    const src = sourceById.get(sp.id);
    if (!src) continue;
    const vec = embeddings.get(src.phrase);
    if (vec && vec.length > 0) popcorns.set(sp.id, vec);
  }
  const anchors = new Map<string, readonly number[]>(Object.entries(anchorRecord));
  if (popcorns.size === 0 || anchors.size === 0) return undefined;
  return { popcorns, anchors };
}

/**
 * Generates one Report v2.1 spec through the 11 durable workflow steps (spec 4.2):
 * guard -> source -> budget -> embed -> skeleton -> propose -> score:<pass>:<batch> ->
 * check -> plan -> write:theme:<id> -> write:kind:<kind> -> write:chapter:<id> -> save.
 */
export function generateReportV2Workflow(d: GenerateV2Deps) {
  const runStep = d.ops?.runStep ?? step;
  const doMarkError: typeof markError = async (deps, p, code, message) => {
    if (d.ops?.markError) return d.ops.markError(deps, p, code, message);
    const mod = await import("../jobs");
    return mod.markError(deps, p, code, message);
  };
  const doBudgetLeft: typeof budgetLeft = async (deps, p) => {
    if (d.ops?.budgetLeft) return d.ops.budgetLeft(deps, p);
    const mod = await import("../jobs");
    return mod.budgetLeft(deps, p);
  };
  const doReadSource = d.ops?.readSourceSnapshot ?? readSourceSnapshot;
  const doBuildSkeleton = d.ops?.buildSkeleton ?? buildSkeleton;
  const doEmbeddingTexts = d.ops?.embeddingTexts ?? embeddingTexts;
  const doValidateSpec = d.ops?.validateSpec ?? validateSpec;
  const doDeterministicCandidates = d.ops?.deterministicCandidates ?? deterministicCandidates;
  const doValidateProposal = d.ops?.validateProposal ?? validateProposal;
  const doApplyViews = d.ops?.applyViews ?? applyViews;
  const doAnchorTexts = d.ops?.anchorTexts ?? anchorTexts;
  const doPrefilterOff = d.ops?.prefilterOff ?? prefilterOff;
  const doAggregateLabels = d.ops?.aggregateLabels ?? aggregateLabels;
  const doCheckSignals = d.ops?.checkSignals ?? checkSignals;
  const doPlanChapters = d.ops?.planChapters ?? planChapters;
  const doThemeScope = d.ops?.themeScope ?? themeScope;
  const doKindScope = d.ops?.kindScope ?? kindScope;
  const doChapterScope = d.ops?.chapterScope ?? chapterScope;
  const doComposeStory = d.ops?.composeStory ?? composeStory;
  const doReadAbridge = d.ops?.reportAbridgement ?? reportAbridgement;

  return async (p: GenerateV2Payload): Promise<void> => {
    const started = await runStep("guard", async () => {
      if (d.pause) await d.pause("guard");
      const row = await d.store.report(String(p.reportId));
      if (
        !row ||
        row.deleted_at ||
        row.kind !== REPORT_V2_KIND ||
        row.status !== "draft" ||
        String(row.project_id ?? "") !== p.projectId
      ) {
        return false;
      }
      return d.store.startRun(p.reportId, d.now().toISOString());
    });
    if (!started) return;

    try {
      const source = await runStep("source", async () => {
        if (d.pause) await d.pause("source");
        await emitProgress(
          d,
          p.reportId,
          { type: "collecting", detail: {} },
          "Collecting Popcorns and conversations",
        );
        const live = await doReadSource(d.db, p.projectId, p.language, p.otherProjectIds ?? []);
        const snapshot = live && p.savedViews ? selectSavedSource(live, p.savedViews) : live;
        if (
          p.savedViews &&
          (!snapshot || p.storyFrom !== "verified" || p.otherProjectIds?.length)
        ) {
          await doMarkError(
            d,
            p,
            "SOURCE_CHANGED",
            "A saved view changed. Review the selection and try again.",
          );
          return null;
        }
        if (!snapshot || snapshot.popcorns.length < 3) {
          await doMarkError(
            d,
            p,
            "TOO_FEW_POPCORNS",
            "A report map needs at least three verified Popcorns",
          );
          return null;
        }
        return snapshot;
      });
      if (!source) return;

      const ai = await runStep("budget", async () => {
        if (d.pause) await d.pause("budget");
        return doBudgetLeft(d, p);
      });

      let embeddings: Embeddings = null;
      if (ai) {
        const texts = doEmbeddingTexts(source);
        if (texts.length > 0) {
          try {
            const rawVectors = await runStep(
              "embed",
              async () => {
                if (d.pause) await d.pause("embed");
                await emitProgress(
                  d,
                  p.reportId,
                  { type: "mapping", detail: { by: "meaning" } },
                  "Placing Popcorns by meaning",
                );
                await d.vectors.embed(p.projectId, texts);
                const map = await d.vectors.cached(p.projectId, texts);
                const out: Record<string, number[]> = {};
                for (const [text, vec] of map.entries()) {
                  out[text] = [...vec];
                }
                return out;
              },
              {
                retriesAllowed: true,
                ...(d.embedRetry ?? DEFAULT_EMBED_RETRY),
                timeoutMS: 5 * 60_000,
              },
            );
            embeddings = new Map(Object.entries(rawVectors));
          } catch (err) {
            d.logger.warn(
              { err, reportId: p.reportId },
              "report v2 embeddings failed; falling back to lexical vectors",
            );
            embeddings = null;
          }
        }
      }

      const cutSkeleton = await runStep("skeleton", async () => {
        if (d.pause) await d.pause("skeleton");
        if (!embeddings) {
          await emitProgress(
            d,
            p.reportId,
            { type: "mapping", detail: { by: "words" } },
            "Placing Popcorns by shared words",
          );
        }
        const built = doBuildSkeleton(source, embeddings, d.now().toISOString());
        const check = doValidateSpec(built);
        if (!check.ok) {
          d.logger.error(
            { reportId: p.reportId, errors: check.errors },
            "report v2 skeleton failed validation",
          );
          await doMarkError(d, p, "UNEXPECTED_ERROR", check.errors.join("; "));
          return null;
        }
        return built;
      });
      if (!cutSkeleton) return;

      const exploreCtx: ExploreContext = {
        completer: d.completer,
        logger: d.logger,
        language: p.language,
        userInstructions: p.userInstructions,
        reportId: p.reportId,
        storyFrom: p.storyFrom,
      };
      const totalUsage = { calls: 0, tokens: 0 };

      // Decision 1A: with AI, the model designs single-subject themes and leaves the rest in none
      // of the above. The even cut stays when it fails or the map is small.
      let skeleton = cutSkeleton;
      if (ai && cutSkeleton.popcorns.length >= CLUSTER_MIN_POPCORNS) {
        const bySource = new Map(
          source.popcorns.map((sp) => [sourcePopcornNodeId(source, sp), sp]),
        );
        const projectOf = new Map(cutSkeleton.conversations.map((c) => [c.id, c.projectId]));
        const items = cutSkeleton.popcorns.flatMap((sp) => {
          const src = bySource.get(sp.id);
          const projectId = projectOf.get(sp.conversationId);
          return src
            ? [
                {
                  id: sp.id,
                  code: sp.code,
                  kind: src.kind,
                  phrase: src.phrase,
                  conversationId: sp.conversationId,
                  ...(projectId ? { projectId } : {}),
                },
              ]
            : [];
        });
        const clustered = await clusterPopcorns("themes", items, exploreCtx, runStep);
        addUsage(totalUsage, clustered.usage);
        const result = clustered.result;
        if (result) {
          const rebuilt = await runStep("themes", async () => {
            const groups = result.clusters.map((c) => ({ ids: c.ids, title: c.label }));
            const built = doBuildSkeleton(source, embeddings, cutSkeleton.meta.generatedAt, groups);
            const check = doValidateSpec(built);
            if (check.ok) return built;
            d.logger.warn(
              { reportId: p.reportId, errors: check.errors },
              "report v2 designed themes failed validation; keeping the even cut",
            );
            return null;
          });
          if (rebuilt) skeleton = rebuilt;
        }
      }

      let proposeAnswer: ProposeAnswer | null = null;
      let anchorRecord: Record<string, number[]> | null = null;

      if (ai && !p.savedViews) {
        const proposeStep = await runStep(
          "propose",
          async () => {
            if (d.pause) await d.pause("propose");
            await emitProgress(
              d,
              p.reportId,
              {
                type: "proposing",
                detail: {
                  popcorns: source.popcorns.length,
                  conversations: source.conversations.length,
                },
              },
              `Looking for ways to view ${source.popcorns.length} Popcorns across ${source.conversations.length} conversations`,
            );
            const res = await proposeViews(skeleton, source, exploreCtx);
            let anchors: Record<string, number[]> | null = null;
            if (res.answer && skeleton.meta.vectorSource === "embedding") {
              const validated = doValidateProposal(skeleton, source, res.answer);
              const measuredForAnchors = validated.candidates.filter(isMeasuredCandidate);
              const texts = doAnchorTexts(measuredForAnchors);
              if (texts.length > 0) {
                try {
                  await d.vectors.embed(p.projectId, texts);
                  const map = await d.vectors.cached(p.projectId, texts);
                  const out: Record<string, number[]> = {};
                  for (const [text, vec] of map.entries()) out[text] = [...vec];
                  anchors = out;
                } catch (err) {
                  d.logger.warn(
                    { err, reportId: p.reportId },
                    "report v2 anchor embedding failed; continuing without prefilter",
                  );
                }
              }
            }
            return { answer: res.answer, anchors, usage: res.usage };
          },
          PROPOSE_STEP_OPTIONS,
        );
        proposeAnswer = proposeStep.answer;
        anchorRecord = proposeStep.anchors;
        addUsage(totalUsage, proposeStep.usage);
      }

      const deterministic = p.savedViews ? [] : doDeterministicCandidates(skeleton, source);
      const proposal = proposeAnswer ? doValidateProposal(skeleton, source, proposeAnswer) : null;
      const allCandidates: Candidate[] = [...deterministic, ...(proposal?.candidates ?? [])];
      const measured = allCandidates.filter(isMeasuredCandidate);
      const assist = buildEmbeddingAssist(skeleton, source, embeddings, anchorRecord);

      const scoreAnswers: ScoreAnswer[] = [];
      if (ai && measured.length > 0) {
        const prefiltered = assist ? doPrefilterOff(measured, assist) : undefined;
        const sourceById = new Map<string, SourcePopcorn>();
        for (const item of source.popcorns) {
          sourceById.set(sourcePopcornNodeId(source, item), item);
        }
        const batchItemsAll: ScoreBatchItem[] = [];
        for (const sp of skeleton.popcorns) {
          const src = sourceById.get(sp.id);
          if (!src) continue;
          batchItemsAll.push({
            id: sp.id,
            code: sp.code,
            kind: src.kind,
            phrase: src.phrase,
          });
        }

        const tasks: {
          readonly pass: number;
          readonly batch: number;
          readonly candidates: MeasuredCandidate[];
          readonly items: ScoreBatchItem[];
        }[] = [];
        for (
          let pStart = 0, pass = 0;
          pStart < measured.length;
          pStart += SCORE_PASS_SIZE, pass++
        ) {
          const passCandidates = measured.slice(pStart, pStart + SCORE_PASS_SIZE);
          for (
            let bStart = 0, batch = 0;
            bStart < batchItemsAll.length;
            bStart += SCORE_BATCH_SIZE, batch++
          ) {
            tasks.push({
              pass,
              batch,
              candidates: passCandidates,
              items: batchItemsAll.slice(bStart, bStart + SCORE_BATCH_SIZE),
            });
          }
        }

        const settled = await runInWaves(
          tasks,
          (task) => {
            const stepName = `score:${task.pass}:${task.batch}`;
            return runStep(
              stepName,
              async () => {
                if (d.pause) await d.pause(stepName);
                return scoreBatch(task.candidates, task.items, exploreCtx, prefiltered);
              },
              SCORE_STEP_OPTIONS,
            );
          },
          async (done, total) => {
            await emitProgress(
              d,
              p.reportId,
              {
                type: "scoring",
                detail: {
                  views: measured.length,
                  popcorns: skeleton.popcorns.length,
                  done,
                  total,
                },
              },
              `Scoring ${measured.length} views across ${skeleton.popcorns.length} Popcorns (${done} of ${total})`,
            );
          },
        );

        for (const outcome of settled) {
          if (outcome.status === "fulfilled") {
            addUsage(totalUsage, outcome.value.usage);
            if (outcome.value.answer) {
              scoreAnswers.push(outcome.value.answer);
            }
          } else {
            d.logger.warn(
              { err: outcome.reason, reportId: p.reportId },
              "report v2 score batch failed; continuing without batch",
            );
          }
        }
      }

      const checkStep = await runStep("check", async () => {
        if (d.pause) await d.pause("check");
        const values =
          measured.length > 0
            ? doAggregateLabels(skeleton, measured, scoreAnswers, assist)
            : new Map();
        const checked = doCheckSignals(skeleton, source, allCandidates, values);
        for (const item of checked) {
          const title = candidateTitle(item.candidate, skeleton);
          await emitProgress(
            d,
            p.reportId,
            {
              type: "checking",
              detail: {
                title,
                kind: item.candidate.type,
                holds: item.signal.holds,
                metric: item.signal.metric,
                value: item.signal.value,
              },
            },
            `${title} ${item.signal.holds ? "holds" : "does not hold"}: ${item.signal.metric} ${formatSignalValue(item.signal.metric, item.signal.value)}`,
          );
        }
        const withViews = doApplyViews(skeleton, checked);
        const keptBridges = checked
          .filter(
            (c): c is typeof c & { candidate: Extract<Candidate, { type: "bridge" }> } =>
              c.candidate.type === "bridge" && c.signal.holds,
          )
          .map((c) => c.candidate);
        return { spec: withViews, keptBridges };
      });

      const withViews = p.savedViews
        ? composeViews(checkStep.spec, p.savedViews, source)
        : checkStep.spec;
      const seeds: PlanSeeds = {
        bridges: checkStep.keptBridges,
        spotlights: proposal?.spotlights ?? [],
      };

      let planAnswer: PlanAnswer | null = null;
      if (ai && !p.savedViews) {
        const planStep = await runStep(
          "plan",
          async () => {
            if (d.pause) await d.pause("plan");
            await emitProgress(
              d,
              p.reportId,
              { type: "planning", detail: { views: withViews.views.length } },
              `Planning the report around ${withViews.views.length} views`,
            );
            return planStory(withViews, source, seeds, exploreCtx);
          },
          PLAN_STEP_OPTIONS,
        );
        planAnswer = planStep.answer;
        addUsage(totalUsage, planStep.usage);
      }

      const chapters: Chapter[] = p.savedViews
        ? withViews.chapters
        : doPlanChapters(withViews, source, planAnswer, seeds);

      const proseThemes = new Map<
        string,
        {
          title: string;
          lead: string;
          synthesis: string;
          scope: Scope;
          position?: import("./contract").ThemePosition;
        }
      >();
      const proseChapters = new Map<string, { title: string; body: string; scope: Scope }>();
      const proseKinds = new Map<ReceiptKind, { lead: string; synthesis: string; scope: Scope }>();

      if (ai) {
        const viewById = new Map(withViews.views.map((v) => [v.id, v]));
        const writableChapters = chapters.filter((ch) => !isHostOnlyView(viewById.get(ch.viewId)));
        const kindCount = withViews.kindSummaries.length;
        await emitProgress(
          d,
          p.reportId,
          {
            type: "writing",
            detail: {
              done: 0,
              total: withViews.themes.length + kindCount + writableChapters.length,
            },
          },
          "Shortening transcripts",
        );
        // Decision 3: each abridged transcript is read once, in its conversation's main theme.
        // "Verified Popcorns only": no transcript text reaches the writers.
        const abridgeIds = p.storyFrom === "verified" ? [] : abridgeCandidates(source);
        const codeOf = new Map(withViews.conversations.map((c) => [c.id, c.code]));
        const convNodeOf = new Map(
          source.conversations.map((c) => [c.conversationId, sourceConversationNodeId(source, c)]),
        );
        const sourceProjectIds = source.projects?.map((pr) => pr.id) ?? [source.projectId];
        const abridgeSettled = await runInWaves(
          abridgeIds,
          (id) => {
            const code = codeOf.get(convNodeOf.get(id) ?? "") ?? id;
            const stepName = `abridge:${code}`;
            return runStep(
              stepName,
              async () => {
                if (d.pause) await d.pause(stepName);
                return doReadAbridge(d.db, sourceProjectIds, id, code, exploreCtx);
              },
              WRITE_STEP_OPTIONS,
            );
          },
          undefined,
          ABRIDGE_CONCURRENCY,
        );
        const abridged = new Map<string, string>();
        abridgeSettled.forEach((outcome, i) => {
          const id = abridgeIds[i];
          if (outcome.status === "fulfilled") {
            addUsage(totalUsage, outcome.value.usage);
            if (id && outcome.value.answer) abridged.set(id, outcome.value.answer);
          } else {
            d.logger.warn(
              { reportId: p.reportId },
              "report v2 abridge failed; writing without that transcript",
            );
          }
        });
        const writeSource: SourceSnapshot = {
          ...source,
          conversations: source.conversations.map((c) => ({
            ...c,
            abridged: abridged.get(c.conversationId) ?? null,
          })),
        };
        const homes = abridgedHomes(
          withViews,
          [...abridged.keys()].flatMap((id) => convNodeOf.get(id) ?? []),
          writableChapters.map((ch) => ch.id),
        );
        const verifiedIds = new Set(
          source.popcorns.filter((sp) => sp.verified).map((sp) => sourcePopcornNodeId(source, sp)),
        );
        const verifiedConversations = new Set(
          source.conversations
            .filter((c) => c.provenance === "verified")
            .map((c) => sourceConversationNodeId(source, c)),
        );
        // Filter before sampling. Unchecked cards must never use up the
        // writer's budget and crowd out a late confirmed contribution.
        const writingSpec =
          p.storyFrom === "verified"
            ? {
                ...withViews,
                popcorns: withViews.popcorns.filter((pc) => verifiedIds.has(pc.id)),
                conversations: withViews.conversations.map((c) => ({
                  ...c,
                  popcornIds: c.popcornIds.filter((id) => verifiedIds.has(id)),
                })),
                themes: withViews.themes.map((t) => ({
                  ...t,
                  popcornIds: t.popcornIds.filter((id) => verifiedIds.has(id)),
                })),
              }
            : withViews;
        const forWriting = (key: string, base: Scope): Scope => {
          const scope =
            p.storyFrom === "verified"
              ? {
                  ...base,
                  popcornIds: base.popcornIds.filter((id) => verifiedIds.has(id)),
                  conversationIds: base.conversationIds.filter((id) =>
                    verifiedConversations.has(id),
                  ),
                }
              : base;
          const ids = homes.get(key);
          if (!ids) return scope;
          return {
            ...scope,
            conversationIds: [...new Set([...scope.conversationIds, ...ids])],
            abridgedIds: ids,
          };
        };

        const themeTasks = withViews.themes
          .map((theme) => ({
            themeId: theme.id,
            scope: forWriting(`theme:${theme.id}`, doThemeScope(writingSpec, source, theme.id)),
          }))
          .filter((task) => task.scope.popcornIds.length > 0);
        const kindTasks = withViews.kindSummaries
          .map((k) => ({
            kind: k.kind,
            scope: forWriting(`kind:${k.kind}`, doKindScope(writingSpec, source, k.kind)),
          }))
          .filter((task) => task.scope.popcornIds.length > 0);
        const chapterTasks = writableChapters
          .map((chapter) => ({
            chapter,
            scope: forWriting(
              `chapter:${chapter.id}`,
              doChapterScope(writingSpec, source, chapter),
            ),
          }))
          .filter(({ scope }) => scope.popcornIds.length + scope.conversationIds.length > 0);
        const totalWrites = themeTasks.length + kindTasks.length + chapterTasks.length;

        const themeSettled = await runInWaves(
          themeTasks,
          (task) => {
            const stepName = `write:theme:${task.themeId}`;
            return runStep(
              stepName,
              async () => {
                if (d.pause) await d.pause(stepName);
                return writeTheme(withViews, writeSource, task.themeId, task.scope, exploreCtx);
              },
              WRITE_STEP_OPTIONS,
            );
          },
          async (done) => {
            await emitProgress(
              d,
              p.reportId,
              { type: "writing", detail: { done, total: totalWrites } },
              `Writing themes and chapters (${done} of ${totalWrites})`,
            );
          },
        );

        const kindSettled = await runInWaves(
          kindTasks,
          (task) => {
            const stepName = `write:kind:${task.kind}`;
            return runStep(
              stepName,
              async () => {
                if (d.pause) await d.pause(stepName);
                return writeKind(withViews, source, task.kind, task.scope, exploreCtx);
              },
              WRITE_STEP_OPTIONS,
            );
          },
          async (done) => {
            const totalDone = themeTasks.length + done;
            await emitProgress(
              d,
              p.reportId,
              { type: "writing", detail: { done: totalDone, total: totalWrites } },
              `Writing themes and chapters (${totalDone} of ${totalWrites})`,
            );
          },
        );

        for (let i = 0; i < kindTasks.length; i++) {
          const task = kindTasks[i];
          const outcome = kindSettled[i];
          if (!task) continue;
          if (outcome?.status === "fulfilled") {
            addUsage(totalUsage, outcome.value.usage);
            if (outcome.value.answer) {
              proseKinds.set(task.kind, { ...outcome.value.answer, scope: task.scope });
            }
          } else if (outcome?.status === "rejected") {
            d.logger.warn(
              { err: outcome.reason, reportId: p.reportId, kind: task.kind },
              "report v2 write:kind failed; keeping fallback",
            );
          }
        }

        const themeTitles = new Map<string, string>();
        for (let i = 0; i < themeTasks.length; i++) {
          const task = themeTasks[i];
          const outcome = themeSettled[i];
          if (!task) continue;
          if (outcome?.status === "fulfilled") {
            addUsage(totalUsage, outcome.value.usage);
            if (outcome.value.answer) {
              // A designed theme keeps its label as title: the writer could join two subjects.
              const designed = withViews.themes.find((t) => t.id === task.themeId)?.title;
              proseThemes.set(task.themeId, {
                ...outcome.value.answer,
                ...(designed ? { title: designed } : {}),
                scope: task.scope,
              });
              themeTitles.set(task.themeId, designed ?? outcome.value.answer.title);
            }
          } else if (outcome?.status === "rejected") {
            d.logger.warn(
              { err: outcome.reason, reportId: p.reportId, themeId: task.themeId },
              "report v2 write:theme failed; keeping fallback",
            );
          }
        }

        const chapterSettled = await runInWaves(
          chapterTasks,
          (task) => {
            const stepName = `write:chapter:${task.chapter.id}`;
            return runStep(
              stepName,
              async () => {
                if (d.pause) await d.pause(stepName);
                return writeChapter(
                  withViews,
                  writeSource,
                  task.chapter,
                  task.scope,
                  themeTitles,
                  exploreCtx,
                );
              },
              WRITE_STEP_OPTIONS,
            );
          },
          async (done) => {
            const totalDone = themeTasks.length + kindTasks.length + done;
            await emitProgress(
              d,
              p.reportId,
              { type: "writing", detail: { done: totalDone, total: totalWrites } },
              `Writing themes and chapters (${totalDone} of ${totalWrites})`,
            );
          },
        );

        for (let i = 0; i < chapterTasks.length; i++) {
          const task = chapterTasks[i];
          const outcome = chapterSettled[i];
          if (!task) continue;
          if (outcome?.status === "fulfilled") {
            addUsage(totalUsage, outcome.value.usage);
            if (outcome.value.answer) {
              proseChapters.set(task.chapter.id, {
                ...outcome.value.answer,
                scope: task.scope,
              });
            }
          } else if (outcome?.status === "rejected") {
            d.logger.warn(
              { err: outcome.reason, reportId: p.reportId, chapterId: task.chapter.id },
              "report v2 write:chapter failed; keeping fallback",
            );
          }
        }
      }

      await runStep("save", async () => {
        if (d.pause) await d.pause("save");
        const prose: Prose = {
          themes: proseThemes,
          chapters: proseChapters,
          kinds: proseKinds,
        };
        const composed = doComposeStory(withViews, chapters, prose);
        const finalSpec: ReportV2Spec = {
          ...composed,
          host: {
            ...composed.host,
            explore: {
              ...composed.host.explore,
              usage: {
                calls: totalUsage.calls,
                tokens: totalUsage.tokens,
              },
            },
          },
        };
        const check = doValidateSpec(finalSpec);
        if (!check.ok) {
          d.logger.error(
            { reportId: p.reportId, errors: check.errors },
            "report v2 composed spec failed validation",
          );
          await doMarkError(d, p, "UNEXPECTED_ERROR", check.errors.join("; "));
          return;
        }
        const saved = await d.store.archiveDraft(
          p.reportId,
          JSON.stringify(finalSpec),
          d.now().toISOString(),
        );
        if (saved) {
          await emitRawProgress(d, p.reportId, "completed", "Report map ready");
        }
      });
    } catch (err) {
      const code = isTimeoutError(err) ? "GENERATION_DID_NOT_FINISH" : "UNEXPECTED_ERROR";
      const message = String((err as Error)?.message ?? err);
      d.logger.error({ err, reportId: p.reportId, code }, "report v2 generation failed");
      await doMarkError(d, p, code, message);
      throw err;
    }
  };
}

/**
 * Places newly approved Popcorns onto an existing archived or published Report v2 spec
 * without rebuilding chapters or touching `date_created` (spec 4.8).
 *
 * Steps: guard -> source -> budget -> vectors -> place -> score:<pass>:<batch> -> save.
 */
export function extendReportV2Workflow(d: GenerateV2Deps) {
  const runStep = d.ops?.runStep ?? step;
  const doBudgetLeft: typeof budgetLeft = async (deps, p) => {
    if (d.ops?.budgetLeft) return d.ops.budgetLeft(deps, p);
    const mod = await import("../jobs");
    return mod.budgetLeft(deps, p);
  };
  const doReadLive = d.ops?.readLiveSnapshot ?? readLiveSnapshot;
  const doHydrate = d.ops?.hydrateReportV2 ?? hydrateReportV2;
  const doPlace = d.ops?.placeNewNodes ?? placeNewNodes;
  const doValidateSpec = d.ops?.validateSpec ?? validateSpec;
  const getV2Storage = d.ops?.v2Storage ?? (() => reportV2Storage(d.db));

  return async (p: ExtendV2Payload): Promise<void> => {
    const targetStatus = p.targetStatus ?? "archived";
    const content = await runStep("guard", async () => {
      if (d.pause) await d.pause("guard");
      const row = await getV2Storage().detailInProject(p.projectId, p.reportId);
      if (!row || row.status !== targetStatus) return null;
      return row.content;
    });
    if (!content) return;

    const loaded = await runStep("source", async () => {
      if (d.pause) await d.pause("source");
      const spec = parseStored(content);
      if (!spec || spec.meta.capped || spec.popcorns.length >= POPCORN_MAX) return null;
      const live = await doReadLive(d.db, p.projectId, otherProjectIds(spec, p.projectId));
      const hydrated = doHydrate(spec, live);
      if (hydrated.newPopcorns === 0) return null;
      return { spec, live: serializeLive(live) };
    });
    if (!loaded) return;

    const spec = loaded.spec;
    const live = deserializeLive(loaded.live);
    const existingPopcornIds = new Set(spec.popcorns.map((item) => item.id));

    const ai = await runStep("budget", async () => {
      if (d.pause) await d.pause("budget");
      return doBudgetLeft(d, { projectId: p.projectId, reportId: p.reportId });
    });

    const vectorRecord = await runStep(
      "vectors",
      async () => {
        if (d.pause) await d.pause("vectors");
        const allEntries: { id: string; phrase: string; isNew: boolean }[] = [];
        for (const [id, item] of live.popcorns.entries()) {
          allEntries.push({ id, phrase: item.phrase, isNew: !existingPopcornIds.has(id) });
        }
        const allPhrases = allEntries.map((e) => e.phrase);
        const newPhrases = allEntries.filter((e) => e.isNew).map((e) => e.phrase);

        if (spec.meta.vectorSource === "embedding" && ai && allPhrases.length > 0) {
          try {
            if (newPhrases.length > 0) {
              await d.vectors.embed(p.projectId, newPhrases);
            }
            const cached = await d.vectors.cached(p.projectId, allPhrases);
            const complete = allEntries.every((e) => {
              const v = cached.get(e.phrase);
              return v !== undefined && v.length > 0;
            });
            if (complete) {
              const out: Record<string, number[]> = {};
              for (const e of allEntries) {
                out[e.id] = [...(cached.get(e.phrase) as number[])];
              }
              return out;
            }
          } catch (err) {
            d.logger.warn(
              { err, reportId: p.reportId },
              "report v2 extend vectors failed; falling back to lexical vectors",
            );
          }
        }

        const lexical = lexicalVectors(
          allPhrases.map((text) => ({ parts: [{ text, weight: 1 }] })),
        );
        const out: Record<string, number[]> = {};
        for (let i = 0; i < allEntries.length; i++) {
          const entry = allEntries[i];
          if (!entry) continue;
          out[entry.id] = [...(lexical[i] ?? [])];
        }
        return out;
      },
      {
        retriesAllowed: true,
        ...(d.embedRetry ?? DEFAULT_EMBED_RETRY),
        timeoutMS: 5 * 60_000,
      },
    );

    const vectorsMap = new Map<string, readonly number[]>(Object.entries(vectorRecord));

    const placed = await runStep("place", async () => {
      if (d.pause) await d.pause("place");
      return doPlace(spec, live, vectorsMap);
    });

    const addedPopcorns = placed.popcorns.filter((item) => !existingPopcornIds.has(item.id));
    if (addedPopcorns.length === 0) return;

    const totalUsage = { calls: 0, tokens: 0 };
    const scoreAnswers: ScoreAnswer[] = [];

    if (ai && spec.measures.length > 0) {
      const candidates = measuresToCandidates(spec);
      const batchItemsAll: ScoreBatchItem[] = [];
      for (const sp of addedPopcorns) {
        const lp = live.popcorns.get(sp.id);
        if (!lp) continue;
        batchItemsAll.push({
          id: sp.id,
          code: sp.code,
          kind: lp.kind,
          phrase: lp.phrase,
        });
      }

      const exploreCtx: ExploreContext = {
        completer: d.completer,
        logger: d.logger,
        language: spec.meta.language,
        userInstructions: "",
        reportId: p.reportId,
      };

      const tasks: {
        readonly pass: number;
        readonly batch: number;
        readonly candidates: MeasuredCandidate[];
        readonly items: ScoreBatchItem[];
      }[] = [];
      for (
        let pStart = 0, pass = 0;
        pStart < candidates.length;
        pStart += SCORE_PASS_SIZE, pass++
      ) {
        const passCandidates = candidates.slice(pStart, pStart + SCORE_PASS_SIZE);
        for (
          let bStart = 0, batch = 0;
          bStart < batchItemsAll.length;
          bStart += SCORE_BATCH_SIZE, batch++
        ) {
          tasks.push({
            pass,
            batch,
            candidates: passCandidates,
            items: batchItemsAll.slice(bStart, bStart + SCORE_BATCH_SIZE),
          });
        }
      }

      const settled = await runInWaves(tasks, (task) => {
        const stepName = `score:${task.pass}:${task.batch}`;
        return runStep(
          stepName,
          async () => {
            if (d.pause) await d.pause(stepName);
            return scoreBatch(task.candidates, task.items, exploreCtx);
          },
          SCORE_STEP_OPTIONS,
        );
      });

      for (const outcome of settled) {
        if (outcome.status === "fulfilled") {
          addUsage(totalUsage, outcome.value.usage);
          if (outcome.value.answer) scoreAnswers.push(outcome.value.answer);
        } else {
          d.logger.warn(
            { err: outcome.reason, reportId: p.reportId },
            "report v2 extend score batch failed; leaving new measure values null",
          );
        }
      }
    }

    await runStep("save", async () => {
      if (d.pause) await d.pause("save");
      const baseSpec =
        scoreAnswers.length > 0 ? doPlace(spec, live, vectorsMap, scoreAnswers) : placed;
      const finalSpec: ReportV2Spec = {
        ...baseSpec,
        host: {
          ...baseSpec.host,
          explore: {
            ...baseSpec.host.explore,
            usage: {
              calls: baseSpec.host.explore.usage.calls + totalUsage.calls,
              tokens: baseSpec.host.explore.usage.tokens + totalUsage.tokens,
            },
          },
        },
      };
      const check = doValidateSpec(finalSpec);
      if (!check.ok) {
        d.logger.error(
          { reportId: p.reportId, errors: check.errors },
          "report v2 extended spec failed validation",
        );
        return;
      }
      await getV2Storage().saveExtended(
        p.reportId,
        JSON.stringify(finalSpec),
        d.now().toISOString(),
        targetStatus,
      );
    });
  };
}
