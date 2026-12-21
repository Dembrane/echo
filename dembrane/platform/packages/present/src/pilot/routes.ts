import { NotFoundError } from "@dembrane/core";
import { type Env, requireUser } from "@dembrane/http";
import { allows, projectWith, readRehearsalDeck, readStakeholderFiles } from "@dembrane/popcorn";
import { type Context, Hono } from "hono";
import type { PresentRoutesDeps } from "../routes";
import { type PresentationSources, projectResults } from "./projection";

import { projectCitations } from "./stakeholders";

export interface PilotDeps {
  readonly projects: readonly string[];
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
      return c.json(projectResults(sources, deck, audience, canProject));
    });
  }
  // The citation grid is private to Analysis. Do not mount it as an audience.
  app.get("/stakeholders", async (c) => {
    const { id, pilot } = await authorize(c);
    const [sources, files] = await Promise.all([
      pilot.readSources(id),
      readStakeholderFiles(d, id),
    ]);
    const data = projectCitations(files, sources);
    if (c.req.query("availability") === "1")
      return c.json({ available: data.stakeholders.length >= 2 });
    return c.json(data);
  });
  return app;
}
