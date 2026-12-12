import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, asc, eq, exists, gt, isNull, notInArray, or, sql } from "drizzle-orm";
import type { StaffPolicy, StaffSubject } from "./staff";

// These notices contain support cases, another person's answers or business relationships.
// A copy in the recipient's personal inbox is still staff information.
const policyByEvent = {
  ONBOARDING_PROBLEM_SHARED: "staff:accounts",
  ONBOARDING_FOLLOWUP: "staff:training",
  EXTERNAL_CREATED_ORG: "staff:partners",
  SUPPORT_TICKET_ASSIGNED: "staff:support",
  SUPPORT_TICKET_CUSTOMER_REPLIED: "staff:support",
  SUPPORT_TICKET_REOPENED: "staff:support",
} as const satisfies Record<string, StaffPolicy>;
export type StaffNotice = keyof typeof policyByEvent;
const {
  notification: n,
  staff_policy_grant: g,
  app_user: u,
  directus_users: du,
  directus_roles: r,
} = schema;
type Reader = Pick<Db, "select">;

function grants(db: Reader, id: typeof u.id | typeof du.id = u.id) {
  return db
    .select({ id })
    .from(g)
    .innerJoin(u, eq(u.id, g.appUserId))
    .innerJoin(du, eq(du.id, u.directus_user_id))
    .innerJoin(r, eq(r.id, du.role));
}
function current(policy: StaffPolicy) {
  return and(
    eq(g.policy, policy),
    policy === "staff:support" ? eq(g.access, "write") : undefined,
    isNull(g.revokedAt),
    or(isNull(g.expiresAt), gt(g.expiresAt, sql`now()`)),
    eq(du.status, "active"),
    eq(r.name, "Administrator"),
  );
}

export async function staffNoticeRecipients(db: Reader, event: StaffNotice) {
  const rows = await grants(db).where(current(policyByEvent[event])).orderBy(asc(u.id));
  return rows.map((row) => row.id);
}

/** Assignments, queue counts and staff alerts must use the same set of people. */
export function supportAssignees(db: Reader) {
  return grants(db, du.id).where(current("staff:support"));
}

export const personalNotices = () => notInArray(n.event_code, Object.keys(policyByEvent));

/** Check both the current session and the grant the recipient held when the
 * notice was sent. A later regrant must not reopen an old inbox. */
export function visibleNotices(db: Reader, who: StaffSubject) {
  const personal = personalNotices();
  if (!who.isStaff || who.authKind === "staff_api_key") return personal;
  const may = new Set([...(who.staffPolicies ?? []), ...(who.staffReadOnly ?? [])]);
  const rules = Object.entries(policyByEvent).flatMap(([event, policy]) =>
    may.has(policy)
      ? [
          and(
            eq(n.event_code, event),
            exists(
              grants(db).where(
                and(
                  current(policy),
                  eq(g.appUserId, n.audience_user_id),
                  sql`${g.createdAt} <= ${n.created_at}`,
                ),
              ),
            ),
          ),
        ]
      : [],
  );
  return or(personal, ...rules);
}
