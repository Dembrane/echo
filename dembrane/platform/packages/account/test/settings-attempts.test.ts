import { describe, expect, test } from "bun:test";
import { PlatformError } from "@dembrane/core";
import type { Env, Signed } from "@dembrane/http";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import type { AccountDeps } from "../src/deps";
import { settingsRoutes } from "../src/settings";

const ROUTES = [
  ["PATCH", "password", { current_password: "guess", new_password: "A-long-new-password-1!" }],
  ["POST", "tfa/generate", { password: "guess" }],
  ["POST", "tfa/enable", { otp: "000000", secret: "x" }],
  ["POST", "tfa/disable", { otp: "000000" }],
] as const;

function setup() {
  let checks = 0;
  const check = async <T>(answer: T) => {
    checks++;
    return answer;
  };
  const deps = {
    db: {},
    auth: { api: { getSession: async () => null } },
    limiter: new RateLimiter(new MemoryRateCounter()),
    identity: {
      changePassword: () => check("wrong_current"),
      generateTotp: () => check("wrong_password"),
      totpEnabled: async () => false,
      enableTotp: () => check("invalid"),
      disableTotp: () => check("invalid"),
    },
  } as unknown as AccountDeps;
  const app = new Hono<Env>();
  app.use(async (c, next) => {
    const id = c.req.header("x-as") ?? "d1";
    c.set("principal", { appUserId: id, directusUserId: id, isStaff: false } satisfies Signed);
    await next();
  });
  app.route("/", settingsRoutes(deps));
  app.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ code: err.code }, err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );
  const call = (route: (typeof ROUTES)[number], as = "d1") =>
    app.request(`/api/user-settings/${route[1]}`, {
      method: route[0],
      headers: { "content-type": "application/json", "x-as": as },
      body: JSON.stringify(route[2]),
    });
  return { call, checks: () => checks };
}

describe("password and code checks in account settings", () => {
  for (const route of ROUTES) {
    test(`${route[1]} stops checking after a handful of tries`, async () => {
      const { call, checks } = setup();
      const statuses: number[] = [];
      for (let i = 0; i < 15; i++) statuses.push((await call(route)).status);
      expect(statuses.slice(10)).toEqual([429, 429, 429, 429, 429]);
      expect(checks()).toBe(10);
      // Counted per person: someone else is unaffected.
      expect((await call(route, "d2")).status).not.toBe(429);
    });
  }
});
