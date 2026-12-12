import { createHash } from "node:crypto";
import {
  grantedStaffPolicies,
  keyStaffPolicies,
  matchStaffRoleBundle,
  NEVER_API_KEY_POLICIES,
  STAFF_POLICIES,
  STAFF_ROLE_BUNDLES,
  type StaffAccess,
  type StaffPolicy,
  type StaffRoleBundle,
} from "@dembrane/access";
import { newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { staffKeyStorage } from "./governance-storage";
import {
  decideGrant,
  decideRoleChange,
  type GrantEvent,
  type GrantWrite,
  grantsForGood,
  type GrantRefusal as MachineRefusal,
} from "./policy-grant-machine";
import { pgErrorCode } from "./views-storage";

const {
  app_user,
  auth_user,
  company_system,
  company_system_access,
  directus_roles,
  directus_users,
  staff_access_review_cycle,
  staff_member_profile,
  staff_policy_grant,
} = schema;

const STAFF_ROLE_NAME = "Administrator";
/** The reason on the grants written for Administrators who held every policy before named grants (migration 0084). */
export const CARRIED_OVER_REASON =
  "Carried over: held every policy as an Administrator before named grants";
// Any fixed number works; every change to who holds what takes it, so two cannot interleave.
const GRANTS_LOCK = 74_1405_2026;

/**
 * What each policy is for and which routes it opens, for the matrix and its exports. Typed
 * by policy, so a new policy does not compile until it has a row here.
 */
export const STAFF_POLICY_META: Record<
  StaffPolicy,
  { readonly domain: string; readonly description: string; readonly endpoint_summary: string }
> = {
  "staff:billing": {
    domain: "Billing",
    description:
      "Billing rollups, payments, discounts, account managers, invoices and payment links, and any organisation's billing.",
    endpoint_summary:
      "GET /api/v2/admin/billing-rollup, /at-risk, /payments, /referral-ledger, /external-led-orgs; /api/v2/admin/billing-accounts/:id/{discount,account-manager,issue-invoice,issue-payment-link,mark-invoice-paid}; /api/v2/admin/billing/*",
  },
  "staff:set_tier": {
    domain: "Billing",
    description:
      "Change a tier, grant a trial, switch an account between managed and self-serve, and set free-plan limits and AI budgets.",
    endpoint_summary:
      "/api/v2/admin/billing-accounts/:id/{grant-trial,set-managed,set-saas,ai-budget}; GET and PUT /api/v2/admin/free-limits; GET /api/v2/admin/ai-costs; PATCH /api/v2/workspaces/:id/tier",
  },
  "staff:workspaces": {
    domain: "Accounts & CRM",
    description:
      "Provision a workspace for an existing customer owner, manage workspace admins and usage, set AI providers and partner status, and create popcorn demos.",
    endpoint_summary:
      "POST /api/v2/workspaces; PATCH /api/v2/admin/orgs/:id/partner; /api/v2/admin/orgs/:id/ai-providers; /api/v2/admin/workspaces/:id/{members,change-admin,reset-usage}; POST /api/v2/admin/popcorn/demos",
  },
  "staff:support_join": {
    domain: "Support",
    description: "Join a customer's workspace for a support visit, and ask for that access.",
    endpoint_summary:
      "/api/v2/admin/workspaces/:id/join-support; /api/v2/admin/workspaces/:id/support-access/request; GET /api/v2/admin/orgs/:id/workspaces",
  },
  "staff:training": {
    domain: "Content",
    description: "Training catalogue, sessions, attendance, licences and completions.",
    endpoint_summary:
      "/api/v2/admin/trainings and /api/v2/admin/trainings/*; /api/v2/admin/licenses/:id; /api/v2/admin/training/*",
  },
  "staff:feedback": {
    domain: "Support",
    description:
      "Read every user's response feedback and any report's attachments, and triage them.",
    endpoint_summary:
      "GET /api/v2/feedback/responses/admin; GET /api/v2/feedback/attachments/:report_id/:filename; /api/v2/admin/response-feedback/*",
  },
  "staff:support": {
    domain: "Support",
    description:
      "Read and answer every support ticket, internal tickets, labels, macros and support metrics.",
    endpoint_summary: "/api/v2/admin/support/*",
  },
  "staff:support_open": {
    domain: "Support",
    description: "Open a ticket and add an internal note. Reads nothing.",
    endpoint_summary:
      "POST /api/v2/admin/support/tickets; POST /api/v2/admin/support/tickets/:id/messages (internal notes only)",
  },
  "staff:accounts": {
    domain: "Accounts & CRM",
    description:
      "Customer accounts: organisations, people, deals, offers, documents, tasks, data rooms, saved views and triage.",
    endpoint_summary:
      "/api/v2/admin/accounts/*; /api/v2/admin/crm/*; /api/v2/admin/orgs/:id/{shared-workspace,data-room}; /api/v2/admin/{views,fields,overview,triage,proposals}",
  },
  "staff:resources_publish": {
    domain: "Content",
    description:
      "Write, version and publish the company-wide legal, security, assessment and checklist resources.",
    endpoint_summary: "/api/v2/admin/resources and /api/v2/admin/resources/*",
  },
  "staff:announcements": {
    domain: "Communications",
    description: "Publish and end in-app announcements; draft, preview and test email campaigns.",
    endpoint_summary:
      "POST and PATCH /api/v2/admin/announcements; /api/v2/admin/communications/* (read, draft, preview, test send, request approval)",
  },
  "staff:communications_send": {
    domain: "Communications",
    description:
      "Approve and send email campaigns, switch automated flows on, and add or import suppressions.",
    endpoint_summary:
      "/api/v2/admin/communications/campaigns/:id/{approve,send,pause,resume,cancel}; PATCH /api/v2/admin/communications/flows/:id (switching a flow on); POST /api/v2/admin/communications/suppressions and /suppressions/import",
  },
  "staff:privacy": {
    domain: "Governance & trust",
    description: "Export everything tied to one person, and erase it (data subject requests).",
    endpoint_summary: "POST /api/v2/admin/people/export; POST /api/v2/admin/people/erase",
  },
  "staff:webhooks": {
    domain: "Governance & trust",
    description:
      "Manage the sales transcript destination on an internal project you administer. Requires recent confirmation.",
    endpoint_summary: "Creating or updating a project webhook whose target is sam's inbox",
  },
  "staff:gtm_ingest": {
    domain: "Accounts & CRM",
    description:
      "Submit daily email and meeting signals with a single-purpose reader key. No read access.",
    endpoint_summary: "POST /api/v2/admin/gtm/touches",
  },
  "staff:gtm_signals": {
    domain: "Accounts & CRM",
    description:
      "Read the organisation network and activity counts for known contacts. Account notes require separate account access.",
    endpoint_summary: "GET /api/v2/admin/gtm/network and /api/v2/admin/gtm/orgs/:id/signals",
  },
  "staff:gtm_match": {
    domain: "Accounts & CRM",
    description: "Review pending external domains and match them to organisations or ignore them.",
    endpoint_summary:
      "GET /api/v2/admin/gtm/domains and POST /api/v2/admin/gtm/domains/:id/decision",
  },
  "staff:partners": {
    domain: "Accounts & CRM",
    description:
      "Partner profiles, referrals, managed workspace handoffs and the commission ledger.",
    endpoint_summary: "/api/v2/admin/partners-prm/*",
  },
  "staff:audit": {
    domain: "Governance & trust",
    description:
      "Read the staff roster, the staff audit log and this matrix, export them, record an access review, keep the company stack, end any support visit, and read automations and their runs.",
    endpoint_summary:
      "GET /api/v2/admin/governance/{staff-roster,audit-events,audit-events/export.csv,staff-keys}; /api/v2/admin/access/{matrix,matrix/export,reviews,systems,system-access}; GET /api/v2/admin/automations and /automation-runs",
  },
  "staff:automations": {
    domain: "Automations",
    description:
      "Read automations and their runs, switch them off, dry-run them and propose changes. Switching one on or changing when it runs also takes staff:automations_run.",
    endpoint_summary:
      "GET /api/v2/admin/automations, /automations/:slug and /automation-runs; PATCH /api/v2/admin/automations/:slug; POST /api/v2/admin/automations/:slug/{dry-run,propose-change} and /automations/propose-new",
  },
  "staff:automations_run": {
    domain: "Automations",
    description:
      "Start a live automation run, retry a failed run from one of its steps, and read runs. With staff:automations, switch an automation on or change when it runs.",
    endpoint_summary:
      "POST /api/v2/admin/automations/:slug/run; POST /api/v2/admin/automation-runs/:id/retry; GET /api/v2/admin/automations and /automation-runs; PATCH /api/v2/admin/automations/:slug (switching on, schedule, timezone)",
  },
  "staff:grant": {
    domain: "Governance & trust",
    description:
      "Grant and revoke staff policies, mint and revoke staff API keys, and end any support visit. Only from a signed-in session.",
    endpoint_summary:
      "POST /api/v2/admin/access/grants, /grants/revoke and /apply-role; POST /api/v2/admin/governance/staff-keys and /staff-keys/:id/revoke",
  },
};

export interface MatrixPolicy {
  readonly policy: StaffPolicy;
  readonly domain: string;
  readonly description: string;
  /** Whether a staff API key may hold it at all. */
  readonly can_grant_via_api_key: boolean;
  readonly endpoint_summary: string;
}

export interface MatrixGrant {
  readonly granted: boolean;
  /** The level held: write includes read. Null when not held. */
  readonly access: StaffAccess | null;
  readonly granted_by_email: string | null;
  readonly granted_at: string | null;
  readonly reason: string | null;
  readonly expires_at: string | null;
}

/** How a staff member's access is decided: always their stored grants (none means none). */
export type EnforcementMode = "explicit_grants";

/** The default role closest to what a staff member holds, and how they differ from it. */
export interface MatrixRoleMatch {
  readonly best_role_key: string | null;
  readonly best_role_label: string | null;
  readonly exact_match: boolean;
  /** Held outside the role. */
  readonly extra_policies: readonly StaffPolicy[];
  /** The role's policies they do not hold. */
  readonly missing_policies: readonly StaffPolicy[];
}

export interface MatrixPrincipal {
  /** Their app user id, or their Directus user id while they have no app user yet. */
  readonly app_user_id: string;
  readonly display_name: string;
  readonly email: string;
  readonly job_title: string | null;
  readonly enforcement_mode: EnforcementMode;
  readonly grants: Record<StaffPolicy, MatrixGrant>;
  readonly active_policy_count: number;
  readonly role_match: MatrixRoleMatch;
}

export interface AccessReview {
  readonly id: string;
  readonly quarter_label: string;
  readonly reviewer_email: string;
  readonly notes: string;
  readonly completed_at: string;
  readonly snapshot_sha256: string;
}

export interface MatrixSummary {
  readonly total_staff: number;
  readonly total_policies: number;
  readonly total_systems: number;
  readonly unowned_systems: number;
  readonly offboarding_alerts: number;
  readonly open_questions: number;
}

export interface AccessMatrix {
  readonly policies: readonly MatrixPolicy[];
  /** The default roles a staff member can be given in one go (POST /apply-role). */
  readonly role_bundles: readonly StaffRoleBundle[];
  readonly principals: readonly MatrixPrincipal[];
  readonly last_review: AccessReview | null;
  readonly summary: MatrixSummary;
}

export interface CompanySystemRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly category: string;
  readonly criticality: string;
  readonly owner_email: string | null;
  readonly approver_email: string | null;
  readonly read_levels: string;
  readonly write_levels: string;
  readonly status: string;
  readonly last_reviewed_at: string | null;
  readonly notes: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CompanySystemAccessRow {
  readonly id: string;
  readonly system_id: string;
  readonly system_name: string;
  readonly system_category: string;
  readonly system_owner_email: string | null;
  readonly system_approver_email: string | null;
  readonly person_name: string;
  readonly person_email: string;
  readonly staff_app_user_id: string | null;
  readonly employment_status: string;
  readonly access_level: string;
  readonly can_read: boolean;
  readonly can_write: boolean;
  readonly can_admin: boolean;
  readonly source: string;
  readonly approved_by_email: string | null;
  readonly approved_at: string | null;
  readonly open_question: string | null;
  readonly needs_revocation: boolean;
  readonly updated_at: string;
}

/** An active staff API key as evidence lists it. Never the key, never its hash. */
export interface EvidenceKey {
  readonly id: string;
  readonly label: string;
  readonly token_prefix: string | null;
  readonly principal_email: string | null;
  /** The scopes the key was minted with. */
  readonly scopes: readonly StaffPolicy[];
  /** What it can use today: those scopes within what its staff member holds. */
  readonly effective_scopes: readonly StaffPolicy[];
  readonly expires_at: string;
  readonly legacy: boolean;
}

/** Everything an export or a review snapshot is made from, read at one moment. */
export interface AccessEvidence extends AccessMatrix {
  readonly keys: readonly EvidenceKey[];
  readonly systems: readonly CompanySystemRow[];
  readonly entries: readonly CompanySystemAccessRow[];
}

export interface StoredGrant {
  readonly id: string;
  readonly app_user_id: string;
  readonly policy: StaffPolicy;
  readonly access: StaffAccess;
  readonly reason: string;
  readonly granted_by_email: string | null;
  readonly granted_at: string;
  readonly expires_at: string | null;
}

/**
 * Why a grant or a revoke changed nothing:
 * - not_staff: nobody active with the Administrator role has this id;
 * - no_app_user: the staff member never finished onboarding, and grants hang on the app user;
 * - last_grant_holder: nobody would be left who holds staff:grant without an end date.
 */
export type GrantRefusal = "not_staff" | "no_app_user" | MachineRefusal;

export interface GrantChange {
  /** The staff member, by app user id or Directus user id. */
  readonly target: string;
  readonly policy: StaffPolicy;
  readonly reason: string;
  /** The staff member making the change: their Directus user id. */
  readonly actorDirectusUserId: string;
  readonly now: Date;
}

export interface SystemInput {
  readonly name?: string | undefined;
  readonly slug?: string | undefined;
  readonly category?: string | undefined;
  readonly criticality?: string | undefined;
  readonly owner_email?: string | null | undefined;
  readonly approver_email?: string | null | undefined;
  readonly read_levels?: string | undefined;
  readonly write_levels?: string | undefined;
  readonly status?: string | undefined;
  readonly last_reviewed_at?: string | null | undefined;
  readonly notes?: string | null | undefined;
}

export interface SystemAccessInput {
  readonly system_id?: string | undefined;
  readonly person_name?: string | undefined;
  readonly person_email?: string | undefined;
  readonly staff_app_user_id?: string | null | undefined;
  readonly employment_status?: string | undefined;
  readonly access_level?: string | undefined;
  readonly can_read?: boolean | undefined;
  readonly can_write?: boolean | undefined;
  readonly can_admin?: boolean | undefined;
  readonly source?: string | undefined;
  readonly approved_by_email?: string | null | undefined;
  readonly approved_at?: string | null | undefined;
  readonly open_question?: string | null | undefined;
  readonly needs_revocation?: boolean | undefined;
}

/** A row another row already takes the place of, or one that names something unknown. */
export type RowRefusal = "duplicate" | "unknown_reference";

/**
 * JSON with every object's keys sorted and no whitespace. A review snapshot is hashed in
 * this form: Postgres reorders the keys of a jsonb value, so only a canonical form gives the
 * same digest when the stored snapshot is read back and checked.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export const snapshotSha256 = (snapshot: unknown) =>
  createHash("sha256").update(canonicalJson(snapshot), "utf8").digest("hex");

/** Access that should be gone: marked so, or still held by someone who left. */
export const isOffboardingAlert = (e: {
  readonly needs_revocation: boolean;
  readonly employment_status: string;
  readonly access_level: string;
}) =>
  e.needs_revocation ||
  (e.employment_status === "offboarded" && e.access_level.trim().toLowerCase() !== "none");

/** A slug from a name: lowercase letters and digits, joined by dashes. */
export const systemSlug = (name: string) =>
  name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

type Conn = Pick<Db, "select">;
type GrantRow = typeof staff_policy_grant.$inferSelect;
type StoredGrantRow = typeof staff_policy_grant.$inferInsert & {
  readonly id: string;
  readonly appUserId: string;
  readonly reason: string;
  readonly grantedByEmail: string | null;
};

interface StaffPerson {
  readonly directusUserId: string;
  readonly appUserId: string | null;
  readonly email: string;
  readonly displayName: string;
  readonly jobTitle: string | null;
  /** Their stored grants, newest first; none for someone never given named policies. */
  readonly rows: readonly GrantRow[];
}

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
const isLive = (r: GrantRow, now: Date) =>
  !r.revokedAt && (!r.expiresAt || r.expiresAt.getTime() > now.getTime());
/** What a staff member holds at `now`, at either level, as the API enforces it (apps/api principals). */
const heldBy = (p: StaffPerson, now: Date): readonly StaffPolicy[] => {
  const held = grantedStaffPolicies(p.rows, now);
  return STAFF_POLICIES.filter(
    (x) => held.staffPolicies.includes(x) || held.staffReadOnly.includes(x),
  );
};
/** What a staff member holds at `now` at write level, or at read level only. */
const heldAt = (p: StaffPerson, now: Date, access: StaffAccess): readonly StaffPolicy[] => {
  const held = grantedStaffPolicies(p.rows, now);
  return access === "write" ? held.staffPolicies : held.staffReadOnly;
};

/**
 * Every staff member the API treats as staff (an active Administrator), with their stored grants. The matrix, a review and the check on the last holder
 * of staff:grant all read people here, so they count the same people the API lets in.
 */
async function staffPeople(db: Conn): Promise<StaffPerson[]> {
  const users = await db
    .select({
      directusUserId: directus_users.id,
      appUserId: app_user.id,
      email: sql<
        string | null
      >`coalesce(${directus_users.email}, ${app_user.email}, ${auth_user.email})`,
      firstName: directus_users.first_name,
      lastName: directus_users.last_name,
      displayName: app_user.display_name,
      authName: auth_user.name,
      jobTitle: staff_member_profile.jobTitle,
    })
    .from(directus_users)
    .innerJoin(directus_roles, eq(directus_roles.id, directus_users.role))
    .leftJoin(app_user, eq(app_user.directus_user_id, directus_users.id))
    .leftJoin(auth_user, eq(auth_user.id, directus_users.id))
    .leftJoin(staff_member_profile, eq(staff_member_profile.appUserId, app_user.id))
    .where(and(eq(directus_roles.name, STAFF_ROLE_NAME), eq(directus_users.status, "active")));
  const grants = await db
    .select()
    .from(staff_policy_grant)
    .orderBy(desc(staff_policy_grant.createdAt));
  const byUser = Map.groupBy(grants, (g) => g.appUserId);
  return users
    .map((u) => {
      const email = u.email?.trim() ?? "";
      const name =
        u.displayName?.trim() ||
        [u.firstName?.trim(), u.lastName?.trim()].filter(Boolean).join(" ") ||
        u.authName?.trim() ||
        email;
      return {
        directusUserId: u.directusUserId,
        appUserId: u.appUserId,
        email,
        displayName: name,
        jobTitle: u.jobTitle ?? null,
        rows: (u.appUserId && byUser.get(u.appUserId)) || [],
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.email.localeCompare(b.email));
}

type GrantsTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function lockStaffGrants(tx: GrantsTx) {
  await tx.execute(sql`select pg_advisory_xact_lock(${GRANTS_LOCK})`);
}

async function applyGrantWrites(
  tx: GrantsTx,
  writes: readonly GrantWrite[],
  appUserId: string,
  by: { appUserId: string | null; email: string | null },
  now: Date,
) {
  const opened: StoredGrantRow[] = [];
  for (const w of writes) {
    if (w.kind === "close") {
      await tx
        .update(staff_policy_grant)
        .set({ revokedAt: now, revokedBy: by.appUserId, revokedReason: w.reason })
        .where(and(eq(staff_policy_grant.id, w.rowId), isNull(staff_policy_grant.revokedAt)));
      continue;
    }
    const row = {
      id: newId(),
      appUserId,
      policy: w.policy,
      access: w.access,
      grantedBy: by.appUserId,
      grantedByEmail: by.email,
      reason: w.reason,
      expiresAt: w.expiresAt,
      createdAt: now,
    };
    await tx.insert(staff_policy_grant).values(row);
    opened.push(row);
  }
  return opened;
}

/** Called inside the CLI's locked role transaction, including audit and session cleanup. */
export async function changeRoleGrants(
  tx: GrantsTx,
  event: "join" | "leave" | "bootstrap" | "check",
  actorId: string,
  targetId: string,
  now: Date,
) {
  const people = await staffPeople(tx);
  const actor = people.find((p) => p.directusUserId === actorId);
  const person = people.find((p) => p.directusUserId === targetId);
  const actorMayGrant = !!actor && heldAt(actor, now, "write").includes("staff:grant");
  if (event === "check") return actorMayGrant ? 0 : "not_a_granter";
  if (event === "bootstrap" && (!person || actor !== person || !person.appUserId))
    return "no_app_user";
  const appUserId =
    person?.appUserId ??
    (
      await tx
        .select({ id: app_user.id })
        .from(app_user)
        .where(eq(app_user.directus_user_id, targetId))
        .limit(1)
    )[0]?.id;
  const rows =
    person?.rows ??
    (appUserId
      ? await tx
          .select()
          .from(staff_policy_grant)
          .where(eq(staff_policy_grant.appUserId, appUserId))
      : []);
  const hasGrantHistory =
    event === "bootstrap" &&
    (
      await tx
        .select({ id: staff_policy_grant.id })
        .from(staff_policy_grant)
        .where(eq(staff_policy_grant.policy, "staff:grant"))
        .limit(1)
    ).length > 0;
  const writes = decideRoleChange(event, {
    now,
    rows,
    actorMayGrant,
    hasGrantHistory,
    targetIsOnlyGranter:
      !!person && !people.some((p) => p !== person && grantsForGood(p.rows, now)),
  });
  if (typeof writes === "string") return writes;
  if (appUserId)
    await applyGrantWrites(
      tx,
      writes,
      appUserId,
      { appUserId: actor?.appUserId ?? null, email: actor?.email || null },
      now,
    );
  return writes.length;
}

const reviewDto = (r: typeof staff_access_review_cycle.$inferSelect): AccessReview => ({
  id: r.id,
  quarter_label: r.quarterLabel,
  reviewer_email: r.reviewerEmail,
  notes: r.notes,
  completed_at: r.completedAt.toISOString(),
  snapshot_sha256: r.snapshotSha256,
});

const systemDto = (s: typeof company_system.$inferSelect): CompanySystemRow => ({
  id: s.id,
  slug: s.slug,
  name: s.name,
  category: s.category,
  criticality: s.criticality,
  owner_email: s.ownerEmail,
  approver_email: s.approverEmail,
  read_levels: s.readLevels,
  write_levels: s.writeLevels,
  status: s.status,
  last_reviewed_at: iso(s.lastReviewedAt),
  notes: s.notes,
  created_at: s.createdAt.toISOString(),
  updated_at: s.updatedAt.toISOString(),
});

const date = (v: string | null | undefined) => (v ? new Date(v) : null);
/** The columns a system body names; a field left out stays as it is (or takes its default). */
const systemColumns = (i: SystemInput) => ({
  ...(i.name !== undefined && { name: i.name }),
  ...(i.slug !== undefined && { slug: i.slug }),
  ...(i.category !== undefined && { category: i.category }),
  ...(i.criticality !== undefined && { criticality: i.criticality }),
  ...(i.owner_email !== undefined && { ownerEmail: i.owner_email }),
  ...(i.approver_email !== undefined && { approverEmail: i.approver_email }),
  ...(i.read_levels !== undefined && { readLevels: i.read_levels }),
  ...(i.write_levels !== undefined && { writeLevels: i.write_levels }),
  ...(i.status !== undefined && { status: i.status }),
  ...(i.last_reviewed_at !== undefined && { lastReviewedAt: date(i.last_reviewed_at) }),
  ...(i.notes !== undefined && { notes: i.notes }),
});
const accessColumns = (i: SystemAccessInput) => ({
  ...(i.system_id !== undefined && { systemId: i.system_id }),
  ...(i.person_name !== undefined && { personName: i.person_name }),
  ...(i.person_email !== undefined && { personEmail: i.person_email.trim().toLowerCase() }),
  ...(i.staff_app_user_id !== undefined && { staffAppUserId: i.staff_app_user_id }),
  ...(i.employment_status !== undefined && { employmentStatus: i.employment_status }),
  ...(i.access_level !== undefined && { accessLevel: i.access_level }),
  ...(i.can_read !== undefined && { canRead: i.can_read }),
  ...(i.can_write !== undefined && { canWrite: i.can_write }),
  ...(i.can_admin !== undefined && { canAdmin: i.can_admin }),
  ...(i.source !== undefined && { source: i.source }),
  ...(i.approved_by_email !== undefined && { approvedByEmail: i.approved_by_email }),
  ...(i.approved_at !== undefined && { approvedAt: date(i.approved_at) }),
  ...(i.open_question !== undefined && { openQuestion: i.open_question }),
  ...(i.needs_revocation !== undefined && { needsRevocation: i.needs_revocation }),
});

/** A unique or foreign key violation as the refusal it is; anything else is thrown on. */
async function refusable<T>(write: () => Promise<T>): Promise<T | RowRefusal> {
  try {
    return await write();
  } catch (err) {
    const code = pgErrorCode(err);
    if (code === "23505") return "duplicate";
    if (code === "23503") return "unknown_reference";
    throw err;
  }
}

/** The authorisation matrix in Postgres: staff policy grants, access reviews, the company stack. */
export function accessMatrixStorage(db: Db) {
  const listSystems = async (): Promise<CompanySystemRow[]> =>
    (await db.select().from(company_system).orderBy(asc(company_system.name))).map(systemDto);

  const listSystemAccess = async (id?: string): Promise<CompanySystemAccessRow[]> => {
    const rows = await db
      .select({ entry: company_system_access, system: company_system })
      .from(company_system_access)
      .innerJoin(company_system, eq(company_system.id, company_system_access.systemId))
      .where(id ? eq(company_system_access.id, id) : undefined)
      .orderBy(asc(company_system.name), asc(company_system_access.personName));
    return rows.map(({ entry: e, system: s }) => ({
      id: e.id,
      system_id: e.systemId,
      system_name: s.name,
      system_category: s.category,
      system_owner_email: s.ownerEmail,
      system_approver_email: s.approverEmail,
      person_name: e.personName,
      person_email: e.personEmail,
      staff_app_user_id: e.staffAppUserId,
      employment_status: e.employmentStatus,
      access_level: e.accessLevel,
      can_read: e.canRead,
      can_write: e.canWrite,
      can_admin: e.canAdmin,
      source: e.source,
      approved_by_email: e.approvedByEmail,
      approved_at: iso(e.approvedAt),
      open_question: e.openQuestion,
      needs_revocation: e.needsRevocation,
      updated_at: e.updatedAt.toISOString(),
    }));
  };

  const principalOf = (p: StaffPerson, now: Date): MatrixPrincipal => {
    const held = new Set(heldBy(p, now));
    const live = new Map(p.rows.filter((r) => isLive(r, now)).map((r) => [r.policy, r]));
    const grants = {} as Record<StaffPolicy, MatrixGrant>;
    for (const policy of STAFF_POLICIES) {
      const row = live.get(policy);
      grants[policy] = {
        granted: held.has(policy),
        access: row && held.has(policy) ? row.access : null,
        granted_by_email: row?.grantedByEmail ?? null,
        granted_at: iso(row?.createdAt),
        reason: row?.reason ?? null,
        expires_at: iso(row?.expiresAt),
      };
    }
    const match = matchStaffRoleBundle(held);
    return {
      app_user_id: p.appUserId ?? p.directusUserId,
      display_name: p.displayName,
      email: p.email,
      job_title: p.jobTitle,
      enforcement_mode: "explicit_grants",
      grants,
      active_policy_count: held.size,
      role_match: {
        ...match,
        best_role_label:
          STAFF_ROLE_BUNDLES.find((b) => b.key === match.best_role_key)?.label ?? null,
      },
    };
  };

  /** The matrix with the lists it summarises, and the staff members it was built from. */
  const read = async (now: Date) => {
    const [people, systems, entries, [last]] = await Promise.all([
      staffPeople(db),
      listSystems(),
      listSystemAccess(),
      db
        .select()
        .from(staff_access_review_cycle)
        .orderBy(desc(staff_access_review_cycle.completedAt))
        .limit(1),
    ]);
    const matrix: AccessMatrix = {
      policies: STAFF_POLICIES.map((policy) => ({
        policy,
        ...STAFF_POLICY_META[policy],
        can_grant_via_api_key: !NEVER_API_KEY_POLICIES.includes(policy),
      })),
      role_bundles: STAFF_ROLE_BUNDLES,
      principals: people.map((p) => principalOf(p, now)),
      last_review: last ? reviewDto(last) : null,
      summary: {
        total_staff: people.length,
        total_policies: STAFF_POLICIES.length,
        total_systems: systems.length,
        unowned_systems: systems.filter((s) => !s.owner_email?.trim()).length,
        offboarding_alerts: entries.filter(isOffboardingAlert).length,
        open_questions: entries.filter((e) => e.open_question?.trim()).length,
      },
    };
    return { matrix, people, systems, entries };
  };

  const evidence = async (now: Date): Promise<AccessEvidence> => {
    const { matrix, people, systems, entries } = await read(now);
    const keys = (await staffKeyStorage(db).list(now))
      .filter((k) => k.status === "active")
      .map((k): EvidenceKey => {
        const holder = people.find(
          (p) =>
            p.appUserId === k.principal_app_user_id || p.directusUserId === k.principal_app_user_id,
        );
        return {
          id: k.id,
          label: k.label,
          token_prefix: k.token_prefix,
          principal_email: k.principal_email,
          scopes: k.scopes,
          // A key whose staff member is no longer staff is nobody's: it can use nothing.
          effective_scopes: holder
            ? (() => {
                const may = keyStaffPolicies(k.effective_scopes, {
                  directusUserId: holder.directusUserId,
                  isStaff: true,
                  staffPolicies: heldAt(holder, now, "write"),
                  staffReadOnly: heldAt(holder, now, "read"),
                });
                return STAFF_POLICIES.filter(
                  (p) => may.staffPolicies.includes(p) || may.staffReadOnly.includes(p),
                );
              })()
            : [],
          expires_at: k.expires_at,
          legacy: k.legacy,
        };
      });
    return { ...matrix, keys, systems, entries };
  };

  /**
   * One change to who holds what, alone: a transaction that holds the grants lock, so the
   * people it reads are the people it decides on. Every event is decided by the policy grant
   * machine (policy-grant-machine.ts) before anything is written, and the machine's writes are
   * the only writes: a refusal leaves the table as it was.
   */
  const change = <T>(
    c: { readonly target: string; readonly actorDirectusUserId: string; readonly now: Date },
    events: (held: readonly StaffPolicy[]) => readonly GrantEvent[],
    done: (opened: readonly StoredGrantRow[], held: readonly StaffPolicy[]) => T,
  ): Promise<T | GrantRefusal> =>
    db.transaction(async (tx) => {
      await lockStaffGrants(tx);
      const people = await staffPeople(tx);
      const person = people.find((p) => p.appUserId === c.target || p.directusUserId === c.target);
      if (!person) return "not_staff";
      const { appUserId } = person;
      if (!appUserId) return "no_app_user";
      const actor = people.find((p) => p.directusUserId === c.actorDirectusUserId);
      const by = { appUserId: actor?.appUserId ?? null, email: actor?.email || null };
      const ctx = {
        now: c.now,
        rows: person.rows,
        actorMayGrant: !!actor && heldAt(actor, c.now, "write").includes("staff:grant"),
        targetIsOnlyGranter: !people.some((p) => p !== person && grantsForGood(p.rows, c.now)),
      };
      const held = heldBy(person, c.now);
      const decided: GrantWrite[] = [];
      for (const event of events(held)) {
        const d = decideGrant(event, ctx);
        if (typeof d === "string") return d;
        decided.push(...d.writes);
      }
      const opened = await applyGrantWrites(tx, decided, appUserId, by, c.now);
      return done(opened, held);
    });

  return {
    /** Who the caller is on the trail: their email, as the matrix names them. */
    async staffEmail(directusUserId: string): Promise<string | null> {
      const [row] = await db
        .select({
          email: sql<
            string | null
          >`coalesce(${directus_users.email}, ${app_user.email}, ${auth_user.email})`,
        })
        .from(directus_users)
        .leftJoin(app_user, eq(app_user.directus_user_id, directus_users.id))
        .leftJoin(auth_user, eq(auth_user.id, directus_users.id))
        .where(eq(directus_users.id, directusUserId))
        .limit(1);
      return row?.email?.trim() || null;
    },

    async matrix(now: Date): Promise<AccessMatrix> {
      return (await read(now)).matrix;
    },

    evidence,

    /**
     * Gives a staff member a policy at a level. A grant they already hold for it, expired or
     * not, is closed and replaced, so the reason, level and end date on the trail are the
     * latest decision.
     */
    grant(c: GrantChange & { readonly expiresAt: Date | null; readonly access: StaffAccess }) {
      return change<StoredGrant>(
        c,
        () => [
          {
            type: "GRANT",
            policy: c.policy,
            access: c.access,
            expiresAt: c.expiresAt,
            reason: c.reason,
          },
        ],
        ([row]) => {
          if (!row) throw new Error("a granted policy always opens a grant row");
          return {
            id: row.id,
            app_user_id: row.appUserId,
            policy: c.policy,
            access: c.access,
            reason: row.reason,
            granted_by_email: row.grantedByEmail,
            granted_at: c.now.toISOString(),
            expires_at: iso(c.expiresAt),
          };
        },
      );
    },

    /** Takes a policy from a staff member, from their next request on. `changed` is false when they did not hold it. */
    revoke(c: GrantChange) {
      return change<{ changed: boolean }>(
        c,
        () => [{ type: "REVOKE", policy: c.policy, reason: c.reason }],
        (_opened, held) => ({ changed: held.includes(c.policy) }),
      );
    },

    /**
     * Makes a staff member hold exactly `policies`, as one change: what they hold outside them
     * is revoked, what is missing is granted to change without an end date, and what they hold
     * already stays as it was granted, at its level. All or nothing.
     */
    applyRole(
      c: Omit<GrantChange, "policy"> & { readonly policies: readonly StaffPolicy[] },
    ): Promise<{ added: StaffPolicy[]; removed: StaffPolicy[] } | GrantRefusal> {
      let added: StaffPolicy[] = [];
      let removed: StaffPolicy[] = [];
      return change(
        c,
        (held) => {
          added = STAFF_POLICIES.filter((p) => c.policies.includes(p) && !held.includes(p));
          removed = STAFF_POLICIES.filter((p) => held.includes(p) && !c.policies.includes(p));
          return [
            ...removed.map((policy) => ({ type: "REVOKE" as const, policy, reason: c.reason })),
            ...added.map((policy) => ({
              type: "GRANT" as const,
              policy,
              access: "write" as const,
              expiresAt: null,
              reason: c.reason,
            })),
          ];
        },
        () => ({ added, removed }),
      );
    },

    /**
     * Records a completed access review: everything staff hold in the app, every active API
     * key and the whole company stack as they are at `now`, with the SHA-256 of that
     * snapshot's canonical JSON. The row cannot be changed or removed afterwards.
     */
    async recordReview(r: {
      /** Made by the caller when the review must be findable by a known id (a seed). */
      readonly id?: string;
      readonly quarterLabel: string;
      readonly notes: string;
      readonly reviewerAppUserId: string | null;
      readonly reviewerEmail: string;
      readonly now: Date;
    }): Promise<AccessReview> {
      const e = await evidence(r.now);
      const snapshot = {
        version: 1,
        taken_at: r.now.toISOString(),
        quarter_label: r.quarterLabel,
        reviewer_email: r.reviewerEmail,
        staff: e.principals.map((p) => ({
          app_user_id: p.app_user_id,
          display_name: p.display_name,
          email: p.email,
          job_title: p.job_title,
          enforcement_mode: p.enforcement_mode,
          policies: STAFF_POLICIES.filter((policy) => p.grants[policy].granted).map((policy) => ({
            policy,
            ...p.grants[policy],
          })),
        })),
        api_keys: e.keys,
        systems: e.systems,
        system_access: e.entries,
        summary: e.summary,
      };
      const [row] = await db
        .insert(staff_access_review_cycle)
        .values({
          id: r.id ?? newId(),
          quarterLabel: r.quarterLabel,
          reviewerAppUserId: r.reviewerAppUserId,
          reviewerEmail: r.reviewerEmail,
          notes: r.notes,
          snapshotJson: snapshot,
          snapshotSha256: snapshotSha256(snapshot),
          completedAt: r.now,
        })
        .returning();
      if (!row) throw new Error("The access review was not saved");
      return reviewDto(row);
    },

    listSystems,

    /** A system whose slug is taken is refused as a duplicate. */
    async createSystem(input: SystemInput & { name: string; category: string }, now: Date) {
      const done = await refusable(() =>
        db
          .insert(company_system)
          .values({
            id: newId(),
            ...systemColumns(input),
            name: input.name,
            category: input.category,
            slug: input.slug ?? systemSlug(input.name),
            createdAt: now,
            updatedAt: now,
          })
          .returning(),
      );
      if (typeof done === "string") return done;
      const [row] = done;
      if (!row) throw new Error("The system was not saved");
      return systemDto(row);
    },

    /** Null when there is no such system. */
    async updateSystem(id: string, patch: SystemInput, now: Date) {
      const done = await refusable(() =>
        db
          .update(company_system)
          .set({ ...systemColumns(patch), updatedAt: now })
          .where(eq(company_system.id, id))
          .returning(),
      );
      if (typeof done === "string") return done;
      return done[0] ? systemDto(done[0]) : null;
    },

    listSystemAccess: () => listSystemAccess(),

    async createSystemAccess(
      input: SystemAccessInput & {
        system_id: string;
        person_name: string;
        person_email: string;
        access_level: string;
      },
      now: Date,
    ) {
      const id = newId();
      const done = await refusable(() =>
        db.insert(company_system_access).values({
          id,
          ...accessColumns(input),
          systemId: input.system_id,
          personName: input.person_name,
          personEmail: input.person_email.trim().toLowerCase(),
          accessLevel: input.access_level,
          updatedAt: now,
        }),
      );
      if (typeof done === "string") return done;
      const [entry] = await listSystemAccess(id);
      if (!entry) throw new Error("The access entry was not saved");
      return entry;
    },

    /** Null when there is no such entry. */
    async updateSystemAccess(id: string, patch: SystemAccessInput, now: Date) {
      const done = await refusable(() =>
        db
          .update(company_system_access)
          .set({ ...accessColumns(patch), updatedAt: now })
          .where(eq(company_system_access.id, id))
          .returning({ id: company_system_access.id }),
      );
      if (typeof done === "string") return done;
      return done.length ? ((await listSystemAccess(id))[0] ?? null) : null;
    },

    async deleteSystemAccess(id: string): Promise<boolean> {
      const gone = await db
        .delete(company_system_access)
        .where(eq(company_system_access.id, id))
        .returning({ id: company_system_access.id });
      return gone.length > 0;
    },
  };
}

export type AccessMatrixStorage = ReturnType<typeof accessMatrixStorage>;
