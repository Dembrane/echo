import { requireStaffConfirmation } from "@dembrane/access";
import { UnavailableError, ValidationError } from "@dembrane/core";
import { type Ctx, clientIp, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import { Hono } from "hono";
import { assertPersonSends, roomOrg, staffCan } from "./access";
import { addAnnex, removeAnnex } from "./annex";
import { archiveFile, listArchive } from "./archive/customer";
import * as K from "./contract";
import { countersign } from "./countersign";
import { createCrmDealsRoutes } from "./crm-deals-routes";
import {
  accountPage,
  answerWhoSigns,
  customerFile,
  customerLegalText,
  customerReply,
  declineDocument,
  documentDetail,
  MAX_TASK_FILE_BYTES,
  markViewed,
  mySigningRequests,
  nameSigner,
  openTicket,
  peppolLookup,
  readBilling,
  readDocument,
  recordBooking,
  recordTutorialOpened,
  remindSigner,
  submitTask,
  type TaskFile,
  tasksSummary,
  updateBilling,
} from "./customer";
import {
  checkDemo,
  createDemo,
  demoStatus,
  listDemos,
  publishDemo,
  retryDemo,
  unpublishDemo,
} from "./demo/service";
import type { AccountsDeps } from "./deps";
import { acceptSignerInvite, signerInvite } from "./invite";
import { sendMessage } from "./messages";
import { changeOfferTemplate, listOfferTemplates, resetOfferTemplate } from "./offer-template";
import { acceptOutside, staffEvidence } from "./outside";
import { createPeopleComplianceRoutes } from "./people-compliance-routes";
import { createAccount } from "./prospect";
import { createResourcesRoutes } from "./resources-routes";
import {
  acceptRoomInvite,
  addRoomPerson,
  answerRoomLabels,
  dismissRoomHint,
  readRoom,
  removeRoomPerson,
  roomInvite,
  staffRoom,
} from "./room";
import { createSharedWorkspacesRoutes } from "./shared-workspaces-routes";
import { signDocument } from "./signing";
import {
  accountCard,
  addOnboarding,
  closeTicket,
  documentFields,
  enableAccount,
  listAccounts,
  pushDocument,
  pushOffer,
  reviewTask,
  sendDocument,
  setDocumentFields,
  staffCreateTask,
  staffDocument,
  staffFile,
  staffNameSigner,
  staffOpenTicket,
  staffReadTicket,
  staffReply,
  updateAccount,
  updateOffer,
  upsertInvoice,
  voidDocument,
} from "./staff";

/** A base64 PDF from a JSON body, checked to be one. */
function pdfBytes(b64: string | null): Uint8Array | null {
  if (!b64) return null;
  const bytes = Buffer.from(b64, "base64");
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-")
    throw new ValidationError("document.pdf_invalid");
  return new Uint8Array(bytes);
}

function requestMeta(c: Ctx) {
  const ip = clientIp(c);
  return {
    ip: ip === "unknown" ? null : ip,
    userAgent: c.req.header("user-agent")?.slice(0, 500) ?? null,
  };
}

function pdfResponse(c: Ctx, bytes: Uint8Array, name: string) {
  return c.body(bytes as unknown as ArrayBuffer, 200, {
    "content-type": "application/pdf",
    "content-disposition": `inline; filename="${name.replace(/[^A-Za-z0-9._ -]+/g, "_")}.pdf"`,
    "cache-control": "private, no-store",
  });
}

/** Task replies arrive as JSON (`response_text`) or multipart (`response_text` plus `file`). */
async function taskSubmission(c: Ctx): Promise<{ text: string | null; file: TaskFile | null }> {
  const type = (c.req.header("content-type") ?? "").toLowerCase();
  if (!type.startsWith("multipart/form-data")) {
    const b = await body(c, K.TaskSubmitRequest);
    return { text: b.response_text, file: null };
  }
  const form = await c.req.formData();
  const t = form.get("response_text");
  const f = form.get("file");
  let file: TaskFile | null = null;
  if (f && typeof f !== "string") {
    const blob = f as unknown as File;
    if (blob.size > MAX_TASK_FILE_BYTES)
      throw new ValidationError("upload.too_large", { params: { max_mb: 20 } });
    file = {
      name: blob.name || "file",
      type: blob.type,
      bytes: new Uint8Array(await blob.arrayBuffer()),
    };
  }
  const parsed = parse(K.TaskSubmitRequest, { response_text: typeof t === "string" ? t : null });
  return { text: parsed.response_text, file };
}

const p = (c: Ctx, name: string) => c.req.param(name) as string;

/**
 * The routes of contract.ts (ROUTES): customer routes under /api/v2/orgs/:orgId/account
 * (org owners, admins and billing; a named signer reaches one document; a room member
 * reads the offer and the DPA and the room), staff and sam
 * routes under /api/v2/admin/accounts (staff:accounts, audited before the body is read).
 * Bodies parse with the contract's schemas; access is decided in access.ts through the
 * service each route calls, never here.
 */
export function accountsRoutes(d: AccountsDeps & { readonly staffOrgId?: string | null }) {
  const app = new Hono<Env>();
  const R = K.ROUTES;

  // ── customer ────────────────────────────────────────────────────────
  app.get(R.listArchive.path, async (c) => {
    const who = requireUser(c);
    const q = parse(K.ArchiveQuery, c.req.query());
    c.header("Cache-Control", "private, no-store");
    return c.json(await listArchive(d, who, p(c, "orgId"), q.workspace_id));
  });
  app.get(R.archiveFile.path, async (c) => {
    const who = requireUser(c);
    const q = parse(K.ArchiveQuery, c.req.query());
    const bytes = await archiveFile(d, who, p(c, "orgId"), p(c, "fileId"), q.workspace_id);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Content-Security-Policy", "frame-ancestors 'none'");
    return pdfResponse(c, bytes, `archive-${p(c, "fileId")}`);
  });
  app.get(R.accountPage.path, async (c) =>
    c.json(await accountPage(d, requireUser(c), p(c, "orgId"))),
  );
  app.get(R.readDocument.path, async (c) =>
    c.json(await readDocument(d, requireUser(c), p(c, "orgId"), p(c, "docId"))),
  );
  app.post(R.viewDocument.path, async (c) =>
    c.json(await markViewed(d, requireUser(c), p(c, "orgId"), p(c, "docId"))),
  );
  app.post(R.signDocument.path, async (c) => {
    const who = requireUser(c);
    const input = await body(c, K.SignRequest);
    return c.json(await signDocument(d, who, p(c, "orgId"), p(c, "docId"), input, requestMeta(c)));
  });
  app.post(R.declineDocument.path, async (c) => {
    const who = requireUser(c);
    const b = await body(c, K.DeclineRequest);
    return c.json(await declineDocument(d, who, p(c, "orgId"), p(c, "docId"), b.reason));
  });
  app.post(R.nameSigner.path, async (c) => {
    const who = requireUser(c);
    const b = await body(c, K.NameSignerRequest);
    return c.json(await nameSigner(d, who, p(c, "orgId"), p(c, "docId"), b));
  });
  app.post(R.remindSigner.path, async (c) => {
    const who = requireUser(c);
    return c.json(await remindSigner(d, who, p(c, "orgId"), p(c, "docId")));
  });
  app.post(R.answerWhoSigns.path, async (c) => {
    const who = requireUser(c);
    const b = await body(c, K.WhoSignsRequest);
    return c.json(await answerWhoSigns(d, who, p(c, "orgId"), p(c, "taskId"), b));
  });
  app.get(R.documentFile.path, async (c) => {
    const r = await customerFile(d, requireUser(c), p(c, "orgId"), p(c, "docId"), "file");
    return pdfResponse(c, r.bytes, r.doc.title);
  });
  app.get(R.legalText.path, async (c) => {
    const page = await customerLegalText(
      d,
      requireUser(c),
      p(c, "orgId"),
      p(c, "docId"),
      p(c, "kind"),
    );
    return c.body(page, 200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    });
  });
  app.get(R.signedPdf.path, async (c) => {
    const r = await customerFile(d, requireUser(c), p(c, "orgId"), p(c, "docId"), "signed");
    return pdfResponse(c, r.bytes, `${r.doc.title} (signed)`);
  });
  app.get(R.readBilling.path, async (c) =>
    c.json(await readBilling(d, requireUser(c), p(c, "orgId"))),
  );
  app.put(R.updateBilling.path, async (c) => {
    const who = requireUser(c);
    return c.json(
      await updateBilling(d, who, p(c, "orgId"), await body(c, K.BillingUpdateRequest)),
    );
  });
  app.post(R.lookupPeppol.path, async (c) =>
    c.json(
      await peppolLookup(d, requireUser(c), p(c, "orgId"), await body(c, K.PeppolLookupRequest)),
    ),
  );
  app.post(R.submitTask.path, async (c) => {
    const who = requireUser(c);
    const input = await taskSubmission(c);
    return c.json(await submitTask(d, who, p(c, "orgId"), p(c, "taskId"), input));
  });
  app.post(R.openTicket.path, async (c) => {
    const who = requireUser(c);
    return c.json(await openTicket(d, who, p(c, "orgId"), await body(c, K.TicketOpenRequest)), 201);
  });
  app.post(R.replyTicket.path, async (c) => {
    const who = requireUser(c);
    const b = await body(c, K.TicketReplyRequest);
    return c.json(await customerReply(d, who, p(c, "orgId"), p(c, "ticketId"), b));
  });
  app.post(R.recordBooking.path, async (c) => {
    const who = requireUser(c);
    return c.json(await recordBooking(d, who, p(c, "orgId"), await body(c, K.BookingRequest)));
  });
  app.post(R.tutorialOpened.path, async (c) =>
    c.json(await recordTutorialOpened(d, requireUser(c), p(c, "orgId"))),
  );
  app.get(R.signerInvite.path, async (c) => {
    const q = parse(K.SignerInviteQuery, { invite: c.req.query("invite") });
    return c.json(await signerInvite(d, p(c, "orgId"), p(c, "docId"), q.invite));
  });
  app.post(R.acceptSignerInvite.path, async (c) => {
    const who = requireUser(c);
    const b = await body(c, K.AcceptSignerInviteRequest);
    return c.json(await acceptSignerInvite(d, who, p(c, "orgId"), p(c, "docId"), b));
  });
  // ── the data room ───────────────────────────────────────────────────
  app.get(R.roomPage.path, async (c) => c.json(await readRoom(d, requireUser(c), p(c, "orgId"))));
  app.post(R.addRoomPerson.path, async (c) => {
    const who = requireUser(c);
    // Before the body is read: a staff key never causes an email to a customer.
    assertPersonSends(who);
    const b = await body(c, K.AddRoomPersonRequest);
    return c.json(await addRoomPerson(d, who, p(c, "orgId"), b));
  });
  app.post(R.removeRoomPerson.path, async (c) =>
    c.json(await removeRoomPerson(d, requireUser(c), p(c, "orgId"), p(c, "personId"))),
  );
  app.post(R.answerRoomLabels.path, async (c) => {
    const who = requireUser(c);
    const b = await body(c, K.AnswerRoomLabelsRequest);
    return c.json(await answerRoomLabels(d, who, p(c, "orgId"), b));
  });
  app.post(R.dismissRoomHint.path, async (c) => {
    const who = requireUser(c);
    const label = parse(K.HintLabel, p(c, "label"));
    return c.json(await dismissRoomHint(d, who, p(c, "orgId"), label));
  });
  app.get(R.roomInvite.path, async (c) => {
    const q = parse(K.RoomInviteQuery, { invite: c.req.query("invite") });
    return c.json(await roomInvite(d, p(c, "orgId"), q.invite));
  });
  app.post(R.acceptRoomInvite.path, async (c) => {
    const who = requireUser(c);
    const b = await body(c, K.AcceptRoomInviteRequest);
    return c.json(await acceptRoomInvite(d, who, p(c, "orgId"), b));
  });
  app.get(R.signingRequests.path, async (c) => c.json(await mySigningRequests(d, requireUser(c))));
  app.get(R.tasksSummary.path, async (c) => c.json(await tasksSummary(d, requireUser(c))));

  // ── staff and sam ───────────────────────────────────────────────────
  /** staff:accounts, with its audit row written before the body is read. */
  const staff = async (c: Ctx, action: string, withOrg = true) => {
    const who = requireUser(c);
    const target = withOrg ? { type: "org", id: p(c, "orgId") } : undefined;
    await staffCan(d, who, action, target, c.get("requestId"));
    return who;
  };

  // Offer templates first: their paths would otherwise match /:orgId.
  app.get(R.listOfferTemplates.path, async (c) => {
    await staff(c, "accounts.offer_template.list", false);
    return c.json(await listOfferTemplates(d));
  });
  app.put(R.changeOfferTemplate.path, async (c) => {
    const who = await staff(c, "accounts.offer_template.change", false);
    const b = await body(c, K.OfferTemplateChange);
    return c.json(await changeOfferTemplate(d, who, p(c, "template"), p(c, "language"), b));
  });
  app.post(R.resetOfferTemplate.path, async (c) => {
    await staff(c, "accounts.offer_template.reset", false);
    return c.json(await resetOfferTemplate(d, p(c, "template"), p(c, "language")));
  });
  // Demos first: their paths would otherwise match /:orgId.
  const requireDemoSettings = () => {
    if (!d.settings.demo) throw new UnavailableError("demo.not_configured");
  };
  const demo = (c: Ctx) => ({ type: "demo", id: p(c, "demoId") });
  app.get(R.listDemos.path, async (c) => {
    await staff(c, "accounts.demo.list", false);
    return c.json(await listDemos(d));
  });
  app.post(R.createDemo.path, async (c) => {
    const who = requireUser(c);
    await staffCan(d, who, "accounts.demo.create", undefined, c.get("requestId"));
    const b = await body(c, K.DemoCreateRequest);
    requireDemoSettings();
    return c.json(await createDemo(d, who, b), 201);
  });
  // Before the /:demoId routes, though no POST matches /demos/:demoId alone.
  // The answer says whether an address has an account: staff only, and the email is read
  // from the body, never from the URL.
  app.post(R.checkDemo.path, async (c) => {
    const who = requireUser(c);
    const b = await body(c, K.DemoCheckRequest);
    // The audit row says which address and name were asked about.
    await staffCan(d, who, "accounts.demo.check", undefined, c.get("requestId"), {
      contact_email: b.contact_email?.trim() || null,
      organisation_name: b.organisation_name?.trim() || null,
    });
    return c.json(await checkDemo(d, b));
  });
  app.get(R.demoStatus.path, async (c) => {
    await staffCan(d, requireUser(c), "accounts.demo.read", demo(c), c.get("requestId"));
    return c.json(await demoStatus(d, p(c, "demoId")));
  });
  app.post(R.publishDemo.path, async (c) => {
    const who = requireUser(c);
    await staffCan(d, who, "accounts.demo.publish", demo(c), c.get("requestId"));
    const b = await body(c, K.DemoPublishRequest);
    return c.json(await publishDemo(d, who, p(c, "demoId"), { sign_in: b.sign_in ?? null }));
  });
  app.post(R.unpublishDemo.path, async (c) => {
    const who = requireUser(c);
    await staffCan(d, who, "accounts.demo.unpublish", demo(c), c.get("requestId"));
    return c.json(await unpublishDemo(d, who, p(c, "demoId")));
  });
  app.post(R.retryDemo.path, async (c) => {
    await staffCan(d, requireUser(c), "accounts.demo.retry", demo(c), c.get("requestId"));
    return c.json(await retryDemo(d, p(c, "demoId")));
  });

  app.get(R.listAccounts.path, async (c) => {
    await staff(c, "accounts.list", false);
    return c.json(await listAccounts(d, parse(K.AccountListQuery, c.req.query())));
  });
  app.post(R.createAccount.path, async (c) => {
    const who = await staff(c, "accounts.create", false);
    return c.json(await createAccount(d, who, await body(c, K.CreateAccountRequest)), 201);
  });
  app.post(R.enableAccount.path, async (c) => {
    const who = await staff(c, "accounts.enable");
    return c.json(
      await enableAccount(d, who, p(c, "orgId"), await body(c, K.EnableAccountRequest)),
    );
  });
  app.get(R.staffRoomPage.path, async (c) => {
    await staff(c, "accounts.room.read");
    return c.json(await staffRoom(d, p(c, "orgId")));
  });
  app.get(R.accountCard.path, async (c) => {
    const who = await staff(c, "accounts.card");
    return c.json(await accountCard(d, who, p(c, "orgId")));
  });
  app.patch(R.updateAccount.path, async (c) => {
    const who = await staff(c, "accounts.update");
    const b = await body(c, K.UpdateAccountRequest);
    if (
      who.authKind !== "staff_api_key" &&
      (b.invoice_delivery !== undefined || b.account_manager_id !== undefined)
    )
      requireStaffConfirmation(who);
    return c.json(await updateAccount(d, who, p(c, "orgId"), b));
  });
  app.post(R.pushOffer.path, async (c) => {
    const who = await staff(c, "accounts.offer.push");
    const b = await body(c, K.PushOfferRequest);
    if (b.send && who.authKind !== "staff_api_key") requireStaffConfirmation(who);
    return c.json(await pushOffer(d, who, p(c, "orgId"), b), 201);
  });
  app.put(R.updateOffer.path, async (c) => {
    const who = await staff(c, "accounts.offer.update");
    const b = await body(c, K.UpdateOfferRequest);
    return c.json(await updateOffer(d, who, p(c, "orgId"), p(c, "docId"), b));
  });
  app.post(R.pushDocument.path, async (c) => {
    const who = await staff(c, "accounts.document.push");
    const b = await body(c, K.PushDocumentRequest);
    if (b.send && who.authKind !== "staff_api_key") requireStaffConfirmation(who);
    return c.json(
      await pushDocument(d, who, p(c, "orgId"), {
        ...b,
        pdf: pdfBytes(b.pdf_base64),
        fields: b.fields,
      }),
      201,
    );
  });
  app.get(R.staffReadDocument.path, async (c) => {
    const who = await staff(c, "accounts.document.read");
    return c.json(
      await documentDetail(d, await staffDocument(d, p(c, "orgId"), p(c, "docId")), "staff", who),
    );
  });
  app.get(R.staffDocumentFile.path, async (c) => {
    await staff(c, "accounts.document.file");
    const r = await staffFile(d, p(c, "orgId"), p(c, "docId"), "file");
    return pdfResponse(c, r.bytes, r.doc.title);
  });
  app.get(R.staffSignedPdf.path, async (c) => {
    await staff(c, "accounts.document.signed_pdf");
    const r = await staffFile(d, p(c, "orgId"), p(c, "docId"), {
      checkEvidence: () => staff(c, "accounts.document.evidence"),
    });
    return pdfResponse(c, r.bytes, `${r.doc.title} (signed)`);
  });
  app.get(R.staffDocumentFields.path, async (c) => {
    await staff(c, "accounts.document.fields.read");
    return c.json(await documentFields(d, p(c, "orgId"), p(c, "docId")));
  });
  app.put(R.setDocumentFields.path, async (c) => {
    const who = await staff(c, "accounts.document.fields.set");
    const b = await body(c, K.SetFieldsRequest);
    return c.json(await setDocumentFields(d, who, p(c, "orgId"), p(c, "docId"), b.fields));
  });
  app.post(R.sendDocument.path, async (c) => {
    const who = await staff(c, "accounts.document.send");
    const b = await body(c, K.SendDocumentRequest);
    return c.json(await sendDocument(d, who, p(c, "orgId"), p(c, "docId"), b.task, b.notify));
  });
  app.post(R.staffNameSigner.path, async (c) => {
    const who = await staff(c, "accounts.document.signer.set");
    // Before the body is read: naming emails the signer, and a staff key never emails.
    assertPersonSends(who);
    const b = await body(c, K.NameSignerRequest);
    return c.json(await staffNameSigner(d, who, p(c, "orgId"), p(c, "docId"), b));
  });
  app.post(R.voidDocument.path, async (c) => {
    const who = await staff(c, "accounts.document.void");
    const b = await body(c, K.VoidRequest);
    return c.json(await voidDocument(d, who, p(c, "orgId"), p(c, "docId"), b.reason));
  });
  app.post(R.acceptOutside.path, async (c) => {
    const who = await staff(c, "accounts.document.accept_outside");
    const b = await body(c, K.AcceptOutsideRequest);
    const bytes = new Uint8Array(Buffer.from(b.evidence_base64, "base64"));
    return c.json(
      await acceptOutside(d, who, p(c, "orgId"), p(c, "docId"), {
        via: b.via,
        name: b.name,
        role: b.role,
        email: b.email,
        accepted_on: b.accepted_on,
        customer_reference: b.customer_reference,
        chosen_options: b.chosen_options ?? null,
        evidence: { name: b.evidence_name, bytes },
      }),
    );
  });
  app.post(R.addAnnex.path, async (c) => {
    const who = await staff(c, "accounts.offer.annex_add");
    const b = await body(c, K.AddAnnexRequest);
    const bytes = new Uint8Array(Buffer.from(b.pdf_base64, "base64"));
    return c.json(await addAnnex(d, who, p(c, "orgId"), p(c, "docId"), { name: b.name, bytes }));
  });
  app.post(R.removeAnnex.path, async (c) => {
    const who = await staff(c, "accounts.offer.annex_remove");
    const number = Number(p(c, "number"));
    return c.json(await removeAnnex(d, who, p(c, "orgId"), p(c, "docId"), number));
  });
  app.post(R.countersign.path, async (c) => {
    const who = await staff(c, "accounts.document.countersign");
    const b = await body(c, K.CountersignRequest);
    return c.json(await countersign(d, who, p(c, "orgId"), p(c, "docId"), b, requestMeta(c)));
  });
  app.get(R.staffEvidence.path, async (c) => {
    await staff(c, "accounts.document.evidence");
    const r = await staffEvidence(d, p(c, "orgId"), p(c, "docId"));
    return c.body(r.bytes as unknown as ArrayBuffer, 200, {
      "content-type": r.type,
      "content-disposition": `attachment; filename="${r.name.replace(/[^A-Za-z0-9._ -]+/g, "_")}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    });
  });
  app.post(R.sendMessage.path, async (c) => {
    const who = await staff(c, "accounts.message.send");
    const b = await body(c, K.SendMessageRequest);
    return c.json(await sendMessage(d, who, p(c, "orgId"), b));
  });
  app.put(R.upsertInvoice.path, async (c) => {
    const who = await staff(c, "accounts.invoice.upsert");
    const exactId = parse(K.ExactId, p(c, "exactId"));
    const b = await body(c, K.InvoiceUpsertRequest);
    return c.json(
      await upsertInvoice(d, who, p(c, "orgId"), exactId, { ...b, pdf: pdfBytes(b.pdf_base64) }),
    );
  });
  app.post(R.createTask.path, async (c) => {
    const who = await staff(c, "accounts.task.create");
    return c.json(
      await staffCreateTask(d, who, p(c, "orgId"), await body(c, K.CreateTaskRequest)),
      201,
    );
  });
  app.post(R.addOnboarding.path, async (c) => {
    const who = await staff(c, "accounts.onboarding.add");
    return c.json(await addOnboarding(d, who, p(c, "orgId")));
  });
  app.post(R.reviewTask.path, async (c) => {
    const who = await staff(c, "accounts.task.review");
    const b = await body(c, K.ReviewTaskRequest);
    return c.json(await reviewTask(d, who, p(c, "orgId"), p(c, "taskId"), b.decision, b.note));
  });
  app.get(R.staffReadTicket.path, async (c) => {
    const who = requireUser(c);
    const ticketId = p(c, "ticketId");
    const orgId = p(c, "orgId");
    await staffCan(
      d,
      who,
      "accounts.ticket.read",
      { type: "ticket", id: ticketId },
      c.get("requestId"),
      { org_id: orgId },
    );
    return c.json(await staffReadTicket(d, who, orgId, ticketId));
  });
  app.post(R.staffOpenTicket.path, async (c) => {
    const who = await staff(c, "accounts.ticket.open");
    return c.json(
      await staffOpenTicket(d, who, p(c, "orgId"), await body(c, K.StaffTicketOpenRequest)),
      201,
    );
  });
  app.post(R.staffReplyTicket.path, async (c) => {
    const who = await staff(c, "accounts.ticket.reply");
    const b = await body(c, K.StaffReplyRequest);
    return c.json(await staffReply(d, who, p(c, "orgId"), p(c, "ticketId"), b));
  });
  app.post(R.closeTicket.path, async (c) => {
    const who = await staff(c, "accounts.ticket.close");
    return c.json(await closeTicket(d, who, p(c, "orgId"), p(c, "ticketId")));
  });

  // ── CRM, people, compliance and shared workspaces ───────────────────
  // Full /api/v2 paths, so they mount at the root: /api/v2/admin/crm/*,
  // /api/v2/admin/compliance, /api/v2/admin/shared-workspaces, /api/v2/admin/orgs/:org_id/*
  // and the customer's /api/v2/orgs/:org_id/shared-room.
  const shared = { db: d.db, staffAudit: d.staffAudit, now: d.now };
  app.route("/", createCrmDealsRoutes(shared));
  app.route("/", createPeopleComplianceRoutes(shared));
  // The resources library, its public manifest, the sales data room and its share links.
  app.route("/", createResourcesRoutes(d));
  app.route(
    "/",
    createSharedWorkspacesRoutes({
      ...shared,
      access: d.access,
      // A member brought into the room reads the offer and the DPA there too.
      roomAccess: async (who, orgId) => {
        try {
          return (await roomOrg(d, who, orgId)).via === "room";
        } catch {
          return false;
        }
      },
      ...(d.staffOrgId !== undefined && { staffOrgId: d.staffOrgId }),
    }),
  );
  return app;
}
