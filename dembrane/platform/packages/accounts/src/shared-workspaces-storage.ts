import { BadRequestError, NotFoundError, newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { and, asc, desc, eq, gt, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";

const {
  app_user,
  auth_user,
  billing_account,
  conversation,
  directus_users,
  org,
  org_membership,
  project,
  workspace,
  workspace_membership,
  account_deal,
  account_document,
  account_room_item,
  account_room_person,
  account_room_view_event,
  account_shared_workspace,
  project_conversation_link,
} = schema;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Conn = Db | Tx;

export const INTERNAL_STAFF_SHARED_ORG_NAME = "dembrane (staff shared)";
export const SHARED_WORKSPACE_NAME_PREFIX = "dembrane x ";

export const ROOM_ITEM_KINDS = [
  "project",
  "conversation",
  "document",
  "link",
  "checklist",
] as const;

export type RoomItemKind = (typeof ROOM_ITEM_KINDS)[number];

export const SHARED_MEMBER_ROLES = ["observer", "member"] as const;
export type SharedMemberRole = (typeof SHARED_MEMBER_ROLES)[number];

export interface LiveOrgSummary {
  readonly id: string;
  readonly name: string;
  readonly created_at: string | null;
}

export interface SharedWorkspaceListItem {
  readonly org_id: string;
  readonly org_name: string;
  readonly workspace_id: string | null;
  readonly workspace_name: string | null;
  readonly staff_org_id: string | null;
  readonly provisioned: boolean;
  readonly projects_count: number;
  readonly conversations_count: number;
  readonly room_items_count: number;
  readonly client_members_count: number;
  readonly observer_count: number;
  readonly total_views: number;
  readonly last_viewed_at: string | null;
  readonly last_viewed_by_email: string | null;
  readonly created_at: string | null;
}

export interface ProvisionSharedWorkspaceResult {
  readonly org_id: string;
  readonly org_name: string;
  readonly workspace_id: string;
  readonly workspace_name: string;
  readonly staff_org_id: string;
  readonly visibility: string;
  readonly usage_context: string;
  readonly effective_client_team_id: string;
  readonly billing_tier: string;
  readonly provisioned: true;
  readonly created: boolean;
  readonly invited_client_admins_count: number;
  readonly projects_count: number;
  readonly conversations_count: number;
  readonly room_items_count: number;
  readonly client_members_count: number;
  readonly total_views: number;
  readonly last_viewed_at: string | null;
  readonly last_viewed_by_email: string | null;
  readonly created_at: string;
}

export interface SharedWorkspaceMemberResult {
  readonly membership_id: string;
  readonly org_id: string;
  readonly workspace_id: string;
  readonly app_user_id: string;
  readonly email: string | null;
  readonly display_name: string | null;
  readonly role: SharedMemberRole;
  readonly created: boolean;
}

export type AddSharedWorkspaceMemberOutcome =
  | { readonly ok: true; readonly member: SharedWorkspaceMemberResult }
  | {
      readonly ok: false;
      readonly reason:
        | "org_not_found"
        | "workspace_not_provisioned"
        | "user_not_found"
        | "user_not_in_org";
    };

export type JoinStaffSharedWorkspaceOutcome =
  | {
      readonly ok: true;
      readonly org_id: string;
      readonly workspace_id: string;
      readonly staff_org_id: string;
      readonly app_user_id: string;
    }
  | {
      readonly ok: false;
      readonly reason: "org_not_found" | "workspace_not_provisioned" | "user_not_found";
    };

export interface RoomItemRecord {
  readonly id: string;
  readonly org_id: string;
  readonly deal_id: string | null;
  readonly kind: RoomItemKind;
  readonly title: string;
  readonly description: string | null;
  readonly target_id: string | null;
  readonly external_url: string | null;
  readonly visible_to_client: boolean;
  readonly pinned: boolean;
  readonly position: number;
  readonly view_count: number;
  readonly last_viewed_at: string | null;
  readonly last_viewed_by_email: string | null;
  readonly created_by: string | null;
  readonly created_at: string;
}

export interface CreateRoomItemInput {
  readonly id?: string;
  readonly org_id: string;
  readonly deal_id?: string | null;
  readonly kind: RoomItemKind;
  readonly title: string;
  readonly description?: string | null;
  readonly target_id?: string | null;
  readonly external_url?: string | null;
  readonly visible_to_client?: boolean;
  readonly pinned?: boolean;
  readonly position?: number;
  readonly created_by?: string | null;
  readonly now: Date;
}

export interface UpdateRoomItemPatch {
  readonly deal_id?: string | null;
  readonly kind?: RoomItemKind;
  readonly title?: string;
  readonly description?: string | null;
  readonly target_id?: string | null;
  readonly external_url?: string | null;
  readonly visible_to_client?: boolean;
  readonly pinned?: boolean;
  readonly position?: number;
}

export interface RoomViewEventRecord {
  readonly id: string;
  readonly room_item_id: string;
  readonly item_title: string | null;
  readonly item_kind: string | null;
  readonly org_id: string | null;
  readonly viewer_email: string | null;
  readonly viewer_user_id: string | null;
  readonly duration_seconds: number | null;
  readonly viewed_at: string;
}

export interface DataRoomProjectItem {
  readonly id: string;
  readonly workspace_id: string;
  readonly name: string | null;
  readonly description: string | null;
  readonly language: string | null;
  readonly visibility: string;
  readonly is_sample: boolean;
  readonly conversations_count: number;
  readonly created_at: string | null;
  readonly updated_at: string | null;
}

export interface DataRoomConversationItem {
  readonly id: string;
  readonly project_id: string;
  readonly project_name: string | null;
  readonly title: string | null;
  readonly summary: string | null;
  readonly duration: number | null;
  readonly duration_seconds: number | null;
  readonly source: string | null;
  readonly participant_name: string | null;
  readonly participant_email: string | null;
  readonly has_transcript: boolean;
  readonly has_audio: boolean;
  readonly is_finished: boolean;
  readonly created_at: string | null;
  readonly recording_started_at: string | null;
  readonly recorded_at: string | null;
  readonly is_linked?: boolean;
}

export interface LinkedConversationRecord {
  readonly id: string;
  readonly project_id: string;
  readonly project_name: string | null;
  readonly conversation_id: string;
  readonly conversation_title: string | null;
  readonly participant_name: string | null;
  readonly summary: string | null;
  readonly source_project_id: string;
  readonly source_project_name: string | null;
  readonly linked_by: string | null;
  readonly created_at: string;
}

export interface LinkConversationInput {
  readonly orgId: string;
  readonly conversationId: string;
  readonly targetProjectId?: string | null;
  readonly dealId?: string | null;
  readonly addRoomItem?: boolean;
  readonly roomItemTitle?: string | null;
  readonly linkedBy: string | null;
  readonly configuredStaffOrgId?: string | null;
  readonly now: Date;
}

export interface LinkConversationResult {
  readonly link: LinkedConversationRecord;
  readonly created: boolean;
  readonly room_item: RoomItemRecord | null;
}

export interface UnlinkConversationResult {
  readonly unlinked: boolean;
  readonly removed_links: number;
  readonly removed_room_items: number;
}

export interface DataRoomMemberItem {
  readonly id: string;
  readonly user_id: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly role: string;
  readonly joined_at: string | null;
}

export interface DataRoomDocumentItem {
  readonly id: string;
  readonly org_id: string;
  readonly kind: string;
  readonly version: number;
  readonly reference: string | null;
  readonly title: string;
  readonly status: string;
  readonly requires_signature: boolean;
  readonly total_cents: number | null;
  readonly currency: string | null;
  readonly valid_until: string | null;
  readonly sent_at: string | null;
  readonly viewed_at: string | null;
  readonly signed_at: string | null;
  readonly created_at: string;
}

export interface DataRoomStats {
  readonly projects_count: number;
  readonly conversations_count: number;
  readonly documents_count: number;
  readonly room_items_count: number;
  readonly visible_room_items_count: number;
  readonly pinned_items_count: number;
  readonly total_views: number;
  readonly unique_viewers_count: number;
  readonly total_duration_seconds: number;
  readonly last_viewed_at: string | null;
  readonly last_viewed_by_email: string | null;
}

export interface DataRoomSharedWorkspaceInfo {
  readonly org_id: string;
  readonly org_name: string;
  readonly workspace_id: string;
  readonly workspace_name: string;
  readonly workspace_url: string;
  readonly staff_org_id: string;
  readonly visibility: string;
  readonly usage_context: string;
  readonly effective_client_team_id: string | null;
  readonly client_members_count: number;
  readonly created_at: string;
}

export interface AdminDataRoomPayload {
  readonly org_id: string;
  readonly org_name: string;
  readonly shared_workspace: DataRoomSharedWorkspaceInfo | null;
  readonly projects: readonly DataRoomProjectItem[];
  readonly conversations: readonly DataRoomConversationItem[];
  readonly members: readonly DataRoomMemberItem[];
  readonly documents: readonly DataRoomDocumentItem[];
  readonly room_items: readonly RoomItemRecord[];
  readonly view_events: readonly RoomViewEventRecord[];
  readonly stats: DataRoomStats;
}

export interface ClientSharedWorkspaceLink {
  readonly workspace_id: string;
  readonly workspace_name: string;
  readonly workspace_url: string | null;
  readonly openable: boolean;
  readonly projects_count: number;
  readonly conversations_count: number;
  readonly created_at: string;
}

export interface ClientSharedRoomViewer {
  readonly appUserId: string | null;
  readonly isStaff: boolean;
}

export interface ClientRoomItemView {
  readonly id: string;
  readonly org_id: string;
  readonly deal_id: string | null;
  readonly kind: RoomItemKind;
  readonly title: string;
  readonly description: string | null;
  readonly target_id: string | null;
  readonly external_url: string | null;
  readonly visible_to_client: true;
  readonly pinned: boolean;
  readonly position: number;
  readonly view_count: number;
  readonly created_at: string;
}

export interface ClientSharedRoomPayload {
  readonly org_id: string;
  readonly org_name: string;
  readonly shared_workspace: ClientSharedWorkspaceLink | null;
  readonly items: readonly ClientRoomItemView[];
  readonly documents: readonly DataRoomDocumentItem[];
}

export interface RecordRoomItemViewInput {
  readonly org_id: string;
  readonly item_id: string;
  readonly viewer_user_id: string | null;
  readonly viewer_email: string | null;
  readonly duration_seconds: number | null;
  readonly allow_hidden?: boolean;
  readonly skip_tracking?: boolean;
  readonly now: Date;
}

export interface SharedWorkspacesStorage {
  getLiveOrg(orgId: string): Promise<LiveOrgSummary | null>;
  ensureStaffOrgAdmin(
    staffAppUserId: string,
    now: Date,
    configuredStaffOrgId?: string | null,
  ): Promise<{ readonly staff_org_id: string } | null>;
  joinStaffToSharedWorkspace(input: {
    readonly orgId: string;
    readonly staffAppUserId: string;
    readonly configuredStaffOrgId?: string | null;
    readonly now: Date;
  }): Promise<JoinStaffSharedWorkspaceOutcome>;
  listSharedWorkspaces(opts: {
    readonly includeUnprovisioned?: boolean;
    readonly configuredStaffOrgId?: string | null;
    readonly now: Date;
  }): Promise<readonly SharedWorkspaceListItem[]>;
  provisionSharedWorkspace(input: {
    readonly orgId: string;
    readonly staffAppUserId: string | null;
    readonly autoInviteOrgAdmins: boolean;
    readonly configuredStaffOrgId?: string | null;
    readonly now: Date;
  }): Promise<ProvisionSharedWorkspaceResult | null>;
  addSharedWorkspaceMember(input: {
    readonly orgId: string;
    readonly appUserId?: string;
    readonly email?: string;
    readonly role: SharedMemberRole;
    readonly now: Date;
  }): Promise<AddSharedWorkspaceMemberOutcome>;
  getAdminDataRoom(input: {
    readonly orgId: string;
    readonly staffAppUserId?: string | null;
    readonly configuredStaffOrgId?: string | null;
    readonly dealId?: string | null;
    readonly now: Date;
  }): Promise<AdminDataRoomPayload | null>;
  createRoomItem(input: CreateRoomItemInput): Promise<RoomItemRecord>;
  updateRoomItem(
    orgId: string,
    itemId: string,
    patch: UpdateRoomItemPatch,
  ): Promise<RoomItemRecord | null>;
  deleteRoomItem(orgId: string, itemId: string): Promise<boolean>;
  getClientSharedRoom(
    orgId: string,
    now: Date,
    viewer?: ClientSharedRoomViewer,
  ): Promise<ClientSharedRoomPayload | null>;
  resolveViewerEmail(who: {
    readonly appUserId: string | null;
    readonly directusUserId: string;
  }): Promise<string | null>;
  recordRoomItemView(
    input: RecordRoomItemViewInput,
  ): Promise<{ readonly item: RoomItemRecord; readonly event: RoomViewEventRecord | null } | null>;
  listLinkedConversations(orgId: string): Promise<readonly LinkedConversationRecord[]>;
  linkConversationToSharedWorkspace(input: LinkConversationInput): Promise<LinkConversationResult>;
  unlinkConversationFromSharedWorkspace(
    orgId: string,
    conversationId: string,
  ): Promise<UnlinkConversationResult>;
}

const iso = (d: Date | string | null | undefined): string | null =>
  d ? (d instanceof Date ? d.toISOString() : new Date(d).toISOString()) : null;

const isoReq = (d: Date | string): string =>
  d instanceof Date ? d.toISOString() : new Date(d).toISOString();

/** Canonical shared workspace name: always lowercase `dembrane x <Client Name>`. */
export function sharedWorkspaceNameFor(clientOrgName: string): string {
  return `${SHARED_WORKSPACE_NAME_PREFIX}${clientOrgName.trim()}`;
}

/** Deterministic sort for curated room items: pinned first, then position, then created_at. */
export function sortRoomItems<
  T extends { readonly pinned: boolean; readonly position: number; readonly created_at: string },
>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.position !== b.position) return a.position - b.position;
    return a.created_at.localeCompare(b.created_at);
  });
}

/** Aggregates data room telemetry and content stats from items and view events. */
export function computeDataRoomStats(input: {
  readonly projects: readonly DataRoomProjectItem[];
  readonly conversations: readonly DataRoomConversationItem[];
  readonly documents: readonly DataRoomDocumentItem[];
  readonly roomItems: readonly RoomItemRecord[];
  readonly viewEvents: readonly RoomViewEventRecord[];
}): DataRoomStats {
  let totalViews = 0;
  let visibleCount = 0;
  let pinnedCount = 0;
  let lastViewedAt: string | null = null;
  let lastViewedByEmail: string | null = null;

  for (const item of input.roomItems) {
    totalViews += item.view_count;
    if (item.visible_to_client) visibleCount += 1;
    if (item.pinned) pinnedCount += 1;
    if (item.last_viewed_at && (!lastViewedAt || item.last_viewed_at > lastViewedAt)) {
      lastViewedAt = item.last_viewed_at;
      lastViewedByEmail = item.last_viewed_by_email;
    }
  }

  const viewerKeys = new Set<string>();
  let totalDurationSeconds = 0;
  for (const ev of input.viewEvents) {
    const key = ev.viewer_email?.toLowerCase() ?? ev.viewer_user_id;
    if (key) viewerKeys.add(key);
    if (ev.duration_seconds && ev.duration_seconds > 0) {
      totalDurationSeconds += ev.duration_seconds;
    }
    if (!lastViewedAt || ev.viewed_at > lastViewedAt) {
      lastViewedAt = ev.viewed_at;
      if (ev.viewer_email) lastViewedByEmail = ev.viewer_email;
    }
  }

  return {
    projects_count: input.projects.length,
    conversations_count: input.conversations.length,
    documents_count: input.documents.length,
    room_items_count: input.roomItems.length,
    visible_room_items_count: visibleCount,
    pinned_items_count: pinnedCount,
    total_views: totalViews,
    unique_viewers_count: viewerKeys.size,
    total_duration_seconds: totalDurationSeconds,
    last_viewed_at: lastViewedAt,
    last_viewed_by_email: lastViewedByEmail,
  };
}

function mapRoomItemRow(row: typeof account_room_item.$inferSelect): RoomItemRecord {
  return {
    id: row.id,
    org_id: row.orgId,
    deal_id: row.dealId ?? null,
    kind: row.kind as RoomItemKind,
    title: row.title,
    description: row.description ?? null,
    target_id: row.targetId ?? null,
    external_url: row.externalUrl ?? null,
    visible_to_client: row.visibleToClient,
    pinned: row.pinned,
    position: row.position,
    view_count: row.viewCount,
    last_viewed_at: iso(row.lastViewedAt),
    last_viewed_by_email: row.lastViewedByEmail ?? null,
    created_by: row.createdBy ?? null,
    created_at: isoReq(row.createdAt),
  };
}

const INACTIVE_DIRECTUS_STATUSES = ["suspended", "archived"] as const;

function activeDirectusUserClause() {
  return or(
    isNull(directus_users.status),
    notInArray(directus_users.status, [...INACTIVE_DIRECTUS_STATUSES]),
  );
}

async function findExistingAppUser(
  c: Conn,
  appUserId: string | null | undefined,
): Promise<{ id: string; email: string | null; display_name: string | null } | null> {
  if (!appUserId) return null;
  const [row] = await c
    .select({
      id: app_user.id,
      email: app_user.email,
      display_name: app_user.display_name,
    })
    .from(app_user)
    .leftJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
    .where(and(eq(app_user.id, appUserId), activeDirectusUserClause()))
    .limit(1);
  return row ?? null;
}

async function findAppUserByEmail(
  c: Conn,
  rawEmail: string,
): Promise<{ id: string; email: string | null; display_name: string | null } | null> {
  const normalizedEmail = rawEmail.trim().toLowerCase();
  if (!normalizedEmail) return null;

  const [direct] = await c
    .select({
      id: app_user.id,
      email: app_user.email,
      display_name: app_user.display_name,
    })
    .from(app_user)
    .leftJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
    .where(and(sql`lower(${app_user.email}) = ${normalizedEmail}`, activeDirectusUserClause()))
    .limit(1);
  if (direct) return direct;

  const [viaAuth] = await c
    .select({
      id: app_user.id,
      email: sql<
        string | null
      >`coalesce(${app_user.email}, ${auth_user.email}, ${directus_users.email})`,
      display_name: app_user.display_name,
    })
    .from(app_user)
    .leftJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
    .leftJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
    .where(
      and(
        or(
          sql`lower(${auth_user.email}) = ${normalizedEmail}`,
          sql`lower(${directus_users.email}) = ${normalizedEmail}`,
        ),
        activeDirectusUserClause(),
      ),
    )
    .limit(1);
  return viaAuth ?? null;
}

/**
 * Ensures `hostOrgId` always has a live org-level `billing_account` row inside the transaction,
 * creating a `guardian` billing account when missing so workspace provisioning never fails with
 * a NOT NULL / FK constraint error on `workspace.billing_account_id`.
 */
async function ensureBillingAccountTx(
  tx: Conn,
  hostOrgId: string,
  creatorAppUserId: string | null,
  nowIso: string,
  options: { readonly forceGuardian: boolean },
): Promise<string> {
  await tx
    .select({ id: org.id })
    .from(org)
    .where(and(eq(org.id, hostOrgId), isNull(org.deleted_at)))
    .limit(1)
    .for("update");

  const [existingBilling] = await tx
    .select({ id: billing_account.id, tier: billing_account.tier })
    .from(billing_account)
    .where(
      and(
        eq(billing_account.org_id, hostOrgId),
        isNull(billing_account.workspace_id),
        isNull(billing_account.deleted_at),
      ),
    )
    .orderBy(asc(billing_account.created_at))
    .limit(1);

  if (existingBilling) {
    if (options.forceGuardian && existingBilling.tier !== "guardian") {
      await tx
        .update(billing_account)
        .set({ tier: "guardian", updated_at: nowIso })
        .where(eq(billing_account.id, existingBilling.id));
    }
    return existingBilling.id;
  }

  const billingAccountId = newId();
  await tx.insert(billing_account).values({
    id: billingAccountId,
    org_id: hostOrgId,
    tier: "guardian",
    payment_mode: "none",
    status: "active",
    created_by: creatorAppUserId,
    created_at: nowIso,
    updated_at: nowIso,
  });
  return billingAccountId;
}

/**
 * Resolves (or lazily creates) dembrane's internal staff organisation (`STAFF_ORG_ID` if
 * configured, otherwise `"dembrane (staff shared)"`) and ALWAYS ensures it has a
 * `billing_account` row so shared workspaces never crash with 500 if that org lacked one.
 */
async function ensureStaffSharedOrgAndBilling(
  tx: Conn,
  configuredStaffOrgId: string | null | undefined,
  creatorAppUserId: string | null,
  nowIso: string,
): Promise<{ staffOrgId: string; billingAccountId: string }> {
  if (configuredStaffOrgId) {
    const [existing] = await tx
      .select({ id: org.id })
      .from(org)
      .where(and(eq(org.id, configuredStaffOrgId), isNull(org.deleted_at)))
      .limit(1)
      .for("update");
    if (!existing) {
      throw new NotFoundError("organisation.not_found", {
        message: "Configured STAFF_ORG_ID organisation not found",
      });
    }
    const billingAccountId = await ensureBillingAccountTx(
      tx,
      existing.id,
      creatorAppUserId,
      nowIso,
      { forceGuardian: false },
    );
    return { staffOrgId: existing.id, billingAccountId };
  }

  const existingHostOrgId = await provisionedStaffOrgId(tx);
  if (existingHostOrgId) {
    const billingAccountId = await ensureBillingAccountTx(
      tx,
      existingHostOrgId,
      creatorAppUserId,
      nowIso,
      { forceGuardian: true },
    );
    return { staffOrgId: existingHostOrgId, billingAccountId };
  }

  const staffOrgId = newId();
  await tx.insert(org).values({
    id: staffOrgId,
    name: INTERNAL_STAFF_SHARED_ORG_NAME,
    name_confirmed_at: nowIso,
    created_by: creatorAppUserId,
    created_at: nowIso,
    updated_at: nowIso,
  });

  const billingAccountId = await ensureBillingAccountTx(tx, staffOrgId, creatorAppUserId, nowIso, {
    forceGuardian: true,
  });
  return { staffOrgId, billingAccountId };
}

async function findExistingStaffOrgId(
  c: Conn,
  configuredStaffOrgId: string | null | undefined,
): Promise<string | null> {
  if (configuredStaffOrgId) {
    const [row] = await c
      .select({ id: org.id })
      .from(org)
      .where(and(eq(org.id, configuredStaffOrgId), isNull(org.deleted_at)))
      .limit(1);
    return row?.id ?? null;
  }
  return provisionedStaffOrgId(c);
}

/**
 * The internal staff organisation is the one earlier shared workspaces live in. Never look it
 * up by name: a customer can give their own organisation any name, and the staff
 * organisation's admins are admins of every `dembrane x <Client>` workspace.
 */
async function provisionedStaffOrgId(c: Conn): Promise<string | null> {
  const [row] = await c
    .select({ id: org.id })
    .from(account_shared_workspace)
    .innerJoin(workspace, eq(workspace.id, account_shared_workspace.workspaceId))
    .innerJoin(org, and(eq(org.id, workspace.org_id), isNull(org.deleted_at)))
    .orderBy(asc(account_shared_workspace.createdAt))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Ensures the staff user's `app_user` holds at least `admin` in `staffOrgId`, so
 * `resolveWorkspace` derives full `admin` access across every `dembrane x <Client>`
 * workspace (`visibility = 'open_to_organisation'`) with zero access to client-owned orgs.
 */
async function upsertStaffAdminInOrg(
  tx: Conn,
  staffOrgId: string,
  staffAppUserId: string,
  nowIso: string,
): Promise<void> {
  const [existing] = await tx
    .select({
      id: org_membership.id,
      role: org_membership.role,
      deleted_at: org_membership.deleted_at,
    })
    .from(org_membership)
    .where(and(eq(org_membership.org_id, staffOrgId), eq(org_membership.user_id, staffAppUserId)))
    .orderBy(asc(org_membership.created_at))
    .limit(1);

  if (!existing) {
    await tx.insert(org_membership).values({
      id: newId(),
      org_id: staffOrgId,
      user_id: staffAppUserId,
      role: "admin",
      created_at: nowIso,
      updated_at: nowIso,
    });
    return;
  }

  const nextRole = existing.role === "owner" ? "owner" : "admin";
  if (existing.deleted_at !== null || existing.role !== nextRole) {
    await tx
      .update(org_membership)
      .set({
        role: nextRole,
        deleted_at: null,
        updated_at: nowIso,
      })
      .where(eq(org_membership.id, existing.id));
  }
}

/**
 * Verifies `orgId` is a valid shared-workspaces host org and never a client org.
 */
async function isClientOrg(c: Conn, orgId: string): Promise<boolean> {
  const [row] = await c
    .select({ orgId: account_shared_workspace.orgId })
    .from(account_shared_workspace)
    .where(eq(account_shared_workspace.orgId, orgId))
    .limit(1);
  return Boolean(row);
}

/**
 * Ensures the staff user's `app_user` holds direct `admin` workspace membership on a shared
 * workspace (`visibility = 'private'`), avoiding org-wide access leaks to non-staff org members.
 */
async function upsertStaffWorkspaceAdmin(
  tx: Conn,
  workspaceId: string,
  staffAppUserId: string,
  now: Date,
): Promise<void> {
  const nowIso = now.toISOString();
  await tx
    .select({ id: workspace.id })
    .from(workspace)
    .where(eq(workspace.id, workspaceId))
    .limit(1)
    .for("update");

  const [existing] = await tx
    .select({
      id: workspace_membership.id,
      role: workspace_membership.role,
      deleted_at: workspace_membership.deleted_at,
      expires_at: workspace_membership.expires_at,
    })
    .from(workspace_membership)
    .where(
      and(
        eq(workspace_membership.workspace_id, workspaceId),
        eq(workspace_membership.user_id, staffAppUserId),
      ),
    )
    .orderBy(asc(workspace_membership.created_at))
    .limit(1);

  if (!existing) {
    await tx.insert(workspace_membership).values({
      id: newId(),
      workspace_id: workspaceId,
      user_id: staffAppUserId,
      role: "admin",
      source: "direct",
      created_at: nowIso,
      updated_at: nowIso,
    });
    return;
  }

  if (existing.role !== "admin" || existing.deleted_at !== null || existing.expires_at !== null) {
    await tx
      .update(workspace_membership)
      .set({
        role: "admin",
        source: "direct",
        deleted_at: null,
        expires_at: null,
        updated_at: nowIso,
      })
      .where(eq(workspace_membership.id, existing.id));
  }
}

/**
 * Upserts a direct workspace membership (`observer` or `member`) on a shared workspace.
 * When `preserveHigherRole` is true (auto-seeding client admins), existing higher roles stay.
 */
async function upsertWorkspaceMember(
  tx: Conn,
  workspaceId: string,
  appUserId: string,
  role: SharedMemberRole,
  now: Date,
  preserveHigherRole: boolean,
): Promise<{ membershipId: string; role: SharedMemberRole; created: boolean }> {
  const nowIso = now.toISOString();
  await tx
    .select({ id: workspace.id })
    .from(workspace)
    .where(eq(workspace.id, workspaceId))
    .limit(1)
    .for("update");

  const [existing] = await tx
    .select({
      id: workspace_membership.id,
      role: workspace_membership.role,
      deleted_at: workspace_membership.deleted_at,
      expires_at: workspace_membership.expires_at,
    })
    .from(workspace_membership)
    .where(
      and(
        eq(workspace_membership.workspace_id, workspaceId),
        eq(workspace_membership.user_id, appUserId),
      ),
    )
    .orderBy(asc(workspace_membership.created_at))
    .limit(1);

  if (!existing) {
    const id = newId();
    await tx.insert(workspace_membership).values({
      id,
      workspace_id: workspaceId,
      user_id: appUserId,
      role,
      source: "direct",
      created_at: nowIso,
      updated_at: nowIso,
    });
    return { membershipId: id, role, created: true };
  }

  const isExpired = existing.expires_at !== null && new Date(existing.expires_at) <= now;
  const wasInactive = existing.deleted_at !== null || isExpired;
  if (preserveHigherRole && !wasInactive) {
    const keptRole: SharedMemberRole = existing.role === "member" ? "member" : "observer";
    return { membershipId: existing.id, role: keptRole, created: false };
  }

  await tx
    .update(workspace_membership)
    .set({
      role,
      source: "direct",
      deleted_at: null,
      expires_at: null,
      updated_at: nowIso,
    })
    .where(eq(workspace_membership.id, existing.id));

  return { membershipId: existing.id, role, created: wasInactive };
}

/**
 * Verifies that a non-null `deal_id` on an `account_room_item` belongs to `orgId`.
 */
async function assertRoomItemDealInOrg(
  c: Conn,
  orgId: string,
  dealId: string | null,
): Promise<void> {
  if (!dealId) return;
  const [deal] = await c
    .select({ id: account_deal.id })
    .from(account_deal)
    .where(and(eq(account_deal.id, dealId), eq(account_deal.orgId, orgId)))
    .limit(1);
  if (!deal) {
    throw new BadRequestError("request.invalid", {
      message: "Deal does not belong to this organisation",
    });
  }
}

/**
 * Verifies that a project, conversation, or document `target_id` on an `account_room_item`
 * belongs to the organisation (or its provisioned shared workspace), rejecting cross-org/workspace references.
 */
async function assertRoomItemTargetInSharedWorkspace(
  c: Conn,
  orgId: string,
  kind: RoomItemKind,
  targetId: string | null,
): Promise<void> {
  if (!targetId) return;

  if (kind === "document") {
    const [doc] = await c
      .select({ id: account_document.id })
      .from(account_document)
      .where(and(eq(account_document.id, targetId), eq(account_document.orgId, orgId)))
      .limit(1);
    if (!doc) {
      throw new BadRequestError("request.invalid", {
        message: "Target document does not belong to this organisation",
      });
    }
    return;
  }

  if (kind !== "project" && kind !== "conversation") return;

  const [shared] = await c
    .select({ workspaceId: workspace.id })
    .from(account_shared_workspace)
    .innerJoin(
      workspace,
      and(eq(workspace.id, account_shared_workspace.workspaceId), isNull(workspace.deleted_at)),
    )
    .where(eq(account_shared_workspace.orgId, orgId))
    .limit(1);

  if (!shared) {
    throw new BadRequestError("request.invalid", {
      message: "Shared workspace must be provisioned before linking a project or conversation",
    });
  }

  if (kind === "project") {
    const [row] = await c
      .select({ id: project.id })
      .from(project)
      .where(
        and(
          eq(project.id, targetId),
          eq(project.workspace_id, shared.workspaceId),
          isNull(project.deleted_at),
        ),
      )
      .limit(1);
    if (!row) {
      throw new BadRequestError("request.invalid", {
        message: "Target project does not belong to this organisation's shared workspace",
      });
    }
    return;
  }

  const [row] = await c
    .select({ id: conversation.id })
    .from(conversation)
    .innerJoin(project, and(eq(project.id, conversation.project_id), isNull(project.deleted_at)))
    .where(
      and(
        eq(conversation.id, targetId),
        eq(project.workspace_id, shared.workspaceId),
        isNull(conversation.deleted_at),
      ),
    )
    .limit(1);
  if (row) return;

  const [linkedRow] = await c
    .select({ id: project_conversation_link.id })
    .from(project_conversation_link)
    .innerJoin(
      conversation,
      and(
        eq(conversation.id, project_conversation_link.conversationId),
        isNull(conversation.deleted_at),
      ),
    )
    .innerJoin(
      project,
      and(eq(project.id, project_conversation_link.projectId), isNull(project.deleted_at)),
    )
    .where(
      and(
        eq(project_conversation_link.conversationId, targetId),
        eq(project.workspace_id, shared.workspaceId),
      ),
    )
    .limit(1);
  if (!linkedRow) {
    throw new BadRequestError("request.invalid", {
      message: "Target conversation does not belong to this organisation's shared workspace",
    });
  }
}

export function sharedWorkspacesStorage(db: Db): SharedWorkspacesStorage {
  async function getLiveOrg(orgId: string): Promise<LiveOrgSummary | null> {
    const [row] = await db
      .select({
        id: org.id,
        name: org.name,
        created_at: org.created_at,
      })
      .from(org)
      .where(and(eq(org.id, orgId), isNull(org.deleted_at)))
      .limit(1);
    return row ?? null;
  }

  async function loadWorkspaceMetrics(
    c: Conn,
    workspaceIds: readonly string[],
    orgIds: readonly string[],
    now: Date,
  ) {
    const projectsByWs = new Map<string, number>();
    const convsByWs = new Map<string, number>();
    const clientMembersByWs = new Map<string, number>();
    const roomAggByOrg = new Map<
      string,
      {
        count: number;
        totalViews: number;
        lastViewedAt: string | null;
        lastViewedByEmail: string | null;
      }
    >();

    if (workspaceIds.length > 0) {
      const projRows = await c
        .select({
          workspaceId: project.workspace_id,
          count: sql<number>`count(*)::int`,
        })
        .from(project)
        .where(and(inArray(project.workspace_id, [...workspaceIds]), isNull(project.deleted_at)))
        .groupBy(project.workspace_id);
      for (const r of projRows) {
        if (r.workspaceId) projectsByWs.set(r.workspaceId, Number(r.count));
      }

      const convRows = await c
        .select({
          workspaceId: project.workspace_id,
          count: sql<number>`count(${conversation.id})::int`,
        })
        .from(conversation)
        .innerJoin(
          project,
          and(eq(project.id, conversation.project_id), isNull(project.deleted_at)),
        )
        .where(
          and(inArray(project.workspace_id, [...workspaceIds]), isNull(conversation.deleted_at)),
        )
        .groupBy(project.workspace_id);
      for (const r of convRows) {
        if (r.workspaceId) convsByWs.set(r.workspaceId, Number(r.count));
      }

      const nowIso = now.toISOString();
      const memberRows = await c
        .select({
          workspaceId: workspace_membership.workspace_id,
          userId: workspace_membership.user_id,
          staffOrgId: workspace.org_id,
        })
        .from(workspace_membership)
        .innerJoin(workspace, eq(workspace.id, workspace_membership.workspace_id))
        .leftJoin(
          org_membership,
          and(
            eq(org_membership.org_id, workspace.org_id),
            eq(org_membership.user_id, workspace_membership.user_id),
            isNull(org_membership.deleted_at),
          ),
        )
        .where(
          and(
            inArray(workspace_membership.workspace_id, [...workspaceIds]),
            isNull(workspace_membership.deleted_at),
            or(
              isNull(workspace_membership.expires_at),
              gt(workspace_membership.expires_at, nowIso),
            ),
            ne(workspace_membership.role, "admin"),
            isNull(org_membership.id),
          ),
        );
      for (const r of memberRows) {
        clientMembersByWs.set(r.workspaceId, (clientMembersByWs.get(r.workspaceId) ?? 0) + 1);
      }
    }

    if (orgIds.length > 0) {
      const itemRows = await c
        .select({
          orgId: account_room_item.orgId,
          viewCount: account_room_item.viewCount,
          lastViewedAt: account_room_item.lastViewedAt,
          lastViewedByEmail: account_room_item.lastViewedByEmail,
        })
        .from(account_room_item)
        .where(inArray(account_room_item.orgId, [...orgIds]));

      for (const row of itemRows) {
        const cur = roomAggByOrg.get(row.orgId) ?? {
          count: 0,
          totalViews: 0,
          lastViewedAt: null,
          lastViewedByEmail: null,
        };
        cur.count += 1;
        cur.totalViews += row.viewCount;
        const viewedIso = iso(row.lastViewedAt);
        if (viewedIso && (!cur.lastViewedAt || viewedIso > cur.lastViewedAt)) {
          cur.lastViewedAt = viewedIso;
          cur.lastViewedByEmail = row.lastViewedByEmail ?? null;
        }
        roomAggByOrg.set(row.orgId, cur);
      }
    }

    return { projectsByWs, convsByWs, clientMembersByWs, roomAggByOrg };
  }

  return {
    getLiveOrg,

    async ensureStaffOrgAdmin(staffAppUserId, now, configuredStaffOrgId) {
      const staffUser = await findExistingAppUser(db, staffAppUserId);
      if (!staffUser) return null;
      const staffOrgId = await findExistingStaffOrgId(db, configuredStaffOrgId);
      if (!staffOrgId) return null;
      if (await isClientOrg(db, staffOrgId)) return null;
      await upsertStaffAdminInOrg(db, staffOrgId, staffUser.id, now.toISOString());
      return { staff_org_id: staffOrgId };
    },

    async joinStaffToSharedWorkspace({ orgId, staffAppUserId, configuredStaffOrgId, now }) {
      return db.transaction(async (tx) => {
        const [clientOrg] = await tx
          .select({ id: org.id })
          .from(org)
          .where(and(eq(org.id, orgId), isNull(org.deleted_at)))
          .limit(1);
        if (!clientOrg) return { ok: false, reason: "org_not_found" } as const;

        const [shared] = await tx
          .select({
            workspaceId: workspace.id,
            staffOrgId: workspace.org_id,
          })
          .from(account_shared_workspace)
          .innerJoin(
            workspace,
            and(
              eq(workspace.id, account_shared_workspace.workspaceId),
              isNull(workspace.deleted_at),
            ),
          )
          .where(eq(account_shared_workspace.orgId, clientOrg.id))
          .limit(1);
        if (!shared) return { ok: false, reason: "workspace_not_provisioned" } as const;

        const staffUser = await findExistingAppUser(tx, staffAppUserId);
        if (!staffUser) return { ok: false, reason: "user_not_found" } as const;

        await upsertStaffWorkspaceAdmin(tx, shared.workspaceId, staffUser.id, now);

        const hostStaffOrgId = await findExistingStaffOrgId(tx, configuredStaffOrgId);
        if (
          hostStaffOrgId &&
          shared.staffOrgId === hostStaffOrgId &&
          !(await isClientOrg(tx, hostStaffOrgId))
        ) {
          await upsertStaffAdminInOrg(tx, hostStaffOrgId, staffUser.id, now.toISOString());
        }

        return {
          ok: true,
          org_id: clientOrg.id,
          workspace_id: shared.workspaceId,
          staff_org_id: shared.staffOrgId,
          app_user_id: staffUser.id,
        } as const;
      });
    },

    async listSharedWorkspaces({ includeUnprovisioned = false, configuredStaffOrgId, now }) {
      const staffOrgId = await findExistingStaffOrgId(db, configuredStaffOrgId);

      const provisionedRows = await db
        .select({
          orgId: org.id,
          orgName: org.name,
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          staffOrgId: workspace.org_id,
          createdAt: account_shared_workspace.createdAt,
        })
        .from(account_shared_workspace)
        .innerJoin(org, and(eq(org.id, account_shared_workspace.orgId), isNull(org.deleted_at)))
        .innerJoin(
          workspace,
          and(eq(workspace.id, account_shared_workspace.workspaceId), isNull(workspace.deleted_at)),
        )
        .orderBy(desc(account_shared_workspace.createdAt), asc(org.name));

      const provisionedOrgIds = new Set(provisionedRows.map((r) => r.orgId));

      let unprovisionedOrgs: { id: string; name: string }[] = [];
      if (includeUnprovisioned) {
        const allOrgs = await db
          .select({ id: org.id, name: org.name })
          .from(org)
          .where(
            and(
              isNull(org.deleted_at),
              ne(org.name, INTERNAL_STAFF_SHARED_ORG_NAME),
              ...(staffOrgId ? [ne(org.id, staffOrgId)] : []),
            ),
          )
          .orderBy(asc(org.name));
        unprovisionedOrgs = allOrgs.filter((o) => !provisionedOrgIds.has(o.id));
      }

      const allOrgIds = [
        ...provisionedRows.map((r) => r.orgId),
        ...unprovisionedOrgs.map((o) => o.id),
      ];
      const workspaceIds = provisionedRows.map((r) => r.workspaceId);
      const metrics = await loadWorkspaceMetrics(db, workspaceIds, allOrgIds, now);

      const results: SharedWorkspaceListItem[] = provisionedRows.map((r) => {
        const roomAgg = metrics.roomAggByOrg.get(r.orgId);
        const clientMembersCount = metrics.clientMembersByWs.get(r.workspaceId) ?? 0;
        return {
          org_id: r.orgId,
          org_name: r.orgName,
          workspace_id: r.workspaceId,
          workspace_name: r.workspaceName,
          staff_org_id: r.staffOrgId,
          provisioned: true,
          projects_count: metrics.projectsByWs.get(r.workspaceId) ?? 0,
          conversations_count: metrics.convsByWs.get(r.workspaceId) ?? 0,
          room_items_count: roomAgg?.count ?? 0,
          client_members_count: clientMembersCount,
          observer_count: clientMembersCount,
          total_views: roomAgg?.totalViews ?? 0,
          last_viewed_at: roomAgg?.lastViewedAt ?? null,
          last_viewed_by_email: roomAgg?.lastViewedByEmail ?? null,
          created_at: isoReq(r.createdAt),
        };
      });

      for (const u of unprovisionedOrgs) {
        const roomAgg = metrics.roomAggByOrg.get(u.id);
        results.push({
          org_id: u.id,
          org_name: u.name,
          workspace_id: null,
          workspace_name: null,
          staff_org_id: staffOrgId,
          provisioned: false,
          projects_count: 0,
          conversations_count: 0,
          room_items_count: roomAgg?.count ?? 0,
          client_members_count: 0,
          observer_count: 0,
          total_views: roomAgg?.totalViews ?? 0,
          last_viewed_at: roomAgg?.lastViewedAt ?? null,
          last_viewed_by_email: roomAgg?.lastViewedByEmail ?? null,
          created_at: null,
        });
      }

      return results;
    },

    async provisionSharedWorkspace({
      orgId,
      staffAppUserId,
      autoInviteOrgAdmins,
      configuredStaffOrgId,
      now,
    }) {
      return db.transaction(async (tx) => {
        const [clientOrg] = await tx
          .select({ id: org.id, name: org.name })
          .from(org)
          .where(and(eq(org.id, orgId), isNull(org.deleted_at)))
          .limit(1)
          .for("update");
        if (!clientOrg) return null;

        const nowIso = now.toISOString();
        const staffUser = await findExistingAppUser(tx, staffAppUserId);
        const creatorAppUserId = staffUser?.id ?? null;

        const { staffOrgId, billingAccountId } = await ensureStaffSharedOrgAndBilling(
          tx,
          configuredStaffOrgId,
          creatorAppUserId,
          nowIso,
        );

        if (clientOrg.id === staffOrgId || clientOrg.name === INTERNAL_STAFF_SHARED_ORG_NAME) {
          throw new BadRequestError("request.invalid", {
            message: "Cannot provision a shared workspace for the internal staff organisation",
          });
        }

        if (creatorAppUserId) {
          await upsertStaffAdminInOrg(tx, staffOrgId, creatorAppUserId, nowIso);
        }

        const [existingLink] = await tx
          .select({
            workspaceId: account_shared_workspace.workspaceId,
            createdAt: account_shared_workspace.createdAt,
            wsName: workspace.name,
            wsOrgId: workspace.org_id,
            wsVisibility: workspace.visibility,
            wsUsageContext: workspace.usage_context,
            wsEffectiveClientTeamId: workspace.effective_client_team_id,
            wsDeletedAt: workspace.deleted_at,
          })
          .from(account_shared_workspace)
          .innerJoin(workspace, eq(workspace.id, account_shared_workspace.workspaceId))
          .where(eq(account_shared_workspace.orgId, clientOrg.id))
          .limit(1);

        let workspaceId: string;
        let workspaceName: string;
        let wsOrgId: string;
        let wsVisibility: string;
        let wsUsageContext: string;
        let wsClientTeamId: string;
        let createdAtIso: string;
        let created = false;

        if (existingLink && existingLink.wsDeletedAt === null) {
          workspaceId = existingLink.workspaceId;
          workspaceName = existingLink.wsName;
          wsOrgId = existingLink.wsOrgId;
          wsVisibility = existingLink.wsVisibility ?? "private";
          wsUsageContext = existingLink.wsUsageContext ?? "external";
          wsClientTeamId = existingLink.wsEffectiveClientTeamId ?? clientOrg.id;
          createdAtIso = isoReq(existingLink.createdAt);
          if (wsOrgId !== staffOrgId) {
            await ensureBillingAccountTx(tx, wsOrgId, creatorAppUserId, nowIso, {
              forceGuardian: false,
            });
          }
        } else {
          if (existingLink) {
            await tx
              .delete(account_shared_workspace)
              .where(eq(account_shared_workspace.orgId, clientOrg.id));
          }
          workspaceId = newId();
          workspaceName = sharedWorkspaceNameFor(clientOrg.name);
          wsOrgId = staffOrgId;
          wsVisibility = "private";
          wsUsageContext = "external";
          wsClientTeamId = clientOrg.id;
          createdAtIso = nowIso;
          created = true;

          await tx.insert(workspace).values({
            id: workspaceId,
            name: workspaceName,
            org_id: staffOrgId,
            billing_account_id: billingAccountId,
            billed_to_team_id: staffOrgId,
            visibility: wsVisibility,
            usage_context: wsUsageContext,
            effective_client_team_id: clientOrg.id,
            data_owner_org_name: clientOrg.name,
            created_by: creatorAppUserId,
            created_at: nowIso,
            updated_at: nowIso,
          });

          await tx.insert(account_shared_workspace).values({
            orgId: clientOrg.id,
            workspaceId,
            createdBy: creatorAppUserId,
            createdAt: now,
          });
        }

        if (creatorAppUserId) {
          await upsertStaffWorkspaceAdmin(tx, workspaceId, creatorAppUserId, now);
        }

        let invitedClientAdminsCount = 0;
        if (autoInviteOrgAdmins) {
          const clientAdmins = await tx
            .select({ userId: org_membership.user_id })
            .from(org_membership)
            .where(
              and(
                eq(org_membership.org_id, clientOrg.id),
                inArray(org_membership.role, ["owner", "admin"]),
                isNull(org_membership.deleted_at),
              ),
            );
          const seenUsers = new Set<string>();
          for (const adminRow of clientAdmins) {
            if (seenUsers.has(adminRow.userId)) continue;
            seenUsers.add(adminRow.userId);
            const res = await upsertWorkspaceMember(
              tx,
              workspaceId,
              adminRow.userId,
              "observer",
              now,
              true,
            );
            if (res.created) invitedClientAdminsCount += 1;
          }
        }

        const [wsBilling] = await tx
          .select({ tier: billing_account.tier })
          .from(workspace)
          .innerJoin(billing_account, eq(billing_account.id, workspace.billing_account_id))
          .where(eq(workspace.id, workspaceId))
          .limit(1);

        const metrics = await loadWorkspaceMetrics(tx, [workspaceId], [clientOrg.id], now);
        const roomAgg = metrics.roomAggByOrg.get(clientOrg.id);

        return {
          org_id: clientOrg.id,
          org_name: clientOrg.name,
          workspace_id: workspaceId,
          workspace_name: workspaceName,
          staff_org_id: wsOrgId,
          visibility: wsVisibility,
          usage_context: wsUsageContext,
          effective_client_team_id: wsClientTeamId,
          billing_tier: wsBilling?.tier ?? "guardian",
          provisioned: true,
          created,
          invited_client_admins_count: invitedClientAdminsCount,
          projects_count: metrics.projectsByWs.get(workspaceId) ?? 0,
          conversations_count: metrics.convsByWs.get(workspaceId) ?? 0,
          room_items_count: roomAgg?.count ?? 0,
          client_members_count: metrics.clientMembersByWs.get(workspaceId) ?? 0,
          total_views: roomAgg?.totalViews ?? 0,
          last_viewed_at: roomAgg?.lastViewedAt ?? null,
          last_viewed_by_email: roomAgg?.lastViewedByEmail ?? null,
          created_at: createdAtIso,
        };
      });
    },

    async addSharedWorkspaceMember({ orgId, appUserId, email, role, now }) {
      return db.transaction(async (tx) => {
        const [clientOrg] = await tx
          .select({ id: org.id })
          .from(org)
          .where(and(eq(org.id, orgId), isNull(org.deleted_at)))
          .limit(1);
        if (!clientOrg) return { ok: false, reason: "org_not_found" } as const;

        const [shared] = await tx
          .select({ workspaceId: workspace.id })
          .from(account_shared_workspace)
          .innerJoin(
            workspace,
            and(
              eq(workspace.id, account_shared_workspace.workspaceId),
              isNull(workspace.deleted_at),
            ),
          )
          .where(eq(account_shared_workspace.orgId, clientOrg.id))
          .limit(1);
        if (!shared) return { ok: false, reason: "workspace_not_provisioned" } as const;

        const targetUser = appUserId
          ? await findExistingAppUser(tx, appUserId)
          : email
            ? await findAppUserByEmail(tx, email)
            : null;
        if (!targetUser) return { ok: false, reason: "user_not_found" } as const;

        const [orgMember] = await tx
          .select({ id: org_membership.id })
          .from(org_membership)
          .where(
            and(
              eq(org_membership.org_id, clientOrg.id),
              eq(org_membership.user_id, targetUser.id),
              isNull(org_membership.deleted_at),
            ),
          )
          .limit(1);

        let affiliated = Boolean(orgMember);
        if (!affiliated) {
          const normalizedEmails = [
            ...new Set(
              [targetUser.email, email]
                .filter((e): e is string => Boolean(e?.trim()))
                .map((e) => e.trim().toLowerCase()),
            ),
          ];
          const roomPersonConditions = [
            eq(account_room_person.appUserId, targetUser.id),
            ...(normalizedEmails.length > 0
              ? [inArray(sql`lower(${account_room_person.email})`, normalizedEmails)]
              : []),
          ];
          const [roomPerson] = await tx
            .select({ id: account_room_person.id })
            .from(account_room_person)
            .where(and(eq(account_room_person.orgId, clientOrg.id), or(...roomPersonConditions)))
            .limit(1);
          affiliated = Boolean(roomPerson);
        }
        if (!affiliated) return { ok: false, reason: "user_not_in_org" } as const;

        const upserted = await upsertWorkspaceMember(
          tx,
          shared.workspaceId,
          targetUser.id,
          role,
          now,
          false,
        );

        return {
          ok: true,
          member: {
            membership_id: upserted.membershipId,
            org_id: clientOrg.id,
            workspace_id: shared.workspaceId,
            app_user_id: targetUser.id,
            email: targetUser.email,
            display_name: targetUser.display_name,
            role: upserted.role,
            created: upserted.created,
          },
        } as const;
      });
    },

    async getAdminDataRoom({ orgId, dealId, now }) {
      const orgInfo = await getLiveOrg(orgId);
      if (!orgInfo) return null;

      const [shared] = await db
        .select({
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          staffOrgId: workspace.org_id,
          visibility: workspace.visibility,
          usageContext: workspace.usage_context,
          effectiveClientTeamId: workspace.effective_client_team_id,
          createdAt: account_shared_workspace.createdAt,
        })
        .from(account_shared_workspace)
        .innerJoin(
          workspace,
          and(eq(workspace.id, account_shared_workspace.workspaceId), isNull(workspace.deleted_at)),
        )
        .where(eq(account_shared_workspace.orgId, orgInfo.id))
        .limit(1);

      let projects: DataRoomProjectItem[] = [];
      let conversations: DataRoomConversationItem[] = [];
      let members: DataRoomMemberItem[] = [];
      let clientMembersCount = 0;

      if (shared) {
        const projRows = await db
          .select({
            id: project.id,
            workspace_id: project.workspace_id,
            name: project.name,
            context: project.context,
            language: project.language,
            visibility: project.visibility,
            is_sample: project.is_sample,
            created_at: project.created_at,
            updated_at: project.updated_at,
          })
          .from(project)
          .where(and(eq(project.workspace_id, shared.workspaceId), isNull(project.deleted_at)))
          .orderBy(desc(project.created_at));

        const projIds = projRows.map((p) => p.id);
        const ownedConvRows =
          projIds.length > 0
            ? await db
                .select({
                  id: conversation.id,
                  project_id: conversation.project_id,
                  title: conversation.title,
                  summary: conversation.summary,
                  duration: conversation.duration,
                  source: conversation.source,
                  participant_name: conversation.participant_name,
                  participant_email: conversation.participant_email,
                  merged_transcript: conversation.merged_transcript,
                  merged_audio_path: conversation.merged_audio_path,
                  is_finished: conversation.is_finished,
                  created_at: conversation.created_at,
                  recording_started_at: conversation.recording_started_at,
                })
                .from(conversation)
                .where(
                  and(inArray(conversation.project_id, projIds), isNull(conversation.deleted_at)),
                )
                .orderBy(desc(conversation.created_at))
            : [];

        const linkedConvRows =
          projIds.length > 0
            ? await db
                .select({
                  id: conversation.id,
                  project_id: project_conversation_link.projectId,
                  title: conversation.title,
                  summary: conversation.summary,
                  duration: conversation.duration,
                  source: conversation.source,
                  participant_name: conversation.participant_name,
                  participant_email: conversation.participant_email,
                  merged_transcript: conversation.merged_transcript,
                  merged_audio_path: conversation.merged_audio_path,
                  is_finished: conversation.is_finished,
                  created_at: conversation.created_at,
                  recording_started_at: conversation.recording_started_at,
                })
                .from(project_conversation_link)
                .innerJoin(
                  conversation,
                  and(
                    eq(conversation.id, project_conversation_link.conversationId),
                    isNull(conversation.deleted_at),
                  ),
                )
                .where(inArray(project_conversation_link.projectId, projIds))
                .orderBy(desc(conversation.created_at))
            : [];

        const seenConvIds = new Set(ownedConvRows.map((c) => c.id));
        const convRows = [
          ...ownedConvRows.map((c) => ({ ...c, is_linked: false })),
          ...linkedConvRows
            .filter((c) => !seenConvIds.has(c.id))
            .map((c) => ({ ...c, is_linked: true })),
        ];

        const projectNames = new Map(projRows.map((p) => [p.id, p.name]));
        const convCountsByProject = new Map<string, number>();
        for (const c of convRows) {
          convCountsByProject.set(c.project_id, (convCountsByProject.get(c.project_id) ?? 0) + 1);
        }

        projects = projRows.map((p) => ({
          id: p.id,
          workspace_id: p.workspace_id ?? shared.workspaceId,
          name: p.name,
          description: p.context,
          language: p.language,
          visibility: p.visibility,
          is_sample: p.is_sample,
          conversations_count: convCountsByProject.get(p.id) ?? 0,
          created_at: p.created_at,
          updated_at: p.updated_at,
        }));

        conversations = convRows.map((c) => ({
          id: c.id,
          project_id: c.project_id,
          project_name: projectNames.get(c.project_id) ?? null,
          title: c.title,
          summary: c.summary,
          duration: c.duration,
          duration_seconds: c.duration,
          source: c.source,
          participant_name: c.participant_name,
          participant_email: c.participant_email,
          has_transcript: Boolean(c.merged_transcript && c.merged_transcript.trim().length > 0),
          has_audio: Boolean(c.merged_audio_path),
          is_finished: Boolean(c.is_finished),
          created_at: c.created_at,
          recording_started_at: c.recording_started_at,
          recorded_at: c.recording_started_at ?? c.created_at,
          is_linked: c.is_linked,
        }));

        const nowIso = now.toISOString();
        const memberRows = await db
          .select({
            id: workspace_membership.id,
            userId: workspace_membership.user_id,
            role: workspace_membership.role,
            createdAt: workspace_membership.created_at,
            email: sql<string | null>`coalesce(${app_user.email}, ${auth_user.email})`,
            displayName: sql<string | null>`coalesce(${app_user.display_name}, ${auth_user.name})`,
          })
          .from(workspace_membership)
          .innerJoin(app_user, eq(app_user.id, workspace_membership.user_id))
          .leftJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
          .leftJoin(
            org_membership,
            and(
              eq(org_membership.org_id, shared.staffOrgId),
              eq(org_membership.user_id, workspace_membership.user_id),
              isNull(org_membership.deleted_at),
            ),
          )
          .where(
            and(
              eq(workspace_membership.workspace_id, shared.workspaceId),
              isNull(workspace_membership.deleted_at),
              or(
                isNull(workspace_membership.expires_at),
                gt(workspace_membership.expires_at, nowIso),
              ),
              ne(workspace_membership.role, "admin"),
              isNull(org_membership.id),
            ),
          )
          .orderBy(asc(workspace_membership.created_at));

        members = memberRows.map((m) => ({
          id: m.id,
          user_id: m.userId,
          email: m.email ?? null,
          name: m.displayName ?? null,
          role: m.role,
          joined_at: iso(m.createdAt),
        }));
        clientMembersCount = members.length;
      }

      const docRows = await db
        .select({
          id: account_document.id,
          orgId: account_document.orgId,
          kind: account_document.kind,
          version: account_document.version,
          reference: account_document.reference,
          title: account_document.title,
          status: account_document.status,
          requiresSignature: account_document.requiresSignature,
          totalCents: account_document.totalCents,
          currency: account_document.currency,
          validUntil: account_document.validUntil,
          sentAt: account_document.sentAt,
          viewedAt: account_document.viewedAt,
          signedAt: account_document.signedAt,
          createdAt: account_document.createdAt,
        })
        .from(account_document)
        .where(
          and(
            eq(account_document.orgId, orgInfo.id),
            inArray(account_document.kind, ["offer", "dpa"]),
          ),
        )
        .orderBy(desc(account_document.createdAt));

      const documents: DataRoomDocumentItem[] = docRows.map((d) => ({
        id: d.id,
        org_id: d.orgId,
        kind: d.kind,
        version: d.version,
        reference: d.reference ?? null,
        title: d.title,
        status: d.status,
        requires_signature: d.requiresSignature,
        total_cents: d.totalCents ?? null,
        currency: d.currency ?? null,
        valid_until: d.validUntil ?? null,
        sent_at: iso(d.sentAt),
        viewed_at: iso(d.viewedAt),
        signed_at: iso(d.signedAt),
        created_at: isoReq(d.createdAt),
      }));

      const rawRoomItems = await db
        .select()
        .from(account_room_item)
        .where(
          dealId
            ? and(eq(account_room_item.orgId, orgInfo.id), eq(account_room_item.dealId, dealId))
            : eq(account_room_item.orgId, orgInfo.id),
        );
      const roomItems = sortRoomItems(rawRoomItems.map(mapRoomItemRow));
      const itemMap = new Map(roomItems.map((i) => [i.id, i]));

      const rawEvents =
        dealId && roomItems.length === 0
          ? []
          : await db
              .select()
              .from(account_room_view_event)
              .innerJoin(
                account_room_item,
                eq(account_room_item.id, account_room_view_event.roomItemId),
              )
              .where(
                dealId
                  ? and(
                      inArray(
                        account_room_view_event.roomItemId,
                        roomItems.map((i) => i.id),
                      ),
                      or(
                        eq(account_room_view_event.orgId, orgInfo.id),
                        eq(account_room_item.orgId, orgInfo.id),
                      ),
                    )
                  : or(
                      eq(account_room_view_event.orgId, orgInfo.id),
                      eq(account_room_item.orgId, orgInfo.id),
                    ),
              )
              .orderBy(desc(account_room_view_event.viewedAt))
              .limit(100);

      const viewEvents: RoomViewEventRecord[] = rawEvents.map((r) => {
        const ev = r.account_room_view_event;
        const item = itemMap.get(ev.roomItemId);
        return {
          id: ev.id,
          room_item_id: ev.roomItemId,
          item_title: item?.title ?? r.account_room_item.title,
          item_kind: item?.kind ?? r.account_room_item.kind,
          org_id: ev.orgId ?? r.account_room_item.orgId,
          viewer_email: ev.viewerEmail ?? null,
          viewer_user_id: ev.viewerUserId ?? null,
          duration_seconds: ev.durationSeconds ?? null,
          viewed_at: isoReq(ev.viewedAt),
        };
      });

      const stats = computeDataRoomStats({
        projects,
        conversations,
        documents,
        roomItems,
        viewEvents,
      });

      return {
        org_id: orgInfo.id,
        org_name: orgInfo.name,
        shared_workspace: shared
          ? {
              org_id: orgInfo.id,
              org_name: orgInfo.name,
              workspace_id: shared.workspaceId,
              workspace_name: shared.workspaceName,
              workspace_url: `/w/${shared.workspaceId}`,
              staff_org_id: shared.staffOrgId,
              visibility: shared.visibility ?? "open_to_organisation",
              usage_context: shared.usageContext ?? "external",
              effective_client_team_id: shared.effectiveClientTeamId ?? orgInfo.id,
              client_members_count: clientMembersCount,
              created_at: isoReq(shared.createdAt),
            }
          : null,
        projects,
        conversations,
        members,
        documents,
        room_items: roomItems,
        view_events: viewEvents,
        stats,
      };
    },

    async createRoomItem(input) {
      return db.transaction(async (tx) => {
        await assertRoomItemDealInOrg(tx, input.org_id, input.deal_id ?? null);
        await assertRoomItemTargetInSharedWorkspace(
          tx,
          input.org_id,
          input.kind,
          input.target_id ?? null,
        );
        const id = input.id ?? newId();
        const [inserted] = await tx
          .insert(account_room_item)
          .values({
            id,
            orgId: input.org_id,
            dealId: input.deal_id ?? null,
            kind: input.kind,
            title: input.title,
            description: input.description ?? null,
            targetId: input.target_id ?? null,
            externalUrl: input.external_url ?? null,
            visibleToClient: input.visible_to_client ?? true,
            pinned: input.pinned ?? false,
            position: input.position ?? 0,
            createdBy: input.created_by ?? null,
            createdAt: input.now,
          })
          .returning();
        if (!inserted) throw new Error("Failed to insert account_room_item");
        return mapRoomItemRow(inserted);
      });
    },

    async updateRoomItem(orgId, itemId, patch) {
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(account_room_item)
          .where(and(eq(account_room_item.id, itemId), eq(account_room_item.orgId, orgId)))
          .limit(1);
        if (!existing) return null;

        if (patch.deal_id !== undefined) {
          await assertRoomItemDealInOrg(tx, orgId, patch.deal_id);
        }

        if (patch.kind !== undefined || patch.target_id !== undefined) {
          const nextKind = patch.kind ?? (existing.kind as RoomItemKind);
          const nextTargetId =
            patch.target_id !== undefined ? patch.target_id : (existing.targetId ?? null);
          await assertRoomItemTargetInSharedWorkspace(tx, orgId, nextKind, nextTargetId);
        }

        const values: Partial<typeof account_room_item.$inferInsert> = {
          ...(patch.deal_id !== undefined && { dealId: patch.deal_id }),
          ...(patch.kind !== undefined && { kind: patch.kind }),
          ...(patch.title !== undefined && { title: patch.title }),
          ...(patch.description !== undefined && { description: patch.description }),
          ...(patch.target_id !== undefined && { targetId: patch.target_id }),
          ...(patch.external_url !== undefined && { externalUrl: patch.external_url }),
          ...(patch.visible_to_client !== undefined && {
            visibleToClient: patch.visible_to_client,
          }),
          ...(patch.pinned !== undefined && { pinned: patch.pinned }),
          ...(patch.position !== undefined && { position: patch.position }),
        };

        const [updated] = await tx
          .update(account_room_item)
          .set(values)
          .where(and(eq(account_room_item.id, itemId), eq(account_room_item.orgId, orgId)))
          .returning();
        return updated ? mapRoomItemRow(updated) : null;
      });
    },

    async deleteRoomItem(orgId, itemId) {
      const deleted = await db
        .delete(account_room_item)
        .where(and(eq(account_room_item.id, itemId), eq(account_room_item.orgId, orgId)))
        .returning({ id: account_room_item.id });
      return deleted.length > 0;
    },

    async getClientSharedRoom(orgId, now, viewer) {
      const orgInfo = await getLiveOrg(orgId);
      if (!orgInfo) return null;

      const [shared] = await db
        .select({
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          createdAt: account_shared_workspace.createdAt,
        })
        .from(account_shared_workspace)
        .innerJoin(
          workspace,
          and(eq(workspace.id, account_shared_workspace.workspaceId), isNull(workspace.deleted_at)),
        )
        .where(eq(account_shared_workspace.orgId, orgInfo.id))
        .limit(1);

      let sharedLink: ClientSharedWorkspaceLink | null = null;
      if (shared) {
        const metrics = await loadWorkspaceMetrics(db, [shared.workspaceId], [], now);
        let openable = Boolean(viewer?.isStaff);
        if (!openable && viewer?.appUserId) {
          const nowIso = now.toISOString();
          const [membership] = await db
            .select({ id: workspace_membership.id })
            .from(workspace_membership)
            .where(
              and(
                eq(workspace_membership.workspace_id, shared.workspaceId),
                eq(workspace_membership.user_id, viewer.appUserId),
                isNull(workspace_membership.deleted_at),
                or(
                  isNull(workspace_membership.expires_at),
                  gt(workspace_membership.expires_at, nowIso),
                ),
              ),
            )
            .limit(1);
          openable = Boolean(membership);
        }
        sharedLink = {
          workspace_id: shared.workspaceId,
          workspace_name: shared.workspaceName,
          workspace_url: openable ? `/w/${shared.workspaceId}` : null,
          openable,
          projects_count: metrics.projectsByWs.get(shared.workspaceId) ?? 0,
          conversations_count: metrics.convsByWs.get(shared.workspaceId) ?? 0,
          created_at: isoReq(shared.createdAt),
        };
      }

      const rawItems = await db
        .select()
        .from(account_room_item)
        .where(
          and(eq(account_room_item.orgId, orgInfo.id), eq(account_room_item.visibleToClient, true)),
        );
      const sortedVisible = sortRoomItems(rawItems.map(mapRoomItemRow));
      const items: ClientRoomItemView[] = sortedVisible.map((i) => ({
        id: i.id,
        org_id: i.org_id,
        deal_id: i.deal_id,
        kind: i.kind,
        title: i.title,
        description: i.description,
        target_id: i.target_id,
        external_url: i.external_url,
        visible_to_client: true,
        pinned: i.pinned,
        position: i.position,
        view_count: i.view_count,
        created_at: i.created_at,
      }));

      const docRows = await db
        .select({
          id: account_document.id,
          orgId: account_document.orgId,
          kind: account_document.kind,
          version: account_document.version,
          reference: account_document.reference,
          title: account_document.title,
          status: account_document.status,
          requiresSignature: account_document.requiresSignature,
          totalCents: account_document.totalCents,
          currency: account_document.currency,
          validUntil: account_document.validUntil,
          sentAt: account_document.sentAt,
          viewedAt: account_document.viewedAt,
          signedAt: account_document.signedAt,
          createdAt: account_document.createdAt,
        })
        .from(account_document)
        .where(
          and(
            eq(account_document.orgId, orgInfo.id),
            inArray(account_document.kind, ["offer", "dpa"]),
            inArray(account_document.status, ["sent", "viewed", "signed"]),
          ),
        )
        .orderBy(desc(account_document.createdAt));

      const documents: DataRoomDocumentItem[] = docRows.map((d) => ({
        id: d.id,
        org_id: d.orgId,
        kind: d.kind,
        version: d.version,
        reference: d.reference ?? null,
        title: d.title,
        status: d.status,
        requires_signature: d.requiresSignature,
        total_cents: d.totalCents ?? null,
        currency: d.currency ?? null,
        valid_until: d.validUntil ?? null,
        sent_at: iso(d.sentAt),
        viewed_at: iso(d.viewedAt),
        signed_at: iso(d.signedAt),
        created_at: isoReq(d.createdAt),
      }));

      return {
        org_id: orgInfo.id,
        org_name: orgInfo.name,
        shared_workspace: sharedLink,
        items,
        documents,
      };
    },

    async resolveViewerEmail(who) {
      if (who.appUserId) {
        const [u] = await db
          .select({ email: app_user.email })
          .from(app_user)
          .where(eq(app_user.id, who.appUserId))
          .limit(1);
        if (u?.email) return u.email.trim().toLowerCase();
      }
      const [authRow] = await db
        .select({ email: auth_user.email })
        .from(auth_user)
        .where(eq(auth_user.id, who.directusUserId))
        .limit(1);
      return authRow?.email ? authRow.email.trim().toLowerCase() : null;
    },

    async recordRoomItemView(input) {
      if (input.skip_tracking) {
        const [existing] = await db
          .select()
          .from(account_room_item)
          .where(
            and(
              eq(account_room_item.id, input.item_id),
              eq(account_room_item.orgId, input.org_id),
              ...(input.allow_hidden ? [] : [eq(account_room_item.visibleToClient, true)]),
            ),
          )
          .limit(1);
        if (!existing) return null;
        return { item: mapRoomItemRow(existing), event: null };
      }

      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(account_room_item)
          .where(
            and(
              eq(account_room_item.id, input.item_id),
              eq(account_room_item.orgId, input.org_id),
              ...(input.allow_hidden ? [] : [eq(account_room_item.visibleToClient, true)]),
            ),
          )
          .limit(1)
          .for("update");
        if (!existing) return null;

        const normalizedEmail = input.viewer_email?.trim().toLowerCase() || null;

        const [updatedItem] = await tx
          .update(account_room_item)
          .set({
            viewCount: sql`${account_room_item.viewCount} + 1`,
            lastViewedAt: input.now,
            lastViewedByEmail: normalizedEmail ?? existing.lastViewedByEmail,
          })
          .where(eq(account_room_item.id, existing.id))
          .returning();
        if (!updatedItem) return null;

        const eventId = newId();
        const [insertedEvent] = await tx
          .insert(account_room_view_event)
          .values({
            id: eventId,
            roomItemId: existing.id,
            orgId: input.org_id,
            viewerEmail: normalizedEmail,
            viewerUserId: input.viewer_user_id,
            durationSeconds: input.duration_seconds,
            viewedAt: input.now,
          })
          .returning();
        if (!insertedEvent) throw new Error("Failed to insert account_room_view_event");

        return {
          item: mapRoomItemRow(updatedItem),
          event: {
            id: insertedEvent.id,
            room_item_id: insertedEvent.roomItemId,
            item_title: updatedItem.title,
            item_kind: updatedItem.kind,
            org_id: insertedEvent.orgId ?? input.org_id,
            viewer_email: insertedEvent.viewerEmail ?? null,
            viewer_user_id: insertedEvent.viewerUserId ?? null,
            duration_seconds: insertedEvent.durationSeconds ?? null,
            viewed_at: isoReq(insertedEvent.viewedAt),
          },
        };
      });
    },

    async listLinkedConversations(orgId: string): Promise<readonly LinkedConversationRecord[]> {
      const [shared] = await db
        .select({ workspaceId: account_shared_workspace.workspaceId })
        .from(account_shared_workspace)
        .innerJoin(
          workspace,
          and(eq(workspace.id, account_shared_workspace.workspaceId), isNull(workspace.deleted_at)),
        )
        .where(eq(account_shared_workspace.orgId, orgId))
        .limit(1);
      if (!shared) return [];

      const rows = await db
        .select({
          id: project_conversation_link.id,
          project_id: project_conversation_link.projectId,
          project_name: project.name,
          conversation_id: project_conversation_link.conversationId,
          conversation_title: conversation.title,
          participant_name: conversation.participant_name,
          summary: conversation.summary,
          source_project_id: conversation.project_id,
          linked_by: project_conversation_link.linkedBy,
          created_at: project_conversation_link.createdAt,
        })
        .from(project_conversation_link)
        .innerJoin(
          project,
          and(eq(project.id, project_conversation_link.projectId), isNull(project.deleted_at)),
        )
        .innerJoin(
          conversation,
          and(
            eq(conversation.id, project_conversation_link.conversationId),
            isNull(conversation.deleted_at),
          ),
        )
        .where(eq(project.workspace_id, shared.workspaceId))
        .orderBy(desc(project_conversation_link.createdAt));

      const sourceProjectIds = [...new Set(rows.map((r) => r.source_project_id))];
      const sourceProjects =
        sourceProjectIds.length > 0
          ? await db
              .select({ id: project.id, name: project.name })
              .from(project)
              .where(inArray(project.id, sourceProjectIds))
          : [];
      const sourceNameById = new Map(sourceProjects.map((p) => [p.id, p.name]));

      return rows.map((r) => ({
        id: r.id,
        project_id: r.project_id,
        project_name: r.project_name,
        conversation_id: r.conversation_id,
        conversation_title: r.conversation_title,
        participant_name: r.participant_name,
        summary: r.summary,
        source_project_id: r.source_project_id,
        source_project_name: sourceNameById.get(r.source_project_id) ?? null,
        linked_by: r.linked_by ?? null,
        created_at: isoReq(r.created_at),
      }));
    },

    async linkConversationToSharedWorkspace(
      input: LinkConversationInput,
    ): Promise<LinkConversationResult> {
      const nowIso = input.now.toISOString();
      return db.transaction(async (tx) => {
        const [shared] = await tx
          .select({ workspaceId: account_shared_workspace.workspaceId })
          .from(account_shared_workspace)
          .innerJoin(
            workspace,
            and(
              eq(workspace.id, account_shared_workspace.workspaceId),
              isNull(workspace.deleted_at),
            ),
          )
          .where(eq(account_shared_workspace.orgId, input.orgId))
          .limit(1);
        if (!shared) {
          throw new BadRequestError("request.invalid", {
            message: "Provision a shared workspace before linking sales recordings",
          });
        }

        const staffOrgId = input.configuredStaffOrgId ?? (await provisionedStaffOrgId(tx));
        if (!staffOrgId) {
          throw new BadRequestError("request.invalid", {
            message: "Internal dembrane staff organisation is not configured",
          });
        }

        const [source] = await tx
          .select({
            id: conversation.id,
            title: conversation.title,
            participant_name: conversation.participant_name,
            summary: conversation.summary,
            source_project_id: conversation.project_id,
            source_project_name: project.name,
            source_org_id: workspace.org_id,
            source_workspace_id: project.workspace_id,
          })
          .from(conversation)
          .innerJoin(
            project,
            and(eq(project.id, conversation.project_id), isNull(project.deleted_at)),
          )
          .innerJoin(
            workspace,
            and(eq(workspace.id, project.workspace_id), isNull(workspace.deleted_at)),
          )
          .where(and(eq(conversation.id, input.conversationId), isNull(conversation.deleted_at)))
          .limit(1);
        if (!source) {
          throw new NotFoundError("conversation.not_found", {
            message: "Conversation not found",
          });
        }
        // Strict tenant boundary: only recordings owned by dembrane's internal staff
        // organisation (and not another client's workspace) can be hotlinked across workspaces.
        if (source.source_org_id !== staffOrgId) {
          throw new BadRequestError("request.invalid", {
            message:
              "Only recordings from dembrane's internal staff organisation can be linked into a client shared workspace",
          });
        }

        let targetProject: { id: string; name: string | null };
        if (input.targetProjectId) {
          const [explicit] = await tx
            .select({ id: project.id, name: project.name })
            .from(project)
            .where(
              and(
                eq(project.id, input.targetProjectId),
                eq(project.workspace_id, shared.workspaceId),
                isNull(project.deleted_at),
              ),
            )
            .limit(1);
          if (!explicit) {
            throw new BadRequestError("request.invalid", {
              message: "Target project does not belong to this organisation's shared workspace",
            });
          }
          targetProject = explicit;
        } else {
          const [existingProject] = await tx
            .select({ id: project.id, name: project.name })
            .from(project)
            .where(and(eq(project.workspace_id, shared.workspaceId), isNull(project.deleted_at)))
            .orderBy(asc(project.created_at))
            .limit(1);
          if (existingProject) {
            targetProject = existingProject;
          } else {
            const projectId = newId();
            const projectName = "Shared sales recordings";
            await tx.insert(project).values({
              id: projectId,
              workspace_id: shared.workspaceId,
              name: projectName,
              visibility: "workspace",
              is_sample: false,
              is_conversation_allowed: true,
              created_at: nowIso,
              updated_at: nowIso,
            });
            targetProject = { id: projectId, name: projectName };
          }
        }

        const linkId = newId();
        const [inserted] = await tx
          .insert(project_conversation_link)
          .values({
            id: linkId,
            projectId: targetProject.id,
            conversationId: source.id,
            linkedBy: input.linkedBy,
            createdAt: input.now,
          })
          .onConflictDoNothing({
            target: [project_conversation_link.projectId, project_conversation_link.conversationId],
          })
          .returning();

        const created = Boolean(inserted);
        const linkRow =
          inserted ??
          (await tx
            .select()
            .from(project_conversation_link)
            .where(
              and(
                eq(project_conversation_link.projectId, targetProject.id),
                eq(project_conversation_link.conversationId, source.id),
              ),
            )
            .limit(1)
            .then((rows) => rows[0]));
        if (!linkRow) throw new Error("Failed to resolve project_conversation_link");

        let roomItem: RoomItemRecord | null = null;
        if (input.addRoomItem !== false) {
          const [existingItem] = await tx
            .select()
            .from(account_room_item)
            .where(
              and(
                eq(account_room_item.orgId, input.orgId),
                eq(account_room_item.kind, "conversation"),
                eq(account_room_item.targetId, source.id),
              ),
            )
            .limit(1);
          if (existingItem) {
            roomItem = mapRoomItemRow(existingItem);
          } else {
            const title =
              input.roomItemTitle?.trim() ||
              source.title?.trim() ||
              source.participant_name?.trim() ||
              "Sales call recording";
            const [createdItem] = await tx
              .insert(account_room_item)
              .values({
                id: newId(),
                orgId: input.orgId,
                dealId: input.dealId ?? null,
                kind: "conversation",
                title,
                description: source.summary ?? null,
                targetId: source.id,
                visibleToClient: true,
                pinned: false,
                position: 0,
                createdBy: input.linkedBy,
                createdAt: input.now,
              })
              .returning();
            if (createdItem) roomItem = mapRoomItemRow(createdItem);
          }
        }

        return {
          created,
          room_item: roomItem,
          link: {
            id: linkRow.id,
            project_id: targetProject.id,
            project_name: targetProject.name,
            conversation_id: source.id,
            conversation_title: source.title,
            participant_name: source.participant_name,
            summary: source.summary,
            source_project_id: source.source_project_id,
            source_project_name: source.source_project_name,
            linked_by: linkRow.linkedBy ?? null,
            created_at: isoReq(linkRow.createdAt),
          },
        };
      });
    },

    async unlinkConversationFromSharedWorkspace(
      orgId: string,
      conversationId: string,
    ): Promise<UnlinkConversationResult> {
      return db.transaction(async (tx) => {
        const [shared] = await tx
          .select({ workspaceId: account_shared_workspace.workspaceId })
          .from(account_shared_workspace)
          .where(eq(account_shared_workspace.orgId, orgId))
          .limit(1);
        if (!shared) {
          return { unlinked: false, removed_links: 0, removed_room_items: 0 };
        }

        const wsProjects = await tx
          .select({ id: project.id })
          .from(project)
          .where(eq(project.workspace_id, shared.workspaceId));
        const projIds = wsProjects.map((p) => p.id);

        const deletedLinks =
          projIds.length > 0
            ? await tx
                .delete(project_conversation_link)
                .where(
                  and(
                    inArray(project_conversation_link.projectId, projIds),
                    eq(project_conversation_link.conversationId, conversationId),
                  ),
                )
                .returning({ id: project_conversation_link.id })
            : [];

        const deletedItems = await tx
          .delete(account_room_item)
          .where(
            and(
              eq(account_room_item.orgId, orgId),
              eq(account_room_item.kind, "conversation"),
              eq(account_room_item.targetId, conversationId),
            ),
          )
          .returning({ id: account_room_item.id });

        return {
          unlinked: deletedLinks.length > 0 || deletedItems.length > 0,
          removed_links: deletedLinks.length,
          removed_room_items: deletedItems.length,
        };
      });
    },
  };
}
