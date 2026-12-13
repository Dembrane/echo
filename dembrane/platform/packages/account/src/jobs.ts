import { createHash } from "node:crypto";
import type { Mailer } from "@dembrane/mail";
import type { Logger } from "@dembrane/observability";
import { defineJob } from "@dembrane/queue";
import { z } from "zod";
import { type EmailTemplate, render, subjectOf } from "./emails";

/** An invitation is current only for this exact grant or naming, even if an address repeats. */
const invitation = z.object({
  kind: z.enum(["room", "signer"]),
  orgId: z.string(),
  subjectId: z.string(),
  issuedAt: z.string(),
});
const delivery = z.union([
  invitation,
  z.object({
    kind: z.enum(["offer_sent", "offer_notice", "task_reminder", "document_withdrawn"]),
    orgId: z.string(),
    subjectId: z.string(),
    recipientId: z.string(),
  }),
  z.object({
    kind: z.literal("signed_copy"),
    orgId: z.string(),
    subjectId: z.string(),
    // null means the customer signer. An admin copy is bound to the person as well as the address.
    adminId: z.string().nullable(),
  }),
]);
export type AccountDelivery = z.infer<typeof delivery>;

const deliveryTemplates = {
  room: "account_room_invite",
  signer: "account_signer_invite",
  signed_copy: "account_signed_copy",
  offer_sent: "account_offer_sent",
  offer_notice: "account_offer_sent",
  task_reminder: "account_task_reminder",
  document_withdrawn: "account_document_withdrawn",
} satisfies Record<AccountDelivery["kind"], EmailTemplate["template"]>;
// Before the change, this queue also handled Members reminders.
const requiresDelivery = new Set<string>(["org_invite", ...Object.values(deliveryTemplates)]);

/**
 * One transactional email. Rendered in the worker so the request that caused it returns
 * before SendGrid answers; a refused send throws and pg-boss retries it.
 */
export const sendEmail = defineJob(
  "account.send-email",
  z.object({
    to: z.string(),
    subject: z.string(),
    template: z.string(),
    delivery: delivery.optional(),
    data: z.record(z.string(), z.string()),
    /** What the email was for, in the logs of a failed attempt. */
    context: z.string(),
    /**
     * The recipient's language (any stored value, see @dembrane/i18n resolveLocale). The
     * subject and body are then worded from the catalog in it; jobs queued before this
     * field existed carry none and render with their English subject, as before.
     */
    language: z.string().optional(),
    /** Replies go here instead of the no-reply sender: the account's manager at dembrane. */
    replyTo: z.object({ email: z.string(), name: z.string().nullable() }).optional(),
    /**
     * Files kept in object storage that travel with the email (the signed copy of a
     * document). The worker reads them when it sends, so the queue never carries file bytes.
     */
    attachments: z
      .array(z.object({ key: z.string(), filename: z.string(), content_type: z.string() }))
      .optional(),
  }),
  { retryLimit: 3, retryDelaySeconds: 30, expireInSeconds: 120 },
);

/** Reads a stored file for an attachment; null when it is gone. */
export type LoadFile = (key: string) => Promise<Uint8Array | null>;

export function emailHandler(
  mailer: Mailer,
  logger: Logger,
  loadFile?: LoadFile,
  isCurrent?: (grant: AccountDelivery, to: string) => Promise<boolean>,
) {
  return async (p: z.output<typeof sendEmail.schema>) => {
    // Do not infer access from a queued address, link or PDF hash. Older jobs
    // must be reviewed before a fresh message can be issued.
    if (!p.delivery && requiresDelivery.has(p.template))
      throw new Error("Missing account email delivery evidence");
    try {
      if (p.delivery) {
        if (!isCurrent) throw new Error("Delivery check unavailable");
        const { kind } = p.delivery;
        const expected = deliveryTemplates[kind];
        if (
          kind === "offer_notice" &&
          Object.keys(p.data).some((key) => key !== "sign_url" && key !== "org_name")
        )
          return;
        if (p.template !== expected || !(await isCurrent(p.delivery, p.to))) return;
      }
      const template = { template: p.template, data: p.data } as EmailTemplate;
      const { html, text } = render(template, p.language);
      const subject = p.language ? (subjectOf(template, p.language) ?? p.subject) : p.subject;
      const attachments = await Promise.all(
        (p.attachments ?? []).map(async (a) => {
          const content = loadFile ? await loadFile(a.key) : null;
          if (!content) throw new Error(`attachment ${a.key} is not available`);
          if (
            p.template === "account_signed_copy" &&
            createHash("sha256").update(content).digest("hex") !== p.data.sha256
          )
            throw new Error("Signed PDF checksum mismatch");
          return { filename: a.filename, contentType: a.content_type, content };
        }),
      );
      // Storage can be slow. A recipient who lost access during the read must not get a PDF.
      if (p.delivery && attachments.length && !(await isCurrent?.(p.delivery, p.to))) return;
      await mailer.send({
        to: p.to,
        subject,
        html,
        text,
        tags: [p.template],
        ...(p.replyTo && { replyTo: p.replyTo }),
        ...(attachments.length && { attachments }),
      });
    } catch (err) {
      // Neither logs nor the queue's error history should contain a recipient, token or body.
      if (p.template === "account_signed_copy") {
        logger.error({ template: p.template }, "signed copy delivery failed, will retry");
        throw new Error("Signed copy delivery failed");
      }
      if (p.delivery && "recipientId" in p.delivery) {
        logger.error({ template: p.template }, "account message delivery failed, will retry");
        throw new Error("Account message delivery failed");
      }
      if (p.delivery || p.template.endsWith("_invite")) {
        logger.error({ template: p.template }, "invitation delivery failed, will retry");
        throw new Error("Invitation delivery failed");
      }
      logger.error(
        { err, context: p.context, template: p.template },
        "email send failed, will retry",
      );
      throw err;
    }
  };
}
