import { localesOfAppUsers } from "@dembrane/i18n";
import { emailFrame, emailText, escapeHtml, type Mailer, email as parts } from "@dembrane/mail";
import { clientOf, inTransaction, type Sql } from "../sql";
import { addDays, amsterdamDay, NOTICE_DAYS } from "./days";
import { cancel, type Notice, noticeColumns, voided } from "./notices";
import type { AudioInactivityDeps } from "./types";

/** Replies are how people ask to keep their audio, so they have to reach someone. */
export const REPLY_TO = { email: "support@dembrane.com", name: "dembrane" };

export interface NoticeProject {
  readonly name: string;
  readonly url: string;
  readonly lastActive: Date;
}

export interface NoticeEmail {
  readonly locale: string;
  readonly firstName: string;
  /** The Amsterdam day the audio is deleted, "YYYY-MM-DD". */
  readonly deleteOn: string;
  readonly projects: readonly NoticeProject[];
}

const written = (day: string, locale: string, year: boolean) =>
  new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    ...(year && { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`));

const EN = {
  locale: "en-GB",
  subject: (day: string) => `We will delete the audio of your inactive dembrane projects on ${day}`,
  heading: "Audio of inactive projects",
  hello: (name: string) => (name ? `Hi ${name},` : "Hi,"),
  intro: "These projects of yours have had no activity for 30 days:",
  lastActive: (day: string) => `last active on ${day}`,
  what: (day: string) =>
    `We will delete the audio of these projects on ${day}. After that you can't listen back to the recordings. Your transcripts, summaries and reports stay.`,
  keep: (day: string) =>
    `Do you still need the audio? Before ${day}, choose Keep audio in the project's settings, or reply to this email and tell us which projects. If not, you don't have to do anything.`,
};

const NL: typeof EN = {
  locale: "nl-NL",
  subject: (day) => `We verwijderen de audio van je inactieve dembrane-projecten op ${day}`,
  heading: "Audio van inactieve projecten",
  hello: (name) => (name ? `Hoi ${name},` : "Hoi,"),
  intro: "Deze projecten van jullie zijn al 30 dagen niet actief geweest:",
  lastActive: (day) => `laatst actief op ${day}`,
  what: (day) =>
    `We verwijderen de audio van deze projecten op ${day}. Daarna kun je de opnames niet meer terugluisteren. Je transcripten, samenvattingen en rapporten blijven staan.`,
  keep: (day) =>
    `Heb je de audio nog nodig? Kies dan vóór ${day} in de instellingen van het project voor Audio bewaren, of reageer op deze mail en laat weten om welke projecten het gaat. Zo niet, dan hoef je niets te doen.`,
};

/** Dutch for Dutch readers, else English. */
export function renderNotice(m: NoticeEmail) {
  const t = m.locale.startsWith("nl") ? NL : EN;
  const day = written(m.deleteOn, t.locale, true);
  const short = written(m.deleteOn, t.locale, false);
  const subject = t.subject(short);
  const rows = m.projects.map((x) => ({
    ...x,
    active: t.lastActive(written(amsterdamDay(x.lastActive), t.locale, true)),
  }));
  const hello = t.hello(m.firstName);
  const html = emailFrame({
    lang: t.locale.slice(0, 2),
    title: subject,
    preview: t.what(day),
    heading: t.heading,
    body: [
      parts.p(escapeHtml(hello)),
      parts.p(escapeHtml(t.intro)),
      ...rows.map((x) => parts.p(`${parts.link(x.url, x.name)}, ${escapeHtml(x.active)}`)),
      parts.p(escapeHtml(t.what(day))),
      parts.p(escapeHtml(t.keep(short))),
    ].join("\n"),
    signoff: { name: "dembrane" },
  });
  const text = emailText([
    hello,
    t.intro,
    rows.map((x) => `- ${x.name}, ${x.active}\n  ${x.url}`).join("\n"),
    t.what(day),
    t.keep(short),
    "dembrane",
  ]);
  return { subject, html, text };
}

export interface NoticeSender {
  readonly mailer: Mailer;
  readonly dashboardUrl: string;
}

/**
 * Sends one person the notice for their organisation's projects, once. Whatever changed
 * since the notice is left out. The 30 days start here: the date is fixed by the first copy
 * that goes out, and a send that fails leaves no trace.
 */
export async function sendNotice(
  d: AudioInactivityDeps,
  send: NoticeSender,
  p: { batchId: string; userId: string },
): Promise<void> {
  const since = d.since;
  if (d.mode !== "execute" || !since || amsterdamDay(d.now()) < since) return;
  // Read before the transaction: a second connection taken while this one holds row locks
  // can stall the pool.
  const locales = await localesOfAppUsers(d.db, [p.userId]);
  await inTransaction(clientOf(d.db), async (tx: Sql) => {
    const [claim] = await tx<{ sent_at: string | null }[]>`
      select sent_at from audio_inactivity_email
      where batch_id = ${p.batchId} and user_id = ${p.userId} for update`;
    if (!claim || claim.sent_at) return;
    const open = await tx<Notice[]>`
      select ${noticeColumns(tx)} from audio_inactivity_notice n
      where n.batch_id = ${p.batchId} and n.status = 'noticed' order by n.id for update`;
    const gone = await voided(tx, open, since);
    for (const [id, reason] of gone) await cancel(tx, id, reason, d.now());
    const live = open.filter((n) => !gone.has(n.id));
    const first = live[0];
    if (!first) return;
    const [person] = await tx<{ email: string; display_name: string | null }[]>`
      select u.email, u.display_name from org_membership m
      join app_user u on u.id = m.user_id
      where m.org_id = ${first.org_id} and m.user_id = ${p.userId} and m.deleted_at is null
        and m.role in ('owner', 'admin') and coalesce(u.email, '') <> ''`;
    if (!person) return;
    const projects = await tx<{ id: string; name: string | null }[]>`
      select id, name from project where id = any(${live.map((n) => n.project_id)}::uuid[])`;
    const names = new Map(projects.map((x) => [x.id, x.name]));
    const now = d.now();
    const started = live.some((n) => n.emailed_at);
    const earliest = addDays(amsterdamDay(now), NOTICE_DAYS);
    const deleteOn = live.map((n) => n.delete_on).reduce((a, b) => (a > b ? a : b));
    const announced = started || deleteOn > earliest ? deleteOn : earliest;
    await tx`update audio_inactivity_notice
      set delete_on = ${announced}::date, emailed_at = coalesce(emailed_at, ${now.toISOString()})
      where id = any(${live.map((n) => n.id)}::uuid[])`;
    await send.mailer.send({
      to: person.email,
      replyTo: REPLY_TO,
      tags: ["audio-inactivity"],
      ...renderNotice({
        locale: locales.get(p.userId) ?? "en-US",
        firstName: (person.display_name ?? "").trim().split(/\s+/)[0] ?? "",
        deleteOn: announced,
        projects: live
          .map((n) => ({
            name: names.get(n.project_id)?.trim() || "Project",
            url: `${send.dashboardUrl}/w/${n.workspace_id}/projects/${n.project_id}/advanced`,
            lastActive: new Date(n.last_activity_at),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }),
    });
    await tx`update audio_inactivity_email set sent_at = ${now.toISOString()}
      where batch_id = ${p.batchId} and user_id = ${p.userId}`;
  });
}
