import {
  customPolicies,
  deriveWorkspaceRole,
  membershipPolicies,
  normaliseRole,
  ORG_POLICIES,
  ORG_ROLE_POLICIES,
  ORG_ROLES,
  POLICIES,
  type Policy,
  ROLE_POLICIES,
  SUPPORT_APPROVED,
  SUPPORT_READ_ONLY,
  staffPoliciesOf,
  supportName,
  TIER_REQUIRED,
  WORKSPACE_ROLES,
  workspaceReach,
} from "@dembrane/access";
import { memberFacts } from "@dembrane/auth";
import { newId } from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { requireOnboarded } from "../context";
import { iso } from "../db";
import { clock, type TenancyDeps } from "../deps";
import {
  acceptedOrgInvites,
  acceptedWorkspaceInvites,
  activeMemberships,
  insertReview,
  lastReview,
  liveAgentGrants,
  liveWebhooks,
  openOrgInvites,
  openWorkspaceInvites,
  orgMembershipRows,
  type Person,
  people,
  privateProjectRows,
  shareRows,
} from "../storage/access-report";
import { liveRoles } from "../storage/roles";
import { orgWorkspaces } from "../storage/tenancy";
import { csvText, reportText } from "./access-report-text";
import { requireOrgManager } from "./roles";
import { requiresTwoStep, type TwoStepStatus, twoStepStatus } from "./two-step";

/** How a person got what a row describes. */
export type AccessKind = "organisation" | "direct" | "inherited" | "project_share" | "support";

export interface AccessRow {
  user_id: string;
  name: string;
  email: string;
  /** dembrane staff, shown to the organisation's admins by name with no address. */
  dembrane_support: boolean;
  workspace_id: string | null;
  workspace_name: string | null;
  project_id: string | null;
  project_name: string | null;
  /**
   * True on a workspace row whose holder opens projects: it stands for every project of the
   * workspace that is not private, which get no rows of their own.
   */
  covers_open_projects: boolean;
  /** The built-in role name; for a custom role holder, member or external. */
  role: string;
  custom_role: string | null;
  /** Permissions given on top of a built-in role. */
  extra_permissions: string[];
  access: AccessKind;
  /** Null where it was never recorded. */
  since: string | null;
  granted_by: string | null;
  invitation_accepted_at: string | null;
  invited_by: string | null;
  expires_at: string | null;
  last_sign_in_at: string | null;
  /** As on the Sign-in page; null where it is not the reader's to know. */
  two_step_sign_in: TwoStepStatus | null;
  two_step_skips_left: number | null;
}

export type AccessReport = Awaited<ReturnType<ReturnType<typeof accessReportService>["get"]>>;

/** An invite accepted this long before a membership began still counts as how it began. */
const SAME_MOMENT_MS = 60_000;

export interface InvitationRow {
  email: string;
  /** Null for an invitation to the organisation itself. */
  workspace_name: string | null;
  project_name: string | null;
  role: string;
  invited_by: string | null;
  invited_at: string | null;
  expires_at: string | null;
}

export interface AgentRow {
  user_id: string;
  name: string;
  email: string;
  dembrane_support: boolean;
  /** What the agent calls itself. */
  agent: string;
  connected_at: string | null;
  last_used_at: string | null;
  expires_at: string | null;
}

export interface WebhookRow {
  name: string;
  /** The receiving server only: an address can carry a key. */
  host: string;
  workspace_name: string;
  project_name: string;
  status: string;
  created_by: string | null;
  created_at: string | null;
}

function hostOf(url: string | null): string {
  try {
    return new URL(url ?? "").host;
  } catch {
    return "";
  }
}

const stamp = (v: string | Date | null | undefined) => (v ? new Date(v).toISOString() : null);

/** One person's standing in one workspace, before it is spread over the projects. */
interface Standing {
  userId: string;
  role: string;
  customRole: string | null;
  extra: Policy[];
  policies: ReadonlySet<Policy>;
  access: AccessKind;
  since: string | null;
  grantedBy: string | null;
  invite: { acceptedAt: string; invitedBy: string | null } | null;
  expiresAt: string | null;
}

export function accessReportService(deps: TenancyDeps) {
  const { db } = deps;

  return {
    /** An owner or admin saying they have looked over who has access. */
    async review(who: Signed, orgId: string) {
      const member = requireOnboarded(who);
      await requireOrgManager(db, orgId, member);
      const by = (await people(db, [member.appUserId])).get(member.appUserId);
      const reviewerName = by?.name || by?.email || "";
      const reviewedAt = clock(deps);
      await insertReview(db, {
        id: newId(),
        orgId,
        reviewedBy: member.appUserId,
        reviewerName,
        reviewedAt,
      });
      return { by: reviewerName, at: reviewedAt.toISOString() };
    },

    /**
     * Who can reach what in the organisation and why, and what every role allows. Access is
     * worked out with the rules requests are checked with (@dembrane/access), so a row
     * means that person can open that workspace or project now. Only private projects are
     * listed one by one, so the report grows with people and workspaces, not with every
     * project. Owners and admins read every workspace.
     */
    async get(who: Signed, orgId: string) {
      const member = requireOnboarded(who);
      const { org } = await requireOrgManager(db, orgId, member);
      const now = clock(deps);
      const workspaces = await orgWorkspaces(db, orgId);
      const wsIds = workspaces.map((w) => w.id);
      const memberships = await activeMemberships(db, wsIds, iso(now));
      const [orgRows, projects, roles, wsInvites, orgInvites] = await Promise.all([
        orgMembershipRows(db, orgId),
        privateProjectRows(db, wsIds),
        liveRoles(db, orgId),
        acceptedWorkspaceInvites(db, wsIds),
        acceptedOrgInvites(db, orgId),
      ]);
      const [orgOpen, wsOpen, grants, webhooks, reviewed] = await Promise.all([
        openOrgInvites(db, orgId, iso(now)),
        openWorkspaceInvites(db, wsIds, iso(now)),
        liveAgentGrants(db, orgId, iso(now)),
        liveWebhooks(db, wsIds),
        lastReview(db, orgId),
      ]);
      // A support visit may change things only while the customer's approval lasts, which
      // the access store decides.
      const approved = new Set<string>();
      for (const m of memberships) {
        if (m.source !== "staff_support") continue;
        const held = await deps.accessStore.workspaceMembership(m.workspace_id, m.user_id, now);
        if (held?.supportApproved) approved.add(m.id);
      }
      const shares = await shareRows(
        db,
        projects.map((p) => p.id),
      );
      const subjects = [...orgRows, ...memberships].map((m) => m.user_id);
      const granters = [
        ...[...orgRows, ...memberships, ...shares].map((m) => m.granted_by),
        ...[...wsInvites, ...orgInvites, ...orgOpen].map((i) => i.invited_by),
        ...wsOpen.map((i) => i.invite.invited_by),
        ...grants.map((g) => g.app_user_id),
        ...webhooks.map((w) => w.createdBy),
      ].filter((x): x is string => Boolean(x));
      const known = await people(db, [...new Set([...subjects, ...granters])]);
      const required = await requiresTwoStep(db, orgId);
      const twoStep = new Map(
        (await memberFacts(db, orgId, now)).map((m) => [m.appUserId, twoStepStatus(m, required)]),
      );
      // Someone who only holds a project share is asked nothing by the organisation.
      const twoStepOf = (p: Person) =>
        p.twoStep === null
          ? null
          : (twoStep.get(p.id) ?? {
              status: p.twoStep ? ("app" as const) : ("not_set_up" as const),
              skipsLeft: null,
            });
      // Staff reading the report see everyone whole; anyone else reads staff by name only.
      const forCustomer = staffPoliciesOf(who).size === 0;
      const visitors = new Set(
        memberships.filter((m) => m.source === "staff_support").map((m) => m.user_id),
      );
      const masked = (id: string) =>
        forCustomer && (visitors.has(id) || known.get(id)?.staff === true);
      const nameOf = (id: string | null | undefined) => {
        const p = id ? known.get(id) : null;
        if (!p) return null;
        return masked(p.id) ? supportName(p.name) : p.name || p.email;
      };
      const emailOf = (id: string) => known.get(id)?.email.trim().toLowerCase() ?? "";

      const roleById = new Map(roles.map((r) => [r.id, r]));
      const orgRole = new Map<string, (typeof orgRows)[number]>();
      for (const m of orgRows) if (!orgRole.has(m.user_id)) orgRole.set(m.user_id, m);

      // Latest accepted invite wins: the rows come oldest first.
      const wsInvite = new Map<string, (typeof wsInvites)[number]>();
      const projectInvite = new Map<string, (typeof wsInvites)[number]>();
      for (const i of wsInvites) {
        const email = i.email.trim().toLowerCase();
        wsInvite.set(`${i.workspace_id}:${email}`, i);
        if (i.project_id) projectInvite.set(`${i.project_id}:${email}`, i);
      }
      const orgInvite = new Map(orgInvites.map((i) => [i.email.trim().toLowerCase(), i]));

      /** The invite behind a grant that began at `began`; an older one belongs to an earlier stay. */
      const inviteFor = (
        invite: { accepted_at: string | null; invited_by: string | null } | undefined,
        began: string | null,
      ) => {
        if (!invite?.accepted_at) return null;
        if (began && Date.parse(invite.accepted_at) < Date.parse(began) - SAME_MOMENT_MS)
          return null;
        return { acceptedAt: invite.accepted_at, invitedBy: invite.invited_by };
      };

      const rows: AccessRow[] = [];
      const row = (
        s: Standing,
        ws: { id: string; name: string | null } | null,
        project: { id: string; name: string | null } | null,
      ) => {
        const p = known.get(s.userId);
        if (!p) return;
        // A visit is dembrane's staff: how they sign in is not the customer's to read.
        const visit = s.access === "support";
        const support = masked(s.userId);
        rows.push({
          user_id: s.userId,
          // A name that holds an address says no more than the address would.
          name: support && p.name.includes("@") ? "" : p.name,
          email: support ? "" : p.email,
          dembrane_support: support,
          workspace_id: ws?.id ?? null,
          workspace_name: ws ? (ws.name ?? "") : null,
          project_id: project?.id ?? null,
          project_name: project ? (project.name ?? "") : null,
          covers_open_projects: Boolean(ws && !project && s.policies.has("project:read")),
          role: s.role,
          custom_role: s.customRole,
          extra_permissions: s.extra,
          access: s.access,
          since: stamp(s.since),
          granted_by: nameOf(s.grantedBy ?? s.invite?.invitedBy),
          invitation_accepted_at: stamp(s.invite?.acceptedAt),
          invited_by: nameOf(s.invite?.invitedBy),
          expires_at: stamp(s.expiresAt),
          last_sign_in_at: visit ? null : stamp(p.lastSignInAt),
          two_step_sign_in: visit ? null : (twoStepOf(p)?.status ?? null),
          two_step_skips_left: visit ? null : (twoStepOf(p)?.skipsLeft ?? null),
        });
      };

      for (const m of orgRole.values())
        row(
          {
            userId: m.user_id,
            role: m.role,
            customRole: null,
            extra: [],
            policies: new Set(),
            access: "organisation",
            since: m.granted_at ?? m.created_at,
            grantedBy: m.granted_by,
            invite: inviteFor(orgInvite.get(emailOf(m.user_id)), m.created_at),
            expiresAt: null,
          },
          null,
          null,
        );

      const sharesByProject = new Map<string, Map<string, (typeof shares)[number]>>();
      for (const s of shares) {
        const of = sharesByProject.get(s.project_id) ?? new Map();
        if (!of.has(s.user_id)) of.set(s.user_id, s);
        sharesByProject.set(s.project_id, of);
      }

      for (const ws of workspaces) {
        const standings: Standing[] = [];
        const direct = new Set<string>();
        for (const m of memberships) {
          if (m.workspace_id !== ws.id || direct.has(m.user_id)) continue;
          // A direct row wins over the organisation role even when it grants less.
          direct.add(m.user_id);
          const role = normaliseRole(m.role);
          if (!role) continue;
          const support = m.source === "staff_support";
          const custom =
            !support && m.custom_role_id ? (roleById.get(m.custom_role_id) ?? null) : undefined;
          standings.push({
            userId: m.user_id,
            role,
            customRole: custom === undefined ? null : (custom?.name ?? ""),
            extra:
              support || custom !== undefined
                ? []
                : customPolicies(m.custom_policies).filter((p) => !ROLE_POLICIES[role].has(p)),
            policies: support
              ? approved.has(m.id)
                ? SUPPORT_APPROVED
                : SUPPORT_READ_ONLY
              : membershipPolicies(
                  role,
                  m.custom_policies,
                  custom === undefined ? undefined : { policies: custom?.policies },
                ),
            access: support ? "support" : "direct",
            since: m.granted_at ?? m.created_at,
            grantedBy: m.granted_by,
            invite: support
              ? null
              : inviteFor(wsInvite.get(`${ws.id}:${emailOf(m.user_id)}`), m.created_at),
            expiresAt: m.expires_at,
          });
        }
        const view = workspaceReach(ws);
        for (const m of orgRole.values()) {
          if (direct.has(m.user_id)) continue;
          const role = deriveWorkspaceRole(view, m.role, m.user_id);
          if (!role) continue;
          standings.push({
            userId: m.user_id,
            role,
            customRole: null,
            extra: [],
            policies: ROLE_POLICIES[role],
            access: "inherited",
            since: m.granted_at ?? m.created_at,
            grantedBy: m.granted_by,
            invite: inviteFor(orgInvite.get(emailOf(m.user_id)), m.created_at),
            expiresAt: null,
          });
        }
        for (const s of standings) row(s, ws, null);

        for (const project of projects.filter((p) => p.workspace_id === ws.id))
          for (const s of standings) {
            if (!s.policies.has("project:read")) continue;
            // As resolveProject: a private project opens to admins, owners and its shares.
            if (s.role === "admin" || s.role === "owner") {
              row(s, ws, project);
              continue;
            }
            const share = sharesByProject.get(project.id)?.get(s.userId);
            if (!share) continue;
            row(
              {
                ...s,
                access: "project_share",
                since: share.created_at,
                grantedBy: share.granted_by,
                invite: inviteFor(
                  projectInvite.get(`${project.id}:${emailOf(s.userId)}`),
                  share.created_at,
                ),
              },
              ws,
              project,
            );
          }
      }

      const by = (a: string | null, b: string | null) => (a ?? "").localeCompare(b ?? "");
      rows.sort(
        (a, b) =>
          by(a.name || a.email, b.name || b.email) ||
          by(a.user_id, b.user_id) ||
          by(a.workspace_name, b.workspace_name) ||
          by(a.workspace_id, b.workspace_id) ||
          by(a.project_name, b.project_name) ||
          by(a.project_id, b.project_id),
      );

      const workspaceName = new Map(workspaces.map((w) => [w.id, w.name ?? ""]));
      const invited = (
        i: {
          email: string;
          role: string;
          invited_by: string | null;
          created_at: string | null;
          expires_at: string;
        },
        workspace: string | null,
        project: string | null,
      ): InvitationRow => ({
        email: i.email,
        workspace_name: workspace,
        project_name: project,
        role: i.role,
        invited_by: nameOf(i.invited_by),
        invited_at: stamp(i.created_at),
        expires_at: stamp(i.expires_at),
      });
      const invitations = [
        ...wsOpen.map((i) =>
          invited(i.invite, workspaceName.get(i.invite.workspace_id) ?? "", i.projectName),
        ),
        ...orgOpen.map((i) => invited(i, null, null)),
      ].sort((a, b) => a.email.localeCompare(b.email));
      const agents: AgentRow[] = grants.flatMap((g) => {
        const p = known.get(g.app_user_id);
        if (!p) return [];
        const support = masked(p.id);
        return [
          {
            user_id: p.id,
            name: support && p.name.includes("@") ? "" : p.name,
            email: support ? "" : p.email,
            dembrane_support: support,
            agent: g.client_name ?? "",
            connected_at: stamp(g.created_at),
            last_used_at: stamp(g.last_used_at),
            expires_at: stamp(g.expires_at),
          },
        ];
      });
      const hooks: WebhookRow[] = webhooks.map((w) => ({
        name: w.name ?? "",
        host: hostOf(w.url),
        workspace_name: workspaceName.get(w.workspaceId ?? "") ?? "",
        project_name: w.projectName ?? "",
        status: w.status,
        created_by: nameOf(w.createdBy),
        created_at: stamp(w.createdAt),
      }));

      return {
        organisation: { id: orgId, name: org.name ?? "" },
        invitations,
        agents,
        webhooks: hooks,
        last_review: reviewed
          ? { by: reviewed.reviewerName, at: reviewed.reviewedAt.toISOString() }
          : null,
        generated_at: now.toISOString(),
        people: rows,
        matrix: {
          permissions: [
            ...POLICIES.map((key) => ({
              key: key as string,
              scope: "workspace" as const,
              needs_plan: TIER_REQUIRED[key] ?? null,
            })),
            ...ORG_POLICIES.map((key) => ({
              key: key as string,
              scope: "organisation" as const,
              needs_plan: null,
            })),
          ],
          roles: [
            ...WORKSPACE_ROLES.map((name) => ({
              name: name as string,
              kind: "workspace" as const,
              permissions: [...ROLE_POLICIES[name]] as string[],
            })),
            ...roles.map((r) => ({
              name: r.name,
              kind: "custom" as const,
              permissions: customPolicies(r.policies) as string[],
            })),
            ...ORG_ROLES.map((name) => ({
              name: name as string,
              kind: "organisation" as const,
              permissions: [...ORG_ROLE_POLICIES[name]] as string[],
            })),
          ],
        },
      };
    },
  };
}

/** One line per person and place. */
export function peopleCsv(report: AccessReport, language: string | null): string {
  const t = reportText(language);
  return csvText([
    t.peopleColumns,
    ...report.people.map((r) => [
      r.dembrane_support ? supportName(r.name) : r.name,
      r.email,
      r.workspace_name ?? "",
      r.project_name ?? (r.covers_open_projects ? t.openProjects : ""),
      r.custom_role ?? t.role(r.role),
      r.custom_role === null ? t.roleKind.builtIn : t.roleKind.custom,
      r.extra_permissions.map(t.permission).join("; "),
      t.access[r.access],
      r.since ?? "",
      r.granted_by ?? "",
      r.invitation_accepted_at ?? "",
      r.invited_by ?? "",
      r.expires_at ?? "",
      r.last_sign_in_at ?? "",
      r.two_step_sign_in === null ? "" : t.twoStep(r.two_step_sign_in, r.two_step_skips_left ?? 0),
    ]),
  ]);
}

/** Invitations nobody has accepted yet. */
export function invitationsCsv(report: AccessReport, language: string | null): string {
  const t = reportText(language);
  return csvText([
    t.invitationColumns,
    ...report.invitations.map((i) => [
      i.email,
      i.workspace_name ?? "",
      i.project_name ?? "",
      t.role(i.role),
      i.invited_by ?? "",
      i.invited_at ?? "",
      i.expires_at ?? "",
    ]),
  ]);
}

export function agentsCsv(report: AccessReport, language: string | null): string {
  const t = reportText(language);
  return csvText([
    t.agentColumns,
    ...report.agents.map((a) => [
      a.dembrane_support ? supportName(a.name) : a.name,
      a.email,
      a.agent,
      a.connected_at ?? "",
      a.last_used_at ?? "",
      a.expires_at ?? "",
    ]),
  ]);
}

export function webhooksCsv(report: AccessReport, language: string | null): string {
  const t = reportText(language);
  return csvText([
    t.webhookColumns,
    ...report.webhooks.map((w) => [
      w.name,
      w.host,
      w.workspace_name,
      w.project_name,
      w.status,
      w.created_by ?? "",
      w.created_at ?? "",
    ]),
  ]);
}

/** Every permission against every role. */
export function permissionsCsv(report: AccessReport, language: string | null): string {
  const t = reportText(language);
  const roles = report.matrix.roles;
  const held = roles.map((r) => new Set(r.permissions));
  return csvText([
    [
      t.permissionColumns.permission,
      t.permissionColumns.code,
      t.permissionColumns.appliesTo,
      t.permissionColumns.plan,
      ...roles.map((r) =>
        r.kind === "custom"
          ? `${r.name} (${t.roleKind.custom})`
          : `${t.role(r.name)} (${t.scope[r.kind]})`,
      ),
    ],
    ...report.matrix.permissions.map((p) => [
      t.permission(p.key),
      p.key,
      t.scope[p.scope],
      p.needs_plan ?? "",
      ...roles.map((r, i) => {
        // An organisation role is not asked about workspace permissions, nor the reverse.
        const applies = (r.kind === "organisation") === (p.scope === "organisation");
        return applies ? (held[i]?.has(p.key) ? t.yes : t.no) : "";
      }),
    ]),
  ]);
}
