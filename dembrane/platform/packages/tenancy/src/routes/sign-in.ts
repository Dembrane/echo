import { clientIp, type Env, requireOrigin, riskGuard } from "@dembrane/http";
import { p } from "@dembrane/legacy-shape";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import type { TenancyDeps } from "../deps";
import { signInService } from "../service/sign-in";
import { signInSetupService } from "../service/sign-in-setup";
import { helpers } from "./common";
import {
  AddSignInDomain,
  OpenSetupLink,
  SaveSignIn,
  SetSignInEnforcement,
  StartSignInSetup,
  UseSetupLink,
} from "./models";

/** Per address, for the two routes anyone holding a setup link can call. */
const SETUP_LINK = { name: "sso_setup_link", capacity: 30, windowSeconds: 600 };

/**
 * An organisation's Microsoft sign-in: its set-up, connection, domains and enforcement. The
 * two setup link routes carry no session; the token in their body is what is checked, and it
 * stays out of every address the API logs.
 */
export function signInRoutes(deps: TenancyDeps) {
  const svc = signInService(deps);
  const limiter = deps.limiter ?? new RateLimiter(new MemoryRateCounter());
  const flow = signInSetupService(deps, limiter);
  const limited: MiddlewareHandler<Env> = async (c, next) => {
    await limiter.check(SETUP_LINK, clientIp(c));
    await next();
  };
  const h = helpers(deps);
  const base = "/api/v2/orgs/:org_id/sign-in";
  const id = (c: { req: { param(n: "org_id"): string } }) => c.req.param("org_id");
  const fromDashboard: MiddlewareHandler<Env> = async (c, next) => {
    requireOrigin(c, deps.dashboardUrl);
    await next();
  };
  // Each removal has two addresses: DELETE where it risks nothing, and a POST that can carry
  // the typed confirmation, for while Microsoft is required.
  const remove = async (c: Context<Env>) => {
    const who = h.user(c);
    const guard = await riskGuard(c, deps.dashboardUrl);
    return c.json(await svc.remove(who, c.req.param("org_id") as string, guard));
  };
  const removeDomain = async (c: Context<Env>) => {
    const who = h.user(c);
    const org = c.req.param("org_id") as string;
    const domain = c.req.param("domain_id") as string;
    const guard = await riskGuard(c, deps.dashboardUrl);
    return c.json(await svc.removeDomain(who, org, domain, guard));
  };
  return new Hono<Env>()
    .get(base, async (c) => c.json(await svc.get(h.user(c), id(c))))
    .put(base, fromDashboard, async (c) => {
      const who = h.user(c);
      const { body } = await p.validate(c.req, { body: SaveSignIn });
      const guard = await riskGuard(c, deps.dashboardUrl);
      return c.json(await svc.save(who, id(c), body.data, guard));
    })
    .delete(base, fromDashboard, remove)
    .post(`${base}/remove`, fromDashboard, remove)
    .post(`${base}/domains`, fromDashboard, async (c) => {
      const who = h.user(c);
      const { body } = await p.validate(c.req, { body: AddSignInDomain });
      return c.json(await svc.addDomain(who, id(c), body.data.domain));
    })
    .post(`${base}/domains/:domain_id/verify`, fromDashboard, async (c) =>
      c.json(await svc.verifyDomain(h.user(c), id(c), c.req.param("domain_id") as string)),
    )
    .delete(`${base}/domains/:domain_id`, fromDashboard, removeDomain)
    .post(`${base}/domains/:domain_id/remove`, fromDashboard, removeDomain)
    .put(`${base}/enforce`, fromDashboard, async (c) => {
      const who = h.user(c);
      const { body } = await p.validate(c.req, { body: SetSignInEnforcement });
      const guard = await riskGuard(c, deps.dashboardUrl);
      return c.json(await svc.enforce(who, id(c), body.data, guard));
    })
    .get(`${base}/impact`, async (c) =>
      c.json(await svc.impact(h.user(c), id(c), c.req.query("domain_id") ?? null)),
    )
    .post(`${base}/lookup`, fromDashboard, async (c) => {
      const who = h.user(c);
      const { body } = await p.validate(c.req, { body: AddSignInDomain });
      return c.json(await flow.lookup(who, id(c), body.data.domain));
    })
    .put(`${base}/setup`, fromDashboard, async (c) => {
      const who = h.user(c);
      const { body } = await p.validate(c.req, { body: StartSignInSetup });
      return c.json(await flow.start(who, id(c), body.data));
    })
    .delete(`${base}/setup`, fromDashboard, async (c) => c.json(await flow.stop(h.user(c), id(c))))
    .post(`${base}/setup/finish`, fromDashboard, async (c) =>
      c.json(await flow.finish(h.user(c), id(c))),
    )
    .post(`${base}/setup/link`, fromDashboard, async (c) =>
      c.json(await flow.makeLink(h.user(c), id(c))),
    )
    .delete(`${base}/setup/link`, fromDashboard, async (c) =>
      c.json(await flow.revokeLink(h.user(c), id(c))),
    )
    .post("/api/v2/sign-in-setup/open", limited, async (c) => {
      const { body } = await p.validate(c.req, { body: OpenSetupLink });
      return c.json(await flow.openLink(body.data.token));
    })
    .post("/api/v2/sign-in-setup/save", limited, async (c) => {
      const { body } = await p.validate(c.req, { body: UseSetupLink });
      const { token, ...app } = body.data;
      return c.json(await flow.useLink(token, app));
    });
}
