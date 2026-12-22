import type { Environment } from "../src";

export default {
  http: {
    publicUrl: "http://api.test",
    dashboardUrl: "http://dashboard.test",
    portalUrl: "http://portal.test",
  },
  observability: { logLevel: "warn", traceSampleRatio: 0 },
  // Lets the API and worker boot on the default provider (the image smoke test, the support
  // end to end run). Tests never call Vertex; no GCP project can be named this (IDs are 6 to 30
  // characters), so a stray call bills nobody.
  llm: { vertexProject: "test" },
  webhooks: { allowPrivateTargets: true },
  destruction: { mode: "execute", backupRetentionDays: 7, since: "2000-01-01" },
} satisfies Environment;
