/**
 * Semantic and structural validation for ReportV2Spec (spec 3.7).
 *
 * Runs Zod parsing plus all cross-field invariants that Zod cannot express on its own.
 */

import {
  type Dimension,
  type Measure,
  type Neighbor,
  RECEIPT_KINDS,
  REF_PATTERN,
  ReportV2Spec,
} from "./contract";
import { liveSubsetTrees } from "./subset-trees";
import type { ValidateSpec } from "./types";

const BASE_VIEW_IDS = ["mst", "themes", "kinds", "conversations"] as const;
const RECEIPT_KIND_SET = new Set<string>(RECEIPT_KINDS);

function validateTree(
  nodes: readonly { id: string; mstNeighbors: readonly Neighbor[] }[],
  label: string,
  errors: string[],
): void {
  if (nodes.length === 0) return;

  const byId = new Map(nodes.map((n) => [n.id, n]));
  let directedEdges = 0;

  for (const node of nodes) {
    const seen = new Set<string>();
    for (const edge of node.mstNeighbors) {
      if (edge.id === node.id) {
        errors.push(`${label} tree: node ${node.id} has a self-loop`);
        continue;
      }
      if (seen.has(edge.id)) {
        errors.push(`${label} tree: node ${node.id} has duplicate neighbour ${edge.id}`);
        continue;
      }
      seen.add(edge.id);

      const other = byId.get(edge.id);
      if (!other) {
        errors.push(`${label} tree: node ${node.id} references unknown neighbour ${edge.id}`);
        continue;
      }
      const reverse = other.mstNeighbors.find((n) => n.id === node.id);
      if (!reverse) {
        errors.push(`${label} tree: edge ${node.id} -> ${edge.id} is not symmetric`);
      } else if (reverse.distance !== edge.distance) {
        errors.push(
          `${label} tree: edge ${node.id} <-> ${edge.id} has mismatched distances (${edge.distance} vs ${reverse.distance})`,
        );
      }
      directedEdges++;
    }
  }

  const expectedDirected = (nodes.length - 1) * 2;
  if (directedEdges !== expectedDirected) {
    errors.push(
      `${label} tree: expected ${nodes.length - 1} undirected edges, found ${directedEdges / 2}`,
    );
  }

  // BFS connectivity check from the first node.
  const first = nodes[0];
  if (!first) return;
  const visited = new Set<string>([first.id]);
  const queue: string[] = [first.id];
  let head = 0;
  while (head < queue.length) {
    const currentId = queue[head++];
    if (!currentId) continue;
    const current = byId.get(currentId);
    for (const edge of current?.mstNeighbors ?? []) {
      if (!byId.has(edge.id) || visited.has(edge.id)) continue;
      visited.add(edge.id);
      queue.push(edge.id);
    }
  }
  if (visited.size !== nodes.length) {
    errors.push(
      `${label} tree: graph is disconnected (${visited.size} of ${nodes.length} nodes reachable)`,
    );
  }
}

function validateDimension(
  dim: Dimension,
  viewId: string,
  axis: "x" | "y",
  measureById: ReadonlyMap<string, Measure>,
  themeById: ReadonlyMap<string, unknown>,
  convById: ReadonlyMap<string, unknown>,
  errors: string[],
): void {
  if (dim.kind === "score") {
    const m = measureById.get(dim.measureId);
    if (!m) {
      errors.push(`view ${viewId}.${axis}: unknown measureId ${dim.measureId}`);
    } else if (m.type !== "scale") {
      errors.push(
        `view ${viewId}.${axis}: measure ${dim.measureId} must be type scale, got ${m.type}`,
      );
    }
    return;
  }

  if (dim.kind === "time") {
    for (const bin of dim.bins) {
      for (const cid of bin.conversationIds) {
        if (!convById.has(cid)) {
          errors.push(
            `view ${viewId}.${axis}: time bin ${bin.key} references unknown conversation ${cid}`,
          );
        }
      }
    }
    return;
  }

  // group dimension
  if (dim.by === "category") {
    if (!dim.measureId) {
      errors.push(`view ${viewId}.${axis}: category group dimension missing measureId`);
    } else {
      const m = measureById.get(dim.measureId);
      if (!m) {
        errors.push(`view ${viewId}.${axis}: unknown category measureId ${dim.measureId}`);
      } else if (m.type !== "categories") {
        errors.push(
          `view ${viewId}.${axis}: measure ${dim.measureId} must be type categories, got ${m.type}`,
        );
      }
    }
  } else if (dim.by === "demographic") {
    if (!dim.key) {
      errors.push(`view ${viewId}.${axis}: demographic group dimension missing key`);
    }
  }

  if (dim.order) {
    if (dim.by === "theme") {
      for (const tid of dim.order) {
        if (!themeById.has(tid)) {
          errors.push(`view ${viewId}.${axis}: order references unknown theme ${tid}`);
        }
      }
    } else if (dim.by === "kind") {
      for (const k of dim.order) {
        if (!RECEIPT_KIND_SET.has(k)) {
          errors.push(`view ${viewId}.${axis}: order references unknown kind ${k}`);
        }
      }
    } else if (dim.by === "conversation") {
      for (const cid of dim.order) {
        if (!convById.has(cid)) {
          errors.push(`view ${viewId}.${axis}: order references unknown conversation ${cid}`);
        }
      }
    }
  }
}

function groupIdentity(dim: Extract<Dimension, { kind: "group" }>): string {
  if (dim.by === "category") return `category:${dim.measureId ?? ""}`;
  if (dim.by === "demographic") return `demographic:${dim.key ?? ""}`;
  return dim.by;
}

function isValidGridPair(x: Dimension, y: Dimension): boolean {
  if (x.kind === "score" && y.kind === "score") {
    return x.measureId !== y.measureId;
  }
  if (x.kind === "group" && y.kind === "group") {
    return groupIdentity(x) !== groupIdentity(y);
  }
  if (x.kind === "time" && y.kind === "group" && y.by === "theme") {
    return true;
  }
  return false;
}

/** Validates a ReportV2Spec against the Zod schema and every cross-field invariant in spec 3.7. */
export const validateSpec: ValidateSpec = (spec) => {
  const errors: string[] = [];

  const parsed = ReportV2Spec.safeParse(spec);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const p = issue.path.length > 0 ? issue.path.join(".") : "<root>";
      errors.push(`schema ${p}: ${issue.message}`);
    }
  }

  // Minimums
  if (spec.popcorns.length < 3) {
    errors.push(`minimums: expected at least 3 Popcorns, found ${spec.popcorns.length}`);
  }
  if (spec.conversations.length < 1) {
    errors.push(`minimums: expected at least 1 Conversation, found ${spec.conversations.length}`);
  }
  if (spec.themes.length < 1) {
    errors.push(`minimums: expected at least 1 Theme, found ${spec.themes.length}`);
  }
  if (spec.chapters.length < 2) {
    errors.push(`minimums: expected at least 2 Chapters, found ${spec.chapters.length}`);
  }

  // Unique node ids and codes
  const popcornById = new Map<string, ReportV2Spec["popcorns"][number]>();
  const convById = new Map<string, ReportV2Spec["conversations"][number]>();
  const themeById = new Map<string, ReportV2Spec["themes"][number]>();
  const validRefs = new Set<string>();

  const seenPopcornCodes = new Set<string>();
  for (const p of spec.popcorns) {
    if (popcornById.has(p.id)) {
      errors.push(`popcorns: duplicate id ${p.id}`);
    }
    popcornById.set(p.id, p);
    if (seenPopcornCodes.has(p.code)) {
      errors.push(`popcorns: duplicate code ${p.code}`);
    }
    seenPopcornCodes.add(p.code);
    validRefs.add(p.code);
  }

  const seenConvCodes = new Set<string>();
  for (const c of spec.conversations) {
    if (convById.has(c.id)) {
      errors.push(`conversations: duplicate id ${c.id}`);
    }
    if (popcornById.has(c.id)) {
      errors.push(`conversations: id ${c.id} collides with a Popcorn id`);
    }
    convById.set(c.id, c);
    if (seenConvCodes.has(c.code)) {
      errors.push(`conversations: duplicate code ${c.code}`);
    }
    seenConvCodes.add(c.code);
    validRefs.add(c.code);
  }

  const allNodeIds = new Set<string>([...popcornById.keys(), ...convById.keys()]);

  // Decision B: every conversation of a report of 2+ projects names one of them, and only then.
  const projectIds = new Set((spec.projects ?? []).map((pr) => pr.id));
  if (projectIds.size !== (spec.projects?.length ?? 0)) {
    errors.push("projects: duplicate id");
  }
  for (const c of spec.conversations) {
    if (projectIds.size > 0 ? !c.projectId || !projectIds.has(c.projectId) : c.projectId) {
      errors.push(`conversations: ${c.id} has an unknown project ${c.projectId ?? "(none)"}`);
    }
  }
  for (const view of spec.views) {
    if (projectIds.size === 0 && view.entityModes.includes("projects")) {
      errors.push(`view ${view.id}: entity mode projects needs a report of 2+ projects`);
    }
    if (view.type !== "grid") continue;
    for (const dim of [view.x, view.y]) {
      if (dim?.kind !== "group" || dim.by !== "project") continue;
      if (projectIds.size === 0) errors.push(`view ${view.id}: group by project needs projects`);
      for (const id of dim.order ?? []) {
        if (!projectIds.has(id))
          errors.push(`view ${view.id}: order references unknown project ${id}`);
      }
    }
  }

  for (const t of spec.themes) {
    if (themeById.has(t.id)) {
      errors.push(`themes: duplicate id ${t.id}`);
    }
    themeById.set(t.id, t);
    validRefs.add(t.id);
  }

  // Roots
  if (spec.popcorns.length > 0 && !popcornById.has(spec.meta.rootId)) {
    errors.push(`meta.rootId: ${spec.meta.rootId} is not a Popcorn id`);
  }
  if (spec.conversations.length > 0 && !convById.has(spec.meta.conversationRootId)) {
    errors.push(
      `meta.conversationRootId: ${spec.meta.conversationRootId} is not a Conversation id`,
    );
  }

  // Spanning trees
  validateTree(spec.popcorns, "popcorns", errors);
  validateTree(spec.conversations, "conversations", errors);
  if (spec.subsetTrees) {
    const valid = liveSubsetTrees(spec.subsetTrees, spec.conversations, spec.themes);
    for (const id of Object.keys(spec.subsetTrees)) {
      if (!valid[id]) errors.push(`invalid subset tree for ${id}`);
    }
  }

  // Popcorn -> conversation links and echoes
  const popcornsInConv = new Map<string, Set<string>>();
  for (const p of spec.popcorns) {
    if (!convById.has(p.conversationId)) {
      errors.push(`popcorn ${p.id}: unknown conversationId ${p.conversationId}`);
    } else {
      let set = popcornsInConv.get(p.conversationId);
      if (!set) {
        set = new Set();
        popcornsInConv.set(p.conversationId, set);
      }
      set.add(p.id);
    }

    for (const echo of p.echoes) {
      if (echo.id === p.id) {
        errors.push(`popcorn ${p.id}: echo references self`);
        continue;
      }
      const other = popcornById.get(echo.id);
      if (!other) {
        errors.push(`popcorn ${p.id}: echo references unknown Popcorn ${echo.id}`);
      } else if (other.conversationId === p.conversationId) {
        errors.push(`popcorn ${p.id}: echo ${echo.id} belongs to the same conversation`);
      }
    }
  }

  // Conversation popcornIds, themeIds, primaryThemeId, similar
  for (const c of spec.conversations) {
    const listed = new Set<string>();
    for (const pid of c.popcornIds) {
      if (listed.has(pid)) {
        errors.push(`conversation ${c.id}: duplicate popcornId ${pid}`);
      }
      listed.add(pid);
      const p = popcornById.get(pid);
      if (!p) {
        errors.push(`conversation ${c.id}: references unknown popcornId ${pid}`);
      } else if (p.conversationId !== c.id) {
        errors.push(`conversation ${c.id}: lists popcorn ${pid} belonging to ${p.conversationId}`);
      }
    }
    const expected = popcornsInConv.get(c.id) ?? new Set<string>();
    for (const pid of expected) {
      if (!listed.has(pid)) {
        errors.push(`conversation ${c.id}: missing popcornId ${pid}`);
      }
    }

    const seenThemes = new Set<string>();
    for (const tid of c.themeIds) {
      if (!themeById.has(tid)) {
        errors.push(`conversation ${c.id}: unknown themeId ${tid}`);
      }
      if (seenThemes.has(tid)) {
        errors.push(`conversation ${c.id}: duplicate themeId ${tid}`);
      }
      seenThemes.add(tid);
    }
    if (c.themeIds[0] !== c.primaryThemeId) {
      errors.push(
        `conversation ${c.id}: primaryThemeId ${c.primaryThemeId} does not match themeIds[0] ${c.themeIds[0]}`,
      );
    }

    for (const sim of c.similar) {
      if (sim.id === c.id) {
        errors.push(`conversation ${c.id}: similar references self`);
      } else if (!convById.has(sim.id)) {
        errors.push(`conversation ${c.id}: similar references unknown conversation ${sim.id}`);
      }
    }
  }

  // Theme partition and sources
  const themeAssignments = new Map<string, string[]>();
  for (const t of spec.themes) {
    const seen = new Set<string>();
    for (const pid of t.popcornIds) {
      if (seen.has(pid)) {
        errors.push(`theme ${t.id}: duplicate popcornId ${pid}`);
        continue;
      }
      seen.add(pid);
      if (!popcornById.has(pid)) {
        errors.push(`theme ${t.id}: unknown popcornId ${pid}`);
        continue;
      }
      const list = themeAssignments.get(pid);
      if (list) list.push(t.id);
      else themeAssignments.set(pid, [t.id]);
    }

    if (t.position) {
      const ids = [...t.position.support, ...t.position.oppose];
      const convs = new Set(ids.map((id) => popcornById.get(id)?.conversationId));
      if (
        t.author !== "ai" ||
        convs.size < 2 ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !seen.has(id) || !t.sourcePopcornIds.includes(id)) ||
        (t.position.complete && t.popcornIds.some((id) => !t.sourcePopcornIds.includes(id)))
      ) {
        errors.push(`theme ${t.id}: invalid position evidence`);
      }
    }
    for (const pid of t.sourcePopcornIds) {
      if (!popcornById.has(pid)) {
        errors.push(`theme ${t.id}: sourcePopcornIds references unknown Popcorn ${pid}`);
      }
    }
    for (const cid of t.sourceConversationIds) {
      if (!convById.has(cid)) {
        errors.push(`theme ${t.id}: sourceConversationIds references unknown Conversation ${cid}`);
      }
    }
    if (t.author === "ai" && t.sourcePopcornIds.length + t.sourceConversationIds.length === 0) {
      errors.push(`theme ${t.id}: author "ai" requires at least one source id`);
    }
  }

  for (const p of spec.popcorns) {
    const assigned = themeAssignments.get(p.id) ?? [];
    if (p.themeId === null) {
      if (assigned.length > 0) {
        errors.push(`themes: popcorn ${p.id} has no theme but is listed under ${assigned[0]}`);
      }
    } else if (assigned.length !== 1) {
      errors.push(`themes: popcorn ${p.id} belongs to ${assigned.length} themes (expected 1)`);
    } else if (assigned[0] !== p.themeId) {
      errors.push(
        `themes: popcorn ${p.id} has themeId ${p.themeId} but is listed under ${assigned[0]}`,
      );
    }
  }

  // Measures
  const measureById = new Map<string, Measure>();
  for (const m of spec.measures) {
    if (measureById.has(m.id)) {
      errors.push(`measures: duplicate id ${m.id}`);
    }
    measureById.set(m.id, m);

    const record =
      m.type === "scale" ? m.scores : m.type === "triangle" ? m.positions : m.assignments;
    const keys = Object.keys(record);
    for (const nodeId of allNodeIds) {
      if (!(nodeId in record)) {
        errors.push(`measure ${m.id}: missing node ${nodeId}`);
      }
    }
    for (const key of keys) {
      if (!allNodeIds.has(key)) {
        errors.push(`measure ${m.id}: unknown node ${key}`);
      }
    }

    if (m.type === "categories") {
      const bucketIds = new Set<string>();
      for (const b of m.buckets) {
        if (bucketIds.has(b.id)) {
          errors.push(`measure ${m.id}: duplicate bucket id ${b.id}`);
        }
        bucketIds.add(b.id);
      }
      for (const [nodeId, bid] of Object.entries(m.assignments)) {
        if (bid !== null && !bucketIds.has(bid)) {
          errors.push(`measure ${m.id}: node ${nodeId} assigned to unknown bucket ${bid}`);
        }
      }
    }
  }

  // Views
  const viewById = new Map<string, ReportV2Spec["views"][number]>();
  for (const view of spec.views) {
    if (viewById.has(view.id)) {
      errors.push(`views: duplicate id ${view.id}`);
    }
    viewById.set(view.id, view);

    if (view.coords) {
      for (const nodeId of Object.keys(view.coords)) {
        if (!allNodeIds.has(nodeId)) {
          errors.push(`view ${view.id}: coords references unknown node ${nodeId}`);
        }
      }
    }

    if (view.type === "frames") {
      const seen = new Set<string>();
      for (const cid of view.order) {
        if (!convById.has(cid)) {
          errors.push(`view ${view.id}: order references unknown conversation ${cid}`);
        }
        if (seen.has(cid)) {
          errors.push(`view ${view.id}: duplicate conversation ${cid} in order`);
        }
        seen.add(cid);
      }
    } else if (view.type === "triangle") {
      const m = measureById.get(view.measureId);
      if (!m) {
        errors.push(`view ${view.id}: unknown measureId ${view.measureId}`);
      } else if (m.type !== "triangle") {
        errors.push(
          `view ${view.id}: measure ${view.measureId} must be type triangle, got ${m.type}`,
        );
      }
    } else if (view.type === "grid") {
      validateDimension(view.x, view.id, "x", measureById, themeById, convById, errors);
      if (view.y) {
        validateDimension(view.y, view.id, "y", measureById, themeById, convById, errors);
        if (!isValidGridPair(view.x, view.y)) {
          errors.push(
            `view ${view.id}: invalid grid combination (${view.x.kind} x ${view.y.kind})`,
          );
        }
      }
    }
  }

  for (const required of BASE_VIEW_IDS) {
    if (!viewById.has(required)) {
      errors.push(`views: missing base view ${required}`);
    }
  }

  // Edge lookup for highlightEdges validation: mstNeighbors, echoes, or similar of one end.
  const hasEdge = (a: string, b: string): boolean => {
    const pa = popcornById.get(a);
    const pb = popcornById.get(b);
    if (pa && pb) {
      if (pa.mstNeighbors.some((n) => n.id === b) || pb.mstNeighbors.some((n) => n.id === a)) {
        return true;
      }
      if (pa.echoes.some((e) => e.id === b) || pb.echoes.some((e) => e.id === a)) {
        return true;
      }
      return false;
    }
    const ca = convById.get(a);
    const cb = convById.get(b);
    if (ca && cb) {
      if (ca.mstNeighbors.some((n) => n.id === b) || cb.mstNeighbors.some((n) => n.id === a)) {
        return true;
      }
      if (ca.similar.some((s) => s.id === b) || cb.similar.some((s) => s.id === a)) {
        return true;
      }
      return false;
    }
    return false;
  };

  // Chapters
  const seenChapterIds = new Set<string>();
  for (const ch of spec.chapters) {
    if (seenChapterIds.has(ch.id)) {
      errors.push(`chapters: duplicate id ${ch.id}`);
    }
    seenChapterIds.add(ch.id);
    const savedView = ch.stage.savedView;
    if (savedView) {
      const ids = new Set(savedView.ids);
      if (ids.size !== savedView.ids.length || savedView.ids.some((id) => !popcornById.has(id))) {
        errors.push(`chapter ${ch.id}: invalid saved view selection`);
      }
      if (
        savedView.selectedId &&
        !savedView.ids.some(
          (id) =>
            (ch.stage.entityMode === "conversations" ? popcornById.get(id)?.conversationId : id) ===
            savedView.selectedId,
        )
      )
        errors.push(`chapter ${ch.id}: selected item outside saved view`);
    }

    const view = viewById.get(ch.viewId);
    if (!view) {
      errors.push(`chapter ${ch.id}: unknown viewId ${ch.viewId}`);
    } else if (!view.entityModes.includes(ch.stage.entityMode)) {
      errors.push(
        `chapter ${ch.id}: entityMode ${ch.stage.entityMode} is not supported by view ${ch.viewId}`,
      );
    }

    if (ch.stage.colorBy.startsWith("category:")) {
      const mid = ch.stage.colorBy.slice("category:".length);
      const m = measureById.get(mid);
      if (!m || m.type !== "categories") {
        errors.push(`chapter ${ch.id}: colorBy references invalid categories measure ${mid}`);
      }
    }

    if (ch.stage.highlightThemeId !== null && !themeById.has(ch.stage.highlightThemeId)) {
      errors.push(`chapter ${ch.id}: unknown highlightThemeId ${ch.stage.highlightThemeId}`);
    }
    for (const fid of ch.stage.focusIds) {
      if (!allNodeIds.has(fid)) {
        errors.push(`chapter ${ch.id}: focusIds references unknown node ${fid}`);
      }
    }
    for (const sid of ch.stage.spotlightIds) {
      if (!allNodeIds.has(sid)) {
        errors.push(`chapter ${ch.id}: spotlightIds references unknown node ${sid}`);
      }
    }
    if (ch.stage.camera.type === "closeup" && !allNodeIds.has(ch.stage.camera.id)) {
      errors.push(`chapter ${ch.id}: closeup camera references unknown node ${ch.stage.camera.id}`);
    }
    for (const edge of ch.stage.highlightEdges) {
      if (!allNodeIds.has(edge.a) || !allNodeIds.has(edge.b)) {
        errors.push(
          `chapter ${ch.id}: highlightEdge (${edge.a}, ${edge.b}) references unknown node`,
        );
      } else if (!hasEdge(edge.a, edge.b)) {
        errors.push(
          `chapter ${ch.id}: highlightEdge (${edge.a}, ${edge.b}) is not in mstNeighbors, echoes or similar`,
        );
      }
    }

    if (ch.stage.filter.themeIds) {
      for (const tid of ch.stage.filter.themeIds) {
        if (!themeById.has(tid)) {
          errors.push(`chapter ${ch.id}: filter.themeIds references unknown theme ${tid}`);
        }
      }
    }
    if (ch.stage.filter.conversationIds) {
      for (const cid of ch.stage.filter.conversationIds) {
        if (!convById.has(cid)) {
          errors.push(
            `chapter ${ch.id}: filter.conversationIds references unknown conversation ${cid}`,
          );
        }
      }
    }
    if (ch.stage.filter.buckets) {
      for (const b of ch.stage.filter.buckets) {
        const m = measureById.get(b.measureId);
        if (!m || m.type !== "categories") {
          errors.push(`chapter ${ch.id}: filter.buckets references invalid measure ${b.measureId}`);
        } else if (!m.buckets.some((bk) => bk.id === b.bucketId)) {
          errors.push(
            `chapter ${ch.id}: filter.buckets references unknown bucket ${b.bucketId} on ${b.measureId}`,
          );
        }
      }
    }

    for (const pid of ch.sourcePopcornIds) {
      if (!popcornById.has(pid)) {
        errors.push(`chapter ${ch.id}: sourcePopcornIds references unknown Popcorn ${pid}`);
      }
    }
    for (const cid of ch.sourceConversationIds) {
      if (!convById.has(cid)) {
        errors.push(
          `chapter ${ch.id}: sourceConversationIds references unknown Conversation ${cid}`,
        );
      }
    }
    if (ch.author === "ai" && ch.sourcePopcornIds.length + ch.sourceConversationIds.length === 0) {
      errors.push(`chapter ${ch.id}: author "ai" requires at least one source id`);
    }
  }

  // Every [[ref|Label]] in prose resolves.
  const checkRefs = (text: string | null, where: string) => {
    if (!text) return;
    for (const match of text.matchAll(REF_PATTERN)) {
      const ref = match[1];
      if (!ref || !validRefs.has(ref)) {
        errors.push(`${where}: unresolved ref [[${ref ?? ""}|...]]`);
      }
    }
  };
  for (const t of spec.themes) {
    checkRefs(t.title, `theme ${t.id}.title`);
    checkRefs(t.lead, `theme ${t.id}.lead`);
    checkRefs(t.synthesis, `theme ${t.id}.synthesis`);
  }
  for (const ch of spec.chapters) {
    checkRefs(ch.title, `chapter ${ch.id}.title`);
    checkRefs(ch.body, `chapter ${ch.id}.body`);
  }

  // Kind summaries: unique, in RECEIPT_KINDS order; refs only to the Popcorns the writer saw.
  let lastKindIdx = -1;
  for (const k of spec.kindSummaries) {
    const idx = RECEIPT_KINDS.indexOf(k.kind);
    if (idx <= lastKindIdx) {
      errors.push(`kindSummaries: ${k.kind} is repeated or out of order`);
    }
    lastKindIdx = Math.max(lastKindIdx, idx);
    const where = `kindSummaries ${k.kind}`;
    const sourceCodes = new Set<string>();
    for (const pid of k.sourcePopcornIds) {
      const p = popcornById.get(pid);
      if (p) sourceCodes.add(p.code);
      else errors.push(`${where}: sourcePopcornIds references unknown Popcorn ${pid}`);
    }
    if ((k.lead !== null || k.synthesis !== null) && k.sourcePopcornIds.length === 0) {
      errors.push(`${where}: text requires at least one source Popcorn`);
    }
    for (const [field, text] of [
      ["lead", k.lead],
      ["synthesis", k.synthesis],
    ] as const) {
      checkRefs(text, `${where}.${field}`);
      if (!text) continue;
      for (const match of text.matchAll(REF_PATTERN)) {
        const ref = match[1];
        if (ref && validRefs.has(ref) && !sourceCodes.has(ref)) {
          errors.push(`${where}.${field}: ref [[${ref}|...]] is not one of its source Popcorns`);
        }
      }
    }
  }

  // Host conversation mapping
  for (const c of spec.conversations) {
    if (!(c.id in spec.host.conversationIds)) {
      errors.push(`host.conversationIds: missing conversation ${c.id}`);
    }
  }
  for (const cid of Object.keys(spec.host.conversationIds)) {
    if (!convById.has(cid)) {
      errors.push(`host.conversationIds: unknown conversation ${cid}`);
    }
  }

  return { ok: errors.length === 0, errors };
};
