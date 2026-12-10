import { createDb, migrate } from "@dembrane/db";
import { type CompletionRequest, FakeCompleter } from "@dembrane/llm";
import postgres from "postgres";
import type { Json } from "../../../src/py";
import type { TickDeps } from "../../../src/tick/run";
import { tickDeps } from "../../../src/worker";
import { NO_ANALYSIS } from "./analysis";
import { runPopcornTick } from "./scoped";
import { freshDatabase } from "./seed";

/** A session of N tables with a model that answers every pass and counts what it was asked. */
export const ids = {
  user: "d1000000-0000-4000-8000-00000000000b",
  appUser: "a1000000-0000-4000-8000-00000000000b",
  project: "f1000000-0000-4000-8000-00000000000b",
  loop: "ca100000-0000-4000-8000-00000000000b",
};
export const conv = (i: number) => `c1200000-0000-4000-8000-${String(i).padStart(12, "0")}`;

const TOPICS = ["night buses", "the market square", "rent levels", "tree planting", "the library"];
// Each thing a table says has its own words, or the deck holds it back as a repeat.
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
export const sentence = (i: number, k: number) =>
  `Table ${i} says ${TOPICS[(i + k) % TOPICS.length]} matters ${TAILS[k % TAILS.length]}.`;

const label = (r: CompletionRequest) => {
  const req = ((r.jsonSchema as { required?: string[] } | undefined)?.required ?? []).join(",");
  if (req === "items") return "extract";
  if (req === "grounded,quote,reason") return "validate";
  if (req.startsWith("kind,")) return "classify";
  if (req === "positions") return "positions";
  if (req === "collides" || req === "collisions") return "collisions";
  if (req.startsWith("valid")) return "tension-verify";
  return req || "other";
};
export const SESSION_WIDE = ["collisions", "tension-verify"];

export async function session(admin: string, name: string, conversations: number) {
  const url = await freshDatabase(admin, name);
  await migrate(url, { appEnv: "test" });
  const database = createDb({ url, poolMax: 6 });
  const raw = postgres(url, { max: 2, onnotice: () => {} });
  const asked: { label: string; user: string }[] = [];
  const maps: string[] = [];
  const fake = new FakeCompleter().on(
    () => true,
    (r: CompletionRequest) => {
      const user = typeof r.user === "string" ? r.user : r.user.join("\n");
      const kind = label(r);
      asked.push({ label: kind, user });
      const said = [...new Set(user.match(/Table \d+ says [^.\n]+/g) ?? [])];
      if (kind === "extract")
        return JSON.stringify({ items: said.slice(-5).map((phrase) => ({ phrase })) });
      if (kind === "validate") {
        const phrase = user.split("POPCORN PHRASE:\n")[1] ?? "";
        return JSON.stringify({ grounded: true, quote: phrase.trim(), reason: "said" });
      }
      if (kind === "classify")
        return JSON.stringify({
          kind: "need",
          qualifiers: [],
          question_form: false,
          target: "",
          reason: "",
        });
      if (kind === "positions")
        return JSON.stringify({
          positions: said.slice(-2).map((s) => ({
            position: s.slice(s.indexOf("says ") + 5),
            holder: "a table",
            kind: "want",
            hedged: false,
            quote: s,
          })),
        });
      // Every focal position of a batch collides with the one listed first.
      if (kind === "collisions" && user.includes("FOCAL POSITIONS: ")) {
        const first = user.match(/^P\d+/m)?.[0] ?? "P1";
        return JSON.stringify({
          collisions: (user.split("FOCAL POSITIONS: ")[1] ?? "")
            .split(", ")
            .map((focal) => ({ focal, other: first, zero_sum: 0.9, why: "opposed" })),
        });
      }
      return JSON.stringify({});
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
    requestMap: async (projectId) => {
      maps.push(projectId);
      return true;
    },
    heartbeatMs: 1000,
    ...over,
  });

  const spoken = new Map<number, number>();
  /** A table says one more thing: its transcript changes. */
  const say = async (i: number, sentences = 1) => {
    const at = new Date(Date.UTC(2026, 9, 13, 9) + i * 1000).toISOString();
    await raw`insert into conversation (id, project_id, participant_name, created_at, duration)
      values (${conv(i)}, ${ids.project}, ${`Table ${i}`}, ${at}, 600) on conflict do nothing`;
    const from = spoken.get(i) ?? 0;
    spoken.set(i, from + sentences);
    const text = Array.from({ length: sentences }, (_, k) => sentence(i, from + k)).join(" ");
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
  for (let i = 1; i <= conversations; i++) await say(i, 3);

  return {
    raw,
    fake,
    maps,
    say,
    /** One read; the calls it made, counted by pass. */
    async read(kind: string, finished: string[] | null = null, over: Partial<TickDeps> = {}) {
      const from = asked.length;
      const out = await runPopcornTick(deps(over), ids.loop, kind, crypto.randomUUID(), finished);
      const calls = asked.slice(from);
      const by: Record<string, number> = {};
      for (const c of calls) by[c.label] = (by[c.label] ?? 0) + 1;
      return { out, calls, by, total: calls.length };
    },
    /** Another read holds the loop, as one still running does. */
    async hold() {
      await deps().ticks.claimLease(ids.loop, 1);
    },
    /** When the live chain's next read is booked, if it is. */
    async booked(): Promise<string[]> {
      const rows = await raw`select scheduled_at from scheduled_task
        where status = 'scheduled' and payload->>'tick_kind' = 'scheduled'`;
      return rows.map((r) => new Date(r.scheduled_at as string).toISOString());
    },
    async goLive() {
      await raw`update agent_loop set status = 'active', expires_at = now() + interval '3 hours'
        where id = ${ids.loop}`;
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
