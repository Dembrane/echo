/**
 * Generates the checked-in Front Door and Large Report v2.1 fixtures (spec 5.9):
 *   bun packages/reports/src/v2/fixture-cli.ts
 *
 * Pushes recorded propose/score/plan/prose answers through the production functions in order
 * (buildSkeleton -> deterministicCandidates + validateProposal -> aggregateLabels -> checkSignals
 * -> applyViews -> planChapters -> themeScope/chapterScope -> composeStory -> validateSpec ->
 * hydrateReportV2 -> toPublicArtifact). Throws if any recorded candidate fails its signal check
 * or if validateSpec fails.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildSkeleton } from "./build";
import { chapterScope, composeStory, kindScope, planChapters, themeScope } from "./compose";
import type {
  PublicReportV2Artifact,
  ReceiptKind,
  ReportV2Artifact,
  ReportV2Spec,
} from "./contract";
import {
  buildLargeExploreRecording,
  LARGE_REFERENCE_DATE,
  loadLargeSource,
} from "./fixtures/large-source";
import {
  buildMultiExploreRecording,
  loadMultiSource,
  MULTI_REFERENCE_DATE,
} from "./fixtures/multi-source";
import { hydrateReportV2 } from "./hydrate";
import { projectNodeId, sourceConversationNodeId, sourcePopcornNodeId, textKey } from "./keys";
import { toPublicArtifact, verifiedLive } from "./public";
import { aggregateLabels, checkSignals } from "./signal";
import type {
  Candidate,
  ComposeStory,
  LiveSnapshot,
  MeasuredCandidate,
  PlanAnswer,
  ProposeAnswer,
  ScoreAnswer,
  SourceConversation,
  SourcePopcorn,
  SourceSnapshot,
} from "./types";

type ProseBlocks = Parameters<ComposeStory>[2];

type LivePopcornEntry = LiveSnapshot["popcorns"] extends ReadonlyMap<string, infer V> ? V : never;
type LiveConversationEntry =
  LiveSnapshot["conversations"] extends ReadonlyMap<string, infer V> ? V : never;

export interface MutableLiveSnapshot {
  popcorns: Map<string, LivePopcornEntry>;
  conversations: Map<string, LiveConversationEntry>;
}

import { validateSpec } from "./validate";
import { applyViews, deterministicCandidates, validateProposal } from "./views";

/** Fixed build timestamp so regenerated fixture files are byte-identical across runs. */
export const FRONT_DOOR_REFERENCE_DATE = "2026-12-01T12:00:00.000Z";

const frontDoorUuid5 = (kind: string) =>
  Bun.randomUUIDv5(`dembrane:sample:front-door:${kind}`, "url");

export const FRONT_DOOR_PROJECT_ID = frontDoorUuid5("project");
export const frontDoorConversationDbId = (key: string) => frontDoorUuid5(`conversation:${key}`);

interface SampleConversationRow {
  readonly key: string;
  readonly days_ago: number;
  readonly hour: number;
  readonly title: string;
  readonly summary: string;
  readonly popcorns: readonly {
    readonly kind: ReceiptKind;
    readonly phrase: string;
    readonly quote: string;
  }[];
}

interface SampleProjectRow {
  readonly project: string;
  readonly description: string;
  readonly language: string;
}

export interface ExploreRecording {
  readonly usage: { calls: number; tokens: number };
  /** The designed themes (decision 1A). Codes in none are none of the above. Absent: the even cut. */
  readonly themes?: readonly { readonly label: string; readonly codes: readonly string[] }[];
  readonly propose: ProposeAnswer;
  readonly scores: ScoreAnswer[];
  readonly plan: PlanAnswer;
  readonly prose: {
    readonly themes: Record<string, { title: string; lead: string; synthesis: string }>;
    readonly chapters: Record<string, { title: string; body: string }>;
    /** Optional: a recording without it leaves every kind summary empty. */
    readonly kinds?: Partial<Record<ReceiptKind, { lead: string; synthesis: string }>>;
  };
}

const samplesDir = path.resolve(import.meta.dir, "../../../samples/fixtures/front-door");
const frontDoorExplorePath = path.resolve(import.meta.dir, "fixtures/front-door-explore.json");
const frontDoorOutPath = path.resolve(import.meta.dir, "fixtures/front-door.ts");
const largeOutPath = path.resolve(import.meta.dir, "fixtures/large.ts");
const multiOutPath = path.resolve(import.meta.dir, "fixtures/multi.ts");

/** A conversation whose participant has not reviewed anything yet: host text, every Popcorn pending. */
const FRONT_DOOR_UNREVIEWED = new Set(["housing"]);
/** Conversations part reviewed: these Popcorns (1-based, by importance) are still pending. */
const FRONT_DOOR_PENDING: Readonly<Record<string, readonly number[]>> = {
  startup: [3],
  museum: [4],
};

/** Loads the Front Door sample conversations into a `SourceSnapshot`. */
export function loadFrontDoorSource(): SourceSnapshot {
  const project = JSON.parse(
    readFileSync(path.join(samplesDir, "project.json"), "utf8"),
  ) as SampleProjectRow;
  const rows = JSON.parse(
    readFileSync(path.join(samplesDir, "conversations.json"), "utf8"),
  ) as SampleConversationRow[];

  const refMs = Date.parse(FRONT_DOOR_REFERENCE_DATE);
  const conversations: SourceConversation[] = [];
  const popcorns: SourcePopcorn[] = [];

  for (const row of rows) {
    const dbId = frontDoorConversationDbId(row.key);
    const ts = new Date(refMs - row.days_ago * 86_400_000);
    ts.setUTCHours(row.hour, 0, 0, 0);
    const iso = ts.toISOString();

    conversations.push({
      conversationId: dbId,
      createdAt: iso,
      recordedAt: iso,
      title: row.title,
      summary: row.summary,
      provenance: FRONT_DOOR_UNREVIEWED.has(row.key) ? "host" : "verified",
      tags: [],
      demographics: [],
    });

    row.popcorns.forEach((p, idx) => {
      popcorns.push({
        popcornId: `p${idx + 1}`,
        conversationId: dbId,
        kind: p.kind,
        phrase: p.phrase,
        quote: p.quote,
        rev: 1,
        importanceRank: idx + 1,
        verified:
          !FRONT_DOOR_UNREVIEWED.has(row.key) && !FRONT_DOOR_PENDING[row.key]?.includes(idx + 1),
      });
    });
  }

  return {
    projectId: FRONT_DOOR_PROJECT_ID,
    projectName: project.project,
    verifyEnabled: true,
    projectContext: project.description,
    language: project.language,
    conversations,
    popcorns,
    capped: false,
  };
}

/** Builds a matching `LiveSnapshot` from a `SourceSnapshot` (same ids as `buildSkeleton`). */
export function liveSnapshotFromSource(source: SourceSnapshot): MutableLiveSnapshot {
  const convNodeIdByDbId = new Map<string, string>();
  const conversations = new Map<string, LiveConversationEntry>();

  for (const c of source.conversations) {
    const nodeId = sourceConversationNodeId(source, c);
    convNodeIdByDbId.set(c.conversationId, nodeId);
    conversations.set(nodeId, {
      dbId: c.conversationId,
      title: c.title,
      summary: c.summary,
      provenance: c.provenance,
      textKey: textKey(c.title, c.summary),
      tags: [...c.tags],
      demographics: c.demographics.map((d) => ({ ...d })),
      createdAt: c.createdAt,
      recordedAt: c.recordedAt,
      ...(source.projects ? { projectId: projectNodeId(c.projectId ?? source.projectId) } : {}),
    });
  }

  const popcorns = new Map<string, LivePopcornEntry>();
  for (const p of source.popcorns) {
    const convNodeId = convNodeIdByDbId.get(p.conversationId);
    if (!convNodeId) continue;
    const nodeId = sourcePopcornNodeId(source, p);
    popcorns.set(nodeId, {
      conversationId: convNodeId,
      kind: p.kind,
      phrase: p.phrase,
      quote: p.quote,
      rev: p.rev,
      importanceRank: p.importanceRank,
      verified: p.verified,
    });
  }

  return { popcorns, conversations };
}

/** The recorded Front Door explore answers. */
export function loadFrontDoorRecording(): ExploreRecording {
  return JSON.parse(readFileSync(frontDoorExplorePath, "utf8")) as ExploreRecording;
}

/** The skeleton with the recording's designed themes, as `generateReportV2Workflow` rebuilds it. */
export function skeletonFromRecording(
  source: SourceSnapshot,
  recording: Pick<ExploreRecording, "themes">,
  now: string,
): ReportV2Spec {
  const cut = buildSkeleton(source, null, now);
  if (!recording.themes) return cut;
  const idOf = new Map(cut.popcorns.map((p) => [p.code, p.id]));
  const groups = recording.themes.map((t) => ({
    title: t.label,
    ids: t.codes.map((code) => idOf.get(code)).filter((id): id is string => id !== undefined),
  }));
  return buildSkeleton(source, null, now, groups);
}

/**
 * Runs the full production pipeline over `source` and recorded explore answers.
 * Throws if any candidate fails its signal check or if `validateSpec` fails.
 */
export function buildFromExploreRecording(
  source: SourceSnapshot,
  recording: ExploreRecording,
  now: string,
  /** False: candidates that do not hold are left out of the views instead of failing the build. */
  strict = true,
): {
  spec: ReportV2Spec;
  artifact: ReportV2Artifact;
  publicArtifact: PublicReportV2Artifact;
} {
  const skeleton = skeletonFromRecording(source, recording, now);

  const deterministic = deterministicCandidates(skeleton, source);
  const proposal = validateProposal(skeleton, source, recording.propose);
  const allCandidates: Candidate[] = [...deterministic, ...proposal.candidates];

  const measuredCandidates = allCandidates.filter(
    (c): c is MeasuredCandidate =>
      c.type === "scale" || c.type === "triangle" || c.type === "categories",
  );
  const values = aggregateLabels(skeleton, measuredCandidates, recording.scores);
  const checked = checkSignals(skeleton, source, allCandidates, values);

  const failed = checked.filter((c) => !c.signal.holds);
  if (strict && failed.length > 0) {
    const summary = failed
      .map(
        (f) =>
          `${f.candidate.key} (${f.candidate.type}): ${f.signal.metric}=${f.signal.value} ${JSON.stringify(f.signal.metrics)}`,
      )
      .join("; ");
    throw new Error(`Recorded candidate(s) failed signal check: ${summary}`);
  }

  const applied = applyViews(skeleton, checked);
  const withUsage: ReportV2Spec = {
    ...applied,
    host: {
      ...applied.host,
      conversationIds: applied.host.conversationIds,
      explore: {
        candidates: applied.host.explore.candidates,
        usage: { ...recording.usage },
      },
    },
  };

  const bridges = allCandidates.filter(
    (c): c is Extract<Candidate, { type: "bridge" }> => c.type === "bridge",
  );
  const chapters = planChapters(withUsage, source, recording.plan, {
    bridges,
    spotlights: proposal.spotlights,
  });

  type ThemeProseVal = ProseBlocks["themes"] extends ReadonlyMap<string, infer V> ? V : never;
  type ChapterProseVal = ProseBlocks["chapters"] extends ReadonlyMap<string, infer V> ? V : never;

  const themeProse = new Map<string, ThemeProseVal>();
  for (const t of withUsage.themes) {
    const raw = recording.prose.themes[t.id];
    if (!raw) continue;
    const scope = themeScope(withUsage, source, t.id);
    themeProse.set(t.id, { ...raw, scope });
  }

  const chapterProse = new Map<string, ChapterProseVal>();
  for (const ch of chapters) {
    const raw = recording.prose.chapters[ch.id];
    if (!raw) continue;
    const scope = chapterScope(withUsage, source, ch);
    chapterProse.set(ch.id, { ...raw, scope });
  }

  type KindProseVal = ProseBlocks["kinds"] extends ReadonlyMap<string, infer V> ? V : never;
  const kindProse = new Map<ReceiptKind, KindProseVal>();
  for (const k of withUsage.kindSummaries) {
    const raw = recording.prose.kinds?.[k.kind];
    if (!raw) continue;
    kindProse.set(k.kind, { ...raw, scope: kindScope(withUsage, source, k.kind) });
  }

  const spec = composeStory(withUsage, chapters, {
    themes: themeProse,
    chapters: chapterProse,
    kinds: kindProse,
  });

  const validation = validateSpec(spec);
  if (!validation.ok) {
    throw new Error(`Fixture spec failed validateSpec: ${validation.errors.join("; ")}`);
  }

  const live = liveSnapshotFromSource(source);
  const hydrated = hydrateReportV2(spec, live);
  const publicArtifact = toPublicArtifact(hydrateReportV2(spec, verifiedLive(live)).artifact);

  return { spec, artifact: hydrated.artifact, publicArtifact };
}

/** Builds the Front Door spec, hydrated host artifact and public projection. */
export function buildFrontDoorFixtures(): {
  spec: ReportV2Spec;
  artifact: ReportV2Artifact;
  publicArtifact: PublicReportV2Artifact;
} {
  const source = loadFrontDoorSource();
  const recording = loadFrontDoorRecording();
  return buildFromExploreRecording(source, recording, FRONT_DOOR_REFERENCE_DATE);
}

/** Builds the synthetic Large spec, hydrated host artifact and public projection. */
export function buildLargeFixtures(): {
  spec: ReportV2Spec;
  artifact: ReportV2Artifact;
  publicArtifact: PublicReportV2Artifact;
} {
  const source = loadLargeSource();
  const recording = buildLargeExploreRecording();
  return buildFromExploreRecording(source, recording, LARGE_REFERENCE_DATE);
}

/** Builds the made-up three-project fixture (decision B): library, park and school. */
export function buildMultiFixtures(): {
  spec: ReportV2Spec;
  artifact: ReportV2Artifact;
  publicArtifact: PublicReportV2Artifact;
} {
  return buildFromExploreRecording(
    loadMultiSource(),
    buildMultiExploreRecording(),
    MULTI_REFERENCE_DATE,
    false,
  );
}

const NL = String.fromCharCode(10);

/** One line per group keeps thousands of numeric edge tuples out of fixture diffs. */
function fixtureText(value: ReportV2Spec | ReportV2Artifact | PublicReportV2Artifact): string {
  const { subsetTrees, ...body } = value;
  const text = JSON.stringify(body, null, 2);
  if (!subsetTrees) return text;
  const rows = Object.entries(subsetTrees).map(
    ([id, tree]) => `    ${JSON.stringify(id)}: ${JSON.stringify(tree)}`,
  );
  return `${text.slice(0, -2)},\n  "subsetTrees": {\n${rows.join(",\n")}\n  }\n}`;
}

/** Renders `fixtures/front-door.ts` as deterministic TypeScript importing only `"../contract"`. */
export function renderFrontDoorFixture(): string {
  const { spec, artifact, publicArtifact } = buildFrontDoorFixtures();
  return [
    "// Generated by packages/reports/src/v2/fixture-cli.ts from the Front Door sample conversations",
    "// and fixtures/front-door-explore.json. Do not edit by hand; re-run fixture-cli.ts to update.",
    'import type { PublicReportV2Artifact, ReportV2Artifact, ReportV2Spec } from "../contract";',
    "",
    `export const frontDoorSpec: ReportV2Spec = ${fixtureText(spec)};`,
    "",
    `export const frontDoorArtifact: ReportV2Artifact = ${fixtureText(artifact)};`,
    "",
    `export const frontDoorPublicArtifact: PublicReportV2Artifact = ${fixtureText(publicArtifact)};`,
    "",
  ].join(NL);
}

/** Renders `fixtures/large.ts` as deterministic TypeScript importing only `"../contract"`. */
export function renderLargeFixture(): string {
  const { spec, artifact, publicArtifact } = buildLargeFixtures();
  return [
    "// Generated by packages/reports/src/v2/fixture-cli.ts from fixtures/large-source.ts.",
    "// SYNTHETIC DATA: all 18 conversations, 120 Popcorns, tags and demographics are synthetic.",
    "// Do not edit by hand; re-run fixture-cli.ts to update.",
    'import type { PublicReportV2Artifact, ReportV2Artifact, ReportV2Spec } from "../contract";',
    "",
    `export const largeSpec: ReportV2Spec = ${fixtureText(spec)};`,
    "",
    `export const largeArtifact: ReportV2Artifact = ${fixtureText(artifact)};`,
    "",
    `export const largePublicArtifact: PublicReportV2Artifact = ${fixtureText(publicArtifact)};`,
    "",
  ].join(NL);
}

/** Renders `fixtures/multi.ts`: the host artifact only, since a map of several projects is never public. */
export function renderMultiFixture(): string {
  const { spec, artifact } = buildMultiFixtures();
  return [
    "// Generated by packages/reports/src/v2/fixture-cli.ts from fixtures/multi-source.ts.",
    "// MADE-UP DATA: three invented projects (a library, a park and a school), six conversations each.",
    "// Do not edit by hand; re-run fixture-cli.ts to update.",
    'import type { ReportV2Artifact, ReportV2Spec } from "../contract";',
    "",
    `export const multiSpec: ReportV2Spec = ${fixtureText(spec)};`,
    "",
    `export const multiArtifact: ReportV2Artifact = ${fixtureText(artifact)};`,
    "",
  ].join(NL);
}

if (import.meta.main) {
  const frontDoor = buildFrontDoorFixtures();
  const frontDoorTs = renderFrontDoorFixture();
  writeFileSync(frontDoorOutPath, frontDoorTs, "utf8");
  process.stdout.write(
    `wrote ${path.relative(process.cwd(), frontDoorOutPath)} (spec ${JSON.stringify(frontDoor.spec).length} bytes, ${frontDoor.spec.views.length} views, ${frontDoor.spec.chapters.length} chapters)\n`,
  );

  const large = buildLargeFixtures();
  const largeTs = renderLargeFixture();
  writeFileSync(largeOutPath, largeTs, "utf8");
  process.stdout.write(
    `wrote ${path.relative(process.cwd(), largeOutPath)} (spec ${JSON.stringify(large.spec).length} bytes, ${large.spec.views.length} views, ${large.spec.chapters.length} chapters)\n`,
  );

  const multi = buildMultiFixtures();
  writeFileSync(multiOutPath, renderMultiFixture(), "utf8");
  process.stdout.write(
    `wrote ${path.relative(process.cwd(), multiOutPath)} (spec ${JSON.stringify(multi.spec).length} bytes, ${multi.spec.views.length} views, ${multi.spec.chapters.length} chapters)\n`,
  );
}
