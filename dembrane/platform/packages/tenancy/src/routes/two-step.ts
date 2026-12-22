import { UnauthenticatedError } from "@dembrane/core";
import { type Ctx, type Env, riskGuard } from "@dembrane/http";
import { p } from "@dembrane/legacy-shape";
import { Hono } from "hono";
import type { TenancyDeps } from "../deps";
import { type Browser, twoStepService } from "../service/two-step";
import { helpers } from "./common";
import { TwoStepBody, TwoStepProviderBody } from "./models";

/** Required two-step sign-in: an organisation's setting, and where the caller stands. */
export function twoStepRoutes(deps: TenancyDeps) {
  const svc = twoStepService(deps);
  const h = helpers(deps);
  const org = "/api/v2/orgs/:org_id";
  const id = (c: { req: { param(n: "org_id"): string } }) => c.req.param("org_id");

  const browser = (c: Ctx): Browser => {
    h.user(c);
    const session = c.get("session");
    if (!session) throw new UnauthenticatedError("auth.session_expired");
    return {
      userId: session.userId,
      signIn: {
        secondStepAt: session.secondStepAt,
        providerSecondStep: session.providerSecondStep,
        ssoTenantId: session.ssoTenantId,
      },
    };
  };

  return new Hono<Env>()
    .get(`${org}/two-step`, async (c) => c.json(await svc.view(id(c), h.user(c), browser(c))))
    .put(`${org}/two-step`, async (c) => {
      const who = h.user(c);
      const { body } = await p.validate(c.req, { body: TwoStepBody });
      const guard = await riskGuard(c, deps.dashboardUrl);
      return c.json(await svc.setPolicy(who, id(c), browser(c), body.data, guard));
    })
    .put(`${org}/two-step/providers/:provider`, async (c) => {
      const who = h.user(c);
      const { body } = await p.validate(c.req, { body: TwoStepProviderBody });
      const guard = await riskGuard(c, deps.dashboardUrl);
      return c.json(
        await svc.setProvider(
          who,
          id(c),
          browser(c),
          c.req.param("provider"),
          body.data.confirmed,
          guard,
        ),
      );
    })
    .post(`${org}/members/:user_id/two-step/reset`, async (c) => {
      const who = h.user(c);
      const guard = await riskGuard(c, deps.dashboardUrl);
      return c.json(await svc.reset(who, id(c), c.req.param("user_id"), guard));
    })
    .get("/api/v2/me/two-step", async (c) => c.json(await svc.mine(browser(c))))
    .post("/api/v2/me/two-step/codes-seen", async (c) => c.json(await svc.codesSeen(browser(c))))
    .post("/api/v2/me/two-step/skip", async (c) => {
      const mine = browser(c);
      const body = (await c.req.json().catch(() => null)) as { org_id?: unknown } | null;
      const orgId = typeof body?.org_id === "string" ? body.org_id : null;
      return c.json(await svc.skip(mine, orgId));
    });
}
