import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { emailHandler, sendEmail } from "@dembrane/account";
import { newId } from "@dembrane/core";
import { schema } from "@dembrane/db";
import { MemoryMailer } from "@dembrane/mail";
import { eq } from "drizzle-orm";
import * as K from "../src/contract";
import { canDeliverAccountMail } from "../src/delivery";
import { accountsRoutes } from "../src/routes";
import { store } from "../src/storage";
import { admin, call, dropDatabase, silent, type World, world } from "./helpers";

// An account manager writes the people who run an account: a document withdrawn, a check-in
// on a waiting task. echo reads the facts, words and draws the email in each person's
// language, and queues one per person, replies going to the manager.
const run = admin ? describe : describe.skip;
const DB = `accounts_messages_${process.pid}`;

run("messages an account manager sends", () => {
  setDefaultTimeout(60_000);
  let w: World;
  const S = (org = w.orgId) => `/api/v2/admin/accounts/${org}`;
  type Job = {
    to: string;
    template: string;
    data: Record<string, string>;
    replyTo?: { email: string };
  };
  const queued = (template: string) =>
    (w.jobs.of(sendEmail.name) as Job[])
      .filter((j) => j.template === template)
      .sort((x, y) => x.to.localeCompare(y.to));
  const message = (body: Record<string, unknown>, as: keyof World["people"] = "staff") =>
    call(w, "POST", `${S()}/messages`, as, body);

  beforeAll(async () => {
    w = await world(DB, accountsRoutes);
    const anne = newId();
    await w.db
      .insert(schema.app_user)
      .values({ id: anne, email: "anne@dembrane.com", display_name: "Anne Jansen" });
    await w.db
      .insert(schema.billing_account)
      .values({ id: newId(), org_id: w.orgId, account_manager_id: anne });
  });
  afterAll(async () => {
    await w?.close();
    await dropDatabase(DB);
  });

  test("only staff, and each kind needs its subject", async () => {
    expect((await message({ kind: "task_reminder", task_id: null }, "admin")).status).toBe(403);
    expect((await message({ kind: "task_reminder" })).status).toBe(422);
    expect(
      (await message({ kind: "document_withdrawn", task_id: crypto.randomUUID() })).status,
    ).toBe(422);
    expect(
      (await message({ kind: "document_withdrawn", document_id: crypto.randomUUID() })).status,
    ).toBe(404);
    expect(
      (await message({ kind: "invoice_issued", document_id: crypto.randomUUID() })).status,
    ).toBe(422);
  });

  test("a withdrawal only for a withdrawn document; a check-in only for a waiting task", async () => {
    const offer = K.PushOfferResponse.parse(
      (
        await call(w, "POST", `${S()}/offers`, "staff", {
          template: "subscription",
          language: "en",
          offer_name: "Gemeente Testdorp",
          person_name: "Anna",
          reference: "OFFER-990",
          items: [
            { description: "Licence", quantity: 1, unit_price_cents: 1000, vat_rate_bps: 2100 },
          ],
        })
      ).data,
    ).document;
    expect((await message({ kind: "document_withdrawn", document_id: offer.id })).status).toBe(409);
    await call(w, "POST", `${S()}/documents/${offer.id}/void`, "staff", {});
    const withdrawn = K.SendMessageResponse.parse(
      (
        await message({
          kind: "document_withdrawn",
          document_id: offer.id,
          note: "A corrected offer follows this week.",
          dry_run: true,
        })
      ).data,
    );
    expect(withdrawn.queued).toBe(0);
    expect(withdrawn.messages.length).toBeGreaterThan(0);
    expect(withdrawn.messages[0]?.subject).toBe("A document has been withdrawn");
    expect(withdrawn.messages[0]?.text).toContain(offer.title);
    expect(withdrawn.messages[0]?.text).toContain("A corrected offer follows this week.");
    expect(withdrawn.messages[0]?.text).toEndWith("Anne Jansen\ndembrane\n");
    expect(queued("account_document_withdrawn")).toEqual([]);

    const sent = K.SendMessageResponse.parse(
      (await message({ kind: "document_withdrawn", document_id: offer.id })).data,
    );
    expect(sent.queued).toBe(withdrawn.messages.length);
    const jobs = queued("account_document_withdrawn");
    expect(jobs.map((j) => j.to)).toEqual(withdrawn.messages.map((m) => m.to).sort());
    expect(jobs[0]?.data).toMatchObject({ document_title: offer.title });
    expect(jobs[0]?.replyTo?.email).toBe("anne@dembrane.com");
    // Asked again, nobody gets it twice.
    await message({ kind: "document_withdrawn", document_id: offer.id });
    expect(queued("account_document_withdrawn")).toHaveLength(jobs.length);
    const events = await store.events(w.db, w.orgId);
    expect(events.some((e) => e.type === "message.sent" && e.subjectId === offer.id)).toBe(true);

    const task = K.Task.parse(
      (await call(w, "POST", `${S()}/tasks`, "staff", { title: "Send us your PO number" })).data,
    );
    const reminder = K.SendMessageResponse.parse(
      (await message({ kind: "task_reminder", task_id: task.id })).data,
    );
    expect(reminder.queued).toBeGreaterThan(0);
    expect(reminder.messages[0]?.subject).toBe("A task is waiting for you in dembrane");
    expect(reminder.messages[0]?.text).toContain("Send us your PO number");
    // Check-ins may be asked for again.
    await message({ kind: "task_reminder", task_id: task.id });
    expect(queued("account_task_reminder")).toHaveLength(reminder.queued * 2);
  });

  test("a queued account note is skipped after demotion, a change of identity or completion", async () => {
    const task = K.Task.parse(
      (await call(w, "POST", `${S()}/tasks`, "staff", { title: "Confirm the new terms" })).data,
    );
    expect(
      (await message({ kind: "task_reminder", task_id: task.id, note: "For the purchaser only" }))
        .status,
    ).toBe(200);
    const job = sendEmail.schema.parse(
      queued("account_task_reminder").find(
        (m) => m.to === w.people.billing.email && m.data.note === "For the purchaser only",
      ),
    );
    const mailer = new MemoryMailer();
    const deliver = emailHandler(mailer, silent, undefined, (grant, to) =>
      canDeliverAccountMail(w.db, grant, to, w.clock.now),
    );
    const setVerified = (emailVerified: boolean) =>
      w.db
        .update(schema.auth_user)
        .set({ emailVerified })
        .where(eq(schema.auth_user.id, w.people.billing.directusUserId));
    const setRole = (role: string) =>
      w.db
        .update(schema.org_membership)
        .set({ role })
        .where(eq(schema.org_membership.user_id, w.people.billing.appUserId as string));
    try {
      await deliver(job);
      expect(mailer.sent).toHaveLength(1);
      await setRole("member");
      await deliver(job);
      expect(mailer.sent).toHaveLength(1);
      await setRole("billing");
      await setVerified(false);
      await deliver(job);
      expect(mailer.sent).toHaveLength(1);
      const preview = K.SendMessageResponse.parse(
        (await message({ kind: "task_reminder", task_id: task.id, dry_run: true })).data,
      );
      expect(preview.messages.map((m) => m.to)).toEqual([w.people.admin.email]);
      await setVerified(true);
      await store.updateTask(w.db, task.id, { status: "done" });
      await deliver(job);
      expect(mailer.sent).toHaveLength(1);
    } finally {
      await setVerified(true);
      await setRole("billing");
    }
  });
  test("a change of account access between preview and send needs another review", async () => {
    const task = K.Task.parse(
      (await call(w, "POST", `${S()}/tasks`, "staff", { title: "Confirm the address" })).data,
    );
    const setRole = (role: string) =>
      w.db
        .update(schema.org_membership)
        .set({ role })
        .where(eq(schema.org_membership.user_id, w.people.billing.appUserId as string));
    const data = { kind: "task_reminder", task_id: task.id, note: "For the recipient I saw" };
    const before = queued("account_task_reminder").length;
    try {
      await setRole("member");
      const preview = K.SendMessageResponse.parse((await message({ ...data, dry_run: true })).data);
      expect(preview.messages.map((m) => m.to)).toEqual([w.people.admin.email]);
      await setRole("billing");
      const updated = K.SendMessageResponse.parse(
        (await message({ ...data, preview_id: preview.preview_id })).data,
      );
      expect(updated.queued).toBe(0);
      expect(updated.messages).toHaveLength(2);
      expect(updated.preview_id).not.toBe(preview.preview_id);
      expect(queued("account_task_reminder")).toHaveLength(before);
      const sent = K.SendMessageResponse.parse(
        (await message({ ...data, preview_id: updated.preview_id })).data,
      );
      expect(sent.queued).toBe(2);
    } finally {
      await setRole("billing");
    }
  });

  test("staff cannot prompt a different signer or repeat a stale signature request", async () => {
    const offer = K.PushOfferResponse.parse(
      (
        await call(w, "POST", `${S()}/offers`, "staff", {
          template: "subscription",
          language: "en",
          offer_name: "Gemeente Testdorp",
          person_name: "Anna",
          reference: "OFFER-993",
          items: [
            { description: "Licence", quantity: 1, unit_price_cents: 1000, vat_rate_bps: 2100 },
          ],
        })
      ).data,
    ).document;
    const tasks = (await store.tasks(w.db, w.orgId)).filter((t) => t.documentId === offer.id);
    const question = tasks.find((t) => t.code === "who_signs");
    const prompt = tasks.find((t) => t.kind === "sign");
    if (!question || !prompt) throw new Error("Missing signing tasks");
    const remind = async () =>
      K.SendMessageResponse.parse(
        (
          await message({
            kind: "task_reminder",
            task_id: prompt.id,
            note: "Please check the offer",
          })
        ).data,
      );
    expect((await remind()).queued).toBe(0);
    const recipient = { email: w.people.billing.email, name: "Bram", role: null };
    const answer = await call(
      w,
      "POST",
      `/api/v2/orgs/${w.orgId}/account/tasks/${question.id}/who-signs`,
      "admin",
      { offer_signer: recipient, dpa_same: true, dpa_signer: null, dpia: false },
    );
    expect(answer.status).toBe(200);
    expect((await remind()).messages.map((m) => m.to)).toEqual([recipient.email]);
    const job = sendEmail.schema.parse(
      queued("account_task_reminder").find((m) => m.data.note === "Please check the offer"),
    );
    const mailer = new MemoryMailer();
    const deliver = emailHandler(mailer, silent, undefined, (grant, to) =>
      canDeliverAccountMail(w.db, grant, to, w.clock.now),
    );
    await deliver(job);
    expect(mailer.sent).toHaveLength(1);
    expect(
      (
        await call(w, "POST", `${S()}/documents/${offer.id}/signer`, "staff", {
          email: w.people.admin.email,
          name: "Anna",
          role: null,
        })
      ).status,
    ).toBe(200);
    await deliver(job);
    expect(mailer.sent).toHaveLength(1);
    await store.updateDocument(w.db, offer.id, { validUntil: "2001-01-01" });
    expect((await remind()).queued).toBe(0);
  });

  test("offer mail cannot disclose a price after access ends or the offer is withdrawn", async () => {
    const push = async (reference: string) =>
      K.PushOfferResponse.parse(
        (
          await call(w, "POST", `${S()}/offers`, "staff", {
            template: "subscription",
            language: "en",
            offer_name: "Gemeente Testdorp",
            person_name: "Anna",
            reference,
            notify: true,
            items: [
              { description: "Licence", quantity: 1, unit_price_cents: 1000, vat_rate_bps: 2100 },
            ],
          })
        ).data,
      ).document;
    const doc = await push("OFFER-991");
    const job = sendEmail.schema.parse(
      queued("account_offer_sent").find(
        (m) => m.to === w.people.admin.email && m.data.reference === "OFFER-991",
      ),
    );
    const mailer = new MemoryMailer();
    const deliver = emailHandler(mailer, silent, undefined, (grant, to) =>
      canDeliverAccountMail(w.db, grant, to, w.clock.now),
    );
    const setVerified = (emailVerified: boolean) =>
      w.db
        .update(schema.auth_user)
        .set({ emailVerified })
        .where(eq(schema.auth_user.id, w.people.admin.directusUserId));
    try {
      await deliver(job);
      expect(mailer.sent).toHaveLength(1);
      await setVerified(false);
      await deliver(job);
      expect(mailer.sent).toHaveLength(1);
      const initial = await push("OFFER-992");
      const notice = sendEmail.schema.parse(
        queued("account_offer_sent").find(
          (m) => m.to === w.people.admin.email && m.data.sign_url?.includes(initial.id),
        ),
      );
      expect(notice.data).not.toHaveProperty("total_cents");
      expect(notice.data).not.toHaveProperty("document_title");
      await deliver(notice);
      expect(mailer.sent).toHaveLength(2);
      expect(mailer.sent[1]?.text).toContain(initial.id);
      expect(mailer.sent[1]?.text).not.toMatch(/OFFER-992|€|undefined|NaN/);
    } finally {
      await setVerified(true);
    }
    expect((await call(w, "POST", `${S()}/documents/${doc.id}/void`, "staff", {})).status).toBe(
      200,
    );
    await deliver(job);
    expect(mailer.sent).toHaveLength(2);
  });
});
