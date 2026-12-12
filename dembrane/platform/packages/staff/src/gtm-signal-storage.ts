import { BadRequestError, ConflictError, NotFoundError, newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  CONTACT_DAYS,
  contactKey,
  PERIOD_DAYS,
  REPLAY_DAYS,
  REVIEW_DAYS,
  SIGNAL_DAYS,
  signalDay,
  type TouchInput,
  touchDomains,
  utcDay,
} from "./gtm-signals";

const {
  gtm_domain: domain,
  gtm_seen: seen,
  gtm_activity_daily: activity,
  gtm_pair_daily: pair,
  gtm_contact_daily: contact,
  org,
} = schema;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const lock = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(7414052027)`);
const phaseOf = (kind: TouchInput["kind"]) => (kind.startsWith("email") ? "email" : kind);
const eventKey = (phase: string, key: string) => `${phase}:${key}`;

type Counter = {
  day: string;
  domain_id: string;
  kind: string;
  contact_key?: string;
  other_id?: string;
  n: number;
};
function increment(m: Map<string, Counter>, row: Omit<Counter, "n">) {
  const key = [row.day, row.domain_id, row.kind, row.contact_key, row.other_id].join(":");
  const old = m.get(key);
  if (old) old.n++;
  else m.set(key, { ...row, n: 1 });
}

/** One atomic claim and three additive counters. A crash replays the whole batch or none.
 * No table connects the short-lived claim to a participant, organisation or pair.
 */
export async function ingestTouches(db: Db, touches: readonly TouchInput[], now: Date) {
  const today = utcDay(now);
  const earliest = signalDay(now, 1 - REPLAY_DAYS);
  const unique = new Map<string, TouchInput>();
  for (const touch of touches) {
    if (touch.day < earliest || touch.day > today)
      throw new BadRequestError("request.invalid", {
        message: "A signal must fall in the current 14-day UTC window",
      });
    const parties = touch.parties.flatMap((p) => {
      const name = touchDomains([p.domain])?.[0];
      return name ? [{ domain: name, contacts: p.contacts }] : [];
    });
    if (!parties.length || parties.reduce((n, p) => n + p.contacts.length, 0) > 24) continue;
    const k = eventKey(phaseOf(touch.kind), touch.dedupe_key);
    if (!unique.has(k)) unique.set(k, { ...touch, parties });
  }
  if (!unique.size) return { inserted: 0, skipped: touches.length };
  return db.transaction(async (tx) => {
    await lock(tx);
    const claims = await tx
      .insert(seen)
      .values(
        [...unique.values()].map((t) => ({
          token: t.dedupe_key,
          phase: phaseOf(t.kind),
          expiresOn: signalDay(new Date(`${t.day}T00:00:00Z`), REPLAY_DAYS),
        })),
      )
      .onConflictDoNothing()
      .returning({ phase: seen.phase, token: seen.token });
    const accepted = claims.map((c) => unique.get(eventKey(c.phase, c.token)) as TouchInput);
    if (!accepted.length) return { inserted: 0, skipped: touches.length };
    const names = [...new Set(accepted.flatMap((t) => t.parties.map((p) => p.domain)))].sort();
    await tx
      .insert(domain)
      .values(names.map((name) => ({ id: newId(), name, firstSeen: today, lastSeen: today })))
      .onConflictDoUpdate({
        target: domain.name,
        set: { lastSeen: today },
        setWhere: sql`${domain.state}='pending' AND ${domain.lastSeen} < ${today}::date`,
      });
    const domains = await tx.select().from(domain).where(inArray(domain.name, names));
    const byName = new Map(domains.map((d) => [d.name, d]));
    const totals = new Map<string, Counter>(),
      people = new Map<string, Counter>(),
      pairs = new Map<string, Counter>();
    for (const t of accepted) {
      // Several contacts and even several approved aliases of an organisation make one touch.
      const parties = new Map<string, { id: string; contacts: Set<string> }>();
      for (const p of t.parties) {
        const d = byName.get(p.domain);
        if (!d || d.state === "ignored") continue;
        const key = d.orgId ?? d.id;
        const point = parties.get(key) ?? { id: d.id, contacts: new Set<string>() };
        if (d.id < point.id) point.id = d.id;
        for (const c of p.contacts) point.contacts.add(c);
        parties.set(key, point);
      }
      const ordered = [...parties.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
      ordered.forEach((p, i) => {
        const base = { day: t.day, domain_id: p.id, kind: t.kind };
        increment(totals, base);
        for (const c of p.contacts) increment(people, { ...base, contact_key: c });
        for (const other of ordered.slice(i + 1)) increment(pairs, { ...base, other_id: other.id });
      });
    }
    // Send only aggregates to PostgreSQL, in one statement per counter type.
    if (totals.size)
      await tx.execute(sql`
      INSERT INTO gtm_activity_daily(day,domain_id,kind,n)
      SELECT day,domain_id,kind,n FROM jsonb_to_recordset(${JSON.stringify([...totals.values()])}::jsonb)
        x(day date,domain_id uuid,kind text,n int)
      ON CONFLICT(day,domain_id,kind) DO UPDATE SET n=gtm_activity_daily.n+excluded.n`);
    if (people.size)
      await tx.execute(sql`
      INSERT INTO gtm_contact_daily(day,domain_id,contact_key,kind,n)
      SELECT day,domain_id,contact_key,kind,n FROM jsonb_to_recordset(${JSON.stringify([...people.values()])}::jsonb)
        x(day date,domain_id uuid,contact_key text,kind text,n int)
      ON CONFLICT(day,domain_id,contact_key,kind) DO UPDATE SET n=gtm_contact_daily.n+excluded.n`);
    if (pairs.size)
      await tx.execute(sql`
      INSERT INTO gtm_pair_daily(day,domain_id,other_id,kind,n)
      SELECT day,domain_id,other_id,kind,n FROM jsonb_to_recordset(${JSON.stringify([...pairs.values()])}::jsonb)
        x(day date,domain_id uuid,other_id uuid,kind text,n int)
      ON CONFLICT(day,domain_id,other_id,kind) DO UPDATE SET n=gtm_pair_daily.n+excluded.n`);
    return { inserted: accepted.length, skipped: touches.length - accepted.length };
  });
}

/** Matching is deliberately separate from ingestion. A suggestion is never a grant of identity. */
export async function pendingDomains(
  db: Db,
  now: Date,
  state: "pending" | "prospect" = "pending",
  cursor?: string,
) {
  const [day, id] = cursor?.split("/") ?? [];
  const rows = await db.execute<{
    id: string;
    name: string;
    prospect_name: string | null;
    cursor: string;
    suggestions: { id: string; name: string }[];
  }>(sql`
    WITH pending AS (
      SELECT id,name,first_seen,prospect_name FROM gtm_domain
      WHERE state=${state}
        ${state === "pending" ? sql`AND first_seen >= ${signalDay(now, 1 - REVIEW_DAYS)}::date` : sql``}
        ${day && id ? sql`AND (first_seen,id)>(${day}::date,${id}::uuid)` : sql``}
      ORDER BY first_seen,id LIMIT 21
    )
    SELECT d.id,d.name,d.prospect_name,to_char(d.first_seen,'YYYY-MM-DD')||'/'||d.id::text AS cursor,coalesce((
      SELECT jsonb_agg(s) FROM (
        SELECT o.id,o.name FROM org o WHERE o.deleted_at IS NULL
          AND lower(regexp_replace(regexp_replace(lower(o.website),'^(https?://)?(www[.])?',''),'[/:?#].*$','')) = d.name
        ORDER BY o.name,o.id LIMIT 3
      ) s
    ),'[]'::jsonb) AS suggestions FROM pending d ORDER BY d.first_seen,d.id`);
  return {
    domains: rows.slice(0, 20).map(({ cursor: _, ...row }) => row),
    ...(rows.length > 20 && { next: rows[19]?.cursor }),
  };
}

export type DomainDecision = (
  | { action: "match"; org_id: string }
  | { action: "ignore" }
  | { action: "prospect"; name: string }
) & { expected_state?: "prospect" | "pending" | undefined };
export async function decideDomain(db: Db, id: string, decision: DomainDecision, now: Date) {
  return db.transaction(async (tx) => {
    await lock(tx);
    const [row] = await tx.select().from(domain).where(eq(domain.id, id)).for("update");
    if (!row || (row.state === "pending" && row.firstSeen < signalDay(now, 1 - REVIEW_DAYS)))
      throw new NotFoundError("organisation.not_found");
    if (
      row.state !== (decision.expected_state ?? "pending") ||
      (row.state === "prospect" && decision.action === "prospect")
    )
      throw new ConflictError("request.invalid", {
        message: "This domain has already been reviewed.",
      });
    if (decision.action === "prospect") {
      // A graph identity only. Never provision a tenant, membership or billing account.
      if (
        decision.name.toLowerCase() === row.name ||
        /\b[a-z0-9.-]+\.[a-z]{2,}\b/i.test(decision.name)
      )
        throw new BadRequestError("request.invalid", {
          message: "Use a verified organisation name without a domain.",
        });
      await tx
        .update(domain)
        .set({ state: "prospect", prospectName: decision.name })
        .where(eq(domain.id, id));
      return { id, state: "prospect" };
    }
    if (decision.action === "match") {
      const [target] = await tx
        .select({ id: org.id })
        .from(org)
        .where(and(eq(org.id, decision.org_id), isNull(org.deleted_at)))
        .for("share");
      if (!target) throw new NotFoundError("organisation.not_found");
      await tx
        .update(domain)
        .set({ state: "matched", orgId: target.id, prospectName: null })
        .where(eq(domain.id, id));
      return { id, state: "matched", org_id: target.id };
    }
    // Keep only the exclusion rule so the next delivery does not recreate the candidate.
    await tx.delete(activity).where(eq(activity.domainId, id));
    await tx.delete(contact).where(eq(contact.domainId, id));
    await tx.delete(pair).where(or(eq(pair.domainId, id), eq(pair.otherId, id)));
    await tx.update(domain).set({ state: "ignored", prospectName: null }).where(eq(domain.id, id));
    return { id, state: "ignored" };
  });
}

/** Retention also runs when the reader is offline. No user request can trigger a scan. */
export async function purgeGtmSignals(db: Db, now: Date) {
  await db.transaction(async (tx) => {
    await lock(tx);
    await tx.execute(sql`DELETE FROM gtm_seen WHERE expires_on <= ${utcDay(now)}::date`);
    await tx.execute(
      sql`DELETE FROM gtm_domain WHERE state='pending' AND first_seen < ${signalDay(now, 1 - REVIEW_DAYS)}::date`,
    );
    await tx.execute(
      sql`DELETE FROM gtm_contact_daily WHERE day < ${signalDay(now, 1 - CONTACT_DAYS)}::date`,
    );
    await tx.execute(
      sql`DELETE FROM gtm_pair_daily WHERE day < ${signalDay(now, 1 - SIGNAL_DAYS)}::date`,
    );
    await tx.execute(
      sql`DELETE FROM gtm_activity_daily WHERE day < ${signalDay(now, 1 - SIGNAL_DAYS)}::date`,
    );
    await tx.execute(sql`DELETE FROM gtm_domain d WHERE state='prospect' AND NOT EXISTS
      (SELECT FROM gtm_activity_daily a WHERE a.domain_id=d.id)`);
    await tx.execute(
      sql`DELETE FROM staff_shared_workspace_visit WHERE expires_at <= ${now.toISOString()}::timestamptz`,
    );
  });
}

/** Multiple domains can become aliases after ingestion. The pair counts let us
 * remove known overlaps without keeping the original recipient list. Overlap
 * between three or more aliases cannot be reconstructed exactly from pairs.
 */
export function matchedActivity(from: string, through: string, orgId?: string) {
  return sql`
    WITH counted AS (
      SELECT d.org_id,a.day,a.kind,sum(a.n) AS total,max(a.n) AS largest
      FROM gtm_activity_daily a JOIN gtm_domain d ON d.id=a.domain_id
      JOIN org o ON o.id=d.org_id AND o.deleted_at IS NULL
      WHERE a.day BETWEEN ${from}::date AND ${through}::date
        ${orgId ? sql`AND d.org_id=${orgId}::uuid` : sql``}
      GROUP BY d.org_id,a.day,a.kind
    ), alias_totals AS (
      SELECT x.org_id,p.day,p.kind,sum(p.n) AS n
      FROM gtm_pair_daily p JOIN gtm_domain x ON x.id=p.domain_id
      JOIN gtm_domain y ON y.id=p.other_id AND y.org_id=x.org_id
      WHERE p.day BETWEEN ${from}::date AND ${through}::date
        ${orgId ? sql`AND x.org_id=${orgId}::uuid` : sql``}
      GROUP BY x.org_id,p.day,p.kind
    )
    SELECT c.org_id,c.day,c.kind,greatest(c.largest,c.total-coalesce(v.n,0))::int AS n
    FROM counted c LEFT JOIN alias_totals v USING (org_id,day,kind)`;
}

/** Only an existing CRM contact in the requested organisation can be named. The client
 * gets neither contact hashes nor a directory of unknown correspondents.
 */
export async function orgSignals(db: Db, orgId: string, secret: string | undefined, now: Date) {
  const today = utcDay(now),
    from = signalDay(now, 1 - PERIOD_DAYS),
    previous = signalDay(now, 1 - CONTACT_DAYS);
  const days = await db.execute<{ day: string; kind: string; n: number }>(sql`
    SELECT to_char(a.day,'YYYY-MM-DD') AS day,a.kind,a.n
    FROM (${matchedActivity(previous, today, orgId)}) a ORDER BY a.day,a.kind`);
  const summary = {
    from,
    through: today,
    days: days.filter((r) => r.day >= from),
    previous_total: days.reduce((sum, r) => sum + (r.day < from ? r.n : 0), 0),
  };
  if (!secret || !days.length) return { ...summary, contacts: [] };
  const known = await db.execute<{
    id: string;
    name: string | null;
    email: string;
    type: "user" | "room_person";
  }>(sql`
    SELECT u.id,u.display_name AS name,u.email,'user' AS type FROM org_membership m JOIN app_user u ON u.id=m.user_id
      WHERE m.org_id=${orgId}::uuid AND m.deleted_at IS NULL AND u.email IS NOT NULL
    UNION ALL SELECT p.id,p.name,p.email,'room_person' FROM account_room_person p WHERE p.org_id=${orgId}::uuid
    ORDER BY type DESC,id`);
  const contacts = new Map<string, { id: string; name: string | null; type: string }>();
  for (const p of known) {
    const key = contactKey(secret, p.email);
    if (!contacts.has(key)) contacts.set(key, { id: p.id, name: p.name, type: p.type });
  }
  const metrics = await db.execute<{
    contact_key: string;
    kind: string;
    n: number;
    previous_total: number;
    last_day: string;
  }>(sql`
    SELECT a.contact_key,a.kind,
      coalesce(sum(a.n) FILTER(WHERE a.day >= ${from}::date),0)::int AS n,
      coalesce(sum(a.n) FILTER(WHERE a.day < ${from}::date),0)::int AS previous_total,
      to_char(max(a.day),'YYYY-MM-DD') AS last_day
    FROM gtm_contact_daily a JOIN gtm_domain d ON d.id=a.domain_id
    WHERE d.org_id=${orgId}::uuid AND a.day BETWEEN ${previous}::date AND ${today}::date
    GROUP BY a.contact_key,a.kind`);
  const result = new Map<
    string,
    {
      id: string;
      name: string | null;
      type: string;
      last_day: string;
      total: number;
      previous_total: number;
      counts: Record<string, number>;
    }
  >();
  for (const row of metrics) {
    const person = contacts.get(row.contact_key);
    if (!person) continue;
    const p = result.get(row.contact_key) ?? {
      ...person,
      last_day: row.last_day,
      total: 0,
      previous_total: 0,
      counts: {} as Record<string, number>,
    };
    p.total += row.n;
    p.previous_total += row.previous_total;
    if (row.n) p.counts[row.kind] = row.n;
    if (p.last_day < row.last_day) p.last_day = row.last_day;
    result.set(row.contact_key, p);
  }
  return {
    ...summary,
    contacts: [...result.values()]
      .sort(
        (a, b) =>
          b.total - a.total || b.previous_total - a.previous_total || a.id.localeCompare(b.id),
      )
      .slice(0, 25),
  };
}
