import { staffNoticeRecipients } from "@dembrane/access";
import { schema } from "@dembrane/db";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Conn } from "../db";

const { notification, project, org_membership } = schema;

export async function insertNotification(db: Conn, row: typeof notification.$inferInsert) {
  await db.insert(notification).values(row);
}

export async function projectName(db: Conn, id: string) {
  const [p] = await db
    .select({ name: project.name })
    .from(project)
    .where(eq(project.id, id))
    .limit(1);
  return p?.name ?? null;
}

/** app_user ids of the org's admins and owners, in primary key order. */
export async function orgAdminIds(db: Conn, orgId: string): Promise<string[]> {
  const rows = await db
    .select({ user_id: org_membership.user_id })
    .from(org_membership)
    .where(
      and(
        eq(org_membership.org_id, orgId),
        inArray(org_membership.role, ["admin", "owner"]),
        isNull(org_membership.deleted_at),
      ),
    )
    .orderBy(asc(org_membership.id));
  return rows.map((r) => r.user_id);
}

export const partnerAlertRecipients = (db: Conn) =>
  staffNoticeRecipients(db, "EXTERNAL_CREATED_ORG");
