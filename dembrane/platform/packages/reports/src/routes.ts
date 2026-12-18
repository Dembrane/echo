import type { Access } from "@dembrane/access";
import type { Db } from "@dembrane/db";
import { type Env, requireUser } from "@dembrane/http";
import type { JobSink } from "@dembrane/queue";
import type { RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import * as reports from "./service";
import { reportsStorage } from "./storage";
import { reportV2Routes } from "./v2/routes";

export interface ReportRoutesDeps {
  readonly db: Db;
  readonly access: Access;
  readonly queue?: JobSink;
  readonly limiter?: RateLimiter;
  readonly enableReportV2?: boolean;
  readonly now?: () => Date;
}

/**
 * The report timeline bundle (/api/v2/bff) and Report v2 dashboard/public routes.
 */
export function reportRoutes(deps: ReportRoutesDeps) {
  const d: reports.ReportDeps = {
    store: reportsStorage(deps.db),
    access: deps.access,
    now: deps.now ?? (() => new Date()),
  };
  const app = new Hono<Env>();

  app.get("/api/v2/bff/reports/:report_id/timeline", async (c) => {
    const who = requireUser(c);
    return c.json(await reports.reportTimeline(d, who, c.req.param("report_id")));
  });

  app.route("/", reportV2Routes(deps));

  return app;
}
