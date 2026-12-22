import { type Db, schema } from "@dembrane/db";
import { and, eq, isNull, like, notLike, or, type SQL, sql } from "drizzle-orm";
import { STAFF_KEY_PREFIX } from "./overlap";
import { ENTRA_PROVIDER_ID } from "./sso/entra";

/**
 * Whether a person has met the two-step requirement of the organisations they belong to.
 * A way counts when dembrane accepted a code (authenticator or recovery) in this sign-in,
 * or the sign-in came through the organisation's own provider and there are grounds that
 * the provider asked for a second factor: its token said so, or an admin confirmed it.
 * A person who has not met it may put setup off for a day, a few times.
 */

/** The providers an organisation can connect, and so can count. */
export const TWO_STEP_PROVIDERS = ["microsoft"] as const;
export type TwoStepProvider = (typeof TWO_STEP_PROVIDERS)[number];

export const DEFAULT_SKIPS = 2;
export const MAX_SKIPS = 5;

/** A skip lasts to the end of this zone's day: no time zone is stored per person or organisation. */
export const SKIP_TIME_ZONE = "Europe/Amsterdam";

const dayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: SKIP_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const skipDay = (at: Date): string => dayFormat.format(at);

/** The sign-in behind a request. API keys and agent access carry none of their own. */
export interface SignIn {
  readonly secondStepAt: Date | null;
  readonly providerSecondStep: boolean;
  readonly ssoTenantId: string | null;
}

/** What says whether a code given in a sign-in still counts. */
export interface SetUp {
  readonly twoFactorEnabled: boolean;
  /** When the setup in use was finished; null from before that was kept. */
  readonly setUpAt: Date | null;
}

/**
 * The one meaning of "passed the code": two-step is on now, and the code was given after
 * the setup it is on with was finished. Nothing reads a session's mark without this.
 */
export const codeCounts = (codeGivenAt: Date | null, s: SetUp): boolean =>
  codeGivenAt !== null &&
  s.twoFactorEnabled &&
  (s.setUpAt === null || codeGivenAt.getTime() >= s.setUpAt.getTime());

/** codeCounts for a session, looking up what its person has set up. */
export async function passedCode(db: Db, userId: string, codeGivenAt: Date | null) {
  if (!codeGivenAt) return false;
  const { auth_two_factor, auth_user } = schema;
  const [row] = await db
    .select({ on: auth_user.twoFactorEnabled, setUpAt: auth_two_factor.setUpAt })
    .from(auth_user)
    .leftJoin(auth_two_factor, eq(auth_two_factor.userId, auth_user.id))
    .where(eq(auth_user.id, userId))
    .limit(1);
  return Boolean(
    row && codeCounts(codeGivenAt, { twoFactorEnabled: row.on === true, setUpAt: row.setUpAt }),
  );
}

/**
 * met: a way that counts. skipped: put off for today. code: two-step is on and this sign-in
 * has not been asked. setup: two-step is off, with `skipsLeft` days it can still wait.
 */
export type StandingState = "met" | "skipped" | "code" | "setup";

export interface Standing {
  readonly orgId: string;
  readonly orgName: string;
  readonly state: StandingState;
  readonly skipsLeft: number;
  readonly skipsAllowed: number;
  /** The organisation's own sign-in that would count, if signing in with it is enough. */
  readonly provider: TwoStepProvider | null;
}

export interface Facts extends SetUp {
  readonly tenantId: string | null;
  readonly confirmed: boolean;
  /** The latest sign-in through the organisation's provider used a second factor. */
  readonly accountSecondStep: boolean;
  /** Signed in through the organisation's provider at least once. */
  readonly linkedToProvider: boolean;
  readonly skipsAllowed: number;
  readonly skipsUsed: number;
  readonly skippedToday: boolean;
  /**
   * Amsterdam days the requirement has applied to this person, today included. Given where
   * access is decided; left out where only the person's own setup is reported.
   */
  readonly daysAsked?: number;
}

/** Pure: `signIn` null judges the person rather than one sign-in (API keys, agent access). */
export function standingOf(
  f: Facts,
  signIn: SignIn | null,
): { state: StandingState; skipsLeft: number } {
  // API keys and agents never reach the setup step, where skips are taken: without a
  // sign-in, each day the requirement applies takes one.
  const days = signIn ? 0 : (f.daysAsked ?? 0);
  const used = Math.max(f.skipsUsed, days);
  const skipsLeft = Math.max(0, f.skipsAllowed - used);
  const met = signIn
    ? codeCounts(signIn.secondStepAt, f) ||
      (f.tenantId !== null &&
        signIn.ssoTenantId === f.tenantId &&
        (signIn.providerSecondStep || f.confirmed))
    : f.twoFactorEnabled || (f.linkedToProvider && (f.confirmed || f.accountSecondStep));
  if (met) return { state: "met", skipsLeft };
  if (signIn && f.twoFactorEnabled) return { state: "code", skipsLeft: 0 };
  // Lowering the number of skips takes today's back from whoever is over it.
  if ((f.skippedToday || days > 0) && used <= f.skipsAllowed)
    return { state: "skipped", skipsLeft };
  return { state: "setup", skipsLeft };
}

/** Whether this standing keeps the person out of the organisation's data. */
export const keepsOut = (
  s: { state: StandingState; skipsLeft: number },
  signIn: SignIn | null,
): boolean =>
  signIn ? s.state === "code" || s.state === "setup" : s.state === "setup" && s.skipsLeft === 0;

export interface StandingsQuery {
  readonly userId: string;
  readonly signIn: SignIn | null;
  readonly now?: Date;
  /**
   * Organisations to judge whether or not the person is a member of them: what staff reach
   * without belonging.
   */
  readonly alsoFor?: readonly string[];
}

type Row = {
  skips_allowed: number;
  tenant_id: string | null;
  confirmed: boolean;
  two_factor: boolean | null;
  set_up_at: string | Date | null;
  linked: boolean;
  account_second_step: boolean;
  used: number;
  today: boolean;
  days_asked?: number;
};

/**
 * What is known about one account (`user`) under one organisation: `p` its requirement,
 * `c` its provider connection, both of which may be missing.
 */
const facts = (orgId: SQL, user: SQL, day: string) => sql`
  coalesce(p.skips_allowed, ${DEFAULT_SKIPS}) as skips_allowed,
  c.tenant_id,
  exists(select 1 from org_two_step_provider v
    where v.org_id = ${orgId} and v.provider = 'microsoft'
      and v.tenant_id = c.tenant_id) as confirmed,
  (select u.two_factor_enabled from auth_user u where u.id = ${user}) as two_factor,
  (select t.set_up_at from auth_two_factor t where t.user_id = ${user} limit 1) as set_up_at,
  exists(select 1 from auth_account a
    where a.user_id = ${user} and a.provider_id = ${ENTRA_PROVIDER_ID}
      and split_part(a.account_id, ':', 1) = c.tenant_id) as linked,
  exists(select 1 from auth_account a
    where a.user_id = ${user} and a.provider_id = ${ENTRA_PROVIDER_ID}
      and split_part(a.account_id, ':', 1) = c.tenant_id
      and a.provider_second_step) as account_second_step,
  (select count(*)::int from org_two_step_skip s
    where s.org_id = ${orgId} and s.user_id = ${user}
      and s.skipped_at >= p.required_since) as used,
  exists(select 1 from org_two_step_skip s
    where s.org_id = ${orgId} and s.user_id = ${user}
      and s.day = ${day}::date and s.skipped_at >= p.required_since) as today`;

const factsOf = (r: Row): Facts => ({
  twoFactorEnabled: r.two_factor === true,
  setUpAt: r.set_up_at ? new Date(r.set_up_at) : null,
  tenantId: r.tenant_id,
  confirmed: r.confirmed,
  linkedToProvider: r.linked,
  accountSecondStep: r.account_second_step,
  skipsAllowed: r.skips_allowed,
  skipsUsed: r.used,
  skippedToday: r.today,
  ...(r.days_asked !== undefined && { daysAsked: r.days_asked }),
});

/** Days from the later of the requirement starting and the person joining, today included. */
const daysAsked = (user: SQL, day: string) => sql`
  ${day}::date - (greatest(p.required_since, (
    select min(joined.at) from (
      select m.created_at as at from org_membership m
        join app_user a on a.id = m.user_id
        where m.org_id = p.org_id and a.directus_user_id = ${user} and m.deleted_at is null
      union all
      select wm.created_at from workspace_membership wm
        join workspace w on w.id = wm.workspace_id
        join app_user a on a.id = wm.user_id
        where w.org_id = p.org_id and a.directus_user_id = ${user}
          and wm.deleted_at is null and w.deleted_at is null
    ) joined
  )) at time zone ${SKIP_TIME_ZONE})::date + 1 as days_asked`;

/**
 * The person's standing in every organisation that requires two-step and that they belong
 * to, as a member of the organisation or of one of its workspaces.
 */
export async function standings(db: Db, q: StandingsQuery): Promise<Standing[]> {
  const user = sql`${q.userId}::uuid`;
  const also = q.alsoFor?.length
    ? sql`or p.org_id in (${sql.join(
        q.alsoFor.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`
    : sql``;
  const day = skipDay(q.now ?? new Date());
  const rows = (await db.execute(sql`
    select p.org_id::text as org_id, o.name as org_name,
      ${facts(sql`p.org_id`, user, day)},
      ${daysAsked(user, day)}
    from org_two_step_policy p
    join org o on o.id = p.org_id
    left join org_sso_connection c on c.org_id = p.org_id
    where p.required and o.deleted_at is null and (
      exists(select 1 from app_user a
        where a.directus_user_id = ${user} and (
          exists(select 1 from org_membership m
            where m.org_id = p.org_id and m.user_id = a.id and m.deleted_at is null)
          or exists(select 1 from workspace_membership wm
            join workspace w on w.id = wm.workspace_id
            where w.org_id = p.org_id and wm.user_id = a.id
              and wm.deleted_at is null and w.deleted_at is null)))
      ${also})
    order by o.name, p.org_id`)) as unknown as (Row & {
    org_id: string;
    org_name: string | null;
  })[];
  return [...rows].map((r) => ({
    orgId: r.org_id,
    orgName: r.org_name ?? "",
    skipsAllowed: r.skips_allowed,
    provider: r.confirmed && r.tenant_id ? "microsoft" : null,
    ...standingOf(factsOf(r), q.signIn),
  }));
}

export interface MemberFacts {
  readonly appUserId: string;
  /** The sign-in account; null for a member who has none yet. */
  readonly accountId: string | null;
  readonly name: string;
  readonly email: string;
  /** The role in the organisation; null for someone who is in one of its workspaces only. */
  readonly role: string | null;
  readonly facts: Facts;
}

/** The same facts for everyone the requirement reaches in one organisation. */
export async function memberFacts(db: Db, orgId: string, now = new Date()): Promise<MemberFacts[]> {
  const org = sql`${orgId}::uuid`;
  const rows = (await db.execute(sql`
    with members as (
      select m.user_id, m.role::text as role from org_membership m
        where m.org_id = ${org} and m.deleted_at is null
      union all
      select wm.user_id, null from workspace_membership wm
        join workspace w on w.id = wm.workspace_id
        where w.org_id = ${org} and wm.deleted_at is null and w.deleted_at is null
    ), people as (
      select user_id, max(role) as role from members group by user_id
    )
    select person.id::text as app_user_id, person.directus_user_id::text as account_id,
      person.display_name, person.email, people.role,
      ${facts(org, sql`person.directus_user_id`, skipDay(now))}
    from people
    join app_user person on person.id = people.user_id
    left join org_two_step_policy p on p.org_id = ${org} and p.required
    left join org_sso_connection c on c.org_id = ${org}
    order by lower(coalesce(person.display_name, person.email)), person.id`)) as unknown as (Row & {
    app_user_id: string;
    account_id: string | null;
    display_name: string | null;
    email: string | null;
    role: string | null;
  })[];
  return [...rows].map((r) => ({
    appUserId: r.app_user_id,
    accountId: r.account_id,
    name: r.display_name || r.email || "",
    email: r.email ?? "",
    role: r.role,
    facts: factsOf(r),
  }));
}

/** The organisations in `list` the person cannot open yet. */
export const heldOf = (list: readonly Standing[], signIn: SignIn | null): ReadonlySet<string> =>
  new Set(list.filter((s) => keepsOut(s, signIn)).map((s) => s.orgId));

/**
 * Records today's skip for one organisation, if the person still has one. A second call on
 * the same day costs nothing.
 */
export async function skipToday(
  db: Db,
  q: { userId: string; orgId: string; signIn: SignIn; now?: Date },
): Promise<"skipped" | "none_left" | "not_needed"> {
  const now = q.now ?? new Date();
  return db.transaction(async (tx) => {
    // Two tabs skipping at once must not both pass the count.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`two_step_skip:${q.orgId}:${q.userId}`}, 0))`,
    );
    const [mine] = (
      await standings(tx as unknown as Db, { userId: q.userId, signIn: q.signIn, now })
    ).filter((s) => s.orgId === q.orgId);
    if (!mine || mine.state === "met" || mine.state === "code") return "not_needed";
    if (mine.state === "skipped") return "skipped";
    if (mine.skipsLeft < 1) return "none_left";
    const { org_two_step_skip } = schema;
    await tx
      .insert(org_two_step_skip)
      .values({ org_id: q.orgId, user_id: q.userId, day: skipDay(now), skipped_at: now })
      // A row from before the requirement was last switched on is taken over.
      .onConflictDoUpdate({
        target: [org_two_step_skip.org_id, org_two_step_skip.user_id, org_two_step_skip.day],
        set: { skipped_at: now },
      });
    return "skipped";
  });
}

/** Whether an organisation this person belongs to requires two-step sign-in. */
export async function requiredOfPerson(db: Db, userId: string): Promise<boolean> {
  return (await standings(db, { userId, signIn: null })).length > 0;
}

/** Marks a session as having passed two-step, once a code was accepted for it. */
export async function markSecondStep(db: Db, sessionId: string, at = new Date()): Promise<void> {
  await db
    .update(schema.auth_session)
    .set({ secondStepAt: at })
    .where(eq(schema.auth_session.id, sessionId));
}

const MAX_WRONG_CODES = 10;
const LOCK_MS = 15 * 60_000;

/**
 * Takes one try at the code from a signed-in session, before it is checked, so tries sent
 * at once cannot pass the count together. False while the check is locked.
 */
export async function countCodeAttempt(db: Db, userId: string, at = new Date()): Promise<boolean> {
  const now = at.toISOString();
  const until = new Date(at.getTime() + LOCK_MS).toISOString();
  const rows = (await db.execute(sql`
    update auth_two_factor set
      failed_verification_count = case when locked_until <= ${now}::timestamptz then 1
        else coalesce(failed_verification_count, 0) + 1 end,
      locked_until = case when locked_until <= ${now}::timestamptz then null
        when coalesce(failed_verification_count, 0) + 1 >= ${MAX_WRONG_CODES} then ${until}::timestamptz
        else locked_until end
    where user_id = ${userId}::uuid and (locked_until is null or locked_until <= ${now}::timestamptz)
    returning 1`)) as unknown as unknown[];
  if (rows.length > 0) return true;
  const { auth_two_factor } = schema;
  const [row] = await db
    .select({ id: auth_two_factor.id })
    .from(auth_two_factor)
    .where(eq(auth_two_factor.userId, userId))
    .limit(1);
  // Nothing set up yet: there is no code to guess.
  return row === undefined;
}

/** A code was right: the count of wrong ones starts again. */
export async function clearWrongCodes(db: Db, userId: string): Promise<void> {
  await db
    .update(schema.auth_two_factor)
    .set({ failedVerificationCount: 0, lockedUntil: null })
    .where(eq(schema.auth_two_factor.userId, userId));
}

/** Records that this person has seen their recovery codes, or said they have them. */
export async function markCodesShown(db: Db, userId: string, at = new Date()): Promise<void> {
  const { auth_two_factor } = schema;
  await db
    .update(auth_two_factor)
    .set({ codesShownAt: at })
    .where(and(eq(auth_two_factor.userId, userId), isNull(auth_two_factor.codesShownAt)));
}

/** Dates a finished setup, so what a new one may not yet do can be told. */
export async function markSetUp(db: Db, userId: string, at = new Date()): Promise<void> {
  const { auth_two_factor } = schema;
  await db.update(auth_two_factor).set({ setUpAt: at }).where(eq(auth_two_factor.userId, userId));
}

/** Whether this person finished setting two-step up less than `days` ago. */
export async function setUpWithin(db: Db, userId: string, days: number, now = new Date()) {
  const { auth_two_factor } = schema;
  const [row] = await db
    .select({ at: auth_two_factor.setUpAt })
    .from(auth_two_factor)
    .where(eq(auth_two_factor.userId, userId))
    .limit(1);
  // No date is from before dates were kept.
  return Boolean(row?.at && now.getTime() - row.at.getTime() < days * 86_400_000);
}

/** Two-step is on and nothing says this person ever had recovery codes to keep. */
export async function codesNeverShown(db: Db, userId: string): Promise<boolean> {
  const { auth_two_factor, auth_user } = schema;
  const [row] = await db
    .select({ id: auth_two_factor.id })
    .from(auth_two_factor)
    .innerJoin(auth_user, eq(auth_user.id, auth_two_factor.userId))
    .where(
      and(
        eq(auth_two_factor.userId, userId),
        eq(auth_user.twoFactorEnabled, true),
        isNull(auth_two_factor.codesShownAt),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Forgets that any session of this person passed two-step: it has just been turned off. */
export async function forgetSecondSteps(db: Db, userId: string): Promise<void> {
  await db
    .update(schema.auth_session)
    .set({ secondStepAt: null })
    .where(and(eq(schema.auth_session.userId, userId)));
}

/**
 * Takes a person's two-step away so they can set it up again: the authenticator and its
 * recovery codes, every trusted device and every sign-in. API keys are not sign-ins and stay.
 */
export async function resetTwoStep(db: Db, accountId: string): Promise<void> {
  const { auth_two_factor, auth_user, auth_session, auth_verification, directus_users } = schema;
  await db.delete(auth_two_factor).where(eq(auth_two_factor.userId, accountId));
  await db.update(auth_user).set({ twoFactorEnabled: false }).where(eq(auth_user.id, accountId));
  await db.update(directus_users).set({ tfa_secret: null }).where(eq(directus_users.id, accountId));
  await db
    .delete(auth_verification)
    .where(
      and(
        like(auth_verification.identifier, "trust-device-%"),
        eq(auth_verification.value, accountId),
      ),
    );
  await db
    .delete(auth_session)
    .where(
      and(
        eq(auth_session.userId, accountId),
        or(isNull(auth_session.userAgent), notLike(auth_session.userAgent, `${STAFF_KEY_PREFIX}%`)),
      ),
    );
}
