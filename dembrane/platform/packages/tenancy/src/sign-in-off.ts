import { localesOfAppUsers } from "@dembrane/i18n";
import type { Conn } from "./db";
import { emit, orgOwners } from "./notify";
import { lockConnection, updateConnection } from "./storage/sign-in";

// Switching off the requirement, or the owners' backup, loosens or narrows who can get in, so
// every owner hears who did it.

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
  en: (name: string) => `${name} changed this under Organisation settings, Sign-in and security.`,
  nl: (name: string) =>
    `${name} heeft dit gewijzigd bij Organisatie-instellingen, Inloggen en beveiliging.`,
};

/** Who is named when staff switched it off. */
const STAFF_NAME = "dembrane support";

/**
 * One inbox notice per switch to each owner, in their language, the person who did it
 * included. Written in the change's transaction. `by` null is staff.
 */
export async function tellOwners(
  db: Conn,
  now: Date,
  orgId: string,
  switched: readonly SwitchedOff[],
  by: { appUserId: string; name: string } | null,
): Promise<void> {
  if (!switched.length) return;
  const owners = await orgOwners(db, orgId);
  const languages = await localesOfAppUsers(db, owners);
  for (const what of switched)
    for (const owner of owners) {
      const language = languages.get(owner)?.startsWith("nl") ? "nl" : "en";
      await emit(db, now, owner, {
        event: EVENT[what],
        title: TITLE[what][language],
        message: MESSAGE[language](by?.name ?? STAFF_NAME),
        action: "NAVIGATE_ORGANISATION_SETTINGS",
        actor: by?.appUserId ?? null,
        orgId,
      });
    }
}

/**
 * Staff's way out when an organisation's Microsoft setup locks its people out. False when the
 * organisation has no sign-in connection. Domains and details stay.
 */
export async function stopRequiringSignIn(db: Conn, orgId: string, now: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const connection = await lockConnection(tx, orgId);
    if (!connection) return false;
    if (!connection.enforced) return true;
    await updateConnection(tx, orgId, { enforced: false, updatedBy: null });
    await tellOwners(tx, now, orgId, ["requirement"], null);
    return true;
  });
}
