import { createHash } from "node:crypto";
import { type Db, schema } from "@dembrane/db";
import { hmacEmail, MemoryMailer } from "@dembrane/mail";
import { eq, sql } from "drizzle-orm";
import {
  type CommunicationsContext,
  campaignContentHash,
  isPayingOrg,
  legalUpdateDraft,
  nextSendingWindow,
  resolveAudience,
} from "./communications-engine";
import type { AudienceFilterSpec, EmailTopic } from "./communications-storage";
import * as store from "./communications-storage";

/**
 * Demo data for the staff communications console: consent wordings, four campaigns in
 * four states, the automated flows with enrolments and a send log, consent history and a
 * suppression list. It only adds rows to the email tables (and one approval request), for
 * the organisations, people and resources already in the database, and sends nothing.
 * Every row has an id derived from its name, so running it again changes nothing.
 */

const {
  email_campaign,
  email_consent_event,
  email_consent_wording,
  email_flow,
  email_flow_enrollment,
  email_subscription,
  email_suppression,
  staff_proposal,
} = schema;

const NS = "communications-demo-v1";
/** A fixed id for a name: the same name gives the same row on every run. */
const uid = (key: string) => {
  const h = createHash("sha256").update(`${NS}:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const DAY = 86_400_000;

const QUARTERLY = {
  title: "Quarterly product update, Q4 2026",
  subject: {
    "en-US": "What is new in dembrane this quarter",
    "nl-NL": "Wat er dit kwartaal nieuw is in dembrane",
  },
  preview: {
    "en-US": "Shared workspaces, faster reports and Dutch summaries.",
    "nl-NL": "Gedeelde werkruimtes, snellere rapporten en Nederlandse samenvattingen.",
  },
  body: {
    "en-US": [
      "Hi {{first_name}},",
      "Here is what changed in dembrane for {{org_name}} over the last three months.",
      "- Shared workspaces: work with a partner organisation in one place\n- Reports are ready in about half the time\n- Summaries now read naturally in Dutch, German and French",
      "# What is next\n\nIn January we add a library of project templates. Reply to this email if you want to try it early.",
    ].join("\n\n"),
    "nl-NL": [
      "Hoi {{first_name}},",
      "Dit is er de afgelopen drie maanden veranderd in dembrane voor {{org_name}}.",
      "- Gedeelde werkruimtes: werk met een partnerorganisatie op één plek\n- Rapporten zijn in ongeveer de helft van de tijd klaar\n- Samenvattingen lezen nu natuurlijk in het Nederlands, Duits en Frans",
      "# Wat er aankomt\n\nIn januari komt er een bibliotheek met projectsjablonen. Beantwoord deze e-mail als je die eerder wilt proberen.",
    ].join("\n\n"),
  },
};

const TEMPLATES = {
  title: "Project templates are here",
  subject: {
    "en-US": "Start your next project from a template",
    "nl-NL": "Begin je volgende project met een sjabloon",
  },
  preview: {
    "en-US": "Twelve templates for citizen panels, staff sessions and evaluations.",
    "nl-NL": "Twaalf sjablonen voor burgerpanels, teamsessies en evaluaties.",
  },
  body: {
    "en-US": [
      "Hi {{first_name}},",
      "From today you can start a project in dembrane from a template: the questions, the report layout and the portal texts are filled in for you.",
      "- Citizen panel on a local plan\n- Staff session after a reorganisation\n- Evaluation of a pilot",
      "{{account_owner_name}} can help you pick one for {{org_name}}.",
    ].join("\n\n"),
    "nl-NL": [
      "Hoi {{first_name}},",
      "Vanaf vandaag kun je een project in dembrane beginnen met een sjabloon: de vragen, de rapportindeling en de teksten van het portaal staan al klaar.",
      "- Burgerpanel over een lokaal plan\n- Teamsessie na een reorganisatie\n- Evaluatie van een pilot",
      "{{account_owner_name}} helpt je graag bij het kiezen voor {{org_name}}.",
    ].join("\n\n"),
  },
};

const RELEASE = {
  title: "Release update: December 2026",
  subject: {
    "en-US": "dembrane in December: export to Word and a calmer dashboard",
    "nl-NL": "dembrane in december: export naar Word en een rustiger dashboard",
  },
  preview: {
    "en-US": "Three changes you will notice the next time you sign in.",
    "nl-NL": "Drie veranderingen die je merkt als je weer inlogt.",
  },
  body: {
    "en-US": [
      "Hi {{first_name}},",
      "Three changes go live on Tuesday.",
      "- Reports export to Word with your organisation's logo\n- The dashboard opens on the project you worked in last\n- Portal pages load faster on older phones",
      "Nothing changes in how your data is stored or who can see it.",
    ].join("\n\n"),
    "nl-NL": [
      "Hoi {{first_name}},",
      "Dinsdag gaan er drie veranderingen live.",
      "- Rapporten exporteren naar Word met het logo van je organisatie\n- Het dashboard opent op het project waar je het laatst in werkte\n- Portaalpagina's laden sneller op oudere telefoons",
      "Er verandert niets aan hoe je gegevens worden opgeslagen of wie ze kan zien.",
    ].join("\n\n"),
  },
};

const PRODUCT_AUDIENCE: AudienceFilterSpec = {
  base: "org_members",
  tiers: ["innovator", "changemaker", "guardian"],
};

export async function seedCommunicationsDemo(
  db: Db,
  opts: { readonly hmacKey: string; readonly now?: Date },
): Promise<string[]> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const hash = (email: string) => hmacEmail(opts.hmacKey, email);
  const log: string[] = [];
  const ctx: CommunicationsContext = {
    db,
    mailer: new MemoryMailer(),
    secrets: {
      suppressionHmacKey: opts.hmacKey,
      unsubscribeSecret: "seed-writes-no-links-0000000000000000",
      webhookSecret: null,
    },
    apiPublicUrl: "http://localhost:8080",
    dashboardUrl: "http://localhost:5173",
    now: () => now,
    sendingEnabled: false,
  };

  const staff = [
    ...(await db.execute<{ id: string }>(sql`
      select du.id from directus_users du join directus_roles r on r.id = du.role
      where r.name = 'Administrator' and du.status = 'active' order by du.email`)),
  ].map((r) => r.id);
  const [author, approver] = staff;
  if (!author || !approver)
    throw new Error(
      "seed-communications-demo needs two staff users: run `bun run seed:staff-demo` first.",
    );

  // ── consent wordings ────────────────────────────────────────────────────────
  await db
    .insert(email_consent_wording)
    .values({
      version: "explicit_opt_in_usage_reviews_v1",
      topic: "usage_reviews",
      legalBasis: "explicit_consent",
      bodyByLocale: {
        "en-US":
          "Send me a short review of how my organisation uses dembrane, a few times a year. You can unsubscribe at any time.",
        "nl-NL":
          "Stuur mij een paar keer per jaar een kort overzicht van hoe mijn organisatie dembrane gebruikt. Je kunt je op elk moment uitschrijven.",
      },
    })
    .onConflictDoNothing();
  const wordings = await db.select().from(email_consent_wording);
  log.push(`consent wordings: ${wordings.length}`);

  // ── people already in the database ──────────────────────────────────────────
  const real = (c: store.AudienceCandidate) =>
    !c.isStaff && !c.isDemoOrg && c.accountState !== "inactive";
  const members = (await store.audienceCandidates(db, { base: "org_members" }, nowIso)).filter(
    real,
  );
  const paying = members.filter((m) => isPayingOrg(m.orgTier, m.orgBillingStatus));
  const free = members.filter((m) => !isPayingOrg(m.orgTier, m.orgBillingStatus));
  const roomPeople = (await store.audienceCandidates(db, { base: "room_people" }, nowIso)).filter(
    real,
  );

  // ── consent history and where people stand ──────────────────────────────────
  let events = 0;
  let subscriptions = 0;
  const consent = async (
    key: string,
    person: { email: string; appUserId: string | null; locale: string },
    topic: EmailTopic,
    action: "opt_in" | "opt_out" | "soft_opt_in",
    at: Date,
    source: string,
  ) => {
    const id = uid(`consent:${key}`);
    const legalBasis = action === "soft_opt_in" ? "soft_opt_in" : "explicit_consent";
    const wordingVersion =
      action === "soft_opt_in"
        ? "soft_opt_in_paid_org_v1"
        : action === "opt_in"
          ? (wordings.find((w) => w.topic === topic && w.legalBasis === "explicit_consent")
              ?.version ?? null)
          : null;
    const made = await db
      .insert(email_consent_event)
      .values({
        id,
        emailHash: hash(person.email),
        appUserId: person.appUserId,
        email: person.email,
        topic,
        action,
        legalBasis,
        source,
        wordingVersion,
        ipAddress: source === "paid_onboarding" ? null : "203.0.113.24",
        userAgent: source === "paid_onboarding" ? null : "Mozilla/5.0 (demo seed)",
        createdAt: at,
      })
      .onConflictDoNothing()
      .returning({ id: email_consent_event.id });
    events += made.length;
    const status = action === "opt_out" ? "unsubscribed" : "subscribed";
    await db
      .insert(email_subscription)
      .values({
        emailLower: person.email,
        topic,
        emailHash: hash(person.email),
        appUserId: person.appUserId,
        status,
        legalBasis,
        locale: person.locale,
        lastEventId: id,
        updatedAt: at,
      })
      .onConflictDoUpdate({
        target: [email_subscription.emailLower, email_subscription.topic],
        set: { status, legalBasis, lastEventId: id, updatedAt: at },
      });
    subscriptions++;
  };
  // Members of paying organisations were told about onboarding tips when their plan started.
  for (const [i, m] of paying.entries())
    await consent(
      `soft:${m.email}`,
      m,
      "onboarding_tips",
      "soft_opt_in",
      ago(60 - i),
      "paid_onboarding",
    );
  const [p1, p2, p3] = paying;
  if (p1)
    await consent(
      `events:${p1.email}`,
      p1,
      "events_and_community",
      "opt_in",
      ago(34),
      "account_settings",
    );
  if (p2)
    await consent(
      `events:${p2.email}`,
      p2,
      "events_and_community",
      "opt_in",
      ago(21),
      "account_settings",
    );
  if (p2)
    await consent(
      `reviews:${p2.email}`,
      p2,
      "usage_reviews",
      "opt_in",
      ago(21),
      "account_settings",
    );
  // Before the quarterly update went out, so that campaign's ledger shows them left out.
  if (p3)
    await consent(`out:${p3.email}`, p3, "product_updates", "opt_out", ago(30), "unsubscribe_page");
  const [f1] = free;
  if (f1)
    await consent(
      `product:${f1.email}`,
      f1,
      "product_updates",
      "opt_in",
      ago(12),
      "account_settings",
    );
  const [r1] = roomPeople;
  if (r1)
    await consent(
      `events:${r1.email}`,
      r1,
      "events_and_community",
      "opt_in",
      ago(5),
      "unsubscribe_page",
    );
  log.push(`consent events: ${events} new, subscriptions: ${subscriptions}`);

  // ── suppression list: hashes only ───────────────────────────────────────────
  const suppressions: [
    string,
    "hard_bounce" | "complaint" | "unsubscribe_all" | "admin",
    string,
    string | null,
  ][] = [
    [
      "oud-adres@gemeente-voorbeeld.test",
      "hard_bounce",
      "sendgrid",
      "550 5.1.1 mailbox does not exist",
    ],
    ["klacht@voorbeeld.test", "complaint", "sendgrid", "marked as spam by the recipient"],
    ["vertrokken@waterschap-voorbeeld.test", "hard_bounce", "brevo", null],
    ["nieuwsbrief-uit@provincie-voorbeeld.test", "unsubscribe_all", "brevo", null],
    ["info@oud-bureau.test", "unsubscribe_all", "brevo", null],
    ["geen-contact@leverancier.test", "admin", "staff", "asked by phone not to be written to"],
  ];
  let suppressed = 0;
  for (const [i, [email, reason, provider, diagnostic]] of suppressions.entries()) {
    const made = await db
      .insert(email_suppression)
      .values({
        emailHash: hash(email),
        reason,
        provider,
        diagnostic,
        createdAt: ago(40 - i * 5),
      })
      .onConflictDoNothing()
      .returning({ hash: email_suppression.emailHash });
    suppressed += made.length;
    await db
      .insert(email_consent_event)
      .values({
        id: uid(`suppression:${email}`),
        emailHash: hash(email),
        topic: "*",
        action:
          reason === "hard_bounce"
            ? "bounce"
            : reason === "complaint"
              ? "complaint"
              : reason === "admin"
                ? "admin_suppress"
                : "opt_out",
        legalBasis: reason === "unsubscribe_all" ? "explicit_consent" : "legal_obligation",
        source:
          provider === "brevo"
            ? "brevo_import"
            : provider === "staff"
              ? "staff"
              : "webhook_sendgrid",
        createdAt: ago(40 - i * 5),
      })
      .onConflictDoNothing();
  }
  log.push(`suppressions: ${suppressed} new of ${suppressions.length}`);

  // ── automated flows: enrolments and their send log ──────────────────────────
  const flows = new Map((await db.select().from(email_flow)).map((f) => [f.slug, f]));
  const active = [
    "org-onboarding-tips",
    "offer-signed-rollout",
    "data-room-follow-up",
    "training-session-reminders",
  ];
  for (const slug of active)
    await db
      .update(email_flow)
      .set({ active: true, activatedAt: ago(45), updatedAt: ago(45) })
      .where(sql`${email_flow.slug} = ${slug} and not ${email_flow.active}`);

  let enrolments = 0;
  let flowSends = 0;
  const enrol = async (
    slug: string,
    e: {
      readonly trigger: string;
      readonly person: {
        email: string;
        appUserId: string | null;
        orgId: string | null;
        locale: string;
      };
      readonly status: "active" | "completed" | "stopped";
      readonly step: number;
      readonly enrolledDaysAgo: number;
      readonly nextRunAt?: Date | null;
      readonly stoppedReason?: string;
      /** Steps already sent, each with who got it (an internal alert goes to the account owner). */
      readonly sent: readonly { step: number; daysAgo: number; to?: string }[];
    },
  ) => {
    const flow = flows.get(slug);
    if (!flow) return;
    const made = await db
      .insert(email_flow_enrollment)
      .values({
        id: uid(`enrolment:${slug}:${e.trigger}:${e.person.email}`),
        flowId: flow.id,
        triggerEntityId: e.trigger,
        recipientEmail: e.person.email,
        appUserId: e.person.appUserId,
        orgId: e.person.orgId,
        status: e.status,
        currentStepIndex: e.step,
        nextRunAt: e.nextRunAt ?? null,
        stoppedReason: e.stoppedReason ?? null,
        enrolledAt: ago(e.enrolledDaysAgo),
        updatedAt: ago(Math.min(e.enrolledDaysAgo, e.sent.at(-1)?.daysAgo ?? e.enrolledDaysAgo)),
      })
      .onConflictDoNothing()
      .returning({ id: email_flow_enrollment.id });
    enrolments += made.length;
    // The person may already be in this flow for this record (a real run got there first):
    // the send log then belongs to that enrolment.
    const [held] = await db
      .select({ id: email_flow_enrollment.id })
      .from(email_flow_enrollment)
      .where(
        sql`${email_flow_enrollment.flowId} = ${flow.id} and ${email_flow_enrollment.triggerEntityId} = ${e.trigger} and ${email_flow_enrollment.recipientEmail} = ${e.person.email}`,
      );
    if (!held) return;
    const id = held.id;
    const steps = flow.steps as store.EmailFlowStepSpec[];
    const rows = e.sent.map((s) => {
      const to = s.to ?? e.person.email;
      const internal = Boolean(s.to);
      const locale = !internal && e.person.locale === "nl-NL" ? "nl-NL" : "en-US";
      return {
        id: uid(`send:${slug}:${e.trigger}:${s.step}:${to}`),
        idempotencyKey: `flow:${slug}:${s.step}:${e.trigger}:${hash(to)}`,
        flowId: flow.id,
        flowEnrollmentId: id,
        stepIndex: s.step,
        recipientEmail: to,
        emailHash: hash(to),
        appUserId: internal ? null : e.person.appUserId,
        orgId: e.person.orgId,
        messageClass: internal ? "service" : flow.messageClass,
        topic: internal ? null : flow.topic,
        locale,
        subject: (steps[s.step]?.subjectByLocale[locale] ?? flow.name).replaceAll(
          "{{org_name}}",
          "your organisation",
        ),
        status: "sent",
        provider: "sendgrid",
        providerMessageId: `demo-${uid(`msg:${slug}:${e.trigger}:${s.step}:${to}`).slice(0, 13)}`,
        sentAt: ago(s.daysAgo),
        createdAt: ago(s.daysAgo),
      };
    });
    if (rows.length) flowSends += (await store.insertSends(db, rows)).length;
  };

  const owners = paying.filter((m) => m.orgId);
  const [o1, o2, o3] = owners;
  if (o1?.orgId)
    await enrol("org-onboarding-tips", {
      trigger: o1.orgId,
      person: o1,
      status: "completed",
      step: 3,
      enrolledDaysAgo: 30,
      sent: [
        { step: 0, daysAgo: 30 },
        { step: 1, daysAgo: 27 },
        { step: 2, daysAgo: 23 },
      ],
    });
  if (o2?.orgId)
    await enrol("org-onboarding-tips", {
      trigger: o2.orgId,
      person: o2,
      status: "active",
      step: 2,
      enrolledDaysAgo: 5,
      nextRunAt: new Date(now.getTime() + 2 * DAY),
      sent: [
        { step: 0, daysAgo: 5 },
        { step: 1, daysAgo: 2 },
      ],
    });

  const [deal] = await db.execute<{ id: string; org_id: string }>(
    sql`select id, org_id from account_deal where stage = 'won' order by updated_at desc limit 1`,
  );
  const dealOwner = deal ? (owners.find((m) => m.orgId === deal.org_id) ?? o1) : null;
  if (deal && dealOwner)
    await enrol("offer-signed-rollout", {
      trigger: deal.id,
      person: dealOwner,
      status: "active",
      step: 1,
      enrolledDaysAgo: 4,
      nextRunAt: new Date(now.getTime() + 3 * DAY),
      sent: [{ step: 0, daysAgo: 3 }],
    });

  const roomRows = [
    ...(await db.execute<{
      id: string;
      email: string;
      org_id: string;
      owner_email: string | null;
    }>(sql`
      select p.id, lower(p.email) as email, p.org_id,
        (select lower(btrim(u.email)) from billing_account b join app_user u on u.id = b.account_manager_id
          where b.org_id = p.org_id and b.deleted_at is null limit 1) as owner_email
      from account_room_person p
      where p.access_granted_at is not null order by p.created_at, p.id limit 3`)),
  ];
  for (const [i, r] of roomRows.entries())
    await enrol("data-room-follow-up", {
      trigger: r.id,
      person: { email: r.email, appUserId: null, orgId: r.org_id, locale: "en-US" },
      status: i === 1 ? "stopped" : "completed",
      step: i === 1 ? 0 : 1,
      enrolledDaysAgo: 12 - i * 3,
      ...(i === 1 && { stoppedReason: "room_access_granted" }),
      sent: i === 1 || !r.owner_email ? [] : [{ step: 0, daysAgo: 9 - i * 3, to: r.owner_email }],
    });

  const [attendance] = await db.execute<{
    id: string;
    email: string | null;
    app_user_id: string | null;
    org_id: string | null;
    starts_at: Date | string;
  }>(sql`
    select a.id, lower(coalesce(u.email, a.email)) as email, a.app_user_id,
      coalesce(a.org_id, s.org_id) as org_id, s.starts_at
    from training_attendance a
    join training_session s on s.id = a.session_id
    left join app_user u on u.id = a.app_user_id
    where a.status = 'registered' and s.status = 'scheduled'
    order by s.starts_at desc limit 1`);
  if (attendance?.email)
    await enrol("training-session-reminders", {
      trigger: attendance.id,
      person: {
        email: attendance.email,
        appUserId: attendance.app_user_id,
        orgId: attendance.org_id,
        locale: "nl-NL",
      },
      status: "active",
      step: 0,
      enrolledDaysAgo: 6,
      nextRunAt: new Date(new Date(attendance.starts_at).getTime() - 2 * DAY),
      sent: [],
    });

  if (o3?.orgId)
    await enrol("renewals-and-expiry", {
      trigger: `plan:${uid(`plan:${o3.orgId}`)}:${ago(10).toISOString().slice(0, 10)}`,
      person: o3,
      status: "completed",
      step: 1,
      enrolledDaysAgo: 40,
      sent: [{ step: 0, daysAgo: 40 }],
    });
  if (o1?.orgId && o1.accountOwnerEmail)
    await enrol("quiet-org-reengagement", {
      trigger: o1.orgId,
      person: o1,
      status: "stopped",
      step: 1,
      enrolledDaysAgo: 50,
      stoppedReason: "org_member_logged_in",
      sent: [{ step: 0, daysAgo: 50, to: o1.accountOwnerEmail }],
    });
  log.push(
    `flows: ${flows.size} (${active.length} switched on), enrolments: ${enrolments} new, flow sends: ${flowSends} new`,
  );
  // ── campaigns ───────────────────────────────────────────────────────────────
  const upsertCampaign = async (values: typeof email_campaign.$inferInsert) => {
    const { id: _id, createdAt: _created, ...rest } = values;
    await db
      .insert(email_campaign)
      .values(values)
      .onConflictDoUpdate({ target: email_campaign.id, set: rest });
    const row = await store.getCampaign(db, values.id);
    if (!row) throw new Error(`campaign ${values.id} was not written`);
    return row;
  };
  const product = (words: typeof QUARTERLY, key: string) => ({
    id: uid(`campaign:${key}`),
    title: words.title,
    subjectByLocale: words.subject,
    previewByLocale: words.preview,
    bodyMarkdownByLocale: words.body,
    messageClass: "product",
    topic: "product_updates",
    audienceFilter: PRODUCT_AUDIENCE,
    createdBy: author,
  });
  // Resolved after the flows' send log is in place, so the weekly cap reads the same on every run.
  const audience = await resolveAudience(ctx, db, {
    messageClass: "product",
    topic: "product_updates",
    audienceFilter: PRODUCT_AUDIENCE,
  });

  // 1. A draft legal update, linked to a published legal resource version.
  const [legal] = await db.execute<{ id: string }>(sql`
    select i.id from resource_item i
    join resource_active_pointer p on p.resource_id = i.id
    where i.resource_type = 'legal' and i.visibility = 'public' and not i.archived
    order by (i.slug = 'dpa') desc, i.slug limit 1`);
  const legalDraft = legal
    ? legalUpdateDraft(await store.resourceForDraft(db, legal.id, undefined))
    : null;
  if (legalDraft)
    await upsertCampaign({
      ...legalDraft,
      id: uid("campaign:legal"),
      createdBy: author,
      createdAt: ago(1),
      updatedAt: ago(1),
    });
  log.push(
    legalDraft
      ? `draft: ${legalDraft.title}`
      : "draft legal update: no public legal resource found, skipped",
  );

  // 2. A product announcement waiting for a second person.
  const pendingId = uid("campaign:templates");
  const proposalId = uid("proposal:templates");
  await db
    .insert(staff_proposal)
    .values({
      id: proposalId,
      source: "staff",
      kind: "email_campaign_send",
      title: `Send email campaign: ${TEMPLATES.title}`,
      summary: `product email to ${audience.eligible.length} people`,
      payload: {
        campaign_id: pendingId,
        recipient_count: audience.eligible.length,
        requested_by: author,
      },
      status: "pending",
      createdAt: ago(0.2),
    })
    .onConflictDoNothing();
  const pending = await upsertCampaign({
    ...product(TEMPLATES, "templates"),
    status: "pending_approval",
    proposalId,
    recipientCount: audience.eligible.length,
    createdAt: ago(2),
    updatedAt: ago(0.2),
  });
  await db
    .update(email_campaign)
    .set({ approvedContentHash: campaignContentHash(pending) })
    .where(eq(email_campaign.id, pending.id));
  log.push(`pending approval: ${pending.title} (${audience.eligible.length} recipients)`);

  // 3. A release update, approved and scheduled for the next working morning.
  const scheduled = await upsertCampaign({
    ...product(RELEASE, "release"),
    status: "scheduled",
    scheduledAt: nextSendingWindow(new Date(now.getTime() + 3 * DAY), {
      tz: "Europe/Amsterdam",
      startHour: 10,
      endHour: 11,
    }),
    approvedBy: approver,
    approvedAt: ago(0.5),
    recipientCount: audience.eligible.length,
    createdAt: ago(3),
    updatedAt: ago(0.5),
  });
  await db
    .update(email_campaign)
    .set({ approvedContentHash: campaignContentHash(scheduled) })
    .where(eq(email_campaign.id, scheduled.id));
  log.push(`scheduled: ${scheduled.title} for ${scheduled.scheduledAt?.toISOString()}`);

  // 4. A quarterly update that went out three weeks ago, with what came back.
  const sentAt = ago(21);
  const sent = await upsertCampaign({
    ...product(QUARTERLY, "quarterly"),
    status: "sent",
    approvedBy: approver,
    approvedAt: ago(22),
    startedAt: sentAt,
    audienceFrozenAt: sentAt,
    completedAt: new Date(sentAt.getTime() + 4 * 60_000),
    createdAt: ago(25),
    updatedAt: sentAt,
  });
  await db
    .update(email_campaign)
    .set({ approvedContentHash: campaignContentHash(sent) })
    .where(eq(email_campaign.id, sent.id));
  type Outcome = "sent" | "bounced" | "complained" | "suppressed";
  const outcomes: {
    email: string;
    appUserId: string | null;
    orgId: string | null;
    locale: string;
    status: Outcome;
    error?: string;
  }[] = [
    ...audience.eligible.map((r) => ({
      email: r.email,
      appUserId: r.appUserId,
      orgId: r.orgId,
      locale: r.locale,
      status: "sent" as const,
    })),
    {
      email: "oud-adres@gemeente-voorbeeld.test",
      appUserId: null,
      orgId: null,
      locale: "nl-NL",
      status: "bounced",
      error: "550 5.1.1 mailbox does not exist",
    },
    {
      email: "klacht@voorbeeld.test",
      appUserId: null,
      orgId: null,
      locale: "nl-NL",
      status: "complained",
      error: "marked as spam by the recipient",
    },
    ...(p3
      ? [
          {
            email: p3.email,
            appUserId: p3.appUserId,
            orgId: p3.orgId,
            locale: p3.locale,
            status: "suppressed" as const,
            error: "unsubscribedTopic",
          },
        ]
      : []),
  ];
  const quarterlySends = await store.insertSends(
    db,
    [...new Map(outcomes.map((o) => [o.email, o])).values()].map((o, i) => ({
      id: uid(`send:quarterly:${o.email}`),
      idempotencyKey: `campaign:${sent.id}:${hash(o.email)}`,
      campaignId: sent.id,
      recipientEmail: o.email,
      emailHash: hash(o.email),
      appUserId: o.appUserId,
      orgId: o.orgId,
      messageClass: "product",
      topic: "product_updates",
      locale: Object.hasOwn(QUARTERLY.subject, o.locale) ? o.locale : "en-US",
      subject: QUARTERLY.subject[o.locale === "nl-NL" ? "nl-NL" : "en-US"],
      status: o.status,
      provider: o.status === "suppressed" ? null : "sendgrid",
      providerMessageId:
        o.status === "suppressed" ? null : `demo-${uid(`msg:quarterly:${o.email}`).slice(0, 13)}`,
      errorMessage: o.error ?? null,
      sentAt: o.status === "suppressed" ? null : new Date(sentAt.getTime() + i * 12_000),
      createdAt: sentAt,
    })),
  );
  await store.refreshCampaign(db, sent.id, now);
  // Counted from the ledger, which is what the campaign's page lists.
  const summary = await store.sendsSummary(db, sent.id);
  const recipients = Object.values(summary).reduce((a, b) => a + b, 0);
  await db
    .update(email_campaign)
    .set({ recipientCount: recipients, updatedAt: sentAt })
    .where(eq(email_campaign.id, sent.id));
  log.push(
    `sent: ${sent.title} (${recipients} recipients, ${quarterlySends.length} new send rows)`,
  );

  return log;
}
