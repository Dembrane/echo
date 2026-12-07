import { createHash, randomBytes } from "node:crypto";
import { noteAction, noteSetupLink } from "@dembrane/audit";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  newId,
  UnavailableError,
  withoutTrailingSlashes,
} from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { localesOfAppUsers } from "@dembrane/i18n";
import { isoTimestamp } from "@dembrane/legacy-shape";
import type { RateLimiter } from "@dembrane/ratelimit";
import type { Conn } from "../db";
import { clock, type TenancyDeps } from "../deps";
import { emit, orgAdmins } from "../notify";
import {
  newToken,
  parseClient,
  parseExpiry,
  parseTenant,
  requireTenant,
  sealCredentials,
  writeConnection,
} from "../sign-in-app";
import { checkWindow } from "../sign-in-domains";
import {
  claimSetupLink,
  connectionRow,
  deleteConnection,
  deleteDomain,
  deleteSetup,
  domainsOf,
  insertDomain,
  insertSetup,
  insertSetupLink,
  lockConnection,
  lockSetup,
  lockSignIn,
  revokeSetupLinks,
  setupLinkByHash,
  setupRow,
  updateDomain,
  updateSetupTenant,
} from "../storage/sign-in";
import { orgById } from "../storage/tenancy";
import { signInService } from "./sign-in";

// Setting up Microsoft sign-in: the domain first, then the app registration, which the
// organisation's Entra admin can enter through a link without having a dembrane account.

const LINK_DAYS = 7;
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

const LINK_USED = {
  en: {
    title: "Your setup link was used",
    message: "The app details are saved. Test the sign-in next.",
  },
  nl: {
    title: "Je instellingslink is gebruikt",
    message: "De app-gegevens zijn opgeslagen. Test nu het inloggen.",
  },
} as const;

export interface LinkInput {
  readonly client_id: string;
  readonly client_secret: string;
  readonly secret_expires_on: string;
}

/** Per organisation: setting up asks about a domain or two. */
const TENANT_LOOKUPS = { name: "sso_tenant_lookup", capacity: 20, windowSeconds: 600 };

export function signInSetupService(deps: TenancyDeps, limiter: RateLimiter) {
  const { db } = deps;
  const connections = signInService(deps);
  const { setup, manager, nameOf, usableDomain, view } = connections.shared;

  /**
   * What a token opens. A link works while it is unused and unrevoked, within its week, for
   * a set-up still under way, and while whoever made it still manages the organisation.
   */
  async function look(token: string) {
    const link = await setupLinkByHash(db, hashOf(token));
    const org = link ? await orgById(db, link.orgId) : null;
    if (!link || !org || org.deleted_at) return { open: false as const, name: null };
    const name = await nameOf(link.createdBy);
    const underWay = await setupRow(db, link.orgId);
    const open =
      !link.usedAt &&
      !link.revokedAt &&
      link.expiresAt > clock(deps) &&
      underWay !== null &&
      link.createdBy !== null &&
      (await orgAdmins(db, link.orgId)).includes(link.createdBy);
    return open
      ? { open: true as const, name, link, org, underWay }
      : { open: false as const, name };
  }

  return {
    /** Asks Microsoft which tenant the domain is in, for the admin to confirm. */
    async lookup(who: Signed, orgId: string, input: string) {
      await manager(who, orgId);
      // The answer says whether another organisation has the domain, so it cannot be asked
      // about domain after domain. Counted once the caller is known to manage this one.
      await limiter.check(TENANT_LOOKUPS, orgId);
      const domain = await usableDomain(orgId, input);
      const tenant = await setup().domainTenant(domain);
      if (tenant.status === "unreachable") throw new UnavailableError("sso.microsoft_unreachable");
      return {
        domain,
        tenant: tenant.status,
        tenant_id: "tenantId" in tenant ? tenant.tenantId : null,
      };
    },

    /**
     * The first step, and a change to it: one domain and the tenant the app goes in. Another
     * tenant drops the app details, which were registered elsewhere, and asks for the domain
     * to be proven again. Once set up, a domain is added the way it is on the Sign-in page,
     * and a required connection takes no other tenant here.
     */
    async start(who: Signed, orgId: string, input: { domain: string; tenant_id: string }) {
      const member = await manager(who, orgId);
      /** A set-up is over once its row is gone and its connection is not. */
      const finished = async (conn: Conn, underWay: unknown) => {
        const connection = underWay ? null : await connectionRow(conn, orgId);
        if (connection?.enforced && connection.tenantId !== parseTenant(input.tenant_id))
          throw new ConflictError("sso.requirement_on");
        return connection !== null;
      };
      const before = await setupRow(db, orgId);
      if (await finished(db, before)) return connections.addDomain(who, orgId, input.domain);
      const domain = await usableDomain(orgId, input.domain);
      const tenantId = parseTenant(input.tenant_id);
      if (before?.tenantId !== tenantId) await requireTenant(setup(), tenantId);
      const now = clock(deps);
      const id = await db.transaction(async (tx) => {
        await lockSignIn(tx, orgId);
        const existing = await lockSetup(tx, orgId);
        const connection = await lockConnection(tx, orgId);
        // Decided again under the locks: another admin may have finished or required it
        // while Microsoft was being asked.
        if (await finished(tx, existing)) return null;
        if (connection?.enforced) throw new ConflictError("sso.requirement_on");
        await insertSetup(tx, { orgId, tenantId, startedBy: member.appUserId, startedAt: now });
        const moved = existing !== null && existing.tenantId !== tenantId;
        const all = await domainsOf(tx, orgId);
        const mine = all.find((d) => d.domain === domain);
        if (moved) {
          await updateSetupTenant(tx, orgId, tenantId);
          // More than a domain goes when the tenant does, so the entry says as much.
          if (connection || all.some((d) => d !== mine)) noteAction("sso.connection_change");
          await deleteConnection(tx, orgId);
        }
        for (const d of all) if (d.domain !== domain) await deleteDomain(tx, d.id);
        if (!mine) {
          const id = newId();
          await insertDomain(tx, {
            id,
            orgId,
            domain,
            token: newToken(),
            createdBy: member.appUserId,
            createdAt: now,
            ...checkWindow(now),
          });
          return id;
        }
        if (moved)
          await updateDomain(tx, mine.id, {
            verifiedAt: null,
            token: newToken(),
            ...checkWindow(now),
          });
        else if (!mine.verifiedAt) await updateDomain(tx, mine.id, checkWindow(now));
        return mine.id;
      });
      if (id === null) return connections.addDomain(who, orgId, input.domain);
      return { ...(await view(orgId, member)), id };
    },

    /** Makes a link and shows it this once. A new one ends the one before it. */
    async makeLink(who: Signed, orgId: string) {
      const member = await manager(who, orgId);
      const token = randomBytes(32).toString("base64url");
      const now = clock(deps);
      await db.transaction(async (tx) => {
        await lockSignIn(tx, orgId);
        await revokeSetupLinks(tx, orgId, now);
        if (!(await lockSetup(tx, orgId))) throw new BadRequestError("sso.setup_not_started");
        await insertSetupLink(tx, {
          id: newId(),
          orgId,
          tokenHash: hashOf(token),
          createdBy: member.appUserId,
          createdAt: now,
          expiresAt: new Date(now.getTime() + LINK_DAYS * 86_400_000),
        });
      });
      return {
        ...(await view(orgId, member)),
        // The token rides in the fragment, which a browser never sends: no web server, proxy
        // or mail scanner on the way learns it.
        link_url: `${withoutTrailingSlashes(deps.dashboardUrl)}/setup#${token}`,
      };
    },

    async revokeLink(who: Signed, orgId: string) {
      const member = await manager(who, orgId);
      await revokeSetupLinks(db, orgId, clock(deps));
      return view(orgId, member);
    },

    /** Finishes without requiring: people on the domain may use Microsoft. */
    async finish(who: Signed, orgId: string) {
      const member = await manager(who, orgId);
      const revoked = await db.transaction(async (tx) => {
        await lockSignIn(tx, orgId);
        const ended = await revokeSetupLinks(tx, orgId, clock(deps));
        if (!(await lockSetup(tx, orgId))) return ended;
        const usable =
          (await lockConnection(tx, orgId)) &&
          (await domainsOf(tx, orgId)).some((d) => d.verifiedAt);
        if (!usable) throw new BadRequestError("sso.setup_not_ready");
        await deleteSetup(tx, orgId);
        return ended;
      });
      if (revoked) noteSetupLink({ orgId, action: "sso.setup_link_revoke" });
      return view(orgId, member);
    },

    /** Stops a set-up: what was entered goes, and its link with it. */
    async stop(who: Signed, orgId: string) {
      const member = await manager(who, orgId);
      const revoked = await db.transaction(async (tx) => {
        await lockSignIn(tx, orgId);
        const ended = await revokeSetupLinks(tx, orgId, clock(deps));
        const underWay = await lockSetup(tx, orgId);
        // Removing a required connection is guarded, and this route is not.
        if ((await lockConnection(tx, orgId))?.enforced)
          throw new ConflictError("sso.requirement_on");
        // A finished connection is not stopped from here.
        if (!underWay) return ended;
        await deleteConnection(tx, orgId);
        for (const d of await domainsOf(tx, orgId)) await deleteDomain(tx, d.id);
        await deleteSetup(tx, orgId);
        return ended;
      });
      if (revoked) noteSetupLink({ orgId, action: "sso.setup_link_revoke" });
      return view(orgId, member);
    },

    /**
     * What the link's page shows: who asks, for which organisation, and what to enter in
     * Microsoft. Nothing else about the organisation is readable through a link.
     */
    async openLink(token: string) {
      const found = await look(token);
      if (!found.open) return { state: "closed" as const, name: found.name };
      return {
        state: "open" as const,
        name: found.name,
        organisation: found.org.name,
        tenant_id: found.underWay.tenantId,
        redirect_uri: await setup().redirectUri(),
        expires_at: isoTimestamp(found.link.expiresAt.toISOString()),
      };
    },

    /** Saves the app details sent through a link. Only a save that succeeds uses it up. */
    async useLink(token: string, input: LinkInput) {
      const found = await look(token);
      if (!found.open) throw new NotFoundError("sso.setup_link_closed");
      const { link, underWay } = found;
      const { orgId } = link;
      const tenantId = underWay.tenantId;
      const clientId = parseClient(input.client_id);
      const secret = input.client_secret.trim();
      if (!secret) throw new BadRequestError("sso.secret_required");
      const expiresOn = parseExpiry(input.secret_expires_on);
      if (!expiresOn) throw new BadRequestError("sso.expiry_invalid");
      const sealed = await sealCredentials(setup(), { tenantId, clientId, clientSecret: secret });
      const now = clock(deps);
      const maker = link.createdBy as string;
      await db.transaction(async (tx) => {
        await lockSignIn(tx, orgId);
        if (!(await claimSetupLink(tx, link.id, now)))
          throw new NotFoundError("sso.setup_link_closed");
        const current = await lockSetup(tx, orgId);
        if (!current) throw new NotFoundError("sso.setup_link_closed");
        // The admin changed the tenant while Microsoft was being asked about the old one.
        if (current.tenantId !== tenantId)
          throw new BadRequestError("sso.app_not_in_tenant", {
            params: { tenant: current.tenantId },
          });
        // A set-up under way requires nothing yet, so no owner has anything to be told.
        await writeConnection(tx, now, orgId, { tenantId, clientId, expiresOn, sealed }, maker);
        const nl = (await localesOfAppUsers(tx, [maker])).get(maker)?.startsWith("nl");
        await emit(tx, now, maker, {
          event: "SSO_SETUP_LINK_USED",
          ...LINK_USED[nl ? "nl" : "en"],
          action: "NAVIGATE_ORGANISATION_SETTINGS",
          orgId,
        });
      });
      noteSetupLink({ orgId, action: "sso.setup_link_use" });
      return { state: "saved" as const };
    },
  };
}
