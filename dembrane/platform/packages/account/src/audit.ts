import {
  heldOrgIds,
  isOrgHeld,
  ORG_MANAGERS,
  requireStaff,
  type StaffAudit,
  staffPoliciesOf,
  supportName,
} from "@dembrane/access";
import {
  type ActorLookup,
  type AuditFilter,
  type AuditRow,
  type AuditStore,
  actionLabels,
  actorLookup,
  auditStore,
  HOLD_RETENTION_MONTHS,
  isUuidText,
  MAX_RETENTION_MONTHS,
  MIN_RETENTION_MONTHS,
  noteChange,
  objectLabels,
  type ReadScope,
} from "@dembrane/audit";
import { ForbiddenError, NotFoundError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Env, requireUser, riskGuard, type Signed, typedName, v } from "@dembrane/http";
import { Hono } from "hono";
import type { AccountApiDeps } from "./routes";

const EXPORT_BATCH = 1_000;

/** "a,b" or repeated values; blanks dropped. */
export function csv(value: string | null): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The organisations whose whole trail this person reads: those they own or administer. */
const managed = async (store: AuditStore, who: Signed) =>
  who.appUserId
    ? (await store.managedOrganisations(who.appUserId, ORG_MANAGERS)).filter(
        (o) => !isOrgHeld(o.id),
      )
    : [];

async function requireManager(store: AuditStore, who: Signed, orgId: string) {
  const found = (await managed(store, who)).find((o) => o.id === orgId);
  if (!found) throw new ForbiddenError("access.forbidden");
  return found;
}

/**
 * Without an organisation, everyone reads their own actions, staff included. With one, its
 * owners and admins read everything in it and nobody else reads anything.
 */
async function readScope(
  store: AuditStore,
  actors: ActorLookup,
  who: Signed,
  orgId: string | null,
): Promise<ReadScope> {
  if (!orgId) {
    const all = who.appUserId ? await actors.organisationsOf(who.appUserId, who.isStaff) : [];
    // Their own actions in an organisation they cannot open yet wait with the rest of it.
    const memberOf = all.filter((id) => !isOrgHeld(id));
    return { org: null, accountId: who.directusUserId, memberOf, held: heldOrgIds() };
  }
  await requireManager(store, who, orgId);
  return { org: orgId };
}

/**
 * Whether dembrane staff are named without their addresses and browser: in an organisation's
 * trail, to a reader who is not staff. Everyone reads their own entries whole.
 */
const masksStaff = (scope: ReadScope, who: Signed) =>
  scope.org !== null && staffPoliciesOf(who).size === 0;

/** The words for an entry's action and object, in the reader's language. */
function wordsIn(language: string | null) {
  return { action: actionLabels(language), object: objectLabels(language) };
}

export function auditItem(
  { event: e, staffName, workspaceName, projectName, objectName }: AuditRow,
  say: ReturnType<typeof wordsIn>,
  maskStaff: boolean,
) {
  const masked = maskStaff && e.actorKind === "staff";
  return {
    id: e.seq,
    event_id: e.eventId,
    timestamp: e.occurredAt.toISOString(),
    action: e.action,
    action_label: say.action(e.action),
    object_type: e.objectType,
    object_label: say.object(e.objectType),
    /** Null for an object without a name, or one that is gone and left none behind. */
    object_name: objectName,
    object_id: e.objectId,
    count: e.itemCount,
    /** What a change of settings was and is; empty for everything else. */
    changes: e.details ?? [],
    result: e.result,
    status: e.status,
    ip: masked ? null : e.ip,
    user_agent: masked ? null : e.userAgent,
    host: e.host,
    application: e.application,
    request_id: e.requestId,
    actor: {
      id: e.actorUserId,
      email: masked ? null : e.actorEmail,
      /** What to call a masked member of staff; null wherever the address says who. */
      name: masked ? supportName(staffName) : null,
      kind: e.actorKind,
    },
    org_id: e.orgId,
    workspace_id: e.workspaceId,
    workspace_name: workspaceName,
    project_id: e.projectId,
    project_name: projectName,
  };
}

export type AuditItem = ReturnType<typeof auditItem>;

const settingValue = (v: unknown) =>
  v === null ? "none" : Array.isArray(v) ? v.join(" ") : String(v);
const change = (c: { field: string; from: unknown; to: unknown }) =>
  `${c.field}: ${settingValue(c.from)} -> ${settingValue(c.to)}`;

const CSV_COLUMNS: readonly (readonly [string, (i: AuditItem) => unknown])[] = [
  ["sequence", (i) => i.id],
  ["event_id", (i) => i.event_id],
  ["time_utc", (i) => i.timestamp],
  ["user_email", (i) => i.actor.email],
  ["user_name", (i) => i.actor.name],
  ["user_id", (i) => i.actor.id],
  ["user_kind", (i) => i.actor.kind],
  ["action", (i) => i.action],
  ["action_label", (i) => i.action_label],
  ["object_type", (i) => i.object_type],
  ["object_label", (i) => i.object_label],
  ["object_name", (i) => i.object_name],
  ["object_id", (i) => i.object_id],
  ["count", (i) => i.count],
  ["changes", (i) => i.changes.map(change).join("; ")],
  ["result", (i) => i.result],
  ["status", (i) => i.status],
  ["ip_address", (i) => i.ip],
  ["user_agent", (i) => i.user_agent],
  ["host", (i) => i.host],
  ["application", (i) => i.application],
  ["request_id", (i) => i.request_id],
  ["organisation_id", (i) => i.org_id],
  ["workspace_id", (i) => i.workspace_id],
  ["workspace_name", (i) => i.workspace_name],
  ["project_id", (i) => i.project_id],
  ["project_name", (i) => i.project_name],
];

/**
 * One CSV cell, quoted. A value a spreadsheet would run as a formula starts with an
 * apostrophe: user agents and names are typed by people outside the organisation.
 */
export function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** The whole filtered set as a file, read and sent a batch at a time. */
function exportStream(
  store: AuditStore,
  scope: ReadScope,
  f: AuditFilter,
  format: "csv" | "json",
  ascending: boolean,
  say: ReturnType<typeof wordsIn>,
  maskStaff: boolean,
) {
  const encoder = new TextEncoder();
  let after: number | undefined;
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(
        encoder.encode(
          format === "csv" ? `${CSV_COLUMNS.map(([name]) => name).join(",")}\r\n` : "[",
        ),
      );
    },
    async pull(ctrl) {
      const rows = await store.page(scope, f, { limit: EXPORT_BATCH, after, ascending });
      const items = rows.map((row) => auditItem(row, say, maskStaff));
      const text =
        format === "csv"
          ? items
              .map((i) => `${CSV_COLUMNS.map(([, of]) => csvCell(of(i))).join(",")}\r\n`)
              .join("")
          : items.map((i, n) => `${sent + n ? "," : ""}${JSON.stringify(i)}`).join("");
      sent += items.length;
      after = items.at(-1)?.id;
      if (text) ctrl.enqueue(encoder.encode(text));
      if (items.length < EXPORT_BATCH) {
        if (format === "json") ctrl.enqueue(encoder.encode("]"));
        ctrl.close();
      }
    },
  });
}

const moment = v.refine(v.str({ max: 40 }), (s) =>
  Number.isNaN(Date.parse(s)) ? "expected a date and time" : null,
);
const uuid = v.refine(v.str(), (s) => (isUuidText(s) ? null : "expected an id"));
const day = v.refine(v.str(), (s) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
    ? null
    : "expected a date as YYYY-MM-DD",
);

const FILTER_QUERY = {
  org_id: v.optional(uuid),
  from: v.optional(moment),
  to: v.optional(moment),
  person: v.optional(uuid),
  actions: v.optional(v.str({ max: 4000 })),
  workspace_id: v.optional(uuid),
  project_id: v.optional(uuid),
  sort: v.withDefault(v.literal(["asc", "desc"]), "desc"),
};

/** The reader's language, for the words beside each action; English when not given. */
const LANGUAGE = v.optional(v.str({ max: 16 }));

const filterOf = (q: {
  from: string | null;
  to: string | null;
  person: string | null;
  actions: string | null;
  workspace_id: string | null;
  project_id: string | null;
}): AuditFilter => ({
  from: q.from ? new Date(q.from) : undefined,
  to: q.to ? new Date(q.to) : undefined,
  person: q.person ?? undefined,
  actions: csv(q.actions),
  workspaceId: q.workspace_id ?? undefined,
  projectId: q.project_id ?? undefined,
});

/**
 * The audit trail on the settings page (/api/user-settings/audit-logs: list, filter
 * options, export) and how long an organisation keeps it.
 */
export function auditRoutes(deps: {
  db: Db;
  staffAudit: StaffAudit;
  dashboardUrl: string;
  onRetentionShortened: AccountApiDeps["onRetentionShortened"];
}) {
  const store = auditStore(deps.db);
  const actors = actorLookup(deps.db);
  const base = "/api/user-settings/audit-logs";
  const retention = "/api/v2/orgs/:org_id/audit-retention";

  const retentionOf = async (orgId: string) => {
    const r = await store.retention(orgId);
    return {
      months: r.months,
      hold_until: r.holdUntil,
      min_months: MIN_RETENTION_MONTHS,
      max_months: MAX_RETENTION_MONTHS,
      hold_months: HOLD_RETENTION_MONTHS,
    };
  };

  const months = v.int({ ge: MIN_RETENTION_MONTHS, le: MAX_RETENTION_MONTHS });

  return new Hono<Env>()
    .get(base, async (c) => {
      const who = requireUser(c);
      const { query } = await v.validate(c, {
        query: {
          ...FILTER_QUERY,
          language: LANGUAGE,
          cursor: v.optional(v.int({ ge: 0 })),
          page_size: v.withDefault(v.int({ ge: 1, le: 500 }), 25),
        },
      });
      const scope = await readScope(store, actors, who, query.org_id);
      // One extra row tells whether another page exists, so nothing is counted.
      const fetched = await store.page(scope, filterOf(query), {
        limit: query.page_size + 1,
        after: query.cursor ?? undefined,
        ascending: query.sort === "asc",
      });
      const say = wordsIn(query.language);
      const mask = masksStaff(scope, who);
      const items = fetched.slice(0, query.page_size).map((row) => auditItem(row, say, mask));
      const hasMore = fetched.length > items.length;
      return c.json({
        items,
        has_more: hasMore,
        /** Pass as `cursor` to get the page after this one. */
        next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
      });
    })
    .get(`${base}/options`, async (c) => {
      const who = requireUser(c);
      const { query } = await v.validate(c, {
        query: { org_id: v.optional(uuid), language: LANGUAGE },
      });
      const scope = await readScope(store, actors, who, query.org_id);
      const [organisations, options] = await Promise.all([
        managed(store, who),
        store.options(scope),
      ]);
      const label = actionLabels(query.language);
      const actions = options.actions.map((a) => ({ ...a, label: label(a.value) }));
      const mask = masksStaff(scope, who);
      const people = options.people
        .map(({ value, count, label: email, staff, name }) => ({
          value,
          count,
          label: mask && staff ? supportName(name) : email,
        }))
        .sort((a, b) => a.label.localeCompare(b.label));
      return c.json({ organisations, ...options, actions, people });
    })
    .get(`${base}/export`, async (c) => {
      const who = requireUser(c);
      const { query } = await v.validate(c, {
        query: {
          ...FILTER_QUERY,
          language: LANGUAGE,
          format: v.withDefault(v.literal(["csv", "json"]), "csv"),
        },
      });
      const scope = await readScope(store, actors, who, query.org_id);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      return c.body(
        exportStream(
          store,
          scope,
          filterOf(query),
          query.format,
          query.sort === "asc",
          wordsIn(query.language),
          masksStaff(scope, who),
        ),
        200,
        {
          "content-type": query.format === "csv" ? "text/csv; charset=utf-8" : "application/json",
          "content-disposition": `attachment; filename="audit-logs-${stamp}.${query.format}"`,
        },
      );
    })
    .get(retention, async (c) => {
      const who = requireUser(c);
      const orgId = c.req.param("org_id");
      await requireManager(store, who, orgId);
      return c.json(await retentionOf(orgId));
    })
    .get(`${retention}/preview`, async (c) => {
      const who = requireUser(c);
      const orgId = c.req.param("org_id");
      const org = await requireManager(store, who, orgId);
      const { query } = await v.validate(c, { query: { months } });
      const { before, entries } = await store.olderThan(orgId, query.months);
      return c.json({ entries, before: before.toISOString(), confirm_word: typedName(org) });
    })
    .put(retention, async (c) => {
      const who = requireUser(c);
      const orgId = c.req.param("org_id");
      const org = await requireManager(store, who, orgId);
      const { body } = await v.validate(c, { body: { months } });
      const guard = await riskGuard(c, deps.dashboardUrl);
      await deps.db.transaction(async (tx) => {
        const held = auditStore(tx as unknown as Db);
        // Keeping longer takes nothing away; keeping shorter removes entries for good.
        const before = (await held.lockRetention(orgId)).months;
        const shorter = body.months < before;
        if (shorter) guard(typedName(org));
        noteChange("audit_months", before, body.months);
        await held.setRetentionMonths(orgId, body.months);
        // Only a manager gets this far, so the caller has an app user.
        if (shorter)
          await deps.onRetentionShortened(tx, orgId, body.months, who.appUserId as string);
      });
      return c.json(await retentionOf(orgId));
    })
    .put("/api/v2/admin/orgs/:org_id/audit-hold", async (c) => {
      const who = requireUser(c);
      const orgId = c.req.param("org_id");
      await requireStaff(deps.staffAudit, who, {
        permission: "staff:privacy",
        action: "org.audit_hold.update",
        targetType: "org",
        targetId: orgId,
        requestId: c.get("requestId"),
      });
      // Null ends the hold.
      const { body } = await v.validate(c, { body: { hold_until: v.optional(day) } });
      const org = isUuidText(orgId) ? await store.organisation(orgId) : null;
      if (!org) throw new NotFoundError("organisation.not_found");
      const guard = await riskGuard(c, deps.dashboardUrl);
      await deps.db.transaction(async (tx) => {
        const held = auditStore(tx as unknown as Db);
        const { holdUntil } = await held.lockRetention(orgId);
        // A hold that ends, or ends sooner, lets entries it kept be removed.
        const today = new Date().toISOString().slice(0, 10);
        const loosened =
          holdUntil !== null &&
          holdUntil >= today &&
          (body.hold_until === null || body.hold_until < holdUntil);
        if (loosened) guard(typedName(org));
        noteChange("audit_hold_until", holdUntil, body.hold_until);
        await held.setHold(orgId, body.hold_until);
      });
      return c.json(await retentionOf(orgId));
    });
}
