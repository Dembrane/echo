/**
 * A ready account on a developer's machine. Local echo sends no email, so nobody could click the
 * link that confirms a new sign-up; this signs up the normal way and follows the link itself.
 */
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { type Db, schema } from "@dembrane/db";
import { eq } from "drizzle-orm";
import { createAuth } from "../src";

export const LOCAL_EMAIL = "me@dembrane.local";

export async function localAccount(
  db: Db,
  env: Record<string, string | undefined>,
  file: string,
): Promise<{ email: string; password: string | null }> {
  if (env.APP_ENV !== "local") throw new Error("a local account is only made with APP_ENV=local");
  const saved = (await readFile(file, "utf8").catch(() => "")).trim();
  const [known] = await db
    .select({ verified: schema.auth_user.emailVerified })
    .from(schema.auth_user)
    .where(eq(schema.auth_user.email, LOCAL_EMAIL))
    .limit(1);
  if (known?.verified) return { email: LOCAL_EMAIL, password: saved || null };

  let token = "";
  const auth = createAuth({
    db,
    secret: env.AUTH_SECRET ?? "",
    baseURL: "http://localhost:8080",
    trustedOrigins: [],
    secureCookies: false,
    sendCode: async () => {},
    sendVerification: async (_email, _url, t) => {
      token = t;
    },
    defaultDirectusRoleId: null,
  });
  // Random, because the dashboard also answers to other computers on the same network.
  const password = saved || crypto.randomUUID().slice(0, 13);
  // Saved first: an account whose password got lost could not be opened.
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${password}\n`);
  await chmod(file, 0o600);
  if (known) await auth.api.sendVerificationEmail({ body: { email: LOCAL_EMAIL } });
  else await auth.api.signUpEmail({ body: { email: LOCAL_EMAIL, password, name: "Local User" } });
  await auth.api.verifyEmail({ query: { token } });
  return { email: LOCAL_EMAIL, password };
}
