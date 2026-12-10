import { createHash } from "node:crypto";
import {
  grantedStaffPolicies,
  keyStaffPolicies,
  matchStaffRoleBundle,
  NEVER_API_KEY_POLICIES,
  STAFF_POLICIES,
  STAFF_ROLE_BUNDLES,
  type StaffPolicy,
  type StaffRoleBundle,
} from "@dembrane/access";
import { newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { staffKeyStorage } from "./governance-storage";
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
/** The reason on the grants written when a staff member first gets named policies. */
export const CARRIED_OVER_REASON =
  "Carried over: held every policy as an Administrator before named grants";
const REPLACED_REASON = "Replaced by a new grant";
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
      "An organisation's partner flag, a workspace's member list, change of admin and usage reset, and popcorn demos.",
    endpoint_summary:
      "PATCH /api/v2/admin/orgs/:id/partner; /api/v2/admin/workspaces/:id/{members,change-admin,reset-usage}; POST /api/v2/admin/popcorn/demos",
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
    description: "Point a project webhook at sam's inbox, or back at its own URL.",
    endpoint_summary: "Creating or updating a project webhook whose target is sam's inbox",
  },
  "staff:gtm_ingest": {
    domain: "Accounts & CRM",
    description:
      "Send email and meeting metadata (time and outside email domains, nothing else) to the go-to-market network. For the mail and calendar reader's key.",
    endpoint_summary: "POST /api/v2/admin/gtm/touches",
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
  /** Whether a staff API key may hold it at all (never staff:grant or staff:support_join). */
  readonly can_grant_via_api_key: boolean;
  readonly endpoint_summary: string;
}

export interface MatrixGrant {
  readonly granted: boolean;
  readonly granted_by_email: string | null;
  readonly granted_at: string | null;
  readonly reason: string | null;
  readonly expires_at: string | null;
}

/** Whether a staff member holds stored grants, or every policy for having none stored. */
export type EnforcementMode = "explicit_grants" | "legacy_full_admin";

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
export type GrantRefusal = "not_staff" | "no_app_user" | "last_grant_holder";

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
/** What a staff member holds at `now`, as the API enforces it (apps/api principals). */
const heldBy = (p: StaffPerson, now: Date): readonly StaffPolicy[] =>
  grantedStaffPolicies(p.rows, now) ?? STAFF_POLICIES;
/** Holds staff:grant with no end date: through a grant that does not expire, or for having no grants. */
const grantsForGood = (p: StaffPerson, now: Date) =>
  !p.rows.length ||
  p.rows.some((r) => r.policy === "staff:grant" && isLive(r, now) && !r.expiresAt);

/**
 * Every staff member the API treats as staff (the Administrator role, neither suspended nor
 * archived), with their stored grants. The matrix, a review and the check on the last holder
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
    .where(
      and(
        eq(directus_roles.name, STAFF_ROLE_NAME),
        notInArray(directus_users.status, ["suspended", "archived"]),
      ),
    );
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
      enforcement_mode: p.rows.length ? "explicit_grants" : "legacy_full_admin",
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
            ? keyStaffPolicies(k.scopes, {
                directusUserId: holder.directusUserId,
                isStaff: true,
                staffPolicies: heldBy(holder, now),
              })
            : [],
          expires_at: k.expires_at,
          legacy: k.legacy,
        };
      });
    return { ...matrix, keys, systems, entries };
  };

  /**
   * One change to who holds what, alone: a transaction that holds the grants lock, so the
   * people it reads are the people it decides on. `apply` refuses before it writes anything:
   * a refusal is answered, not thrown, so whatever was written before it would be kept.
   */
  const change = <T>(
    c: Omit<GrantChange, "policy"> & { readonly policy?: StaffPolicy },
    apply: (at: {
      readonly tx: Parameters<Parameters<Db["transaction"]>[0]>[0];
      readonly person: StaffPerson & { readonly appUserId: string };
      /** Nobody else holds staff:grant for good: this person must keep it. */
      readonly onlyGranter: boolean;
      /** Who made the change, as the grant rows name them. */
      readonly by: { readonly appUserId: string | null; readonly email: string | null };
      /**
       * Writes down every other policy of someone who never had named ones (every policy,
       * when the change names none), so changing one policy never takes the rest away.
       * Nothing for someone who already has grants.
       */
      readonly carryOver: () => Promise<void>;
    }) => Promise<T | GrantRefusal>,
  ): Promise<T | GrantRefusal> =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${GRANTS_LOCK})`);
      const people = await staffPeople(tx);
      const person = people.find((p) => p.appUserId === c.target || p.directusUserId === c.target);
      if (!person) return "not_staff";
      const { appUserId } = person;
      if (!appUserId) return "no_app_user";
      const actor = people.find((p) => p.directusUserId === c.actorDirectusUserId);
      const by = { appUserId: actor?.appUserId ?? null, email: actor?.email || null };
      return apply({
        tx,
        person: { ...person, appUserId },
        onlyGranter: !people.some((p) => p !== person && grantsForGood(p, c.now)),
        by,
        carryOver: async () => {
          if (person.rows.length) return;
          await tx.insert(staff_policy_grant).values(
            STAFF_POLICIES.filter((p) => p !== c.policy).map((policy) => ({
              id: newId(),
              appUserId,
              policy,
              grantedBy: by.appUserId,
              grantedByEmail: by.email,
              reason: CARRIED_OVER_REASON,
              createdAt: c.now,
            })),
          );
        },
      });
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
     * Gives a staff member a policy. A grant they already hold for it, expired or not, is
     * closed and replaced, so the reason and end date on the trail are the latest decision.
     * Giving staff:grant an end date is refused where it would leave nobody holding it for good.
     */
    grant(c: GrantChange & { readonly expiresAt: Date | null }) {
      return change<StoredGrant>(c, async ({ tx, person, onlyGranter, by, carryOver }) => {
        if (
          c.policy === "staff:grant" &&
          c.expiresAt &&
          onlyGranter &&
          grantsForGood(person, c.now)
        )
          return "last_grant_holder";
        await carryOver();
        await tx
          .update(staff_policy_grant)
          .set({ revokedAt: c.now, revokedBy: by.appUserId, revokedReason: REPLACED_REASON })
          .where(
            and(
              eq(staff_policy_grant.appUserId, person.appUserId),
              eq(staff_policy_grant.policy, c.policy),
              isNull(staff_policy_grant.revokedAt),
            ),
          );
        const row = {
          id: newId(),
          appUserId: person.appUserId,
          policy: c.policy,
          grantedBy: by.appUserId,
          grantedByEmail: by.email,
          reason: c.reason,
          expiresAt: c.expiresAt,
          createdAt: c.now,
        };
        await tx.insert(staff_policy_grant).values(row);
        return {
          id: row.id,
          app_user_id: row.appUserId,
          policy: c.policy,
          reason: row.reason,
          granted_by_email: row.grantedByEmail,
          granted_at: c.now.toISOString(),
          expires_at: iso(c.expiresAt),
        };
      });
    },

    /**
     * Takes a policy from a staff member, from their next request on. Refused for staff:grant
     * where nobody else holds it for good: somebody must stay able to grant. `changed` is
     * false when they did not hold it.
     */
    revoke(c: GrantChange) {
      return change<{ changed: boolean }>(c, async ({ tx, person, onlyGranter, by, carryOver }) => {
        const held = heldBy(person, c.now).includes(c.policy);
        if (c.policy === "staff:grant" && held && onlyGranter) return "last_grant_holder";
        await carryOver();
        const revoked = { revokedAt: c.now, revokedBy: by.appUserId, revokedReason: c.reason };
        // Someone whose policies were only now written down held this one too: it is
        // recorded as held until this moment, so the trail shows what was taken.
        if (!person.rows.length)
          await tx.insert(staff_policy_grant).values({
            id: newId(),
            appUserId: person.appUserId,
            policy: c.policy,
            grantedBy: by.appUserId,
            grantedByEmail: by.email,
            reason: CARRIED_OVER_REASON,
            createdAt: c.now,
            ...revoked,
          });
        else
          await tx
            .update(staff_policy_grant)
            .set(revoked)
            .where(
              and(
                eq(staff_policy_grant.appUserId, person.appUserId),
                eq(staff_policy_grant.policy, c.policy),
                isNull(staff_policy_grant.revokedAt),
              ),
            );
        return { changed: held };
      });
    },

    /**
     * Makes a staff member hold exactly `policies`, as one change: what they hold outside
     * them is revoked, what is missing is granted without an end date, and what they hold
     * already stays as it was granted. Refused, with nothing written, where it would take
     * staff:grant from the last person who holds it for good.
     */
    applyRole(
      c: Omit<GrantChange, "policy"> & { readonly policies: readonly StaffPolicy[] },
    ): Promise<{ added: StaffPolicy[]; removed: StaffPolicy[] } | GrantRefusal> {
      return change(c, async ({ tx, person, onlyGranter, by, carryOver }) => {
        const held = heldBy(person, c.now);
        const added = STAFF_POLICIES.filter((p) => c.policies.includes(p) && !held.includes(p));
        const removed = STAFF_POLICIES.filter((p) => held.includes(p) && !c.policies.includes(p));
        if (removed.includes("staff:grant") && onlyGranter) return "last_grant_holder";
        const theirs = (policies: readonly StaffPolicy[]) =>
          and(
            eq(staff_policy_grant.appUserId, person.appUserId),
            inArray(staff_policy_grant.policy, policies),
            isNull(staff_policy_grant.revokedAt),
          );
        if (removed.length) {
          // Someone who held everything has it written down first, so the trail shows what
          // was taken and the policies they keep are grants like any other.
          await carryOver();
          await tx
            .update(staff_policy_grant)
            .set({ revokedAt: c.now, revokedBy: by.appUserId, revokedReason: c.reason })
            .where(theirs(removed));
        }
        if (added.length) {
          // An expired grant still holds the one unrevoked place of its policy.
          await tx
            .update(staff_policy_grant)
            .set({ revokedAt: c.now, revokedBy: by.appUserId, revokedReason: REPLACED_REASON })
            .where(theirs(added));
          await tx.insert(staff_policy_grant).values(
            added.map((policy) => ({
              id: newId(),
              appUserId: person.appUserId,
              policy,
              grantedBy: by.appUserId,
              grantedByEmail: by.email,
              reason: c.reason,
              createdAt: c.now,
            })),
          );
        }
        return { added, removed };
      });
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
