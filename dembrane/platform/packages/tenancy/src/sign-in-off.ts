import { noteChange } from "@dembrane/audit";
import type { Conn } from "./db";
import type { JobSink } from "./jobs";
import { tellOwners } from "./owner-notices";
import { lockConnection, updateConnection } from "./storage/sign-in";

/**
 * Staff's way out when an organisation's Microsoft setup locks its people out. False when the
 * organisation has no sign-in connection. Domains and details stay.
 */
export async function stopRequiringSignIn(
  db: Conn,
  jobs: JobSink,
  orgId: string,
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const connection = await lockConnection(tx, orgId);
    if (!connection) return false;
    if (!connection.enforced) return true;
    noteChange("microsoft_required", true, false);
    await updateConnection(tx, orgId, { enforced: false, updatedBy: null });
    await tellOwners(tx, jobs, now, orgId, [{ what: "requirement" }], null);
    return true;
  });
}
