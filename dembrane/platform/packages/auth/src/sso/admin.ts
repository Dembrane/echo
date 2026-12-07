import { resolveTxt as dnsResolveTxt } from "node:dns/promises";
import { symmetricEncrypt } from "better-auth/crypto";
import type { Auth } from "../auth";
import { ORG_SIGN_IN_CALLBACK_PATH, orgSignInRedirectUri } from "../org-sign-in";
import {
  type CredentialCheck,
  checkCredentials,
  type DomainTenant,
  discoverTenant,
  ENTRA_AUTHORITY,
  lookUpTenant,
} from "./entra";

/** What managing a connection needs from sign-in and the network; tests pass fakes. */
export interface SignInSetup {
  /** The one redirect URI every app registration lists. */
  redirectUri(): Promise<string>;
  /** Encrypts a client secret as sign-in will read it. */
  seal(secret: string): Promise<string>;
  tenant(tenantId: string): Promise<"found" | "not_found" | "unreachable">;
  /** Which tenant Microsoft names for an email domain. */
  domainTenant(domain: string): Promise<DomainTenant>;
  /** Whether Microsoft takes this client ID and secret in this tenant. */
  credentials(app: {
    tenantId: string;
    clientId: string;
    clientSecret: string;
  }): Promise<CredentialCheck>;
  /** The TXT records of a name; an empty list when there are none. Throws when DNS fails. */
  txtRecords(name: string): Promise<string[]>;
}

const NO_RECORD = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

/** The real DNS, shared with the worker's automatic checks. */
export async function dnsTxtRecords(name: string): Promise<string[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("DNS did not answer in time")), 8000);
  });
  try {
    // One record may arrive split into strings of 255 characters.
    return (await Promise.race([dnsResolveTxt(name), late])).map((parts) => parts.join(""));
  } catch (err) {
    if (NO_RECORD.has((err as NodeJS.ErrnoException).code ?? "")) return [];
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function signInSetup(
  auth: Pick<Auth, "$context">,
  opts: {
    callbackOrigin?: string | undefined;
    authority?: string;
    txtRecords?: SignInSetup["txtRecords"];
  } = {},
): SignInSetup {
  const authority = opts.authority ?? ENTRA_AUTHORITY;
  return {
    redirectUri: async () =>
      opts.callbackOrigin
        ? orgSignInRedirectUri(opts.callbackOrigin)
        : `${(await auth.$context).baseURL}${ORG_SIGN_IN_CALLBACK_PATH}`,
    seal: async (secret) =>
      symmetricEncrypt({ key: (await auth.$context).secretConfig, data: secret }),
    tenant: (tenantId) => lookUpTenant(authority, tenantId),
    domainTenant: (domain) => discoverTenant(authority, domain),
    credentials: (app) => checkCredentials({ authority, ...app }),
    txtRecords: opts.txtRecords ?? dnsTxtRecords,
  };
}
