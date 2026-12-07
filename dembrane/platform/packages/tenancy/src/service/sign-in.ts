import { ORG_MANAGERS } from "@dembrane/access";
import { normalizeDomain, revokeAccessOfUsers } from "@dembrane/auth";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  newId,
  UnavailableError,
} from "@dembrane/core";
import type { RiskGuard, Signed } from "@dembrane/http";
import { isoTimestamp } from "@dembrane/legacy-shape";
import { type Member, requireOnboarded } from "../context";
import type { Conn } from "../db";
import { isUuid } from "../db";
import { clock, type TenancyDeps } from "../deps";
import { type OwnerNotice, tellOwners } from "../owner-notices";
import { isPublicMailDomain } from "../public-mail-domains";
import { secretState } from "../sign-in-secret";
import { appUser } from "../storage/people";
import {
  accountsHeldToMicrosoft,
  accountsOnDomains,
  type ConnectionRow,
  connectionRow,
  type DomainRow,
  deleteConnection,
  deleteDomain,
  domainClaimed,
  domainsOf,
  endSessionsNotThrough,
  insertConnection,
  insertDomain,
  lockConnection,
  markDomainVerified,
  ownersWithBackup,
  releaseDeletedOrgDomains,
  twoStepOn,
  updateConnection,
  updateDomain,
} from "../storage/sign-in";
import { activeOrgMembership, orgById } from "../storage/tenancy";

const MAX_DOMAINS = 20;
/** The tenant every personal Microsoft account belongs to: it speaks for no organisation. */
const PERSONAL_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";
const RECORD_PREFIX = "dembrane-verification=";

export interface ConnectionInput {
  readonly tenant_id: string;
  readonly client_id: string;
  /** Required for a new connection and when the tenant or client changes; otherwise kept. */
  readonly client_secret: string | null;
  readonly secret_expires_on: string | null;
}

export type DomainCheck = "verified" | "record_not_found" | "dns_unavailable" | "claimed";

const newToken = () => crypto.randomUUID().replaceAll("-", "");
const stamp = (d: Date | null) => (d ? isoTimestamp(d.toISOString()) : null);

export function signInService(deps: TenancyDeps) {
  const { db } = deps;
  const setup = () => {
    if (!deps.signIn) throw new UnavailableError("internal.unavailable");
    return deps.signIn;
  };

  /** Owners and admins of a live organisation: the connection decides who can sign in. */
  async function manager(who: Signed, orgId: string): Promise<Member> {
    const member = requireOnboarded(who);
    const row = await activeOrgMembership(db, orgId, member.appUserId);
    const org = row ? await orgById(db, orgId) : null;
    if (!row || !org || org.deleted_at) throw new ForbiddenError("organisation.no_access");
    if (!ORG_MANAGERS.includes(row.role)) throw new ForbiddenError("organisation.admin_only");
    return member;
  }

  /** The caller's own test passed on the connection as it stands now. */
  const testedBy = (c: ConnectionRow, appUserId: string) =>
    c.status === "ok" &&
    c.lastTestedBy === appUserId &&
    c.lastTestedAt !== null &&
    c.lastTestedAt.getTime() >= c.updatedAt.getTime();

  /** The person named to the owners when they switch something off. */
  async function named(member: Member) {
    const who = await appUser(db, member.appUserId);
    return { appUserId: member.appUserId, name: who?.display_name || who?.email || "" };
  }

  /**
   * What requiring Microsoft ends, for the accounts it now holds: every session that did not
   * come through the organisation's tenant, and outside agents' access.
   */
  async function endOtherAccess(tx: Conn, c: ConnectionRow) {
    const domains = (await domainsOf(tx, c.orgId)).filter((d) => d.verifiedAt);
    const users = await accountsHeldToMicrosoft(
      tx,
      c.orgId,
      domains.map((d) => d.domain),
      c.ownersKeepPassword,
    );
    await endSessionsNotThrough(tx, users, c.tenantId);
    await revokeAccessOfUsers(tx, users, clock(deps));
  }

  /**
   * What the person types to confirm a change to the whole connection: the verified domain,
   * or the organisation's name where no single domain stands for it. Null until one is
   * verified, when nobody signs in this way yet.
   */
  async function confirmWord(conn: Conn, orgId: string, domains: readonly DomainRow[]) {
    const verified = domains.filter((d) => d.verifiedAt);
    if (verified.length < 2) return verified[0]?.domain ?? null;
    return (await orgById(conn, orgId))?.name?.trim() || orgId;
  }

  /** The guard on a change that ends the requirement for everyone the connection holds. */
  async function guardConnection(tx: Conn, orgId: string, guard: RiskGuard) {
    guard((await confirmWord(tx, orgId, await domainsOf(tx, orgId))) ?? orgId);
  }

  const domainView = (d: DomainRow) => ({
    id: d.id,
    domain: d.domain,
    verified: d.verifiedAt !== null,
    verified_at: stamp(d.verifiedAt),
    last_checked_at: stamp(d.lastCheckedAt),
    record_name: `_dembrane.${d.domain}`,
    record_value: `${RECORD_PREFIX}${d.token}`,
  });

  async function view(orgId: string, member: Member) {
    const c = await connectionRow(db, orgId);
    const domains = await domainsOf(db, orgId);
    const needsDomain = !domains.some((d) => d.verifiedAt);
    const needsTest = !c || !testedBy(c, member.appUserId);
    const tester = c?.lastTestedBy ? await appUser(db, c.lastTestedBy) : null;
    return {
      redirect_uri: await setup().redirectUri(),
      connection: c && {
        tenant_id: c.tenantId,
        client_id: c.clientId,
        secret_last4: c.secretLast4,
        secret_expires_on: c.secretExpiresOn,
        secret_state: secretState(c, clock(deps)),
        enforced: c.enforced,
        owners_keep_password: c.ownersKeepPassword,
        status: c.status,
        last_error: c.lastError,
        // A test from before the last change says nothing about the connection as it is.
        last_tested_at:
          c.lastTestedAt && c.lastTestedAt >= c.updatedAt ? stamp(c.lastTestedAt) : null,
        last_tested_by: tester?.display_name || tester?.email || null,
      },
      domains: domains.map(domainView),
      confirm_word: c ? await confirmWord(db, orgId, domains) : null,
      enforce: {
        allowed: !needsDomain && !needsTest,
        needs_domain: needsDomain,
        needs_test: needsTest,
      },
    };
  }

  async function ownDomain(orgId: string, domainId: string): Promise<DomainRow> {
    const row = isUuid(domainId)
      ? (await domainsOf(db, orgId)).find((d) => d.id === domainId)
      : undefined;
    if (!row) throw new NotFoundError("sso.domain_not_found");
    return row;
  }

  return {
    async get(who: Signed, orgId: string) {
      return view(orgId, await manager(who, orgId));
    },

    /**
     * Saves the app registration. A new tenant or client turns enforcement off until it is
     * tested again; a new tenant also asks every domain to be proven again, so that only
     * someone who controls the domain's DNS can say which directory speaks for it. While
     * Microsoft is required either one ends the requirement, so it is guarded; a new secret
     * alone keeps it and is not.
     */
    async save(who: Signed, orgId: string, input: ConnectionInput, guard: RiskGuard) {
      const member = await manager(who, orgId);
      const tenantId = input.tenant_id.trim().toLowerCase();
      const clientId = input.client_id.trim().toLowerCase();
      if (!isUuid(tenantId)) throw new BadRequestError("sso.tenant_id_invalid");
      if (tenantId === PERSONAL_TENANT) throw new BadRequestError("sso.tenant_id_personal");
      if (!isUuid(clientId)) throw new BadRequestError("sso.client_id_invalid");
      const secret = input.client_secret?.trim() || null;
      const expiresOn = input.secret_expires_on?.trim() || null;
      if (expiresOn && !isDay(expiresOn)) throw new BadRequestError("sso.expiry_invalid");
      const before = await connectionRow(db, orgId);
      const moved = before?.tenantId !== tenantId || before?.clientId !== clientId;
      if (moved && !secret) throw new BadRequestError("sso.secret_required");
      if (before?.tenantId !== tenantId) {
        const tenant = await setup().tenant(tenantId);
        if (tenant === "not_found") throw new BadRequestError("sso.tenant_not_found");
        if (tenant === "unreachable") throw new UnavailableError("sso.microsoft_unreachable");
      }
      const sealed = secret
        ? { clientSecretEnc: await setup().seal(secret), secretLast4: lastFour(secret) }
        : null;
      const now = clock(deps);
      const by = await named(member);
      await db.transaction(async (tx) => {
        const current = await lockConnection(tx, orgId);
        if (!current) {
          if (!sealed) throw new BadRequestError("sso.secret_required");
          await insertConnection(tx, {
            orgId,
            tenantId,
            clientId,
            ...sealed,
            secretExpiresOn: expiresOn,
            createdAt: now,
            updatedAt: now,
            createdBy: member.appUserId,
            updatedBy: member.appUserId,
          });
          return;
        }
        const changed = current.tenantId !== tenantId || current.clientId !== clientId;
        if (changed && !sealed) throw new BadRequestError("sso.secret_required");
        if (changed && current.enforced) await guardConnection(tx, orgId, guard);
        await updateConnection(tx, orgId, {
          tenantId,
          clientId,
          secretExpiresOn: expiresOn,
          updatedBy: member.appUserId,
          // Only a new tenant, client or secret is a change a test must see again.
          ...(sealed && { ...sealed, status: "untested", lastError: null, updatedAt: now }),
          ...(changed && { enforced: false }),
        });
        if (current.tenantId !== tenantId)
          for (const d of await domainsOf(tx, orgId))
            await updateDomain(tx, d.id, { verifiedAt: null, token: newToken() });
        if (changed && current.enforced)
          await tellOwners(tx, deps.jobs, now, orgId, [{ what: "app" }], by);
      });
      return view(orgId, member);
    },

    /** Removes the connection: enforcement ends, and domains need proving again. */
    async remove(who: Signed, orgId: string, guard: RiskGuard) {
      const member = await manager(who, orgId);
      const by = await named(member);
      await db.transaction(async (tx) => {
        const current = await lockConnection(tx, orgId);
        const domains = await domainsOf(tx, orgId);
        if (current?.enforced) await guardConnection(tx, orgId, guard);
        await deleteConnection(tx, orgId);
        for (const d of domains)
          await updateDomain(tx, d.id, { verifiedAt: null, token: newToken() });
        if (current?.enforced)
          await tellOwners(tx, deps.jobs, clock(deps), orgId, [{ what: "connection" }], by);
      });
      return view(orgId, member);
    },

    async addDomain(who: Signed, orgId: string, input: string) {
      const member = await manager(who, orgId);
      if (!(await connectionRow(db, orgId))) throw new BadRequestError("sso.not_configured");
      const domain = normalizeDomain(input);
      if (!domain) throw new BadRequestError("sso.domain_invalid");
      if (isPublicMailDomain(domain)) throw new BadRequestError("sso.domain_public");
      if (await domainClaimed(db, domain, orgId)) throw new ConflictError("sso.domain_claimed");
      const mine = await domainsOf(db, orgId);
      let id = mine.find((d) => d.domain === domain)?.id;
      if (!id) {
        if (mine.length >= MAX_DOMAINS) throw new ConflictError("sso.domain_limit");
        id = newId();
        await insertDomain(db, {
          id,
          orgId,
          domain,
          token: newToken(),
          createdBy: member.appUserId,
          createdAt: clock(deps),
        });
      }
      // The domain's own id, for the audit trail to name it by.
      return { ...(await view(orgId, member)), id };
    },

    /** Looks for the domain's TXT record now and says what it found. */
    async verifyDomain(who: Signed, orgId: string, domainId: string) {
      const member = await manager(who, orgId);
      const row = await ownDomain(orgId, domainId);
      const result = await checkDomain(orgId, row);
      return { ...(await view(orgId, member)), check: { domain_id: row.id, result } };
    },

    /**
     * Removing the last verified domain while Microsoft is required ends the requirement, so
     * it is guarded; every other removal goes in one step.
     */
    async removeDomain(who: Signed, orgId: string, domainId: string, guard: RiskGuard) {
      const member = await manager(who, orgId);
      const row = await ownDomain(orgId, domainId);
      const by = await named(member);
      await db.transaction(async (tx) => {
        const current = await lockConnection(tx, orgId);
        const verified = (await domainsOf(tx, orgId)).filter((d) => d.verifiedAt);
        const last = verified.length === 1 && verified[0]?.id === row.id;
        if (last && current?.enforced) guard(row.domain);
        await deleteDomain(tx, row.id);
        // With no verified domain left nothing is enforced, and adding one back must not
        // start enforcing without anyone saying so.
        if (!(await domainsOf(tx, orgId)).some((d) => d.verifiedAt)) {
          await updateConnection(tx, orgId, { enforced: false });
          if (current?.enforced) {
            const notice = { what: "domain" as const, domain: row.domain };
            await tellOwners(tx, deps.jobs, clock(deps), orgId, [notice], by);
          }
        }
      });
      return view(orgId, member);
    },

    async enforce(
      who: Signed,
      orgId: string,
      input: { enforced: boolean | null; owners_keep_password: boolean | null },
      guard: RiskGuard,
    ) {
      const member = await manager(who, orgId);
      const by = await named(member);
      await db.transaction(async (tx) => {
        const c = await lockConnection(tx, orgId);
        if (!c) throw new BadRequestError("sso.not_configured");
        // Switching on needs proof; switching off never does.
        if (input.enforced === true && !c.enforced) {
          if (!(await domainsOf(tx, orgId)).some((d) => d.verifiedAt))
            throw new BadRequestError("sso.enforce_needs_domain");
          if (!testedBy(c, member.appUserId)) throw new BadRequestError("sso.enforce_needs_test");
        }
        // Stopping the requirement, or taking the backup away while it holds, is risky. With
        // the requirement off the backup decides nothing yet.
        if (c.enforced && (input.enforced === false || input.owners_keep_password === false)) {
          const losesBackup = input.owners_keep_password === false && c.ownersKeepPassword;
          if (input.enforced === false || losesBackup) await guardConnection(tx, orgId, guard);
        }
        await updateConnection(tx, orgId, {
          ...(input.enforced !== null && { enforced: input.enforced }),
          ...(input.owners_keep_password !== null && {
            ownersKeepPassword: input.owners_keep_password,
          }),
          updatedBy: member.appUserId,
        });
        const next = {
          ...c,
          enforced: input.enforced ?? c.enforced,
          ownersKeepPassword: input.owners_keep_password ?? c.ownersKeepPassword,
        };
        const switched: OwnerNotice[] = [];
        if (c.enforced && !next.enforced) switched.push({ what: "requirement" });
        const backupOff = c.ownersKeepPassword && !next.ownersKeepPassword;
        if (backupOff) switched.push({ what: "backup" });
        // Switching the requirement on holds accounts to Microsoft, and so does taking the
        // backup away from owners while it is on.
        if (next.enforced && (!c.enforced || backupOff)) await endOtherAccess(tx, next);
        await tellOwners(tx, deps.jobs, clock(deps), orgId, switched, by);
      });
      return view(orgId, member);
    },

    /** Who requiring Microsoft sign-in would reach, shown before the admin confirms. */
    async impact(who: Signed, orgId: string) {
      const member = await manager(who, orgId);
      const domains = (await domainsOf(db, orgId)).filter((d) => d.verifiedAt);
      const counted = await accountsOnDomains(
        db,
        orgId,
        domains.map((d) => d.domain),
      );
      const c = await connectionRow(db, orgId);
      const membership = await activeOrgMembership(db, orgId, member.appUserId);
      return {
        domains: domains.map((d) => d.domain),
        accounts: counted.accounts,
        outside_organisation: counted.outside,
        owners_with_backup: await ownersWithBackup(
          db,
          orgId,
          domains.map((d) => d.domain),
        ),
        // The caller's way back in if the setup breaks.
        you_keep_password: Boolean(
          c?.ownersKeepPassword &&
            membership?.role === "owner" &&
            (await twoStepOn(db, who.directusUserId)),
        ),
      };
    },
  };

  async function checkDomain(orgId: string, row: DomainRow): Promise<DomainCheck> {
    if (row.verifiedAt) return "verified";
    const now = clock(deps);
    let records: string[];
    try {
      records = await setup().txtRecords(`_dembrane.${row.domain}`);
    } catch {
      return "dns_unavailable";
    }
    const found = records.some((r) => r.trim() === `${RECORD_PREFIX}${row.token}`);
    if (!found) {
      await updateDomain(db, row.id, { lastCheckedAt: now });
      return "record_not_found";
    }
    if (await domainClaimed(db, row.domain, orgId)) {
      await updateDomain(db, row.id, { lastCheckedAt: now });
      return "claimed";
    }
    try {
      const written = await db.transaction(async (tx) => {
        // The lock a tenant change takes, so the two happen in turn.
        const c = await lockConnection(tx, orgId);
        await releaseDeletedOrgDomains(tx, row.domain);
        if (!(await markDomainVerified(tx, row, now))) return false;
        // A domain verified while the requirement is on brings its accounts under it.
        if (c?.enforced) await endOtherAccess(tx, c);
        return true;
      });
      if (written) return "verified";
    } catch (err) {
      // Another organisation verified it between the look and the write.
      if (uniqueViolation(err)) return "claimed";
      throw err;
    }
    // Nothing written: verified meanwhile, or the record looked for is no longer the one.
    const current = (await domainsOf(db, orgId)).find((d) => d.id === row.id);
    return current?.verifiedAt ? "verified" : "record_not_found";
  }
}

/** A real day: Date rolls 2026-02-30 over into March. */
const isDay = (v: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.slice(0, 10) === v;

/** A short secret shows nothing: its last four characters would be most of it. */
const lastFour = (secret: string) => (secret.length >= 12 ? secret.slice(-4) : "");

function uniqueViolation(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e)
    if (e.code === "23505") return true;
  return false;
}
