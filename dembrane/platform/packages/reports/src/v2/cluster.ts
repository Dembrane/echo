/**
 * Model-designed clusters of Popcorns (decision 1A): single-subject, mutually exclusive, with a
 * "none of the above" bucket, discovered and revised in rounds. One function serves every
 * grouping scheme ("themes", "narratives"); only the scheme text differs.
 *
 * Round 1 discovers clusters (pro model), every round sorts the Popcorns into them in batches
 * (fast model), and the next round revises while a problem remains (see `clusterProblems`). Rounds
 * do not always improve, so the round with the lowest penalty wins, not the last one. A map of more
 * than CLUSTER_SAMPLE_MAX Popcorns designs its clusters on a sample spread across projects and
 * conversations, then sorts every Popcorn into the winning clusters once.
 */
import { dataBlock } from "@dembrane/analysis";
import { z } from "zod";
import { type ReceiptKind, THEME_MAX } from "./contract";
import { callModel, type ExploreContext, toResponseSchema, type UsageDelta } from "./explore";

export const CLUSTER_SCHEMES = {
  themes: "a theme is one subject people talked about. Theme labels are 1 to 4 words",
  narratives:
    'a narrative is one storyline that runs through what people said: one situation and the direction it is moving in. Its label is a short sentence of at most 8 words with one subject and one verb, for example "Evening buses stop serving the night shift". A narrative is not a topic: "Buses" is a topic, "Bus routes move away from the old town" is a narrative',
} as const;
export type ClusterScheme = keyof typeof CLUSTER_SCHEMES;

/** Below this many Popcorns the report keeps the even cut: 4 clusters of 3 or more need room. */
export const CLUSTER_MIN_POPCORNS = 24;
export const CLUSTER_ROUNDS = 4;
/** The rounds design on at most this many Popcorns; a bigger map is sorted once at the end. */
export const CLUSTER_SAMPLE_MAX = 600;
/**
 * No revise round starts after this much model time. Durations are measured inside the steps,
 * so a replay takes the same branches. Worst case: the budget plus one round (2.5 minutes of
 * design, five assign waves of 1 minute for 600 Popcorns), 11.5 minutes; then on a map of 3,000
 * the final sort, 86 batches in 22 waves of 1 minute: 33.5 minutes.
 */
export const CLUSTER_BUDGET_MS = 4 * 60_000;
const ASSIGN_BATCH = 35;
const ASSIGN_CONCURRENCY = 4;
const MAX_SHARE = 0.25;
const MIN_MEMBERS = 3;
const MAX_NONE_SHARE = 0.12;
/** A best round that still leaves more than this in none of the above is not used. */
const MAX_NONE_KEPT = 1 / 3;
const LABEL_MAX = 80;

const DESIGN_TIMEOUT_MS = 120_000;
const ASSIGN_TIMEOUT_MS = 45_000;
const DESIGN_STEP = { retriesAllowed: false, timeoutMS: DESIGN_TIMEOUT_MS + 30_000 } as const;
const ASSIGN_STEP = { retriesAllowed: false, timeoutMS: ASSIGN_TIMEOUT_MS + 15_000 } as const;

export interface ClusterItem {
  /** Node id: conversation and Popcorn together, since Popcorn ids repeat across conversations. */
  readonly id: string;
  /** The spec code the model sees ("03.2"). */
  readonly code: string;
  readonly kind: ReceiptKind;
  readonly phrase: string;
  /** For the sample of a big map: it is spread across projects, then conversations. */
  readonly conversationId?: string;
  readonly projectId?: string;
}

export interface ClusterDraft {
  readonly label: string;
  readonly definition: string;
}

export interface ClusterRound {
  readonly clusters: readonly ClusterDraft[];
  /** Per item, in input order: a cluster index, or -1 for none of the above. */
  readonly assignment: readonly number[];
}

export interface ClusterResult {
  /** Largest first, at most THEME_MAX, none empty. */
  readonly clusters: readonly (ClusterDraft & { readonly ids: readonly string[] })[];
  readonly none: readonly string[];
  /** The round that won, from 1. */
  readonly round: number;
}

export type RunStep = <R>(
  name: string,
  fn: () => Promise<R>,
  opts?: { readonly retriesAllowed: boolean; readonly timeoutMS: number },
) => Promise<R>;

// ponytail: English joining words only; add the report languages' "and"/"versus" when labels are written in them.
const JOIN = /\band\b|&|\/|\+|,|\bversus\b|\bvs\.?(?=\s|$)|\bplus\b/i;

/** True when a label names two things ("Buses and trains", "Parks / libraries", "A, B"). */
export function joinsTwoSubjects(label: string): boolean {
  return JOIN.test(label);
}

function sizesOf(round: ClusterRound): number[] {
  const sizes = round.clusters.map(() => 0);
  for (const a of round.assignment) if (a >= 0) sizes[a] = (sizes[a] ?? 0) + 1;
  return sizes;
}

/**
 * What the next round must fix: a label that joins two subjects, a cluster over a quarter of the
 * map, a cluster under three Popcorns, or more than 12% of Popcorns left in none of the above.
 */
export function clusterProblems(round: ClusterRound): string[] {
  const n = round.assignment.length;
  const sizes = sizesOf(round);
  const none = round.assignment.filter((a) => a < 0).length;
  const problems: string[] = [];
  round.clusters.forEach((c, i) => {
    const size = sizes[i] ?? 0;
    if (joinsTwoSubjects(c.label)) {
      problems.push(`"${c.label}" joins two things. Make it singular or split it.`);
    }
    if (size > n * MAX_SHARE) {
      problems.push(
        `"${c.label}" holds ${size} of ${n}. Split it into singular clusters if it holds more than one concept.`,
      );
    }
    if (size < MIN_MEMBERS) {
      problems.push(`"${c.label}" holds only ${size}. Merge it into a neighbour or drop it.`);
    }
  });
  if (none > n * MAX_NONE_SHARE) {
    problems.push(
      `${none} of ${n} fit no cluster. Discover clusters for them if they share a concept; otherwise leave them in none of the above.`,
    );
  }
  return problems;
}

/** Popcorns not cleanly placed: members of a cluster with a problem, plus none of the above. */
export function roundPenalty(round: ClusterRound): number {
  const n = round.assignment.length;
  const sizes = sizesOf(round);
  let penalty = round.assignment.filter((a) => a < 0).length;
  round.clusters.forEach((c, i) => {
    const size = sizes[i] ?? 0;
    if (joinsTwoSubjects(c.label) || size > n * MAX_SHARE || size < MIN_MEMBERS) penalty += size;
  });
  return penalty;
}

/** Index of the round with the lowest penalty; the earlier round wins a tie. */
export function bestRound(rounds: readonly ClusterRound[]): number {
  let best = 0;
  for (let i = 1; i < rounds.length; i++) {
    const r = rounds[i];
    const b = rounds[best];
    if (r && b && roundPenalty(r) < roundPenalty(b)) best = i;
  }
  return best;
}

/** Largest cluster first (ties keep the model's order), empty ones dropped, at most THEME_MAX. */
export function finishRound(
  round: ClusterRound,
  items: readonly ClusterItem[],
): Omit<ClusterResult, "round"> {
  const members = round.clusters.map(() => [] as string[]);
  const none: string[] = [];
  round.assignment.forEach((a, i) => {
    const id = items[i]?.id;
    if (id === undefined) return;
    const list = a >= 0 ? members[a] : undefined;
    if (list) list.push(id);
    else none.push(id);
  });
  const ranked = round.clusters
    .map((c, i) => ({ ...c, ids: members[i] ?? [] }))
    .filter((c) => c.ids.length > 0)
    .map((c, order) => ({ c, order }))
    .sort((x, y) => y.c.ids.length - x.c.ids.length || x.order - y.order)
    .map(({ c }) => c);
  for (const dropped of ranked.slice(THEME_MAX)) none.push(...dropped.ids);
  return { clusters: ranked.slice(0, THEME_MAX), none };
}

/** Takes one item of each list per round, in list order. */
function interleave<T>(lists: readonly (readonly T[])[]): T[] {
  const out: T[] = [];
  const total = lists.reduce((n, l) => n + l.length, 0);
  for (let round = 0; out.length < total; round++) {
    for (const list of lists) {
      const item = list[round];
      if (item !== undefined) out.push(item);
    }
  }
  return out;
}

/**
 * At most CLUSTER_SAMPLE_MAX items, taken round-robin across projects and, within a project,
 * across its conversations, in input order. Deterministic, so a replay designs on the same sample.
 */
export function clusterSample(items: readonly ClusterItem[]): ClusterItem[] {
  if (items.length <= CLUSTER_SAMPLE_MAX) return [...items];
  const byProject = new Map<string, Map<string, number[]>>();
  items.forEach((item, i) => {
    const project = byProject.get(item.projectId ?? "") ?? new Map<string, number[]>();
    byProject.set(item.projectId ?? "", project);
    const key = item.conversationId ?? item.id;
    const list = project.get(key);
    if (list) list.push(i);
    else project.set(key, [i]);
  });
  const order = interleave([...byProject.values()].map((convs) => interleave([...convs.values()])));
  return order
    .slice(0, CLUSTER_SAMPLE_MAX)
    .sort((a, b) => a - b)
    .map((i) => items[i] as ClusterItem);
}

const RULES = `Rules for every cluster:
- Singular: one concept. The label names one thing. Never join two things: no "and", "&", "/", "plus", commas or "X versus Y" in a label.
- Mutually exclusive: no Popcorn could reasonably sit in two clusters. Definitions say what is in and what is out.
- Collectively exhaustive: together the clusters hold most Popcorns. Popcorns that fit none go to "none of the above"; that is allowed, but keep it small.
- The definition is one sentence that names the single concept, then "Not:" and the nearest thing that belongs in another cluster. No lists of examples.
- Plain language. Write labels and definitions in REPORT_LANGUAGE.`;

const ClustersSchema = z.object({
  clusters: z.array(z.object({ label: z.string(), definition: z.string() })),
});
const CLUSTERS_JSON_SCHEMA = toResponseSchema(ClustersSchema);

const listOf = (items: readonly ClusterItem[]) =>
  items.map((x) => `${x.code} [${x.kind}] ${x.phrase}`).join("\n");

function cleanClusters(raw: z.infer<typeof ClustersSchema> | null): ClusterDraft[] | null {
  if (!raw) return null;
  const out: ClusterDraft[] = [];
  for (const c of raw.clusters) {
    const label = c.label
      .replace(/[ \t]*[\u2014\u2013][ \t]*/g, ", ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, LABEL_MAX)
      .trim();
    if (label) out.push({ label, definition: c.definition.trim() });
  }
  return out.length >= 2 ? out.slice(0, THEME_MAX) : null;
}

/**
 * Designs clusters for `items` under `scheme` and sorts every item into one cluster or none of
 * the above. Every model call is a durable step (`<scheme>:discover`, `<scheme>:revise:<round>`,
 * `<scheme>:assign:<round>:<batch>`). `result` is null when round 1 fails, or the best round
 * has fewer than two clusters or leaves more than a third in none of the above; a later failed round ends the revising and the best earlier round stands.
 * `usage` counts every call, also those of discarded rounds.
 */
export async function clusterPopcorns(
  scheme: ClusterScheme,
  items: readonly ClusterItem[],
  ctx: ExploreContext,
  runStep: RunStep,
): Promise<{ result: ClusterResult | null; usage: UsageDelta }> {
  const usage = { calls: 0, tokens: 0 };
  let spentMs = 0;
  const timed =
    <T>(fn: () => Promise<T>) =>
    async () => {
      const started = Date.now();
      const out = await fn();
      return { out, ms: Date.now() - started };
    };
  const add = (u: UsageDelta) => {
    usage.calls += u.calls;
    usage.tokens += u.tokens;
  };
  const schemeLine = `In this scheme ${CLUSTER_SCHEMES[scheme]}.`;

  const design = async (name: string, system: string, user: string) => {
    const step = await runStep(
      `${scheme}:${name}`,
      timed(() =>
        callModel(ctx, {
          step: `${scheme}:${name}`,
          group: "multi_modal_pro",
          system,
          user: `${dataBlock("REPORT_LANGUAGE", ctx.language)}\n\n${user}`,
          schema: ClustersSchema,
          jsonSchema: CLUSTERS_JSON_SCHEMA,
          temperature: 0.2,
          timeoutMs: DESIGN_TIMEOUT_MS,
        }),
      ),
      DESIGN_STEP,
    ).catch((err: unknown) => {
      ctx.logger.warn({ err, reportId: ctx.reportId, step: name }, "report v2 cluster step failed");
      return null;
    });
    const res = step?.out ?? null;
    spentMs += step?.ms ?? DESIGN_STEP.timeoutMS;
    if (res) add(res.usage);
    return cleanClusters(res?.answer ?? null);
  };

  const sample = clusterSample(items);
  const assign = async (
    round: number | "all",
    clusters: readonly ClusterDraft[],
    list: readonly ClusterItem[],
  ) => {
    const ids = clusters.map((_, i) => `c${i + 1}`);
    const schema = z.object({
      items: z.array(z.object({ code: z.string(), cluster: z.enum([...ids, "none"]) })),
    });
    const jsonSchema = toResponseSchema(schema);
    const system = `Put each Popcorn in exactly one cluster, by its definition, or in "none" when no definition fits well. Do not stretch a definition to make a Popcorn fit.`;
    const header = `CLUSTERS\n${clusters.map((c, i) => `${ids[i]}: ${c.label}: ${c.definition}`).join("\n")}`;
    const batches: ClusterItem[][] = [];
    for (let i = 0; i < list.length; i += ASSIGN_BATCH) {
      batches.push(list.slice(i, i + ASSIGN_BATCH));
    }
    const answers: (z.infer<typeof schema> | null)[] = [];
    for (let start = 0; start < batches.length; start += ASSIGN_CONCURRENCY) {
      const wave = batches.slice(start, start + ASSIGN_CONCURRENCY);
      const settled = await Promise.allSettled(
        wave.map((batch, offset) => {
          const name = `${scheme}:assign:${round}:${start + offset}`;
          return runStep(
            name,
            timed(() =>
              callModel(ctx, {
                step: name,
                group: "text_fast",
                system,
                user: `${header}\n\nPOPCORNS\n${listOf(batch)}`,
                schema,
                jsonSchema,
                temperature: 0.1,
                timeoutMs: ASSIGN_TIMEOUT_MS,
                thinkingBudget: 0,
              }),
            ),
            ASSIGN_STEP,
          );
        }),
      );
      spentMs += Math.max(
        ...settled.map((s) => (s.status === "fulfilled" ? s.value.ms : ASSIGN_STEP.timeoutMS)),
      );
      for (const s of settled) {
        if (s.status === "fulfilled") {
          add(s.value.out.usage);
          answers.push(s.value.out.answer);
        } else {
          ctx.logger.warn({ err: s.reason, reportId: ctx.reportId }, "report v2 assign failed");
          answers.push(null);
        }
      }
    }
    // A failed batch voids the round: its Popcorns must not fall into none of the above.
    if (answers.some((a) => a === null)) return null;
    const byCode = new Map<string, number>();
    for (const a of answers) {
      for (const x of a?.items ?? []) {
        byCode.set(x.code.trim(), x.cluster === "none" ? -1 : ids.indexOf(x.cluster));
      }
    }
    return list.map((x) => byCode.get(x.code) ?? -1);
  };

  const rounds: ClusterRound[] = [];
  let clusters = await design(
    "discover",
    `You design clusters for a map of Popcorns (short points from conversations). ${schemeLine} Propose 4 to ${THEME_MAX} clusters.\n${RULES}`,
    `POPCORNS\n${listOf(sample)}`,
  );
  for (let round = 1; clusters && round <= CLUSTER_ROUNDS; round++) {
    const assignment = await assign(round, clusters, sample);
    if (!assignment) break;
    const current: ClusterRound = { clusters, assignment };
    rounds.push(current);
    const problems = clusterProblems(current);
    if (problems.length === 0 || round === CLUSTER_ROUNDS || spentMs > CLUSTER_BUDGET_MS) break;

    const members = clusters
      .map(
        (c, i) =>
          `${c.label}: ${c.definition}\n${listOf(sample.filter((_, j) => assignment[j] === i).slice(0, 12))}`,
      )
      .join("\n\n");
    clusters = await design(
      `revise:${round + 1}`,
      `You revise clusters for a map of Popcorns. ${schemeLine} Fix the listed problems and return the full new set of clusters (at most ${THEME_MAX}).\n${RULES}`,
      `PROBLEMS\n${problems.join("\n")}\n\nCURRENT CLUSTERS (with up to 12 members each)\n${members}\n\nNONE OF THE ABOVE\n${listOf(sample.filter((_, j) => assignment[j] === -1))}`,
    );
  }

  if (rounds.length === 0) return { result: null, usage };
  const best = bestRound(rounds);
  let winner = rounds[best] as ClusterRound;
  if (sample.length < items.length) {
    // Every Popcorn into the winning clusters, once. A failed batch leaves the even cut.
    const assignment = await assign("all", winner.clusters, items);
    if (!assignment) return { result: null, usage };
    winner = { clusters: winner.clusters, assignment };
  }
  const finished = finishRound(winner, items);
  if (finished.clusters.length < 2 || finished.none.length > items.length * MAX_NONE_KEPT) {
    return { result: null, usage };
  }
  return { result: { ...finished, round: best + 1 }, usage };
}
