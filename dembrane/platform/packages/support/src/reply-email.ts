import {
  type EmailTemplate,
  type SupportEmail,
  type SupportReplyData,
  type SupportResolvedData,
  sendEmail,
  subjectOf,
} from "@dembrane/account";
import { withoutTrailingSlashes } from "@dembrane/core";
import { resolveLocale } from "@dembrane/i18n";
import type { Payload } from "@dembrane/queue";
import { raiserOf, type Ticket, type TicketContent, type TicketMessage } from "./model";
import { type Conn, contacts } from "./storage";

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
  /** Where a customer reply on an unassigned ticket goes (SUPPORT_TEAM_EMAIL); unset, nowhere. */
  readonly teamEmail?: string | null | undefined;
}

/** Said once at API start: on prod an unset SUPPORT_TEAM_EMAIL leaves replies on unassigned tickets unheard. */
export function warnUnsetTeamEmail(
  env: string,
  teamEmail: string | null | undefined,
  log: { warn(fields: object, message: string): void },
): void {
  if (env === "prod" && !teamEmail)
    log.warn(
      { signal: "support.team_email_unset" },
      "SUPPORT_TEAM_EMAIL is unset: customer replies on unassigned support tickets email nobody and show only in the staff inbox",
    );
}

/** What the message was: a staff reply, resolve or opening tells the requester; a customer reply tells the assignee, else the team. */
export type TicketEmailEvent = "replied" | "resolved" | "opened" | "requester_replied";

const REPLY = {
  staff: true,
  to: "requester",
  path: "support",
  workflow: "replied",
  context: "reply",
} as const;
const HEARS = {
  replied: { ...REPLY, template: "support_reply" },
  resolved: { ...REPLY, template: "support_reply" },
  opened: { ...REPLY, template: "support_opened", workflow: "opened", context: "opened" },
  requester_replied: {
    staff: false,
    to: "assignee",
    template: "support_requester_replied",
    path: "admin/support",
    workflow: "requester_replied",
    context: "requester replied",
  },
} as const;

// A customer reply nobody is assigned to goes to the team address in these words.
const TEAM = { ...HEARS.requester_replied, template: "support_unassigned_reply" } as const;

type Addressee = { email: string | null; firstName: string | null; language: string | null };

const ticketUrl = (d: ReplyEmail, locale: string, path: string, id: string) =>
  `${withoutTrailingSlashes(d.dashboardUrl)}/${locale}/${path}/${id}`;

async function send(
  tx: Conn,
  d: ReplyEmail,
  to: string,
  locale: string,
  email: Extract<EmailTemplate, { template: SupportEmail | "support_resolved" }>,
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

/** One email per public message to the other side; none for notes, internal tickets or the recipient's own. */
export async function queueTicketEmail(
  tx: Conn,
  d: ReplyEmail,
  t: Ticket,
  m: TicketMessage,
  event: TicketEmailEvent,
): Promise<void> {
  const recipient = HEARS[event].to === "requester" ? raiserOf(t) : t.assigneeUserId;
  const toTeam = !recipient && event === "requester_replied" && Boolean(d.teamEmail);
  const h = toTeam ? TEAM : HEARS[event];
  if (m.fromStaff !== h.staff || m.visibility !== "public" || !(recipient || toTeam)) return;
  if (t.kind === "internal" || t.scope === "internal" || m.authorUserId === recipient) return;
  const people = await contacts(tx, [recipient, m.authorUserId]);
  const to: Addressee | undefined = toTeam
    ? { email: d.teamEmail ?? null, firstName: null, language: null }
    : people.get(recipient ?? "");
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
export async function queueResolvedEmail(
  tx: Conn,
  d: ReplyEmail,
  t: Ticket,
  by: string,
): Promise<void> {
  const recipient = raiserOf(t);
  if (!recipient || recipient === by || t.kind === "internal" || t.scope === "internal") return;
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
