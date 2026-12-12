import { type Env, requireUser } from "@dembrane/http";
import { p } from "@dembrane/legacy-shape";
import { Hono } from "hono";
import { type AiProvidersDeps, chooseOrg, readOrg, readProject, setProject } from "./service";

const { model, nested, optional, required, nullable, str } = p;

const choice = () =>
  required(nested(model({ provider: required(str()), model: required(nullable(str())) })));
const analysisChoice = () =>
  required(
    nested(
      model({
        provider: required(str()),
        fast: required(nullable(str())),
        smart: required(nullable(str())),
      }),
    ),
  );

/**
 * The AI models routes: anyone in an organisation reads what the account uses, its owners and
 * admins pick a provider and its models (transcription, fast and smart) among what staff allowed (@dembrane/staff), and
 * a project's admins may override the provider for their project.
 */
export function aiProviderRoutes(d: AiProvidersDeps) {
  const app = new Hono<Env>();
  app.get("/api/v2/orgs/:org_id/ai-providers", async (c) =>
    c.json(await readOrg(d, requireUser(c), c.req.param("org_id"))),
  );
  app.put("/api/v2/orgs/:org_id/ai-providers", async (c) => {
    const who = requireUser(c);
    const { body } = await p.validate(c.req, {
      body: model({
        transcription: choice(),
        analysis: analysisChoice(),
        why: optional(nullable(str()), null),
      }),
    });
    const { why, ...choices } = body.data;
    return c.json(await chooseOrg(d, who, c.req.param("org_id"), choices, why));
  });
  app.get("/api/v2/projects/:project_id/ai-provider", async (c) =>
    c.json(await readProject(d, requireUser(c), c.req.param("project_id"))),
  );
  app.put("/api/v2/projects/:project_id/ai-provider", async (c) => {
    const who = requireUser(c);
    const { body } = await p.validate(c.req, {
      body: model({ job: required(str()), provider: required(nullable(str())) }),
    });
    return c.json(
      await setProject(d, who, c.req.param("project_id"), body.data.job, body.data.provider),
    );
  });
  return app;
}
