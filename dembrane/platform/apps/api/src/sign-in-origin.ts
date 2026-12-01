import type { Config } from "@dembrane/config";

/**
 * Where Microsoft sends the browser back: the API, or the dashboard where the dashboard's
 * server forwards /api, because there the sign-in cookies live on the dashboard's host.
 */
export function signInCallbackOrigin(config: Pick<Config, "web" | "http">): string | undefined {
  return config.web?.apiOrigin ? config.http.dashboardUrl : undefined;
}
