import { type Access, hasStaffPolicy, requireStaff, type StaffAudit } from "@dembrane/access";
import {
  BadRequestError,
  ForbiddenError,
  isUuid,
  NotFoundError,
  safeHttpUrl,
} from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser, type Signed } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import {
  type ClientRoomItemView,
  ROOM_ITEM_KINDS,
  type RoomItemRecord,
  SHARED_MEMBER_ROLES,
  type SharedWorkspacesStorage,
  sharedWorkspacesStorage,
  type UpdateRoomItemPatch,
} from "./shared-workspaces-storage";

export type SharedWorkspacesRouteDeps = {
  readonly access: Access;
  readonly staffAudit: StaffAudit;
  readonly staffOrgId?: string | null;
  /**
   * Whether a member refused account:read was brought into the data room (an
   * account_room_person with access granted): they then see the offers and DPA too.
   */
  readonly roomAccess?: (who: Signed, orgId: string) => Promise<boolean>;
  readonly config?: {
    readonly accounts?: {
      readonly staffOrgId?: string;
    };
  };
  readonly now?: () => Date;
  readonly clock?: () => Date;
} & (
  | { readonly db: Db; readonly storage?: SharedWorkspacesStorage }
  | { readonly db?: Db; readonly storage: SharedWorkspacesStorage }
);

const ListSharedWorkspacesQuerySchema = z.object({
  include_unprovisioned: z.enum(["true", "false", "1", "0"]).optional(),
});

const ProvisionSharedWorkspaceBody = z.object({
  auto_invite_org_admins: z.boolean().optional().default(false),
});

const AddSharedWorkspaceMemberBody = z.object({
  app_user_id: z.string().uuid().optional(),
  email: z.string().trim().email().max(255).optional(),
  role: z.enum(SHARED_MEMBER_ROLES).optional().default("observer"),
});

const HttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((u) => safeHttpUrl(u) !== null, {
    message: "URL must use http or https protocol",
  });

const CreateRoomItemBody = z.object({
  deal_id: z.string().uuid().nullable().optional(),
  kind: z.enum(ROOM_ITEM_KINDS),
  title: z.string().trim().min(1).max(500),
  description: z.string().trim().max(5000).nullable().optional(),
  target_id: z.string().uuid().nullable().optional(),
  external_url: HttpUrlSchema.nullable().optional(),
  visible_to_client: z.boolean().optional().default(true),
  pinned: z.boolean().optional().default(false),
  position: z.number().int().min(0).max(100_000).optional().default(0),
});

const PatchRoomItemBody = z.object({
  deal_id: z.string().uuid().nullable().optional(),
  kind: z.enum(ROOM_ITEM_KINDS).optional(),
  title: z.string().trim().min(1).max(500).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  target_id: z.string().uuid().nullable().optional(),
  external_url: HttpUrlSchema.nullable().optional(),
  visible_to_client: z.boolean().optional(),
  pinned: z.boolean().optional(),
  position: z.number().int().min(0).max(100_000).optional(),
});

const RecordRoomItemViewBody = z.object({
  duration_seconds: z.number().int().min(0).max(86_400).nullable().optional(),
  viewer_email: z.string().trim().email().max(255).nullable().optional(),
});

const LinkConversationBody = z.object({
  conversation_id: z.string().uuid(),
  target_project_id: z.string().uuid().nullable().optional(),
  deal_id: z.string().uuid().nullable().optional(),
  add_room_item: z.boolean().optional().default(true),
  title: z.string().trim().min(1).max(500).nullable().optional(),
});

function nonEmptyQuery(c: Ctx, name: string): string | undefined {
  const raw = c.req.query(name);
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveConfiguredStaffOrgId(deps: SharedWorkspacesRouteDeps): string | null {
  const candidate =
    deps.staffOrgId !== undefined ? deps.staffOrgId : (deps.config?.accounts?.staffOrgId ?? null);
  if (!candidate) return null;
  const trimmed = candidate.trim();
  return isUuid(trimmed) ? trimmed : null;
}

function toClientRoomItem(item: RoomItemRecord): ClientRoomItemView {
  return {
    id: item.id,
    org_id: item.org_id,
    deal_id: item.deal_id,
    kind: item.kind,
    title: item.title,
    description: item.description,
    target_id: item.target_id,
    external_url: item.external_url,
    visible_to_client: true,
    pinned: item.pinned,
    position: item.position,
    view_count: item.view_count,
    created_at: item.created_at,
  };
}

/**
 * Staff-Client Shared Workspaces (Fable 5.2 Placement B) & Sales Data Room routes.
 * Admin endpoints require `staff:accounts`; client shared-room endpoints allow any active
 * member of the organisation (via `deps.access.org`) or staff with `staff:accounts`.
 */
export function createSharedWorkspacesRoutes(deps: SharedWorkspacesRouteDeps) {
  const storage = deps.storage ?? (deps.db ? sharedWorkspacesStorage(deps.db) : null);
  if (!storage) throw new Error("createSharedWorkspacesRoutes requires db or storage");
  const clock = deps.now ?? deps.clock ?? (() => new Date());
  const configuredStaffOrgId = resolveConfiguredStaffOrgId(deps);

  async function staff(
    c: Ctx,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
  ): Promise<Signed> {
    const who = requireUser(c);
    if (
      (action === "staff.shared_workspaces.join_staff" ||
        action === "staff.shared_workspaces.provision") &&
      (!who.isStaff || who.authKind === "staff_api_key")
    )
      throw new ForbiddenError("access.staff_only");
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:accounts",
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  /**
   * Any active member of the organisation, or staff. `account` is false for a plain member:
   * they see the shared items and workspace, never the offers and DPA (as on the account page).
   */
  async function requireOrgViewer(
    c: Ctx,
    orgId: string,
    staffAction: string,
  ): Promise<{ who: Signed; account: boolean; isStaff: boolean }> {
    const who = requireUser(c);
    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    if (hasStaffPolicy(who, "staff:accounts")) {
      await requireStaff(deps.staffAudit, who, {
        permission: "staff:accounts",
        action: staffAction,
        targetType: "organisation",
        targetId: orgId,
        requestId: c.get("requestId"),
      });
      return { who, account: true, isStaff: true };
    }

    try {
      await deps.access.org(who, orgId, "account:read");
      return { who, account: true, isStaff: false };
    } catch (err) {
      // `Access.org` throws 404 when the caller is not an active member of `orgId`, and 403
      // (`access.forbidden`) only after confirming active org membership for plain `member`s.
      if (!(err instanceof ForbiddenError) || err.code !== "access.forbidden") {
        throw err;
      }
      const inRoom = deps.roomAccess ? await deps.roomAccess(who, orgId) : false;
      return { who, account: inRoom, isStaff: false };
    }
  }

  const app = new Hono<Env>();
  const A = "/api/v2/admin";

  // ── 1. GET /api/v2/admin/shared-workspaces ──────────────────────────
  app.get(`${A}/shared-workspaces`, async (c) => {
    await staff(c, "staff.shared_workspaces.list");
    const query = parse(
      ListSharedWorkspacesQuerySchema,
      { include_unprovisioned: nonEmptyQuery(c, "include_unprovisioned") },
      "query",
    );
    const includeUnprovisioned =
      query.include_unprovisioned === "true" || query.include_unprovisioned === "1";

    const now = clock();
    const workspaces = await storage.listSharedWorkspaces({
      includeUnprovisioned,
      configuredStaffOrgId,
      now,
    });
    return c.json({ workspaces, total: workspaces.length });
  });

  // ── 2. POST /api/v2/admin/orgs/:org_id/shared-workspace ─────────────
  app.post(`${A}/orgs/:org_id/shared-workspace`, async (c) => {
    const orgId = c.req.param("org_id");
    const data = await body(c, ProvisionSharedWorkspaceBody);
    const who = await staff(c, "staff.shared_workspaces.provision", ["organisation", orgId], {
      auto_invite_org_admins: data.auto_invite_org_admins,
    });

    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }

    const provisioned = await storage.provisionSharedWorkspace({
      orgId,
      staffAppUserId: who.appUserId,
      autoInviteOrgAdmins: data.auto_invite_org_admins,
      configuredStaffOrgId,
      now: clock(),
    });
    if (!provisioned) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    return c.json(provisioned);
  });

  // ── 2b. POST /api/v2/admin/orgs/:org_id/shared-workspace/join-staff ─
  app.post(`${A}/orgs/:org_id/shared-workspace/join-staff`, async (c) => {
    const orgId = c.req.param("org_id");
    const who = await staff(c, "staff.shared_workspaces.join_staff", ["organisation", orgId]);

    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    if (!who.appUserId) {
      throw new BadRequestError("request.invalid", {
        message: "Staff account has no linked app user",
      });
    }

    const joined = await storage.joinStaffToSharedWorkspace({
      orgId,
      staffAppUserId: who.appUserId,
      configuredStaffOrgId,
      now: clock(),
    });
    if (!joined.ok) {
      if (joined.reason === "org_not_found") {
        throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
      }
      if (joined.reason === "workspace_not_provisioned") {
        throw new NotFoundError("workspace.not_found", {
          message: "Shared workspace has not been provisioned for this organisation",
        });
      }
      throw new NotFoundError("account.user_not_found", { message: "User not found" });
    }
    return c.json(joined);
  });

  // ── 3. POST /api/v2/admin/orgs/:org_id/shared-workspace/members ─────
  app.post(`${A}/orgs/:org_id/shared-workspace/members`, async (c) => {
    const orgId = c.req.param("org_id");
    const data = await body(c, AddSharedWorkspaceMemberBody);
    await staff(c, "staff.shared_workspaces.member_add", ["organisation", orgId], {
      role: data.role,
      has_app_user_id: Boolean(data.app_user_id),
      has_email: Boolean(data.email),
    });

    if (!data.app_user_id && !data.email) {
      throw new BadRequestError("request.field_required", {
        params: { field: "app_user_id or email" },
      });
    }
    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }

    const outcome = await storage.addSharedWorkspaceMember({
      orgId,
      ...(data.app_user_id !== undefined && { appUserId: data.app_user_id }),
      ...(data.email !== undefined && { email: data.email }),
      role: data.role,
      now: clock(),
    });

    if (!outcome.ok) {
      if (outcome.reason === "org_not_found") {
        throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
      }
      if (outcome.reason === "workspace_not_provisioned") {
        throw new NotFoundError("workspace.not_found", {
          message: "Shared workspace has not been provisioned for this organisation",
        });
      }
      if (outcome.reason === "user_not_in_org") {
        throw new BadRequestError("request.invalid", {
          message: "User does not belong to this organisation",
        });
      }
      throw new NotFoundError("account.user_not_found", { message: "User not found" });
    }

    return c.json(outcome.member);
  });

  // ── 4. GET /api/v2/admin/orgs/:org_id/data-room & /shared-workspace ─
  const handleGetAdminDataRoom = async (c: Ctx) => {
    const orgId = c.req.param("org_id") ?? "";
    await staff(c, "staff.data_room.read", ["organisation", orgId]);
    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    const dealId = nonEmptyQuery(c, "deal_id");
    if (dealId && !isUuid(dealId)) {
      throw new BadRequestError("request.invalid", { message: "Invalid deal_id" });
    }

    const room = await storage.getAdminDataRoom({
      orgId,
      configuredStaffOrgId,
      ...(dealId ? { dealId } : {}),
      now: clock(),
    });
    if (!room) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    return c.json(room);
  };
  app.get(`${A}/orgs/:org_id/data-room`, handleGetAdminDataRoom);
  app.get(`${A}/orgs/:org_id/shared-workspace`, handleGetAdminDataRoom);

  // ── 5a. POST /api/v2/admin/orgs/:org_id/data-room/items & /room-items
  const handleCreateRoomItem = async (c: Ctx) => {
    const orgId = c.req.param("org_id") ?? "";
    const data = await body(c, CreateRoomItemBody);
    const who = await staff(c, "staff.data_room.item_create", ["organisation", orgId], {
      kind: data.kind,
      visible_to_client: data.visible_to_client,
    });

    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    const orgInfo = await storage.getLiveOrg(orgId);
    if (!orgInfo) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }

    const item = await storage.createRoomItem({
      org_id: orgInfo.id,
      ...(data.deal_id !== undefined && { deal_id: data.deal_id }),
      kind: data.kind,
      title: data.title,
      ...(data.description !== undefined && { description: data.description }),
      ...(data.target_id !== undefined && { target_id: data.target_id }),
      ...(data.external_url !== undefined && { external_url: data.external_url }),
      visible_to_client: data.visible_to_client,
      pinned: data.pinned,
      position: data.position,
      created_by: who.appUserId ?? who.directusUserId,
      now: clock(),
    });
    return c.json(item, 201);
  };
  app.post(`${A}/orgs/:org_id/data-room/items`, handleCreateRoomItem);
  app.post(`${A}/orgs/:org_id/room-items`, handleCreateRoomItem);

  // ── 5b. PATCH /api/v2/admin/orgs/:org_id/data-room/items/:item_id & /room-items/:item_id
  const handlePatchRoomItem = async (c: Ctx) => {
    const orgId = c.req.param("org_id") ?? "";
    const itemId = c.req.param("item_id") ?? "";
    const data = await body(c, PatchRoomItemBody);
    await staff(c, "staff.data_room.item_update", ["account_room_item", itemId], {
      org_id: orgId,
    });

    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    const orgInfo = await storage.getLiveOrg(orgId);
    if (!orgInfo) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    if (!isUuid(itemId)) {
      throw new NotFoundError("request.route_not_found", { message: "Room item not found" });
    }

    const patch: UpdateRoomItemPatch = {
      ...(data.deal_id !== undefined && { deal_id: data.deal_id }),
      ...(data.kind !== undefined && { kind: data.kind }),
      ...(data.title !== undefined && { title: data.title }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.target_id !== undefined && { target_id: data.target_id }),
      ...(data.external_url !== undefined && { external_url: data.external_url }),
      ...(data.visible_to_client !== undefined && { visible_to_client: data.visible_to_client }),
      ...(data.pinned !== undefined && { pinned: data.pinned }),
      ...(data.position !== undefined && { position: data.position }),
    };
    if (Object.keys(patch).length === 0) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    const updated = await storage.updateRoomItem(orgInfo.id, itemId, patch, clock());
    if (!updated) {
      throw new NotFoundError("request.route_not_found", { message: "Room item not found" });
    }
    return c.json(updated);
  };
  app.patch(`${A}/orgs/:org_id/data-room/items/:item_id`, handlePatchRoomItem);
  app.patch(`${A}/orgs/:org_id/room-items/:item_id`, handlePatchRoomItem);

  // ── 5c. DELETE /api/v2/admin/orgs/:org_id/data-room/items/:item_id & /room-items/:item_id
  const handleDeleteRoomItem = async (c: Ctx) => {
    const orgId = c.req.param("org_id") ?? "";
    const itemId = c.req.param("item_id") ?? "";
    await staff(c, "staff.data_room.item_delete", ["account_room_item", itemId], {
      org_id: orgId,
    });

    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    const orgInfo = await storage.getLiveOrg(orgId);
    if (!orgInfo) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    if (!isUuid(itemId)) {
      throw new NotFoundError("request.route_not_found", { message: "Room item not found" });
    }

    const deleted = await storage.deleteRoomItem(orgInfo.id, itemId);
    if (!deleted) {
      throw new NotFoundError("request.route_not_found", { message: "Room item not found" });
    }
    return c.json({ status: "ok", id: itemId });
  };
  app.delete(`${A}/orgs/:org_id/data-room/items/:item_id`, handleDeleteRoomItem);
  app.delete(`${A}/orgs/:org_id/room-items/:item_id`, handleDeleteRoomItem);

  // ── 5d. Live read-only sales recording shortcuts (project_conversation_link) ──
  app.get(`${A}/orgs/:org_id/shared-workspace/linked-conversations`, async (c) => {
    const orgId = c.req.param("org_id");
    await staff(c, "staff.shared_workspace.linked_conversations_list", ["org", orgId]);
    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    const orgInfo = await storage.getLiveOrg(orgId);
    if (!orgInfo) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    const items = await storage.listLinkedConversations(orgInfo.id);
    return c.json({ items });
  });

  app.post(`${A}/orgs/:org_id/shared-workspace/linked-conversations`, async (c) => {
    const orgId = c.req.param("org_id");
    const who = await staff(c, "staff.shared_workspace.link_conversation", ["org", orgId]);
    if (!isUuid(orgId)) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    const orgInfo = await storage.getLiveOrg(orgId);
    if (!orgInfo) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    if (!who.isStaff || who.authKind === "staff_api_key")
      throw new ForbiddenError("access.staff_only");
    const data = await body(c, LinkConversationBody);
    const result = await storage.linkConversationToSharedWorkspace({
      orgId: orgInfo.id,
      conversationId: data.conversation_id,
      targetProjectId: data.target_project_id ?? null,
      dealId: data.deal_id ?? null,
      addRoomItem: data.add_room_item,
      roomItemTitle: data.title ?? null,
      actor: who,
      configuredStaffOrgId: resolveConfiguredStaffOrgId(deps),
      now: clock(),
    });
    return c.json(result, result.created ? 201 : 200);
  });

  app.delete(
    `${A}/orgs/:org_id/shared-workspace/linked-conversations/:conversation_id`,
    async (c) => {
      const orgId = c.req.param("org_id");
      const conversationId = c.req.param("conversation_id");
      await staff(
        c,
        "staff.shared_workspace.unlink_conversation",
        ["project_conversation_link", conversationId],
        { org_id: orgId },
      );
      if (!isUuid(orgId)) {
        throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
      }
      const orgInfo = await storage.getLiveOrg(orgId);
      if (!orgInfo) {
        throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
      }
      if (!isUuid(conversationId)) {
        throw new NotFoundError("conversation.not_found", { message: "Conversation not found" });
      }
      const result = await storage.unlinkConversationFromSharedWorkspace(
        orgInfo.id,
        conversationId,
      );
      return c.json(result);
    },
  );

  // ── 6a. GET /api/v2/orgs/:org_id/shared-room ────────────────────────
  app.get("/api/v2/orgs/:org_id/shared-room", async (c) => {
    const orgId = c.req.param("org_id");
    const { who, account, isStaff } = await requireOrgViewer(c, orgId, "staff.shared_room.read");

    const payload = await storage.getClientSharedRoom(orgId, clock(), {
      appUserId: who.appUserId,
      isStaff,
    });
    if (!payload) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    return c.json(
      account
        ? payload
        : {
            ...payload,
            documents: [],
            items: payload.items.filter((item) => item.kind !== "document"),
          },
    );
  });

  // ── 6b. POST /api/v2/orgs/:org_id/shared-room/items/:item_id/view ───
  app.post("/api/v2/orgs/:org_id/shared-room/items/:item_id/view", async (c) => {
    const orgId = c.req.param("org_id");
    const itemId = c.req.param("item_id");
    const { who, isStaff } = await requireOrgViewer(c, orgId, "staff.shared_room.record_view");
    const data = await body(c, RecordRoomItemViewBody);

    const orgInfo = await storage.getLiveOrg(orgId);
    if (!orgInfo) {
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    }
    if (!isUuid(itemId)) {
      throw new NotFoundError("request.route_not_found", { message: "Room item not found" });
    }

    // Always resolve viewer email from the authenticated caller, ignoring any body spoof.
    const resolvedEmail = isStaff ? null : await storage.resolveViewerEmail(who);

    const recorded = await storage.recordRoomItemView({
      org_id: orgInfo.id,
      item_id: itemId,
      viewer_user_id: who.appUserId,
      viewer_email: resolvedEmail,
      duration_seconds: data.duration_seconds ?? null,
      skip_tracking: isStaff,
      now: clock(),
    });
    if (!recorded) {
      throw new NotFoundError("request.route_not_found", { message: "Room item not found" });
    }
    return c.json({
      item: toClientRoomItem(recorded.item),
      event: recorded.event,
    });
  });

  return app;
}
