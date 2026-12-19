import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { PREVIOUS_TOPICS, SUPERSEDED_PROMPTS } from "./previous-defaults";

const { languages, verification_topic, verification_topic_translations: translations } = schema;

/** The languages topic translations point at, as the Python stack seeded them. */
export const DEFAULT_LANGUAGES = [
  { code: "en-US", name: "English (United States)", direction: "ltr" },
  { code: "nl-NL", name: "Dutch (Netherlands)", direction: "ltr" },
  { code: "de-DE", name: "German (Germany)", direction: "ltr" },
  { code: "es-ES", name: "Spanish (Spain)", direction: "ltr" },
  { code: "fr-FR", name: "French (France)", direction: "ltr" },
  { code: "it-IT", name: "Italian (Italy)", direction: "ltr" },
  { code: "uk-UA", name: "Ukrainian (Ukraine)", direction: "ltr" },
  { code: "cs-CZ", name: "Czech (Czech Republic)", direction: "ltr" },
] as const;

interface DefaultTopic {
  readonly key: string;
  readonly icon: string;
  readonly sort: number;
  /** What to include in a single receipt summary, without the standalone card's layout. */
  readonly focus: string;
  /** The instruction in English: what the database holds and every other language reads. */
  readonly prompt: string;
  /** The approved Dutch instruction, used when the project's language is Dutch. */
  readonly promptNl: string;
  readonly labels: Readonly<Record<(typeof DEFAULT_LANGUAGES)[number]["code"], string>>;
}

/**
 * The global topics every project offers (ECHO-1052), in the order hosts see them. Short,
 * checkable drafts a table can read aloud and correct: the shared rules (length, "one
 * person" versus "the group", first and last line) live in generate_artifact. The keys
 * are the ones the Python stack seeded, so stored selections keep working; `heard` is new.
 * Labels other than English and Dutch are model-translated.
 */
export const DEFAULT_TOPICS: readonly DefaultTopic[] = [
  {
    key: "agreements",
    focus: "Main points, common ground and unresolved differences.",
    icon: ":white_check_mark:",
    sort: 1,
    prompt:
      "List 3 to 5 main points that were made and not contested, one sentence each, at most 20 words. " +
      "If views differed, add 'Also heard:' with 1 or 2 of them. If no view differed, add nothing.",
    promptNl:
      "Noem 3 tot 5 hoofdpunten die zijn genoemd en niet zijn weersproken, elk één zin van hooguit 20 woorden. " +
      "Verschilden de meningen, voeg dan 'Ook gehoord:' toe met 1 of 2 daarvan. " +
      "Verschilde geen enkele mening, voeg dan niets toe.",
    labels: {
      "en-US": "Table check",
      "nl-NL": "Tafelcheck",
      "de-DE": "Tischcheck",
      "es-ES": "Repaso de la mesa",
      "fr-FR": "Point de la table",
      "it-IT": "Verifica del tavolo",
      "uk-UA": "Перевірка за столом",
      "cs-CZ": "Kontrola u stolu",
    },
  },
  {
    key: "disagreements",
    focus: "Opposing views and the reasons on each side.",
    icon: ":warning:",
    sort: 2,
    prompt:
      "List up to 3 points where views stayed different. For each, give each side in one neutral sentence, " +
      "without saying who is right. If no views differed, say so in one short sentence.",
    promptNl:
      "Noem hooguit 3 punten waar de meningen verschillend bleven. Geef per punt elke kant in één neutrale zin, " +
      "zonder te zeggen wie gelijk heeft. Verschilden er geen meningen, zeg dat dan in één korte zin.",
    labels: {
      "en-US": "Differences",
      "nl-NL": "Verschillen",
      "de-DE": "Unterschiede",
      "es-ES": "Diferencias",
      "fr-FR": "Différences",
      "it-IT": "Differenze",
      "uk-UA": "Розбіжності",
      "cs-CZ": "Rozdíly",
    },
  },
  {
    key: "actions",
    focus: "Proposed actions, agreed next steps and who volunteered.",
    icon: ":arrow_upper_right:",
    sort: 3,
    prompt:
      "List up to 5 actions or proposals that were said out loud, with who or what was named, if anyone. " +
      "Mark an action 'agreed' only when the transcript shows it was agreed. Do not add actions nobody said.",
    promptNl:
      "Noem hooguit 5 acties of voorstellen die hardop zijn genoemd, met wie of wat erbij genoemd werd. " +
      "Markeer een actie alleen als 'afgesproken' als uit het gesprek blijkt dat die is afgesproken. " +
      "Voeg geen acties toe die niemand noemde.",
    labels: {
      "en-US": "Decisions and actions",
      "nl-NL": "Besluiten en acties",
      "de-DE": "Entscheidungen und Aufgaben",
      "es-ES": "Decisiones y acciones",
      "fr-FR": "Décisions et actions",
      "it-IT": "Decisioni e azioni",
      "uk-UA": "Рішення та дії",
      "cs-CZ": "Rozhodnutí a úkoly",
    },
  },
  {
    key: "gems",
    focus: "Briefly mentioned ideas or stories that could matter.",
    icon: ":mag:",
    sort: 4,
    prompt:
      "List up to 3 ideas or stories that were mentioned only briefly but could matter, each in one sentence " +
      "using the speaker's own words where possible.",
    promptNl:
      "Noem hooguit 3 ideeën of verhalen die maar kort genoemd werden maar ertoe kunnen doen, elk in één zin, " +
      "zo veel mogelijk in de eigen woorden van de spreker.",
    labels: {
      "en-US": "Ideas worth keeping",
      "nl-NL": "Ideeën om te bewaren",
      "de-DE": "Ideen, die bleiben sollten",
      "es-ES": "Ideas para guardar",
      "fr-FR": "Idées à garder",
      "it-IT": "Idee da conservare",
      "uk-UA": "Ідеї, які варто зберегти",
      "cs-CZ": "Nápady, které stojí za to uchovat",
    },
  },
  {
    key: "truths",
    focus: "Problems, risks or doubts in the words people used.",
    icon: ":eyes:",
    sort: 5,
    prompt:
      "List up to 3 difficult points that were named in the conversation: problems, risks or doubts. " +
      "Use the words that were used. Do not judge people.",
    promptNl:
      "Noem hooguit 3 lastige punten die in het gesprek zijn benoemd: problemen, risico's of twijfels. " +
      "Gebruik de woorden die zijn gebruikt. Oordeel niet over mensen.",
    labels: {
      "en-US": "Hard points",
      "nl-NL": "Lastige punten",
      "de-DE": "Schwierige Punkte",
      "es-ES": "Puntos difíciles",
      "fr-FR": "Points difficiles",
      "it-IT": "Punti difficili",
      "uk-UA": "Складні моменти",
      "cs-CZ": "Obtížné body",
    },
  },
  {
    key: "heard",
    focus: "What was said, in order, using the speakers’ own words.",
    icon: ":ear:",
    sort: 6,
    prompt:
      "Give back what was said in up to 5 short points, in the speaker's own words where possible, " +
      "in the order it was said. No interpretation.",
    promptNl:
      "Geef in hooguit 5 korte punten terug wat er is gezegd, zo veel mogelijk in de eigen woorden van de " +
      "spreker en in de volgorde waarin het gezegd is. Geen interpretatie.",
    labels: {
      "en-US": "What we heard",
      "nl-NL": "Wat we hoorden",
      "de-DE": "Was wir gehört haben",
      "es-ES": "Lo que escuchamos",
      "fr-FR": "Ce que nous avons entendu",
      "it-IT": "Cosa abbiamo sentito",
      "uk-UA": "Що ми почули",
      "cs-CZ": "Co jsme slyšeli",
    },
  },
  {
    key: "moments",
    focus: "Changes of view and what prompted them.",
    icon: ":rocket:",
    sort: 7,
    prompt:
      "Name up to 2 moments where a view changed, saying what changed it. " +
      "If no view changed, say so in one short sentence.",
    promptNl:
      "Noem hooguit 2 momenten waarop een standpunt veranderde en wat dat veroorzaakte. " +
      "Veranderde er geen standpunt, zeg dat dan in één korte zin.",
    labels: {
      "en-US": "Turning points",
      "nl-NL": "Kantelpunten",
      "de-DE": "Wendepunkte",
      "es-ES": "Puntos de inflexión",
      "fr-FR": "Tournants",
      "it-IT": "Punti di svolta",
      "uk-UA": "Поворотні моменти",
      "cs-CZ": "Zlomové okamžiky",
    },
  },
];

/** The key a project falls back to when it selected nothing: one topic, so no picker. */
export const DEFAULT_TOPIC_KEY = "agreements";

/** Only unedited global topics can use a built-in translation or receipt focus. */
export function shippedTopic(key: string, stored: string | null) {
  const topic = DEFAULT_TOPICS.find((t) => t.key === key);
  if (!topic || stored === null) return undefined;
  return stored === topic.prompt || SUPERSEDED_PROMPTS[key]?.includes(stored) ? topic : undefined;
}

/**
 * The instruction for a global topic in the project's language: the approved Dutch text
 * for a Dutch project, otherwise the current English. A stored text that is the current
 * English or one the topic shipped with before (SUPERSEDED_PROMPTS) counts as not edited;
 * a topic someone edited in the database keeps its own text in every language.
 */
export function defaultTopicPrompt(
  key: string,
  stored: string | null,
  language: string | null | undefined,
): string | null {
  const topic = shippedTopic(key, stored);
  if (!topic) return stored;
  return (language ?? "").toLowerCase().startsWith("nl") ? topic.promptNl : topic.prompt;
}

export interface SeedTopicsResult {
  readonly topicsAdded: number;
  /** Global topics still on an earlier shipped text, moved to the new prompt, sort and icon. */
  readonly topicsUpdated: number;
  readonly translationsAdded: number;
  readonly translationsUpdated: number;
}

/**
 * Adds any missing default language, global topic and label, and resets a changed label, as
 * the Python API did at startup. A global topic still holding the text the Python stack
 * seeded, or one it shipped with since (SUPERSEDED_PROMPTS), moves to the current prompt,
 * sort and icon; one someone edited is left alone.
 */
export async function seedDefaultTopics(db: Db): Promise<SeedTopicsResult> {
  return db.transaction(async (tx) => {
    // Translations have no unique key, so concurrent runs are serialized instead.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('verify:default_topics', 0))`,
    );
    await tx
      .insert(languages)
      .values(DEFAULT_LANGUAGES.map((l) => ({ ...l })))
      .onConflictDoNothing();
    const now = new Date().toISOString();
    let topicsAdded = 0;
    let topicsUpdated = 0;
    let translationsAdded = 0;
    let translationsUpdated = 0;
    for (const topic of DEFAULT_TOPICS) {
      const added = await tx
        .insert(verification_topic)
        .values({
          key: topic.key,
          icon: topic.icon,
          sort: topic.sort,
          prompt: topic.prompt,
          date_created: now,
        })
        .onConflictDoNothing()
        .returning({ key: verification_topic.key });
      topicsAdded += added.length;
      // A project's own topic under a default key is not ours to relabel.
      const [global] = await tx
        .select({ key: verification_topic.key })
        .from(verification_topic)
        .where(and(eq(verification_topic.key, topic.key), isNull(verification_topic.project_id)));
      if (!global) continue;
      const old = [
        PREVIOUS_TOPICS.find((t) => t.key === topic.key)?.prompt,
        ...(SUPERSEDED_PROMPTS[topic.key] ?? []),
      ].filter((p): p is string => Boolean(p));
      if (old.length) {
        const moved = await tx
          .update(verification_topic)
          .set({ prompt: topic.prompt, icon: topic.icon, sort: topic.sort, date_updated: now })
          .where(
            and(
              eq(verification_topic.key, topic.key),
              isNull(verification_topic.project_id),
              inArray(verification_topic.prompt, old),
            ),
          )
          .returning({ key: verification_topic.key });
        topicsUpdated += moved.length;
      }
      const existing = await tx
        .select()
        .from(translations)
        .where(eq(translations.verification_topic_key, topic.key));
      for (const [code, label] of Object.entries(topic.labels)) {
        const row = existing.find((t) => t.languages_code === code);
        if (!row) {
          await tx
            .insert(translations)
            .values({ verification_topic_key: topic.key, languages_code: code, label });
          translationsAdded++;
        } else if (row.label !== label) {
          await tx.update(translations).set({ label }).where(eq(translations.id, row.id));
          translationsUpdated++;
        }
      }
    }
    return { topicsAdded, topicsUpdated, translationsAdded, translationsUpdated };
  });
}
