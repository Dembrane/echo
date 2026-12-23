import { PERSONAL_TENANT, type SignInSetup } from "@dembrane/auth";
import { BadRequestError, UnavailableError } from "@dembrane/core";
import { type Conn, isUuid } from "./db";
import { checkWindow } from "./sign-in-domains";
import {
  domainsOf,
  forgetProviderConfirmation,
  insertConnection,
  lockConnection,
  lockSetup,
  updateConnection,
  updateDomain,
  updateSetupTenant,
} from "./storage/sign-in";

// The app registration, however it arrives: from an admin or through a setup link. Both are
// held to the same checks and written the same way.

export const newToken = () => crypto.randomUUID().replaceAll("-", "");

export function parseTenant(value: string): string {
  const tenantId = value.trim().toLowerCase();
  if (!isUuid(tenantId)) throw new BadRequestError("sso.tenant_id_invalid");
  if (tenantId === PERSONAL_TENANT) throw new BadRequestError("sso.tenant_id_personal");
  return tenantId;
}

export function parseClient(value: string): string {
  const clientId = value.trim().toLowerCase();
  if (!isUuid(clientId)) throw new BadRequestError("sso.client_id_invalid");
  return clientId;
}

/** A real day: Date rolls 2026-02-30 over into March. */
export function parseExpiry(value: string | null): string | null {
  const day = value?.trim() || null;
  if (!day) return null;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) !== day
  )
    throw new BadRequestError("sso.expiry_invalid");
  return day;
}

export async function requireTenant(setup: SignInSetup, tenantId: string) {
  const tenant = await setup.tenant(tenantId);
  if (tenant === "not_found") throw new BadRequestError("sso.tenant_not_found");
  if (tenant === "unreachable") throw new UnavailableError("sso.microsoft_unreachable");
}

/** A short secret shows nothing: its last four characters would be most of it. */
const lastFour = (secret: string) => (secret.length >= 12 ? secret.slice(-4) : "");

/** Checks the secret with Microsoft before it is kept, and returns it encrypted. */
export async function sealCredentials(
  setup: SignInSetup,
  app: { tenantId: string; clientId: string; clientSecret: string },
) {
  const answer = await setup.credentials(app);
  if (answer === "wrong_tenant")
    throw new BadRequestError("sso.app_not_in_tenant", { params: { tenant: app.tenantId } });
  if (answer === "wrong_secret") throw new BadRequestError("sso.secret_refused");
  if (answer === "secret_expired") throw new BadRequestError("sso.secret_expired");
  if (answer === "tenant_not_found") throw new BadRequestError("sso.tenant_not_found");
  if (answer === "unreachable") throw new UnavailableError("sso.microsoft_unreachable");
  return {
    clientSecretEnc: await setup.seal(app.clientSecret),
    secretLast4: lastFour(app.clientSecret),
  };
}

/**
 * Saves the app registration inside the caller's transaction. A new tenant or client turns
 * enforcement off until it is tested again; a new tenant also asks every domain to be proven
 * again, so that only someone who controls the domain's DNS can say which directory speaks
 * for it.
 */
export async function writeConnection(
  tx: Conn,
  now: Date,
  orgId: string,
  app: {
    tenantId: string;
    clientId: string;
    expiresOn: string | null;
    /** Null keeps the saved secret. */
    sealed: Awaited<ReturnType<typeof sealCredentials>> | null;
  },
  by: string,
): Promise<{ requirementEnded: boolean }> {
  const { tenantId, clientId, sealed } = app;
  const setup = await lockSetup(tx, orgId);
  const current = await lockConnection(tx, orgId);
  const changed = current?.tenantId !== tenantId || current?.clientId !== clientId;
  if (changed && !sealed) throw new BadRequestError("sso.secret_required");
  if (!current && sealed)
    await insertConnection(tx, {
      orgId,
      tenantId,
      clientId,
      ...sealed,
      secretExpiresOn: app.expiresOn,
      createdAt: now,
      updatedAt: now,
      createdBy: by,
      updatedBy: by,
    });
  else
    await updateConnection(tx, orgId, {
      tenantId,
      clientId,
      secretExpiresOn: app.expiresOn,
      updatedBy: by,
      // Only a new tenant, client or secret is a change a test must see again.
      ...(sealed && { ...sealed, status: "untested", lastError: null, updatedAt: now }),
      // Another registration has its own optional claims.
      ...(changed && { enforced: false, authTimeSeenAt: null }),
    });
  const tenantBefore = current?.tenantId ?? setup?.tenantId;
  const moved = Boolean(tenantBefore && tenantBefore !== tenantId);
  if (moved) await forgetProviderConfirmation(tx, orgId);
  if (moved)
    for (const d of await domainsOf(tx, orgId))
      await updateDomain(tx, d.id, { verifiedAt: null, token: newToken(), ...checkWindow(now) });
  if (setup && setup.tenantId !== tenantId) await updateSetupTenant(tx, orgId, tenantId);
  // The caller tells the owners.
  return { requirementEnded: Boolean(current?.enforced && changed) };
}
