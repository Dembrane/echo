import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { connect, createDb, createTestDatabase, schema } from "@dembrane/db";
import { eq } from "drizzle-orm";
import { createAuth } from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
test.skipIf(!admin)(
  "a separate staff host receives no new product cookies, even with an older parent domain configured",
  async () => {
    const name = "echo_cookies_" + randomUUID().replaceAll("-", "");
    const db = createDb({ url: await createTestDatabase(admin as string, name), poolMax: 2 });
    try {
      const baseURL = "https://api.example.test";
      const origin = "https://dashboard.example.test";
      const config = {
        db: db.db,
        secret: randomUUID() + randomUUID(),
        baseURL,
        trustedOrigins: [origin],
        cookiePrefix: "echo-test",
        cookieDomain: "example.test",
        secureCookies: true,
        defaultDirectusRoleId: null,
        sendCode: async () => {},
      };
      const shared = createAuth(config);
      const external = createAuth({ ...config, isolateCookies: true });
      const user = { email: "person@example.test", password: randomUUID() };
      const {
        user: { id },
      } = await shared.api.signUpEmail({ body: { ...user, name: "Test" } });
      await db.db
        .update(schema.auth_user)
        .set({ emailVerified: true })
        .where(eq(schema.auth_user.id, id));
      const login = async (auth: ReturnType<typeof createAuth>) => {
        const response = await auth.handler(
          new Request(baseURL + "/api/auth/sign-in/email", {
            method: "POST",
            headers: { origin, "content-type": "application/json" },
            body: JSON.stringify(user),
          }),
        );
        expect(response.status).toBe(200);
        const cookie = response.headers.getSetCookie().find((s) => s.includes(".session_token="));
        if (!cookie) throw new Error("Missing session cookie");
        const [pair, ...attributes] = cookie.split(";").map((s) => s.trim());
        return {
          pair: pair as string,
          name: pair?.split("=")[0],
          attributes: attributes.map((a) => a.toLowerCase()),
        };
      };
      const before = await login(shared);
      expect(before.attributes).toContain("domain=example.test");
      const after = await login(external);
      expect(after.name).toBe("__Host-echo-test.session_token");
      expect(after.attributes.some((s) => s.startsWith("domain="))).toBe(false);
      for (const flag of ["secure", "httponly", "path=/"]) expect(after.attributes).toContain(flag);
      const session = async (cookie: string) =>
        external.api.getSession({ headers: new Headers({ cookie }) });
      expect(await session(before.pair)).toBeNull();
      expect((await session(after.pair))?.user.id).toBe(id);
    } finally {
      await db.close();
      const controller = connect(admin as string, { max: 1, onnotice: () => {} });
      try {
        await controller`drop database if exists ${controller(name)} with(force)`;
      } finally {
        await controller.end();
      }
    }
  },
  60000,
);
