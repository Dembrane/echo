import { NotFoundError } from "@dembrane/core";
import { schema } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { customerOrg } from "../access";
import { type AccountsDeps, isUuid } from "../deps";
import { activeIdentity, eligibleOrg, eligibleWorkspace } from "./destination";
import { readOriginal } from "./original";

const {
  account_archive_entry: entry,
  account_archive_workspace: link,
  account_archive_original: original,
  org,
  workspace,
  billing_account: billing,
} = schema;

const missing = () => new NotFoundError("document.not_found");

async function visible(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  workspaceId?: string,
  fileId?: string,
) {
  if (who.apiKey || !who.appUserId || who.authKind === "staff_api_key") throw missing();
  await customerOrg(d, who, orgId, "account:read");
  if (!(await activeIdentity(d.db, who.appUserId, who.directusUserId))) throw missing();
  if (workspaceId !== undefined) {
    if (!isUuid(workspaceId)) throw missing();
    const permitted = await d.access.workspace(
      who,
      workspaceId,
      "workspace:view_invoices",
      d.now(),
    );
    if (
      permitted.workspace.orgId !== orgId ||
      (permitted.source !== "direct" && permitted.source !== "inherited")
    )
      throw missing();
  }

  const query = d.db
    .select({
      id: entry.id,
      kind: entry.kind,
      reference: entry.reference,
      document_date: entry.documentDate,
      scope: entry.scope,
      objectId: original.objectId,
      sha256: original.sha256,
      byteCount: original.byteCount,
    })
    .from(entry)
    .innerJoin(original, eq(original.sha256, entry.sha256))
    .innerJoin(org, eq(org.id, entry.orgId))
    .leftJoin(workspace, workspaceId ? eq(workspace.id, workspaceId) : sql`false`)
    .leftJoin(billing, eq(billing.id, workspace.billing_account_id))
    .leftJoin(
      link,
      and(
        eq(link.entryId, entry.id),
        eq(link.workspaceId, workspace.id),
        eq(link.billingAccountId, billing.id),
      ),
    );
  return query
    .where(
      and(
        eligibleOrg(d.db, orgId),
        isNotNull(entry.publishedAt),
        isNull(entry.withdrawnAt),
        fileId ? eq(entry.id, fileId) : undefined,
        workspaceId
          ? and(
              eligibleWorkspace(d.db, orgId, workspaceId),
              or(
                eq(entry.scope, "organisation"),
                and(eq(entry.scope, "workspaces"), isNotNull(link.entryId)),
              ),
            )
          : eq(entry.scope, "organisation"),
      ),
    )
    .orderBy(desc(entry.documentDate), desc(entry.id));
}

export async function listArchive(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  workspaceId?: string,
) {
  const rows = await visible(d, who, orgId, workspaceId);
  return {
    documents: rows.map(({ id, kind, reference, document_date, scope }) => ({
      id,
      kind,
      reference,
      document_date,
      scope,
    })),
  };
}

export async function archiveFile(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  fileId: string,
  workspaceId?: string,
) {
  if (!isUuid(fileId)) throw missing();
  const [record] = await visible(d, who, orgId, workspaceId, fileId);
  if (!record) throw missing();
  const bytes = await readOriginal(d.files, record).catch(() => {
    throw missing();
  });
  // A slow bucket read can outlive a permission change or an emergency withdrawal.
  const [current] = await visible(d, who, orgId, workspaceId, fileId);
  if (!current || current.sha256 !== record.sha256 || current.objectId !== record.objectId)
    throw missing();
  return bytes;
}
