import type { Environment } from "../src";

export default {
  http: {
    publicUrl: "https://api.dembrane.com",
    dashboardUrl: "https://dashboard.dembrane.com",
    portalUrl: "https://portal.dembrane.com",
    docsUrl: "https://docs.dembrane.com",
  },
  database: { poolMax: 10, queuePoolMax: 10 },
  observability: { gcpProject: "dembrane-web-prod", traceSampleRatio: 0 },
  llm: { vertexProject: "dembrane-web-prod" },
  auth: { cookieDomain: "dembrane.com" },
  billing: { customerJobs: "on" },
  // OpenStad (Draad) places published decks in its widgets. Add a partner's or a
  // municipality's site here once we have agreed to it.
  popcorn: { embedOrigins: ["https://openstad.dev", "https://*.openstad.dev"] },
} satisfies Environment;
