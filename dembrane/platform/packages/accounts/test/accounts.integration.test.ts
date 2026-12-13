import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { sendEmail } from "@dembrane/account";
import { newId } from "@dembrane/core";
import { schema } from "@dembrane/db";
import { postMessage } from "@dembrane/support";
import { deliverSamMessage } from "@dembrane/webhooks";
import { and, eq, sql } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import postgres from "postgres";
import { z } from "zod";
import * as K from "../src/contract";
import { runRemindersTick, runTaskReminder } from "../src/jobs";
import { accountsRoutes } from "../src/routes";
import { auditTrail } from "../src/signing";
import { store } from "../src/storage";
import { billingComplete } from "../src/tasks";
import { admin, call, dropDatabase, png, pngB64, type World, world } from "./helpers";

// Every route against Postgres: success, the refusal of each role that must not pass, and
// validation; the sign flow end to end with its refusals and the immutability of what it
// writes; the named signer; the events for sam; reminders. Needs a scratch Postgres:
//   TEST_DATABASE_ADMIN_URL=postgres://dembrane:dembrane@localhost:5440/postgres
const run = admin ? describe : describe.skip;
const DB = `accounts_it_${process.pid}`;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

run("accounts routes against Postgres", () => {
  setDefaultTimeout(60_000);
  let w: World;
  const C = () => `/api/v2/orgs/${w.orgId}/account`;
  const S = () => `/api/v2/admin/accounts/${w.orgId}`;
  let offerId = "";
  let signTaskId = "";

  const offerBody = (over: Record<string, unknown> = {}) => ({
    template: "subscription",
    language: "nl",
    offer_name: "Gemeente Testdorp",
    person_name: "Anna",
    external_ref: "attio-deal-1",
    items: [
      {
        description: "dembrane changemaker, jaarlicentie",
        bullets: ["5 seats, 12 maanden", "Onbeperkt aantal uren opnames"],
        quantity: 60,
        unit_price_cents: 8600,
        vat_rate_bps: 2100,
      },
      {
        description: "Onboarding workshop",
        quantity: 1,
        unit_price_cents: 125000,
        vat_rate_bps: 2100,
      },
    ],
    ...over,
  });

  /** Fills every field of a document and builds the matching confirmation. */
  async function signPayload(
    docId: string,
    as: keyof World["people"],
    over: Record<string, unknown> = {},
  ) {
    const detail = K.DocumentDetail.parse(
      (await call(w, "GET", `${C()}/documents/${docId}`, as)).data,
    );
    const values: Record<string, string | boolean> = {};
    for (const f of detail.fields) {
      if (f.kind === "name") values[f.id] = "Anna de Vries";
      else if (f.kind === "role") values[f.id] = "Wethouder";
      else if (f.kind === "date") values[f.id] = "28-09-2026";
      else if (f.kind === "checkbox") values[f.id] = true;
      // The reference is optional and left empty here; offer-draft tests fill it.
      else if (f.kind === "text" && f.key !== "po_number")
        values[f.id] =
          f.key === "organisation"
            ? "Gemeente Testdorp"
            : f.key === "address"
              ? "Dorpsstraat 1, Testdorp"
              : "NL001234567B01";
    }
    const dpa = (over.dpa_authorised as boolean | undefined) ?? true;
    const template = dpa
      ? detail.confirmation?.dpa_authorised
      : detail.confirmation?.dpa_not_authorised;
    const confirmation_text = (template ?? "")
      .replace("{name}", "Anna de Vries")
      .replace("{role}", "Wethouder")
      .replace("{organisation}", "Gemeente Testdorp");
    return {
      detail,
      body: {
        sha256: detail.sha256,
        values,
        signature: { png_base64: pngB64(), method: "drawn" },
        initials: null,
        dpa_authorised: dpa,
        confirmation_text,
        ...over,
      },
    };
  }

  beforeAll(async () => {
    w = await world(DB, accountsRoutes);
  });
  afterAll(async () => {
    await w?.close();
    await dropDatabase(DB);
  });

  // ── staff: accounts ─────────────────────────────────────────────────
  test("creating an account: staff only, validated, idempotent on the needs form", async () => {
    const body = { organisation_name: "Provincie Proef", contact_email: "Contact@Proef.example" };
    expect((await call(w, "POST", "/api/v2/admin/accounts", null, body)).status).toBe(401);
    expect((await call(w, "POST", "/api/v2/admin/accounts", "admin", body)).status).toBe(403);
    expect(
      (
        await call(w, "POST", "/api/v2/admin/accounts", "staff", {
          organisation_name: "x",
          contact_email: "nope",
        })
      ).status,
    ).toBe(422);
    const r = await call(w, "POST", "/api/v2/admin/accounts", "staff", body);
    expect(r.status).toBe(201);
    const created = K.CreateAccountResponse.parse(r.data);
    expect(created.created).toBe(true);
    expect(created.continue_url).toContain(
      `/login?next=${encodeURIComponent(`/o/${created.org_id}/account`)}`,
    );
    const [m] = await w.db
      .select({ role: schema.org_membership.role })
      .from(schema.org_membership)
      .innerJoin(schema.app_user, eq(schema.app_user.id, schema.org_membership.user_id))
      .where(
        and(
          eq(schema.org_membership.org_id, created.org_id),
          eq(schema.app_user.email, "contact@proef.example"),
        ),
      );
    expect(m?.role).toBe("admin");
    // A prospect: no billing details task until an offer exists, and no onboarding tasks
    // unless the demo builder or staff add them.
    expect(await store.tasks(w.db, created.org_id)).toEqual([]);
    // Every staff call is on the audit trail.
    const audit = await w.db.select().from(schema.staff_audit_event);
    expect(
      audit.some((a) => a.action === "accounts.create" && a.permission === "staff:accounts"),
    ).toBe(true);
  });

  test("list and card: staff only, and they match the contract", async () => {
    expect((await call(w, "GET", "/api/v2/admin/accounts", "admin")).status).toBe(403);
    const list = await call(w, "GET", "/api/v2/admin/accounts?stage=prospect", "staff");
    expect(list.status).toBe(200);
    expect(K.AccountList.parse(list.data).accounts.length).toBeGreaterThanOrEqual(2);
    expect((await call(w, "GET", "/api/v2/admin/accounts?limit=0", "staff")).status).toBe(422);
    const card = await call(w, "GET", S(), "staff");
    expect(card.status).toBe(200);
    expect(K.AccountCard.parse(card.data).members.length).toBe(3);
    expect((await call(w, "GET", S(), "member")).status).toBe(403);
    expect((await call(w, "GET", "/api/v2/admin/accounts/not-a-uuid", "staff")).status).toBe(404);
  });

  test("stage and account manager: staff only, manager must be dembrane staff", async () => {
    expect((await call(w, "PATCH", S(), "billing", { account_stage: "customer" })).status).toBe(
      403,
    );
    expect((await call(w, "PATCH", S(), "staff", { account_stage: "gone" })).status).toBe(422);
    const bad = await call(w, "PATCH", S(), "staff", {
      account_manager_id: w.people.admin.appUserId,
    });
    expect(bad.status).toBe(400);
    const ok = await call(w, "PATCH", S(), "staff", { account_stage: "prospect" });
    expect(ok.status).toBe(200);
  });

  // ── offers ──────────────────────────────────────────────────────────
  test("pushing an offer pins the legal texts, renders the PDF with fields, and creates the tasks", async () => {
    expect((await call(w, "POST", `${S()}/offers`, "admin", offerBody())).status).toBe(403);
    expect((await call(w, "POST", `${S()}/offers`, "staff", offerBody({ items: [] }))).status).toBe(
      422,
    );
    expect(
      (
        await call(
          w,
          "POST",
          `${S()}/offers`,
          "staff",
          offerBody({
            items: [{ description: "x", quantity: 1, unit_price_cents: 100, vat_rate_bps: 1234 }],
          }),
        )
      ).status,
    ).toBe(422);
    const r = await call(w, "POST", `${S()}/offers`, "staff", offerBody());
    expect(r.status).toBe(201);
    const pushed = K.PushOfferResponse.parse(r.data);
    offerId = pushed.document.id;
    signTaskId = pushed.task?.id as string;
    expect(pushed.document.status).toBe("sent");
    expect(pushed.document.subtotal_cents).toBe(641000);
    expect(pushed.document.vat_cents).toBe(134610);
    expect(pushed.document.total_cents).toBe(775610);
    expect(pushed.document.legal.map((l) => `${l.kind} ${l.version} ${l.effective_on}`)).toEqual([
      "terms 2.0 2026-06-21",
      "sla 1.1 2026-06-21",
      "dpa 3.0.1 2026-07-17",
    ]);
    expect(pushed.document.content?.legal.dpa.version).toBe("3.0.1");
    expect(pushed.document.body).toContain("versie 3.0.1, 17-07-2026");
    expect(pushed.document.fields.map((f) => f.kind)).toEqual([
      "name",
      "text",
      "text",
      "text",
      "role",
      "text",
      "date",
      "signature",
    ]);
    expect(pushed.task?.code).toBe("sign_offer");
    expect(pushed.task?.params).toEqual({
      document_title: pushed.document.title,
      offer_template: "subscription",
      offer_reference: pushed.document.reference as string,
    });
    expect(pushed.document.title).toBe(`Offerte jaarlicentie ${pushed.document.reference}`);
    expect([pushed.task?.title, pushed.task?.body]).toEqual([null, null]);
    expect(pushed.task?.status).toBe("open");
    expect(pushed.task?.next_reminder_at).toBe("2026-10-05T09:00:00.000Z");
    const tasks = await store.tasks(w.db, w.orgId);
    expect(tasks.filter((t) => t.kind === "billing_details").map((t) => t.status)).toEqual([
      "locked",
    ]);
  });

  test("the one-page read: admins and billing see it, a plain member is refused, others do not see it exists", async () => {
    for (const as of ["admin", "billing"] as const) {
      const r = await call(w, "GET", C(), as);
      expect(r.status).toBe(200);
      const page = K.AccountPage.parse(r.data);
      expect(page.tasks.map((t) => t.code).slice(0, 2)).toEqual(["who_signs", "sign_offer"]);
      expect(page.tasks.find((t) => t.kind === "billing_details")?.locked).toBe(true);
      expect(page.documents.find((d) => d.id === offerId)?.file_url).toBe(
        `${C()}/documents/${offerId}/file`,
      );
    }
    expect((await call(w, "GET", C(), "member")).status).toBe(403);
    expect((await call(w, "GET", C(), "outsider")).status).toBe(404);
    expect((await call(w, "GET", C(), "staff")).status).toBe(404);
    expect((await call(w, "GET", C(), null)).status).toBe(401);
  });

  test("the document PDF is what the sha256 names, and the first open marks it viewed", async () => {
    const file = await call(w, "GET", `${C()}/documents/${offerId}/file`, "admin");
    expect(file.status).toBe(200);
    const bytes = file.data as unknown as Uint8Array;
    const detail = K.DocumentDetail.parse(
      (await call(w, "GET", `${C()}/documents/${offerId}`, "admin")).data,
    );
    expect(sha(bytes)).toBe(detail.sha256 as string);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(detail.page_count as number);
    expect((await call(w, "GET", `${C()}/documents/${offerId}/signed.pdf`, "admin")).status).toBe(
      404,
    );
    expect((await call(w, "POST", `${C()}/documents/${offerId}/view`, "billing")).data).toEqual({
      status: "viewed",
    });
    expect((await call(w, "POST", `${C()}/documents/${offerId}/view`, "admin")).data).toEqual({
      status: "viewed",
    });
    expect((await call(w, "GET", `${C()}/documents/${offerId}`, "outsider")).status).toBe(404);
  });

  // ── signing ─────────────────────────────────────────────────────────
  test("signing refuses a changed document, a wrong confirmation, a missing field, a bad image and the wrong people", async () => {
    const { body } = await signPayload(offerId, "admin");
    const url = `${C()}/documents/${offerId}/sign`;
    expect((await call(w, "POST", url, "admin", { ...body, sha256: "0".repeat(64) })).status).toBe(
      409,
    );
    const wrong = await call(w, "POST", url, "admin", { ...body, confirmation_text: "I agree." });
    expect(wrong.status).toBe(422);
    const values = { ...(body.values as Record<string, string>) };
    delete values[Object.keys(values)[0] as string];
    expect((await call(w, "POST", url, "admin", { ...body, values })).status).toBe(422);
    expect(
      (
        await call(w, "POST", url, "admin", {
          ...body,
          values: { ...body.values, "not-a-field": "x" },
        })
      ).status,
    ).toBe(422);
    const jpeg = Buffer.from(new Uint8Array(300).fill(0xff)).toString("base64");
    expect(
      (
        await call(w, "POST", url, "admin", {
          ...body,
          signature: { png_base64: jpeg, method: "uploaded" },
        })
      ).status,
    ).toBe(422);
    const huge = Buffer.concat([Buffer.from(png()), Buffer.alloc(600 * 1024)]).toString("base64");
    expect(
      (
        await call(w, "POST", url, "admin", {
          ...body,
          signature: { png_base64: huge, method: "uploaded" },
        })
      ).status,
    ).toBe(422);
    expect((await call(w, "POST", url, "member", body)).status).toBe(403);
    expect((await call(w, "POST", url, "outsider", body)).status).toBe(404);
    expect((await call(w, "POST", url, null, body)).status).toBe(401);
    expect(await store.signatureOf(w.db, offerId)).toBeNull();
  });

  test("signing: the row, the stamped PDF, the tasks, the stage, and the event for sam", async () => {
    w.jobs.jobs.length = 0;
    const { body } = await signPayload(offerId, "billing");
    const r = await call(w, "POST", `${C()}/documents/${offerId}/sign`, "billing", body);
    expect(r.status).toBe(200);
    const signed = K.SignResponse.parse(r.data);
    const sig = await store.signatureOf(w.db, offerId);
    expect(sig?.email).toBe("billing@example.test");
    expect(sig?.typedName).toBe("Anna de Vries");
    expect(sig?.typedRole).toBe("Wethouder");
    expect(sig?.organisation).toBe("Gemeente Testdorp");
    expect(sig?.address).toBe("Dorpsstraat 1, Testdorp");
    expect(sig?.vatNumber).toBe("NL001234567B01");
    expect(sig?.ip).toBe("203.0.113.7");
    expect(sig?.userAgent).toBe("accounts-test");
    expect(sig?.method).toBe("drawn");
    expect(sig?.imageSha256).toBe(sha(png()));
    expect(sig?.confirmationText).toBe(signed.confirmation_text);
    const doc = await store.document(w.db, w.orgId, offerId);
    expect(sig?.sha256).toBe(doc?.sha256 as string);
    // The signed PDF: the document's pages plus the audit page, stored under its hash.
    const pdf = await call(w, "GET", `${C()}/documents/${offerId}/signed.pdf`, "admin");
    const bytes = pdf.data as unknown as Uint8Array;
    expect(sha(bytes)).toBe(sig?.signedPdfSha256 as string);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe((doc?.pageCount as number) + 1);
    // The record's trail: staff sent it, the customer opened it, then this signature.
    const signedAt = new Date(sig?.signedAt ?? 0).toISOString();
    const trail = await auditTrail(
      w.deps,
      doc as NonNullable<typeof doc>,
      "billing@example.test",
      signedAt,
    );
    expect(trail[0]?.what).toMatch(/^Sent by .+, dembrane$/);
    expect(trail.filter((t) => t.what.startsWith("First opened by "))).toHaveLength(1);
    expect(trail.at(-1)).toEqual({
      at: signedAt,
      what: "Signed by billing@example.test",
    });
    expect(trail.map((t) => t.at)).toEqual([...trail.map((t) => t.at)].sort());
    const image = await w.files.get(sig?.imageKey as string);
    expect(sha(new Uint8Array(await (image as Blob).arrayBuffer()))).toBe(
      sig?.imageSha256 as string,
    );
    // Tasks: signing done, billing details open and reminding; the prospect is a customer.
    const tasks = await store.tasks(w.db, w.orgId);
    expect(tasks.find((t) => t.id === signTaskId)?.status).toBe("done");
    const billing = tasks.find((t) => t.kind === "billing_details");
    expect(billing?.status).toBe("open");
    expect(billing?.nextReminderAt?.toISOString()).toBe("2026-10-05T09:00:00.000Z");
    expect((await store.org(w.db, w.orgId))?.account_stage).toBe("customer");
    // What sam's invoice_request receives.
    const [event] = w.jobs.of("accounts.deliver-event");
    const payload = (event as { payload: Record<string, unknown> }).payload;
    expect(payload.event).toBe("account.document.signed");
    expect((payload.org as { id: string }).id).toBe(w.orgId);
    expect(payload.document).toMatchObject({
      id: offerId,
      kind: "offer",
      external_ref: "attio-deal-1",
      total_cents: 775610,
      currency: "EUR",
    });
    expect(payload.signature).toMatchObject({
      email: "billing@example.test",
      organisation: "Gemeente Testdorp",
      signed_pdf: `/api/v2/admin/accounts/${w.orgId}/documents/${offerId}/signed.pdf`,
    });
    expect(payload.billing).toHaveProperty("po_number");
    expect(w.jobs.of("accounts.notify-slack")[0]?.text).toContain("signed");
    expect(
      (
        await call(
          w,
          "GET",
          `/api/v2/admin/accounts/${w.orgId}/documents/${offerId}/signed.pdf`,
          "staff",
        )
      ).status,
    ).toBe(200);
  });

  test("a signature, a sent document, its fields and a legal text cannot be changed afterwards", async () => {
    const raw = postgres(w.url, { max: 1, onnotice: () => {} });
    // postgres.js queries run when awaited; a plain await gives the database's refusal.
    const failure = async (q: PromiseLike<unknown>) => {
      try {
        await q;
        return "no error";
      } catch (err) {
        return (err as Error).message;
      }
    };
    try {
      expect(await failure(raw`update account_signature set typed_name = 'someone else'`)).toMatch(
        /insert-only/,
      );
      expect(await failure(raw`delete from account_signature`)).toMatch(/insert-only/);
      expect(await failure(raw`truncate account_signature cascade`)).toMatch(/insert-only/);
      expect(
        await failure(raw`update account_document set body = 'changed' where id = ${offerId}`),
      ).toMatch(/cannot change/);
      expect(
        await failure(raw`update account_document set status = 'sent' where id = ${offerId}`),
      ).toMatch(/is signed/);
      expect(
        await failure(raw`delete from account_document_field where document_id = ${offerId}`),
      ).toMatch(/cannot change/);
      expect(await failure(raw`update legal_text set body = 'x'`)).toMatch(/insert-only/);
      expect(await failure(raw`delete from legal_text`)).toMatch(/insert-only/);
    } finally {
      await raw.end();
    }
    const again = await signPayload(offerId, "admin");
    expect(
      (await call(w, "POST", `${C()}/documents/${offerId}/sign`, "admin", again.body)).status,
    ).toBe(409);
    expect((await call(w, "POST", `${S()}/documents/${offerId}/void`, "staff", {})).status).toBe(
      409,
    );
  });

  test("who signs: the answers name the signers of the offer and its DPA, and settle the task for sam", async () => {
    const pushed = K.PushOfferResponse.parse(
      (await call(w, "POST", `${S()}/offers`, "staff", offerBody())).data,
    );
    const id = pushed.document.id;
    const asked = (await store.tasks(w.db, w.orgId)).find(
      (t) => t.code === "who_signs" && t.documentId === id,
    );
    expect(asked?.status).toBe("open");
    expect(asked?.params).toEqual({
      document_title: pushed.document.title,
      offer_template: "subscription",
      offer_reference: pushed.document.reference as string,
    });
    const path = `${C()}/tasks/${asked?.id}/who-signs`;
    const officer = { name: "Data Officer", email: "dpo@example.test", role: "FG" };
    const answer = { offer_signer: officer, dpa_same: true, dpa_signer: null, dpia: true };
    expect((await call(w, "POST", path, "member", answer)).status).toBe(403);
    // Not answered by a reply: it has its own form.
    expect(
      (await call(w, "POST", `${C()}/tasks/${asked?.id}/submit`, "admin", { response_text: "x" }))
        .status,
    ).toBe(409);
    w.jobs.jobs.length = 0;
    const r = await call(w, "POST", path, "admin", answer);
    expect(r.status).toBe(200);
    const done = K.Task.parse(r.data);
    expect(done.status).toBe("done");
    expect(done.params).toMatchObject({ dpa_same: "true", dpia: "true" });
    expect(done.response_text).toContain("Offer signer: Data Officer (dpo@example.test, FG).");
    expect(done.response_text).toContain("own data protection impact assessment");
    expect(w.jobs.of("accounts.deliver-event").map((j) => j.payload)).toContainEqual(
      expect.objectContaining({ event: "account.task.submitted" }),
    );
    expect((await call(w, "POST", path, "admin", answer)).status).toBe(409);
    // The same person signs the offer and the DPA sent with it.
    const dpa = (await store.documents(w.db, w.orgId)).find(
      (x) => x.kind === "dpa" && ["sent", "viewed"].includes(x.status),
    );
    expect((await store.document(w.db, w.orgId, id))?.signerEmail).toBe("dpo@example.test");
    expect(dpa?.signerEmail).toBe("dpo@example.test");
    // Back to the admin, who signs the DPA in the next test.
    expect(
      (
        await call(w, "POST", `${C()}/documents/${dpa?.id}/signer`, "admin", {
          name: "Admin",
          email: "admin@example.test",
          role: null,
        })
      ).status,
    ).toBe(200);

    // An offer signed without answering first settles the question too.
    const other = K.PushOfferResponse.parse(
      (await call(w, "POST", `${S()}/offers`, "staff", offerBody())).data,
    );
    const signed = await signPayload(other.document.id, "admin");
    expect(
      (await call(w, "POST", `${C()}/documents/${other.document.id}/sign`, "admin", signed.body))
        .status,
    ).toBe(200);
    expect(
      (await store.tasks(w.db, w.orgId))
        .filter((t) => t.documentId === other.document.id)
        .map((t) => `${t.code}:${t.status}`)
        .sort(),
    ).toEqual(["sign_offer:done", "who_signs:done"]);
  });

  test("the DPA goes out with the offer as its own document; signing the offer asks nothing about it", async () => {
    const pushed = K.PushOfferResponse.parse(
      (
        await call(
          w,
          "POST",
          `${S()}/offers`,
          "staff",
          offerBody({ template: "event", language: "en", attention: "Anna" }),
        )
      ).data,
    );
    // An event has no SLA, so the DPA is the first appendix, and it is signed on its own.
    expect(pushed.document.body).toContain(
      "Appendix A: Data Processing Agreement (version 3.0.1, 17-07-2026",
    );
    expect(pushed.document.body).not.toContain("Service Level Agreement");
    expect(pushed.document.body).toContain("is signed separately");
    expect(pushed.document.confirmation?.dpa_not_authorised).toBeNull();
    expect(pushed.document.confirmation?.dpa_authorised).not.toContain("data processing");
    expect(pushed.document.legal.map((l) => l.kind)).toEqual(["terms", "dpa"]);
    const { body } = await signPayload(pushed.document.id, "admin");
    expect(
      (await call(w, "POST", `${C()}/documents/${pushed.document.id}/sign`, "admin", body)).status,
    ).toBe(200);
    const docs = await store.documents(w.db, w.orgId);
    const dpa = docs.find((d) => d.kind === "dpa");
    expect(dpa?.status).toBe("sent");
    expect(dpa?.title).toBe("Data Processing Agreement (DPA) 3.0.1");
    expect((await store.fields(w.db, dpa?.id as string)).some((f) => f.kind === "signature")).toBe(
      true,
    );
    const task = (await store.tasks(w.db, w.orgId)).find((t) => t.documentId === dpa?.id);
    expect(task?.kind).toBe("sign");
    expect(task?.status).toBe("open");
    // The DPA itself is signed only by someone who may agree to data processing.
    const dpaSign = await signPayload(dpa?.id as string, "admin", { dpa_authorised: false });
    expect(
      (await call(w, "POST", `${C()}/documents/${dpa?.id}/sign`, "admin", dpaSign.body)).status,
    ).toBe(422);
    const ok = await signPayload(dpa?.id as string, "admin");
    expect(
      (await call(w, "POST", `${C()}/documents/${dpa?.id}/sign`, "admin", ok.body)).status,
    ).toBe(200);
  });

  test("naming another signer: they get an invitation and reach that one document, and only they can sign it", async () => {
    const pushed = K.PushOfferResponse.parse(
      (await call(w, "POST", `${S()}/offers`, "staff", offerBody())).data,
    );
    const id = pushed.document.id;
    w.jobs.jobs.length = 0;
    const named = { name: "Signer Person", email: "Signer@Example.test", role: "Burgemeester" };
    expect((await call(w, "POST", `${C()}/documents/${id}/signer`, "member", named)).status).toBe(
      403,
    );
    expect(
      (await call(w, "POST", `${C()}/documents/${id}/signer`, "admin", { ...named, email: "x" }))
        .status,
    ).toBe(422);
    const r = await call(w, "POST", `${C()}/documents/${id}/signer`, "admin", named);
    expect(K.NameSignerResponse.parse(r.data).signer.email).toBe("signer@example.test");
    const [mail] = w.jobs.of("account.send-email");
    expect(mail).toMatchObject({ to: "signer@example.test", template: "account_signer_invite" });
    expect((mail as { data: { sign_url: string } }).data.sign_url).toMatch(
      new RegExp(
        `^https://dash\\.test/o/${w.orgId}/account/documents/${id}/sign\\?invite=[\\w-]{32}$`,
      ),
    );
    expect(await store.mayReceiveCode(w.db, "signer@example.test", w.clock.now)).toBe(true);
    expect(await store.mayReceiveCode(w.db, "stranger@example.test", w.clock.now)).toBe(false);
    // They show among the members as invited, once however often they are named; a
    // member named to sign gets no invitation.
    expect((await call(w, "POST", `${C()}/documents/${id}/signer`, "admin", named)).status).toBe(
      200,
    );
    const invites = async (email: string) =>
      w.db
        .select({ role: schema.org_invite.role })
        .from(schema.org_invite)
        .where(and(eq(schema.org_invite.org_id, w.orgId), eq(schema.org_invite.email, email)));
    expect(await invites("signer@example.test")).toEqual([{ role: "billing" }]);
    expect(
      await store.inviteToOrg(w.db, {
        id: crypto.randomUUID(),
        orgId: w.orgId,
        email: "Admin@Example.test",
        purpose: "signer",
        invitedBy: null,
        now: w.clock.now,
      }),
    ).toBeNull();
    // The signer sees that document, and nothing else of the organisation.
    const seen = await call(w, "GET", `${C()}/documents/${id}`, "signer");
    expect(seen.status).toBe(200);
    expect(K.DocumentDetail.parse(seen.data).access).toBe("signer");
    expect((await call(w, "GET", C(), "signer")).status).toBe(404);
    expect((await call(w, "GET", `${C()}/documents/${offerId}`, "signer")).status).toBe(404);
    const requests = K.SigningRequests.parse(
      (await call(w, "GET", "/api/v2/account/signing-requests", "signer")).data,
    );
    expect(requests.map((x) => x.document.id)).toEqual([id]);
    // Once named, the admin can no longer sign it; the signer can.
    const asAdmin = await signPayload(id, "admin");
    expect(
      (await call(w, "POST", `${C()}/documents/${id}/sign`, "admin", asAdmin.body)).status,
    ).toBe(403);
    const asSigner = await signPayload(id, "signer");
    expect(
      (
        await call(w, "POST", `${C()}/documents/${id}/sign`, "signer", {
          ...asSigner.body,
          accept_billing_invite: K.DocumentDetail.parse(seen.data).billing_invitation?.id,
        })
      ).status,
    ).toBe(200);
    expect((await store.signatureOf(w.db, id))?.email).toBe("signer@example.test");
    expect((await call(w, "GET", `${C()}/documents/${id}/signed.pdf`, "signer")).status).toBe(200);
    // They also accepted the Billing invitation and are now a member.
    const joined = await store.orgMembership(w.db, w.orgId, w.people.signer.appUserId as string);
    expect(joined).toMatchObject({ role: "billing", deleted_at: null });
    const [taken] = await w.db
      .select({ accepted: schema.org_invite.accepted_at })
      .from(schema.org_invite)
      .where(
        and(
          eq(schema.org_invite.org_id, w.orgId),
          eq(schema.org_invite.email, "signer@example.test"),
        ),
      );
    expect(taken?.accepted).toBeTruthy();
  });

  test("the invitation link greets the person named before sign-in, and only they can take it up", async () => {
    const pushed = K.PushOfferResponse.parse(
      (await call(w, "POST", `${S()}/offers`, "staff", offerBody())).data,
    );
    const id = pushed.document.id;
    // Someone new: an identity from the code sign-in, without the app user onboarding makes.
    const freshId = newId();
    await w.db.insert(schema.auth_user).values({
      id: freshId,
      name: "",
      email: "fresh@example.test",
      emailVerified: true,
      createdAt: w.clock.now,
      updatedAt: w.clock.now,
    });
    await w.db.insert(schema.directus_users).values({ id: freshId, email: "fresh@example.test" });
    (w.people as Record<string, unknown>).fresh = {
      appUserId: null,
      directusUserId: freshId,
      isStaff: false,
      email: "fresh@example.test",
    };
    const fresh = "fresh" as keyof World["people"];
    w.jobs.jobs.length = 0;
    const named = { name: "Taylor van Lake", email: "Fresh@Example.test", role: "Griffier" };
    expect((await call(w, "POST", `${C()}/documents/${id}/signer`, "admin", named)).status).toBe(
      200,
    );
    const [mail] = w.jobs.of("account.send-email");
    const link = new URL((mail as { data: { sign_url: string } }).data.sign_url);
    const token = link.searchParams.get("invite") as string;
    const invitePath = `${C()}/documents/${id}/invite`;

    // No session: the token is the access, and a wrong one reads as a wrong id.
    const seen = await call(w, "GET", `${invitePath}?invite=${token}`, null);
    expect(K.SignerInvite.parse(seen.data)).toEqual({
      organisation: { name: "Gemeente Testdorp" },
      inviter: { name: "admin" },
      document: {
        title: pushed.document.title,
        kind: "offer",
        reference: pushed.document.reference,
      },
      signer: {
        email: "fresh@example.test",
        first_name: "Taylor",
        last_name: "van Lake",
        role: "Griffier",
      },
      status: "open",
      has_account: false,
    });
    const wrong = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    expect((await call(w, "GET", `${invitePath}?invite=${wrong}`, null)).status).toBe(404);
    expect((await call(w, "GET", invitePath, null)).status).toBe(422);
    const signerSees = K.SignerInvite.parse(
      (await call(w, "GET", `${invitePath}?invite=${token}`, "signer")).data,
    );
    expect(signerSees).toMatchObject({
      status: "open",
      signer: { email: "fresh@example.test" },
      for_viewer: false,
    });

    // Taking it up needs the session of that address; the names land on someone new.
    const accept = { invite: token, first_name: "Taylor", last_name: "Lake" };
    expect((await call(w, "POST", `${invitePath}/accept`, null, accept)).status).toBe(401);
    expect((await call(w, "POST", `${invitePath}/accept`, "admin", accept)).status).toBe(403);
    const taken = await call(w, "POST", `${invitePath}/accept`, fresh, accept);
    expect(K.AcceptSignerInviteResponse.parse(taken.data)).toEqual({
      org_id: w.orgId,
      document_id: id,
    });
    expect((await store.identity(w.db, freshId))?.name).toBe("Taylor Lake");
    const [profile] = await w.db
      .select({ first: schema.directus_users.first_name, last: schema.directus_users.last_name })
      .from(schema.directus_users)
      .where(eq(schema.directus_users.id, freshId));
    expect(profile).toEqual({ first: "Taylor", last: "Lake" });
    // An existing account keeps its own name.
    expect(
      (
        await call(w, "POST", `${C()}/documents/${id}/signer`, "admin", {
          ...named,
          email: "signer@example.test",
        })
      ).status,
    ).toBe(200);
    expect((await call(w, "GET", `${invitePath}?invite=${token}`, null)).status).toBe(404);
    const again = new URL(
      (w.jobs.of("account.send-email").at(-1) as { data: { sign_url: string } }).data.sign_url,
    ).searchParams.get("invite") as string;
    expect(
      K.SignerInvite.parse((await call(w, "GET", `${invitePath}?invite=${again}`, null)).data),
    ).toMatchObject({ status: "open", has_account: true });
    expect(
      (await call(w, "POST", `${invitePath}/accept`, "signer", { ...accept, invite: again }))
        .status,
    ).toBe(200);
    expect((await store.identity(w.db, w.people.signer.directusUserId))?.name).toBe("signer");
  });

  test("naming a different signer is recorded as a replacement, and namings are limited per organisation", async () => {
    const pushed = K.PushOfferResponse.parse(
      (await call(w, "POST", `${S()}/offers`, "staff", offerBody())).data,
    );
    const id = pushed.document.id;
    const path = `${C()}/documents/${id}/signer`;
    const first = { name: "First Person", email: "first@example.test", role: null };
    const second = { name: "Second Person", email: "Second@Example.test", role: "Griffier" };
    const mine = async () =>
      (await store.events(w.db, w.orgId)).filter(
        (e) => e.subjectId === id && e.type.startsWith("document.signer_"),
      );
    expect((await call(w, "POST", path, "admin", first)).status).toBe(200);
    // The same person again changes nothing: no new invitation, nothing on the timeline.
    expect((await call(w, "POST", path, "admin", first)).status).toBe(200);
    expect((await mine()).map((e) => e.type)).toEqual(["document.signer_named"]);
    // Naming and changing the signer is for owners and admins (signer-naming tests).
    const r = await call(w, "POST", path, "admin", second);
    expect(K.NameSignerResponse.parse(r.data).signer.email).toBe("second@example.test");
    const replaced = (await mine()).find((e) => e.type === "document.signer_replaced");
    expect(replaced).toMatchObject({
      actorKind: "customer",
      actorUserId: w.people.admin.directusUserId,
      createdAt: w.clock.now,
      detail: {
        email: "second@example.test",
        name: "Second Person",
        previous_email: "first@example.test",
        previous_name: "First Person",
      },
    });
    const card = K.AccountCard.parse((await call(w, "GET", S(), "staff")).data);
    expect(card.timeline.some((e) => e.type === "document.signer_replaced")).toBe(true);

    // Ten an hour for the organisation, the namings above included; that owners and admins
    // share it is in the signer-naming tests. Each naming changes who signs: naming the one
    // already named costs nothing.
    const named = async () =>
      (await store.events(w.db, w.orgId)).filter((e) => e.type.startsWith("document.signer_"))
        .length;
    let status = 200;
    for (let i = 0; i < 10 && status === 200; i++)
      status = (await call(w, "POST", path, "admin", i % 2 ? second : first)).status;
    expect(status).toBe(429);
    expect(await named()).toBe(10);
    const signer = (await store.document(w.db, w.orgId, id))?.signerEmail;
    const third = { name: "Third Person", email: "third@example.test", role: null };
    expect((await call(w, "POST", path, "admin", third)).status).toBe(429);
    expect((await store.document(w.db, w.orgId, id))?.signerEmail).toBe(signer as string);
  });

  test("declining: refused for members, recorded and sent to sam", async () => {
    const pushed = K.PushOfferResponse.parse(
      (await call(w, "POST", `${S()}/offers`, "staff", offerBody())).data,
    );
    const id = pushed.document.id;
    expect((await call(w, "POST", `${C()}/documents/${id}/decline`, "member", {})).status).toBe(
      403,
    );
    w.jobs.jobs.length = 0;
    const r = await call(w, "POST", `${C()}/documents/${id}/decline`, "admin", {
      reason: "Te duur",
    });
    expect(K.DeclineResponse.parse(r.data).status).toBe("declined");
    expect(w.jobs.of("accounts.deliver-event")[0]?.payload).toMatchObject({
      event: "account.document.declined",
      reason: "Te duur",
      declined_by: "admin@example.test",
    });
    expect((await store.task(w.db, w.orgId, pushed.task?.id as string))?.status).toBe("withdrawn");
    expect((await call(w, "POST", `${C()}/documents/${id}/decline`, "admin", {})).status).toBe(409);
  });

  test("superseding and voiding an unsigned offer withdraws its task", async () => {
    const first = K.PushOfferResponse.parse(
      (await call(w, "POST", `${S()}/offers`, "staff", offerBody())).data,
    );
    const second = K.PushOfferResponse.parse(
      (
        await call(
          w,
          "POST",
          `${S()}/offers`,
          "staff",
          offerBody({ supersedes_id: first.document.id }),
        )
      ).data,
    );
    expect(second.document.version).toBe(first.document.version + 1);
    expect((await store.document(w.db, w.orgId, first.document.id))?.status).toBe("void");
    expect((await store.task(w.db, w.orgId, first.task?.id as string))?.status).toBe("withdrawn");
    const voided = await call(w, "POST", `${S()}/documents/${second.document.id}/void`, "staff", {
      reason: "wrong seats",
    });
    expect(K.DocumentDetail.parse(voided.data).status).toBe("void");
    expect(
      (await call(w, "POST", `${S()}/documents/${second.document.id}/void`, "admin", {})).status,
    ).toBe(403);
  });

  // ── billing details ─────────────────────────────────────────────────
  test("billing details: validated, saved, the task done at once, the event and Slack", async () => {
    const good = {
      legal_name: "Gemeente Testdorp",
      billing_email: "Facturen@Testdorp.example",
      address_line1: "Dorpsstraat 1",
      postal_code: "1234 AB",
      city: "Testdorp",
      country: "NL",
      kvk_number: "12345678",
      po_number: "PO-2026-77",
      peppol_id: "0190:00000000000000000000",
    };
    expect((await call(w, "PUT", `${C()}/billing`, "member", good)).status).toBe(403);
    expect(
      (await call(w, "PUT", `${C()}/billing`, "admin", { ...good, kvk_number: null })).status,
    ).toBe(422);
    expect(
      (await call(w, "PUT", `${C()}/billing`, "admin", { ...good, billing_email: "no" })).status,
    ).toBe(422);
    w.jobs.jobs.length = 0;
    const r = await call(w, "PUT", `${C()}/billing`, "billing", good);
    expect(r.status).toBe(200);
    expect(K.BillingDetails.parse(r.data)).toMatchObject({
      billing_email: "facturen@testdorp.example",
      po_number: "PO-2026-77",
      // The code decides what is asked; the name is what reads on the invoice.
      country: "Netherlands",
      country_code: "NL",
      // A caller from before the question sends a KvK number alone: that says there is no VAT number.
      no_vat_number: true,
      invoice_portal: null,
    });
    expect(
      K.BillingDetails.parse((await call(w, "GET", `${C()}/billing`, "admin")).data).kvk_number,
    ).toBe("12345678");
    const task = (await store.tasks(w.db, w.orgId)).find((t) => t.kind === "billing_details");
    // Saving completes the task at once: no review by staff.
    expect(task?.status).toBe("done");
    expect(task?.nextReminderAt).toBeNull();
    expect(w.jobs.of("accounts.deliver-event")[0]?.payload).toMatchObject({
      event: "account.billing_details.updated",
      billing: {
        legal_name: "Gemeente Testdorp",
        kvk_number: "12345678",
        po_number: "PO-2026-77",
        no_vat_number: true,
        invoice_portal: null,
        address: { country: "Netherlands", country_code: "NL" },
      },
    });
    expect(w.jobs.of("accounts.notify-slack")[0]?.text).toContain("PO-2026-77");
    const review = await call(w, "POST", `${S()}/tasks/${task?.id}/review`, "staff", {
      decision: "approve",
    });
    expect(review.status).toBe(409);
  });

  test("billing details: Peppol from the directory, delivery by email when chosen, by customer or staff", async () => {
    const id = "iso6523-actorid-upis::0106:87654321";
    w.web.pages.set(
      `https://directory.peppol.eu/search/1.0/json?participant=${encodeURIComponent(id)}`,
      JSON.stringify({
        matches: [
          {
            participantID: { value: "0106:87654321" },
            entities: [{ name: [{ name: "Gemeente Testdorp" }] }],
          },
        ],
      }),
    );
    const looked = await call(w, "POST", `${C()}/peppol-lookup`, "billing", {
      kvk_number: "87654321",
    });
    expect(K.PeppolLookupResponse.parse(looked.data).match).toEqual({
      participant_id: "0106:87654321",
      name: "Gemeente Testdorp",
    });
    const details = {
      legal_name: "Gemeente Testdorp",
      billing_email: "facturen@testdorp.example",
      address_line1: "Dorpsstraat 1",
      postal_code: "1234 AB",
      city: "Testdorp",
      country: "NL",
      kvk_number: "87654321",
    };
    w.jobs.jobs.length = 0;
    const saved = K.BillingDetails.parse(
      (await call(w, "PUT", `${C()}/billing`, "billing", details)).data,
    );
    expect(saved).toMatchObject({
      peppol_id: "0106:87654321",
      peppol_match: { participant_id: "0106:87654321", name: "Gemeente Testdorp" },
      invoice_delivery: null,
    });
    expect(w.jobs.of("accounts.deliver-event")[0]?.payload).toMatchObject({
      billing: { peppol_id: "0106:87654321", invoice_delivery: "peppol" },
    });
    const byEmail = await call(w, "PUT", `${C()}/billing`, "billing", {
      ...details,
      invoice_delivery: "email",
    });
    expect(K.BillingDetails.parse(byEmail.data).invoice_delivery).toBe("email");
    const staff = await call(w, "PATCH", S(), "staff", { invoice_delivery: "peppol" });
    expect(staff.status).toBe(200);
    expect(
      K.BillingDetails.parse((await call(w, "GET", `${C()}/billing`, "admin")).data)
        .invoice_delivery,
    ).toBe("peppol");
  });

  test("billing details by country: the numbers asked, no VAT number said plainly, another way written as a question", async () => {
    const details = {
      legal_name: "Beispielstadt Verwaltung",
      billing_email: "rechnung@beispielstadt.example",
      address_line1: "Rathausplatz 1",
      postal_code: "12345",
      city: "Beispielstadt",
    };
    const put = (over: Record<string, unknown>) =>
      call(w, "PUT", `${C()}/billing`, "billing", { ...details, ...over });
    const fields = (r: { data: unknown }) =>
      (r.data as { detail: { loc: string[]; type: string }[] }).detail.map(
        (d) => `${d.loc[1]}: ${d.type}`,
      );

    // Each refusal names the field to fix, with the code the form words.
    const refusals: [Record<string, unknown>, string[]][] = [
      [{}, ["country_code: field.required"]],
      [{ country: "Atlantis" }, ["country_code: field.required"]],
      [{ country_code: "DE" }, ["vat_id: field.required"]],
      [{ country_code: "DE", vat_id: "DE12" }, ["vat_id: field.invalid"]],
      [{ country_code: "DE", vat_id: "NL001234567B01" }, ["vat_id: field.invalid"]],
      [{ country_code: "BE", no_vat_number: true }, ["kbo_number: field.required"]],
      [{ country_code: "NL" }, ["vat_id: field.required"]],
      [{ country_code: "NL", no_vat_number: true }, ["kvk_number: field.required"]],
      [
        { country_code: "NL", kvk_number: "12345678", no_vat_number: false },
        ["vat_id: field.required"],
      ],
      [{ country_code: "NL", kvk_number: "1234" }, ["kvk_number: field.invalid"]],
      [
        { country_code: "NL", kvk_number: "12345678", invoice_delivery: "other" },
        ["invoice_portal: field.required"],
      ],
      [
        { country_code: "NL", kvk_number: "12345678", peppol_id: "12345678" },
        ["peppol_id: field.invalid"],
      ],
    ];
    for (const [over, expected] of refusals) {
      const r = await put(over);
      expect([r.status, fields(r)]).toEqual([422, expected]);
    }

    // Another EU country with no VAT number: complete without any number, by its own word.
    // Invoices another way: what they wrote is saved, and is their question to dembrane.
    const questions = async () =>
      K.AccountPage.parse((await call(w, "GET", C(), "billing")).data).tickets;
    const before = (await questions()).length;
    const german = {
      country_code: "de",
      no_vat_number: true,
      invoice_delivery: "other",
      invoice_portal: " We use the Example supplier portal. ",
    };
    w.jobs.jobs.length = 0;
    expect(K.BillingDetails.parse((await put(german)).data)).toMatchObject({
      country: "Germany",
      country_code: "DE",
      vat_id: null,
      no_vat_number: true,
      kvk_number: null,
      invoice_delivery: "other",
      invoice_portal: "We use the Example supplier portal.",
    });
    expect(billingComplete(await store.billing(w.db, w.orgId))).toBe(true);
    const events = w.jobs.of("accounts.deliver-event").map((j) => j.payload);
    expect(events[0]).toMatchObject({
      event: "account.billing_details.updated",
      billing: {
        vat_id: null,
        no_vat_number: true,
        invoice_delivery: "other",
        invoice_portal: "We use the Example supplier portal.",
        address: { country: "Germany", country_code: "DE" },
      },
    });
    expect(events[1]).toMatchObject({
      event: "account.ticket.opened",
      ticket: {
        subject: "How we receive invoices",
        message: "We use the Example supplier portal.",
      },
    });
    expect(w.jobs.of("accounts.notify-slack").map((j) => j.text)).toContainEqual(
      expect.stringContaining("New question from"),
    );
    const asked = await questions();
    expect(asked).toHaveLength(before + 1);
    expect(asked[0]).toMatchObject({
      subject: "How we receive invoices",
      status: "waiting_on_dembrane",
      messages: [{ from: "customer", body: "We use the Example supplier portal." }],
    });
    // The same words saved again ask nothing new; other words are a new question.
    await put(german);
    expect(await questions()).toHaveLength(before + 1);
    await put({ ...german, invoice_portal: "By post, to the address above." });
    expect(await questions()).toHaveLength(before + 2);

    // Staff switch between what Exact sends itself; that ends the other way, which is the customer's to choose.
    expect((await call(w, "PATCH", S(), "staff", { invoice_delivery: "other" })).status).toBe(422);
    expect((await call(w, "PATCH", S(), "staff", { invoice_delivery: "email" })).status).toBe(200);
    expect(
      K.BillingDetails.parse((await call(w, "GET", `${C()}/billing`, "admin")).data),
    ).toMatchObject({ invoice_delivery: "email", invoice_portal: null });

    // Belgium: a VAT number typed the Belgian way is stored clean; without one, the KBO number.
    expect(
      K.BillingDetails.parse((await put({ country_code: "BE", vat_id: "be 0123.456.789" })).data),
    ).toMatchObject({ country: "Belgium", vat_id: "BE0123456789", no_vat_number: false });
    expect(
      K.BillingDetails.parse(
        (await put({ country_code: "BE", no_vat_number: true, kbo_number: "0123456789" })).data,
      ),
    ).toMatchObject({ vat_id: null, no_vat_number: true, kbo_number: "0123.456.789" });

    // The Netherlands follows the same pattern: a VAT number, or none and the KvK number.
    expect(
      K.BillingDetails.parse(
        (await put({ country_code: "NL", no_vat_number: true, kvk_number: "1234 5678" })).data,
      ),
    ).toMatchObject({ vat_id: null, no_vat_number: true, kvk_number: "12345678" });

    // Outside the EU nothing more is asked.
    expect(K.BillingDetails.parse((await put({ country: "United States" })).data)).toMatchObject({
      country: "United States",
      country_code: "US",
      no_vat_number: null,
    });
    expect(billingComplete(await store.billing(w.db, w.orgId))).toBe(true);

    // A caller from before sends the country as a name; the Dutch council is back for what follows.
    const dutch = K.BillingDetails.parse(
      (
        await call(w, "PUT", `${C()}/billing`, "billing", {
          legal_name: "Gemeente Testdorp",
          billing_email: "facturen@testdorp.example",
          address_line1: "Dorpsstraat 1",
          postal_code: "1234 AB",
          city: "Testdorp",
          country: "Nederland",
          kvk_number: "1234 5678",
          vat_id: "nl 0012.34.567 b01",
        })
      ).data,
    );
    expect(dutch).toMatchObject({
      country: "Netherlands",
      country_code: "NL",
      kvk_number: "12345678",
      vat_id: "NL001234567B01",
      kbo_number: null,
      no_vat_number: false,
    });
    // What a signer need not type names the country in the document's language: this offer is Dutch.
    expect(
      K.DocumentDetail.parse((await call(w, "GET", `${C()}/documents/${offerId}`, "admin")).data)
        .prefill,
    ).toEqual({
      organisation: "Gemeente Testdorp",
      address: "Dorpsstraat 1, 1234 AB Testdorp, Nederland",
      po_number: null,
    });
  });

  test("a repeat offer after complete billing details asks for none: no new task, signing leaves them done", async () => {
    const billingTasks = async () =>
      (await store.tasks(w.db, w.orgId)).filter((t) => t.kind === "billing_details");
    expect((await billingTasks()).map((t) => t.status)).toEqual(["done"]);
    const pushed = K.PushOfferResponse.parse(
      (await call(w, "POST", `${S()}/offers`, "staff", offerBody({ language: "en" }))).data,
    );
    expect((await billingTasks()).map((t) => t.status)).toEqual(["done"]);
    const { body } = await signPayload(pushed.document.id, "admin");
    expect(
      (await call(w, "POST", `${C()}/documents/${pushed.document.id}/sign`, "admin", body)).status,
    ).toBe(200);
    expect((await billingTasks()).map((t) => t.status)).toEqual(["done"]);
  });

  test("incomplete billing details still get exactly one locked task across offers", async () => {
    const account = await store.billing(w.db, w.orgId);
    await store.updateBilling(w.db, account?.id as string, { billing_city: null });
    for (let i = 0; i < 2; i++)
      K.PushOfferResponse.parse(
        (await call(w, "POST", `${S()}/offers`, "staff", offerBody({ language: "en" }))).data,
      );
    const open = (await store.tasks(w.db, w.orgId)).filter(
      (t) => t.kind === "billing_details" && t.status !== "done",
    );
    expect(open.map((t) => t.status)).toEqual(["locked"]);
    await store.updateBilling(w.db, account?.id as string, { billing_city: "Testdorp" });
  });

  // ── tasks ───────────────────────────────────────────────────────────
  test("tasks: staff create, customers submit text or files, staff approve, send back or withdraw", async () => {
    expect((await call(w, "POST", `${S()}/tasks`, "admin", { title: "x" })).status).toBe(403);
    expect((await call(w, "POST", `${S()}/tasks`, "staff", { title: "" })).status).toBe(422);
    const po = K.Task.parse(
      (
        await call(w, "POST", `${S()}/tasks`, "staff", {
          title: "Send us your PO number",
          reminder_interval_days: 3,
        })
      ).data,
    );
    expect(po.next_reminder_at).toBe("2026-10-01T09:00:00.000Z");
    const logo = K.Task.parse(
      (
        await call(w, "POST", `${S()}/tasks`, "staff", {
          title: "Upload your logo",
          kind: "upload",
        })
      ).data,
    );
    expect(
      (await call(w, "POST", `${C()}/tasks/${po.id}/submit`, "member", { response_text: "PO-1" }))
        .status,
    ).toBe(403);
    expect((await call(w, "POST", `${C()}/tasks/${po.id}/submit`, "admin", {})).status).toBe(422);
    w.jobs.jobs.length = 0;
    const sub = await call(w, "POST", `${C()}/tasks/${po.id}/submit`, "admin", {
      response_text: "PO-1",
    });
    expect(K.Task.parse(sub.data).status).toBe("submitted");
    expect(w.jobs.of("accounts.deliver-event")[0]?.payload).toMatchObject({
      event: "account.task.submitted",
      task: { id: po.id, response_text: "PO-1", has_file: false },
    });
    expect(
      (await call(w, "POST", `${C()}/tasks/${po.id}/submit`, "admin", { response_text: "again" }))
        .status,
    ).toBe(409);
    expect(
      (await call(w, "POST", `${C()}/tasks/${logo.id}/submit`, "admin", { response_text: "here" }))
        .status,
    ).toBe(422);
    const form = new FormData();
    form.set("response_text", "Ons logo");
    form.set("file", new File([png()], "logo.png", { type: "image/png" }));
    const up = await w.app.request(`${C()}/tasks/${logo.id}/submit`, {
      method: "POST",
      headers: { "x-as": "admin" },
      body: form,
    });
    expect(up.status).toBe(200);
    expect(K.Task.parse(await up.json()).response_file_name).toBe("logo.png");
    // Signing tasks settle by signing.
    const signing = (await store.tasks(w.db, w.orgId)).find((t) => t.kind === "sign");
    expect(
      (await call(w, "POST", `${C()}/tasks/${signing?.id}/submit`, "admin", { response_text: "x" }))
        .status,
    ).toBe(409);
    // Review.
    expect(
      (await call(w, "POST", `${S()}/tasks/${po.id}/review`, "staff", { decision: "send_back" }))
        .status,
    ).toBe(422);
    const back = K.Task.parse(
      (
        await call(w, "POST", `${S()}/tasks/${po.id}/review`, "staff", {
          decision: "send_back",
          note: "Dit is het offertenummer",
        })
      ).data,
    );
    expect(back.status).toBe("changes_requested");
    expect(back.next_reminder_at).toBe("2026-10-01T09:00:00.000Z");
    const withdrawn = K.Task.parse(
      (await call(w, "POST", `${S()}/tasks/${po.id}/review`, "staff", { decision: "withdraw" }))
        .data,
    );
    expect(withdrawn.status).toBe("withdrawn");
    expect(
      (await call(w, "POST", `${S()}/tasks/${po.id}/review`, "staff", { decision: "approve" }))
        .status,
    ).toBe(409);
    expect(
      K.Task.parse(
        (await call(w, "POST", `${S()}/tasks/${logo.id}/review`, "staff", { decision: "approve" }))
          .data,
      ).status,
    ).toBe("done");
  });

  test("check-ins: a task that waits on the customer asks the account's owner once per due time, and writes the customer nothing", async () => {
    const t = K.Task.parse(
      (await call(w, "POST", `${S()}/tasks`, "staff", { title: "Stuur de deelnemerslijst" })).data,
    );
    w.jobs.jobs.length = 0;
    const tick = (at: string) =>
      runRemindersTick({
        db: w.db,
        jobs: w.jobs,
        now: () => new Date(at),
        intervalDays: 7,
        logger: w.deps.logger,
      });
    expect(await tick("2026-10-04T09:00:00.000Z")).toBe(0);
    const due = await tick("2026-10-05T09:30:00.000Z");
    expect(due).toBeGreaterThanOrEqual(1);
    const queued = w.jobs.jobs.filter(
      (j) =>
        j.name === "accounts.task-reminder" && (j.payload as { taskId: string }).taskId === t.id,
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]?.workflowId).toBe(`accounts.reminder:${t.id}:2026-10-05T09:00:00.000Z`);
    expect((await store.task(w.db, w.orgId, t.id))?.nextReminderAt?.toISOString()).toBe(
      "2026-10-12T09:00:00.000Z",
    );
    // The same due time again does not queue a second ask.
    await tick("2026-10-05T09:45:00.000Z");
    expect(
      w.jobs.jobs.filter((j) => (j.payload as { taskId?: string }).taskId === t.id),
    ).toHaveLength(1);
    const run = queued[0]?.payload as { taskId: string; dueAt: string };
    const deps = {
      db: w.db,
      jobs: w.jobs,
      logger: w.deps.logger,
      dashboardUrl: "https://dash.test",
      now: () => new Date("2026-10-05T09:31:00Z"),
      samInbox: true,
      offerMessages: true,
    };
    const asks = () =>
      w.jobs
        .of(deliverSamMessage.name)
        .filter((m) => m.code === "echo_account_task_waiting_v1")
        .map((m) => JSON.parse(m.body as string).json);
    const asked = async () =>
      (await store.events(w.db, w.orgId)).filter(
        (e) => e.type === "task.check_in_asked" && e.subjectId === t.id,
      );

    // No inbox, or a sam that does not take the message yet: nobody is asked, and neither
    // the count nor the timeline says someone was.
    for (const off of [{ samInbox: false }, { offerMessages: false }])
      expect(await runTaskReminder({ ...deps, ...off }, run)).toBe("skipped");
    expect(asks()).toHaveLength(0);
    expect(await asked()).toHaveLength(0);
    expect((await store.task(w.db, w.orgId, t.id))?.remindersSent).toBe(0);

    expect(await runTaskReminder(deps, run)).toBe("asked");
    const [first] = asks();
    expect(first).toMatchObject({
      event: "account.task.waiting",
      timestamp: "2026-10-05T09:31:00.000Z",
      org: { id: w.orgId, name: "Gemeente Testdorp" },
      task: {
        id: t.id,
        title: "Stuur de deelnemerslijst",
        code: null,
        kind: "generic",
        document_id: null,
        status: "open",
        waiting_since: "2026-09-28T09:00:00.000Z",
        days_waiting: 7,
        times_asked: 1,
      },
      document: null,
      links: {
        account: `https://dash.test/admin/accounts/${w.orgId}`,
        document: null,
        customer: `https://dash.test/o/${w.orgId}/account`,
      },
    });
    // The signer named earlier joined as billing when they signed.
    expect(first.contacts).toEqual([
      { name: "signer", email: "signer@example.test", role: "billing" },
      { name: "admin", email: "admin@example.test", role: "admin" },
      { name: "billing", email: "billing@example.test", role: "billing" },
    ]);
    expect("account_manager" in first).toBe(true);
    expect((await asked()).map((e) => e.detail)).toEqual([
      { due_at: "2026-10-05T09:00:00.000Z", days_waiting: 7, times_asked: 1 },
    ]);
    // The next due time asks again, and says it is the second time.
    expect(
      await runTaskReminder(
        { ...deps, now: () => new Date("2026-10-12T09:01:00Z") },
        { taskId: t.id, dueAt: "2026-10-12T09:00:00.000Z" },
      ),
    ).toBe("asked");
    expect(asks()[1]?.task).toMatchObject({ days_waiting: 14, times_asked: 2 });
    expect((await store.task(w.db, w.orgId, t.id))?.remindersSent).toBe(2);
    // Nothing in this flow is an email: the customer hears from a person, not from echo.
    expect(w.jobs.of(sendEmail.name)).toHaveLength(0);

    // A task waiting on us, or done, asks nobody.
    await call(w, "POST", `${C()}/tasks/${t.id}/submit`, "admin", {
      response_text: "lijst.xlsx volgt",
    });
    expect(await runTaskReminder(deps, { taskId: t.id, dueAt: "2026-10-19T09:00:00.000Z" })).toBe(
      "skipped",
    );
    expect(asks()).toHaveLength(2);
    const locked = (await store.dueReminders(w.db, new Date("2030-01-01"), 500)).filter(
      (x) => x.status === "locked" || x.status === "submitted",
    );
    expect(locked).toHaveLength(0);
  });

  // ── questions ───────────────────────────────────────────────────────
  test("questions: customers open and reply, staff answer and close; a new question reaches sam and Slack", async () => {
    expect(
      (await call(w, "POST", `${C()}/tickets`, "member", { subject: "a", body: "b" })).status,
    ).toBe(403);
    expect(
      (await call(w, "POST", `${C()}/tickets`, "admin", { subject: "", body: "b" })).status,
    ).toBe(422);
    w.jobs.jobs.length = 0;
    const opened = await call(w, "POST", `${C()}/tickets`, "admin", {
      subject: "Kwartaalfacturen?",
      body: "Kan dat?",
    });
    expect(opened.status).toBe(201);
    const ticket = K.Ticket.parse(opened.data);
    expect(ticket.status).toBe("waiting_on_dembrane");
    expect(w.jobs.of("accounts.deliver-event")[0]?.payload).toMatchObject({
      event: "account.ticket.opened",
      ticket: { id: ticket.id, subject: "Kwartaalfacturen?", message: "Kan dat?" },
    });
    expect(w.jobs.of("accounts.notify-slack")[0]?.text).toContain("Kwartaalfacturen?");
    // A question from the AI models page says which provider it is about, for that page.
    const about = K.Ticket.parse(
      (
        await call(w, "POST", `${C()}/tickets`, "admin", {
          subject: "Google Cloud",
          body: "We would like to use it.",
          ai_provider: "google",
        })
      ).data,
    );
    const [event] = await w.db
      .select({ detail: schema.account_event.detail })
      .from(schema.account_event)
      .where(eq(schema.account_event.subjectId, about.id));
    expect(event?.detail).toEqual({ ai_provider: "google" });
    const answered = K.Ticket.parse(
      (await call(w, "POST", `${S()}/tickets/${ticket.id}/messages`, "staff", { body: "Ja." }))
        .data,
    );
    expect(answered.messages.map((m) => m.from)).toEqual(["customer", "dembrane"]);
    expect(answered.status).toBe("waiting_on_customer");
    expect(
      (await call(w, "POST", `${S()}/tickets/${ticket.id}/messages`, "billing", { body: "x" }))
        .status,
    ).toBe(403);
    const replied = K.Ticket.parse(
      (await call(w, "POST", `${C()}/tickets/${ticket.id}/messages`, "billing", { body: "Dank!" }))
        .data,
    );
    expect(replied.status).toBe("waiting_on_dembrane");
    // Staff see who wrote each customer message, as the support inbox names them.
    const authors = (t: K.TicketT | undefined) => t?.messages.map((m) => m.author_name);
    const card = K.AccountCard.parse((await call(w, "GET", S(), "staff")).data);
    expect(card.tickets.find((t) => t.id === ticket.id)).toMatchObject({
      subject: ticket.subject,
      summary_only: true,
      messages: [],
    });
    const detail = K.Ticket.parse(
      (await call(w, "GET", `${S()}/tickets/${ticket.id}`, "staff")).data,
    );
    expect(authors(detail)).toEqual(["admin", null, "billing"]);
    const page = K.AccountPage.parse((await call(w, "GET", C(), "admin")).data);
    expect(authors(page.tickets.find((t) => t.id === ticket.id))).toEqual([null, null, null]);
    expect(
      K.Ticket.parse((await call(w, "POST", `${S()}/tickets/${ticket.id}/close`, "staff")).data)
        .status,
    ).toBe("resolved");
    const staffOpened = await call(w, "POST", `${S()}/tickets`, "staff", {
      subject: "Logo?",
      body: "Welke kleur?",
    });
    expect(K.Ticket.parse(staffOpened.data).status).toBe("waiting_on_customer");
    expect(
      (await call(w, "POST", `${C()}/tickets/${ticket.id}/messages`, "outsider", { body: "x" }))
        .status,
    ).toBe(404);
  });

  test("a customer reply alerts an authorised support assignee without copying the question", async () => {
    await w.db.insert(schema.staff_policy_grant).values({
      id: newId(),
      appUserId: w.people.staff.appUserId as string,
      policy: "staff:support",
      access: "write",
      reason: "Handle support replies",
      createdAt: w.clock.now,
    });
    const opened = await call(w, "POST", `${C()}/tickets`, "admin", {
      subject: "BTW?",
      body: "Hoe?",
    });
    const ticket = K.Ticket.parse(opened.data);
    await w.db.execute(
      sql`update support_ticket set assignee_user_id = ${w.people.staff.directusUserId} where id = ${ticket.id}`,
    );
    w.jobs.jobs.length = 0;
    await call(w, "POST", `${C()}/tickets/${ticket.id}/messages`, "billing", { body: "Nog iets" });
    expect(
      w.jobs
        .of(sendEmail.name)
        .map((m) => [(m as { template: string }).template, (m as { to: string }).to]),
    ).toEqual([["support_requester_replied", w.people.staff.email]]);
    expect(w.jobs.of(sendEmail.name)[0]).toMatchObject({ data: { content: "pointer" } });
    expect(JSON.stringify(w.jobs.of(sendEmail.name))).not.toContain("Nog iets");
  });

  // main's frontend/src/features/accounts/contract/contract.gen.ts, which tabs opened before this release run.
  const MainTicket = z.object({
    id: z.uuid(),
    subject: z.string(),
    status: z.enum(["open", "waiting_on_customer", "waiting_on_dembrane", "closed"]),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
    closed_at: z.iso.datetime({ offset: true }).nullable(),
    messages: z.array(
      z.object({
        id: z.uuid(),
        body: z.string(),
        from: z.enum(["customer", "dembrane"]),
        created_at: z.iso.datetime({ offset: true }),
      }),
    ),
  });

  test("a tab still on the previous release reads every question answer, resolved ones included", async () => {
    const opened = await call(w, "POST", `${C()}/tickets`, "admin", {
      subject: "Oud tabblad?",
      body: "Werkt dit nog?",
    });
    const id = K.Ticket.parse(opened.data).id;
    const answered = await call(w, "POST", `${S()}/tickets/${id}/messages`, "staff", {
      body: "Ja.",
    });
    const replied = await call(w, "POST", `${C()}/tickets/${id}/messages`, "billing", {
      body: "Dank",
    });
    const closed = await call(w, "POST", `${S()}/tickets/${id}/close`, "staff");
    const staffOpened = await call(w, "POST", `${S()}/tickets`, "staff", {
      subject: "Logo?",
      body: "Welke kleur?",
    });
    const page = (await call(w, "GET", C(), "admin")).data as { tickets: unknown[] };
    const card = (await call(w, "GET", S(), "staff")).data as { tickets: unknown[] };
    const answers = [opened, answered, replied, closed, staffOpened].map((r) => r.data);
    for (const a of [...answers, ...page.tickets, ...card.tickets]) {
      expect(MainTicket.safeParse(a).error?.issues ?? []).toEqual([]);
      expect(K.Ticket.safeParse(a).error?.issues ?? []).toEqual([]);
    }
    expect(MainTicket.parse(closed.data)).toMatchObject({
      status: "closed",
      closed_at: expect.any(String),
    });
    expect(K.Ticket.parse(closed.data)).toMatchObject({
      status: "resolved",
      resolved_at: expect.any(String),
    });
  });

  test("a question or reply sent twice under one id is written once and answers as the first did", async () => {
    w.jobs.jobs.length = 0;
    const id = newId();
    const ask = (as: "admin" | "billing", body = "Kan dat?") =>
      call(w, "POST", `${C()}/tickets`, as, { id, subject: "Dubbel?", body });
    const first = await ask("admin");
    const again = await ask("admin");
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(K.Ticket.parse(again.data)).toEqual(K.Ticket.parse(first.data));
    const code = (r: { status: number; data: unknown }) => [
      r.status,
      (r.data as { code?: string }).code,
    ];
    expect(code(await ask("billing"))).toEqual([409, "support.duplicate_id"]);
    expect(code(await ask("admin", "Toch anders"))).toEqual([409, "support.duplicate_id"]);
    const told = w.jobs
      .of("accounts.deliver-event")
      .filter((j) => (j.payload as { ticket?: { id: string } }).ticket?.id === id);
    expect([told.length, w.jobs.of("accounts.notify-slack").length]).toEqual([1, 1]);

    const rid = newId();
    const reply = (as: "admin" | "billing", body = "Nog iets") =>
      call(w, "POST", `${C()}/tickets/${id}/messages`, as, { id: rid, body });
    const replied = await reply("billing");
    const replayed = await reply("billing");
    expect([replied.status, replayed.status]).toEqual([200, 200]);
    expect(K.Ticket.parse(replayed.data).messages.map((m) => m.id)).toEqual(
      K.Ticket.parse(replied.data).messages.map((m) => m.id),
    );
    expect(code(await reply("admin"))).toEqual([409, "support.duplicate_id"]);
    const timeline = await w.db
      .select({ type: schema.account_event.type })
      .from(schema.account_event)
      .where(eq(schema.account_event.subjectId, id));
    expect(timeline.map((e) => e.type).sort()).toEqual(["ticket.opened", "ticket.replied"]);
  });

  test("a staff reply sent twice under one id is written, told and emailed once", async () => {
    const opened = await call(w, "POST", `${C()}/tickets`, "admin", {
      subject: "Twee keer?",
      body: "Hallo",
    });
    const ticket = K.Ticket.parse(opened.data);
    w.jobs.jobs.length = 0;
    const id = newId();
    const reply = (body = "Opgelost") =>
      call(w, "POST", `${S()}/tickets/${ticket.id}/messages`, "staff", { id, body, close: true });
    const first = await reply();
    const again = await reply();
    expect([first.status, again.status]).toEqual([200, 200]);
    expect(K.Ticket.parse(again.data)).toEqual(K.Ticket.parse(first.data));
    expect(K.Ticket.parse(first.data).messages.map((m) => m.id)).toContain(id);
    const code = (r: { status: number; data: unknown }) => [
      r.status,
      (r.data as { code?: string }).code,
    ];
    expect(code(await reply("Toch anders"))).toEqual([409, "support.duplicate_id"]);
    const asCustomer = await call(w, "POST", `${C()}/tickets/${ticket.id}/messages`, "admin", {
      id,
      body: "Opgelost",
    });
    expect(code(asCustomer)).toEqual([409, "support.duplicate_id"]);
    const mailed = w.jobs.of(sendEmail.name).map((m) => (m as { to: string }).to);
    expect(mailed).toEqual([w.people.admin.email]);
    const timeline = await w.db
      .select({ type: schema.account_event.type })
      .from(schema.account_event)
      .where(eq(schema.account_event.subjectId, ticket.id));
    expect(timeline.map((e) => e.type).sort()).toEqual(["ticket.closed", "ticket.opened"]);
  });

  test("a reply on a question nobody took emails nobody; staff closing it tells the asker once", async () => {
    const opened = await call(w, "POST", `${C()}/tickets`, "admin", {
      subject: "Factuur?",
      body: "Waar?",
    });
    const ticket = K.Ticket.parse(opened.data);
    w.jobs.jobs.length = 0;
    await call(w, "POST", `${C()}/tickets/${ticket.id}/messages`, "billing", {
      body: "Nog iets",
    });
    for (let i = 0; i < 2; i++) await call(w, "POST", `${S()}/tickets/${ticket.id}/close`, "staff");
    expect(
      w.jobs
        .of(sendEmail.name)
        .map((m) => [(m as { template: string }).template, (m as { to: string }).to]),
    ).toEqual([["support_resolved", w.people.admin.email]]);
  });

  test("staff account routes reach account questions only, not the org's support tickets", async () => {
    const id = newId();
    await w.db.execute(sql`insert into support_ticket (id, org_id, scope, subject, status)
      values (${id}, ${w.orgId}, 'workspace', 'Workspace help', 'waiting_on_dembrane')`);
    w.jobs.jobs.length = 0;
    expect(
      (await call(w, "POST", `${S()}/tickets/${id}/messages`, "staff", { body: "x" })).status,
    ).toBe(404);
    expect((await call(w, "POST", `${S()}/tickets/${id}/close`, "staff")).status).toBe(404);
    expect((await call(w, "GET", `${S()}/tickets/${id}`, "staff")).status).toBe(404);
    const privateId = newId();
    await w.db.execute(sql`insert into support_ticket(id,org_id,scope,kind,subject,status)
      values (${privateId},${w.orgId},'account','internal','Private topic','waiting_on_dembrane')`);
    expect((await call(w, "GET", `${S()}/tickets/${privateId}`, "staff")).status).toBe(404);
    expect((await call(w, "POST", `${S()}/tickets/${privateId}/close`, "staff")).status).toBe(404);
    expect(JSON.stringify((await call(w, "GET", S(), "staff")).data)).not.toContain(
      "Private topic",
    );
    const [row] = await w.db.execute(sql`select status from support_ticket where id = ${id}`);
    expect(row).toMatchObject({ status: "waiting_on_dembrane" });
    expect(w.jobs.of(sendEmail.name)).toHaveLength(0);
  });

  test("account keys cannot read questions or write through endpoints that can email customers", async () => {
    const body = "Confidential account message";
    const ticket = K.Ticket.parse(
      (await call(w, "POST", `${C()}/tickets`, "admin", { subject: "Billing period", body })).data,
    );
    const path = `${S()}/tickets/${ticket.id}`;
    const question = { subject: "From the team", body: "Checking in" };
    w.jobs.jobs.length = 0;
    const card = K.AccountCard.parse((await call(w, "GET", S(), "key")).data);
    expect(card.tickets).toEqual([]);
    expect(JSON.stringify(card)).not.toContain(body);
    expect((await call(w, "GET", path, "key")).status).toBe(403);
    for (const result of [
      await call(w, "POST", `${S()}/tickets`, "key", question),
      await call(w, "POST", `${path}/messages`, "key", { body: question.body }),
      await call(w, "POST", `${path}/close`, "key"),
    ])
      expect(result).toMatchObject({ status: 403, data: { code: "staff.key_cannot_email" } });
    expect(w.jobs.of(sendEmail.name)).toHaveLength(0);
    expect((await call(w, "GET", path, "admin")).status).toBe(403);
    expect(
      (await call(w, "GET", `/api/v2/admin/accounts/${w.otherOrgId}/tickets/${ticket.id}`, "staff"))
        .status,
    ).toBe(404);
    const summary = K.AccountCard.parse((await call(w, "GET", S(), "scoped")).data);
    expect(JSON.stringify(summary)).not.toContain(body);
    const detail = K.Ticket.parse((await call(w, "GET", path, "scoped")).data);
    expect(detail.messages.map((m) => m.body)).toEqual([body]);
    expect(detail.status).toBe("waiting_on_dembrane");
  });

  test("a staff answer on a question emails the customer who asked, and only them", async () => {
    const ticket = K.Ticket.parse(
      (await call(w, "POST", `${C()}/tickets`, "admin", { subject: "Logo?", body: "Kleur?" })).data,
    );
    w.jobs.jobs.length = 0;
    await call(w, "POST", `${C()}/tickets/${ticket.id}/messages`, "billing", { body: "Ook?" });
    const answered = K.Ticket.parse(
      (
        await call(w, "POST", `${S()}/tickets/${ticket.id}/messages`, "staff", {
          body: "Blauw.",
          close: true,
        })
      ).data,
    );
    const reply = answered.messages.at(-1);
    expect(w.jobs.jobs.filter((j) => j.name === sendEmail.name)).toEqual([
      {
        name: sendEmail.name,
        workflowId: `support.replied:${reply?.id}`,
        payload: expect.objectContaining({
          to: w.people.admin.email,
          template: "support_reply",
          data: expect.objectContaining({
            content: "full",
            message: "Blauw.",
            resolved: "yes",
            ticket_url: `https://dash.test/en-US/support/${ticket.id}`,
          }),
        }),
      },
    ]);
  });

  test("an internal note shows in no ticket response, customer or staff", async () => {
    const note = "Internal: their contract renews in March";
    const ticket = K.Ticket.parse(
      (await call(w, "POST", `${C()}/tickets`, "admin", { subject: "Renewal?", body: "When?" }))
        .data,
    );
    await postMessage(w.db, {
      ticketId: ticket.id,
      authorUserId: w.people.staff.directusUserId,
      fromStaff: true,
      body: note,
      visibility: "internal_note",
      now: w.clock.now.toISOString(),
    });
    const bodies = (t: { messages: { body: string }[] }) => t.messages.map((m) => m.body);
    const replied = K.Ticket.parse(
      (await call(w, "POST", `${C()}/tickets/${ticket.id}/messages`, "admin", { body: "And?" }))
        .data,
    );
    expect(bodies(replied)).toEqual(["When?", "And?"]);
    const answered = K.Ticket.parse(
      (await call(w, "POST", `${S()}/tickets/${ticket.id}/messages`, "staff", { body: "March." }))
        .data,
    );
    expect(bodies(answered)).not.toContain(note);
    const detail = K.Ticket.parse(
      (await call(w, "GET", `${S()}/tickets/${ticket.id}`, "staff")).data,
    );
    expect(bodies(detail)).toEqual(["When?", "And?", "March."]);
    const page = K.AccountPage.parse((await call(w, "GET", C(), "admin")).data);
    const card = K.AccountCard.parse((await call(w, "GET", S(), "staff")).data);
    for (const listed of [page.tickets, card.tickets])
      expect(listed.flatMap(bodies)).not.toContain(note);
  });

  test("a booked call lands on the timeline", async () => {
    expect((await call(w, "POST", `${C()}/booking`, "member", { uid: "cal-1" })).status).toBe(403);
    expect((await call(w, "POST", `${C()}/booking`, "admin", {})).status).toBe(422);
    const r = await call(w, "POST", `${C()}/booking`, "admin", {
      uid: "cal-1",
      start: "2026-10-02T10:00:00Z",
      status: "accepted",
    });
    expect(K.BookingResponse.parse(r.data).recorded).toBe(true);
    expect(
      (await store.events(w.db, w.orgId)).some(
        (e) => e.type === "booking.recorded" && e.subjectId === "cal-1",
      ),
    ).toBe(true);
    // ACCOUNTS_EVENTS_URL never carried bookings; without sam's inbox none leaves echo.
    expect(
      w.jobs
        .of("accounts.deliver-event")
        .filter(
          (j) => j.payload && (j.payload as { event?: string }).event === "account.call.booked",
        ),
    ).toHaveLength(0);
    expect(
      w.jobs.of("webhooks.sam-inbox").filter((j) => j.code === "echo_account_call_booked_v1"),
    ).toHaveLength(0);
  });

  test("with sam's inbox on, a booked call goes there as echo_account_call_booked_v1", async () => {
    const settings = w.deps.settings as { samInbox: boolean };
    settings.samInbox = true;
    try {
      const r = await call(w, "POST", `${C()}/booking`, "admin", {
        uid: "cal-2",
        start: "2026-10-03T10:00:00Z",
        status: "accepted",
      });
      expect(r.status).toBe(200);
      const [m] = w.jobs
        .of("webhooks.sam-inbox")
        .filter((j) => j.code === "echo_account_call_booked_v1");
      expect(m).toBeDefined();
      const event = (await store.events(w.db, w.orgId)).find((e) => e.subjectId === "cal-2");
      expect(m?.id).toBe(event?.id);
      expect(JSON.parse(String(m?.body)).json).toMatchObject({
        id: event?.id,
        event: "account.call.booked",
        org: { id: w.orgId, name: "Gemeente Testdorp" },
        booking: { uid: "cal-2", start: "2026-10-03T10:00:00Z", status: "accepted" },
      });
    } finally {
      settings.samInbox = false;
    }
  });

  // ── invoices ────────────────────────────────────────────────────────
  test("a failed invoice upload leaves no file, status change or payment URL behind", async () => {
    const invoice = {
      number: "2026-0423",
      issued_on: "2026-09-28",
      due_on: "2026-10-28",
      subtotal_cents: 10000,
      vat_cents: 2100,
      total_cents: 12100,
      status: "open",
    };
    const path = `${S()}/invoices/EX-RETRY`;
    const initial = await call(w, "PUT", path, "key", invoice);
    expect(initial.status).toBe(200);
    const original = w.files.put;
    const staged: string[] = [];
    w.files.put = async (key, bytes, type) => {
      staged.push(key);
      await original.call(w.files, key, bytes, type);
      throw new Error("test storage could not confirm upload");
    };
    const next = {
      ...invoice,
      status: "paid",
      payment_url: "https://www.mollie.com/checkout/test",
      pdf_base64: Buffer.from("%PDF-test").toString("base64"),
    };
    try {
      expect((await call(w, "PUT", path, "key", next)).status).toBe(500);
    } finally {
      w.files.put = original;
    }
    expect(staged).toHaveLength(1);
    expect(await w.files.exists(staged[0]!)).toBe(false);
    expect(await store.documentByExactId(w.db, "EX-RETRY")).toMatchObject({
      invoiceStatus: "open",
      paymentUrl: null,
      fileKey: null,
    });
    expect((await call(w, "PUT", path, "key", next)).status).toBe(200);
  });

  test("a legacy invoice with only the terms hash remains readable at its original key", async () => {
    const invoice = {
      number: "2026-0419",
      issued_on: "2026-09-28",
      due_on: "2026-10-28",
      subtotal_cents: 10000,
      vat_cents: 2100,
      total_cents: 12100,
      status: "open",
    };
    const path = `${S()}/invoices/EX-LEGACY`;
    const doc = K.DocumentDetail.parse((await call(w, "PUT", path, "staff", invoice)).data);
    const key = `accounts/${w.orgId}/invoices/${doc.id}.pdf`;
    await w.files.put(key, "%PDF-legacy", "application/pdf");
    await store.updateDocument(w.db, doc.id, { fileKey: key });
    const read = () => call(w, "GET", `${C()}/documents/${doc.id}/file`, "billing");
    const legacy = await read();
    expect(legacy.status).toBe(200);
    expect(new TextDecoder().decode(legacy.data as Uint8Array)).toBe("%PDF-legacy");
    const replace = await call(w, "PUT", path, "staff", {
      ...invoice,
      pdf_base64: Buffer.from("%PDF-different").toString("base64"),
    });
    expect(replace.status).toBe(409);
    expect((await read()).status).toBe(200);
  });

  test("concurrent first uploads keep exactly one invoice PDF and retries preserve it", async () => {
    const invoice = {
      number: "2026-0422",
      issued_on: "2026-09-28",
      due_on: "2026-10-28",
      subtotal_cents: 10000,
      vat_cents: 2100,
      total_cents: 12100,
      status: "open",
    };
    const path = `${S()}/invoices/EX-CONCURRENT`;
    const upload = async (data: string) =>
      call(w, "PUT", path, "key", { ...invoice, pdf_base64: Buffer.from(data).toString("base64") });
    const pdfs = ["%PDF-file-A", "%PDF-file-B"];
    const results = await Promise.all(pdfs.map(upload));
    expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
    const winner = results.findIndex((r) => r.status === 200);
    const doc = K.DocumentDetail.parse(results[winner]?.data);
    const stored = await call(w, "GET", `${C()}/documents/${doc.id}/file`, "billing");
    expect(Buffer.from(stored.data as Uint8Array).toString()).toBe(pdfs[winner]!);
    const repeat = await upload(pdfs[winner]!);
    expect(repeat.status).toBe(200);
    expect(K.DocumentDetail.parse(repeat.data).id).toBe(doc.id);
    // The attachment binds its own digest. The invoice row hashes the terms.
    const persisted = await store.documentByExactId(w.db, "EX-CONCURRENT");
    await w.files.put(persisted!.fileKey!, "%PDF-wrong", "application/pdf");
    const tampered = await call(w, "GET", `${C()}/documents/${doc.id}/file`, "billing");
    expect(tampered.status).toBe(409);
    expect(tampered.data).toMatchObject({ code: "document.file_integrity" });
    expect((await upload(pdfs[winner]!)).status).toBe(409);
  });

  test("invoice mirrors: sam upserts on the Exact id; bank details always, Mollie only when present", async () => {
    const inv = {
      number: "2026-0421",
      issued_on: "2026-09-28",
      due_on: "2026-10-28",
      subtotal_cents: 125000,
      vat_cents: 26250,
      total_cents: 151250,
      status: "open",
      offer_id: offerId,
    };
    const path = `${S()}/invoices/EX-1`;
    expect((await call(w, "PUT", path, "admin", inv)).status).toBe(403);
    expect((await call(w, "PUT", path, "staff", { ...inv, total_cents: 1 })).status).toBe(422);
    const created = K.DocumentDetail.parse((await call(w, "PUT", path, "staff", inv)).data);
    expect(created.kind).toBe("invoice");
    expect(created.invoice?.bank_transfer).toEqual({
      iban: "NL49 RABO 0318910535",
      bic: "RABONL2U",
      account_name: "Dembrane B.V.",
      reference: "2026-0421",
    });
    expect(created.invoice?.payment_url).toBeNull();
    const pdf = Buffer.from(await (await PDFDocument.create()).save());
    const paid = K.DocumentDetail.parse(
      (
        await call(w, "PUT", path, "staff", {
          ...inv,
          status: "paid",
          payment_url: "https://www.mollie.com/checkout/abc",
          pdf_base64: pdf.toString("base64"),
        })
      ).data,
    );
    expect(paid.id).toBe(created.id);
    expect(paid.invoice?.status).toBe("paid");
    expect(paid.invoice?.paid_at).toBeTruthy();
    expect(paid.invoice?.payment_url).toBe("https://www.mollie.com/checkout/abc");
    expect(paid.file_url).toBe(`/api/v2/admin/accounts/${w.orgId}/documents/${created.id}/file`);
    expect(
      (
        await call(w, "PUT", path, "staff", {
          ...inv,
          pdf_base64: Buffer.from("%PDF-wrong amount").toString("base64"),
          subtotal_cents: 100000,
          vat_cents: 21000,
          total_cents: 121000,
        })
      ).status,
    ).toBe(409);
    const customerFile = async () =>
      (await call(w, "GET", `${C()}/documents/${created.id}/file`, "billing")).data;
    expect(await customerFile()).toEqual(new Uint8Array(pdf));
    const replacement = await call(w, "PUT", path, "staff", {
      ...inv,
      pdf_base64: Buffer.from("%PDF-replacement").toString("base64"),
    });
    expect(replacement.status).toBe(409);
    expect(replacement.data).toMatchObject({ code: "billing.invoice_immutable" });
    expect(await customerFile()).toEqual(new Uint8Array(pdf));
    const replay = await call(w, "PUT", path, "staff", {
      ...inv,
      status: "paid",
      pdf_base64: pdf.toString("base64"),
    });
    expect(replay.status).toBe(200);
    expect(await customerFile()).toEqual(new Uint8Array(pdf));
    expect(
      (await call(w, "PUT", `/api/v2/admin/accounts/${w.otherOrgId}/invoices/EX-1`, "staff", inv))
        .status,
    ).toBe(409);
    const page = K.AccountPage.parse((await call(w, "GET", C(), "billing")).data);
    expect(page.documents.find((d) => d.kind === "invoice")?.invoice?.bank_transfer.iban).toBe(
      "NL49 RABO 0318910535",
    );
    expect((await call(w, "GET", `${C()}/documents/${created.id}/file`, "billing")).status).toBe(
      200,
    );
  });

  // ── other documents ─────────────────────────────────────────────────
  test("documents: text documents get a signing block; an uploaded PDF waits for fields, then is sent", async () => {
    const text = K.PushDocumentResponse.parse(
      (
        await call(w, "POST", `${S()}/documents`, "staff", {
          kind: "other",
          title: "Werkplan workshop",
          body: "# Werkplan\n\nWe beginnen om 9 uur.",
          requires_signature: true,
          task: { title: "Teken het werkplan" },
        })
      ).data,
    );
    expect(text.document.status).toBe("sent");
    expect(text.document.fields.at(-1)?.kind).toBe("signature");
    expect(text.task?.kind).toBe("sign");

    const upload = Buffer.from(
      await (
        await (async () => {
          const d = await PDFDocument.create();
          d.addPage();
          d.addPage();
          return d;
        })()
      ).save(),
    );
    const r = await call(w, "POST", `${S()}/documents`, "staff", {
      kind: "other",
      title: "Inkooporder",
      pdf_base64: upload.toString("base64"),
      requires_signature: true,
    });
    expect(r.status).toBe(201);
    const draft = K.PushDocumentResponse.parse(r.data).document;
    expect(draft.status).toBe("draft");
    expect(draft.page_count).toBe(2);
    // Drafts are not the customer's to see.
    expect((await call(w, "GET", `${C()}/documents/${draft.id}`, "admin")).status).toBe(404);
    const fieldsPath = `${S()}/documents/${draft.id}/fields`;
    expect((await call(w, "POST", `${S()}/documents/${draft.id}/send`, "staff", {})).status).toBe(
      422,
    );
    expect(
      (
        await call(w, "PUT", fieldsPath, "staff", {
          fields: [
            { page: 3, x: 0.1, y: 0.1, width: 0.2, height: 0.05, kind: "signature", label: "Sign" },
          ],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call(w, "PUT", fieldsPath, "staff", {
          fields: [
            { page: 1, x: 0.9, y: 0.1, width: 0.2, height: 0.05, kind: "signature", label: "Sign" },
          ],
        })
      ).status,
    ).toBe(422);
    expect((await call(w, "PUT", fieldsPath, "admin", { fields: [] })).status).toBe(403);
    const set = await call(w, "PUT", fieldsPath, "staff", {
      fields: [
        {
          page: 2,
          x: 0.1,
          y: 0.8,
          width: 0.3,
          height: 0.06,
          kind: "signature",
          label: "Handtekening",
        },
        { page: 2, x: 0.1, y: 0.7, width: 0.4, height: 0.03, kind: "name", label: "Naam" },
        {
          page: 1,
          x: 0.1,
          y: 0.2,
          width: 0.05,
          height: 0.03,
          kind: "checkbox",
          label: "Akkoord met levering",
        },
      ],
    });
    const placed = K.DocumentFields.parse(set.data);
    expect(placed.fields.map((f) => f.kind)).toEqual(["checkbox", "name", "signature"]);
    expect(
      K.DocumentFields.parse((await call(w, "GET", fieldsPath, "staff")).data).fields,
    ).toHaveLength(3);
    const sent = K.DocumentDetail.parse(
      (
        await call(w, "POST", `${S()}/documents/${draft.id}/send`, "staff", {
          task: { title: "Teken de inkooporder" },
        })
      ).data,
    );
    expect(sent.status).toBe("sent");
    expect((await call(w, "PUT", fieldsPath, "staff", { fields: [] })).status).toBe(409);
    expect((await call(w, "POST", `${S()}/documents/${draft.id}/send`, "staff", {})).status).toBe(
      409,
    );
    const { body } = await signPayload(draft.id, "admin");
    expect((await call(w, "POST", `${C()}/documents/${draft.id}/sign`, "admin", body)).status).toBe(
      200,
    );
    expect(
      K.DocumentDetail.parse((await call(w, "GET", `${S()}/documents/${draft.id}`, "staff")).data)
        .signature?.values,
    ).toBeTruthy();

    expect(
      (
        await call(w, "POST", `${S()}/documents`, "staff", {
          kind: "other",
          title: "x",
          pdf_base64: Buffer.from("not a pdf at all").toString("base64"),
        })
      ).status,
    ).toBe(422);
    expect((await call(w, "POST", `${S()}/documents`, "staff", { kind: "other" })).status).toBe(
      422,
    );
  });

  test("the timeline and the card show all of it", async () => {
    const card = K.AccountCard.parse((await call(w, "GET", S(), "staff")).data);
    const types = new Set(card.timeline.map((e) => e.type));
    for (const t of [
      "document.sent",
      "document.signed",
      "document.declined",
      "billing_details.updated",
      "task.submitted",
      "ticket.opened",
    ])
      expect(types.has(t)).toBe(true);
    expect(card.documents.find((d) => d.id === offerId)?.signed_pdf_url).toBe(
      `/api/v2/admin/accounts/${w.orgId}/documents/${offerId}/signed.pdf`,
    );
    const rows = await w.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.account_signature);
    expect(rows[0]?.n).toBeGreaterThanOrEqual(4);
  });

  test("the staff card names the staff member behind a staff row, and no one else", async () => {
    const base = { orgId: w.orgId, type: "account.updated", createdAt: w.clock.now };
    const rows = {
      staff: newId(),
      gone: newId(),
      customer: newId(),
    };
    await store.insertEvent(w.db, {
      ...base,
      id: rows.staff,
      actorKind: "staff",
      actorUserId: w.people.staff.directusUserId,
    });
    // A staff user since deleted, and a customer row that carries a real user id.
    await store.insertEvent(w.db, {
      ...base,
      id: rows.gone,
      actorKind: "staff",
      actorUserId: newId(),
    });
    await store.insertEvent(w.db, {
      ...base,
      id: rows.customer,
      actorKind: "customer",
      actorUserId: w.people.admin.directusUserId,
    });
    const card = K.AccountCard.parse((await call(w, "GET", S(), "staff")).data);
    const nameOf = (id: string) => card.timeline.find((e) => e.id === id)?.actor_name;
    expect(nameOf(rows.staff)).toBe("staff");
    expect(nameOf(rows.gone)).toBeNull();
    expect(nameOf(rows.customer)).toBeNull();
  });

  test("the staff card gives a project's change the project's name", async () => {
    const projectId = newId();
    await w.db
      .insert(schema.project)
      .values({ id: projectId, name: "Example town", is_conversation_allowed: true });
    const eventId = newId();
    await store.insertEvent(w.db, {
      id: eventId,
      orgId: w.orgId,
      type: "project.ai_provider.changed",
      actorKind: "customer",
      subjectType: "project",
      subjectId: projectId,
      detail: { job: "analysis", before: null, after: "google" },
      createdAt: w.clock.now,
    });
    const card = K.AccountCard.parse((await call(w, "GET", S(), "staff")).data);
    expect(card.timeline.find((e) => e.id === eventId)?.detail).toEqual({
      job: "analysis",
      before: null,
      after: "google",
      project_name: "Example town",
    });
  });

  test("reminding the named signer sends the same link again and keeps the wait", async () => {
    const pushed = K.PushOfferResponse.parse(
      (await call(w, "POST", `${S()}/offers`, "staff", offerBody())).data,
    );
    const id = pushed.document.id;
    // Last in the file: an hour on, so the signer namings above no longer count to the limit.
    w.clock.now = new Date(w.clock.now.getTime() + 3_700_000);
    const remind = `${C()}/documents/${id}/signer/remind`;
    // Nobody named yet: the admins sign it themselves, so there is no one to remind.
    expect((await call(w, "POST", remind, "admin", {})).status).toBe(409);
    const person = { name: "Taylor Lake", email: "taylor@example.test", role: null };
    const named = K.NameSignerResponse.parse(
      (await call(w, "POST", `${C()}/documents/${id}/signer`, "admin", person)).data,
    );
    const link = () =>
      (w.jobs.of("account.send-email").at(-1) as { data: { sign_url: string } }).data.sign_url;
    const first = link();
    expect((await call(w, "POST", remind, "member", {})).status).toBe(403);
    const r = await call(w, "POST", remind, "billing", {});
    expect(r.status).toBe(200);
    expect(K.NameSignerResponse.parse(r.data).signer).toEqual({
      ...named.signer,
      reminded_at: w.clock.now.toISOString(),
    });
    expect(link()).toBe(first);
    // Once a day per document.
    expect((await call(w, "POST", remind, "admin", {})).status).toBe(429);
    const page = K.AccountPage.parse((await call(w, "GET", C(), "admin")).data);
    expect(page.documents.find((x) => x.id === id)?.signer?.reminded_at).toBe(
      w.clock.now.toISOString(),
    );
    const types = (await store.events(w.db, w.orgId))
      .filter((e) => e.subjectId === id)
      .map((e) => e.type);
    expect(types).toContain("document.signer_reminded");
  });
});
