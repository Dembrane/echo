import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Organisations the person behind the current request cannot open yet, because they require
 * two-step sign-in and the person has not met it. While a request runs inside
 * withHeldOrgs, access resolution gives no role there, so lists that reach across
 * organisations leave those out without each of them having to ask.
 */
const held = new AsyncLocalStorage<ReadonlySet<string>>();

export const withHeldOrgs = <T>(orgs: ReadonlySet<string>, run: () => T): T => held.run(orgs, run);

export const isOrgHeld = (orgId: string | null | undefined): boolean =>
  typeof orgId === "string" && (held.getStore()?.has(orgId) ?? false);

/** For queries that list rows of several organisations without resolving access per row. */
export const heldOrgIds = (): readonly string[] => [...(held.getStore() ?? [])];
