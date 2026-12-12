import { createHmac, timingSafeEqual } from "node:crypto";
import type { AccountInvitation } from "@dembrane/account";
import { ConflictError, ForbiddenError, NotFoundError, newId } from "@dembrane/core";
import { schema } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { offerExpired, verifiedEmail, waitingToSign } from "./access";
import { type AccountsDeps, type Conn, isUuid } from "./deps";
import { accountPageUrl } from "./jobs";
import { ensureUser } from "./prospect";
import { type DocumentRow, type RoomPersonRow, store } from "./storage";

/** Recheck on each delivery attempt, including a retry after a provider failure. */
export async function currentInvitation(
  c: Conn,
  grant: AccountInvitation,
  to: string,
  now = new Date(),
): Promise<boolean> {
  const { orgId, subjectId, issuedAt } = grant;
  const email = to.toLowerCase();
  if ((await store.org(c, orgId))?.deleted_at !== null) return false;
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

/**
 * An invitation link's token: an HMAC of what the link is bound to, so it changes when
 * any of that does. Every link token is made here; the input is the caller's, and must
 * stay byte for byte what it was, or links already in mailboxes stop working.
 */
function linkToken(secret: string, input: string): string {
  return createHmac("sha256", secret).update(input).digest("base64url").slice(0, 32);
}

/**
 * The link in a signer invitation. It carries a token bound to the document, the address
 * named and the moment they were named, so the page it opens can greet that person before
 * they sign in: who asked, for which document, with their name and address filled in. Naming
 * someone else, or the same person again, makes a new token and the old link stops working.
 * The token only shows the invitation; signing still needs the code sent to that address.
 */
export function signerInviteToken(secret: string, doc: DocumentRow): string | null {
  if (!doc.signerEmail || !doc.signerInvitedAt) return null;
  return linkToken(
    secret,
    `signer-invite:${doc.id}:${doc.signerEmail.toLowerCase()}:${doc.signerInvitedAt.toISOString()}`,
  );
}

/**
 * The link in a room invitation: bound to the room's row, the address and the moment
 * access was granted. Taking the person out deletes the row, so the link stops.
 */
export function roomInviteToken(secret: string, row: RoomPersonRow): string | null {
  if (!row.accessGrantedAt) return null;
  return linkToken(
    secret,
    `room-invite:${row.id}:${row.email}:${row.accessGrantedAt.toISOString()}`,
  );
}

export function signerInviteUrl(dashboardUrl: string, secret: string, doc: DocumentRow): string {
  const token = signerInviteToken(secret, doc);
  const page = `${accountPageUrl(dashboardUrl, doc.orgId)}/documents/${doc.id}/sign`;
  return token ? `${page}?invite=${token}` : page;
}

export const sameToken = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** The document a valid token names; anything else reads as not found, as a wrong id does. */
async function invitedDocument(
  d: AccountsDeps,
  c: Conn,
  orgId: string,
  docId: string,
  token: string,
) {
  if (!isUuid(orgId) || !isUuid(docId)) throw new NotFoundError("document.not_found");
  const doc = await store.document(c, orgId, docId);
  const expected = doc ? signerInviteToken(d.settings.inviteSecret, doc) : null;
  if (!doc || !expected || doc.status === "draft" || !sameToken(expected, token))
    throw new NotFoundError("document.not_found");
  const org = await store.org(c, orgId);
  if (!org || org.deleted_at) throw new NotFoundError("document.not_found");
  return { doc, org };
}

/** "Jor Theuns" → first "Jor", last "Theuns"; one word is a first name only. */
export function splitName(name: string | null): { first_name: string; last_name: string } {
  const [first = "", ...rest] = (name ?? "").trim().split(/\s+/);
  return { first_name: first, last_name: rest.join(" ") };
}

/**
 * What the invitation page shows before anyone signs in. `has_account`: the address already
 * has a dembrane account, so the page asks for nothing but the code and leaves its name be.
 */
export async function signerInvite(
  d: AccountsDeps,
  orgId: string,
  docId: string,
  token: string,
  who: Signed | null = null,
) {
  const { doc, org } = await invitedDocument(d, d.db, orgId, docId, token);
  if (doc.status === "signed" || (await store.signatureOf(d.db, doc.id)))
    return { status: "signed" as const };
  const now = d.now();
  if (offerExpired(doc, now) && ["sent", "viewed"].includes(doc.status))
    return { status: "expired" as const };
  if (!waitingToSign(doc, now)) return { status: "closed" as const };
  const email = (doc.signerEmail as string).toLowerCase();
  const [named] = await d.db
    .select({ actor: schema.account_event.actorUserId, kind: schema.account_event.actorKind })
    .from(schema.account_event)
    .where(
      and(
        eq(schema.account_event.orgId, org.id),
        eq(schema.account_event.subjectId, doc.id),
        inArray(schema.account_event.type, ["document.signer_named", "document.signer_replaced"]),
      ),
    )
    .orderBy(desc(schema.account_event.createdAt), desc(schema.account_event.id))
    .limit(1);
  // A dembrane person is not "from" the customer's organisation: their naming reads as its.
  const inviter =
    named?.actor && named.kind !== "staff" ? await store.identity(d.db, named.actor) : null;
  const appUser = await store.appUserByEmail(d.db, email);
  return {
    organisation: { name: org.name },
    inviter: inviter?.name ? { name: inviter.name } : null,
    ...(who && { for_viewer: (await verifiedEmail(d, who)) === email }),
    document: { title: doc.title, kind: doc.kind, reference: doc.reference },
    signer: { email, ...splitName(doc.signerName), role: doc.signerRole },
    status: "open" as const,
    has_account: appUser !== null,
  };
}

/**
 * After the code sign-in: the invited person is who the link was for. Someone new keeps the
 * name they confirmed on the invitation page; an existing account keeps its own. Returns
 * where to go, so a page that holds a stale link does not guess.
 */
export async function acceptSignerInvite(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  docId: string,
  body: { invite: string; first_name: string; last_name: string | null },
) {
  if (!isUuid(orgId)) throw new NotFoundError("document.not_found");
  return d.db.transaction(async (tx) => {
    await store.lockOrg(tx, orgId);
    const { doc } = await invitedDocument(d, tx, orgId, docId, body.invite);
    const me = await store.identity(tx, who.directusUserId);
    const email = (doc.signerEmail as string).toLowerCase();
    if (who.staffPolicies || !me?.verified || me.email.toLowerCase() !== email)
      throw new ForbiddenError("document.signer_only", { params: { signer_email: email } });
    const now = d.now();
    if (!waitingToSign(doc, now) || (await store.signatureOf(tx, doc.id)))
      throw new ConflictError("document.not_awaiting_signature");
    await nameNewcomer(tx, who, body, now);
    return { org_id: doc.orgId, document_id: doc.id };
  });
}

/**
 * Someone new, just past the code sign-in, keeps the name they confirmed on an invitation
 * page; an existing account (one with an app user) keeps its own.
 */
export async function nameNewcomer(
  tx: Conn,
  who: Signed,
  name: { first_name: string; last_name: string | null },
  now: Date,
): Promise<void> {
  if (await store.appUserByDirectusId(tx, who.directusUserId)) return;
  const first = name.first_name.trim();
  const last = name.last_name?.trim() || null;
  await tx
    .update(schema.directus_users)
    .set({ first_name: first, last_name: last })
    .where(eq(schema.directus_users.id, who.directusUserId));
  await tx
    .update(schema.auth_user)
    .set({ name: [first, last].filter(Boolean).join(" "), updatedAt: now })
    .where(eq(schema.auth_user.id, who.directusUserId));
}

/**
 * Consume exactly one scoped grant in the caller's locked transaction. A room
 * acceptance grants member. An actual signature can consume only its conditional
 * Billing hold. Neither may accept or promote through a separate Members link.
 */
export async function joinByInvite(
  tx: Conn,
  orgId: string,
  person: { directusUserId: string; email: string },
  now: Date,
  grant: { roomId: string } | { signerId: string },
): Promise<string | null> {
  const email = person.email.toLowerCase();
  const nowIso = now.toISOString();
  const i = schema.org_invite;
  const [invite] = await tx
    .update(i)
    .set({ accepted_at: nowIso })
    .where(
      and(
        eq(i.org_id, orgId),
        eq(i.email, email),
        "signerId" in grant
          ? and(eq(i.purpose, "signer"), eq(i.id, grant.signerId))
          : and(eq(i.purpose, "room"), eq(i.id, grant.roomId)),
        gt(i.expires_at, nowIso),
        isNull(i.accepted_at),
        isNull(i.deleted_at),
      ),
    )
    .returning({ role: i.role });
  if (!invite) return null;
  const identity = await store.identity(tx, person.directusUserId);
  if (!identity?.verified || identity.email.toLowerCase() !== email)
    throw new ForbiddenError("invite.not_for_you");
  const { appUserId, userId } = await ensureUser(tx, {
    email,
    name: identity.name || null,
    passwordHash: null,
    nowIso,
  });
  if (userId !== person.directusUserId) throw new ForbiddenError("invite.not_for_you");
  const membership = await store.orgMembership(tx, orgId, appUserId);
  const role = invite.role;
  if (!membership)
    await tx.insert(schema.org_membership).values({
      id: newId(),
      org_id: orgId,
      user_id: appUserId,
      role,
      created_at: nowIso,
      updated_at: nowIso,
    });
  else if (membership.deleted_at)
    await tx
      .update(schema.org_membership)
      .set({ deleted_at: null, role, custom_policies: [], updated_at: nowIso })
      .where(eq(schema.org_membership.id, membership.id));
  else if ("signerId" in grant) throw new ConflictError("document.changed");
  if ("roomId" in grant) await store.withdrawGrants(tx, orgId, email, "signer", now);
  return appUserId;
}

/** Only a document that still needs this signer can keep the conditional Billing grant. */
export async function releaseSignerInvite(
  tx: Conn,
  orgId: string,
  email: string,
  now: Date,
): Promise<string[]> {
  if ((await store.waitingForSigner(tx, email, now, orgId)).length) return [];
  return store.withdrawGrants(tx, orgId, email, "signer", now);
}
