import { AsyncLocalStorage } from "node:async_hooks";
import { ForbiddenError } from "@dembrane/core";

/**
 * Organisations the person behind the current request cannot open yet, because they require
 * two-step sign-in and the person has not met it. While a request runs inside
 * withHeldOrgs, access resolution gives no role there, so lists that reach across
 * organisations leave those out without each of them having to ask.
 */
const held = new AsyncLocalStorage<ReadonlySet<string>>();

export const withHeldOrgs = <T>(orgs: ReadonlySet<string>, run: () => T): T => held.run(orgs, run);

/** Runs as if nothing were held: asking for help has to work from where one is held out. */
export const withoutHold = <T>(run: () => T): T => held.run(new Set(), run);

/** The database's form of an id, whichever of the spellings it accepts was sent. */
function stored(id: string): string {
  const bare = id.replace(/[{}-]/g, "").toLowerCase();
  return /^[0-9a-f]{32}$/.test(bare)
    ? bare.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-")
    : id;
}

export const isOrgHeld = (orgId: string | null | undefined): boolean =>
  typeof orgId === "string" && (held.getStore()?.has(stored(orgId)) ?? false);

/** Refuses a caller's own action in an organisation they cannot open yet. */
export function assertOrgOpen(orgId: string | null | undefined): void {
  if (isOrgHeld(orgId))
    throw new ForbiddenError("two_step.required", { params: { org_id: stored(orgId as string) } });
}

/** For queries that list rows of several organisations without resolving access per row. */
export const heldOrgIds = (): readonly string[] => [...(held.getStore() ?? [])];
