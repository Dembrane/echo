import type { Config } from "@dembrane/config";

/**
 * Where Microsoft sends the browser back, when that is not the API's public address. A
 * dashboard that forwards /api and keeps host-only cookies (PR previews, a self-hosted
 * install) holds the sign-in cookies on its own host, so the callback has to arrive there.
 * With a cookie domain the API's address receives them too.
 */
export function signInCallbackOrigin(
  config: Pick<Config, "web" | "http" | "auth">,
): string | undefined {
  return config.web.apiOrigin && !config.auth.cookieDomain ? config.http.dashboardUrl : undefined;
}
