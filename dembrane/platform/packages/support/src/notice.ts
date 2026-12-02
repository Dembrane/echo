import type { TicketContent } from "./model";

type Ref = { id: string; number: number; subject: string };

export function ticketWebhookTicket(
  content: TicketContent,
  t: Ref,
  firstMessage: string,
  link: string,
): { id: string; number: number; subject: string; message: string; read_link?: string } {
  if (content === "full")
    return { id: t.id, number: t.number, subject: t.subject, message: firstMessage };
  return {
    id: t.id,
    number: t.number,
    subject: `Ticket #${t.number}`,
    message: `Ticket #${t.number}: read it here: ${link}`,
    read_link: link,
  };
}

export function ticketSlackLine(
  content: TicketContent,
  p: { orgName: string; number: number; subject: string; email: string | null; link: string },
): string {
  if (content === "full")
    return `:speech_balloon: New question from ${p.orgName} (${p.email ?? "a member"}): ${p.subject}`;
  return `:speech_balloon: New question from ${p.orgName}: ticket #${p.number} ${p.link}`;
}
