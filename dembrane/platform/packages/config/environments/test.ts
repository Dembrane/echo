import type { Environment } from "../src";

export default {
  http: {
    publicUrl: "http://api.test",
    dashboardUrl: "http://dashboard.test",
    portalUrl: "http://portal.test",
  },
  observability: { logLevel: "warn", traceSampleRatio: 0 },
  webhooks: { allowPrivateTargets: true },
  destruction: { mode: "execute", backupRetentionDays: 7 },
} satisfies Environment;
