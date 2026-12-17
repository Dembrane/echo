import { madeForDemo, ORG_ROLES, staffGuestTakesNoSeat } from "@dembrane/access";
import { type Db, schema } from "@dembrane/db";
import { and, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { type EffectiveMember, seatState, seatUserIds } from "../members";

type ReadTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Scope = { id: string; billingAccountId: string };
const {
  workspace,
  workspace_membership: members,
  org_membership,
  app_user,
  project,
  conversation,
} = schema;

/** Calculate the current UTC month's workspace totals inside echo's read transaction.
 * Only counts cross the boundary. Deduplicate seat holders across a pooled plan here. */
export async function readUsage(tx: ReadTransaction, scope: Scope[], capturedAt: string) {
  const byWorkspace = new Map<
    string,
    { seconds: number; members: number; externals: number; observers: number }
  >();
  const pooled = new Map<string, Set<string>>();
  if (!scope.length) return { byWorkspace, pooled };
  const ids = scope.map((w) => w.id);
  const month = `${capturedAt.slice(0, 7)}-01T00:00:00.000Z`;
  const rows = await tx
    .select({
      id: workspace.id,
      demo: sql<
        string | null
      >`case when json_typeof(${workspace.settings}->'made_for_demo')='string' then ${workspace.settings}->>'made_for_demo' end`,
      reset: sql<string | null>`${workspace.settings}->>'usage_reset_at'`,
    })
    .from(workspace)
    .where(inArray(workspace.id, ids));
  const demos = new Set<string>();
  const byStart = new Map<string, string[]>();
  for (const row of rows) {
    if (madeForDemo({ made_for_demo: row.demo })) demos.add(row.id);
    const reset = row.reset ? Date.parse(row.reset) : Number.NaN;
    const start =
      reset >= Date.parse(month) && reset < Date.parse(capturedAt)
        ? new Date(reset).toISOString()
        : month;
    const collection = byStart.get(start) ?? [];
    collection.push(row.id);
    byStart.set(start, collection);
  }
  const seconds = new Map<string, number>();
  const recordings = await tx
    .select({
      id: project.workspace_id,
      total: sql<string>`sum(${conversation.duration}::double precision)`,
    })
    .from(project)
    .innerJoin(conversation, eq(conversation.project_id, project.id))
    .where(
      and(
        isNull(project.deleted_at),
        eq(project.is_sample, false),
        isNull(conversation.deleted_at),
        lt(conversation.created_at, capturedAt),
        or(
          ...[...byStart].map(([start, workspaces]) =>
            and(inArray(project.workspace_id, workspaces), gte(conversation.created_at, start)),
          ),
        ),
      ),
    )
    .groupBy(project.workspace_id);
  for (const r of recordings) if (r.id) seconds.set(r.id, Number(r.total ?? 0));
  const direct = await tx
    .select({
      workspaceId: members.workspace_id,
      id: members.user_id,
      role: members.role,
      email: app_user.email,
      inOrganisation: org_membership.user_id,
    })
    .from(members)
    .innerJoin(workspace, eq(members.workspace_id, workspace.id))
    .innerJoin(app_user, eq(members.user_id, app_user.id))
    .leftJoin(
      org_membership,
      and(
        eq(org_membership.org_id, workspace.org_id),
        eq(org_membership.user_id, members.user_id),
        isNull(org_membership.deleted_at),
        inArray(org_membership.role, ORG_ROLES),
      ),
    )
    .where(
      and(
        inArray(members.workspace_id, ids),
        isNull(members.deleted_at),
        sql`${members.source}<>'staff_support'`,
        or(isNull(members.expires_at), gt(members.expires_at, capturedAt)),
      ),
    );
  const seats = new Map<string, EffectiveMember[]>();
  for (const m of direct) {
    if (demos.has(m.workspaceId) || staffGuestTakesNoSeat(m.email, !!m.inOrganisation)) continue;
    const list = seats.get(m.workspaceId) ?? [];
    list.push({ user_id: m.id, role: m.role, source: "direct" });
    seats.set(m.workspaceId, list);
  }
  for (const w of scope) {
    const list = seats.get(w.id) ?? [];
    const [, internal, externals, observers] = seatState(list);
    byWorkspace.set(w.id, {
      seconds: seconds.get(w.id) ?? 0,
      members: internal,
      externals,
      observers,
    });
    const all = pooled.get(w.billingAccountId) ?? new Set<string>();
    for (const id of seatUserIds(list)) all.add(id);
    pooled.set(w.billingAccountId, all);
  }
  return { byWorkspace, pooled };
}
