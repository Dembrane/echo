import { describe, expect, test } from "bun:test";
import { createAuth } from "../src/auth";
import { CLOSED_SIGN_IN_ROUTES, GOOGLE_SIGN_IN_ROUTES, SIGN_IN_ROUTES } from "../src/routes";

const options = {
  db: {} as never,
  secret: "s".repeat(48),
  baseURL: "http://localhost:8080",
  trustedOrigins: ["http://localhost:5173"],
  secureCookies: false,
  defaultDirectusRoleId: null,
  sendCode: async () => {},
};
const google = { clientId: "c", clientSecret: "s" };

type Endpoint = { path?: string; options?: { method?: string | string[] } };

/** Every route the library and its plugins answer over HTTP, as "METHOD /path". */
const registered = (auth: ReturnType<typeof createAuth>) =>
  Object.values(auth.api as unknown as Record<string, Endpoint>).flatMap((e) =>
    e.path ? [e.options?.method].flat().map((method) => `${method} ${e.path}`) : [],
  );

const ask = (auth: ReturnType<typeof createAuth>, route: string) => {
  const [method, path] = route.split(" ") as [string, string];
  return auth.handler(
    new Request(`${options.baseURL}/api/auth${path.replace(/:\w+/g, "x")}`, {
      method,
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      ...(method !== "GET" && { body: "{}" }),
    }),
  );
};

describe("the routes sign-in answers", () => {
  test("every route a plugin registers is listed as answered or closed", () => {
    const listed = [
      ...Object.keys(SIGN_IN_ROUTES),
      ...Object.keys(GOOGLE_SIGN_IN_ROUTES),
      ...CLOSED_SIGN_IN_ROUTES,
    ];
    // A route that is new after an upgrade shows here: decide which list it belongs to.
    expect(registered(createAuth({ ...options, google, orgSignIn: {} as never })).sort()).toEqual(
      listed.sort(),
    );
  });

  test("a closed route, or one nobody listed, answers 404", async () => {
    const auth = createAuth({ ...options, google });
    for (const route of [...CLOSED_SIGN_IN_ROUTES, "GET /a-new-route", "GET /get-session/"])
      expect([route, (await ask(auth, route)).status]).toEqual([route, 404]);
  });

  test("Google's routes answer only where Google is set up", async () => {
    const without = createAuth(options);
    for (const route of Object.keys(GOOGLE_SIGN_IN_ROUTES))
      expect([route, (await ask(without, route)).status]).toEqual([route, 404]);
  });
});
