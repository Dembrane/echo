/**
 * Transactional emails of the account area, in the shared frame of @dembrane/mail
 * (brand/CALL_TO_CASH.md). Every sentence comes from the server catalog (@dembrane/i18n,
 * packages/i18n/locales) in the recipient's language. Values shown inside sentences are
 * escaped here; the text part is sent alongside every HTML part.
 */
import { resolveLocale, type Translate, translator } from "@dembrane/i18n";
import { email as e, emailFrame, emailText, escapeHtml as esc } from "@dembrane/mail";

import { invitationTime } from "@dembrane/tenancy";

export type { RenderedEmail } from "@dembrane/mail";

export type EmailTemplate =
  | {
      readonly template: "workspace_invite";
      readonly data: { inviter_name: string; workspace_name: string; invite_url: string };
    }
  | {
      readonly template: "workspace_added";
      readonly data: { inviter_name: string; workspace_name: string; invite_url: string };
    }
  | {
      readonly template: "org_invite";
      readonly data: { inviter_name: string; org_name: string; role: string; invite_url: string };
    }
  | {
      readonly template: "registration_existing_account";
      readonly data: { login_url: string; reset_url: string };
    }
  | { readonly template: "verify_email"; readonly data: { verify_url: string } }
  | { readonly template: "reset_password"; readonly data: { reset_url: string } }
  | { readonly template: "account_confirmation_code"; readonly data: { code: string } }
  | { readonly template: "sign_in_code"; readonly data: { code: string } }
  | {
      readonly template: "account_signer_invite";
      readonly data: {
        inviter_name: string;
        org_name: string;
        document_title: string;
        sign_url: string;
        reminder?: string;
        billing_until?: string;
        valid_until?: string;
      };
    }
  | {
      readonly template: "account_room_invite";
      readonly data: {
        inviter_name: string;
        org_name: string;
        room_url: string;
        added?: string;
        expires_at?: string;
      };
    }
  | {
      readonly template: "account_invite";
      readonly data: { org_name: string; sign_in_url: string };
    }
  | {
      readonly template: "account_demo_ready";
      readonly data: { demo_name: string; org_name: string; demo_url: string };
    }
  | {
      readonly template: "account_offer_sent";
      readonly data: OfferSentData;
    }
  | { readonly template: "account_signed_copy"; readonly data: SignedCopyData }
  | { readonly template: "account_document_withdrawn"; readonly data: DocumentWithdrawnData }
  | { readonly template: "account_task_reminder"; readonly data: TaskReminderData }
  | {
      readonly template: "report_published";
      readonly data: {
        portal_url: string;
        project_id: string;
        token: string;
        conversation_name: string;
      };
    }
  | { readonly template: SupportEmail; readonly data: SupportReplyData }
  | { readonly template: "support_resolved"; readonly data: SupportResolvedData }
  | { readonly template: "support_assigned"; readonly data: SupportResolvedData }
  | { readonly template: "plain"; readonly data: { text: string } };

/** A staff message to the ticket's requester, or a customer's to its assignee; "pointer" (EU) carries no ticket text. */
export type SupportReplyData = {
  ticket_number: string;
  ticket_url: string;
  /** "yes" when the reply also marked the ticket solved. */
  resolved: "yes" | "no";
  /** The requester's first name; the greeting goes without it when absent. */
  first_name?: string;
} & (
  | { content: "full"; subject: string; message: string; author_name?: string }
  | { content: "pointer" }
);

/** Staff marked the requester's ticket solved without writing; "pointer" (EU) carries no ticket text. */
export type SupportResolvedData = {
  ticket_number: string;
  ticket_url: string;
  first_name?: string;
} & ({ content: "full"; subject: string } | { content: "pointer" });

/** The words that differ between the support emails that carry a message. */
const SUPPORT_WORDS = {
  support_received: {
    subject: "email.support_received.subject",
    subjectPointer: "email.support_received.subject_pointer",
    heading: "email.support_received.subject_pointer",
    headingPointer: "email.support_received.subject_pointer",
    sender: "email.support_received.you_wrote",
    team: "email.support_received.you_wrote",
    pointer: "email.support_received.pointer",
  },
  support_reply: {
    subject: "email.support_reply.subject",
    subjectPointer: "email.support_reply.subject_pointer",
    heading: "email.support_reply.heading",
    headingPointer: "email.support_reply.heading",
    sender: "email.support_reply.replied",
    team: "email.support_reply.team_replied",
    pointer: "email.support_reply.pointer",
  },
  support_opened: {
    subject: "email.support_opened.subject",
    subjectPointer: "email.support_opened.subject_pointer",
    heading: "email.support_opened.heading",
    headingPointer: "email.support_opened.subject_pointer",
    sender: "email.support_opened.wrote",
    team: "email.support_opened.team_wrote",
    pointer: "email.support_opened.pointer",
  },
  support_requester_replied: {
    subject: "email.support_requester_replied.subject",
    subjectPointer: "email.support_requester_replied.subject_pointer",
    heading: "email.support_requester_replied.heading",
    headingPointer: "email.support_requester_replied.heading",
    sender: "email.support_requester_replied.wrote",
    team: "email.support_requester_replied.someone_wrote",
    pointer: "email.support_requester_replied.pointer",
  },
  support_reopened: {
    subject: "email.support_reopened.subject",
    subjectPointer: "email.support_reopened.subject_pointer",
    heading: "email.support_reopened.heading",
    headingPointer: "email.support_reopened.heading",
    sender: "email.support_requester_replied.wrote",
    team: "email.support_requester_replied.someone_wrote",
    pointer: "email.support_reopened.pointer",
  },
} as const;
export type SupportEmail = keyof typeof SUPPORT_WORDS;

const REPLY_CHARS = 1500;
const SUBJECT_CHARS = 80;

/** Line breaks, tabs and control characters as single spaces. */
const oneLine = (s: string) => s.replace(/[\s\p{Cc}]+/gu, " ").trim();

/** `s` cut to about `max` characters at a word, ending in "...", and whether it was cut. */
function clip(s: string, max: number): { text: string; cut: boolean } {
  const chars = Array.from(s);
  if (chars.length <= max) return { text: s, cut: false };
  const head = chars.slice(0, max).join("");
  const space = head.search(/\s\S*$/);
  const text = (space > max * 0.8 ? head.slice(0, space) : head).trimEnd();
  return { text: `${text}...`, cut: true };
}

/**
 * The offer email's data. Everything past sign_url is optional: jobs queued before those
 * fields existed render without the facts and signed by the team.
 */
export interface OfferSentData {
  org_name: string;
  document_title?: string;
  sign_url: string;
  /** The offer's reference, e.g. "OFF-2026-014". */
  reference?: string;
  /** The total including VAT, in cents, with its currency code. Omitted from a first sign-in notice. */
  total_cents?: string;
  currency?: string;
  /** ISO date the offer is valid until. */
  valid_until?: string;
  /** Who at dembrane owns the account: signs the email and gets the replies. */
  manager_name?: string;
}

/**
 * The email after a signature: the signing details, and the signed PDF either attached or
 * (when it is too large to send) one click away in the account. Values are plain strings
 * because the job carries them as such.
 */
export interface SignedCopyData {
  org_name: string;
  document_title: string;
  reference?: string;
  signer_name: string;
  signer_email: string;
  /** ISO 8601 time of the signature, UTC. */
  signed_at: string;
  document_id: string;
  /** SHA-256 of the signed PDF. */
  sha256: string;
  /** "yes" when the PDF travels with the email, "no" when it is only linked. */
  attached: string;
  /** The signed document in the account (the person signs in to open it). */
  document_url: string;
}

/**
 * What every message an account manager sends from the staff card carries (POST
 * .../messages): the account, where its page is, who at dembrane signs, and an optional
 * line of their own. The manager decides when to write; echo decides how it looks and
 * words everything but `note`, which the manager writes in the recipient's language.
 */
interface ManagerMessageData {
  org_name: string;
  account_url: string;
  manager_name?: string;
  note?: string;
}

export interface DocumentWithdrawnData extends ManagerMessageData {
  document_title: string;
}

export interface TaskReminderData extends ManagerMessageData {
  /** The task's title and explanation, already worded in the recipient's language. */
  task_title: string;
  task_body?: string;
}

/** The subject line of a catalog email in `locale`; null for "plain", whose caller writes it. */
export function subjectOf(t: EmailTemplate, locale?: string | null): string | null {
  const tr = translator(locale);
  switch (t.template) {
    case "workspace_invite":
      return tr("email.workspace_invite.subject", t.data);
    case "workspace_added":
      return tr("email.workspace_added.subject", t.data);
    case "org_invite":
      return tr("email.org_invite.subject");
    case "registration_existing_account":
      return tr("email.registration_existing_account.subject");
    case "verify_email":
      return tr("email.verify_email.subject");
    case "reset_password":
      return tr("email.reset_password.subject");
    case "account_confirmation_code":
      return tr("email.account_confirmation.subject");
    case "sign_in_code":
      return tr("email.sign_in_code.subject");
    case "account_signer_invite":
      return tr(
        t.data.reminder === "yes"
          ? "email.account_signer_invite.reminder_subject"
          : "email.account_signer_invite.subject",
      );
    case "account_room_invite":
      return tr(
        t.data.added === "yes"
          ? "email.account_room_invite.added_subject"
          : "email.account_room_invite.subject",
      );
    case "account_invite":
      return tr("email.account_invite.subject", t.data);
    case "account_demo_ready":
      return tr("email.account_demo_ready.subject", { demo_name: t.data.demo_name });
    case "account_offer_sent":
      return tr("email.account_offer_sent.subject");
    case "account_signed_copy":
      return tr("email.account_signed_copy.subject");
    case "account_document_withdrawn":
      return tr("email.account_document_withdrawn.subject");
    case "account_task_reminder":
      return tr("email.account_task_reminder.subject");
    case "report_published":
      return tr("email.report_published.subject");
    case "support_resolved":
      return t.data.content === "full"
        ? tr("email.support_resolved.subject", {
            number: t.data.ticket_number,
            subject: clip(oneLine(t.data.subject), SUBJECT_CHARS).text,
          })
        : tr("email.support_resolved.subject_pointer", { number: t.data.ticket_number });
    case "support_assigned":
      return t.data.content === "full"
        ? tr("email.support_assigned.subject", {
            number: t.data.ticket_number,
            subject: clip(oneLine(t.data.subject), SUBJECT_CHARS).text,
          })
        : tr("email.support_assigned.subject_pointer", { number: t.data.ticket_number });
    case "support_received":
    case "support_reply":
    case "support_opened":
    case "support_requester_replied":
    case "support_reopened": {
      const [d, w] = [t.data, SUPPORT_WORDS[t.template]];
      return d.content === "full"
        ? tr(w.subject, {
            number: d.ticket_number,
            subject: clip(oneLine(d.subject), SUBJECT_CHARS).text,
          })
        : tr(w.subjectPointer, { number: d.ticket_number });
    }
    case "plain":
      return null;
  }
}

/** "2026-09-28T09:00:12.000Z" as "2026-09-28 09:00 UTC", the same for every reader. */
const utcTime = (iso: string) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? iso
    : `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
};

/** Escapes every value, for the parts of the HTML that show values as plain text. */
const escAll = (d: Readonly<Record<string, string | undefined>>) =>
  Object.fromEntries(Object.entries(d).map(([k, v]) => [k, esc(v ?? "")]));

/** What every frame in one language shares: the team signs, the link is written out. */
const common = (tr: Translate, locale: string) => ({
  lang: resolveLocale(locale),
  signoff: { name: tr("email.common.signoff") },
  fallback: tr("email.common.fallback"),
});

/**
 * Renders the body of an email in `locale` (any stored language value; English when
 * absent). The subject comes from subjectOf.
 */
export function render(t: EmailTemplate, locale?: string | null): { html: string; text: string } {
  const tr = translator(locale);
  const lang = resolveLocale(locale);
  const c = common(tr, lang);
  const signoff = c.signoff.name;
  const ignore = e.note(tr("email.common.ignore"));
  const ignoreText = tr("email.common.ignore_text");
  const act = (label: string, url: string) => ({ label, url, fallback: c.fallback });
  switch (t.template) {
    case "workspace_invite": {
      const d = t.data;
      const k = "email.workspace_invite";
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.title`),
          preview: tr(`${k}.preview`, d),
          heading: tr(`${k}.heading`),
          body: e.lead(tr(`${k}.body`, { ...escAll(d), workspace_name: e.em(d.workspace_name) })),
          action: act(tr(`${k}.cta`), d.invite_url),
          after: ignore,
        }),
        text: emailText([
          tr(`${k}.body`, d),
          `${tr(`${k}.text_cta`)}\n${d.invite_url}`,
          ignoreText,
          signoff,
        ]),
      };
    }
    case "workspace_added": {
      const d = t.data;
      const k = "email.workspace_added";
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.subject`, d),
          preview: tr(`${k}.preview`, d),
          heading: tr(`${k}.heading`),
          body: e.lead(tr(`${k}.body`, { ...escAll(d), workspace_name: e.em(d.workspace_name) })),
          action: act(tr(`${k}.cta`), d.invite_url),
        }),
        text: emailText([tr(`${k}.body`, d), `${tr(`${k}.text_cta`)}\n${d.invite_url}`, signoff]),
      };
    }
    case "org_invite": {
      const d = t.data;
      const k = "email.org_invite";
      const asRole = d.role && d.role !== "member";
      const bodyKey = asRole ? `${k}.body_role` : `${k}.body`;
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.subject`, d),
          preview: tr(`${k}.preview`, d),
          heading: tr(`${k}.heading`, d),
          body: `${e.lead(tr(bodyKey, { ...escAll(d), org_name: e.em(d.org_name), role: e.em(d.role) }))}${e.p(tr(`${k}.next`))}`,
          action: act(tr(`${k}.cta`), d.invite_url),
          after: ignore,
        }),
        text: emailText([
          tr(bodyKey, d),
          `${tr(`${k}.text_cta`)}\n${d.invite_url}`,
          tr(`${k}.next`),
          ignoreText,
          signoff,
        ]),
      };
    }
    case "registration_existing_account": {
      const d = t.data;
      const k = "email.registration_existing_account";
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.subject`),
          preview: tr(`${k}.preview`),
          heading: tr(`${k}.heading`),
          body: e.lead(tr(`${k}.body`)),
          action: act(tr(`${k}.cta`), d.login_url),
          after: `${e.note(tr(`${k}.reset`, { reset_link: e.link(d.reset_url, tr(`${k}.reset_link`)) }))}${e.note(tr(`${k}.ignore`))}`,
        }),
        text: emailText([
          tr(`${k}.heading`),
          tr(`${k}.body`),
          `${tr(`${k}.text_cta`)}\n${d.login_url}`,
          `${tr(`${k}.reset_text`)}\n${d.reset_url}`,
          tr(`${k}.ignore`),
          signoff,
        ]),
      };
    }
    case "verify_email":
    case "reset_password": {
      const d = t.data;
      const k = `email.${t.template}`;
      const url = "verify_url" in d ? d.verify_url : d.reset_url;
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.subject`),
          preview: tr(`${k}.preview`),
          heading: tr(`${k}.heading`),
          body: e.lead(tr(`${k}.body`)),
          action: act(tr(`${k}.cta`), url),
          after: e.note(tr(`${k}.ignore`)),
        }),
        text: emailText([
          tr(`${k}.heading`),
          `${tr(`${k}.text_cta`)}\n${url}`,
          tr(`${k}.ignore`),
          signoff,
        ]),
      };
    }
    case "account_confirmation_code": {
      const title = tr("email.account_confirmation.subject");
      const lead = tr("email.account_confirmation.lead");
      const expires = tr("email.sign_in_code.expires");
      return {
        html: emailFrame({
          ...c,
          title,
          preview: title,
          heading: title,
          body: `${e.p(lead)}${e.code(t.data.code)}${e.p(expires)}`,
          after: ignore,
        }),
        text: emailText([lead, t.data.code, expires, ignoreText, signoff]),
      };
    }
    case "sign_in_code": {
      // Part of the offer flow too: a signer who has no account signs in with this code.
      const d = t.data;
      const k = "email.sign_in_code";
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.subject`),
          preview: tr(`${k}.preview`, d),
          heading: tr(`${k}.heading`),
          body: `${e.p(tr(`${k}.lead`))}${e.code(d.code)}${e.p(tr(`${k}.expires`))}`,
          after: e.note(tr(`${k}.ignore`)),
        }),
        text: emailText([tr(`${k}.text_body`, d), tr(`${k}.ignore`), signoff]),
      };
    }
    case "account_signer_invite": {
      // Someone named as the signer of one document: the link signs them in with a
      // one-time code and opens only that document.
      const d = t.data;
      const k = "email.account_signer_invite";
      const bodyKey = d.reminder === "yes" ? `${k}.reminder` : `${k}.body`;
      const signing = d.valid_until && tr(`${k}.until`, { date: e.day(d.valid_until, lang) });
      const billing =
        d.billing_until && tr(`${k}.billing`, { deadline: invitationTime(d.billing_until, lang) });
      return {
        html: emailFrame({
          ...c,
          title: subjectOf(t, lang) ?? "",
          preview: tr(`${k}.preview`, d),
          heading: tr(`${k}.heading`, d),
          body: `${e.lead(tr(bodyKey, { ...escAll(d), document_title: e.em(d.document_title) }))}${e.p(tr(`${k}.how`))}${signing ? e.p(esc(signing)) : ""}${billing ? e.p(esc(billing)) : ""}`,
          action: act(tr(`${k}.cta`), d.sign_url),
          after: e.note(tr(`${k}.wrong_person`, escAll(d))),
          footer: tr(`${k}.footer`, escAll(d)),
        }),
        text: emailText([
          tr(`${k}.heading`, d),
          tr(bodyKey, d),
          tr(`${k}.how`),
          signing,
          billing,
          `${tr(`${k}.text_cta`)}\n${d.sign_url}`,
          tr(`${k}.wrong_person`, d),
          signoff,
        ]),
      };
    }
    case "account_room_invite": {
      // A colleague brought into the account's data room: the link opens their invitation
      // (someone new signs in with a code) or, for a member already, the account itself.
      const d = t.data;
      const k = "email.account_room_invite";
      const added = d.added === "yes";
      const bodyKey = added ? `${k}.added` : `${k}.body`;
      const after = added ? tr(`${k}.removal`) : null;
      const deadline =
        d.expires_at &&
        tr("email.invite.deadline", { deadline: invitationTime(d.expires_at, lang) });
      const how = tr(d.expires_at ? `${k}.join` : `${k}.how`);
      return {
        html: emailFrame({
          ...c,
          title: subjectOf(t, lang) ?? "",
          preview: tr(`${k}.preview`, d),
          heading: tr(`${k}.heading`, d),
          body: `${e.lead(tr(bodyKey, { ...escAll(d), org_name: e.em(d.org_name) }))}${e.p(how)}${deadline ? e.p(esc(deadline)) : ""}`,
          action: act(tr(`${k}.cta`), d.room_url),
          after: after ? e.note(esc(after)) : ignore,
          footer: tr(`${k}.footer`, escAll(d)),
        }),
        text: emailText([
          tr(`${k}.heading`, d),
          tr(bodyKey, d),
          how,
          deadline,
          `${tr(`${k}.text_cta`)}\n${d.room_url}`,
          after ?? ignoreText,
          signoff,
        ]),
      };
    }
    case "account_invite": {
      // The contact of a demo made in echo, invited when staff publish it.
      const d = t.data;
      const k = "email.account_invite";
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.subject`, d),
          preview: tr(`${k}.preview`, d),
          heading: tr(`${k}.heading`),
          body: `${e.lead(tr(`${k}.body`, { org_name: e.em(d.org_name) }))}${e.p(tr(`${k}.how`))}`,
          action: act(tr(`${k}.cta`), d.sign_in_url),
          after: ignore,
          footer: tr(`${k}.footer`, escAll(d)),
        }),
        text: emailText([
          tr(`${k}.heading`),
          tr(`${k}.body`, d),
          tr(`${k}.how`),
          `${tr(`${k}.text_cta`)}\n${d.sign_in_url}`,
          ignoreText,
          signoff,
        ]),
      };
    }
    case "account_demo_ready": {
      // The contact of a demo staff placed in an organisation they already work in, when
      // staff publish it: the button opens the demo project, through the sign-in.
      const d = t.data;
      const k = "email.account_demo_ready";
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.subject`, d),
          preview: tr(`${k}.preview`, d),
          heading: tr(`${k}.heading`),
          body: `${e.lead(tr(`${k}.body`, { demo_name: e.em(d.demo_name), org_name: e.em(d.org_name) }))}${e.p(tr(`${k}.invented`))}`,
          action: act(tr(`${k}.cta`), d.demo_url),
          footer: tr(`${k}.footer`, escAll(d)),
        }),
        text: emailText([
          tr(`${k}.heading`),
          tr(`${k}.body`, d),
          tr(`${k}.invented`),
          `${tr(`${k}.text_cta`)}\n${d.demo_url}`,
          signoff,
        ]),
      };
    }
    case "account_offer_sent": {
      // To the people who run the account, when staff send it an offer. The link opens the
      // offer where it is read and signed; someone signed out signs in first. Signed by the
      // account's manager when it has one, and replies reach them (see the job's replyTo).
      const d = t.data;
      const v = { org_name: d.org_name, document_title: d.document_title ?? "" };
      const k = "email.account_offer_sent";
      const total =
        d.total_cents && d.currency ? e.money(Number(d.total_cents), d.currency, lang) : "";
      const facts = [
        { label: tr("email.facts.offer"), value: d.document_title ?? "" },
        { label: tr("email.facts.reference"), value: d.reference ?? "" },
        {
          label: tr("email.facts.valid_until"),
          value: d.valid_until ? e.day(d.valid_until, lang) : "",
        },
        { label: tr("email.facts.total"), value: total, strong: true },
      ];
      const manager = d.manager_name?.trim();
      const questions = manager ? tr("email.common.reply_to", { name: manager }) : null;
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.subject`, v),
          preview: d.document_title ? tr(`${k}.preview`, v) : tr(`${k}.heading`),
          heading: tr(`${k}.heading`),
          body: `${e.lead(tr(`${k}.body`, { org_name: esc(d.org_name) }))}${d.document_title ? e.facts(facts) : ""}${e.p(tr(`${k}.signer`, { org_name: esc(d.org_name) }))}`,
          action: act(tr(`${k}.cta`), d.sign_url),
          ...(questions && { after: e.note(esc(questions)) }),
          signoff: manager ? { name: manager, role: "dembrane" } : c.signoff,
          footer: tr("email.common.footer_account", escAll(v)),
        }),
        text: emailText([
          tr(`${k}.heading`),
          tr(`${k}.body`, v),
          facts
            .filter((f) => f.value)
            .map((f) => `${f.label}: ${f.value}`)
            .join("\n"),
          tr(`${k}.signer`, v),
          `${tr(`${k}.text_cta`)}\n${d.sign_url}`,
          questions,
          manager ? `${manager}\ndembrane` : signoff,
        ]),
      };
    }
    case "account_signed_copy": {
      // To the signer and the people who run the account, right after a signature: what
      // they hold as evidence. The PDF is attached; the hash lets anyone check a copy.
      const d = t.data;
      const v = { org_name: d.org_name, document_title: d.document_title };
      const k = "email.account_signed_copy";
      const facts = [
        { label: tr("email.facts.document"), value: d.document_title },
        { label: tr("email.facts.reference"), value: d.reference ?? "" },
        { label: tr("email.facts.signed_by"), value: `${d.signer_name} (${d.signer_email})` },
        { label: tr("email.facts.signed_at"), value: utcTime(d.signed_at) },
        { label: tr("email.facts.document_id"), value: d.document_id },
        { label: tr("email.facts.sha256"), value: d.sha256 },
      ];
      const attached = d.attached === "yes" ? tr(`${k}.attached`) : tr(`${k}.not_attached`);
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.subject`, v),
          preview: tr(`${k}.preview`),
          heading: tr(`${k}.heading`, v),
          body: `${e.lead(tr(`${k}.body`, { ...escAll({ ...v, signer_name: d.signer_name }), document_title: e.em(d.document_title) }))}${e.facts(facts)}${e.p(esc(attached))}${e.note(esc(tr(`${k}.verify`)))}`,
          action: act(tr(`${k}.cta`), d.document_url),
          footer: tr(`${k}.footer`),
        }),
        text: emailText([
          tr(`${k}.heading`, v),
          tr(`${k}.body`, { ...v, signer_name: d.signer_name }),
          facts
            .filter((f) => f.value)
            .map((f) => `${f.label}: ${f.value}`)
            .join("\n"),
          attached,
          tr(`${k}.verify`),
          `${tr(`${k}.text_cta`)}\n${d.document_url}`,
          signoff,
        ]),
      };
    }
    case "account_document_withdrawn":
    case "account_task_reminder":
      return managerMessage(t, tr, lang, c);
    case "report_published": {
      // To participants who asked on the portal to hear when the report is published.
      const d = t.data;
      const k = "email.report_published";
      const base = `${d.portal_url}/${lang}/${encodeURIComponent(d.project_id)}`;
      const reportUrl = `${base}/report`;
      const unsubscribeUrl = `${base}/unsubscribe?${new URLSearchParams({ token: d.token, project_id: d.project_id })}`;
      const heading = d.conversation_name
        ? tr(`${k}.heading_named`, { conversation_name: d.conversation_name })
        : tr(`${k}.heading`);
      return {
        html: emailFrame({
          ...c,
          title: tr(`${k}.subject`),
          preview: tr(`${k}.preview`),
          heading,
          body: e.lead(tr(`${k}.body`)),
          action: act(tr(`${k}.cta`), reportUrl),
          footer: tr(`${k}.unsubscribe`, {
            unsubscribe_link: e.link(unsubscribeUrl, tr(`${k}.unsubscribe_link`)),
          }),
        }),
        text: emailText([
          heading,
          tr(`${k}.body`),
          `${tr(`${k}.text_cta`)}\n${reportUrl}`,
          `${tr(`${k}.unsubscribe_text`)}\n${unsubscribeUrl}`,
          signoff,
        ]),
      };
    }
    case "support_received":
    case "support_reply":
    case "support_opened":
    case "support_requester_replied":
    case "support_reopened":
      return supportEmail(t, tr, c);
    case "support_resolved":
      return supportResolvedEmail(t, tr, c);
    case "support_assigned":
      return supportAssignedEmail(t, tr, c);
    case "plain":
      return {
        html: `<pre style="font-family:inherit; white-space:pre-wrap;">${esc(t.data.text)}</pre>`,
        text: t.data.text,
      };
  }
}

type ManagerTemplate = Extract<
  EmailTemplate,
  {
    template: "account_document_withdrawn" | "account_task_reminder";
  }
>;

/**
 * The messages a manager sends (see ManagerMessageData): one shape for both. The manager
 * signs and gets the replies; their own line, when they wrote one, follows the opening.
 */
function managerMessage(
  t: ManagerTemplate,
  tr: Translate,
  lang: string,
  c: ReturnType<typeof common>,
): { html: string; text: string } {
  const d = t.data;
  const k = `email.${t.template}`;
  const manager = d.manager_name?.trim();
  const questions = manager ? tr("email.common.reply_to", { name: manager }) : null;
  const note = d.note?.trim();
  let lead = "";
  let leadText = "";
  let block = "";
  let blockText: string | null = null;
  const action = {
    label: tr("email.common.cta_account"),
    text: tr("email.common.text_cta_account"),
    url: d.account_url,
  };
  let heading = tr(`${k}.heading`);
  switch (t.template) {
    case "account_document_withdrawn": {
      const w = t.data;
      heading = tr(`${k}.heading`, { document_title: w.document_title });
      lead = tr(`${k}.body`, { org_name: esc(w.org_name), document_title: e.em(w.document_title) });
      leadText = tr(`${k}.body`, { org_name: w.org_name, document_title: w.document_title });
      break;
    }
    case "account_task_reminder": {
      const r = t.data;
      lead = tr(`${k}.body`, { org_name: esc(r.org_name) });
      leadText = tr(`${k}.body`, { org_name: r.org_name });
      block = `${e.lead(e.em(r.task_title))}${r.task_body ? e.p(esc(r.task_body)) : ""}`;
      blockText = [r.task_title, r.task_body].filter(Boolean).join("\n");
      break;
    }
  }
  return {
    html: emailFrame({
      ...c,
      title: subjectOf(t, lang) ?? heading,
      preview: tr(`${k}.preview`),
      heading,
      body: `${e.lead(lead)}${note ? e.p(esc(note)) : ""}${block}`,
      action: { label: action.label, url: action.url, fallback: c.fallback },
      ...(questions && { after: e.note(esc(questions)) }),
      signoff: manager ? { name: manager, role: "dembrane" } : c.signoff,
      footer: tr("email.common.footer_account", { org_name: esc(d.org_name) }),
    }),
    text: emailText([
      heading,
      leadText,
      note,
      blockText,
      `${action.text}\n${action.url}`,
      questions,
      manager ? `${manager}\ndembrane` : c.signoff.name,
    ]),
  };
}

/** A colleague made this staff member the ticket's assignee; "pointer" (EU) names only its number. */
function supportAssignedEmail(
  t: Extract<EmailTemplate, { template: "support_assigned" }>,
  tr: Translate,
  c: ReturnType<typeof common>,
): { html: string; text: string } {
  const [d, k] = [t.data, "email.support_reply"];
  const first = d.first_name?.trim();
  const greeting = (name: string | undefined) =>
    name ? tr(`${k}.greeting`, { first_name: name }) : tr(`${k}.greeting_anonymous`);
  const heading = tr("email.support_assigned.subject_pointer", { number: d.ticket_number });
  const said = tr("email.support_assigned.body", { number: d.ticket_number });
  const subject = d.content === "full" ? oneLine(d.subject) : null;
  return {
    html: emailFrame({
      ...c,
      title: subjectOf(t, c.lang) ?? "",
      preview: said,
      heading,
      body: `${e.p(greeting(first && esc(first)))}${e.p(said)}${subject ? e.quote(subject) : ""}`,
      action: { label: tr("email.support_assigned.cta"), url: d.ticket_url, fallback: c.fallback },
      after: e.note(tr(`${k}.no_reply`)),
    }),
    text: emailText([
      heading,
      greeting(first),
      said,
      subject,
      `${tr("email.support_assigned.text_cta")}\n${d.ticket_url}`,
      tr(`${k}.no_reply`),
      c.signoff.name,
    ]),
  };
}

/** The support reply email without a message: the ticket is solved, and replying reopens it. */
function supportResolvedEmail(
  t: Extract<EmailTemplate, { template: "support_resolved" }>,
  tr: Translate,
  c: ReturnType<typeof common>,
): { html: string; text: string } {
  const [d, k] = [t.data, "email.support_reply"];
  const first = d.first_name?.trim();
  const greeting = (name: string | undefined) =>
    name ? tr(`${k}.greeting`, { first_name: name }) : tr(`${k}.greeting_anonymous`);
  const heading = tr("email.support_resolved.subject_pointer", { number: d.ticket_number });
  const solved = tr(`${k}.resolved`);
  return {
    html: emailFrame({
      ...c,
      title: subjectOf(t, c.lang) ?? "",
      preview: solved,
      heading,
      body: `${e.p(greeting(first && esc(first)))}${e.p(solved)}`,
      action: { label: tr(`${k}.cta`), url: d.ticket_url, fallback: c.fallback },
      after: e.note(tr(`${k}.no_reply`)),
    }),
    text: emailText([
      heading,
      greeting(first),
      solved,
      `${tr(`${k}.text_cta`)}\n${d.ticket_url}`,
      tr(`${k}.no_reply`),
      c.signoff.name,
    ]),
  };
}

/** Replies to this email reach nobody, so it sends the requester to the thread. */
function supportEmail(
  t: Extract<EmailTemplate, { template: SupportEmail }>,
  tr: Translate,
  c: ReturnType<typeof common>,
): { html: string; text: string } {
  const [d, w] = [t.data, SUPPORT_WORDS[t.template]];
  const k = "email.support_reply";
  const number = { number: d.ticket_number };
  const first = d.first_name?.trim();
  const greeting = (name: string | undefined) =>
    name ? tr(`${k}.greeting`, { first_name: name }) : tr(`${k}.greeting_anonymous`);
  const solved = d.resolved === "yes" ? tr(`${k}.resolved`) : null;
  let heading: string;
  let body: string;
  let lines: (string | null)[];
  let preview: string;
  if (d.content === "full") {
    const author = d.author_name?.trim();
    const sender = (name: string | undefined) => (name ? tr(w.sender, { name }) : tr(w.team));
    const message = clip(d.message, REPLY_CHARS);
    const rest = message.cut ? e.p(e.link(d.ticket_url, tr(`${k}.read_rest`))) : "";
    heading = tr(w.heading, number);
    body = `${e.p(greeting(first && esc(first)))}${e.p(sender(author && esc(author)))}${e.quote(message.text)}${rest}`;
    lines = [
      greeting(first),
      sender(author),
      message.text,
      message.cut ? `${tr(`${k}.read_rest_text`)}\n${d.ticket_url}` : null,
    ];
    preview = clip(oneLine(d.message), 140).text;
  } else {
    const said = tr(w.pointer, number);
    heading = tr(w.headingPointer, number);
    body = `${e.p(greeting(first && esc(first)))}${e.p(said)}`;
    lines = [greeting(first), said];
    preview = said;
  }
  return {
    html: emailFrame({
      ...c,
      title: subjectOf(t, c.lang) ?? "",
      preview,
      heading,
      body: `${body}${solved ? e.p(solved) : ""}`,
      action: { label: tr(`${k}.cta`), url: d.ticket_url, fallback: c.fallback },
      after: e.note(tr(`${k}.no_reply`)),
    }),
    text: emailText([
      heading,
      ...lines,
      solved,
      `${tr(`${k}.text_cta`)}\n${d.ticket_url}`,
      tr(`${k}.no_reply`),
      c.signoff.name,
    ]),
  };
}
