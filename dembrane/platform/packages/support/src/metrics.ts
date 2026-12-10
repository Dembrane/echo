import { sql } from "drizzle-orm";
import { TICKET_CATEGORIES, type TicketCategory } from "./model";
import { activelyAssignedOf, type Conn, waitingSinceOf } from "./storage";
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
export type SupportMetrics = { months: MonthMetrics[]; open: OpenCounts };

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
    select count(*) filter (where not ${activelyAssignedOf("k")})::int as unassigned,
      count(*) filter (where k.assignee_user_id = ${q.staffUserId})::int as mine,
      count(*) filter (where k.status in (${WAITING}))::int as "waitingOnDembrane",
      count(*) filter (where k.status in (${ANSWERED}) and k.scope <> 'internal')::int as answered,
      count(*)::int as "all",
      min(${waitingSinceOf("k")}) as oldest
    from support_ticket k
    where k.status not in (${RESOLVED})
  `);
  return {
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
