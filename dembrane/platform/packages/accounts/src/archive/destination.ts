import { Access, DrizzleAccessStore } from "@dembrane/access";
import { schema } from "@dembrane/db";
import { and, eq, exists, inArray, isNotNull, isNull, notExists, or, sql } from "drizzle-orm";
import type { Conn } from "../deps";
import { requireArchive } from "./model";
import type { Decision } from "./review";

const {
  org,
  org_membership: membership,
  workspace: w,
  billing_account: b,
  app_user,
  auth_user,
  directus_users,
  account_shared_workspace: shared,
  partner_profile,
  partner_referral,
} = schema;

// The same eligibility checks run before staging, at publication and on every read.
export function eligibleOrg(db: Conn, orgId?: string) {
  return and(
    orgId === undefined ? undefined : eq(org.id, orgId),
    isNull(org.deleted_at),
    eq(org.is_partner, false),
    notExists(
      db
        .select({ id: partner_profile.orgId })
        .from(partner_profile)
        .where(eq(partner_profile.orgId, org.id)),
    ),
    notExists(
      db
        .select({ id: partner_referral.id })
        .from(partner_referral)
        .where(eq(partner_referral.clientOrgId, org.id)),
    ),
  );
}

// Account navigation must also work for clients with no live tasks, sales
// stage or invoice. Never advertise workspace-only documents to the organisation.
export function hasOrgArchive(db: Conn, viewerId: string) {
  const entry = schema.account_archive_entry;
  return and(
    eligibleOrg(db),
    exists(
      db
        .select({ id: entry.id })
        .from(entry)
        .where(
          and(
            eq(entry.orgId, org.id),
            eq(entry.scope, "organisation"),
            isNotNull(entry.publishedAt),
            isNull(entry.withdrawnAt),
          ),
        ),
    ),
    exists(activeIdentityQuery(db, viewerId)),
  );
}

export function eligibleWorkspace(db: Conn, orgId: string, workspaceId?: string) {
  return and(
    workspaceId === undefined ? undefined : eq(w.id, workspaceId),
    eq(w.org_id, orgId),
    isNull(w.deleted_at),
    isNull(b.deleted_at),
    or(
      and(eq(b.org_id, orgId), isNull(b.workspace_id)),
      and(isNull(b.org_id), eq(b.workspace_id, w.id)),
    ),
    or(isNull(w.usage_context), eq(w.usage_context, "internal")),
    isNull(w.handoff_status),
    isNull(w.handoff_target_team_id),
    isNull(w.partner_agreement_accepted_at),
    isNull(w.effective_client_team_id),
    isNull(w.billed_to_team_id),
    isNull(w.billed_to_workspace_id),
    isNull(w.data_owner_email),
    isNull(w.data_owner_org_name),
    sql`${w.settings}->>'held_for_demo' is null and ${w.settings}->>'made_for_demo' is null`,
    notExists(
      db.select({ id: shared.workspaceId }).from(shared).where(eq(shared.workspaceId, w.id)),
    ),
  );
}

function activeIdentityQuery(db: Conn, userId: string, directusId?: string) {
  return db
    .select({ id: directus_users.id })
    .from(app_user)
    .innerJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
    .innerJoin(auth_user, eq(auth_user.id, directus_users.id))
    .where(
      and(
        eq(app_user.id, userId),
        directusId ? eq(directus_users.id, directusId) : undefined,
        eq(directus_users.status, "active"),
        eq(auth_user.emailVerified, true),
      ),
    );
}

export async function activeIdentity(db: Conn, userId: string, directusId?: string) {
  const [identity] = await activeIdentityQuery(db, userId, directusId);
  return identity;
}

export async function validateDestination(db: Conn, d: Decision) {
  const [customer] = await db.select({ id: org.id }).from(org).where(eligibleOrg(db, d.orgId));
  requireArchive(customer, "Missing, deleted or partner organisation");
  const [membershipRow] = await db
    .select({ id: membership.id })
    .from(membership)
    .where(
      and(
        eq(membership.org_id, d.orgId),
        eq(membership.user_id, d.currentAdminId),
        inArray(membership.role, ["admin", "owner"]),
        isNull(membership.deleted_at),
      ),
    );
  const [admin] = await activeIdentityQuery(db, d.currentAdminId);
  requireArchive(membershipRow && admin, "The confirmed administrator is no longer active");
  if (d.scope.type === "organisation") return;
  const access = new Access(new DrizzleAccessStore(db));
  for (const workspace of d.scope.workspaces) {
    const [target] = await db
      .select({ id: w.id })
      .from(w)
      .innerJoin(b, eq(b.id, w.billing_account_id))
      .where(
        and(eligibleWorkspace(db, d.orgId, workspace.id), eq(b.id, workspace.billingAccountId)),
      );
    requireArchive(target, "Workspace ownership, billing or eligibility changed");
    const role = await access.workspace(
      { appUserId: d.currentAdminId, directusUserId: admin.id },
      workspace.id,
      "workspace:view_invoices",
    );
    requireArchive(
      (role.source === "direct" || role.source === "inherited") &&
        (role.role === "owner" || role.role === "admin"),
      "Confirmed administrator lacks workspace authority",
    );
  }
}

// A bounded, private lookup for a known customer. No search by name, address
// or domain and no automatic choice of administrator or workspace.
export async function destinationOptions(db: Conn, orgId: string) {
  const [customer] = await db
    .select({ id: org.id, name: org.name })
    .from(org)
    .where(eligibleOrg(db, orgId));
  if (!customer) return { orgId, eligible: false };
  const administrators = await db
    .select({ id: app_user.id, role: membership.role })
    .from(membership)
    .innerJoin(app_user, eq(membership.user_id, app_user.id))
    .innerJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
    .innerJoin(auth_user, eq(auth_user.id, directus_users.id))
    .where(
      and(
        eq(membership.org_id, orgId),
        isNull(membership.deleted_at),
        inArray(membership.role, ["admin", "owner"]),
        eq(directus_users.status, "active"),
        eq(auth_user.emailVerified, true),
      ),
    )
    .orderBy(app_user.id);
  const workspaces = await db
    .select({ id: w.id, name: w.name, billingAccountId: b.id })
    .from(w)
    .innerJoin(b, eq(b.id, w.billing_account_id))
    .where(eligibleWorkspace(db, orgId))
    .orderBy(w.id);
  const all = await db
    .select({ id: w.id })
    .from(w)
    .where(and(eq(w.org_id, orgId), isNull(w.deleted_at)));
  return {
    orgId,
    name: customer.name,
    eligible: administrators.length > 0,
    administrators,
    workspaces,
    excludedWorkspaces: all.length - workspaces.length,
  };
}
