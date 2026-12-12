import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createAuth } from "@dembrane/auth";
import { newId } from "@dembrane/core";
import { schema } from "@dembrane/db";
import { eq, like } from "drizzle-orm";
import { codeSignInGate, createAccount } from "../src/prospect";
import { accountsRoutes } from "../src/routes";
import { KEY_DEFAULT_SCOPE, mintStaffKey, revokeStaffKeys, staffKeyClaims } from "../src/staff-key";
import { admin, call, dropDatabase, type World, world } from "./helpers";

// Sign-in for accounts: codes go only to people with an account or an invitation, and
// sam's staff key is a bearer session that only a staff user can hold.
const run = admin ? describe : describe.skip;
const DB = `accounts_auth_${process.pid}`;

run("accounts sign-in", () => {
  setDefaultTimeout(60_000);
  let w: World;
  const sent: { email: string; purpose: string }[] = [];
  const codes = new Map<string, string>();
  let auth: ReturnType<typeof createAuth>;

  beforeAll(async () => {
    w = await world(DB, accountsRoutes);
    await w.db.insert(schema.staff_policy_grant).values(
      [...KEY_DEFAULT_SCOPE, "staff:support_open"].map((policy) => ({
        id: newId(),
        appUserId: w.people.staff.appUserId as string,
        policy,
        reason: "Synthetic key holder",
      })),
    );
    auth = createAuth({
      db: w.db,
      secret: "s".repeat(48),
      baseURL: "http://localhost:8080",
      trustedOrigins: ["http://localhost:5173"],
      secureCookies: false,
      defaultDirectusRoleId: null,
      codeSignInAllowed: codeSignInGate(w.deps),
      sendCode: async (email, code, purpose) => {
        sent.push({ email, purpose });
        codes.set(email, code);
      },
    });
  });
  afterAll(async () => {
    await w?.close();
    await dropDatabase(DB);
  });

  test("a sign-in code goes to an existing user and to a named signer, never to a stranger", async () => {
    const ask = (email: string) =>
      auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    await ask("admin@example.test");
    await ask("stranger@example.test");
    expect(sent.map((s) => s.email)).toEqual(["admin@example.test"]);
    // Naming someone to sign lets a code reach them before they have an account.
    const offer = await call(w, "POST", `/api/v2/admin/accounts/${w.orgId}/offers`, "staff", {
      template: "subscription",
      language: "en",
      offer_name: "Testdorp",
      items: [{ description: "Licence", quantity: 1, unit_price_cents: 100, vat_rate_bps: 2100 }],
    });
    const docId = (offer.data as unknown as { document: { id: string } }).document.id;
    await call(w, "POST", `/api/v2/orgs/${w.orgId}/account/documents/${docId}/signer`, "admin", {
      name: "New Person",
      email: "new.person@example.test",
    });
    await ask("new.person@example.test");
    expect(sent.at(-1)?.email).toBe("new.person@example.test");
    // Other purposes are left to Better Auth: verifying an existing user's address still works.
    await auth.api.sendVerificationOTP({
      body: { email: "member@example.test", type: "email-verification" },
    });
    expect(sent.at(-1)).toEqual({ email: "member@example.test", purpose: "email-verification" });
  });

  test("a prospect address must pass the same domain checks as registration", async () => {
    for (const email of ["person@.example.com", "person@example..com", "person@example.com."]) {
      await expect(
        createAccount(w.deps, null, {
          organisation_name: "Example town",
          contact_email: email,
          contact_name: null,
          pricing_configuration_reference: null,
          stage: "prospect",
          language: "en",
        }),
      ).rejects.toMatchObject({ code: "demo.contact_email_invalid" });
    }
  });

  test("a contact the accounts package created, still unverified, signs in with a code", async () => {
    const email = "contact@proefstad.example";
    const account = await createAccount(w.deps, null, {
      organisation_name: "Gemeente Proefstad (sample)",
      contact_email: email,
      contact_name: "Proef Contact",
      pricing_configuration_reference: null,
      stage: "prospect",
      language: "nl",
    });
    const before = await w.db
      .select({ verified: schema.auth_user.emailVerified })
      .from(schema.auth_user)
      .where(eq(schema.auth_user.id, account.contact.user_id));
    expect(before[0]?.verified).toBe(false);
    // Through Better Auth's HTTP handler, as the dashboard calls it.
    const post = (path: string, body: unknown) =>
      auth.handler(
        new Request(`http://localhost:8080/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost:5173" },
          body: JSON.stringify(body),
        }),
      );
    const asked = await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
    expect(asked.status).toBe(200);
    const code = codes.get(email);
    expect(code).toBeTruthy();
    const signedIn = await post("/sign-in/email-otp", { email, otp: code });
    expect(signedIn.status).toBe(200);
    expect(((await signedIn.json()) as { user: { id: string } }).user.id).toBe(
      account.contact.user_id,
    );
    expect(signedIn.headers.get("set-cookie")).toContain("dembrane");
    const after = await w.db
      .select({ verified: schema.auth_user.emailVerified })
      .from(schema.auth_user)
      .where(eq(schema.auth_user.id, account.contact.user_id));
    expect(after[0]?.verified).toBe(true);
  });

  test("issuance rolls back if any permission is missing and enforces the key lifetime", async () => {
    const email = "staff@example.test";
    await expect(
      mintStaffKey(w.db, email, "partial", { scope: ["staff:accounts", "staff:billing"] }),
    ).rejects.toThrow("must currently hold every requested permission");
    for (const days of [0, -1, 0.5, 366, Number.NaN]) {
      await expect(mintStaffKey(w.db, email, "partial", { days })).rejects.toThrow("1 to 365");
    }
    expect(await revokeStaffKeys(w.db, "partial")).toBe(0);
  });

  test("a staff key is a bearer session of a staff user; others cannot hold one; revoking ends it", async () => {
    const minted = await mintStaffKey(w.db, "staff@example.test", "sam");
    const session = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${minted.key}` }),
    });
    expect(session?.user.id).toBe(w.people.staff.directusUserId);
    expect(await revokeStaffKeys(w.db, "s%")).toBe(0);
    const sessionId = session?.session.id;
    if (!sessionId) throw new Error("Missing session for test key");
    const bindings = () =>
      w.db
        .select({ id: schema.staff_key_grant.id })
        .from(schema.staff_key_grant)
        .where(eq(schema.staff_key_grant.sessionId, sessionId));
    expect(await bindings()).toHaveLength(KEY_DEFAULT_SCOPE.length);
    expect(minted.expiresAt.getTime() - Date.now()).toBeGreaterThan(300 * 86_400_000);
    await expect(mintStaffKey(w.db, "admin@example.test", "sam")).rejects.toThrow(/not staff/);
    await expect(mintStaffKey(w.db, "nobody@example.test", "sam")).rejects.toThrow(/no user/);
    expect(await revokeStaffKeys(w.db, "sam")).toBe(1);
    expect(await bindings()).toEqual([]);
    const gone = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${minted.key}` }),
    });
    expect(gone).toBeNull();
  });

  test("the default key scope never opens support; a key minted with staff:support_open carries it", async () => {
    expect(KEY_DEFAULT_SCOPE).not.toContain("staff:support_open");
    expect(KEY_DEFAULT_SCOPE).not.toContain("staff:support");
    const minted = await mintStaffKey(w.db, "staff@example.test", "sam-open", {
      scope: ["staff:accounts", "staff:support_open"],
    });
    const [row] = await w.db
      .select({ ua: schema.auth_session.userAgent, at: schema.auth_session.createdAt })
      .from(schema.auth_session)
      .where(eq(schema.auth_session.token, minted.key));
    expect(staffKeyClaims(row?.ua, row?.at ?? new Date())?.scope).toEqual([
      "staff:accounts",
      "staff:support_open",
    ]);
    expect(await revokeStaffKeys(w.db, "sam-open")).toBe(1);
  });

  test("no key is minted with a policy no key may hold, and no session's claim to one is read", async () => {
    await expect(
      mintStaffKey(w.db, "staff@example.test", "reader", {
        scope: ["staff:gtm_ingest"],
      }),
    ).rejects.toThrow("dedicated hashed service key");
    for (const never of [
      "staff:grant",
      "staff:support_join",
      "staff:privacy",
      "staff:webhooks",
      "staff:communications_send",
      "staff:gtm_signals",
      "staff:gtm_match",
      "staff:support",
      "staff:resources_publish",
    ] as const) {
      await expect(
        mintStaffKey(w.db, "staff@example.test", "too-much", {
          scope: ["staff:accounts", never],
        }),
      ).rejects.toThrow(`scope: a key never holds ${never}`);
      expect(
        staffKeyClaims(`staff-api-key:cli|scope=staff:accounts,${never}`, new Date())?.scope,
      ).toEqual(["staff:accounts"]);
    }
    expect(
      staffKeyClaims(
        "staff-api-key:x|until=4102444800|scope=staff:grant,staff:support_join,staff:accounts",
        new Date(),
      )?.scope,
    ).toEqual(["staff:accounts"]);
    expect(
      staffKeyClaims("staff-api-key:cli|scope=staff:grant,staff:support_join", new Date())?.scope,
    ).toEqual([]);
    const rows = await w.db
      .select({ id: schema.auth_session.id })
      .from(schema.auth_session)
      .where(like(schema.auth_session.userAgent, "staff-api-key:too-much%"));
    expect(rows).toEqual([]);
  });
});
