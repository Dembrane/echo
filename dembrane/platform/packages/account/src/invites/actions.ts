import { DrizzleAccessStore, resolveWorkspace } from "@dembrane/access";
import { BadRequestError, ForbiddenError, NotFoundError } from "@dembrane/core";
import { requireRoleConfirmation, type Signed } from "@dembrane/http";
import { emailJob, membershipMail, queueSink } from "@dembrane/tenancy";
import { sendEmail } from "../jobs";
import { type InviteCtx, onboardedUser } from "./accept";
import { hasPolicy } from "./context";
import { inviteHash, resendAcceptUrl } from "./hash";
import { recipientLocale } from "./locale";
import { rank } from "./membership";
import { type InviteStorage, type OrgInvite, type WorkspaceInvite, withOrgInvite } from "./storage";

/** Resends are an amplification vector, so tighter than invite creation. */
const RESEND_LIMIT = { name: "invite_resend", capacity: 10, windowSeconds: 3600 };

type Loaded =
  | { type: "workspace"; invite: WorkspaceInvite }
  | { type: "org"; invite: OrgInvite }
  | null;

/** Workspace invites first, the hot path; soft-deleted rows count only when asked for. */
async function load(store: InviteStorage, id: string, includeDeleted: boolean): Promise<Loaded> {
  const ws = await store.workspaceInvite(id, { liveOnly: false });
  if (ws && (includeDeleted || !ws.deleted_at)) return { type: "workspace", invite: ws };
  const org = await store.orgInvite(id, { liveOnly: false });
  if (org && (includeDeleted || !org.deleted_at)) return { type: "org", invite: org };
  return null;
}

/** The org an invite belongs to, still resolved when its workspace was soft-deleted. */
async function orgOf(store: InviteStorage, l: NonNullable<Loaded>): Promise<string | null> {
  if (l.type === "org") return l.invite.org_id;
  return (await store.workspace(l.invite.workspace_id))?.org_id ?? null;
}

/**
 * The inviter while still an org member, or an org admin or owner. A removed member
 * keeps no power over invites they sent.
 */
async function inviterOrOrgAdmin(
  store: InviteStorage,
  orgId: string,
  invitedBy: string | null,
  me: string,
) {
  const rows = await store.orgMemberships(orgId, me, { activeOnly: true });
  const orgAdmin = rows.some((r) => r.role === "admin" || r.role === "owner");
  const inviter = invitedBy === me && (orgAdmin || rows.length > 0);
  return { orgAdmin, inviter };
}

/** Recheck the actor under the same lock as role changes and acceptance. */
async function requireManager(
  store: InviteStorage,
  who: Signed,
  current: OrgInvite,
  action: "resend" | "revoke",
) {
  const me = await store.appUserByDirectusId(who.directusUserId);
  const roles = me ? await store.orgMemberships(current.org_id, me.id, { activeOnly: true }) : [];
  if (
    who.authKind === "staff_api_key" ||
    !me ||
    me.id !== who.appUserId ||
    !(await store.verifiedEmail(who.directusUserId)) ||
    !roles.some(
      (r) => (r.role === "admin" || r.role === "owner") && rank(r.role) >= rank(current.role),
    )
  ) {
    throw new ForbiddenError(
      action === "resend" ? "invite.resend_forbidden" : "invite.revoke_forbidden",
    );
  }
}

class ResendUnavailable extends Error {}

async function resendMembership({ deps }: InviteCtx, who: Signed, invite: OrgInvite) {
  if (!who.appUserId) throw new ForbiddenError("invite.resend_forbidden");
  const language = await recipientLocale(deps.db, invite.email, invite.invited_by ?? who.appUserId);
  try {
    await withOrgInvite(deps.db, invite, async (store, current, at, tx) => {
      await requireManager(store, who, current, "resend");
      const org = await store.org(current.org_id);
      if (!org || org.deleted_at || current.deleted_at) throw new NotFoundError("invite.not_found");
      if (current.accepted_at) throw new BadRequestError("invite.already_accepted");
      if (Date.parse(current.expires_at) <= at.getTime())
        throw new BadRequestError("invite.expired");
      const inviterName =
        (current.invited_by && (await store.appUser(current.invited_by))?.display_name) ||
        "An admin";
      const orgName = org.name || "your organisation";
      const { id, role, email } = current;
      const inviteUrl = resendAcceptUrl({
        dashboardUrl: deps.settings.dashboardUrl,
        hash: inviteHash(deps.settings.inviteHashSecret, id),
        type: "org",
        subjectName: orgName,
        inviterName,
        role,
        email,
      });
      const mail = membershipMail(
        { id, orgId: current.org_id, role, expiresAt: current.expires_at },
        { email, inviterName, orgName, inviteUrl },
        language,
      );
      try {
        await queueSink(deps.jobs).enqueue(emailJob, mail, { tx });
      } catch {
        throw new ResendUnavailable();
      }
    });
    return { status: "success", email_sent: true, type: "org" };
  } catch (error) {
    if (!(error instanceof ResendUnavailable)) throw error;
    return { status: "success", email_sent: false, type: "org" };
  }
}

/** Workspace resends renew for seven days. Members reminders keep the original deadline. */
export async function resendInvite(ctx: InviteCtx, who: Signed, inviteId: string) {
  const { store, now, deps } = ctx;
  const me = await onboardedUser(store, who);
  const l = await load(store, inviteId, false);
  if (!l) throw new NotFoundError("invite.not_found");
  if (l.invite.accepted_at)
    throw new BadRequestError("invite.already_accepted", {
      message: "Invite has already been accepted",
    });
  const orgId = await orgOf(store, l);
  if (!orgId) throw new NotFoundError("invite.not_found");
  const { orgAdmin, inviter } = await inviterOrOrgAdmin(store, orgId, l.invite.invited_by, me.id);
  // A demoted inviter may no longer be able to invite.
  let stillMayInvite = false;
  if (inviter && l.type === "workspace") {
    const access = await resolveWorkspace(
      new DrizzleAccessStore(deps.db),
      l.invite.workspace_id,
      { ...who, appUserId: me.id },
      now,
    );
    stillMayInvite = Boolean(access && !access.limitedTo && hasPolicy(access, "member:invite"));
  }
  if (!(stillMayInvite || orgAdmin)) throw new ForbiddenError("invite.resend_forbidden");
  // Only a workspace resend renews access. Members reminders keep their original deadline.
  if (l.type === "workspace") requireRoleConfirmation(who, l.invite.role || "member");
  await deps.limiter.check(RESEND_LIMIT, me.id);

  if (l.type === "org") return resendMembership(ctx, who, l.invite);
  const expires = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  await store.updateWorkspaceInvite(inviteId, { expires_at: expires });

  const inviterName = me.display_name || "Your organisation";
  const email = l.invite.email.toLowerCase();
  const role = l.invite.role || "member";
  const hash = inviteHash(deps.settings.inviteHashSecret, inviteId);
  const base = { dashboardUrl: deps.settings.dashboardUrl, hash, inviterName, role, email };

  const language = await recipientLocale(deps.db, email, me.id);
  const lang = language ? { language } : {};
  let queued = true;
  try {
    const ws = await store.workspace(l.invite.workspace_id);
    const wsName = ws?.name || "a workspace";
    const url = resendAcceptUrl({ ...base, type: "workspace", subjectName: wsName });
    await deps.jobs.enqueue(sendEmail, {
      ...lang,
      to: email,
      subject: `${inviterName} invited you to collaborate on dembrane`,
      template: "workspace_invite",
      data: { inviter_name: inviterName, workspace_name: wsName, invite_url: url },
      context: `resend workspace_invite / invite ${inviteId}`,
    });
  } catch {
    queued = false;
  }
  return { status: "success", email_sent: queued, type: l.type };
}

/**
 * Only a verified manager can revoke a Members invitation. Workspace invitations
 * may also be revoked by their inviter or a workspace admin or owner. A second revoke answers already_revoked, after
 * the same permission check, so ids cannot be fingerprinted.
 */
export async function revokeInvite(ctx: InviteCtx, who: Signed, inviteId: string) {
  const { store, now, deps } = ctx;
  const me = await onboardedUser(store, who);
  const l = await load(store, inviteId, true);
  if (!l) throw new NotFoundError("invite.not_found");
  if (l.invite.accepted_at)
    throw new BadRequestError("invite.already_accepted", {
      message: "Invite has already been accepted",
    });
  const orgId = await orgOf(store, l);
  if (!orgId) throw new NotFoundError("invite.not_found");
  const { orgAdmin, inviter } = await inviterOrOrgAdmin(store, orgId, l.invite.invited_by, me.id);
  let wsAdmin = false;
  if (l.type === "workspace" && !(inviter || orgAdmin)) {
    const access = await resolveWorkspace(
      new DrizzleAccessStore(deps.db),
      l.invite.workspace_id,
      { ...who, appUserId: me.id },
      now,
    );
    // A support visit holds the admin role to read; invites stay the customer's to manage.
    if (access?.limitedTo)
      throw new ForbiddenError("access.support_session_limited", { message: "Access denied" });
    wsAdmin = access?.role === "admin" || access?.role === "owner";
  }
  if (!(inviter || orgAdmin || wsAdmin)) throw new ForbiddenError("invite.revoke_forbidden");
  const patch = { deleted_at: now.toISOString() };
  if (l.type === "org")
    return withOrgInvite(deps.db, l.invite, async (locked, current, at) => {
      await requireManager(locked, who, current, "revoke");
      if (current.accepted_at) throw new BadRequestError("invite.already_accepted");
      if (current.deleted_at) return { status: "already_revoked", type: "org" };
      await locked.updateOrgInvite(inviteId, { deleted_at: at.toISOString() });
      return { status: "success", type: "org" };
    });
  if (l.invite.deleted_at) return { status: "already_revoked", type: l.type };
  await store.updateWorkspaceInvite(inviteId, patch);
  return { status: "success", type: l.type };
}
