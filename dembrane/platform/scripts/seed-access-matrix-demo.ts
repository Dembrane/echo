#!/usr/bin/env bun
/**
 * bun run seed:access-matrix-demo
 *
 * Fills the authorisation matrix of a non-production database, so least privilege shows on
 * the staff Access page straight away. Run seed:staff-demo first: it makes the two staff
 * accounts this seed gives named policies to.
 *
 * It writes to four tables only: staff_policy_grant, company_system, company_system_access
 * and staff_access_review_cycle. It creates no users and touches no login or role.
 *
 * What it changes for people who are signed in: the two demo staff accounts stop holding
 * every staff policy for being Administrators and hold the lists below instead. Every other
 * Administrator in the database is left as they are.
 *
 * Safe to run repeatedly. A staff account that already has any grant is left alone, so what
 * someone granted or revoked by hand is never undone. A system is matched by its slug and an
 * access entry by its system and email address; one that exists is not rewritten. The review
 * is made once.
 *
 * Everyone in the company stack below is made up, on .test addresses.
 */
import { STAFF_POLICIES, type StaffPolicy } from "../packages/access/src";
import { createDb, schema } from "../packages/db/src";
import { demoIdentity } from "../packages/popcorn/src";
import { accessMatrixStorage, systemSlug } from "../packages/staff/src/access-matrix-storage";

const uid = (key: string) => demoIdentity("access-matrix-demo-v1", key);

const FOUNDER = "staff@dembrane.test";
const OPERATIONS = "noor@dembrane.test";
/** The made-up CTO and interim CISO: owns most systems and approves changes of access. */
const CISO = "sven@dembrane.test";

/** Which named policies each demo staff account holds, and why. */
const GRANTS: readonly { email: string; reason: string; policies: readonly StaffPolicy[] }[] = [
  {
    email: FOUNDER,
    reason: "Co-founder and platform administrator baseline",
    policies: STAFF_POLICIES,
  },
  {
    email: OPERATIONS,
    reason: "Customer success, sales and support operations baseline",
    // Without staff:grant, staff:privacy, staff:billing, staff:set_tier,
    // staff:communications_send, staff:automations_run and staff:webhooks.
    policies: [
      "staff:accounts",
      "staff:support",
      "staff:support_open",
      "staff:support_join",
      "staff:feedback",
      "staff:training",
      "staff:partners",
      "staff:announcements",
      "staff:resources_publish",
      "staff:automations",
      "staff:audit",
      "staff:workspaces",
    ],
  },
];

type Category = (typeof schema.COMPANY_STACK_LISTS.category)[number];
type Criticality = (typeof schema.COMPANY_STACK_LISTS.criticality)[number];
const LEVELS = "none / shared / member / admin";
const NO_OWNER = (name: string) => `Who owns ${name}, and are its levels none, member and admin?`;

/** name, category, criticality, owner (null: nobody owns it yet), then what differs. */
const SYSTEMS: readonly (readonly [
  string,
  Category,
  Criticality,
  string | null,
  { read?: string; write?: string; notes?: string }?,
])[] = [
  [
    "dembrane app (echo)",
    "product",
    "critical",
    CISO,
    { read: "none / shared / metadata / content" },
  ],
  ["GitHub", "engineering", "critical", CISO],
  ["Slack", "communication", "high", CISO],
  [
    "Google Workspace",
    "communication",
    "critical",
    CISO,
    { read: "none / shared / own / founders / all" },
  ],
  ["Notion", "communication", "high", CISO],
  [
    "Attio",
    "sales_crm",
    "high",
    CISO,
    { notes: "Attio isn't in the ISMS but 6 people have a seat. Add it?" },
  ],
  ["Tidal Control", "security_isms", "high", CISO],
  ["Scaleway", "infrastructure", "critical", CISO],
  ["Cloudflare", "infrastructure", "critical", null],
  ["PostHog", "analytics", "standard", CISO],
  ["Linear", "engineering", "standard", CISO],
  ["Stripe", "finance", "high", FOUNDER],
  ["Mollie", "finance", "critical", CISO],
  ["Rabobank", "finance", "critical", null],
  ["Vatly", "finance", "high", null],
  ["Grafana", "infrastructure", "standard", null],
  ["Better Stack", "infrastructure", "standard", CISO],
  ["Sentry", "engineering", "standard", CISO],
  ["Vercel", "infrastructure", "standard", CISO],
  ["dembrane website", "product", "high", null],
  ["AI agents", "security_isms", "critical", null],
  ["1Password", "security_isms", "critical", CISO],
  ["Brevo (retiring)", "communication", "standard", CISO],
  ["Cal.com", "sales_crm", "standard", FOUNDER],
  ["Figma", "product", "standard", FOUNDER],
  ["DocuSign / Signing", "sales_crm", "high", CISO],
  ["HubSpot / Legacy", "sales_crm", "standard", FOUNDER],
  ["Moneybird", "finance", "high", FOUNDER],
  ["LinkedIn", "communication", "standard", FOUNDER],
  ["X / Social", "communication", "standard", FOUNDER],
  ["OpenAI / Anthropic / Google AI", "engineering", "high", CISO],
];

const PEOPLE = {
  founder: { name: "Jorim Staff (Demo)", email: FOUNDER, employment: "active" },
  ciso: { name: "Sven de Boer", email: CISO, employment: "active" },
  noor: { name: "Noor van Dijk", email: OPERATIONS, employment: "active" },
  arjen: { name: "Arjen Mulder", email: "arjen@dembrane.test", employment: "active" },
  anouk: { name: "Anouk Visser", email: "anouk@dembrane.test", employment: "active" },
  umar: { name: "Umar Haddou", email: "umar@dembrane.test", employment: "active" },
  pien: { name: "Pien Jacobs", email: "pien@dembrane.test", employment: "contractor" },
  bas: { name: "Bas Smit", email: "bas@dembrane.test", employment: "offboarded" },
} as const;
type Person = keyof typeof PEOPLE;
type Source = (typeof schema.COMPANY_STACK_LISTS.source)[number];
const LOWER = "The draft took the lower; which holds?";

/**
 * person, system, level, then what differs from "can read, approved, from the ISMS".
 * `write` and `admin` are what the level allows; `question` is still open; `revoke` marks
 * access that should be gone.
 */
const ACCESS: readonly (readonly [
  Person,
  string,
  string,
  {
    write?: boolean;
    admin?: boolean;
    read?: boolean;
    source?: Source;
    question?: string;
    revoke?: boolean;
  }?,
])[] = [
  // The founder and the CISO, as the ISMS has them.
  ["founder", "dembrane app (echo)", "Admin", { write: true, admin: true }],
  ["founder", "GitHub", "Owner", { write: true, admin: true }],
  ["founder", "Slack", "Owner", { write: true, admin: true }],
  ["founder", "Google Workspace", "Admin", { write: true, admin: true }],
  ["founder", "Notion", "Admin", { write: true, admin: true }],
  ["founder", "Attio", "Admin", { write: true, admin: true, source: "live_sync" }],
  ["founder", "Mollie", "Admin", { write: true, admin: true }],
  ["founder", "Moneybird", "Admin", { write: true, admin: true }],
  ["founder", "Rabobank", "Admin", { write: true, admin: true }],
  ["founder", "1Password", "Admin", { write: true, admin: true }],
  ["ciso", "dembrane app (echo)", "Admin", { write: true, admin: true }],
  ["ciso", "GitHub", "Owner", { write: true, admin: true }],
  ["ciso", "Slack", "Owner", { write: true, admin: true }],
  ["ciso", "Google Workspace", "Admin", { write: true, admin: true }],
  ["ciso", "Notion", "Admin", { write: true, admin: true }],
  ["ciso", "Attio", "Member", { write: true, source: "live_sync" }],
  ["ciso", "Tidal Control", "Admin", { write: true, admin: true }],
  ["ciso", "Scaleway", "Owner", { write: true, admin: true }],
  ["ciso", "Cloudflare", "Admin", { write: true, admin: true, source: "live_sync" }],
  ["ciso", "PostHog", "Admin", { write: true, admin: true }],
  ["ciso", "Sentry", "Admin", { write: true, admin: true }],
  ["ciso", "Mollie", "Admin", { write: true, admin: true }],
  ["ciso", "1Password", "Owner", { write: true, admin: true }],
  // Operations: the core set, and product access through named staff policies.
  ["noor", "dembrane app (echo)", "Member", { write: true }],
  ["noor", "Slack", "Member", { write: true }],
  ["noor", "Google Workspace", "Member", { write: true }],
  ["noor", "Notion", "Member", { write: true }],
  ["noor", "Attio", "Member", { write: true, source: "live_sync" }],
  // Not in the ISMS at all yet.
  [
    "arjen",
    "Google Workspace",
    "Member",
    { write: true, source: "live_sync", question: "Arjen isn't in the ISMS. What does he get?" },
  ],
  ["arjen", "Slack", "Member", { write: true, source: "live_sync" }],
  ["arjen", "Notion", "Member", { write: true, source: "live_sync" }],
  ["arjen", "Attio", "Member", { write: true, source: "live_sync" }],
  // No product data in the ISMS.
  [
    "anouk",
    "dembrane app (echo)",
    "None",
    {
      read: false,
      question:
        "Anouk has no product data access in the ISMS, so sam would hold back her product questions. Intended?",
    },
  ],
  ["anouk", "Slack", "Member", { write: true }],
  ["anouk", "Google Workspace", "Member", { write: true }],
  ["anouk", "Attio", "Member", { write: true, source: "live_sync" }],
  // GitHub roles that differ from the ISMS.
  [
    "umar",
    "GitHub",
    "Member",
    {
      write: true,
      source: "live_sync",
      question: `The ISMS says ordinary, GitHub shows org admin. ${LOWER}`,
    },
  ],
  ["umar", "Slack", "Member", { write: true }],
  [
    "pien",
    "GitHub",
    "Read",
    {
      source: "live_sync",
      question: `The ISMS says ordinary, GitHub shows read only. ${LOWER}`,
    },
  ],
  ["pien", "Attio", "Member", { write: true, source: "live_sync" }],
  // Left the company, and still holds access.
  [
    "bas",
    "Slack",
    "Owner",
    {
      write: true,
      admin: true,
      source: "live_sync",
      question: "Bas left but is still a Slack owner. The ISMS says ordinary. Remove?",
      revoke: true,
    },
  ],
  [
    "bas",
    "GitHub",
    "Outside collaborator (maintain)",
    {
      write: true,
      source: "live_sync",
      question:
        "Bas left but can still manage our GitHub code. The ISMS says privileged, GitHub shows outside collaborator with maintain. Remove?",
      revoke: true,
    },
  ],
  [
    "bas",
    "PostHog",
    "Admin",
    { write: true, admin: true, source: "live_sync", question: "PostHog admin. Remove?" },
  ],
];

const REVIEW = {
  id: uid("review:2026-Q3"),
  quarter: "2026-Q3",
  completedAt: new Date("2026-09-30T15:00:00.000Z"),
  notes:
    "Demo review. Open at sign-off: access for a colleague who left, GitHub roles that differ from the ISMS, and six systems without an owner.",
};

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const appEnv = process.env.APP_ENV ?? "local";
if (appEnv === "prod") throw new Error("seed:access-matrix-demo refuses to run on APP_ENV=prod.");

const database = createDb({ url, poolMax: 4 });
const db = database.db;
// Plain SQL for the seed's own reads.
const pg = database.client;
// When the demo's access was approved: before the review below, which lists it.
const approved = new Date("2026-07-22T09:00:00.000Z");

try {
  const log: string[] = [];

  // 1. Named policies for the two demo staff accounts, both or neither.
  const staff = await pg<{ email: string; app_user_id: string | null; role: string | null }[]>`
    select u.email, a.id as app_user_id, r.name as role
    from directus_users u
    left join directus_roles r on r.id = u.role
    left join app_user a on a.directus_user_id = u.id
    where u.email in ${pg(GRANTS.map((g) => g.email))} and u.status = 'active'`;
  const appUser = (email: string) => {
    const who = staff.find((s) => s.email === email);
    return who?.role === "Administrator" ? who.app_user_id : null;
  };
  const founder = appUser(FOUNDER);
  const hasGrants = new Set(
    (await pg<{ app_user_id: string }[]>`select distinct app_user_id from staff_policy_grant`).map(
      (r) => r.app_user_id,
    ),
  );
  await db.transaction(async (tx) => {
    for (const g of GRANTS) {
      const appUserId = appUser(g.email);
      if (!appUserId) {
        log.push(`${g.email} is not active staff here: run seed:staff-demo first`);
        continue;
      }
      if (hasGrants.has(appUserId)) {
        log.push(`${g.email} already has named policies: left as they are`);
        continue;
      }
      await tx.insert(schema.staff_policy_grant).values(
        g.policies.map((policy) => ({
          id: uid(`grant:${g.email}:${policy}`),
          appUserId,
          policy,
          grantedBy: founder,
          grantedByEmail: founder ? FOUNDER : null,
          reason: g.reason,
          createdAt: approved,
        })),
      );
      log.push(`${g.email} now holds ${g.policies.length} of ${STAFF_POLICIES.length} policies`);
    }
  });

  // 2. The company stack: systems, then who holds what on each.
  const before = await pg<{ systems: number; entries: number }[]>`
    select (select count(*)::int from company_system) as systems,
           (select count(*)::int from company_system_access) as entries`;
  await db
    .insert(schema.company_system)
    .values(
      SYSTEMS.map(([name, category, criticality, owner, extra]) => ({
        id: uid(`system:${systemSlug(name)}`),
        slug: systemSlug(name),
        name,
        category,
        criticality,
        ownerEmail: owner,
        approverEmail: CISO,
        readLevels: extra?.read ?? LEVELS,
        writeLevels: extra?.write ?? LEVELS,
        status: "draft",
        notes: extra?.notes ?? (owner ? null : NO_OWNER(name)),
        createdAt: approved,
        updatedAt: approved,
      })),
    )
    .onConflictDoNothing();
  // By slug: a system someone renamed since is still the same system.
  const systems = new Map(
    (await db.select().from(schema.company_system)).map((s) => [s.slug, s.id]),
  );
  await db
    .insert(schema.company_system_access)
    .values(
      ACCESS.map(([who, system, level, extra]) => {
        const person = PEOPLE[who];
        const systemId = systems.get(systemSlug(system));
        if (!systemId) throw new Error(`no system ${system}`);
        const source = extra?.source ?? "isms";
        return {
          id: uid(`access:${systemSlug(system)}:${person.email}`),
          systemId,
          personName: person.name,
          personEmail: person.email,
          staffAppUserId: appUser(person.email),
          employmentStatus: person.employment,
          accessLevel: level,
          canRead: extra?.read ?? true,
          canWrite: extra?.write ?? false,
          canAdmin: extra?.admin ?? false,
          source,
          // What the ISMS records was approved by the CISO; what a tool shows is not, yet.
          approvedByEmail: source === "isms" ? CISO : null,
          approvedAt: source === "isms" ? approved : null,
          openQuestion: extra?.question ?? null,
          needsRevocation: extra?.revoke ?? false,
          updatedAt: approved,
        };
      }),
    )
    .onConflictDoNothing();
  const [after] = await pg<{ systems: number; unowned: number; entries: number; revoke: number }[]>`
    select (select count(*)::int from company_system) as systems,
           (select count(*)::int from company_system where owner_email is null) as unowned,
           (select count(*)::int from company_system_access) as entries,
           (select count(*)::int from company_system_access where needs_revocation) as revoke`;
  log.push(
    `${(after?.systems ?? 0) - (before[0]?.systems ?? 0)} systems added: ${after?.systems} in all, ${after?.unowned} without an owner`,
    `${(after?.entries ?? 0) - (before[0]?.entries ?? 0)} access entries added: ${after?.entries} in all, ${after?.revoke} marked for revocation`,
  );

  // 3. One completed review, signed by the CISO at the end of the third quarter.
  const [had] = await pg`select 1 from staff_access_review_cycle where id = ${REVIEW.id}`;
  if (had) log.push(`the ${REVIEW.quarter} review is there already`);
  else {
    const review = await accessMatrixStorage(db).recordReview({
      id: REVIEW.id,
      quarterLabel: REVIEW.quarter,
      notes: REVIEW.notes,
      reviewerAppUserId: null,
      reviewerEmail: CISO,
      now: REVIEW.completedAt,
    });
    log.push(
      `review ${review.quarter_label} recorded, snapshot ${review.snapshot_sha256.slice(0, 12)}`,
    );
  }

  process.stdout.write(`${log.join("\n")}\n`);
} finally {
  await database.close();
}
