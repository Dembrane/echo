import { HELD_FOR_DEMO, heldForDemo } from "@dembrane/access";
import { EMAIL_RE, normaliseEmail } from "@dembrane/account";
import { NotFoundError, newId, ValidationError, withoutTrailingSlashes } from "@dembrane/core";
import { schema } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import { and, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { AccountsDeps, Conn } from "./deps";
import { emit } from "./events";
import type { Language } from "./offer";
import { store } from "./storage";
import { ensureBillingTask } from "./tasks";

export interface CreateAccountInput {
  readonly organisation_name: string;
  readonly contact_email: string;
  readonly contact_name: string | null;
  readonly pricing_configuration_reference: string | null;
  readonly stage: "prospect" | "customer";
  readonly language: Language;
  /** A fixed id makes a rerun find the same organisation (demo seeds). */
  readonly org_id?: string;
}

export interface CreateAccountResult {
  readonly org_id: string;
  readonly created: boolean;
  readonly contact: { readonly user_id: string; readonly created: boolean };
  readonly pricing_configuration_id: string | null;
  readonly continue_url: string;
}

/** A dashboard path behind the sign-in: someone signed out signs in first, then lands there. */
export function signInUrl(dashboardUrl: string, path: string): string {
  return `${withoutTrailingSlashes(dashboardUrl)}/login?next=${encodeURIComponent(path)}`;
}

/** Where "Continue in dembrane" leads: the sign-in, then the organisation's account page. */
export function continueUrl(dashboardUrl: string, orgId: string): string {
  return signInUrl(dashboardUrl, `/o/${orgId}/account`);
}

/**
 * Creates (or finds) a customer organisation with its contact as admin. The contact signs
 * in with a code sent to their address; a password is set only when `password` is given,
 * which only the demo seed does. Idempotent: the organisation is found by its fixed id or
 * by the needs form it came from, the contact by email, and nothing is duplicated.
 */
export async function createAccount(
  d: AccountsDeps,
  actor: Signed | null,
  input: CreateAccountInput,
  /**
   * `hold`: the contact gets nothing of the organisation until released (a demo made in
   * echo gives its contact the organisation when staff publish it, never before). No
   * membership is written here, and someone new cannot sign in either. The caller records
   * the contact as held on its demo; releaseHeldContacts reads that.
   */
  opts: { password?: string; hold?: boolean } = {},
): Promise<CreateAccountResult> {
  const email = normaliseEmail(input.contact_email);
  if (!EMAIL_RE.test(email)) throw new ValidationError("demo.contact_email_invalid");
  const now = d.now();
  const nowIso = now.toISOString();
  const pricing = input.pricing_configuration_reference
    ? await store.pricingByReference(d.db, input.pricing_configuration_reference)
    : null;
  if (input.pricing_configuration_reference && !pricing)
    throw new NotFoundError("demo.needs_form_not_found");
  const passwordHash = opts.password
    ? await Bun.password.hash(opts.password, { algorithm: "argon2id" })
    : null;

  return d.db.transaction(async (tx) => {
    const staffAppUser = actor?.appUserId ?? null;
    // The organisation: by fixed id, else by the needs form it came from, else new.
    let orgId = input.org_id ?? null;
    let existing = orgId ? await store.org(tx, orgId) : null;
    if (!existing && pricing) {
      const [row] = await tx
        .select()
        .from(schema.org)
        .where(
          and(
            eq(schema.org.origin_pricing_configuration_id, pricing.id),
            isNull(schema.org.deleted_at),
          ),
        )
        .limit(1);
      existing = row ?? null;
    }
    if (existing?.deleted_at) throw new ValidationError("demo.organisation_deleted");
    orgId = existing?.id ?? orgId ?? newId();
    if (!existing)
      await store.insertOrg(tx, {
        id: orgId,
        name: input.organisation_name,
        name_confirmed_at: nowIso,
        account_stage: input.stage,
        origin_pricing_configuration_id: pricing?.id ?? null,
        created_by: staffAppUser,
        created_at: nowIso,
        updated_at: nowIso,
      });
    else if (!existing.account_stage)
      await store.updateOrg(tx, orgId, { account_stage: input.stage, updated_at: nowIso });
    if (pricing) await store.linkPricing(tx, pricing.id, orgId);
    if (!(await store.billing(tx, orgId)))
      await store.insertBilling(tx, {
        id: newId(),
        org_id: orgId,
        tier: "free",
        payment_mode: "none",
        billing_email: email,
        created_by: staffAppUser,
        created_at: nowIso,
        updated_at: nowIso,
      });

    const contact = await ensureUser(tx, {
      email,
      name: input.contact_name,
      passwordHash,
      nowIso,
      holdSignIn: opts.hold === true,
    });
    if (!opts.hold) await makeAdmin(tx, orgId, contact.appUserId, nowIso);

    // A customer is invoiced, so billing details wait from the start. A prospect is not
    // until an offer exists; pushing one adds the task then.
    if ((existing?.account_stage ?? input.stage) !== "prospect")
      await ensureBillingTask(d, tx, orgId, actor?.directusUserId ?? null);
    if (!existing)
      await emit(d, tx, {
        orgId,
        actor: { kind: actor ? "staff" : "system", userId: actor?.directusUserId ?? null },
        type: "account.created",
        detail: {
          stage: input.stage,
          contact: email,
          needs_form: pricing?.reference ?? null,
        },
      });
    return {
      org_id: orgId,
      created: !existing,
      contact: { user_id: contact.userId, created: contact.created },
      pricing_configuration_id: pricing?.id ?? null,
      continue_url: continueUrl(d.settings.dashboardUrl, orgId),
    };
  });
}

/** The person as admin of the organisation: a new membership, or a removed one restored. */
async function makeAdmin(tx: Conn, orgId: string, appUserId: string, nowIso: string) {
  const membership = await store.orgMembership(tx, orgId, appUserId);
  if (!membership)
    await tx.insert(schema.org_membership).values({
      id: newId(),
      org_id: orgId,
      user_id: appUserId,
      role: "admin",
      created_at: nowIso,
      updated_at: nowIso,
    });
  else if (membership.deleted_at)
    await tx
      .update(schema.org_membership)
      .set({ deleted_at: null, role: "admin", updated_at: nowIso })
      .where(eq(schema.org_membership.id, membership.id));
}

/**
 * A person as admin of the demo's workspace, the role "Join as admin" gives: the contact
 * when the demo is released or handed over, and the @dembrane.com staff member who made it
 * from the seed on (unless they are its contact too). Admin of the organisation already
 * reaches it, but the workspace list and the organisation page show direct memberships
 * only, so without this row the demo is hidden once its onboarding step is done. Only a
 * live workspace of this organisation: a shared staff demo workspace is not theirs to
 * join. Any row at all, a removed one included, means the person was there and someone
 * decided about it, so it is left as it is and nothing is revived. Sends nothing. True
 * when it added the row.
 */
export async function joinDemoWorkspace(
  tx: Conn,
  orgId: string,
  workspaceId: string,
  appUserId: string,
  nowIso: string,
  makerDemoId?: string,
): Promise<boolean> {
  // The workspace row is locked for the rest of the caller's transaction: workspace
  // membership has no unique (workspace, user) index, so two callers at once (a seed run
  // resumed by recovery while the first still runs, or a seed beside a release) would both
  // find no row and both insert. The second now waits and finds the first one's row.
  const [ws] = await tx
    .select({ id: schema.workspace.id })
    .from(schema.workspace)
    .where(
      and(
        eq(schema.workspace.id, workspaceId),
        eq(schema.workspace.org_id, orgId),
        isNull(schema.workspace.deleted_at),
      ),
    )
    .limit(1)
    .for("update");
  if (!ws) return false;
  const [row] = await tx
    .select({ id: schema.workspace_membership.id })
    .from(schema.workspace_membership)
    .where(
      and(
        eq(schema.workspace_membership.workspace_id, workspaceId),
        eq(schema.workspace_membership.user_id, appUserId),
      ),
    )
    .limit(1);
  if (row) return false;
  let grant: { id: string; expiresAt: Date | null } | undefined;
  if (makerDemoId) {
    // Recovery may resume a build after the maker has left or changed jobs.
    // Only the grant that was live when this demo started can add the maker.
    const {
      staff_policy_grant: g,
      app_user: u,
      directus_users: du,
      directus_roles: r,
      account_demo: d,
    } = schema;
    [grant] = await tx
      .select({ id: g.id, expiresAt: g.expiresAt })
      .from(g)
      .innerJoin(u, eq(u.id, g.appUserId))
      .innerJoin(du, eq(du.id, u.directus_user_id))
      .innerJoin(r, eq(r.id, du.role))
      .innerJoin(d, eq(d.createdBy, du.id))
      .where(
        and(
          eq(d.id, makerDemoId),
          eq(g.appUserId, appUserId),
          eq(du.status, "active"),
          eq(r.name, "Administrator"),
          eq(g.policy, "staff:accounts"),
          eq(g.access, "write"),
          lte(g.createdAt, d.createdAt),
          isNull(g.revokedAt),
          or(isNull(g.expiresAt), gt(g.expiresAt, new Date(nowIso))),
        ),
      )
      .limit(1)
      .for("share");
    if (!grant) return false;
  }
  const membershipId = newId();
  await tx.insert(schema.workspace_membership).values({
    id: membershipId,
    workspace_id: workspaceId,
    user_id: appUserId,
    role: "admin",
    source: makerDemoId ? "staff_demo" : "direct",
    expires_at: grant?.expiresAt?.toISOString() ?? null,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (makerDemoId && grant)
    await tx
      .insert(schema.staff_demo_workspace_access)
      .values({ membershipId, grantId: grant.id, demoId: makerDemoId });
  return true;
}

/**
 * The identity rows Better Auth's own signup would make (auth_user, the directus_users row
 * foreign keys still point at, the app_user memberships use), for someone we add rather
 * than someone who signs up. Existing rows are reused; a password is only ever added.
 */
export async function ensureUser(
  tx: Conn,
  u: {
    email: string;
    name: string | null;
    passwordHash: string | null;
    nowIso: string;
    directusRoleId?: string | null;
    /** A new user starts as a Directus draft: no sign-in code until released. */
    holdSignIn?: boolean;
  },
): Promise<{ userId: string; appUserId: string; created: boolean }> {
  const found = await store.identityByEmail(tx, u.email);
  const userId = found?.id ?? newId();
  const created = !found;
  const name = u.name?.trim() || u.email.split("@")[0] || u.email;
  const at = new Date(u.nowIso);
  if (!found)
    await tx.insert(schema.auth_user).values({
      id: userId,
      name,
      email: u.email,
      // A code sign-in verifies the address; the demo's password login needs it verified.
      emailVerified: u.passwordHash !== null,
      createdAt: at,
      updatedAt: at,
    });
  else if (u.passwordHash)
    await tx
      .update(schema.auth_user)
      .set({ emailVerified: true, updatedAt: at })
      .where(eq(schema.auth_user.id, userId));
  const [first, ...rest] = name.split(" ");
  const role =
    u.directusRoleId ??
    (
      await tx
        .select({ role: schema.directus_settings.public_registration_role })
        .from(schema.directus_settings)
        .limit(1)
    )[0]?.role ??
    null;
  await tx
    .insert(schema.directus_users)
    .values({
      id: userId,
      email: u.email,
      first_name: first || null,
      last_name: rest.join(" ") || null,
      status: u.holdSignIn ? "draft" : "active",
      role,
      provider: "default",
      ...(u.passwordHash && { password: u.passwordHash }),
    })
    .onConflictDoNothing();
  if (u.directusRoleId)
    await tx
      .update(schema.directus_users)
      .set({ role: u.directusRoleId })
      .where(eq(schema.directus_users.id, userId));
  if (u.passwordHash) {
    await tx
      .update(schema.directus_users)
      .set({ password: u.passwordHash })
      .where(eq(schema.directus_users.id, userId));
    const [cred] = await tx
      .select({ id: schema.auth_account.id })
      .from(schema.auth_account)
      .where(
        and(
          eq(schema.auth_account.userId, userId),
          eq(schema.auth_account.providerId, "credential"),
        ),
      )
      .limit(1);
    if (cred)
      await tx
        .update(schema.auth_account)
        .set({ password: u.passwordHash, updatedAt: at })
        .where(eq(schema.auth_account.id, cred.id));
    else
      await tx.insert(schema.auth_account).values({
        id: newId(),
        userId,
        accountId: userId,
        providerId: "credential",
        password: u.passwordHash,
        createdAt: at,
        updatedAt: at,
      });
  }
  let app = await store.appUserByDirectusId(tx, userId);
  if (!app) {
    const appUserId = newId();
    await tx.insert(schema.app_user).values({
      id: appUserId,
      directus_user_id: userId,
      email: u.email,
      display_name: name,
      created_at: u.nowIso,
      updated_at: u.nowIso,
    });
    app = await store.appUser(tx, appUserId);
  }
  return { userId, appUserId: (app as { id: string }).id, created };
}

/** Whether a sign-in code may go to this address (Better Auth's email OTP gate). */
export function codeSignInGate(d: Pick<AccountsDeps, "db" | "now">) {
  return (email: string) => store.mayReceiveCode(d.db, email, d.now());
}

/**
 * Hands a demo placed in an organisation its contact already works in over to them: its
 * workspace is no longer held back and opens to the organisation like any new workspace,
 * and the contact joins it as admin under joinDemoWorkspace's rule. Their organisation role
 * is left as it is. Only publishing with the email on calls this, never releaseHeldContacts
 * (these demos hold no contact). Sends nothing; a second call changes nothing.
 */
export async function handOverDemo(
  c: Conn,
  orgId: string,
  seed: { readonly workspace_id: string; readonly contact_user_id: string },
  now: Date,
): Promise<void> {
  const nowIso = now.toISOString();
  const [ws] = await c
    .select({ settings: schema.workspace.settings })
    .from(schema.workspace)
    .where(and(eq(schema.workspace.id, seed.workspace_id), eq(schema.workspace.org_id, orgId)))
    .limit(1)
    .for("update");
  if (ws && heldForDemo(ws.settings)) {
    const { [HELD_FOR_DEMO]: _held, ...settings } = (ws.settings ?? {}) as Record<string, unknown>;
    await c
      .update(schema.workspace)
      .set({ settings, visibility: "open_to_organisation", updated_at: nowIso })
      .where(eq(schema.workspace.id, seed.workspace_id));
  }
  const contact = await store.appUserByDirectusId(c, seed.contact_user_id);
  if (contact) await joinDemoWorkspace(c, orgId, seed.workspace_id, contact.id, nowIso);
}

/**
 * Gives the contacts held by this organisation's demos what they wait for: the admin
 * membership, a place in the demo's workspace and, for someone new, the sign-in. Called
 * when staff publish a demo with sign-in, send something the customer must act on, or
 * enable the account, so each of those leaves the contact able to open the organisation
 * and find the demo in it. Sends nothing: the invitation,
 * the document or the staff who enabled the account is what tells them. A contact is let
 * in once; a second call changes nothing. A demo placed in an organisation its contact
 * already works in holds no contact, so none of these calls hands it over or touches its
 * contact's role there: only publishing it with the email on does (handOverDemo).
 */
export async function releaseHeldContacts(c: Conn, orgId: string, now: Date): Promise<void> {
  // Locked, so two releases at the same moment add one membership.
  const demos = await c
    .select({ id: schema.account_demo.id, seed: schema.account_demo.seed })
    .from(schema.account_demo)
    .where(
      and(
        eq(schema.account_demo.orgId, orgId),
        sql`${schema.account_demo.seed}->>'contact_held' = 'true'`,
      ),
    )
    .for("update");
  for (const demo of demos) {
    const seed = demo.seed as { contact_user_id: string; workspace_id?: string };
    const contact = await store.appUserByDirectusId(c, seed.contact_user_id);
    if (contact) {
      await makeAdmin(c, orgId, contact.id, now.toISOString());
      if (seed.workspace_id)
        await joinDemoWorkspace(c, orgId, seed.workspace_id, contact.id, now.toISOString());
    }
    await c
      .update(schema.account_demo)
      .set({ seed: { ...seed, contact_held: false }, updatedAt: now })
      .where(eq(schema.account_demo.id, demo.id));
  }
  // Someone new was created unable to sign in; as a member they now can.
  const members = c
    .select({ id: schema.app_user.directus_user_id })
    .from(schema.org_membership)
    .innerJoin(schema.app_user, eq(schema.app_user.id, schema.org_membership.user_id))
    .where(and(eq(schema.org_membership.org_id, orgId), isNull(schema.org_membership.deleted_at)));
  await c
    .update(schema.directus_users)
    .set({ status: "active" })
    .where(
      and(eq(schema.directus_users.status, "draft"), inArray(schema.directus_users.id, members)),
    );
}
