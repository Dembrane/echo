import {
  customPolicies,
  endSupportApprovals,
  isWorkspaceRole,
  mayChangeMember,
  mayGrantCustomRole,
  mayGrantRole,
  membershipPolicies,
  normaliseRole,
  POLICIES,
  type Policy,
  ROLE_POLICIES,
  roleUnderCustom,
} from "@dembrane/access";
import { noteChange } from "@dembrane/audit";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@dembrane/core";
import type { Db, schema } from "@dembrane/db";
import { isoTimestamp, pythonIso } from "@dembrane/legacy-shape";
import { projectsStorage, refreshShareGates } from "@dembrane/projects";
import {
  blocksNewWorkspace,
  commercial,
  createWorkspaceAccount,
  hasActiveBilling,
  isExternalClient,
  orgAccountForNewWorkspace,
  reconcileSeats,
  updateAccount,
} from "../billing";
import type { WorkspaceContext } from "../context";
import { iso } from "../db";
import { clock, type TenancyDeps } from "../deps";
import { PaymentRequiredError } from "../errors";
import { checkLogoFile, deleteLogo, isOwnedFile, saveLogo } from "../logos";
import { emit } from "../notify";
import { pendingWorkspaceInvites, revokeOpenInvites } from "../storage/invites";
import { appUser, appUsersByIds, avatars } from "../storage/people";
import { liveRole, liveRoles } from "../storage/roles";
import {
  cancelPendingTasks,
  pendingSupportRequests,
  scheduleTask,
  withdrawTicketOffers,
} from "../storage/support";
import {
  activeOrgMembership,
  billingAccountById,
  countManagers,
  lockWorkspace,
  membershipById,
  orgById,
  updateMembership,
  updateWorkspace,
  workspaceById,
  workspaceMembers,
} from "../storage/tenancy";
import {
  maybeAutoDisable,
  REMINDER_INTERVAL_MS,
  recordSupportEvent,
  revokeAllSupport,
  supersedePendingRequests,
} from "../support";
import { oneLine, workspaceService } from "./workspaces";

type WorkspacePatch = Partial<typeof schema.workspace.$inferInsert>;

/**
 * The order the settings page lists policies in (the old admin preset). The owner gets the
 * full list sorted, as before. workspace:api_access is gone (spec L-26, CTO Q10).
 */
const DISPLAY_ORDER: readonly Policy[] = [
  "project:read",
  "project:create",
  "project:update",
  "project:delete",
  "project:share",
  "project:set_private",
  "project:move",
  "conversation:read",
  "conversation:delete",
  "chat:use",
  "report:view",
  "report:generate",
  "report:publish",
  "report:delete",
  "member:invite",
  "member:manage",
  "settings:manage",
  "workspace:view_usage",
  "workspace:view_invoices",
  "workspace:update_payment",
  "workspace:export",
  "workspace:set_private",
  "workspace:whitelabel",
  "workspace:webhooks",
  "upgrade:request",
];

export function myPolicies(ctx: WorkspaceContext): string[] {
  // A support visit lists only what it may do, so the dashboard offers nothing the API refuses.
  const limit = ctx.access.limitedTo;
  const within = (ps: readonly string[]) =>
    limit ? ps.filter((p) => limit.has(p as Policy)) : [...ps];
  // A custom role lists exactly what it holds: its stored role says nothing about that.
  if (ctx.access.customRole) return within(DISPLAY_ORDER.filter((p) => ctx.access.policies.has(p)));
  if (ctx.role === "owner") return within([...POLICIES].sort());
  // The role's preset, then extra policies granted on the membership, as the old API listed them.
  const preset = DISPLAY_ORDER.filter((p) => ROLE_POLICIES[ctx.role].has(p));
  const extra = [...ctx.access.policies].filter((p) => !ROLE_POLICIES[ctx.role].has(p));
  return within([...preset, ...extra]);
}

const LEGAL_BASIS = ["client-managed", "consent", "dembrane-events"] as const;

/** Merges a legal-basis edit with what is stored; consent needs a privacy policy link. */
export function legalBasisWrite(
  sent: ReadonlySet<string>,
  body: { legal_basis: string | null; privacy_policy_url: string | null },
  stored: { legal_basis: string | null; privacy_policy_url: string | null },
) {
  const basisSent = sent.has("legal_basis");
  const urlSent = sent.has("privacy_policy_url");
  if (!basisSent && !urlSent) return null;
  const basis = basisSent ? body.legal_basis : stored.legal_basis;
  let url = urlSent ? body.privacy_policy_url : stored.privacy_policy_url;
  if (basis === "consent") {
    if (!url?.trim()) throw new BadRequestError("project.privacy_policy_required");
    const cleaned = url.trim();
    if (cleaned.length > 255) throw new BadRequestError("project.privacy_policy_too_long");
    if (!/^https?:\/\//i.test(cleaned))
      throw new BadRequestError("project.privacy_policy_invalid_url");
    url = cleaned;
  } else {
    url = null;
  }
  return {
    payload: { legal_basis: basis, privacy_policy_url: url },
    // Only a new dembrane-events choice is checked; an unchanged echo never 403s.
    needsDembraneEmail: basis === "dembrane-events" && stored.legal_basis !== "dembrane-events",
  };
}

export { LEGAL_BASIS };

/** http(s) only, so a logo can never become a script or file URL downstream. */
export function validLogoUrl(value: string): string {
  const cleaned = value.trim();
  if (!cleaned) return "";
  if (cleaned.length > 2048) throw new BadRequestError("workspace.logo_url_too_long");
  if (!/^https?:\/\//i.test(cleaned)) throw new BadRequestError("workspace.logo_url_invalid");
  return cleaned;
}

export interface UpdateSettingsInput {
  name: string | null;
  description: string | null;
  context: string | null;
  logo_url: string | null;
  visibility: "open_to_organisation" | "invite_only" | "private" | null;
  allow_support_access: boolean | null;
  legal_basis: string | null;
  privacy_policy_url: string | null;
}

export interface DataOwnershipInput {
  usage_context: "internal" | "external" | null;
  data_owner_org_name: string | null;
  data_owner_email: string | null;
  partner_agreement_accepted: boolean | null;
}

const OUTSIDERS = new Set(["external", "observer"]);

export function settingsService(deps: TenancyDeps) {
  const { db } = deps;
  const workspaces = workspaceService(deps);

  async function loadMembership(ctx: WorkspaceContext, membershipId: string) {
    const m = await membershipById(db, membershipId);
    if (!m || m.workspace_id !== ctx.workspaceId)
      throw new NotFoundError("member.not_in_workspace");
    if (m.deleted_at) throw new NotFoundError("member.already_removed");
    return m;
  }

  /** What a stored membership holds today, for deciding who may change it. */
  async function heldBy(
    orgId: string,
    m: { role: string; custom_policies: unknown; custom_role_id: string | null },
  ) {
    const role = normaliseRole(m.role) ?? "observer";
    if (!m.custom_role_id) return { role, policies: membershipPolicies(role, m.custom_policies) };
    const custom = await liveRole(db, orgId, m.custom_role_id);
    return {
      role,
      policies: membershipPolicies(role, [], { policies: custom?.policies }),
      customRole: { id: m.custom_role_id },
    };
  }

  /**
   * Nobody changes or removes a member beyond their own permissions once a custom role is
   * involved on either side.
   */
  async function requireMayChange(
    ctx: WorkspaceContext,
    orgId: string,
    m: Parameters<typeof heldBy>[1],
  ) {
    if (!mayChangeMember(ctx.access, await heldBy(orgId, m)))
      throw new ForbiddenError("member.beyond_own_permissions");
  }

  /** Only an owner touches an owner (spec H-12). */
  function guardOwnerTarget(ctx: WorkspaceContext, targetRole: string) {
    if (targetRole === "owner" && ctx.role !== "owner")
      throw new ForbiddenError("member.owner_changes_owner", {
        message: "Only an owner can change or remove an owner",
      });
  }

  return {
    /** Workspace detail and members; emails and pending invites only for member managers. */
    async get(ctx: WorkspaceContext) {
      const ws = await workspaceById(db, ctx.workspaceId);
      if (!ws) throw new NotFoundError("workspace.not_found");
      const canManage = ctx.allows("member:manage");
      const org = await orgById(db, ws.org_id);
      const rows = await workspaceMembers(db, ws.id);
      const users = new Map(
        (
          await appUsersByIds(
            db,
            rows.map((r) => r.user_id),
          )
        ).map((u) => [u.id, u]),
      );
      const av = await avatars(
        db,
        [...users.values()].map((u) => u.directus_user_id),
      );
      const roles = await liveRoles(db, ws.org_id);
      const roleName = new Map(roles.map((r) => [r.id, r.name]));
      const customOf = (id: string | null) => (id ? { id, name: roleName.get(id) ?? "" } : null);
      const members = rows.flatMap((m) => {
        const u = users.get(m.user_id);
        if (!u) return [];
        const showEmail = canManage || m.user_id === ctx.who.appUserId;
        return [
          {
            id: m.id,
            user_id: m.user_id,
            display_name: u.display_name ?? "",
            email: showEmail ? (u.email ?? "") : "",
            avatar: av.get(u.directus_user_id ?? "") ?? null,
            role: m.role,
            custom_role: customOf(m.custom_role_id),
            source: m.source,
          },
        ];
      });
      const now = clock(deps);
      const invites = canManage
        ? await pendingWorkspaceInvites(db, [ws.id], iso(now), { limit: 50 })
        : [];
      const inviters = new Map(
        (
          await appUsersByIds(
            db,
            invites.map((i) => i.invited_by ?? ""),
          )
        ).map((u) => [u.id, u.display_name ?? ""]),
      );
      const account = await billingAccountById(db, ws.billing_account_id);
      const billing = commercial(account);
      const settings = (ws.settings ?? {}) as { inherit_organisation_members?: unknown };
      return {
        id: ws.id,
        name: ws.name ?? "",
        tier: billing?.tier || "",
        org_id: ws.org_id,
        org_name: org?.name ?? "",
        is_default: ws.is_default,
        legal_basis: ws.legal_basis,
        privacy_policy_url: ws.privacy_policy_url,
        description: ws.description,
        context: ws.context,
        members,
        pending_invites: invites.map((i) => ({
          id: i.id,
          email: i.email,
          role: i.role,
          created_at: isoTimestamp(i.created_at),
          invited_by_name: inviters.get(i.invited_by ?? "") || null,
          expires_at: isoTimestamp(i.expires_at),
        })),
        my_role: ctx.role,
        my_custom_role: ctx.access.customRole ?? null,
        my_policies: myPolicies(ctx),
        // The organisation's own roles, for whoever manages members: which ones they may
        // hand out here.
        custom_roles: canManage
          ? roles.map((r) => {
              const policies = customPolicies(r.policies);
              return {
                id: r.id,
                name: r.name,
                description: r.description,
                assignable: mayGrantCustomRole(ctx.access, policies),
                for_externals: policies.every((p) => ROLE_POLICIES.member.has(p)),
              };
            })
          : [],
        visibility: ws.visibility || "open_to_organisation",
        inherit_organisation_members: settings.inherit_organisation_members === true,
        allow_support_access: ws.allow_support_access,
        logo_url: ws.logo_url,
        type_discount: billing?.type_discount ?? null,
        percent_discount: billing?.percent_discount ?? null,
        billing_period: billing?.billing_period ?? null,
        billing_account_id: ws.billing_account_id,
        billing_status: billing?.status ?? null,
        billing_org_managed: billing?.org_scoped ?? false,
        usage_context: ws.usage_context,
        is_external_client: isExternalClient(ws),
        data_owner_org_name: ws.data_owner_org_name,
        data_owner_email: ws.data_owner_email,
      };
    },

    /** Name, description, context, logo, visibility, support consent and legal basis. */
    async update(ctx: WorkspaceContext, body: UpdateSettingsInput, sent: ReadonlySet<string>) {
      ctx.require("settings:manage");
      const now = clock(deps);
      const ws = await workspaceById(db, ctx.workspaceId);
      if (!ws) throw new NotFoundError("workspace.not_found");
      const payload: WorkspacePatch = {};
      if (body.name !== null) payload.name = oneLine(body.name);
      if (body.description !== null) payload.description = body.description.trim();
      if (body.context !== null) payload.context = body.context.trim() || null;
      if (body.logo_url !== null) {
        const cleaned = validLogoUrl(body.logo_url);
        if (cleaned !== (ws.logo_url || "")) ctx.require("workspace:whitelabel");
        payload.logo_url = cleaned || null;
      }
      if (body.visibility !== null) {
        const current = ws.visibility || "open_to_organisation";
        if (body.visibility !== "open_to_organisation" && current === "open_to_organisation")
          ctx.require("workspace:set_private");
        payload.visibility = body.visibility;
      }
      let supportChanged = false;
      if (body.allow_support_access !== null) {
        // Consent is the customer's: a staff support session cannot grant itself more (H-13).
        ctx.requireCustomer();
        supportChanged = body.allow_support_access !== ws.allow_support_access;
        payload.allow_support_access = body.allow_support_access;
      }
      const legal = legalBasisWrite(sent, body, ws);
      if (legal) {
        if (legal.needsDembraneEmail) {
          const me = await appUser(db, ctx.who.appUserId);
          if (!(me?.email ?? "").toLowerCase().endsWith("@dembrane.com"))
            throw new ForbiddenError("project.events_dembrane_only");
        }
        Object.assign(payload, legal.payload);
      }
      if (!Object.keys(payload).length)
        throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });

      await db.transaction(async (tx) => {
        await updateWorkspace(tx, ws.id, { ...payload, updated_at: iso(now) });
        if (legal)
          await refreshShareGates(
            projectsStorage(tx as unknown as Db),
            { workspaceId: ws.id },
            iso(now),
          );
        // Off is honoured however the switch stood: an offer or a visit can exist while it is off.
        const supportOff = body.allow_support_access === false;
        if (!supportChanged && !supportOff) return;
        const actor = ctx.who.appUserId;
        const support = { jobs: deps.jobs, dashboardUrl: deps.dashboardUrl };
        if (body.allow_support_access) {
          await scheduleTask(
            tx,
            iso(now),
            "support_toggle_reminder",
            iso(new Date(now.getTime() + REMINDER_INTERVAL_MS)),
            { workspace_id: ws.id },
          );
          await recordSupportEvent(support, tx, now, {
            workspaceId: ws.id,
            event: "toggle_enabled",
            actor,
          });
          await supersedePendingRequests(
            support,
            tx,
            now,
            ws.id,
            actor,
            await pendingSupportRequests(tx, ws.id, { byId: true }),
          );
        } else {
          await cancelPendingTasks(tx, iso(now), "support_toggle_reminder", {
            workspace_id: ws.id,
          });
          if (supportChanged)
            await recordSupportEvent(support, tx, now, {
              workspaceId: ws.id,
              event: "toggle_disabled",
              actor,
            });
          // Turning consent off ends live staff sessions now, not up to 24 hours later (H-13).
          await revokeAllSupport(support, tx, now, ws.id);
        }
      });
      return { status: "success" };
    },

    /**
     * Internal or external classification and the data owner. A flip re-scopes the billing
     * account so the label and the billing context never disagree; paid billing blocks it.
     * Only an admin of the workspace's org may do this: it moves billing (spec M-15).
     */
    async dataOwnership(ctx: WorkspaceContext, body: DataOwnershipInput) {
      ctx.require("settings:manage");
      const now = clock(deps);
      const ws = await workspaceById(db, ctx.workspaceId);
      if (!ws) throw new NotFoundError("workspace.not_found");
      const orgRow = await activeOrgMembership(db, ws.org_id, ctx.who.appUserId);
      if (!orgRow || !["admin", "owner"].includes(orgRow.role))
        throw new ForbiddenError("workspace.data_ownership_admin_only");
      const currentlyExternal = isExternalClient(ws);
      const targetExternal =
        body.usage_context !== null ? body.usage_context === "external" : currentlyExternal;
      const email =
        ((body.data_owner_email !== null ? body.data_owner_email : ws.data_owner_email) ?? "")
          .trim()
          .toLowerCase() || null;
      const orgName =
        (
          (body.data_owner_org_name !== null ? body.data_owner_org_name : ws.data_owner_org_name) ??
          ""
        ).trim() || null;

      // A new data owner is invited as an observer, which a custom role must hold itself.
      const invitesOwner =
        targetExternal && email && email !== (ws.data_owner_email ?? "").trim().toLowerCase();
      if (invitesOwner && ctx.access.customRole && !mayGrantRole(ctx.access, "observer"))
        throw new ForbiddenError("member.role_above_own");

      if (targetExternal) {
        if (!email || !orgName) throw new BadRequestError("workspace.external_needs_owner");
        if (!currentlyExternal && !body.partner_agreement_accepted)
          throw new BadRequestError("workspace.partner_agreement_required");
        if (await workspaces.isOrgMemberByEmail(ws.org_id, email))
          throw new BadRequestError("workspace.data_owner_is_member");
      }

      await db.transaction(async (tx) => {
        const payload: WorkspacePatch = {};
        const oldId = ws.billing_account_id;
        if (targetExternal) {
          if (!currentlyExternal) {
            if (hasActiveBilling(await billingAccountById(tx, oldId)))
              throw new ConflictError("workspace.paid_rescope");
            const newAccount = await createWorkspaceAccount(tx, now, {
              createdBy: ctx.who.appUserId,
              label: `${ws.name || "Workspace"} billing`,
            });
            payload.billing_account_id = newAccount;
            await updateAccount(tx, now, newAccount, { workspace_id: ws.id });
            for (const id of new Set([oldId, newAccount])) await reconcileSeats(deps.jobs, tx, id);
          }
          payload.usage_context = "external";
          payload.data_owner_org_name = orgName;
          payload.data_owner_email = email;
          if (!ws.partner_agreement_accepted_at) payload.partner_agreement_accepted_at = iso(now);
        } else {
          if (currentlyExternal) {
            if (hasActiveBilling(await billingAccountById(tx, oldId)))
              throw new ConflictError("workspace.paid_rescope");
            const pooled = await orgAccountForNewWorkspace(tx, now, ws.org_id, ctx.who.appUserId);
            const blocked = blocksNewWorkspace(await billingAccountById(tx, pooled));
            if (blocked) throw new PaymentRequiredError(blocked);
            payload.billing_account_id = pooled;
            // The workspace-scoped account is orphaned: retire it.
            if (oldId && oldId !== pooled)
              await updateAccount(tx, now, oldId, { deleted_at: iso(now), workspace_id: null });
            for (const id of new Set([oldId, pooled])) await reconcileSeats(deps.jobs, tx, id);
          }
          payload.usage_context = "internal";
          payload.data_owner_org_name = null;
          payload.data_owner_email = null;
          payload.partner_agreement_accepted_at = null;
        }
        await updateWorkspace(tx, ws.id, { ...payload, updated_at: iso(now) });
        // Naming the organiser here opens the workspace's held links; clearing it may hold them.
        await refreshShareGates(
          projectsStorage(tx as unknown as Db),
          { workspaceId: ws.id },
          iso(now),
        );
        if (targetExternal && email && email !== (ws.data_owner_email ?? "").trim().toLowerCase())
          await workspaces.inviteDataOwner(tx, now, {
            workspaceId: ws.id,
            workspaceName: ws.name ?? "",
            orgName: orgName ?? "",
            email,
            invitedBy: ctx.who.appUserId,
          });
      });
      return { status: "success" };
    },

    /** Uploads a whitelabel logo (changemaker and up) and removes the previous file if it was ours. */
    async uploadLogo(ctx: WorkspaceContext, file: File) {
      ctx.require("settings:manage");
      ctx.require("workspace:whitelabel");
      checkLogoFile(file);
      const now = clock(deps);
      const ws = await workspaceById(db, ctx.workspaceId);
      const prev = ws?.logo_url ?? "";
      const fileId = await db.transaction(async (tx) => {
        const id = await saveLogo(deps.logos, tx, now, file);
        await updateWorkspace(tx, ctx.workspaceId, { logo_url: id, updated_at: iso(now) });
        return id;
      });
      if (isOwnedFile(prev)) await deleteLogo(deps.logos, db, prev);
      return { file_id: fileId };
    },

    async removeLogo(ctx: WorkspaceContext) {
      ctx.require("settings:manage");
      const now = clock(deps);
      const ws = await workspaceById(db, ctx.workspaceId);
      const prev = ws?.logo_url ?? "";
      if (!prev) return { status: "ok" };
      await updateWorkspace(db, ctx.workspaceId, { logo_url: null, updated_at: iso(now) });
      if (isOwnedFile(prev)) await deleteLogo(deps.logos, db, prev);
      return { status: "ok" };
    },

    /**
     * Soft-deletes a membership: self-leave needs no policy, removing someone else needs
     * member:manage. The last owner and the last admin stay. If the person still reaches the
     * workspace through their org role, a tombstone keeps derivation from re-granting it.
     */
    async removeMember(ctx: WorkspaceContext, membershipId: string) {
      const m = await loadMembership(ctx, membershipId);
      const selfLeave = m.user_id === ctx.who.appUserId;
      if (!selfLeave) {
        ctx.require("member:manage");
        ctx.requireCustomer();
        guardOwnerTarget(ctx, m.role);
        if (m.source !== "staff_support") {
          const ws = await workspaceById(db, ctx.workspaceId);
          if (ws) await requireMayChange(ctx, ws.org_id, m);
        }
      }
      // Support rows are not managers: they neither count toward nor are held by the last-manager rule.
      const realManager = m.source !== "staff_support";
      if (
        realManager &&
        m.role === "owner" &&
        (await countManagers(db, ctx.workspaceId, ["owner"])) <= 1
      )
        throw new BadRequestError("member.last_owner", {
          message: "Cannot remove the last owner. Transfer ownership first.",
        });
      if (
        realManager &&
        m.role === "admin" &&
        (await countManagers(db, ctx.workspaceId, ["admin", "owner"])) <= 1
      )
        throw new BadRequestError(
          selfLeave ? "member.sole_admin_leave" : "member.last_admin_remove",
        );
      const now = clock(deps);
      const ws = await workspaceById(db, ctx.workspaceId);
      await db.transaction(async (tx) => {
        // A join in flight finishes first, or finds the offers already withdrawn.
        if (m.source === "staff_support") await lockWorkspace(tx, ctx.workspaceId);
        await updateMembership(tx, m.id, { deleted_at: iso(now), updated_at: iso(now) });
        // A support row is not a membership, so leaving it says nothing about their invites.
        if (m.source === "staff_support") {
          await endSupportApprovals(tx, m.id);
          // Removing a visitor takes support access back as a whole: every other visit, the
          // open offers and the switch. Leaving by oneself withdraws the offers only.
          if (selfLeave) await withdrawTicketOffers(tx, ctx.workspaceId);
          else {
            const support = { jobs: deps.jobs, dashboardUrl: deps.dashboardUrl };
            await revokeAllSupport(support, tx, now, ctx.workspaceId);
            await maybeAutoDisable(support, tx, now, ctx.workspaceId);
          }
        } else {
          await revokeOpenInvites(tx, m.user_id, { workspaceId: ctx.workspaceId }, iso(now));
        }
        await reconcileSeats(deps.jobs, tx, ws?.billing_account_id);
        if (m.user_id !== ctx.who.appUserId)
          await emit(tx, now, m.user_id, {
            actor: ctx.who.appUserId,
            event: "WORKSPACE_REMOVED",
            title: `You were removed from ${ws?.name ?? "a workspace"}`,
            message: "Reach out to the workspace admin if this was unexpected.",
            action: "NONE",
            workspaceId: ctx.workspaceId,
          });
        if (ws && (await activeOrgMembership(tx, ws.org_id, m.user_id))) {
          const settings = { ...((ws.settings ?? {}) as Record<string, unknown>) };
          const tombstones = Array.isArray(settings.sticky_removed)
            ? [...(settings.sticky_removed as unknown[])]
            : [];
          const already = tombstones.some(
            (t) => t && typeof t === "object" && (t as { user_id?: unknown }).user_id === m.user_id,
          );
          if (!already) {
            tombstones.push({
              user_id: m.user_id,
              // Inside settings JSON, so stored as text: Python wrote isoformat(), and readers compare it.
              removed_at: pythonIso(now),
              removed_by: ctx.who.appUserId,
            });
            await updateWorkspace(tx, ws.id, {
              settings: { ...settings, sticky_removed: tombstones },
              updated_at: iso(now),
            });
          }
        }
      });
      return { status: "success" };
    },

    /**
     * Gives a member a built-in role or one of the organisation's own. Nobody grants more
     * than they hold (@dembrane/access grants), and nobody crosses the insider line.
     */
    async changeRole(
      ctx: WorkspaceContext,
      membershipId: string,
      requested: string | null,
      customRoleId: string | null = null,
    ) {
      ctx.require("member:manage");
      const ws = await workspaceById(db, ctx.workspaceId);
      if (!ws) throw new NotFoundError("workspace.not_found");
      if (customRoleId !== null) {
        if (requested !== null) throw new BadRequestError("member.invalid_role");
        // Another organisation's role is not there, whoever asks.
        if (!(await liveRole(db, ws.org_id, customRoleId)))
          throw new NotFoundError("role.not_found");
      } else {
        // "external" only returns an external from a custom role to the plain one.
        if (
          requested === null ||
          !["member", "billing", "admin", "owner", "external"].includes(requested)
        )
          throw new BadRequestError("member.invalid_role");
        if (!isWorkspaceRole(requested) || !mayGrantRole(ctx.access, requested))
          throw new ForbiddenError("member.role_above_own");
      }
      const m = await loadMembership(ctx, membershipId);
      ctx.requireCustomer();
      guardOwnerTarget(ctx, m.role);
      if (requested === "external" && !(m.role === "external" && m.custom_role_id))
        throw new BadRequestError("member.invalid_role");
      if (m.source !== "staff_support") await requireMayChange(ctx, ws.org_id, m);
      // A custom role is held as member or external: seats, billing and the last admin
      // rule read that standing, and no check on the name admin or owner ever matches it.
      const role = requested ?? (m.role === "external" ? "external" : "member");
      if (customRoleId !== null) {
        if (m.source === "staff_support") throw new BadRequestError("member.invalid_role");
        if (m.role === "observer") throw new BadRequestError("role.not_for_observers");
      } else if (OUTSIDERS.has(m.role) !== OUTSIDERS.has(role))
        throw new BadRequestError("member.outsider_role_switch");
      if (
        m.role === "owner" &&
        role !== "owner" &&
        (await countManagers(db, ctx.workspaceId, ["owner"])) <= 1
      )
        throw new BadRequestError("member.last_owner_demote");
      if (
        m.role === "admin" &&
        !["admin", "owner"].includes(role) &&
        (await countManagers(db, ctx.workspaceId, ["admin", "owner"])) <= 1
      )
        throw new BadRequestError("member.last_admin", {
          message: "Cannot demote the last admin. Promote someone else first.",
        });
      const now = clock(deps);
      await db.transaction(async (tx) => {
        let shown: string = role;
        let held: Pick<Parameters<typeof updateMembership>[2], "role" | "custom_role_standing"> = {
          role,
          custom_role_standing: null,
        };
        if (customRoleId !== null) {
          // Held until the write lands, so the role cannot change or go between the check
          // and the assignment.
          const custom = await liveRole(tx, ws.org_id, customRoleId, "share");
          if (!custom) throw new NotFoundError("role.not_found");
          const policies = customPolicies(custom.policies);
          if (!mayGrantCustomRole(ctx.access, policies))
            throw new ForbiddenError("role.permission_not_held", {
              params: { permissions: policies.filter((p) => !ctx.access.policies.has(p)) },
            });
          if (role === "external" && !policies.every((p) => ROLE_POLICIES.member.has(p)))
            throw new BadRequestError("role.not_for_externals");
          shown = custom.name;
          const standing = role === "external" ? "external" : "member";
          held = { role: roleUnderCustom(standing, policies), custom_role_standing: standing };
        }
        await updateMembership(tx, m.id, {
          ...held,
          custom_role_id: customRoleId,
          // A custom role is the whole of what its holder may do.
          ...(customRoleId !== null && { custom_policies: [] }),
          granted_by: ctx.who.appUserId,
          granted_at: iso(now),
          updated_at: iso(now),
        });
        // A custom role goes by its name, which is the organisation's own.
        const was = m.custom_role_id ? await liveRole(tx, ws.org_id, m.custom_role_id) : null;
        noteChange("role", was?.name ?? m.role, shown);
        await reconcileSeats(deps.jobs, tx, ws.billing_account_id);
        if (m.user_id !== ctx.who.appUserId)
          await emit(tx, now, m.user_id, {
            actor: ctx.who.appUserId,
            event: "WORKSPACE_ROLE_CHANGED",
            title: `Your role changed in ${ws.name ?? "a workspace"}`,
            message: `You're now a **${shown}** here.`,
            action: "NAVIGATE_WS",
            workspaceId: ctx.workspaceId,
          });
      });
      return { status: "success" };
    },
  };
}
