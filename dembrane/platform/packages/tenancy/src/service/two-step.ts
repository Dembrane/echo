import { assertOrgOpen } from "@dembrane/access";
import { noteChange } from "@dembrane/audit";
import {
  codesNeverShown,
  DEFAULT_SKIPS,
  type MemberFacts,
  markCodesShown,
  memberFacts,
  passedCode,
  type SignIn,
  type Standing,
  skipToday,
  standingOf,
  standings,
  TWO_STEP_PROVIDERS,
  type TwoStepProvider,
} from "@dembrane/auth";
import { BadRequestError, ForbiddenError, NotFoundError } from "@dembrane/core";
import { schema } from "@dembrane/db";
import { type RiskGuard, type Signed, typedName } from "@dembrane/http";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { requireOnboarded } from "../context";
import { type Conn, isUuid } from "../db";
import { clock, type TenancyDeps } from "../deps";
import { type TwoStepNotice, tellOwners } from "../owner-notices";
import { appUser } from "../storage/people";
import { activeOrgMembership, orgById } from "../storage/tenancy";
import { removeTwoStep } from "../two-step-reset";
import { testSaysSecondStep } from "./sign-in";

const { org_two_step_policy, org_two_step_provider, org_sso_connection } = schema;
const MANAGERS = ["owner", "admin"];

export async function requiresTwoStep(conn: Conn, orgId: string): Promise<boolean> {
  const [row] = await conn
    .select({ required: org_two_step_policy.required })
    .from(org_two_step_policy)
    .where(eq(org_two_step_policy.org_id, orgId));
  return row?.required === true;
}

export type TwoStepStatus = "app" | "provider" | "skipping" | "not_set_up";

/**
 * How one person stands, as the Sign-in page and the access report both say it. Set up
 * counts the person, however they sign in; the rest is what they have left.
 */
export function twoStepStatus(m: MemberFacts, required: boolean) {
  const { state, skipsLeft } = standingOf(m.facts, null);
  const status: TwoStepStatus =
    state === "met"
      ? m.facts.twoFactorEnabled
        ? "app"
        : "provider"
      : required && skipsLeft > 0
        ? "skipping"
        : "not_set_up";
  return { status, skipsLeft: status === "skipping" ? skipsLeft : null };
}

/** The sign-in behind a dashboard request, as two-step judges it. */
export interface Browser {
  readonly userId: string;
  readonly signIn: SignIn;
}

/** An organisation's requirement of two-step sign-in, and where its people stand. */
export function twoStepService(deps: TenancyDeps) {
  const { db } = deps;

  async function requireRole(orgId: string, who: Signed, minimum: "admin" | "owner") {
    const member = requireOnboarded(who);
    const row = isUuid(orgId) ? await activeOrgMembership(db, orgId, member.appUserId) : null;
    const org = row ? await orgById(db, orgId) : null;
    if (!row || !org || org.deleted_at) throw new ForbiddenError("organisation.no_access");
    assertOrgOpen(org.id);
    if (minimum === "owner" && row.role !== "owner")
      throw new ForbiddenError("organisation.owner_only");
    if (!MANAGERS.includes(row.role)) throw new ForbiddenError("organisation.admin_only");
    return { member, role: row.role, org };
  }

  async function policy(conn: Conn, orgId: string) {
    const [row] = await conn
      .select()
      .from(org_two_step_policy)
      .where(eq(org_two_step_policy.org_id, orgId));
    return row ?? null;
  }

  /** The policy row, held so two changes at once are judged one after the other. */
  async function lockPolicy(conn: Conn, orgId: string) {
    await conn.insert(org_two_step_policy).values({ org_id: orgId }).onConflictDoNothing();
    const [row] = await conn
      .select()
      .from(org_two_step_policy)
      .where(eq(org_two_step_policy.org_id, orgId))
      .for("update");
    if (!row) throw new NotFoundError("organisation.not_found");
    return row;
  }

  /**
   * Members of this organisation who also belong to another one, as a member of it or of one
   * of its workspaces. Their two-step is not one organisation's to remove. A deleted
   * organisation or workspace counts too: it can be brought back.
   */
  async function alsoElsewhere(conn: Conn, orgId: string, userId?: string) {
    const only = userId ? sql`and x.user_id = ${userId}::uuid` : sql``;
    const rows = (await conn.execute(sql`
      select distinct x.user_id::text as user_id from (
        select m.user_id, m.org_id from org_membership m where m.deleted_at is null
        union all
        select wm.user_id, w.org_id from workspace_membership wm
          join workspace w on w.id = wm.workspace_id
          where wm.deleted_at is null
      ) x
      where x.org_id <> ${orgId}::uuid ${only}
        and x.user_id in (
          select m.user_id from org_membership m
            where m.org_id = ${orgId}::uuid and m.deleted_at is null
          union
          select wm.user_id from workspace_membership wm
            join workspace w on w.id = wm.workspace_id
            where w.org_id = ${orgId}::uuid and wm.deleted_at is null and w.deleted_at is null)`)) as unknown as {
      user_id: string;
    }[];
    return new Set([...rows].map((r) => r.user_id));
  }

  async function by(appUserId: string) {
    const user = await appUser(db, appUserId);
    return { appUserId, name: user?.display_name || user?.email || "" };
  }

  const owners = (
    tx: Conn,
    orgId: string,
    notice: TwoStepNotice,
    who: Awaited<ReturnType<typeof by>>,
  ) => tellOwners(tx, deps.jobs, clock(deps), orgId, [notice], who);

  async function view(orgId: string, who: Signed, browser: Browser) {
    const { member, org } = await requireRole(orgId, who, "admin");
    const row = await policy(db, orgId);
    const required = row?.required === true;
    const [connection] = await db
      .select()
      .from(org_sso_connection)
      .where(eq(org_sso_connection.orgId, orgId));
    const confirmations = (await db.execute(sql`
      select v.provider, v.tenant_id, v.confirmed_at, coalesce(a.display_name, a.email) as by_name
      from org_two_step_provider v left join app_user a on a.id = v.confirmed_by
      where v.org_id = ${orgId}::uuid`)) as unknown as {
      provider: string;
      tenant_id: string | null;
      confirmed_at: string | Date;
      by_name: string | null;
    }[];
    const people = await memberFacts(db, orgId, clock(deps));
    const elsewhere = await alsoElsewhere(db, orgId);
    const members = people.map((m) => {
      const { status, skipsLeft } = twoStepStatus(m, required);
      return {
        user_id: m.appUserId,
        name: m.name,
        email: m.email,
        role: m.role,
        status,
        skips_left: skipsLeft,
        resettable: !elsewhere.has(m.appUserId),
      };
    });
    const me = people.find((m) => m.appUserId === member.appUserId);
    return {
      required,
      skips_allowed: row?.skips_allowed ?? DEFAULT_SKIPS,
      providers: TWO_STEP_PROVIDERS.map((provider) => {
        const said = [...confirmations].find(
          (c) => c.provider === provider && c.tenant_id === connection?.tenantId,
        );
        return {
          provider,
          connected: Boolean(connection),
          /** Members on the verified domains can sign in no other way. */
          only: connection?.enforced === true,
          token_says: connection ? testSaysSecondStep(connection) : false,
          confirmed: said
            ? { by_name: said.by_name, at: new Date(said.confirmed_at).toISOString() }
            : null,
        };
      }),
      me: {
        set_up: me?.facts.twoFactorEnabled === true,
        // What turning the requirement on asks of the person doing it.
        meets: me ? standingOf(me.facts, browser.signIn).state === "met" : false,
      },
      members,
      lacking: members.filter((m) => m.status === "skipping" || m.status === "not_set_up").length,
      confirm_word: typedName({ id: orgId, name: org.name ?? null }),
    };
  }

  /** How the person stands in every organisation that requires two-step of them. */
  async function mine(browser: Browser) {
    const [account] = await db
      .select({ on: schema.auth_user.twoFactorEnabled })
      .from(schema.auth_user)
      .where(eq(schema.auth_user.id, browser.userId));
    const [password] = await db
      .select({ id: schema.auth_account.id })
      .from(schema.auth_account)
      .where(
        and(
          eq(schema.auth_account.userId, browser.userId),
          eq(schema.auth_account.providerId, "credential"),
          sql`${schema.auth_account.password} is not null`,
        ),
      )
      .limit(1);
    const list = await standings(db, {
      userId: browser.userId,
      signIn: browser.signIn,
      now: clock(deps),
    });
    // A held organisation's workspaces are left out of the lists, so the screen learns here
    // which addresses are its.
    const spaces = list.length
      ? await db
          .select({ id: schema.workspace.id, orgId: schema.workspace.org_id })
          .from(schema.workspace)
          .where(
            and(
              inArray(
                schema.workspace.org_id,
                list.map((s) => s.orgId),
              ),
              isNull(schema.workspace.deleted_at),
            ),
          )
      : [];
    return {
      account_set_up: account?.on === true,
      has_password: password !== undefined,
      // Asked once, after a sign-in that used a code.
      codes_due:
        (await passedCode(db, browser.userId, browser.signIn.secondStepAt)) &&
        (await codesNeverShown(db, browser.userId)),
      orgs: list.map((s: Standing) => ({
        org_id: s.orgId,
        name: s.orgName,
        state: s.state,
        skips_left: s.skipsLeft,
        skips_allowed: s.skipsAllowed,
        provider: s.provider,
        workspace_ids: spaces.filter((w) => w.orgId === s.orgId).map((w) => w.id),
      })),
    };
  }

  return {
    view,
    mine,

    /** The person says they have their recovery codes: they are not asked again. */
    async codesSeen(browser: Browser) {
      await markCodesShown(db, browser.userId, clock(deps));
      return mine(browser);
    },

    /** Puts setup off for the rest of today, for one organisation or every one that allows it. */
    async skip(browser: Browser, orgId: string | null) {
      const now = clock(deps);
      const list = await standings(db, { userId: browser.userId, signIn: browser.signIn, now });
      const waiting = list.filter(
        (s) => s.state === "setup" && s.skipsLeft > 0 && (!orgId || s.orgId === orgId),
      );
      if (!waiting.length && list.some((s) => s.state === "setup" && (!orgId || s.orgId === orgId)))
        throw new ForbiddenError("two_step.no_skips_left");
      for (const s of waiting)
        await skipToday(db, {
          userId: browser.userId,
          orgId: s.orgId,
          signIn: browser.signIn,
          now,
        });
      return mine(browser);
    },

    /**
     * Turning the requirement on protects more; turning it off or letting people skip more
     * often protects everyone less, so that is guarded and every owner hears.
     */
    async setPolicy(
      who: Signed,
      orgId: string,
      browser: Browser,
      body: { required: boolean; skips_allowed: number },
      guard: RiskGuard,
    ) {
      const { member, org } = await requireRole(orgId, who, "admin");
      const now = clock(deps);
      const me = (await memberFacts(db, orgId, now)).find((m) => m.appUserId === member.appUserId);
      const meets = me ? standingOf(me.facts, browser.signIn).state === "met" : false;
      const actor = await by(member.appUserId);
      await db.transaction(async (tx) => {
        const before = await lockPolicy(tx, orgId);
        const off = before.required && !body.required;
        const more = before.required && body.required && body.skips_allowed > before.skips_allowed;
        // Whoever turns it on is never the first to be locked out by it.
        if (!before.required && body.required && !meets)
          throw new BadRequestError("two_step.yours_first");
        if (off || more) guard(typedName({ id: orgId, name: org.name ?? null }));
        noteChange("two_step_required", before.required, body.required);
        noteChange("two_step_skips", before.skips_allowed, body.skips_allowed);
        await tx
          .update(org_two_step_policy)
          .set({
            required: body.required,
            skips_allowed: body.skips_allowed,
            // Skips taken before this moment no longer count.
            required_since: body.required ? (before.required ? before.required_since : now) : null,
            updated_by: member.appUserId,
            updated_at: now,
          })
          .where(eq(org_two_step_policy.org_id, orgId));
        if (off) await owners(tx, orgId, { what: "two_step_off" }, actor);
        if (more)
          await owners(tx, orgId, { what: "two_step_skips", count: body.skips_allowed }, actor);
      });
      return view(orgId, who, browser);
    },

    /**
     * An admin's word that their provider asks for a second factor, kept with who and when.
     * Giving it widens what counts, so it is guarded; taking it back is not.
     */
    async setProvider(
      who: Signed,
      orgId: string,
      browser: Browser,
      provider: string,
      confirmed: boolean,
      guard: RiskGuard,
    ) {
      const { member, org } = await requireRole(orgId, who, "admin");
      if (!(TWO_STEP_PROVIDERS as readonly string[]).includes(provider))
        throw new NotFoundError("two_step.provider_not_connected");
      const way = provider as TwoStepProvider;
      const actor = await by(member.appUserId);
      const where = and(
        eq(org_two_step_provider.org_id, orgId),
        eq(org_two_step_provider.provider, way),
      );
      if (!confirmed) {
        const gone = await db.delete(org_two_step_provider).where(where).returning();
        if (gone.length) noteChange("microsoft_counts", true, false);
      } else {
        const [connection] = await db
          .select({ tenantId: org_sso_connection.tenantId })
          .from(org_sso_connection)
          .where(eq(org_sso_connection.orgId, orgId));
        if (!connection) throw new BadRequestError("two_step.provider_not_connected");
        await db.transaction(async (tx) => {
          const word = {
            tenant_id: connection.tenantId,
            confirmed_by: member.appUserId,
            confirmed_at: clock(deps),
          };
          const added = await tx
            .insert(org_two_step_provider)
            .values({ org_id: orgId, provider: way, ...word })
            // Already given for this tenant: nothing widens, so nothing is asked or told.
            .onConflictDoUpdate({
              target: [org_two_step_provider.org_id, org_two_step_provider.provider],
              set: word,
              setWhere: sql`${org_two_step_provider.tenant_id} is distinct from ${connection.tenantId}`,
            })
            .returning({ org_id: org_two_step_provider.org_id });
          if (!added.length) return;
          guard(typedName({ id: orgId, name: org.name ?? null }));
          noteChange("microsoft_counts", false, true);
          await owners(tx, orgId, { what: "two_step_provider" }, actor);
        });
      }
      return view(orgId, who, browser);
    },

    /**
     * For someone who has lost their authenticator and recovery codes: their two-step is
     * removed and they are signed out, to set it up again at the next sign-in.
     */
    async reset(who: Signed, orgId: string, userId: string, guard: RiskGuard) {
      const { member } = await requireRole(orgId, who, "owner");
      // One's own goes through one's own account, with one's own code.
      if (userId === member.appUserId) throw new ForbiddenError("two_step.reset_self");
      const target = isUuid(userId) ? await activeOrgMembership(db, orgId, userId) : null;
      const user = target ? await appUser(db, userId) : null;
      if (!user?.directus_user_id) throw new NotFoundError("member.not_found");
      const [staff] = (await db.execute(sql`
        select 1 as staff from directus_users u join directus_roles r on r.id = u.role
        where u.id = ${user.directus_user_id}::uuid and r.name = 'Administrator'`)) as unknown as {
        staff: number;
      }[];
      // A dembrane staff account is not a customer's to change.
      if (staff) throw new ForbiddenError("two_step.reset_staff");
      const actor = await by(member.appUserId);
      const person = {
        appUserId: userId,
        accountId: user.directus_user_id,
        name: user.display_name || user.email || "",
        email: user.email ?? "",
      };
      await db.transaction(async (tx) => {
        // Held until the end: joining another organisation waits for this, or is seen by it.
        await tx.execute(sql`select 1 from app_user where id = ${userId}::uuid for update`);
        if ((await alsoElsewhere(tx, orgId, userId)).has(userId))
          throw new ForbiddenError("two_step.reset_elsewhere");
        guard(person.name);
        await removeTwoStep(tx, deps.jobs, clock(deps), person, [orgId], actor);
      });
      return { status: "reset" };
    },
  };
}
