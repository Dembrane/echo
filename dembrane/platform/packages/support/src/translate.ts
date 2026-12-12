import { readFileSync } from "node:fs";
import { assetPath, BadRequestError, ConflictError } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { type Completer, LANGUAGE_NAMES, withoutClosingFence } from "@dembrane/llm";
import { withPayer } from "@dembrane/observability";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";

const EM_DASH = String.fromCharCode(0x2014);
const LINE_START_EM_DASH_RE = new RegExp(`(^|\\n)([ \\t]*)${EM_DASH}+[ \\t]*`, "g");
const INLINE_EM_DASH_RE = new RegExp(`([,;:!?.])?[ \\t]*${EM_DASH}+[ \\t]*`, "g");

export const SUPPORT_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  ...LANGUAGE_NAMES,
  pt: "Portuguese",
  pl: "Polish",
  ar: "Arabic",
  tr: "Turkish",
  sv: "Swedish",
  da: "Danish",
  no: "Norwegian",
  nb: "Norwegian",
  fi: "Finnish",
  el: "Greek",
  ro: "Romanian",
  hu: "Hungarian",
  bg: "Bulgarian",
  hr: "Croatian",
  sk: "Slovak",
  sl: "Slovenian",
  lt: "Lithuanian",
  lv: "Latvian",
  et: "Estonian",
  he: "Hebrew",
  hi: "Hindi",
  id: "Indonesian",
  vi: "Vietnamese",
  th: "Thai",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
};

const NAME_TO_CODE: ReadonlyMap<string, string> = new Map(
  Object.entries(SUPPORT_LANGUAGE_NAMES).map(([code, name]) => [name.toLowerCase(), code]),
);

export interface LanguageDescriptor {
  readonly code: string;
  readonly name: string;
}

export interface CachedThreadTranslation {
  readonly detected_language_code: string;
  readonly detected_language_name: string;
  readonly subject_en: string;
  readonly messages_en: Record<string, string>;
  readonly translated_at: string;
}

export interface TicketTranslationStatus {
  readonly ticket_id: string;
  readonly client_locale: string | null;
  readonly cached: CachedThreadTranslation | null;
}

export interface InboxTranslationMeta {
  readonly subjectEn: string | null;
  readonly detectedLanguageCode: string | null;
  readonly detectedLanguageName: string | null;
  readonly locale: string | null;
}

export interface TranslateThreadResult extends TicketTranslationStatus {
  readonly cached: CachedThreadTranslation;
  readonly from_cache: boolean;
}

export interface ReplyTranslationResult {
  readonly translated_body: string;
  readonly back_translation_en: string;
  readonly target_language_code: string;
  readonly target_language_name: string;
}

export interface TicketTranslationMessageRow {
  readonly id: string;
  readonly body: string;
  readonly from_staff: boolean;
  readonly visibility: string;
}

export interface TicketTranslationRecord {
  readonly id: string;
  readonly subject: string;
  readonly context: Record<string, unknown>;
  readonly version: number;
  readonly messages: readonly TicketTranslationMessageRow[];
}

export interface SupportTranslationStorage {
  getTicketForTranslation(ticketId: string): Promise<TicketTranslationRecord | null>;
  saveCachedThreadTranslation(
    ticketId: string,
    cached: CachedThreadTranslation,
    version: number,
  ): Promise<void>;
}

interface GlossaryLanguageEntry {
  readonly register?: string;
  readonly terms?: Readonly<Record<string, string>>;
}

interface GlossaryData {
  readonly keep: readonly string[];
  readonly notes: readonly string[];
  readonly languages: Readonly<Record<string, GlossaryLanguageEntry>>;
}

let cachedGlossary: GlossaryData | null = null;

export function loadSupportGlossary(): GlossaryData {
  if (cachedGlossary) return cachedGlossary;
  const raw = JSON.parse(readFileSync(assetPath("i18n", "glossary.json"), "utf8")) as GlossaryData;
  cachedGlossary = raw;
  return raw;
}

/** Strips em dashes and preserves line breaks, replacing inline em dashes with clean punctuation. */
export function stripEmDashes(text: string): string {
  if (!text.includes(EM_DASH)) return text;
  return text
    .replace(LINE_START_EM_DASH_RE, "$1$2- ")
    .replace(INLINE_EM_DASH_RE, (_match, leadingPunct?: string) =>
      leadingPunct ? `${leadingPunct} ` : ", ",
    )
    .replace(/(^|\n)[ \t]*,[ \t]*/g, "$1")
    .replace(/[ \t]+,/g, ",")
    .trim();
}

/** Enforces dembrane house rules on model output: lowercase "dembrane" and zero em dashes. */
export function sanitizeSupportTranslation(text: string): string {
  return stripEmDashes(text).replace(/\bdembrane\b/gi, "dembrane");
}

/** Normalizes a locale tag ("nl-NL", "de_DE") or language name ("Dutch") into `{ code, name }`. */
export function resolveSupportLanguage(raw: string | null | undefined): LanguageDescriptor | null {
  const cleaned = (raw ?? "").trim();
  if (!cleaned || cleaned.toLowerCase() === "auto") return null;

  const byName = NAME_TO_CODE.get(cleaned.toLowerCase());
  if (byName) {
    return { code: byName, name: SUPPORT_LANGUAGE_NAMES[byName] ?? cleaned };
  }

  const normalizedTag = cleaned.replace(/_/g, "-");
  const code = (normalizedTag.split("-")[0] ?? "").toLowerCase();
  if (!code || !/^[a-z]{2,3}$/.test(code)) return null;

  const knownName = SUPPORT_LANGUAGE_NAMES[code];
  if (knownName) return { code, name: knownName };

  try {
    const display = new Intl.DisplayNames(["en"], { type: "language" }).of(code);
    if (display && display.toLowerCase() !== code) {
      return { code, name: display };
    }
  } catch {
    // Fall back to uppercase code below.
  }
  return { code, name: code.toUpperCase() };
}

/** Reads `context.locale` or `context.client.locale` from `support_ticket.context`. */
export function extractClientLocale(context: Record<string, unknown>): string | null {
  if (typeof context.locale === "string" && context.locale.trim()) {
    return context.locale.trim();
  }
  const client = context.client;
  if (client && typeof client === "object" && !Array.isArray(client)) {
    const clientLocale = (client as Record<string, unknown>).locale;
    if (typeof clientLocale === "string" && clientLocale.trim()) {
      return clientLocale.trim();
    }
  }
  return null;
}

const CachedThreadTranslationSchema = z.object({
  detected_language_code: z.string().trim().min(1),
  detected_language_name: z.string().trim().min(1),
  subject_en: z.string(),
  messages_en: z.record(z.string(), z.string()),
  translated_at: z.string().trim().min(1),
});

export function parseCachedThreadTranslation(raw: unknown): CachedThreadTranslation | null {
  const parsed = CachedThreadTranslationSchema.safeParse(raw);
  if (!parsed.success) return null;
  const messagesEn: Record<string, string> = {};
  for (const [id, text] of Object.entries(parsed.data.messages_en)) {
    messagesEn[id] = stripEmDashes(text);
  }
  return {
    detected_language_code: parsed.data.detected_language_code.toLowerCase(),
    detected_language_name: parsed.data.detected_language_name,
    subject_en: stripEmDashes(parsed.data.subject_en),
    messages_en: messagesEn,
    translated_at: parsed.data.translated_at,
  };
}

/** An older translation may include a removed message or an internal note. Invalidate the
 * entire translation in that case, since the model saw those messages together. */
function currentTranslation(ticket: TicketTranslationRecord) {
  const cached = parseCachedThreadTranslation(ticket.context.staff_translation);
  if (!cached) return null;
  const visible = new Set(
    ticket.messages.filter((m) => m.visibility === "public").map((m) => m.id),
  );
  return Object.keys(cached.messages_en).every((id) => visible.has(id)) ? cached : null;
}

export function readTicketTranslationStatus(
  ticket: TicketTranslationRecord,
): TicketTranslationStatus {
  const clientLocale = extractClientLocale(ticket.context);
  const cached = currentTranslation(ticket);
  return {
    ticket_id: ticket.id,
    client_locale: clientLocale,
    cached,
  };
}

export function extractInboxTranslationMeta(rawContext: unknown): InboxTranslationMeta {
  const context =
    rawContext && typeof rawContext === "object" && !Array.isArray(rawContext)
      ? (rawContext as Record<string, unknown>)
      : {};
  const locale = extractClientLocale(context);
  const cached = parseCachedThreadTranslation(context.staff_translation);
  return {
    subjectEn: cached?.subject_en.trim() ? cached.subject_en : null,
    detectedLanguageCode: cached?.detected_language_code ?? null,
    detectedLanguageName: cached?.detected_language_name ?? null,
    locale,
  };
}

export function isCacheCompleteForMessages(
  cached: CachedThreadTranslation | null,
  messages: readonly Pick<TicketTranslationMessageRow, "id">[],
): cached is CachedThreadTranslation {
  if (!cached) return false;
  return messages.every((m) => typeof cached.messages_en[m.id] === "string");
}

export const THREAD_TRANSLATION_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    detected_language_code: { type: "string" },
    detected_language_name: { type: "string" },
    subject_en: { type: "string" },
    messages: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          text_en: { type: "string" },
        },
        required: ["id", "text_en"],
      },
    },
  },
  required: ["detected_language_code", "detected_language_name", "subject_en", "messages"],
};

export const REPLY_TRANSLATION_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    translated_body: { type: "string" },
    back_translation_en: { type: "string" },
    target_language_code: { type: "string" },
    target_language_name: { type: "string" },
  },
  required: [
    "translated_body",
    "back_translation_en",
    "target_language_code",
    "target_language_name",
  ],
};

const THREAD_TRANSLATION_SYSTEM = `You translate customer support tickets into clear, faithful English for dembrane support staff.

The user message is JSON with:
- "locale_hint": optional browser locale of the customer (for example "nl-NL")
- "subject": the ticket subject
- "messages": list of {"id", "from", "body"} items on the ticket

Return JSON matching:
{
  "detected_language_code": "<two-letter ISO 639-1 code of the customer's language, e.g. nl, de, fr, es, it, uk, cs, en>",
  "detected_language_name": "<English name of the customer's language, e.g. Dutch, German, French, English>",
  "subject_en": "<English translation of subject>",
  "messages": [{"id": "<same message id>", "text_en": "<English translation of body>"}]
}

Rules:
- Detect the customer's primary language from customer messages and subject, using "locale_hint" only when the text itself is ambiguous or already English.
- Translate faithfully, keeping every URL, error code, number, email address, and product name intact.
- Keep "dembrane" lowercase, even at the start of a sentence.
- Never use the em dash character (U+2014). Use a comma, a colon, parentheses, or a full stop instead.
- If a message is already in English, copy it cleanly without rewriting its meaning.`;

const REPLY_TRANSLATION_SYSTEM = `You translate outbound support replies written by dembrane staff into the customer's language, and provide an accurate literal-meaning back-translation into English so an English-only staff member can verify every detail before sending.

The user message is JSON with:
- "target_language_code": two-letter language code
- "target_language_name": English name of the target language
- "glossary": product terms to keep in English, register instructions, and preferred translations
- "reply_body": the staff member's draft reply

Return JSON matching:
{
  "translated_body": "<the reply in the target language, ready to send to the customer>",
  "back_translation_en": "<a faithful English back-translation of translated_body so staff can verify exact tone and meaning>",
  "target_language_code": "<two-letter code>",
  "target_language_name": "<English language name>"
}

Rules:
- Write in a plain, warm, helpful human register. Follow "glossary.register" and "glossary.terms" strictly when provided.
- Always write "dembrane" in lowercase, even at the start of a sentence.
- Keep terms in "glossary.keep", URLs, email addresses, numbers, and code snippets unchanged.
- Never use the em dash character (U+2014) in either "translated_body" or "back_translation_en". Use a comma, a colon, parentheses, or two sentences instead.
- Preserve paragraph breaks and list structure from the draft.`;

function parseModelJsonObject(rawText: string): Record<string, unknown> {
  let cleaned = rawText.trim();
  if (cleaned.startsWith("```")) {
    cleaned = withoutClosingFence(cleaned.replace(/^```(?:json)?\s*/i, ""));
  }
  const parsed: unknown = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Expected JSON object from translation model");
  }
  return parsed as Record<string, unknown>;
}

function extractMessagesEnMap(parsed: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(parsed.messages)) {
    for (const item of parsed.messages) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id : null;
      const text =
        typeof rec.text_en === "string"
          ? rec.text_en
          : typeof rec.text === "string"
            ? rec.text
            : null;
      if (id && text !== null) {
        out[id] = sanitizeSupportTranslation(text);
      }
    }
  }
  const recordMap = parsed.messages_en;
  if (recordMap && typeof recordMap === "object" && !Array.isArray(recordMap)) {
    for (const [id, val] of Object.entries(recordMap as Record<string, unknown>)) {
      if (typeof val === "string") {
        out[id] = sanitizeSupportTranslation(val);
      }
    }
  }
  return out;
}

export async function translateSupportThread(opts: {
  readonly completer: Completer;
  readonly storage: SupportTranslationStorage;
  readonly ticket: TicketTranslationRecord;
  readonly force?: boolean;
  readonly now?: () => Date;
}): Promise<TranslateThreadResult> {
  const { completer, storage, ticket, force = false } = opts;
  const now = opts.now ?? (() => new Date());
  const clientLocale = extractClientLocale(ticket.context);
  const existing = currentTranslation(ticket);
  const messages = ticket.messages.filter((message) => message.visibility === "public");

  if (!force && isCacheCompleteForMessages(existing, messages)) {
    return {
      ticket_id: ticket.id,
      client_locale: clientLocale,
      cached: existing,
      from_cache: true,
    };
  }

  const messagesToTranslate =
    !force && existing
      ? messages.filter((m) => typeof existing.messages_en[m.id] !== "string")
      : messages;

  const fallbackLang = resolveSupportLanguage(existing?.detected_language_code) ??
    resolveSupportLanguage(clientLocale) ?? { code: "en", name: "English" };

  const payload = {
    locale_hint: existing?.detected_language_code ?? clientLocale,
    subject: ticket.subject,
    messages: messagesToTranslate.map((m) => ({
      id: m.id,
      from: m.from_staff ? "dembrane" : "customer",
      body: m.body,
    })),
  };

  const completion = await withPayer({ internal: "support_translation" }, () =>
    completer.complete({
      group: "multi_modal_fast",
      system: THREAD_TRANSLATION_SYSTEM,
      user: JSON.stringify(payload),
      temperature: 0,
      thinkingBudget: 0,
      jsonSchema: THREAD_TRANSLATION_SCHEMA,
    }),
  );

  const parsed = parseModelJsonObject(completion.text);
  const rawCode =
    typeof parsed.detected_language_code === "string" ? parsed.detected_language_code : null;
  const rawName =
    typeof parsed.detected_language_name === "string" ? parsed.detected_language_name : null;
  const resolvedDetected =
    resolveSupportLanguage(rawCode) ?? resolveSupportLanguage(rawName) ?? fallbackLang;

  const freshMessages = extractMessagesEnMap(parsed);
  const mergedMessagesEn: Record<string, string> = {};
  for (const m of messages) {
    const fresh = freshMessages[m.id];
    const prior = !force ? existing?.messages_en[m.id] : undefined;
    mergedMessagesEn[m.id] = fresh ?? prior ?? sanitizeSupportTranslation(m.body);
  }

  const subjectEnRaw =
    typeof parsed.subject_en === "string" && parsed.subject_en.trim()
      ? parsed.subject_en
      : (existing?.subject_en ?? ticket.subject);

  const cached: CachedThreadTranslation = {
    detected_language_code: resolvedDetected.code,
    detected_language_name: resolvedDetected.name,
    subject_en: sanitizeSupportTranslation(subjectEnRaw),
    messages_en: mergedMessagesEn,
    translated_at: now().toISOString(),
  };

  await storage.saveCachedThreadTranslation(ticket.id, cached, ticket.version);

  return {
    ticket_id: ticket.id,
    client_locale: clientLocale,
    cached,
    from_cache: false,
  };
}

export function resolveReplyTargetLanguage(opts: {
  readonly requestedTarget?: string | null | undefined;
  readonly cached?: CachedThreadTranslation | null | undefined;
  readonly clientLocale?: string | null | undefined;
}): LanguageDescriptor {
  const target =
    resolveSupportLanguage(opts.requestedTarget) ??
    resolveSupportLanguage(opts.cached?.detected_language_code) ??
    resolveSupportLanguage(opts.clientLocale);

  if (!target) {
    throw new BadRequestError("request.invalid", {
      message:
        "Choose a target language or translate the thread first so the customer's language is known.",
    });
  }
  return target;
}

export async function translateSupportReply(opts: {
  readonly completer: Completer;
  readonly body: string;
  readonly target: LanguageDescriptor;
}): Promise<ReplyTranslationResult> {
  const { completer, body, target } = opts;
  const glossary = loadSupportGlossary();
  const langRules = glossary.languages[target.code];

  const userPayload = {
    target_language_code: target.code,
    target_language_name: target.name,
    glossary: {
      keep: glossary.keep,
      notes: glossary.notes,
      ...(langRules?.register ? { register: langRules.register } : {}),
      ...(langRules?.terms ? { terms: langRules.terms } : {}),
    },
    reply_body: body,
  };

  const completion = await withPayer({ internal: "support_translation" }, () =>
    completer.complete({
      group: "multi_modal_fast",
      system: REPLY_TRANSLATION_SYSTEM,
      user: JSON.stringify(userPayload),
      temperature: 0.1,
      thinkingBudget: 0,
      jsonSchema: REPLY_TRANSLATION_SCHEMA,
    }),
  );

  const parsed = parseModelJsonObject(completion.text);
  const translatedRaw =
    typeof parsed.translated_body === "string" && parsed.translated_body.trim()
      ? parsed.translated_body
      : body;
  const backRaw =
    typeof parsed.back_translation_en === "string" && parsed.back_translation_en.trim()
      ? parsed.back_translation_en
      : translatedRaw;

  const resolvedTarget =
    resolveSupportLanguage(
      typeof parsed.target_language_code === "string" ? parsed.target_language_code : null,
    ) ?? target;

  return {
    translated_body: sanitizeSupportTranslation(translatedRaw),
    back_translation_en: sanitizeSupportTranslation(backRaw),
    target_language_code: resolvedTarget.code,
    target_language_name: resolvedTarget.name,
  };
}

export function drizzleSupportTranslationStorage(db: Db): SupportTranslationStorage {
  return {
    async getTicketForTranslation(ticketId: string): Promise<TicketTranslationRecord | null> {
      const [row] = await db
        .select({
          id: schema.support_ticket.id,
          subject: schema.support_ticket.subject,
          context: schema.support_ticket.context,
          version: schema.support_ticket.version,
        })
        .from(schema.support_ticket)
        .where(eq(schema.support_ticket.id, ticketId))
        .limit(1);

      if (!row) return null;

      const messages = await db
        .select({
          id: schema.support_ticket_message.id,
          body: schema.support_ticket_message.body,
          from_staff: schema.support_ticket_message.fromStaff,
          visibility: schema.support_ticket_message.visibility,
        })
        .from(schema.support_ticket_message)
        .where(
          and(
            eq(schema.support_ticket_message.ticketId, ticketId),
            eq(schema.support_ticket_message.visibility, "public"),
          ),
        )
        .orderBy(
          asc(schema.support_ticket_message.createdAt),
          asc(schema.support_ticket_message.id),
        );

      const context =
        row.context && typeof row.context === "object" && !Array.isArray(row.context)
          ? (row.context as Record<string, unknown>)
          : {};

      return {
        id: row.id,
        subject: row.subject,
        context,
        version: row.version,
        messages,
      };
    },

    async saveCachedThreadTranslation(
      ticketId: string,
      cached: CachedThreadTranslation,
      version: number,
    ): Promise<void> {
      // Merge into support_ticket.context without touching support_ticket.version,
      // so an open staff reply tab is never invalidated by translating a thread.
      const [saved] = await db
        .update(schema.support_ticket)
        .set({
          context: sql`jsonb_set(coalesce(${schema.support_ticket.context}, '{}'::jsonb), '{staff_translation}', ${JSON.stringify(cached)}::jsonb, true)`,
        })
        .where(
          and(eq(schema.support_ticket.id, ticketId), eq(schema.support_ticket.version, version)),
        )
        .returning({ id: schema.support_ticket.id });
      if (!saved) throw new ConflictError("support.ticket_changed");
    },
  };
}
