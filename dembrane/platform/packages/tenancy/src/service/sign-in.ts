import { assertOrgOpen, ORG_MANAGERS } from "@dembrane/access";
import { noteAction, noteChange, noteSetupLink } from "@dembrane/audit";
import { normalizeDomain } from "@dembrane/auth";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  newId,
  UnavailableError,
} from "@dembrane/core";
import { type RiskGuard, type Signed, typedName } from "@dembrane/http";
import { isoTimestamp } from "@dembrane/legacy-shape";
import { sql } from "drizzle-orm";
import { type Member, requireOnboarded } from "../context";
import type { Conn } from "../db";
import { isUuid } from "../db";
import { clock, type TenancyDeps } from "../deps";
import { type OwnerNotice, tellOwners } from "../owner-notices";
import { isPublicMailDomain } from "../public-mail-domains";
import {
  newToken,
  parseClient,
  parseExpiry,
  parseTenant,
  sealCredentials,
  writeConnection,
} from "../sign-in-app";
import {
  checkDomain,
  checkWindow,
  endOtherAccess as endAccess,
  RECORD_PREFIX,
} from "../sign-in-domains";
import { secretState } from "../sign-in-secret";
import { setupView } from "../sign-in-setup-view";
import { appUser } from "../storage/people";
import {
  accountsOnDomains,
  type ConnectionRow,
  connectionRow,
  type DomainRow,
  deleteConnection,
  deleteDomain,
  deleteSetup,
  domainClaimed,
  domainsOf,
  insertDomain,
  lockConnection,
  lockDomains,
  lockSetup,
  lockSignIn,
  ownersWithBackup,
  revokeSetupLinks,
  setupLinkUsedSince,
  setupRow,
  twoStepOn,
  updateConnection,
  updateDomain,
} from "../storage/sign-in";
import { activeOrgMembership, orgById } from "../storage/tenancy";

const MAX_DOMAINS = 20;

export interface ConnectionInput {
  readonly tenant_id: string;
  readonly client_id: string;
  /** Required for a new connection and when the tenant or client changes; otherwise kept. */
  readonly client_secret: string | null;
  readonly secret_expires_on: string | null;
}

/** The token of a test on the connection as it stands now reported a second step. */
export const testSaysSecondStep = (c: {
  testedSecondStep: boolean;
  lastTestedAt: Date | null;
  updatedAt: Date;
}) => c.testedSecondStep && c.lastTestedAt !== null && c.lastTestedAt >= c.updatedAt;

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
    assertOrgOpen(org.id);
    if (!ORG_MANAGERS.includes(row.role)) throw new ForbiddenError("organisation.admin_only");
    return member;
  }

  /** The caller's own test passed on the connection as it stands now. */
  const testedBy = (c: ConnectionRow, appUserId: string) =>
    c.status === "ok" &&
    c.lastTestedBy === appUserId &&
    c.lastTestedAt !== null &&
    c.lastTestedAt.getTime() >= c.updatedAt.getTime();

  /**
   * The organisation requires two-step sign-in, and nothing says its Microsoft asks for one:
   * neither an admin's confirmation nor the token of the current test.
   */
  async function lacksSecondStep(conn: Conn, c: ConnectionRow) {
    const [row] = (await conn.execute(sql`
      select exists(select 1 from org_two_step_policy p
          where p.org_id = ${c.orgId}::uuid and p.required)
        and not exists(select 1 from org_two_step_provider v
          where v.org_id = ${c.orgId}::uuid and v.provider = 'microsoft'
            and v.tenant_id = ${c.tenantId}) as lacks`)) as unknown as {
      lacks: boolean;
    }[];
    return row?.lacks === true && !testSaysSecondStep(c);
  }

  /** The person named to the owners when they switch something off. */
  async function named(member: Member) {
    const who = await appUser(db, member.appUserId);
    return { appUserId: member.appUserId, name: who?.display_name || who?.email || "" };
  }

  const endOtherAccess = (tx: Conn, c: ConnectionRow) => endAccess(tx, c, clock(deps));

  const nameOf = async (appUserId: string | null) => {
    const who = appUserId ? await appUser(db, appUserId) : null;
    return who?.display_name || who?.email || null;
  };

  /** A domain an organisation may add: well formed, its own, and not another's. */
  async function usableDomain(orgId: string, input: string): Promise<string> {
    const domain = normalizeDomain(input);
    if (!domain) throw new BadRequestError("sso.domain_invalid");
    if (isPublicMailDomain(domain)) throw new BadRequestError("sso.domain_public");
    if (await domainClaimed(db, domain, orgId)) throw new ConflictError("sso.domain_claimed");
    return domain;
  }

  /**
   * What the person types to confirm a change to the whole connection: the verified domain,
   * or the organisation's name where no single domain stands for it. Null until one is
   * verified, when nobody signs in this way yet.
   */
  async function confirmWord(conn: Conn, orgId: string, domains: readonly DomainRow[]) {
    const verified = domains.filter((d) => d.verifiedAt);
    if (verified.length < 2) return verified[0]?.domain ?? null;
    return typedName({ id: orgId, name: (await orgById(conn, orgId))?.name ?? null });
  }

  /** The guard on a change that ends the requirement for everyone the connection holds. */
  async function guardConnection(tx: Conn, orgId: string, guard: RiskGuard) {
    const domains = await domainsOf(tx, orgId);
    const one = domains.filter((d) => d.verifiedAt).length === 1;
    guard((await confirmWord(tx, orgId, domains)) ?? orgId, one ? "domain" : undefined);
  }

  const domainView = (d: DomainRow) => ({
    id: d.id,
    domain: d.domain,
    verified: d.verifiedAt !== null,
    verified_at: stamp(d.verifiedAt),
    last_checked_at: stamp(d.lastCheckedAt),
    check_until: stamp(d.checkUntil),
    /** The week of automatic checks ran out without the record. */
    check_stopped:
      d.verifiedAt === null &&
      d.checkUntil !== null &&
      (d.checkStoppedAt !== null || d.checkUntil <= clock(deps)),
    record_name: `_dembrane.${d.domain}`,
    record_value: `${RECORD_PREFIX}${d.token}`,
  });

  async function view(orgId: string, member: Member) {
    const c = await connectionRow(db, orgId);
    const domains = await domainsOf(db, orgId);
    const needsDomain = !domains.some((d) => d.verifiedAt);
    const needsTest = !c || !testedBy(c, member.appUserId);
    const tester = c?.lastTestedBy ? await appUser(db, c.lastTestedBy) : null;
    const underWay = await setupRow(db, orgId);
    return {
      redirect_uri: await setup().redirectUri(),
      setup: underWay && (await setupView(db, underWay, clock(deps), nameOf)),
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
        entered_by_link_at: stamp(await setupLinkUsedSince(db, orgId, c.updatedAt)),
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

  /** Adds a domain, or starts its week of checks again when that ran out. */
  async function addTo(member: Member, orgId: string, domain: string) {
    const now = clock(deps);
    const mine = await domainsOf(db, orgId);
    const known = mine.find((d) => d.domain === domain);
    let id = known?.id;
    if (!id) {
      if (mine.length >= MAX_DOMAINS) throw new ConflictError("sso.domain_limit");
      id = newId();
      noteChange("email_domain", null, domain);
      await insertDomain(db, {
        id,
        orgId,
        domain,
        token: newToken(),
        createdBy: member.appUserId,
        createdAt: now,
        ...checkWindow(now),
      });
    } else if (!known?.verifiedAt) await updateDomain(db, id, checkWindow(now));
    // The domain's own id, for the audit trail to name it by.
    return { ...(await view(orgId, member)), id };
  }

  return {
    /** What setting up shares with this service. */
    shared: { setup, manager, nameOf, usableDomain, view },

    async get(who: Signed, orgId: string) {
      return view(orgId, await manager(who, orgId));
    },

    /**
     * Saves the app registration an admin entered. A new tenant or client while Microsoft is
     * required ends the requirement, so it is guarded; a new secret alone keeps it and is not.
     * A new secret is checked with Microsoft, and ends any setup link: the details it was for
     * are here.
     */
    async save(who: Signed, orgId: string, input: ConnectionInput, guard: RiskGuard) {
      const member = await manager(who, orgId);
      const tenantId = parseTenant(input.tenant_id);
      const clientId = parseClient(input.client_id);
      const secret = input.client_secret?.trim() || null;
      const expiresOn = parseExpiry(input.secret_expires_on);
      const before = await connectionRow(db, orgId);
      const moved = before?.tenantId !== tenantId || before?.clientId !== clientId;
      if (moved && !secret) throw new BadRequestError("sso.secret_required");
      // The guard comes first: nothing is sent to Microsoft for a change this request may not
      // make.
      if (moved && before?.enforced) await guardConnection(db, orgId, guard);
      const sealed = secret
        ? await sealCredentials(setup(), { tenantId, clientId, clientSecret: secret })
        : null;
      const now = clock(deps);
      const by = await named(member);
      const revoked = await db.transaction(async (tx) => {
        await lockSignIn(tx, orgId);
        const ended = sealed ? await revokeSetupLinks(tx, orgId, now) : false;
        // Asked again under the locks: the requirement may have come on while Microsoft was
        // being asked.
        await lockSetup(tx, orgId);
        const current = await lockConnection(tx, orgId);
        if (current?.enforced && (current.tenantId !== tenantId || current.clientId !== clientId))
          await guardConnection(tx, orgId, guard);
        const app = { tenantId, clientId, expiresOn, sealed };
        noteChange("tenant_id", current?.tenantId ?? null, tenantId);
        noteChange("client_id", current?.clientId ?? null, clientId);
        const { requirementEnded } = await writeConnection(tx, now, orgId, app, member.appUserId);
        if (requirementEnded) noteChange("microsoft_required", true, false);
        if (requirementEnded) await tellOwners(tx, deps.jobs, now, orgId, [{ what: "app" }], by);
        return ended;
      });
      if (revoked) noteSetupLink({ orgId, action: "sso.setup_link_revoke" });
      return view(orgId, member);
    },

    /** Removes the connection: enforcement ends, and domains need proving again. */
    async remove(who: Signed, orgId: string, guard: RiskGuard) {
      const member = await manager(who, orgId);
      const by = await named(member);
      await db.transaction(async (tx) => {
        await lockSignIn(tx, orgId);
        const current = await lockConnection(tx, orgId);
        const domains = await domainsOf(tx, orgId);
        if (current?.enforced) await guardConnection(tx, orgId, guard);
        if (current) noteChange("tenant_id", current.tenantId, null);
        if (current?.enforced) noteChange("microsoft_required", true, false);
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
      return addTo(member, orgId, await usableDomain(orgId, input));
    },

    /** Looks for the domain's TXT record now and says what it found. */
    async verifyDomain(who: Signed, orgId: string, domainId: string) {
      const member = await manager(who, orgId);
      const row = await ownDomain(orgId, domainId);
      const now = clock(deps);
      // Checking by hand after the automatic week ran out starts another one.
      if (!row.verifiedAt && (!row.checkUntil || row.checkUntil <= now || row.checkStoppedAt))
        await updateDomain(db, row.id, checkWindow(now));
      const { result } = await checkDomain(db, now, (name) => setup().txtRecords(name), row);
      return { ...(await view(orgId, member)), check: { domain_id: row.id, result } };
    },

    /**
     * Removing a verified domain while Microsoft is required lets the accounts on it use a
     * password again, and the last one ends the requirement: guarded, and every owner hears.
     * Not only the last one: another domain can be verified first, leaving a requirement
     * that holds nobody. Every other removal goes in one step.
     */
    async removeDomain(who: Signed, orgId: string, domainId: string, guard: RiskGuard) {
      const member = await manager(who, orgId);
      const row = await ownDomain(orgId, domainId);
      const by = await named(member);
      await db.transaction(async (tx) => {
        await lockSignIn(tx, orgId);
        const current = await lockConnection(tx, orgId);
        const verified = (await lockDomains(tx, orgId)).filter((d) => d.verifiedAt);
        const frees = Boolean(current?.enforced) && verified.some((d) => d.id === row.id);
        if (frees) guard(row.domain, "domain");
        noteChange("email_domain", row.domain, null);
        if (current?.enforced && !verified.some((d) => d.id !== row.id))
          noteChange("microsoft_required", true, false);
        await deleteDomain(tx, row.id);
        // With no verified domain left nothing is enforced, and adding one back must not
        // start enforcing without anyone saying so.
        if (!verified.some((d) => d.id !== row.id))
          await updateConnection(tx, orgId, { enforced: false });
        if (frees) {
          const notice = { what: "domain" as const, domain: row.domain };
          await tellOwners(tx, deps.jobs, clock(deps), orgId, [notice], by);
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
      const revoked = await db.transaction(async (tx) => {
        await lockSignIn(tx, orgId);
        // Requiring finishes a set-up still under way, so its link ends with it.
        const finishing = input.enforced === true;
        const ended = finishing ? await revokeSetupLinks(tx, orgId, clock(deps)) : false;
        if (finishing) await lockSetup(tx, orgId);
        const c = await lockConnection(tx, orgId);
        if (!c) throw new BadRequestError("sso.not_configured");
        // Switching on needs proof; switching off never does.
        if (input.enforced === true && !c.enforced) {
          if (!(await domainsOf(tx, orgId)).some((d) => d.verifiedAt))
            throw new BadRequestError("sso.enforce_needs_domain");
          if (!testedBy(c, member.appUserId)) throw new BadRequestError("sso.enforce_needs_test");
          // Where two-step is required, "Microsoft only" needs grounds that it is one.
          if (await lacksSecondStep(tx, c))
            throw new BadRequestError("sso.enforce_needs_second_step");
        }
        // The body names two settings: the entry says which one this request changed, so
        // removing the backup is not recorded as requiring what was required already.
        const backupChanges =
          input.owners_keep_password !== null &&
          input.owners_keep_password !== c.ownersKeepPassword;
        if (backupChanges && (input.enforced ?? c.enforced) === c.enforced)
          noteAction("sso.owner_backup_change");
        // Stopping the requirement, or taking the backup away while it holds, is risky. With
        // the requirement off the backup decides nothing yet.
        if (c.enforced && (input.enforced === false || input.owners_keep_password === false)) {
          const losesBackup = input.owners_keep_password === false && c.ownersKeepPassword;
          if (input.enforced === false || losesBackup) await guardConnection(tx, orgId, guard);
        }
        noteChange("microsoft_required", c.enforced, input.enforced ?? c.enforced);
        noteChange(
          "owners_keep_password",
          c.ownersKeepPassword,
          input.owners_keep_password ?? c.ownersKeepPassword,
        );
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
        if (finishing) await deleteSetup(tx, orgId);
        return ended;
      });
      if (revoked) noteSetupLink({ orgId, action: "sso.setup_link_revoke" });
      return view(orgId, member);
    },

    /**
     * Who requiring Microsoft sign-in would reach, shown before the admin confirms. With a
     * domain, only those on it: who removing that one concerns.
     */
    async impact(who: Signed, orgId: string, domainId: string | null) {
      const member = await manager(who, orgId);
      const domains = (await domainsOf(db, orgId)).filter(
        (d) => d.verifiedAt && (domainId === null || d.id === domainId),
      );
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
}
