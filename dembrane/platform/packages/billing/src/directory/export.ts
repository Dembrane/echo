import { createPrivateKey } from "node:crypto";
import { createDb, type Db, schema } from "@dembrane/db";
import { and, asc, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { encodeSnapshot, type Snapshot, VERSION } from "./protocol";
import { readUsage } from "./usage";

const { org, workspace, billing_account, org_membership } = schema;
const instant = (value: string | null) => (value ? new Date(value).toISOString() : null);

/** One named organisation per snapshot. Select individual columns so new customer
 * fields cannot start flowing out of echo when a schema changes. */
export async function readDirectory(
  db: Db,
  organisationId: string,
  audience: string,
  includeUsage = false,
): Promise<Snapshot> {
  z.uuid().parse(organisationId);
  return db.transaction(
    async (tx) => {
      const [record] = await tx
        .select({
          id: org.id,
          name: org.name,
          partner: org.is_partner,
          deletedAt: org.deleted_at,
          createdAt: org.created_at,
          capturedAt: sql<string>`transaction_timestamp()::text`,
        })
        .from(org)
        .where(eq(org.id, organisationId));
      if (!record) throw new Error("Unknown organisation. Absence does not imply deletion.");
      const frame = {
        version: VERSION,
        audience,
        capturedAt: new Date(record.capturedAt).toISOString(),
        organisationId: record.id,
      } as const;
      if (record.deletedAt) return { ...frame, state: "retired" } as const;
      const [members] = await tx
        .select({ total: count() })
        .from(org_membership)
        .where(and(eq(org_membership.org_id, organisationId), isNull(org_membership.deleted_at)));
      const workspaces = await tx
        .select({
          id: workspace.id,
          name: workspace.name,
          billingAccountId: workspace.billing_account_id,
          payer: workspace.billed_to_team_id,
          payerWorkspace: workspace.billed_to_workspace_id,
          client: workspace.effective_client_team_id,
          handoff: workspace.handoff_status,
          destination: workspace.handoff_target_team_id,
          external: workspace.usage_context,
          createdAt: workspace.created_at,
        })
        .from(workspace)
        .where(and(eq(workspace.org_id, organisationId), isNull(workspace.deleted_at)))
        .orderBy(asc(workspace.id))
        .limit(501);
      const localAccounts = eq(billing_account.org_id, organisationId);
      const workspaceAccounts = workspaces.length
        ? and(
            isNull(billing_account.org_id),
            inArray(
              billing_account.workspace_id,
              workspaces.map((w) => w.id),
            ),
          )
        : undefined;
      const accounts = await tx
        .select({
          id: billing_account.id,
          workspaceId: billing_account.workspace_id,
          orgId: billing_account.org_id,
          tier: billing_account.tier,
          status: billing_account.status,
          paymentMode: billing_account.payment_mode,
          period: billing_account.billing_period,
          seats: billing_account.provisioned_seats,
          percentDiscount: billing_account.percent_discount,
          discountType: billing_account.type_discount,
          expiresAt: billing_account.tier_expires_at,
          createdAt: billing_account.created_at,
        })
        .from(billing_account)
        .where(and(or(localAccounts, workspaceAccounts), isNull(billing_account.deleted_at)))
        .orderBy(asc(billing_account.id))
        .limit(501);
      if (
        workspaces.length > 500 ||
        accounts.length > 500 ||
        accounts.some((a) => a.orgId && a.workspaceId) ||
        workspaces.some(
          (w) =>
            (w.payer && w.payer !== organisationId) ||
            (w.payerWorkspace && w.payerWorkspace !== w.id) ||
            (w.client && w.client !== organisationId) ||
            w.handoff === "pending" ||
            w.destination ||
            w.external === "external",
        )
      )
        throw new Error("Hold for scope review");
      const usage = includeUsage ? await readUsage(tx, workspaces, frame.capturedAt) : undefined;
      return {
        ...frame,
        state: "active",
        name: record.name,
        partner: record.partner,
        createdAt: instant(record.createdAt),
        memberCount: members?.total ?? 0,
        workspaces: workspaces.map((w) => ({
          id: w.id,
          name: w.name,
          billingAccountId: w.billingAccountId,
          createdAt: instant(w.createdAt),
          usage: usage?.byWorkspace.get(w.id),
        })),
        accounts: accounts.map((a) => ({
          id: a.id,
          workspaceId: a.workspaceId,
          tier: a.tier,
          status: a.status,
          paymentMode: a.paymentMode,
          period: a.period,
          seats: a.seats,
          percentDiscount: a.percentDiscount,
          discountType: a.discountType,
          seatsUsed: usage ? (usage.pooled.get(a.id)?.size ?? 0) : undefined,
          expiresAt: instant(a.expiresAt),
          createdAt: instant(a.createdAt),
        })),
      } as const;
    },
    { accessMode: "read only", isolationLevel: "repeatable read" },
  );
}

if (import.meta.main) {
  const url = process.env.DIRECTORY_READ_DATABASE_URL;
  const file = process.env.DIRECTORY_SIGNING_KEY_FILE;
  const origin = process.env.DIRECTORY_AUDIENCE;
  const [id, flag, ...rest] = process.argv.slice(2);
  if (
    !url ||
    !file ||
    !origin ||
    !id ||
    (flag !== undefined && flag !== "--with-usage") ||
    rest.length ||
    process.stdout.isTTY
  )
    throw new Error(
      "Supply one organisation ID, a read-only database, a signing key file, an audience and a protected output pipe.",
    );
  const db = createDb({ url, poolMax: 1 });
  try {
    const key = createPrivateKey(await Bun.file(file).text());
    const snapshot = await readDirectory(db.db, id, origin, flag === "--with-usage");
    process.stdout.write(`${encodeSnapshot(snapshot, key)}\n`);
  } catch {
    process.stderr.write(
      "Could not export this directory entry. Check scope, key, database and billing references.\n",
    );
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
