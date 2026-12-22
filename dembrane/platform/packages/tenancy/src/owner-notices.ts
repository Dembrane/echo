import { localesOfAppUsers, translator } from "@dembrane/i18n";
import type { Conn } from "./db";
import { ownerNoticeEmail } from "./emails";
import { emailJob, type JobSink } from "./jobs";
import { emit, orgOwners } from "./notify";
import { appUsersByIds } from "./storage/people";

// A change that loosens who can get in, or destroys data for good, reaches every owner: who
// did it, in the inbox and by email.

export type OwnerNotice =
  | { readonly what: "requirement" | "backup" | "connection" | "app" }
  | { readonly what: "domain"; readonly domain: string }
  /** Null for a conversation, whose name does not travel. */
  | { readonly what: "deleted"; readonly name: string | null }
  | { readonly what: "retention"; readonly months: number }
  | { readonly what: "grace"; readonly days: number }
  | { readonly what: "session"; readonly off: boolean }
  | TwoStepNotice;

/** Changes to required two-step sign-in, said in each owner's own language. */
export type TwoStepNotice =
  | { readonly what: "two_step_off" }
  | { readonly what: "two_step_skips"; readonly count: number }
  | { readonly what: "two_step_provider" }
  | { readonly what: "two_step_reset"; readonly name: string };

type Language = "en" | "nl";

const EVENT = {
  requirement: "SSO_REQUIREMENT_OFF",
  backup: "SSO_BACKUP_REMOVED",
  connection: "SSO_CONNECTION_REMOVED",
  domain: "SSO_DOMAIN_REMOVED",
  app: "SSO_APP_CHANGED",
  deleted: "DATA_DESTROYED",
  retention: "AUDIT_RETENTION_SHORTENED",
  grace: "DELETION_WINDOW_SHORTENED",
  session: "SESSION_TIMEOUT_LOOSENED",
  two_step_off: "TWO_STEP_REQUIREMENT_OFF",
  two_step_skips: "TWO_STEP_SKIPS_RAISED",
  two_step_provider: "TWO_STEP_PROVIDER_CONFIRMED",
  two_step_reset: "TWO_STEP_RESET",
} as const;

function twoStepTitle(n: TwoStepNotice, locale: string | undefined): string {
  const tr = translator(locale);
  switch (n.what) {
    case "two_step_off":
      return tr("notice.two_step.off");
    case "two_step_skips":
      return tr("notice.two_step.skips", { count: n.count });
    case "two_step_provider":
      return tr("notice.two_step.provider");
    case "two_step_reset":
      return tr("notice.two_step.reset", { name: n.name });
  }
}

function titleOf(n: Exclude<OwnerNotice, TwoStepNotice>, language: Language): string {
  const say = (en: string, nl: string) => (language === "nl" ? nl : en);
  switch (n.what) {
    case "requirement":
      return say(
        "Microsoft sign-in is no longer required",
        "Inloggen met Microsoft is niet meer verplicht",
      );
    case "backup":
      return say(
        "The owners' backup for Microsoft sign-in was removed",
        "Het vangnet voor eigenaren bij inloggen met Microsoft is verwijderd",
      );
    case "connection":
      return say("The Microsoft connection was removed", "De Microsoft-koppeling is verwijderd");
    case "domain":
      return say(
        `${n.domain} was removed from Microsoft sign-in`,
        `${n.domain} is verwijderd uit inloggen met Microsoft`,
      );
    case "app":
      return say(
        "The Microsoft app details were changed",
        "De Microsoft-app-gegevens zijn gewijzigd",
      );
    case "deleted":
      if (n.name === null)
        return say(
          "A conversation was deleted permanently",
          "Een gesprek is definitief verwijderd",
        );
      return say(`${n.name} was deleted permanently`, `${n.name} is definitief verwijderd`);
    case "retention":
      return say(
        `Audit log entries are now kept for ${n.months} months`,
        `Auditlogboekregels worden nu ${n.months} maanden bewaard`,
      );
    case "grace":
      if (n.days === 0)
        return say(
          "Deleted items can no longer be restored",
          "Verwijderde items kunnen niet meer worden teruggezet",
        );
      return say(
        `Deleted items can now be restored for ${n.days} ${n.days === 1 ? "day" : "days"}`,
        `Verwijderde items kunnen nu ${n.days} ${n.days === 1 ? "dag" : "dagen"} worden teruggezet`,
      );
    case "session":
      if (n.off) return say("The session timeout was turned off", "De sessietime-out is uitgezet");
      return say("The session timeout was lengthened", "De sessietime-out is verlengd");
  }
}

const MESSAGE = {
  en: (name: string) => `${name} changed this under Organisation settings, Security and privacy.`,
  nl: (name: string) =>
    `${name} heeft dit gewijzigd bij Organisatie-instellingen, Beveiliging en privacy.`,
};

const isTwoStep = (n: OwnerNotice): n is TwoStepNotice => n.what.startsWith("two_step_");

/** Who is named when staff switched it off. */
const STAFF_NAME = "dembrane support";

/**
 * One inbox notice and one email per change to each owner, in their language, the person who
 * did it included. Written in the change's transaction. `by` null is staff.
 */
export async function tellOwners(
  db: Conn,
  jobs: JobSink,
  now: Date,
  orgId: string,
  notices: readonly OwnerNotice[],
  by: { appUserId: string; name: string } | null,
): Promise<void> {
  if (!notices.length) return;
  const owners = await orgOwners(db, orgId);
  const languages = await localesOfAppUsers(db, owners);
  const addresses = new Map((await appUsersByIds(db, owners)).map((u) => [u.id, u.email]));
  for (const notice of notices)
    for (const owner of owners) {
      const locale = languages.get(owner);
      const language = locale?.startsWith("nl") ? "nl" : "en";
      const name = by?.name ?? STAFF_NAME;
      const said = isTwoStep(notice)
        ? {
            title: twoStepTitle(notice, locale),
            message: translator(locale)("notice.two_step.changed_by", { name }),
          }
        : { title: titleOf(notice, language), message: MESSAGE[language](name) };
      const { title, message } = said;
      await emit(db, now, owner, {
        event: EVENT[notice.what],
        title,
        message,
        action: "NAVIGATE_ORGANISATION_SETTINGS",
        actor: by?.appUserId ?? null,
        orgId,
      });
      const to = addresses.get(owner);
      if (to)
        await jobs.enqueue(
          emailJob,
          { to, ...ownerNoticeEmail({ title, message }, isTwoStep(notice) ? locale : language) },
          { tx: db },
        );
    }
}

/**
 * The same notice for a change another area made, naming the person who made it. `db` is that
 * change's transaction.
 */
export async function tellOwnersOf(
  db: Conn,
  jobs: JobSink,
  orgId: string,
  notice: OwnerNotice,
  appUserId: string,
  now = new Date(),
): Promise<void> {
  const [who] = await appUsersByIds(db, [appUserId]);
  const by = { appUserId, name: who?.display_name || who?.email || "" };
  await tellOwners(db, jobs, now, orgId, [notice], by);
}
