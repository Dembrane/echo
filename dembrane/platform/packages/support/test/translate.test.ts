import { describe, expect, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import type { Env, Signed } from "@dembrane/http";
import { FakeCompleter } from "@dembrane/llm";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import { createSupportStaffParityRoutes, TRANSLATE_LIMIT } from "../src/staff-parity-routes";
import type { SupportStaffParityStorage } from "../src/staff-parity-storage";
import {
  type CachedThreadTranslation,
  extractInboxTranslationMeta,
  type SupportTranslationStorage,
  sanitizeSupportTranslation,
  stripEmDashes,
  type TicketTranslationMessageRow,
  type TicketTranslationRecord,
} from "../src/translate";

const EM_DASH = String.fromCharCode(0x2014);

const STAFF: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000001",
  directusUserId: "d0000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

const CUSTOMER: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000002",
  directusUserId: "d0000000-0000-4000-8000-000000000002",
  isStaff: false,
};

const FEEDBACK_ONLY_STAFF: Signed = {
  appUserId: null,
  directusUserId: "d0000000-0000-4000-8000-000000000003",
  isStaff: true,
  staffPolicies: ["staff:feedback"],
};

const TICKET_NL = "10000000-0000-4000-8000-000000000011";
const TICKET_NO_LOCALE = "10000000-0000-4000-8000-000000000022";
const TICKET_MISSING = "10000000-0000-4000-8000-000000000099";

const MSG_1 = "20000000-0000-4000-8000-000000000001";
const MSG_2 = "20000000-0000-4000-8000-000000000002";
const MSG_3 = "20000000-0000-4000-8000-000000000003";

interface MutableTicket {
  id: string;
  subject: string;
  context: Record<string, unknown>;
  version: number;
  messages: TicketTranslationMessageRow[];
}

function createMemoryTranslationStore() {
  const tickets = new Map<string, MutableTicket>([
    [
      TICKET_NL,
      {
        id: TICKET_NL,
        subject: "Uploaden van opname lukt niet",
        context: {
          page_url: "https://app.dembrane.com/nl-NL/projects/p1",
          client: { locale: "nl-NL" },
        },
        version: 4,
        messages: [
          {
            id: MSG_1,
            body: "Hallo, het uploaden van ons gesprek blijft hangen op 90%.",
            from_staff: false,
            visibility: "public",
          },
          {
            id: MSG_2,
            body: "Welke browser gebruik je?",
            from_staff: true,
            visibility: "public",
          },
        ],
      },
    ],
    [
      TICKET_NO_LOCALE,
      {
        id: TICKET_NO_LOCALE,
        subject: "Impossible de me connecter",
        context: {},
        version: 1,
        messages: [
          {
            id: MSG_1,
            body: "Bonjour, je ne reçois pas le code de connexion.",
            from_staff: false,
            visibility: "public",
          },
        ],
      },
    ],
  ]);

  const translationStorage: SupportTranslationStorage = {
    async getTicketForTranslation(ticketId): Promise<TicketTranslationRecord | null> {
      const t = tickets.get(ticketId);
      if (!t) return null;
      return {
        id: t.id,
        subject: t.subject,
        context: { ...t.context },
        version: t.version,
        messages: [...t.messages],
      };
    },
    async saveCachedThreadTranslation(ticketId: string, cached: CachedThreadTranslation) {
      const t = tickets.get(ticketId);
      if (!t) return;
      // Mirrors Postgres jsonb_set on context WITHOUT incrementing t.version.
      t.context = {
        ...t.context,
        staff_translation: cached,
      };
    },
  };

  const parityStub: SupportStaffParityStorage = {
    listLabels: async () => [],
    getLabelsByIds: async () => [],
    createLabel: async () => {
      throw new Error("unused");
    },
    deleteLabel: async () => false,
    getTicketMeta: async () => null,
    getTicketsMetaBatch: async () => ({}),
    getTicketTriageTarget: async () => null,
    updateTicketTriage: async () => {
      throw new Error("unused");
    },
    bulkUpdateTickets: async () => ({ updated_count: 0, ticket_ids: [] }),
    listMacrosWithAutoSeed: async () => [],
    createMacro: async () => {
      throw new Error("unused");
    },
    updateMacro: async () => null,
    deleteMacro: async () => false,
    getCustomerCard: async () => null,
  };

  return { tickets, translationStorage, parityStub };
}

function buildApp(opts: {
  principal: Signed | null;
  translationStorage: SupportTranslationStorage;
  parityStub: SupportStaffParityStorage;
  completer?: FakeCompleter | null;
  now?: Date;
}) {
  const audit = new MemoryStaffAudit();
  const app = new Hono<Env>();
  app.use(async (c, next) => {
    c.set("principal", opts.principal);
    c.set("requestId", "req-translate-1");
    await next();
  });
  app.route(
    "/",
    createSupportStaffParityRoutes({
      storage: opts.parityStub,
      translationStorage: opts.translationStorage,
      completer: opts.completer ?? null,
      staffAudit: audit,
      limiter: new RateLimiter(new MemoryRateCounter()),
      now: () => opts.now ?? new Date("2026-12-08T12:00:00.000Z"),
    }),
  );
  app.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ detail: err.details ?? err.message, code: err.code }, err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );
  return { app, audit };
}

describe("support bidirectional translation", () => {
  test("strips em dashes cleanly and enforces lowercase dembrane", () => {
    expect(stripEmDashes(`We checked your workspace ${EM_DASH} the upload works now.`)).toBe(
      "We checked your workspace, the upload works now.",
    );
    expect(stripEmDashes(`Fast${EM_DASH}really fast`)).toBe("Fast, really fast");
    expect(
      stripEmDashes(`Steps:
${EM_DASH} open settings
${EM_DASH} try again`),
    ).toBe(
      `Steps:
- open settings
- try again`,
    );
    expect(sanitizeSupportTranslation(`Dembrane checked this ${EM_DASH} DEMBRANE is ready.`)).toBe(
      "dembrane checked this, dembrane is ready.",
    );
  });

  test("enforces staff:support permission and returns 503 when completer is unconfigured", async () => {
    const { translationStorage, parityStub } = createMemoryTranslationStore();

    const anon = buildApp({ principal: null, translationStorage, parityStub });
    expect(
      (await anon.app.request(`/api/v2/admin/support/tickets/${TICKET_NL}/translation`)).status,
    ).toBe(401);

    const customer = buildApp({ principal: CUSTOMER, translationStorage, parityStub });
    expect(
      (await customer.app.request(`/api/v2/admin/support/tickets/${TICKET_NL}/translation`)).status,
    ).toBe(403);

    const wrongScope = buildApp({
      principal: FEEDBACK_ONLY_STAFF,
      translationStorage,
      parityStub,
    });
    expect(
      (
        await wrongScope.app.request(
          `/api/v2/admin/support/tickets/${TICKET_NL}/translate-thread`,
          {
            method: "POST",
          },
        )
      ).status,
    ).toBe(403);

    // Staff can read GET /translation even without an LLM completer configured.
    const noLlm = buildApp({
      principal: STAFF,
      translationStorage,
      parityStub,
      completer: null,
    });
    const getRes = await noLlm.app.request(
      `/api/v2/admin/support/tickets/${TICKET_NL}/translation`,
    );
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({
      ticket_id: TICKET_NL,
      client_locale: "nl-NL",
      cached: null,
    });

    // POST endpoints return 503 when completer is null.
    const thread503 = await noLlm.app.request(
      `/api/v2/admin/support/tickets/${TICKET_NL}/translate-thread`,
      { method: "POST" },
    );
    expect(thread503.status).toBe(503);

    const reply503 = await noLlm.app.request(
      `/api/v2/admin/support/tickets/${TICKET_NL}/translate-reply`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "We fixed this for you." }),
      },
    );
    expect(reply503.status).toBe(503);
  });

  test("translates inbound thread, caches across incremental replies, strips em dashes, and never bumps ticket.version", async () => {
    const { tickets, translationStorage, parityStub } = createMemoryTranslationStore();
    const completer = new FakeCompleter();

    completer.on(
      (req) => String(req.user).includes(MSG_1),
      () =>
        JSON.stringify({
          detected_language_code: "nl",
          detected_language_name: "Dutch",
          subject_en: `Recording upload fails ${EM_DASH} stuck`,
          messages: [
            {
              id: MSG_1,
              text_en: `Hello ${EM_DASH} uploading our conversation gets stuck at 90% on Dembrane.`,
            },
            {
              id: MSG_2,
              text_en: "Which browser are you using?",
            },
          ],
        }),
    );

    completer.on(
      (req) => String(req.user).includes(MSG_3) && !String(req.user).includes(MSG_1),
      () =>
        JSON.stringify({
          detected_language_code: "nl",
          detected_language_name: "Dutch",
          subject_en: "Recording upload fails, stuck",
          messages: [
            {
              id: MSG_3,
              text_en: `We use Safari 18 ${EM_DASH} on macOS.`,
            },
          ],
        }),
    );

    const { app } = buildApp({
      principal: STAFF,
      translationStorage,
      parityStub,
      completer,
    });

    const privateId = "20000000-0000-4000-8000-000000000004";
    tickets.get(TICKET_NL)?.messages.push({
      id: privateId,
      visibility: "internal_note",
      from_staff: true,
      body: "Sensitive handover note",
    });
    // 1. First translate-thread call hits FakeCompleter.
    const res1 = await app.request(`/api/v2/admin/support/tickets/${TICKET_NL}/translate-thread`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      ticket_id: string;
      client_locale: string | null;
      from_cache: boolean;
      cached: CachedThreadTranslation;
    };
    expect(body1.from_cache).toBe(false);
    expect(body1.client_locale).toBe("nl-NL");
    expect(body1.cached.detected_language_code).toBe("nl");
    expect(body1.cached.detected_language_name).toBe("Dutch");
    expect(body1.cached.subject_en).toBe("Recording upload fails, stuck");
    expect(body1.cached.messages_en[MSG_1]).toBe(
      "Hello, uploading our conversation gets stuck at 90% on dembrane.",
    );
    expect(body1.cached.messages_en[MSG_2]).toBe("Which browser are you using?");
    expect(body1.cached.subject_en).not.toContain(EM_DASH);
    expect(body1.cached.messages_en[MSG_1]).not.toContain(EM_DASH);

    expect(completer.calls).toHaveLength(1);
    expect(completer.calls[0]?.group).toBe("multi_modal_fast");
    expect(completer.calls[0]?.temperature).toBe(0);
    expect(String(completer.calls[0]?.user)).not.toContain("Sensitive handover note");
    expect(body1.cached.messages_en[privateId]).toBeUndefined();

    // Ticket version is still 4 and original context fields are preserved!
    const storedTicket = tickets.get(TICKET_NL);
    expect(storedTicket?.version).toBe(4);
    expect(storedTicket?.context.page_url).toBe("https://app.dembrane.com/nl-NL/projects/p1");

    // 2. Second translate-thread call with no new messages returns immediately from cache!
    const res2 = await app.request(`/api/v2/admin/support/tickets/${TICKET_NL}/translate-thread`, {
      method: "POST",
    });
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as { from_cache: boolean; cached: CachedThreadTranslation };
    expect(body2.from_cache).toBe(true);
    expect(body2.cached).toEqual(body1.cached);
    expect(completer.calls).toHaveLength(1);

    // 3. Customer sends an incremental follow-up message (MSG_3).
    storedTicket?.messages.push({
      id: MSG_3,
      body: "We gebruiken Safari 18 op macOS.",
      from_staff: false,
      visibility: "public",
    });

    const res3 = await app.request(`/api/v2/admin/support/tickets/${TICKET_NL}/translate-thread`, {
      method: "POST",
    });
    expect(res3.status).toBe(200);
    const body3 = (await res3.json()) as { from_cache: boolean; cached: CachedThreadTranslation };
    expect(body3.from_cache).toBe(false);
    expect(completer.calls).toHaveLength(2);
    expect(body3.cached.messages_en[MSG_1]).toBe(
      "Hello, uploading our conversation gets stuck at 90% on dembrane.",
    );
    expect(body3.cached.messages_en[MSG_3]).toBe("We use Safari 18, on macOS.");
    expect(tickets.get(TICKET_NL)?.version).toBe(4);

    // 4. GET /translation returns the updated cache.
    const getAfter = await app.request(`/api/v2/admin/support/tickets/${TICKET_NL}/translation`);
    expect(getAfter.status).toBe(200);
    const statusAfter = (await getAfter.json()) as { cached: CachedThreadTranslation };
    expect(Object.keys(statusAfter.cached.messages_en)).toEqual([MSG_1, MSG_2, MSG_3]);
    // A cached translation from the older writer must disappear after a message is removed.
    if (storedTicket) storedTicket.messages = storedTicket.messages.filter((m) => m.id !== MSG_3);
    const stale = await app.request(`/api/v2/admin/support/tickets/${TICKET_NL}/translation`);
    expect(((await stale.json()) as { cached: unknown }).cached).toBeNull();

    // 5. Missing ticket returns 404.
    const missing = await app.request(
      `/api/v2/admin/support/tickets/${TICKET_MISSING}/translation`,
    );
    expect(missing.status).toBe(404);
  });

  test("translates outbound reply with glossary terms, back-translation check, and em-dash stripping", async () => {
    const { translationStorage, parityStub } = createMemoryTranslationStore();
    const completer = new FakeCompleter();

    completer.on("reply_body", (req) => {
      const userJson = JSON.parse(String(req.user)) as {
        target_language_code: string;
        target_language_name: string;
        glossary: {
          keep: string[];
          register?: string;
          terms?: Record<string, string>;
        };
        reply_body: string;
      };

      if (userJson.target_language_code === "nl") {
        expect(userJson.glossary.register).toBe("informal: je and jij, never u");
        expect(userJson.glossary.terms?.workspace).toBe("werkruimte");
        expect(userJson.glossary.keep).toContain("dembrane");
        return JSON.stringify({
          translated_body: `Hoi! Dembrane heeft je werkruimte gecontroleerd ${EM_DASH} probeer het gesprek opnieuw te uploaden.`,
          back_translation_en: `Hi! Dembrane checked your workspace ${EM_DASH} please try uploading the conversation again.`,
          target_language_code: "nl",
          target_language_name: "Dutch",
        });
      }

      return JSON.stringify({
        translated_body: `Guten Tag, wir haben Ihren Arbeitsbereich geprüft.`,
        back_translation_en: `Hello, we checked your workspace.`,
        target_language_code: userJson.target_language_code,
        target_language_name: userJson.target_language_name,
      });
    });

    const { app } = buildApp({
      principal: STAFF,
      translationStorage,
      parityStub,
      completer,
    });

    // Uses client.locale ("nl-NL" -> "nl") automatically when target_language is omitted!
    const nlRes = await app.request(`/api/v2/admin/support/tickets/${TICKET_NL}/translate-reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: "Hi! dembrane checked your workspace. Please try uploading the conversation again.",
      }),
    });
    expect(nlRes.status).toBe(200);
    const nlJson = (await nlRes.json()) as {
      translated_body: string;
      back_translation_en: string;
      target_language_code: string;
      target_language_name: string;
    };
    expect(nlJson).toEqual({
      translated_body:
        "Hoi! dembrane heeft je werkruimte gecontroleerd, probeer het gesprek opnieuw te uploaden.",
      back_translation_en:
        "Hi! dembrane checked your workspace, please try uploading the conversation again.",
      target_language_code: "nl",
      target_language_name: "Dutch",
    });
    expect(nlJson.translated_body).not.toContain(EM_DASH);
    expect(nlJson.back_translation_en).not.toContain(EM_DASH);
    expect(completer.calls[0]?.group).toBe("multi_modal_fast");
    expect(completer.calls[0]?.temperature).toBe(0.1);

    // Explicit target_language overrides locale.
    const deRes = await app.request(`/api/v2/admin/support/tickets/${TICKET_NL}/translate-reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: "Hello, we checked your workspace.",
        target_language: "de",
      }),
    });
    expect(deRes.status).toBe(200);
    const deJson = (await deRes.json()) as { target_language_code: string };
    expect(deJson.target_language_code).toBe("de");

    // Ticket with no locale and no cached detection requires an explicit target_language.
    const missingLangRes = await app.request(
      `/api/v2/admin/support/tickets/${TICKET_NO_LOCALE}/translate-reply`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          body: "Hello, please check your spam folder.",
        }),
      },
    );
    expect(missingLangRes.status).toBe(400);
  });

  test("the language model is asked for a bounded number of translations an hour; a cached thread costs none", async () => {
    const { translationStorage, parityStub } = createMemoryTranslationStore();
    const completer = new FakeCompleter();
    completer.on("reply_body", () =>
      JSON.stringify({
        translated_body: "Bedankt.",
        back_translation_en: "Thanks.",
        target_language_code: "nl",
        target_language_name: "Dutch",
      }),
    );
    completer.on(
      (req) => String(req.user).includes(MSG_1),
      () =>
        JSON.stringify({
          detected_language_code: "nl",
          detected_language_name: "Dutch",
          subject_en: "Recording upload fails",
          messages: [
            { id: MSG_1, text_en: "Uploading gets stuck." },
            { id: MSG_2, text_en: "Which browser are you using?" },
          ],
        }),
    );
    const { app, audit } = buildApp({
      principal: STAFF,
      translationStorage,
      parityStub,
      completer,
    });
    const post = (path: string, body: unknown) =>
      app.request(`/api/v2/admin/support/tickets/${TICKET_NL}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const thread = (force: boolean) => post("translate-thread", { force });
    const reply = () => post("translate-reply", { body: "Thanks." });

    // The first reading of a thread is its one translation; reading it again is the cache.
    expect((await thread(false)).status).toBe(200);
    for (let i = 0; i < 5; i++)
      expect(await (await thread(false)).json()).toMatchObject({ from_cache: true });
    expect(completer.calls).toHaveLength(1);

    // Every reply translation and every forced thread translation is a call, and is counted.
    for (let i = 0; i < TRANSLATE_LIMIT.capacity - 1; i++) expect((await reply()).status).toBe(200);
    expect((await thread(true)).status).toBe(200);
    expect(completer.calls).toHaveLength(1 + TRANSLATE_LIMIT.capacity);
    const refusedReply = await reply();
    expect(refusedReply.status).toBe(429);
    expect(await refusedReply.json()).toMatchObject({ code: "rate_limit.exceeded" });
    expect((await thread(true)).status).toBe(429);
    // Refused before the model is asked or the audit log written to.
    expect(completer.calls).toHaveLength(1 + TRANSLATE_LIMIT.capacity);
    expect(audit.entries).toHaveLength(6 + TRANSLATE_LIMIT.capacity);
    // The cached thread is still there to read.
    expect(await (await thread(false)).json()).toMatchObject({ from_cache: true });
  });

  test("extractInboxTranslationMeta reads cached staff_translation and locale cleanly", () => {
    expect(
      extractInboxTranslationMeta({
        locale: "fr-FR",
        staff_translation: {
          detected_language_code: "FR",
          detected_language_name: "French",
          subject_en: "Cannot export report",
          messages_en: { [MSG_1]: "Export fails with 500." },
          translated_at: "2026-12-08T09:00:00.000Z",
        },
      }),
    ).toEqual({
      subjectEn: "Cannot export report",
      detectedLanguageCode: "fr",
      detectedLanguageName: "French",
      locale: "fr-FR",
    });

    expect(
      extractInboxTranslationMeta({
        client: { locale: "de-DE" },
      }),
    ).toEqual({
      subjectEn: null,
      detectedLanguageCode: null,
      detectedLanguageName: null,
      locale: "de-DE",
    });

    expect(extractInboxTranslationMeta(null)).toEqual({
      subjectEn: null,
      detectedLanguageCode: null,
      detectedLanguageName: null,
      locale: null,
    });
  });
});
