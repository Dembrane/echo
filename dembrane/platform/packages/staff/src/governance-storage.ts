import { createHash, randomBytes } from "node:crypto";
import {
  bindStaffKeyGrants,
  DEFAULT_STAFF_KEY_POLICIES,
  endSupportApprovals,
  grantedStaffPolicies,
  NEVER_API_KEY_POLICIES,
  STAFF_POLICIES,
  type StaffPolicy,
} from "@dembrane/access";
import { newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  like,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { cancelPendingTasks, SUPPORT_TASKS } from "./scheduled";
import { EVENTS } from "./support";
import { escapeIlike } from "./views-storage";

const {
  app_user,
  auth_session,
  auth_user,
  directus_roles,
  directus_users,
  org,
  staff_api_key,
  staff_audit_event,
  staff_policy_grant,
  support_access_event,
  support_access_request,
  workspace,
  workspace_membership,
} = schema;

const STAFF_ROLE_NAME = "Administrator";
const KEY_AGENT_PREFIX = "staff-api-key:";
const DEFAULT_KEY_DAYS = 365;
const SUPPORT_APPROVAL_MS = 86_400_000;
const THIRTY_DAYS_MS = 30 * 86_400_000;

const KEY_DEFAULT_SCOPE = DEFAULT_STAFF_KEY_POLICIES;

export type SupportSessionMode = "read_only" | "read_write";

export interface StaffPrincipalSummary {
  readonly id: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly role: string | null;
  readonly status: string;
  readonly is_staff: boolean;
  readonly policies: readonly StaffPolicy[];
  readonly last_audit_at: string | null;
  readonly audit_count_30d: number;
}

/**
 * Metadata-only projection of a staff automation API key.
 * NEVER includes raw session tokens, hashes, or secrets.
 */
export interface StaffKeyMetadata {
  readonly id: string;
  readonly label: string;
  readonly name: string;
  readonly staff_user_id: string;
  readonly staff_email: string | null;
  readonly scopes: readonly StaffPolicy[];
  readonly policies: readonly StaffPolicy[];
  readonly created_at: string;
  readonly last_used_at: string | null;
  readonly expires_at: string;
  readonly revoked_at: string | null;
}

export interface ActiveSupportSessionItem {
  readonly id: string;
  readonly workspace_id: string;
  readonly workspace_name: string;
  readonly org_id: string | null;
  readonly org_name: string | null;
  readonly staff_user_id: string;
  readonly staff_app_user_id: string;
  readonly staff_email: string | null;
  readonly staff_name: string | null;
  readonly mode: SupportSessionMode;
  readonly expires_at: string | null;
  readonly created_at: string | null;
}

export interface StaffRosterSnapshot {
  readonly staff_principals: readonly StaffPrincipalSummary[];
  readonly staff_keys: readonly StaffKeyMetadata[];
  readonly active_support_sessions: readonly ActiveSupportSessionItem[];
  readonly available_policies: readonly StaffPolicy[];
}

export interface RevokeSupportSessionResult {
  readonly id: string;
  readonly workspace_id: string;
  readonly staff_user_id: string;
  /** The visiting staff member's app user: who the customer's notice is about. */
  readonly staff_app_user_id: string;
  readonly status: "revoked";
  readonly expires_at: string;
  readonly ended_at: string;
  /** True when the visit had ended before this call: nothing changed, nobody is told again. */
  readonly already_ended: boolean;
}

export interface AuditEventsFilter {
  readonly staffUserId?: string;
  readonly permission?: string;
  readonly targetType?: string;
  readonly action?: string;
  readonly actor?: string;
  readonly from?: Date;
  readonly to?: Date;
  readonly q?: string;
  readonly limit?: number;
}

export interface StaffAuditEventItem {
  readonly id: string;
  readonly created_at: string;
  readonly staff_user_id: string;
  readonly staff_email: string | null;
  readonly staff_name: string | null;
  readonly permission: string;
  readonly action: string;
  readonly target_type: string | null;
  readonly target_id: string | null;
  readonly detail: Record<string, unknown> | null;
  readonly request_id: string | null;
}

export interface PermissionFacetItem {
  readonly permission: string;
  readonly count: number;
}

export interface AuditEventsResult {
  readonly items: readonly StaffAuditEventItem[];
  readonly permissions_facet: readonly PermissionFacetItem[];
  readonly count_30d: number;
}

export interface StaffGovernanceStorage {
  getStaffRoster(now: Date): Promise<StaffRosterSnapshot>;
  /**
   * Ends a support visit. Null when there is no such visit; "not_own" when `ownOnly` is set
   * and the visit is another staff member's, with nothing changed.
   */
  revokeSupportSession(
    sessionId: string,
    actorDirectusUserId: string,
    now: Date,
    ownOnly?: boolean,
  ): Promise<RevokeSupportSessionResult | "not_own" | null>;
  listAuditEvents(filter: AuditEventsFilter, now: Date): Promise<AuditEventsResult>;
}

/**
 * Parses `staff-api-key:<label>|until=<epoch>|scope=<csv>` claims from a session's user agent.
 * Matches `@dembrane/accounts` staff-key encoding without exposing any token value. A policy
 * no key may hold is never among the scopes, whatever the session says.
 */
export function parseStaffKeyAgent(
  userAgent: string | null | undefined,
  createdAt: Date,
): {
  readonly label: string;
  readonly until: Date;
  readonly scopes: readonly StaffPolicy[];
} | null {
  if (!userAgent?.startsWith(KEY_AGENT_PREFIX)) return null;
  const [label = "", ...parts] = userAgent.slice(KEY_AGENT_PREFIX.length).split("|");
  const fields = new Map(parts.map((p) => p.split("=", 2) as [string, string]));
  const until = fields.has("until")
    ? new Date(Number(fields.get("until")) * 1000)
    : new Date(createdAt.getTime() + DEFAULT_KEY_DAYS * 86_400_000);
  const scopes = fields.has("scope")
    ? (fields.get("scope") ?? "")
        .split(",")
        .filter(
          (p): p is StaffPolicy =>
            (STAFF_POLICIES as readonly string[]).includes(p) &&
            !(NEVER_API_KEY_POLICIES as readonly string[]).includes(p),
        )
    : KEY_DEFAULT_SCOPE;
  return {
    label,
    until: Number.isNaN(until.getTime()) ? new Date(0) : until,
    scopes,
  };
}

function formatFullName(
  firstName: string | null | undefined,
  lastName: string | null | undefined,
  fallbackDisplayName?: string | null,
  fallbackAuthName?: string | null,
): string | null {
  const joined = [firstName?.trim(), lastName?.trim()].filter(Boolean).join(" ");
  if (joined) return joined;
  if (fallbackDisplayName?.trim()) return fallbackDisplayName.trim();
  if (fallbackAuthName?.trim()) return fallbackAuthName.trim();
  return null;
}

function toIsoString(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
  const parsed = new Date(val);
  return Number.isNaN(parsed.getTime()) ? val : parsed.toISOString();
}

/**
 * The named policies each staff member holds through stored grants, by app user id, as the
 * API enforces them (apps/api principals). Someone absent from the map holds no policies.
 */
export async function storedStaffPolicies(
  db: Pick<Db, "select">,
  now: Date,
): Promise<Map<string, StaffPolicy[]>> {
  const rows = await db
    .select({
      appUserId: staff_policy_grant.appUserId,
      policy: staff_policy_grant.policy,
      access: staff_policy_grant.access,
      revokedAt: staff_policy_grant.revokedAt,
      expiresAt: staff_policy_grant.expiresAt,
    })
    .from(staff_policy_grant);
  const held = new Map<string, StaffPolicy[]>();
  for (const [appUserId, grants] of Map.groupBy(rows, (r) => r.appUserId))
    held.set(
      appUserId,
      (({ staffPolicies, staffReadOnly }) =>
        STAFF_POLICIES.filter((p) => staffPolicies.includes(p) || staffReadOnly.includes(p)))(
        grantedStaffPolicies(grants, now),
      ),
    );
  return held;
}

export function staffGovernanceStorage(db: Db): StaffGovernanceStorage {
  return {
    async getStaffRoster(now: Date): Promise<StaffRosterSnapshot> {
      const nowIso = now.toISOString();
      const thirtyDaysAgo = new Date(now.getTime() - THIRTY_DAYS_MS);

      // 1. Aggregate audit trail stats per staff_user_id
      const auditStatsRows = await db
        .select({
          staffUserId: staff_audit_event.staffUserId,
          lastAuditAt: sql<string | null>`max(${staff_audit_event.createdAt})`,
          auditCount30d: sql<number>`count(*) filter (where ${staff_audit_event.createdAt} >= ${thirtyDaysAgo.toISOString()}::timestamptz)::int`,
        })
        .from(staff_audit_event)
        .groupBy(staff_audit_event.staffUserId);

      const auditStatsByUser = new Map(
        auditStatsRows.map((r) => [
          r.staffUserId,
          {
            lastAuditAt: toIsoString(r.lastAuditAt),
            auditCount30d: Number(r.auditCount30d ?? 0),
          },
        ]),
      );
      const auditedIds = [...auditStatsByUser.keys()];

      // 2. Load Directus Administrators + any user with staff audit history.
      // Never select password, token, tfa_secret, or auth_data.
      const userWhere =
        auditedIds.length > 0
          ? or(eq(directus_roles.name, STAFF_ROLE_NAME), inArray(directus_users.id, auditedIds))
          : eq(directus_roles.name, STAFF_ROLE_NAME);

      const userRows = await db
        .select({
          id: directus_users.id,
          email: directus_users.email,
          firstName: directus_users.first_name,
          lastName: directus_users.last_name,
          status: directus_users.status,
          roleName: directus_roles.name,
          appUserId: app_user.id,
          appDisplayName: app_user.display_name,
          appEmail: app_user.email,
          authName: auth_user.name,
          authEmail: auth_user.email,
        })
        .from(directus_users)
        .leftJoin(directus_roles, eq(directus_roles.id, directus_users.role))
        .leftJoin(app_user, eq(app_user.directus_user_id, directus_users.id))
        .leftJoin(auth_user, eq(auth_user.id, directus_users.id))
        .where(userWhere)
        .orderBy(asc(directus_users.email));
      const granted = await storedStaffPolicies(db, now);

      const seenPrincipalIds = new Set<string>();
      const principals: StaffPrincipalSummary[] = [];

      for (const u of userRows) {
        seenPrincipalIds.add(u.id);
        const stats = auditStatsByUser.get(u.id);
        const policies =
          u.roleName === STAFF_ROLE_NAME && u.status === "active" && u.appUserId
            ? (granted.get(u.appUserId) ?? [])
            : [];
        principals.push({
          id: u.id,
          email: u.email ?? u.authEmail ?? u.appEmail ?? null,
          name: formatFullName(u.firstName, u.lastName, u.appDisplayName, u.authName),
          role: u.roleName ?? null,
          status: u.status,
          is_staff: policies.length > 0,
          policies,
          last_audit_at: stats?.lastAuditAt ?? null,
          audit_count_30d: stats?.auditCount30d ?? 0,
        });
      }

      // Include historical audit principals whose directus_users row was removed
      for (const [staffUserId, stats] of auditStatsByUser) {
        if (seenPrincipalIds.has(staffUserId)) continue;
        principals.push({
          id: staffUserId,
          email: null,
          name: null,
          role: "Former staff",
          status: "archived",
          is_staff: false,
          policies: [],
          last_audit_at: stats.lastAuditAt,
          audit_count_30d: stats.auditCount30d,
        });
      }

      principals.sort((a, b) => {
        if (a.is_staff !== b.is_staff) return a.is_staff ? -1 : 1;
        return (a.email ?? a.id).localeCompare(b.email ?? b.id);
      });

      // 3. Load staff API keys metadata from auth_session WITHOUT selecting auth_session.token!
      const staffKeys: StaffKeyMetadata[] = [];
      for (const row of await legacyKeySessions(db, now)) {
        const claims = parseStaffKeyAgent(row.userAgent, row.createdAt);
        if (!claims) continue;
        const effectiveExpiry =
          claims.until.getTime() < row.expiresAt.getTime() ? claims.until : row.expiresAt;
        staffKeys.push({
          id: row.id,
          label: claims.label,
          name: claims.label,
          staff_user_id: row.userId,
          staff_email: row.email ?? null,
          scopes: [...claims.scopes],
          policies: effectiveScopes(claims.scopes, row.boundScopes, effectiveExpiry, now),
          created_at: row.createdAt.toISOString(),
          last_used_at: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
          expires_at: effectiveExpiry.toISOString(),
          revoked_at: null,
        });
      }

      // The hashed keys beside them, in the same shape: never the hash, only what names a key.
      for (const k of await listKeyRows(db, now)) {
        // Listed here while it exists, as a CLI key is; /staff-keys also lists the revoked.
        if (k.revokedAt) continue;
        staffKeys.push({
          id: k.id,
          label: k.label,
          name: k.label,
          staff_user_id: k.principalUserId,
          staff_email: k.principalEmail,
          scopes: usableScopes(k.scopes),
          policies: effectiveScopes(k.scopes, k.boundScopes, k.expiresAt, now),
          created_at: k.createdAt.toISOString(),
          last_used_at: k.lastUsedAt?.toISOString() ?? null,
          expires_at: k.expiresAt.toISOString(),
          revoked_at: null,
        });
      }

      // 4. Load active customer workspace support sessions (`workspace_membership.source = 'staff_support'`)
      const supportRows = await db
        .select({
          id: workspace_membership.id,
          workspaceId: workspace_membership.workspace_id,
          workspaceName: workspace.name,
          orgId: workspace.org_id,
          orgName: org.name,
          staffAppUserId: workspace_membership.user_id,
          staffDirectusUserId: app_user.directus_user_id,
          staffEmail: app_user.email,
          staffDisplayName: app_user.display_name,
          expiresAt: workspace_membership.expires_at,
          createdAt: workspace_membership.created_at,
        })
        .from(workspace_membership)
        .innerJoin(
          workspace,
          and(eq(workspace.id, workspace_membership.workspace_id), isNull(workspace.deleted_at)),
        )
        .leftJoin(org, eq(org.id, workspace.org_id))
        .leftJoin(app_user, eq(app_user.id, workspace_membership.user_id))
        .where(
          and(
            eq(workspace_membership.source, "staff_support"),
            isNull(workspace_membership.deleted_at),
            or(
              isNull(workspace_membership.expires_at),
              gt(workspace_membership.expires_at, nowIso),
            ),
          ),
        )
        .orderBy(asc(workspace_membership.expires_at));

      const approvedMembershipIds = new Set<string>();
      if (supportRows.length > 0) {
        const approvalCutoff = new Date(now.getTime() - SUPPORT_APPROVAL_MS).toISOString();
        const approvals = await db
          .select({ membershipId: support_access_request.membership_id })
          .from(support_access_request)
          .where(
            and(
              inArray(
                support_access_request.membership_id,
                supportRows.map((r) => r.id),
              ),
              eq(support_access_request.status, "approved"),
              gt(support_access_request.resolved_at, approvalCutoff),
            ),
          );
        for (const a of approvals) {
          if (a.membershipId) approvedMembershipIds.add(a.membershipId);
        }
      }

      const activeSupportSessions: ActiveSupportSessionItem[] = supportRows.map((r) => ({
        id: r.id,
        workspace_id: r.workspaceId,
        workspace_name: r.workspaceName ?? "Untitled workspace",
        org_id: r.orgId ?? null,
        org_name: r.orgName ?? null,
        staff_user_id: r.staffDirectusUserId ?? r.staffAppUserId,
        staff_app_user_id: r.staffAppUserId,
        staff_email: r.staffEmail ?? null,
        staff_name: r.staffDisplayName ?? null,
        mode: approvedMembershipIds.has(r.id) ? "read_write" : "read_only",
        expires_at: toIsoString(r.expiresAt),
        created_at: toIsoString(r.createdAt),
      }));

      return {
        staff_principals: principals,
        staff_keys: staffKeys,
        active_support_sessions: activeSupportSessions,
        available_policies: [...STAFF_POLICIES],
      };
    },

    async revokeSupportSession(
      sessionId: string,
      actorDirectusUserId: string,
      now: Date,
      ownOnly = false,
    ): Promise<RevokeSupportSessionResult | "not_own" | null> {
      const [existing] = await db
        .select({
          id: workspace_membership.id,
          workspaceId: workspace_membership.workspace_id,
          staffAppUserId: workspace_membership.user_id,
          staffDirectusUserId: app_user.directus_user_id,
          deletedAt: workspace_membership.deleted_at,
          source: workspace_membership.source,
        })
        .from(workspace_membership)
        .leftJoin(app_user, eq(app_user.id, workspace_membership.user_id))
        .where(
          and(
            eq(workspace_membership.id, sessionId),
            eq(workspace_membership.source, "staff_support"),
          ),
        )
        .limit(1);

      if (!existing) return null;
      if (ownOnly && existing.staffDirectusUserId !== actorDirectusUserId) return "not_own";

      const nowIso = now.toISOString();

      const [actorApp] = await db
        .select({ id: app_user.id })
        .from(app_user)
        .where(eq(app_user.directus_user_id, actorDirectusUserId))
        .limit(1);

      // A visit that ended before keeps the time it ended.
      if (!existing.deletedAt)
        await db
          .update(workspace_membership)
          .set({
            deleted_at: nowIso,
            expires_at: nowIso,
            updated_at: nowIso,
          })
          .where(eq(workspace_membership.id, sessionId));

      await endSupportApprovals(db, sessionId);
      await cancelPendingTasks(
        db,
        SUPPORT_TASKS.revokeStaffSupport,
        { membership_id: sessionId },
        now,
      );

      if (!existing.deletedAt) {
        await db.insert(support_access_event).values({
          id: newId(),
          workspace_id: existing.workspaceId,
          event_code: EVENTS.staffAutoRevoked,
          actor_user_id: actorApp?.id ?? null,
          staff_user_id: existing.staffAppUserId,
          params: {
            membership_id: sessionId,
            revoked_by_staff_user_id: actorDirectusUserId,
          },
          created_at: nowIso,
        });
      }

      const endedAt = existing.deletedAt ? (toIsoString(existing.deletedAt) ?? nowIso) : nowIso;
      return {
        id: existing.id,
        workspace_id: existing.workspaceId,
        staff_user_id: existing.staffDirectusUserId ?? existing.staffAppUserId,
        staff_app_user_id: existing.staffAppUserId,
        status: "revoked",
        expires_at: endedAt,
        ended_at: endedAt,
        already_ended: Boolean(existing.deletedAt),
      };
    },

    async listAuditEvents(filter: AuditEventsFilter, now: Date): Promise<AuditEventsResult> {
      const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
      const conditions: SQL[] = [];

      if (filter.staffUserId) {
        conditions.push(eq(staff_audit_event.staffUserId, filter.staffUserId));
      }
      if (filter.permission) {
        conditions.push(eq(staff_audit_event.permission, filter.permission));
      }
      if (filter.targetType) {
        conditions.push(eq(staff_audit_event.targetType, filter.targetType));
      }
      if (filter.action) {
        const actionPattern = `%${escapeIlike(filter.action)}%`;
        conditions.push(sql`${staff_audit_event.action} ILIKE ${actionPattern} ESCAPE '!'`);
      }
      if (filter.actor) {
        const actorPattern = `%${escapeIlike(filter.actor)}%`;
        const actorClause = or(
          sql`${staff_audit_event.staffUserId}::text ILIKE ${actorPattern} ESCAPE '!'`,
          sql`coalesce(${directus_users.email}, '') ILIKE ${actorPattern} ESCAPE '!'`,
          sql`coalesce(${directus_users.first_name}, '') ILIKE ${actorPattern} ESCAPE '!'`,
          sql`coalesce(${directus_users.last_name}, '') ILIKE ${actorPattern} ESCAPE '!'`,
          sql`trim(coalesce(${directus_users.first_name}, '') || ' ' || coalesce(${directus_users.last_name}, '')) ILIKE ${actorPattern} ESCAPE '!'`,
          sql`coalesce(${app_user.email}, '') ILIKE ${actorPattern} ESCAPE '!'`,
          sql`coalesce(${app_user.display_name}, '') ILIKE ${actorPattern} ESCAPE '!'`,
          sql`coalesce(${auth_user.email}, '') ILIKE ${actorPattern} ESCAPE '!'`,
          sql`coalesce(${auth_user.name}, '') ILIKE ${actorPattern} ESCAPE '!'`,
        );
        if (actorClause) conditions.push(actorClause);
      }
      if (filter.from) {
        conditions.push(gte(staff_audit_event.createdAt, filter.from));
      }
      if (filter.to) {
        conditions.push(lte(staff_audit_event.createdAt, filter.to));
      }
      if (filter.q) {
        const pattern = `%${escapeIlike(filter.q)}%`;
        const searchClause = or(
          sql`${staff_audit_event.action} ILIKE ${pattern} ESCAPE '!'`,
          sql`${staff_audit_event.permission} ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${staff_audit_event.targetType}, '') ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${staff_audit_event.targetId}, '') ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${staff_audit_event.requestId}, '') ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${directus_users.email}, '') ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${directus_users.first_name}, '') ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${directus_users.last_name}, '') ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${app_user.display_name}, '') ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${app_user.email}, '') ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${auth_user.name}, '') ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${auth_user.email}, '') ILIKE ${pattern} ESCAPE '!'`,
          sql`coalesce(${staff_audit_event.detail}::text, '') ILIKE ${pattern} ESCAPE '!'`,
        );
        if (searchClause) conditions.push(searchClause);
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

      const rows = await db
        .select({
          id: staff_audit_event.id,
          createdAt: staff_audit_event.createdAt,
          staffUserId: staff_audit_event.staffUserId,
          permission: staff_audit_event.permission,
          action: staff_audit_event.action,
          targetType: staff_audit_event.targetType,
          targetId: staff_audit_event.targetId,
          detail: staff_audit_event.detail,
          requestId: staff_audit_event.requestId,
          directusEmail: directus_users.email,
          firstName: directus_users.first_name,
          lastName: directus_users.last_name,
          appDisplayName: app_user.display_name,
          appEmail: app_user.email,
          authName: auth_user.name,
          authEmail: auth_user.email,
        })
        .from(staff_audit_event)
        .leftJoin(directus_users, eq(directus_users.id, staff_audit_event.staffUserId))
        .leftJoin(app_user, eq(app_user.directus_user_id, staff_audit_event.staffUserId))
        .leftJoin(auth_user, eq(auth_user.id, staff_audit_event.staffUserId))
        .where(whereClause)
        .orderBy(desc(staff_audit_event.createdAt))
        .limit(limit);

      const facetRows = await db
        .select({
          permission: staff_audit_event.permission,
          count: sql<number>`count(*)::int`,
        })
        .from(staff_audit_event)
        .groupBy(staff_audit_event.permission)
        .orderBy(desc(sql`count(*)`), asc(staff_audit_event.permission));

      const thirtyDaysAgo = new Date(now.getTime() - THIRTY_DAYS_MS);
      const [windowRow] = await db
        .select({
          count30d: sql<number>`count(*)::int`,
        })
        .from(staff_audit_event)
        .where(gt(staff_audit_event.createdAt, thirtyDaysAgo));

      const items: StaffAuditEventItem[] = rows.map((r) => ({
        id: r.id,
        created_at: r.createdAt.toISOString(),
        staff_user_id: r.staffUserId,
        staff_email: r.directusEmail ?? r.authEmail ?? r.appEmail ?? null,
        staff_name: formatFullName(r.firstName, r.lastName, r.appDisplayName, r.authName),
        permission: r.permission,
        action: r.action,
        target_type: r.targetType ?? null,
        target_id: r.targetId ?? null,
        detail:
          r.detail && typeof r.detail === "object" && !Array.isArray(r.detail)
            ? (r.detail as Record<string, unknown>)
            : null,
        request_id: r.requestId ?? null,
      }));

      const permissionsFacet: PermissionFacetItem[] = facetRows.map((f) => ({
        permission: f.permission,
        count: Number(f.count ?? 0),
      }));

      return {
        items,
        permissions_facet: permissionsFacet,
        count_30d: Number(windowRow?.count30d ?? 0),
      };
    },
  };
}

// ── staff API keys ────────────────────────────────────────────────────────────

/** What every staff API key starts with: the session middleware checks such a token here. */
export const STAFF_KEY_PREFIX = "dmb_sk_";
const KEY_PREFIX_LENGTH = STAFF_KEY_PREFIX.length + 8;
const TOUCH_EVERY_MS = 5 * 60_000;
const MAX_KEYS_LISTED = 500;

/** The SHA-256 a key is stored and looked up under. */
export const hashStaffKey = (token: string) =>
  createHash("sha256").update(token, "utf8").digest("hex");

/** The scopes of a stored key that a key may use today: named policies, never the forbidden ones. */
const usableScopes = (scopes: readonly string[]): StaffPolicy[] =>
  STAFF_POLICIES.filter((p) => scopes.includes(p) && !NEVER_API_KEY_POLICIES.includes(p));

export type StaffApiKeyStatus = "active" | "revoked" | "expired";

/** A staff API key as the dashboard lists it. Never the key, never its hash. */
export interface StaffApiKeyRow {
  readonly id: string;
  readonly label: string;
  /** The staff member the key acts as: their app user id, or their Directus user id without one. */
  readonly principal_app_user_id: string;
  readonly principal_email: string | null;
  readonly principal_name: string | null;
  /** `dmb_sk_` and eight characters; null for a key minted by the CLI before keys were hashed. */
  readonly token_prefix: string | null;
  readonly scopes: readonly StaffPolicy[];
  readonly effective_scopes: readonly StaffPolicy[];
  readonly created_at: string;
  readonly last_used_at: string | null;
  readonly expires_at: string;
  readonly revoked_at: string | null;
  readonly status: StaffApiKeyStatus;
  /** True for a CLI key kept as a session: revoking it deletes it. */
  readonly legacy: boolean;
}

export interface MintStaffKeyInput {
  /** Made by the caller, so the audit record can name the key before it exists. */
  readonly id: string;
  readonly label: string;
  /** Directus user id of the staff member the key acts as. */
  readonly principalUserId: string;
  readonly scopes: readonly StaffPolicy[];
  readonly expiresAt: Date;
  /** Directus user id of the staff member minting it. */
  readonly createdBy: string;
  readonly now: Date;
}

export interface StaffKeyStorage {
  list(now: Date): Promise<StaffApiKeyRow[]>;
  /**
   * The Directus user id of an active staff member who has signed in, named by their app
   * user id or their Directus user id; null for anyone else.
   */
  staffPrincipal(id: string): Promise<string | null>;
  /** Stores the hash and answers the key once: it cannot be read back afterwards. */
  mint(input: MintStaffKeyInput): Promise<{ key: StaffApiKeyRow; rawToken: string }>;
  /** Ends a key. Null when there is none; an already revoked key answers when it was. */
  revoke(
    id: string,
    revokedBy: string,
    now: Date,
  ): Promise<{ revokedAt: string; changed: boolean } | null>;
}

type Conn = Pick<Db, "select">;

/** Show issued scopes and live access separately. An expired or replaced grant
 * can never be substituted by another row with the same policy name. */
function keyBindings(legacy: boolean, now: Date) {
  const match = legacy
    ? sql`b.session_id = ${auth_session.id} AND u.directus_user_id = ${auth_session.userId}`
    : sql`b.key_id = ${staff_api_key.id} AND u.directus_user_id = ${staff_api_key.principalUserId}`;
  return sql<string[]>`ARRAY(SELECT g.policy FROM staff_key_grant b
    JOIN staff_policy_grant g ON g.id=b.grant_id
    JOIN app_user u ON u.id=g.app_user_id
    JOIN directus_users du ON du.id=u.directus_user_id AND du.status='active'
    JOIN directus_roles r ON r.id=du.role AND r.name='Administrator'
    WHERE ${match} AND g.revoked_at IS NULL
      AND (g.expires_at IS NULL OR g.expires_at>${now.toISOString()}::timestamptz))`;
}

function effectiveScopes(
  scopes: readonly string[],
  bound: readonly string[],
  expires: Date,
  now: Date,
) {
  if (expires <= now || (scopes.includes("staff:gtm_ingest") && scopes.length !== 1)) return [];
  return usableScopes(scopes).filter((p) => bound.includes(p));
}

/**
 * The sessions the CLI minted as keys, without their token. Only those of active staff are
 * keys: for anyone else the API treats such a session as nobody, so one that merely carries
 * the mark in its user agent is never listed as a key.
 */
function legacyKeySessions(db: Conn, now: Date, id?: string) {
  return db
    .select({
      id: auth_session.id,
      boundScopes: keyBindings(true, now),
      userId: auth_session.userId,
      userAgent: auth_session.userAgent,
      createdAt: auth_session.createdAt,
      lastSeenAt: auth_session.lastSeenAt,
      expiresAt: auth_session.expiresAt,
      appUserId: app_user.id,
      email: auth_user.email,
      name: auth_user.name,
      displayName: app_user.display_name,
    })
    .from(auth_session)
    .innerJoin(directus_users, eq(directus_users.id, auth_session.userId))
    .innerJoin(directus_roles, eq(directus_roles.id, directus_users.role))
    .leftJoin(auth_user, eq(auth_user.id, auth_session.userId))
    .leftJoin(app_user, eq(app_user.directus_user_id, auth_session.userId))
    .where(
      and(
        like(auth_session.userAgent, `${KEY_AGENT_PREFIX}%`),
        eq(directus_roles.name, STAFF_ROLE_NAME),
        eq(directus_users.status, "active"),
        id ? eq(auth_session.id, id) : undefined,
      ),
    )
    .orderBy(desc(auth_session.createdAt));
}

function listKeyRows(db: Conn, now: Date, id?: string) {
  return db
    .select({
      id: staff_api_key.id,
      boundScopes: keyBindings(false, now),
      label: staff_api_key.label,
      tokenPrefix: staff_api_key.tokenPrefix,
      principalUserId: staff_api_key.principalUserId,
      principalAppUserId: app_user.id,
      principalEmail: sql<string | null>`coalesce(${directus_users.email}, ${auth_user.email})`,
      firstName: directus_users.first_name,
      lastName: directus_users.last_name,
      displayName: app_user.display_name,
      authName: auth_user.name,
      scopes: staff_api_key.scopes,
      createdAt: staff_api_key.createdAt,
      lastUsedAt: staff_api_key.lastUsedAt,
      expiresAt: staff_api_key.expiresAt,
      revokedAt: staff_api_key.revokedAt,
    })
    .from(staff_api_key)
    .leftJoin(directus_users, eq(directus_users.id, staff_api_key.principalUserId))
    .leftJoin(app_user, eq(app_user.directus_user_id, staff_api_key.principalUserId))
    .leftJoin(auth_user, eq(auth_user.id, staff_api_key.principalUserId))
    .where(id ? eq(staff_api_key.id, id) : undefined)
    .orderBy(desc(staff_api_key.createdAt), desc(staff_api_key.id))
    .limit(MAX_KEYS_LISTED);
}

type KeyRow = Awaited<ReturnType<typeof listKeyRows>>[number];

const keyDto = (k: KeyRow, now: Date): StaffApiKeyRow => ({
  id: k.id,
  label: k.label,
  principal_app_user_id: k.principalAppUserId ?? k.principalUserId,
  principal_email: k.principalEmail,
  principal_name: formatFullName(k.firstName, k.lastName, k.displayName, k.authName),
  token_prefix: k.tokenPrefix,
  scopes: usableScopes(k.scopes),
  effective_scopes: k.revokedAt ? [] : effectiveScopes(k.scopes, k.boundScopes, k.expiresAt, now),
  created_at: k.createdAt.toISOString(),
  last_used_at: k.lastUsedAt?.toISOString() ?? null,
  expires_at: k.expiresAt.toISOString(),
  revoked_at: k.revokedAt?.toISOString() ?? null,
  status: k.revokedAt ? "revoked" : k.expiresAt.getTime() <= now.getTime() ? "expired" : "active",
  legacy: false,
});

/** Staff API keys in Postgres: the hashed ones, and for listing and revoking the CLI's older ones. */
export function staffKeyStorage(db: Db): StaffKeyStorage {
  // Keys the CLI minted as sessions before keys were hashed. Their token is never selected.
  const legacyKeys = async (now: Date, id?: string): Promise<StaffApiKeyRow[]> => {
    const rows = await legacyKeySessions(db, now, id);
    return rows.flatMap((r) => {
      const claims = parseStaffKeyAgent(r.userAgent, r.createdAt);
      if (!claims) return [];
      const until = claims.until.getTime() < r.expiresAt.getTime() ? claims.until : r.expiresAt;
      return [
        {
          id: r.id,
          label: claims.label,
          principal_app_user_id: r.appUserId ?? r.userId,
          principal_email: r.email ?? null,
          principal_name: formatFullName(null, null, r.displayName, r.name),
          token_prefix: null,
          scopes: [...claims.scopes],
          effective_scopes: effectiveScopes(claims.scopes, r.boundScopes, until, now),
          created_at: r.createdAt.toISOString(),
          last_used_at: r.lastSeenAt?.toISOString() ?? null,
          expires_at: until.toISOString(),
          revoked_at: null,
          status: until.getTime() <= now.getTime() ? "expired" : "active",
          legacy: true,
        },
      ];
    });
  };

  return {
    async list(now) {
      const hashed = (await listKeyRows(db, now)).map((k) => keyDto(k, now));
      return [...hashed, ...(await legacyKeys(now))].sort((a, b) =>
        b.created_at.localeCompare(a.created_at),
      );
    },

    async staffPrincipal(id) {
      const [row] = await db
        .select({ id: directus_users.id })
        .from(directus_users)
        .innerJoin(directus_roles, eq(directus_roles.id, directus_users.role))
        .innerJoin(auth_user, eq(auth_user.id, directus_users.id))
        .leftJoin(app_user, eq(app_user.directus_user_id, directus_users.id))
        .where(
          and(
            or(eq(directus_users.id, id), eq(app_user.id, id)),
            eq(directus_roles.name, STAFF_ROLE_NAME),
            eq(directus_users.status, "active"),
          ),
        )
        .limit(1);
      return row?.id ?? null;
    },

    async mint(input) {
      // 256 random bits. Only its SHA-256 and its first characters are kept.
      const rawToken = `${STAFF_KEY_PREFIX}${randomBytes(32).toString("hex")}`;
      await db.transaction(async (tx) => {
        await tx.insert(staff_api_key).values({
          id: input.id,
          label: input.label,
          tokenPrefix: rawToken.slice(0, KEY_PREFIX_LENGTH),
          tokenHash: hashStaffKey(rawToken),
          principalUserId: input.principalUserId,
          scopes: [...input.scopes],
          createdBy: input.createdBy,
          expiresAt: input.expiresAt,
          createdAt: input.now,
        });
        await bindStaffKeyGrants(
          tx,
          { id: input.id, kind: "staff_api_key" },
          input.principalUserId,
          input.scopes,
          input.now,
        );
      });
      const [row] = await listKeyRows(db, input.now, input.id);
      if (!row) throw new Error("The staff API key was not saved");
      return { key: keyDto(row, input.now), rawToken };
    },

    async revoke(id, revokedBy, now) {
      const [done] = await db
        .update(staff_api_key)
        .set({ revokedAt: now, revokedBy })
        .where(and(eq(staff_api_key.id, id), isNull(staff_api_key.revokedAt)))
        .returning({ revokedAt: staff_api_key.revokedAt });
      if (done) return { revokedAt: (done.revokedAt ?? now).toISOString(), changed: true };
      const [was] = await db
        .select({ revokedAt: staff_api_key.revokedAt })
        .from(staff_api_key)
        .where(eq(staff_api_key.id, id));
      if (was?.revokedAt) return { revokedAt: was.revokedAt.toISOString(), changed: false };
      // A CLI key is its session: revoking it deletes the session, as the CLI does.
      const [gone] = await db
        .delete(auth_session)
        .where(and(eq(auth_session.id, id), like(auth_session.userAgent, `${KEY_AGENT_PREFIX}%`)))
        .returning({ id: auth_session.id });
      return gone ? { revokedAt: now.toISOString(), changed: true } : null;
    },
  };
}

/**
 * The key a bearer token is, when it may still be used: stored under the token's SHA-256,
 * not revoked and not expired. Its last use is written at most every five minutes. Whether
 * its principal is still staff is the caller's to check, on every request.
 */
export async function findUsableStaffKey(
  db: Db,
  token: string,
  now: Date,
): Promise<{ id: string; principalUserId: string; scopes: StaffPolicy[] } | null> {
  if (!token.startsWith(STAFF_KEY_PREFIX) || token.length > 200) return null;
  const [key] = await db
    .select({
      id: staff_api_key.id,
      principalUserId: staff_api_key.principalUserId,
      scopes: staff_api_key.scopes,
      lastUsedAt: staff_api_key.lastUsedAt,
    })
    .from(staff_api_key)
    .where(
      and(
        eq(staff_api_key.tokenHash, hashStaffKey(token)),
        isNull(staff_api_key.revokedAt),
        gt(staff_api_key.expiresAt, now),
      ),
    )
    .limit(1);
  if (!key) return null;
  if (now.getTime() - (key.lastUsedAt?.getTime() ?? 0) >= TOUCH_EVERY_MS)
    await db
      .update(staff_api_key)
      .set({ lastUsedAt: now })
      .where(eq(staff_api_key.id, key.id))
      .catch(() => {});
  return { id: key.id, principalUserId: key.principalUserId, scopes: usableScopes(key.scopes) };
}
