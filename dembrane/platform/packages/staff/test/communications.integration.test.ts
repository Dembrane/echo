import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import { connect, migrate, schema } from "@dembrane/db";
import { countingDb } from "@dembrane/db/testing";
import type { Env, Signed } from "@dembrane/http";
import {
  createUnsubscribeToken,
  hmacEmail,
  MemoryMailer,
  StreamRouterMailer,
  withRecipientAllowlist,
} from "@dembrane/mail";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { createStaffCommunicationsRoutes, privacyStorage } from "../src";
import * as engine from "../src/communications-engine";
import { handleDeliverEmailsJob, handleStartCampaignJob } from "../src/communications-jobs";
import { seedCommunicationsDemo } from "../src/communications-seed";
import * as store from "../src/communications-storage";

// ── no database needed ────────────────────────────────────────────────────────

describe("processor-data quarantine", () => {
  // Participant data belongs to the customer; dembrane only processes it. No audience,
  // flow, template or seed may read it, so the files may not even name those tables.
  const FORBIDDEN =
    /conversation|project_report_notification_participants|participant_email|project_chat|project_context|account_room_view_event/i;
  const dir = join(import.meta.dir, "..", "src");
  const files = readdirSync(dir)
    .filter((f) => /^communications-.+\.ts$/.test(f))
    .sort();

  test("covers every communications file", () => {
    expect(files).toEqual([
      "communications-engine.ts",
      "communications-jobs.ts",
      "communications-routes.ts",
      "communications-seed.ts",
      "communications-storage.ts",
    ]);
  });

  for (const file of files)
    test(`${file} names no processor table`, () => {
      const hits = readFileSync(join(dir, file), "utf8")
        .split("\n")
        .flatMap((line, i) => (FORBIDDEN.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : []));
      expect(hits).toEqual([]);
    });

  test("the check itself would catch a reference", () => {
    expect(FORBIDDEN.test("from conversation c join")).toBe(true);
    expect(FORBIDDEN.test("schema.project_report_notification_participants")).toBe(true);
    expect(FORBIDDEN.test("c.participant_email")).toBe(true);
    expect(FORBIDDEN.test("from org_membership m")).toBe(false);
  });
});

describe("who may be written to (Tw Art. 11.7)", () => {
  const member: engine.RecipientFacts = {
    messageClass: "product",
    topic: "product_updates",
    source: "org_membership",
    suppressionReason: null,
    subscription: null,
    orgTier: "changemaker",
    orgBillingStatus: "active",
    accountState: "active",
    isStaff: false,
    isDemoOrg: false,
    marketingSentLast7d: 0,
    maxMarketingPer7d: 2,
    ignoreFrequencyCap: false,
  };
  const verdict = (over: Partial<engine.RecipientFacts>) =>
    engine.evaluateRecipientEligibility({ ...member, ...over });
  const explicit = { status: "subscribed", legalBasis: "explicit_consent" } as const;

  test("product: a paying organisation's member has the soft opt-in, a free one does not", () => {
    expect(verdict({})).toEqual({ eligible: true, legalBasis: "soft_opt_in" });
    expect(verdict({ orgBillingStatus: "past_due" })).toEqual({
      eligible: true,
      legalBasis: "soft_opt_in",
    });
    for (const free of [
      { orgTier: "free", orgBillingStatus: "none" },
      { orgTier: "free", orgBillingStatus: "active" },
      { orgTier: "changemaker", orgBillingStatus: "trialing" },
      { orgTier: null, orgBillingStatus: null },
    ])
      expect(verdict(free)).toEqual({
        eligible: false,
        reason: "freeTierNotEligibleForSoftOptIn",
      });
    // A free member who asked for it gets it.
    expect(verdict({ orgTier: "free", orgBillingStatus: "none", subscription: explicit })).toEqual({
      eligible: true,
      legalBasis: "explicit_consent",
    });
  });

  test("product: the soft opt-in is for members only, and only until they say no", () => {
    for (const source of ["account_room_person", "training_attendance"] as const)
      expect(verdict({ source })).toEqual({ eligible: false, reason: "missingExplicitConsent" });
    expect(verdict({ source: "account_room_person", subscription: explicit })).toMatchObject({
      eligible: true,
    });
    expect(
      verdict({ subscription: { status: "unsubscribed", legalBasis: "explicit_consent" } }),
    ).toEqual({ eligible: false, reason: "unsubscribedTopic" });
    // The soft opt-in wording names three topics; events are not one of them.
    expect(verdict({ topic: "events_and_community" })).toEqual({
      eligible: false,
      reason: "missingExplicitConsent",
    });
  });

  test("marketing: explicit consent only, and at most two a week", () => {
    const marketing = { messageClass: "marketing", topic: "events_and_community" } as const;
    expect(verdict(marketing)).toEqual({ eligible: false, reason: "missingExplicitConsent" });
    expect(
      verdict({ ...marketing, subscription: { status: "subscribed", legalBasis: "soft_opt_in" } }),
    ).toEqual({ eligible: false, reason: "missingExplicitConsent" });
    expect(verdict({ ...marketing, subscription: explicit })).toEqual({
      eligible: true,
      legalBasis: "explicit_consent",
    });
    expect(verdict({ ...marketing, subscription: explicit, marketingSentLast7d: 1 })).toMatchObject(
      {
        eligible: true,
      },
    );
    expect(verdict({ ...marketing, subscription: explicit, marketingSentLast7d: 2 })).toEqual({
      eligible: false,
      reason: "frequencyCapped",
    });
    // The marketing cap is hard: the flag that lifts it for a product email does nothing here.
    expect(
      verdict({
        ...marketing,
        subscription: explicit,
        marketingSentLast7d: 2,
        ignoreFrequencyCap: true,
      }),
    ).toEqual({ eligible: false, reason: "frequencyCapped" });
    expect(verdict({ marketingSentLast7d: 2 })).toEqual({
      eligible: false,
      reason: "frequencyCapped",
    });
    expect(verdict({ marketingSentLast7d: 2, ignoreFrequencyCap: true })).toMatchObject({
      eligible: true,
    });
  });

  test("marketing: onboarding tips reach a paying member enrolled under the soft opt-in wording", () => {
    const tips = {
      messageClass: "marketing",
      topic: "onboarding_tips",
      subscription: { status: "subscribed", legalBasis: "soft_opt_in" },
    } as const;
    expect(verdict(tips)).toEqual({ eligible: true, legalBasis: "soft_opt_in" });
    expect(verdict({ ...tips, orgTier: "free", orgBillingStatus: "none" })).toEqual({
      eligible: false,
      reason: "missingExplicitConsent",
    });
    expect(verdict({ ...tips, subscription: null })).toEqual({
      eligible: false,
      reason: "missingExplicitConsent",
    });
  });

  test("service: no consent and no opt-out, but never to a dead, erased or blocked address", () => {
    const service = { messageClass: "service", topic: null } as const;
    expect(verdict({ ...service, orgTier: "free", orgBillingStatus: "none" })).toEqual({
      eligible: true,
      legalBasis: "contract",
    });
    for (const reason of ["unsubscribe_all", "complaint"] as const)
      expect(verdict({ ...service, suppressionReason: reason })).toMatchObject({ eligible: true });
    for (const reason of ["hard_bounce", "erasure", "admin"] as const)
      expect(verdict({ ...service, suppressionReason: reason })).toEqual({
        eligible: false,
        reason: "suppressed",
      });
  });

  test("any suppression stops a product or marketing email; staff, demos and unverified people get none", () => {
    for (const reason of [
      "unsubscribe_all",
      "hard_bounce",
      "complaint",
      "erasure",
      "admin",
    ] as const)
      expect(verdict({ suppressionReason: reason, subscription: explicit })).toEqual({
        eligible: false,
        reason: "suppressed",
      });
    expect(verdict({ isStaff: true })).toEqual({ eligible: false, reason: "staff" });
    expect(verdict({ isDemoOrg: true })).toEqual({ eligible: false, reason: "demoOrg" });
    expect(verdict({ accountState: "inactive" })).toEqual({
      eligible: false,
      reason: "unverifiedOrSuspended",
    });
  });
});

describe("sending window, rendering, imports and webhook signatures", () => {
  const amsterdam = engine.DEFAULT_WINDOW;

  test("product and marketing email leaves Monday to Friday, 08:00 to 18:00 in Amsterdam", () => {
    expect(engine.inSendingWindow(new Date("2026-12-08T10:00:00Z"), amsterdam)).toBe(true);
    expect(engine.inSendingWindow(new Date("2026-12-08T06:59:00Z"), amsterdam)).toBe(false);
    expect(engine.inSendingWindow(new Date("2026-12-08T07:00:00Z"), amsterdam)).toBe(true);
    expect(engine.inSendingWindow(new Date("2026-12-08T17:00:00Z"), amsterdam)).toBe(false);
    expect(engine.inSendingWindow(new Date("2026-12-12T10:00:00Z"), amsterdam)).toBe(false);
    // Summer time: 08:00 in Amsterdam is 06:00 UTC.
    expect(engine.inSendingWindow(new Date("2026-07-07T06:00:00Z"), amsterdam)).toBe(true);
    expect(engine.inSendingWindow(new Date("2026-07-07T05:59:00Z"), amsterdam)).toBe(false);
    // Friday evening waits for Monday morning.
    expect(
      engine.nextSendingWindow(new Date("2026-12-11T18:20:00Z"), amsterdam).toISOString(),
    ).toBe("2026-12-14T07:00:00.000Z");
    const inside = new Date("2026-12-08T10:07:00Z");
    expect(engine.nextSendingWindow(inside, amsterdam)).toEqual(inside);
    expect(engine.isTimeZone("Europe/Amsterdam")).toBe(true);
    expect(engine.isTimeZone("Mars/Olympus")).toBe(false);
  });

  const ctx = {
    secrets: {
      suppressionHmacKey: "h".repeat(32),
      unsubscribeSecret: "u".repeat(32),
      webhookSecret: null,
    },
    apiPublicUrl: "https://api.test",
    dashboardUrl: "https://dashboard.test",
    now: () => new Date("2026-12-08T10:00:00Z"),
  };
  const recipient = {
    email: "marloes@utrecht.test",
    name: "Marloes Vermeer",
    firstName: null,
    orgName: "Gemeente <Utrecht>",
    accountOwnerName: "Noor",
    locale: "nl-NL",
  };
  const content = {
    subjectByLocale: { "en-US": "News for {{org_name}}", "nl-NL": "Nieuws voor {{org_name}}" },
    bodyMarkdownByLocale: {
      "en-US": "Hi {{first_name}},\n\nEnglish.",
      "nl-NL":
        "Hoi {{first_name}},\n\n<script>alert(1)</script>Lees **meer** op [de site](https://dembrane.com/nieuws) of [hier](javascript:alert(1)).\n\n- een\n- twee\n\n{{mystery}}",
    },
  };

  test("inherited properties cannot supply a language or template value", () => {
    for (const locale of ["constructor", "toString", "__proto__"]) {
      const mail = engine.renderEmail(ctx, {
        content: {
          bodyMarkdownByLocale: { "en-US": "A message" },
          subjectByLocale: {
            "en-US": "Hello {{constructor}}{{toString}}{{__proto__}}{{first_name}}",
          },
        },
        recipient: { ...recipient, locale },
        messageClass: "product",
        topic: "product_updates",
        sendId: "send-1",
      });
      expect(mail.locale).toBe("en-US");
      expect(mail.subject).toBe("Hello Marloes");
      expect([...mail.unknownVariables].sort()).toEqual(["__proto__", "constructor", "toString"]);
    }
  });

  test("bounce diagnostics drop entire addresses before the size limit", () => {
    expect(store.withoutAddresses("550 <o'neil@example.org>,another@local: failed")).toBe(
      "550 <[address]>,[address]: failed",
    );
    const message = "x".repeat(489) + " failure ";
    expect(store.withoutAddresses(message + "private.user@site.example")).toBe(message + "[a");
    expect(store.withoutAddresses(null)).toBeNull();
  });

  test("address imports deduplicate valid names and reject empty domain labels", () => {
    const csv = "A@B.example\na@b.example\nbad@.b.example\nbad@b..example\nbad@b.example.";
    expect(engine.parseSuppressionCsv("plain_csv", csv, "unsubscribe_all")).toEqual({
      rows: [{ email: "a@b.example", reason: "unsubscribe_all" }],
      invalid: 3,
    });
  });

  test("an email is rendered from Markdown with nothing but its own words", () => {
    const mail = engine.renderEmail(ctx, {
      content,
      messageClass: "product",
      topic: "product_updates",
      recipient,
      sendId: "send-1",
    });
    expect(mail.locale).toBe("nl-NL");
    expect(mail.subject).toBe("Nieuws voor Gemeente Utrecht");
    expect(mail.html).toContain("Hoi Marloes,");
    expect(mail.html).not.toContain("<script");
    expect(mail.html).not.toContain("javascript:");
    expect(mail.html).toContain('<a href="https://dembrane.com/nieuws"');
    expect(mail.html).toContain('<strong style="font-weight:600;">meer</strong>');
    expect(mail.text).toContain("- een\n- twee");
    expect(mail.unknownVariables).toEqual(["mystery"]);
    // One-click unsubscribe for a mail client, the preferences page for a person.
    expect(mail.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(mail.headers["List-Unsubscribe"]).toStartWith(
      "<https://api.test/api/v2/public/email/unsubscribe/",
    );
    expect(mail.html).toContain("https://dashboard.test/unsubscribe/");
    // No tracking: the only image is the wordmark, and every link is the one staff typed.
    expect(mail.html.match(/<img /g)).toHaveLength(1);
  });

  test("mail keeps comparisons as text, strips raw tags and escapes markup in every block", () => {
    const mail = engine.markdownToEmail(
      "# Status <b>update</b>\r\n\r\n1 < 3 and 5 > 4 & <em>ready</em>\r\n\r\n- 1 < 2\r\n- <i>ready</i>",
    );
    expect(mail.html).toContain("1 &lt; 3 and 5 &gt; 4 &amp; ready");
    expect(mail.html).not.toContain("<em>");
    expect(mail.html).not.toContain("<i>");
    expect(mail.text).toBe("Status update\n\n1 < 3 and 5 > 4 & ready\n\n- 1 < 2\n- ready");
    // Literal angle brackets that are not complete tags must remain inert in HTML.
    const fragments = engine.markdownToEmail("# <draft\n\n**<draft**\n\n- <draft");
    expect(fragments.html).not.toContain("<draft");
    expect(fragments.html.match(/&lt;draft/g)).toHaveLength(3);
  });

  test("unsubscribe links preserve a configured path and remove only trailing slashes", () => {
    const mail = engine.renderEmail(
      {
        ...ctx,
        dashboardUrl: "https://dashboard.test/app///",
        apiPublicUrl: "https://api.test/base///",
      },
      { content, messageClass: "product", topic: "product_updates", recipient, inertLinks: true },
    );
    expect(mail.html).toContain("https://dashboard.test/app/unsubscribe/preview");
    expect(mail.headers["List-Unsubscribe"]).toBe(
      "<https://api.test/base/api/v2/public/email/unsubscribe/preview>",
    );
  });

  test("a service notice carries no unsubscribe header and falls back to English", () => {
    const mail = engine.renderEmail(ctx, {
      content,
      messageClass: "service",
      topic: null,
      recipient: { ...recipient, locale: "de-DE", name: null },
    });
    expect(mail.headers).toEqual({});
    expect(mail.locale).toBe("en-US");
    expect(mail.html).not.toContain("/unsubscribe/");
    // No name: the greeting keeps no stray comma.
    expect(mail.text).toContain("Hi,");
  });

  test("a Brevo export is read by its columns, a plain list line by line", () => {
    const brevo = [
      "EMAIL;BLACKLISTED;HARD_BOUNCE;MARKED_AS_SPAM;UNSUBSCRIBED",
      "Anna@Voorbeeld.nl;1;0;0;1",
      '"bounce@voorbeeld.nl";1;1;0;0',
      "spam@voorbeeld.nl;1;0;1;0",
      "not-an-address;1;0;0;0",
    ].join("\r\n");
    expect(engine.parseSuppressionCsv("brevo_csv", brevo, "unsubscribe_all")).toEqual({
      rows: [
        { email: "anna@voorbeeld.nl", reason: "unsubscribe_all" },
        { email: "bounce@voorbeeld.nl", reason: "hard_bounce" },
        { email: "spam@voorbeeld.nl", reason: "complaint" },
      ],
      invalid: 1,
    });
    expect(
      engine.parseSuppressionCsv("plain_csv", "a@x.nl\n\nb@x.nl\na@x.nl\n", "hard_bounce"),
    ).toEqual({
      rows: [
        { email: "a@x.nl", reason: "hard_bounce" },
        { email: "b@x.nl", reason: "hard_bounce" },
      ],
      invalid: 0,
    });
  });

  test("a webhook signature is the HMAC of the body, and events come out in one shape", () => {
    const body = JSON.stringify([{ type: "hard_bounce", send_id: "s1" }]);
    const good = createHmac("sha256", "w".repeat(32)).update(body).digest("hex");
    expect(engine.verifyWebhookSignature("w".repeat(32), body, good)).toBe(true);
    expect(engine.verifyWebhookSignature("w".repeat(32), body, `sha256=${good}`)).toBe(true);
    expect(engine.verifyWebhookSignature("w".repeat(32), `${body} `, good)).toBe(false);
    expect(engine.verifyWebhookSignature("x".repeat(32), body, good)).toBe(false);
    expect(engine.verifyWebhookSignature("w".repeat(32), body, "nonsense")).toBe(false);

    expect(
      engine
        .normalizeDeliveryEvents([
          { event: "bounce", type: "bounce", sg_message_id: "m1.filter", send_id: "s1" },
          { event: "bounce", type: "blocked", sg_message_id: "m2.filter" },
          { event: "spamreport", sg_message_id: "m3.filter" },
          { event: "open", sg_message_id: "m4.filter" },
          { event: "click", sg_message_id: "m5.filter" },
          { type: "complaint", message_id: "m6", metadata: { send_id: "s6" } },
        ])
        .map((e) => [e.kind, e.sendId, e.providerMessageId]),
    ).toEqual([
      ["hard_bounce", "s1", "m1.filter"],
      ["soft_bounce", null, "m2.filter"],
      ["complaint", null, "m3.filter"],
      ["complaint", "s6", "m6"],
    ]);
  });
});

describe("a saved view as an audience", () => {
  test("its search and its stage, tier, language and role rules become the audience filter", () => {
    expect(
      store.audienceOfViewState({
        q: "  gemeente ",
        filters: [
          { field: "stage", operator: "in", value: ["customer", "prospect"] },
          { field: "tier", operator: "eq", value: "changemaker" },
          { field: "language", operator: "in", value: ["nl", "en-US"] },
          { field: "role", operator: "in", value: ["owner", "admin"] },
        ],
        // What a view also keeps (columns, sorting) chooses nobody.
        sorts: [{ field: "name", direction: "asc" }],
        hiddenColumns: ["created_at"],
      }),
    ).toEqual({
      filter: {
        search: "gemeente",
        orgStages: ["customer", "prospect"],
        tiers: ["changemaker"],
        locales: ["nl-NL", "en-US"],
        orgRoles: ["owner", "admin"],
      },
      unsupported: [],
    });
    // The seeded views write `search` and `op`; two rules on one field keep what they share.
    expect(
      store.audienceOfViewState({
        search: "utrecht",
        filters: [
          { field: "account_stage", op: "in", value: ["customer", "churned"] },
          { field: "account_stage", op: "eq", value: "customer" },
        ],
      }),
    ).toEqual({ filter: { search: "utrecht", orgStages: ["customer"] }, unsupported: [] });
    expect(store.audienceOfViewState({})).toEqual({ filter: {}, unsupported: [] });
    for (const state of [null, [], "corrupt", 1])
      expect(store.audienceOfViewState(state).unsupported).toEqual(["state"]);
  });

  test("only directory segments that map exactly to an account stage can define an audience", () => {
    const directory = (value: string[]) =>
      store.audienceOfViewState({ filters: [{ field: "segment", operator: "in", value }] });
    expect(directory(["customer", "churned"])).toEqual({
      filter: { orgStages: ["customer", "churned"] },
      unsupported: [],
    });
    for (const other of ["pipeline", "partner", "signup", "prospect"])
      expect(directory(["customer", other]).unsupported).toEqual(["segment in"]);
    expect(store.audienceOfViewState({ filters: "bad" }).unsupported).toEqual(["filters"]);
    for (const state of [
      { q: "a".repeat(201) },
      { q: 42 },
      { search: null },
      { q: "one", search: "two" },
    ])
      expect(store.audienceOfViewState(state).unsupported).toEqual(["search"]);
    for (const value of ["england", "en-invalid", "nl-BE"])
      expect(
        store.audienceOfViewState({ filters: [{ field: "language", operator: "eq", value }] })
          .unsupported,
      ).toEqual(["language eq"]);
  });

  test("a rule the audience cannot follow is named, never dropped", () => {
    const unsupported = (filters: unknown[]) => store.audienceOfViewState({ filters }).unsupported;
    // Another field, another operator, a value the filter does not know.
    expect(unsupported([{ field: "is_customer", op: "eq", value: true }])).toEqual([
      "is_customer eq",
    ]);
    expect(unsupported([{ field: "stage", operator: "neq", value: "churned" }])).toEqual([
      "stage neq",
    ]);
    expect(unsupported([{ field: "tier", operator: "eq", value: "pilot" }])).toEqual(["tier eq"]);
    expect(unsupported([{ field: "tier", operator: "in", value: ["guardian", "pilot"] }])).toEqual([
      "tier in",
    ]);
    expect(unsupported([{ field: "language", operator: "eq", value: "xx" }])).toEqual([
      "language eq",
    ]);
    expect(unsupported([{ field: "role", operator: "in", value: [] }])).toEqual(["role in"]);
    expect(unsupported([{ field: "members_count", operator: "gt", value: 5 }, "junk"])).toEqual([
      "members_count gt",
      "? ?",
    ]);
    // Two rules that leave nobody are not read as "no rule".
    expect(
      unsupported([
        { field: "stage", operator: "eq", value: "customer" },
        { field: "stage", operator: "eq", value: "prospect" },
      ]),
    ).toEqual(["stage eq (no value left)"]);
    // The rules that can be followed are still read, so the message can name only the rest.
    expect(
      store.audienceOfViewState({
        filters: [
          { field: "tier", operator: "eq", value: "guardian" },
          { field: "dpa_signed", operator: "eq", value: true },
        ],
      }),
    ).toEqual({ filter: { tiers: ["guardian"] }, unsupported: ["dpa_signed eq"] });
  });
});

describe("what is refused before it does harm (no database)", () => {
  test("a button and a link in the text lead to https, never plain http", () => {
    expect(engine.usableCta({ label: "Open", url: "https://dembrane.com/x" })).toBe(true);
    for (const url of [
      "http://dembrane.com/x",
      "HTTP://dembrane.com",
      "ftp://x.test",
      "javascript:alert(1)",
      "//dembrane.com",
      "",
    ])
      expect([url, engine.usableCta({ label: "Open", url })]).toEqual([url, false]);
    expect(engine.usableCta({ label: " ", url: "https://dembrane.com" })).toBe(false);
    expect(engine.hasPlainHttpLink(["See [the notes](http://dembrane.com/notes)."])).toBe(true);
    expect(
      engine.hasPlainHttpLink(["See [the notes](https://dembrane.com/notes).", undefined]),
    ).toBe(false);
    const mail = engine.markdownToEmail(
      "[safe](https://dembrane.com) [plain](http://dembrane.com/x) [mail](mailto:hello@dembrane.com)",
    );
    expect(mail.html).toContain('href="https://dembrane.com"');
    expect(mail.html).toContain('href="mailto:hello@dembrane.com"');
    // A plain http address is no link: its words stay, the address is not made clickable.
    expect(mail.html).not.toContain('href="http://');
    expect(mail.html).toContain("plain");
  });

  test("a flow's audit record says what its steps send and where they lead", () => {
    const steps = [
      {
        delayHours: 0,
        subjectByLocale: { "en-US": "Welcome" },
        bodyMarkdownByLocale: { "en-US": "Read [the guide](https://dembrane.com/guide)." },
        ctaByLocale: { "en-US": { label: "Open", url: "https://dembrane.com/start" } },
      },
    ];
    const record = engine.flowStepsRecord(steps);
    expect(record).toMatchObject({
      count: 1,
      subjects: ["Welcome"],
      links: ["https://dembrane.com/guide", "https://dembrane.com/start"],
    });
    expect(record.sha256).toMatch(/^[0-9a-f]{64}$/);
    // One changed word is another fingerprint; the same words in another key order are not.
    const reworded = [{ ...steps[0], subjectByLocale: { "en-US": "Welcome!" } }];
    expect(engine.flowStepsRecord(reworded as typeof steps).sha256).not.toBe(record.sha256);
  });

  test("a Brevo export is read as records, and an address keeps its strongest reason", () => {
    // A quoted cell holds a line break and a delimiter: one record, not three lines.
    const quoted = [
      "EMAIL;NAME;HARD_BOUNCE;MARKED_AS_SPAM",
      '"a@voorbeeld.nl";"Afdeling Inkoop\nPostbus 1; Utrecht";1;0',
      'b@voorbeeld.nl;"Zei ""nee"" tegen alles";0;0',
      "",
      "  ",
      ";;;",
    ].join("\r\n");
    expect(engine.parseSuppressionCsv("brevo_csv", quoted, "unsubscribe_all")).toEqual({
      rows: [
        { email: "a@voorbeeld.nl", reason: "hard_bounce" },
        { email: "b@voorbeeld.nl", reason: "unsubscribe_all" },
      ],
      invalid: 1,
    });
    // The same address further down with a weaker reason does not undo the stronger one,
    // whichever comes first.
    const twice = (first: string, second: string) =>
      engine.parseSuppressionCsv(
        "brevo_csv",
        ["EMAIL,HARD_BOUNCE,MARKED_AS_SPAM,UNSUBSCRIBED", first, second].join("\n"),
        "unsubscribe_all",
      ).rows;
    const spam = "spam@voorbeeld.nl,0,1,0";
    const bounce = "Spam@Voorbeeld.nl,1,0,0";
    const unsubscribed = "spam@voorbeeld.nl,0,0,1";
    expect(twice(spam, unsubscribed)).toEqual([
      { email: "spam@voorbeeld.nl", reason: "complaint" },
    ]);
    expect(twice(unsubscribed, spam)).toEqual([
      { email: "spam@voorbeeld.nl", reason: "complaint" },
    ]);
    expect(twice(bounce, unsubscribed)).toEqual([
      { email: "spam@voorbeeld.nl", reason: "hard_bounce" },
    ]);
    expect(twice(bounce, spam)).toEqual([{ email: "spam@voorbeeld.nl", reason: "complaint" }]);
  });

  test("a quote that is not closed never takes the rows after it off the list", () => {
    const read = (csv: string) => engine.parseSuppressionCsv("plain_csv", csv, "unsubscribe_all");
    const refused = (csv: string) => {
      try {
        read(csv);
      } catch (err) {
        return err as PlatformError;
      }
      return null;
    };
    // A quote in the middle of a cell is a character: the next row is still a row.
    expect(read('a@voorbeeld.nl;O"Neil;1\nb@voorbeeld.nl;Jan;0').rows.map((r) => r.email)).toEqual([
      "a@voorbeeld.nl",
      "b@voorbeeld.nl",
    ]);
    expect(read('a@voorbeeld.nl,5" scherm\nb@voorbeeld.nl').rows).toHaveLength(2);
    // A quote that opens a cell and is never closed would hold every row after it: refused,
    // and it says where.
    const open = refused('a@voorbeeld.nl\n"b@voorbeeld.nl\nc@voorbeeld.nl\nd@voorbeeld.nl');
    expect(open?.status).toBe(422);
    expect(open?.message).toContain("opens on line 2");
    expect(open?.message).toContain("nothing was imported");
    // Closed further down, by a quote that belongs to another row: the rows in between
    // would be one cell. Refused as well.
    const late = refused(
      ["EMAIL;NAME", 'a@voorbeeld.nl;"Jan', "b@voorbeeld.nl;Piet", 'c@voorbeeld.nl;"Kees"'].join(
        "\n",
      ),
    );
    expect(late?.status).toBe(422);
    expect(late?.message).toContain("opens on line 2");
    // A quoted cell that runs over lines and holds no row of its own is read as one cell.
    expect(read('a@voorbeeld.nl;"Postbus 1\n3500 AA Utrecht"\nb@voorbeeld.nl;x').rows).toHaveLength(
      2,
    );
  });

  test("a file of more than 50,000 rows is refused whole, never cut short", () => {
    const list = (n: number) =>
      Array.from({ length: n }, (_, k) => `adres${k}@voorbeeld.nl`).join("\n");
    expect(engine.IMPORT_MAX_ROWS).toBe(50_000);
    expect(
      engine.parseSuppressionCsv("plain_csv", list(50_000), "unsubscribe_all").rows,
    ).toHaveLength(50_000);
    let refused: unknown;
    try {
      engine.parseSuppressionCsv("plain_csv", list(50_001), "unsubscribe_all");
    } catch (err) {
      refused = err;
    }
    expect(refused).toBeInstanceOf(PlatformError);
    expect((refused as PlatformError).status).toBe(422);
    expect((refused as PlatformError).message).toContain("nothing was imported");
  });

  test("a webhook's timestamp is signed with its body and is good for five minutes", () => {
    const secret = "w".repeat(32);
    const body = JSON.stringify([{ type: "unsubscribe", send_id: "s1" }]);
    const sign = (text: string) => createHmac("sha256", secret).update(text).digest("hex");
    const at = "1796724000";
    expect(engine.verifyWebhookSignature(secret, body, sign(`${at}.${body}`), at)).toBe(true);
    // A timestamp that was not signed, or was changed on the way, fails the signature.
    expect(engine.verifyWebhookSignature(secret, body, sign(body), at)).toBe(false);
    expect(engine.verifyWebhookSignature(secret, body, sign(`${at}.${body}`), "1796724999")).toBe(
      false,
    );
    expect(engine.verifyWebhookSignature(secret, body, sign(`${at}.${body}`))).toBe(false);

    const now = new Date(1_796_724_000_000);
    expect(engine.freshWebhookTimestamp("1796724000", now)).toBe(true);
    expect(engine.freshWebhookTimestamp("1796724000000", now)).toBe(true);
    expect(engine.freshWebhookTimestamp(String(1_796_724_000 - 299), now)).toBe(true);
    expect(engine.freshWebhookTimestamp(String(1_796_724_000 - 301), now)).toBe(false);
    expect(engine.freshWebhookTimestamp(String(1_796_724_000 + 301), now)).toBe(false);
    for (const junk of ["", "yesterday", "-1796724000", "1796724000.5", "17967240000000000"])
      expect([junk, engine.freshWebhookTimestamp(junk, now)]).toEqual([junk, false]);

    expect(engine.WEBHOOK_MAX_EVENTS).toBe(200);
    expect(engine.deliveryEventCount([1, 2, 3])).toBe(3);
    expect(engine.deliveryEventCount({ events: [1, 2] })).toBe(2);
    expect(engine.deliveryEventCount({ type: "delivered" })).toBe(1);
  });

  test("the key addresses are hashed with stands on its own", () => {
    const key = "k".repeat(32);
    // Only the hash key is configured: the campaign routes stay closed (no link secret),
    // and the key an erasure needs is there all the same.
    expect(engine.communicationsSecrets("production", { suppressionHmacKey: key })).toBeNull();
    expect(engine.suppressionHmacKey("production", key)).toBe(key);
    expect(engine.suppressionHmacKey("production", undefined)).toBeNull();
    // Local and test fall back to the value the campaign routes hash with.
    expect(engine.suppressionHmacKey("test", undefined)).toBe(
      engine.communicationsSecrets("test", {})?.suppressionHmacKey as string,
    );
  });
});

// ── against Postgres ──────────────────────────────────────────────────────────

// A scratch database per run: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_communications_${process.pid}`;

const n = (prefix: string, i: number) =>
  `${prefix}000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const ROLE_ADMIN = n("e0", 1);
const person = (i: number, email: string, name: string) => ({
  id: n("d0", i),
  app: n("a0", i),
  email,
  name,
});
const STAFF_A = person(1, "noor@dembrane.test", "Noor van Dijk");
const STAFF_B = person(2, "jorim@dembrane.test", "Jorim Staff");
const PAID = person(3, "marloes@utrecht.test", "Marloes Vermeer");
const PAID2 = person(4, "lars@utrecht.test", "Lars de Vries");
const FREE = person(5, "anna@prospect.test", "Anna Prospect");
const ORG_PAID = n("b0", 1);
const ORG_FREE = n("b0", 2);
const ROOM_OLD = n("c0", 1);
const RESOURCE = n("f0", 1);
const RESOURCE_VERSION = n("f1", 1);

const HMAC_KEY = "test-suppression-hmac-key-0123456789";
const UNSUBSCRIBE_SECRET = "test-unsubscribe-secret-0123456789ab";
const WEBHOOK_SECRET = "test-webhook-secret-0123456789abcdef";
const hash = (email: string) => hmacEmail(HMAC_KEY, email);

// Tuesday, 11:00 in Amsterdam: inside the sending window.
const TUESDAY = new Date("2026-12-08T10:00:00.000Z");
const SATURDAY = new Date("2026-12-12T10:00:00.000Z");
const MONDAY = new Date("2026-12-14T09:00:00.000Z");

run("email communications against Postgres", () => {
  setDefaultTimeout(120_000);
  let database: ReturnType<typeof countingDb>;
  let app: Hono<Env>;
  let unconfigured: Hono<Env>;
  let now = TUESDAY;
  let as: Signed | null = null;
  const memory = new MemoryMailer();
  const audit = new MemoryStaffAudit();
  const db = () => database.db;
  const staffA: Signed = {
    appUserId: STAFF_A.app,
    directusUserId: STAFF_A.id,
    isStaff: true,
    staffConfirmed: true,
    staffPolicies: STAFF_POLICIES,
  };
  const staffB: Signed = {
    appUserId: STAFF_B.app,
    directusUserId: STAFF_B.id,
    isStaff: true,
    staffConfirmed: true,
    staffPolicies: STAFF_POLICIES,
  };
  const ctx = (): engine.CommunicationsContext => ({
    db: db(),
    mailer: new StreamRouterMailer({ transactional: memory, allowDevFallback: true }),
    secrets: {
      suppressionHmacKey: HMAC_KEY,
      unsubscribeSecret: UNSUBSCRIBE_SECRET,
      webhookSecret: WEBHOOK_SECRET,
    },
    apiPublicUrl: "https://api.test",
    dashboardUrl: "https://dashboard.test",
    now: () => now,
    sendingEnabled: true,
  });

  async function call(
    method: string,
    path: string,
    body?: unknown,
    init: { headers?: Record<string, string>; raw?: string; on?: Hono<Env> } = {},
  ) {
    const res = await (init.on ?? app).request(path, {
      method,
      ...(init.raw !== undefined
        ? { body: init.raw, headers: init.headers ?? {} }
        : body !== undefined
          ? {
              body: JSON.stringify(body),
              headers: { "content-type": "application/json", ...init.headers },
            }
          : { headers: init.headers ?? {} }),
    });
    const text = await res.text();
    if (res.status === 500) throw new Error(`${method} ${path} answered 500: ${text}`);
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }
  const A = "/api/v2/admin/communications";
  const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [
    ...(await db().execute<T>(query)),
  ];
  const count = async (table: string) =>
    Number(
      (await rows<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(table)}`))[0]
        ?.n,
    );

  const productCampaign = (title: string, extra: Record<string, unknown> = {}) => ({
    title,
    messageClass: "product",
    topic: "product_updates",
    subjectByLocale: { "en-US": `${title} for {{org_name}}` },
    bodyMarkdownByLocale: { "en-US": "Hi {{first_name}},\n\nSomething changed." },
    audienceFilter: { base: "org_members" },
    ...extra,
  });

  /** Drafts a campaign as A, has B approve it, and returns its id. */
  async function approved(title: string, extra: Record<string, unknown> = {}) {
    as = staffA;
    const created = await call("POST", `${A}/campaigns`, productCampaign(title, extra));
    expect(created.status).toBe(201);
    const id = created.json.campaign.id as string;
    expect((await call("POST", `${A}/campaigns/${id}/request-approval`, {})).status).toBe(200);
    as = staffB;
    expect(
      (await call("POST", `${A}/campaigns/${id}/approve`, { decision: "approve" })).status,
    ).toBe(200);
    return id;
  }

  async function addMember(p: ReturnType<typeof person>, org: string, role = "member") {
    const s = schema;
    await db()
      .insert(s.directus_users)
      .values({ id: p.id, email: p.email, first_name: p.name.split(" ")[0] });
    await db()
      .insert(s.auth_user)
      .values({ id: p.id, name: p.name, email: p.email, emailVerified: true });
    await db()
      .insert(s.app_user)
      .values({ id: p.app, directus_user_id: p.id, email: p.email, display_name: p.name });
    await db()
      .insert(s.org_membership)
      .values({ id: p.app.replace("a0", "b1"), org_id: org, user_id: p.app, role });
  }

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = countingDb(url, 4);
    const s = schema;
    await db().insert(s.directus_roles).values({ id: ROLE_ADMIN, name: "Administrator" });
    await db()
      .insert(s.org)
      .values([
        { id: ORG_PAID, name: "Gemeente Utrecht", account_stage: "customer" },
        { id: ORG_FREE, name: "Prospect BV", account_stage: "prospect" },
      ]);
    await addMember(STAFF_A, ORG_PAID, "admin");
    await addMember(STAFF_B, ORG_PAID, "admin");
    await db()
      .update(s.directus_users)
      .set({ role: ROLE_ADMIN })
      .where(sql`${s.directus_users.id} in (${STAFF_A.id}, ${STAFF_B.id})`);
    await addMember(PAID, ORG_PAID, "owner");
    await addMember(PAID2, ORG_PAID, "member");
    await addMember(FREE, ORG_FREE, "owner");
    await db()
      .insert(s.billing_account)
      .values([
        {
          id: n("ba", 1),
          org_id: ORG_PAID,
          tier: "changemaker",
          status: "active",
          account_manager_id: STAFF_A.app,
          billing_email: "finance@utrecht.test",
        },
        { id: n("ba", 2), org_id: ORG_FREE, tier: "free", status: "none" },
      ]);
    // Invited to the data room before any flow was switched on: given access then.
    await db()
      .insert(s.account_room_person)
      .values({
        id: ROOM_OLD,
        orgId: ORG_PAID,
        email: "inkoop@utrecht.test",
        name: "Inkoop Utrecht",
        labels: ["contract_purchasing"],
        accessGrantedAt: new Date("2026-11-01T09:00:00Z"),
        createdAt: new Date("2026-11-01T09:00:00Z"),
      });
    await db().insert(s.resource_item).values({
      id: RESOURCE,
      slug: "dpa",
      resourceType: "legal",
      visibility: "public",
      ownerEmail: "legal@dembrane.test",
    });
    await db()
      .insert(s.resource_version)
      .values({
        id: RESOURCE_VERSION,
        resourceId: RESOURCE,
        locale: "en",
        version: "3.1",
        title: "Data Processing Agreement",
        summary: "We added one sub-processor for email delivery.",
        bodyMarkdown: "# DPA",
        renderedHtml: "<h1>DPA</h1>",
        sha256: "0".repeat(64),
        effectiveDate: "2027-01-15",
        releaseNotes: "Annex 2 lists the new sub-processor.",
        publishedAt: new Date("2026-11-01T09:00:00Z"),
      });
    await db()
      .insert(s.resource_active_pointer)
      .values({ resourceId: RESOURCE, locale: "en", currentVersionId: RESOURCE_VERSION });

    const build = (secrets: engine.CommunicationsSecrets | null) => {
      const h = new Hono<Env>();
      h.use(async (c, next) => {
        c.set("principal", as);
        c.set("requestId", "req-communications");
        await next();
      });
      h.onError((err, c) =>
        err instanceof PlatformError
          ? c.json({ code: err.code, detail: err.message }, err.status as 400)
          : c.json({ detail: String(err) }, 500),
      );
      h.route(
        "/",
        createStaffCommunicationsRoutes({
          db: db(),
          staffAudit: audit,
          limiter: new RateLimiter(new MemoryRateCounter(), () => now),
          mailer: new StreamRouterMailer({ transactional: memory, allowDevFallback: true }),
          secrets,
          apiPublicUrl: "https://api.test",
          dashboardUrl: "https://dashboard.test",
          broadcastAvailable: true,
          now: () => now,
        }),
      );
      return h;
    };
    app = build(ctx().secrets);
    unconfigured = build(null);
  });

  afterAll(async () => {
    await database?.close?.();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("migration 0070: the tables, the seven flows (all off) and the consent wordings are there", async () => {
    const flows = await rows<{ slug: string; active: boolean }>(
      sql`select slug, active from email_flow order by id`,
    );
    expect(flows.map((f) => f.slug)).toEqual([
      "org-onboarding-tips",
      "offer-signed-rollout",
      "data-room-follow-up",
      "training-session-reminders",
      "renewals-and-expiry",
      "quiet-org-reengagement",
      "legal-resource-published",
    ]);
    expect(flows.every((f) => !f.active)).toBe(true);
    // One for the soft opt-in, and one for each of the four topics a person can agree to.
    expect(await count("email_consent_wording")).toBe(5);
    expect(
      (
        await rows<{ topic: string }>(
          sql`select topic from email_consent_wording where legal_basis = 'explicit_consent' order by topic`,
        )
      ).map((w) => w.topic),
    ).toEqual(["events_and_community", "onboarding_tips", "product_updates", "usage_reviews"]);
  });

  test("without its secrets every route answers 503, and nobody gets in without the permission", async () => {
    as = staffA;
    expect((await call("GET", `${A}/campaigns`, undefined, { on: unconfigured })).status).toBe(503);
    expect(
      (await call("GET", "/api/v2/public/email/unsubscribe/x.y", undefined, { on: unconfigured }))
        .status,
    ).toBe(503);
    // Refused before anything is looked up: a stranger cannot tell a real campaign from none.
    const unknown = `${A}/campaigns/${n("99", 9)}`;
    as = null;
    expect((await call("GET", `${A}/campaigns`)).status).toBe(401);
    expect((await call("POST", `${unknown}/send`, {})).status).toBe(401);
    expect((await call("PATCH", unknown, { nonsense: true })).status).toBe(401);
    as = { appUserId: PAID.app, directusUserId: PAID.id, isStaff: false };
    expect((await call("GET", `${A}/campaigns`)).status).toBe(403);
    expect((await call("POST", `${unknown}/send`, {})).status).toBe(403);
    expect((await call("DELETE", unknown)).status).toBe(403);
    as = staffA;
    expect((await call("POST", `${unknown}/send`, {})).status).toBe(404);
    // A key that may draft may not send, approve, switch a flow on or touch suppressions.
    as = { ...staffB, staffPolicies: ["staff:announcements"] };
    expect((await call("GET", `${A}/flows`)).status).toBe(200);
    const flowId = (await call("GET", `${A}/flows`)).json.flows[0].id;
    expect((await call("PATCH", `${A}/flows/${flowId}`, { active: true })).status).toBe(403);
    expect(
      (await call("POST", `${A}/suppressions`, { email: "x@y.nl", reason: "admin" })).status,
    ).toBe(403);
    expect(
      (await call("POST", `${A}/suppressions/import`, { format: "plain_csv", csvText: "x@y.nl" }))
        .status,
    ).toBe(403);
    expect(await count("email_suppression")).toBe(0);
  });

  test("Tw Art. 11.7: the audience keeps to the soft opt-in, explicit consent and the weekly cap", async () => {
    as = staffA;
    const preview = (b: Record<string, unknown>) => call("POST", `${A}/audience/preview`, b);
    const product = await preview({
      messageClass: "product",
      topic: "product_updates",
      audienceFilter: { base: "org_members" },
    });
    expect(product.status).toBe(200);
    // The paying organisation's two members: not the free one, not the two staff members.
    expect(product.json.eligibleCount).toBe(2);
    expect(product.json.sampleRecipients.map((r: { email: string }) => r.email).sort()).toEqual([
      PAID2.email,
      PAID.email,
    ]);
    expect(product.json.sampleRecipients[0].legalBasis).toBe("soft_opt_in");
    expect(product.json.excludedCounts).toMatchObject({
      freeTierNotEligibleForSoftOptIn: 1,
      staff: 2,
      missingExplicitConsent: 0,
    });

    // A data room contact is no customer in the sense of the soft opt-in.
    const room = await preview({
      messageClass: "product",
      topic: "product_updates",
      audienceFilter: { base: "room_people" },
    });
    expect(room.json.eligibleCount).toBe(0);
    expect(room.json.excludedCounts.missingExplicitConsent).toBe(1);

    const marketing = {
      messageClass: "marketing",
      topic: "events_and_community",
      audienceFilter: { base: "org_members" },
    };
    const before = await preview(marketing);
    expect(before.json.eligibleCount).toBe(0);
    expect(before.json.excludedCounts.missingExplicitConsent).toBe(3);

    // The free member asks for the events emails in their own settings.
    as = { appUserId: FREE.app, directusUserId: FREE.id, isStaff: false };
    const mine = await call("GET", "/api/v2/me/email-preferences");
    expect(mine.status).toBe(200);
    expect(mine.json).toMatchObject({ email: FREE.email, isPaidOrgMember: false });
    expect(mine.json.topics.every((t: { subscribed: boolean }) => !t.subscribed)).toBe(true);
    expect(mine.json.mandatoryNotices).toHaveLength(4);
    const patched = await call("PATCH", "/api/v2/me/email-preferences", {
      topics: { events_and_community: true },
    });
    expect(patched.status).toBe(200);
    expect(
      patched.json.topics.find((t: { topic: string }) => t.topic === "events_and_community"),
    ).toMatchObject({
      subscribed: true,
      legalBasis: "explicit_consent",
      wordingVersion: "explicit_opt_in_events_v1",
    });
    const [event] = await rows<Record<string, unknown>>(
      sql`select action, legal_basis, source, wording_version, email, email_hash from email_consent_event where email = ${FREE.email}`,
    );
    expect(event).toMatchObject({
      action: "opt_in",
      legal_basis: "explicit_consent",
      source: "account_settings",
      wording_version: "explicit_opt_in_events_v1",
      email_hash: hash(FREE.email),
    });

    as = staffA;
    const after = await preview(marketing);
    expect(after.json.eligibleCount).toBe(1);
    expect(after.json.sampleRecipients[0]).toMatchObject({
      email: FREE.email,
      legalBasis: "explicit_consent",
      source: "org_membership",
    });

    // Two marketing emails in the last seven days: the third waits.
    for (const i of [1, 2])
      await db()
        .insert(schema.email_send)
        .values({
          id: n("5e", i),
          idempotencyKey: `test:cap:${i}`,
          recipientEmail: FREE.email,
          emailHash: hash(FREE.email),
          messageClass: "marketing",
          topic: "events_and_community",
          locale: "en-US",
          subject: "Earlier newsletter",
          status: "sent",
          sentAt: new Date(now.getTime() - i * 86_400_000),
        });
    const capped = await preview({ ...marketing, ignoreFrequencyCap: true });
    expect(capped.json.eligibleCount).toBe(0);
    expect(capped.json.excludedCounts.frequencyCapped).toBe(1);
    // Eight days on, both have left the window.
    now = new Date(TUESDAY.getTime() + 8 * 86_400_000);
    expect((await preview(marketing)).json.eligibleCount).toBe(1);
    now = TUESDAY;

    // A saved view or an unknown filter is refused, never quietly ignored.
    expect((await preview({ ...marketing, savedViewId: n("99", 1) })).status).toBe(422);
    expect(
      (await preview({ ...marketing, audienceFilter: { base: "org_members", everyone: true } }))
        .status,
    ).toBe(422);
    expect(
      (
        await preview({
          ...marketing,
          audienceFilter: { base: "org_members", includeGovernanceContacts: true },
        })
      ).status,
    ).toBe(422);
    const service = await preview({
      messageClass: "service",
      audienceFilter: { base: "org_members", orgRoles: ["owner"], includeGovernanceContacts: true },
    });
    expect(service.json.sampleRecipients.map((r: { email: string }) => r.email).sort()).toEqual([
      FREE.email,
      "finance@utrecht.test",
      PAID.email,
    ]);
  });

  test("a campaign needs a second person, and one email per person however often it is sent", async () => {
    as = staffA;
    const created = await call("POST", `${A}/campaigns`, productCampaign("Winter update"));
    expect(created.status).toBe(201);
    const id = created.json.campaign.id as string;
    expect(created.json.campaign).toMatchObject({ status: "draft", createdBy: STAFF_A.id });

    const rendered = await call("POST", `${A}/campaigns/${id}/preview-render`, {
      recipientEmail: PAID.email,
    });
    expect(rendered.status).toBe(200);
    expect(rendered.json.subject).toBe("Winter update for Gemeente Utrecht");
    expect(rendered.json.html).toContain("Hi Marloes,");
    expect(rendered.json.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    // Rendered "as" a customer, the unsubscribe link is for show: looking at an email can
    // never be used to unsubscribe the person it is rendered for.
    expect(rendered.json.headers["List-Unsubscribe"]).toBe(
      "<https://api.test/api/v2/public/email/unsubscribe/preview>",
    );
    expect((await call("GET", "/api/v2/public/email/unsubscribe/preview")).status).toBe(400);
    // A button goes to a web address, nothing else. A draft keeps what was typed, the
    // email never shows it, and it cannot be put up for approval.
    const scripted = await call(
      "POST",
      `${A}/campaigns`,
      productCampaign("Scripted", {
        ctaByLocale: { "en-US": { label: "Open", url: "javascript:alert(1)" } },
      }),
    );
    expect(scripted.status).toBe(201);
    const scriptedId = scripted.json.campaign.id as string;
    const unsafe = await call("POST", `${A}/campaigns/${scriptedId}/preview-render`, {});
    expect(unsafe.json.html).not.toContain("javascript:");
    expect((await call("POST", `${A}/campaigns/${scriptedId}/request-approval`, {})).status).toBe(
      422,
    );
    await call("PATCH", `${A}/campaigns/${scriptedId}`, {
      ctaByLocale: { "en-US": { label: "Open", url: "https://dembrane.com/nieuws" } },
    });
    const safe = await call("POST", `${A}/campaigns/${scriptedId}/preview-render`, {});
    expect(safe.json.html).toContain('href="https://dembrane.com/nieuws"');
    expect((await call("DELETE", `${A}/campaigns/${scriptedId}`)).status).toBe(204);

    // A test goes to the caller and nobody else.
    const sentBefore = memory.sent.length;
    const testSend = await call("POST", `${A}/campaigns/${id}/test-send`, {});
    expect(testSend.json).toMatchObject({ sentTo: STAFF_A.email });
    expect(memory.sent.slice(sentBefore).map((m) => [m.to, m.subject])).toEqual([
      [STAFF_A.email, "[Test] Winter update for Gemeente Utrecht"],
    ]);
    expect(await count("email_send")).toBe(2);

    expect((await call("POST", `${A}/campaigns/${id}/send`, {})).status).toBe(409);
    const asked = await call("POST", `${A}/campaigns/${id}/request-approval`, {
      note: "For Tuesday",
    });
    expect(asked.status).toBe(200);
    expect(asked.json.campaign).toMatchObject({ status: "pending_approval", recipientCount: 2 });
    const proposalId = asked.json.proposalId as string;
    const [proposal] = await rows<{ kind: string; status: string }>(
      sql`select kind, status from staff_proposal where id = ${proposalId}::uuid`,
    );
    expect(proposal).toEqual({ kind: "email_campaign_send", status: "pending" });

    // Its author cannot approve it, and marking the request approved elsewhere changes nothing.
    const self = await call("POST", `${A}/campaigns/${id}/approve`, { decision: "approve" });
    expect(self.status).toBe(403);
    const selfUrgent = await call("POST", `${A}/campaigns/${id}/approve`, {
      decision: "approve",
      urgentSelfApprovalReason: "It is urgent",
    });
    expect(selfUrgent.status).toBe(403);
    await db().execute(
      sql`update staff_proposal set status = 'approved' where id = ${proposalId}::uuid`,
    );
    expect((await call("POST", `${A}/campaigns/${id}/send`, {})).status).toBe(409);

    as = staffB;
    const ok = await call("POST", `${A}/campaigns/${id}/approve`, { decision: "approve" });
    expect(ok.status).toBe(200);
    expect(ok.json.campaign).toMatchObject({ status: "approved", approvedBy: STAFF_B.id });

    // An edit withdraws the approval: what was approved is no longer what would be sent.
    as = staffA;
    const edited = await call("PATCH", `${A}/campaigns/${id}`, {
      bodyMarkdownByLocale: { "en-US": "Hi {{first_name}},\n\nSomething else changed." },
    });
    expect(edited.json.campaign).toMatchObject({ status: "draft", approvedBy: null });
    as = staffB;
    expect((await call("POST", `${A}/campaigns/${id}/send`, {})).status).toBe(409);
    as = staffA;
    expect((await call("POST", `${A}/campaigns/${id}/request-approval`, {})).status).toBe(200);
    as = staffB;
    expect(
      (await call("POST", `${A}/campaigns/${id}/approve`, { decision: "approve" })).status,
    ).toBe(200);

    const mark = memory.sent.length;
    const sent = await call("POST", `${A}/campaigns/${id}/send`, {});
    expect(sent.status).toBe(200);
    expect(sent.json.campaign).toMatchObject({
      status: "sent",
      recipientCount: 2,
      sentCount: 2,
      failedCount: 0,
    });
    const out = memory.sent.slice(mark);
    expect(out.map((m) => m.to).sort()).toEqual([PAID2.email, PAID.email]);
    for (const m of out) {
      expect(m.stream).toBe("broadcast");
      expect(m.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      expect(m.metadata?.campaign_id).toBe(id);
      expect(m.html).toContain("Something else changed.");
    }

    // The ledger: one row per person, keyed by the hash of the address, never the address.
    const ledger = await rows<{ idempotency_key: string; status: string; recipient_email: string }>(
      sql`select idempotency_key, status, recipient_email from email_send where campaign_id = ${id}::uuid order by recipient_email`,
    );
    expect(ledger).toEqual([
      {
        idempotency_key: `campaign:${id}:${hash(PAID2.email)}`,
        status: "sent",
        recipient_email: PAID2.email,
      },
      {
        idempotency_key: `campaign:${id}:${hash(PAID.email)}`,
        status: "sent",
        recipient_email: PAID.email,
      },
    ]);

    // Sent again, fanned out again, dispatched again: nobody gets a second email.
    expect((await call("POST", `${A}/campaigns/${id}/send`, {})).status).toBe(409);
    await db().execute(sql`update email_campaign set status = 'sending' where id = ${id}::uuid`);
    expect(await engine.fanOutCampaign(ctx(), id)).toBe(0);
    expect((await engine.dispatchCampaign(ctx(), id)).sent).toBe(0);
    expect(memory.sent.length).toBe(mark + 2);
    expect(
      await store.insertSends(db(), [
        {
          id: n("5e", 10),
          idempotencyKey: `campaign:${id}:${hash(PAID.email)}`,
          campaignId: id,
          recipientEmail: PAID.email,
          emailHash: hash(PAID.email),
          messageClass: "product",
          topic: "product_updates",
          locale: "en-US",
          subject: "Again",
        },
      ]),
    ).toEqual([]);
    const duplicate = (async () =>
      db().execute(sql`
      insert into email_send (id, idempotency_key, email_hash, message_class, locale, subject)
      values (${n("5e", 11)}::uuid, ${`campaign:${id}:${hash(PAID.email)}`}, 'x', 'product', 'en-US', 'Again')`))();
    await expect(duplicate).rejects.toMatchObject({ cause: { code: "23505" } });

    // The same for a flow step: one row per flow, step, triggering record and person.
    const flowRow = (rowId: string) => ({
      id: rowId,
      idempotencyKey: `flow:org-onboarding-tips:0:${ORG_PAID}:${hash(PAID.email)}`,
      recipientEmail: PAID.email,
      emailHash: hash(PAID.email),
      stepIndex: 0,
      messageClass: "marketing",
      topic: "onboarding_tips",
      locale: "en-US",
      subject: "Getting started",
    });
    expect(await store.insertSends(db(), [flowRow(n("5e", 12))])).toEqual([n("5e", 12)]);
    expect(await store.insertSends(db(), [flowRow(n("5e", 13))])).toEqual([]);
    expect((await call("GET", `${A}/campaigns/${id}`)).json.sendsSummary).toMatchObject({
      sent: 2,
      queued: 0,
    });
  });

  test("an urgent service notice may be self-approved, with the reason on the audit trail", async () => {
    as = staffA;
    const created = await call("POST", `${A}/campaigns`, {
      title: "Security notice",
      messageClass: "service",
      subjectByLocale: { "en-US": "Security notice for {{org_name}}" },
      bodyMarkdownByLocale: { "en-US": "Please reset your password." },
      audienceFilter: { base: "org_members", orgRoles: ["owner"] },
    });
    const id = created.json.campaign.id as string;
    expect(created.json.campaign.topic).toBeNull();
    await call("POST", `${A}/campaigns/${id}/request-approval`, {});
    expect(
      (await call("POST", `${A}/campaigns/${id}/approve`, { decision: "approve" })).status,
    ).toBe(403);
    const urgent = await call("POST", `${A}/campaigns/${id}/approve`, {
      decision: "approve",
      urgentSelfApprovalReason: "Credential leak, nobody else is awake",
    });
    expect(urgent.status).toBe(200);
    expect(audit.entries.at(-1)).toMatchObject({
      permission: "staff:communications_send",
      action: "communications.campaign.approve",
      detail: { urgent_self_approval_reason: "Credential leak, nobody else is awake" },
    });

    // Saturday night: a service notice does not wait for office hours, and has no unsubscribe header.
    now = SATURDAY;
    const mark = memory.sent.length;
    const sent = await call("POST", `${A}/campaigns/${id}/send`, {});
    expect(sent.json.campaign).toMatchObject({ status: "sent", sentCount: 2 });
    const out = memory.sent.slice(mark);
    expect(out.map((m) => m.to).sort()).toEqual([FREE.email, PAID.email]);
    for (const m of out) {
      expect(m.stream).toBe("transactional");
      expect(m.headers).toBeUndefined();
    }
    now = TUESDAY;
  });

  test("a missed schedule leaves the approved campaign untouched until staff choose a new time", async () => {
    const id = await approved("Review the schedule");
    const mark = memory.sent.length;
    const endpoint = `${A}/campaigns/${id}`;
    for (const delay of [-60000, 0]) {
      const result = await call("POST", `${endpoint}/send`, {
        scheduledAt: new Date(now.getTime() + delay).toISOString(),
      });
      expect(result.status).toBe(422);
      expect((await call("GET", endpoint)).json.campaign).toMatchObject({
        status: "approved",
        scheduledAt: null,
        startedAt: null,
      });
      expect((await store.sendsSummary(db(), id)).queued).toBe(0);
      expect(memory.sent.length).toBe(mark);
    }
    const scheduledAt = new Date(now.getTime() + 3600000).toISOString();
    const result = await call("POST", `${endpoint}/send`, { scheduledAt });
    expect(result.json.campaign).toMatchObject({ status: "scheduled", scheduledAt });
    expect(memory.sent.length).toBe(mark);
    expect((await call("POST", `${endpoint}/cancel`, {})).status).toBe(200);
  });

  test("outside the sending window a product email waits, and the next run sends it once", async () => {
    const id = await approved("Weekend update");
    now = SATURDAY;
    const mark = memory.sent.length;
    const started = await call("POST", `${A}/campaigns/${id}/send`, {});
    expect(started.json.campaign).toMatchObject({ status: "sending", sentCount: 0 });
    expect(memory.sent.length).toBe(mark);
    expect((await call("GET", `${A}/campaigns/${id}`)).json.sendsSummary.queued).toBe(2);

    // Paused: the run leaves it alone. Resumed on Monday morning: it goes out.
    expect((await call("POST", `${A}/campaigns/${id}/pause`, { reason: "Hold" })).status).toBe(200);
    now = MONDAY;
    await engine.runCommunicationsTick(ctx());
    expect(memory.sent.length).toBe(mark);
    const resumed = await call("POST", `${A}/campaigns/${id}/resume`, {});
    expect(resumed.json.campaign).toMatchObject({ status: "sent", sentCount: 2 });
    expect(memory.sent.length).toBe(mark + 2);
    await engine.runCommunicationsTick(ctx());
    expect(memory.sent.length).toBe(mark + 2);

    // Without a pause too: a campaign left waiting over the weekend is carried on by a resume.
    now = SATURDAY;
    const waiting = await approved("Waiting update");
    as = staffB;
    expect((await call("POST", `${A}/campaigns/${waiting}/send`, {})).json.campaign.status).toBe(
      "sending",
    );
    now = MONDAY;
    expect(
      (await call("POST", `${A}/campaigns/${waiting}/resume`, {})).json.campaign,
    ).toMatchObject({ status: "sent", sentCount: 2 });
    expect(memory.sent.length).toBe(mark + 4);

    // Scheduled for later: nothing until its time, then the run starts it.
    const later = await approved("Scheduled update");
    as = staffB;
    const scheduled = await call("POST", `${A}/campaigns/${later}/send`, {
      scheduledAt: "2026-12-15T09:00:00.000Z",
    });
    expect(scheduled.json.campaign.status).toBe("scheduled");
    expect((await call("POST", `${A}/campaigns/${later}/pause`, {})).status).toBe(200);
    expect((await call("POST", `${A}/campaigns/${later}/resume`, {})).json.campaign).toMatchObject({
      status: "scheduled",
      scheduledAt: "2026-12-15T09:00:00.000Z",
      startedAt: null,
    });
    expect(await handleStartCampaignJob(ctx(), later)).toEqual({ started: false, sent: 0 });
    expect((await store.sendsSummary(db(), later)).queued).toBe(0);
    await engine.runCommunicationsTick(ctx());
    expect(memory.sent.length).toBe(mark + 4);
    now = new Date("2026-12-15T09:05:00.000Z");
    expect(await engine.runCommunicationsTick(ctx())).toMatchObject({
      campaignsStarted: 1,
      sent: 2,
    });
    expect(memory.sent.length).toBe(mark + 6);

    // The kill switch: with sending off, everything stays queued.
    const held = await approved("Held update");
    await db().execute(sql`update email_campaign set status = 'sending' where id = ${held}::uuid`);
    await engine.fanOutCampaign(ctx(), held);
    expect(
      (await engine.dispatchCampaign({ ...ctx(), sendingEnabled: false }, held)).deferred,
    ).toBe(2);
    expect(memory.sent.length).toBe(mark + 6);
    as = staffB;
    expect((await call("POST", `${A}/campaigns/${held}/cancel`, {})).json.campaign.status).toBe(
      "cancelled",
    );
    await engine.runCommunicationsTick(ctx());
    expect(memory.sent.length).toBe(mark + 6);
    now = TUESDAY;
  });

  test("staging restrictions suppress campaign recipients without retries or false sent counts", async () => {
    now = TUESDAY;
    const mark = memory.sent.length;
    const id = await approved("Local delivery test");
    await db().execute(sql`update email_campaign set status='sending' where id=${id}::uuid`);
    const guarded = {
      ...ctx(),
      mailer: new StreamRouterMailer({
        transactional: memory,
        broadcast: withRecipientAllowlist(memory, ["qa@example.test"]),
      }),
    };
    await engine.fanOutCampaign(guarded, id);
    expect(await engine.dispatchCampaign(guarded, id)).toMatchObject({ sent: 0, suppressed: 2 });
    expect(await store.sendsSummary(db(), id)).toMatchObject({ sent: 0, suppressed: 2, queued: 0 });
    expect(
      await rows(sql`select sent_count,suppressed_count from email_campaign where id=${id}::uuid`),
    ).toEqual([{ sent_count: 0, suppressed_count: 2 }]);
    expect(await engine.dispatchCampaign(guarded, id)).toMatchObject({ sent: 0, suppressed: 0 });
    expect(memory.sent).toHaveLength(mark);
  });

  test("a crash before the recipient ledger never counts as sent and concurrent retries freeze one audience", async () => {
    now = TUESDAY;
    const mark = memory.sent.length;
    const id = await approved("Recovery after interruption", { alsoPublishAnnouncement: true });
    await db().execute(sql`update email_campaign set status='sending' where id=${id}::uuid`);
    await store.refreshCampaign(db(), id, now);
    expect(await store.getCampaign(db(), id)).toMatchObject({
      status: "sending",
      audienceFrozenAt: null,
      completedAt: null,
    });
    await db()
      .insert(schema.languages)
      .values({ code: "en-US", name: "English" })
      .onConflictDoNothing();
    const beforeAnnouncements = await count("announcement");
    const results = await Promise.all([
      engine.fanOutCampaign(ctx(), id),
      engine.fanOutCampaign(ctx(), id),
    ]);
    expect(results.sort()).toEqual([0, 2]);
    expect(await count("announcement")).toBe(beforeAnnouncements + 1);
    expect(await store.getCampaign(db(), id)).toMatchObject({
      status: "sending",
      audienceFrozenAt: TUESDAY,
      recipientCount: 2,
    });
    const deliveries = await Promise.all([
      handleDeliverEmailsJob(ctx(), id),
      handleStartCampaignJob(ctx(), id),
    ]);
    expect(deliveries.reduce((sum, res) => sum + res.sent, 0)).toBe(2);
    expect(memory.sent.length).toBe(mark + 2);
    expect(await store.getCampaign(db(), id)).toMatchObject({ status: "sent", sentCount: 2 });
    expect(await handleStartCampaignJob(ctx(), id)).toEqual({ started: false, sent: 0 });
  });

  test("scheduled approval changes pause only that campaign and the backstop repairs a valid interrupted one", async () => {
    now = TUESDAY;
    const paused = await approved("Edited after scheduling");
    const live = await approved("Backstop recovery");
    await db().execute(
      sql`update email_campaign set status='scheduled',scheduled_at=${TUESDAY.toISOString()}::timestamptz,title='Stale' where id=${paused}::uuid`,
    );
    await db().execute(sql`update email_campaign set status='sending' where id=${live}::uuid`);
    expect((await engine.runCommunicationsTick(ctx())).sent).toBe(2);
    expect(await store.getCampaign(db(), paused)).toMatchObject({
      status: "paused",
      pausedReason: "approval_changed",
      audienceFrozenAt: null,
    });
    expect(await store.getCampaign(db(), live)).toMatchObject({ status: "sent", sentCount: 2 });
    expect((await call("POST", `${A}/campaigns/${paused}/resume`, {})).status).toBe(409);
    expect((await call("POST", `${A}/campaigns/${paused}/cancel`, {})).status).toBe(200);
  });

  test("a failed ledger write rolls back the launch and a retry cannot add later audience members", async () => {
    now = TUESDAY;
    const id = await approved("Database interruption");
    await db().execute(
      sql`alter table email_send add constraint test_abort_launch check (campaign_id is null) not valid`,
    );
    try {
      await expect(engine.prepareCampaign(ctx(), id, "send")).rejects.toThrow();
      expect(await store.getCampaign(db(), id)).toMatchObject({
        status: "approved",
        startedAt: null,
        audienceFrozenAt: null,
      });
      expect((await store.sendsSummary(db(), id)).queued).toBe(0);
    } finally {
      await db().execute(sql`alter table email_send drop constraint test_abort_launch`);
    }
    await engine.prepareCampaign(ctx(), id, "send");
    const first = await store.queuedSends(db(), { campaignId: id }, 10);
    expect(first).toHaveLength(2);
    // Even if an old recipient is removed, a retry may not reconstruct the ledger.
    await db().execute(sql`delete from email_send where id=${first[0]?.id}::uuid`);
    expect(await engine.fanOutCampaign(ctx(), id)).toBe(0);
    expect((await store.sendsSummary(db(), id)).queued).toBe(1);
    expect((await call("POST", `${A}/campaigns/${id}/cancel`, {})).status).toBe(200);
    expect((await handleDeliverEmailsJob(ctx(), id)).sent).toBe(0);
  });

  test("Safe Links: a GET of the unsubscribe link changes nothing, a POST opts out for good", async () => {
    as = null;
    const token = createUnsubscribeToken(UNSUBSCRIBE_SECRET, {
      email: PAID.email,
      topic: "product_updates",
      sendId: n("5e", 99),
      now,
    });
    const U = `/api/v2/public/email/unsubscribe/${token}`;
    const tables = ["email_consent_event", "email_subscription", "email_suppression"] as const;
    const snapshot = async () => Promise.all(tables.map(count));

    const before = await snapshot();
    const from = database.log.length;
    // A mail gateway opens the link, more than once.
    for (let i = 0; i < 3; i++) {
      const res = await call("GET", U);
      expect(res.status).toBe(200);
      expect(res.json).toEqual({
        valid: true,
        maskedEmail: "m***@utrecht.test",
        targetTopic: "product_updates",
        globallyUnsubscribed: false,
        topics: {
          product_updates: true,
          onboarding_tips: true,
          usage_reviews: true,
          events_and_community: false,
        },
        locale: "en-US",
      });
    }
    const statements = database.log.slice(from).map((s) => s.q.trim().toLowerCase());
    expect(statements.length).toBeGreaterThan(0);
    for (const q of statements) {
      expect(q.startsWith("select") || q.startsWith("with")).toBe(true);
      expect(q).not.toMatch(/\b(insert|update|delete|truncate)\b/);
    }
    expect(await snapshot()).toEqual(before);

    // A forged or foreign token learns and changes nothing.
    const foreign = createUnsubscribeToken("another-secret-0123456789abcdefgh", {
      email: PAID.email,
      topic: "*",
      now,
    });
    for (const bad of [foreign, `${token}x`, "nonsense"]) {
      const path = `/api/v2/public/email/unsubscribe/${bad}`;
      const refused = await call("GET", path);
      expect(refused.status).toBe(400);
      expect(refused.json).toMatchObject({
        valid: false,
        reason: "invalid_or_expired",
        code: "request.invalid",
        action: "fix_input",
      });
      expect(
        (await call("POST", path, undefined, { raw: "List-Unsubscribe=One-Click" })).status,
      ).toBe(400);
    }
    expect(await snapshot()).toEqual(before);

    // The mail client's one-click POST (RFC 8058).
    const oneClick = await call("POST", U, undefined, {
      raw: "List-Unsubscribe=One-Click",
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Mail/16" },
    });
    expect(oneClick.status).toBe(200);
    expect(oneClick.json).toMatchObject({
      ok: true,
      globallyUnsubscribed: false,
      topics: { product_updates: false, onboarding_tips: true },
    });
    const [subscription] = await rows<Record<string, unknown>>(
      sql`select status, legal_basis from email_subscription where email_lower = ${PAID.email} and topic = 'product_updates'`,
    );
    expect(subscription).toEqual({ status: "unsubscribed", legal_basis: "explicit_consent" });
    const events = () =>
      rows<Record<string, unknown>>(
        sql`select topic, action, source, user_agent, metadata->>'send_id' as send_id from email_consent_event where email_hash = ${hash(PAID.email)} order by created_at, id`,
      );
    expect(await events()).toEqual([
      {
        topic: "product_updates",
        action: "opt_out",
        source: "rfc8058_one_click",
        user_agent: "Mail/16",
        send_id: n("5e", 99),
      },
    ]);
    // Posted again (a retry): still one line in the ledger.
    await call("POST", U, undefined, { raw: "List-Unsubscribe=One-Click" });
    expect(await events()).toHaveLength(1);

    // The next product campaign leaves them out; the other paying member still gets it.
    as = staffA;
    const preview = await call("POST", `${A}/audience/preview`, {
      messageClass: "product",
      topic: "product_updates",
      audienceFilter: { base: "org_members" },
    });
    expect(preview.json.eligibleCount).toBe(1);
    expect(preview.json.excludedCounts.unsubscribedTopic).toBe(1);

    // "Unsubscribe from everything" on the page: every topic off and the address suppressed.
    as = null;
    const all = await call("POST", U, { mode: "all" });
    expect(all.json).toMatchObject({ ok: true, globallyUnsubscribed: true });
    expect(Object.values(all.json.topics)).toEqual([false, false, false, false]);
    expect(
      await rows(sql`select reason from email_suppression where email_hash = ${hash(PAID.email)}`),
    ).toEqual([{ reason: "unsubscribe_all" }]);
    expect((await call("GET", U)).json.globallyUnsubscribed).toBe(true);

    // Choosing a topic again in their settings lifts "everything", and only for that topic.
    as = { appUserId: PAID.app, directusUserId: PAID.id, isStaff: false };
    const back = await call("PATCH", "/api/v2/me/email-preferences", {
      topics: { product_updates: true },
    });
    expect(back.json).toMatchObject({ globallySuppressed: false, isPaidOrgMember: true });
    expect(
      Object.fromEntries(
        back.json.topics.map((t: { topic: string; subscribed: boolean }) => [
          t.topic,
          t.subscribed,
        ]),
      ),
    ).toEqual({
      product_updates: true,
      onboarding_tips: false,
      usage_reviews: false,
      events_and_community: false,
    });
    expect(await count("email_suppression")).toBe(0);
  });

  test("a hard bounce is never lifted by an opt-in", async () => {
    as = staffA;
    const added = await call("POST", `${A}/suppressions`, {
      email: FREE.email,
      reason: "hard_bounce",
      note: `Mailbox ${FREE.email} does not exist`,
    });
    expect(added.status).toBe(201);
    expect(added.json.suppression).toMatchObject({
      emailHash: hash(FREE.email),
      reason: "hard_bounce",
      diagnostic: "Mailbox [address] does not exist",
    });
    // A weaker reason does not replace it, and the person's own opt-in does not remove it.
    await engine.addSuppression(ctx(), {
      email: FREE.email,
      reason: "unsubscribe_all",
      source: "test",
    });
    as = { appUserId: FREE.app, directusUserId: FREE.id, isStaff: false };
    const mine = await call("PATCH", "/api/v2/me/email-preferences", {
      topics: { events_and_community: true },
    });
    expect(mine.json.globallySuppressed).toBe(true);
    expect(
      await rows(sql`select reason from email_suppression where email_hash = ${hash(FREE.email)}`),
    ).toEqual([{ reason: "hard_bounce" }]);
    await db().execute(sql`delete from email_suppression where email_hash = ${hash(FREE.email)}`);
  });

  test("the consent ledger refuses changes; an erasure scrubs it and blocks the address for good", async () => {
    // Lars has a history: a choice of his own, two emails sent to him, a flow enrolment.
    as = { appUserId: PAID2.app, directusUserId: PAID2.id, isStaff: false };
    await call("PATCH", "/api/v2/me/email-preferences", { topics: { usage_reviews: true } });
    const [flow] = await rows<{ id: string }>(
      sql`select id from email_flow where slug = 'org-onboarding-tips'`,
    );
    await db()
      .insert(schema.email_flow_enrollment)
      .values({
        id: n("e7", 1),
        flowId: flow?.id as string,
        triggerEntityId: ORG_PAID,
        recipientEmail: PAID2.email,
        appUserId: PAID2.app,
        orgId: ORG_PAID,
      });

    const refuses = async (statement: ReturnType<typeof sql>) =>
      expect((async () => db().execute(statement))()).rejects.toMatchObject({
        cause: { code: "42501" },
      });
    await refuses(sql`delete from email_consent_event where email = ${PAID2.email}`);
    // Truncate is stopped twice: by the topic rows that point at the ledger, and, when
    // those are swept along, by the ledger's own trigger.
    await expect((async () => db().execute(sql`truncate email_consent_event`))()).rejects.toThrow();
    await refuses(sql`truncate email_consent_event cascade`);
    await refuses(
      sql`update email_consent_event set action = 'opt_out' where email = ${PAID2.email}`,
    );
    await refuses(
      sql`update email_consent_event set email = 'someone@else.test' where email = ${PAID2.email}`,
    );
    // Scrubbing the address but rewriting the evidence in the same breath is refused too.
    await refuses(sql`
      update email_consent_event set email = null, app_user_id = null, ip_address = null,
        user_agent = null, legal_basis = 'contract' where email = ${PAID2.email}`);
    await refuses(sql`update email_consent_event set email = null where email = ${PAID2.email}`);

    // One of those emails greeted him by name in the subject.
    const named = await approved("Named", {
      subjectByLocale: { "en-US": "{{first_name}}, a note about {{org_name}}" },
    });
    as = staffB;
    expect((await call("POST", `${A}/campaigns/${named}/send`, {})).json.campaign.status).toBe(
      "sent",
    );
    expect(
      await rows(
        sql`select subject from email_send where campaign_id = ${named}::uuid and recipient_email = ${PAID2.email}`,
      ),
    ).toEqual([{ subject: "Lars, a note about Gemeente Utrecht" }]);

    const privacy = privacyStorage(db(), { emailHmacKey: HMAC_KEY });
    const lars = { id: PAID2.id, appId: PAID2.app, email: PAID2.email, role: null };
    const exported = await privacy.emailCommunications(lars);
    expect(exported.subscriptions).toHaveLength(1);
    expect(exported.consent_events).toHaveLength(1);
    expect(exported.flow_enrollments).toHaveLength(1);
    expect(exported.sends.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(exported)).not.toContain(hash(PAID2.email));
    const plan = await privacy.count(lars);
    expect(plan).toMatchObject({
      email_subscriptions: 1,
      email_flow_enrollments: 1,
      email_consent_events: 1,
    });

    const ledgerBefore = await rows<Record<string, unknown>>(
      sql`select id, topic, action, legal_basis, source, wording_version, created_at from email_consent_event where email_hash = ${hash(PAID2.email)} order by id`,
    );
    // His own choice was recorded under the words he agreed to.
    expect(ledgerBefore.map((l) => [l.topic, l.action, l.wording_version])).toEqual([
      ["usage_reviews", "opt_in", "explicit_opt_in_usage_reviews_v1"],
    ]);
    // He is also where another organisation's invoices go, and a provider once refused an
    // email to him in words that name him.
    await db().execute(
      sql`update billing_account set billing_email = ${"Lars@Utrecht.test"} where id = ${n("ba", 2)}::uuid`,
    );
    await db().execute(
      sql`update email_send set error_message = 'Mailbox of Lars de Vries is full' where recipient_email = ${PAID2.email}`,
    );
    await privacy.erase(lars);
    expect(
      await rows(sql`select billing_email from billing_account where id = ${n("ba", 2)}::uuid`),
    ).toEqual([{ billing_email: null }]);
    expect(
      await rows(
        sql`select 1 from email_send where email_hash = ${hash(PAID2.email)} and error_message is not null`,
      ),
    ).toEqual([]);
    // Someone else's billing address is left where it was.
    expect(
      await rows(sql`select billing_email from billing_account where id = ${n("ba", 1)}::uuid`),
    ).toEqual([{ billing_email: "finance@utrecht.test" }]);

    // No table holds the address or the user id any more.
    for (const [table, column] of [
      ["email_consent_event", "email"],
      ["email_subscription", "email_lower"],
      ["email_flow_enrollment", "recipient_email"],
      ["email_send", "recipient_email"],
      ["email_send", "idempotency_key"],
      ["email_send", "subject"],
      ["email_suppression", "diagnostic"],
    ] as const) {
      const found = await rows(
        sql`select 1 from ${sql.identifier(table)} where ${sql.identifier(column)} ilike ${`%${PAID2.email}%`}`,
      );
      expect({ table, column, rows: found.length }).toEqual({ table, column, rows: 0 });
    }
    for (const table of [
      "email_consent_event",
      "email_subscription",
      "email_flow_enrollment",
      "email_send",
    ])
      expect(
        await rows(
          sql`select 1 from ${sql.identifier(table)} where app_user_id = ${PAID2.app}::uuid`,
        ),
      ).toEqual([]);

    // The evidence stays, bit for bit, without the person: plus one line for the erasure itself.
    const ledgerAfter = await rows<Record<string, unknown>>(
      sql`select id, topic, action, legal_basis, source, wording_version, created_at, email, app_user_id, ip_address, user_agent from email_consent_event where email_hash = ${hash(PAID2.email)} order by created_at, id`,
    );
    expect(ledgerAfter).toHaveLength(ledgerBefore.length + 1);
    for (const row of ledgerAfter)
      expect(row).toMatchObject({
        email: null,
        app_user_id: null,
        ip_address: null,
        user_agent: null,
      });
    for (const kept of ledgerBefore)
      expect(ledgerAfter.find((r) => r.id === kept.id)).toMatchObject(kept);
    expect(ledgerAfter.at(-1)).toMatchObject({
      topic: "*",
      action: "opt_out",
      legal_basis: "legal_obligation",
      source: "gdpr_art_17_erasure",
    });
    // The emails he was sent stay in the ledger, by hash, without the subject that named him.
    const kept = await rows<{ subject: string }>(
      sql`select subject from email_send where email_hash = ${hash(PAID2.email)}`,
    );
    expect(kept.length).toBeGreaterThanOrEqual(3);
    expect(kept.every((k) => k.subject === store.ERASED_SUBJECT)).toBe(true);
    expect(await rows(sql`select 1 from email_send where subject ilike '%lars%'`)).toEqual([]);
    // The other recipient's row is untouched.
    expect(
      await rows(
        sql`select subject from email_send where campaign_id = ${named}::uuid and recipient_email is not null`,
      ),
    ).toEqual([{ subject: "Marloes, a note about Gemeente Utrecht" }]);

    // On the suppression list: the hash, the reason, and not one character of the address.
    const suppression = await rows<Record<string, unknown>>(
      sql`select * from email_suppression where email_hash = ${hash(PAID2.email)}`,
    );
    expect(suppression).toHaveLength(1);
    expect(suppression[0]).toMatchObject({
      reason: "erasure",
      provider: "gdpr_art_17",
      diagnostic: null,
    });
    expect(JSON.stringify(suppression)).not.toContain("@");
    expect(JSON.stringify(suppression)).not.toContain("lars");

    // He signs up again with the same address: no campaign of any class reaches him.
    const again = person(40, PAID2.email, "Lars de Vries");
    await addMember(again, ORG_PAID, "owner");
    as = staffA;
    for (const spec of [
      { messageClass: "product", topic: "product_updates" },
      { messageClass: "marketing", topic: "events_and_community" },
      { messageClass: "service" },
    ]) {
      const preview = await call("POST", `${A}/audience/preview`, {
        ...spec,
        audienceFilter: { base: "org_members", orgIds: [ORG_PAID] },
      });
      expect(preview.json.excludedCounts.suppressed).toBeGreaterThanOrEqual(1);
      expect(preview.json.sampleRecipients.map((r: { email: string }) => r.email)).not.toContain(
        PAID2.email,
      );
    }
    const mark = memory.sent.length;
    const id = await approved("After the erasure");
    as = staffB;
    const sent = await call("POST", `${A}/campaigns/${id}/send`, {});
    expect(sent.json.campaign).toMatchObject({ status: "sent", sentCount: 1 });
    expect(memory.sent.slice(mark).map((m) => m.to)).toEqual([PAID.email]);
    // Not even his own opt-in lifts it.
    as = { appUserId: again.app, directusUserId: again.id, isStaff: false };
    const mine = await call("PATCH", "/api/v2/me/email-preferences", {
      topics: { product_updates: true },
    });
    expect(mine.json.globallySuppressed).toBe(true);
    expect(
      await rows(sql`select reason from email_suppression where email_hash = ${hash(PAID2.email)}`),
    ).toEqual([{ reason: "erasure" }]);
  });

  test("a suppression import keeps hashes, never addresses", async () => {
    as = staffB;
    const csv = [
      "EMAIL,BLACKLISTED,HARD_BOUNCE,MARKED_AS_SPAM,UNSUBSCRIBED",
      "Oud.Adres@Gemeente-Voorbeeld.test,1,1,0,0",
      "nieuwsbrief-uit@voorbeeld.test,1,0,0,1",
      "inkoop@utrecht.test,1,0,0,1",
      "kapot,1,0,0,1",
    ].join("\n");
    const imported = await call("POST", `${A}/suppressions/import`, {
      format: "brevo_csv",
      csvText: csv,
    });
    expect(imported.status).toBe(200);
    expect(imported.json).toEqual({
      importedCount: 3,
      alreadySuppressedCount: 0,
      invalidRowsCount: 1,
      countsByReason: { unsubscribe_all: 2, hard_bounce: 1, complaint: 0, erasure: 0, admin: 0 },
    });
    const stored = await rows<Record<string, unknown>>(sql`select * from email_suppression`);
    expect(JSON.stringify(stored)).not.toContain("@");
    expect(JSON.stringify(stored)).not.toContain("voorbeeld");
    expect(
      stored.find((s) => s.email_hash === hash("oud.adres@gemeente-voorbeeld.test")),
    ).toMatchObject({ reason: "hard_bounce", provider: "brevo" });
    // The ledger lines of an import carry the hash and no address.
    const ledger = await rows<{ email: string | null }>(
      sql`select email from email_consent_event where source = 'brevo_import'`,
    );
    expect(ledger).toHaveLength(3);
    expect(ledger.every((l) => l.email === null)).toBe(true);
    // The audit trail names the format, not the addresses.
    expect(JSON.stringify(audit.entries.at(-1))).not.toContain("@");

    const again = await call("POST", `${A}/suppressions/import`, {
      format: "brevo_csv",
      csvText: csv,
    });
    expect(again.json).toMatchObject({ importedCount: 0, alreadySuppressedCount: 3 });
    expect(await count("email_suppression")).toBe(stored.length);
    // The ledger can never be tidied, so a second import adds nothing to it.
    expect(
      await rows(sql`select 1 from email_consent_event where source = 'brevo_import'`),
    ).toHaveLength(3);

    // The data room contact in the import is now left out of a service notice too? No: an
    // unsubscribe does not stop a service notice. A hard bounce does.
    const list = await call("GET", `${A}/suppressions?reason=hard_bounce`);
    expect(list.json.total).toBe(1);
    expect(list.json.countsByReason).toMatchObject({
      unsubscribe_all: 2,
      hard_bounce: 1,
      erasure: 1,
    });
    const contacts = await call("GET", `${A}/contacts?q=utrecht`);
    expect(contacts.status).toBe(200);
    expect(contacts.json.contacts.map((c: { email: string }) => c.email)).toContain(PAID.email);
    const events = await call("GET", `${A}/consent-events?email=${encodeURIComponent(PAID.email)}`);
    expect(events.json.total).toBeGreaterThanOrEqual(2);
  });

  test("bounces and complaints suppress at once, and too many pause the campaign", async () => {
    // A campaign in the middle of going out: sixty delivered so far.
    const campaign = async (key: number) => {
      const id = await approved(`Breaker ${key}`);
      await db().execute(sql`update email_campaign set status = 'sending' where id = ${id}::uuid`);
      await db()
        .insert(schema.email_send)
        .values(
          Array.from({ length: 60 }, (_, i) => {
            const email = `r${i}@campaign${key}.test`;
            return {
              id: n(`${key}c`, i),
              idempotencyKey: `campaign:${id}:${hash(email)}`,
              campaignId: id,
              recipientEmail: email,
              emailHash: hash(email),
              messageClass: "product",
              topic: "product_updates",
              locale: "en-US",
              subject: "Breaker",
              status: "sent",
              provider: "sendgrid",
              providerMessageId: `msg-${key}-${i}`,
              sentAt: now,
            };
          }),
        );
      return id;
    };
    const post = (events: unknown, signature?: string) => {
      const raw = JSON.stringify(events);
      return call("POST", "/api/v2/webhooks/mail/events", undefined, {
        raw,
        headers: {
          "content-type": "application/json",
          "x-mail-webhook-signature":
            signature ?? createHmac("sha256", WEBHOOK_SECRET).update(raw).digest("hex"),
        },
      });
    };
    as = null;
    const first = await campaign(1);

    // Unsigned or wrongly signed: refused, nothing changes.
    const bounce = {
      type: "hard_bounce",
      send_id: n("1c", 0),
      reason: "550 r0@campaign1.test unknown",
    };
    expect((await post([bounce], "00")).status).toBe(401);
    expect((await call("POST", "/api/v2/webhooks/mail/events", [bounce])).status).toBe(401);
    expect(
      (await post([bounce], createHmac("sha256", "wrong-secret").update("x").digest("hex"))).status,
    ).toBe(401);
    expect(await rows(sql`select 1 from email_send where status = 'bounced'`)).toEqual([]);

    // One hard bounce in sixty (1.7%): suppressed at once, the campaign goes on.
    const one = await post([bounce]);
    expect(one.status).toBe(200);
    expect(one.json).toEqual({ processed: 1, pausedCampaignIds: [] });
    const [send] = await rows<Record<string, unknown>>(
      sql`select status, error_message from email_send where id = ${n("1c", 0)}::uuid`,
    );
    expect(send).toEqual({ status: "bounced", error_message: "550 [address] unknown" });
    expect(
      await rows(
        sql`select reason, provider, diagnostic from email_suppression where email_hash = ${hash("r0@campaign1.test")}`,
      ),
    ).toEqual([
      { reason: "hard_bounce", provider: "generic", diagnostic: "550 [address] unknown" },
    ]);
    expect(
      await rows(
        sql`select action, source from email_consent_event where email_hash = ${hash("r0@campaign1.test")}`,
      ),
    ).toEqual([{ action: "bounce", source: "webhook_generic" }]);
    // The same event again: counted as seen, nothing written twice.
    expect((await post([bounce])).json).toEqual({ processed: 1, pausedCampaignIds: [] });
    expect(
      await rows(
        sql`select 1 from email_consent_event where email_hash = ${hash("r0@campaign1.test")}`,
      ),
    ).toHaveLength(1);

    // A second one (3.3%, over the 2% limit): the campaign pauses itself.
    const two = await post([
      { event: "bounce", type: "bounce", sg_message_id: "msg-1-1.filter0001" },
    ]);
    expect(two.json).toEqual({ processed: 1, pausedCampaignIds: [first] });
    const [paused] = await rows<Record<string, unknown>>(
      sql`select status, paused_reason from email_campaign where id = ${first}::uuid`,
    );
    expect(paused).toEqual({
      status: "paused",
      paused_reason: "circuit_breaker_bounce_or_complaint_threshold",
    });

    // One complaint in sixty (1.7%, over the 0.15% limit) pauses another, in SendGrid's shape.
    const second = await campaign(2);
    const complaint = await post([
      { event: "spamreport", sg_message_id: "msg-2-7.filter0001", sg_event_id: "ev-1" },
      { event: "open", sg_message_id: "msg-2-8.filter0001" },
      { event: "delivered", sg_message_id: "msg-2-9.filter0001" },
    ]);
    expect(complaint.json).toEqual({ processed: 2, pausedCampaignIds: [second] });
    expect(
      await rows(
        sql`select reason from email_suppression where email_hash = ${hash("r7@campaign2.test")}`,
      ),
    ).toEqual([{ reason: "complaint" }]);
    as = staffA;
    const health = await call("GET", `${A}/deliverability?days=30`);
    expect(health.json).toMatchObject({
      windowDays: 30,
      totalBounced: 2,
      totalComplained: 1,
      globalSendingEnabled: true,
      broadcastStreamConfigured: true,
      pausedByCircuitBreakerCount: 2,
    });
    expect(health.json.hardBounceRate).toBeGreaterThan(0);

    // Three soft bounces for one address across three emails: then it is treated as dead.
    as = null;
    const soft = (i: number) => ({
      type: "soft_bounce",
      message_id: `msg-2-${i}`,
      reason: "mailbox full",
    });
    await db().execute(
      sql`update email_send set email_hash = ${hash("full@campaign2.test")}, recipient_email = 'full@campaign2.test' where provider_message_id in ('msg-2-20', 'msg-2-21', 'msg-2-22')`,
    );
    await post([soft(20)]);
    await post([soft(20), soft(21)]);
    expect(
      await rows(
        sql`select 1 from email_suppression where email_hash = ${hash("full@campaign2.test")}`,
      ),
    ).toEqual([]);
    await post([soft(22)]);
    expect(
      await rows(
        sql`select reason, soft_bounce_count from email_suppression where email_hash = ${hash("full@campaign2.test")}`,
      ),
    ).toEqual([{ reason: "hard_bounce", soft_bounce_count: 3 }]);
  });

  test("a legal update is drafted from a resource version, for owners, admins and governance contacts", async () => {
    as = staffA;
    const drafted = await call("POST", `${A}/campaigns/draft-from-resource`, {
      resourceId: RESOURCE,
    });
    expect(drafted.status).toBe(201);
    expect(drafted.json.campaign).toMatchObject({
      status: "draft",
      messageClass: "service",
      topic: null,
      linkedResourceId: RESOURCE,
      linkedResourceVersionId: RESOURCE_VERSION,
      audienceFilter: {
        base: "org_members",
        orgRoles: ["owner", "admin"],
        includeGovernanceContacts: true,
      },
    });
    expect(drafted.json.campaign.subjectByLocale["en-US"]).toBe(
      "Important notice: Data Processing Agreement updated (version 3.1)",
    );
    expect(drafted.json.campaign.bodyMarkdownByLocale["en-US"]).toContain("15 January 2027");
    expect(drafted.json.campaign.bodyMarkdownByLocale["en-US"]).toContain(
      "Annex 2 lists the new sub-processor.",
    );
    expect(
      (await call("POST", `${A}/campaigns/draft-from-resource`, { resourceId: n("f0", 9) })).status,
    ).toBe(404);
    expect((await call("DELETE", `${A}/campaigns/${drafted.json.campaign.id}`)).status).toBe(204);
  });

  test("a flow enrols only what happens after it is switched on, and sends each step once", async () => {
    as = staffB;
    const { flows } = (await call("GET", `${A}/flows`)).json;
    const flow = flows.find((f: { slug: string }) => f.slug === "data-room-follow-up");
    expect(flow).toMatchObject({
      active: false,
      activatedAt: null,
      quietHoursTz: "Europe/Amsterdam",
    });

    // Read only: who it would reach if it had been on for sixty days.
    const dry = await call("POST", `${A}/flows/${flow.id}/dry-run`, { lookbackDays: 60 });
    expect(dry.json.candidates.map((c: { recipientEmail: string }) => c.recipientEmail)).toEqual([
      "inkoop@utrecht.test",
    ]);
    expect(await count("email_flow_enrollment")).toBe(0);

    expect(
      (await call("PATCH", `${A}/flows/${flow.id}`, { stopConditions: ["session_cancelled"] }))
        .status,
    ).toBe(422);
    expect(
      (await call("PATCH", `${A}/flows/${flow.id}`, { quietHoursTz: "Mars/Olympus" })).status,
    ).toBe(422);
    const on = await call("PATCH", `${A}/flows/${flow.id}`, { active: true });
    expect(on.json.flow).toMatchObject({ active: true, activatedAt: now.toISOString() });

    // The contact invited last month is not picked up: no backfill.
    await engine.runCommunicationsTick(ctx());
    expect(await count("email_flow_enrollment")).toBe(0);

    // Two people invited after the switch; one takes the invitation up before the follow-up
    // is due.
    now = new Date(TUESDAY.getTime() + 3_600_000);
    const invite = (i: number, email: string) =>
      db()
        .insert(schema.account_room_person)
        .values({
          id: n("c0", i),
          orgId: ORG_PAID,
          email,
          name: email,
          labels: ["go_ahead"],
          accessGrantedAt: now,
          createdAt: now,
        });
    await invite(2, "wethouder@utrecht.test");
    await invite(3, "griffier@utrecht.test");
    expect((await engine.runCommunicationsTick(ctx())).enrolled).toBe(2);
    expect((await engine.runCommunicationsTick(ctx())).enrolled).toBe(0);
    // Accepting makes them a member of the organisation: from then on their access counts.
    const griffier = person(30, "griffier@utrecht.test", "Griet Griffier");
    await addMember(griffier, ORG_PAID);

    // Three days later the step is due: an alert to the account owner, naming the contact.
    const mark = memory.sent.length;
    now = new Date(now.getTime() + 73 * 3_600_000);
    await engine.runCommunicationsTick(ctx());
    const alerts = memory.sent.slice(mark);
    expect(alerts.map((m) => [m.to, m.stream, m.subject])).toEqual([
      [STAFF_A.email, "transactional", "Room invite unopened for 3 days: Gemeente Utrecht"],
    ]);
    expect(alerts[0]?.text).toContain("wethouder@utrecht.test has not opened");
    expect(alerts[0]?.headers).toBeUndefined();
    const enrolments = (await call("GET", `${A}/flows/${flow.id}/enrollments`)).json.enrollments;
    expect(
      enrolments
        .map((e: { recipientEmail: string; status: string; stoppedReason: string | null }) => [
          e.recipientEmail,
          e.status,
          e.stoppedReason,
        ])
        .sort(),
    ).toEqual([
      ["griffier@utrecht.test", "stopped", "room_access_granted"],
      ["wethouder@utrecht.test", "completed", null],
    ]);
    // Run again and again: no second alert.
    await engine.runCommunicationsTick(ctx());
    await engine.runCommunicationsTick(ctx());
    expect(memory.sent.length).toBe(mark + 1);
    expect((await call("GET", `${A}/flows/${flow.id}`)).json.flow.stats).toMatchObject({
      activeEnrollments: 0,
      sentLast30d: 1,
    });
    expect((await call("PATCH", `${A}/flows/${flow.id}`, { active: false })).json.flow.active).toBe(
      false,
    );
    // The organisation's members are again the ones the tests after this one count.
    await db()
      .delete(schema.org_membership)
      .where(sql`${schema.org_membership.user_id} = ${griffier.app}`);
    now = TUESDAY;
  });

  test("a won deal starts the rollout flow when the deal service won it, never because its row is new or changed", async () => {
    const ORG = n("b0", 5);
    const owner = person(31, "els@zwolle.test", "Els Hof");
    await db()
      .insert(schema.org)
      .values({ id: ORG, name: "Gemeente Zwolle", account_stage: "customer" });
    await addMember(owner, ORG, "owner");
    as = staffB;
    const { flows } = (await call("GET", `${A}/flows`)).json;
    const flow = flows.find((f: { slug: string }) => f.slug === "offer-signed-rollout");
    const enrolments = () =>
      rows<{ trigger_entity_id: string; recipient_email: string; status: string }>(
        sql`select trigger_entity_id, recipient_email, status from email_flow_enrollment
          where flow_id = ${flow.id}::uuid order by enrolled_at, trigger_entity_id`,
      );
    const dryRun = async () =>
      (
        await call("POST", `${A}/flows/${flow.id}/dry-run`, { lookbackDays: 60 })
      ).json.candidates.map((c: { triggerEntityId: string; recipientEmail: string }) => [
        c.triggerEntityId,
        c.recipientEmail,
      ]);
    /** A won deal as a row in the table: what an import writes, with the dates it is given. */
    const wonDeal = (i: number, at: Date) =>
      db()
        .insert(schema.account_deal)
        .values({
          id: n("de", i),
          orgId: ORG,
          name: `Jaarplan ${i}`,
          stage: "won",
          expectedValueCents: 1_200_000,
          createdAt: at,
          updatedAt: at,
        });
    /** What the deal service adds when a deal enters won (accounts/src/crm-deals-storage.ts). */
    const wonInTheApp = (i: number, at: Date) =>
      db()
        .insert(schema.account_event)
        .values({
          id: n("ee", i),
          orgId: ORG,
          actorKind: "staff",
          actorUserId: STAFF_A.id,
          type: "deal.won",
          subjectType: "deal",
          subjectId: n("de", i),
          detail: { from: "negotiation" },
          createdAt: at,
        });
    const offerSignedStops = async (enrolledAt: Date) =>
      (
        await store.stopFacts(
          db(),
          { orgId: ORG, triggerEntityId: "plan:none", enrolledAt },
          now.toISOString(),
        )
      ).has("offer_signed");

    try {
      // Before the flow is on: two deals won years ago, loaded with their own dates, and one
      // deal won in the app last week.
      await wonDeal(1, new Date("2024-03-15T09:00:00Z"));
      await wonDeal(2, new Date("2025-06-01T09:00:00Z"));
      const lastWeek = new Date(TUESDAY.getTime() - 7 * 86_400_000);
      await wonDeal(3, lastWeek);
      await wonInTheApp(3, lastWeek);

      now = new Date(TUESDAY.getTime() + 2 * 3_600_000);
      const switchedOn = now;
      const on = await call("PATCH", `${A}/flows/${flow.id}`, { active: true });
      expect(on.json.flow).toMatchObject({ active: true, activatedAt: now.toISOString() });

      // While it is on, the worst a load can do: won deals stamped with the moment of the load,
      // and the old ones rewritten in every column, their stage set to won once more.
      now = new Date(now.getTime() + 3_600_000);
      await wonDeal(4, now);
      await wonDeal(5, now);
      await db().execute(sql`
        update account_deal
        set name = name || ' (verlengd)', expected_value_cents = 1300000, stage = 'won',
          notes = 'Edited after the load', updated_at = ${now.toISOString()}::timestamptz
        where id in (${n("de", 1)}::uuid, ${n("de", 2)}::uuid)`);
      expect((await engine.runCommunicationsTick(ctx())).enrolled).toBe(0);
      expect(await enrolments()).toEqual([]);
      // Read back over sixty days, only the deal won in the app is named: the time that counts
      // is when the deal service said it was won, and last week is before the switch.
      expect(await dryRun()).toEqual([[n("de", 3), owner.email]]);
      // The renewal flow stops on "offer signed" by the same reading: an edit is no signature.
      expect(await offerSignedStops(switchedOn)).toBe(false);

      // A deal won in the app now is what the flow is for.
      now = new Date(now.getTime() + 3_600_000);
      await wonDeal(6, new Date("2026-10-01T09:00:00Z"));
      await wonInTheApp(6, now);
      expect((await engine.runCommunicationsTick(ctx())).enrolled).toBe(1);
      expect((await engine.runCommunicationsTick(ctx())).enrolled).toBe(0);
      expect(await enrolments()).toEqual([
        { trigger_entity_id: n("de", 6), recipient_email: owner.email, status: "active" },
      ]);
      expect(await offerSignedStops(switchedOn)).toBe(true);

      // A day later its first email leaves: one, about that deal, and none about the others.
      const mark = memory.sent.length;
      now = new Date(now.getTime() + 25 * 3_600_000);
      await db().execute(sql`
        update account_deal set notes = 'Edited again', updated_at = ${now.toISOString()}::timestamptz
        where org_id = ${ORG}::uuid`);
      await engine.runCommunicationsTick(ctx());
      await engine.runCommunicationsTick(ctx());
      expect(memory.sent.slice(mark).map((m) => [m.to, m.subject])).toEqual([
        [owner.email, "Next steps for rolling out dembrane at Gemeente Zwolle"],
      ]);
      expect((await enrolments()).map((e) => e.trigger_entity_id)).toEqual([n("de", 6)]);
    } finally {
      // Left as the tests after this one expect, also when this one fails: the flow off, no
      // deals, the organisation gone.
      as = staffB;
      await call("PATCH", `${A}/flows/${flow.id}`, { active: false });
      await db().execute(sql`delete from account_deal where org_id = ${ORG}::uuid`);
      await db().execute(sql`update org set deleted_at = now() where id = ${ORG}::uuid`);
      now = TUESDAY;
    }
  });

  test("a contact nobody invited is in no data room audience and starts no room flow", async () => {
    const ORG = n("b0", 6);
    const admin = person(32, "ada@drenthe.test", "Ada Admin");
    const member = person(33, "mees@drenthe.test", "Mees Member");
    await db()
      .insert(schema.org)
      .values({ id: ORG, name: "Provincie Drenthe", account_stage: "customer" });
    await addMember(admin, ORG, "admin");
    await addMember(member, ORG, "member");
    await db()
      .insert(schema.billing_account)
      .values({
        id: n("ba", 6),
        org_id: ORG,
        tier: "changemaker",
        status: "active",
        account_manager_id: STAFF_A.app,
      });
    const longAgo = new Date("2025-02-01T09:00:00Z");
    const roomRow = (
      i: number,
      email: string,
      extra: Partial<typeof schema.account_room_person.$inferInsert>,
    ) =>
      db()
        .insert(schema.account_room_person)
        .values({ id: n("c0", i), orgId: ORG, email, name: email, ...extra });
    // In the room by her role: an admin, whose row only says what she does.
    await roomRow(11, admin.email, {
      appUserId: admin.app,
      labels: ["privacy_ai"],
      createdAt: longAgo,
      updatedAt: longAgo,
    });
    // A plain member someone labelled: in the organisation, not in the room.
    await roomRow(12, member.email, {
      appUserId: member.app,
      labels: ["it_security"],
      createdAt: longAgo,
      updatedAt: longAgo,
    });
    // A contact carried over from a CRM: a name and an address, no account, no invitation.
    await roomRow(13, "crm@drenthe.test", { createdAt: longAgo, updatedAt: longAgo });
    // Invited to the room last year.
    await roomRow(14, "inkoop@drenthe.test", {
      labels: ["it_security"],
      accessGrantedAt: longAgo,
      createdAt: longAgo,
      updatedAt: longAgo,
    });

    as = staffB;
    const { flows } = (await call("GET", `${A}/flows`)).json;
    const flow = flows.find((f: { slug: string }) => f.slug === "data-room-follow-up");
    try {
      // A service notice asks no consent: whoever is in the audience gets it.
      as = staffA;
      const reached = async (audienceFilter: Record<string, unknown>) => {
        const res = await call("POST", `${A}/audience/preview`, {
          messageClass: "service",
          audienceFilter: { orgIds: [ORG], ...audienceFilter },
        });
        expect(res.status).toBe(200);
        return (res.json.sampleRecipients as { email: string; source: string }[])
          .map((r) => `${r.email} as ${r.source}`)
          .sort();
      };
      const ADA = "ada@drenthe.test as account_room_person";
      const INKOOP = "inkoop@drenthe.test as account_room_person";
      expect(await reached({ base: "room_people" })).toEqual([ADA, INKOOP]);
      expect(await reached({ base: "both" })).toEqual([
        "ada@drenthe.test as org_membership",
        INKOOP,
        "mees@drenthe.test as org_membership",
      ]);
      // By what people do in the room: the admin in by role keeps her label, and a label on
      // someone who is not in the room selects nobody.
      expect(await reached({ base: "room_people", roomLabels: ["privacy_ai"] })).toEqual([ADA]);
      expect(await reached({ base: "room_people", roomLabels: ["it_security"] })).toEqual([INKOOP]);

      // Sent for real, the notice reaches the two people in the room and nobody else.
      const notice = await approved("Maintenance in the data room", {
        messageClass: "service",
        topic: null,
        audienceFilter: { base: "room_people", orgIds: [ORG] },
      });
      const sentMark = memory.sent.length;
      as = staffA;
      expect((await call("POST", `${A}/campaigns/${notice}/send`, {})).status).toBe(200);
      expect(
        memory.sent
          .slice(sentMark)
          .map((m) => m.to)
          .sort(),
      ).toEqual(["ada@drenthe.test", "inkoop@drenthe.test"]);

      as = staffB;
      const enrolled = () =>
        rows<{ recipient_email: string; status: string }>(
          sql`select recipient_email, status from email_flow_enrollment
            where flow_id = ${flow.id}::uuid and org_id = ${ORG}::uuid order by recipient_email`,
        );
      now = new Date(TUESDAY.getTime() + 2 * 3_600_000);
      expect(
        (await call("PATCH", `${A}/flows/${flow.id}`, { active: true })).json.flow.active,
      ).toBe(true);

      // While the flow is on, the worst a load can do: contacts stamped with the moment of the
      // load, one typed in by staff with what they do, and an old contact rewritten.
      now = new Date(now.getTime() + 3_600_000);
      await roomRow(15, "nieuw@drenthe.test", { createdAt: now, updatedAt: now });
      await roomRow(16, "griffie@drenthe.test", {
        labels: ["go_ahead"],
        invitedBy: STAFF_A.app,
        createdAt: now,
        updatedAt: now,
      });
      await db().execute(sql`
        update account_room_person
        set name = 'Carried Over', labels = '{rollout}', updated_at = ${now.toISOString()}::timestamptz
        where id = ${n("c0", 13)}::uuid`);
      expect((await engine.runCommunicationsTick(ctx())).enrolled).toBe(0);
      expect(await enrolled()).toEqual([]);
      const dry = await call("POST", `${A}/flows/${flow.id}/dry-run`, { lookbackDays: 60 });
      expect(
        dry.json.candidates.filter((c: { orgName: string }) => c.orgName === "Provincie Drenthe"),
      ).toEqual([]);
      as = staffA;
      expect(await reached({ base: "room_people" })).toEqual([ADA, INKOOP]);
      expect(await reached({ base: "room_people", roomLabels: ["go_ahead", "rollout"] })).toEqual(
        [],
      );

      // An invitation is what the flow is for: someone new, and the carried-over contact once
      // an admin invites them for real. It counts from the invitation, not from the row.
      now = new Date(now.getTime() + 3_600_000);
      await roomRow(17, "wethouder@drenthe.test", {
        labels: ["go_ahead"],
        accessGrantedAt: now,
        invitedBy: admin.app,
        createdAt: now,
        updatedAt: now,
      });
      await db().execute(sql`
        update account_room_person
        set access_granted_at = ${now.toISOString()}::timestamptz, invited_by = ${admin.app}::uuid
        where id = ${n("c0", 13)}::uuid`);
      expect((await engine.runCommunicationsTick(ctx())).enrolled).toBe(2);
      expect(await enrolled()).toEqual([
        { recipient_email: "crm@drenthe.test", status: "active" },
        { recipient_email: "wethouder@drenthe.test", status: "active" },
      ]);
      expect(await reached({ base: "room_people" })).toEqual([
        ADA,
        "crm@drenthe.test as account_room_person",
        INKOOP,
        "wethouder@drenthe.test as account_room_person",
      ]);

      // Three days on, the account owner hears about the two invitations and about nobody else.
      const alertMark = memory.sent.length;
      now = new Date(now.getTime() + 73 * 3_600_000);
      await engine.runCommunicationsTick(ctx());
      const alerts = memory.sent.slice(alertMark);
      expect(alerts.map((m) => m.to)).toEqual([STAFF_A.email, STAFF_A.email]);
      const said = alerts.map((m) => m.text).join("\n");
      expect(said).toContain("crm@drenthe.test has not opened");
      expect(said).toContain("wethouder@drenthe.test has not opened");
      expect(said).not.toMatch(/nieuw@|griffie@|mees@/);
    } finally {
      // Left as the tests after this one expect, also when this one fails: the flow off, no
      // room rows, the organisation gone.
      as = staffB;
      await call("PATCH", `${A}/flows/${flow.id}`, { active: false });
      await db().execute(sql`delete from account_room_person where org_id = ${ORG}::uuid`);
      await db().execute(sql`update org set deleted_at = now() where id = ${ORG}::uuid`);
      now = TUESDAY;
    }
  });

  test("the legal trigger drafts a campaign and never sends one", async () => {
    as = staffB;
    const { flows } = (await call("GET", `${A}/flows`)).json;
    const legal = flows.find((f: { slug: string }) => f.slug === "legal-resource-published");
    await call("PATCH", `${A}/flows/${legal.id}`, { active: true });
    const mark = memory.sent.length;
    const before = await count("email_campaign");
    // Published after the switch.
    await db()
      .insert(schema.resource_version)
      .values({
        id: n("f1", 2),
        resourceId: RESOURCE,
        locale: "en",
        version: "3.2",
        title: "Data Processing Agreement",
        bodyMarkdown: "# DPA",
        renderedHtml: "<h1>DPA</h1>",
        sha256: "1".repeat(64),
        publishedAt: new Date(now.getTime() + 60_000),
      });
    now = new Date(now.getTime() + 120_000);
    await engine.runCommunicationsTick(ctx());
    await engine.runCommunicationsTick(ctx());
    expect(await count("email_campaign")).toBe(before + 1);
    const [draft] = await rows<Record<string, unknown>>(
      sql`select status, message_class, created_by from email_campaign where linked_resource_version_id = ${n("f1", 2)}::uuid`,
    );
    expect(draft).toEqual({
      status: "draft",
      message_class: "service",
      created_by: engine.SYSTEM_AUTHOR,
    });
    expect(memory.sent.length).toBe(mark);
    await call("PATCH", `${A}/flows/${legal.id}`, { active: false });
    now = TUESDAY;
  });

  test("the demo seed adds its rows once and sends nothing", async () => {
    const mark = memory.sent.length;
    const first = await seedCommunicationsDemo(db(), { hmacKey: HMAC_KEY, now });
    const counts = async () =>
      Promise.all(
        [
          "email_campaign",
          "email_send",
          "email_consent_event",
          "email_subscription",
          "email_suppression",
          "email_flow_enrollment",
          "email_consent_wording",
          "staff_proposal",
        ].map(count),
      );
    const after = await counts();
    const second = await seedCommunicationsDemo(db(), { hmacKey: HMAC_KEY, now });
    expect(await counts()).toEqual(after);
    expect(first.join("\n")).toContain("pending approval: Project templates are here");
    expect(second.join("\n")).toContain("consent events: 0 new");
    expect(second.join("\n")).toContain("enrolments: 0 new, flow sends: 0 new");
    expect(memory.sent.length).toBe(mark);
    const seeded = await rows<{ title: string; status: string }>(
      sql`select title, status from email_campaign where title in ('Project templates are here', 'Release update: December 2026', 'Quarterly product update, Q4 2026') order by title`,
    );
    expect(seeded.map((s) => s.status)).toEqual(["pending_approval", "sent", "scheduled"]);
    // The seeded request is a real one: its author (the first staff member by address)
    // cannot approve it, the other one can.
    const [pending] = await rows<{ id: string }>(
      sql`select id from email_campaign where title = 'Project templates are here'`,
    );
    const approve = () =>
      call("POST", `${A}/campaigns/${pending?.id}/approve`, { decision: "approve" });
    as = staffB;
    expect((await approve()).status).toBe(403);
    as = staffA;
    expect((await approve()).json.campaign).toMatchObject({
      status: "approved",
      approvedBy: STAFF_A.id,
    });
  });

  test("a saved view chooses the audience by its stage, role, language and search rules", async () => {
    // An organisation of its own, in a stage nothing else here is in.
    const ORG_VIEW = n("b0", 9);
    const owner = person(21, "dijkgraaf@rijnland.test", "Dirk Dijkgraaf");
    const member = person(22, "els@rijnland.test", "Els Elzinga");
    await db()
      .insert(schema.org)
      .values({ id: ORG_VIEW, name: "Waterschap Rijnland", account_stage: "churned" });
    await addMember(owner, ORG_VIEW, "owner");
    await addMember(member, ORG_VIEW, "member");
    await db()
      .update(schema.directus_users)
      .set({ language: "nl-NL" })
      .where(sql`${schema.directus_users.id} = ${member.id}`);
    const view = async (i: number, state: Record<string, unknown>) => {
      const id = n("5a", i);
      await db()
        .insert(schema.staff_saved_view)
        .values({
          id,
          objectKey: "organisation",
          name: `View ${i}`,
          state,
          ownerStaffUserId: STAFF_A.id,
        });
      return id;
    };
    as = staffA;
    const service = { messageClass: "service", audienceFilter: { base: "org_members" } };
    const reached = async (savedViewId: string) => {
      const res = await call("POST", `${A}/audience/preview`, { ...service, savedViewId });
      expect(res.status).toBe(200);
      return (res.json.sampleRecipients as { email: string }[]).map((r) => r.email).sort();
    };
    const both = [owner.email, member.email].sort();

    const churned = await view(1, {
      filters: [{ field: "stage", operator: "eq", value: "churned" }],
    });
    expect(await reached(churned)).toEqual(both);
    const owners = await view(6, {
      filters: [
        { field: "segment", operator: "eq", value: "churned" },
        { field: "role", operator: "eq", value: "owner" },
      ],
    });
    const checked = await call("POST", `${A}/audience/preview`, {
      ...service,
      savedViewId: owners,
    });
    expect(checked.json.appliedFilter).toEqual({
      base: "org_members",
      orgStages: ["churned"],
      orgRoles: ["owner"],
    });
    expect(checked.json.eligibleCount).toBe(1);
    for (const audienceFilter of [
      { base: "room_people" },
      { base: "both" },
      { base: "training_attendees" },
      { base: "org_members", includeGovernanceContacts: true },
    ]) {
      const input = { ...service, savedViewId: owners, audienceFilter };
      const rejected = await call("POST", `${A}/audience/preview`, input);
      expect(rejected.status).toBe(422);
      expect(rejected.json.detail).toContain("organisation role");
      expect(
        (
          await call(
            "POST",
            `${A}/campaigns`,
            productCampaign("Blocked", { ...input, topic: null }),
          )
        ).status,
      ).toBe(422);
    }
    expect(await reached(await view(2, { q: "rijnland" }))).toEqual(both);
    expect(
      await reached(
        await view(3, {
          search: "Rijnland",
          filters: [{ field: "role", op: "in", value: ["owner"] }],
        }),
      ),
    ).toEqual([owner.email]);
    expect(
      await reached(
        await view(4, {
          filters: [
            { field: "stage", operator: "eq", value: "churned" },
            { field: "language", operator: "eq", value: "nl" },
          ],
        }),
      ),
    ).toEqual([member.email]);
    // Without a view the same filter reaches everyone else too.
    const everyone = await call("POST", `${A}/audience/preview`, service);
    expect(everyone.json.eligibleCount).toBeGreaterThan(2);

    // A rule the audience cannot follow refuses the view and names the rule.
    const unsupported = await call("POST", `${A}/audience/preview`, {
      ...service,
      savedViewId: await view(5, {
        filters: [
          { field: "stage", operator: "eq", value: "churned" },
          { field: "is_customer", op: "eq", value: true },
        ],
      }),
    });
    expect(unsupported.status).toBe(422);
    expect(unsupported.json.detail).toContain("is_customer eq");
    const gone = await call("POST", `${A}/audience/preview`, {
      ...service,
      savedViewId: n("5a", 99),
    });
    expect(gone.status).toBe(422);
    expect(gone.json.detail).toContain("no longer exists");

    // A campaign carries the view's rules in its own filter from the moment it is saved.
    const created = await call(
      "POST",
      `${A}/campaigns`,
      productCampaign("To the churned", { ...service, topic: null, savedViewId: churned }),
    );
    expect(created.status).toBe(201);
    const id = created.json.campaign.id as string;
    expect(created.json.campaign).toMatchObject({
      savedViewId: churned,
      audienceFilter: { base: "org_members", orgStages: ["churned"] },
    });
    const refused = await call(
      "POST",
      `${A}/campaigns`,
      productCampaign("Refused", { ...service, topic: null, savedViewId: n("5a", 5) }),
    );
    expect(refused.status).toBe(422);

    // The view is edited afterwards: the campaign stays where it was saved...
    const setView = (state: Record<string, unknown>) =>
      db()
        .update(schema.staff_saved_view)
        .set({ state })
        .where(sql`${schema.staff_saved_view.id} = ${churned}`);
    await setView({
      filters: [
        { field: "stage", operator: "eq", value: "churned" },
        { field: "role", operator: "eq", value: "owner" },
      ],
    });
    expect((await call("GET", `${A}/campaigns/${id}`)).json.campaign.audienceFilter).toEqual({
      base: "org_members",
      orgStages: ["churned"],
    });
    // A second campaign, saved while the view asks for owners only.
    const narrow = await call(
      "POST",
      `${A}/campaigns`,
      productCampaign("To the churned owners", { ...service, topic: null, savedViewId: churned }),
    );
    expect(narrow.json.campaign.audienceFilter).toEqual({
      base: "org_members",
      orgStages: ["churned"],
      orgRoles: ["owner"],
    });
    // ...and asking for approval takes the view as it stands then, for the approver to see.
    const asked = await call("POST", `${A}/campaigns/${id}/request-approval`, {});
    expect(asked.status).toBe(200);
    expect(asked.json.campaign).toMatchObject({
      status: "pending_approval",
      recipientCount: 1,
      audienceFilter: { base: "org_members", orgStages: ["churned"], orgRoles: ["owner"] },
    });
    // The view drops its role rule: asking approval for the second campaign follows the
    // view as it is, with nothing left over from the save, and counts what the view shows.
    await setView({ filters: [{ field: "stage", operator: "eq", value: "churned" }] });
    const loosened = await call(
      "POST",
      `${A}/campaigns/${narrow.json.campaign.id}/request-approval`,
      {},
    );
    expect(loosened.status).toBe(200);
    expect(loosened.json.campaign.audienceFilter).toEqual({
      base: "org_members",
      orgStages: ["churned"],
    });
    expect(loosened.json.campaign.recipientCount).toBe(2);
    // A rule set by hand under a view gives way to the view too.
    const byHand = await call("POST", `${A}/audience/preview`, {
      messageClass: "service",
      audienceFilter: { base: "org_members", orgRoles: ["owner"], search: "utrecht" },
      savedViewId: churned,
    });
    expect(byHand.json.eligibleCount).toBe(2);

    // Widening the view after that moves nothing: what was approved is what is sent.
    await setView({ filters: [] });
    as = staffB;
    expect(
      (await call("POST", `${A}/campaigns/${id}/approve`, { decision: "approve" })).status,
    ).toBe(200);
    const mark = memory.sent.length;
    as = staffA;
    expect((await call("POST", `${A}/campaigns/${id}/send`, {})).status).toBe(200);
    expect(memory.sent.slice(mark).map((m) => m.to)).toEqual([owner.email]);
  });

  // ── opting out only, erasure, replays, limits and whose view it is ─────────

  const NONE = {
    product_updates: false,
    onboarding_tips: false,
    usage_reviews: false,
    events_and_community: false,
  };
  const ALL_ON = {
    product_updates: true,
    onboarding_tips: true,
    usage_reviews: true,
    events_and_community: true,
  };
  const signedIn = (p: ReturnType<typeof person>): Signed => ({
    appUserId: p.app,
    directusUserId: p.id,
    isStaff: false,
  });
  const ledgerOf = (email: string) =>
    rows<{ topic: string; action: string; source: string }>(
      sql`select topic, action, source from email_consent_event where email_hash = ${hash(email)} order by created_at, id`,
    );
  const suppressionOf = (email: string) =>
    rows<{ reason: string }>(
      sql`select reason from email_suppression where email_hash = ${hash(email)}`,
    );
  const W = "/api/v2/webhooks/mail/events";
  const sign = (text: string) => createHmac("sha256", WEBHOOK_SECRET).update(text).digest("hex");
  /** The provider's events, signed as its relay signs them. */
  const report = (events: unknown) => {
    const raw = JSON.stringify(events);
    return call("POST", W, undefined, {
      raw,
      headers: { "content-type": "application/json", "x-mail-webhook-signature": sign(raw) },
    });
  };
  /** An email that was sent to someone: what a link in it, or an event about it, points at. */
  const sentEmail = (id: string, email: string, topic: string, messageId: string) =>
    db()
      .insert(schema.email_send)
      .values({
        id,
        idempotencyKey: `review:${id}`,
        recipientEmail: email,
        emailHash: hash(email),
        messageClass: topic === "events_and_community" ? "marketing" : "product",
        topic,
        locale: "en-US",
        subject: "A note",
        status: "sent",
        provider: "sendgrid",
        providerMessageId: messageId,
        sentAt: now,
      });

  test("an unsubscribe link only ever switches email off", async () => {
    const reader = person(50, "noortje@utrecht.test", "Noortje Bos");
    await addMember(reader, ORG_PAID);
    as = null;
    const token = createUnsubscribeToken(UNSUBSCRIBE_SECRET, {
      email: reader.email,
      topic: "product_updates",
      now,
    });
    const U = `/api/v2/public/email/unsubscribe/${token}`;

    // Whoever holds the link asks for every topic to be switched on. None is: the answer is
    // where she stood already, and nothing is written.
    const forged = await call("POST", U, { mode: "custom", topics: ALL_ON });
    expect(forged.status).toBe(200);
    expect(forged.json).toEqual({
      ok: true,
      globallyUnsubscribed: false,
      topics: { ...ALL_ON, events_and_community: false },
    });
    expect(await ledgerOf(reader.email)).toEqual([]);
    expect(
      await rows(sql`select 1 from email_subscription where email_lower = ${reader.email}`),
    ).toEqual([]);

    // Off and on in one request: what is switched off is taken, what is switched on left out.
    const mixed = await call("POST", U, {
      mode: "custom",
      topics: { onboarding_tips: false, events_and_community: true },
    });
    expect(mixed.json.topics).toEqual({
      ...ALL_ON,
      onboarding_tips: false,
      events_and_community: false,
    });
    expect(await ledgerOf(reader.email)).toEqual([
      { topic: "onboarding_tips", action: "opt_out", source: "unsubscribe_page" },
    ]);

    // She unsubscribes from everything in her own settings.
    as = signedIn(reader);
    await call("PATCH", "/api/v2/me/email-preferences", { unsubscribeAllOptional: true });
    expect(await suppressionOf(reader.email)).toEqual([{ reason: "unsubscribe_all" }]);
    const lines = (await ledgerOf(reader.email)).length;

    // The link does not lift that, by any way it can be posted to.
    as = null;
    for (const body of [{ mode: "custom", topics: ALL_ON }, { mode: "topic" }, { mode: "all" }]) {
      const res = await call("POST", U, body);
      expect([body.mode, res.json]).toEqual([
        body.mode,
        { ok: true, globallyUnsubscribed: true, topics: NONE },
      ]);
    }
    await call("POST", U, undefined, { raw: "List-Unsubscribe=One-Click" });
    expect(await suppressionOf(reader.email)).toEqual([{ reason: "unsubscribe_all" }]);
    expect(await ledgerOf(reader.email)).toHaveLength(lines);
    // Nor does anything else that is not her, signed in: the rule is the engine's own.
    for (const source of ["unsubscribe_page", "provider_unsubscribe", "rfc8058_one_click"])
      expect(
        await engine.applyPreferences(ctx(), reader.email, { topics: ALL_ON }, { source }),
      ).toEqual({ erased: false });
    expect(await suppressionOf(reader.email)).toEqual([{ reason: "unsubscribe_all" }]);
    expect((await ledgerOf(reader.email)).filter((l) => l.action === "opt_in")).toEqual([]);

    // Signed in, she switches one topic back on: that lifts it, under the words she agreed to.
    as = signedIn(reader);
    const back = await call("PATCH", "/api/v2/me/email-preferences", {
      topics: { product_updates: true },
    });
    expect(back.json.globallySuppressed).toBe(false);
    expect(await suppressionOf(reader.email)).toEqual([]);
    expect(
      await rows(
        sql`select topic, source, wording_version from email_consent_event where email_hash = ${hash(reader.email)} and action = 'opt_in'`,
      ),
    ).toEqual([
      {
        topic: "product_updates",
        source: "account_settings",
        wording_version: "explicit_opt_in_product_v1",
      },
    ]);

    // A complaint is not the link's to lift either.
    as = staffB;
    expect(
      (await call("POST", `${A}/suppressions`, { email: reader.email, reason: "complaint" }))
        .status,
    ).toBe(201);
    as = null;
    const after = await call("POST", U, { mode: "custom", topics: ALL_ON });
    expect(after.json).toEqual({ ok: true, globallyUnsubscribed: true, topics: NONE });
    expect(await suppressionOf(reader.email)).toEqual([{ reason: "complaint" }]);
  });

  test("an erased address is never written back, by an old link or a late event", async () => {
    const gone = person(51, "evi@utrecht.test", "Evi Rased");
    await addMember(gone, ORG_PAID);
    // An email she was sent, with the unsubscribe link that came in it: good for a year.
    const sendId = n("5e", 51);
    await sentEmail(sendId, gone.email, "product_updates", "msg-erased-1");
    const token = createUnsubscribeToken(UNSUBSCRIBE_SECRET, {
      email: gone.email,
      topic: "product_updates",
      sendId,
      now,
    });
    const U = `/api/v2/public/email/unsubscribe/${token}`;
    await privacyStorage(db(), { emailHmacKey: HMAC_KEY }).erase({
      id: gone.id,
      appId: gone.app,
      email: gone.email,
      role: null,
    });
    expect(await suppressionOf(gone.email)).toEqual([{ reason: "erasure" }]);
    const tables = [
      "email_consent_event",
      "email_subscription",
      "email_suppression",
      "email_send",
    ] as const;
    const snapshot = async () => Promise.all(tables.map(count));
    const before = await snapshot();

    // The link is opened: it says the address is gone, and reads nothing but the hash.
    as = null;
    const from = database.log.length;
    const opened = await call("GET", U);
    expect(opened.status).toBe(200);
    expect(opened.json).toEqual({
      valid: true,
      alreadyErased: true,
      maskedEmail: "e***@utrecht.test",
      targetTopic: "product_updates",
      globallyUnsubscribed: true,
      topics: NONE,
      locale: "en-US",
    });
    const statements = database.log.slice(from).map((q) => q.q.trim().toLowerCase());
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain("email_suppression");

    // Posted to, by a mail client or from the page: the same answer, and nothing written.
    const posts: [unknown, { raw?: string; headers?: Record<string, string> }][] = [
      [undefined, { raw: "List-Unsubscribe=One-Click", headers: { "user-agent": "Mail/16" } }],
      [{ mode: "all" }, { headers: { "user-agent": "Browser/1" } }],
      [{ mode: "topic" }, {}],
      [{ mode: "custom", topics: { ...NONE, events_and_community: true } }, {}],
    ];
    for (const [body, init] of posts) {
      const res = await call("POST", U, body, init);
      expect(res.status).toBe(200);
      expect(res.json).toEqual({
        ok: true,
        alreadyErased: true,
        globallyUnsubscribed: true,
        topics: NONE,
      });
    }
    // A provider's unsubscribe for the email she was sent arrives after the erasure.
    const late = await report([{ type: "unsubscribe", send_id: sendId, event_id: "ev-late-1" }]);
    expect(late.json).toEqual({ processed: 1, pausedCampaignIds: [] });
    // And the engine itself, whoever asks and whatever they say they are.
    expect(
      await engine.applyPreferences(
        ctx(),
        gone.email,
        { topics: ALL_ON },
        {
          source: "account_settings",
          signedIn: true,
          ipAddress: "203.0.113.9",
          userAgent: "Browser/1",
        },
      ),
    ).toEqual({ erased: true });
    expect(
      await engine.applyPreferences(ctx(), gone.email, { all: true }, { source: "x" }),
    ).toEqual({ erased: true });

    expect(await snapshot()).toEqual(before);
    // Not her address, not an IP, not a browser, in any table: only the hash is left.
    for (const [table, column] of [
      ["email_consent_event", "email"],
      ["email_subscription", "email_lower"],
      ["email_send", "recipient_email"],
    ] as const)
      expect(
        await rows(
          sql`select 1 from ${sql.identifier(table)} where ${sql.identifier(column)} ilike ${`%${gone.email}%`}`,
        ),
      ).toEqual([]);
    expect(
      await rows(
        sql`select 1 from email_consent_event where email_hash = ${hash(gone.email)} and (email is not null or ip_address is not null or user_agent is not null or app_user_id is not null)`,
      ),
    ).toEqual([]);
  });

  test("an erasure leaves the hash behind where only the hash key is configured", async () => {
    // EMAIL_SUPPRESSION_HMAC_KEY is set and MAIL_UNSUBSCRIBE_SECRET is not: campaigns are
    // closed, and an erasure must still put the address's hash on the suppression list.
    const key = "only-the-hash-key-is-configured-0123";
    expect(engine.communicationsSecrets("production", { suppressionHmacKey: key })).toBeNull();
    const privacy = privacyStorage(db(), {
      emailHmacKey: engine.suppressionHmacKey("production", key),
    });
    const who = person(55, "alleen@prospect.test", "Al Leen");
    await addMember(who, ORG_FREE);
    await privacy.erase({ id: who.id, appId: who.app, email: who.email, role: null });
    expect(
      await rows(
        sql`select reason from email_suppression where email_hash = ${hmacEmail(key, who.email)}`,
      ),
    ).toEqual([{ reason: "erasure" }]);
  });

  test("an urgent self-approval takes a person and a reason; a flow's changes are on the trail", async () => {
    as = staffA;
    const created = await call("POST", `${A}/campaigns`, {
      title: "Outage notice",
      messageClass: "service",
      subjectByLocale: { "en-US": "An outage at {{org_name}}" },
      bodyMarkdownByLocale: { "en-US": "We are looking into it." },
      audienceFilter: { base: "org_members", orgRoles: ["owner"] },
    });
    const id = created.json.campaign.id as string;
    await call("POST", `${A}/campaigns/${id}/request-approval`, {});
    const approve = (urgentSelfApprovalReason: string) =>
      call("POST", `${A}/campaigns/${id}/approve`, {
        decision: "approve",
        urgentSelfApprovalReason,
      });
    // "x" is no reason: the author says why it cannot wait, in words.
    for (const reason of ["x", "urgent", "a".repeat(19)]) {
      const res = await approve(reason);
      expect([reason, res.status]).toEqual([reason, 422]);
      expect(res.json.detail).toContain("at least 20 characters");
    }
    // A staff key is no person: it drafts and asks, and never approves its own notice.
    as = {
      ...staffA,
      isStaff: false,
      staffPolicies: ["staff:announcements", "staff:communications_send"],
    };
    expect((await approve("The mail provider is down and nobody answers")).status).toBe(403);
    expect((await call("GET", `${A}/campaigns/${id}`)).json.campaign.status).toBe(
      "pending_approval",
    );
    as = staffA;
    expect(
      (await approve("The mail provider is down and nobody answers")).json.campaign,
    ).toMatchObject({
      status: "approved",
      approvedBy: STAFF_A.id,
    });

    // A button or a link in plain http is refused before a campaign can be approved.
    const plainCta = await call(
      "POST",
      `${A}/campaigns`,
      productCampaign("Plain button", {
        ctaByLocale: { "en-US": { label: "Open", url: "http://dembrane.com/start" } },
      }),
    );
    const plainLink = await call(
      "POST",
      `${A}/campaigns`,
      productCampaign("Plain link", {
        bodyMarkdownByLocale: { "en-US": "Read [the notes](http://dembrane.com/notes)." },
      }),
    );
    for (const draft of [plainCta, plainLink]) {
      const asked = await call(
        "POST",
        `${A}/campaigns/${draft.json.campaign.id}/request-approval`,
        {},
      );
      expect(asked.status).toBe(422);
      expect(asked.json.detail).toContain("https://");
    }

    // A flow: its steps are checked the same way, and the trail says what was saved.
    const { flows } = (await call("GET", `${A}/flows`)).json;
    const flow = flows.find((f: { slug: string }) => f.slug === "org-onboarding-tips");
    const steps = flow.steps as Record<string, unknown>[];
    const withFirst = (over: Record<string, unknown>) => [
      { ...steps[0], ...over },
      ...steps.slice(1),
    ];
    const save = (body: unknown) => call("PATCH", `${A}/flows/${flow.id}`, body);
    // Off to begin with, whatever an earlier test or the demo seed left it as: the words of
    // a flow that is off are drafting, and take the drafting permission.
    as = staffB;
    await save({ active: false });
    as = staffA;
    expect(
      (
        await save({
          steps: withFirst({
            ctaByLocale: { "en-US": { label: "Open", url: "http://dembrane.com/start" } },
          }),
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await save({
          steps: withFirst({
            bodyMarkdownByLocale: { "en-US": "Read [this](http://dembrane.com/x)." },
          }),
        })
      ).status,
    ).toBe(422);
    const saved = await save({
      steps: withFirst({
        ctaByLocale: { "en-US": { label: "Open", url: "https://dembrane.com/start" } },
      }),
    });
    expect(saved.status).toBe(200);
    const record = audit.entries.at(-1);
    expect(record).toMatchObject({
      permission: "staff:announcements",
      action: "communications.flow.update",
      targetId: flow.id,
      detail: {
        changed: ["steps"],
        steps: { count: steps.length },
        steps_before: { count: steps.length },
      },
    });
    const detail = record?.detail as {
      steps: { sha256: string; links: string[] };
      steps_before: { sha256: string; links: string[] };
    };
    // The same steps saved again are not a change, whatever order the database keeps a
    // step's keys in.
    await save({ steps: saved.json.flow.steps });
    expect(audit.entries.at(-1)).toMatchObject({ detail: { changed: [] } });
    expect(detail.steps.links).toContain("https://dembrane.com/start");
    expect(detail.steps_before.links).not.toContain("https://dembrane.com/start");
    expect(detail.steps.sha256).not.toBe(detail.steps_before.sha256);
    // Switched on, then off: both states are named, under the permission that sends.
    as = staffB;
    await save({ active: true });
    expect(audit.entries.at(-1)).toMatchObject({
      permission: "staff:communications_send",
      detail: { changed: ["active"], active: true, was_active: false },
    });
    // While it is on, a change to its words takes the permission that sends too.
    as = { ...staffA, isStaff: false, staffPolicies: ["staff:announcements"] };
    expect((await save({ steps })).status).toBe(403);
    as = staffB;
    await save({ active: false });
    expect(audit.entries.at(-1)).toMatchObject({ detail: { active: false, was_active: true } });
    expect((await save({ steps, active: flow.active })).status).toBe(200);
  });

  test("the mail webhook and the unsubscribe link take small, fresh requests, a few at a time", async () => {
    as = null;
    const post = (raw: string, headers: Record<string, string>) =>
      call("POST", W, undefined, {
        raw,
        headers: { "content-type": "application/json", ...headers },
      });
    const signature = (text: string) => ({ "x-mail-webhook-signature": sign(text) });

    // Too large: refused before it is read, signed or not.
    const large = JSON.stringify([{ type: "delivered", send_id: "x".repeat(300_000) }]);
    expect((await post(large, signature(large))).status).toBe(413);
    expect((await post(large, {})).status).toBe(413);
    // Too many events: refused whole, so none of a batch is dropped without a trace.
    const events = Array.from({ length: 201 }, (_, k) => ({
      type: "delivered",
      send_id: n("77", k),
    }));
    const many = JSON.stringify(events);
    const refused = await post(many, signature(many));
    expect(refused.status).toBe(413);
    expect(refused.json.detail).toContain("At most 200 events");
    const fits = JSON.stringify(events.slice(0, 200));
    expect((await post(fits, signature(fits))).json).toEqual({
      processed: 0,
      pausedCampaignIds: [],
    });

    // A timestamp: signed together with the body, and within five minutes of now.
    const body = JSON.stringify([{ type: "delivered", send_id: n("77", 1) }]);
    const at = (seconds: number) => String(Math.floor(now.getTime() / 1000) + seconds);
    const stamped = (timestamp: string, signedText = `${timestamp}.${body}`) =>
      post(body, { "x-webhook-timestamp": timestamp, ...signature(signedText) });
    expect((await stamped(at(0))).status).toBe(200);
    expect((await stamped(at(-240))).status).toBe(200);
    // The same request sent again ten minutes later, or dated ahead: a replay.
    expect((await stamped(at(-600))).status).toBe(401);
    expect((await stamped(at(600))).status).toBe(401);
    // The timestamp rewritten to now under the old signature, or left out of what was signed.
    expect(
      (await post(body, { "x-webhook-timestamp": at(0), ...signature(`${at(-600)}.${body}`) }))
        .status,
    ).toBe(401);
    expect((await stamped(at(0), body)).status).toBe(401);
    expect(
      (await post(body, { "x-mail-webhook-timestamp": at(0), ...signature(`${at(0)}.${body}`) }))
        .status,
    ).toBe(200);

    // The unsubscribe link: a body larger than any form or choice is refused, and changes nothing.
    const token = createUnsubscribeToken(UNSUBSCRIBE_SECRET, {
      email: "limits@utrecht.test",
      topic: "*",
      now,
    });
    const U = `/api/v2/public/email/unsubscribe/${token}`;
    expect((await call("POST", U, undefined, { raw: "x".repeat(20_000) })).status).toBe(413);
    expect(await suppressionOf("limits@utrecht.test")).toEqual([]);
    // One link: thirty requests an hour, wherever they come from.
    const from = (k: number) => ({ headers: { "x-forwarded-for": `198.51.100.${k}` } });
    for (let k = 0; k < 29; k++)
      expect((await call("GET", U, undefined, from(k))).status).toBe(200);
    expect((await call("POST", U, { mode: "all" }, from(40))).status).toBe(200);
    const over = await call("GET", U, undefined, from(41));
    expect(over.status).toBe(429);
    expect(over.json.code).toBe("rate_limit.exceeded");
    expect((await call("POST", U, { mode: "topic" }, from(42))).status).toBe(429);
    // Another link is read as before.
    const other = createUnsubscribeToken(UNSUBSCRIBE_SECRET, {
      email: "limits@utrecht.test",
      topic: "product_updates",
      now,
    });
    expect(
      (await call("GET", `/api/v2/public/email/unsubscribe/${other}`, undefined, from(41))).status,
    ).toBe(200);

    // One address posting events: six hundred a minute, counted before anything is read.
    const flood = { "x-forwarded-for": "198.51.100.200" };
    const statuses = new Set<number>();
    for (let k = 0; k < 600; k++) statuses.add((await post("[]", flood)).status);
    expect([...statuses]).toEqual([401]);
    expect((await post("[]", flood)).status).toBe(429);
    expect((await post(body, { ...flood, ...signature(body) })).status).toBe(429);
    expect((await post(body, signature(body))).status).toBe(200);
  });

  test("an unsubscribe a provider reports is applied once, however often it is sent", async () => {
    const reader = person(52, "rik@utrecht.test", "Rik Eplay");
    await addMember(reader, ORG_PAID);
    await sentEmail(n("5e", 52), reader.email, "events_and_community", "msg-replay-1");
    const standing = async () =>
      (
        await rows<{ status: string }>(
          sql`select status from email_subscription where email_lower = ${reader.email} and topic = 'events_and_community'`,
        )
      )[0]?.status;
    const choose = async (on: boolean) => {
      as = signedIn(reader);
      const res = await call("PATCH", "/api/v2/me/email-preferences", {
        topics: { events_and_community: on },
      });
      expect(res.status).toBe(200);
      as = null;
    };
    const unsubscribed = (eventId: string) =>
      report([
        { event: "unsubscribe", sg_message_id: "msg-replay-1.filter0001", sg_event_id: eventId },
      ]);

    await choose(true);
    expect((await unsubscribed("ev-unsub-1")).json.processed).toBe(1);
    expect(await standing()).toBe("unsubscribed");
    expect(
      await rows(
        sql`select action, source, metadata->>'send_id' as send_id from email_consent_event where metadata->>'provider_event_id' = 'ev-unsub-1'`,
      ),
    ).toEqual([{ action: "opt_out", source: "provider_unsubscribe", send_id: n("5e", 52) }]);

    // He opts back in. The same signed request, sent again and again, changes nothing now.
    await choose(true);
    const lines = (await ledgerOf(reader.email)).length;
    await unsubscribed("ev-unsub-1");
    await unsubscribed("ev-unsub-1");
    expect(await standing()).toBe("subscribed");
    expect(await ledgerOf(reader.email)).toHaveLength(lines);

    // An event that found him unsubscribed already changed nothing, and is remembered too.
    await choose(false);
    await unsubscribed("ev-unsub-2");
    expect(
      await rows(
        sql`select metadata->>'repeated' as repeated from email_consent_event where metadata->>'provider_event_id' = 'ev-unsub-2'`,
      ),
    ).toEqual([{ repeated: "true" }]);
    await choose(true);
    await unsubscribed("ev-unsub-2");
    expect(await standing()).toBe("subscribed");

    // The same event twice in one request is read once.
    const twice = await report([
      { type: "unsubscribe", message_id: "msg-replay-1", event_id: "ev-unsub-3" },
      { type: "unsubscribe", message_id: "msg-replay-1", event_id: "ev-unsub-3" },
    ]);
    expect(twice.json.processed).toBe(2);
    expect(await standing()).toBe("unsubscribed");
    expect(
      await rows(
        sql`select 1 from email_consent_event where metadata->>'provider_event_id' = 'ev-unsub-3'`,
      ),
    ).toHaveLength(1);
  });

  test("a long suppression list is written in a few statements, and a stronger reason stands", async () => {
    // Someone who agreed to a topic and is on the list as a hard bounce, and someone erased
    // who is on the list as merely unsubscribed.
    const known = person(53, "bea@lijst.test", "Bea Kend");
    await addMember(known, ORG_PAID);
    as = signedIn(known);
    await call("PATCH", "/api/v2/me/email-preferences", { topics: { events_and_community: true } });
    await db().transaction((tx) =>
      store.eraseEmailCommunications(
        tx,
        { emails: ["gewist@lijst.test"], appUserId: null, hmacKey: HMAC_KEY },
        now,
      ),
    );
    as = staffB;
    const csv = [
      "EMAIL,HARD_BOUNCE,MARKED_AS_SPAM,UNSUBSCRIBED",
      "bea@lijst.test,1,0,0",
      "gewist@lijst.test,0,0,1",
      ...Array.from({ length: 2500 }, (_, k) => `lid${k}@lijst.test,0,0,1`),
      // Further down the same file: this one also complained.
      "lid7@lijst.test,0,1,0",
    ].join("\n");
    const from = database.log.length;
    const imported = await call("POST", `${A}/suppressions/import`, {
      format: "brevo_csv",
      csvText: csv,
    });
    expect(imported.status).toBe(200);
    expect(imported.json).toEqual({
      importedCount: 2501,
      alreadySuppressedCount: 1,
      invalidRowsCount: 0,
      countsByReason: { unsubscribe_all: 2499, hard_bounce: 1, complaint: 1, erasure: 0, admin: 0 },
    });
    // 2,502 addresses in three batches of a few statements: not three statements an address.
    expect(database.log.length - from).toBeLessThan(40);
    expect(await suppressionOf("lid7@lijst.test")).toEqual([{ reason: "complaint" }]);
    expect(await suppressionOf("lid2499@lijst.test")).toEqual([{ reason: "unsubscribe_all" }]);
    expect(await suppressionOf("gewist@lijst.test")).toEqual([{ reason: "erasure" }]);
    expect(await suppressionOf(known.email)).toEqual([{ reason: "hard_bounce" }]);
    // Her topic is switched off, and points at the import's line: one without an address.
    expect(
      await rows(sql`
        select s.status, e.source, e.action, e.email
        from email_subscription s join email_consent_event e on e.id = s.last_event_id
        where s.email_lower = ${known.email} and s.topic = 'events_and_community'`),
    ).toEqual([{ status: "unsubscribed", source: "brevo_import", action: "bounce", email: null }]);
    expect(
      await rows(
        sql`select 1 from email_consent_event where source = 'brevo_import' and email is not null`,
      ),
    ).toEqual([]);

    // The same file again adds nothing, to the list or to the ledger.
    const lines = await count("email_consent_event");
    const again = await call("POST", `${A}/suppressions/import`, {
      format: "brevo_csv",
      csvText: csv,
    });
    expect(again.json).toMatchObject({ importedCount: 0, alreadySuppressedCount: 2502 });
    expect(await count("email_consent_event")).toBe(lines);

    // A body past what a list of that size needs is refused before it is read.
    const huge = await call("POST", `${A}/suppressions/import`, {
      format: "plain_csv",
      csvText: "a".repeat(6 * 1024 * 1024),
    });
    expect(huge.status).toBe(413);
  });

  test("another person's own saved view is read as one that does not exist", async () => {
    const view = async (i: number, extra: Record<string, unknown>) => {
      const id = n("5b", i);
      await db()
        .insert(schema.staff_saved_view)
        .values({
          id,
          objectKey: "organisation",
          name: `Private ${i}`,
          state: {
            q: "rijnland",
            filters: [{ field: "stage", operator: "eq", value: "churned" }],
          },
          ...extra,
        });
      return id;
    };
    const theirs = await view(1, { ownerStaffUserId: STAFF_B.id });
    const shared = await view(2, { ownerStaffUserId: STAFF_B.id, isShared: true });
    const nobodys = await view(3, {});
    const otherTable = await view(4, { objectKey: "invoice", isShared: true });
    const missing = n("5b", 99);
    const service = { messageClass: "service", audienceFilter: { base: "org_members" } };
    const preview = (savedViewId: string) =>
      call("POST", `${A}/audience/preview`, { ...service, savedViewId });

    as = staffA;
    // One answer for a view that is someone else's and one that never was: nothing of the
    // view comes back, not its search, not its rules, not the people it selects.
    const answers = [];
    for (const savedViewId of [theirs, nobodys, missing, otherTable]) {
      const res = await preview(savedViewId);
      expect(res.status).toBe(422);
      expect(res.json.detail).toContain("no longer exists");
      expect(JSON.stringify(res.json)).not.toMatch(/rijnland|churned|dijkgraaf/i);
      answers.push(res.json);
      const created = await call(
        "POST",
        `${A}/campaigns`,
        productCampaign("Borrowed view", { ...service, topic: null, savedViewId }),
      );
      expect(created.status).toBe(422);
      expect(JSON.stringify(created.json)).not.toMatch(/rijnland|churned/i);
    }
    expect(answers[0]).toEqual(answers[2]);
    expect(answers[3]).toEqual(answers[2]);
    // Drafting permission does not confer access to saved organisation views.
    as = { ...staffA, staffPolicies: ["staff:announcements"] };
    expect((await preview(shared)).json).toEqual(answers[2]);
    expect(
      (
        await call(
          "POST",
          `${A}/campaigns`,
          productCampaign("Blocked", { ...service, topic: null, savedViewId: shared }),
        )
      ).status,
    ).toBe(422);
    // Reading the source does not require the ability to edit the organisation.
    as = { ...as, staffReadOnly: ["staff:accounts"] };
    const open = await preview(shared);
    expect(open.status).toBe(200);
    expect(open.json.eligibleCount).toBe(2);
    as = staffB;
    expect((await preview(theirs)).json.eligibleCount).toBe(2);

    // A campaign that carries the view is no way round it: changing its audience or asking
    // for approval reads the view again, as the person who asks.
    const carried = await call(
      "POST",
      `${A}/campaigns`,
      productCampaign("With my own view", { ...service, topic: null, savedViewId: theirs }),
    );
    expect(carried.status).toBe(201);
    const id = carried.json.campaign.id as string;
    as = { ...staffB, staffPolicies: ["staff:announcements"] };
    expect((await preview(theirs)).json).toEqual(answers[2]);
    expect((await call("PATCH", `${A}/campaigns/${id}`, { savedViewId: shared })).status).toBe(422);
    expect((await call("POST", `${A}/campaigns/${id}/request-approval`, {})).status).toBe(422);
    as = staffA;
    expect(
      (await call("PATCH", `${A}/campaigns/${id}`, { audienceFilter: { base: "org_members" } }))
        .status,
    ).toBe(422);
    expect((await call("POST", `${A}/campaigns/${id}/request-approval`, {})).status).toBe(422);
    expect((await call("GET", `${A}/campaigns/${id}`)).json.campaign.status).toBe("draft");
    as = staffB;
    expect((await call("POST", `${A}/campaigns/${id}/request-approval`, {})).status).toBe(200);
  });

  test("an opt-in names the words that were agreed to, and only that topic's own", async () => {
    const reader = person(54, "wil@prospect.test", "Wil Oorden");
    await addMember(reader, ORG_FREE);
    as = signedIn(reader);
    const choose = (body: unknown) => call("PATCH", "/api/v2/me/email-preferences", body);
    // A wording that does not exist, another topic's, the one for the soft opt-in: refused.
    for (const wordingVersion of [
      "explicit_opt_in_nonsense_v9",
      "explicit_opt_in_product_v1",
      "soft_opt_in_paid_org_v1",
    ]) {
      const res = await choose({ topics: { usage_reviews: true }, wordingVersion });
      expect([wordingVersion, res.status]).toEqual([wordingVersion, 422]);
    }
    // One wording cannot stand for two topics: neither is recorded.
    const two = await choose({
      topics: { usage_reviews: true, product_updates: true },
      wordingVersion: "explicit_opt_in_usage_reviews_v1",
    });
    expect(two.status).toBe(422);
    expect(await ledgerOf(reader.email)).toEqual([]);
    expect(
      await rows(sql`select 1 from email_subscription where email_lower = ${reader.email}`),
    ).toEqual([]);

    // Its own wording, named or not, is what the ledger keeps.
    expect(
      (
        await choose({
          topics: { usage_reviews: true },
          wordingVersion: "explicit_opt_in_usage_reviews_v1",
        })
      ).status,
    ).toBe(200);
    expect((await choose({ topics: { events_and_community: true } })).status).toBe(200);
    expect(
      await rows(
        sql`select topic, wording_version from email_consent_event where email_hash = ${hash(reader.email)} and action = 'opt_in' order by topic`,
      ),
    ).toEqual([
      { topic: "events_and_community", wording_version: "explicit_opt_in_events_v1" },
      { topic: "usage_reviews", wording_version: "explicit_opt_in_usage_reviews_v1" },
    ]);

    // A topic whose wording is not on record cannot be switched on: no opt-in without words.
    await db().execute(
      sql`update email_consent_wording set legal_basis = 'soft_opt_in' where version = 'explicit_opt_in_onboarding_v1'`,
    );
    try {
      const unworded = await choose({ topics: { onboarding_tips: true } });
      expect(unworded.status).toBe(503);
      expect(unworded.json.detail).toContain("No consent wording is on record");
    } finally {
      await db().execute(
        sql`update email_consent_wording set legal_basis = 'explicit_consent' where version = 'explicit_opt_in_onboarding_v1'`,
      );
    }
    expect((await choose({ topics: { onboarding_tips: true } })).status).toBe(200);
    // Nobody's own opt-in is on record without the words it was given under.
    expect(
      await rows(
        sql`select 1 from email_consent_event where action = 'opt_in' and source = 'account_settings' and wording_version is null`,
      ),
    ).toEqual([]);
  });
});
