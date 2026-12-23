import type { Db } from "@dembrane/db";
import { isoTimestamp } from "@dembrane/legacy-shape";
import { latestSetupLink, type SetupLinkRow, type SetupRow } from "./storage/sign-in";

const stamp = (d: Date) => isoTimestamp(d.toISOString());

const linkState = (l: SetupLinkRow, now: Date) =>
  l.usedAt ? "used" : l.revokedAt ? "revoked" : l.expiresAt <= now ? "expired" : "open";

/** The set-up under way as the dashboard shows it. A link's token is never part of it. */
export async function setupView(
  db: Db,
  row: SetupRow,
  now: Date,
  nameOf: (appUserId: string | null) => Promise<string | null>,
) {
  const latest = await latestSetupLink(db, row.orgId);
  // A link from a set-up that was stopped says nothing about this one.
  const link = latest && latest.createdAt >= row.startedAt ? latest : null;
  return {
    tenant_id: row.tenantId,
    started_at: stamp(row.startedAt),
    started_by: await nameOf(row.startedBy),
    link: link && {
      state: linkState(link, now),
      made_by: await nameOf(link.createdBy),
      made_at: stamp(link.createdAt),
      expires_at: stamp(link.expiresAt),
    },
  };
}
