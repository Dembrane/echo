import { personalNotices } from "@dembrane/access";
import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, asc, eq, inArray, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  emailCommunicationsOf,
  emailErasureCounts,
  eraseEmailCommunications,
} from "./communications-storage";
import { contactKey } from "./gtm-signals";
import { pgErrorCode } from "./views-storage";

const {
  account_document,
  account_event,
  account_resource_open,
  account_resource_share_link,
  account_room_person,
  account_room_view_event,
  account_signature,
  agent_audit_event,
  agent_grant,
  agent_memory,
  agent_token,
  app_user,
  auth_account,
  auth_session,
  auth_user,
  auth_verification,
  conversation,
  conversation_chunk,
  conversation_final_transcript,
  directus_files,
  directus_roles,
  directus_users,
  model_response_feedback,
  notification,
  org,
  org_invite,
  org_membership,
  pricing_configuration,
  project,
  project_chat,
  project_chat_message,
  project_membership,
  project_report_notification_participants,
  staff_audit_event,
  support_access_event,
  support_ticket,
  support_ticket_message,
  usage_insight,
  workspace,
  workspace_invite,
  workspace_membership,
  announcement_activity,
} = schema;

/** The ids one person has: Better Auth and Directus share `id`; `appId` is null before onboarding. */
export interface Person {
  readonly id: string;
  readonly appId: string | null;
  readonly email: string;
  readonly role: string | null;
}

/**
 * Columns that reference directus_users with no ON DELETE rule. Erasing a person clears
 * them first, so the rows (shared chats, webhooks, uploads, announcements others read) stay
 * and only lose their author. A test compares this list with the database's constraints, so
 * a new such reference fails there, not in an erasure.
 */
export const AUTHOR_COLUMNS: readonly (readonly [string, string])[] = [
  ["announcement", "user_created"],
  ["announcement", "user_updated"],
  ["announcement_activity", "user_created"],
  ["announcement_activity", "user_updated"],
  ["conversation_artifact", "user_created"],
  ["conversation_artifact", "user_updated"],
  ["directus_comments", "user_updated"],
  ["directus_files", "modified_by"],
  ["directus_files", "uploaded_by"],
  ["directus_notifications", "sender"],
  ["directus_versions", "user_updated"],
  ["project_chat", "user_created"],
  ["project_chat", "user_updated"],
  ["project_webhook", "user_created"],
  ["project_webhook", "user_updated"],
  ["prompt_template", "user_created"],
  ["verification_topic", "user_created"],
  ["verification_topic", "user_updated"],
];

/** Staff alerts that quote the actor or identify their business relationships. */
const PERSONAL_STAFF_ALERTS = [
  "ONBOARDING_FOLLOWUP",
  "ONBOARDING_PROBLEM_SHARED",
  "EXTERNAL_CREATED_ORG",
];

const lowerEq = (col: AnyPgColumn, email: string) => sql`lower(${col}) = ${email}`;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * A project (the `project` table in the query) that is the person's to be given a copy of:
 * one in no workspace, or in a workspace where they belong today, through a live membership
 * of its organisation or of the workspace itself. A staff support visit is not belonging.
 */
const stillTheirs = (appId: string | null): SQL =>
  appId === null
    ? sql`${project.workspace_id} is null`
    : sql`(${project.workspace_id} is null or exists (
        select 1 from ${workspace} w
        where w.id = ${project.workspace_id} and (
          exists (
            select 1 from ${org_membership} m
            where m.org_id = w.org_id and m.user_id = ${appId} and m.deleted_at is null)
          or exists (
            select 1 from ${workspace_membership} wm
            where wm.workspace_id = w.id and wm.user_id = ${appId} and wm.deleted_at is null
              and wm.source <> 'staff_support'
              and (wm.expires_at is null or wm.expires_at > now())))))`;

// Tickets the person raised: theirs as requester, or an older account question they wrote (support's raiserOf).
const raisedBy = (id: string) =>
  or(
    eq(support_ticket.requesterUserId, id),
    and(
      isNull(support_ticket.requesterUserId),
      eq(support_ticket.openedBy, id),
      eq(support_ticket.scope, "account"),
      ne(support_ticket.kind, "internal"),
      ne(support_ticket.source, "staff"),
      sql`exists (select 1 from ${support_ticket_message} where ${support_ticket_message.ticketId} = ${support_ticket.id} and ${support_ticket_message.authorUserId} = ${id} and not ${support_ticket_message.fromStaff})`,
    ),
  );

const eraseTicketsWithThreads = (tx: Tx, personId: string) =>
  tx.delete(support_ticket).where(raisedBy(personId));

type ImageMeta = { key: string; filename: string; content_type: string; size: number };
// Ticket message images (support_ticket_message.attachments); a malformed entry is skipped.
const imagesOf = (raw: unknown): ImageMeta[] =>
  Array.isArray(raw) ? raw.filter((a): a is ImageMeta => typeof a?.key === "string") : [];

// support_request lives until the next release's contract drops it; its rows count until then.
const legacyRequests = async (c: Pick<Tx, "execute">) =>
  [
    ...(await c.execute<{ v: boolean }>(
      sql`select to_regclass('public.support_request') is not null as v`,
    )),
  ][0]?.v === true;
const legacyRequestsOf = (ids: readonly string[]) =>
  sql`support_request where directus_user_id in ${ids} or app_user_id in ${ids}`;

export const EMAIL_SCRUB_COLUMNS: readonly (readonly [string, string])[] = [
  ["account_room_view_event", "viewer_email"],
  ["account_room_item", "last_viewed_by_email"],
  ["staff_proposal", "person_email"],
  ["account_compliance_record", "owner_email"],
  ["account_resource_share_link", "recipient_hint_email"],
  ["account_resource_share_link", "created_by_email"],
];

/**
 * One statement on a table an older database may not have yet (the staff dashboard's and
 * the data room's tables arrive with their own migrations): a missing table or column is
 * skipped, inside a savepoint so the erasure's transaction goes on.
 */
async function onOptionalTable(
  tx: Pick<Tx, "execute">,
  statement: SQL,
): Promise<Record<string, unknown>[]> {
  await tx.execute(sql`savepoint sp_privacy_optional`);
  try {
    const rows = await tx.execute(statement);
    await tx.execute(sql`release savepoint sp_privacy_optional`);
    return [...rows];
  } catch (err) {
    await tx.execute(sql`rollback to savepoint sp_privacy_optional`);
    await tx.execute(sql`release savepoint sp_privacy_optional`);
    const code = pgErrorCode(err);
    if (code === "42P01" || code === "42703") return [];
    throw err;
  }
}

/**
 * What the data rooms keep of a person beyond the addresses scrubbed above: the row they
 * were added to a room with, the custom fields staff filled in about them, what they opened
 * and for how long, and their name as an account's contact at dembrane.
 */
export async function eraseDataRoomPii(
  tx: Pick<Tx, "execute">,
  opts: { email: string; appUserId?: string | null },
) {
  const email = opts.email.trim().toLowerCase();
  const appUserId = opts.appUserId ?? null;
  if (!email && !appUserId) return;
  // Theirs by address, by account, or both.
  const theirs = (emailColumn: string, userColumn: string) =>
    sql.join(
      [
        ...(email ? [sql`lower(trim(${sql.identifier(emailColumn)})) = ${email}`] : []),
        ...(appUserId ? [sql`${sql.identifier(userColumn)} = ${appUserId}::uuid`] : []),
      ],
      sql` or `,
    );

  const rooms = await onOptionalTable(
    tx,
    sql`delete from account_room_person where ${theirs("email", "app_user_id")} returning id`,
  );
  // Custom fields are kept under the account's id, or the room row's for someone without one.
  const entities = [...(appUserId ? [appUserId] : []), ...rooms.map((r) => String(r.id))];
  if (entities.length)
    await onOptionalTable(
      tx,
      sql`delete from staff_field_value
        where entity_id in (${sql.join(
          entities.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
          and field_id in (select id from staff_field_def where object_key = 'person')`,
    );
  await onOptionalTable(
    tx,
    sql`delete from account_resource_open where ${theirs("viewer_email", "viewer_user_id")}`,
  );
  if (email)
    await onOptionalTable(
      tx,
      sql`update account_room_config set account_lead_email = null, account_lead_name = null
        where lower(trim(account_lead_email)) = ${email}`,
    );
}

export async function scrubEmailInOptionalTables(tx: Pick<Tx, "execute">, email: string) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  for (const [table, column] of EMAIL_SCRUB_COLUMNS) {
    await tx.execute(sql`savepoint sp_privacy_email_scrub`);
    try {
      await tx.execute(
        sql`update ${sql.identifier(table)} set ${sql.identifier(column)} = null where lower(trim(${sql.identifier(column)})) = ${normalized}`,
      );
      await tx.execute(sql`release savepoint sp_privacy_email_scrub`);
    } catch (err) {
      await tx.execute(sql`rollback to savepoint sp_privacy_email_scrub`);
      await tx.execute(sql`release savepoint sp_privacy_email_scrub`);
      const code = pgErrorCode(err);
      if (code === "42P01" || code === "42703") continue;
      throw err;
    }
  }
}

export async function scrubStaffDashboardEmailPii(
  tx: Pick<Tx, "execute">,
  opts: { email: string; appUserId?: string | null },
) {
  const normalized = opts.email.trim().toLowerCase();
  const appUserId = opts.appUserId ?? null;

  if (normalized) {
    await scrubEmailInOptionalTables(tx, normalized);

    // The address invoices and service notices go to. Left in place, an erased person who
    // was an organisation's billing contact would be written to with the next legal update.
    await tx.execute(
      sql`update billing_account set billing_email = null where lower(trim(billing_email)) = ${normalized}`,
    );

    await tx.execute(sql`savepoint sp_privacy_ws_owner_email`);
    try {
      await tx.execute(
        sql`update workspace set data_owner_email = null where lower(trim(data_owner_email)) = ${normalized}`,
      );
      await tx.execute(sql`release savepoint sp_privacy_ws_owner_email`);
    } catch (err) {
      await tx.execute(sql`rollback to savepoint sp_privacy_ws_owner_email`);
      await tx.execute(sql`release savepoint sp_privacy_ws_owner_email`);
      const code = pgErrorCode(err);
      if (code !== "42P01" && code !== "42703") throw err;
    }
  }

  if (normalized || appUserId) {
    const attendanceCond =
      appUserId && normalized
        ? sql`app_user_id = ${appUserId}::uuid or lower(trim(email)) = ${normalized}`
        : appUserId
          ? sql`app_user_id = ${appUserId}::uuid`
          : sql`lower(trim(email)) = ${normalized}`;

    await tx.execute(sql`savepoint sp_privacy_training_attendance`);
    try {
      await tx.execute(sql`delete from training_attendance where ${attendanceCond}`);
      await tx.execute(sql`release savepoint sp_privacy_training_attendance`);
    } catch (err) {
      await tx.execute(sql`rollback to savepoint sp_privacy_training_attendance`);
      await tx.execute(sql`release savepoint sp_privacy_training_attendance`);
      const code = pgErrorCode(err);
      if (code !== "42P01" && code !== "42703") throw err;
    }
  }
}

/**
 * Every query a data subject request needs: find one person, read their rows, erase them.
 * `emailHmacKey` is the key email addresses are hashed with (EMAIL_SUPPRESSION_HMAC_KEY):
 * with it an erasure leaves the hash on the suppression list, so the person is never
 * written to again. Without it the email tables are still scrubbed, by address and user id.
 */
export function privacyStorage(
  db: Db,
  opts: {
    readonly emailHmacKey?: string | null;
    readonly gtmSignalSecret?: string | undefined;
  } = {},
) {
  const emailHmacKey = opts.emailHmacKey ?? null;
  return {
    async person(email: string): Promise<Person | null> {
      const e = email.trim().toLowerCase();
      const [row] = await db
        .select({
          id: directus_users.id,
          email: directus_users.email,
          role: directus_roles.name,
          appId: app_user.id,
        })
        .from(directus_users)
        .leftJoin(directus_roles, eq(directus_roles.id, directus_users.role))
        .leftJoin(app_user, eq(app_user.directus_user_id, directus_users.id))
        .where(lowerEq(directus_users.email, e))
        .limit(1);
      if (row) return { id: row.id, appId: row.appId, email: e, role: row.role };
      // A Better Auth identity or app_user row without a Directus row.
      const [auth] = await db
        .select({ id: auth_user.id, appId: app_user.id })
        .from(auth_user)
        .leftJoin(app_user, eq(app_user.directus_user_id, auth_user.id))
        .where(lowerEq(auth_user.email, e))
        .limit(1);
      if (auth) return { id: auth.id, appId: auth.appId ?? null, email: e, role: null };

      const [appRow] = await db.execute<{
        app_id: string;
        directus_id: string | null;
        email: string | null;
      }>(sql`
        SELECT
          u.id AS app_id,
          u.directus_user_id AS directus_id,
          coalesce(lower(trim(au.email)), lower(trim(u.email))) AS email
        FROM app_user u
        LEFT JOIN auth_user au ON au.id = u.directus_user_id
        WHERE coalesce(lower(trim(au.email)), lower(trim(u.email))) = ${e}
        LIMIT 1
      `);
      if (appRow) {
        return {
          id: appRow.directus_id ?? appRow.app_id,
          appId: appRow.app_id,
          email: appRow.email ?? e,
          role: null,
        };
      }
      // Someone added to a data room who never made an account: known by that row alone.
      // Its id stands in for a user id, in the audit trail and the export's path.
      const [room] = await db
        .select({ id: account_room_person.id })
        .from(account_room_person)
        .where(sql`lower(btrim(${account_room_person.email})) = ${e}`)
        .orderBy(asc(account_room_person.createdAt), asc(account_room_person.id))
        .limit(1);
      if (room) return { id: room.id, appId: null, email: e, role: null };
      // Known by an address alone, somewhere else: someone who came to a training without an
      // account, the address an organisation's invoices go to, a workspace's data owner, or
      // a reader of our emails the ledgers still name. They have the same rights, so their
      // request finds them: the id of the row that names them stands in for a user id.
      try {
        const [known] = await db.execute<{ id: string }>(sql`
          select id from (
            select a.id::text as id, 1 as place from training_attendance a
              where lower(btrim(a.email)) = ${e}
            union all select b.id::text, 2 from billing_account b
              where lower(btrim(b.billing_email)) = ${e}
            union all select w.id::text, 3 from workspace w
              where lower(btrim(w.data_owner_email)) = ${e}
            union all select c.id::text, 4 from email_consent_event c where lower(c.email) = ${e}
            union all select s.id::text, 5 from email_send s where lower(s.recipient_email) = ${e}
          ) named order by place, id limit 1`);
        return known ? { id: known.id, appId: null, email: e, role: null } : null;
      } catch (err) {
        // A database that does not have one of these tables yet names nobody in it.
        const code = pgErrorCode(err);
        if (code === "42P01" || code === "42703") return null;
        throw err;
      }
    },

    // ── reads for the export ──────────────────────────────────────────

    async account(p: Person) {
      const [directus] = await db.select().from(directus_users).where(eq(directus_users.id, p.id));
      const [auth] = await db
        .select({
          id: auth_user.id,
          name: auth_user.name,
          email: auth_user.email,
          email_verified: auth_user.emailVerified,
          two_factor_enabled: auth_user.twoFactorEnabled,
          created_at: auth_user.createdAt,
          updated_at: auth_user.updatedAt,
        })
        .from(auth_user)
        .where(eq(auth_user.id, p.id));
      const app = p.appId
        ? (await db.select().from(app_user).where(eq(app_user.id, p.appId)))[0]
        : undefined;
      const signIn = await db
        .select({ provider: auth_account.providerId, created_at: auth_account.createdAt })
        .from(auth_account)
        .where(eq(auth_account.userId, p.id))
        .orderBy(asc(auth_account.createdAt));
      const sessions = await db
        .select({
          created_at: auth_session.createdAt,
          expires_at: auth_session.expiresAt,
          ip_address: auth_session.ipAddress,
          user_agent: auth_session.userAgent,
          device_id: auth_session.deviceId,
          last_seen_at: auth_session.lastSeenAt,
        })
        .from(auth_session)
        .where(eq(auth_session.userId, p.id))
        .orderBy(asc(auth_session.createdAt));
      return { directus, auth, app, signIn, sessions };
    },

    async memberships(appId: string | null) {
      if (!appId) return { orgs: [], workspaces: [], projects: [] };
      const orgs = await db
        .select({
          org_id: org_membership.org_id,
          org_name: org.name,
          role: org_membership.role,
          created_at: org_membership.created_at,
          deleted_at: org_membership.deleted_at,
        })
        .from(org_membership)
        .leftJoin(org, eq(org.id, org_membership.org_id))
        .where(eq(org_membership.user_id, appId))
        .orderBy(asc(org_membership.created_at));
      const workspaces = await db
        .select({
          workspace_id: workspace_membership.workspace_id,
          workspace_name: workspace.name,
          role: workspace_membership.role,
          source: workspace_membership.source,
          created_at: workspace_membership.created_at,
          expires_at: workspace_membership.expires_at,
          deleted_at: workspace_membership.deleted_at,
        })
        .from(workspace_membership)
        .leftJoin(workspace, eq(workspace.id, workspace_membership.workspace_id))
        .where(eq(workspace_membership.user_id, appId))
        .orderBy(asc(workspace_membership.created_at));
      const projects = await db
        .select({
          project_id: project_membership.project_id,
          project_name: project.name,
          created_at: project_membership.created_at,
        })
        .from(project_membership)
        .leftJoin(project, eq(project.id, project_membership.project_id))
        .where(eq(project_membership.user_id, appId))
        .orderBy(asc(project_membership.created_at));
      return { orgs, workspaces, projects };
    },

    /**
     * The projects they created where they still belong. What they made in an organisation
     * they have left is that organisation's, and is not handed back to them.
     */
    async projectsCreated(p: Person) {
      return db
        .select({
          id: project.id,
          name: project.name,
          workspace_id: project.workspace_id,
          language: project.language,
          context: project.context,
          created_at: project.created_at,
          deleted_at: project.deleted_at,
        })
        .from(project)
        .where(and(eq(project.directus_user_id, p.id), stillTheirs(p.appId)))
        .orderBy(asc(project.created_at));
    },

    /**
     * The conversations they took part in under their email: their own words and voice. The
     * conversations other people recorded in a project they created are those people's, with
     * their names, addresses, audio and transcripts, and are never part of this person's data.
     */
    async conversations(email: string) {
      const rows = await db
        .select()
        .from(conversation)
        .where(lowerEq(conversation.participant_email, email))
        .orderBy(asc(conversation.created_at), asc(conversation.id));
      return rows.map(({ merged_transcript: _t, ...r }) => r);
    },

    async transcript(conversationId: string) {
      const rows = await db
        .select({ at: conversation_chunk.timestamp, text: conversation_chunk.transcript })
        .from(conversation_chunk)
        .where(eq(conversation_chunk.conversation_id, conversationId))
        .orderBy(asc(conversation_chunk.timestamp), asc(conversation_chunk.id));
      // The transcripts made from the whole recording are the same person's words.
      const finals = await db
        .select({
          at: conversation_final_transcript.updated_at,
          provider: conversation_final_transcript.provider,
          text: conversation_final_transcript.text,
        })
        .from(conversation_final_transcript)
        .where(eq(conversation_final_transcript.conversation_id, conversationId))
        .orderBy(asc(conversation_final_transcript.provider));
      return [
        ...rows.filter((r) => r.text),
        ...finals.map((f) => ({ at: f.at, text: `Final transcript (${f.provider}):\n${f.text}` })),
      ];
    },

    /**
     * The chats they started, in projects where they still belong. A private chat comes with
     * its messages: only they wrote in it. A chat shared with the workspace is listed without
     * them (`messages` is null): a message does not say who wrote it, and colleagues wrote too.
     */
    async chats(p: Person) {
      const rows = await db
        .select({ chat: project_chat })
        .from(project_chat)
        .innerJoin(project, eq(project.id, project_chat.project_id))
        .where(and(eq(project_chat.user_created, p.id), stillTheirs(p.appId)))
        .orderBy(asc(project_chat.date_created));
      const chats = rows.map((r) => r.chat);
      const own = chats.filter((c) => c.is_private === true).map((c) => c.id);
      const messages = own.length
        ? await db
            .select()
            .from(project_chat_message)
            .where(inArray(project_chat_message.project_chat_id, own))
            .orderBy(asc(project_chat_message.date_created), asc(project_chat_message.id))
        : [];
      return chats.map((c) => ({
        ...c,
        messages: own.includes(c.id) ? messages.filter((m) => m.project_chat_id === c.id) : null,
      }));
    },

    /** What the data rooms hold about them: the rows they were added with and what they opened. */
    async dataRoom(p: Person) {
      const people = await db
        .select({
          org_id: account_room_person.orgId,
          org_name: org.name,
          email: account_room_person.email,
          name: account_room_person.name,
          labels: account_room_person.labels,
          other: account_room_person.other,
          access_granted_at: account_room_person.accessGrantedAt,
          created_at: account_room_person.createdAt,
        })
        .from(account_room_person)
        .leftJoin(org, eq(org.id, account_room_person.orgId))
        .where(
          or(
            lowerEq(account_room_person.email, p.email),
            p.appId ? eq(account_room_person.appUserId, p.appId) : sql`false`,
          ),
        )
        .orderBy(asc(account_room_person.createdAt), asc(account_room_person.id));
      const opens = await db
        .select({
          org_id: account_resource_open.orgId,
          resource_id: account_resource_open.resourceId,
          document_id: account_resource_open.documentId,
          open_count: account_resource_open.openCount,
          total_duration_seconds: account_resource_open.totalDurationSeconds,
          first_opened_at: account_resource_open.firstOpenedAt,
          last_opened_at: account_resource_open.lastOpenedAt,
        })
        .from(account_resource_open)
        .where(
          or(
            lowerEq(account_resource_open.viewerEmail, p.email),
            p.appId ? eq(account_resource_open.viewerUserId, p.appId) : sql`false`,
          ),
        )
        .orderBy(asc(account_resource_open.firstOpenedAt), asc(account_resource_open.id));
      const itemViews = await db
        .select({
          room_item_id: account_room_view_event.roomItemId,
          org_id: account_room_view_event.orgId,
          duration_seconds: account_room_view_event.durationSeconds,
          viewed_at: account_room_view_event.viewedAt,
        })
        .from(account_room_view_event)
        .where(lowerEq(account_room_view_event.viewerEmail, p.email))
        .orderBy(asc(account_room_view_event.viewedAt), asc(account_room_view_event.id));
      // The links they forwarded, without the address they sent each to: that is someone else's.
      const shareLinks = await db
        .select({
          org_id: account_resource_share_link.orgId,
          resource_id: account_resource_share_link.resourceId,
          created_at: account_resource_share_link.createdAt,
          expires_at: account_resource_share_link.expiresAt,
          revoked_at: account_resource_share_link.revokedAt,
        })
        .from(account_resource_share_link)
        .where(
          or(
            lowerEq(account_resource_share_link.createdByEmail, p.email),
            p.appId ? eq(account_resource_share_link.createdBy, p.appId) : sql`false`,
          ),
        )
        .orderBy(asc(account_resource_share_link.createdAt), asc(account_resource_share_link.id));
      return { people, opens, item_views: itemViews, share_links: shareLinks };
    },

    async documents(p: Person) {
      const signatures = await db
        .select()
        .from(account_signature)
        .where(
          or(eq(account_signature.signerUserId, p.id), lowerEq(account_signature.email, p.email)),
        )
        .orderBy(asc(account_signature.signedAt));
      const ids = signatures.map((s) => s.documentId);
      const documents = await db
        .select({
          id: account_document.id,
          org_id: account_document.orgId,
          kind: account_document.kind,
          title: account_document.title,
          reference: account_document.reference,
          version: account_document.version,
          status: account_document.status,
          sha256: account_document.sha256,
          signer_email: account_document.signerEmail,
          signer_name: account_document.signerName,
          signer_role: account_document.signerRole,
          sent_at: account_document.sentAt,
          signed_at: account_document.signedAt,
          declined_at: account_document.declinedAt,
          decline_reason: account_document.declineReason,
        })
        .from(account_document)
        .where(
          or(
            ids.length ? inArray(account_document.id, ids) : sql`false`,
            lowerEq(account_document.signerEmail, p.email),
          ),
        )
        .orderBy(asc(account_document.createdAt));
      return { signatures, documents };
    },

    async supportTickets(p: Person) {
      const rows = await db
        .select({
          id: support_ticket.id,
          number: support_ticket.number,
          subject: support_ticket.subject,
          status: support_ticket.status,
          created_at: support_ticket.createdAt,
          context: support_ticket.context,
        })
        .from(support_ticket)
        .where(raisedBy(p.id))
        .orderBy(asc(support_ticket.createdAt), asc(support_ticket.number));
      // Only carry the requester's context into the archive. Staff annotations and
      // translation caches can include text written by other people.
      const fields = new Set([
        "page_url",
        "page_context",
        "client",
        "client_name",
        "locale",
        "trail",
        "about",
        "project_id",
        "chat_id",
        "legacy_request",
        "support_request",
        "legacy",
      ]);
      const tickets = rows.map(({ id: _id, context, ...t }) => ({
        ...t,
        context: Object.fromEntries(
          Object.entries(context ?? {}).filter(([key]) => fields.has(key)),
        ),
      }));
      const publicMessages = await db
        .select({
          id: support_ticket_message.id,
          ticket_number: support_ticket.number,
          body: support_ticket_message.body,
          created_at: support_ticket_message.createdAt,
          attachments: support_ticket_message.attachments,
        })
        .from(support_ticket_message)
        .innerJoin(support_ticket, eq(support_ticket.id, support_ticket_message.ticketId))
        .where(
          and(
            eq(support_ticket_message.authorUserId, p.id),
            eq(support_ticket_message.visibility, "public"),
          ),
        )
        .orderBy(asc(support_ticket_message.createdAt), asc(support_ticket_message.id));
      return {
        tickets,
        publicMessages: publicMessages.map((m) => ({
          ...m,
          attachments: imagesOf(m.attachments).map(({ key: _, ...meta }) => meta),
        })),
      };
    },

    async audit(p: Person) {
      const staff = await db
        .select()
        .from(staff_audit_event)
        .where(
          or(
            eq(staff_audit_event.staffUserId, p.id),
            and(eq(staff_audit_event.targetType, "user"), eq(staff_audit_event.targetId, p.id)),
          ),
        )
        .orderBy(asc(staff_audit_event.createdAt));
      const account = await db
        .select()
        .from(account_event)
        .where(eq(account_event.actorUserId, p.id))
        .orderBy(asc(account_event.createdAt));
      const agent = p.appId
        ? await db
            .select()
            .from(agent_audit_event)
            .where(eq(agent_audit_event.app_user_id, p.appId))
            .orderBy(asc(agent_audit_event.created_at))
        : [];
      const support = p.appId
        ? await db
            .select()
            .from(support_access_event)
            .where(
              or(
                eq(support_access_event.actor_user_id, p.appId),
                eq(support_access_event.staff_user_id, p.appId),
              ),
            )
            .orderBy(asc(support_access_event.created_at))
        : [];
      return { staff, account, agent, support };
    },

    async other(p: Person) {
      const ids = [p.id, ...(p.appId ? [p.appId] : [])];
      const notifications = p.appId
        ? await db
            .select()
            .from(notification)
            .where(and(eq(notification.audience_user_id, p.appId), personalNotices()))
            .orderBy(asc(notification.created_at))
        : [];
      const grants = await db
        .select({
          id: agent_grant.id,
          client_name: agent_grant.client_name,
          scopes: agent_grant.scopes,
          org_ids: agent_grant.org_ids,
          created_at: agent_grant.created_at,
          last_used_at: agent_grant.last_used_at,
          revoked_at: agent_grant.revoked_at,
        })
        .from(agent_grant)
        .where(this.grantsOf(p))
        .orderBy(asc(agent_grant.created_at));
      const memories = await db
        .select()
        .from(agent_memory)
        .where(eq(agent_memory.directus_user_id, p.id))
        .orderBy(asc(agent_memory.created_at));
      // Their rating and their own words on an AI answer are theirs wherever they gave them.
      // The answer itself, and the context it was given in, quote the project: those come
      // along only for a project they still belong to.
      const rated = await db
        .select({
          row: model_response_feedback,
          theirs: sql<boolean>`${project.id} is not null and ${stillTheirs(p.appId)}`,
        })
        .from(model_response_feedback)
        .leftJoin(project, eq(project.id, model_response_feedback.project_id))
        .where(eq(model_response_feedback.user_id, p.id))
        .orderBy(asc(model_response_feedback.date_created));
      const feedback = rated.map(({ row, theirs }) =>
        theirs ? row : { ...row, response_snapshot: null, context: null },
      );
      const supportRequests = (await legacyRequests(db))
        ? [
            ...(await db.execute(
              sql`select * from ${legacyRequestsOf(ids)} order by created_at, id`,
            )),
          ]
        : [];
      const pricing = await db
        .select()
        .from(pricing_configuration)
        .where(
          or(
            inArray(pricing_configuration.user_id, ids),
            lowerEq(pricing_configuration.email, p.email),
          ),
        )
        .orderBy(asc(pricing_configuration.created_at));
      const orgInvites = await db
        .select()
        .from(org_invite)
        .where(lowerEq(org_invite.email, p.email))
        .orderBy(asc(org_invite.created_at));
      const workspaceInvites = await db
        .select()
        .from(workspace_invite)
        .where(lowerEq(workspace_invite.email, p.email))
        .orderBy(asc(workspace_invite.created_at));
      return {
        notifications,
        grants,
        memories,
        feedback,
        supportRequests,
        pricing,
        invites: { orgs: orgInvites, workspaces: workspaceInvites },
      };
    },

    /** Their email preferences, consent history, flow enrolments and the emails sent to them. */
    emailCommunications(p: Person) {
      return emailCommunicationsOf(db, {
        email: p.email,
        appUserId: p.appId,
        hmacKey: emailHmacKey,
      });
    },

    grantsOf(p: Person) {
      return or(
        eq(agent_grant.directus_user_id, p.id),
        p.appId ? eq(agent_grant.app_user_id, p.appId) : sql`false`,
      );
    },

    /** Storage keys of the exports made for this person, from the audit rows that made them. */
    async exportKeys(id: string): Promise<string[]> {
      const rows = await db
        .select({ detail: staff_audit_event.detail })
        .from(staff_audit_event)
        .where(
          and(
            eq(staff_audit_event.action, "person.export"),
            eq(staff_audit_event.targetType, "user"),
            eq(staff_audit_event.targetId, id),
          ),
        );
      return rows
        .map((r) => (r.detail as { key?: unknown } | null)?.key)
        .filter((k): k is string => typeof k === "string");
    },

    // ── the erasure plan ──────────────────────────────────────────────

    /** Live organisations where they are the only owner or admin. */
    async soleAdminOrgs(appId: string | null) {
      if (!appId) return [];
      const rows = await db.execute<{ id: string; name: string | null }>(sql`
        select o.id, o.name from org o
        join org_membership m on m.org_id = o.id and m.user_id = ${appId}
          and m.deleted_at is null and m.role in ('owner', 'admin')
        where o.deleted_at is null and not exists (
          select 1 from org_membership x
          where x.org_id = o.id and x.user_id <> ${appId} and x.deleted_at is null
            and x.role in ('owner', 'admin'))
        order by o.id`);
      return [...rows];
    },

    async count(p: Person) {
      const n = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
      const c = sql<number>`count(*)::int`;
      return {
        memberships: p.appId
          ? (await n(
              db.select({ n: c }).from(org_membership).where(eq(org_membership.user_id, p.appId)),
            )) +
            (await n(
              db
                .select({ n: c })
                .from(workspace_membership)
                .where(eq(workspace_membership.user_id, p.appId)),
            )) +
            (await n(
              db
                .select({ n: c })
                .from(project_membership)
                .where(eq(project_membership.user_id, p.appId)),
            ))
          : 0,
        private_chats: await n(
          db
            .select({ n: c })
            .from(project_chat)
            .where(and(eq(project_chat.user_created, p.id), eq(project_chat.is_private, true))),
        ),
        shared_chats: await n(
          db
            .select({ n: c })
            .from(project_chat)
            .where(
              and(
                eq(project_chat.user_created, p.id),
                or(isNull(project_chat.is_private), eq(project_chat.is_private, false)),
              ),
            ),
        ),
        agent_grants: await n(db.select({ n: c }).from(agent_grant).where(this.grantsOf(p))),
        signatures: await n(
          db
            .select({ n: c })
            .from(account_signature)
            .where(
              or(
                eq(account_signature.signerUserId, p.id),
                lowerEq(account_signature.email, p.email),
              ),
            ),
        ),
        // Every project they created, wherever: all of them lose their creator.
        projects_created: await n(
          db.select({ n: c }).from(project).where(eq(project.directus_user_id, p.id)),
        ),
        data_room_contacts: await n(
          db
            .select({ n: c })
            .from(account_room_person)
            .where(
              or(
                lowerEq(account_room_person.email, p.email),
                p.appId ? eq(account_room_person.appUserId, p.appId) : sql`false`,
              ),
            ),
        ),
        support_tickets: await n(db.select({ n: c }).from(support_ticket).where(raisedBy(p.id))),
        // Their own messages plus every message on the tickets they raised, which go too.
        support_ticket_messages: await n(
          db
            .select({ n: c })
            .from(support_ticket_message)
            .where(
              or(
                eq(support_ticket_message.authorUserId, p.id),
                inArray(
                  support_ticket_message.ticketId,
                  db.select({ id: support_ticket.id }).from(support_ticket).where(raisedBy(p.id)),
                ),
              ),
            ),
        ),
        participant_conversations: await n(
          db
            .select({ n: c })
            .from(conversation)
            .where(lowerEq(conversation.participant_email, p.email)),
        ),
        ...(await emailErasureCounts(db, {
          email: p.email,
          appUserId: p.appId,
          hmacKey: emailHmacKey,
        })),
      };
    },

    // ── the erasure ───────────────────────────────────────────────────

    /**
     * Removes the person in one transaction and returns the file keys to delete once it
     * commits. Kept: signatures and the documents they bind (insert-only legal evidence),
     * audit trails (they keep only the id, which no longer resolves), and everything the
     * person made inside an organisation's workspaces, which is that organisation's data.
     */
    async erase(p: Person): Promise<{ files: string[] }> {
      return db.transaction(async (tx) => {
        const [me] = await tx
          .select({ avatar: directus_users.avatar, logo: directus_users.whitelabel_logo })
          .from(directus_users)
          .where(eq(directus_users.id, p.id));
        const fileIds = [me?.avatar, me?.logo].filter((x): x is string => Boolean(x));

        await tx.delete(announcement_activity).where(eq(announcement_activity.user_id, p.id));
        await tx
          .delete(project_chat)
          .where(and(eq(project_chat.user_created, p.id), eq(project_chat.is_private, true)));
        for (const [table, column] of AUTHOR_COLUMNS)
          await tx.execute(
            sql`update ${sql.identifier(table)} set ${sql.identifier(column)} = null where ${sql.identifier(column)} = ${p.id}`,
          );

        const grants = await tx
          .select({ id: agent_grant.id })
          .from(agent_grant)
          .where(this.grantsOf(p));
        if (grants.length) {
          const gids = grants.map((g) => g.id);
          await tx.delete(agent_token).where(inArray(agent_token.grant_id, gids));
          await tx.delete(agent_grant).where(inArray(agent_grant.id, gids));
        }
        await tx.delete(agent_memory).where(eq(agent_memory.directus_user_id, p.id));

        const threads = await tx
          .select({ attachments: support_ticket_message.attachments })
          .from(support_ticket_message)
          .where(
            or(
              eq(support_ticket_message.authorUserId, p.id),
              inArray(
                support_ticket_message.ticketId,
                tx.select({ id: support_ticket.id }).from(support_ticket).where(raisedBy(p.id)),
              ),
            ),
          );
        const images = threads.flatMap((m) => imagesOf(m.attachments).map((a) => a.key));
        await eraseTicketsWithThreads(tx, p.id);
        const lostMessages = await tx
          .delete(support_ticket_message)
          .where(eq(support_ticket_message.authorUserId, p.id))
          .returning({ ticketId: support_ticket_message.ticketId });
        // Each changed ticket moves on, so a staff tab opened before cannot write over the erase.
        const bump = { version: sql`${support_ticket.version} + 1` };
        if (lostMessages.length)
          await tx
            .update(support_ticket)
            .set({ ...bump, context: sql`${support_ticket.context} - 'staff_translation'` })
            .where(inArray(support_ticket.id, [...new Set(lostMessages.map((m) => m.ticketId))]));
        await tx
          .update(support_ticket)
          .set({ openedBy: null, ...bump })
          .where(eq(support_ticket.openedBy, p.id));
        await tx
          .update(support_ticket)
          .set({ assigneeUserId: null, ...bump })
          .where(eq(support_ticket.assigneeUserId, p.id));

        const resolvedIdentityRows = await tx.execute<{
          app_id: string | null;
          email: string | null;
        }>(sql`
          SELECT
            u.id AS app_id,
            coalesce(lower(trim(au.email)), lower(trim(u.email))) AS email
          FROM app_user u
          LEFT JOIN auth_user au ON au.id = u.directus_user_id
          WHERE ${
            p.appId
              ? sql`u.id = ${p.appId}::uuid OR u.directus_user_id = ${p.id}::uuid`
              : sql`u.directus_user_id = ${p.id}::uuid`
          }
          LIMIT 1
        `);
        const authFallbackRows =
          resolvedIdentityRows.length === 0
            ? await tx.execute<{ email: string | null }>(sql`
                SELECT lower(trim(au.email)) AS email
                FROM auth_user au
                WHERE au.id = ${p.id}::uuid
                LIMIT 1
              `)
            : [];

        const effectiveAppId = p.appId ?? resolvedIdentityRows[0]?.app_id ?? null;
        const resolvedEmail = (
          resolvedIdentityRows[0]?.email ||
          authFallbackRows[0]?.email ||
          p.email
        )
          .trim()
          .toLowerCase();
        const emailsToScrub = [
          ...new Set([resolvedEmail, p.email.trim().toLowerCase()].filter(Boolean)),
        ];

        const ids = [p.id, ...(effectiveAppId ? [effectiveAppId] : [])];
        await tx
          .delete(usage_insight)
          .where(
            or(
              inArray(usage_insight.directus_user_id, ids),
              inArray(usage_insight.app_user_id, ids),
            ),
          );
        if (await legacyRequests(tx)) await tx.execute(sql`delete from ${legacyRequestsOf(ids)}`);

        for (const targetEmail of emailsToScrub) {
          if (opts.gtmSignalSecret)
            await tx
              .delete(schema.gtm_contact_daily)
              .where(
                eq(
                  schema.gtm_contact_daily.contactKey,
                  contactKey(opts.gtmSignalSecret, targetEmail),
                ),
              );
          await tx
            .delete(pricing_configuration)
            .where(
              or(
                inArray(pricing_configuration.user_id, ids),
                lowerEq(pricing_configuration.email, targetEmail),
              ),
            );
          await tx.delete(org_invite).where(lowerEq(org_invite.email, targetEmail));
          await tx.delete(workspace_invite).where(lowerEq(workspace_invite.email, targetEmail));
          await tx
            .delete(project_report_notification_participants)
            .where(lowerEq(project_report_notification_participants.email, targetEmail));
          await tx
            .delete(auth_verification)
            .where(lowerEq(auth_verification.identifier, targetEmail));
          await scrubStaffDashboardEmailPii(tx, {
            email: targetEmail,
            appUserId: effectiveAppId,
          });
          await eraseDataRoomPii(tx, { email: targetEmail, appUserId: effectiveAppId });
        }
        if (emailsToScrub.length === 0 && effectiveAppId) {
          await scrubStaffDashboardEmailPii(tx, {
            email: "",
            appUserId: effectiveAppId,
          });
          await eraseDataRoomPii(tx, { email: "", appUserId: effectiveAppId });
        }

        // Email preferences and enrolments go, the consent and send ledgers lose the address,
        // and its keyed hash stays on the suppression list. Before the app_user row goes, so
        // the rows are still found by its id.
        await eraseEmailCommunications(
          tx,
          { emails: emailsToScrub, appUserId: effectiveAppId, hmacKey: emailHmacKey },
          new Date(),
        );

        // Remove staff alerts that identify the actor. Other notices they acted
        // in keep their row and lose the actor link (ON DELETE SET NULL).
        if (effectiveAppId)
          await tx
            .delete(notification)
            .where(
              and(
                eq(notification.actor_user_id, effectiveAppId),
                inArray(notification.event_code, PERSONAL_STAFF_ALERTS),
              ),
            );

        // Memberships, notifications, licences and access requests go with the app_user
        // (ON DELETE CASCADE); sessions, sign-in methods and 2FA with the auth_user.
        if (effectiveAppId) await tx.delete(app_user).where(eq(app_user.id, effectiveAppId));
        await tx.delete(auth_user).where(eq(auth_user.id, p.id));
        await tx.delete(directus_users).where(eq(directus_users.id, p.id));

        const files = fileIds.length
          ? await tx
              .delete(directus_files)
              .where(inArray(directus_files.id, fileIds))
              .returning({ key: directus_files.filename_disk })
          : [];
        return {
          files: [...files.map((f) => f.key).filter((k): k is string => Boolean(k)), ...images],
        };
      });
    },

    async eraseUser(userId: string) {
      const [row] = await db.execute<{
        app_id: string;
        directus_id: string | null;
        email: string | null;
      }>(sql`
        SELECT
          u.id AS app_id,
          u.directus_user_id AS directus_id,
          coalesce(lower(trim(au.email)), lower(trim(u.email))) AS email
        FROM app_user u
        LEFT JOIN auth_user au ON au.id = u.directus_user_id
        WHERE u.id = ${userId}::uuid OR u.directus_user_id = ${userId}::uuid
        LIMIT 1
      `);
      if (row) {
        return this.erase({
          id: row.directus_id ?? row.app_id,
          appId: row.app_id,
          email: row.email ?? "",
          role: null,
        });
      }
      const [authRow] = await db.execute<{ id: string; email: string | null }>(sql`
        SELECT au.id, lower(trim(au.email)) AS email
        FROM auth_user au
        WHERE au.id = ${userId}::uuid
        LIMIT 1
      `);
      return this.erase({
        id: authRow?.id ?? userId,
        appId: null,
        email: authRow?.email ?? "",
        role: null,
      });
    },
  };
}

export type PrivacyStorage = ReturnType<typeof privacyStorage>;
