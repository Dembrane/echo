// A seeded live Popcorn session of N tables with realistic transcript length and a fake model that
// answers every request shape of the tick (one phrase at a time, or batched), counting calls and
// estimated tokens per kind. Copied into packages/popcorn/test/fixtures/tick/ to run (see run-measure.sh).
import { createDb, migrate } from "@dembrane/db";
import { type CompletionRequest, FakeCompleter } from "@dembrane/llm";
import postgres from "postgres";
import type { Json } from "../../../src/py";
import type { TickDeps } from "../../../src/tick/run";
import { tickDeps } from "../../../src/worker";
import { NO_ANALYSIS } from "./analysis";
import { runPopcornTick } from "./scoped";
import { freshDatabase } from "./seed";

export const ids = {
  user: "d1000000-0000-4000-8000-0000000000f1",
  appUser: "a1000000-0000-4000-8000-0000000000f1",
  project: "f1000000-0000-4000-8000-0000000000f1",
  loop: "ca100000-0000-4000-8000-0000000000f1",
};
export const conv = (i: number) => `c1200000-0000-4000-8000-${String(i).padStart(12, "0")}`;

const TOPICS = ["night buses", "the market square", "rent levels", "tree planting", "the library"];
const TAILS = [
  "before winter arrives",
  "so shopkeepers survive",
  "while children sleep",
  "without raising taxes",
  "after dark downtown",
  "for elderly neighbours",
  "during school holidays",
  "alongside cycling lanes",
  "despite budget worries",
  "because commuters queue",
  "unless volunteers help",
  "beyond this summer",
];
const FILLER =
  "and the people at the table went on to explain how that plays out in their own street and what it would take";
export const sentence = (i: number, k: number) =>
  `Table ${i} says ${TOPICS[(i + k) % TOPICS.length]} matters ${TAILS[k % TAILS.length]}, ${FILLER}.`;
const SAID = /Table \d+ says [^,.\n]+/g;

/** Token estimate: four characters a token, the same rule on both sides of every comparison. */
export const tokens = (s: string) => Math.ceil([...s].length / 4);

const label = (r: CompletionRequest) => {
  const schema = r.jsonSchema as
    | { required?: string[]; properties?: Record<string, { items?: { required?: string[] } }> }
    | undefined;
  const req = (schema?.required ?? []).join(",");
  const row = (schema?.properties?.results?.items?.required ?? []).join(",");
  if (req === "items") return "extract";
  if (req === "grounded,quote,reason") return "validate";
  if (row.includes("grounded")) return "validate";
  if (req.startsWith("kind,")) return "classify";
  if (row.includes("kind")) return "classify";
  if (req === "phrase") return "rewrite";
  if (row.includes("question")) return "rewrite";
  if (req === "positions") return "positions";
  if (req === "collides" || req === "collisions") return "collisions";
  if (req.startsWith("valid")) return "tension-verify";
  if (req === "handed") return "handed";
  if (req === "same_as,swapped,why" || req.startsWith("same_as")) return "dedupe";
  if (req.includes("knot")) return "write";
  return req || "other";
};

export interface Asked {
  label: string;
  group: string;
  thinking: number | undefined;
  inTokens: number;
  outTokens: number;
}

export async function costSession(
  admin: string,
  name: string,
  conversations: number,
  o: { sentences?: number; phrases?: number } = {},
) {
  const sentences = o.sentences ?? 60;
  const phrasesPerConv = o.phrases ?? 10;
  const url = await freshDatabase(admin, name);
  await migrate(url, { appEnv: "test" });
  const database = createDb({ url, poolMax: 6 });
  const raw = postgres(url, { max: 2, onnotice: () => {} });
  const asked: Asked[] = [];
  const quoteIn = (user: string, phrase: string) => {
    const t = phrase.match(/Table (\d+)/)?.[0];
    const own = t
      ? [...user.matchAll(new RegExp(`${t} says [^,.\\n]+`, "g"))].map((m) => m[0])
      : [];
    const exact = own.find((s) => s.startsWith(phrase.trim()) || phrase.trim().startsWith(s));
    return exact ?? own[0] ?? phrase.trim();
  };
  const fake = new FakeCompleter().on(
    () => true,
    (r: CompletionRequest) => {
      const user = typeof r.user === "string" ? r.user : r.user.join("\n");
      const kind = label(r);
      const said = [...new Set(user.match(SAID) ?? [])];
      // The phrases a batched request carries, as numbered lines "[n] phrase" after the transcript.
      const listed = [...user.matchAll(/^\[(\d+)\] (.*)$/gm)].map((m) => ({
        n: Number(m[1]),
        phrase: m[2] as string,
      }));
      let answer: unknown = {};
      if (kind === "extract")
        answer = { items: said.slice(0, phrasesPerConv).map((phrase) => ({ phrase })) };
      else if (kind === "validate") {
        if (listed.length)
          answer = {
            results: listed.map((l) => ({
              id: l.n,
              phrase: l.phrase,
              grounded: true,
              quote: quoteIn(user, l.phrase),
              reason: "said",
            })),
          };
        else {
          const phrase = user.split("POPCORN PHRASE:\n")[1] ?? "";
          answer = { grounded: true, quote: quoteIn(user, phrase), reason: "said" };
        }
      } else if (kind === "classify") {
        const one = (phrase: string) => ({
          kind: phrase.includes("the library") ? "question" : "need",
          qualifiers: [],
          question_form: false,
          target: "",
          reason: "r",
        });
        if (listed.length)
          answer = {
            results: listed.map((l) => ({ id: l.n, phrase: l.phrase, ...one(l.phrase) })),
          };
        else answer = one(user.split("PHRASE:\n")[1] ?? "");
      } else if (kind === "rewrite") {
        if (listed.length)
          answer = {
            results: listed.map((l) => ({
              id: l.n,
              statement: l.phrase,
              question: "What about the library?",
            })),
          };
        else answer = { phrase: "What about the library?" };
      } else if (kind === "positions")
        answer = {
          positions: said.slice(-2).map((s) => ({
            position: s.slice(s.indexOf("says ") + 5),
            holder: "a table",
            kind: "want",
            hedged: false,
            quote: s,
          })),
        };
      else if (kind === "collisions") {
        // Positions on one topic collide: each focal position with the next two on its topic, in the listing.
        const lines = [...user.matchAll(/^(P\d+) \[[^\]]*\] (.*)$/gm)].map((m) => ({
          id: m[1] as string,
          text: m[2] as string,
        }));
        const topicOf = (t: string) => TOPICS.find((x) => t.includes(x));
        const partners = (focal: string) => {
          const at = lines.findIndex((l) => l.id === focal);
          const topic = topicOf(lines[at]?.text ?? "");
          return lines
            .filter((l, i) => i !== at && topic && topicOf(l.text) === topic)
            .slice(0, 2)
            .map((l) => l.id);
        };
        if (user.includes("FOCAL POSITIONS: "))
          answer = {
            collisions: (user.split("FOCAL POSITIONS: ")[1] ?? "")
              .split(", ")
              .flatMap((focal) =>
                partners(focal).map((other) => ({ focal, other, zero_sum: 0.9, why: "opposed" })),
              ),
          };
        else {
          const focal = user.match(/FOCAL POSITION: (P\d+)/)?.[1] ?? "";
          answer = {
            collides: partners(focal).map((id) => ({ id, zero_sum: 0.9, why: "opposed" })),
          };
        }
      } else if (kind === "tension-verify") {
        const a = user.match(/\nA \([^\n]*\n\s+said: "([^"]*)"/)?.[1] ?? "";
        const b = user.match(/\nB \([^\n]*\n\s+said: "([^"]*)"/)?.[1] ?? "";
        answer = {
          valid: true,
          why: "opposed",
          poleA: "more",
          poleB: "less",
          quotesA: [a],
          quotesB: [b],
        };
      } else if (kind === "dedupe") answer = { same_as: "", swapped: false, why: "" };
      else if (kind === "write")
        answer = { poleA: "More", poleB: "Less", knot: "a knot", toResolve: "to resolve?" };
      const text = JSON.stringify(answer);
      asked.push({
        label: kind,
        group: r.group,
        thinking: r.thinkingBudget,
        inTokens: tokens(`${r.system ?? ""}${user}`),
        outTokens: tokens(text),
      });
      return text;
    },
  );
  const quiet = { info() {}, warn() {}, error() {}, debug() {} } as never;
  const deps = (over: Partial<TickDeps> = {}): TickDeps => ({
    ...tickDeps(
      {
        db: database.db,
        logger: quiet,
        completer: fake,
        flags: { present: true, canvas: true },
        participantBaseUrl: "http://localhost:5174",
        adminBaseUrl: "http://localhost:5173",
        databaseUrl: "unused",
        analysis: () => NO_ANALYSIS,
      },
      crypto.randomUUID(),
      NO_ANALYSIS,
    ),
    similar: async (_p, texts) =>
      new Map(texts.map((t) => [t, TOPICS.map((topic) => (t.includes(topic) ? 1 : 0.01))])),
    requestMap: async () => true,
    heartbeatMs: 1000,
    ...over,
  });
  const spoken = new Map<number, number>();
  const say = async (i: number, n = 1) => {
    const at = new Date(Date.UTC(2026, 9, 13, 9) + i * 1000).toISOString();
    await raw`insert into conversation (id, project_id, participant_name, created_at, duration)
      values (${conv(i)}, ${ids.project}, ${`Table ${i}`}, ${at}, 600) on conflict do nothing`;
    const from = spoken.get(i) ?? 0;
    spoken.set(i, from + n);
    const text = Array.from({ length: n }, (_, k) => sentence(i, from + k)).join(" ");
    const when = new Date(Date.UTC(2026, 9, 13, 10) + (from + 1) * 1000 + i).toISOString();
    await raw`insert into conversation_chunk (id, conversation_id, transcript, timestamp, created_at)
      values (${crypto.randomUUID()}, ${conv(i)}, ${text}, ${when}, ${when})`;
  };
  await raw`insert into directus_users (id, email) values (${ids.user}, 'session@example.com')`;
  await raw`insert into app_user (id, directus_user_id) values (${ids.appUser}, ${ids.user})`;
  await raw`insert into project (id, name, language, directus_user_id, is_conversation_allowed,
    is_canvas_enabled, anonymize_transcripts, visibility)
    values (${ids.project}, 'Session', 'en', ${ids.user}, true, true, false, 'workspace')`;
  await raw`insert into project_report (id, project_id, kind, status, user_instructions, content, public_token, date_created)
    values (11, ${ids.project}, 'popcorn', 'published', '', '', 'session-token', now())`;
  await raw`insert into canvas_config_revision (id, report_id, popcorn_settings, created_at, cadence_minutes)
    values (${crypto.randomUUID()}, 11, ${raw.json({
      title: "Session",
      presentation: { blocks: ["popcorn", "tensions", "stakeholders", "map"] },
    })}, now(), 2)`;
  await raw`insert into agent_loop (id, project_id, report_id, name, status, expires_at, cadence_minutes,
    acting_directus_user_id, failure_count, caps, popcorn_state, created_at)
    values (${ids.loop}, ${ids.project}, 11, 'Session', 'paused', '2026-09-01T09:00:00Z', 2, ${ids.user}, 0,
      ${raw.json({ kind: "popcorn" })}, ${raw.json({})}, now())`;
  for (let i = 1; i <= conversations; i++) await say(i, sentences);
  const chars = [...sentence(1, 0).repeat(sentences)].length;
  return {
    chars,
    say,
    async read(kind: string, finished: string[] | null = null) {
      const from = asked.length;
      const out = await runPopcornTick(deps(), ids.loop, kind, crypto.randomUUID(), finished);
      return { out, calls: asked.slice(from) };
    },
    async goLive() {
      await raw`update agent_loop set status = 'active', expires_at = now() + interval '3 hours' where id = ${ids.loop}`;
    },
    async state() {
      const [row] = await raw`select popcorn_state from agent_loop where id = ${ids.loop}`;
      return row?.popcorn_state as Json;
    },
    async close() {
      await raw.end();
      await database.close();
    },
  };
}

export function summarize(calls: readonly Asked[]) {
  const by: Record<string, { calls: number; inTokens: number; outTokens: number }> = {};
  const groups: Record<string, number> = {};
  const thinkingOff: Record<string, number> = {};
  for (const c of calls) {
    const b = by[c.label] ?? { calls: 0, inTokens: 0, outTokens: 0 };
    by[c.label] = b;
    b.calls++;
    b.inTokens += c.inTokens;
    b.outTokens += c.outTokens;
    groups[c.group] = (groups[c.group] ?? 0) + 1;
    if (c.thinking === 0) thinkingOff[c.label] = (thinkingOff[c.label] ?? 0) + 1;
  }
  const total = {
    calls: calls.length,
    inTokens: calls.reduce((n, c) => n + c.inTokens, 0),
    outTokens: calls.reduce((n, c) => n + c.outTokens, 0),
  };
  return { total, by, groups, thinkingOff };
}
