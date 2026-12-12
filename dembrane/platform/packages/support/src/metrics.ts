import { sql } from "drizzle-orm";
import { TICKET_CATEGORIES, type TicketCategory } from "./model";
import { activelyAssigned, type Conn, waitingSinceOf } from "./storage";
import { storedAs } from "./transitions";

export type MonthMetrics = {
  /** UTC calendar month, YYYY-MM. */
  month: string;
  opened: number;
  resolved: number;
  firstResponseMinutes: number | null;
  resolveMinutes: number | null;
  /** Staff category; null is not set. */
  topCategories: { category: TicketCategory | null; count: number }[];
};
export type OpenCounts = {
  unassigned: number;
  mine: number;
  waitingOnDembrane: number;
  answered: number;
  all: number;
  /** The longest wait on dembrane now, internal tickets left out. */
  oldestWaitingSince: string | null;
};
/** One staff member's tickets, internal ones left out. A null id is the unassigned tickets. */
export type StaffMetrics = {
  staffUserId: string | null;
  staffName: string;
  /** Resolved in the months asked for. */
  resolvedCount: number;
  /** Open now. */
  openCount: number;
  /** Mean minutes to the first reply on customers' requests answered in the months asked for. */
  avgFirstReplyMinutes: number | null;
};
/** One organisation's tickets opened in the months asked for or still open; null is no organisation. */
export type OrgMetrics = {
  orgId: string | null;
  orgName: string;
  totalTickets: number;
  openTickets: number;
  /** Customers' requests whose first reply took, or is taking, more than SLA_HOURS. */
  breachedSla: number;
};
/** One UTC month of the first-reply deadline, oldest month first. */
export type SlaMonth = {
  month: string;
  /** Requests opened in the month and first answered within SLA_HOURS. */
  met: number;
  /** Requests opened in the month whose first reply took, or is taking, longer. */
  breached: number;
  opened: number;
  resolved: number;
};
export type SupportMetrics = {
  months: MonthMetrics[];
  open: OpenCounts;
  byStaff: StaffMetrics[];
  byOrg: OrgMetrics[];
  slaTrend: SlaMonth[];
};

/**
 * The first-reply deadline the trend is read against: the day a new request gets by default.
 * A ticket's own sla_due_at is cleared once it is answered and moves with its priority, so
 * the history is measured against this one fixed bar instead.
 */
export const SLA_HOURS = 24;
const BY_STAFF_LIMIT = 50;
const BY_ORG_LIMIT = 15;

const list = (xs: string[]) => sql.raw(xs.map((x) => `'${x}'`).join(", "));
const RESOLVED = list(storedAs("resolved"));
const WAITING = list(storedAs("waiting_on_dembrane"));
const ANSWERED = list(storedAs("waiting_on_customer"));
const median = (from: string, to: string, where = "true") =>
  sql.raw(
    `round((percentile_cont(0.5) within group (order by extract(epoch from k.${to} - k.${from})) filter (where ${where}) / 60)::numeric)::int`,
  );
const category = (v: string | null) => TICKET_CATEGORIES.find((c) => c === v) ?? null;

/** A resolve or first response counts in the month it happened. */
export async function supportMetrics(
  c: Conn,
  q: { now: string; months: number; staffUserId: string },
): Promise<SupportMetrics> {
  const rows = await c.execute<{
    month: string;
    opened: number;
    resolved: number;
    first_response: number | null;
    resolve: number | null;
    top: { category: string | null; count: number }[];
  }>(sql`
    with m as (
      select to_char(s, 'YYYY-MM') as month,
        s at time zone 'UTC' as lo,
        (s + interval '1 month') at time zone 'UTC' as hi
      from generate_series(0, ${q.months - 1}::int) g,
        lateral (select date_trunc('month', ${q.now}::timestamptz at time zone 'UTC')
          - make_interval(months => g) as s) b
    )
    select m.month, o.opened, r.resolved, r.resolve, f.first_response, t.top
    from m
    cross join lateral (
      select count(*)::int as opened from support_ticket k
      where k.kind <> 'internal' and k.created_at >= m.lo and k.created_at < m.hi
    ) o
    cross join lateral (
      select count(*)::int as resolved,
        ${median("created_at", "resolved_at", "k.kind = 'request' and k.source <> 'staff'")} as resolve
      from support_ticket k
      where k.kind <> 'internal' and k.status in (${RESOLVED})
        and k.resolved_at >= m.lo and k.resolved_at < m.hi
    ) r
    cross join lateral (
      select ${median("created_at", "first_response_at")} as first_response
      from support_ticket k
      where k.kind = 'request' and k.source <> 'staff'
        and k.first_response_at >= m.lo and k.first_response_at < m.hi
    ) f
    cross join lateral (
      select coalesce(json_agg(json_build_object('category', x.category, 'count', x.n)
        order by x.n desc, x.category nulls last), '[]') as top
      from (
        select k.category, count(*)::int as n from support_ticket k
        where k.kind <> 'internal' and k.created_at >= m.lo and k.created_at < m.hi
        group by k.category order by n desc, k.category nulls last limit 5
      ) x
    ) t
    order by m.month desc
  `);
  const [open] = await c.execute<
    Omit<OpenCounts, "oldestWaitingSince"> & { oldest: string | null }
  >(sql`
    select count(*) filter (where not ${activelyAssigned(c, sql`k.assignee_user_id`)})::int as unassigned,
      count(*) filter (where k.assignee_user_id = ${q.staffUserId} and ${activelyAssigned(c, sql`k.assignee_user_id`)})::int as mine,
      count(*) filter (where k.status in (${WAITING}))::int as "waitingOnDembrane",
      count(*) filter (where k.status in (${ANSWERED}) and k.scope <> 'internal')::int as answered,
      count(*)::int as "all",
      min(${waitingSinceOf("k")}) as oldest
    from support_ticket k
    where k.status not in (${RESOLVED})
  `);
  // The months asked for: from the first of the oldest one to the end of this one.
  const thisMonth = sql`date_trunc('month', ${q.now}::timestamptz at time zone 'UTC')`;
  const since = sql`((${thisMonth} - make_interval(months => ${q.months - 1}::int)) at time zone 'UTC')`;
  const until = sql`((${thisMonth} + interval '1 month') at time zone 'UTC')`;
  const within = (col: string) => sql`(${sql.raw(col)} >= ${since} and ${sql.raw(col)} < ${until})`;
  const isOpen = sql`k.status not in (${RESOLVED})`;
  // A customer's request and when it was first dealt with: answered, or resolved unanswered.
  const isRequest = sql`k.kind = 'request' and k.source <> 'staff'`;
  const due = sql`k.created_at + make_interval(hours => ${SLA_HOURS})`;
  const dealtWith = sql`coalesce(k.first_response_at, case when k.status in (${RESOLVED}) then k.resolved_at end)`;
  const breached = sql`${isRequest} and coalesce(${dealtWith}, ${q.now}::timestamptz) > ${due}`;
  const byStaff = await c.execute<{
    staff_user_id: string | null;
    staff_name: string | null;
    resolved_count: number;
    open_count: number;
    avg_first_reply: number | null;
  }>(sql`
    select k.assignee_user_id::text as staff_user_id,
      coalesce(nullif(btrim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''),
        u.email) as staff_name,
      count(*) filter (where k.status in (${RESOLVED}) and ${within("k.resolved_at")})::int as resolved_count,
      count(*) filter (where ${isOpen})::int as open_count,
      round(avg(extract(epoch from (k.first_response_at - k.created_at)) / 60)
        filter (where ${isRequest} and ${within("k.first_response_at")}))::int as avg_first_reply
    from support_ticket k
    left join directus_users u on u.id = k.assignee_user_id
    where k.kind <> 'internal'
      and (${isOpen} or ${within("k.resolved_at")} or ${within("k.first_response_at")})
    group by k.assignee_user_id, u.first_name, u.last_name, u.email
    order by 3 desc, 4 desc, 2 nulls last
    limit ${BY_STAFF_LIMIT}
  `);
  const byOrg = await c.execute<{
    org_id: string | null;
    org_name: string | null;
    total_tickets: number;
    open_tickets: number;
    breached_sla: number;
  }>(sql`
    select k.org_id::text as org_id, o.name as org_name,
      count(*)::int as total_tickets,
      count(*) filter (where ${isOpen})::int as open_tickets,
      count(*) filter (where ${breached})::int as breached_sla
    from support_ticket k
    left join org o on o.id = k.org_id
    where k.kind <> 'internal' and (${isOpen} or ${within("k.created_at")})
    group by k.org_id, o.name
    order by 4 desc, 3 desc, 2 nulls last
    limit ${BY_ORG_LIMIT}
  `);
  const slaTrend = await c.execute<{
    month: string;
    met: number;
    breached: number;
    opened: number;
    resolved: number;
  }>(sql`
    with m as (
      select to_char(s, 'YYYY-MM') as month,
        s at time zone 'UTC' as lo,
        (s + interval '1 month') at time zone 'UTC' as hi
      from generate_series(0, ${q.months - 1}::int) g,
        lateral (select date_trunc('month', ${q.now}::timestamptz at time zone 'UTC')
          - make_interval(months => g) as s) b
    )
    select m.month,
      count(*) filter (where ${isRequest} and ${dealtWith} <= ${due})::int as met,
      count(*) filter (where ${breached})::int as breached,
      count(k.id)::int as opened,
      (select count(*)::int from support_ticket r
        where r.kind <> 'internal' and r.status in (${RESOLVED})
          and r.resolved_at >= m.lo and r.resolved_at < m.hi) as resolved
    from m
    left join support_ticket k
      on k.kind <> 'internal' and k.created_at >= m.lo and k.created_at < m.hi
    group by m.month, m.lo, m.hi
    order by m.month
  `);
  return {
    byStaff: [...byStaff].map((r) => ({
      staffUserId: r.staff_user_id,
      staffName: r.staff_name ?? (r.staff_user_id ? "Former staff" : "Unassigned"),
      resolvedCount: r.resolved_count,
      openCount: r.open_count,
      avgFirstReplyMinutes: r.avg_first_reply,
    })),
    byOrg: [...byOrg].map((r) => ({
      orgId: r.org_id,
      orgName: r.org_name ?? "No organisation",
      totalTickets: r.total_tickets,
      openTickets: r.open_tickets,
      breachedSla: r.breached_sla,
    })),
    slaTrend: [...slaTrend].map((r) => ({
      month: r.month,
      met: r.met,
      breached: r.breached,
      opened: r.opened,
      resolved: r.resolved,
    })),
    months: rows.map((r) => ({
      month: r.month,
      opened: r.opened,
      resolved: r.resolved,
      firstResponseMinutes: r.first_response,
      resolveMinutes: r.resolve,
      topCategories: r.top.map((x) => ({ category: category(x.category), count: x.count })),
    })),
    open: open
      ? {
          unassigned: open.unassigned,
          mine: open.mine,
          waitingOnDembrane: open.waitingOnDembrane,
          answered: open.answered,
          all: open.all,
          oldestWaitingSince: open.oldest === null ? null : new Date(open.oldest).toISOString(),
        }
      : {
          unassigned: 0,
          mine: 0,
          waitingOnDembrane: 0,
          answered: 0,
          all: 0,
          oldestWaitingSince: null,
        },
  };
}
