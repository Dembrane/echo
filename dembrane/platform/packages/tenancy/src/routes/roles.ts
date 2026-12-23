import type { Env } from "@dembrane/http";
import { p } from "@dembrane/legacy-shape";
import { Hono } from "hono";
import type { TenancyDeps } from "../deps";
import {
  accessReportService,
  agentsCsv,
  invitationsCsv,
  peopleCsv,
  permissionsCsv,
  webhooksCsv,
} from "../service/access-report";
import { roleService } from "../service/roles";
import { helpers } from "./common";
import { AccessReportQuery, SaveRole } from "./models";

/** /api/v2/orgs/:org_id/roles and /access-report: for the organisation's owners and admins. */
export function roleRoutes(deps: TenancyDeps) {
  const svc = roleService(deps);
  const report = accessReportService(deps);
  const h = helpers(deps);
  const roles = "/api/v2/orgs/:org_id/roles";
  const reportBase = "/api/v2/orgs/:org_id/access-report";
  const id = (c: { req: { param(n: "org_id"): string } }) => c.req.param("org_id");
  const csv = (filename: string, body: string) =>
    new Response(body, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
        // Names and addresses: never kept by a cache.
        "cache-control": "no-store",
      },
    });
  return new Hono<Env>()
    .get(roles, async (c) => c.json(await svc.list(h.user(c), id(c))))
    .post(roles, async (c) => {
      const who = h.user(c);
      const { body } = await p.validate(c.req, { body: SaveRole });
      return c.json(await svc.create(who, id(c), body.data));
    })
    .put(`${roles}/:role_id`, async (c) => {
      const who = h.user(c);
      const { body } = await p.validate(c.req, { body: SaveRole });
      return c.json(await svc.update(who, id(c), c.req.param("role_id"), body.data));
    })
    .delete(`${roles}/:role_id`, async (c) =>
      c.json(await svc.remove(h.user(c), id(c), c.req.param("role_id"))),
    )
    .get(reportBase, async (c) => c.json(await report.get(h.user(c), id(c))))
    .post(`${reportBase}/reviews`, async (c) => c.json(await report.review(h.user(c), id(c))))
    .get(`${reportBase}/invitations.csv`, async (c) => {
      const who = h.user(c);
      const { query } = await p.validate(c.req, { query: AccessReportQuery });
      const data = await report.get(who, id(c));
      return csv("access-invitations.csv", invitationsCsv(data, query.language));
    })
    .get(`${reportBase}/agents.csv`, async (c) => {
      const who = h.user(c);
      const { query } = await p.validate(c.req, { query: AccessReportQuery });
      const data = await report.get(who, id(c));
      return csv("access-agents.csv", agentsCsv(data, query.language));
    })
    .get(`${reportBase}/webhooks.csv`, async (c) => {
      const who = h.user(c);
      const { query } = await p.validate(c.req, { query: AccessReportQuery });
      const data = await report.get(who, id(c));
      return csv("access-webhooks.csv", webhooksCsv(data, query.language));
    })
    .get(`${reportBase}/people.csv`, async (c) => {
      const who = h.user(c);
      const { query } = await p.validate(c.req, { query: AccessReportQuery });
      const data = await report.get(who, id(c));
      return csv("access-people.csv", peopleCsv(data, query.language));
    })
    .get(`${reportBase}/permissions.csv`, async (c) => {
      const who = h.user(c);
      const { query } = await p.validate(c.req, { query: AccessReportQuery });
      const data = await report.get(who, id(c));
      return csv("access-permissions.csv", permissionsCsv(data, query.language));
    });
}
