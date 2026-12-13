import {
  ORG_MANAGERS,
  ORG_ROLE_POLICIES,
  type OrgPolicy,
  type OrgRole,
  orgRoleHas,
  requireStaff,
} from "@dembrane/access";
import { ConflictError, ForbiddenError, NotFoundError } from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { type AccountsDeps, type Conn, isUuid } from "./deps";
import type { OfferContent } from "./offer";
import { secondSignerBlock } from "./signers";
import {
  type DocumentRow,
  type FirstSignature,
  type OrgRow,
  type RoomPersonRow,
  type SigningFacts,
  store,
} from "./storage";

/**
 * Every access decision of the accounts routes, in one place, on top of @dembrane/access:
 * org roles for the customer side (Access.org with an account policy), the named staff
 * permission for the admin side, one narrow grant for a person named to sign a single
 * document without being a member, and the data room: a member brought in reads the offer
 * and the DPA. Room access counts only while they hold an active membership.
 */

/** The roles whose holders run an account, straight from the access policies. */
export const ACCOUNT_ROLES = (Object.keys(ORG_ROLE_POLICIES) as OrgRole[]).filter((r) =>
  ORG_ROLE_POLICIES[r].has("account:read"),
);
export const runsAccount = (role: string | null | undefined): boolean =>
  (ACCOUNT_ROLES as readonly string[]).includes(role ?? "");

/**
 * Whether this org role brings someone new into the organisation: owners and admins, as on
 * the Members page. The data room asks it before inviting someone who is not a member yet,
 * and naming a signer asks it too, since a signer who is not a member is invited in.
 */
export const bringsInNewPeople = (role: string | null | undefined): boolean =>
  ORG_MANAGERS.includes(role ?? "");

/**
 * Naming someone to sign the offer or the DPA, or changing who signs, is for owners and
 * admins (403 otherwise). Billing signs themselves, and reminds the person already named.
 */
export function assertMayNameSigner(role: string | null | undefined): void {
  if (!bringsInNewPeople(role)) throw new ForbiddenError("room.name_signer_admins_only");
}

/** The live organisation and the caller's org role, when that role holds the policy. */
export async function customerOrgAs(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  policy: OrgPolicy,
): Promise<{ org: OrgRow; role: string; email: string }> {
  if (!isUuid(orgId)) throw new NotFoundError("organisation.not_found");
  const { role } = await d.access.org(who, orgId, policy);
  const [org, email] = await Promise.all([store.org(d.db, orgId), verifiedEmail(d, who)]);
  if (!org || org.deleted_at || !email) throw new NotFoundError("organisation.not_found");
  return { org, role, email };
}

/** The live organisation, when the caller's org role holds the policy. */
export async function customerOrg(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  policy: OrgPolicy,
): Promise<OrgRow> {
  return (await customerOrgAs(d, who, orgId, policy)).org;
}

/** The caller's verified address, or null. */
export async function verifiedEmail(d: AccountsDeps, who: Signed): Promise<string | null> {
  if (who.authKind === "staff_api_key") return null;
  const identity = await store.identity(d.db, who.directusUserId);
  return identity?.verified ? identity.email.toLowerCase() : null;
}

// A verified account is required even for a room row bound to its stable id.
async function roomRowOf(d: AccountsDeps, who: Signed, orgId: string, email: string | null) {
  return who.appUserId && email ? store.roomPersonOf(d.db, orgId, who.appUserId) : null;
}

/** The caller's room row when it grants access; whether they are a member is the caller's check. */
async function roomRow(d: AccountsDeps, who: Signed, orgId: string, email: string | null) {
  const row = await roomRowOf(d, who, orgId, email);
  return row?.accessGrantedAt ? row : null;
}

export interface RoomAccess {
  readonly org: OrgRow;
  readonly email: string;
  /** `account`: runs the account (owner, admin, Billing); `room`: a member brought in. */
  readonly via: "account" | "room";
  /** The room row that grants access, when `room`; null when `account` (see myRoomRow). */
  readonly row: RoomPersonRow | null;
  /** The caller's org role when `account`; null when `room`. */
  readonly role: string | null;
}

/** The caller's own room row: their access, or the labels someone set for them. */
export const myRoomRow = (d: AccountsDeps, who: Signed, access: RoomAccess) =>
  access.via === "account" && who.appUserId
    ? store.labelsForRole(d.db, access.org.id, who.appUserId, access.email, d.now())
    : Promise.resolve(access.row);

/**
 * `account:room`: whoever runs the account, or a member with room access. A plain member
 * without it is refused (403) and anyone else does not find the organisation (404).
 */
export async function roomOrg(d: AccountsDeps, who: Signed, orgId: string): Promise<RoomAccess> {
  try {
    const { org, role, email } = await customerOrgAs(d, who, orgId, "account:read");
    return { org, via: "account", row: null, role, email };
  } catch (err) {
    // Access.org refuses a member with 403 only after finding their active membership.
    if (!(err instanceof ForbiddenError)) throw err;
    const email = await verifiedEmail(d, who);
    if (!email) throw err;
    const row = await roomRow(d, who, orgId, email);
    const org = row ? await store.org(d.db, orgId) : null;
    if (!row || !org || org.deleted_at) throw err;
    return { org, via: "room", row, role: null, email };
  }
}

/** What a room member reads of the account: the offer and the DPA, never a draft. */
export const inRoom = (doc: Pick<DocumentRow, "kind" | "status">): boolean =>
  (doc.kind === "offer" || doc.kind === "dpa") && doc.status !== "draft" && doc.status !== "void";

export interface DocumentAccess {
  readonly org: OrgRow;
  readonly doc: DocumentRow;
  /**
   * `member`: through the org role; `signer`: named on this one document; `room`: a member
   * with room access, reading the offer or the DPA.
   */
  readonly via: "member" | "signer" | "room";
  /** The caller's verified address. */
  readonly email: string | null;
  /** The caller's org role when `member`; null the other ways. */
  readonly role: string | null;
}

const SIGNER_POLICIES: readonly OrgPolicy[] = ["account:read", "account:sign"];

/**
 * A document through the org role, or, for someone named as its signer, that one document
 * while it waits for them (and after, to fetch the signed PDF), or, for a member with room
 * access, the offer and the DPA to read. Nothing else of the organisation is reachable the
 * last two ways. Tried in that order, so a room member who is named signs as the signer.
 * Drafts are never shown to the customer.
 */
export async function documentFor(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  docId: string,
  policy: "account:read" | "account:sign",
): Promise<DocumentAccess> {
  if (!isUuid(orgId) || !isUuid(docId)) throw new NotFoundError("document.not_found");
  let email: string | null;
  let org: OrgRow | null = null;
  let role: string | null = null;
  let refused: Error | null = null;
  try {
    ({ org, role, email } = await customerOrgAs(d, who, orgId, policy));
  } catch (err) {
    // A plain member (403) or an outsider (404) may still be the named signer.
    if (!(err instanceof NotFoundError) && !(err instanceof ForbiddenError)) throw err;
    refused = err;
    email = await verifiedEmail(d, who);
  }
  const doc = await store.document(d.db, orgId, docId);
  if (org) {
    if (!doc || doc.status === "draft") throw new NotFoundError("document.not_found");
    return { org, doc, via: "member", email, role };
  }
  const signature =
    doc && email && doc.signerEmail?.toLowerCase() === email
      ? await store.signatureOf(d.db, doc.id)
      : null;
  const named =
    doc !== null &&
    email !== null &&
    doc.signerEmail?.toLowerCase() === email &&
    SIGNER_POLICIES.includes(policy) &&
    (signature
      ? signature.signerUserId === who.directusUserId &&
        signature.email.toLowerCase() === email &&
        (doc.status === "signed" || waitingToSign(doc, d.now()))
      : waitingToSign(doc, d.now()));
  if (!named || !doc) {
    if (refused instanceof ForbiddenError) {
      // Reading only: a room member never signs, declines or names a signer.
      const room =
        policy === "account:read" && doc && inRoom(doc)
          ? await roomRow(d, who, orgId, email)
          : null;
      const orgRow = room ? await store.org(d.db, orgId) : null;
      if (orgRow && !orgRow.deleted_at && doc)
        return { org: orgRow, doc, via: "room", email, role: null };
      throw refused;
    }
    throw new NotFoundError("document.not_found");
  }
  const orgRow = await store.org(d.db, orgId);
  if (!orgRow || orgRow.deleted_at) throw new NotFoundError("document.not_found");
  return { org: orgRow, doc, via: "signer", email, role: null };
}

/** An offer stays open through its valid-until date (UTC). DPAs have no offer deadline. */
export function offerExpired(doc: Pick<DocumentRow, "kind" | "validUntil">, now: Date) {
  return (
    doc.kind === "offer" &&
    doc.validUntil !== null &&
    doc.validUntil < now.toISOString().slice(0, 10)
  );
}

export function waitingToSign(doc: SigningFacts, now: Date) {
  return (
    doc.requiresSignature && ["sent", "viewed"].includes(doc.status) && !offerExpired(doc, now)
  );
}

/** The primary assignee is no longer the next signer after their signature is in. */
export function signingState(
  doc: SigningFacts,
  first: FirstSignature | null,
  now: Date,
  viewer: { userId: string; email: string; role: string | null },
) {
  if (!doc.requiresSignature || !["sent", "viewed"].includes(doc.status)) return undefined;
  const content = doc.kind === "offer" ? (doc.content as OfferContent | null) : null;
  if (first && (first.outsideVia || content?.second_signer?.kind !== "customer"))
    return "waiting" as const;
  if (offerExpired(doc, now)) return "expired" as const;
  const account = orgRoleHas(viewer.role, "account:sign");
  if (first)
    return account && !secondSignerBlock(first, content, viewer.userId, viewer.email)
      ? ("ready" as const)
      : ("waiting" as const);
  if (doc.signerEmail)
    return doc.signerEmail.toLowerCase() === viewer.email
      ? ("ready" as const)
      : ("assigned" as const);
  return account ? ("ready" as const) : ("read_only" as const);
}

export function assertInTime(doc: DocumentRow, now: Date) {
  if (offerExpired(doc, now))
    throw new ConflictError("document.offer_expired", {
      params: { valid_until: doc.validUntil as string },
    });
}

/** Re-read the live organisation and verified account inside the locked transaction.
 * Customer signers need no membership when the specific document still names them. */
export async function signingActor(tx: Conn, who: Signed, orgId: string, namedOnly = false) {
  const org = await store.org(tx, orgId);
  if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
  const me = await store.identity(tx, who.directusUserId);
  if (who.authKind === "staff_api_key" || !me?.verified || !me.email)
    throw new ForbiddenError("document.verified_email_required");
  if (namedOnly) return { me, role: null };
  const membership = who.appUserId ? await store.orgMembership(tx, orgId, who.appUserId) : null;
  if (!membership || membership.deleted_at || !orgRoleHas(membership.role, "account:sign"))
    throw new ForbiddenError("organisation.no_access");
  return { me, role: membership.role };
}

export function sameAssignment(a: DocumentRow, b: DocumentRow) {
  return (
    a.signerEmail === b.signerEmail && a.signerInvitedAt?.getTime() === b.signerInvitedAt?.getTime()
  );
}

/** Hold the org first. Re-rendering must never bridge a change of identity or authority. */
export async function lockSigningDocument(
  tx: Conn,
  who: Signed,
  access: DocumentAccess,
  now: Date,
) {
  const { doc, org } = access;
  const { me } = await signingActor(tx, who, org.id, access.via === "signer");
  if (!access.email || me.email.toLowerCase() !== access.email)
    throw new ForbiddenError("document.verified_email_required");
  const locked = await store.documentForUpdate(tx, org.id, doc.id);
  if (!locked || !["sent", "viewed"].includes(locked.status))
    throw new ConflictError("document.already_signed");
  assertInTime(locked, now);
  if (
    !locked.requiresSignature ||
    locked.sha256 !== doc.sha256 ||
    locked.version !== doc.version ||
    !sameAssignment(locked, doc) ||
    (access.via === "signer" && locked.signerEmail?.toLowerCase() !== access.email)
  )
    throw new ConflictError("document.changed");
  return locked;
}

/** Only the named signer signs once one is named; otherwise any member with account:sign. */
export function assertMaySign(a: DocumentAccess): void {
  if (a.doc.signerEmail && a.doc.signerEmail.toLowerCase() !== a.email)
    throw new ForbiddenError("document.signer_only", {
      params: { signer_email: a.doc.signerEmail },
    });
}

/** Staff permission check with its audit row, before anything else happens. */
export async function staffCan(
  d: AccountsDeps,
  who: Signed,
  action: string,
  target?: { type: string; id: string },
  requestId?: string,
  detail?: Record<string, unknown>,
): Promise<void> {
  await requireStaff(d.staffAudit, who, {
    permission: "staff:accounts",
    action,
    ...(target && { targetType: target.type, targetId: target.id }),
    ...(detail && { detail }),
    ...(requestId && { requestId }),
  });
}

/**
 * An email to a customer leaves on a person's own action. A staff API key (sam's) prepares
 * and reads; where a staff call would queue an email (an offer sent with `notify`, a
 * message, a demo's sign-in invitation) it is refused here, and a signed-in staff member
 * sends from the staff pages. Every staff route that can email calls this before it writes
 * anything.
 */
export function assertPersonSends(who: Signed): void {
  // A staff member with stored grants carries a list of staff permissions too, so the list
  // does not tell a key from a person: how the caller signed in does (apps/api session).
  if (who.authKind === "staff_api_key") throw new ForbiddenError("staff.key_cannot_email");
}

/** An organisation staff may manage: any live one. */
export async function staffOrg(d: AccountsDeps, orgId: string): Promise<OrgRow> {
  const org = isUuid(orgId) ? await store.org(d.db, orgId) : null;
  if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
  return org;
}
