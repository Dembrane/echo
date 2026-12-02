import type { Environment } from "../src";

export default {
  http: {
    // The staging load balancer's address (dembrane/infra/staging, output lb_ip).
    trustedProxies: ["136.81.232.104"],
    publicUrl: "https://api.staging.dembrane.com",
    dashboardUrl: "https://dashboard.staging.dembrane.com",
    portalUrl: "https://portal.staging.dembrane.com",
    docsUrl: "https://docs.staging.dembrane.com",
  },
  database: { poolMax: 5, queuePoolMax: 3 },
  observability: { gcpProject: "dembrane-web-staging", traceSampleRatio: 0 },
  llm: { vertexProject: "dembrane-web-staging" },
  auth: { cookieDomain: "staging.dembrane.com", cookiePrefix: "dembrane-staging" },
  // The dashboard and portal forward /api here, server to server, so the browser stays on
  // one origin and the deploy's check works before the certificate is active.
  web: { apiOrigin: "https://echo-staging-api-1089877593337.europe-west4.run.app" },
  // echo-next serves the popcorn flow page today (the Python stack gates it on
  // SERVE_API_DOCS=1 there, 0 on prod); keeping it on keeps that page for the team.
  popcorn: { showFlow: true },
  // sam takes the three messages of the offer flow from staging (its temp channel), so the
  // whole flow can be tried here before production turns them on.
  accounts: { offerMessages: true },
  // The sample project is seeded here, so it can be tried before production turns it on.
  samples: { enabled: true },
  // Told when a customer replies on a support ticket nobody is assigned to (production sets it in echo-gitops).
  support: { teamEmail: "usama+support@dembrane.com" },
} satisfies Environment;
