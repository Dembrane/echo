import { recordSystem } from "@dembrane/audit";
import { revokeAccessOfUsers } from "@dembrane/auth";
import type { Db } from "@dembrane/db";
import { localesOfAppUsers } from "@dembrane/i18n";
import type { Logger } from "@dembrane/observability";
import type { Conn } from "./db";
import { emit, orgAdmins } from "./notify";
import {
  accountsHeldToMicrosoft,
  type ConnectionRow,
  type DomainRow,
  domainClaimed,
  domainsBeingChecked,
  domainsOf,
  endSessionsNotThrough,
  lockConnection,
  markDomainVerified,
  releaseDeletedOrgDomains,
  setupRow,
  stopChecking,
  updateDomain,
} from "./storage/sign-in";

// A domain is verified by its DNS record. DNS takes its time and is often someone else's job,
// so dembrane looks for the record itself for a week and says how it ended.

export const RECORD_PREFIX = "dembrane-verification=";
/** How long the record is looked for after the domain is added, or checked again by hand. */
const CHECK_DAYS = 7;
const AT_ONCE = 10;
/**
 * The most one pass looks up, so it ends well within its job's time even when no DNS server
 * answers. The ones waiting longest go first, so the rest come round in later passes.
 */
export const PER_PASS = 200;

export type DomainCheck = "verified" | "record_not_found" | "dns_unavailable" | "claimed";
export type TxtRecords = (name: string) => Promise<string[]>;

/** A fresh week of automatic checks. */
export const checkWindow = (now: Date) => ({
  checkUntil: new Date(now.getTime() + CHECK_DAYS * 86_400_000),
  checkStoppedAt: null,
});

/**
 * What requiring Microsoft ends, for the accounts it now holds: every session that did not
 * come through the organisation's tenant, and outside agents' access.
 */
export async function endOtherAccess(tx: Conn, c: ConnectionRow, now: Date) {
  const domains = (await domainsOf(tx, c.orgId)).filter((d) => d.verifiedAt);
  const users = await accountsHeldToMicrosoft(
    tx,
    c.orgId,
    domains.map((d) => d.domain),
    c.ownersKeepPassword,
  );
  await endSessionsNotThrough(tx, users, c.tenantId);
  await revokeAccessOfUsers(tx, users, now);
}

function uniqueViolation(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e)
    if (e.code === "23505") return true;
  return false;
}

/** Looks for the domain's TXT record. `written` when this look is what verified it. */
export async function checkDomain(
  db: Db,
  now: Date,
  txtRecords: TxtRecords,
  row: DomainRow,
): Promise<{ result: DomainCheck; written: boolean }> {
  const said = (result: DomainCheck) => ({ result, written: false });
  if (row.verifiedAt) return said("verified");
  let records: string[];
  try {
    records = await txtRecords(`_dembrane.${row.domain}`);
  } catch {
    return said("dns_unavailable");
  }
  const found = records.some((r) => r.trim() === `${RECORD_PREFIX}${row.token}`);
  if (!found) {
    await updateDomain(db, row.id, { lastCheckedAt: now });
    return said("record_not_found");
  }
  if (await domainClaimed(db, row.domain, row.orgId)) {
    await updateDomain(db, row.id, { lastCheckedAt: now });
    return said("claimed");
  }
  try {
    const written = await db.transaction(async (tx) => {
      // The lock a tenant change takes, so the two happen in turn.
      const c = await lockConnection(tx, row.orgId);
      await releaseDeletedOrgDomains(tx, row.domain);
      if (!(await markDomainVerified(tx, row, now))) return false;
      // A domain verified while the requirement is on brings its accounts under it.
      if (c?.enforced) await endOtherAccess(tx, c, now);
      return true;
    });
    if (written) return { result: "verified", written };
  } catch (err) {
    // Another organisation verified it between the look and the write.
    if (uniqueViolation(err)) return said("claimed");
    throw err;
  }
  // Nothing written: verified meanwhile, or the record looked for is no longer the one.
  const current = (await domainsOf(db, row.orgId)).find((d) => d.id === row.id);
  return said(current?.verifiedAt ? "verified" : "record_not_found");
}

const TEXT = {
  verified: {
    en: (domain: string) => ({
      title: `${domain} is verified`,
      message: "Continue setting up Microsoft sign-in.",
    }),
    nl: (domain: string) => ({
      title: `${domain} is geverifieerd`,
      message: "Ga verder met het instellen van inloggen met Microsoft.",
    }),
  },
  stopped: {
    en: (domain: string) => ({
      title: `We stopped checking ${domain}`,
      message: "The DNS record was not found in 7 days.",
    }),
    nl: (domain: string) => ({
      title: `We controleren ${domain} niet meer`,
      message: "Het DNS-record is in 7 dagen niet gevonden.",
    }),
  },
} as const;

/** The inbox opens the setup page for SSO_SETUP_ events and Sign-in for the other SSO_ ones. */
const EVENT = {
  verified: { setup: "SSO_SETUP_DOMAIN_VERIFIED", done: "SSO_DOMAIN_VERIFIED" },
  stopped: { setup: "SSO_SETUP_DOMAIN_STOPPED", done: "SSO_DOMAIN_STOPPED" },
} as const;

/** One notice to the admin who started setting up, or who added the domain later. */
async function tellAdmin(db: Db, now: Date, row: DomainRow, kind: keyof typeof EVENT) {
  const setup = await setupRow(db, row.orgId);
  const to = setup?.startedBy ?? row.createdBy;
  // Someone who no longer manages the organisation hears nothing about it.
  if (!to || !(await orgAdmins(db, row.orgId)).includes(to)) return;
  const nl = (await localesOfAppUsers(db, [to])).get(to)?.startsWith("nl");
  const text = TEXT[kind][nl ? "nl" : "en"](row.domain);
  await emit(db, now, to, {
    event: EVENT[kind][setup ? "setup" : "done"],
    title: text.title,
    // "Continue setting up" says nothing to an organisation that already has.
    message: kind === "verified" && !setup ? null : text.message,
    action: "NAVIGATE_ORGANISATION_SETTINGS",
    orgId: row.orgId,
    params: { domain: row.domain },
  });
}

/** One pass of the automatic checks, every 15 minutes. One domain's failure skips only it. */
export async function checkPendingDomains(d: {
  db: Db;
  logger: Logger;
  now: Date;
  txtRecords: TxtRecords;
}): Promise<{ checked: number; verified: number; stopped: number }> {
  const rows = await domainsBeingChecked(d.db, PER_PASS);
  const counts = { checked: rows.length, verified: 0, stopped: 0 };
  const one = async (row: DomainRow) => {
    const { result, written } = await checkDomain(d.db, d.now, d.txtRecords, row);
    // A look that failed counts too, or the same domains would head every pass.
    if (result === "dns_unavailable") await updateDomain(d.db, row.id, { lastCheckedAt: d.now });
    if (written) {
      counts.verified++;
      await recordSystem(d, {
        action: "sso.domain_verify",
        orgId: row.orgId,
        object: { type: "email_domain", id: row.id },
      });
      await tellAdmin(d.db, d.now, row, "verified");
    } else if (result !== "verified" && (row.checkUntil as Date) <= d.now) {
      if (!(await stopChecking(d.db, row, d.now))) return;
      counts.stopped++;
      // A record that is there but claimed elsewhere was not "not found".
      if (result !== "claimed") await tellAdmin(d.db, d.now, row, "stopped");
    }
  };
  for (let i = 0; i < rows.length; i += AT_ONCE)
    await Promise.all(
      rows
        .slice(i, i + AT_ONCE)
        .map((row) =>
          one(row).catch((err) =>
            d.logger.warn({ err, orgId: row.orgId }, "automatic domain check failed"),
          ),
        ),
    );
  return counts;
}
