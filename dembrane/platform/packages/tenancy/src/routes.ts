import type { Env } from "@dembrane/http";
import { Hono } from "hono";
import type { TenancyDeps } from "./deps";
import { accessRoutes } from "./routes/access";
import { orgRoutes } from "./routes/orgs";
import { roleRoutes } from "./routes/roles";
import { settingsRoutes } from "./routes/settings";
import { signInRoutes } from "./routes/sign-in";
import { twoStepRoutes } from "./routes/two-step";
import { workspaceRoutes } from "./routes/workspaces";

/** Orgs, workspaces, their settings and members, access requests, support access and project shares. */
export function tenancyRoutes(deps: TenancyDeps) {
  return new Hono<Env>()
    .route("/", workspaceRoutes(deps))
    .route("/", settingsRoutes(deps))
    .route("/", accessRoutes(deps))
    .route("/", signInRoutes(deps))
    .route("/", orgRoutes(deps))
    .route("/", twoStepRoutes(deps))
    .route("/", roleRoutes(deps));
}
