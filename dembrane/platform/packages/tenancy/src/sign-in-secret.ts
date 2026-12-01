import type { Db } from "@dembrane/db";
import { localesOfAppUsers } from "@dembrane/i18n";
import { emit, orgAdmins } from "./notify";
import {
  type ConnectionRow,
  connectionRow,
  lockConnection,
  secretNoticeSent,
  secretsExpiringBy,
} from "./storage/sign-in";

// A client secret has a lifetime set in Microsoft. When it runs out nobody can sign in that
// way, so the organisation's owners and admins hear it a month ahead and when it happens.

export const SECRET_WARNING_DAYS = 30;

const day = (d: Date) => d.toISOString().slice(0, 10);
const warningHorizon = (now: Date) =>
  day(new Date(now.getTime() + SECRET_WARNING_DAYS * 86_400_000));

export type SecretState = "ok" | "expiring" | "expired";

/** The day entered is the last one the secret works. */
export function secretState(
  c: Pick<ConnectionRow, "status" | "secretExpiresOn">,
  now: Date,
): SecretState {
  if (c.status === "secret_expired") return "expired";
  if (!c.secretExpiresOn) return "ok";
  if (c.secretExpiresOn < day(now)) return "expired";
  return c.secretExpiresOn <= warningHorizon(now) ? "expiring" : "ok";
}

const TEXT = {
  expiring: {
    en: (date: string) => ({
      title: "The Microsoft sign-in secret expires soon",
      message: `It expires on ${date}. Add a new one under Organisation settings, Sign-in and security.`,
    }),
    nl: (date: string) => ({
      title: "Het geheim voor inloggen met Microsoft verloopt binnenkort",
      message: `Het verloopt op ${date}. Voeg een nieuw geheim toe bij Organisatie-instellingen, Inloggen en beveiliging.`,
    }),
  },
  expired: {
    en: () => ({
      title: "The Microsoft sign-in secret has expired",
      message:
        "Add a new one under Organisation settings, Sign-in and security so people can log in again.",
    }),
    nl: () => ({
      title: "Het geheim voor inloggen met Microsoft is verlopen",
      message:
        "Voeg een nieuw geheim toe bij Organisatie-instellingen, Inloggen en beveiliging, zodat mensen weer kunnen inloggen.",
    }),
  },
} as const;

const EVENT = { expiring: "SSO_SECRET_EXPIRING", expired: "SSO_SECRET_EXPIRED" } as const;

/** One notice of a kind per secret, to each owner and admin, in their language. */
async function tellAdmins(
  db: Db,
  now: Date,
  c: ConnectionRow,
  kind: keyof typeof EVENT,
): Promise<boolean> {
  // The time the secret was saved names it: a new secret gets new notices.
  const secret = c.updatedAt.toISOString();
  return db.transaction(async (tx) => {
    // Held so the worker and a sign-in reporting the same expiry write one notice.
    await lockConnection(tx, c.orgId);
    if (await secretNoticeSent(tx, c.orgId, EVENT[kind], secret)) return false;
    const admins = await orgAdmins(tx, c.orgId);
    const languages = await localesOfAppUsers(tx, admins);
    for (const admin of admins) {
      const locale = languages.get(admin) ?? "en";
      const text = TEXT[kind][locale.startsWith("nl") ? "nl" : "en"](c.secretExpiresOn ?? "");
      await emit(tx, now, admin, {
        event: EVENT[kind],
        ...text,
        action: "NAVIGATE_ORGANISATION_SETTINGS",
        orgId: c.orgId,
        params: { secret, expires_on: c.secretExpiresOn },
      });
    }
    return true;
  });
}

/** Called when Microsoft refuses the secret as expired. */
export async function notifySecretExpired(db: Db, orgId: string, now = new Date()) {
  const c = await connectionRow(db, orgId);
  if (c) await tellAdmins(db, now, c, "expired");
}

/** The daily look at the dates admins entered; returns how many organisations heard. */
export async function warnExpiringSecrets(db: Db, now: Date): Promise<number> {
  let told = 0;
  for (const c of await secretsExpiringBy(db, warningHorizon(now))) {
    const kind = (c.secretExpiresOn as string) < day(now) ? "expired" : "expiring";
    if (await tellAdmins(db, now, c, kind)) told++;
  }
  return told;
}
