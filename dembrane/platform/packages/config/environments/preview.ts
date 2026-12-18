import type { Environment } from "../src";

// PR previews. Nothing deploys this environment any more; it stays until the preview-only code
// (the preview seed and the PREVIEW_* keys) goes too. A process without its own hosts falls back
// to these.
export default {
  http: {
    // The preview load balancer's address (dembrane/infra/preview/lb.tf).
    trustedProxies: ["136.82.82.95"],
    publicUrl: "https://echo-preview-api-218237812097.europe-west4.run.app",
    dashboardUrl: "https://echo-preview-dashboard-218237812097.europe-west4.run.app",
    portalUrl: "https://echo-preview-portal-218237812097.europe-west4.run.app",
    // A preview has no documentation site of its own. staging's is built from main, the
    // branch a pull request starts from.
    docsUrl: "https://docs.staging.dembrane.com",
  },
  database: { poolMax: 3, queuePoolMax: 2 },
  observability: { traceSampleRatio: 0 },
  auth: { cookiePrefix: "dembrane-preview" },
  web: { apiOrigin: "https://echo-preview-api-218237812097.europe-west4.run.app" },
  // Preview has never delivered project webhooks. The default turned on to match prod;
  // turning preview on too is a separate decision about whose endpoints it may reach.
  webhooks: { enabled: false },
  // A preview has no sam inbox, so nothing is sent; on, the timeline records the invoice
  // request and the offer flow can be walked end to end.
  accounts: { offerMessages: true },
  // A preview seeds the sample project, so a pull request that touches it can be walked.
  samples: { enabled: true },
  // Report v2 (the report map) is tried here before production turns it on.
  reports: { enableReportV2: true },
} satisfies Environment;
