import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { newId, PlatformError } from "@dembrane/core";
import { schema } from "@dembrane/db";
import { and, eq } from "drizzle-orm";
import * as K from "../src/contract";
import { ensureUser } from "../src/prospect";
import { accountsRoutes } from "../src/routes";
import { store } from "../src/storage";
import { admin, call, dropDatabase, pngB64, type World, world } from "./helpers";

// Only another live document can keep a conditional Billing invitation after replacement.
// A room or Members invitation stands on its own. Signing alone never joins the organisation.
// Someone who explicitly accepted Billing keeps that role after replacement.
// Every path that changes who signs goes through setSigner and unsetSigner, so each is
// checked here: the customer's naming, their "I sign" answer, the staff route, an offer sent
// with its signer, a draft's signer, and taking someone out of the room. Needs a scratch
// Postgres (TEST_DATABASE_ADMIN_URL).
const run = admin ? describe : describe.skip;
const DB = `accounts_signer_invitation_${process.pid}`;

run("a replaced signer's invitation", () => {
  setDefaultTimeout(60_000);
  let w: World;
  const C = () => `/api/v2/orgs/${w.orgId}/account`;
  const S = () => `/api/v2/admin/accounts/${w.orgId}`;
  let n = 0;
  /** A fresh address with no account, so only an invitation or a naming gives it a code. */
  const fresh = (who: string) => `${who}-${++n}@testdorp.example`;
  const person = (email: string) => ({ name: email.split("@")[0] as string, email, role: null });

  const offer = (over: Record<string, unknown> = {}) => ({
    template: "subscription",
    language: "nl",
    offer_name: "Gemeente Testdorp",
    person_name: "Anna",
    reference: `OFFER-SIGNER-INVITE-${++n}`,
    items: [{ description: "Licentie", quantity: 12, unit_price_cents: 8600, vat_rate_bps: 2100 }],
    ...over,
  });
  const pushed = async (over: Record<string, unknown> = {}) => {
    const r = await call(w, "POST", `${S()}/offers`, "staff", offer(over));
    expect(r.status).toBe(201);
    return K.PushOfferResponse.parse(r.data).document;
  };
  /** The customer's admin names someone (the documents route). */
  const customerNames = async (docId: string, email: string) => {
    const r = await call(w, "POST", `${C()}/documents/${docId}/signer`, "admin", person(email));
    expect(r.status).toBe(200);
  };
  /** Staff name someone (the staff route). */
  const staffNames = async (docId: string, email: string) => {
    const r = await call(w, "POST", `${S()}/documents/${docId}/signer`, "staff", person(email));
    expect(r.status).toBe(200);
  };
  const whoSignsTask = async (docId: string) =>
    (await store.tasks(w.db, w.orgId)).find(
      (t) => t.code === "who_signs" && t.documentId === docId,
    );
  /** The newest DPA waiting for a signature: read right after the offer it came with. */
  const waitingDpa = async () =>
    (await store.documents(w.db, w.orgId))
      .filter((x) => x.kind === "dpa" && ["sent", "viewed"].includes(x.status))
      .at(-1);
  const addToRoom = async (email: string) => {
    const r = await call(w, "POST", `${C()}/room/people`, "admin", {
      email,
      name: "Kamer Lid",
      labels: ["it_security"],
      other: null,
    });
    expect(r.status).toBeLessThan(300);
    return (await store.roomPersonByEmail(w.db, w.orgId, email))?.id as string;
  };
  const takeOutOfRoom = async (id: string) => {
    const r = await call(w, "POST", `${C()}/room/people/${id}/remove`, "admin", {});
    expect(r.status).toBeLessThan(300);
  };

  const pending = async (email: string) =>
    (await store.pendingOrgInvites(w.db, w.orgId, w.clock.now, email))[0] ?? null;
  const mayGetCode = (email: string) => store.mayReceiveCode(w.db, email, w.clock.now);
  /** The invitation token in the newest signing email to `email`. */
  const lastToken = (email: string) => {
    const mail = w.jobs
      .of("account.send-email")
      .filter((m) => (m as { to?: string }).to === email)
      .at(-1) as { data: { sign_url: string } } | undefined;
    return mail ? (new URL(mail.data.sign_url).searchParams.get("invite") as string) : null;
  };
  const linkStatus = async (docId: string, token: string) =>
    (await call(w, "GET", `${C()}/documents/${docId}/invite?invite=${token}`, null)).status;
  const signerEvents = async (docId: string) =>
    (await store.events(w.db, w.orgId)).filter(
      (e) => e.subjectId === docId && e.type.startsWith("document.signer_"),
    );

  /** The address no longer comes in: no invitation waiting, its old link refused, no code. */
  async function shutOut(email: string, docId: string, token: string) {
    expect(await pending(email)).toBeNull();
    expect(await linkStatus(docId, token)).toBe(404);
    expect(await mayGetCode(email)).toBe(false);
  }
  /** The address is named and invited: an invitation waits, its link opens, it gets a code. */
  async function standing(email: string, docId: string) {
    expect((await pending(email))?.role).toBe("billing");
    expect(await linkStatus(docId, lastToken(email) as string)).toBe(200);
    expect(await mayGetCode(email)).toBe(true);
  }

  /** Someone with a verified account and no membership, signed in as "late". */
  async function signedIn(email: string) {
    const u = await w.db.transaction((tx) =>
      ensureUser(tx, { email, name: "Late Signer", passwordHash: null, nowIso: iso(w) }),
    );
    await w.db
      .update(schema.auth_user)
      .set({ emailVerified: true })
      .where(eq(schema.auth_user.id, u.userId));
    (w.people as Record<string, unknown>).late = {
      appUserId: u.appUserId,
      directusUserId: u.userId,
      isStaff: false,
      email,
    };
    return email;
  }
  const iso = (x: World) => x.clock.now.toISOString();

  /** Fills and signs a document as `as`, from the document as they see it. */
  async function sign(
    docId: string,
    as: keyof World["people"],
    name: string,
    acceptBilling?: string,
  ) {
    const detail = K.DocumentDetail.parse(
      (await call(w, "GET", `${C()}/documents/${docId}`, as)).data,
    );
    const values: Record<string, string | boolean> = {};
    for (const f of detail.fields) {
      if (f.kind === "name") values[f.id] = name;
      else if (f.kind === "role") values[f.id] = "Wethouder";
      else if (f.kind === "date") values[f.id] = iso(w).slice(0, 10).split("-").reverse().join("-");
      else if (f.kind === "checkbox") values[f.id] = true;
      else if (f.kind === "text" && f.key !== "po_number")
        values[f.id] = f.key === "organisation" ? "Testdorp" : "n/a";
    }
    return call(w, "POST", `${C()}/documents/${docId}/sign`, as, {
      ...(acceptBilling && { accept_billing_invite: acceptBilling }),
      sha256: detail.sha256,
      values,
      signature: { png_base64: pngB64(), method: "drawn" },
      initials: null,
      dpa_authorised: true,
      confirmation_text: (detail.confirmation?.dpa_authorised ?? "")
        .replace("{name}", name)
        .replace("{role}", "Wethouder")
        .replace("{organisation}", "Testdorp"),
    });
  }

  beforeAll(async () => {
    w = await world(DB, accountsRoutes);
    w.app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ detail: err.details ?? err.message, code: err.code }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
  });
  // An hour on each time, so the customer's namings per hour never run out.
  beforeEach(() => {
    w.clock.now = new Date(w.clock.now.getTime() + 3_700_000);
  });
  afterAll(async () => {
    await w?.close();
    await dropDatabase(DB);
  });

  test("a stale browser can read and label but cannot sign, name a signer or share the room", async () => {
    const offer = await pushed();
    const task = await whoSignsTask(offer.id);
    const email = fresh("shared");
    const invited = person(email);
    const admin = w.people.admin;
    w.people.admin = { ...admin, accountConfirmedUntil: Date.now() - 1 };
    const people = `${C()}/room/people`;
    const doc = `${C()}/documents/${offer.id}`;
    const post = (path: string, body: unknown) => call(w, "POST", path, "admin", body);
    try {
      expect((await call(w, "GET", doc, "admin")).status).toBe(200);
      expect(
        (await post(`${C()}/room/me/labels`, { labels: ["privacy_ai"], other: null })).status,
      ).toBe(200);
      const messages = w.jobs.of("account.send-email").length;
      const share = { email, name: invited.name, labels: [], other: null };
      for (const result of [
        await sign(offer.id, "admin", "Anna"),
        await post(`${doc}/signer`, invited),
        await post(`${C()}/tasks/${task?.id}/who-signs`, {
          offer_signer: invited,
          dpa_same: true,
          dpa_signer: null,
          dpia: false,
        }),
        await post(people, share),
        await post(people, {
          ...share,
          signing: {
            role: null,
            documents: [{ kind: "offer", document_id: offer.id, named_at: null }],
          },
        }),
      ]) {
        expect(result.status).toBe(403);
        expect(result.data).toMatchObject({ code: "auth.confirmation_required" });
      }
      expect(await signerEvents(offer.id)).toHaveLength(0);
      expect(await store.signaturesOf(w.db, offer.id)).toHaveLength(0);
      expect(await store.roomPersonByEmail(w.db, w.orgId, email)).toBeNull();
      expect(await pending(email)).toBeNull();
      expect(w.jobs.of("account.send-email")).toHaveLength(messages);
    } finally {
      w.people.admin = admin;
    }
  });

  test("a staff key cannot list the personal signing requests of the person who issued it", async () => {
    const doc = await pushed({ customer_signer: person(w.people.staff.email) });
    const path = "/api/v2/account/signing-requests";
    const own = K.SigningRequests.parse((await call(w, "GET", path, "staff")).data);
    expect(own.some((r) => r.document.id === doc.id)).toBe(true);
    expect((await call(w, "GET", path, "key")).data).toEqual([]);
  });

  for (const change of ["replace", "expire", "unverify", "demote"] as const) {
    test(`recheck at signature commit after a concurrent change: ${change}`, async () => {
      const as = change === "demote" ? "billing" : ("late" as keyof World["people"]);
      const a = as === "billing" ? w.people.billing.email : await signedIn(fresh("late"));
      const doc = await pushed(as === "billing" ? {} : { customer_signer: person(a) });
      const originalPut = w.files.put;
      const written: string[] = [];
      const member = and(
        eq(schema.org_membership.org_id, w.orgId),
        eq(schema.org_membership.user_id, w.people.billing.appUserId as string),
      );
      const changeRole = (role: string) =>
        w.db.update(schema.org_membership).set({ role }).where(member);
      w.files.put = async (key, body, contentType) => {
        await originalPut.call(w.files, key, body, contentType);
        written.push(key);
        if (!key.includes("/signed-")) return;
        if (change === "replace") await customerNames(doc.id, fresh("next"));
        if (change === "expire")
          await store.updateDocument(w.db, doc.id, { validUntil: "2020-01-01" });
        if (change === "unverify")
          await w.db
            .update(schema.auth_user)
            .set({ emailVerified: false })
            .where(eq(schema.auth_user.id, w.people[as].directusUserId));
        if (change === "demote") await changeRole("member");
      };
      try {
        const response = await sign(doc.id, as, "Late Signer");
        expect(written).toHaveLength(2);
        expect([403, 409]).toContain(response.status);
        expect(await store.signaturesOf(w.db, doc.id)).toHaveLength(0);
        for (const key of written) expect(await w.files.get(key)).toBeNull();
      } finally {
        w.files.put = originalPut;
        if (change === "demote") await changeRole("billing");
      }
    });
  }

  test("a same-millisecond A to B to A replacement never reopens A's original link", async () => {
    const a = fresh("first");
    const doc = await pushed({ customer_signer: person(a) });
    const previous = lastToken(a) as string;
    await customerNames(doc.id, fresh("next"));
    await customerNames(doc.id, a);
    expect(await linkStatus(doc.id, previous)).toBe(404);
    await standing(a, doc.id);
  });

  test("a document names who can act next and closes after the final UTC day, independently of the DPA", async () => {
    const doc = await pushed({ customer_signer: person("billing@example.test") });
    const day = w.clock.now.toISOString().slice(0, 10);
    await store.updateDocument(w.db, doc.id, { validUntil: day });
    const page = async (as: keyof World["people"]) =>
      K.AccountPage.parse((await call(w, "GET", C(), as)).data);
    const detail = async (as: keyof World["people"]) =>
      K.DocumentDetail.parse((await call(w, "GET", `${C()}/documents/${doc.id}`, as)).data);
    const summary = (await page("admin")).documents.find((d) => d.id === doc.id);
    expect(summary).toMatchObject({ signing_state: "assigned", may_name_signer: true });
    expect(await detail("billing")).toMatchObject({
      signing_state: "ready",
      may_name_signer: false,
    });
    expect((await page("billing")).documents.find((d) => d.id === doc.id)?.signing_state).toBe(
      "ready",
    );
    const now = w.clock.now;
    try {
      w.clock.now = new Date(`${day}T23:59:59.999Z`);
      expect((await detail("billing")).signing_state).toBe("ready");
      w.clock.now = new Date(w.clock.now.getTime() + 1);
      expect(await detail("billing")).toMatchObject({
        signing_state: "expired",
        may_name_signer: false,
      });
      const docs = (await page("admin")).documents;
      expect(docs.find((d) => d.id === doc.id)).toMatchObject({
        signing_state: "expired",
        may_name_signer: false,
      });
      expect(docs.find((d) => d.id === summary?.pending_dpa_id)?.signing_state).toBe("ready");
    } finally {
      w.clock.now = now;
    }
  });

  test("an expired offer cannot be opened to sign, accepted, reassigned or reminded", async () => {
    const a = fresh("expired");
    const doc = await pushed({ customer_signer: person(a) });
    const token = lastToken(a) as string;
    await store.updateDocument(w.db, doc.id, { validUntil: "2020-01-01" });
    const path = `${C()}/documents/${doc.id}`;
    const staff = await call(w, "GET", `${S()}/documents/${doc.id}`, "staff");
    expect(staff.data).toMatchObject({
      signing_state: "expired",
      customer_links: null,
      customer_email: null,
    });
    const info = await call(w, "GET", `${path}/invite?invite=${token}`, null);
    expect(info.data).toEqual({ status: "expired" });
    expect(JSON.stringify(info.data)).not.toContain(a);
    expect(await mayGetCode(a)).toBe(false);
    await signedIn(a);
    const late = "late" as keyof World["people"];
    expect(
      (
        await call(w, "POST", `${path}/invite/accept`, late, {
          invite: token,
          first_name: "Late",
          last_name: "Signer",
        })
      ).status,
    ).toBe(409);
    expect((await call(w, "GET", path, late)).status).toBe(404);
    expect((await call(w, "POST", `${path}/signer`, "admin", person(fresh("next")))).status).toBe(
      409,
    );
    expect((await call(w, "POST", `${path}/signer/remind`, "admin", {})).status).toBe(409);
  });

  test("failing to queue the second invitation rolls back both signers, the grants and the task", async () => {
    const offer = await pushed();
    const dpa = await waitingDpa();
    const task = await whoSignsTask(offer.id);
    const a = fresh("first");
    const b = fresh("second");
    const answer = () =>
      call(w, "POST", `${C()}/tasks/${task?.id}/who-signs`, "admin", {
        offer_signer: person(a),
        dpa_same: false,
        dpa_signer: person(b),
        dpia: false,
      });
    const enqueue = w.jobs.enqueue;
    let attempts = 0;
    w.jobs.enqueue = async (def, payload, opts) => {
      if (def.name === "account.send-email" && ++attempts === 2)
        throw new Error("Queue unavailable");
      return enqueue.call(w.jobs, def, payload, opts);
    };
    try {
      expect((await answer()).status).toBe(500);
    } finally {
      w.jobs.enqueue = enqueue;
    }
    expect(attempts).toBe(2);
    expect((await store.document(w.db, w.orgId, offer.id))?.signerEmail).toBeNull();
    expect((await store.document(w.db, w.orgId, dpa?.id as string))?.signerEmail).toBeNull();
    expect(await pending(a)).toBeNull();
    expect(await pending(b)).toBeNull();
    expect(
      (await store.events(w.db, w.orgId)).some(
        (e) => e.subjectId === task?.id && e.type === "task.submitted",
      ),
    ).toBe(false);
    expect((await answer()).status).toBe(200);
    expect((await store.document(w.db, w.orgId, offer.id))?.signerEmail).toBe(a);
    expect((await store.document(w.db, w.orgId, dpa?.id as string))?.signerEmail).toBe(b);
  });

  for (const field of ["offer", "dpa"] as const) {
    test(`a saved Who signs form cannot replace a newer ${field} assignment`, async () => {
      const doc = await pushed();
      const task = await whoSignsTask(doc.id);
      const page = K.AccountPage.parse((await call(w, "GET", C(), "admin")).data);
      const offer = page.documents.find((x) => x.id === doc.id);
      const dpa = page.documents.find(
        (x) => x.kind === "dpa" && (x.status === "sent" || x.status === "viewed"),
      );
      expect(dpa).toBeDefined();
      const expected = {
        offer_named_at: offer?.signer?.named_at ?? null,
        dpa: { document_id: dpa?.id, named_at: dpa?.signer?.named_at ?? null },
      };
      const target = field === "offer" ? doc.id : (dpa?.id as string);
      const current = fresh("current");
      await staffNames(target, current);
      const stale = fresh("stale");
      const r = await call(w, "POST", `${C()}/tasks/${task?.id}/who-signs`, "admin", {
        offer_signer: person(stale),
        dpa_same: true,
        dpa_signer: null,
        dpia: false,
        expected,
      });
      expect(r.status).toBe(409);
      expect(await pending(stale)).toBeNull();
      expect((await store.document(w.db, w.orgId, target))?.signerEmail).toBe(current);
      expect((await whoSignsTask(doc.id))?.status).toBe("open");
      expect(offer?.pending_dpa_id).toBe(dpa?.id);
    });
  }

  test("a customer with their own processing terms cannot assign a different open DPA by mistake", async () => {
    const earlier = await pushed();
    const dpa = await waitingDpa();
    expect(dpa?.dpaTextId).toBeTruthy();
    const doc = await pushed({ processing_terms: "Customer terms apply." });
    expect(doc.id).not.toBe(earlier.id);
    const task = await whoSignsTask(doc.id);
    const page = K.AccountPage.parse((await call(w, "GET", C(), "admin")).data);
    expect(page.documents.find((x) => x.id === doc.id)?.pending_dpa_id).toBeNull();
    expect(task).toBeUndefined();
  });

  test("one room invitation and two signer assignments commit together, including on retry", async () => {
    const offer = await pushed();
    const dpa = await waitingDpa();
    const email = fresh("both");
    const person = { email, name: "Two Documents", labels: ["privacy_ai"], other: null };
    const documents = [
      { kind: "offer", document_id: offer.id, named_at: null },
      { kind: "dpa", document_id: dpa?.id, named_at: dpa?.signerInvitedAt?.toISOString() ?? null },
    ];
    const request = { ...person, signing: { role: "Manager", documents } };
    const post = (body: unknown, as: keyof World["people"] = "admin") =>
      call(w, "POST", `${C()}/room/people`, as, body);
    expect((await post(request, "billing")).status).toBe(403);
    expect(
      (await post({ ...request, labels_only: { person_id: null, app_user_id: null } })).status,
    ).toBe(422);
    expect(
      (await post({ ...request, signing: { role: null, documents: [documents[0], documents[0]] } }))
        .status,
    ).toBe(422);
    expect(
      (
        await post({
          ...request,
          signing: { role: null, documents: [{ ...documents[0], kind: "dpa" }] },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await post({
          ...request,
          signing: { role: null, documents: [{ ...documents[0], document_id: newId() }] },
        })
      ).status,
    ).toBe(404);
    expect(await store.roomPersonByEmail(w.db, w.orgId, email)).toBeNull();
    const enqueue = w.jobs.enqueue;
    let attempts = 0;
    w.jobs.enqueue = async (def, payload, opts) => {
      if (def.name === "account.send-email" && ++attempts === 3)
        throw new Error("Queue unavailable");
      return enqueue.call(w.jobs, def, payload, opts);
    };
    const previous = await store.document(w.db, w.orgId, dpa?.id as string);
    try {
      expect((await post(request)).status).toBe(500);
    } finally {
      w.jobs.enqueue = enqueue;
    }
    expect(attempts).toBe(3);
    expect(await store.roomPersonByEmail(w.db, w.orgId, email)).toBeNull();
    expect((await store.document(w.db, w.orgId, offer.id))?.signerEmail).toBeNull();
    expect((await store.document(w.db, w.orgId, dpa?.id as string))?.signerEmail).toBe(
      previous?.signerEmail,
    );
    expect(await pending(email)).toBeNull();
    expect(await signerEvents(offer.id)).toHaveLength(0);
    const before = w.jobs.of("account.send-email").length;
    const added = await post(request);
    expect(added.status).toBe(200);
    expect(K.AddRoomPersonResponse.parse(added.data).person).toMatchObject({
      email,
      labels: ["privacy_ai"],
      signs: ["offer", "dpa"],
    });
    expect(w.jobs.of("account.send-email").length - before).toBe(3);
    expect(
      (await store.pendingOrgInvites(w.db, w.orgId, w.clock.now, email))
        .map((i) => i.purpose)
        .sort(),
    ).toEqual(["room", "signer"]);
    expect((await post(request)).status).toBe(200);
    expect(w.jobs.of("account.send-email").length - before).toBe(3);
    expect(await signerEvents(offer.id)).toHaveLength(1);
    expect((await store.document(w.db, w.orgId, offer.id))?.signerRole).toBe("Manager");
  });

  test("the signer and room must still match the manager's confirmation", async () => {
    const offer = await pushed();
    const newSigner = fresh("new");
    const old = fresh("old");
    await customerNames(offer.id, newSigner);
    const signer = { email: old, name: "Old decision", role: null };
    expect(
      (
        await call(w, "POST", `${S()}/documents/${offer.id}/signer`, "staff", {
          ...signer,
          expected_named_at: null,
        })
      ).status,
    ).toBe(409);
    const r = await call(w, "POST", `${C()}/documents/${offer.id}/signer`, "admin", {
      ...signer,
      expected_named_at: null,
    });
    expect(r.status).toBe(409);
    const body = {
      ...signer,
      labels: [],
      other: null,
      signing: {
        role: null,
        documents: [{ kind: "offer", document_id: offer.id, named_at: null }],
      },
    };
    const send = (b: unknown) => call(w, "POST", `${C()}/room/people`, "admin", b);
    expect((await send(body)).status).toBe(409);
    expect(await store.roomPersonByEmail(w.db, w.orgId, old)).toBeNull();
    const id = await addToRoom(old);
    await takeOutOfRoom(id);
    expect(
      (await send({ ...body, expected_person: { person_id: id, app_user_id: null } })).status,
    ).toBe(404);
    expect((await store.document(w.db, w.orgId, offer.id))?.signerEmail).toBe(newSigner);
    expect(await pending(old)).toBeNull();
  });

  test("simultaneous answers select a single pair of signers and record one submission", async () => {
    const doc = await pushed();
    const dpa = await waitingDpa();
    const task = await whoSignsTask(doc.id);
    const answer = (name: string) =>
      call(w, "POST", `${C()}/tasks/${task?.id}/who-signs`, "admin", {
        offer_signer: person(name),
        dpa_same: true,
        dpa_signer: null,
        dpia: false,
      });
    const first = fresh("first");
    const second = fresh("second");
    const responses = await Promise.all([answer(first), answer(second)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = responses[0]?.status === 200 ? first : second;
    expect((await store.document(w.db, w.orgId, doc.id))?.signerEmail).toBe(winner);
    expect((await store.document(w.db, w.orgId, dpa?.id as string))?.signerEmail).toBe(winner);
    expect(
      (await store.events(w.db, w.orgId)).filter(
        (e) => e.subjectId === task?.id && e.type === "task.submitted",
      ),
    ).toHaveLength(1);
    expect(await pending(winner === first ? second : first)).toBeNull();
  });

  for (const end of ["decline", "void", "supersede"] as const) {
    test(`${end} ends the last signer hold without revoking the separate room grant`, async () => {
      const a = await signedIn(fresh("end"));
      const doc = await pushed({ customer_signer: person(a) });
      const token = lastToken(a) as string;
      await addToRoom(a);
      if (end === "decline") {
        const res = await call(
          w,
          "POST",
          `${C()}/documents/${doc.id}/decline`,
          "late" as keyof World["people"],
          { reason: "No longer needed" },
        );
        expect(res.status).toBe(200);
      } else if (end === "void") {
        expect(
          (
            await call(w, "POST", `${S()}/documents/${doc.id}/void`, "staff", {
              reason: "Replaced",
            })
          ).status,
        ).toBe(200);
      } else await pushed({ supersedes_id: doc.id });
      const info = await call(w, "GET", `${C()}/documents/${doc.id}/invite?invite=${token}`, null);
      expect(info.data).toMatchObject({ status: "closed" });
      expect(JSON.stringify(info.data)).not.toContain(a);
      expect(
        (await store.pendingOrgInvites(w.db, w.orgId, w.clock.now, a)).map((i) => i.purpose),
      ).toEqual(["room"]);
    });
  }

  // ── every path that changes who signs ─────────────────────────────────

  test("the customer names someone else: A's invitation is withdrawn, B is invited, and the timeline records it", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    const doc = await pushed();
    await customerNames(doc.id, a);
    const invite = (await pending(a))?.id as string;
    const token = lastToken(a) as string;
    await standing(a, doc.id);
    await customerNames(doc.id, b);
    await shutOut(a, doc.id, token);
    await standing(b, doc.id);
    const replaced = (await signerEvents(doc.id)).find(
      (e) => e.type === "document.signer_replaced",
    );
    expect(replaced?.detail).toMatchObject({
      email: b,
      previous_email: a,
      withdrawn_invite_ids: [invite],
    });
  });

  test('the customer answers "I sign": A\'s invitation is withdrawn and the timeline records it', async () => {
    const a = fresh("a");
    const doc = await pushed({ customer_signer: person(a) });
    const invite = (await pending(a))?.id as string;
    const token = lastToken(a) as string;
    const task = await whoSignsTask(doc.id);
    const r = await call(w, "POST", `${C()}/tasks/${task?.id}/who-signs`, "admin", {
      offer_signer: null,
      dpa_same: true,
      dpa_signer: null,
      dpia: false,
    });
    expect(r.status).toBe(200);
    expect((await store.document(w.db, w.orgId, doc.id))?.signerEmail).toBeNull();
    await shutOut(a, doc.id, token);
    const removed = (await signerEvents(doc.id)).find((e) => e.type === "document.signer_removed");
    expect(removed?.detail).toMatchObject({ previous_email: a, withdrawn_invite_ids: [invite] });
  });

  test("staff set the signer and then change it: A's invitation is withdrawn, recorded as staff's", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    const doc = await pushed();
    await staffNames(doc.id, a);
    const invite = (await pending(a))?.id as string;
    const token = lastToken(a) as string;
    await standing(a, doc.id);
    await staffNames(doc.id, b);
    await shutOut(a, doc.id, token);
    await standing(b, doc.id);
    const replaced = (await signerEvents(doc.id)).find(
      (e) => e.type === "document.signer_replaced",
    );
    expect(replaced?.actorKind).toBe("staff");
    expect(replaced?.detail).toMatchObject({ withdrawn_invite_ids: [invite] });
  });

  test("an offer sent with its signer, then changed by staff: A's invitation is withdrawn", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    const doc = await pushed({ customer_signer: person(a) });
    const token = lastToken(a) as string;
    await standing(a, doc.id);
    await staffNames(doc.id, b);
    await shutOut(a, doc.id, token);
    await standing(b, doc.id);
  });

  test("approval of a draft cannot send or replace a signer added after the review", async () => {
    const next = fresh("draft");
    const draft = await pushed({ send: false });
    const path = `${S()}/documents/${draft.id}/send`;
    const change = (signer: string | null) =>
      call(w, "PUT", `${S()}/offers/${draft.id}`, "staff", {
        ...offer(),
        reference: draft.reference,
        customer_signer: signer ? person(signer) : null,
        expected_draft: draft.draft_review_id,
      });
    const updated = await change(next);
    expect(updated.status).toBe(200);
    const review = K.DocumentDetail.parse(updated.data).draft_review_id;
    const approve = (expected_draft: string | undefined) =>
      call(w, "POST", path, "staff", { expected_draft });
    expect((await approve(draft.draft_review_id)).status).toBe(409);
    expect((await change(null)).status).toBe(409);
    expect(await pending(next)).toBeNull();
    expect((await store.document(w.db, w.orgId, draft.id))?.status).toBe("draft");
    expect(draft.draft_review_id).toMatch(/^[a-f0-9]{64}$/);
    expect(review).not.toBe(draft.draft_review_id);
    expect((await approve(review)).status).toBe(200);
    await standing(next, draft.id);
  });

  for (const change of ["concurrent signer", "mail failure"] as const) {
    test(`refreshing a draft preserves the reviewed PDF and grants on a ${change}`, async () => {
      const first = fresh("before");
      const next = fresh("after");
      const draft = await pushed({ send: false, customer_signer: person(first) });
      const original = await store.document(w.db, w.orgId, draft.id);
      const put = w.files.put;
      const enqueue = w.jobs.enqueue;
      const now = w.clock.now;
      const written: string[] = [];
      w.clock.now = new Date(now.getTime() + 86_400_000);
      try {
        w.files.put = async (key, body, contentType) => {
          await put.call(w.files, key, body, contentType);
          if (!key.includes(draft.id)) return;
          written.push(key);
          if (change === "concurrent signer")
            await store.updateDocument(w.db, draft.id, { signerEmail: next });
        };
        w.jobs.enqueue = async (def, payload, opts) => {
          if (change === "mail failure" && def.name === "account.send-email")
            throw new Error("Queue unavailable");
          return enqueue.call(w.jobs, def, payload, opts);
        };
        const res = await call(w, "POST", `${S()}/documents/${draft.id}/send`, "staff", {
          expected_draft: draft.draft_review_id,
        });
        expect(res.status).toBe(change === "concurrent signer" ? 409 : 500);
      } finally {
        w.files.put = put;
        w.jobs.enqueue = enqueue;
        w.clock.now = now;
      }
      expect(await store.document(w.db, w.orgId, draft.id)).toMatchObject({
        status: "draft",
        sha256: original?.sha256,
        fileKey: original?.fileKey,
        signerEmail: change === "concurrent signer" ? next : first,
      });
      expect(written).toHaveLength(1);
      expect(await w.files.get(written[0] as string)).toBeNull();
      expect((await call(w, "GET", `${S()}/documents/${draft.id}/file`, "staff")).status).toBe(200);
      expect(await pending(first)).toBeNull();
      expect(await pending(next)).toBeNull();
      expect(await signerEvents(draft.id)).toHaveLength(0);
    });
  }

  test("a draft's signer changed or cleared before it is sent: nobody was invited, so nothing is left", async () => {
    const [a, b, c] = [fresh("a"), fresh("b"), fresh("c")];
    const draft = await pushed({ send: false, customer_signer: person(a) });
    const changed = await call(w, "PUT", `${S()}/offers/${draft.id}`, "staff", {
      ...offer(),
      reference: draft.reference,
      customer_signer: person(b),
    });
    expect(changed.status).toBe(200);
    const sent = await call(w, "POST", `${S()}/documents/${draft.id}/send`, "staff", {});
    expect(sent.status).toBe(200);
    expect(await pending(a)).toBeNull();
    expect(await mayGetCode(a)).toBe(false);
    await standing(b, draft.id);

    const other = await pushed({ send: false, customer_signer: person(c) });
    const cleared = await call(w, "PUT", `${S()}/offers/${other.id}`, "staff", {
      ...offer(),
      reference: other.reference,
      customer_signer: null,
    });
    expect(cleared.status).toBe(200);
    expect((await call(w, "POST", `${S()}/documents/${other.id}/send`, "staff", {})).status).toBe(
      200,
    );
    expect(await pending(c)).toBeNull();
    expect(await mayGetCode(c)).toBe(false);
    expect((await store.document(w.db, w.orgId, other.id))?.signerEmail).toBeNull();
  });

  test("replacing a signer ends only the signer hold, and removal ends only the room grant", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    const doc = await pushed({ customer_signer: person(a) });
    const token = lastToken(a) as string;
    const naming = (await pending(a))?.id as string;
    const roomRow = await addToRoom(a);
    const roomId = (await store.roomPerson(w.db, w.orgId, roomRow))?.orgInviteId;
    expect(roomId).toBeTruthy();
    expect(roomId).not.toBe(naming);
    await staffNames(doc.id, b);
    expect(await store.pendingOrgInvites(w.db, w.orgId, w.clock.now, a)).toMatchObject([
      { id: roomId, role: "member", purpose: "room" },
    ]);
    const replaced = (await signerEvents(doc.id)).find(
      (e) => e.type === "document.signer_replaced",
    );
    expect(replaced?.detail).toMatchObject({ withdrawn_invite_ids: [naming] });
    expect(await mayGetCode(a)).toBe(true);
    // Out of the room and no longer named: nothing brings them in.
    await takeOutOfRoom(roomRow);
    await shutOut(a, doc.id, token);
    await standing(b, doc.id);
    const removed = (await store.events(w.db, w.orgId)).find(
      (e) => e.type === "room.person_removed" && e.subjectId === roomRow,
    );
    expect(removed?.detail).toMatchObject({ withdrawn_invite_ids: [roomId] });
  });

  test("taken out of the room while still named: they keep signing; replaced afterwards, that invitation goes", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    const roomRow = await addToRoom(a);
    const doc = await pushed({ customer_signer: person(a) });
    await takeOutOfRoom(roomRow);
    await standing(a, doc.id);
    const token = lastToken(a) as string;
    await staffNames(doc.id, b);
    await shutOut(a, doc.id, token);
  });

  // ── what else keeps them in ───────────────────────────────────────────

  test("still named on the DPA: replaced on the offer, they keep the invitation; replaced on the DPA too, it goes", async () => {
    const [a, b, c] = [fresh("a"), fresh("b"), fresh("c")];
    const doc = await pushed({ customer_signer: person(a) });
    const dpa = await waitingDpa();
    expect(dpa).toBeDefined();
    const dpaId = dpa?.id as string;
    await staffNames(dpaId, a);
    await staffNames(doc.id, b);
    await standing(a, dpaId);
    const token = lastToken(a) as string;
    await staffNames(dpaId, c);
    await shutOut(a, dpaId, token);
  });

  test("in the data room first: replaced as signer, the room's invitation stays", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    await addToRoom(a);
    const roomInvite = (await pending(a))?.id;
    const doc = await pushed({ customer_signer: person(a) });
    await staffNames(doc.id, b);
    expect((await pending(a))?.id).toBe(roomInvite as string);
    expect(await mayGetCode(a)).toBe(true);
  });

  test("a room row without access (labels only) does not keep the naming's invitation", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    const doc = await pushed({ customer_signer: person(a) });
    const token = lastToken(a) as string;
    // As left behind by someone in by their role who has since left the organisation.
    await w.db.insert(schema.account_room_person).values({
      id: newId(),
      orgId: w.orgId,
      email: a,
      name: "Labels Only",
      labels: ["rollout"],
      accessGrantedAt: null,
    });
    await staffNames(doc.id, b);
    await shutOut(a, doc.id, token);
  });

  test("invited from the Members page first, then named: replaced, the Members invitation stays", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    // As the Members page makes one: the role the admin chose, the admin as inviter.
    const membersInvite = newId();
    await w.db.insert(schema.org_invite).values({
      id: membersInvite,
      org_id: w.orgId,
      email: a,
      role: "member",
      invited_by: w.people.admin.appUserId as string,
      expires_at: new Date(w.clock.now.getTime() + 7 * 86_400_000).toISOString(),
    });
    const doc = await pushed();
    await customerNames(doc.id, a);
    await customerNames(doc.id, b);
    expect((await pending(a))?.id).toBe(membersInvite);
    expect((await pending(a))?.role).toBe("member");
    expect(await mayGetCode(a)).toBe(true);
    const replaced = (await signerEvents(doc.id)).find(
      (e) => e.type === "document.signer_replaced",
    );
    expect(replaced?.detail).toMatchObject({ withdrawn_invite_ids: [] });
  });

  test("a signature alone grants no organisation role, even for an outside signer", async () => {
    const as = "late" as keyof World["people"];
    const email = await signedIn(fresh("alone"));
    const doc = await pushed({ customer_signer: person(email) });
    const billId = newId();
    await store.insertBilling(w.db, {
      id: billId,
      org_id: w.orgId,
      billing_address_line1: "Private address",
      billing_legal_name: "Private billing name",
    });
    try {
      const load = async (viewer: keyof World["people"]) =>
        K.DocumentDetail.parse((await call(w, "GET", `${C()}/documents/${doc.id}`, viewer)).data);
      expect((await load("admin")).prefill.address).toBe("Private address");
      const seen = await load(as);
      expect(seen.prefill.address).toBeNull();
      expect(seen.prefill.organisation).not.toBe("Private billing name");
      expect(seen.billing_invitation?.id).toBe((await pending(email))?.id);
      expect((await load("admin")).billing_invitation).toBeUndefined();
      expect((await sign(doc.id, as, "Late Signer")).status).toBe(200);
      expect(await store.orgMembership(w.db, w.orgId, w.people[as].appUserId as string)).toBeNull();
      expect(await pending(email)).toBeNull();
      expect((await call(w, "GET", C(), as)).status).toBe(404);
      // A receipt belongs to the identity that signed, even after address reassignment.
      const copy = `${C()}/documents/${doc.id}/signed.pdf`;
      expect((await call(w, "GET", copy, as)).status).toBe(200);
      await w.db
        .update(schema.auth_user)
        .set({ email: fresh("moved") })
        .where(eq(schema.auth_user.id, w.people[as].directusUserId));
      await signedIn(email);
      expect((await call(w, "GET", copy, as)).status).toBe(404);
    } finally {
      await w.db.delete(schema.billing_account).where(eq(schema.billing_account.id, billId));
    }
  });

  for (const change of ["expired", "withdrawn", "another address", "another purpose"] as const) {
    test(`Billing consent for a grant that is ${change} cannot be applied to the signature`, async () => {
      const as = "late" as keyof World["people"];
      const email = await signedIn(fresh("billing"));
      const doc = await pushed({ customer_signer: person(email) });
      const id = (await pending(email))?.id as string;
      expect(id).toBeTruthy();
      await w.db
        .update(schema.org_invite)
        .set(
          change === "expired"
            ? { expires_at: iso(w) }
            : change === "withdrawn"
              ? { deleted_at: iso(w) }
              : change === "another address"
                ? { email: fresh("other") }
                : { purpose: "membership" },
        )
        .where(eq(schema.org_invite.id, id));
      expect((await sign(doc.id, as, "Late Signer", id)).status).toBe(409);
      expect(await store.signatureOf(w.db, doc.id)).toBeNull();
      expect(await store.orgMembership(w.db, w.orgId, w.people[as].appUserId as string)).toBeNull();
      expect((await sign(doc.id, as, "Late Signer")).status).toBe(200);
      expect(await store.orgMembership(w.db, w.orgId, w.people[as].appUserId as string)).toBeNull();
    });
  }

  test("someone who already accepted keeps their membership and role when replaced", async () => {
    const signer = w.people.signer.email;
    const b = fresh("b");
    const doc = await pushed({ customer_signer: person(signer) });
    const dpa = await waitingDpa();
    const dpaId = dpa?.id as string;
    await staffNames(dpaId, signer);
    // They explicitly take up the conditional Billing invitation as they sign.
    const grant = (await pending(signer))?.id;
    expect((await sign(doc.id, "signer", "Signer Person", grant)).status).toBe(200);
    const audit = (await store.events(w.db, w.orgId)).find(
      (e) => e.subjectId === doc.id && e.type === "document.signed",
    );
    expect(audit?.detail).toMatchObject({ accepted_billing_invite_id: grant });
    const membership = async () =>
      (
        await w.db
          .select()
          .from(schema.org_membership)
          .where(
            and(
              eq(schema.org_membership.org_id, w.orgId),
              eq(schema.org_membership.user_id, w.people.signer.appUserId as string),
            ),
          )
      )[0];
    expect((await membership())?.role).toBe("billing");
    await staffNames(dpaId, b);
    const after = await membership();
    expect([after?.role, after?.deleted_at]).toEqual(["billing", null]);
    const accepted = await w.db
      .select()
      .from(schema.org_invite)
      .where(and(eq(schema.org_invite.org_id, w.orgId), eq(schema.org_invite.email, signer)));
    expect(accepted.every((i) => i.deleted_at === null)).toBe(true);
  });

  test("A replaced by B and then named again: A gets a fresh invitation, a working link and can sign", async () => {
    const a = fresh("a");
    const b = fresh("b");
    const doc = await pushed({ customer_signer: person(a) });
    const first = (await pending(a))?.id;
    await customerNames(doc.id, b);
    expect(await pending(a)).toBeNull();
    await customerNames(doc.id, a);
    const again = await pending(a);
    expect(again?.id).toBeDefined();
    expect(again?.id).not.toBe(first as string);
    await standing(a, doc.id);
    expect(await pending(b)).toBeNull();

    // The same for someone with an account, who then signs with the new naming.
    const signer = await signedIn(fresh("again"));
    const other = await pushed({ customer_signer: person(signer) });
    await customerNames(other.id, fresh("b"));
    expect(await pending(signer)).toBeNull();
    await customerNames(other.id, signer);
    expect((await pending(signer))?.role).toBe("billing");
    expect((await sign(other.id, "late" as keyof World["people"], "Late Signer")).status).toBe(200);
  });
});
