import { describe, expect, test } from "bun:test";
import { type Access, MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import {
  BadRequestError,
  errorBody,
  ForbiddenError,
  NotFoundError,
  newId,
  PlatformError,
} from "@dembrane/core";
import { createDb, type Db, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { createSharedWorkspacesRoutes } from "../src/shared-workspaces-routes";
import {
  type AdminDataRoomPayload,
  type ClientSharedRoomPayload,
  type ClientSharedWorkspaceLink,
  computeDataRoomStats,
  type DataRoomConversationItem,
  type DataRoomDocumentItem,
  type DataRoomMemberItem,
  type DataRoomProjectItem,
  type RoomItemKind,
  type RoomItemRecord,
  type RoomViewEventRecord,
  type SharedMemberRole,
  type SharedWorkspaceListItem,
  type SharedWorkspacesStorage,
  sharedWorkspaceNameFor,
  sharedWorkspacesStorage,
  sortRoomItems,
} from "../src/shared-workspaces-storage";
import { admin, dropDatabase, freshDatabase } from "./helpers";

const STAFF_USER: Signed = {
  appUserId: "10000000-0000-4000-8000-000000000001",
  directusUserId: "20000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffConfirmed: true,
  staffPolicies: STAFF_POLICIES,
};

const STAFF_ACCOUNTS: Signed = {
  appUserId: "10000000-0000-4000-8000-000000000002",
  directusUserId: "20000000-0000-4000-8000-000000000002",
  isStaff: true,
  staffConfirmed: true,
  staffPolicies: ["staff:accounts"],
};

const STAFF_SUPPORT_ONLY: Signed = {
  appUserId: "10000000-0000-4000-8000-000000000003",
  directusUserId: "20000000-0000-4000-8000-000000000003",
  isStaff: true,
  staffConfirmed: true,
  staffPolicies: ["staff:support"],
};

const CLIENT_ADMIN: Signed = {
  appUserId: "10000000-0000-4000-8000-000000000010",
  directusUserId: "20000000-0000-4000-8000-000000000010",
  isStaff: false,
};

const CLIENT_MEMBER: Signed = {
  appUserId: "10000000-0000-4000-8000-000000000011",
  directusUserId: "20000000-0000-4000-8000-000000000011",
  isStaff: false,
};

const CLIENT_NO_EMAIL: Signed = {
  appUserId: "10000000-0000-4000-8000-000000000012",
  directusUserId: "20000000-0000-4000-8000-000000000012",
  isStaff: false,
};

const OUTSIDER_USER: Signed = {
  appUserId: "10000000-0000-4000-8000-000000000099",
  directusUserId: "20000000-0000-4000-8000-000000000099",
  isStaff: false,
};

const STAFF_ORG_ID = "90000000-0000-4000-8000-000000000001";
const ORG_UTRECHT = "30000000-0000-4000-8000-000000000001";
const ORG_DELFT = "30000000-0000-4000-8000-000000000002";
const ORG_MISSING = "30000000-0000-4000-8000-000000000099";
const DEAL_A = "40000000-0000-4000-8000-000000000001";
const DEAL_B = "40000000-0000-4000-8000-000000000002";
const PROJECT_1 = "50000000-0000-4000-8000-000000000001";
const CONV_1 = "60000000-0000-4000-8000-000000000001";
const DOC_1 = "70000000-0000-4000-8000-000000000001";
const DOC_DRAFT = "70000000-0000-4000-8000-000000000002";

const NOW = new Date("2026-12-08T12:00:00.000Z");

interface MemWorkspace {
  workspaceId: string;
  workspaceName: string;
  staffOrgId: string;
  createdAt: string;
  members: Map<
    string,
    {
      membershipId: string;
      appUserId: string;
      email: string | null;
      displayName: string | null;
      role: SharedMemberRole;
      joinedAt: string;
    }
  >;
}

function createMemorySharedWorkspacesStorage() {
  const orgs = new Map<string, { id: string; name: string; created_at: string }>([
    [
      ORG_UTRECHT,
      { id: ORG_UTRECHT, name: "Gemeente Utrecht", created_at: "2026-01-10T09:00:00.000Z" },
    ],
    [ORG_DELFT, { id: ORG_DELFT, name: "Gemeente Delft", created_at: "2026-02-15T09:00:00.000Z" }],
  ]);

  const users = new Map<
    string,
    { id: string; directusUserId: string; email: string; displayName: string; deleted?: boolean }
  >([
    [
      CLIENT_ADMIN.appUserId!,
      {
        id: CLIENT_ADMIN.appUserId!,
        directusUserId: CLIENT_ADMIN.directusUserId,
        email: "Admin@Utrecht.NL",
        displayName: "Utrecht Admin",
      },
    ],
    [
      CLIENT_MEMBER.appUserId!,
      {
        id: CLIENT_MEMBER.appUserId!,
        directusUserId: CLIENT_MEMBER.directusUserId,
        email: "Member@Utrecht.NL",
        displayName: "Utrecht Member",
      },
    ],
    [
      OUTSIDER_USER.appUserId!,
      {
        id: OUTSIDER_USER.appUserId!,
        directusUserId: OUTSIDER_USER.directusUserId,
        email: "outsider@delft.nl",
        displayName: "Delft Outsider",
      },
    ],
  ]);

  const billingAccountsByOrg = new Set<string>();

  const orgAdmins = new Map<string, string[]>([[ORG_UTRECHT, [CLIENT_ADMIN.appUserId!]]]);
  const orgMemberships = new Map<string, Set<string>>([
    [
      ORG_UTRECHT,
      new Set([CLIENT_ADMIN.appUserId!, CLIENT_MEMBER.appUserId!, CLIENT_NO_EMAIL.appUserId!]),
    ],
    [ORG_DELFT, new Set([OUTSIDER_USER.appUserId!])],
  ]);
  const roomPersonEmails = new Map<string, Set<string>>([
    [ORG_UTRECHT, new Set(["contact@utrecht.nl"])],
    [ORG_DELFT, new Set()],
  ]);

  const workspaces = new Map<string, MemWorkspace>();
  const projectsByWs = new Map<string, DataRoomProjectItem[]>();
  const conversationsByWs = new Map<string, DataRoomConversationItem[]>();
  const documentsByOrg = new Map<string, DataRoomDocumentItem[]>([
    [
      ORG_UTRECHT,
      [
        {
          id: DOC_1,
          org_id: ORG_UTRECHT,
          kind: "offer",
          version: 1,
          reference: "OFF-2026-001",
          title: "Pilot Proposal",
          status: "sent",
          requires_signature: true,
          total_cents: 120000,
          currency: "EUR",
          valid_until: "2026-12-31",
          sent_at: "2026-12-01T10:00:00.000Z",
          viewed_at: null,
          signed_at: null,
          created_at: "2026-12-01T09:00:00.000Z",
        },
        {
          id: DOC_DRAFT,
          org_id: ORG_UTRECHT,
          kind: "dpa",
          version: 1,
          reference: "DPA-DRAFT",
          title: "Internal Draft DPA",
          status: "draft",
          requires_signature: true,
          total_cents: null,
          currency: null,
          valid_until: null,
          sent_at: null,
          viewed_at: null,
          signed_at: null,
          created_at: "2026-12-02T09:00:00.000Z",
        },
      ],
    ],
  ]);

  const dealsByOrg = new Map<string, Set<string>>([
    [ORG_UTRECHT, new Set([DEAL_A, DEAL_B])],
    [ORG_DELFT, new Set(["40000000-0000-4000-8000-000000000003"])],
  ]);
  const roomItems = new Map<string, RoomItemRecord>();
  const viewEvents: RoomViewEventRecord[] = [];
  const ensuredStaffAdmins: string[] = [];
  const receivedStaffOrgIds: Array<string | null | undefined> = [];

  function assertDealInOrg(orgId: string, dealId: string | null) {
    if (!dealId) return;
    if (!dealsByOrg.get(orgId)?.has(dealId)) {
      throw new BadRequestError("request.invalid", {
        message: "Deal does not belong to this organisation",
      });
    }
  }

  function assertTargetInSharedWorkspace(
    orgId: string,
    kind: RoomItemKind,
    targetId: string | null,
  ) {
    if (!targetId) return;
    if (kind === "document") {
      const hasDoc = (documentsByOrg.get(orgId) ?? []).some((d) => d.id === targetId);
      if (!hasDoc) {
        throw new BadRequestError("request.invalid", {
          message: "Target document does not belong to this organisation",
        });
      }
      return;
    }
    if (kind !== "project" && kind !== "conversation") return;
    const ws = workspaces.get(orgId);
    if (!ws) {
      throw new BadRequestError("request.invalid", {
        message: "Shared workspace must be provisioned before linking a project or conversation",
      });
    }
    if (kind === "project") {
      const hasProject = (projectsByWs.get(ws.workspaceId) ?? []).some((p) => p.id === targetId);
      if (!hasProject) {
        throw new BadRequestError("request.invalid", {
          message: "Target project does not belong to this organisation's shared workspace",
        });
      }
      return;
    }
    const hasConversation = (conversationsByWs.get(ws.workspaceId) ?? []).some(
      (c) => c.id === targetId,
    );
    if (!hasConversation) {
      throw new BadRequestError("request.invalid", {
        message: "Target conversation does not belong to this organisation's shared workspace",
      });
    }
  }

  const storage: SharedWorkspacesStorage = {
    async getLiveOrg(orgId) {
      return orgs.get(orgId) ?? null;
    },

    async joinStaffToSharedWorkspace({ orgId, staffAppUserId, configuredStaffOrgId }) {
      receivedStaffOrgIds.push(configuredStaffOrgId);
      const o = orgs.get(orgId);
      if (!o) return { ok: false, reason: "org_not_found" } as const;
      const ws = workspaces.get(orgId);
      if (!ws) return { ok: false, reason: "workspace_not_provisioned" } as const;
      ensuredStaffAdmins.push(staffAppUserId);
      return {
        ok: true,
        org_id: o.id,
        workspace_id: ws.workspaceId,
        staff_org_id: ws.staffOrgId,
        app_user_id: staffAppUserId,
      } as const;
    },

    async listSharedWorkspaces({ includeUnprovisioned = false, configuredStaffOrgId }) {
      receivedStaffOrgIds.push(configuredStaffOrgId);
      const staffOrgId = configuredStaffOrgId ?? STAFF_ORG_ID;
      const items: SharedWorkspaceListItem[] = [];

      for (const o of orgs.values()) {
        const ws = workspaces.get(o.id);
        const orgRoomItems = [...roomItems.values()].filter((i) => i.org_id === o.id);
        let totalViews = 0;
        let lastViewedAt: string | null = null;
        let lastViewedByEmail: string | null = null;
        for (const item of orgRoomItems) {
          totalViews += item.view_count;
          if (item.last_viewed_at && (!lastViewedAt || item.last_viewed_at > lastViewedAt)) {
            lastViewedAt = item.last_viewed_at;
            lastViewedByEmail = item.last_viewed_by_email;
          }
        }

        if (ws) {
          const clientMembersCount = ws.members.size;
          items.push({
            org_id: o.id,
            org_name: o.name,
            workspace_id: ws.workspaceId,
            workspace_name: ws.workspaceName,
            staff_org_id: ws.staffOrgId,
            provisioned: true,
            projects_count: (projectsByWs.get(ws.workspaceId) ?? []).length,
            conversations_count: (conversationsByWs.get(ws.workspaceId) ?? []).length,
            room_items_count: orgRoomItems.length,
            client_members_count: clientMembersCount,
            observer_count: clientMembersCount,
            total_views: totalViews,
            last_viewed_at: lastViewedAt,
            last_viewed_by_email: lastViewedByEmail,
            created_at: ws.createdAt,
          });
        } else if (includeUnprovisioned) {
          items.push({
            org_id: o.id,
            org_name: o.name,
            workspace_id: null,
            workspace_name: null,
            staff_org_id: staffOrgId,
            provisioned: false,
            projects_count: 0,
            conversations_count: 0,
            room_items_count: orgRoomItems.length,
            client_members_count: 0,
            observer_count: 0,
            total_views: totalViews,
            last_viewed_at: lastViewedAt,
            last_viewed_by_email: lastViewedByEmail,
            created_at: null,
          });
        }
      }

      return items;
    },

    async provisionSharedWorkspace({ orgId, autoInviteOrgAdmins, configuredStaffOrgId, now }) {
      receivedStaffOrgIds.push(configuredStaffOrgId);
      const o = orgs.get(orgId);
      if (!o) return null;

      const hostOrgId = configuredStaffOrgId ?? STAFF_ORG_ID;
      billingAccountsByOrg.add(hostOrgId);

      let ws = workspaces.get(orgId);
      let created = false;
      if (!ws) {
        ws = {
          workspaceId: newId(),
          workspaceName: sharedWorkspaceNameFor(o.name),
          staffOrgId: hostOrgId,
          createdAt: now.toISOString(),
          members: new Map(),
        };
        workspaces.set(orgId, ws);
        projectsByWs.set(ws.workspaceId, [
          {
            id: PROJECT_1,
            workspace_id: ws.workspaceId,
            name: "Discovery Sprint",
            description: "Shared stakeholder sessions",
            language: "nl",
            visibility: "open_to_workspace",
            is_sample: false,
            conversations_count: 1,
            created_at: now.toISOString(),
            updated_at: now.toISOString(),
          },
        ]);
        conversationsByWs.set(ws.workspaceId, [
          {
            id: CONV_1,
            project_id: PROJECT_1,
            project_name: "Discovery Sprint",
            title: "Kickoff Call",
            summary: "Aligned on pilot goals",
            duration: 1800,
            duration_seconds: 1800,
            source: "web",
            participant_name: "Utrecht Admin",
            participant_email: "admin@utrecht.nl",
            has_transcript: true,
            has_audio: true,
            is_finished: true,
            created_at: now.toISOString(),
            recording_started_at: now.toISOString(),
            recorded_at: now.toISOString(),
          },
        ]);
        created = true;
      }

      let invitedClientAdminsCount = 0;
      if (autoInviteOrgAdmins) {
        for (const adminId of orgAdmins.get(orgId) ?? []) {
          if (!ws.members.has(adminId)) {
            const u = users.get(adminId);
            ws.members.set(adminId, {
              membershipId: newId(),
              appUserId: adminId,
              email: u?.email ?? null,
              displayName: u?.displayName ?? null,
              role: "observer",
              joinedAt: now.toISOString(),
            });
            invitedClientAdminsCount += 1;
          }
        }
      }

      const orgRoomItems = [...roomItems.values()].filter((i) => i.org_id === o.id);
      return {
        org_id: o.id,
        org_name: o.name,
        workspace_id: ws.workspaceId,
        workspace_name: ws.workspaceName,
        staff_org_id: ws.staffOrgId,
        visibility: "private",
        usage_context: "external",
        effective_client_team_id: o.id,
        billing_tier: "guardian",
        provisioned: true,
        created,
        invited_client_admins_count: invitedClientAdminsCount,
        projects_count: (projectsByWs.get(ws.workspaceId) ?? []).length,
        conversations_count: (conversationsByWs.get(ws.workspaceId) ?? []).length,
        room_items_count: orgRoomItems.length,
        client_members_count: ws.members.size,
        total_views: orgRoomItems.reduce((acc, i) => acc + i.view_count, 0),
        last_viewed_at: null,
        last_viewed_by_email: null,
        created_at: ws.createdAt,
      };
    },

    async addSharedWorkspaceMember({ orgId, appUserId, email, role, now }) {
      const o = orgs.get(orgId);
      if (!o) return { ok: false, reason: "org_not_found" } as const;
      const ws = workspaces.get(orgId);
      if (!ws) return { ok: false, reason: "workspace_not_provisioned" } as const;

      const rawUser = appUserId
        ? users.get(appUserId)
        : email
          ? [...users.values()].find(
              (u) => !u.deleted && u.email.toLowerCase() === email.trim().toLowerCase(),
            )
          : undefined;
      const user = rawUser && !rawUser.deleted ? rawUser : undefined;
      if (!user) return { ok: false, reason: "user_not_found" } as const;

      const inOrg = orgMemberships.get(orgId)?.has(user.id) ?? false;
      const inRoomPeople =
        roomPersonEmails.get(orgId)?.has(user.email.trim().toLowerCase()) ?? false;
      if (!inOrg && !inRoomPeople) return { ok: false, reason: "user_not_in_org" } as const;

      const existing = ws.members.get(user.id);
      const membershipId = existing?.membershipId ?? newId();
      const created = !existing;
      ws.members.set(user.id, {
        membershipId,
        appUserId: user.id,
        email: user.email,
        displayName: user.displayName,
        role,
        joinedAt: existing?.joinedAt ?? now.toISOString(),
      });

      return {
        ok: true,
        member: {
          membership_id: membershipId,
          org_id: o.id,
          workspace_id: ws.workspaceId,
          app_user_id: user.id,
          email: user.email,
          display_name: user.displayName,
          role,
          created,
        },
      } as const;
    },

    async getAdminDataRoom({ orgId, dealId }) {
      const o = orgs.get(orgId);
      if (!o) return null;
      const ws = workspaces.get(orgId);
      const projects = ws ? (projectsByWs.get(ws.workspaceId) ?? []) : [];
      const conversations = ws ? (conversationsByWs.get(ws.workspaceId) ?? []) : [];
      const members: DataRoomMemberItem[] = ws
        ? [...ws.members.values()].map((m) => ({
            id: m.membershipId,
            user_id: m.appUserId,
            email: m.email,
            name: m.displayName,
            role: m.role,
            joined_at: m.joinedAt,
          }))
        : [];
      const documents = documentsByOrg.get(orgId) ?? [];
      const filteredItems = sortRoomItems(
        [...roomItems.values()].filter(
          (i) => i.org_id === orgId && (dealId ? i.deal_id === dealId : true),
        ),
      );
      const allowedItemIds = new Set(filteredItems.map((i) => i.id));
      const events = viewEvents
        .filter((e) => e.org_id === orgId && (dealId ? allowedItemIds.has(e.room_item_id) : true))
        .sort((a, b) => b.viewed_at.localeCompare(a.viewed_at));

      const payload: AdminDataRoomPayload = {
        org_id: o.id,
        org_name: o.name,
        shared_workspace: ws
          ? {
              org_id: o.id,
              org_name: o.name,
              workspace_id: ws.workspaceId,
              workspace_name: ws.workspaceName,
              workspace_url: `/w/${ws.workspaceId}`,
              staff_org_id: ws.staffOrgId,
              visibility: "open_to_organisation",
              usage_context: "external",
              effective_client_team_id: o.id,
              client_members_count: members.length,
              created_at: ws.createdAt,
            }
          : null,
        projects,
        conversations,
        members,
        documents,
        room_items: filteredItems,
        view_events: events,
        stats: computeDataRoomStats({
          projects,
          conversations,
          documents,
          roomItems: filteredItems,
          viewEvents: events,
        }),
      };
      return payload;
    },

    async createRoomItem(input) {
      assertDealInOrg(input.org_id, input.deal_id ?? null);
      assertTargetInSharedWorkspace(input.org_id, input.kind, input.target_id ?? null);
      const record: RoomItemRecord = {
        id: input.id ?? newId(),
        org_id: input.org_id,
        deal_id: input.deal_id ?? null,
        kind: input.kind,
        title: input.title,
        description: input.description ?? null,
        target_id: input.target_id ?? null,
        external_url: input.external_url ?? null,
        visible_to_client: input.visible_to_client ?? true,
        pinned: input.pinned ?? false,
        position: input.position ?? 0,
        view_count: 0,
        last_viewed_at: null,
        last_viewed_by_email: null,
        created_by: input.created_by ?? null,
        created_at: input.now.toISOString(),
      };
      roomItems.set(record.id, record);
      return record;
    },

    async updateRoomItem(orgId, itemId, patch) {
      const existing = roomItems.get(itemId);
      if (!existing || existing.org_id !== orgId) return null;
      if (patch.deal_id !== undefined) {
        assertDealInOrg(orgId, patch.deal_id);
      }
      if (patch.kind !== undefined || patch.target_id !== undefined) {
        const nextKind = patch.kind ?? existing.kind;
        const nextTargetId = patch.target_id !== undefined ? patch.target_id : existing.target_id;
        assertTargetInSharedWorkspace(orgId, nextKind, nextTargetId);
      }
      const updated: RoomItemRecord = {
        ...existing,
        ...(patch.deal_id !== undefined && { deal_id: patch.deal_id }),
        ...(patch.kind !== undefined && { kind: patch.kind }),
        ...(patch.title !== undefined && { title: patch.title }),
        ...(patch.description !== undefined && { description: patch.description }),
        ...(patch.target_id !== undefined && { target_id: patch.target_id }),
        ...(patch.external_url !== undefined && { external_url: patch.external_url }),
        ...(patch.visible_to_client !== undefined && {
          visible_to_client: patch.visible_to_client,
        }),
        ...(patch.pinned !== undefined && { pinned: patch.pinned }),
        ...(patch.position !== undefined && { position: patch.position }),
      };
      roomItems.set(itemId, updated);
      return updated;
    },

    async deleteRoomItem(orgId, itemId) {
      const existing = roomItems.get(itemId);
      if (!existing || existing.org_id !== orgId) return false;
      roomItems.delete(itemId);
      return true;
    },

    async getClientSharedRoom(orgId, _now, viewer) {
      const o = orgs.get(orgId);
      if (!o) return null;
      const ws = workspaces.get(orgId);
      const openable = Boolean(
        ws && (viewer?.isStaff || (viewer?.appUserId && ws.members.has(viewer.appUserId))),
      );
      const visibleItems = sortRoomItems(
        [...roomItems.values()].filter((i) => i.org_id === orgId && i.visible_to_client),
      ).map((i) => ({
        id: i.id,
        org_id: i.org_id,
        deal_id: i.deal_id,
        kind: i.kind,
        title: i.title,
        description: i.description,
        target_id: i.target_id,
        external_url: i.external_url,
        visible_to_client: true as const,
        pinned: i.pinned,
        position: i.position,
        view_count: i.view_count,
        created_at: i.created_at,
      }));
      const docs = (documentsByOrg.get(orgId) ?? []).filter((d) =>
        ["sent", "viewed", "signed"].includes(d.status),
      );
      const payload: ClientSharedRoomPayload = {
        org_id: o.id,
        org_name: o.name,
        shared_workspace: ws
          ? {
              workspace_id: ws.workspaceId,
              workspace_name: ws.workspaceName,
              workspace_url: openable ? `/w/${ws.workspaceId}` : null,
              openable,
              projects_count: (projectsByWs.get(ws.workspaceId) ?? []).length,
              conversations_count: (conversationsByWs.get(ws.workspaceId) ?? []).length,
              created_at: ws.createdAt,
            }
          : null,
        items: visibleItems,
        documents: docs,
      };
      return payload;
    },

    async resolveViewerEmail(who) {
      if (who.appUserId) {
        const u = users.get(who.appUserId);
        if (u) return u.email.toLowerCase();
      }
      return null;
    },

    async recordRoomItemView(input) {
      const existing = roomItems.get(input.item_id);
      if (!existing || existing.org_id !== input.org_id) return null;
      if (!input.allow_hidden && !existing.visible_to_client) return null;
      if (input.skip_tracking) {
        return { item: existing, event: null };
      }

      const email = input.viewer_email?.trim().toLowerCase() ?? null;
      const updated: RoomItemRecord = {
        ...existing,
        view_count: existing.view_count + 1,
        last_viewed_at: input.now.toISOString(),
        last_viewed_by_email: email ?? existing.last_viewed_by_email,
      };
      roomItems.set(existing.id, updated);

      const event: RoomViewEventRecord = {
        id: newId(),
        room_item_id: existing.id,
        item_title: existing.title,
        item_kind: existing.kind,
        org_id: input.org_id,
        viewer_email: email,
        viewer_user_id: input.viewer_user_id,
        duration_seconds: input.duration_seconds,
        viewed_at: input.now.toISOString(),
      };
      viewEvents.push(event);
      return { item: updated, event };
    },

    async listLinkedConversations() {
      return [];
    },

    async linkConversationToSharedWorkspace(input) {
      return {
        created: true,
        room_item: null,
        link: {
          id: newId(),
          project_id: input.targetProjectId ?? newId(),
          project_name: "Shared sales recordings",
          conversation_id: input.conversationId,
          conversation_title: "Sales call",
          participant_name: null,
          summary: null,
          source_project_id: newId(),
          source_project_name: "Sales meetings",
          linked_by: input.actor.appUserId,
          created_at: input.now.toISOString(),
        },
      };
    },

    async unlinkConversationFromSharedWorkspace() {
      return { unlinked: true, removed_links: 1, removed_room_items: 1 };
    },
  };

  return {
    storage,
    ensuredStaffAdmins,
    receivedStaffOrgIds,
    users,
    orgMemberships,
    billingAccountsByOrg,
  };
}

function createFakeAccess(): Access {
  return {
    async org(who: Signed, orgId: string) {
      if (orgId === ORG_UTRECHT && who.appUserId === CLIENT_ADMIN.appUserId) {
        return {
          orgId,
          role: "admin",
          permissions: new Set(["account:read"]),
        } as Awaited<ReturnType<Access["org"]>>;
      }
      if (
        orgId === ORG_UTRECHT &&
        (who.appUserId === CLIENT_MEMBER.appUserId || who.appUserId === CLIENT_NO_EMAIL.appUserId)
      ) {
        // Plain org member: active membership confirmed, lacks admin `account:read`.
        throw new ForbiddenError("access.forbidden", { message: "Forbidden" });
      }
      throw new NotFoundError("organisation.not_found", { message: "Organisation not found" });
    },
  } as unknown as Access;
}

function createTestApp(
  user: Signed | null,
  storage: SharedWorkspacesStorage,
  opts?: { staffOrgId?: string | null; omitStaffOrgId?: boolean },
) {
  const staffAudit = new MemoryStaffAudit();
  const app = new Hono<Env>();

  app.onError((err, c) => {
    if (err instanceof PlatformError) {
      return c.json(errorBody(err), err.status as 400);
    }
    return c.json({ error: { code: "internal", message: err.message } }, 500);
  });

  app.use("*", async (c, next) => {
    c.set("requestId", "req-test");
    if (user) {
      c.set("principal", user);
    }
    await next();
  });

  app.route(
    "/",
    createSharedWorkspacesRoutes({
      access: createFakeAccess(),
      staffAudit,
      storage,
      ...(opts?.omitStaffOrgId
        ? {}
        : { staffOrgId: opts && "staffOrgId" in opts ? opts.staffOrgId : STAFF_ORG_ID }),
      now: () => NOW,
    }),
  );

  return { app, staffAudit };
}

async function reqJson(app: Hono<Env>, path: string, init?: { method?: string; body?: unknown }) {
  const res = await app.request(path, {
    method: init?.method ?? "GET",
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

describe("shared-workspaces pure helpers", () => {
  test("sharedWorkspaceNameFor always uses lowercase dembrane x prefix and trims", () => {
    expect(sharedWorkspaceNameFor("Gemeente Utrecht")).toBe("dembrane x Gemeente Utrecht");
    expect(sharedWorkspaceNameFor("  Acme Corp  ")).toBe("dembrane x Acme Corp");
  });

  test("sortRoomItems places pinned first, then position asc, then created_at asc", () => {
    const sorted = sortRoomItems([
      { id: "a", pinned: false, position: 1, created_at: "2026-12-01T10:00:00.000Z" },
      { id: "b", pinned: true, position: 5, created_at: "2026-12-03T10:00:00.000Z" },
      { id: "c", pinned: true, position: 2, created_at: "2026-12-04T10:00:00.000Z" },
      { id: "d", pinned: false, position: 1, created_at: "2026-11-30T10:00:00.000Z" },
    ]);
    expect(sorted.map((x) => x.id)).toEqual(["c", "b", "d", "a"]);
  });

  test("computeDataRoomStats aggregates counts, unique viewers, durations, and latest view", () => {
    const roomItems: RoomItemRecord[] = [
      {
        id: "i1",
        org_id: ORG_UTRECHT,
        deal_id: null,
        kind: "link",
        title: "Security One-Pager",
        description: null,
        target_id: null,
        external_url: "https://example.com/security",
        visible_to_client: true,
        pinned: true,
        position: 0,
        view_count: 3,
        last_viewed_at: "2026-12-07T10:00:00.000Z",
        last_viewed_by_email: "alice@utrecht.nl",
        created_by: STAFF_USER.appUserId,
        created_at: "2026-12-01T00:00:00.000Z",
      },
      {
        id: "i2",
        org_id: ORG_UTRECHT,
        deal_id: null,
        kind: "checklist",
        title: "Internal Prep",
        description: null,
        target_id: null,
        external_url: null,
        visible_to_client: false,
        pinned: false,
        position: 1,
        view_count: 1,
        last_viewed_at: null,
        last_viewed_by_email: null,
        created_by: STAFF_USER.appUserId,
        created_at: "2026-12-02T00:00:00.000Z",
      },
    ];

    const viewEvents: RoomViewEventRecord[] = [
      {
        id: "e1",
        room_item_id: "i1",
        item_title: "Security One-Pager",
        item_kind: "link",
        org_id: ORG_UTRECHT,
        viewer_email: "Alice@Utrecht.nl",
        viewer_user_id: "u1",
        duration_seconds: 45,
        viewed_at: "2026-12-07T10:00:00.000Z",
      },
      {
        id: "e2",
        room_item_id: "i1",
        item_title: "Security One-Pager",
        item_kind: "link",
        org_id: ORG_UTRECHT,
        viewer_email: "alice@utrecht.nl",
        viewer_user_id: "u1",
        duration_seconds: 15,
        viewed_at: "2026-12-08T11:00:00.000Z",
      },
      {
        id: "e3",
        room_item_id: "i1",
        item_title: "Security One-Pager",
        item_kind: "link",
        org_id: ORG_UTRECHT,
        viewer_email: null,
        viewer_user_id: "u2",
        duration_seconds: 0,
        viewed_at: "2026-12-06T09:00:00.000Z",
      },
    ];

    const stats = computeDataRoomStats({
      projects: [],
      conversations: [],
      documents: [],
      roomItems,
      viewEvents,
    });

    expect(stats).toEqual({
      projects_count: 0,
      conversations_count: 0,
      documents_count: 0,
      room_items_count: 2,
      visible_room_items_count: 1,
      pinned_items_count: 1,
      total_views: 4,
      unique_viewers_count: 2,
      total_duration_seconds: 60,
      last_viewed_at: "2026-12-08T11:00:00.000Z",
      last_viewed_by_email: "alice@utrecht.nl",
    });
  });
});

describe("shared-workspaces admin routes & RBAC", () => {
  test("rejects unauthenticated, non-staff, and wrong staff policy callers", async () => {
    const { storage } = createMemorySharedWorkspacesStorage();

    const unauth = createTestApp(null, storage);
    expect((await reqJson(unauth.app, "/api/v2/admin/shared-workspaces")).status).toBe(401);

    const customer = createTestApp(CLIENT_ADMIN, storage);
    expect((await reqJson(customer.app, "/api/v2/admin/shared-workspaces")).status).toBe(403);

    const support = createTestApp(STAFF_SUPPORT_ONLY, storage);
    expect((await reqJson(support.app, "/api/v2/admin/shared-workspaces")).status).toBe(403);
    expect(
      (
        await reqJson(support.app, `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`, {
          method: "POST",
          body: { auto_invite_org_admins: true },
        })
      ).status,
    ).toBe(403);
  });

  test("lists, provisions idempotently, invites members, and serves both data-room and shared-workspace detail routes", async () => {
    const { storage, ensuredStaffAdmins } = createMemorySharedWorkspacesStorage();
    const { app, staffAudit } = createTestApp(STAFF_ACCOUNTS, storage);

    // Initially empty when include_unprovisioned is false — GET MUST NOT mutate staff memberships
    const emptyList = await reqJson(app, "/api/v2/admin/shared-workspaces");
    expect(emptyList.status).toBe(200);
    expect(emptyList.json.total).toBe(0);
    expect(ensuredStaffAdmins).toEqual([]);

    // With include_unprovisioned=true, returns both orgs as unprovisioned
    const allList = await reqJson(
      app,
      "/api/v2/admin/shared-workspaces?include_unprovisioned=true",
    );
    expect(allList.status).toBe(200);
    expect(allList.json.total).toBe(2);
    expect(ensuredStaffAdmins).toEqual([]);

    // Provision Utrecht with auto_invite_org_admins=true
    const prov1 = await reqJson(app, `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`, {
      method: "POST",
      body: { auto_invite_org_admins: true },
    });
    expect(prov1.status).toBe(200);
    expect(prov1.json.created).toBe(true);
    expect(prov1.json.workspace_name).toBe("dembrane x Gemeente Utrecht");
    expect(prov1.json.invited_client_admins_count).toBe(1);
    expect(prov1.json.client_members_count).toBe(1);

    // Re-provisioning is idempotent
    const prov2 = await reqJson(app, `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`, {
      method: "POST",
      body: { auto_invite_org_admins: true },
    });
    expect(prov2.status).toBe(200);
    expect(prov2.json.created).toBe(false);
    expect(prov2.json.workspace_id).toBe(prov1.json.workspace_id);
    expect(prov2.json.invited_client_admins_count).toBe(0);

    // Invite a second client member by email
    const addMember = await reqJson(
      app,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace/members`,
      {
        method: "POST",
        body: { email: "member@utrecht.nl", role: "member" },
      },
    );
    expect(addMember.status).toBe(200);
    expect(addMember.json.role).toBe("member");
    expect(addMember.json.created).toBe(true);

    // Member validation errors & 404 cases
    const missingIdentifier = await reqJson(
      app,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace/members`,
      { method: "POST", body: { role: "observer" } },
    );
    expect(missingIdentifier.status).toBe(400);

    const unprovisionedOrgMember = await reqJson(
      app,
      `/api/v2/admin/orgs/${ORG_DELFT}/shared-workspace/members`,
      { method: "POST", body: { email: "member@utrecht.nl" } },
    );
    expect(unprovisionedOrgMember.status).toBe(404);

    const unknownUserMember = await reqJson(
      app,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace/members`,
      { method: "POST", body: { email: "nobody@utrecht.nl" } },
    );
    expect(unknownUserMember.status).toBe(404);

    // Provisioned list reflects observer_count & client_members_count
    const provisionedList = await reqJson(app, "/api/v2/admin/shared-workspaces");
    expect(provisionedList.status).toBe(200);
    expect(provisionedList.json.total).toBe(1);
    const firstRow = (provisionedList.json.workspaces as SharedWorkspaceListItem[])[0];
    expect(firstRow?.client_members_count).toBe(2);
    expect(firstRow?.observer_count).toBe(2);

    // Both GET /data-room and frontend alias GET /shared-workspace return the full detail payload
    const dataRoom = await reqJson(app, `/api/v2/admin/orgs/${ORG_UTRECHT}/data-room`);
    const sharedWsDetail = await reqJson(app, `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`);
    expect(dataRoom.status).toBe(200);
    expect(sharedWsDetail.status).toBe(200);
    expect(sharedWsDetail.json).toEqual(dataRoom.json);
    expect((sharedWsDetail.json.members as DataRoomMemberItem[]).length).toBe(2);

    // Invalid deal_id returns 400
    const badDeal = await reqJson(
      app,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace?deal_id=not-a-uuid`,
    );
    expect(badDeal.status).toBe(400);

    // Missing org returns 404
    expect((await reqJson(app, `/api/v2/admin/orgs/${ORG_MISSING}/shared-workspace`)).status).toBe(
      404,
    );

    // Staff actions are audited
    expect(staffAudit.entries.some((e) => e.action === "staff.shared_workspaces.provision")).toBe(
      true,
    );
    expect(staffAudit.entries.some((e) => e.action === "staff.shared_workspaces.member_add")).toBe(
      true,
    );
  });

  test("supports room-item CRUD via both /data-room/items and frontend /room-items routes", async () => {
    const { storage } = createMemorySharedWorkspacesStorage();
    const { app } = createTestApp(STAFF_USER, storage);

    // Create via /data-room/items
    const createdA = await reqJson(app, `/api/v2/admin/orgs/${ORG_UTRECHT}/data-room/items`, {
      method: "POST",
      body: {
        deal_id: DEAL_A,
        kind: "link",
        title: "Security Architecture",
        external_url: "https://dembrane.com/security",
        visible_to_client: true,
        pinned: true,
        position: 1,
      },
    });
    expect(createdA.status).toBe(201);
    const itemAId = createdA.json.id as string;

    // Create via frontend alias /room-items
    const createdB = await reqJson(app, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: {
        deal_id: DEAL_B,
        kind: "checklist",
        title: "Internal Notes",
        visible_to_client: false,
        position: 2,
      },
    });
    expect(createdB.status).toBe(201);
    const itemBId = createdB.json.id as string;

    // Filter by deal_id on GET /shared-workspace
    const dealARoom = await reqJson(
      app,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace?deal_id=${DEAL_A}`,
    );
    expect(dealARoom.status).toBe(200);
    expect((dealARoom.json.room_items as RoomItemRecord[]).map((i) => i.id)).toEqual([itemAId]);

    // Patch via frontend alias /room-items/:item_id
    const patched = await reqJson(app, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items/${itemBId}`, {
      method: "PATCH",
      body: { title: "Updated Checklist", visible_to_client: true },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.title).toBe("Updated Checklist");
    expect(patched.json.visible_to_client).toBe(true);

    // Empty patch returns 400
    const emptyPatch = await reqJson(
      app,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/data-room/items/${itemBId}`,
      { method: "PATCH", body: {} },
    );
    expect(emptyPatch.status).toBe(400);

    // Delete via frontend alias /room-items/:item_id
    const deleted = await reqJson(app, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items/${itemBId}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(200);
    expect(deleted.json).toEqual({ status: "ok", id: itemBId });

    // Deleting again returns 404
    const deletedAgain = await reqJson(
      app,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/data-room/items/${itemBId}`,
      { method: "DELETE" },
    );
    expect(deletedAgain.status).toBe(404);
  });
});

describe("client shared-room routes & view telemetry", () => {
  test("allows org admins, plain org members, and staff while hiding non-visible items and drafts", async () => {
    const { storage } = createMemorySharedWorkspacesStorage();
    const staffApp = createTestApp(STAFF_USER, storage).app;

    await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`, {
      method: "POST",
      body: { auto_invite_org_admins: true },
    });

    const visibleItem = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: {
        kind: "link",
        title: "Pilot Deck",
        external_url: "https://dembrane.com/deck",
        visible_to_client: true,
        pinned: true,
      },
    });
    const visibleItemId = visibleItem.json.id as string;

    const hiddenItem = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: {
        kind: "checklist",
        title: "Staff Only Prep",
        visible_to_client: false,
      },
    });
    const hiddenItemId = hiddenItem.json.id as string;

    // Outsider gets 404
    const outsiderApp = createTestApp(OUTSIDER_USER, storage).app;
    expect((await reqJson(outsiderApp, `/api/v2/orgs/${ORG_UTRECHT}/shared-room`)).status).toBe(
      404,
    );

    // Document room item (commercial offer/DPA) is visible to account admins, hidden from plain members
    const docRoomItem = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: {
        kind: "document",
        title: "Enterprise Offer 2026-001",
        target_id: DOC_1,
        visible_to_client: true,
      },
    });
    expect(docRoomItem.status).toBe(201);
    const docRoomItemId = docRoomItem.json.id as string;

    // Cross-org / unknown deal_id or document target_id rejected with 400
    expect(
      (
        await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
          method: "POST",
          body: {
            kind: "link",
            title: "Cross-org deal item",
            deal_id: "70000000-0000-4000-8000-000000000002",
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
          method: "POST",
          body: {
            kind: "document",
            title: "Unknown doc item",
            target_id: "99999999-0000-4000-8000-000000000099",
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items/${visibleItemId}`, {
          method: "PATCH",
          body: { deal_id: "70000000-0000-4000-8000-000000000002" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items/${docRoomItemId}`, {
          method: "PATCH",
          body: { target_id: "99999999-0000-4000-8000-000000000099" },
        })
      ).status,
    ).toBe(400);

    // Plain org member (where access.org throws access.forbidden) IS allowed to read shared room
    const memberApp = createTestApp(CLIENT_MEMBER, storage).app;
    const roomRes = await reqJson(memberApp, `/api/v2/orgs/${ORG_UTRECHT}/shared-room`);
    expect(roomRes.status).toBe(200);
    expect((roomRes.json.items as RoomItemRecord[]).map((i) => i.id)).toEqual([visibleItemId]);
    // A plain member never sees the offers and DPA (neither documents nor document room items).
    expect(roomRes.json.documents).toEqual([]);
    // An admin sees sent, viewed and signed documents and document room items.
    const clientAdminRoom = await reqJson(
      createTestApp(CLIENT_ADMIN, storage).app,
      `/api/v2/orgs/${ORG_UTRECHT}/shared-room`,
    );
    expect((clientAdminRoom.json.documents as DataRoomDocumentItem[]).map((d) => d.id)).toEqual([
      DOC_1,
    ]);
    expect((clientAdminRoom.json.items as RoomItemRecord[]).map((i) => i.id)).toContain(
      docRoomItemId,
    );

    // Recording a view on a visible item increments count and resolves viewer email
    const viewRes = await reqJson(
      memberApp,
      `/api/v2/orgs/${ORG_UTRECHT}/shared-room/items/${visibleItemId}/view`,
      { method: "POST", body: { duration_seconds: 90 } },
    );
    expect(viewRes.status).toBe(200);
    expect((viewRes.json.item as RoomItemRecord).view_count).toBe(1);
    expect((viewRes.json.event as RoomViewEventRecord).viewer_email).toBe("member@utrecht.nl");
    expect((viewRes.json.event as RoomViewEventRecord).duration_seconds).toBe(90);

    // Recording a view on a hidden item returns 404
    const hiddenViewRes = await reqJson(
      memberApp,
      `/api/v2/orgs/${ORG_UTRECHT}/shared-room/items/${hiddenItemId}/view`,
      { method: "POST", body: { duration_seconds: 10 } },
    );
    expect(hiddenViewRes.status).toBe(404);

    // Admin data-room reflects the recorded view event and stats
    const adminRoom = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/data-room`);
    expect(adminRoom.status).toBe(200);
    expect((adminRoom.json.stats as { total_views: number }).total_views).toBe(1);
    expect(
      (adminRoom.json.stats as { total_duration_seconds: number }).total_duration_seconds,
    ).toBe(90);
  });

  test("threads configured staffOrgId and respects explicit null without leaking env", async () => {
    const customStaffOrgId = "99999999-0000-4000-8000-000000000001";
    const { storage, receivedStaffOrgIds } = createMemorySharedWorkspacesStorage();

    const withCustom = createTestApp(STAFF_ACCOUNTS, storage, { staffOrgId: customStaffOrgId }).app;
    const resCustom = await reqJson(
      withCustom,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`,
      { method: "POST", body: { auto_invite_org_admins: false } },
    );
    expect(resCustom.status).toBe(200);
    expect(resCustom.json.staff_org_id).toBe(customStaffOrgId);
    expect(receivedStaffOrgIds).toContain(customStaffOrgId);

    const prevEnv = process.env.STAFF_ORG_ID;
    process.env.STAFF_ORG_ID = "88888888-0000-4000-8000-000000000001";
    try {
      const { storage: storageNull, receivedStaffOrgIds: nullIds } =
        createMemorySharedWorkspacesStorage();
      const withNull = createTestApp(STAFF_ACCOUNTS, storageNull, { staffOrgId: null }).app;
      const listRes = await reqJson(withNull, "/api/v2/admin/shared-workspaces");
      expect(listRes.status).toBe(200);
      expect(nullIds).toEqual([null]);

      // Even when deps.staffOrgId is omitted, process.env.STAFF_ORG_ID is ignored
      const { storage: storageOmitted, receivedStaffOrgIds: omittedIds } =
        createMemorySharedWorkspacesStorage();
      const withOmitted = createTestApp(STAFF_ACCOUNTS, storageOmitted, {
        omitStaffOrgId: true,
      }).app;
      const omittedRes = await reqJson(withOmitted, "/api/v2/admin/shared-workspaces");
      expect(omittedRes.status).toBe(200);
      expect(omittedIds).toEqual([null]);
    } finally {
      if (prevEnv === undefined) delete process.env.STAFF_ORG_ID;
      else process.env.STAFF_ORG_ID = prevEnv;
    }
  });

  test("Fable 5.2 security & contract checks: no GET side effects, join-staff, http/https external_url, clean customer view & staff preview, org affiliation check", async () => {
    const { storage, ensuredStaffAdmins } = createMemorySharedWorkspacesStorage();
    const { app: staffApp, staffAudit } = createTestApp(STAFF_ACCOUNTS, storage);

    // Provision Utrecht
    const prov = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`, {
      method: "POST",
      body: { auto_invite_org_admins: false },
    });
    expect(prov.status).toBe(200);
    expect(prov.json.visibility).toBe("private");

    // GET /shared-workspaces, /data-room, /shared-workspace perform zero membership mutations
    expect((await reqJson(staffApp, "/api/v2/admin/shared-workspaces")).status).toBe(200);
    expect((await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/data-room`)).status).toBe(
      200,
    );
    expect(
      (await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`)).status,
    ).toBe(200);
    expect(ensuredStaffAdmins).toEqual([]);

    // Explicit audited POST /join-staff grants access
    const joinRes = await reqJson(
      staffApp,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace/join-staff`,
      { method: "POST" },
    );
    expect(joinRes.status).toBe(200);
    expect(ensuredStaffAdmins).toEqual([STAFF_ACCOUNTS.appUserId!]);
    expect(staffAudit.entries.some((e) => e.action === "staff.shared_workspaces.join_staff")).toBe(
      true,
    );

    // #11: Reject adding an outsider from an unrelated org with 400 (request.invalid)
    const outsiderAdd = await reqJson(
      staffApp,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace/members`,
      {
        method: "POST",
        body: { app_user_id: OUTSIDER_USER.appUserId, role: "observer" },
      },
    );
    expect(outsiderAdd.status).toBe(400);
    expect(outsiderAdd.json.code).toBe("request.invalid");

    // #9: Reject non-http(s) external_url on POST and PATCH room items
    for (const badUrl of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
    ]) {
      const badCreate = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
        method: "POST",
        body: { kind: "link", title: "Bad link", external_url: badUrl },
      });
      expect(badCreate.status).toBe(422);
    }

    const validItem = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: {
        kind: "link",
        title: "Security One-Pager",
        external_url: "https://example.test/security",
        visible_to_client: true,
      },
    });
    expect(validItem.status).toBe(201);
    const itemId = validItem.json.id as string;

    const badPatch = await reqJson(
      staffApp,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items/${itemId}`,
      {
        method: "PATCH",
        body: { external_url: "javascript:void(0)" },
      },
    );
    expect(badPatch.status).toBe(422);

    // #10: Customer view omits staff-only fields (created_by, last_viewed_at, last_viewed_by_email)
    const memberApp = createTestApp(CLIENT_MEMBER, storage).app;
    const customerView = await reqJson(
      memberApp,
      `/api/v2/orgs/${ORG_UTRECHT}/shared-room/items/${itemId}/view`,
      { method: "POST", body: { duration_seconds: 45 } },
    );
    expect(customerView.status).toBe(200);
    const returnedItem = customerView.json.item as Record<string, unknown>;
    expect(returnedItem.view_count).toBe(1);
    expect("created_by" in returnedItem).toBe(false);
    expect("last_viewed_at" in returnedItem).toBe(false);
    expect("last_viewed_by_email" in returnedItem).toBe(false);

    // #10: Staff previewing skips incrementing view_count and inserting account_room_view_event
    const staffView = await reqJson(
      staffApp,
      `/api/v2/orgs/${ORG_UTRECHT}/shared-room/items/${itemId}/view`,
      { method: "POST", body: { duration_seconds: 120 } },
    );
    expect(staffView.status).toBe(200);
    expect((staffView.json.item as Record<string, unknown>).view_count).toBe(1);
    expect(staffView.json.event).toBeNull();

    const adminRoomAfter = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/data-room`);
    expect(adminRoomAfter.status).toBe(200);
    expect((adminRoomAfter.json.stats as { total_views: number }).total_views).toBe(1);
    expect((adminRoomAfter.json.view_events as unknown[]).length).toBe(1);
  });

  test("rejects cross-workspace or unprovisioned project and conversation room-item targets on create and update", async () => {
    const { storage } = createMemorySharedWorkspacesStorage();
    const staffApp = createTestApp(STAFF_USER, storage).app;
    const foreignProjectId = "55555555-0000-4000-8000-000000000099";
    const foreignConvId = "66666666-0000-4000-8000-000000000099";

    // Before provisioning, linking a project target_id fails with 400
    const beforeProv = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: { kind: "project", title: "Too early", target_id: PROJECT_1 },
    });
    expect(beforeProv.status).toBe(400);

    // Provision Utrecht shared workspace (contains PROJECT_1 and CONV_1)
    const prov = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`, {
      method: "POST",
      body: { auto_invite_org_admins: false },
    });
    expect(prov.status).toBe(200);

    // Cross-workspace project and conversation targets are rejected with 400
    const badProject = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: { kind: "project", title: "Foreign Project", target_id: foreignProjectId },
    });
    expect(badProject.status).toBe(400);

    const badConv = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: { kind: "conversation", title: "Foreign Call", target_id: foreignConvId },
    });
    expect(badConv.status).toBe(400);

    // Same-workspace project and conversation targets succeed
    const goodProject = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: { kind: "project", title: "Discovery Sprint", target_id: PROJECT_1 },
    });
    expect(goodProject.status).toBe(201);
    const projectItemId = goodProject.json.id as string;

    const goodConv = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: { kind: "conversation", title: "Kickoff Call", target_id: CONV_1 },
    });
    expect(goodConv.status).toBe(201);

    // Updating a room item to a cross-workspace target_id is also rejected with 400
    const badPatch = await reqJson(
      staffApp,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items/${projectItemId}`,
      {
        method: "PATCH",
        body: { target_id: foreignProjectId },
      },
    );
    expect(badPatch.status).toBe(400);

    // Changing kind from link -> conversation with a foreign target_id is rejected with 400
    const linkItem = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: { kind: "link", title: "Deck", external_url: "https://dembrane.com/deck" },
    });
    expect(linkItem.status).toBe(201);
    const badKindPatch = await reqJson(
      staffApp,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items/${linkItem.json.id as string}`,
      {
        method: "PATCH",
        body: { kind: "conversation", target_id: foreignConvId },
      },
    );
    expect(badKindPatch.status).toBe(400);
  });

  test("ignores spoofed viewer_email in view request body and always uses authenticated caller email", async () => {
    const { storage } = createMemorySharedWorkspacesStorage();
    const staffApp = createTestApp(STAFF_USER, storage).app;

    const item = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/room-items`, {
      method: "POST",
      body: {
        kind: "link",
        title: "Security Overview",
        external_url: "https://dembrane.com/security",
      },
    });
    const itemId = item.json.id as string;

    // Caller with authenticated email sends spoofed viewer_email in body -> ignored
    const memberApp = createTestApp(CLIENT_MEMBER, storage).app;
    const spoofWithEmail = await reqJson(
      memberApp,
      `/api/v2/orgs/${ORG_UTRECHT}/shared-room/items/${itemId}/view`,
      {
        method: "POST",
        body: { viewer_email: "ceo@utrecht.nl", duration_seconds: 30 },
      },
    );
    expect(spoofWithEmail.status).toBe(200);
    expect((spoofWithEmail.json.event as RoomViewEventRecord).viewer_email).toBe(
      "member@utrecht.nl",
    );

    // Caller with no email in auth/app_user sends spoofed viewer_email -> stays null, never spoofed
    const noEmailApp = createTestApp(CLIENT_NO_EMAIL, storage).app;
    const spoofNoEmail = await reqJson(
      noEmailApp,
      `/api/v2/orgs/${ORG_UTRECHT}/shared-room/items/${itemId}/view`,
      {
        method: "POST",
        body: { viewer_email: "impersonated@utrecht.nl", duration_seconds: 15 },
      },
    );
    expect(spoofNoEmail.status).toBe(200);
    expect((spoofNoEmail.json.event as RoomViewEventRecord).viewer_email).toBeNull();
  });

  test("gates workspace_url and openable on actual workspace membership or staff status", async () => {
    const { storage } = createMemorySharedWorkspacesStorage();
    const staffApp = createTestApp(STAFF_USER, storage).app;

    // Provision Utrecht and invite only org admins (CLIENT_ADMIN), NOT plain CLIENT_MEMBER
    const prov = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`, {
      method: "POST",
      body: { auto_invite_org_admins: true },
    });
    expect(prov.status).toBe(200);
    const workspaceId = prov.json.workspace_id as string;

    // Plain org member without workspace_membership gets openable: false and workspace_url: null
    const memberApp = createTestApp(CLIENT_MEMBER, storage).app;
    const memberRoomBefore = await reqJson(memberApp, `/api/v2/orgs/${ORG_UTRECHT}/shared-room`);
    expect(memberRoomBefore.status).toBe(200);
    const memberWsBefore = memberRoomBefore.json.shared_workspace as ClientSharedWorkspaceLink;
    expect(memberWsBefore.openable).toBe(false);
    expect(memberWsBefore.workspace_url).toBeNull();

    // Org admin WITH workspace_membership gets openable: true and /w/<id>
    const adminApp = createTestApp(CLIENT_ADMIN, storage).app;
    const adminRoom = await reqJson(adminApp, `/api/v2/orgs/${ORG_UTRECHT}/shared-room`);
    expect(adminRoom.status).toBe(200);
    const adminWs = adminRoom.json.shared_workspace as ClientSharedWorkspaceLink;
    expect(adminWs.openable).toBe(true);
    expect(adminWs.workspace_url).toBe(`/w/${workspaceId}`);

    // Staff gets openable: true and /w/<id>
    const staffRoom = await reqJson(staffApp, `/api/v2/orgs/${ORG_UTRECHT}/shared-room`);
    expect(staffRoom.status).toBe(200);
    const staffWs = staffRoom.json.shared_workspace as ClientSharedWorkspaceLink;
    expect(staffWs.openable).toBe(true);
    expect(staffWs.workspace_url).toBe(`/w/${workspaceId}`);

    // Once plain org member is invited to the shared workspace, workspace_url becomes openable
    const inviteRes = await reqJson(
      staffApp,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace/members`,
      { method: "POST", body: { email: "member@utrecht.nl", role: "observer" } },
    );
    expect(inviteRes.status).toBe(200);

    const memberRoomAfter = await reqJson(memberApp, `/api/v2/orgs/${ORG_UTRECHT}/shared-room`);
    expect(memberRoomAfter.status).toBe(200);
    const memberWsAfter = memberRoomAfter.json.shared_workspace as ClientSharedWorkspaceLink;
    expect(memberWsAfter.openable).toBe(true);
    expect(memberWsAfter.workspace_url).toBe(`/w/${workspaceId}`);
  });

  test("adds members via case-insensitive email lookup, rejects deleted users, and ensures host org billing account", async () => {
    const customStaffOrgId = "99999999-0000-4000-8000-000000000055";
    const { storage, users, orgMemberships, billingAccountsByOrg } =
      createMemorySharedWorkspacesStorage();
    const deletedUserId = "10000000-0000-4000-8000-000000000077";
    users.set(deletedUserId, {
      id: deletedUserId,
      directusUserId: "20000000-0000-4000-8000-000000000077",
      email: "Former.Employee@Utrecht.NL",
      displayName: "Former Employee",
      deleted: true,
    });
    orgMemberships.get(ORG_UTRECHT)?.add(deletedUserId);

    const staffApp = createTestApp(STAFF_USER, storage, { staffOrgId: customStaffOrgId }).app;

    expect(billingAccountsByOrg.has(customStaffOrgId)).toBe(false);
    const provRes = await reqJson(staffApp, `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace`, {
      method: "POST",
      body: { auto_invite_org_admins: false },
    });
    expect(provRes.status).toBe(200);
    expect(billingAccountsByOrg.has(customStaffOrgId)).toBe(true);

    // Mixed-case stored email ("Member@Utrecht.NL") looked up with uppercase query
    const upperEmailRes = await reqJson(
      staffApp,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace/members`,
      { method: "POST", body: { email: "MEMBER@UTRECHT.NL", role: "observer" } },
    );
    expect(upperEmailRes.status).toBe(200);
    expect(upperEmailRes.json.app_user_id).toBe(CLIENT_MEMBER.appUserId!);

    // Deleted / suspended user is excluded
    const deletedEmailRes = await reqJson(
      staffApp,
      `/api/v2/admin/orgs/${ORG_UTRECHT}/shared-workspace/members`,
      { method: "POST", body: { email: "former.employee@utrecht.nl", role: "observer" } },
    );
    expect(deletedEmailRes.status).toBe(404);
  });
});

const runDb = admin ? describe : describe.skip;
const SHARED_WS_DB = `accounts_shared_ws_${process.pid}`;

runDb("sharedWorkspacesStorage SQL invariants against Postgres", () => {
  test("ensures billing_account on existing STAFF_ORG_ID lacking one and matches active app_user case-insensitively", async () => {
    const url = await freshDatabase(SHARED_WS_DB);
    const { db, close } = createDb({ url, poolMax: 4 });
    try {
      const storage = sharedWorkspacesStorage(db as Db);
      const staffOrgId = newId();
      const clientOrgId = newId();
      const staffDirId = newId();
      const staffAppId = newId();
      const activeDirId = newId();
      const activeAppId = newId();
      const suspendedDirId = newId();
      const suspendedAppId = newId();

      // Existing STAFF_ORG_ID and client org WITHOUT any billing_account rows
      await db.insert(schema.org).values([
        { id: staffOrgId, name: "dembrane internal" },
        { id: clientOrgId, name: "Gemeente Zwolle" },
      ]);
      await db.insert(schema.directus_users).values([
        { id: staffDirId, email: "staff@dembrane.com", status: "active" },
        { id: activeDirId, email: "Sanne.DeVries@Zwolle.NL", status: "active" },
        { id: suspendedDirId, email: "Deleted.User@Zwolle.NL", status: "suspended" },
      ]);
      await db.insert(schema.auth_user).values([
        { id: activeDirId, email: "Sanne.DeVries@Zwolle.NL", emailVerified: true, name: "Sanne" },
        {
          id: suspendedDirId,
          email: "deleted.user@zwolle.nl",
          emailVerified: true,
          name: "Former member",
        },
      ]);
      await db.insert(schema.app_user).values([
        { id: staffAppId, directus_user_id: staffDirId, email: "staff@dembrane.com" },
        { id: activeAppId, directus_user_id: activeDirId, email: "Sanne.DeVries@Zwolle.NL" },
        { id: suspendedAppId, directus_user_id: suspendedDirId, email: "Deleted.User@Zwolle.NL" },
      ]);
      await db.insert(schema.org_membership).values([
        { id: newId(), org_id: clientOrgId, user_id: activeAppId, role: "member" },
        { id: newId(), org_id: clientOrgId, user_id: suspendedAppId, role: "member" },
      ]);

      await db.insert(schema.staff_policy_grant).values({
        id: newId(),
        appUserId: staffAppId,
        policy: "staff:accounts",
        reason: "Fixture for shared workspace access",
      });
      const provisioned = await storage.provisionSharedWorkspace({
        orgId: clientOrgId,
        staffAppUserId: staffAppId,
        autoInviteOrgAdmins: false,
        configuredStaffOrgId: staffOrgId,
        now: new Date("2026-12-08T12:00:00.000Z"),
      });
      expect(provisioned).not.toBeNull();
      expect(provisioned?.staff_org_id).toBe(staffOrgId);

      const billingRows = await db
        .select({ id: schema.billing_account.id })
        .from(schema.billing_account)
        .where(eq(schema.billing_account.org_id, staffOrgId));
      expect(billingRows).toHaveLength(1);

      // Delete the billing_account of an existing host org, then provision a second client org
      const secondClientOrgId = newId();
      await db.insert(schema.org).values({ id: secondClientOrgId, name: "Gemeente Deventer" });
      await db
        .update(schema.billing_account)
        .set({ deleted_at: "2026-12-08T12:05:00.000Z" })
        .where(eq(schema.billing_account.org_id, staffOrgId));

      const provisionedSecond = await storage.provisionSharedWorkspace({
        orgId: secondClientOrgId,
        staffAppUserId: null,
        autoInviteOrgAdmins: false,
        configuredStaffOrgId: null,
        now: new Date("2026-12-08T12:10:00.000Z"),
      });
      expect(provisionedSecond).not.toBeNull();

      // Case-insensitive active user lookup succeeds
      const addedActive = await storage.addSharedWorkspaceMember({
        orgId: clientOrgId,
        email: "sanne.devries@zwolle.nl",
        role: "observer",
        now: new Date("2026-12-08T12:15:00.000Z"),
      });
      expect(addedActive.ok).toBe(true);

      // A room contact never authorises a different account. Changing an editable
      // profile email does not change whose verified address the invitation names.
      const outsiderDir = newId(),
        outsider = newId(),
        rp = newId();
      await db
        .insert(schema.directus_users)
        .values({ id: outsiderDir, status: "active", email: "outside@example.test" });
      await db.insert(schema.auth_user).values({
        id: outsiderDir,
        email: "outside@example.test",
        emailVerified: true,
        name: "Outside",
      });
      await db
        .insert(schema.app_user)
        .values({ id: outsider, directus_user_id: outsiderDir, email: "customer@example.test" });
      await db.insert(schema.account_room_person).values({
        id: rp,
        orgId: clientOrgId,
        email: "customer@example.test",
        name: "Customer",
        appUserId: activeAppId,
        accessGrantedAt: new Date(),
      });
      const addOutside = (email?: string) =>
        storage.addSharedWorkspaceMember({
          orgId: clientOrgId,
          appUserId: outsider,
          ...(email && { email }),
          role: "observer",
          now: new Date(),
        });
      expect((await addOutside("customer@example.test")).ok).toBe(false);
      expect((await addOutside()).ok).toBe(false);
      await db
        .update(schema.account_room_person)
        .set({ email: "outside@example.test" })
        .where(eq(schema.account_room_person.id, rp));
      expect((await addOutside()).ok).toBe(false);
      await db
        .update(schema.account_room_person)
        .set({ appUserId: null, accessGrantedAt: null })
        .where(eq(schema.account_room_person.id, rp));
      expect((await addOutside()).ok).toBe(false);
      expect(
        await db
          .select()
          .from(schema.workspace_membership)
          .where(eq(schema.workspace_membership.user_id, outsider)),
      ).toHaveLength(0);

      // Suspended/deleted user is rejected with user_not_found
      const addedSuspended = await storage.addSharedWorkspaceMember({
        orgId: clientOrgId,
        email: "deleted.user@zwolle.nl",
        role: "observer",
        now: new Date("2026-12-08T12:15:00.000Z"),
      });
      expect(addedSuspended).toEqual({ ok: false, reason: "user_not_found" });

      // Member whose email lives only on auth_user (app_user.email is null) still resolves email in getAdminDataRoom
      const authOnlyDirId = newId();
      const authOnlyAppId = newId();
      await db.insert(schema.directus_users).values({
        id: authOnlyDirId,
        email: "authonly@zwolle.nl",
        status: "active",
      });
      await db.insert(schema.auth_user).values({
        id: authOnlyDirId,
        email: "authonly@zwolle.nl",
        name: "Auth Only Observer",
      });
      await db.insert(schema.app_user).values({
        id: authOnlyAppId,
        directus_user_id: authOnlyDirId,
        email: null,
        display_name: null,
      });
      await db.insert(schema.org_membership).values({
        id: newId(),
        org_id: clientOrgId,
        user_id: authOnlyAppId,
        role: "member",
      });
      await storage.addSharedWorkspaceMember({
        orgId: clientOrgId,
        appUserId: authOnlyAppId,
        role: "observer",
        now: new Date("2026-12-08T12:16:00.000Z"),
      });

      // Validate deal_id and document target_id org ownership + deal-scoped view_events
      const dealA = newId();
      const dealB = newId();
      const otherOrgDeal = newId();
      const docSameOrg = newId();
      const docOtherOrg = newId();
      await db.insert(schema.account_deal).values([
        { id: dealA, orgId: clientOrgId, name: "Zwolle Deal A" },
        { id: dealB, orgId: clientOrgId, name: "Zwolle Deal B" },
        { id: otherOrgDeal, orgId: secondClientOrgId, name: "Deventer Deal" },
      ]);
      await db.insert(schema.account_document).values([
        { id: docSameOrg, orgId: clientOrgId, kind: "offer", title: "Zwolle Offer", body: "Offer" },
        {
          id: docOtherOrg,
          orgId: secondClientOrgId,
          kind: "offer",
          title: "Deventer Offer",
          body: "Offer",
        },
      ]);

      await expect(
        storage.createRoomItem({
          org_id: clientOrgId,
          deal_id: otherOrgDeal,
          kind: "link",
          title: "Wrong Deal Item",
          now: new Date("2026-12-08T12:20:00.000Z"),
        }),
      ).rejects.toBeInstanceOf(BadRequestError);

      await expect(
        storage.createRoomItem({
          org_id: clientOrgId,
          kind: "document",
          target_id: docOtherOrg,
          title: "Wrong Org Document",
          now: new Date("2026-12-08T12:20:00.000Z"),
        }),
      ).rejects.toBeInstanceOf(BadRequestError);

      const itemA = await storage.createRoomItem({
        org_id: clientOrgId,
        deal_id: dealA,
        kind: "document",
        target_id: docSameOrg,
        title: "Deal A Offer Item",
        now: new Date("2026-12-08T12:21:00.000Z"),
      });
      const itemB = await storage.createRoomItem({
        org_id: clientOrgId,
        deal_id: dealB,
        kind: "link",
        title: "Deal B Link Item",
        now: new Date("2026-12-08T12:22:00.000Z"),
      });

      await expect(
        storage.updateRoomItem(clientOrgId, itemB.id, { deal_id: otherOrgDeal }),
      ).rejects.toBeInstanceOf(BadRequestError);
      await expect(
        storage.updateRoomItem(clientOrgId, itemA.id, { target_id: docOtherOrg }),
      ).rejects.toBeInstanceOf(BadRequestError);

      await storage.recordRoomItemView({
        org_id: clientOrgId,
        item_id: itemA.id,
        viewer_user_id: activeAppId,
        viewer_email: "sanne.devries@zwolle.nl",
        duration_seconds: 45,
        now: new Date("2026-12-08T12:25:00.000Z"),
      });
      await storage.recordRoomItemView({
        org_id: clientOrgId,
        item_id: itemB.id,
        viewer_user_id: activeAppId,
        viewer_email: "sanne.devries@zwolle.nl",
        duration_seconds: 120,
        now: new Date("2026-12-08T12:26:00.000Z"),
      });

      const roomDealA = await storage.getAdminDataRoom({
        orgId: clientOrgId,
        dealId: dealA,
        configuredStaffOrgId: staffOrgId,
        now: new Date("2026-12-08T12:30:00.000Z"),
      });
      expect(roomDealA?.room_items.map((i) => i.id)).toEqual([itemA.id]);
      expect(roomDealA?.view_events.map((e) => e.room_item_id)).toEqual([itemA.id]);
      expect(roomDealA?.stats.total_views).toBe(1);
      expect(roomDealA?.members.find((m) => m.user_id === authOnlyAppId)).toMatchObject({
        email: "authonly@zwolle.nl",
        name: "Auth Only Observer",
      });

      // Live read-only sales recording shortcut (Option A: project_conversation_link)
      const internalSalesWsId = newId();
      const internalSalesProjId = newId();
      const salesConvId = newId();
      const secondClientWsId = newId();
      const secondClientProjId = newId();
      const otherClientConvId = newId();
      const [staffBilling] = await db
        .select({ id: schema.billing_account.id })
        .from(schema.billing_account)
        .where(eq(schema.billing_account.org_id, staffOrgId))
        .limit(1);
      const secondClientBillingId = newId();
      await db.insert(schema.billing_account).values({
        id: secondClientBillingId,
        org_id: secondClientOrgId,
        tier: "free",
        payment_mode: "none",
        status: "active",
        created_at: "2026-12-08T10:00:00.000Z",
        updated_at: "2026-12-08T10:00:00.000Z",
      });
      await db.insert(schema.workspace).values([
        {
          id: internalSalesWsId,
          name: "Internal Sales Meetings",
          org_id: staffOrgId,
          billing_account_id: staffBilling!.id,
          visibility: "private",
          created_at: "2026-12-08T10:00:00.000Z",
          updated_at: "2026-12-08T10:00:00.000Z",
        },
        {
          id: secondClientWsId,
          name: "Deventer Private Workspace",
          org_id: secondClientOrgId,
          billing_account_id: secondClientBillingId,
          visibility: "private",
          created_at: "2026-12-08T10:00:00.000Z",
          updated_at: "2026-12-08T10:00:00.000Z",
        },
      ]);
      await db.insert(schema.project).values([
        {
          id: internalSalesProjId,
          name: "Sales Calls 2026",
          workspace_id: internalSalesWsId,
          visibility: "workspace",
          is_sample: false,
          is_conversation_allowed: true,
          created_at: "2026-12-08T10:00:00.000Z",
          updated_at: "2026-12-08T10:00:00.000Z",
        },
        {
          id: secondClientProjId,
          name: "Deventer Calls",
          workspace_id: secondClientWsId,
          visibility: "workspace",
          is_sample: false,
          is_conversation_allowed: true,
          created_at: "2026-12-08T10:00:00.000Z",
          updated_at: "2026-12-08T10:00:00.000Z",
        },
      ]);
      await db.insert(schema.conversation).values([
        {
          id: salesConvId,
          project_id: internalSalesProjId,
          title: "Zwolle Intro Discovery Call",
          summary: "Discussed municipality rollout",
          created_at: "2026-12-08T10:30:00.000Z",
          updated_at: "2026-12-08T10:30:00.000Z",
        },
        {
          id: otherClientConvId,
          project_id: secondClientProjId,
          title: "Deventer Confidential Call",
          summary: "Must never be linkable to Zwolle",
          created_at: "2026-12-08T10:30:00.000Z",
          updated_at: "2026-12-08T10:30:00.000Z",
        },
      ]);

      // Rejects linking another client's recording across tenant boundaries.
      await expect(
        storage.linkConversationToSharedWorkspace({
          orgId: clientOrgId,
          conversationId: otherClientConvId,
          actor: { appUserId: staffAppId, directusUserId: staffDirId },
          configuredStaffOrgId: staffOrgId,
          now: new Date("2026-12-08T12:35:00.000Z"),
        }),
      ).rejects.toBeInstanceOf(BadRequestError);

      const share = (id: string) =>
        storage.linkConversationToSharedWorkspace({
          orgId: clientOrgId,
          conversationId: id,
          actor: { appUserId: staffAppId, directusUserId: staffDirId },
          configuredStaffOrgId: staffOrgId,
          now: new Date("2026-12-08T12:36:00Z"),
        });
      // Sharing a host does not make the other client's project internal.
      await db
        .update(schema.project)
        .set({ workspace_id: provisionedSecond!.workspace_id })
        .where(eq(schema.project.id, secondClientProjId));
      await expect(share(otherClientConvId)).rejects.toBeInstanceOf(BadRequestError);
      await db
        .update(schema.workspace)
        .set({ usage_context: "internal", effective_client_team_id: null })
        .where(eq(schema.workspace.id, provisionedSecond!.workspace_id));
      await expect(share(otherClientConvId)).rejects.toBeInstanceOf(BadRequestError);
      // Staff policy alone does not grant permission to share the source project.
      await expect(share(salesConvId)).rejects.toThrow();
      await db.insert(schema.workspace_membership).values({
        id: newId(),
        workspace_id: internalSalesWsId,
        user_id: staffAppId,
        role: "admin",
        source: "direct",
      });

      // Links the internal staff sales recording cleanly and idempotently.
      const linked = await storage.linkConversationToSharedWorkspace({
        orgId: clientOrgId,
        conversationId: salesConvId,
        dealId: dealA,
        actor: { appUserId: staffAppId, directusUserId: staffDirId },
        configuredStaffOrgId: staffOrgId,
        now: new Date("2026-12-08T12:36:00.000Z"),
      });
      expect(linked.created).toBe(true);
      expect(linked.link.conversation_id).toBe(salesConvId);
      expect(linked.room_item?.kind).toBe("conversation");
      expect(linked.room_item?.target_id).toBe(salesConvId);

      const linkedAgain = await storage.linkConversationToSharedWorkspace({
        orgId: clientOrgId,
        conversationId: salesConvId,
        dealId: dealA,
        actor: { appUserId: staffAppId, directusUserId: staffDirId },
        configuredStaffOrgId: staffOrgId,
        now: new Date("2026-12-08T12:37:00.000Z"),
      });
      expect(linkedAgain.created).toBe(false);

      const roomWithLink = await storage.getAdminDataRoom({
        orgId: clientOrgId,
        configuredStaffOrgId: staffOrgId,
        now: new Date("2026-12-08T12:38:00.000Z"),
      });
      const surfaced = roomWithLink?.conversations.find((c) => c.id === salesConvId);
      expect(surfaced?.is_linked).toBe(true);
      expect(surfaced?.project_id).not.toBe(internalSalesProjId);

      const targetChat = newId(),
        originalChat = newId();
      await db.insert(schema.project_chat).values([
        { id: targetChat, project_id: linked.link.project_id },
        { id: originalChat, project_id: internalSalesProjId },
      ]);
      await db.insert(schema.project_chat_conversation).values(
        [targetChat, originalChat].map((project_chat_id) => ({
          project_chat_id,
          conversation_id: salesConvId,
        })),
      );
      const unlinked = await storage.unlinkConversationFromSharedWorkspace(
        clientOrgId,
        salesConvId,
      );
      expect(unlinked.unlinked).toBe(true);
      expect(unlinked.removed_links).toBe(1);
      expect(unlinked.removed_room_items).toBe(1);
      // Canonical recording in internal sales project remains intact.
      const [stillThere] = await db
        .select({ id: schema.conversation.id })
        .from(schema.conversation)
        .where(eq(schema.conversation.id, salesConvId));
      expect(stillThere?.id).toBe(salesConvId);
      expect(
        (await db.select().from(schema.project_chat_conversation)).map(
          (row) => row.project_chat_id,
        ),
      ).toEqual([originalChat]);
      await share(salesConvId);
      await db
        .update(schema.project)
        .set({ workspace_id: provisionedSecond!.workspace_id })
        .where(eq(schema.project.id, internalSalesProjId));
      expect(await storage.listLinkedConversations(clientOrgId)).toHaveLength(0);
      const [oldItem] = await db
        .select()
        .from(schema.account_room_item)
        .where(eq(schema.account_room_item.targetId, salesConvId));
      expect(oldItem).toMatchObject({
        visibleToClient: false,
        description: null,
        title: "Recording removed",
      });
      await expect(
        storage.updateRoomItem(clientOrgId, oldItem!.id, { visible_to_client: true }),
      ).rejects.toBeInstanceOf(BadRequestError);
      await db
        .update(schema.project)
        .set({ workspace_id: internalSalesWsId })
        .where(eq(schema.project.id, internalSalesProjId));
      expect(await storage.listLinkedConversations(clientOrgId)).toHaveLength(0);
      // A stale flag does not make the room item live on any client view.
      await db
        .update(schema.account_room_item)
        .set({ visibleToClient: true })
        .where(eq(schema.account_room_item.id, oldItem!.id));
      const room = await storage.getClientSharedRoom(clientOrgId, new Date());
      expect(room).not.toBeNull();
      expect(room?.items.some((i) => i.id === oldItem!.id)).toBe(false);
      await db
        .update(schema.account_room_item)
        .set({ visibleToClient: false })
        .where(eq(schema.account_room_item.id, oldItem!.id));
      const sharedAgain = await share(salesConvId);
      expect(sharedAgain.room_item?.visible_to_client).toBe(true);
      expect(sharedAgain.room_item?.title).toBe("Zwolle Intro Discovery Call");
      await db
        .update(schema.account_shared_workspace)
        .set({ orgId: clientOrgId })
        .where(eq(schema.account_shared_workspace.orgId, clientOrgId));
      expect(await storage.listLinkedConversations(clientOrgId)).toHaveLength(1);
      await db.delete(schema.project_chat).where(eq(schema.project_chat.id, targetChat));
      await db.delete(schema.project).where(eq(schema.project.id, sharedAgain.link.project_id));
      expect(await storage.listLinkedConversations(clientOrgId)).toHaveLength(0);
      const [removed] = await db
        .select()
        .from(schema.account_room_item)
        .where(eq(schema.account_room_item.id, oldItem!.id));
      expect(removed).toMatchObject({
        visibleToClient: false,
        title: "Recording removed",
        description: null,
        externalUrl: null,
      });
    } finally {
      await close();
      await dropDatabase(SHARED_WS_DB);
    }
  });
});
