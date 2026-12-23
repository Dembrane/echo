import {
  assertOrgOpen,
  deriveWorkspaceRole,
  ORG_MANAGERS,
  ROLE_RANK,
  resolveWorkspace,
  type WorkspaceRole,
  workspaceReach,
} from "@dembrane/access";
import {
  allowanceForWorkspace,
  freeLimitError,
  freeLimits,
  isFreeTier,
  usedThisPeriod,
} from "@dembrane/allowance";
import { noteChange } from "@dembrane/audit";
import { endLapsedBackup, forgetSessionPolicies, SESSION_POLICY_CHANNEL } from "@dembrane/auth";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  newId,
} from "@dembrane/core";
import { type RiskGuard, type Signed, typedName } from "@dembrane/http";
import { localeOfEmail, localesOfAppUsers } from "@dembrane/i18n";
import { isoTimestamp } from "@dembrane/legacy-shape";
import { publish } from "@dembrane/realtime";
import { seedBestPracticesJob } from "@dembrane/samples/jobs";
import type postgres from "postgres";
import { commercial, orgAccountForNewWorkspace, reconcileSeats } from "../billing";
import { type Member, requireOnboarded, WorkspaceContext } from "../context";
import { type Conn, iso, isUuid } from "../db";
import { clock, type TenancyDeps } from "../deps";
import { orgInviteEmail } from "../emails";
import { emailJob } from "../jobs";
import { inviteAcceptUrl, inviteHash } from "../links";
import { checkLogoFile, deleteLogo, isOwnedFile, saveLogo } from "../logos";
import { effectiveMembers, followsOrgAdmins, seatState } from "../members";
import { emit, emitToAll, staffAppUsers } from "../notify";
import { pyInt, pyRound } from "../numbers";
import { tellOwners } from "../owner-notices";
import {
  countPendingInvites,
  insertOrgInvite,
  pendingOrgInvites,
  pendingWorkspaceInvites,
  revokeOpenInvites,
} from "../storage/invites";
import {
  conversationDurationsBetween,
  countExternals,
  countsByWorkspace,
  insertOrg,
  insertOrgMembership,
  liveConversationDurations,
  liveProjectsIn,
  lockOrgCreate,
  lockOrgSessionPolicy,
  managedOrgTiers,
  orgSessionPolicy,
  partnerOrgNamesExternalOf,
  pinnedProjects,
  referralLedger,
  releaseShareGates,
  saveOrgSessionPolicy,
  softDeleteMembershipsInOrg,
  updateOrg,
  updateOrgMembership,
} from "../storage/orgs";
import {
  appUser,
  appUserByDirectusId,
  appUsersByIds,
  avatars,
  directusUserByEmail,
} from "../storage/people";
import { liveRoles } from "../storage/roles";
import {
  activeOrgMembership,
  anyOrgMembership,
  billingAccountsByIds,
  countOrgMembers,
  countOrgWorkspaces,
  distinctAccountsOf,
  insertMembership,
  insertWorkspace,
  membershipsIn,
  membershipsOfUser,
  orgById,
  orgMembers,
  orgMembershipsOfUser,
  orgsByIds,
  orgWorkspaces,
  orgWorkspacesForCards,
  workspaceNames,
} from "../storage/tenancy";
import { projectsIn } from "../storage/usage";
import { capacityOf } from "../tiers";
import { monthBounds, pyIso } from "../usage";
import { isOrgExternalOnly } from "./access-requests";
import { validLogoUrl } from "./settings";
import { oneLine } from "./workspaces";

const ORG_ROLES = new Set(["member", "admin", "billing", "owner"]);
const MANAGERS = ORG_MANAGERS;

/** An owner's password may have been their only way past a required Microsoft sign-in. */
async function endOwnerBackup(tx: Conn, orgId: string, appUserId: string, now: Date) {
  const person = await appUser(tx, appUserId);
  if (person?.directus_user_id)
    await endLapsedBackup(tx, person.directus_user_id, { ownerOf: orgId }, now);
}

/**
 * Renames an organisation, stamps `name_confirmed_at` and opens its projects held by the
 * pre-share gate. Shared by Org General settings and the share-gate unlock flow so future
 * org rename side effects (such as activity logging) stay in one place.
 */
export async function confirmOrgName(db: Conn, orgId: string, rawName: string, now: Date) {
  const nowIso = iso(now);
  await updateOrg(db, orgId, {
    name: oneLine(rawName),
    name_confirmed_at: nowIso,
    updated_at: nowIso,
  });
  await releaseShareGates(db, orgId, nowIso);
}

export function orgService(deps: TenancyDeps) {
  const { db } = deps;

  /**
   * The caller's active role in a live org, or 403. A soft-deleted org is no longer
   * manageable (spec L-15).
   */
  async function requireOrgRole(
    orgId: string,
    member: Member,
    minimum: "member" | "admin" | "owner",
  ) {
    const row = await activeOrgMembership(db, orgId, member.appUserId);
    const org = row ? await orgById(db, orgId) : null;
    if (!row || !org || org.deleted_at) throw new ForbiddenError("organisation.no_access");
    assertOrgOpen(org.id);
    if (minimum === "owner" && row.role !== "owner")
      throw new ForbiddenError("organisation.owner_only");
    if (minimum === "admin" && !MANAGERS.includes(row.role))
      throw new ForbiddenError("organisation.admin_only");
    return row.role;
  }

  async function detail(orgId: string, role: string) {
    const org = await orgById(db, orgId);
    if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
    return {
      id: orgId,
      name: org.name ?? "",
      description: org.description,
      logo_url: org.logo_url,
      role,
      member_count: await countOrgMembers(db, orgId),
      workspace_count: await countOrgWorkspaces(db, orgId),
      external_count: await countExternals(db, orgId),
    };
  }

  /** An external on any of the org's workspaces never holds org admin or owner. */
  async function requireNotExternal(orgId: string, userId: string) {
    const ids = (await orgWorkspaces(db, orgId)).map((w) => w.id);
    const ext = await membershipsOfUser(db, userId, { workspaceIds: ids, role: "external" });
    if (ext.length) throw new BadRequestError("organisation.external_cannot_manage");
  }

  /** How many of the org's workspaces each user reaches: a direct row, or derived from their org role. */
  async function reachCounts(orgId: string, userIds: readonly string[]) {
    const counts = new Map(userIds.map((u) => [u, 0]));
    if (!userIds.length) return counts;
    const workspaces = await orgWorkspaces(db, orgId);
    if (!workspaces.length) return counts;
    const roles = new Map<string, string>();
    for (const r of await orgMembers(db, orgId))
      if (userIds.includes(r.user_id)) roles.set(r.user_id, r.role);
    const pairs = new Set(
      (
        await membershipsIn(
          db,
          workspaces.map((w) => w.id),
          { userIds },
        )
      ).map((m) => `${m.workspace_id}:${m.user_id}`),
    );
    for (const w of workspaces) {
      const view = workspaceReach(w);
      for (const uid of userIds)
        if (pairs.has(`${w.id}:${uid}`) || deriveWorkspaceRole(view, roles.get(uid) ?? null, uid))
          counts.set(uid, (counts.get(uid) ?? 0) + 1);
    }
    return counts;
  }

  /** False for a free client workspace pooled into its org's free account. */
  async function billsSeparately(
    account: { id: string; tier: string | null; org_id: string | null } | null,
    workspaceId: string,
    now: Date,
  ) {
    if (!account || account.org_id) return false;
    if (!isFreeTier(account.tier)) return true;
    const a = await allowanceForWorkspace(db, workspaceId, now);
    return !a || a.accountId === account.id;
  }

  /**
   * {user: {workspace: role}}, {user: {workspace: membership id}} and, for holders of one
   * of the organisation's own roles, {user: {workspace: that role}}; a direct row wins a
   * duplicate pair.
   */
  async function directRoles(orgId: string, userIds: readonly string[]) {
    const roles = new Map<string, Record<string, string>>();
    const ids = new Map<string, Record<string, string>>();
    const custom = new Map<string, Record<string, { id: string; name: string }>>();
    if (!userIds.length) return { roles, ids, custom };
    const wsIds = (await orgWorkspaces(db, orgId)).map((w) => w.id);
    const byPair = new Map<string, (typeof rows)[number]>();
    const rows = await membershipsIn(db, wsIds, { userIds });
    for (const m of rows) {
      const key = `${m.workspace_id}:${m.user_id}`;
      const existing = byPair.get(key);
      if (!existing || (m.source === "direct" && existing.source !== "direct")) byPair.set(key, m);
    }
    const own = new Map((await liveRoles(db, orgId)).map((r) => [r.id, r.name]));
    for (const m of byPair.values()) {
      roles.set(m.user_id, { ...(roles.get(m.user_id) ?? {}), [m.workspace_id]: m.role });
      ids.set(m.user_id, { ...(ids.get(m.user_id) ?? {}), [m.workspace_id]: m.id });
      if (m.custom_role_id && m.source !== "staff_support")
        custom.set(m.user_id, {
          ...(custom.get(m.user_id) ?? {}),
          [m.workspace_id]: { id: m.custom_role_id, name: own.get(m.custom_role_id) ?? "" },
        });
    }
    return { roles, ids, custom };
  }

  return {
    async list(who: Signed) {
      const member = requireOnboarded(who);
      const memberships = await orgMembershipsOfUser(db, member.appUserId);
      if (!memberships.length) return [];
      const orgs = new Map(
        (
          await orgsByIds(
            db,
            memberships.map((m) => m.org_id),
            { live: true },
          )
        ).map((o) => [o.id, o]),
      );
      const roleOf = new Map(memberships.map((m) => [m.org_id, m.role]));
      const out = [];
      for (const m of memberships) {
        const o = orgs.get(m.org_id);
        if (!o) continue;
        out.push({
          id: o.id,
          name: o.name ?? "",
          logo_url: o.logo_url,
          role: roleOf.get(o.id) ?? "member",
          member_count: await countOrgMembers(db, o.id),
          workspace_count: await countOrgWorkspaces(db, o.id),
        });
      }
      return out;
    },

    /** A new org with its owner, a free pooled account and a default workspace. */
    async create(who: Signed, rawName: string) {
      const member = requireOnboarded(who);
      const name = oneLine(rawName);
      if (!name) throw new BadRequestError("organisation.name_required");
      // One free org per manager; the refusal names it so the wall upgrades that org.
      const refuseIfFree = async (conn: Conn) => {
        if (who.isStaff) return;
        const free = (await managedOrgTiers(conn, member.appUserId)).find((o) =>
          isFreeTier(o.tier),
        );
        if (free)
          throw freeLimitError("organisations", {
            org_id: free.org_id,
            ...(free.workspace_id ? { workspace_id: free.workspace_id } : {}),
          });
      };
      await refuseIfFree(db);
      const now = clock(deps);
      const orgId = newId();
      const wsId = newId();
      await db.transaction(async (tx) => {
        if (!who.isStaff) {
          await lockOrgCreate(tx, member.appUserId);
          await refuseIfFree(tx);
        }
        await insertOrg(tx, {
          id: orgId,
          name,
          name_confirmed_at: iso(now),
          created_by: member.appUserId,
          created_at: iso(now),
          updated_at: iso(now),
        });
        await insertOrgMembership(tx, {
          id: newId(),
          org_id: orgId,
          user_id: member.appUserId,
          role: "owner",
          granted_by: member.appUserId,
          granted_at: iso(now),
          created_at: iso(now),
          updated_at: iso(now),
        });
        const accountId = await orgAccountForNewWorkspace(tx, now, orgId, member.appUserId);
        await insertWorkspace(tx, {
          id: wsId,
          org_id: orgId,
          name: "Default",
          is_default: true,
          created_by: member.appUserId,
          billing_account_id: accountId,
          created_at: iso(now),
          updated_at: iso(now),
        });
        await insertMembership(tx, {
          id: newId(),
          workspace_id: wsId,
          user_id: member.appUserId,
          role: "owner",
          source: "direct",
          granted_by: member.appUserId,
          granted_at: iso(now),
          created_at: iso(now),
          updated_at: iso(now),
        });
        // Its copy of the best-practices sample, seeded by the worker once this commits.
        await deps.jobs.enqueue(seedBestPracticesJob, { workspaceId: wsId }, { tx });
        // An external of a partner starting their own org is an upsell signal for staff (ISSUE-028).
        const partners = await partnerOrgNamesExternalOf(tx, member.appUserId);
        if (partners.length) {
          const me = await appUser(tx, member.appUserId);
          const whoName = me?.display_name || me?.email || "An external user";
          await emitToAll(tx, now, await staffAppUsers(tx), {
            actor: member.appUserId,
            event: "EXTERNAL_CREATED_ORG",
            title: `External of a partner created an org: ${name}`,
            message: `${whoName} is an external collaborator of ${partners.join(", ")} and just created their own organisation '${name}'. Possible upsell.`,
            action: "NONE",
          });
        }
      });
      return { org_id: orgId, workspace_id: wsId };
    },

    async get(who: Signed, orgId: string) {
      const member = requireOnboarded(who);
      return detail(orgId, await requireOrgRole(orgId, member, "member"));
    },

    async update(
      who: Signed,
      orgId: string,
      body: { name: string | null; description: string | null; logo_url: string | null },
    ) {
      const member = requireOnboarded(who);
      const role = await requireOrgRole(orgId, member, "admin");
      const nowDate = clock(deps);
      const now = iso(nowDate);
      const patch: Record<string, string | null> = {};
      if (body.description !== null) patch.description = body.description.trim() || null;
      if (body.logo_url !== null) patch.logo_url = validLogoUrl(body.logo_url) || null;
      if (body.name === null && !Object.keys(patch).length)
        throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
      // The rename and the projects it opens commit together.
      await db.transaction(async (tx) => {
        if (body.name !== null) await confirmOrgName(tx, orgId, body.name, nowDate);
        if (Object.keys(patch).length) await updateOrg(tx, orgId, { ...patch, updated_at: now });
      });
      return detail(orgId, role);
    },

    async uploadLogo(who: Signed, orgId: string, file: File) {
      const member = requireOnboarded(who);
      await requireOrgRole(orgId, member, "admin");
      checkLogoFile(file);
      const now = clock(deps);
      const prev = (await orgById(db, orgId))?.logo_url ?? "";
      const fileId = await db.transaction(async (tx) => {
        const id = await saveLogo(deps.logos, tx, now, file);
        await updateOrg(tx, orgId, { logo_url: id, updated_at: iso(now) });
        return id;
      });
      if (isOwnedFile(prev)) await deleteLogo(deps.logos, db, prev);
      return { file_id: fileId };
    },

    async removeLogo(who: Signed, orgId: string) {
      const member = requireOnboarded(who);
      await requireOrgRole(orgId, member, "admin");
      const prev = (await orgById(db, orgId))?.logo_url ?? "";
      if (!prev) return { status: "ok" };
      await updateOrg(db, orgId, { logo_url: null, updated_at: iso(clock(deps)) });
      if (isOwnedFile(prev)) await deleteLogo(deps.logos, db, prev);
      return { status: "ok" };
    },

    /**
     * Org members, then the externals who reach its workspaces. Emails and the per-workspace
     * matrix are for org managers; members see roles only on workspaces they are on themselves.
     */
    async members(who: Signed, orgId: string) {
      const member = requireOnboarded(who);
      const callerRole = await requireOrgRole(orgId, member, "member");
      const canManage = MANAGERS.includes(callerRole);
      const memberships = await orgMembers(db, orgId);
      const internalIds = memberships.map((m) => m.user_id);
      const internal = new Set(internalIds);
      const wsIds = (await orgWorkspaces(db, orgId)).map((w) => w.id);
      const externalIds: string[] = [];
      for (const r of await membershipsIn(db, wsIds, { role: "external" }))
        if (!internal.has(r.user_id) && !externalIds.includes(r.user_id))
          externalIds.push(r.user_id);
      const userIds = [...internalIds, ...externalIds];
      if (!userIds.length) return [];
      const users = new Map((await appUsersByIds(db, userIds)).map((u) => [u.id, u]));
      const av = await avatars(
        db,
        [...users.values()].map((u) => u.directus_user_id),
      );
      const counts = await reachCounts(orgId, internalIds);
      let { roles, ids, custom } = await directRoles(orgId, userIds);
      if (!canManage && wsIds.length) {
        const mine = new Set(
          (await membershipsOfUser(db, member.appUserId, { workspaceIds: wsIds })).map(
            (m) => m.workspace_id,
          ),
        );
        const keep = <T>(rec: Record<string, T>) =>
          Object.fromEntries(Object.entries(rec).filter(([w]) => mine.has(w)));
        roles = new Map([...roles].map(([u, r]) => [u, keep(r)]));
        ids = new Map([...ids].map(([u, r]) => [u, keep(r)]));
        custom = new Map([...custom].map(([u, r]) => [u, keep(r)]));
      }
      const row = (uid: string, role: string, external: boolean) => {
        const u = users.get(uid);
        const showEmail = external ? canManage : canManage || uid === member.appUserId;
        return {
          user_id: uid,
          app_user_id: uid,
          email: showEmail ? (u?.email ?? "") : "",
          display_name: u?.display_name ?? "",
          avatar: u?.directus_user_id ? (av.get(u.directus_user_id) ?? null) : null,
          role,
          accessible_workspace_count: external
            ? Object.keys(roles.get(uid) ?? {}).length
            : (counts.get(uid) ?? 0),
          is_pending: false,
          is_external: external,
          direct_workspace_roles: roles.get(uid) ?? {},
          direct_workspace_membership_ids: ids.get(uid) ?? {},
          direct_workspace_custom_roles: custom.get(uid) ?? {},
        };
      };
      return [
        ...memberships.map((m) => row(m.user_id, m.role, false)),
        ...externalIds.map((uid) => row(uid, "external", true)),
      ];
    },

    /** Pending org and workspace invites, newest first; `workspaceId` narrows to one workspace. */
    async pendingInvites(who: Signed, orgId: string, workspaceId: string | null) {
      const member = requireOnboarded(who);
      const wsRows = await orgWorkspaces(db, orgId);
      // A workspace's own list is also for whoever manages its members, as access requests are.
      const access =
        workspaceId !== null && wsRows.some((w) => w.id === workspaceId)
          ? await resolveWorkspace(deps.accessStore, workspaceId, member, clock(deps))
          : null;
      const managesWorkspace =
        !!access &&
        access.source !== "staff_support" &&
        new WorkspaceContext(member, access).allows("member:manage");
      if (!managesWorkspace) await requireOrgRole(orgId, member, "admin");
      else if ((await orgById(db, orgId))?.deleted_at !== null)
        throw new ForbiddenError("organisation.no_access");
      const now = iso(clock(deps));
      const wsName = new Map(wsRows.map((w) => [w.id, w.name ?? ""]));
      let scope = wsRows.map((w) => w.id);
      let includeOrg = true;
      if (workspaceId !== null) {
        // A workspace of another org answers empty rather than confirming anything.
        if (!wsName.has(workspaceId)) return [];
        scope = [workspaceId];
        includeOrg = false;
      }
      const orgInvites = includeOrg ? await pendingOrgInvites(db, orgId, now) : [];
      const wsInvites = await pendingWorkspaceInvites(db, scope, now);
      if (!orgInvites.length && !wsInvites.length) return [];
      const inviters = new Map(
        (
          await appUsersByIds(
            db,
            [...orgInvites, ...wsInvites].map((i) => i.invited_by ?? ""),
          )
        ).map((u) => [u.id, u]),
      );
      const orgName = includeOrg
        ? (await orgById(db, orgId))?.name || "your organisation"
        : "your organisation";
      const shape = (
        i: (typeof wsInvites)[number] | (typeof orgInvites)[number],
        type: "org" | "workspace",
        subject: string,
      ) => {
        const info = inviters.get(i.invited_by ?? "");
        return {
          id: i.id,
          type,
          email: i.email || "",
          role: i.role || "member",
          workspace_id:
            type === "workspace" ? ((i as { workspace_id: string }).workspace_id ?? null) : null,
          workspace_name:
            type === "workspace"
              ? (wsName.get((i as { workspace_id: string }).workspace_id) ?? "")
              : null,
          created_at: isoTimestamp(i.created_at),
          expires_at: isoTimestamp(i.expires_at),
          invite_url: inviteAcceptUrl({
            type,
            dashboardUrl: deps.dashboardUrl,
            hash: inviteHash(i.id, deps.inviteSecret),
            inviterName: info?.display_name || "Your organisation",
            subjectName: subject,
            role: i.role || "member",
            email: i.email || "",
          }),
          invited_by_id: i.invited_by || null,
          invited_by_name: info?.display_name || null,
          invited_by_email: info?.email || null,
        };
      };
      const combined = [
        ...orgInvites.map((i) => shape(i, "org", orgName)),
        ...wsInvites.map((i) => shape(i, "workspace", wsName.get(i.workspace_id) ?? "")),
      ];
      // Newest first by timestamp text, missing ones last; a stable sort keeps org rows ahead on ties.
      return combined.sort((a, b) => {
        const x = a.created_at ?? "";
        const y = b.created_at ?? "";
        return x < y ? 1 : x > y ? -1 : 0;
      });
    },

    /**
     * Invites to the org without any workspace. Everyone not already a member, with or
     * without an account, gets an invite link valid for seven days to accept or decline.
     */
    async invite(who: Signed, orgId: string, body: { email: string; role: string }) {
      const member = requireOnboarded(who);
      const callerRole = await requireOrgRole(orgId, member, "admin");
      const email = body.email.trim().toLowerCase();
      const role = body.role;
      if ((ROLE_RANK[role as WorkspaceRole] ?? 0) > (ROLE_RANK[callerRole as WorkspaceRole] ?? 0))
        throw new ForbiddenError("member.role_above_own");
      const me = await appUser(db, member.appUserId);
      if (me?.email && me.email.toLowerCase() === email) throw new BadRequestError("invite.self");
      const org = await orgById(db, orgId);
      if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
      const orgName = org.name || "your organisation";
      const inviterName = me?.display_name || "An admin";
      const now = clock(deps);

      const directusUser = await directusUserByEmail(db, email);
      const invitee = directusUser ? await appUserByDirectusId(db, directusUser.id) : null;
      if (invitee) {
        if (MANAGERS.includes(role)) await requireNotExternal(orgId, invitee.id);
        const existing = await anyOrgMembership(db, orgId, invitee.id);
        if (existing && existing.deleted_at === null)
          return { status: "already_member", email, email_sent: false, invite_url: null };
      }
      // Anyone not already in the organisation, with or without an account, gets the same
      // pending invite, so the answer never shows an account exists.

      const link = (inviteId: string) =>
        inviteAcceptUrl({
          type: "org",
          dashboardUrl: deps.dashboardUrl,
          hash: inviteHash(inviteId, deps.inviteSecret),
          inviterName,
          subjectName: orgName,
          role,
          email,
        });
      const [pending] = await pendingOrgInvites(db, orgId, iso(now), email);
      if (pending)
        return {
          status: "already_invited",
          email,
          email_sent: false,
          invite_url: link(pending.id),
        };
      const inviteId = newId();
      const url = link(inviteId);
      const expiresAt = iso(new Date(now.getTime() + 7 * 86_400_000));
      await db.transaction(async (tx) => {
        await insertOrgInvite(tx, {
          id: inviteId,
          org_id: orgId,
          email,
          role,
          invited_by: member.appUserId,
          expires_at: expiresAt,
          created_at: iso(now),
        });
        // No account yet, or one we can match by email: theirs, else the inviter's.
        const language =
          (await localeOfEmail(tx, email)) ??
          (await localesOfAppUsers(tx, [member.appUserId])).get(member.appUserId);
        const mail = orgInviteEmail({ inviterName, orgName, role, inviteUrl: url }, language);
        await deps.jobs.enqueue(emailJob, { to: email, ...mail, tags: ["org_invite"] }, { tx });
        if (invitee)
          await emit(tx, now, invitee.id, {
            actor: member.appUserId,
            event: "INVITE_RECEIVED",
            title: `${inviterName} invited you to ${orgName}`,
            message: `Accept the invite to join **${orgName}** as ${role}.`,
            action: "NAVIGATE_INVITE",
            orgId,
            expiresAt,
          });
      });
      return {
        status: "invited",
        email,
        email_sent: true,
        invite_url: url,
      };
    },

    /**
     * The org's workspaces as the caller may see them: managers all, members the open ones,
     * guests only those they are on.
     */
    async workspaces(who: Signed, orgId: string) {
      const member = requireOnboarded(who);
      // Before the role check, whose refusal means "a guest" here.
      assertOrgOpen(orgId);
      let callerRole: string | null = null;
      try {
        callerRole = await requireOrgRole(orgId, member, "member");
      } catch (e) {
        if (!(e instanceof ForbiddenError)) throw e;
      }
      const isManager = callerRole !== null && MANAGERS.includes(callerRole);
      let isMember = callerRole !== null;
      if (isMember && !isManager && (await isOrgExternalOnly(db, orgId, member.appUserId)))
        isMember = false;
      // The caller's own rows: a guest sees only those, and a workspace held for a demo
      // they are a direct member of (the staff member who made it) is not left out. The
      // private-workspace rule below still applies: a plain member of the organisation
      // gets no card for a private workspace, held or not, even with a direct row.
      const mine = (await membershipsOfUser(db, member.appUserId)).map((m) => m.workspace_id);
      let accessible: string[] | null = null;
      if (!isMember) {
        accessible = mine;
        if (!accessible.length) throw new ForbiddenError("organisation.no_access");
      }
      const rows = await orgWorkspacesForCards(db, orgId, accessible, mine);
      if (!rows.length) return [];
      const accounts = await billingAccountsByIds(
        db,
        rows.map((w) => w.billing_account_id),
      );
      const { projects, members } = await countsByWorkspace(
        db,
        rows.map((w) => w.id),
      );
      const now = iso(clock(deps));
      const out = [];
      for (const ws of rows) {
        const isPrivate = !followsOrgAdmins(ws);
        if (isMember && isPrivate && !isManager) continue;
        const account = accounts.get(ws.billing_account_id) ?? null;
        const tier = account?.tier ?? "";
        let seatsUsed = 0;
        if (capacityOf(tier.toLowerCase())) {
          const [seats] = seatState(await effectiveMembers(db, ws.id));
          const [m, e] = await countPendingInvites(db, ws.id, now);
          seatsUsed = seats + m + e;
        }
        out.push({
          id: ws.id,
          name: ws.name ?? "",
          tier: account ? account.tier : "pioneer",
          is_default: ws.is_default,
          project_count: projects.get(ws.id) ?? 0,
          member_count: members.get(ws.id) ?? 0,
          is_private: isPrivate,
          visibility: ws.visibility || "open_to_organisation",
          bills_separately: await billsSeparately(account, ws.id, clock(deps)),
          seat_invite_blocked: false,
          seats_used_including_pending: seatsUsed,
          seat_cap: capacityOf(tier.toLowerCase())?.includedSeats ?? null,
          pinned_projects: (await pinnedProjects(db, ws.id, isManager)).map((p) => ({
            id: p.id,
            name: p.name ?? "",
          })),
        });
      }
      return out;
    },

    /** Changes an org role. Only an owner makes or unmakes an owner; the last owner and manager stay. */
    async changeRole(who: Signed, orgId: string, userId: string, role: string) {
      if (!ORG_ROLES.has(role)) throw new BadRequestError("member.invalid_role");
      const member = requireOnboarded(who);
      const callerRole = await requireOrgRole(orgId, member, "admin");
      const target = isUuid(userId) ? await activeOrgMembership(db, orgId, userId) : null;
      if (!target) throw new NotFoundError("member.not_found");
      if ((role === "owner" || target.role === "owner") && callerRole !== "owner")
        throw new ForbiddenError("member.owner_changes_owner");
      if (
        target.role === "owner" &&
        role !== "owner" &&
        (await countOrgMembers(db, orgId, "owner")) <= 1
      )
        throw new BadRequestError("member.last_owner_demote");
      if (MANAGERS.includes(target.role) && !MANAGERS.includes(role)) {
        const others = (await orgMembers(db, orgId, MANAGERS)).filter((m) => m.user_id !== userId);
        if (!others.length) throw new BadRequestError("member.last_admin");
      }
      if (MANAGERS.includes(role)) await requireNotExternal(orgId, userId);
      const now = clock(deps);
      await db.transaction(async (tx) => {
        await updateOrgMembership(tx, target.id, {
          role,
          granted_by: member.appUserId,
          granted_at: iso(now),
          updated_at: iso(now),
        });
        noteChange("role", target.role, role);
        if (target.role === "owner" && role !== "owner")
          await endOwnerBackup(tx, orgId, userId, now);
        if (userId !== member.appUserId) {
          const orgName = (await orgById(tx, orgId))?.name || "your organisation";
          await emit(tx, now, userId, {
            actor: member.appUserId,
            event: "ORGANISATION_ROLE_CHANGED",
            title: `Your role in ${orgName} changed`,
            message: `You're now a **${role}** in ${orgName}.`,
            action: "NAVIGATE_ORGANISATION_SETTINGS",
            orgId,
          });
        }
      });
      return { status: "updated", role };
    },

    /**
     * Removes someone from the org and every workspace row they hold in it. A guest with no
     * org row loses their external and observer rows (spec L-11: observers used to survive).
     */
    async removeMember(who: Signed, orgId: string, userId: string) {
      const member = requireOnboarded(who);
      const callerRole = await requireOrgRole(orgId, member, "admin");
      const now = clock(deps);
      const target = isUuid(userId) ? await activeOrgMembership(db, orgId, userId) : null;
      if (!target) {
        const removed = isUuid(userId)
          ? await db.transaction(async (tx) => {
              const guest = ["external", "observer"];
              const rows = await softDeleteMembershipsInOrg(tx, orgId, userId, iso(now), guest);
              if (rows.length) await revokeOpenInvites(tx, userId, { orgId }, iso(now));
              return rows;
            })
          : [];
        if (!removed.length) throw new NotFoundError("member.not_found");
        return { status: "removed", workspace_memberships_deleted: removed.length };
      }
      if (target.role === "owner") {
        if (callerRole !== "owner") throw new ForbiddenError("member.owner_removes_owner");
        if ((await countOrgMembers(db, orgId, "owner")) <= 1)
          throw new ConflictError("member.last_owner");
      }
      // An org never loses its last manager (B2: step down, leave, make a fresh free org).
      if (MANAGERS.includes(target.role)) {
        const others = (await orgMembers(db, orgId, MANAGERS)).filter((m) => m.user_id !== userId);
        if (!others.length)
          throw new BadRequestError(
            userId === member.appUserId ? "member.sole_admin_leave" : "member.last_admin_remove",
          );
      }
      const affected = await db.transaction(async (tx) => {
        await updateOrgMembership(tx, target.id, { deleted_at: iso(now), updated_at: iso(now) });
        if (target.role === "owner") await endOwnerBackup(tx, orgId, userId, now);
        const rows = await softDeleteMembershipsInOrg(tx, orgId, userId, iso(now));
        await revokeOpenInvites(tx, userId, { orgId }, iso(now));
        const wsIds = [...new Set(rows.map((r) => r.workspace_id))];
        for (const a of await distinctAccountsOf(tx, wsIds)) await reconcileSeats(deps.jobs, tx, a);
        if (userId !== member.appUserId) {
          const orgName = (await orgById(tx, orgId))?.name || "the organisation";
          await emit(tx, now, userId, {
            actor: member.appUserId,
            event: "ORGANISATION_REMOVED",
            title: `You were removed from ${orgName}`,
            message:
              "Workspace access that depended on your organisation role has ended. Reach out to a organisation admin if this was unexpected.",
            action: "NONE",
            orgId,
          });
        }
        return rows;
      });
      return { status: "removed", workspace_memberships_deleted: affected.length };
    },

    /**
     * Hours, seats and projects across the org for one calendar month. Admins, owners and
     * billing see every workspace; a plain member only the ones they can reach (spec M-9).
     */
    async usage(who: Signed, orgId: string, monthOffset: number) {
      const member = requireOnboarded(who);
      const role = await requireOrgRole(orgId, member, "member");
      if (monthOffset < 0 || monthOffset > 12)
        throw new BadRequestError("request.month_offset_out_of_range");
      const now = clock(deps);
      const [start, end] = monthBounds(now, monthOffset);
      let workspaces = await orgWorkspaces(db, orgId);
      if (!["admin", "owner", "billing"].includes(role)) {
        const reachable = [];
        for (const w of workspaces)
          if (await resolveWorkspace(deps.accessStore, w.id, member, now)) reachable.push(w);
        workspaces = reachable;
      }
      const accounts = await billingAccountsByIds(
        db,
        workspaces.map((w) => w.billing_account_id),
      );
      const wsIds = workspaces.map((w) => w.id);
      const projects = await projectsIn(db, wsIds);
      const projectCount = projects.filter((p) => !p.deleted_at).length;
      const wsOf = new Map(projects.map((p) => [p.id, p.workspace_id ?? ""]));
      const hours = new Map(wsIds.map((w) => [w, 0]));
      for (const c of await conversationDurationsBetween(
        db,
        projects.map((p) => p.id),
        pyIso(start),
        pyIso(end),
      )) {
        const w = wsOf.get(c.project_id);
        if (w) hours.set(w, (hours.get(w) ?? 0) + pyInt(c.duration) / 3600);
      }
      let totalSeats = 0;
      let totalExternals = 0;
      let totalObservers = 0;
      let totalHours = 0;
      let atCap = 0;
      let approaching = 0;
      const rows = [];
      const freeLimit = (await freeLimits(db)).audio_seconds_month;
      const counted = new Set<string>();
      const atCapKeys = new Set<string>();
      const approachingKeys = new Set<string>();
      for (const w of workspaces) {
        const [seats, , externals, observers] = seatState(await effectiveMembers(db, w.id));
        totalSeats += seats;
        totalExternals += externals;
        totalObservers += observers;
        const account = accounts.get(w.billing_account_id) ?? null;
        const billing = commercial(account);
        const tier = billing?.tier ?? "";
        const h = hours.get(w.id) ?? 0;
        const cap = capacityOf(tier);
        let included = cap?.includedHours ?? null;
        const seatsIncluded = cap?.includedSeats ?? null;
        let hoursPct: number | null = null;
        let hoursOver = included !== null ? pyRound(Math.max(0, h - included), 2) : 0;
        // The hours measured against hours_included; null when there is no cap.
        let hoursCounted = included !== null ? pyRound(h, 2) : null;
        let wsAtCap = false;
        let wsApproaching = false;
        // Free rows on the ledger share their account's meter; the total counts it once.
        let ledgerAccount: string | null = null;
        if (isFreeTier(tier)) {
          // Free hours are the ledger's monthly meter, which only holds the current period.
          const a = monthOffset === 0 ? await allowanceForWorkspace(db, w.id, now) : null;
          const used = a ? (await usedThisPeriod(db, a)).audio_seconds : 0;
          included = a ? pyRound(freeLimit / 3600, 2) : null;
          hoursOver = pyRound(Math.max(0, used - freeLimit) / 3600, 2);
          hoursCounted = a ? pyRound(used / 3600, 2) : null;
          if (a) {
            ledgerAccount = a.accountId;
            if (!counted.has(a.accountId)) totalHours += used / 3600;
            counted.add(a.accountId);
            hoursPct = pyRound(freeLimit > 0 ? used / freeLimit : 1, 3);
            wsAtCap = used >= freeLimit;
            wsApproaching = !wsAtCap && hoursPct >= 0.8;
          }
        } else if (cap && cap.includedHours !== null) {
          const pct = cap.includedHours ? h / cap.includedHours : 0;
          hoursPct = pyRound(pct, 3);
          wsApproaching = pct >= 0.8;
        }
        if (!ledgerAccount) totalHours += h;
        // Pooled rows share one meter, so they count as one.
        const capKey = ledgerAccount ?? w.id;
        if (wsAtCap && !atCapKeys.has(capKey)) atCap++;
        if (wsApproaching && !approachingKeys.has(capKey)) approaching++;
        if (wsAtCap) atCapKeys.add(capKey);
        if (wsApproaching) approachingKeys.add(capKey);
        const seatsPct =
          seatsIncluded !== null && seatsIncluded > 0 ? pyRound(seats / seatsIncluded, 3) : null;
        const seatCapHit = seatsIncluded !== null && seats >= seatsIncluded;
        rows.push({
          id: w.id,
          name: w.name || "",
          tier,
          is_private: !followsOrgAdmins(w),
          audio_hours: pyRound(h, 2),
          hours_included: included,
          hours_pct: hoursPct,
          hours_over: hoursOver,
          hours_counted: hoursCounted,
          allowance_account_id: ledgerAccount,
          seat_count: seats,
          seats_included: seatsIncluded,
          seats_pct: seatsPct,
          seat_cap_hit: seatCapHit,
          approaching_seat_cap: seatsPct !== null && seatsPct >= 0.8 && !seatCapHit,
          external_count: externals,
          observer_count: observers,
          at_cap: wsAtCap,
          approaching_cap: wsApproaching,
          downgraded_at: isoTimestamp(billing?.downgraded_at),
          bills_separately: await billsSeparately(account, w.id, now),
        });
      }
      // Hot workspaces first, then by hours; ties keep their order.
      const heat = (r: { at_cap: boolean; approaching_cap: boolean }) =>
        r.at_cap ? 0 : r.approaching_cap ? 1 : 2;
      rows.sort((a, b) => heat(a) - heat(b) || b.audio_hours - a.audio_hours);
      return {
        cycle_start: pyIso(start),
        cycle_end_exclusive: pyIso(end),
        workspace_count: workspaces.length,
        total_audio_hours: pyRound(totalHours, 2),
        total_seat_count: totalSeats,
        total_external_count: totalExternals,
        total_observer_count: totalObservers,
        total_project_count: projectCount,
        workspaces_at_cap: atCap,
        workspaces_approaching_cap: approaching,
        workspaces: rows,
      };
    },

    /** Every live project across the org's workspaces, for winding workspaces down. */
    async projects(who: Signed, orgId: string) {
      const member = requireOnboarded(who);
      await requireOrgRole(orgId, member, "admin");
      const wsRows = await orgWorkspaces(db, orgId);
      if (!wsRows.length) return [];
      const wsName = new Map(wsRows.map((w) => [w.id, w.name ?? ""]));
      const projects = await liveProjectsIn(db, [...wsName.keys()]);
      const counts = new Map<string, number>();
      const seconds = new Map<string, number>();
      for (const c of await liveConversationDurations(
        db,
        projects.map((p) => p.id),
      )) {
        counts.set(c.project_id, (counts.get(c.project_id) ?? 0) + 1);
        seconds.set(c.project_id, (seconds.get(c.project_id) ?? 0) + (c.duration ?? 0));
      }
      return projects.flatMap((p) =>
        p.workspace_id && wsName.has(p.workspace_id)
          ? [
              {
                id: p.id,
                name: p.name || "",
                workspace_id: p.workspace_id,
                workspace_name: wsName.get(p.workspace_id) ?? "",
                visibility: p.visibility || "workspace",
                conversation_count: counts.get(p.id) ?? 0,
                audio_hours: pyRound((seconds.get(p.id) ?? 0) / 3600, 1),
                created_at: isoTimestamp(p.created_at),
              },
            ]
          : [],
      );
    },

    /** The time-outs this org sets for its people; null where it sets none. */
    async sessionPolicy(who: Signed, orgId: string) {
      const member = requireOnboarded(who);
      await requireOrgRole(orgId, member, "admin");
      const row = await orgSessionPolicy(db, orgId);
      const org = await orgById(db, orgId);
      return {
        idle_minutes: row?.idle_minutes ?? null,
        absolute_minutes: row?.absolute_minutes ?? null,
        // What is typed to confirm lengthening a limit or turning it off.
        confirm_word: typedName({ id: orgId, name: org?.name ?? null }),
      };
    },

    /**
     * Shortening a limit protects more. Lengthening one or removing it protects everyone
     * less, so that is guarded and every owner hears.
     */
    async setSessionPolicy(
      who: Signed,
      orgId: string,
      body: { idle_minutes: number | null; absolute_minutes: number | null },
      guard: RiskGuard,
    ) {
      const member = requireOnboarded(who);
      await requireOrgRole(orgId, member, "admin");
      const limits = {
        idle_minutes: body.idle_minutes,
        absolute_minutes: body.absolute_minutes,
      };
      const org = await orgById(db, orgId);
      const user = await appUser(db, member.appUserId);
      const by = { appUserId: member.appUserId, name: user?.display_name || user?.email || "" };
      await db.transaction(async (tx) => {
        const before = await lockOrgSessionPolicy(tx, orgId);
        const longer = (was: number | null, next: number | null) =>
          was !== null && (next === null || next > was);
        const loosened =
          longer(before.idle_minutes, limits.idle_minutes) ||
          longer(before.absolute_minutes, limits.absolute_minutes);
        if (loosened) guard(typedName({ id: orgId, name: org?.name ?? null }));
        noteChange("idle_minutes", before.idle_minutes, limits.idle_minutes);
        noteChange("absolute_minutes", before.absolute_minutes, limits.absolute_minutes);
        await saveOrgSessionPolicy(tx, orgId, {
          ...limits,
          updated_by: member.appUserId,
          updated_at: clock(deps),
        });
        if (loosened) {
          const off = limits.idle_minutes === null && limits.absolute_minutes === null;
          const notice = { what: "session" as const, off };
          await tellOwners(tx, deps.jobs, clock(deps), orgId, [notice], by);
        }
      });
      // Applies on the next request here, and in every other process once it hears.
      forgetSessionPolicies(db);
      const { $client } = db as unknown as { $client: postgres.Sql };
      await publish($client, SESSION_POLICY_CHANNEL, { type: "changed" });
      return limits;
    },

    /** The partner's own kickback terms; financial, so admins, owners and billing only. */
    async referralLedger(who: Signed, orgId: string) {
      const member = requireOnboarded(who);
      const role = await requireOrgRole(orgId, member, "member");
      if (!["admin", "owner", "billing"].includes(role))
        throw new ForbiddenError("organisation.billing_role_only");
      const rows = await referralLedger(db, orgId);
      if (!rows.length) return [];
      const names = await workspaceNames(db, [...new Set(rows.map((r) => r.workspace_id))]);
      return rows.map((r) => ({
        id: String(r.id),
        workspace_id: r.workspace_id,
        workspace_name: names.get(r.workspace_id) ?? "",
        partner_team_id: r.partner_team_id,
        partner_kickback_percent: r.partner_kickback_percent || 20,
        starts_at: isoTimestamp(r.starts_at) || "",
        expires_at: isoTimestamp(r.expires_at),
        notes: r.notes,
      }));
    },
  };
}
