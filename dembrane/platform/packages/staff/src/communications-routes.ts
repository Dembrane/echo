import { createHash } from "node:crypto";
import { hasStaffPolicy, requireStaff, type StaffAudit, type StaffPolicy } from "@dembrane/access";
import {
  BadRequestError,
  ConflictError,
  errorBody,
  ForbiddenError,
  isUuid,
  NotFoundError,
  newId,
  StatusError,
  UnauthenticatedError,
  UnavailableError,
} from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, clientIp, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import { LOCALES } from "@dembrane/i18n";
import { type Mailer, verifyUnsubscribeToken } from "@dembrane/mail";
import type { RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import * as engine from "./communications-engine";
import {
  type CommunicationsContext,
  type CommunicationsSecrets,
  invalid,
  type PreferenceChange,
} from "./communications-engine";
import { type CommsEnqueuer, commsFlowStep, commsStartCampaign } from "./communications-jobs";
import * as store from "./communications-storage";
import {
  AudienceFilterSchema,
  type CampaignRow,
  CtaByLocaleSchema,
  campaignDto,
  EMAIL_CAMPAIGN_STATUSES,
  EMAIL_ENROLLMENT_STATUSES,
  EMAIL_MESSAGE_CLASSES,
  EMAIL_SEND_STATUSES,
  EMAIL_SUPPRESSION_REASONS,
  EMAIL_TOPICS,
  type EmailFlowStepSpec,
  type EmailLegalBasis,
  type EmailSuppressionReason,
  type EmailTopic,
  enrollmentDto,
  FlowStepSchema,
  flowDto,
  STOP_CONDITIONS,
} from "./communications-storage";

export interface StaffCommunicationsRouteDeps {
  readonly db: Db;
  readonly staffAudit: StaffAudit;
  /** Counts what arrives without sign-in: unsubscribe links and the mail provider's events. */
  readonly limiter: RateLimiter;
  /** Sends each message on its stream; a StreamRouterMailer in the API. */
  readonly mailer: Mailer;
  /** Null where the secrets are not configured: every route here then answers 503. */
  readonly secrets: CommunicationsSecrets | null;
  /** The API's own base URL, for the one-click unsubscribe header. */
  readonly apiPublicUrl: string;
  /** The dashboard, where the unsubscribe page lives. */
  readonly dashboardUrl: string;
  /** The kill switch (EMAIL_SENDING_ENABLED). */
  readonly sendingEnabled?: boolean;
  /** Whether a product or marketing email can leave from here at all. */
  readonly broadcastAvailable?: boolean;
  /** Optional `@dembrane/queue` enqueuer for delayed campaign starts and event-driven flow steps. */
  readonly queue?: CommsEnqueuer;
  readonly now?: () => Date;
  readonly logger?: { warn(o: object, m: string): void };
}

const locale = z.enum(LOCALES);
const texts = (max: number) => z.partialRecord(locale, z.string().max(max));
const topic = z.enum(EMAIL_TOPICS);

const CampaignBody = z
  .object({
    title: z.string().trim().min(1).max(200),
    messageClass: z.enum(EMAIL_MESSAGE_CLASSES),
    topic: topic.nullable().optional(),
    subjectByLocale: texts(300),
    previewByLocale: texts(300).optional(),
    bodyMarkdownByLocale: texts(20_000),
    ctaByLocale: CtaByLocaleSchema.optional(),
    audienceFilter: AudienceFilterSchema,
    savedViewId: z.string().uuid().nullable().optional(),
    linkedResourceId: z.string().uuid().nullable().optional(),
    linkedResourceVersionId: z.string().uuid().nullable().optional(),
    alsoPublishAnnouncement: z.boolean().optional(),
    replyToEmail: z.string().email().max(254).nullable().optional(),
    ignoreFrequencyCap: z.boolean().optional(),
  })
  .strict();

const page = (max: number, fallback: number) => ({
  limit: z.coerce.number().int().min(1).max(max).default(fallback),
  offset: z.coerce.number().int().min(0).default(0),
});

// What arrives without sign-in is small, and is refused before it is read when it is not:
// an unsubscribe is a form field or a few topics, a batch of delivery events a few hundred
// short rows. A suppression list is the one large body, and only staff post it.
const tooLarge = () => {
  throw new StatusError(413, "request.too_large");
};
const unsubscribeSize = bodyLimit({ maxSize: 16 * 1024, onError: tooLarge });
const webhookSize = bodyLimit({ maxSize: 256 * 1024, onError: tooLarge });
const importSize = bodyLimit({ maxSize: 6 * 1024 * 1024, onError: tooLarge });

// An unsubscribe link is opened by a mail gateway or two, then by its reader: thirty times
// an hour is far more than that. The address asking gets a wide ceiling, because a mailbox
// provider posts the one-click unsubscribes of many people from the same few addresses.
const UNSUBSCRIBE_LINK_LIMIT = {
  name: "email_unsubscribe_link",
  capacity: 30,
  windowSeconds: 3600,
};
const UNSUBSCRIBE_IP_LIMIT = { name: "email_unsubscribe_ip", capacity: 600, windowSeconds: 60 };
const WEBHOOK_IP_LIMIT = { name: "mail_webhook_ip", capacity: 600, windowSeconds: 60 };
/** What a limit is counted under: an unsubscribe token holds the address it was made for. */
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** A reason for approving one's own service notice says something: "x" is not a reason. */
const URGENT_REASON_MIN = 20;

const MANDATORY_NOTICES = [
  "auth_and_transactional",
  "security_advisories",
  "legal_and_subprocessors",
  "billing_and_account",
] as const;

/**
 * Email communications: the staff console under /api/v2/admin/communications (campaigns,
 * automated flows, consent, suppressions, deliverability), a person's own email
 * preferences, the public unsubscribe link and the mail provider's delivery events.
 *
 * Reading, drafting, previewing and a test to yourself take staff:announcements. Anything
 * that makes email leave or changes who may get it (approve, send, switch a flow on,
 * suppress, import) takes staff:communications_send, and a campaign needs a second person.
 */
export function createStaffCommunicationsRoutes(deps: StaffCommunicationsRouteDeps) {
  const clock = deps.now ?? (() => new Date());
  const app = new Hono<Env>();
  const A = "/api/v2/admin/communications";

  const context = (): CommunicationsContext => {
    if (!deps.secrets)
      throw new UnavailableError("internal.unavailable", {
        message: "Email communications are not configured in this environment.",
      });
    return {
      db: deps.db,
      mailer: deps.mailer,
      secrets: deps.secrets,
      apiPublicUrl: deps.apiPublicUrl,
      dashboardUrl: deps.dashboardUrl,
      now: clock,
      sendingEnabled: deps.sendingEnabled ?? true,
      ...(deps.logger && { logger: deps.logger }),
    };
  };

  // Staff only, decided before anything is read or validated: an anonymous caller learns
  // nothing, not even whether a campaign exists. Each route then names its own permission.
  app.use(`${A}/*`, async (c, next) => {
    const who = requireUser(c);
    if (
      !hasStaffPolicy(who, "staff:announcements") &&
      !hasStaffPolicy(who, "staff:communications_send")
    )
      throw new ForbiddenError("access.staff_only", { message: "Staff-only" });
    await next();
  });

  // Without the secrets nothing here works, reads included: a console that half works
  // would let a campaign be drafted and approved that can never be sent or unsubscribed from.
  // Named paths only: mounted at the root, a bare "*" would catch the whole API.
  for (const path of [
    `${A}/*`,
    "/api/v2/me/email-preferences",
    "/api/v2/public/email/*",
    "/api/v2/webhooks/mail/*",
  ])
    app.use(path, async (_c, next) => {
      context();
      await next();
    });

  async function staff(
    c: Ctx,
    permission: StaffPolicy,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission,
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  const query = <S extends z.ZodType>(c: Ctx, schema: S) =>
    parse(
      schema,
      Object.fromEntries(Object.entries(c.req.query()).filter(([, v]) => v !== "")),
      "query",
    );

  const notFound = (what: string) =>
    new NotFoundError("request.route_not_found", { message: `${what} not found` });
  const conflict = (message: string) => new ConflictError("request.invalid", { message });

  async function campaignOf(c: Ctx): Promise<CampaignRow> {
    const id = c.req.param("id") ?? "";
    const row = isUuid(id) ? await store.getCampaign(deps.db, id) : null;
    if (!row) throw notFound("Campaign");
    return row;
  }

  /** The class decides the topic: a service notice has none, the others need one. */
  function topicFor(messageClass: string, given: EmailTopic | null | undefined) {
    if (messageClass === "service") return null;
    if (!given) throw invalid("topic", "A product or marketing email needs a topic.");
    return given;
  }

  // ── campaigns ───────────────────────────────────────────────────────────────

  app.get(`${A}/campaigns`, async (c) => {
    await staff(c, "staff:announcements", "communications.campaigns.list");
    const q = query(
      c,
      z.object({
        status: z.enum(EMAIL_CAMPAIGN_STATUSES).optional(),
        messageClass: z.enum(EMAIL_MESSAGE_CLASSES).optional(),
        ...page(200, 50),
      }),
    );
    return c.json(await store.listCampaigns(deps.db, q));
  });

  app.post(`${A}/campaigns`, async (c) => {
    const input = await body(c, CampaignBody);
    const id = newId();
    const who = await staff(c, "staff:announcements", "communications.campaign.create", [
      "email_campaign",
      id,
    ]);
    // A saved view's rules are copied into the campaign's own filter here, so the campaign
    // says who it goes to and a view edited later cannot move it.
    const audienceFilter = await engine.audienceWithView(
      deps.db,
      input.audienceFilter,
      input.messageClass,
      input.savedViewId,
      who.directusUserId,
    );
    const now = clock();
    const row = await store.insertCampaign(deps.db, {
      id,
      title: input.title,
      messageClass: input.messageClass,
      topic: topicFor(input.messageClass, input.topic),
      subjectByLocale: input.subjectByLocale,
      previewByLocale: input.previewByLocale ?? {},
      bodyMarkdownByLocale: input.bodyMarkdownByLocale,
      ctaByLocale: input.ctaByLocale ?? {},
      audienceFilter,
      savedViewId: input.savedViewId ?? null,
      linkedResourceId: input.linkedResourceId ?? null,
      linkedResourceVersionId: input.linkedResourceVersionId ?? null,
      alsoPublishAnnouncement: input.alsoPublishAnnouncement ?? false,
      replyToEmail: input.replyToEmail ?? null,
      ignoreFrequencyCap: input.ignoreFrequencyCap ?? false,
      status: "draft",
      createdBy: who.directusUserId,
      createdAt: now,
      updatedAt: now,
    });
    return c.json({ campaign: campaignDto(row) }, 201);
  });

  app.post(`${A}/campaigns/draft-from-resource`, async (c) => {
    const input = await body(
      c,
      z.object({ resourceId: z.string().uuid(), versionId: z.string().uuid().optional() }),
    );
    const who = await staff(
      c,
      "staff:announcements",
      "communications.campaign.draft_from_resource",
      ["resource_item", input.resourceId],
    );
    const row = await engine.draftFromResource(context(), {
      resourceId: input.resourceId,
      versionId: input.versionId,
      createdBy: who.directusUserId,
    });
    return c.json({ campaign: campaignDto(row) }, 201);
  });

  app.get(`${A}/campaigns/:id`, async (c) => {
    await staff(c, "staff:announcements", "communications.campaign.read");
    const row = await campaignOf(c);
    return c.json({
      campaign: campaignDto(row),
      sendsSummary: await store.sendsSummary(deps.db, row.id),
    });
  });

  app.patch(`${A}/campaigns/:id`, async (c) => {
    const input = await body(c, CampaignBody.partial());
    const row = await campaignOf(c);
    const who = await staff(c, "staff:announcements", "communications.campaign.update", [
      "email_campaign",
      row.id,
    ]);
    if (!["draft", "pending_approval", "approved"].includes(row.status))
      throw conflict(`A campaign that is ${row.status} can no longer be edited.`);
    const messageClass = input.messageClass ?? row.messageClass;
    // A new filter or a new saved view: the view's rules are laid over the filter again.
    const savedViewId = input.savedViewId === undefined ? row.savedViewId : input.savedViewId;
    const audienceFilter =
      input.audienceFilter || input.savedViewId
        ? await engine.audienceWithView(
            deps.db,
            input.audienceFilter ?? row.audienceFilter,
            messageClass as (typeof EMAIL_MESSAGE_CLASSES)[number],
            savedViewId,
            who.directusUserId,
          )
        : undefined;
    const now = clock();
    // An edit withdraws the approval and the request for it: what was approved is gone.
    const updated = await store.updateCampaign(
      deps.db,
      row.id,
      ["draft", "pending_approval", "approved"],
      {
        ...(input.title !== undefined && { title: input.title }),
        messageClass,
        topic: topicFor(
          messageClass,
          input.topic === undefined ? (row.topic as EmailTopic | null) : input.topic,
        ),
        ...(input.subjectByLocale && { subjectByLocale: input.subjectByLocale }),
        ...(input.previewByLocale && { previewByLocale: input.previewByLocale }),
        ...(input.bodyMarkdownByLocale && { bodyMarkdownByLocale: input.bodyMarkdownByLocale }),
        ...(input.ctaByLocale && { ctaByLocale: input.ctaByLocale }),
        ...(audienceFilter && { audienceFilter }),
        ...(input.savedViewId !== undefined && { savedViewId: input.savedViewId }),
        ...(input.linkedResourceId !== undefined && { linkedResourceId: input.linkedResourceId }),
        ...(input.linkedResourceVersionId !== undefined && {
          linkedResourceVersionId: input.linkedResourceVersionId,
        }),
        ...(input.alsoPublishAnnouncement !== undefined && {
          alsoPublishAnnouncement: input.alsoPublishAnnouncement,
        }),
        ...(input.replyToEmail !== undefined && { replyToEmail: input.replyToEmail }),
        ...(input.ignoreFrequencyCap !== undefined && {
          ignoreFrequencyCap: input.ignoreFrequencyCap,
        }),
        status: "draft",
        approvedBy: null,
        approvedAt: null,
        approvedContentHash: null,
        proposalId: null,
      },
      now,
    );
    if (!updated) throw conflict("This campaign changed while you were editing it.");
    if (row.proposalId)
      await store.decideProposal(deps.db, row.proposalId, "dismissed", who.directusUserId, now);
    return c.json({ campaign: campaignDto(updated) });
  });

  app.delete(`${A}/campaigns/:id`, async (c) => {
    const row = await campaignOf(c);
    await staff(c, "staff:announcements", "communications.campaign.delete", [
      "email_campaign",
      row.id,
    ]);
    if (!(await store.deleteDraftCampaign(deps.db, row.id)))
      throw conflict("Only a draft can be deleted.");
    return c.body(null, 204);
  });

  app.post(`${A}/audience/preview`, async (c) => {
    const input = await body(
      c,
      z.object({
        messageClass: z.enum(EMAIL_MESSAGE_CLASSES),
        topic: topic.nullable().optional(),
        audienceFilter: AudienceFilterSchema,
        savedViewId: z.string().uuid().nullable().optional(),
        ignoreFrequencyCap: z.boolean().optional(),
      }),
    );
    const who = await staff(c, "staff:announcements", "communications.audience.preview");
    return c.json(
      await engine.previewAudience(context(), {
        ...input,
        topic: topicFor(input.messageClass, input.topic),
        viewerStaffUserId: who.directusUserId,
      }),
    );
  });

  /** The person a preview or a test is rendered for, with what is known about them. */
  async function previewRecipient(email: string, name: string | null, language: string | null) {
    const [known] = await store.candidatesByEmail(deps.db, email, clock().toISOString());
    return {
      email,
      name: known?.name ?? name,
      firstName: known?.firstName ?? name?.split(/\s+/)[0] ?? null,
      orgName: known?.orgName ?? null,
      accountOwnerName: known?.accountOwnerName ?? null,
      locale: known?.locale ?? engine.localeFor(language),
    };
  }

  app.post(`${A}/campaigns/:id/preview-render`, async (c) => {
    const input = await body(
      c,
      z.object({ recipientEmail: z.string().email().optional(), locale: locale.optional() }),
    );
    const who = await staff(c, "staff:announcements", "communications.campaign.preview");
    const row = await campaignOf(c);
    const me = await store.userIdentity(deps.db, who.directusUserId);
    const recipient = await previewRecipient(
      input.recipientEmail?.toLowerCase() ?? me?.email ?? "preview@example.org",
      input.recipientEmail ? null : (me?.name ?? null),
      me?.language ?? null,
    );
    return c.json(
      engine.renderEmail(context(), {
        content: row,
        messageClass: row.messageClass as (typeof EMAIL_MESSAGE_CLASSES)[number],
        topic: row.topic as EmailTopic | null,
        recipient: { ...recipient, locale: input.locale ?? recipient.locale },
        inertLinks: recipient.email !== me?.email,
      }),
    );
  });

  // Always to the caller's own address, whatever the body says: a test never reaches a customer.
  app.post(`${A}/campaigns/:id/test-send`, async (c) => {
    const input = await body(c, z.object({ locale: locale.optional() }));
    const row = await campaignOf(c);
    const who = await staff(c, "staff:announcements", "communications.campaign.test_send", [
      "email_campaign",
      row.id,
    ]);
    const ctx = context();
    const me = await store.userIdentity(deps.db, who.directusUserId);
    if (!me) throw conflict("Your account has no email address to send a test to.");
    const recipient = await previewRecipient(me.email, me.name, me.language);
    const mail = engine.renderEmail(ctx, {
      content: row,
      messageClass: row.messageClass as (typeof EMAIL_MESSAGE_CLASSES)[number],
      topic: row.topic as EmailTopic | null,
      recipient: { ...recipient, locale: input.locale ?? recipient.locale },
    });
    const result = await deps.mailer.send({
      to: me.email,
      subject: `[Test] ${mail.subject}`,
      html: mail.html,
      text: mail.text,
      ...(Object.keys(mail.headers).length && { headers: mail.headers }),
      tags: ["email_test"],
    });
    return c.json({ sentTo: me.email, messageId: result.messageId });
  });

  app.post(`${A}/campaigns/:id/request-approval`, async (c) => {
    const input = await body(c, z.object({ note: z.string().trim().max(2000).optional() }));
    const row = await campaignOf(c);
    const who = await staff(c, "staff:announcements", "communications.campaign.request_approval", [
      "email_campaign",
      row.id,
    ]);
    if (row.status !== "draft") throw conflict(`This campaign is ${row.status}, not a draft.`);
    const ctx = context();
    engine.assertSendable(row);
    // What is asked to be approved is the view as it stands now, written into the campaign:
    // the approval's fingerprint covers these rules, and the send follows them, not the view.
    const messageClass = row.messageClass as (typeof EMAIL_MESSAGE_CLASSES)[number];
    const audienceFilter = await engine.audienceWithView(
      deps.db,
      row.audienceFilter,
      messageClass,
      row.savedViewId,
      who.directusUserId,
    );
    const asked = { ...row, audienceFilter };
    const audience = await engine.previewAudience(ctx, {
      messageClass,
      topic: row.topic as EmailTopic | null,
      audienceFilter,
      ignoreFrequencyCap: row.ignoreFrequencyCap,
    });
    const now = clock();
    const proposalId = newId();
    const hash = engine.campaignContentHash(asked);
    const campaign = await deps.db.transaction(async (tx) => {
      // The request first: the campaign row points at it.
      await store.insertProposal(
        tx,
        {
          id: proposalId,
          title: `Send email campaign: ${row.title}`,
          summary: `${row.messageClass} email to ${audience.eligibleCount} people`,
          payload: {
            campaign_id: row.id,
            content_hash: hash,
            recipient_count: audience.eligibleCount,
            requested_by: who.directusUserId,
            ...(input.note && { note: input.note }),
          },
        },
        now,
      );
      // Whoever asks for approval answers for these exact words, so they become the author
      // the approver must differ from, also for a draft the legal trigger or a colleague began.
      const updated = await store.updateCampaign(
        tx,
        row.id,
        ["draft"],
        {
          status: "pending_approval",
          audienceFilter,
          createdBy: who.directusUserId,
          proposalId,
          recipientCount: audience.eligibleCount,
          approvedContentHash: hash,
          approvedBy: null,
          approvedAt: null,
        },
        now,
      );
      if (!updated) throw conflict("This campaign changed while you were asking for approval.");
      return updated;
    });
    return c.json({ campaign: campaignDto(campaign), proposalId });
  });

  app.post(`${A}/campaigns/:id/approve`, async (c) => {
    const input = await body(
      c,
      z.object({
        decision: z.enum(["approve", "reject"]),
        reason: z.string().trim().max(2000).optional(),
        urgentSelfApprovalReason: z.string().trim().max(2000).optional(),
      }),
    );
    const row = await campaignOf(c);
    const who = await staff(
      c,
      "staff:communications_send",
      "communications.campaign.approve",
      ["email_campaign", row.id],
      {
        decision: input.decision,
        ...(input.reason && { reason: input.reason }),
        ...(input.urgentSelfApprovalReason && {
          urgent_self_approval_reason: input.urgentSelfApprovalReason,
        }),
      },
    );
    if (row.status !== "pending_approval")
      throw conflict("This campaign is not waiting for approval.");
    const now = clock();
    if (input.decision === "reject") {
      const back = await store.updateCampaign(
        deps.db,
        row.id,
        ["pending_approval"],
        { status: "draft", approvedContentHash: null, proposalId: null },
        now,
      );
      if (!back) throw conflict("This campaign is not waiting for approval.");
      if (row.proposalId)
        await store.decideProposal(deps.db, row.proposalId, "dismissed", who.directusUserId, now);
      return c.json({ campaign: campaignDto(back) });
    }
    // The second person. Only an urgent service notice may be approved by its own author:
    // by a person, never a staff key, and with a reason that says something, which the
    // audit row above now holds.
    if (who.directusUserId === row.createdBy) {
      const reason = input.urgentSelfApprovalReason ?? "";
      if (row.messageClass !== "service" || !reason || !who.isStaff)
        throw new ForbiddenError("access.forbidden", {
          message: "A second person must approve this campaign.",
        });
      if (reason.length < URGENT_REASON_MIN)
        throw invalid(
          "urgentSelfApprovalReason",
          `Say in at least ${URGENT_REASON_MIN} characters why this notice cannot wait for a second person.`,
        );
    }
    if (row.approvedContentHash !== engine.campaignContentHash(row))
      throw conflict("This campaign changed after approval was asked. Ask again.");
    const approved = await store.updateCampaign(
      deps.db,
      row.id,
      ["pending_approval"],
      { status: "approved", approvedBy: who.directusUserId, approvedAt: now },
      now,
    );
    if (!approved) throw conflict("This campaign is not waiting for approval.");
    if (row.proposalId)
      await store.decideProposal(deps.db, row.proposalId, "approved", who.directusUserId, now);
    return c.json({ campaign: campaignDto(approved) });
  });

  /** After a state change: the campaign as it is now. */
  const fresh = async (c: Ctx, id: string) => {
    const row = await store.getCampaign(deps.db, id);
    if (!row) throw notFound("Campaign");
    return c.json({ campaign: campaignDto(row) });
  };

  app.post(`${A}/campaigns/:id/send`, async (c) => {
    const input = await body(
      c,
      z.object({ scheduledAt: z.string().datetime({ offset: true }).nullable().optional() }),
    );
    const row = await campaignOf(c);
    await staff(c, "staff:communications_send", "communications.campaign.send", [
      "email_campaign",
      row.id,
    ]);
    const ctx = context();
    if (row.status !== "approved") throw conflict(`This campaign is ${row.status}, not approved.`);
    engine.assertApproved(row);
    const now = clock();
    const at = input.scheduledAt ? new Date(input.scheduledAt) : null;
    if (at && at > now) {
      const scheduled = await store.updateCampaign(
        deps.db,
        row.id,
        ["approved"],
        { status: "scheduled", scheduledAt: at },
        now,
      );
      if (!scheduled) throw conflict("This campaign is no longer approved.");
      if (deps.queue) {
        await deps.queue.enqueue(
          commsStartCampaign,
          { campaignId: row.id },
          { startAfter: at, singletonKey: row.id },
        );
      }
      return c.json({ campaign: campaignDto(scheduled) });
    }
    const started = await store.updateCampaign(
      deps.db,
      row.id,
      ["approved"],
      { status: "sending", startedAt: now },
      now,
    );
    if (!started) throw conflict("This campaign is no longer approved.");
    await engine.fanOutCampaign(ctx, row.id);
    await engine.dispatchCampaign(ctx, row.id);
    return fresh(c, row.id);
  });

  app.post(`${A}/campaigns/:id/pause`, async (c) => {
    const input = await body(c, z.object({ reason: z.string().trim().max(500).optional() }));
    const row = await campaignOf(c);
    await staff(c, "staff:communications_send", "communications.campaign.pause", [
      "email_campaign",
      row.id,
    ]);
    const paused = await store.updateCampaign(
      deps.db,
      row.id,
      ["sending", "scheduled"],
      { status: "paused", pausedReason: input.reason ?? "paused_by_staff" },
      clock(),
    );
    if (!paused) throw conflict(`A campaign that is ${row.status} cannot be paused.`);
    return c.json({ campaign: campaignDto(paused) });
  });

  app.post(`${A}/campaigns/:id/resume`, async (c) => {
    const row = await campaignOf(c);
    await staff(c, "staff:communications_send", "communications.campaign.resume", [
      "email_campaign",
      row.id,
    ]);
    const ctx = context();
    // A paused campaign goes on; one that is still sending (email waiting for the sending
    // window, or more than one request could send) is carried on from where it stands.
    if (row.status !== "paused" && row.status !== "sending")
      throw conflict(`A campaign that is ${row.status} cannot be resumed.`);
    engine.assertApproved(row);
    const now = clock();
    const resumed = await store.updateCampaign(
      deps.db,
      row.id,
      ["paused", "sending"],
      { status: "sending", pausedReason: null, startedAt: row.startedAt ?? now },
      now,
    );
    if (!resumed) throw conflict("This campaign is no longer paused.");
    await engine.fanOutCampaign(ctx, row.id);
    await engine.dispatchCampaign(ctx, row.id);
    return fresh(c, row.id);
  });

  // What is still queued stays queued and is never sent: only a sending campaign dispatches.
  app.post(`${A}/campaigns/:id/cancel`, async (c) => {
    const input = await body(c, z.object({ reason: z.string().trim().max(500).optional() }));
    const row = await campaignOf(c);
    const who = await staff(c, "staff:communications_send", "communications.campaign.cancel", [
      "email_campaign",
      row.id,
    ]);
    const now = clock();
    const cancelled = await store.updateCampaign(
      deps.db,
      row.id,
      ["pending_approval", "approved", "scheduled", "sending", "paused"],
      { status: "cancelled", pausedReason: input.reason ?? null, completedAt: now },
      now,
    );
    if (!cancelled) throw conflict(`A campaign that is ${row.status} cannot be cancelled.`);
    if (row.proposalId)
      await store.decideProposal(deps.db, row.proposalId, "dismissed", who.directusUserId, now);
    return c.json({ campaign: campaignDto(cancelled) });
  });

  app.get(`${A}/campaigns/:id/sends`, async (c) => {
    await staff(c, "staff:announcements", "communications.campaign.sends");
    const row = await campaignOf(c);
    const q = query(
      c,
      z.object({ status: z.enum(EMAIL_SEND_STATUSES).optional(), ...page(500, 100) }),
    );
    return c.json(await store.listSends(deps.db, { campaignId: row.id, ...q }));
  });

  // ── automated flows ─────────────────────────────────────────────────────────

  const thirtyDaysAgo = () => new Date(clock().getTime() - 30 * 86_400_000).toISOString();

  async function flowOf(c: Ctx) {
    const id = c.req.param("id") ?? "";
    const row = isUuid(id) ? await store.getFlow(deps.db, id) : null;
    if (!row) throw notFound("Flow");
    return row;
  }

  app.get(`${A}/flows`, async (c) => {
    await staff(c, "staff:announcements", "communications.flows.list");
    const stats = await store.flowStats(deps.db, thirtyDaysAgo());
    const flows = await store.listFlows(deps.db);
    return c.json({ flows: flows.map((f) => flowDto(f, stats.get(f.id))) });
  });

  app.get(`${A}/flows/:id`, async (c) => {
    await staff(c, "staff:announcements", "communications.flow.read");
    const flow = await flowOf(c);
    const stats = await store.flowStats(deps.db, thirtyDaysAgo());
    return c.json({ flow: flowDto(flow, stats.get(flow.id)) });
  });

  app.patch(`${A}/flows/:id`, async (c) => {
    const input = await body(
      c,
      z
        .object({
          name: z.string().trim().min(1).max(200),
          description: z.string().trim().max(2000),
          active: z.boolean(),
          quietHoursTz: z.string().min(1).max(64),
          quietStartHour: z.number().int().min(0).max(23),
          quietEndHour: z.number().int().min(1).max(24),
          maxMarketingPer7d: z.number().int().min(1).max(14),
          steps: z.array(FlowStepSchema).min(1).max(20),
          stopConditions: z.array(z.string().min(1).max(64)).max(20),
        })
        .partial()
        .strict(),
    );
    const flow = await flowOf(c);
    // Switching a flow on or off, or changing one that is on, changes what leaves: the
    // sending permission. The words and settings of a flow that is off are drafting.
    const live = input.active !== undefined || flow.active;
    // The trail says what changed, not only that something did: a flow sends by itself, so
    // its words and where its buttons lead are on record from the moment they are saved.
    const sent = Object.keys(input) as (keyof typeof input)[];
    await staff(
      c,
      live ? "staff:communications_send" : "staff:announcements",
      "communications.flow.update",
      ["email_flow", flow.id],
      {
        changed: sent.filter((key) => !engine.sameValue(input[key], flow[key])),
        ...(input.active !== undefined && { active: input.active, was_active: flow.active }),
        ...(input.steps !== undefined && {
          steps: engine.flowStepsRecord(input.steps),
          steps_before: engine.flowStepsRecord(flow.steps as EmailFlowStepSpec[]),
        }),
      },
    );
    if (input.quietHoursTz && !engine.isTimeZone(input.quietHoursTz))
      throw invalid("quietHoursTz", "Unknown timezone.");
    const start = input.quietStartHour ?? flow.quietStartHour;
    const end = input.quietEndHour ?? flow.quietEndHour;
    if (start >= end) throw invalid("quietEndHour", "The sending window must end after it starts.");
    const allowed = STOP_CONDITIONS[flow.triggerKind as keyof typeof STOP_CONDITIONS];
    const unknownStop = input.stopConditions?.filter((s) => !allowed.includes(s));
    if (unknownStop?.length)
      throw invalid(
        "stopConditions",
        `Not a stop condition of this flow: ${unknownStop.join(", ")}. Allowed: ${allowed.join(", ")}.`,
      );
    for (const step of input.steps ?? []) {
      if (!step.subjectByLocale["en-US"]?.trim() || !step.bodyMarkdownByLocale["en-US"]?.trim())
        throw invalid("steps", "Every step needs an English subject and text.");
      if (!Object.values(step.ctaByLocale ?? {}).every(engine.usableCta))
        throw invalid("steps", "Every button needs a label and a link that starts with https://.");
      if (engine.hasPlainHttpLink(Object.values(step.bodyMarkdownByLocale)))
        throw invalid("steps", "Every link in a step's text must start with https://.");
      const unknown = engine.unknownVariables([
        ...Object.values(step.subjectByLocale),
        ...Object.values(step.bodyMarkdownByLocale),
      ]);
      if (unknown.length)
        throw invalid("steps", `Unknown variables: ${unknown.map((v) => `{{${v}}}`).join(", ")}.`);
    }
    const now = clock();
    const updated = await store.updateFlow(
      deps.db,
      flow.id,
      {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && { description: input.description }),
        ...(input.quietHoursTz !== undefined && { quietHoursTz: input.quietHoursTz }),
        ...(input.quietStartHour !== undefined && { quietStartHour: input.quietStartHour }),
        ...(input.quietEndHour !== undefined && { quietEndHour: input.quietEndHour }),
        ...(input.maxMarketingPer7d !== undefined && {
          maxMarketingPer7d: input.maxMarketingPer7d,
        }),
        ...(input.steps !== undefined && { steps: input.steps }),
        ...(input.stopConditions !== undefined && { stopConditions: input.stopConditions }),
        // Switched on now: only what happens from now on enrols. Nothing is backfilled.
        ...(input.active !== undefined &&
          input.active !== flow.active && {
            active: input.active,
            ...(input.active && { activatedAt: now }),
          }),
      },
      now,
    );
    if (!updated) throw notFound("Flow");
    if (input.active === true && !flow.active && deps.queue) {
      await deps.queue.enqueue(
        commsFlowStep,
        { flowId: updated.id },
        { singletonKey: `flow:${updated.id}` },
      );
    }
    const stats = await store.flowStats(deps.db, thirtyDaysAgo());
    return c.json({ flow: flowDto(updated, stats.get(updated.id)) });
  });

  app.get(`${A}/flows/:id/enrollments`, async (c) => {
    await staff(c, "staff:announcements", "communications.flow.enrollments");
    const flow = await flowOf(c);
    const q = query(
      c,
      z.object({ status: z.enum(EMAIL_ENROLLMENT_STATUSES).optional(), ...page(500, 100) }),
    );
    return c.json(await store.listEnrollments(deps.db, { flowId: flow.id, ...q }));
  });

  app.post(`${A}/flows/:id/enrollments/:enrollmentId/stop`, async (c) => {
    const input = await body(c, z.object({ reason: z.string().trim().min(1).max(500) }));
    const flow = await flowOf(c);
    const enrollmentId = c.req.param("enrollmentId") ?? "";
    await staff(c, "staff:communications_send", "communications.flow.enrollment.stop", [
      "email_flow_enrollment",
      enrollmentId,
    ]);
    const { enrollments } = await store.listEnrollments(deps.db, {
      flowId: flow.id,
      limit: 500,
      offset: 0,
    });
    if (!isUuid(enrollmentId) || !enrollments.some((e) => e.id === enrollmentId))
      throw notFound("Enrollment");
    const stopped = await store.setEnrollment(
      deps.db,
      enrollmentId,
      { status: "stopped", stoppedReason: `staff: ${input.reason}`, nextRunAt: null },
      clock(),
    );
    if (!stopped) throw notFound("Enrollment");
    return c.json({ enrollment: enrollmentDto(stopped) });
  });

  app.post(`${A}/flows/:id/dry-run`, async (c) => {
    const input = await body(
      c,
      z.object({ lookbackDays: z.number().int().min(1).max(365).optional() }),
    );
    await staff(c, "staff:announcements", "communications.flow.dry_run");
    const flow = await flowOf(c);
    return c.json(await engine.dryRunFlow(context(), flow, input.lookbackDays ?? 30));
  });

  // ── consent, suppressions and deliverability ────────────────────────────────

  app.get(`${A}/contacts`, async (c) => {
    await staff(c, "staff:announcements", "communications.contacts.list");
    const ctx = context();
    const q = query(
      c,
      z.object({
        q: z.string().trim().max(200).optional(),
        topic: topic.optional(),
        status: z.enum(["subscribed", "unsubscribed", "unset"]).optional(),
        ...page(200, 50),
      }),
    );
    const { emails, total } = await store.contactEmails(deps.db, q);
    const hashOf = (email: string) => engine.hashEmail(ctx, email);
    const hashes = emails.map((e) => hashOf(e.email));
    const [suppressed, subscribed, recent] = await Promise.all([
      store.suppressionsByHash(deps.db, hashes),
      store.subscriptionsByEmail(
        deps.db,
        emails.map((e) => e.email),
      ),
      store.recentSendCounts(deps.db, hashes, thirtyDaysAgo()),
    ]);
    return c.json({
      contacts: emails.map((e, i) => {
        const hash = hashes[i] as string;
        const reason = suppressed.get(hash) ?? null;
        return {
          email: e.email,
          appUserId: e.appUserId,
          suppressed: reason !== null,
          suppressionReason: reason,
          topics: Object.fromEntries(
            EMAIL_TOPICS.map((t) => {
              const row = subscribed.get(e.email)?.get(t);
              return [
                t,
                {
                  status: row?.status ?? "unset",
                  legalBasis: row?.legalBasis ?? null,
                  updatedAt: row?.updatedAt ?? null,
                },
              ];
            }),
          ),
          recentSendsCount: recent.get(hash) ?? 0,
        };
      }),
      total,
    });
  });

  // Found by the address's hash, so the ledger of an erased person can still be looked up
  // by someone who has their address, while the rows themselves no longer show it.
  app.get(`${A}/consent-events`, async (c) => {
    await staff(c, "staff:announcements", "communications.consent_events.list");
    const ctx = context();
    const q = query(
      c,
      z.object({
        email: z.string().trim().max(254).optional(),
        topic: z.enum([...EMAIL_TOPICS, "*"]).optional(),
        action: z
          .enum(["opt_in", "opt_out", "soft_opt_in", "bounce", "complaint", "admin_suppress"])
          .optional(),
        ...page(500, 100),
      }),
    );
    const { email, ...rest } = q;
    return c.json(
      await store.listConsentEvents(deps.db, {
        ...rest,
        ...(email && { emailHash: engine.hashEmail(ctx, email) }),
      }),
    );
  });

  app.get(`${A}/suppressions`, async (c) => {
    await staff(c, "staff:announcements", "communications.suppressions.list");
    const q = query(
      c,
      z.object({ reason: z.enum(EMAIL_SUPPRESSION_REASONS).optional(), ...page(500, 100) }),
    );
    return c.json(await store.listSuppressions(deps.db, q));
  });

  app.post(`${A}/suppressions`, async (c) => {
    const input = await body(
      c,
      z.object({
        email: z.string().trim().email().max(254),
        reason: z.enum(["admin", "unsubscribe_all", "hard_bounce", "complaint"]),
        note: z.string().trim().max(500).optional(),
      }),
    );
    // The audit row names the reason, never the address.
    await staff(c, "staff:communications_send", "communications.suppression.add", undefined, {
      reason: input.reason,
    });
    const ctx = context();
    await engine.addSuppression(ctx, { ...input, source: "staff", provider: "staff" });
    const hash = engine.hashEmail(ctx, input.email);
    const { suppressions } = await store.listSuppressions(deps.db, { limit: 500, offset: 0 });
    const suppression = suppressions.find((s) => s.emailHash === hash);
    return c.json({ suppression }, 201);
  });

  app.post(`${A}/suppressions/import`, importSize, async (c) => {
    const input = await body(
      c,
      z.object({
        format: z.enum(["brevo_csv", "plain_csv"]),
        csvText: z.string().min(1).max(5_000_000),
        defaultReason: z.enum(["unsubscribe_all", "hard_bounce", "complaint"]).optional(),
      }),
    );
    await staff(c, "staff:communications_send", "communications.suppressions.import", undefined, {
      format: input.format,
    });
    return c.json(
      await engine.importSuppressions(context(), {
        format: input.format,
        csvText: input.csvText,
        defaultReason: input.defaultReason ?? "unsubscribe_all",
      }),
    );
  });

  app.get(`${A}/deliverability`, async (c) => {
    await staff(c, "staff:announcements", "communications.deliverability.read");
    const { days } = query(
      c,
      z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }),
    );
    const since = new Date(clock().getTime() - days * 86_400_000).toISOString();
    const d = await store.deliverability(deps.db, since);
    return c.json({
      windowDays: days,
      totalSent: d.sent,
      totalBounced: d.bounced,
      totalComplained: d.complained,
      totalSuppressed: d.suppressed,
      hardBounceRate: d.sent ? d.bounced / d.sent : 0,
      complaintRate: d.sent ? d.complained / d.sent : 0,
      globalSendingEnabled: deps.sendingEnabled ?? true,
      broadcastStreamConfigured: deps.broadcastAvailable ?? false,
      pausedByCircuitBreakerCount: d.paused,
    });
  });

  // ── a person's own preferences ──────────────────────────────────────────────

  const ME = "/api/v2/me/email-preferences";

  async function myPreferences(ctx: CommunicationsContext, directusUserId: string) {
    const me = await store.userIdentity(deps.db, directusUserId);
    if (!me) throw notFound("Account");
    const known = await store.candidatesByEmail(deps.db, me.email, clock().toISOString());
    const paid = known.some(
      (k) => k.source === "org_membership" && engine.isPayingOrg(k.orgTier, k.orgBillingStatus),
    );
    const state = await engine.preferenceState(ctx, me.email, paid);
    const wordings = await store.explicitWordings(deps.db);
    return {
      me,
      body: {
        email: me.email,
        isPaidOrgMember: paid,
        globallySuppressed: state.globallyUnsubscribed,
        topics: EMAIL_TOPICS.map((t) => {
          const row = state.rows.get(t);
          const soft = paid && engine.SOFT_OPT_IN_TOPICS.includes(t);
          return {
            topic: t,
            subscribed: state.topics[t],
            legalBasis: (row?.legalBasis ??
              (soft ? "soft_opt_in" : null)) as EmailLegalBasis | null,
            effectiveDefault: soft ? ("soft_opt_in" as const) : ("opt_in_required" as const),
            wordingVersion: soft && !row ? "soft_opt_in_paid_org_v1" : (wordings.get(t) ?? null),
            updatedAt: row?.updatedAt ?? null,
          };
        }),
        mandatoryNotices: MANDATORY_NOTICES.map((key) => ({ key, alwaysOn: true as const })),
      },
    };
  }

  app.get(ME, async (c) => {
    const who = requireUser(c);
    return c.json((await myPreferences(context(), who.directusUserId)).body);
  });

  app.patch(ME, async (c) => {
    const who = requireUser(c);
    const input = await body(
      c,
      z
        .object({
          topics: z.partialRecord(topic, z.boolean()).optional(),
          unsubscribeAllOptional: z.boolean().optional(),
          wordingVersion: z.string().min(1).max(120).optional(),
        })
        .strict(),
    );
    const ctx = context();
    const { me } = await myPreferences(ctx, who.directusUserId);
    if (input.wordingVersion && !(await store.wordingExists(deps.db, input.wordingVersion)))
      throw invalid("wordingVersion", "Unknown consent wording.");
    await engine.applyPreferences(
      ctx,
      me.email,
      {
        ...(input.topics && { topics: input.topics }),
        ...(input.unsubscribeAllOptional && { all: true }),
      },
      {
        source: "account_settings",
        // Signed in: the one place a topic is switched on, and "everything" lifted.
        signedIn: true,
        appUserId: who.appUserId,
        ipAddress: clientIp(c),
        userAgent: c.req.header("user-agent") ?? null,
        wordingVersion: input.wordingVersion ?? null,
        locale: engine.localeFor(me.language),
      },
    );
    return c.json((await myPreferences(ctx, who.directusUserId)).body);
  });

  // ── the public unsubscribe link ─────────────────────────────────────────────

  const U = "/api/v2/public/email/unsubscribe/:token";

  // What the unsubscribe page reads (valid, reason), in the shape every API error has.
  const INVALID_LINK = {
    valid: false,
    reason: "invalid_or_expired",
    ...errorBody(
      new BadRequestError("request.invalid", {
        message: "This unsubscribe link is invalid or has expired.",
      }),
    ),
  };
  const NO_TOPICS = Object.fromEntries(EMAIL_TOPICS.map((t) => [t, false])) as Record<
    EmailTopic,
    boolean
  >;
  /**
   * What a link answers once its address was erased: everything is off, and nothing more is
   * looked up or written. The masked address is read from the link itself, which holds it.
   */
  const ERASED = { alreadyErased: true, globallyUnsubscribed: true, topics: NO_TOPICS } as const;

  /** The link's token once it is counted and verified; null for one that is not ours or has expired. */
  async function linkOf(c: Ctx, ctx: CommunicationsContext) {
    await deps.limiter.check(UNSUBSCRIBE_IP_LIMIT, clientIp(c));
    const given = c.req.param("token") ?? "";
    const token = verifyUnsubscribeToken(ctx.secrets.unsubscribeSecret, given, clock());
    // Counted per link, under its hash: the token itself holds the address.
    if (token) await deps.limiter.check(UNSUBSCRIBE_LINK_LIMIT, digest(given));
    return token;
  }

  async function unsubscribeState(ctx: CommunicationsContext, email: string) {
    const known = await store.candidatesByEmail(deps.db, email, clock().toISOString());
    const paid = known.some(
      (k) => k.source === "org_membership" && engine.isPayingOrg(k.orgTier, k.orgBillingStatus),
    );
    const state = await engine.preferenceState(ctx, email, paid);
    return { state, locale: known[0]?.locale ?? "en-US" };
  }

  // Read only, on purpose. Mail gateways (Safe Links, URL Defense) open every link in an
  // email before the person does: a GET that unsubscribed would unsubscribe everyone behind one.
  app.get(U, async (c) => {
    const ctx = context();
    const token = await linkOf(c, ctx);
    if (!token) return c.json(INVALID_LINK, 400);
    if (await engine.isErased(ctx, token.e))
      return c.json({
        valid: true,
        maskedEmail: engine.maskEmail(token.e),
        targetTopic: token.t,
        locale: "en-US",
        ...ERASED,
      });
    const { state, locale: language } = await unsubscribeState(ctx, token.e);
    return c.json({
      valid: true,
      maskedEmail: engine.maskEmail(token.e),
      targetTopic: token.t,
      globallyUnsubscribed: state.globallyUnsubscribed,
      topics: state.topics,
      locale: language,
    });
  });

  // The link's POST does the work: a mail client's one-click form, or the page's own choice.
  // It only ever switches email off. The link is all that is asked for, and a link is
  // forwarded, quoted in tickets and good for a year: whoever holds one can unsubscribe the
  // address it was made for, and nothing more. Switching a topic back on, or lifting
  // "everything", takes signing in (PATCH /api/v2/me/email-preferences).
  app.post(U, unsubscribeSize, async (c) => {
    const ctx = context();
    const token = await linkOf(c, ctx);
    if (!token) return c.json(INVALID_LINK, 400);
    // Erased first, before the body is read: nothing of the request is kept.
    if (await engine.isErased(ctx, token.e)) return c.json({ ok: true, ...ERASED });
    const raw = await c.req.text();
    let change: PreferenceChange = engine.oneClickChange(token);
    let source = "rfc8058_one_click";
    if ((c.req.header("content-type") ?? "").includes("application/json") && raw.trim()) {
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw invalid("body", "The request body is not valid JSON.");
      }
      const input = parse(
        z.object({
          mode: z.enum(["topic", "all", "custom"]),
          topics: z.partialRecord(topic, z.boolean()).optional(),
        }),
        json,
      );
      source = "unsubscribe_page";
      if (input.mode === "all") change = { all: true };
      else if (input.mode === "custom")
        // Only the topics switched off are taken; one sent as on is left as it is.
        change = {
          topics: Object.fromEntries(
            Object.entries(input.topics ?? {}).filter(([, on]) => on === false),
          ),
        };
    }
    const { erased } = await engine.applyPreferences(ctx, token.e, change, {
      source,
      ipAddress: clientIp(c),
      userAgent: c.req.header("user-agent") ?? null,
      ...(token.s && { metadata: { send_id: token.s } }),
    });
    if (erased) return c.json({ ok: true, ...ERASED });
    const { state } = await unsubscribeState(ctx, token.e);
    return c.json({
      ok: true,
      globallyUnsubscribed: state.globallyUnsubscribed,
      topics: state.topics,
    });
  });

  // ── the mail provider's delivery events ─────────────────────────────────────

  // Signed with the webhook secret (x-mail-webhook-signature: hex HMAC-SHA256). A sender
  // that also sends x-webhook-timestamp (Unix seconds) signs "<timestamp>.<body>", and a
  // request more than five minutes from now is refused as a replay. At most 256 KB and
  // WEBHOOK_MAX_EVENTS events a request: whatever relays a provider's events batches to that.
  app.post(
    "/api/v2/webhooks/mail/events",
    async (c, next) => {
      await deps.limiter.check(WEBHOOK_IP_LIMIT, clientIp(c));
      await next();
    },
    webhookSize,
    async (c) => {
      const ctx = context();
      if (!ctx.secrets.webhookSecret)
        throw new UnavailableError("internal.unavailable", {
          message: "The mail webhook is not configured in this environment.",
        });
      // The signature is over the bytes as sent, so the body is read once, as text.
      const raw = await c.req.text();
      const signature = c.req.header("x-mail-webhook-signature") ?? "";
      const timestamp =
        c.req.header("x-webhook-timestamp") ?? c.req.header("x-mail-webhook-timestamp");
      const signed =
        signature !== "" &&
        engine.verifyWebhookSignature(ctx.secrets.webhookSecret, raw, signature, timestamp);
      if (!signed)
        throw new UnauthenticatedError("auth.token_invalid", {
          message: "Invalid webhook signature",
        });
      if (timestamp !== undefined && !engine.freshWebhookTimestamp(timestamp, clock()))
        throw new UnauthenticatedError("auth.token_invalid", {
          message: "The webhook's timestamp is more than five minutes from now",
        });
      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        throw invalid("body", "The request body is not valid JSON.");
      }
      // Refused whole: a batch cut short would drop bounces and complaints without a trace.
      if (engine.deliveryEventCount(payload) > engine.WEBHOOK_MAX_EVENTS)
        throw new StatusError(413, "request.too_large", {
          message: `At most ${engine.WEBHOOK_MAX_EVENTS} events in one request.`,
        });
      return c.json(
        await engine.processDeliveryEvents(ctx, engine.normalizeDeliveryEvents(payload)),
      );
    },
  );

  return app;
}

export type { EmailSuppressionReason };
