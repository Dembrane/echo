/** Report writers use the same source-checked outcome as the dashboard. */
import {
  ABRIDGE_SYSTEM,
  abridgementInput,
  lintAbridgement,
  numberedPassages,
  planAbridgement,
  selectPassages,
} from "@dembrane/core";
import { type Db, readAbridgementSource, saveAbridgement } from "@dembrane/db";
import { z } from "zod";
import type { ReportV2Spec } from "./contract";
import { callModel, type ExploreContext, type ExploreResult, toResponseSchema } from "./explore";
import type { SourceSnapshot } from "./types";

export { abridgeTargetWords } from "@dembrane/core";

export const ABRIDGE_MAX = 60;
export const ABRIDGE_CONCURRENCY = 8;
const ABRIDGE_TIMEOUT_MS = 120_000;
export const AbridgeAnswerSchema = z.object({ passages: z.array(z.number().int()) });
export const ABRIDGE_JSON_SCHEMA = toResponseSchema(AbridgeAnswerSchema);

/**
 * The conversations to abridge, at most ABRIDGE_MAX: those with the most Popcorns first, taken
 * round-robin per project so a small project keeps its share.
 */
export function abridgeCandidates(source: SourceSnapshot): string[] {
  const count = new Map<string, number>();
  for (const p of source.popcorns)
    count.set(p.conversationId, (count.get(p.conversationId) ?? 0) + 1);
  const byProject = new Map<string, string[]>();
  for (const c of source.conversations) {
    const key = c.projectId ?? source.projectId;
    const list = byProject.get(key);
    if (list) list.push(c.conversationId);
    else byProject.set(key, [c.conversationId]);
  }
  const queues = [...byProject.values()].map((ids) =>
    ids.sort((a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0)),
  );
  const out: string[] = [];
  for (let round = 0; out.length < ABRIDGE_MAX; round++) {
    const wave = queues.flatMap((q) => q[round] ?? []);
    if (wave.length === 0) break;
    out.push(...wave.slice(0, ABRIDGE_MAX - out.length));
  }
  return out;
}

/** Request passage numbers, never a second copy of the spoken words. */
export async function abridgeConversation(
  transcript: string,
  conversationCode: string,
  ctx: ExploreContext,
): Promise<ExploreResult<{ text: string; passages: number[] }>> {
  const plan = planAbridgement(transcript);
  const offered = numberedPassages(plan);
  if (!offered.size) return { answer: null, usage: { calls: 0, tokens: 0 } };
  const res = await callModel(ctx, {
    step: `abridge:${conversationCode}`,
    group: "multi_modal_pro",
    system: ABRIDGE_SYSTEM,
    user: abridgementInput(plan, offered),
    schema: AbridgeAnswerSchema,
    jsonSchema: ABRIDGE_JSON_SCHEMA,
    temperature: 0.1,
    thinkingBudget: 512,
    maxTokens: 1536,
    timeoutMs: ABRIDGE_TIMEOUT_MS,
  });
  const result = selectPassages(plan, res.answer?.passages ?? [], offered);
  return { answer: lintAbridgement(transcript, result.text) ? result : null, usage: res.usage };
}

export async function reportAbridgement(
  db: Db,
  projects: readonly string[],
  id: string,
  code: string,
  ctx: ExploreContext,
): Promise<ExploreResult<string>> {
  const source = await readAbridgementSource(db, id, projects, "report");
  if (!source || source.outcome)
    return { answer: source?.outcome?.text ?? null, usage: { calls: 0, tokens: 0 } };
  const result = await abridgeConversation(source.transcript, code, ctx);
  const outcome = result.answer && (await saveAbridgement(db, source, result.answer.passages));
  return { answer: outcome?.text ?? null, usage: result.usage };
}

/**
 * Where each abridged transcript is read: in the writing step of its conversation's main theme,
 * or, when that theme is not written, in the first chapter. Every abridged conversation lands in
 * exactly one step. Keys are `theme:<id>` and `chapter:<id>`.
 */
export function abridgedHomes(
  spec: ReportV2Spec,
  abridgedConversationIds: readonly string[],
  chapterIds: readonly string[],
): Map<string, string[]> {
  const themeIds = new Set(spec.themes.map((t) => t.id));
  const convById = new Map(spec.conversations.map((c) => [c.id, c]));
  const homes = new Map<string, string[]>();
  for (const id of abridgedConversationIds) {
    const theme = convById.get(id)?.primaryThemeId;
    const key =
      theme && themeIds.has(theme)
        ? `theme:${theme}`
        : chapterIds[0] !== undefined
          ? `chapter:${chapterIds[0]}`
          : null;
    if (!key) continue;
    const list = homes.get(key);
    if (list) list.push(id);
    else homes.set(key, [id]);
  }
  return homes;
}
