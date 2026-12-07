import { localesOfAppUsers } from "@dembrane/i18n";
import type { Conn } from "./db";
import { signInSwitchedOffEmail } from "./emails";
import { emailJob, type JobSink } from "./jobs";
import { emit, orgOwners } from "./notify";
import { appUsersByIds } from "./storage/people";
import { lockConnection, updateConnection } from "./storage/sign-in";

// Switching off the requirement, or the owners' backup, loosens or narrows who can get in, so
// every owner hears who did it, in the inbox and by email.

export type SwitchedOff = "requirement" | "backup";

const EVENT = { requirement: "SSO_REQUIREMENT_OFF", backup: "SSO_BACKUP_REMOVED" } as const;

const TITLE = {
  requirement: {
    en: "Microsoft sign-in is no longer required",
    nl: "Inloggen met Microsoft is niet meer verplicht",
  },
  backup: {
    en: "The owners' backup for Microsoft sign-in was removed",
    nl: "Het vangnet voor eigenaren bij inloggen met Microsoft is verwijderd",
  },
} as const;

const MESSAGE = {
  en: (name: string) => `${name} changed this under Organisation settings, Security and privacy.`,
  nl: (name: string) =>
    `${name} heeft dit gewijzigd bij Organisatie-instellingen, Beveiliging en privacy.`,
};

/** Who is named when staff switched it off. */
const STAFF_NAME = "dembrane support";

/**
 * One inbox notice and one email per switch to each owner, in their language, the person who
 * did it included. Written in the change's transaction. `by` null is staff.
 */
export async function tellOwners(
  db: Conn,
  jobs: JobSink,
  now: Date,
  orgId: string,
  switched: readonly SwitchedOff[],
  by: { appUserId: string; name: string } | null,
): Promise<void> {
  if (!switched.length) return;
  const owners = await orgOwners(db, orgId);
  const languages = await localesOfAppUsers(db, owners);
  const addresses = new Map((await appUsersByIds(db, owners)).map((u) => [u.id, u.email]));
  for (const what of switched)
    for (const owner of owners) {
      const language = languages.get(owner)?.startsWith("nl") ? "nl" : "en";
      const title = TITLE[what][language];
      const message = MESSAGE[language](by?.name ?? STAFF_NAME);
      await emit(db, now, owner, {
        event: EVENT[what],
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
          { to, ...signInSwitchedOffEmail({ title, message }, language) },
          { tx: db },
        );
    }
}

/**
 * Staff's way out when an organisation's Microsoft setup locks its people out. False when the
 * organisation has no sign-in connection. Domains and details stay.
 */
export async function stopRequiringSignIn(
  db: Conn,
  jobs: JobSink,
  orgId: string,
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const connection = await lockConnection(tx, orgId);
    if (!connection) return false;
    if (!connection.enforced) return true;
    await updateConnection(tx, orgId, { enforced: false, updatedBy: null });
    await tellOwners(tx, jobs, now, orgId, ["requirement"], null);
    return true;
  });
}
