import { shownToOrganisation } from "@dembrane/access";
import { schema } from "@dembrane/db";
import { normalizeStatus, storedAs } from "@dembrane/support";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Conn } from "./deps";

const {
  org,
  org_membership,
  org_invite,
  workspace_invite,
  app_user,
  auth_user,
  billing_account,
  pricing_configuration,
  account_document: doc,
  account_signature: signature,
  account_document_field: field,
  account_task: task,
  account_event: event,
  account_room_person: roomPerson,
  account_room_hint: roomHint,
  legal_text,
  legal_text_source,
  workspace,
  project,
} = schema;

/** Statuses in which a task still waits on the customer. */
const OPEN = ["open", "changes_requested"] as const;
const orgTickets = (orgId: SQL) =>
  sql`support_ticket k where k.org_id = ${orgId} and k.kind <> 'internal'`;
const TICKET_OPEN = sql.raw(
  `k.status not in (${storedAs("resolved")
    .map((s) => `'${s}'`)
    .join(", ")})`,
);
/**
 * Not a synthetic demo (its popcorn session says so) and not a seeded sample copy: the
 * conversations of both are invented, and neither is a project the customer made.
 */
const NOT_SYNTHETIC = sql`not p.is_sample and not exists (select 1 from agent_loop l
  where l.project_id = p.id and l.popcorn_state->'demo'->>'synthetic' = 'true')`;

export type OrgRow = typeof org.$inferSelect;
export type BillingRow = typeof billing_account.$inferSelect;
export type DocumentRow = typeof doc.$inferSelect;
export type SignatureRow = typeof signature.$inferSelect;
export type FieldRow = typeof field.$inferSelect;
export type TaskRow = typeof task.$inferSelect;
export type EventRow = typeof event.$inferSelect;
export type LegalRow = typeof legal_text.$inferSelect;
export type RoomPersonRow = typeof roomPerson.$inferSelect;

/** The dashboard prompt needs the assignment and first signature, never the PDF or field values. */
export type SigningFacts = Pick<
  DocumentRow,
  "kind" | "status" | "requiresSignature" | "signerEmail" | "validUntil" | "content"
>;
export type FirstSignature = Pick<SignatureRow, "email" | "signerUserId" | "outsideVia">;
export type OpenTask = Pick<TaskRow, "id" | "title" | "code" | "kind" | "params" | "documentId"> & {
  doc: SigningFacts | null;
  first: FirstSignature | null;
  dpaTextId: string | null;
};

/** One row per task. The slot constraint prevents double counting multi-party offers. */
const openTaskFacts = sql<OpenTask[]>`coalesce(json_agg(json_build_object(
    'id', ${task.id}, 'title', ${task.title}, 'kind', ${task.kind}, 'code', ${task.code},
    'params', ${task.params}, 'documentId', ${task.documentId},
    'dpaTextId', case when coalesce(${doc.content}->>'processing_terms','') = '' then ${doc.dpaTextId} end,
    'doc', case when ${doc.id} is not null then json_build_object(
      'kind', ${doc.kind}, 'status', ${doc.status}, 'signerEmail', ${doc.signerEmail},
      'validUntil', ${doc.validUntil}, 'requiresSignature', ${doc.requiresSignature},
      'content', json_build_object('second_signer', ${doc.content}->'second_signer')) end,
    'first', case when ${signature.id} is not null then json_build_object(
      'signerUserId', ${signature.signerUserId}, 'email', ${signature.email}, 'outsideVia', ${signature.outsideVia}) end
  ) order by ${task.createdAt}, ${task.id})
  filter (where ${task.status} in ('open', 'changes_requested')), '[]'::json)`;
const taskDocument = and(eq(doc.id, task.documentId), eq(doc.orgId, task.orgId));
const taskSignature = and(
  eq(signature.documentId, doc.id),
  eq(signature.orgId, doc.orgId),
  eq(signature.slot, "customer"),
);

// A verified member cannot inherit an old pending, withdrawn or expired room grant
// just by joining the organisation through a different route.
const acceptedRoom = sql`${roomPerson.appUserId} is not null and (
  ${roomPerson.orgInviteId} is null
  or exists (select 1 from org_invite i where i.id = ${roomPerson.orgInviteId}
    and i.org_id = ${roomPerson.orgId} and i.email = ${roomPerson.email}
    and i.purpose = 'room' and i.accepted_at is not null and i.deleted_at is null)
)`;

// An independent account role can carry labels while this invitation is waiting or
// after it expires. Neither the labels nor a matching address count as acceptance.
const unclaimedUntil = sql<
  string | null
>`(select i.expires_at from org_invite i where i.id = ${roomPerson.orgInviteId}
  and i.org_id = ${roomPerson.orgId} and i.email = ${roomPerson.email}
  and i.purpose = 'room' and i.accepted_at is null and i.deleted_at is null)`;

/** Keep the row id for edits. An unclaimed, expired invitation supplies no profile data. */
export function roleLabels(
  profile: { row: RoomPersonRow; unclaimedUntil: string | null },
  now: Date,
): RoomPersonRow {
  const { row, unclaimedUntil: until } = profile;
  if (!until || Date.parse(until) > now.getTime()) return row;
  return {
    ...row,
    invitedBy: null,
    accessGrantedAt: null,
    ...(!row.appUserId && { labels: [], other: null, labelsAnsweredAt: null }),
  };
}

/** The first customer signature closes the naming, even if another party still signs. */
function waitingForCustomer(email: string, now: Date) {
  return and(
    sql`lower(${doc.signerEmail}) = ${email.trim().toLowerCase()}`,
    eq(doc.requiresSignature, true),
    inArray(doc.status, ["sent", "viewed"]),
    sql`(${doc.kind} <> 'offer' or ${doc.validUntil} is null or ${doc.validUntil} >= ${now.toISOString().slice(0, 10)})`,
    sql`exists (select 1 from org o where o.id = ${doc.orgId} and o.deleted_at is null)`,
    sql`not exists (select 1 from account_signature s where s.document_id = ${doc.id} and s.slot = 'customer')`,
  );
}

/** Drizzle queries only; every method takes the organisation first where it has one. */
export const store = {
  async org(c: Conn, id: string): Promise<OrgRow | null> {
    const [row] = await c.select().from(org).where(eq(org.id, id)).limit(1);
    return row ?? null;
  },

  async insertOrg(c: Conn, row: typeof org.$inferInsert) {
    await c.insert(org).values(row);
  },

  /**
   * Holds the organisation's row until the transaction ends, so two writes that each
   * decide from the other's result (a signature and the billing details) run one after
   * the other. Take it first in the transaction: a later lock could deadlock.
   */
  async lockOrg(c: Conn, id: string): Promise<void> {
    await c.select({ id: org.id }).from(org).where(eq(org.id, id)).for("update");
  },
  async updateOrg(c: Conn, id: string, patch: Partial<typeof org.$inferInsert>) {
    await c.update(org).set(patch).where(eq(org.id, id));
  },

  /** The organisation's own billing account (the oldest live one scoped to the org). */
  async billing(c: Conn, orgId: string): Promise<BillingRow | null> {
    const [row] = await c
      .select()
      .from(billing_account)
      .where(and(eq(billing_account.org_id, orgId), isNull(billing_account.deleted_at)))
      .orderBy(asc(billing_account.created_at))
      .limit(1);
    return row ?? null;
  },

  async insertBilling(c: Conn, row: typeof billing_account.$inferInsert) {
    await c.insert(billing_account).values(row);
  },

  async updateBilling(c: Conn, id: string, patch: Partial<typeof billing_account.$inferInsert>) {
    await c.update(billing_account).set(patch).where(eq(billing_account.id, id));
  },

  async pricingByReference(c: Conn, reference: string) {
    const [row] = await c
      .select()
      .from(pricing_configuration)
      .where(eq(pricing_configuration.reference, reference))
      .limit(1);
    return row ?? null;
  },

  async pricingById(c: Conn, id: string) {
    const [row] = await c
      .select()
      .from(pricing_configuration)
      .where(eq(pricing_configuration.id, id))
      .limit(1);
    return row ?? null;
  },

  async linkPricing(c: Conn, pricingId: string, orgId: string) {
    await c
      .update(pricing_configuration)
      .set({ org_id: orgId })
      .where(eq(pricing_configuration.id, pricingId));
  },

  // ── people ────────────────────────────────────────────────────────────

  /** A signed-in user's own address, from Better Auth (verified by code or link). */
  async identity(c: Conn, userId: string) {
    const [row] = await c
      .select({ email: auth_user.email, verified: auth_user.emailVerified, name: auth_user.name })
      .from(auth_user)
      .where(eq(auth_user.id, userId))
      .limit(1);
    return row ?? null;
  },

  /** The identity with that address, and its Directus status ("suspended" once its owner asked to delete it). */
  async identityByEmail(c: Conn, email: string) {
    const [row] = await c
      .select({ id: auth_user.id, status: schema.directus_users.status })
      .from(auth_user)
      .leftJoin(schema.directus_users, eq(schema.directus_users.id, auth_user.id))
      .where(sql`lower(${auth_user.email}) = ${email.toLowerCase()}`)
      .limit(1);
    return row ?? null;
  },

  async appUserByDirectusId(c: Conn, directusUserId: string) {
    const [row] = await c
      .select()
      .from(app_user)
      .where(eq(app_user.directus_user_id, directusUserId))
      .limit(1);
    return row ?? null;
  },

  /** The app user of whoever has this address, if they have an account. */
  async appUserByEmail(c: Conn, email: string) {
    const identity = await store.identityByEmail(c, email);
    return identity ? store.appUserByDirectusId(c, identity.id) : null;
  },

  async appUser(c: Conn, id: string) {
    const [row] = await c.select().from(app_user).where(eq(app_user.id, id)).limit(1);
    return row ?? null;
  },

  async orgMembership(c: Conn, orgId: string, appUserId: string) {
    const [row] = await c
      .select()
      .from(org_membership)
      .where(and(eq(org_membership.org_id, orgId), eq(org_membership.user_id, appUserId)))
      .orderBy(sql`${org_membership.deleted_at} is not null`, asc(org_membership.created_at))
      .limit(1);
    return row ?? null;
  },

  /**
   * The live organisations a person is a live member of, with their role there, by name:
   * where staff may place a demo for them. `orgId` narrows to that one organisation. A
   * person in more than 50 is cut at 50.
   */
  async liveOrganisationsOf(c: Conn, appUserId: string, opts: { orgId?: string } = {}) {
    const rows = await c
      .select({
        id: org.id,
        name: org.name,
        account_stage: org.account_stage,
        role: org_membership.role,
      })
      .from(org_membership)
      .innerJoin(org, eq(org.id, org_membership.org_id))
      .where(
        and(
          eq(org_membership.user_id, appUserId),
          isNull(org_membership.deleted_at),
          isNull(org.deleted_at),
          opts.orgId ? eq(org.id, opts.orgId) : undefined,
        ),
      )
      .orderBy(asc(org.name), asc(org.id), asc(org_membership.created_at))
      .limit(50);
    // A second live row for the same organisation is a duplicate: the oldest one counts.
    return rows.filter((r, i) => rows.findIndex((o) => o.id === r.id) === i);
  },

  /** Live organisations with this name, trimmed and case-insensitive; at most 10. */
  async organisationsNamed(c: Conn, name: string) {
    return c
      .select({ id: org.id, name: org.name, account_stage: org.account_stage })
      .from(org)
      .where(
        and(isNull(org.deleted_at), sql`lower(trim(${org.name})) = ${name.trim().toLowerCase()}`),
      )
      .orderBy(asc(org.name), asc(org.id))
      .limit(10);
  },

  /**
   * Demos for this contact email or this organisation name (either may be null), both
   * compared trimmed and case-insensitive; newest first, at most `limit`.
   */
  async demosLike(c: Conn, email: string | null, name: string | null, limit: number) {
    const sameEmail = email
      ? sql`lower(trim(${schema.account_demo.input}->>'contact_email')) = ${email.trim().toLowerCase()}`
      : undefined;
    const sameName = name
      ? sql`lower(trim(${schema.account_demo.input}->>'organisation_name')) = ${name.trim().toLowerCase()}`
      : undefined;
    if (!sameEmail && !sameName) return [];
    return c
      .select({
        id: schema.account_demo.id,
        input: schema.account_demo.input,
        status: schema.account_demo.status,
        createdAt: schema.account_demo.createdAt,
      })
      .from(schema.account_demo)
      .where(or(sameEmail, sameName))
      .orderBy(desc(schema.account_demo.createdAt), desc(schema.account_demo.id))
      .limit(limit);
  },

  /** Members who run the account (owner, admin, billing), their addresses and languages. */
  async accountPeople(c: Conn, orgId: string) {
    return c
      .select({
        appUserId: app_user.id,
        userId: auth_user.id,
        email: auth_user.email,
        verified: auth_user.emailVerified,
        name: app_user.display_name,
        role: org_membership.role,
        language: schema.directus_users.language,
      })
      .from(org_membership)
      .innerJoin(app_user, eq(app_user.id, org_membership.user_id))
      .leftJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
      .leftJoin(schema.directus_users, eq(schema.directus_users.id, app_user.directus_user_id))
      .where(
        and(
          eq(org_membership.org_id, orgId),
          isNull(org_membership.deleted_at),
          inArray(org_membership.role, ["owner", "admin", "billing"]),
        ),
      )
      .orderBy(asc(org_membership.created_at));
  },

  async members(c: Conn, orgId: string) {
    return c
      .select({
        appUserId: app_user.id,
        directusUserId: app_user.directus_user_id,
        email: auth_user.email,
        verified: auth_user.emailVerified,
        name: app_user.display_name,
        role: org_membership.role,
        since: org_membership.created_at,
      })
      .from(org_membership)
      .innerJoin(app_user, eq(app_user.id, org_membership.user_id))
      .leftJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
      .where(and(eq(org_membership.org_id, orgId), isNull(org_membership.deleted_at)))
      .orderBy(asc(org_membership.created_at));
  },

  /** Called after locking the organisation. A room grant is independent of signing.
   * An explicit Members invitation supersedes the conditional Billing hold in either order. */
  async inviteToOrg(
    c: Conn,
    row: {
      id: string;
      orgId: string;
      email: string;
      purpose: "room" | "signer";
      invitedBy: string | null;
      now: Date;
    },
  ): Promise<string | null> {
    const e = row.email.trim().toLowerCase();
    const [member] = await c
      .select({ id: org_membership.id })
      .from(org_membership)
      .innerJoin(app_user, eq(app_user.id, org_membership.user_id))
      .leftJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
      .where(
        and(
          eq(org_membership.org_id, row.orgId),
          isNull(org_membership.deleted_at),
          sql`lower(${auth_user.email}) = ${e}`,
        ),
      )
      .limit(1);
    if (member) return null;
    const pending = await store.pendingOrgInvites(c, row.orgId, row.now, e);
    if (row.purpose === "signer" && pending.some((i) => i.purpose !== "room")) return null;
    await c.insert(org_invite).values({
      id: row.id,
      org_id: row.orgId,
      email: e,
      purpose: row.purpose,
      role: row.purpose === "room" ? "member" : "billing",
      created_at: row.now.toISOString(),
      invited_by: row.invitedBy,
      expires_at: new Date(row.now.getTime() + 30 * 86_400_000).toISOString(),
    });
    return row.id;
  },

  /**
   * The invitations to the organisation still waiting: not taken up, withdrawn or expired.
   * With `email`, only that address's.
   */
  async pendingOrgInvites(c: Conn, orgId: string, now: Date, email?: string) {
    return c
      .select()
      .from(org_invite)
      .where(
        and(
          eq(org_invite.org_id, orgId),
          email ? sql`lower(${org_invite.email}) = ${email.trim().toLowerCase()}` : undefined,
          isNull(org_invite.accepted_at),
          isNull(org_invite.deleted_at),
          gt(org_invite.expires_at, now.toISOString()),
        ),
      );
  },

  /** An id alone is insufficient. Verify the grant belongs to this organisation and address. */
  async roomGrant(c: Conn, row: RoomPersonRow) {
    if (!row.orgInviteId) return null;
    const [grant] = await c
      .select()
      .from(org_invite)
      .where(
        and(
          eq(org_invite.id, row.orgInviteId),
          eq(org_invite.org_id, row.orgId),
          eq(org_invite.purpose, "room"),
          eq(org_invite.email, row.email),
          isNull(org_invite.deleted_at),
        ),
      );
    return grant ?? null;
  },

  /** Never withdraw a Members invitation, even if a stale row or historical event points at it. */
  async withdrawGrants(
    c: Conn,
    orgId: string,
    email: string,
    grant: { roomId: string } | "signer",
    now: Date,
  ): Promise<string[]> {
    const rows = await c
      .update(org_invite)
      .set({ deleted_at: now.toISOString() })
      .where(
        and(
          eq(org_invite.org_id, orgId),
          eq(org_invite.email, email.toLowerCase()),
          grant === "signer"
            ? eq(org_invite.purpose, "signer")
            : and(eq(org_invite.purpose, "room"), eq(org_invite.id, grant.roomId)),
          isNull(org_invite.accepted_at),
          isNull(org_invite.deleted_at),
        ),
      )
      .returning({ id: org_invite.id });
    return rows.map((r) => r.id);
  },

  async usage(c: Conn, orgId: string) {
    const [row] = await c
      .select({
        workspaces: sql<number>`count(distinct ${workspace.id})::int`,
        projects: sql<number>`count(distinct ${project.id})::int`,
      })
      .from(workspace)
      .leftJoin(project, and(eq(project.workspace_id, workspace.id), isNull(project.deleted_at)))
      .where(and(eq(workspace.org_id, orgId), isNull(workspace.deleted_at)));
    return row ?? { workspaces: 0, projects: 0 };
  },

  /**
   * Who may be sent a sign-in code: an existing account, a pending invitation to an
   * organisation or workspace, or a person named to sign a document still waiting for them.
   */
  async mayReceiveCode(c: Conn, email: string, now: Date): Promise<boolean> {
    const e = email.trim().toLowerCase();
    const at = now.toISOString();
    const [user] = await c
      .select({ id: auth_user.id, status: schema.directus_users.status })
      .from(auth_user)
      .leftJoin(schema.directus_users, eq(schema.directus_users.id, auth_user.id))
      .where(sql`lower(${auth_user.email}) = ${e}`)
      .limit(1);
    // A contact held back (a demo not yet published) or a suspended user gets no code.
    if (user) return !["draft", "suspended", "archived"].includes(user.status ?? "active");
    const [orgInvite] = await c
      .select({ id: org_invite.id })
      .from(org_invite)
      .where(
        and(
          sql`lower(${org_invite.email}) = ${e}`,
          inArray(org_invite.purpose, ["room", "membership"]),
          isNull(org_invite.accepted_at),
          isNull(org_invite.deleted_at),
          gt(org_invite.expires_at, at),
        ),
      )
      .limit(1);
    if (orgInvite) return true;
    const [wsInvite] = await c
      .select({ id: workspace_invite.id })
      .from(workspace_invite)
      .where(
        and(
          sql`lower(${workspace_invite.email}) = ${e}`,
          isNull(workspace_invite.accepted_at),
          isNull(workspace_invite.deleted_at),
          gt(workspace_invite.expires_at, at),
        ),
      )
      .limit(1);
    if (wsInvite) return true;
    const [signer] = await c
      .select({ id: doc.id })
      .from(doc)
      .where(waitingForCustomer(e, now))
      .limit(1);
    return Boolean(signer);
  },

  /** Documents waiting for this person's signature, in any organisation. */
  async waitingForSigner(
    c: Conn,
    email: string,
    now: Date,
    orgId?: string,
  ): Promise<DocumentRow[]> {
    return c
      .select()
      .from(doc)
      .where(and(waitingForCustomer(email, now), orgId ? eq(doc.orgId, orgId) : undefined))
      .orderBy(desc(doc.sentAt));
  },

  // ── documents ─────────────────────────────────────────────────────────

  async documents(c: Conn, orgId: string) {
    return c
      .select()
      .from(doc)
      .where(eq(doc.orgId, orgId))
      .orderBy(desc(doc.createdAt), desc(doc.id));
  },

  /**
   * Signed offers invoiced in parts, with the subjects of the requests their organisation
   * already made, for the tick that asks for each part on its day. Offers whose every part
   * was asked for are left out by the caller; there are few, one per deal.
   */
  async offersInParts(c: Conn) {
    const docs = await c
      .select()
      .from(doc)
      .where(
        and(
          eq(doc.kind, "offer"),
          eq(doc.status, "signed"),
          sql`(${doc.content}->'invoice_plan') is not null`,
        ),
      );
    if (!docs.length)
      return { docs, asked: new Set<string>(), acceptedOn: new Map<string, string>() };
    const rows = await c
      .select({ id: event.subjectId })
      .from(event)
      .where(
        and(
          inArray(event.orgId, [...new Set(docs.map((x) => x.orgId))]),
          eq(event.type, "invoice.requested"),
        ),
      );
    // Accepted outside dembrane: the parts count from the day the customer accepted.
    const outside = await c
      .select({ documentId: signature.documentId, acceptedOn: signature.acceptedOn })
      .from(signature)
      .where(
        and(
          inArray(
            signature.documentId,
            docs.map((x) => x.id),
          ),
          eq(signature.method, "outside"),
        ),
      );
    return {
      docs,
      asked: new Set(rows.flatMap((r) => (r.id ? [r.id] : []))),
      acceptedOn: new Map(
        outside.flatMap((r) => (r.acceptedOn ? [[r.documentId, r.acceptedOn] as const] : [])),
      ),
    };
  },

  /** What the deal stage and its dates are read from, for many organisations in three reads. */
  async stageFacts(c: Conn, orgIds: readonly string[]) {
    if (!orgIds.length) return { documents: [], billing: [], billingSaved: [] };
    const [documents, billing, billingSaved] = await Promise.all([
      c
        .select({
          id: doc.id,
          supersedesId: doc.supersedesId,
          orgId: doc.orgId,
          kind: doc.kind,
          status: doc.status,
          createdAt: doc.createdAt,
          sentAt: doc.sentAt,
          signedAt: doc.signedAt,
          dpaTextId: doc.dpaTextId,
          invoiceStatus: doc.invoiceStatus,
          billsOther: sql<boolean>`(${doc.content}->'bill_to') is not null or (${doc.content}->'no_charge') is not null`,
        })
        .from(doc)
        .where(
          and(inArray(doc.orgId, [...orgIds]), inArray(doc.kind, ["offer", "dpa", "invoice"])),
        ),
      c
        .select()
        .from(billing_account)
        .where(
          and(inArray(billing_account.org_id, [...orgIds]), isNull(billing_account.deleted_at)),
        )
        .orderBy(asc(billing_account.created_at)),
      // When the details were last saved: the billing row also changes with the plan.
      c
        .select({ orgId: event.orgId, at: sql<Date>`max(${event.createdAt})` })
        .from(event)
        .where(and(inArray(event.orgId, [...orgIds]), eq(event.type, "billing_details.updated")))
        .groupBy(event.orgId),
    ]);
    return { documents, billing, billingSaved };
  },

  async document(c: Conn, orgId: string, id: string): Promise<DocumentRow | null> {
    const [row] = await c
      .select()
      .from(doc)
      .where(and(eq(doc.orgId, orgId), eq(doc.id, id)))
      .limit(1);
    return row ?? null;
  },

  /** Row-locked read inside a transaction, so two signatures cannot race. */
  async documentForUpdate(c: Conn, orgId: string, id: string): Promise<DocumentRow | null> {
    const [row] = await c
      .select()
      .from(doc)
      .where(and(eq(doc.orgId, orgId), eq(doc.id, id)))
      .for("update")
      .limit(1);
    return row ?? null;
  },

  async documentByExactId(c: Conn, exactId: string): Promise<DocumentRow | null> {
    const [row] = await c.select().from(doc).where(eq(doc.exactId, exactId)).limit(1);
    return row ?? null;
  },

  async insertDocument(c: Conn, row: typeof doc.$inferInsert) {
    await c.insert(doc).values(row);
  },

  async updateDocument(c: Conn, id: string, patch: Partial<typeof doc.$inferInsert>) {
    await c.update(doc).set(patch).where(eq(doc.id, id));
  },

  /** Changes a document only while it is in one of the given statuses; false when it is not. */
  async moveDocument(
    c: Conn,
    id: string,
    from: readonly DocumentRow["status"][],
    patch: Partial<typeof doc.$inferInsert>,
  ): Promise<boolean> {
    const rows = await c
      .update(doc)
      .set(patch)
      .where(and(eq(doc.id, id), inArray(doc.status, [...from])))
      .returning({ id: doc.id });
    return rows.length > 0;
  },

  async fields(c: Conn, documentId: string): Promise<FieldRow[]> {
    return c
      .select()
      .from(field)
      .where(eq(field.documentId, documentId))
      .orderBy(asc(field.sort), asc(field.id));
  },

  /** Replaces a draft document's fields (the trigger refuses this once it is sent). */
  async setFields(c: Conn, documentId: string, rows: (typeof field.$inferInsert)[]) {
    await c.delete(field).where(eq(field.documentId, documentId));
    if (rows.length) await c.insert(field).values(rows);
  },

  /** The customer's signature of each signed document of an organisation. */
  async signatures(c: Conn, orgId: string): Promise<SignatureRow[]> {
    return c
      .select()
      .from(signature)
      .where(and(eq(signature.orgId, orgId), eq(signature.slot, "customer")));
  },

  /**
   * The customer's signature of a document: the first, and on a document that asks for one
   * signature the only one. Its signer, values and reference are what the document's
   * acceptance says.
   */
  async signatureOf(c: Conn, documentId: string): Promise<SignatureRow | null> {
    const [row] = await c
      .select()
      .from(signature)
      .where(and(eq(signature.documentId, documentId), eq(signature.slot, "customer")))
      .limit(1);
    return row ?? null;
  },

  /** Every signature of a document, in the order they were made. */
  async signaturesOf(c: Conn, documentId: string): Promise<SignatureRow[]> {
    return c
      .select()
      .from(signature)
      .where(eq(signature.documentId, documentId))
      .orderBy(asc(signature.signedAt), asc(signature.id));
  },

  async insertSignature(c: Conn, row: typeof signature.$inferInsert) {
    await c.insert(signature).values(row);
  },

  // ── tasks ─────────────────────────────────────────────────────────────

  async tasks(c: Conn, orgId: string): Promise<TaskRow[]> {
    return c
      .select()
      .from(task)
      .where(eq(task.orgId, orgId))
      .orderBy(asc(task.createdAt), asc(task.id));
  },

  async task(c: Conn, orgId: string, id: string): Promise<TaskRow | null> {
    const [row] = await c
      .select()
      .from(task)
      .where(and(eq(task.orgId, orgId), eq(task.id, id)))
      .limit(1);
    return row ?? null;
  },

  async taskById(c: Conn, id: string): Promise<TaskRow | null> {
    const [row] = await c.select().from(task).where(eq(task.id, id)).limit(1);
    return row ?? null;
  },

  async insertTask(c: Conn, row: typeof task.$inferInsert) {
    await c.insert(task).values(row);
  },

  async updateTask(c: Conn, id: string, patch: Partial<typeof task.$inferInsert>) {
    await c.update(task).set(patch).where(eq(task.id, id));
  },

  /** Tasks that open once `documentId` (or, for unbound ones, any offer) is signed. */
  async lockedTasks(c: Conn, orgId: string, documentId: string): Promise<TaskRow[]> {
    return c
      .select()
      .from(task)
      .where(
        and(
          eq(task.orgId, orgId),
          eq(task.status, "locked"),
          or(eq(task.unlockOnDocumentId, documentId), isNull(task.unlockOnDocumentId)),
        ),
      );
  },

  /** Open tasks whose check-in is due, oldest first. Tasks waiting on us are not here. */
  async dueReminders(c: Conn, now: Date, limit: number): Promise<TaskRow[]> {
    return c
      .select()
      .from(task)
      .where(
        and(
          inArray(task.status, ["open", "changes_requested"]),
          isNotNull(task.nextReminderAt),
          lte(task.nextReminderAt, now),
        ),
      )
      .orderBy(asc(task.nextReminderAt))
      .limit(limit);
  },

  // ── timeline ──────────────────────────────────────────────────────────

  /** Keep invitation generations distinct even across a removal and re-naming. */
  async lastNaming(c: Conn, orgId: string, documentId: string): Promise<Date | null> {
    const [row] = await c
      .select({ at: event.createdAt, named: sql<string | null>`${event.detail}->>'named_at'` })
      .from(event)
      .where(
        and(
          eq(event.orgId, orgId),
          eq(event.subjectId, documentId),
          inArray(event.type, ["document.signer_named", "document.signer_replaced"]),
        ),
      )
      .orderBy(desc(event.createdAt), desc(event.id))
      .limit(1);
    return row?.named ? new Date(row.named) : (row?.at ?? null);
  },

  async events(c: Conn, orgId: string, limit = 200): Promise<EventRow[]> {
    return c
      .select()
      .from(event)
      .where(eq(event.orgId, orgId))
      .orderBy(desc(event.createdAt), desc(event.id))
      .limit(limit);
  },

  /** One document's timeline, oldest first: what the signature record's trail is made of. */
  async documentEvents(c: Conn, orgId: string, docId: string): Promise<EventRow[]> {
    return c
      .select()
      .from(event)
      .where(and(eq(event.orgId, orgId), eq(event.subjectId, docId)))
      .orderBy(asc(event.createdAt), asc(event.id));
  },

  /** Display names by sign-in user id, for the people a timeline names; a deleted user is absent. */
  async userNames(c: Conn, ids: readonly string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await c
      .select({
        id: auth_user.id,
        name: sql<string | null>`coalesce(${app_user.display_name}, ${auth_user.name})`,
      })
      .from(auth_user)
      .leftJoin(app_user, eq(app_user.directus_user_id, auth_user.id))
      .where(inArray(auth_user.id, [...ids]));
    return new Map(rows.flatMap((r) => (r.name?.trim() ? [[r.id, r.name.trim()] as const] : [])));
  },

  /** When each document's named signer was last reminded, by document id. */
  async lastReminders(c: Conn, orgId: string, docId?: string): Promise<Map<string, Date>> {
    const rows = await c
      .select({ docId: event.subjectId, at: sql<Date>`max(${event.createdAt})` })
      .from(event)
      .where(
        and(
          eq(event.orgId, orgId),
          eq(event.type, "document.signer_reminded"),
          docId ? eq(event.subjectId, docId) : undefined,
        ),
      )
      .groupBy(event.subjectId);
    return new Map(rows.map((r) => [r.docId as string, new Date(r.at)]));
  },

  async insertEvent(c: Conn, row: typeof event.$inferInsert) {
    await c.insert(event).values(row);
  },
  /** The subjects that already have an event of `type`: what was announced is never announced twice. */
  /** The detail of the latest event of one type for each subject, by subject id. */
  async latestDetails(c: Conn, orgId: string, type: string): Promise<Map<string, unknown>> {
    const rows = await c
      .select({ id: event.subjectId, detail: event.detail })
      .from(event)
      .where(and(eq(event.orgId, orgId), eq(event.type, type)))
      .orderBy(asc(event.createdAt), asc(event.id));
    return new Map(rows.flatMap((r) => (r.id ? [[r.id, r.detail] as const] : [])));
  },

  async eventSubjects(c: Conn, orgId: string, type: string): Promise<Set<string>> {
    const rows = await c
      .select({ id: event.subjectId })
      .from(event)
      .where(and(eq(event.orgId, orgId), eq(event.type, type)));
    return new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
  },

  // ── the data room ─────────────────────────────────────────────────────

  /** The room's rows, with the inviter's name. */
  async roomPeople(c: Conn, orgId: string) {
    const inviter = alias(app_user, "room_inviter_user");
    return c
      .select({
        row: roomPerson,
        inviterName: inviter.display_name,
        accepted: sql<boolean>`${acceptedRoom}`,
        unclaimedUntil,
      })
      .from(roomPerson)
      .leftJoin(inviter, eq(inviter.id, roomPerson.invitedBy))
      .where(eq(roomPerson.orgId, orgId))
      .orderBy(asc(roomPerson.createdAt), asc(roomPerson.id));
  },

  async roomPerson(c: Conn, orgId: string, id: string): Promise<RoomPersonRow | null> {
    const [row] = await c
      .select()
      .from(roomPerson)
      .where(and(eq(roomPerson.orgId, orgId), eq(roomPerson.id, id)))
      .limit(1);
    return row ?? null;
  },

  async roomPersonByEmail(c: Conn, orgId: string, email: string): Promise<RoomPersonRow | null> {
    const [row] = await c
      .select()
      .from(roomPerson)
      .where(and(eq(roomPerson.orgId, orgId), eq(roomPerson.email, email.trim().toLowerCase())))
      .limit(1);
    return row ?? null;
  },

  /** Only a bound account can use an accepted invitation, even if an address changes hands. */
  async roomPersonOf(c: Conn, orgId: string, appUserId: string): Promise<RoomPersonRow | null> {
    const [row] = await c
      .select()
      .from(roomPerson)
      .where(and(eq(roomPerson.orgId, orgId), acceptedRoom, eq(roomPerson.appUserId, appUserId)))
      .limit(1);
    return row ?? null;
  },

  /** For a verified owner, admin or Billing member only. Never use this to grant access. */
  async labelsForRole(c: Conn, orgId: string, appUserId: string, email: string, now: Date) {
    const unclaimedRoom = isNotNull(unclaimedUntil);
    const [profile] = await c
      .select({ row: roomPerson, unclaimedUntil })
      .from(roomPerson)
      .where(
        and(
          eq(roomPerson.orgId, orgId),
          or(
            and(eq(roomPerson.appUserId, appUserId), or(acceptedRoom, unclaimedRoom)),
            and(isNull(roomPerson.appUserId), eq(roomPerson.email, email), unclaimedRoom),
          ),
        ),
      )
      .orderBy(sql`${roomPerson.appUserId} is null`)
      .limit(1);
    return profile ? roleLabels(profile, now) : null;
  },

  /** A pending link cannot follow an address to a different person after a label edit. */
  async roomRecipientMatches(c: Conn, row: RoomPersonRow) {
    if (!row.appUserId) return true;
    const user = await store.appUser(c, row.appUserId);
    const identity = user?.directus_user_id ? await store.identity(c, user.directus_user_id) : null;
    return Boolean(identity?.verified && identity.email.toLowerCase() === row.email);
  },

  /** False when the address is in the organisation's room already (unique per address). */
  async insertRoomPerson(c: Conn, row: typeof roomPerson.$inferInsert): Promise<boolean> {
    const made = await c
      .insert(roomPerson)
      .values(row)
      .onConflictDoNothing({ target: [roomPerson.orgId, roomPerson.email] })
      .returning({ id: roomPerson.id });
    return made.length > 0;
  },

  async updateRoomPerson(c: Conn, id: string, patch: Partial<typeof roomPerson.$inferInsert>) {
    await c.update(roomPerson).set(patch).where(eq(roomPerson.id, id));
  },

  async deleteRoomPerson(c: Conn, id: string) {
    await c.delete(roomPerson).where(eq(roomPerson.id, id));
  },

  /** The org's live workspaces, as far as who derives access to them goes. */
  async orgWorkspaces(c: Conn, orgId: string) {
    return c
      .select({ visibility: workspace.visibility, settings: workspace.settings })
      .from(workspace)
      .where(and(eq(workspace.org_id, orgId), isNull(workspace.deleted_at)));
  },

  async dismissedHints(c: Conn, orgId: string): Promise<string[]> {
    const rows = await c
      .select({ label: roomHint.label })
      .from(roomHint)
      .where(eq(roomHint.orgId, orgId));
    return rows.map((r) => r.label);
  },

  /** True when this dismissal is new; a repeat changes nothing. */
  async dismissHint(
    c: Conn,
    row: { orgId: string; label: string; dismissedBy: string | null; now: Date },
  ): Promise<boolean> {
    const made = await c
      .insert(roomHint)
      .values({
        orgId: row.orgId,
        label: row.label,
        dismissedBy: row.dismissedBy,
        dismissedAt: row.now,
      })
      .onConflictDoNothing()
      .returning({ label: roomHint.label });
    return made.length > 0;
  },

  // ── legal texts ───────────────────────────────────────────────────────

  async latestLegal(c: Conn, kind: string): Promise<LegalRow | null> {
    const [row] = await c
      .select()
      .from(legal_text)
      .where(eq(legal_text.kind, kind))
      .orderBy(desc(legal_text.createdAt), desc(legal_text.id))
      .limit(1);
    return row ?? null;
  },

  async legalById(c: Conn, id: string | null): Promise<LegalRow | null> {
    if (!id) return null;
    const [row] = await c.select().from(legal_text).where(eq(legal_text.id, id)).limit(1);
    return row ?? null;
  },

  async insertLegal(c: Conn, row: typeof legal_text.$inferInsert): Promise<boolean> {
    const out = await c
      .insert(legal_text)
      .values(row)
      .onConflictDoNothing()
      .returning({ id: legal_text.id });
    return out.length > 0;
  },

  async legalSources(c: Conn) {
    return c.select().from(legal_text_source);
  },

  async markLegalChecked(c: Conn, kind: string, url: string, at: Date, error: string | null) {
    await c
      .insert(legal_text_source)
      .values({ kind, url, checkedAt: at, lastError: error })
      .onConflictDoUpdate({
        target: legal_text_source.kind,
        set: { url, checkedAt: at, lastError: error },
      });
  },

  // ── the signed-in person's summary ────────────────────────────────────

  /**
   * One query, on the org_membership user and account_task org and status indexes: every
   * organisation with account content where the person holds one of `roles`, with task
   * totals and the open tasks in creation order. The viewer's signing rights determine
   * which of them can be acted on now.
   */
  async tasksSummary(c: Conn, appUserId: string, roles: readonly string[]) {
    return (
      c
        .select({
          org_id: org.id,
          name: org.name,
          logo_url: org.logo_url,
          account_stage: org.account_stage,
          tasks_done: sql<number>`count(${task.id}) filter (where ${task.status} = 'done')::int`,
          tasks_total: sql<number>`count(${task.id}) filter (where ${task.status} <> 'withdrawn')::int`,
          role: org_membership.role,
          open: openTaskFacts,
        })
        .from(org_membership)
        .innerJoin(org, eq(org.id, org_membership.org_id))
        .leftJoin(task, eq(task.orgId, org.id))
        .leftJoin(doc, taskDocument)
        .leftJoin(signature, taskSignature)
        .where(
          and(
            eq(org_membership.user_id, appUserId),
            isNull(org_membership.deleted_at),
            inArray(org_membership.role, [...roles]),
            isNull(org.deleted_at),
          ),
        )
        .groupBy(org.id, org_membership.role)
        // Only organisations with account content: a stage, a task, or a document that was sent.
        .having(
          sql`${org.account_stage} is not null or count(${task.id}) > 0 or exists (select 1 from account_document d where d.org_id = ${org.id} and d.status <> 'draft')`,
        )
        .orderBy(asc(org.name))
    );
  },

  /** The same open tasks used by the dashboard prompt, for account reminder emails. */
  async openTasks(c: Conn, orgId: string) {
    const [row] = await c
      .select({ open: openTaskFacts })
      .from(task)
      .leftJoin(doc, taskDocument)
      .leftJoin(signature, taskSignature)
      .where(and(eq(task.orgId, orgId), inArray(task.status, [...OPEN])));
    return row?.open ?? [];
  },

  /** Room members see task counts only for their own accepted grants and shared documents. */
  async roomTasksSummary(c: Conn, appUserId: string, roles: readonly string[]) {
    return c
      .select({
        org_id: org.id,
        name: org.name,
        logo_url: org.logo_url,
        account_stage: org.account_stage,
        tasks_done: sql<number>`count(distinct ${task.id}) filter (where ${task.status} = 'done')::int`,
        tasks_total: sql<number>`count(distinct ${task.id}) filter (where ${task.status} <> 'withdrawn')::int`,
      })
      .from(roomPerson)
      .innerJoin(
        org_membership,
        and(
          eq(org_membership.org_id, roomPerson.orgId),
          eq(org_membership.user_id, appUserId),
          isNull(org_membership.deleted_at),
          notInArray(org_membership.role, [...roles]),
        ),
      )
      .innerJoin(org, eq(org.id, roomPerson.orgId))
      .leftJoin(
        task,
        and(
          eq(task.orgId, org.id),
          sql`${task.kind} <> 'billing_details'`,
          sql`exists (select 1 from account_document d where d.id = ${task.documentId}
            and d.org_id = ${org.id} and d.kind in ('offer', 'dpa') and d.status not in ('draft', 'void'))`,
        ),
      )
      .where(
        and(
          isNotNull(roomPerson.accessGrantedAt),
          acceptedRoom,
          isNull(org.deleted_at),
          eq(roomPerson.appUserId, appUserId),
        ),
      )
      .groupBy(org.id)
      .orderBy(asc(org.name));
  },

  // ── onboarding ────────────────────────────────────────────────────────

  /**
   * Marks the organisation's open tasks with `code` done, in one statement, so a trigger
   * that fires twice (or two at once) settles a task once. Returns the ids it settled.
   */
  async settleOpenByCode(c: Conn, orgId: string, code: string, now: Date) {
    return c
      .update(task)
      .set({ status: "done", nextReminderAt: null, updatedAt: now })
      .where(and(eq(task.orgId, orgId), eq(task.code, code), inArray(task.status, [...OPEN])))
      .returning({ id: task.id, orgId: task.orgId });
  },

  /**
   * Whether the organisation owning `projectId` has an open "Check out the demo" step for
   * that project. A read on the account_task org and status index, so a project load in an
   * organisation without one costs no write.
   */
  async demoStepOpen(c: Conn, projectId: string): Promise<boolean> {
    const rows = await c.execute<{ one: number }>(
      sql`select 1 as one from account_task t
        where t.org_id = (select w.org_id from project p join workspace w on w.id = p.workspace_id
          where p.id = ${projectId})
          and t.status in ('open', 'changes_requested') and t.code = 'explore_demo'
          and t.params->>'project_id' = ${projectId}
        limit 1`,
    );
    return rows.length > 0;
  },

  /**
   * "Check out the demo" for the demo project `projectId`, settled only when `appUserId`
   * is a member of that organisation: staff reviewing the draft are not, so their visit
   * does not count.
   */
  async settleDemoOpened(c: Conn, projectId: string, appUserId: string, now: Date) {
    return c
      .update(task)
      .set({ status: "done", nextReminderAt: null, updatedAt: now })
      .where(
        and(
          eq(task.code, "explore_demo"),
          inArray(task.status, [...OPEN]),
          sql`${task.params}->>'project_id' = ${projectId}`,
          sql`exists (select 1 from org_membership m where m.org_id = ${task.orgId}
            and m.user_id = ${appUserId} and m.deleted_at is null)`,
        ),
      )
      .returning({ id: task.id, orgId: task.orgId });
  },

  /**
   * "Create a project" in the organisation that owns `projectId`, unless the project is a
   * synthetic demo (its popcorn session says so): those projects are ours.
   */
  async settleProjectCreated(c: Conn, projectId: string, now: Date) {
    return c
      .update(task)
      .set({ status: "done", nextReminderAt: null, updatedAt: now })
      .where(
        and(
          eq(task.code, "create_project"),
          inArray(task.status, [...OPEN]),
          sql`${task.orgId} = (select w.org_id from project p join workspace w on w.id = p.workspace_id
            where p.id = ${projectId} and p.deleted_at is null and ${NOT_SYNTHETIC})`,
        ),
      )
      .returning({ id: task.id, orgId: task.orgId });
  },

  /** Withdraws the organisation's unfinished tasks with one of `codes`; returns their codes. */
  async withdrawUnfinished(c: Conn, orgId: string, codes: readonly string[], now: Date) {
    return c
      .update(task)
      .set({ status: "withdrawn", nextReminderAt: null, updatedAt: now })
      .where(
        and(
          eq(task.orgId, orgId),
          inArray(task.code, [...codes]),
          sql`${task.status} not in ('done', 'withdrawn')`,
        ),
      )
      .returning({ id: task.id, code: task.code });
  },

  /** The onboarding codes whose step the organisation already took before the tasks existed. */
  async onboardingAlreadyDone(c: Conn, orgId: string): Promise<string[]> {
    const [row] = await c.execute<{ project: boolean; booking: boolean }>(
      sql`select
        exists (select 1 from project p join workspace w on w.id = p.workspace_id
          where w.org_id = ${orgId} and p.deleted_at is null and ${NOT_SYNTHETIC}) as project,
        exists (select 1 from account_event e where e.org_id = ${orgId}
          and e.type = 'booking.recorded') as booking`,
    );
    return [...(row?.project ? ["create_project"] : []), ...(row?.booking ? ["book_call"] : [])];
  },

  /**
   * The organisation's oldest live workspace its people see: where a first project of its
   * own goes. A workspace held back for a demo is not one.
   */
  async firstWorkspace(c: Conn, orgId: string): Promise<string | null> {
    const [row] = await c
      .select({ id: workspace.id })
      .from(workspace)
      .where(and(eq(workspace.org_id, orgId), isNull(workspace.deleted_at), shownToOrganisation))
      .orderBy(asc(workspace.created_at), asc(workspace.id))
      .limit(1);
    return row?.id ?? null;
  },

  /**
   * The project of the organisation's synthetic demo, from the demo echo built for it. A
   * demo staff placed in an organisation people already work in is not its onboarding demo
   * (and may still be held back from them), so it is never the one named here.
   */
  async demoProject(
    c: Conn,
    orgId: string,
  ): Promise<{ projectId: string; workspaceId: string } | null> {
    const [row] = await c.execute<{ project_id: string | null; workspace_id: string | null }>(
      sql`select seed->'projects'->0->>'project_id' as project_id, seed->>'workspace_id' as workspace_id
        from account_demo where org_id = ${orgId} and seed is not null
          and coalesce(input->>'org_id', '') = ''
        order by created_at desc limit 1`,
    );
    return row?.project_id && row.workspace_id
      ? { projectId: row.project_id, workspaceId: row.workspace_id }
      : null;
  },

  // ── staff list ────────────────────────────────────────────────────────

  /** The account card does not need messages, attachments or ticket context. */
  async accountQuestions(c: Conn, orgId: string) {
    const t = schema.support_ticket;
    const rows = await c
      .select({
        id: t.id,
        subject: t.subject,
        status: t.status,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        resolvedAt: t.resolvedAt,
      })
      .from(t)
      .where(and(eq(t.orgId, orgId), eq(t.scope, "account"), notInArray(t.kind, ["internal"])))
      .orderBy(desc(t.updatedAt), desc(t.id));
    return rows.map((row) => ({
      ...row,
      status: normalizeStatus(row.status),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
    }));
  },

  async ticketCounts(c: Conn, orgId: string): Promise<{ open: number; total: number }> {
    const [row] = await c.execute<{ open: number; total: number }>(
      sql`select count(*) filter (where ${TICKET_OPEN})::int as open, count(*)::int as total
        from ${orgTickets(sql`${orgId}`)}`,
    );
    return row ?? { open: 0, total: 0 };
  },

  /**
   * Every live organisation with what needs attention, newest first, bounded. `stage`
   * narrows to one stage (`none`: not an account yet); `q` matches the name or a member's
   * email address.
   */
  async accountList(
    c: Conn,
    opts: {
      stage: string | null;
      q: string | null;
      limit: number;
      offset: number;
      /** Only organisations with an account stage or an offer: the ones a deal stage fits. */
      accountsOnly?: boolean;
    },
  ) {
    const like = opts.q ? `%${opts.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
    // Drizzle drops the table name from select-list columns, so a bare `${org.id}` here
    // would bind to the subquery's own `id`.
    const orgId = sql`${org}.${sql.identifier(org.id.name)}`;
    return c
      .select({
        id: org.id,
        name: org.name,
        stage: org.account_stage,
        created_at: org.created_at,
        open_tasks: sql<number>`(select count(*)::int from account_task t where t.org_id = ${orgId} and t.status in ('open', 'changes_requested'))`,
        waiting_on_us: sql<number>`(select count(*)::int from account_task t where t.org_id = ${orgId} and t.status = 'submitted')`,
        unsigned_documents: sql<number>`(select count(*)::int from account_document d where d.org_id = ${orgId} and d.requires_signature and d.status in ('sent', 'viewed'))`,
        overdue_invoices: sql<number>`(select count(*)::int from account_document d where d.org_id = ${orgId} and d.kind = 'invoice' and (d.invoice_status = 'overdue' or (d.invoice_status = 'open' and d.due_on < current_date)))`,
        open_tickets: sql<number>`(select count(*)::int from ${orgTickets(orgId)} and ${TICKET_OPEN})`,
      })
      .from(org)
      .where(
        and(
          isNull(org.deleted_at),
          opts.accountsOnly
            ? or(
                isNotNull(org.account_stage),
                sql`exists (select 1 from account_document d where d.org_id = ${org.id} and d.kind = 'offer')`,
              )
            : undefined,
          opts.stage === "none"
            ? isNull(org.account_stage)
            : opts.stage
              ? eq(org.account_stage, opts.stage)
              : undefined,
          like
            ? or(
                sql`${org.name} ilike ${like}`,
                sql`exists (select 1 from org_membership m join app_user u on u.id = m.user_id
                  left join auth_user a on a.id = u.directus_user_id
                  where m.org_id = ${org.id} and m.deleted_at is null
                  and (u.email ilike ${like} or a.email ilike ${like}))`,
              )
            : undefined,
        ),
      )
      .orderBy(desc(org.created_at), desc(org.id))
      .limit(opts.limit)
      .offset(opts.offset);
  },
};
