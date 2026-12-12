import type { AccountDelivery } from "@dembrane/account";
import { waitingToSign } from "./access";
import type { Conn } from "./deps";
import { store } from "./storage";
import { actionableTasks } from "./tasks";

/** Recheck on each delivery attempt, including a retry after a provider failure. */
export async function canDeliverAccountMail(
  c: Conn,
  grant: AccountDelivery,
  to: string,
  now = new Date(),
): Promise<boolean> {
  const { orgId, subjectId } = grant;
  const email = to.toLowerCase();
  if ((await store.org(c, orgId))?.deleted_at !== null) return false;
  if ("recipientId" in grant) {
    const recipient = (await store.accountPeople(c, orgId)).find(
      (p) => p.appUserId === grant.recipientId,
    );
    if (
      !recipient?.userId ||
      recipient.email?.toLowerCase() !== email ||
      (grant.kind !== "offer_notice" && !recipient.verified)
    )
      return false;
    if (grant.kind === "task_reminder") {
      const open = await store.openTasks(c, orgId);
      return actionableTasks(
        open,
        { userId: recipient.userId, role: recipient.role, email },
        now,
      ).some((t) => t.id === subjectId);
    }
    const doc = await store.document(c, orgId, subjectId);
    if (grant.kind === "document_withdrawn") return doc?.status === "void";
    return Boolean(
      doc?.kind === "offer" && waitingToSign(doc, now) && !(await store.signatureOf(c, doc.id)),
    );
  }
  if (grant.kind === "signed_copy") {
    const doc = await store.document(c, orgId, subjectId);
    if (doc?.status !== "signed") return false;
    if (grant.adminId) {
      return (await store.members(c, orgId)).some(
        (m) =>
          m.appUserId === grant.adminId &&
          m.verified &&
          m.email?.toLowerCase() === email &&
          (m.role === "owner" || m.role === "admin"),
      );
    }
    const signer = (await store.signaturesOf(c, doc.id)).find(
      (s) => (s.slot === "customer" || s.slot === "second") && s.email.toLowerCase() === email,
    );
    if (!signer?.signerUserId) return false;
    const me = await store.identity(c, signer.signerUserId);
    return Boolean(me?.verified && me.email.toLowerCase() === email);
  }
  const { issuedAt } = grant;
  if (grant.kind === "signer") {
    const doc = await store.document(c, orgId, subjectId);
    return Boolean(
      doc &&
        doc.signerEmail?.toLowerCase() === email &&
        doc.signerInvitedAt?.toISOString() === issuedAt &&
        waitingToSign(doc, now) &&
        !(await store.signatureOf(c, doc.id)),
    );
  }
  const row = await store.roomPerson(c, orgId, subjectId);
  if (!row || row.email !== email || row.accessGrantedAt?.toISOString() !== issuedAt) return false;
  if (row.orgInviteId) {
    const invite = await store.roomGrant(c, row);
    return Boolean(invite && !invite.accepted_at && Date.parse(invite.expires_at) > now.getTime());
  }
  if (!row.appUserId) return false;
  const member = await store.appUser(c, row.appUserId);
  const identity = member?.directus_user_id
    ? await store.identity(c, member.directus_user_id)
    : null;
  return Boolean(
    identity?.verified &&
      identity.email.toLowerCase() === email &&
      (await store.orgMembership(c, orgId, row.appUserId))?.deleted_at === null,
  );
}
