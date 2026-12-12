import { ForbiddenError, newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";

/**
 * Named staff permissions (CTO decision 8.5): each staff capability is granted on its
 * own, instead of the blanket Directus admin flag, and every use is audited. Customer
 * project data is never read through these; staff reach it only through a support
 * session (a staff_support workspace membership resolved like any other).
 */
export const STAFF_POLICIES = [
  /** Billing rollups, payments, discounts, trials, managed accounts, any org's billing. */
  "staff:billing",
  /** Change a workspace's or billing account's tier. */
  "staff:set_tier",
  /** Manage workspaces, usage, partner status and staff exceptions to free-tier limits. */
  "staff:workspaces",
  /** Self-join a customer workspace for support, and request that access. */
  "staff:support_join",
  /** Training catalog, licences and completions. */
  "staff:training",
  /** Read every user's feedback and the attachments of any report. */
  "staff:feedback",
  /** Read and answer every support ticket, open tickets on a person's behalf, internal tickets. */
  "staff:support",
  /** Open a ticket and add an internal note; reads nothing (sam's key). */
  "staff:support_open",
  /** Customer accounts: documents, tasks, tickets, invoice mirrors, stage (sam's staff key). */
  "staff:accounts",
  /** Publish immutable company-wide legal, assessment, security and checklist resources + mirror to dembrane-site. */
  "staff:resources_publish",
  /** Publish and end the in-app announcements every user sees; draft, preview and test email campaigns. */
  "staff:announcements",
  /** Approve and send email campaigns, switch automated flows on, import and add suppressions. */
  "staff:communications_send",
  /** Export everything tied to one person, and erase it (data subject requests). */
  "staff:privacy",
  /** Point a project webhook at sam's inbox (dembrane's own sales calls), or back at its URL. */
  "staff:webhooks",
  /** Submit minimised daily signals from a dedicated service. */
  "staff:gtm_ingest",
  /** Read the network and aggregate activity without access to the rest of the CRM. */
  "staff:gtm_signals",
  /** Review new domains. No implicit grant and no API keys. */
  "staff:gtm_match",
  /** Partner profiles, referrals and commission ledger. */
  "staff:partners",
  /** Read the staff audit log across staff members and resources. */
  "staff:audit",
  /** Read automations and their runs, switch them off, dry-run them, propose changes. */
  "staff:automations",
  /**
   * Start a live automation run, retry a failed run from one of its steps, read runs and, with
   * staff:automations, switch an automation on or change when it runs.
   */
  "staff:automations_run",
  /** Grant or revoke staff, and mint or revoke staff API keys. No route can grant staff. */
  "staff:grant",
] as const;

/**
 * Permissions no API key may hold, whoever mints it: a key never grants staff or mints
 * keys, enters a customer workspace, reads support cases, handles a privacy request,
 * redirects project data, reads the GTM network, matches prospective organisations,
 * publishes resources or approves a broadcast.
 */
export const NEVER_API_KEY_POLICIES: readonly StaffPolicy[] = [
  "staff:grant",
  "staff:support_join",
  "staff:privacy",
  "staff:webhooks",
  "staff:communications_send",
  "staff:gtm_signals",
  "staff:gtm_match",
  "staff:support",
  "staff:resources_publish",
];

/** Older CLI keys with no explicit scopes keep the minimum operational defaults. */
export const DEFAULT_STAFF_KEY_POLICIES: readonly StaffPolicy[] = [
  "staff:accounts",
  "staff:workspaces",
  "staff:announcements",
];

export type StaffPolicy = (typeof STAFF_POLICIES)[number];

/** The policies one kind of staff work needs, to give a staff member in one go. */
export interface StaffRoleBundle {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly policies: readonly StaffPolicy[];
}

/**
 * The default staff roles. A role is a starting point, not a second permission system: what
 * is enforced is still each named policy a staff member holds, so one can hold a role's
 * policies and one more, or all but one.
 */
export const STAFF_ROLE_BUNDLES: readonly StaffRoleBundle[] = [
  {
    key: "support",
    label: "Support",
    description:
      "Answer support tickets and feedback, visit a customer's workspace for support, and look up the customer's account.",
    policies: [
      "staff:support",
      "staff:support_open",
      "staff:support_join",
      "staff:feedback",
      "staff:accounts",
    ],
  },
  {
    key: "account_manager",
    label: "Account manager",
    description:
      "Customer accounts, partners and training, opening support tickets, the resources and announcements customers read, and automations.",
    policies: [
      "staff:accounts",
      "staff:support_open",
      "staff:training",
      "staff:partners",
      "staff:resources_publish",
      "staff:announcements",
      "staff:automations",
    ],
  },
  {
    key: "marketing",
    label: "Marketing & comms",
    description:
      "Announcements, email campaigns and automated flows, published resources, and the customer accounts they reach.",
    policies: [
      "staff:announcements",
      "staff:communications_send",
      "staff:resources_publish",
      "staff:automations",
      "staff:accounts",
    ],
  },
  {
    key: "billing",
    label: "Billing & finance",
    description:
      "Billing, invoices and payments, tiers and trials, customer accounts and partner commissions, and the staff audit log.",
    policies: [
      "staff:billing",
      "staff:set_tier",
      "staff:accounts",
      "staff:partners",
      "staff:audit",
    ],
  },
  {
    key: "cto_security",
    label: "CTO / Security",
    description: "Every staff policy, including granting policies and minting staff API keys.",
    policies: [...STAFF_POLICIES],
  },
  {
    key: "auditor",
    label: "Auditor",
    description:
      "Read the staff roster, the staff audit log and the authorisation matrix, and record access reviews.",
    policies: ["staff:audit"],
  },
];

/**
 * The role closest to what someone holds: the one with the fewest policies to add or take
 * away to get there, and of two equally close, the one they hold more of. Nothing for someone
 * who holds no policy of any role. `extra_policies` are held outside the role,
 * `missing_policies` are the role's they do not hold; both in the order of STAFF_POLICIES.
 */
export function matchStaffRoleBundle(activePolicies: ReadonlySet<StaffPolicy>): {
  best_role_key: string | null;
  exact_match: boolean;
  extra_policies: StaffPolicy[];
  missing_policies: StaffPolicy[];
} {
  let best: { key: string; extra: StaffPolicy[]; missing: StaffPolicy[]; held: number } | null =
    null;
  for (const bundle of STAFF_ROLE_BUNDLES) {
    const missing = STAFF_POLICIES.filter(
      (p) => bundle.policies.includes(p) && !activePolicies.has(p),
    );
    const held = bundle.policies.length - missing.length;
    if (!held) continue;
    const extra = STAFF_POLICIES.filter(
      (p) => activePolicies.has(p) && !bundle.policies.includes(p),
    );
    const distance = extra.length + missing.length;
    const bestDistance = best ? best.extra.length + best.missing.length : Number.POSITIVE_INFINITY;
    if (distance < bestDistance || (distance === bestDistance && best && held > best.held))
      best = { key: bundle.key, extra, missing, held };
  }
  if (!best)
    return {
      best_role_key: null,
      exact_match: false,
      extra_policies: STAFF_POLICIES.filter((p) => activePolicies.has(p)),
      missing_policies: [],
    };
  return {
    best_role_key: best.key,
    exact_match: !best.extra.length && !best.missing.length,
    extra_policies: best.extra,
    missing_policies: best.missing,
  };
}

/** A grant's level: write includes read. */
export type StaffAccess = "read" | "write";

/**
 * What a caller carries for staff decisions. `staffPolicies` is everything the caller may use
 * on this request and nothing else: without it they hold no policy, whatever `isStaff` says.
 * `staffReadOnly` are policies held at read level; they count only for a request that changes
 * nothing (staffForRequest), so they are never in `staffPolicies` for a write.
 */
export interface StaffSubject {
  readonly directusUserId: string;
  readonly isStaff: boolean;
  readonly staffPolicies?: readonly StaffPolicy[];
  readonly staffReadOnly?: readonly StaffPolicy[];
  /** An Administrator whose sign-in did not pass the second factor, so holds no staff standing. */
  readonly staffNeedsSecondFactor?: boolean;
  /** A verified staff sign-in can be unlocked after inactivity with a fresh code. */
  readonly staffLocked?: boolean;
  readonly staffIdleUntil?: number;
  readonly staffConfirmed?: boolean;
  readonly authKind?: "session" | "staff_api_key";
}

/**
 * The staff permissions a caller may use: exactly the list on the caller, even when empty, and
 * none without one. Being an Administrator alone grants nothing.
 */
export function staffPoliciesOf(who: StaffSubject | null): ReadonlySet<StaffPolicy> {
  return new Set(who?.staffPolicies ?? []);
}

/** As much of a stored grant (staff_policy_grant) as decides whether it counts. */
export interface StoredStaffGrant {
  readonly policy: string;
  readonly access: StaffAccess;
  readonly revokedAt: Date | null;
  readonly expiresAt: Date | null;
}

/** What a staff member holds, split by level. A policy is in one list at most. */
export interface HeldStaffPolicies {
  readonly staffPolicies: StaffPolicy[];
  readonly staffReadOnly: StaffPolicy[];
}

/**
 * What a staff member's stored grants come to at `now`: the rows neither revoked nor expired,
 * and nothing else. No rows means no policies.
 */
export function grantedStaffPolicies(
  rows: readonly StoredStaffGrant[],
  now: Date,
): HeldStaffPolicies {
  const live = rows.filter(
    (r) => !r.revokedAt && (!r.expiresAt || r.expiresAt.getTime() > now.getTime()),
  );
  const write = new Set(live.filter((r) => r.access === "write").map((r) => r.policy));
  const read = new Set(live.map((r) => r.policy));
  return {
    staffPolicies: STAFF_POLICIES.filter((p) => write.has(p)),
    staffReadOnly: STAFF_POLICIES.filter((p) => read.has(p) && !write.has(p)),
  };
}

/**
 * What a staff API key may use: its own scopes, within what the staff member it acts as
 * holds right now and at their level, and never a policy no key may hold. Taking a policy from
 * the person takes it from their keys with the same request.
 */
export function keyStaffPolicies(
  scopes: readonly StaffPolicy[],
  holder: StaffSubject,
): HeldStaffPolicies {
  // Never turn a mixed-purpose key into a reader key by removing another grant.
  if (scopes.includes("staff:gtm_ingest") && scopes.length !== 1)
    return { staffPolicies: [], staffReadOnly: [] };
  const may = (held: readonly StaffPolicy[] | undefined) =>
    STAFF_POLICIES.filter(
      (p) => scopes.includes(p) && held?.includes(p) && !NEVER_API_KEY_POLICIES.includes(p),
    );
  return {
    staffPolicies: may(holder.staffPolicies),
    staffReadOnly: may(holder.staffReadOnly),
  };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * The caller as one request may act: a request that changes nothing (GET, HEAD, OPTIONS) may
 * also use read-level policies; any other request uses write-level ones only. The one place
 * read-only grants are applied, so no route decides it on its own.
 */
export function staffForRequest<T extends StaffSubject>(who: T, method: string): T {
  if (!who.staffReadOnly?.length || !SAFE_METHODS.has(method.toUpperCase())) return who;
  const may = new Set([...(who.staffPolicies ?? []), ...who.staffReadOnly]);
  return { ...who, staffPolicies: STAFF_POLICIES.filter((p) => may.has(p)) };
}

export function hasStaffPolicy(who: StaffSubject | null, policy: StaffPolicy): boolean {
  return staffPoliciesOf(who).has(policy);
}

export interface StaffAuditEntry {
  readonly permission: StaffPolicy;
  /** What was done, as a stable verb phrase, e.g. "billing_account.discount.update". */
  readonly action: string;
  readonly targetType?: string;
  readonly targetId?: string;
  readonly detail?: Record<string, unknown>;
  readonly requestId?: string;
}

/** Durable trail of staff actions. One Drizzle implementation, one in-memory twin for tests. */
export interface StaffAudit {
  record(who: StaffSubject, entry: StaffAuditEntry): Promise<void>;
}

export class DrizzleStaffAudit implements StaffAudit {
  constructor(private readonly db: Pick<Db, "insert">) {}
  async record(who: StaffSubject, e: StaffAuditEntry): Promise<void> {
    await this.db.insert(schema.staff_audit_event).values({
      id: newId(),
      staffUserId: who.directusUserId,
      permission: e.permission,
      action: e.action,
      targetType: e.targetType ?? null,
      targetId: e.targetId ?? null,
      detail: e.detail ?? null,
      requestId: e.requestId ?? null,
    });
  }
}

export class MemoryStaffAudit implements StaffAudit {
  entries: (StaffAuditEntry & { staffUserId: string })[] = [];
  async record(who: StaffSubject, e: StaffAuditEntry): Promise<void> {
    this.entries.push({ ...e, staffUserId: who.directusUserId });
  }
}

/** Approval is short-lived even on an already signed-in laptop. Emergency
 * cancellations, revoking keys and leaving a support visit remain available. */
const sensitiveActions = new Set([
  "access.policy.grant",
  "access.policy.revoke",
  "access.role.apply",
  "access.matrix.export",
  "accounts.enable",
  "accounts.offer_template.change",
  "accounts.offer_template.reset",
  "accounts.document.accept_outside",
  "accounts.document.countersign",
  "accounts.document.void",
  "accounts.document.evidence",
  "staff.data_room.override",
  "staff.data_room.config",
  "governance.staff_key.mint",
  "governance.audit_events.export",
  "workspace.support.join",
  "staff.shared_workspaces.provision",
  "staff.shared_workspaces.join_staff",
  "staff.shared_workspaces.member_add",
  "staff.data_room.share_link_create",
  "staff.data_room.grant_access",
  "staff.shared_workspace.link_conversation",
  "workspace.create",
  "workspace.admin.change",
  "workspace.usage.reset",
  "workspace.discount.update",
  "workspace.tier.update",
  "free_limit.update",
  "org.ai_providers.set",
  "org.partner.update",
  "admin.billing.invoice.remind",
  "staff.partners.workspace_handoff.initiate",
  "staff.partners.workspace_handoff.complete",
  "staff.partners.commissions.bulk_payout",
  "staff.partners.commissions.create",
  "staff.partners.commissions.update",
  "announcement.publish",
  "communications.suppressions.import",
  "gtm.domains.decide",
  "project_webhook.target.update",
  "communications.campaign.approve",
  "communications.campaign.send",
  "communications.campaign.resume",
]);
// API keys with the explicit run scope can run unattended. A person using
// the dashboard must confirm before starting or scheduling live work.
const liveAutomationActions = new Set([
  "automation.run",
  "automation_run.retry",
  "automation.update",
]);

// Account integrations may mirror invoices and publish without notifying a
// customer. Routes that would email a signer or a customer also call assertPersonSends.
const accountPublicationActions = new Set([
  "accounts.invoice.upsert",
  "accounts.demo.publish",
  "accounts.document.send",
  "accounts.document.signer.set",
]);

function requiresConfirmation(who: StaffSubject, entry: StaffAuditEntry): boolean {
  if (sensitiveActions.has(entry.action)) return true;
  if (accountPublicationActions.has(entry.action)) return who.authKind !== "staff_api_key";
  if (entry.action.startsWith("billing_account.") && !entry.action.endsWith(".read")) return true;
  if (entry.action === "announcement.expiry.update") {
    const expiry = entry.detail?.expires_at;
    // Ending a live notice immediately stays available in an emergency.
    return !(typeof expiry === "string" && Date.parse(expiry) <= Date.now());
  }
  switch (entry.permission) {
    case "staff:privacy":
    case "staff:resources_publish":
      return true;
    case "staff:automations_run":
      return who.authKind !== "staff_api_key" && liveAutomationActions.has(entry.action);
    case "staff:communications_send":
      return entry.action === "communications.flow.update" && entry.detail?.active !== false;
    default:
      return false;
  }
}

export function requireStaffConfirmation(who: StaffSubject) {
  if (!who.isStaff || who.authKind === "staff_api_key")
    throw new ForbiddenError("access.staff_only");
  if (who.staffConfirmed !== true) throw new ForbiddenError("staff.confirmation_required");
}

/** Record authorised use before the action runs, including attempts that fail part way. */
export async function requireStaff(
  audit: StaffAudit,
  who: StaffSubject | null,
  entry: StaffAuditEntry,
  denied = "Staff-only",
): Promise<void> {
  if (!who || !hasStaffPolicy(who, entry.permission))
    throw new ForbiddenError("access.staff_only", { message: denied });
  if (requiresConfirmation(who, entry)) requireStaffConfirmation(who);
  await audit.record(who, entry);
}
