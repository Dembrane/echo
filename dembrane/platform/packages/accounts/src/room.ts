import { deriveWorkspaceRole, workspaceReach } from "@dembrane/access";
import { sendEmail, subjectOf } from "@dembrane/account";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  newId,
} from "@dembrane/core";
import { requireAccountConfirmation, type Signed } from "@dembrane/http";
import { localeOfEmail } from "@dembrane/i18n";
import {
  assertMayNameSigner,
  bringsInNewPeople,
  customerOrg,
  myRoomRow,
  type RoomAccess,
  roomOrg,
  runsAccount,
  staffOrg,
  verifiedEmail,
  waitingToSign,
} from "./access";
import {
  type AddRoomPersonRequestT,
  HintLabel,
  RoomLabel,
  type RoomLabelT,
  type RoomPageT,
  type RoomPersonT,
} from "./contract";
import { dpaOf, SIGNER_LIMIT, setSigner } from "./customer";
import { type AccountsDeps, type Conn, isUuid, type Tx } from "./deps";
import { emit } from "./events";
import { joinByInvite, nameNewcomer, roomInviteToken, sameToken, splitName } from "./invite";
import { accountPageUrl } from "./jobs";
import { orgLanguage } from "./recipients";
import {
  type DocumentRow,
  type OrgRow,
  type RoomPersonRow,
  roleLabels,
  type SignatureRow,
  store,
} from "./storage";
import { iso } from "./views";

/**
 * The data room: the colleagues an organisation brings in to decide on an offer with it.
 * Who runs the account (owner, admin, Billing) is in by their role; a member brought in
 * reads the offer and the DPA (access.ts); someone new is invited as a plain member, by an
 * owner or admin only. Each person carries labels saying what they do in the decision,
 * which they may change themselves. Nobody takes a seat: seats
 * come from direct workspace rows, and the room makes none.
 */

/** Each addition may send an invitation, so ten an hour per organisation, as signer namings. */
const ROOM_LIMIT = { name: "account_room", capacity: 10, windowSeconds: 3600 };

/** Labels in the order the contract lists them, each once. */
const inOrder = (labels: readonly string[]): RoomLabelT[] =>
  RoomLabel.options.filter((l) => labels.includes(l));
const hintsInOrder = (labels: readonly string[]) =>
  HintLabel.options.filter((l) => labels.includes(l));

type Member = Awaited<ReturnType<typeof store.members>>[number];
type RoomRow = Awaited<ReturnType<typeof store.roomPeople>>[number];

/** The active member a room row is about: by app user, or by address on a row without one. */
function memberOf(members: readonly Member[], row: RoomPersonRow): Member | null {
  return (
    members.find(
      (m) =>
        (row.appUserId && m.appUserId === row.appUserId) ||
        (!row.appUserId && m.verified && m.email?.toLowerCase() === row.email),
    ) ?? null
  );
}

/**
 * Who changes what someone in the room does, or takes them out: those who run the account
 * (owners, admins, Billing), for anyone; a room member, only for the people they invited.
 */
const managesPerson = (access: RoomAccess, row: RoomPersonRow | null, who: Signed) =>
  access.via === "account" || (row?.invitedBy != null && row.invitedBy === who.appUserId);

/** Recheck access after taking the same organisation lock as grants and removals. */
async function roomWriter(d: AccountsDeps, tx: Tx, who: Signed, orgId: string) {
  await store.lockOrg(tx, orgId);
  const org = await store.org(tx, orgId);
  const members = await store.members(tx, orgId);
  const actor = members.find(
    (m) => m.appUserId === who.appUserId && m.directusUserId === who.directusUserId,
  );
  if (!org || org.deleted_at || !actor || !who.appUserId || who.authKind === "staff_api_key")
    throw new NotFoundError("organisation.not_found");
  const me = await store.identity(tx, who.directusUserId);
  if (!me?.verified || !me.email) throw new NotFoundError("room.person_not_found");
  const byRole = runsAccount(actor.role);
  const row = byRole
    ? await store.labelsForRole(tx, orgId, who.appUserId, me.email.toLowerCase(), d.now())
    : await store.roomPersonOf(tx, orgId, who.appUserId);
  if (!byRole && !row?.accessGrantedAt) throw new NotFoundError("room.person_not_found");
  const access: RoomAccess = byRole
    ? { org, via: "account", row: null, role: actor.role, email: me.email.toLowerCase() }
    : { org, via: "room", row, role: null, email: me.email.toLowerCase() };
  return { access, members, me, row };
}

/** Analytics failures after commit must not turn a successful write into a failed request. */
async function track(
  d: AccountsDeps,
  who: Signed,
  event: string,
  properties: Record<string, unknown>,
) {
  try {
    await d.capture?.(who.directusUserId, event, properties);
  } catch {
    d.logger.warn({ event }, "room analytics unavailable");
  }
}

/** What a change of labels adds and removes, and whether the own words changed. */
function labelChange(
  before: { labels: readonly string[]; other: string | null } | null,
  labels: RoomLabelT[],
  other: string | null,
) {
  const was = inOrder(before?.labels ?? []);
  const added = labels.filter((l) => !was.includes(l));
  const removed = was.filter((l) => !labels.includes(l));
  const otherChanged = (before?.other ?? null) !== other;
  return {
    detail: { labels, added, removed, other_changed: otherChanged },
    changed: added.length > 0 || removed.length > 0 || otherChanged,
  };
}

/**
 * A change of what someone in the room does, after the first-visit answer: on the timeline
 * (room.labels_changed) in the caller's transaction, and in PostHog once it commits, as
 * `server_room_labels_changed`. `own`: they changed their own.
 */
async function emitLabelsChanged(
  d: AccountsDeps,
  tx: Tx,
  orgId: string,
  who: Signed,
  personId: string,
  change: ReturnType<typeof labelChange>,
  own: boolean,
) {
  await emit(d, tx, {
    orgId,
    actor: { kind: "customer", userId: who.directusUserId },
    type: "room.labels_changed",
    subject: { type: "room_person", id: personId },
    detail: { ...change.detail, own },
  });
}

/** Only counts leave the service. The actual changes are on the staff timeline. */
function changeCounts({ detail }: ReturnType<typeof labelChange>) {
  return {
    added_count: detail.added.length,
    removed_count: detail.removed.length,
    other_changed: detail.other_changed,
  };
}

// ── who signs ───────────────────────────────────────────────────────────

type Signers = RoomPageT["signers"];

/** Room markers are remaining duties. The signed copy records who actually signed. */
function roomSigners(
  docs: readonly DocumentRow[],
  sigs: readonly SignatureRow[],
  now: Date,
): Signers {
  const waiting = ["sent", "viewed"];
  const offer =
    docs.find((doc) => doc.kind === "offer" && [...waiting, "signed"].includes(doc.status)) ?? null;
  const signer = (doc: DocumentRow | null) => {
    if (
      !doc?.signerEmail ||
      !waitingToSign(doc, now) ||
      sigs.some((sig) => sig.documentId === doc.id && sig.slot === "customer")
    )
      return null;
    return { document_id: doc.id, email: doc.signerEmail.toLowerCase(), name: doc.signerName };
  };
  return { offer: signer(offer), dpa: signer(offer ? dpaOf(docs, offer, waiting) : null) };
}

// ── the people ──────────────────────────────────────────────────────────

/** Who is looking, to say what they may do to each person; null on the staff side. */
type Viewer = { who: Signed; access: RoomAccess } | null;

/**
 * Everyone the room knows, as those who run the account see them: every member (by role,
 * by invitation or not in the room) and everyone invited who has not accepted yet. A row
 * whose person left the organisation, or whose invitation lapsed, shows nobody. Each says
 * whether the viewer may take them out (only someone in by invitation, never themselves:
 * removeRoomPerson) or change what they do (anyone in the room: addRoomPerson, by
 * managesPerson; their own labels, answerRoomLabels); both false on the staff side.
 */
async function roomPeople(
  d: AccountsDeps,
  orgId: string,
  signers: Signers,
  viewer: Viewer,
  c: Conn = d.db,
): Promise<RoomPersonT[]> {
  const now = d.now();
  const [members, rows] = await Promise.all([store.members(c, orgId), store.roomPeople(c, orgId)]);
  const view = (
    r: RoomRow | null,
    who: {
      appUserId: string | null;
      name: string;
      email: string;
      role: RoomPersonT["org_role"];
      room: RoomPersonT["room"];
    },
  ): RoomPersonT => {
    const manages = viewer !== null && managesPerson(viewer.access, r?.row ?? null, viewer.who);
    const self = who.appUserId !== null && who.appUserId === viewer?.who.appUserId;
    return {
      id: r?.row.id ?? null,
      app_user_id: who.appUserId,
      name: who.name,
      email: who.email,
      org_role: who.role,
      room: who.room,
      status: who.role && (who.room !== "by_invite" || r?.accepted) ? "member" : "invited",
      labels: inOrder(r?.row.labels ?? []),
      other: r?.row.other ?? null,
      labels_answered_at: iso(r?.row.labelsAnsweredAt),
      invited_by: r?.row.invitedBy
        ? { app_user_id: r.row.invitedBy, name: r.inviterName ?? "" }
        : null,
      invited_at: iso(r?.row.accessGrantedAt),
      signs: (["offer", "dpa"] as const).filter((k) => signers[k]?.email === who.email),
      may_remove: manages && who.room === "by_invite" && !self,
      may_relabel: who.room !== "none" && (manages || self),
    };
  };
  const people: RoomPersonT[] = [];
  const invited = (r: RoomRow) => r.unclaimedUntil && Date.parse(r.unclaimedUntil) > now.getTime();
  const seen = new Set<string>();
  for (const m of members) {
    if (!m.verified || !m.email) continue;
    const email = m.email.toLowerCase();
    const r =
      rows.find(
        (x) =>
          (x.accepted || invited(x) || (x.unclaimedUntil && runsAccount(m.role))) &&
          memberOf([m], x.row) !== null,
      ) ?? null;
    if (r) seen.add(r.row.id);
    const role = m.role as NonNullable<RoomPersonT["org_role"]>;
    const room = runsAccount(role) ? "by_role" : r?.row.accessGrantedAt ? "by_invite" : "none";
    const profile = r && room === "by_role" ? { ...r, row: roleLabels(r, now) } : r;
    people.push(
      view(profile, { appUserId: m.appUserId, name: m.name || email, email, role, room }),
    );
  }
  for (const r of rows)
    if (!seen.has(r.row.id) && r.row.accessGrantedAt && invited(r))
      people.push(
        view(r, {
          // Until they accept, nothing says whether the address has an account, or whose:
          // no app user and the name the inviter typed.
          appUserId: null,
          name: r.row.name,
          email: r.row.email,
          role: null,
          room: "by_invite",
        }),
      );
  return people;
}

/** Someone else brought them in and they have not said yet whether the labels are right. */
const asksLabels = (row: RoomPersonRow | null, appUserId: string | null) =>
  Boolean(row?.invitedBy && row.invitedBy !== appUserId && !row.labelsAnsweredAt);

async function roomPage(
  d: AccountsDeps,
  org: OrgRow,
  viewer: { who: Signed; access: RoomAccess; row: RoomPersonRow | null } | null,
): Promise<RoomPageT> {
  const [docs, sigs, hints] = await Promise.all([
    store.documents(d.db, org.id),
    store.signatures(d.db, org.id),
    store.dismissedHints(d.db, org.id),
  ]);
  const signers = roomSigners(docs, sigs, d.now());
  const all = await roomPeople(
    d,
    org.id,
    signers,
    viewer ? { who: viewer.who, access: viewer.access } : null,
  );
  const room = viewer?.access.via === "room";
  const myRole = all.find((p) => viewer && p.app_user_id === viewer.who.appUserId)?.org_role;
  return {
    // A room member sees the room's people; who runs the account sees every member, to bring them in.
    people: room ? all.filter((p) => p.room !== "none") : all,
    signers,
    dismissed_hints: hintsInOrder(hints),
    me: viewer
      ? {
          app_user_id: viewer.who.appUserId as string,
          room: room ? "by_invite" : "by_role",
          may_dismiss_hints: !room,
          may_invite_new: bringsInNewPeople(myRole),
          ...(bringsInNewPeople(myRole) && {
            workspaces_reached: await newcomerReach(d.db, org.id),
          }),
          labels_question: asksLabels(viewer.row, viewer.who.appUserId),
        }
      : null,
  };
}

export async function readRoom(d: AccountsDeps, who: Signed, orgId: string) {
  const access = await roomOrg(d, who, orgId);
  return roomPage(d, access.org, { who, access, row: await myRoomRow(d, who, access) });
}

/** The staff side reads the room as an admin would, with no `me`. */
export async function staffRoom(d: AccountsDeps, orgId: string) {
  return roomPage(d, await staffOrg(d, orgId), null);
}

/** One person as the listing shows them to the viewer, after a change. */
async function personOf(
  d: AccountsDeps,
  orgId: string,
  email: string,
  viewer: Viewer,
  tx: Tx,
): Promise<RoomPersonT> {
  const [docs, sigs] = await Promise.all([store.documents(tx, orgId), store.signatures(tx, orgId)]);
  const person = (await roomPeople(d, orgId, roomSigners(docs, sigs, d.now()), viewer, tx)).find(
    (p) => p.email === email,
  );
  if (!person) throw new NotFoundError("room.person_not_found");
  return person;
}

// ── adding someone ──────────────────────────────────────────────────────

/**
 * How many workspaces someone new reaches as a plain member on accepting: those every
 * member joins (inherit_organisation_members), with their projects and transcripts; the
 * answer says so to the owner or admin inviting. Counted for a new member whoever the
 * address belongs to, so the answer never tells an address with an account from one without.
 */
async function newcomerReach(tx: Conn, orgId: string): Promise<number> {
  return (await store.orgWorkspaces(tx, orgId)).filter(
    (ws) => deriveWorkspaceRole(workspaceReach(ws), "member", "") !== null,
  ).length;
}

/** The invitation email: in their own language when they have an account, else the organisation's. */
async function emailInvite(
  d: AccountsDeps,
  tx: Tx,
  org: OrgRow,
  inviter: { name: string | null } | null,
  row: RoomPersonRow,
  roomUrl: string,
) {
  if (!row.accessGrantedAt) throw new NotFoundError("room.person_not_found");
  const to = row.email;
  const grant = await store.roomGrant(tx, row);
  const language =
    (await localeOfEmail(tx, to).catch(() => null)) ?? (await orgLanguage(tx, org.id));
  const data = {
    inviter_name: inviter?.name || org.name,
    ...(grant ? { expires_at: grant.expires_at } : { added: "yes" }),
    org_name: org.name,
    room_url: roomUrl,
  };
  await d.jobs.enqueue(
    sendEmail,
    {
      language,
      to,
      subject: subjectOf({ template: "account_room_invite", data }, language) ?? "",
      template: "account_room_invite",
      delivery: {
        kind: "room",
        orgId: org.id,
        subjectId: row.id,
        issuedAt: row.accessGrantedAt.toISOString(),
      },
      data,
      context: `account room invite ${org.id}`,
    },
    { tx },
  );
}

const roomJoinUrl = (dashboardUrl: string, orgId: string, token: string) =>
  `${accountPageUrl(dashboardUrl, orgId)}/join?invite=${token}`;

/**
 * Adds a person, or changes what someone already in the room does, in this order:
 * - an owner, admin or Billing member, or someone in the room already or invited and not
 *   yet accepted: labels only, nothing sent (`updated`), if the caller manages them
 *   (managesPerson), else 403;
 * - a member: room access and labels at once, an email linking the account (`added`);
 * - anyone else, by an owner or admin only (else 403): a pending invitation as a plain
 *   member, 30 days, and an email with the link to their invitation page (`invited`).
 * The route refuses a staff key before it reads the body: it never emails a customer.
 */
export async function addRoomPerson(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  input: AddRoomPersonRequestT,
) {
  const original = await roomOrg(d, who, orgId);
  if (input.signing) assertMayNameSigner(original.role);
  if (!input.labels_only || input.signing) requireAccountConfirmation(who);
  if (input.signing) {
    // The limiter uses its own connection. Never hold the org lock while waiting for it.
    for (const _ of input.signing.documents) await d.limiter.check(SIGNER_LIMIT, orgId);
  }
  const email = input.email.trim().toLowerCase();
  const labels = inOrder(input.labels);
  const { other, labels_only: edit } = input;
  if (!edit) await d.limiter.check(ROOM_LIMIT, orgId);
  const result = await d.db.transaction(async (tx) => {
    const { access, members, me } = await roomWriter(d, tx, who, orgId);
    if (!edit || input.signing) requireAccountConfirmation(who);
    const { org } = access;
    const now = d.now();
    const member = members.find((m) => m.verified && m.email?.toLowerCase() === email);
    if (me.email.toLowerCase() === email || member?.appUserId === who.appUserId)
      throw new BadRequestError("invite.self");
    const profile =
      member && runsAccount(member.role)
        ? await store.labelsForRole(tx, orgId, member.appUserId, email, now)
        : member
          ? await store.roomPersonOf(tx, orgId, member.appUserId)
          : null;
    const row = profile ?? (await store.roomPersonByEmail(tx, orgId, email));
    if (row?.appUserId && row.appUserId !== member?.appUserId)
      throw new NotFoundError("room.person_not_found");
    if (member && runsAccount(member.role) && row && !profile)
      throw new NotFoundError("room.person_not_found");
    const grant = row && !profile ? await store.roomGrant(tx, row) : null;
    const pending = grant && !grant.accepted_at && Date.parse(grant.expires_at) > now.getTime();
    const inRoom =
      (member && runsAccount(member.role)) || (row?.accessGrantedAt && (profile || pending));
    if (
      edit &&
      (!inRoom ||
        edit.person_id !== (row?.id ?? null) ||
        edit.app_user_id !== (member?.appUserId ?? null))
    )
      throw new NotFoundError("room.person_not_found");
    const expected = input.expected_person;
    if (
      expected &&
      ((expected.person_id && !inRoom) ||
        expected.person_id !== (row?.id ?? null) ||
        expected.app_user_id !== (member?.appUserId ?? null))
    )
      throw new NotFoundError("room.person_not_found");
    if (input.signing) {
      assertMayNameSigner(access.role);
      for (const doc of input.signing.documents) {
        await setSigner(
          d,
          who,
          org,
          doc.document_id,
          { email, name: input.name, role: input.signing.role, expected_named_at: doc.named_at },
          { actor: { kind: "customer", userId: who.directusUserId }, tx, kind: doc.kind },
        );
      }
    }
    const id = row?.id ?? newId();
    const person = () => personOf(d, orgId, email, { who, access }, tx);
    if (inRoom) {
      if (!managesPerson(access, row, who)) throw new ForbiddenError("room.manage_forbidden");
      const change = labelChange(row, labels, other);
      if (row) {
        if (change.changed)
          await store.updateRoomPerson(tx, id, {
            labels,
            other,
            updatedAt: now,
            ...(member && runsAccount(member.role) && { appUserId: member.appUserId }),
          });
      } else if (
        !(await store.insertRoomPerson(tx, {
          id,
          orgId,
          email,
          appUserId: member?.appUserId ?? null,
          name: input.name,
          labels,
          other,
          invitedBy: who.appUserId ?? null,
          createdAt: now,
          updatedAt: now,
        }))
      )
        throw new NotFoundError("room.person_not_found");
      if (change.changed) await emitLabelsChanged(d, tx, orgId, who, id, change, false);
      return {
        response: {
          status: "updated" as const,
          person: await person(),
          email_sent: false,
          workspaces_reached: null,
        },
        change,
      };
    }

    if (!member && !bringsInNewPeople(access.role))
      throw new ForbiddenError("room.new_person_admins_only");
    const workspaces = member ? null : await newcomerReach(tx, orgId);
    const granted = {
      // Only bind an account once the address has been verified on acceptance.
      appUserId: member?.appUserId ?? null,
      name: input.name,
      labels,
      other,
      accessGrantedAt: now,
      invitedBy: who.appUserId ?? null,
      labelsAnsweredAt: null,
      updatedAt: now,
    };
    const made = member
      ? null
      : await store.inviteToOrg(tx, {
          id: newId(),
          orgId,
          email,
          purpose: "room",
          invitedBy: who.appUserId ?? null,
          now,
        });
    if (!member && !made) throw new NotFoundError("room.person_not_found");
    if (row) await store.updateRoomPerson(tx, id, { ...granted, orgInviteId: made });
    else if (
      !(await store.insertRoomPerson(tx, {
        id,
        orgId,
        email,
        createdAt: now,
        ...granted,
        orgInviteId: made,
      }))
    )
      throw new NotFoundError("room.person_not_found");
    const fresh = (await store.roomPerson(tx, orgId, id)) as RoomPersonRow;
    const token = roomInviteToken(d.settings.inviteSecret, fresh) as string;
    await emailInvite(
      d,
      tx,
      org,
      me,
      fresh,
      member
        ? accountPageUrl(d.settings.dashboardUrl, orgId)
        : roomJoinUrl(d.settings.dashboardUrl, orgId, token),
    );
    await emit(d, tx, {
      orgId,
      actor: { kind: "customer", userId: who.directusUserId },
      type: member ? "room.person_added" : "room.person_invited",
      subject: { type: "room_person", id },
      detail: { labels, has_other: other !== null },
    });
    return {
      response: {
        status: member ? ("added" as const) : ("invited" as const),
        person: await person(),
        email_sent: true,
        workspaces_reached: workspaces,
      },
      change: null,
    };
  });
  const { response, change } = result;
  const ids = { org_id: orgId, person_id: response.person.id };
  if (change?.changed)
    await track(d, who, "server_room_labels_changed", {
      ...ids,
      ...changeCounts(change),
      own: false,
    });
  if (!change)
    await track(d, who, "server_room_person_invited", {
      ...ids,
      label_count: labels.length,
      has_other: other !== null,
      existing_member: response.status === "added",
    });
  return response;
}

// ── taking someone out ──────────────────────────────────────────────────

/** End only the room relationship. A removal must never create a new Billing grant. */
export async function removeRoomPerson(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  personId: string,
) {
  await roomOrg(d, who, orgId);
  const result = await d.db.transaction(async (tx) => {
    const { access, members } = await roomWriter(d, tx, who, orgId);
    const row = isUuid(personId) ? await store.roomPerson(tx, orgId, personId) : null;
    if (!row) throw new NotFoundError("room.person_not_found");
    const member = memberOf(members, row);
    if (member && runsAccount(member.role)) throw new ConflictError("room.in_by_role");
    if (!row.accessGrantedAt) throw new NotFoundError("room.person_not_found");
    if (member?.appUserId === who.appUserId || !managesPerson(access, row, who))
      throw new ForbiddenError("room.remove_forbidden");
    const now = d.now();
    const withdrawn = row.orgInviteId
      ? await store.withdrawGrants(tx, orgId, row.email, { roomId: row.orgInviteId }, now)
      : [];
    await store.deleteRoomPerson(tx, row.id);
    await emit(d, tx, {
      orgId,
      actor: { kind: "customer", userId: who.directusUserId },
      type: "room.person_removed",
      subject: { type: "room_person", id: row.id },
      detail: { accepted: Boolean(member), withdrawn_invite_ids: withdrawn },
    });
    return { by: access.role ?? "inviter", accepted: Boolean(member) };
  });
  await track(d, who, "server_room_person_removed", {
    org_id: orgId,
    person_id: personId,
    ...result,
  });
  return {
    status: "removed" as const,
    membership: result.accepted ? ("kept" as const) : ("withdrawn" as const),
  };
}

// ── their own labels ────────────────────────────────────────────────────

/**
 * Anyone in the room says what they do themselves, at any time: the answer to "is this
 * what you do?", asked once of someone brought in by someone else (room.labels_answered;
 * confirming the labels as they are is an answer and no correction), or a change later,
 * recorded as any change of labels (room.labels_changed). Either answers the question.
 * Someone in by their role with no labels yet gets their row here. Taking yourself out is
 * not done here: that is for whoever runs the account or invited you.
 */
export async function answerRoomLabels(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  input: { labels: readonly RoomLabelT[]; other: string | null },
) {
  await roomOrg(d, who, orgId);
  const labels = inOrder(input.labels);
  const { asked, change, person } = await d.db.transaction(async (tx) => {
    const { access, row, me } = await roomWriter(d, tx, who, orgId);
    const email = me.email.toLowerCase();
    const asked = asksLabels(row, who.appUserId);
    const change = labelChange(row, labels, input.other);
    const now = d.now();
    const id = row?.id ?? newId();
    const patch = {
      labels,
      other: input.other,
      appUserId: who.appUserId,
      labelsAnsweredAt: row?.labelsAnsweredAt ?? now,
      updatedAt: now,
    };
    if (row) {
      if (change.changed || !row.labelsAnsweredAt) await store.updateRoomPerson(tx, id, patch);
    } else if (
      !(await store.insertRoomPerson(tx, {
        id,
        orgId,
        email,
        name: me.name || email,
        ...patch,
        invitedBy: null,
        createdAt: now,
      }))
    ) {
      // An address can have been reassigned. Never adopt another account's bound row.
      throw new NotFoundError("room.person_not_found");
    }
    if (asked)
      await emit(d, tx, {
        orgId,
        actor: { kind: "customer", userId: who.directusUserId },
        type: "room.labels_answered",
        subject: { type: "room_person", id },
        detail: change.detail,
      });
    else if (change.changed) await emitLabelsChanged(d, tx, orgId, who, id, change, true);
    return { asked, change, person: await personOf(d, orgId, email, { who, access }, tx) };
  });
  if (change.changed)
    await track(d, who, asked ? "server_room_labels_corrected" : "server_room_labels_changed", {
      org_id: orgId,
      person_id: person.id,
      ...changeCounts(change),
      own: true,
    });
  return person;
}

// ── hints ───────────────────────────────────────────────────────────────

/** Waves away the hint about a label nobody holds, for the organisation. Twice is once. */
export async function dismissRoomHint(d: AccountsDeps, who: Signed, orgId: string, label: string) {
  const org = await customerOrg(d, who, orgId, "account:read");
  await d.db.transaction(async (tx) => {
    const { access } = await roomWriter(d, tx, who, orgId);
    if (access.via !== "account") throw new ForbiddenError("organisation.no_access");
    const made = await store.dismissHint(tx, {
      orgId: org.id,
      label,
      dismissedBy: who.appUserId ?? null,
      now: d.now(),
    });
    if (made)
      await emit(d, tx, {
        orgId: org.id,
        actor: { kind: "customer", userId: who.directusUserId },
        type: "room.hint_dismissed",
        detail: { label },
      });
  });
  return { dismissed_hints: hintsInOrder(await store.dismissedHints(d.db, org.id)) };
}

// ── the invitation ──────────────────────────────────────────────────────

/** The room row a valid token names; anything else reads as not found. */
async function invitedRow(d: AccountsDeps, c: Conn, orgId: string, token: string) {
  const org = isUuid(orgId) ? await store.org(c, orgId) : null;
  if (!org || org.deleted_at) throw new NotFoundError("invite.not_found");
  const hit = (await store.roomPeople(c, org.id)).find((r) => {
    const expected = roomInviteToken(d.settings.inviteSecret, r.row);
    return expected !== null && sameToken(expected, token);
  });
  if (!hit?.row.orgInviteId || !(await store.roomRecipientMatches(c, hit.row)))
    throw new NotFoundError("invite.not_found");
  return { org, hit };
}

/** What the invitation page shows before anyone signs in. */
export async function roomInvite(
  d: AccountsDeps,
  orgId: string,
  token: string,
  who: Signed | null = null,
) {
  const { org, hit } = await invitedRow(d, d.db, orgId, token);
  const { row } = hit;
  const grant = await store.roomGrant(d.db, row);
  if (!grant) return { status: "closed" as const };
  const viewer = who && { for_viewer: (await verifiedEmail(d, who)) === row.email };
  if (grant.accepted_at) {
    const member = memberOf(await store.members(d.db, org.id), row);
    if (!row.appUserId || !member) return { status: "closed" as const };
    return {
      status: "accepted" as const,
      ...(who && { for_viewer: viewer?.for_viewer === true && member.appUserId === who.appUserId }),
    };
  }
  if (Date.parse(grant.expires_at) <= d.now().getTime()) return { status: "expired" as const };
  return {
    organisation: { name: org.name },
    inviter: hit.inviterName ? { name: hit.inviterName } : null,
    person: { email: row.email, ...splitName(row.name) },
    // Older dashboards still require these keys. Never send anyone's actual labels.
    labels: [],
    other: null,
    status: "open" as const,
    expires_at: new Date(grant.expires_at).toISOString(),
    ...viewer,
    has_account: (await store.appUserByEmail(d.db, row.email)) !== null,
  };
}

/**
 * After the code sign-in: the verified address must be the one invited. Someone new keeps
 * the name they confirmed. Only the exact room grant can create membership here.
 */
export async function acceptRoomInvite(
  d: AccountsDeps,
  who: Signed,
  orgId: string,
  body: { invite: string; first_name: string; last_name: string | null },
) {
  if (!isUuid(orgId)) throw new NotFoundError("invite.not_found");
  const joined = await d.db.transaction(async (tx) => {
    await store.lockOrg(tx, orgId);
    const { hit } = await invitedRow(d, tx, orgId, body.invite);
    const { row } = hit;
    const me = await store.identity(tx, who.directusUserId);
    if (who.authKind === "staff_api_key" || !me?.verified || me.email.toLowerCase() !== row.email)
      throw new ForbiddenError("invite.not_for_you");
    const grant = await store.roomGrant(tx, row);
    if (!grant) throw new NotFoundError("invite.not_found");
    if (grant.accepted_at) {
      const account = await store.appUserByDirectusId(tx, who.directusUserId);
      const member = memberOf(await store.members(tx, orgId), row);
      if (!row.appUserId || !member || member.appUserId !== account?.id)
        throw new NotFoundError("invite.not_found");
      return null;
    }
    const now = d.now();
    if (Date.parse(grant.expires_at) <= now.getTime()) throw new NotFoundError("invite.not_found");
    await nameNewcomer(tx, who, body, now);
    const appUserId = await joinByInvite(
      tx,
      orgId,
      { directusUserId: who.directusUserId, email: row.email },
      now,
      { roomId: grant.id },
    );
    if (!appUserId || (row.appUserId && row.appUserId !== appUserId))
      throw new NotFoundError("invite.not_found");
    await store.updateRoomPerson(tx, row.id, { appUserId, updatedAt: now });
    await emit(d, tx, {
      orgId,
      actor: { kind: "customer", userId: who.directusUserId },
      type: "room.invite_accepted",
      subject: { type: "room_person", id: row.id },
    });
    return row.id;
  });
  if (joined)
    await track(d, who, "server_room_invite_accepted", {
      org_id: orgId,
      person_id: joined,
    });
  return { org_id: orgId };
}
