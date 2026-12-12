/**
 * Deterministic Report v2.1 skeleton builder (spec 3.4, 4.2).
 *
 * Produces a complete, valid `ReportV2Spec` from a `SourceSnapshot` and optional embeddings,
 * with no participant text, no AI-written prose and only the four base views.
 */

import { buildChapters } from "./chapters";
import {
  RECEIPT_KINDS,
  type ReceiptKind,
  type ReportV2Spec,
  SPEC_VERSION,
  type SpecConversation,
  type SpecPopcorn,
  type ViewSpec,
} from "./contract";
import {
  buildTreeGeometry,
  computeEchoes,
  computeSimilarConversations,
  meanVector,
} from "./geometry";
import { projectNodeId, sourceConversationNodeId, sourcePopcornNodeId, textKey } from "./keys";
import { type LexicalDocument, lexicalVectors, normaliseVector } from "./lexical";
import { buildSubsetTrees } from "./subset-trees";
import { buildThemes, themesFromGroups } from "./themes";
import type { BuildSkeleton, EmbeddingTexts, SourceConversation, SourcePopcorn } from "./types";

const conversationText = (title: string, summary: string | null): string =>
  `${title}
${summary ?? ""}`;

const sortConversations = (conversations: readonly SourceConversation[]): SourceConversation[] =>
  [...conversations].sort(
    (a, b) =>
      (a.recordedAt < b.recordedAt ? -1 : a.recordedAt > b.recordedAt ? 1 : 0) ||
      (a.conversationId < b.conversationId ? -1 : a.conversationId > b.conversationId ? 1 : 0),
  );

const sortPopcornsInConversation = (popcorns: readonly SourcePopcorn[]): SourcePopcorn[] =>
  [...popcorns].sort((a, b) => {
    const ra = a.importanceRank ?? Number.MAX_SAFE_INTEGER;
    const rb = b.importanceRank ?? Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return a.popcornId < b.popcornId ? -1 : a.popcornId > b.popcornId ? 1 : 0;
  });

/**
 * Lists the distinct texts that need an embedding vector: each distinct Popcorn phrase,
 * plus `title + "
" + summary` for each conversation that has no Popcorns.
 */
export const embeddingTexts: EmbeddingTexts = (source) => {
  const seen = new Set<string>();
  const texts: string[] = [];
  const add = (text: string) => {
    if (seen.has(text)) return;
    seen.add(text);
    texts.push(text);
  };

  const convs = sortConversations(source.conversations);
  const popcornsByConv = new Map<string, SourcePopcorn[]>();
  for (const p of source.popcorns) {
    const list = popcornsByConv.get(p.conversationId);
    if (list) list.push(p);
    else popcornsByConv.set(p.conversationId, [p]);
  }

  for (const conv of convs) {
    const list = sortPopcornsInConversation(popcornsByConv.get(conv.conversationId) ?? []);
    for (const p of list) add(p.phrase);
  }
  for (const conv of convs) {
    if ((popcornsByConv.get(conv.conversationId)?.length ?? 0) === 0) {
      add(conversationText(conv.title, conv.summary));
    }
  }

  return texts;
};

/**
 * Builds the deterministic Report v2.1 spec: codes, node ids, vectors (embeddings when
 * complete, otherwise lexical), spanning trees, echoes, similar conversations, themes,
 * base views, deterministic chapters and host mapping. Themes are cut from the Popcorn tree,
 * unless `themeGroups` (the model's clusters) are given; Popcorns in none of them get no theme.
 */
export const buildSkeleton: BuildSkeleton = (source, embeddings, now, themeGroups) => {
  const sortedConvs = sortConversations(source.conversations);
  const popcornsByDbConv = new Map<string, SourcePopcorn[]>();
  for (const p of source.popcorns) {
    const list = popcornsByDbConv.get(p.conversationId);
    if (list) list.push(p);
    else popcornsByDbConv.set(p.conversationId, [p]);
  }

  // Assign deterministic node ids and human codes (01.., 01.1..).
  const convEntries = sortedConvs.map((conv, i) => {
    const id = sourceConversationNodeId(source, conv);
    const code = String(i + 1).padStart(2, "0");
    const rawPopcorns = sortPopcornsInConversation(popcornsByDbConv.get(conv.conversationId) ?? []);
    const popcorns = rawPopcorns.map((p, j) => ({
      source: p,
      id: sourcePopcornNodeId(source, p),
      code: `${code}.${j + 1}`,
      conversationNodeId: id,
    }));
    return { source: conv, id, code, popcorns };
  });

  const allPopcornEntries = convEntries.flatMap((c) => c.popcorns);
  const convByNodeId = new Map(convEntries.map((c) => [c.id, c]));

  // All-or-nothing embeddings check.
  const requiredTexts = embeddingTexts(source);
  const hasCompleteEmbeddings =
    embeddings !== null &&
    requiredTexts.every((text) => {
      const vec = embeddings.get(text);
      return vec !== undefined && vec.length > 0;
    });

  const vectorSource: "embedding" | "lexical" = hasCompleteEmbeddings ? "embedding" : "lexical";

  // Build unit-length vectors for every Popcorn and every Popcorn-less Conversation.
  const popcornVectors = new Map<string, number[]>();
  const emptyConvVectors = new Map<string, number[]>();

  if (hasCompleteEmbeddings && embeddings) {
    for (const p of allPopcornEntries) {
      const vec = embeddings.get(p.source.phrase) ?? [];
      popcornVectors.set(p.id, normaliseVector(vec));
    }
    for (const c of convEntries) {
      if (c.popcorns.length === 0) {
        const vec = embeddings.get(conversationText(c.source.title, c.source.summary)) ?? [];
        emptyConvVectors.set(c.id, normaliseVector(vec));
      }
    }
  } else {
    const docs: LexicalDocument[] = [];
    const docKeys: { kind: "popcorn" | "conv"; id: string }[] = [];

    for (const p of allPopcornEntries) {
      const conv = convByNodeId.get(p.conversationNodeId);
      const convContext = conv ? conversationText(conv.source.title, conv.source.summary) : "";
      docs.push({
        parts: [
          { text: p.source.phrase, weight: 1 },
          { text: convContext, weight: 0.3 },
        ],
      });
      docKeys.push({ kind: "popcorn", id: p.id });
    }
    for (const c of convEntries) {
      if (c.popcorns.length === 0) {
        docs.push({
          parts: [{ text: conversationText(c.source.title, c.source.summary), weight: 1 }],
        });
        docKeys.push({ kind: "conv", id: c.id });
      }
    }

    const computed = lexicalVectors(docs);
    for (let i = 0; i < docKeys.length; i++) {
      const key = docKeys[i];
      const vec = computed[i] ?? [];
      if (!key) continue;
      if (key.kind === "popcorn") popcornVectors.set(key.id, vec);
      else emptyConvVectors.set(key.id, vec);
    }
  }

  // Conversation vectors: normalised mean of their Popcorns, or own vector when none.
  const convVectors = new Map<string, number[]>();
  for (const c of convEntries) {
    if (c.popcorns.length > 0) {
      const memberVecs = c.popcorns.map((p) => popcornVectors.get(p.id) ?? []);
      convVectors.set(c.id, meanVector(memberVecs));
    } else {
      convVectors.set(c.id, emptyConvVectors.get(c.id) ?? []);
    }
  }

  // Spanning trees, centres, echoes, and similar conversations.
  const popcornGeo = buildTreeGeometry(
    allPopcornEntries.map((p) => ({ id: p.id, vector: popcornVectors.get(p.id) ?? [] })),
  );
  const convGeo = buildTreeGeometry(
    convEntries.map((c) => ({ id: c.id, vector: convVectors.get(c.id) ?? [] })),
  );
  const echoes = computeEchoes(
    allPopcornEntries.map((p) => ({
      id: p.id,
      conversationId: p.conversationNodeId,
      vector: popcornVectors.get(p.id) ?? [],
    })),
    4,
  );
  const similarConvs = computeSimilarConversations(
    convEntries.map((c) => ({ id: c.id, vector: convVectors.get(c.id) ?? [] })),
    3,
  );

  // Themes from the model's clusters, or from even cuts of the Popcorn tree.
  const themeInput = {
    sortedPopcornIds: popcornGeo.sortedIds,
    edges: popcornGeo.edges,
    popcorns: allPopcornEntries.map((p) => ({
      id: p.id,
      code: p.code,
      conversationId: p.conversationNodeId,
      phrase: p.source.phrase,
      vector: popcornVectors.get(p.id) ?? [],
    })),
    conversations: convEntries.map((c) => ({
      id: c.id,
      code: c.code,
      popcornIds: c.popcorns.map((p) => p.id),
      vector: convVectors.get(c.id) ?? [],
    })),
  };
  const themeResult = themeGroups
    ? themesFromGroups(themeGroups, themeInput)
    : buildThemes(themeInput);

  // Build SpecPopcorn and SpecConversation arrays (no participant text).
  const popcorns: SpecPopcorn[] = allPopcornEntries.map((p) => ({
    id: p.id,
    code: p.code,
    conversationId: p.conversationNodeId,
    rev: p.source.rev,
    themeId: themeResult.popcornTheme.get(p.id) ?? null,
    mstNeighbors: popcornGeo.neighbors.get(p.id) ?? [],
    echoes: echoes.get(p.id) ?? [],
  }));

  // Decision B: a report of 2+ projects names them P1 (its own), P2, ... in the order given.
  const projects = (source.projects ?? []).map((pr, i) => ({
    id: projectNodeId(pr.id),
    dbId: pr.id,
    code: `P${i + 1}`,
    name: pr.name.slice(0, 200),
  }));
  const projectNodeOf = new Map(projects.map((pr) => [pr.dbId, pr.id]));

  const conversations: SpecConversation[] = convEntries.map((c) => {
    const themeIds = themeResult.conversationThemes.get(c.id) ?? ["t1"];
    const projectId = projectNodeOf.get(c.source.projectId ?? source.projectId);
    return {
      id: c.id,
      code: c.code,
      ...(projectId ? { projectId } : {}),
      textKey: textKey(c.source.title, c.source.summary),
      popcornIds: c.popcorns.map((p) => p.id),
      themeIds,
      primaryThemeId: themeIds[0] ?? "t1",
      mstNeighbors: convGeo.neighbors.get(c.id) ?? [],
      similar: similarConvs.get(c.id) ?? [],
    };
  });

  // Base views: mst tree, themes grid, kinds grid, conversations frames.
  const popcornKinds = new Map<string, ReceiptKind>(
    allPopcornEntries.map((p) => [p.id, p.source.kind]),
  );
  const presentKindsSet = new Set<ReceiptKind>(allPopcornEntries.map((p) => p.source.kind));
  const kindsOrder: ReceiptKind[] = RECEIPT_KINDS.filter((k) => presentKindsSet.has(k));

  const views: ViewSpec[] = [
    {
      id: "mst",
      type: "tree",
      title: null,
      origin: "base",
      entityModes:
        projects.length > 1
          ? ["popcorns", "conversations", "both", "projects"]
          : ["popcorns", "conversations", "both"],
    },
    {
      id: "themes",
      type: "grid",
      title: null,
      origin: "base",
      entityModes: ["popcorns", "conversations", "both"],
      x: { kind: "group", by: "theme", order: themeResult.themes.map((t) => t.id) },
    },
    {
      id: "kinds",
      type: "grid",
      title: null,
      origin: "base",
      entityModes: ["popcorns"],
      x: { kind: "group", by: "kind", order: kindsOrder },
    },
    {
      id: "conversations",
      type: "frames",
      title: null,
      origin: "base",
      entityModes: ["popcorns", "conversations", "both"],
      order: conversations.map((c) => c.id),
    },
  ];
  if (projects.length > 1) {
    views.push({
      id: "projects",
      type: "grid",
      title: null,
      origin: "base",
      entityModes: ["popcorns", "conversations", "both"],
      x: { kind: "group", by: "project", order: projects.map((pr) => pr.id) },
    });
  }

  const chapters = buildChapters({
    popcorns,
    popcornKinds,
    conversations,
    themes: themeResult.themes,
    rootId: popcornGeo.rootId,
  });

  const hostConversationIds: Record<string, string> = {};
  for (const c of convEntries) {
    hostConversationIds[c.id] = c.source.conversationId;
  }

  const spec: ReportV2Spec = {
    version: SPEC_VERSION,
    meta: {
      title: source.projectName.slice(0, 200),
      verifyEnabled: source.verifyEnabled,
      language: source.language,
      generatedAt: now,
      capped: source.capped,
      vectorSource,
      rootId: popcornGeo.rootId,
      conversationRootId: convGeo.rootId,
    },
    popcorns,
    conversations,
    ...(projects.length > 1
      ? { projects: projects.map((pr) => ({ id: pr.id, code: pr.code, name: pr.name })) }
      : {}),
    themes: themeResult.themes,
    subsetTrees: buildSubsetTrees(conversations, themeResult.themes, popcornVectors),
    kindSummaries: kindsOrder.map((kind) => ({
      kind,
      lead: null,
      synthesis: null,
      sourcePopcornIds: [],
    })),
    measures: [],
    views,
    chapters,
    host: {
      conversationIds: hostConversationIds,
      ...(projects.length > 1
        ? { projectIds: Object.fromEntries(projects.map((pr) => [pr.id, pr.dbId])) }
        : {}),
      explore: { candidates: [], usage: { calls: 0, tokens: 0 } },
    },
  };

  return spec;
};
