import { type EmailTemplate, type SupportReplyData, sendEmail, subjectOf } from "@dembrane/account";
import { withoutTrailingSlashes } from "@dembrane/core";
import { resolveLocale } from "@dembrane/i18n";
import type { Payload } from "@dembrane/queue";
import type { Ticket, TicketContent, TicketMessage } from "./model";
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
}

/** Which staff message the requester hears about. */
export type StaffMessageEvent = "replied" | "resolved" | "opened";

/** One email per staff message to the requester; none for notes, internal tickets or their own. */
export async function queueReplyEmail(
  tx: Conn,
  d: ReplyEmail,
  t: Ticket,
  m: TicketMessage,
  event: StaffMessageEvent,
): Promise<void> {
  const requester = t.requesterUserId;
  if (!m.fromStaff || m.visibility !== "public" || !requester) return;
  if (t.kind === "internal" || t.scope === "internal" || m.authorUserId === requester) return;
  const people = await contacts(tx, [requester, m.authorUserId]);
  const to = people.get(requester);
  if (!to?.email) return;
  const locale = resolveLocale(to.language);
  const first = to.firstName?.trim();
  const author = people.get(m.authorUserId ?? "")?.firstName?.trim();
  const shared = {
    ticket_number: String(t.number),
    ticket_url: `${withoutTrailingSlashes(d.dashboardUrl)}/${locale}/support/${t.id}`,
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
  const opened = event === "opened";
  const email = {
    template: opened ? "support_opened" : "support_reply",
    data,
  } satisfies EmailTemplate;
  await d.jobs.enqueue(
    sendEmail,
    {
      ...email,
      to: to.email,
      subject: subjectOf(email, locale) ?? "",
      language: locale,
      context: `support ${opened ? "opened" : "reply"} ${m.id}`,
    },
    { tx, workflowId: `support.${opened ? "opened" : "replied"}:${m.id}` },
  );
}
