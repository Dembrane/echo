import { newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { sql } from "drizzle-orm";

/**
 * The GTM network: organisations (and outside email domains that are not an organisation
 * yet) linked by emails and meetings they shared with dembrane, by people they share, and by
 * staff-logged relations. Metadata only: never reads customer workspace content.
 */

export const TOUCH_SOURCES = ["email", "meeting"] as const;
export type TouchSource = (typeof TOUCH_SOURCES)[number];

/** dembrane's own domains: never an outside party. */
const INTERNAL_DOMAINS = new Set(["dembrane.com"]);
/** Public mailboxes name a person, not an organisation. */
const PERSONAL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "live.nl",
  "msn.com",
  "icloud.com",
  "me.com",
  "yahoo.com",
  "proton.me",
  "protonmail.com",
  "ziggo.nl",
  "kpnmail.nl",
  "hetnet.nl",
  "planet.nl",
  "xs4all.nl",
  "gmx.de",
  "web.de",
  "t-online.de",
]);
/** More outside organisations than this on one message reads as a newsletter or a mass invite. */
export const MAX_TOUCH_DOMAINS = 8;
const DOMAIN_RE =
  /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** The outside organisations' domains on a message, or null when it is not worth a touch. */
export function touchDomains(raw: readonly string[]): string[] | null {
  const out = new Set<string>();
  for (const r of raw) {
    const d = (r.trim().toLowerCase().split("@").at(-1) ?? "").replace(/^www\./, "");
    if (!DOMAIN_RE.test(d) || INTERNAL_DOMAINS.has(d) || PERSONAL_DOMAINS.has(d)) continue;
    out.add(d);
  }
  return out.size === 0 || out.size > MAX_TOUCH_DOMAINS ? null : [...out].sort();
}

export interface TouchInput {
  readonly source: TouchSource;
  /** Hex SHA-256 of the RFC Message-ID or the iCalUID (plus the instance start for a recurring meeting). */
  readonly dedupe_key: string;
  readonly occurred_at: string;
  readonly domains: readonly string[];
}

/** Stores new touches; one already seen (from another mailbox, or a rerun) is skipped. */
export async function ingestTouches(
  db: Db,
  touches: readonly TouchInput[],
): Promise<{ inserted: number; skipped: number }> {
  const rows = touches.flatMap((t) => {
    const domains = touchDomains(t.domains);
    return domains ? [{ ...t, domains }] : [];
  });
  if (rows.length === 0) return { inserted: 0, skipped: touches.length };
  const values = sql.join(
    rows.map(
      (r) =>
        sql`(${newId()}, ${r.source}, ${r.dedupe_key}, ${r.occurred_at}::timestamptz, string_to_array(${r.domains.join(",")}, ','))`,
    ),
    sql`, `,
  );
  const inserted = await db.execute<{ id: string }>(sql`
    INSERT INTO gtm_touch (id, source, dedupe_key, occurred_at, external_domains)
    VALUES ${values}
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id
  `);
  const n = [...inserted].length;
  return { inserted: n, skipped: touches.length - n };
}

/** Each week's activity counts the week's own, plus last week's score halved every `halfLifeWeeks`. */
export function momentumSeries(weekly: readonly number[], halfLifeWeeks = 4): number[] {
  const keep = 0.5 ** (1 / halfLifeWeeks);
  let s = 0;
  return weekly.map((c) => {
    s = s * keep + c;
    return Math.round(s * 100) / 100;
  });
}

export interface GtmNetworkNode {
  /** The organisation id, or `domain:<domain>` for an outside domain that is no organisation yet. */
  readonly key: string;
  readonly org_id: string | null;
  readonly name: string;
  readonly is_customer: boolean;
  /** customer, prospect (in the CRM, not won) or other (found by research or mail only). */
  readonly status: "customer" | "prospect" | "other";
  readonly region: string | null;
  readonly sector: string | null;
  /** Group of nodes that are connected through any chain of links. */
  readonly group: number;
  /** Cluster within the links: nodes more linked to each other than to the rest (label propagation). */
  readonly community: number;
  /** How many other nodes it is linked to. */
  readonly links: number;
  /** How many customers it is linked to directly. */
  readonly customer_links: number;
  readonly momentum: number;
  /** Momentum now minus momentum four weeks ago. */
  readonly momentum_change: number;
  /** Momentum at the end of each week, oldest first; the last value is this week. */
  readonly momentum_weekly: readonly number[];
}

export interface GtmNetworkGroup {
  readonly group: number;
  readonly size: number;
  readonly customers: number;
  readonly momentum: number;
  /** The group's best-connected nodes, to name it by. */
  readonly top_names: readonly string[];
}

export interface GtmNetworkEdge {
  readonly a: string;
  readonly b: string;
  readonly weight: number;
  /** email, meeting, shared_people, or an org_relation kind such as client_of or partner_of. */
  readonly kinds: readonly string[];
}

export interface GtmNetwork {
  readonly weeks: number;
  /** Monday of each week, oldest first; lines up with momentum_weekly. */
  readonly week_starts: readonly string[];
  /** Prospects first, most customer links and then most momentum first. */
  readonly nodes: readonly GtmNetworkNode[];
  readonly groups: readonly GtmNetworkGroup[];
  readonly edges: readonly GtmNetworkEdge[];
}

export interface NetworkInputs {
  readonly orgs: readonly {
    id: string;
    name: string;
    is_customer: boolean;
    account_stage?: string | null;
    region?: string | null;
    sector?: string | null;
  }[];
  /** People's email domains per organisation, with how many people. */
  readonly orgDomains: readonly { org_id: string; domain: string; people: number }[];
  /** Organisation pairs that share a person. */
  readonly sharedPeople: readonly { a: string; b: string; people: number }[];
  readonly relations: readonly { a: string; b: string; kind?: string }[];
  /** Touches with two or more outside domains: they make links. */
  readonly touchLinks: readonly { source: TouchSource; domains: readonly string[] }[];
  /** Touches per outside domain per week index. */
  readonly domainActivity: readonly { domain: string; week: number; n: number }[];
  /** Other activity of an organisation (app use, training) per week index. */
  readonly orgActivity: readonly { org_id: string; week: number; n: number }[];
}

/**
 * Builds the network from plain rows, so it can be tested without a database. `week` is an
 * index into the window, 0 the oldest.
 */
export function buildNetwork(input: NetworkInputs, weeks: number, limit = 500) {
  const orgById = new Map(input.orgs.map((o) => [o.id, o]));
  // A domain belongs to the organisation with most people on it (a consultant's domain
  // can sit in many organisations; it stays one node).
  const domainOrg = new Map<string, { org_id: string; people: number }>();
  for (const d of input.orgDomains) {
    if (touchDomains([d.domain]) === null || !orgById.has(d.org_id)) continue;
    const cur = domainOrg.get(d.domain);
    if (!cur || d.people > cur.people || (d.people === cur.people && d.org_id < cur.org_id))
      domainOrg.set(d.domain, d);
  }
  const nodeOf = (domain: string) => domainOrg.get(domain)?.org_id ?? `domain:${domain}`;

  const weekly = new Map<string, number[]>();
  const bump = (key: string, week: number, n: number) => {
    if (week < 0 || week >= weeks) return;
    const w = getOr(weekly, key, () => new Array<number>(weeks).fill(0));
    w[week] = (w[week] ?? 0) + n;
  };
  const edges = new Map<string, { a: string; b: string; weight: number; kinds: Set<string> }>();
  const link = (x: string, y: string, kind: string, w = 1) => {
    if (x === y) return;
    const [a, b] = x < y ? [x, y] : [y, x];
    const id = `${a}|${b}`;
    const e = getOr(edges, id, () => ({ a, b, weight: 0, kinds: new Set() }));
    e.weight += w;
    e.kinds.add(kind);
  };

  for (const d of input.domainActivity) bump(nodeOf(d.domain), d.week, d.n);
  for (const t of input.touchLinks) {
    const nodes = [...new Set(t.domains.map(nodeOf))];
    nodes.forEach((x, i) => {
      for (const y of nodes.slice(i + 1)) link(x, y, t.source);
    });
  }
  for (const a of input.orgActivity) if (orgById.has(a.org_id)) bump(a.org_id, a.week, a.n);
  for (const s of input.sharedPeople)
    if (orgById.has(s.a) && orgById.has(s.b)) link(s.a, s.b, "shared_people", s.people);
  for (const r of input.relations)
    if (orgById.has(r.a) && orgById.has(r.b)) link(r.a, r.b, r.kind ?? "relation");

  // Groups: connected components (union-find).
  // ponytail: components, not communities; one big hub joins everything. Add community detection if groups get too coarse.
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const root = find(p);
    parent.set(x, root);
    return root;
  };
  const neighbours = new Map<string, Set<string>>();
  for (const e of edges.values()) {
    parent.set(find(e.a), find(e.b));
    for (const [x, y] of [
      [e.a, e.b],
      [e.b, e.a],
    ] as const) {
      getOr(neighbours, x, () => new Set<string>()).add(y);
    }
  }

  const keys = new Set([...weekly.keys(), ...neighbours.keys()]);
  const isCustomer = (k: string) => orgById.get(k)?.is_customer ?? false;
  const all = [...keys].map((key) => {
    const series = momentumSeries(weekly.get(key) ?? new Array<number>(weeks).fill(0));
    const now = series.at(-1) ?? 0;
    const before = series.at(-5) ?? 0;
    const near = neighbours.get(key) ?? new Set();
    const org = orgById.get(key);
    return {
      key,
      org_id: org?.id ?? null,
      name: org?.name ?? key.replace(/^domain:/, ""),
      is_customer: isCustomer(key),
      status: (isCustomer(key)
        ? "customer"
        : org?.account_stage
          ? "prospect"
          : "other") as GtmNetworkNode["status"],
      region: org?.region ?? null,
      sector: org?.sector ?? null,
      group: 0,
      community: 0,
      links: near.size,
      customer_links: [...near].filter(isCustomer).length,
      momentum: now,
      momentum_change: Math.round((now - before) * 100) / 100,
      momentum_weekly: series,
    };
  });
  all.sort(
    (x, y) =>
      Number(x.is_customer) - Number(y.is_customer) ||
      y.customer_links - x.customer_links ||
      y.momentum - x.momentum ||
      x.name.localeCompare(y.name) ||
      x.key.localeCompare(y.key),
  );
  // Number groups in ranking order, so the same data gives the same numbers.
  const groupIds = new Map<string, number>();
  for (const n of all) n.group = getOr(groupIds, find(n.key), () => groupIds.size + 1);

  // Communities: the local-moving step of Louvain. Each node joins the neighbouring cluster that
  // raises modularity most; nodes are visited in key order so the result is stable.
  // ponytail: one Louvain level, no aggregation; add the aggregation step if clusters come out too fine.
  const weightOf = new Map<string, number>();
  for (const e of edges.values()) weightOf.set(`${e.a}|${e.b}`, 1 + Math.log(e.weight));
  const w = (x: string, y: string) => weightOf.get(x < y ? `${x}|${y}` : `${y}|${x}`) ?? 0;
  const order = [...keys].sort();
  const degree = new Map(
    order.map((k) => [k, [...(neighbours.get(k) ?? [])].reduce((s, nb) => s + w(k, nb), 0)]),
  );
  const m2 = [...degree.values()].reduce((s, d) => s + d, 0) || 1;
  const label = new Map(order.map((k) => [k, k]));
  const total = new Map(order.map((k) => [k, degree.get(k) as number]));
  for (let pass = 0; pass < 20; pass++) {
    let moved = false;
    for (const k of order) {
      const own = label.get(k) as string;
      const kd = degree.get(k) as number;
      total.set(own, (total.get(own) as number) - kd);
      const toward = new Map<string, number>([[own, 0]]);
      for (const nb of neighbours.get(k) ?? []) {
        const l = label.get(nb) as string;
        toward.set(l, (toward.get(l) ?? 0) + w(k, nb));
      }
      const gain = (l: string) => (toward.get(l) ?? 0) - ((total.get(l) ?? 0) * kd) / m2;
      let best = own;
      for (const l of toward.keys()) if (gain(l) > gain(best) + 1e-12) best = l;
      total.set(best, (total.get(best) ?? 0) + kd);
      if (best !== own) {
        label.set(k, best);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const sizes = new Map<string, number>();
  for (const l of label.values()) sizes.set(l, (sizes.get(l) ?? 0) + 1);
  const communityIds = new Map(
    [...sizes.entries()]
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
      .map(([l], i) => [l, i + 1]),
  );
  for (const n of all) n.community = communityIds.get(label.get(n.key) as string) as number;

  const groups = new Map<number, GtmNetworkNode[]>();
  for (const n of all) {
    const g = groups.get(n.group);
    if (g) g.push(n);
    else groups.set(n.group, [n]);
  }
  // The cap keeps the best-connected nodes, so customers and hubs are never cut first.
  const kept = new Set(
    [...all]
      .sort((x, y) => y.links - x.links || y.momentum - x.momentum || x.key.localeCompare(y.key))
      .slice(0, limit)
      .map((n) => n.key),
  );
  const nodes = all.filter((n) => kept.has(n.key));
  const shown = new Set(nodes.map((n) => n.key));
  return {
    nodes,
    groups: [...groups.entries()]
      .map(([group, members]) => ({
        group,
        size: members.length,
        customers: members.filter((m) => m.is_customer).length,
        momentum: Math.round(members.reduce((s, m) => s + m.momentum, 0) * 100) / 100,
        top_names: [...members]
          .sort(
            (x, y) => y.links - x.links || y.momentum - x.momentum || x.key.localeCompare(y.key),
          )
          .slice(0, 3)
          .map((m) => m.name),
      }))
      .sort((x, y) => y.customers - x.customers || y.momentum - x.momentum || x.group - y.group),
    edges: [...edges.values()]
      .filter((e) => shown.has(e.a) && shown.has(e.b))
      .map((e) => ({ a: e.a, b: e.b, weight: e.weight, kinds: [...e.kinds].sort() })),
  };
}

function getOr<K, V>(m: Map<K, V>, k: K, make: () => V): V {
  const v = m.get(k);
  if (v !== undefined) return v;
  const made = make();
  m.set(k, made);
  return made;
}

const WEEK_MS = 7 * 24 * 3600 * 1000;

/** Monday 00:00 UTC of the week holding `d`. */
function weekStart(d: Date): Date {
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
}

/** Weeks counted before the window so momentum does not start from zero at its left edge. */
const WARMUP_WEEKS = 16;

/** The network as it stands at `nowIso`, with momentum over the `weeks` before it. */
export async function loadNetwork(db: Db, nowIso: string, weeks: number): Promise<GtmNetwork> {
  const end = weekStart(new Date(nowIso));
  const total = weeks + WARMUP_WEEKS;
  const from = new Date(end.getTime() - (total - 1) * WEEK_MS);
  const fromIso = from.toISOString();
  const untilIso = new Date(end.getTime() + WEEK_MS).toISOString();
  /** `week` is a UTC Monday as YYYY-MM-DD. */
  const weekIdx = (week: string) =>
    Math.round((Date.parse(`${week}T00:00:00Z`) - from.getTime()) / WEEK_MS);

  const [orgs, orgDomains, sharedPeople, relations, touchLinks, domainActivity, orgActivity] =
    await Promise.all([
      db.execute<{
        id: string;
        name: string;
        account_stage: string | null;
        region: string | null;
        sector: string | null;
        is_customer: boolean;
      }>(sql`
      SELECT o.id::text AS id, o.name, o.account_stage, o.region, o.sector,
        (o.account_stage = 'customer'
          OR EXISTS (SELECT 1 FROM account_deal d WHERE d.org_id = o.id AND d.stage = 'won')) AS is_customer
      FROM org o WHERE o.deleted_at IS NULL
    `),
      db.execute<{ org_id: string; domain: string; people: number }>(sql`
      SELECT org_id::text AS org_id, domain, COUNT(DISTINCT email)::int AS people FROM (
        SELECT m.org_id, lower(u.email) AS email, lower(split_part(u.email, '@', 2)) AS domain
        FROM org_membership m JOIN app_user u ON u.id = m.user_id
        WHERE m.deleted_at IS NULL AND u.email LIKE '%@%'
        UNION
        SELECT p.org_id, lower(p.email), lower(split_part(p.email, '@', 2))
        FROM account_room_person p WHERE p.email LIKE '%@%'
      ) x GROUP BY org_id, domain
      UNION ALL
      -- The organisation's own website outranks any count of people on a domain.
      SELECT id::text, lower(regexp_replace(regexp_replace(website, '^[a-zA-Z]+://(www\.)?', ''), '[/:?#].*$', '')),
        1000000
      FROM org WHERE website IS NOT NULL AND deleted_at IS NULL
    `),
      db.execute<{ a: string; b: string; people: number }>(sql`
      SELECT m1.org_id::text AS a, m2.org_id::text AS b, COUNT(DISTINCT m1.user_id)::int AS people
      FROM org_membership m1
      JOIN org_membership m2 ON m2.user_id = m1.user_id AND m2.org_id > m1.org_id
      JOIN app_user u ON u.id = m1.user_id
      WHERE m1.deleted_at IS NULL AND m2.deleted_at IS NULL
        AND lower(split_part(coalesce(u.email, ''), '@', 2)) NOT IN ('dembrane.com')
      GROUP BY m1.org_id, m2.org_id
    `),
      db.execute<{ a: string; b: string; kind: string }>(sql`
      SELECT source_org_id::text AS a, target_org_id::text AS b, relation_kind AS kind
      FROM org_relation
    `),
      db.execute<{ source: TouchSource; domains: string[] }>(sql`
      SELECT source, external_domains AS domains FROM gtm_touch
      WHERE cardinality(external_domains) > 1 AND occurred_at < ${untilIso}::timestamptz
    `),
      db.execute<{ domain: string; week: string; n: number }>(sql`
      SELECT d AS domain, to_char(date_trunc('week', occurred_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS week,
        COUNT(*)::int AS n
      FROM gtm_touch, unnest(external_domains) d
      WHERE occurred_at >= ${fromIso}::timestamptz AND occurred_at < ${untilIso}::timestamptz
      GROUP BY 1, 2
    `),
      db.execute<{ org_id: string; week: string; n: number }>(sql`
      SELECT org_id::text AS org_id,
        to_char(date_trunc('week', at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS week, COUNT(*)::int AS n
      FROM (
        SELECT org_id, created_at AS at FROM account_event
        WHERE actor_kind = 'customer' AND created_at >= ${fromIso}::timestamptz
        UNION ALL
        SELECT org_id, attended_at FROM training_attendance
        WHERE org_id IS NOT NULL AND attended_at >= ${fromIso}::timestamptz
      ) x WHERE at < ${untilIso}::timestamptz GROUP BY 1, 2
    `),
    ]);

  const network = buildNetwork(
    {
      orgs: [...orgs],
      orgDomains: [...orgDomains],
      sharedPeople: [...sharedPeople],
      relations: [...relations],
      touchLinks: [...touchLinks],
      domainActivity: [...domainActivity].map((d) => ({ ...d, week: weekIdx(d.week) })),
      orgActivity: [...orgActivity].map((a) => ({ ...a, week: weekIdx(a.week) })),
    },
    total,
  );
  return {
    weeks,
    week_starts: Array.from({ length: weeks }, (_, i) =>
      new Date(from.getTime() + (WARMUP_WEEKS + i) * WEEK_MS).toISOString().slice(0, 10),
    ),
    ...network,
    nodes: network.nodes.map((n) => ({ ...n, momentum_weekly: n.momentum_weekly.slice(-weeks) })),
  };
}

export interface GtmOrgLink {
  readonly key: string;
  readonly org_id: string | null;
  readonly name: string;
  readonly status: GtmNetworkNode["status"];
  readonly kinds: readonly string[];
  /** The public page a researched link came from, when it has one. */
  readonly source_url: string | null;
  readonly evidence: string | null;
}

export interface GtmOrgNetwork {
  readonly week_starts: readonly string[];
  /** Null when the organisation has no links and no activity yet. */
  readonly node: GtmNetworkNode | null;
  /** Its links, customers first. */
  readonly links: readonly GtmOrgLink[];
}

/** One organisation's place in the network, for its 360 page. */
export async function loadOrgNetwork(
  db: Db,
  nowIso: string,
  orgId: string,
): Promise<GtmOrgNetwork> {
  // ponytail: builds the whole network for one organisation; cache or query locally if it gets slow.
  const [net, evidence] = await Promise.all([
    loadNetwork(db, nowIso, 26),
    db.execute<{ other: string; source_url: string | null; notes: string | null }>(sql`
      SELECT CASE WHEN source_org_id = ${orgId}::uuid THEN target_org_id ELSE source_org_id END::text
          AS other,
        source_url, notes
      FROM org_relation
      WHERE source_org_id = ${orgId}::uuid OR target_org_id = ${orgId}::uuid
    `),
  ]);
  const node = net.nodes.find((n) => n.key === orgId) ?? null;
  const byKey = new Map(net.nodes.map((n) => [n.key, n]));
  const proof = new Map([...evidence].map((e) => [e.other, e]));
  const links = net.edges
    .filter((e) => e.a === orgId || e.b === orgId)
    .flatMap((e) => {
      const other = byKey.get(e.a === orgId ? e.b : e.a);
      if (!other) return [];
      const p = proof.get(other.key);
      return [
        {
          key: other.key,
          org_id: other.org_id,
          name: other.name,
          status: other.status,
          kinds: e.kinds,
          source_url: p?.source_url ?? null,
          evidence: p?.notes ?? null,
        },
      ];
    })
    .sort(
      (x, y) =>
        Number(y.status === "customer") - Number(x.status === "customer") ||
        x.name.localeCompare(y.name),
    );
  return { week_starts: net.week_starts, node, links };
}
