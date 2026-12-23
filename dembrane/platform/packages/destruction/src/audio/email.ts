import { localesOfAppUsers } from "@dembrane/i18n";
import { emailFrame, emailText, escapeHtml, type Mailer, email as parts } from "@dembrane/mail";
import { clientOf, inTransaction, type Sql } from "../sql";
import { addDays, amsterdamDay, IDLE_DAYS, NOTICE_DAYS } from "./days";
import { cancel, type Notice, noticeColumns, voided } from "./notices";
import { running } from "./state";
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
  readonly first: boolean;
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
  sorry:
    "We promise to delete audio within 30 days after a project ends, but we never defined when a project ends. Sorry about that. From now on, a project counts as ended after 30 days without activity.",
  past: "These projects of yours are past that:",
  intro: "These projects of yours have had no activity for 30 days:",
  lastActive: (day: string) => `last active on ${day}`,
  what: (day: string) =>
    `We will delete the audio of these projects on ${day}. After that you can't listen back to the recordings. Your transcripts, summaries and reports stay.`,
  keep: (day: string) =>
    `Do you still need the audio? Before ${day}, open a project from the list above and choose Keep audio, or reply to this email and tell us which projects, and we will keep it. If not, you don't have to do anything.`,
  again:
    "From now on you will get an email like this when a project has been inactive for 30 days.",
};

const NL: typeof EN = {
  locale: "nl-NL",
  subject: (day) => `We verwijderen de audio van je inactieve dembrane-projecten op ${day}`,
  heading: "Audio van inactieve projecten",
  hello: (name) => (name ? `Hoi ${name},` : "Hoi,"),
  sorry:
    "We beloven dat we audio binnen 30 dagen na het einde van een project verwijderen, maar we hebben nooit vastgelegd wanneer een project eindigt. Sorry daarvoor. Vanaf nu telt een project als afgerond na 30 dagen zonder activiteit.",
  past: "Deze projecten van jullie zijn al langer dan 30 dagen inactief:",
  intro: "Deze projecten van jullie zijn al 30 dagen niet actief geweest:",
  lastActive: (day) => `laatst actief op ${day}`,
  what: (day) =>
    `We verwijderen de audio van deze projecten op ${day}. Daarna kun je de opnames niet meer terugluisteren. Je transcripten, samenvattingen en rapporten blijven staan.`,
  keep: (day) =>
    `Heb je de audio nog nodig? Open dan vóór ${day} een project uit de lijst hierboven en kies Audio bewaren, of reageer op deze mail en laat weten om welke projecten het gaat, dan bewaren we die. Zo niet, dan hoef je niets te doen.`,
  again: "Vanaf nu krijg je zo'n mail wanneer een project 30 dagen inactief is.",
};

/**
 * Dutch for Dutch readers, else English. `first` is for projects already idle when this was
 * switched on: it says sorry for never having defined when a project ends.
 */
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
  const before = m.first ? [t.sorry, t.past] : [t.intro];
  const after = [t.what(day), t.keep(short), ...(m.first ? [t.again] : [])];
  const p = (text: string) => parts.p(escapeHtml(text));
  const html = emailFrame({
    lang: t.locale.slice(0, 2),
    title: subject,
    preview: t.what(day),
    heading: t.heading,
    body: [
      p(hello),
      ...before.map(p),
      ...rows.map((x) => parts.p(`${parts.link(x.url, x.name)}, ${escapeHtml(x.active)}`)),
      ...after.map(p),
    ].join("\n"),
    signoff: { name: "dembrane" },
  });
  const text = emailText([
    hello,
    ...before,
    rows.map((x) => `- ${x.name}, ${x.active}\n  ${x.url}`).join("\n"),
    ...after,
    "dembrane",
  ]);
  return { subject, html, text };
}

export interface NoticeSender {
  readonly mailer: Mailer;
  readonly dashboardUrl: string;
}

/** A copy claimed longer ago than this belongs to a worker that stopped. */
const CLAIM_MINUTES = 10;

interface Claim {
  readonly email: string;
  readonly name: string;
  readonly ids: string[];
  readonly deleteOn: string;
  readonly first: boolean;
  readonly projects: NoticeProject[];
}

/** Takes this person's unsent copies for one email, leaving out whatever changed since. */
async function claim(
  d: AudioInactivityDeps,
  send: NoticeSender,
  p: { orgId: string; userId: string },
): Promise<Claim | null> {
  const since = d.since as string;
  return inTransaction(clientOf(d.db), async (tx: Sql) => {
    if (!(await running(tx, d))) return null;
    const stale = new Date(d.now().getTime() - CLAIM_MINUTES * 60_000).toISOString();
    const open = await tx<Notice[]>`
      select ${noticeColumns(tx)} from audio_inactivity_notice n
      join audio_inactivity_copy c on c.notice_id = n.id and c.user_id = ${p.userId}
      where n.org_id = ${p.orgId} and n.status = 'noticed' and c.sent_at is null
        and c.bounced_at is null and (c.claimed_at is null or c.claimed_at < ${stale})
      order by n.id for update of c`;
    if (!open.length) return null;
    const gone = await voided(tx, open, since);
    for (const [id, reason] of gone) await cancel(tx, id, reason, d.now());
    const live = open.filter((n) => !gone.has(n.id));
    if (!live.length) return null;
    const [person] = await tx<{ email: string; display_name: string | null }[]>`
      select u.email, u.display_name from org_membership m
      join app_user u on u.id = m.user_id
      where m.org_id = ${p.orgId} and m.user_id = ${p.userId} and m.deleted_at is null
        and m.role in ('owner', 'admin') and coalesce(u.email, '') <> ''`;
    if (!person) return null;
    const ids = live.map((n) => n.id);
    const projects = await tx<{ id: string; name: string | null }[]>`
      select id, name from project where id = any(${live.map((n) => n.project_id)}::uuid[])`;
    const names = new Map(projects.map((x) => [x.id, x.name]));
    await tx`update audio_inactivity_copy set claimed_at = ${d.now().toISOString()}
      where user_id = ${p.userId} and notice_id = any(${ids}::uuid[])`;
    // One date for the whole email, and never fewer than 30 full days from today.
    const earliest = addDays(amsterdamDay(d.now()), NOTICE_DAYS + 1);
    return {
      email: person.email,
      name: (person.display_name ?? "").trim().split(/\s+/)[0] ?? "",
      ids,
      deleteOn: live.map((n) => n.delete_on).reduce((a, b) => (a > b ? a : b), earliest),
      first: live.some(
        (n) => addDays(amsterdamDay(new Date(n.last_activity_at)), IDLE_DAYS) < since,
      ),
      projects: live
        .map((n) => ({
          name: names.get(n.project_id)?.trim() || "Project",
          url: `${send.dashboardUrl}/audio/${n.project_id}`,
          lastActive: new Date(n.last_activity_at),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
}

/**
 * Sends one person the notice for their organisation's projects, once. The 30 days start
 * here: a send that fails leaves the copy unsent, and the date moves to 30 full days after
 * the last copy. No row is locked while the mail provider is being asked.
 */
export async function sendNotice(
  d: AudioInactivityDeps,
  send: NoticeSender,
  p: { orgId: string; userId: string },
): Promise<void> {
  const since = d.since;
  if (d.mode !== "execute" || !since || amsterdamDay(d.now()) < since) return;
  const locales = await localesOfAppUsers(d.db, [p.userId]);
  const c = await claim(d, send, p);
  if (!c) return;
  const sql = clientOf(d.db);
  let receipt: Awaited<ReturnType<Mailer["send"]>>;
  try {
    receipt = await send.mailer.send({
      to: c.email,
      replyTo: REPLY_TO,
      tags: ["audio-inactivity"],
      ...renderNotice({
        locale: locales.get(p.userId) ?? "en-US",
        firstName: c.name,
        deleteOn: c.deleteOn,
        first: c.first,
        projects: c.projects,
      }),
    });
    if (receipt && !receipt.sent) throw new Error("the mailer did not send the notice");
  } catch (err) {
    await sql`update audio_inactivity_copy set claimed_at = null
      where user_id = ${p.userId} and notice_id = any(${c.ids}::uuid[])`;
    throw err;
  }
  const now = d.now().toISOString();
  await inTransaction(sql, async (tx: Sql) => {
    await tx`update audio_inactivity_copy
      set sent_at = ${now}, message_id = ${receipt?.id ?? null}, claimed_at = null
      where user_id = ${p.userId} and notice_id = any(${c.ids}::uuid[])`;
    await tx`update audio_inactivity_notice
      set delete_on = greatest(delete_on, ${c.deleteOn}::date),
        emailed_at = coalesce(emailed_at, ${now})
      where id = any(${c.ids}::uuid[])`;
  });
}
