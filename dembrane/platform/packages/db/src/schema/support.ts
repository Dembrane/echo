import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { org, workspace } from "./index";

const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updated = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const inList = (xs: readonly string[]) => sql.raw(`(${xs.map((x) => `'${x}'`).join(", ")})`);
// Mirrors the lists in @dembrane/support (db cannot import it); a support test pins them.
export const SUPPORT_TICKET_LISTS = {
  status: ["waiting_on_dembrane", "waiting_on_customer", "resolved"],
  kind: ["request", "feedback", "internal"],
  scope: ["workspace", "account", "unplaced", "internal"],
  category: ["problem", "question", "billing", "account_access", "idea"],
  source: ["app", "feedback", "assistant", "mcp", "staff", "accounts"],
  visibility: ["public", "internal_note"],
} as const;
const L = SUPPORT_TICKET_LISTS;
// The contract migration converts and drops these.
const LEGACY_TICKET_STATUSES = ["open", "closed"] as const;
const CATEGORIES = inList(L.category);

export const support_ticket = pgTable(
  "support_ticket",
  {
    id: uuid("id").primaryKey(),
    number: integer("number").generatedByDefaultAsIdentity(),
    kind: text("kind").notNull().default("request"),
    scope: text("scope").notNull().default("account"),
    orgId: uuid("org_id"),
    workspaceId: uuid("workspace_id"),
    subject: text("subject").notNull(),
    status: text("status").notNull().default("waiting_on_dembrane"),
    category: text("category"),
    suggestedCategory: text("suggested_category"),
    openedBy: uuid("opened_by"),
    requesterUserId: uuid("requester_user_id"),
    assigneeUserId: uuid("assignee_user_id"),
    source: text("source").notNull().default("accounts"),
    context: jsonb("context").notNull().default({}),
    firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    forwardedAt: timestamp("forwarded_at", { withTimezone: true }).defaultNow(),
    // Bumped by every write staff can see (not the forward stamp), so a stale staff tab is refused.
    version: integer("version").notNull().default(0),
    // When the requester last opened it; a public staff message after this is unread to them.
    requesterSeenAt: timestamp("requester_seen_at", { withTimezone: true }),
    // Until when the customer let any staff member join the ticket's workspace.
    supportAccessUntil: timestamp("support_access_until", { withTimezone: true }),
    priority: text("priority").notNull().default("normal"),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    slaDueAt: timestamp("sla_due_at", { withTimezone: true }),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    index("support_ticket_org_id_index").on(t.orgId),
    index("support_ticket_requester_user_id_index").on(t.requesterUserId),
    index("support_ticket_workspace_id_index").on(t.workspaceId),
    index("support_ticket_assignee_user_id_index").on(t.assigneeUserId),
    index("support_ticket_status_updated_at_index").on(t.status, t.updatedAt),
    index("support_ticket_updated_at_index").on(t.updatedAt, t.id),
    index("support_ticket_created_at_index").on(t.createdAt),
    index("support_ticket_resolved_at_index").on(t.resolvedAt),
    index("support_ticket_first_response_at_index").on(t.firstResponseAt),
    index("support_ticket_unforwarded_index").on(t.createdAt).where(sql`${t.forwardedAt} is null`),
    unique("support_ticket_number_unique").on(t.number),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "support_ticket_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId],
      foreignColumns: [workspace.id],
      name: "support_ticket_workspace_id_foreign",
    }).onDelete("set null"),
    check(
      "support_ticket_status_check",
      sql`${t.status} in ${inList([...L.status, ...LEGACY_TICKET_STATUSES])}`,
    ),
    check("support_ticket_kind_check", sql`${t.kind} in ${inList(L.kind)}`),
    check("support_ticket_scope_check", sql`${t.scope} in ${inList(L.scope)}`),
    check(
      "support_ticket_category_check",
      sql`${t.category} is null or ${t.category} in ${CATEGORIES}`,
    ),
    check(
      "support_ticket_suggested_category_check",
      sql`${t.suggestedCategory} is null or ${t.suggestedCategory} in ${CATEGORIES}`,
    ),
    check(
      "support_ticket_org_scope_check",
      sql`${t.orgId} is not null or ${t.scope} in ('unplaced', 'internal')`,
    ),
    check("support_ticket_source_check", sql`${t.source} in ${inList(L.source)}`),
  ],
);

export const support_ticket_message = pgTable(
  "support_ticket_message",
  {
    id: uuid("id").primaryKey(),
    ticketId: uuid("ticket_id").notNull(),
    authorUserId: uuid("author_user_id"),
    fromStaff: boolean("from_staff").notNull().default(false),
    visibility: text("visibility").notNull().default("public"),
    body: text("body").notNull(),
    attachments: jsonb("attachments").notNull().default([]),
    createdAt: created(),
  },
  (t) => [
    index("support_ticket_message_ticket_id_index").on(t.ticketId),
    foreignKey({
      columns: [t.ticketId],
      foreignColumns: [support_ticket.id],
      name: "support_ticket_message_ticket_id_foreign",
    }).onDelete("cascade"),
    check(
      "support_ticket_message_visibility_check",
      sql`${t.visibility} in ${inList(L.visibility)}`,
    ),
  ],
);

export const support_label = pgTable(
  "support_label",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    color: text("color"),
    createdAt: created(),
  },
  (t) => [unique("support_label_slug_unique").on(t.slug)],
);

export const support_ticket_label = pgTable(
  "support_ticket_label",
  {
    ticketId: uuid("ticket_id").notNull(),
    labelId: uuid("label_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ticketId, t.labelId] }),
    index("support_ticket_label_label_id_index").on(t.labelId),
    foreignKey({
      columns: [t.ticketId],
      foreignColumns: [support_ticket.id],
      name: "support_ticket_label_ticket_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.labelId],
      foreignColumns: [support_label.id],
      name: "support_ticket_label_label_id_foreign",
    }).onDelete("cascade"),
  ],
);

export const support_macro = pgTable(
  "support_macro",
  {
    id: uuid("id").primaryKey(),
    shortcut: text("shortcut").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    visibility: text("visibility").notNull().default("public"),
    setCategory: text("set_category"),
    setPriority: text("set_priority"),
    setStatus: text("set_status"),
    createdBy: uuid("created_by"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [unique("support_macro_shortcut_unique").on(t.shortcut)],
);
