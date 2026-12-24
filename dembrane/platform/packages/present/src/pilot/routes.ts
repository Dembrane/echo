import { ConflictError, isUuid, NotFoundError, ValidationError } from "@dembrane/core";
import { type Env, requireUser, type Signed } from "@dembrane/http";
import type { Completer } from "@dembrane/llm";
import {
  allows,
  dispatchNow,
  participantUrl,
  popcornAllowance,
  popcornProject,
  projectWith,
  rateLimit,
  readRehearsalDeck,
  readStakeholderFiles,
  requireUnlockedFrame,
} from "@dembrane/popcorn";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { PresentRoutesDeps } from "../routes";
import { MapFocus, MapLinksRequest, type MapStoryStep } from "./contract";
import { linkKinds } from "./links";
import { type PresentationSources, projectResults } from "./projection";

import { projectCitations } from "./stakeholders";
import { checkSources, listStories, readStory, saveStory, storyId, versionOf } from "./stories";

// Only reportable receipt references cross the boundary. Neither the title of
// the private sequence nor a speaker's captions, notes or query belong here.
type ReportView = Pick<MapStoryStep, "entity" | "layout" | "playback" | "selectedId" | "ids">;
const reportRequest = z.strictObject({
  version: z.number().int().positive().max(2147483647),
  excluded: z.number().int().nonnegative().max(3000),
  instructions: z.string().trim().max(1600).optional(),
});

export interface PilotDeps {
  readonly projects: readonly string[];
  /** Reads what each link on the host's Map stands for. */
  readonly completer?: Completer;
  readonly createReport?: (
    projectId: string,
    who: Signed,
    input: { views: ReportView[]; revisions: Record<string, number>; instructions: string | null },
  ) => Promise<{ id: number; status: "draft" }>;
  readonly readPublished?: (
    projectId: string,
    reportId: number,
  ) => Promise<{
    popcorns: readonly {
      id: string;
      conversationId: string;
      phrase: string;
      verified: boolean;
      quote: string | null;
      demographics: readonly unknown[];
    }[];
    conversations: readonly { id: string; demographics: readonly unknown[] }[];
    projects?: readonly unknown[] | undefined;
  }>;
  readonly focusChat?: (
    who: Signed,
    chatId: string,
    projectId: string,
    ids: string[],
  ) => Promise<number>;
  readonly readSources: (projectId: string) => Promise<PresentationSources>;
}

export function pilotRoutes(d: PresentRoutesDeps) {
  const app = new Hono<Env>();
  const invited = new Set(d.pilot?.projects.map((id) => id.toLowerCase()));
  const policies = ["project:update", "report:view", "conversation:read"] as const;
  const enrolled = (id: string) => d.flags.present && invited.has(id);
  const missing = () => new NotFoundError("project.not_found");

  app.use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  });

  const mayProject = (
    who: ReturnType<typeof requireUser>,
    id: string,
    project: Record<string, unknown>,
  ) => project.is_share_gate_pending === false && allows(d, who, id, "report:publish");

  // Even the invitation stays out of observers' dashboards. Do not fetch a
  // report, create a default or trigger a read when checking availability.
  app.get("/access", async (c) => {
    const who = requireUser(c);
    const id = (c.req.param("project_id") ?? "").toLowerCase();
    const disabled = { enabled: false, canProject: false };
    if (!enrolled(id)) return c.json(disabled);
    const { project } = await projectWith(d, who, id, "project:read");
    for (const p of policies) if (!(await allows(d, who, id, p))) return c.json(disabled);
    return c.json({
      enabled: true,
      canProject: await mayProject(who, id, project),
    });
  });

  const authorize = async (c: Context<Env>) => {
    const who = requireUser(c);
    const id = (c.req.param("project_id") ?? "").toLowerCase();
    if (!d.pilot || !enrolled(id)) throw missing();
    const { project } = await projectWith(d, who, id, ...policies);
    return { who, id, project, pilot: d.pilot };
  };

  const hostSnapshot = async ({ pilot, project, id }: Awaited<ReturnType<typeof authorize>>) => {
    const [sources, deck] = await Promise.all([
      pilot.readSources(id),
      readRehearsalDeck(d, project, true),
    ]);
    return projectResults(sources, deck, "host", false);
  };
  // Private like the citation grid: the room's Map never carries these readings.
  app.post("/links", bodyLimit({ maxSize: 200_000 }), async (c) => {
    const auth = await authorize(c);
    const input = MapLinksRequest.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!input.success) throw new ValidationError("map.invalid_request");
    const { id, pilot } = auth;
    return c.json(
      await linkKinds(
        {
          db: d.db,
          completer: pilot.completer,
          logger: d.logger,
          mayRead: async () =>
            (await popcornAllowance(d.db).admit(id, d.now())) &&
            (await d.limiter.allow({ name: "map:links", capacity: 60, windowSeconds: 60 }, id)),
        },
        id,
        await hostSnapshot(auth),
        input.data,
      ),
    );
  });
  app.post("/chats/:chat/focus", bodyLimit({ maxSize: 400_000 }), async (c) => {
    const { who, pilot, project, id } = await authorize(c);
    const chat = c.req.param("chat");
    if (!pilot.focusChat || !isUuid(chat)) throw missing();
    const input = MapFocus.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!input.success) throw new ValidationError("map.invalid_request");
    const selection = input.data;
    const sources = await pilot.readSources(id);
    const changed = () => new ConflictError("map.selection_other_snapshot");
    const ids = new Set<string>();
    if (selection.type !== "passages") {
      const current = projectResults(
        sources,
        await readRehearsalDeck(d, project, true),
        "host",
        false,
      );
      const entries = selection.type === "points" ? current.points : current.conversations;
      const byId = new Map(entries.map((item) => [item.id, item] as const));
      for (const ref of selection.refs) {
        const item = byId.get(ref.id);
        if (!item || item.revision !== ref.revision) throw changed();
        ids.add("conversationId" in item ? item.conversationId : item.id);
      }
    } else {
      const current = projectCitations(await readStakeholderFiles(d, id), sources);
      const quotes = new Map(current.quotes.map((q) => [q.id, q.conversationId]));
      for (const ref of selection.ids) {
        const conversation = quotes.get(ref);
        if (!conversation) throw changed();
        ids.add(conversation);
      }
    }
    const picked = sources.conversations.filter((c) => ids.has(c.id)).map((c) => c.dbId);
    if (picked.length !== ids.size || picked.length > 1000) throw changed();
    const focused = await pilot.focusChat(who, chat, id, picked);
    return c.json({ focused, requested: ids.size });
  });
  app.get("/stories", async (c) => {
    const { id } = await authorize(c);
    return c.json(await listStories(d.db, id));
  });
  app.get("/stories/:story/versions", async (c) => {
    const { id } = await authorize(c);
    return c.json(await listStories(d.db, id, storyId(c.req.param("story"))));
  });
  app.post("/stories/:story/report", bodyLimit({ maxSize: 12000 }), async (c) => {
    const auth = await authorize(c);
    const { id, pilot, who, project } = auth;
    if (!pilot.createReport) throw missing();
    await projectWith(d, who, id, "report:generate");
    const input = reportRequest.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!input.success) throw new ValidationError("map.invalid_request");
    const [sources, deck] = await Promise.all([
      pilot.readSources(id),
      readRehearsalDeck(d, project, true),
    ]);
    const snapshot = projectResults(sources, deck, "host", false);
    const story = await readStory(
      d.db,
      id,
      storyId(c.req.param("story")),
      input.data.version,
      async () => snapshot,
    );
    const changed = () => new ConflictError("map.selection_other_snapshot");
    if (!story.steps.every(checkSources(snapshot))) throw changed();
    const approved = new Map(sources.points.map((point) => [point.id, point]));
    const excluded = new Set<string>();
    const revisions: Record<string, number> = {};
    const views = story.steps.map(({ entity, layout, playback, selectedId, ids }) => {
      const keep = ids.filter((key) => {
        const point = approved.get(key);
        if (!point) {
          excluded.add(key);
          return false;
        }
        revisions[key] = point.rev;
        return true;
      });
      if (
        !keep.length ||
        (selectedId &&
          !keep.some(
            (key) => (entity === "points" ? key : approved.get(key)?.conversationId) === selectedId,
          ))
      )
        throw changed();
      return { entity, layout, playback, selectedId, ids: keep };
    });
    if (excluded.size !== input.data.excluded) throw changed();
    return c.json(
      await pilot.createReport(id, who, {
        views,
        revisions,
        instructions: input.data.instructions || null,
      }),
      202,
    );
  });
  app.get("/stories/:story", async (c) => {
    const auth = await authorize(c);
    return c.json(
      await readStory(
        d.db,
        auth.id,
        storyId(c.req.param("story")),
        versionOf(c.req.query("version")),
        () => hostSnapshot(auth),
      ),
    );
  });
  app.put("/stories/:story", bodyLimit({ maxSize: 4 * 1024 * 1024 }), async (c) => {
    const auth = await authorize(c);
    const input = await c.req.json<unknown>().catch(() => null);
    return c.json(
      await saveStory(
        d.db,
        auth.id,
        storyId(c.req.param("story")),
        auth.who.directusUserId,
        input,
        () => hostSnapshot(auth),
      ),
      201,
    );
  });

  for (const audience of ["host", "room"] as const) {
    app.get(`/${audience}`, async (c) => {
      const { who, id, project, pilot } = await authorize(c);
      // A room is a separate, signed-in, read-only screen on this computer.
      // No public URL, report token or existing Present page is created.
      const canProject = await mayProject(who, id, project);
      if (audience === "room" && !canProject) throw missing();
      const [sources, deck] = await Promise.all([
        pilot.readSources(id),
        readRehearsalDeck(d, project, audience === "host"),
      ]);
      const conversations =
        audience === "room" &&
        c.req.query("opening") === "conversations" &&
        c.req.query("report") === undefined;
      const snapshot = projectResults(sources, deck, audience, canProject, conversations);
      if (
        audience === "host" &&
        pilot.createReport &&
        (await allows(d, who, id, "report:generate"))
      ) {
        snapshot.canBuildReport = true;
      }
      if (audience === "room" && c.req.query("report") !== undefined) {
        const reportId = versionOf(c.req.query("report"));
        if (!reportId || !pilot.readPublished) throw missing();
        const report = await pilot.readPublished(id, reportId);
        // A public link and a live room can have different exclusions. Never
        // widen the room to include a point the presenter has hidden.
        const allowed = new Map(snapshot.points.map((p) => [p.id, p]));
        const sessions = new Set(snapshot.conversations.map((c) => c.id));
        if (
          report.projects?.length ||
          !report.popcorns.length ||
          report.popcorns.some((p) => {
            const current = allowed.get(p.id);
            return (
              !current?.verified ||
              !p.verified ||
              p.quote !== null ||
              p.demographics.length > 0 ||
              current.conversationId !== p.conversationId ||
              current.phrase !== p.phrase
            );
          }) ||
          report.conversations.some((c) => !sessions.has(c.id) || c.demographics.length > 0)
        )
          throw missing();
        const published = new Set(report.popcorns.map((point) => point.id));
        const included = new Set(report.conversations.map((session) => session.id));
        // A room showing a published report must not receive the additional
        // words or titles that have arrived since it was published.
        return c.json({
          ...snapshot,
          points: snapshot.points.filter((p) => published.has(p.id)),
          conversations: snapshot.conversations.filter((c) => included.has(c.id)),
          report,
        });
      }
      if (
        audience === "host" &&
        !snapshot.conversations.length &&
        canProject &&
        !project.is_sample
      ) {
        const joinUrl = participantUrl(project, d.participantBaseUrl);
        if (joinUrl) snapshot.joinUrl = joinUrl;
      }
      return c.json(snapshot);
    });
  }
  // The citation grid is private to Analysis. Do not mount it as an audience.
  app.get("/stakeholders", async (c) => {
    const { id, pilot } = await authorize(c);
    const [sources, files] = await Promise.all([
      pilot.readSources(id),
      readStakeholderFiles(d, id),
    ]);
    const data = projectCitations(
      files,
      sources,
      c.req.query("view") === "slides" ? "slides" : "pairs",
    );
    if (c.req.query("availability") === "1")
      return c.json({ available: data.stakeholders.length >= 2 });
    return c.json(data);
  });
  // The host can request this one analysis without adding a slide to the
  // audience manifest. Reuse the regular worker, allowance and cooldown.
  app.post("/stakeholders/prepare", async (c) => {
    const { id, who } = await authorize(c);
    await popcornProject(d, who, id, "project:read");
    const report = await d.store.popcornReport(id);
    if (!report) throw new NotFoundError("popcorn.not_found");
    const reportId = String(report.id);
    const loop = await d.store.loopForReport(reportId);
    if (!loop) throw new NotFoundError("popcorn.loop_not_found");
    await requireUnlockedFrame(d.store, report, loop);
    await popcornAllowance(d.db).requireRoom(id, d.now());
    await rateLimit(d, reportId, "prepare:stakeholders");
    await dispatchNow(d, String(loop.id), "prepare:stakeholders");
    return c.json({ status: "queued" }, 202);
  });
  return app;
}
