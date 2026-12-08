import {
  type EmailTemplate,
  type SupportEmail,
  type SupportReplyData,
  type SupportResolvedData,
  sendEmail,
  subjectOf,
} from "@dembrane/account";
import { newId, withoutTrailingSlashes } from "@dembrane/core";
import { resolveLocale } from "@dembrane/i18n";
import { type NotificationAction, severityFor } from "@dembrane/notifications";
import type { Payload } from "@dembrane/queue";
import { unassignedReplyMessage } from "./forward";
import { raiserOf, type Ticket, type TicketContent, type TicketMessage } from "./model";
import {
  activeStaffIds,
  appUserIdsOf,
  type Conn,
  type Contact,
  contacts,
  insertNotification,
  placeNames,
} from "./storage";

/** Enqueues in the caller's transaction, so the email exists only if the reply committed. */
export interface ReplyJobs {
  enqueue(
    def: typeof sendEmail,
    payload: Payload<typeof sendEmail>,
    opts: { tx: Conn; workflowId: string },
  ): Promise<unknown>;
}

export interface ReplyEmail {
  readonly jobs: ReplyJobs;
  readonly dashboardUrl: string;
  /** "pointer" keeps ticket text out of the email (EU deployments). */
  readonly content: TicketContent;
  /** New tickets go to the active staff member with this email (SUPPORT_DEFAULT_ASSIGNEE_EMAIL). */
  readonly defaultAssigneeEmail?: string | null | undefined;
  /** Queues a message for sam in the caller's transaction; unset, nothing goes to Slack. */
  readonly toSam?: ((tx: Conn, m: SamNote) => Promise<void>) | null | undefined;
}

/** A sam inbox message (webhooks' SamMessage). */
export type SamNote = { code: string; id: string; json: Record<string, unknown> };

/** What happened: the requester hears of openings, staff replies and resolves; the assignee of customer replies, else Slack. */
export type TicketEmailEvent =
  | "received"
  | "opened"
  | "replied"
  | "resolved"
  | "requester_replied"
  | "reopened";

const REPLY = {
  staff: true,
  to: "requester",
  own: false,
  path: "support",
  workflow: "replied",
  context: "reply",
} as const;
const CUSTOMER = { staff: false, to: "assignee", own: false, path: "admin/support" } as const;
const HEARS = {
  // The requester's own opening; they hear it was received.
  received: {
    staff: false,
    to: "requester",
    own: true,
    path: "support",
    template: "support_received",
    workflow: "received",
    context: "received",
    code: "SUPPORT_TICKET_RECEIVED",
    title: (n: number) => `We got your ticket #${n}`,
  },
  opened: {
    ...REPLY,
    template: "support_opened",
    workflow: "opened",
    context: "opened",
    code: "SUPPORT_TICKET_OPENED",
    title: (n: number) => `dembrane opened ticket #${n} for you`,
  },
  replied: {
    ...REPLY,
    template: "support_reply",
    code: "SUPPORT_TICKET_REPLIED",
    title: (n: number) => `dembrane replied on ticket #${n}`,
  },
  resolved: {
    ...REPLY,
    template: "support_reply",
    code: "SUPPORT_TICKET_RESOLVED",
    title: (n: number) => `Ticket #${n} is resolved`,
  },
  requester_replied: {
    ...CUSTOMER,
    template: "support_requester_replied",
    workflow: "requester_replied",
    context: "requester replied",
    code: "SUPPORT_TICKET_CUSTOMER_REPLIED",
    title: (n: number, name: string) => `${name} replied on ticket #${n}`,
  },
  reopened: {
    ...CUSTOMER,
    template: "support_reopened",
    workflow: "reopened",
    context: "reopened",
    code: "SUPPORT_TICKET_REOPENED",
    title: (n: number, name: string) => `${name} reopened ticket #${n}`,
  },
} as const;

const nameOf = (c: Contact | undefined, fallback: string) =>
  c?.firstName?.trim() || c?.email || fallback;

/** One bell row in the caller's transaction; someone without an app user gets none. */
async function notice(
  tx: Conn,
  t: Ticket,
  n: { to: string; by: string | null; code: string; title: string; staff: boolean; at?: string },
): Promise<void> {
  const users = await appUserIdsOf(tx, [n.to, n.by]);
  const audience = users.get(n.to);
  if (!audience) return;
  const { orgs, workspaces } = await placeNames(tx, [t]);
  const place = [orgs.get(t.orgId ?? ""), workspaces.get(t.workspaceId ?? "")].filter(Boolean);
  const action: NotificationAction = "NAVIGATE_SUPPORT_TICKET";
  await insertNotification(tx, {
    id: newId(),
    audience_user_id: audience,
    actor_user_id: n.by && n.by !== n.to ? (users.get(n.by) ?? null) : null,
    event_code: n.code,
    severity: severityFor(n.code),
    action,
    title: n.title.slice(0, 255),
    message: t.subject,
    scope: place.length ? place.join(" › ").slice(0, 255) : null,
    params: { ticket_id: t.id, staff: n.staff },
    ...(n.at && { created_at: n.at, updated_at: n.at }),
  });
}

const ticketUrl = (d: ReplyEmail, locale: string, path: string, id: string) =>
  `${withoutTrailingSlashes(d.dashboardUrl)}/${locale}/${path}/${id}`;

async function send(
  tx: Conn,
  d: ReplyEmail,
  to: string,
  locale: string,
  email: Extract<
    EmailTemplate,
    { template: SupportEmail | "support_resolved" | "support_assigned" }
  >,
  ids: { context: string; workflowId: string },
) {
  await d.jobs.enqueue(
    sendEmail,
    {
      ...email,
      to,
      subject: subjectOf(email, locale) ?? "",
      language: locale,
      context: ids.context,
    },
    { tx, workflowId: ids.workflowId },
  );
}

/** The assignee while they are active staff; one suspended, archived or no longer staff counts as none. */
const activeAssignee = async (tx: Conn, t: Ticket) =>
  t.assigneeUserId && (await activeStaffIds(tx, [t.assigneeUserId])).has(t.assigneeUserId)
    ? t.assigneeUserId
    : null;

/** A bell row and an email per public message to the other side; none for notes, internal tickets or the recipient's own. */
export async function queueTicketNotices(
  tx: Conn,
  d: ReplyEmail,
  t: Ticket,
  m: TicketMessage,
  event: TicketEmailEvent,
): Promise<void> {
  const h = HEARS[event];
  if (m.fromStaff !== h.staff || m.visibility !== "public") return;
  if (t.kind === "internal" || t.scope === "internal") return;
  const recipient = h.to === "requester" ? raiserOf(t) : await activeAssignee(tx, t);
  if (!recipient) {
    if (h.to === "assignee" && t.scope !== "account" && d.toSam)
      await d.toSam(tx, unassignedReplyMessage(t, m.id, m.createdAt, d));
    return;
  }
  if (m.authorUserId === recipient && !h.own) return;
  const people = await contacts(tx, [recipient, m.authorUserId]);
  await notice(tx, t, {
    to: recipient,
    by: m.authorUserId,
    code: h.code,
    title: h.title(t.number, nameOf(people.get(m.authorUserId ?? ""), "The customer")),
    staff: h.to === "assignee",
    at: m.createdAt,
  });
  const to = people.get(recipient);
  if (!to?.email) return;
  const locale = resolveLocale(to.language);
  const first = to.firstName?.trim();
  const author = people.get(m.authorUserId ?? "")?.firstName?.trim();
  const shared = {
    ticket_number: String(t.number),
    ticket_url: ticketUrl(d, locale, h.path, t.id),
    resolved: event === "resolved" ? "yes" : "no",
    ...(first && { first_name: first }),
  } as const;
  const data: SupportReplyData =
    d.content === "full"
      ? {
          ...shared,
          content: "full",
          subject: t.subject,
          message: m.body,
          ...(author && { author_name: author }),
        }
      : { ...shared, content: "pointer" };
  await send(tx, d, to.email, locale, { template: h.template, data } satisfies EmailTemplate, {
    context: `support ${h.context} ${m.id}`,
    workflowId: `support.${h.workflow}:${m.id}`,
  });
}

/** A staff resolve without a message tells the requester, once per resolve; never internal tickets or their own. */
export async function queueResolvedNotices(
  tx: Conn,
  d: ReplyEmail,
  t: Ticket,
  by: string,
): Promise<void> {
  const recipient = raiserOf(t);
  if (!recipient || recipient === by || t.kind === "internal" || t.scope === "internal") return;
  await notice(tx, t, {
    to: recipient,
    by,
    code: "SUPPORT_TICKET_RESOLVED",
    title: HEARS.resolved.title(t.number),
    staff: false,
    ...(t.resolvedAt && { at: t.resolvedAt }),
  });
  const to = (await contacts(tx, [recipient])).get(recipient);
  if (!to?.email) return;
  const locale = resolveLocale(to.language);
  const first = to.firstName?.trim();
  const shared = {
    ticket_number: String(t.number),
    ticket_url: ticketUrl(d, locale, "support", t.id),
    ...(first && { first_name: first }),
  } as const;
  const data: SupportResolvedData =
    d.content === "full"
      ? { ...shared, content: "full", subject: t.subject }
      : { ...shared, content: "pointer" };
  await send(
    tx,
    d,
    to.email,
    locale,
    { template: "support_resolved", data },
    {
      context: `support resolved ${t.id}`,
      workflowId: `support.resolved:${t.id}:${t.version}`,
    },
  );
}

/** A new ticket went to the default assignee: a bell only, since every new ticket also reaches Slack. */
export async function queueDefaultAssignedBell(
  tx: Conn,
  t: Ticket,
  to: string,
  by: string | null,
  at: string,
): Promise<void> {
  await notice(tx, t, {
    to,
    by,
    code: "SUPPORT_TICKET_ASSIGNED",
    title: `New ticket #${t.number} is assigned to you`,
    staff: true,
    at,
  });
}

/** A colleague made `to` the assignee: their bell and an email; the caller skips self and default assignment. */
export async function queueAssignedNotices(
  tx: Conn,
  d: ReplyEmail,
  t: Ticket,
  to: string,
  by: string,
): Promise<void> {
  const people = await contacts(tx, [to, by]);
  await notice(tx, t, {
    to,
    by,
    code: "SUPPORT_TICKET_ASSIGNED",
    title: `${nameOf(people.get(by), "A colleague")} assigned ticket #${t.number} to you`,
    staff: true,
  });
  const c = people.get(to);
  if (!c?.email) return;
  const locale = resolveLocale(c.language);
  const first = c.firstName?.trim();
  const shared = {
    ticket_number: String(t.number),
    ticket_url: ticketUrl(d, locale, "admin/support", t.id),
    ...(first && { first_name: first }),
  } as const;
  const data: SupportResolvedData =
    d.content === "full"
      ? { ...shared, content: "full", subject: t.subject }
      : { ...shared, content: "pointer" };
  await send(
    tx,
    d,
    c.email,
    locale,
    { template: "support_assigned", data },
    {
      context: `support assigned ${t.id}`,
      workflowId: `support.assigned:${t.id}:${t.version}`,
    },
  );
}
