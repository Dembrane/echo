import { z } from "zod";
import { defaultStage } from "./chapters";
import { CHAPTER_MAX, type Chapter, type ReportV2Spec, SavedReportView } from "./contract";
import { sourcePopcornNodeId } from "./keys";
import type { SourceSnapshot } from "./types";
import { computeTimeBins } from "./views";

/** Only opaque references and presentation choices travel with a saved view. */
export const ViewPlan = z
  .strictObject({
    revisions: z.record(z.string().regex(/^[A-Za-z0-9_-]{12}$/), z.number().int().nonnegative()),
    views: z
      .array(SavedReportView.extend({ entity: z.enum(["points", "conversations"]) }))
      .min(1)
      .max(CHAPTER_MAX),
  })
  .refine(({ revisions, views }) => {
    const wanted = new Set(views.flatMap((view) => view.ids));
    return (
      wanted.size === Object.keys(revisions).length &&
      [...wanted].every((id) => Object.hasOwn(revisions, id)) &&
      views.every((view) => new Set(view.ids).size === view.ids.length)
    );
  });
export type ViewPlan = z.infer<typeof ViewPlan>;

/** Re-read consent and revisions in the worker before spending the first token.
 * The project may have gained or lost contributions while this job was queued. */
export function selectSavedSource(source: SourceSnapshot, plan: ViewPlan): SourceSnapshot | null {
  const popcorns = source.popcorns.filter(
    (p) => p.verified && plan.revisions[sourcePopcornNodeId(source, p)] === p.rev,
  );
  if (popcorns.length !== Object.keys(plan.revisions).length) return null;
  const homes = new Set(popcorns.map((p) => p.conversationId));
  const conversations = source.conversations.filter(
    (c) => homes.has(c.conversationId) && c.provenance === "verified",
  );
  if (conversations.length !== homes.size) return null;
  return { ...source, popcorns, conversations };
}

/** Preserve order, including two different readings of the same selection.
 * Context and a closing question fit around the host's views when space allows. */
export function composeViews(
  spec: ReportV2Spec,
  plan: ViewPlan,
  source: SourceSnapshot,
): ReportV2Spec {
  const chapters: Chapter[] = [];
  const intro = spec.chapters.find((ch) => ch.template === "intro");
  const finale = spec.chapters.find((ch) => ch.template === "finale");
  if (intro && plan.views.length < CHAPTER_MAX) chapters.push(intro);
  const homes = new Map(spec.popcorns.map((p) => [p.id, p.conversationId]));
  const time = plan.views.some((view) => view.layout === "timeline")
    ? computeTimeBins(spec, source)
    : null;
  const views = [...spec.views];
  if (time)
    views.push({
      id: "saved_time",
      title: null,
      type: "grid",
      origin: "host",
      x: { kind: "time", bin: time.bin, bins: time.bins },
      entityModes: ["popcorns", "conversations"],
    });
  for (const [index, { entity, ...savedView }] of plan.views.entries()) {
    const { layout, ids } = savedView;
    const conversations = new Set(ids.map((id) => homes.get(id)));
    const viewId =
      layout === "timeline" && time
        ? "saved_time"
        : layout === "frames" || (layout === "columns" && entity === "conversations")
          ? "conversations"
          : layout === "columns"
            ? "kinds"
            : "mst";
    chapters.push({
      id: `selection-${index + 1}`,
      template: "selection",
      facts: {
        popcorns: ids.length,
        conversations: conversations.size,
        position: index + 1,
        total: plan.views.length,
      },
      author: "template",
      title: null,
      body: null,
      viewId,
      stage: defaultStage({
        savedView,
        colorBy: entity === "points" ? "kind" : "none",
        entityMode: entity === "points" ? "popcorns" : "conversations",
      }),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    });
  }
  if (finale && chapters.length < CHAPTER_MAX) chapters.push(finale);
  return { ...spec, views, chapters };
}
