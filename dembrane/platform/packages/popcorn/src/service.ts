import { createHash, randomBytes } from "node:crypto";
import { LockUnavailableError, NotFoundError, newId, RateLimitedError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import type { RateLimiter } from "@dembrane/ratelimit";
import { buildBundle, DEFAULT_LEGAL_BASIS } from "./bundle";
import {
  applyPublishedObjects,
  applyResultBindings,
  curatePresentation,
  type DeckAnalysis,
  type DeckObjects,
  NO_OBJECTS,
  withoutObjects,
} from "./deck";
import { publishNudge } from "./events";
import {
  asId,
  dict,
  directusTime,
  isRecord,
  type Json,
  list,
  orStr,
  parseDt,
  pyEqual,
  pyIso,
  strip,
  truthy,
} from "./py";
import { reportRoomViolations } from "./room";
import {
  DEFAULT_CADENCE_MINUTES,
  defaultSettings,
  FRAME_BLOCKS,
  LIVE_HOURS,
  LOOP_KIND,
  mergeSettings,
  normalizeSettings,
  REPORT_KIND,
  resolvePresentationSettings,
  syntheticFrameLocked,
  translationTargets,
  voiceHostNote,
} from "./settings";
import {
  freshState,
  isSyntheticSession,
  normalizeState,
  owesPublication,
  stateCounts,
} from "./state";
import {
  client,
  type PopcornStore,
  PUBLISH_TICK,
  popcornStore,
  type Row,
  type Sql,
  START_TICK,
} from "./storage";
import { pySplit } from "./text";
import { readingFingerprint } from "./tick/run";
import { translatedBundle } from "./translate";

/**
 * Popcorn sessions: one live deck per project, on the canvas loop machinery. A session is
 * a project_report row of kind popcorn with one canvas_config_revision (settings) and one
 * agent_loop (mode, expiry, extraction state). The loop's status carries the mode:
 * `paused` is manual (a refresh runs one tick), `active` is live (the two-minute chain
 * until `expires_at`, then back to manual).
 */

export interface PopcornFlags {
  readonly present: boolean;
  readonly canvas: boolean;
}

/** What a tick dispatch asks the queue for; the worker turns it into the tick workflow. */
export interface TickRequest {
  readonly loopId: string;
  readonly tickKind: string;
  readonly requestId: string;
}

export interface PopcornDeps {
  readonly db: Db;
  readonly store: PopcornStore;
  readonly deck: DeckAnalysis;
  readonly flags: PopcornFlags;
  readonly participantBaseUrl: string;
  readonly adminBaseUrl: string;
  /** Local development: the host deck links to the flow page, which is served. */
  readonly showFlow: boolean;
  /** Hands a tick to the worker now, inside the transaction that booked its backup row. */
  readonly dispatchTick: (tx: Sql, request: TickRequest) => Promise<void>;
  readonly limiter: RateLimiter;
  readonly logger: Logger;
  readonly now: () => Date;
}

export function popcornDeps(
  base: Omit<PopcornDeps, "store" | "now"> & { now?: () => Date },
): PopcornDeps {
  return { ...base, store: popcornStore(client(base.db)), now: base.now ?? (() => new Date()) };
}

const SETTINGS_LOCK_WAIT_MS = 5_000;
const CREATE_LOCK_WAIT_MS = 5_000;
const REFRESH_TTL_SECONDS = 20;

/** uuid5(NAMESPACE_URL, name), the deterministic ids the Python service minted. */
export function uuid5Url(name: string): string {
  const ns = Buffer.from("6ba7b8119dad11d180b400c04fd430c8", "hex");
  const hash = createHash("sha1").update(ns).update(name, "utf8").digest();
  const b = Buffer.from(hash.subarray(0, 16));
  b[6] = ((b[6] as number) & 0x0f) | 0x50;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** secrets.token_urlsafe(24) */
export function tokenUrlsafe(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

/** A Directus timestamp field as the dashboard read it. */
const iso = (v: unknown): string | null => directusTime(v);

// ── locks ─────────────────────────────────────────────────────────────

/**
 * One transaction holding an advisory lock on `key`, retried until the deadline. Busy or
 * unreachable answers 503 with the text the dashboard retries on; nothing is written.
 */
async function locked<T>(
  d: PopcornDeps,
  key: string,
  waitMs: number,
  busy: "popcorn.settings_busy" | "popcorn.creation_busy",
  fn: (store: PopcornStore, tx: Sql) => Promise<T>,
): Promise<T> {
  const sql = client(d.db);
  return (await sql.begin(async (tx) => {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const [r] = await tx`select pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) as ok`;
      if (r?.ok) break;
      if (Date.now() >= deadline) throw new LockUnavailableError(busy);
      await Bun.sleep(50);
    }
    return fn(popcornStore(tx), tx);
  })) as T;
}

export function settingsLock<T>(
  d: PopcornDeps,
  reportId: string,
  fn: (store: PopcornStore, tx: Sql) => Promise<T>,
): Promise<T> {
  return locked(
    d,
    `popcorn:settings-write:${reportId}`,
    SETTINGS_LOCK_WAIT_MS,
    "popcorn.settings_busy",
    fn,
  );
}

export function createLock<T>(
  d: PopcornDeps,
  projectId: string,
  fn: (store: PopcornStore, tx: Sql) => Promise<T>,
): Promise<T> {
  return locked(
    d,
    `popcorn:presentation-create:${projectId}`,
    CREATE_LOCK_WAIT_MS,
    "popcorn.creation_busy",
    fn,
  );
}

/** One press per twenty seconds per action; a second press lands on the tick already queued. */
export async function rateLimit(d: PopcornDeps, popcornId: string, action = "refresh") {
  const ok = await d.limiter.allow(
    { name: `popcorn:${action}`, capacity: 1, windowSeconds: REFRESH_TTL_SECONDS },
    popcornId,
  );
  if (!ok) throw new RateLimitedError("popcorn.just_refreshed");
}

// ── reads ─────────────────────────────────────────────────────────────

export function loopMode(loop: Row | null): string {
  return loop?.status === "active" ? "live" : "manual";
}

export function isPopcornLoop(loop: Row | null): boolean {
  const caps = loop?.caps;
  return isRecord(caps) && caps.kind === LOOP_KIND;
}

export async function loadSettingsFor(store: PopcornStore, report: Row): Promise<Json> {
  const config = await store.latestConfig(String(report.id));
  return normalizeSettings(config?.popcorn_settings, orStr(report.user_instructions, "Popcorn"));
}

/** A finish read that has not written its run within this long has stopped. */
const FINISH_READING_MS = 15 * 60_000;

/**
 * What the finish reads say about the loop: the conversations whose finish caused the last
 * read (null when a host's press or the live chain caused it), and whether the read under
 * way is one, so the dashboard shows it working without announcing it.
 */
export async function finishReadState(
  store: PopcornStore,
  loopId: string,
  run: Row | null,
  now: Date,
): Promise<{ after: Json[] | null; reading: boolean }> {
  const started = await store.startedFinishReads(loopId, 5);
  const last = run ? started.find((f) => f.run_id && String(f.run_id) === String(run.id)) : null;
  let after: Json[] | null = null;
  if (last) {
    const ids = list(dict(last.payload).conversation_ids).map(String);
    const rows = await store.conversationNames(ids);
    const names = new Map(rows.map((r) => [String(r.id), orStr(r.participant_name) || null]));
    after = ids.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id) ?? null }));
  }
  const newest = started[0];
  const claimed = newest ? new Date(String(newest.claimed_at)).getTime() : Number.NaN;
  const reading = Boolean(newest && !newest.run_id && now.getTime() - claimed < FINISH_READING_MS);
  return { after, reading };
}

function loopPayload(
  loop: Row | null,
  run: Row | null,
  nextAt: string | null,
  finish: { after: Json[] | null; reading: boolean } = { after: null, reading: false },
): Json | null {
  if (!loop) return null;
  const booking = liveBooking(loop);
  return {
    id: String(loop.id),
    status: loop.status ?? null,
    mode: loopMode(loop),
    expires_at: iso(loop.expires_at),
    // A booked start ("Ready by"): the time the host asked for and the first read, a fixed
    // lead before it. Null when nothing is booked.
    ready_by: booking ? iso(booking.readyBy) : null,
    starts_at: booking ? iso(booking.startsAt) : null,
    cadence_minutes: loop.cadence_minutes ?? null,
    next_read_at: nextAt,
    last_run_started_at: iso(run?.started_at),
    last_run_status: run?.status ?? null,
    last_run_detail: run?.detail ?? null,
    // The conversations whose finish caused the last read, and whether one is reading now.
    last_read_after: finish.after,
    reading_after_finish: finish.reading,
  };
}

export interface Captured {
  loop: Row | null;
  run: Row | null;
  config: Row | null;
  state: Json;
}

/** The session as the dashboard reads it; `capture` hands back the rows this read fetched. */
export async function popcornPayload(
  store: PopcornStore,
  report: Row,
  capture?: Partial<Captured>,
): Promise<Json> {
  const reportId = String(report.id);
  const loop = await store.loopForReport(reportId);
  const run = loop ? await store.latestRun(String(loop.id)) : null;
  const config = await store.latestConfig(reportId);
  const settings = normalizeSettings(
    config?.popcorn_settings,
    orStr(report.user_instructions, "Popcorn"),
  );
  const state = normalizeState(loop?.popcorn_state);
  if (capture) Object.assign(capture, { loop, run, config, state });
  const nextAt = loop ? ((await store.pendingTickTimes(String(loop.id)))[0] ?? null) : null;
  const finish = loop ? await finishReadState(store, String(loop.id), run, new Date()) : undefined;
  return {
    id: reportId,
    kind: REPORT_KIND,
    project_id: asId(report.project_id),
    name: settings.title,
    created_at: iso(report.date_created),
    updated_at: iso(loop?.updated_at),
    settings,
    // A synthetic demo's disclosure and notice are the demo's; the dashboard leaves them out.
    synthetic: isSyntheticSession(state),
    public_token: report.public_token ?? null,
    loop: loopPayload(loop, run, nextAt, finish),
    counts: stateCounts(state),
  };
}

/** What a first read would find: conversations with a transcript, and their words. */
export async function gatherTranscripts(store: PopcornStore, projectId: string): Promise<Json[]> {
  const { conversations, chunks } = await store.transcripts(projectId);
  const byConversation = new Map<string, string[]>();
  for (const chunk of chunks) {
    const cid = asId(chunk.conversation_id);
    const text = strip(orStr(chunk.transcript));
    if (cid && text) byConversation.set(cid, [...(byConversation.get(cid) ?? []), text]);
  }
  const out: Json[] = [];
  conversations.forEach((conv, i) => {
    const cid = asId(conv.id);
    if (!cid) return;
    const text = strip((byConversation.get(cid) ?? []).join("\n"));
    if (!text) return;
    const name = strip(orStr(conv.participant_name));
    const full = name || `Conversation ${i + 1}`;
    const short = [...full].length <= 24 ? full : `${[...full].slice(0, 23).join("")}…`;
    out.push({
      id: cid,
      label: full,
      short,
      created_at: iso(conv.created_at),
      duration: conv.duration ?? null,
      text,
    });
  });
  return out;
}

export async function readiness(store: PopcornStore, projectId: string) {
  const transcripts = await gatherTranscripts(store, projectId);
  return {
    conversations: transcripts.length,
    words: transcripts.reduce((n, t) => n + pySplit(orStr(t.text)).length, 0),
  };
}

export async function listVersions(store: PopcornStore, reportId: string, limit = 30) {
  return (await store.versions(reportId, limit)).map((row) => ({
    id: String(row.id),
    created_at: iso(row.created_at),
    tick_kind: row.tick_kind ?? null,
    detail: row.detail ?? null,
  }));
}

export async function versionFiles(
  store: PopcornStore,
  reportId: string,
  versionId: string,
): Promise<Json | null> {
  const row = await store.version(versionId);
  if (!row || asId(row.report_id) !== reportId) return null;
  try {
    const parsed = JSON.parse(orStr(row.content_html));
    const files = isRecord(parsed) ? parsed.files : null;
    return isRecord(files) ? files : null;
  } catch {
    return null;
  }
}

// ── writes ────────────────────────────────────────────────────────────

/**
 * Books the backup row and hands the tick to the worker now, with one identity for both
 * deliveries: under the run lock, a completed run with this id makes the later one a no-op.
 */
export async function dispatchTick(
  d: PopcornDeps,
  tx: Sql,
  loopId: string,
  tickKind = "manual",
): Promise<void> {
  const requestId = newId();
  const now = d.now();
  await popcornStore(tx).scheduleTick({
    id: newId(),
    payload: { loop_id: loopId, tick_kind: tickKind, request_id: requestId },
    scheduledAt: pyIso(now),
    now: pyIso(now),
  });
  await d.dispatchTick(tx, { loopId, tickKind, requestId });
}

export interface CreateArgs {
  readonly projectId: string;
  readonly title: string;
  readonly client: string | null;
  readonly actor: string;
  readonly startProcessing?: boolean;
  readonly initialSettings?: Json | null;
  readonly report?: Row | null;
}

/**
 * The report row, its settings revision and its loop in manual mode, and optionally one
 * read. Config and loop ids derive from the report id, so a repair converges.
 */
export async function createPopcorn(
  d: PopcornDeps,
  tx: Sql,
  a: CreateArgs,
): Promise<{ report: Row; config: Row; loop: Row }> {
  const store = popcornStore(tx);
  const repairing = a.report !== undefined && a.report !== null;
  const nowIso = pyIso(d.now());
  const report =
    a.report ??
    (await store.insertReport({
      projectId: a.projectId,
      title: a.title,
      token: tokenUrlsafe(),
      userCreated: a.actor,
      now: nowIso,
    }));
  const reportId = String(report.id);
  let config = repairing ? await store.latestConfig(reportId) : null;
  config ??= await store.insertConfigOnce({
    id: uuid5Url(`popcorn:report:${reportId}:config`),
    reportId,
    brief: "",
    settings: a.initialSettings ?? defaultSettings(a.title, a.client),
    cadence: DEFAULT_CADENCE_MINUTES,
    createdBy: a.actor,
    note: "initial",
    now: nowIso,
  });
  let loop = repairing ? await store.loopForReport(reportId) : null;
  loop ??= await store.insertLoopOnce({
    id: uuid5Url(`popcorn:report:${reportId}:loop`),
    projectId: a.projectId,
    reportId,
    name: a.title,
    expiresAt: pyIso(d.now()),
    cadence: DEFAULT_CADENCE_MINUTES,
    actingUser: a.actor,
    state: freshState(),
    now: nowIso,
  });
  if (a.startProcessing ?? true) await dispatchTick(d, tx, String(loop.id), "manual");
  return { report, config, loop };
}

export async function ensurePublicToken(d: PopcornDeps, report: Row): Promise<string> {
  const token = orStr(report.public_token);
  if (token) return token;
  const fresh = tokenUrlsafe();
  await d.store.updateReport(String(report.id), { public_token: fresh }, pyIso(d.now()));
  report.public_token = fresh;
  return fresh;
}

/** A fresh link for a deck going public again (hole L-8): the old link stays dead. */
export async function rotatePublicToken(d: PopcornDeps, report: Row): Promise<string> {
  const fresh = tokenUrlsafe();
  await d.store.updateReport(String(report.id), { public_token: fresh }, pyIso(d.now()));
  report.public_token = fresh;
  return fresh;
}

/**
 * Store the settings and let a changed title reach the report and the loop. With `nudge`
 * the room is told to reload once the write commits.
 */
export async function writeSettings(
  d: PopcornDeps,
  store: PopcornStore,
  tx: Sql,
  report: Row,
  config: Row,
  settings: Json,
  fallbackTitle: string,
  nudge: boolean,
): Promise<void> {
  const reportId = String(report.id);
  await store.writeSettings(String(config.id), settings);
  if (settings.title !== fallbackTitle) {
    const now = pyIso(d.now());
    await store.updateReport(reportId, { user_instructions: settings.title }, now);
    const loop = await store.loopForReport(reportId);
    if (loop) await store.updateLoop(String(loop.id), { name: settings.title }, now);
  }
  if (nudge) {
    forgetBundle(reportId);
    await publishNudge(tx, reportId, d.logger);
  }
}

/** Settings updated in place; they are toggles, not analysis config, so no new revision. */
export async function updateSettingsUnlocked(
  d: PopcornDeps,
  store: PopcornStore,
  tx: Sql,
  report: Row,
  patch: Json,
): Promise<Json> {
  const config = await store.latestConfig(String(report.id));
  if (!config) throw new Error("Popcorn settings revision not found");
  const fallbackTitle = orStr(report.user_instructions, "Popcorn");
  const raw = dict(config.popcorn_settings);
  const current = normalizeSettings(raw, fallbackTitle);
  const settings = mergeSettings(current, patch, fallbackTitle);
  // Present keeps its unpublished editor state beside the published settings.
  if (isRecord(raw._present_draft)) settings._present_draft = raw._present_draft;
  await writeSettings(d, store, tx, report, config, settings, fallbackTitle, true);
  return normalizeSettings(settings, fallbackTitle);
}

export function updateSettings(d: PopcornDeps, report: Row, patch: Json): Promise<Json> {
  return settingsLock(d, String(report.id), (store, tx) =>
    updateSettingsUnlocked(d, store, tx, report, patch),
  );
}

/**
 * Translate into a newly chosen language now, not at the next scheduled read. Returns
 * whether the languages changed.
 */
export async function retargetTranslation(
  d: PopcornDeps,
  report: Row,
  args: {
    before: Json;
    after: Json;
    project: Json;
    projectAfter?: Json;
    nudge?: boolean;
    requireLoop?: boolean;
  },
): Promise<boolean> {
  const targets = translationTargets(args.after, args.projectAfter ?? args.project);
  const before = new Set(translationTargets(args.before, args.project));
  const after = new Set(targets);
  if (!targets.length || (after.size === before.size && [...after].every((t) => before.has(t))))
    return false;
  const reportId = String(report.id);
  const sql = client(d.db);
  if (args.nudge) {
    forgetBundle(reportId);
    await publishNudge(sql, reportId, d.logger);
  }
  const loop = await d.store.loopForReport(reportId);
  if (!loop) {
    if (args.requireLoop ?? true) throw new NotFoundError("popcorn.loop_not_found");
    return true;
  }
  await sql.begin((tx) => dispatchTick(d, tx, String(loop.id), "translation"));
  return true;
}

/** The first read of a booked start comes this long before the time the host asked for. */
export const READY_LEAD_MS = 15 * 60_000;
/** How far ahead a start can be booked. */
export const READY_MAX_MS = 7 * 24 * 3_600_000;
export class InvalidHours extends Error {}
export class InvalidReadyBy extends Error {}

/**
 * When live starts and ends. Without `readyBy` it starts now; with it, the first read is
 * READY_LEAD_MS before it (now, when that has passed). The window runs from the start.
 */
export function liveWindow(
  now: Date,
  hours: number,
  readyBy: Date | null = null,
): { startsAt: Date; expiresAt: Date; booked: boolean } {
  if (!(LIVE_HOURS as readonly number[]).includes(hours))
    throw new InvalidHours(`hours must be one of (${LIVE_HOURS.join(", ")})`);
  if (readyBy) {
    const ahead = readyBy.getTime() - now.getTime();
    if (Number.isNaN(ahead) || ahead <= 0 || ahead > READY_MAX_MS)
      throw new InvalidReadyBy("ready_by must be in the future and at most 7 days out");
  }
  const lead = readyBy ? readyBy.getTime() - READY_LEAD_MS : now.getTime();
  const booked = lead > now.getTime();
  const startsAt = booked ? new Date(lead) : now;
  return { startsAt, expiresAt: new Date(startsAt.getTime() + hours * 3_600_000), booked };
}

/** The start a loop has booked, kept in its caps beside the kind. */
export function liveBooking(loop: Row | null): { readyBy: string; startsAt: string } | null {
  const caps = loop?.caps;
  if (!isRecord(caps) || loop?.status === "active") return null;
  const readyBy = orStr(caps.ready_by);
  const startsAt = orStr(caps.starts_at);
  return readyBy && startsAt ? { readyBy, startsAt } : null;
}

/** The loop's caps with any booked start removed; the kind stays. */
export function withoutBooking(caps: unknown): Json {
  const { ready_by: _r, starts_at: _s, ...rest } = isRecord(caps) ? caps : {};
  return { kind: LOOP_KIND, ...rest };
}

/**
 * Live for so many hours: the two-minute chain until the expiry. Without `readyBy` it reads
 * straight away; with it, one start is booked READY_LEAD_MS before that time and the loop
 * stays manual until then. Either replaces a start booked earlier.
 */
export async function goLive(
  d: PopcornDeps,
  loop: Row,
  hours: number,
  readyBy: Date | null = null,
): Promise<void> {
  const now = d.now();
  const span = liveWindow(now, hours, readyBy);
  const loopId = String(loop.id);
  await client(d.db).begin(async (tx) => {
    const store = popcornStore(tx);
    // A read a finished conversation booked stays: a booked start may be days away.
    await store.cancelPendingTicks(loopId, pyIso(now), { withStart: true, keepFinish: true });
    if (span.booked && readyBy) {
      await store.updateLoop(
        loopId,
        {
          status: "paused",
          expires_at: pyIso(span.expiresAt),
          failure_count: 0,
          caps: {
            ...withoutBooking(loop.caps),
            ready_by: pyIso(readyBy),
            starts_at: pyIso(span.startsAt),
          },
        },
        pyIso(now),
      );
      await store.scheduleTick({
        id: newId(),
        payload: { loop_id: loopId, tick_kind: START_TICK },
        scheduledAt: pyIso(span.startsAt),
        now: pyIso(now),
      });
      return;
    }
    await store.updateLoop(
      loopId,
      {
        status: "active",
        expires_at: pyIso(span.expiresAt),
        failure_count: 0,
        caps: withoutBooking(loop.caps),
      },
      pyIso(now),
    );
    await dispatchTick(d, tx, loopId, "manual");
  });
}

/**
 * Back to manual: no live read scheduled, no start booked, the deck stays, refresh still
 * works. A read a finished conversation booked still runs.
 */
export async function stopLive(d: PopcornDeps, loop: Row): Promise<void> {
  const now = pyIso(d.now());
  await client(d.db).begin(async (tx) => {
    const store = popcornStore(tx);
    await store.cancelPendingTicks(String(loop.id), now, { withStart: true, keepFinish: true });
    await store.updateLoop(
      String(loop.id),
      { status: "paused", expires_at: now, caps: withoutBooking(loop.caps) },
      now,
    );
  });
}

/** Wipe phrases, quotes and analysis and read everything again, inside the tick, under its lock. */
export async function requestRerun(d: PopcornDeps, loop: Row): Promise<void> {
  await client(d.db).begin((tx) => dispatchTick(d, tx, String(loop.id), "rerun"));
}

export async function dispatchNow(d: PopcornDeps, loopId: string, tickKind: string): Promise<void> {
  await client(d.db).begin((tx) => dispatchTick(d, tx, loopId, tickKind));
}

/**
 * A synthetic demo's disclosure and notice belong to the demo. With `proposed` settings the
 * published wording is compared, so a write that leaves the frame as it is passes.
 */
export async function requireUnlockedFrame(
  store: PopcornStore,
  report: Row,
  loop: Row | null,
  proposed?: Json,
): Promise<void> {
  if (!isSyntheticSession(normalizeState(loop?.popcorn_state))) return;
  if (proposed !== undefined) {
    const published = await loadSettingsFor(store, report);
    if (FRAME_BLOCKS.every((name) => pyEqual(proposed[name], published[name]))) return;
  }
  throw syntheticFrameLocked();
}

// ── the bundle the pages read ─────────────────────────────────────────

const BUNDLE_CACHE_MS = 500;
const cache = new Map<string, { at: number; bundle: Json }>();

/** Writers drop the process's memo before they nudge, so a reread sees their write. */
export function forgetBundle(reportId: string): void {
  cache.delete(`${reportId}:host`);
  cache.delete(`${reportId}:public`);
}

/** The project as the data screen describes it: its legal basis through workspace and owner. */
async function withEffectiveLegalBasis(store: PopcornStore, project: Row, settings: Json) {
  if (!truthy(dict(settings.data).enabled) || !truthy(project.id)) return project;
  const rows = await store.legalCascade(project);
  const levels = [project, rows.workspace, rows.owner];
  const level = levels.find((l) => l && truthy(l.legal_basis));
  return {
    ...project,
    legal_basis: level ? level.legal_basis : DEFAULT_LEGAL_BASIS,
    privacy_policy_url: level ? (level.privacy_policy_url ?? null) : null,
  };
}

/** `bundle` with the published objects applied; a store that cannot answer leaves it standing. */
export async function publishedBundle(
  d: PopcornDeps,
  bundle: Json,
  args: { projectId: string | null; settings: Json; project: Json; host: boolean },
): Promise<Json> {
  const apply = (objects: DeckObjects) =>
    applyPublishedObjects(bundle, objects, {
      settings: args.settings,
      project: args.project,
      host: args.host,
      adminBaseUrl: d.adminBaseUrl,
    });
  if (!args.projectId) return apply(NO_OBJECTS);
  try {
    return apply(await d.deck.deckObjects(args.projectId));
  } catch (err) {
    // The deck is polled several times a second: say it plainly and once per read.
    d.logger.warn({ reason: (err as Error).name }, "popcorn deck: published objects unavailable");
    // The session's own files, with their quote ids derived like every other read's.
    return apply(NO_OBJECTS);
  }
}

/**
 * Before the first phrase lands, the session says what the room is waiting on: how many
 * conversations are recording, and how many finished ones are still being read. The
 * deck counts nothing down until it knows; once a phrase is up the field is left out.
 */
export async function withWaiting(
  d: PopcornDeps,
  bundle: Json,
  state: Json,
  projectId: string,
): Promise<Json> {
  const files = dict(bundle.files);
  const session = files["session.json"];
  if (!isRecord(session)) return bundle;
  const phrases = Object.entries(files).some(
    ([name, file]) => name.startsWith("popcorn/") && list(dict(file).items).length > 0,
  );
  if (phrases) return bundle;
  try {
    const { recording, finished } = await d.store.waitingConversations(projectId);
    const conversations = dict(state.conversations);
    const beingRead = finished.filter((cid) => !truthy(dict(conversations[cid]).done)).length;
    return {
      ...bundle,
      files: {
        ...files,
        "session.json": { ...session, waiting: { recording, being_read: beingRead } },
      },
    };
  } catch (err) {
    d.logger.warn({ reason: (err as Error).name }, "popcorn deck: waiting count unavailable");
    return bundle;
  }
}

/** The deck still shows something not published: a whole file marked provisional. */
export function hasProvisional(files: Json): boolean {
  return Object.values(files).some((file) => isRecord(file) && file.provisional === true);
}

const PUBLISH_EVERY_MS = 10 * 60_000;
const publishBooked = new Map<string, number>();

/**
 * Books a publishing read for a loop the live chain is not reading, at most once every ten
 * minutes per loop and process; a read that finds nothing owed is a no-op. Never awaited
 * by the deck and never fails it.
 */
export function bookPublish(
  d: PopcornDeps,
  loop: Row,
  now = d.now().getTime(),
  book: (loopId: string) => Promise<unknown> = (loopId) =>
    client(d.db).begin((tx) => dispatchTick(d, tx, loopId, PUBLISH_TICK)),
): boolean {
  const loopId = asId(loop.id);
  // A live loop reads on its own cadence, and its next read publishes what is owed.
  if (!loopId || loop.status === "active") return false;
  if (now - (publishBooked.get(loopId) ?? 0) < PUBLISH_EVERY_MS) return false;
  publishBooked.set(loopId, now);
  if (publishBooked.size > 1024) publishBooked.clear();
  book(loopId).catch((err: unknown) =>
    d.logger.warn({ err, loop_id: loopId }, "popcorn deck: publishing read not booked"),
  );
  return true;
}

/**
 * An explicit rehearsal reads only what already exists. In particular it must
 * not assemble an old project's first snapshot, queue a publishing tick or fall
 * back to an old loop after a store failure. Leave presentation hides visible
 * to the editor so they can be marked private. Withdrawals always apply.
 */
export async function readRehearsalDeck(d: PopcornDeps, project: Row, host: boolean) {
  const projectId = String(project.id);
  const report = await d.store.popcornReport(projectId);
  if (!report) return null;
  const [loop, config, snapshot] = await Promise.all([
    d.store.loopForReport(String(report.id)),
    d.store.latestConfig(String(report.id)),
    d.deck.currentDeck(projectId),
  ]);
  if (!loop || !config) return null;
  const settings = resolvePresentationSettings(
    normalizeSettings(config.popcorn_settings, orStr(report.user_instructions, "Popcorn")),
    project,
  );
  const state = normalizeState(loop.popcorn_state);
  if (isSyntheticSession(state)) return null;
  const objects = snapshot ? await d.deck.deckObjects(projectId, snapshot.id, "all") : NO_OBJECTS;
  const base = buildBundle({
    state,
    settings,
    report,
    project: projectJson(project),
    host,
    participantBaseUrl: d.participantBaseUrl,
    now: d.now(),
  });
  const current = applyPublishedObjects(base, objects, { settings, project, host });
  // Result bindings select stakeholder and tension slides. Neither is part
  // of the point projection, so there is no reason to read those snapshots.
  const translated = translatedBundle(current, state, settings);
  // Show the requested language faces on a phrase, but use the original
  // passage for the host's source check. Withdrawals apply to both.
  const withdrawn = await d.deck.excludedObjectIds(projectId);
  const bundle = withoutObjects(
    {
      ...translated,
      files: { ...dict(translated.files), "quotes.json": dict(current.files)["quotes.json"] },
    },
    withdrawn,
  );
  // A host may have just hidden a point while the previous screen is live.
  // Project only what both the published deck and the draft permit.
  const draft = dict(dict(dict(config.popcorn_settings)._present_draft).settings);
  const hidden = new Set([
    ...withdrawn,
    ...list(dict(settings.presentation).hidden_items).map(String),
    ...list(dict(draft.presentation).hidden_items).map(String),
  ]);
  // Only a genuinely running, as yet empty deck is waiting for its opening
  // phrase. Hiding or withdrawing the last phrase is a different state.
  const until = parseDt(loop.expires_at);
  const hasPhrases = Object.entries(dict(current.files)).some(
    ([name, file]) => name.startsWith("popcorn/") && list(dict(file).items).length > 0,
  );
  const opening = loop.status === "active" && (!until || d.now() < until) && !hasPhrases;
  const display = opening && host ? await withWaiting(d, bundle, state, projectId) : bundle;
  return {
    files: dict(display.files),
    ...(!hasPhrases ? { beforeFirstPhrase: true as const } : {}),
    ...(opening ? { opening: true as const } : {}),
    hidden,
    // A changed accepted text invalidates the previous read even if the old
    // session still has a file for this conversation.
    matchesAcceptedText(id: string, text: string) {
      const expected = readingFingerprint(text, voiceHostNote(settings.voice));
      return !!text.trim() && dict(dict(state.conversations)[id]).fingerprint === expected;
    },
  };
}

export async function bundleForReport(
  d: PopcornDeps,
  report: Row,
  projectIn: Row | null,
  opts: { host?: boolean; settingsOverride?: Json } = {},
): Promise<Json> {
  const host = opts.host ?? false;
  const reportId = String(report.id);
  const key = `${reportId}:${host ? "host" : "public"}`;
  const at = performance.now();
  const hit = opts.settingsOverride === undefined ? cache.get(key) : undefined;
  if (hit && at - hit.at < BUNDLE_CACHE_MS) return hit.bundle;

  const store = d.store;
  const loop = await store.loopForReport(reportId);
  let settings = opts.settingsOverride ?? (await loadSettingsFor(store, report));
  let project: Row = projectIn ?? {};
  if (projectIn === null) {
    const pid = asId(report.project_id);
    project = (pid ? await store.project(pid) : null) ?? {};
  }
  settings = resolvePresentationSettings(settings, project);
  project = await withEffectiveLegalBasis(store, project, settings);
  const state = normalizeState(loop?.popcorn_state);
  let bundle = buildBundle({
    state,
    settings,
    report,
    project: projectJson(project),
    participantBaseUrl: d.participantBaseUrl,
    adminBaseUrl: d.adminBaseUrl,
    host,
    dev: d.showFlow,
    now: d.now(),
  });
  const projectId = asId(project.id) ?? asId(report.project_id);
  bundle = await publishedBundle(d, bundle, {
    projectId,
    settings,
    project: projectJson(project),
    host,
  });
  bundle = await applyResultBindings(bundle, {
    settings,
    projectId,
    deck: d.deck,
  });
  // Checked before translation, which rewords the quotes their ids were derived from.
  reportRoomViolations(d.logger, key, dict(bundle.files));
  // A host looking at unpublished slides books a read, only when it has something to publish.
  if (host && loop && hasProvisional(dict(bundle.files)) && owesPublication(state))
    bookPublish(d, loop);
  bundle = translatedBundle(bundle, state, settings);
  if (projectId) bundle = withoutObjects(bundle, await d.deck.excludedObjectIds(projectId));
  bundle = curatePresentation(bundle, settings);
  if (projectId) bundle = await withWaiting(d, bundle, state, projectId);
  if (opts.settingsOverride === undefined) cache.set(key, { at, bundle });
  if (cache.size > 512) {
    const oldest = [...cache.entries()]
      .sort((a, b) => a[1].at - b[1].at)
      .slice(0, cache.size - 256);
    for (const [k] of oldest) cache.delete(k);
  }
  return bundle;
}

/** A project row as the Python dicts held it: ids as strings, timestamps as Directus text. */
export function projectJson(project: Row): Json {
  const out: Json = {};
  for (const [k, v] of Object.entries(project)) out[k] = v instanceof Date ? v.toISOString() : v;
  return out;
}

/** ENABLE_PRESENT (analysis section) and ENABLE_CANVAS (canvas section), as the config declares them. */
export function popcornFlags(config: {
  readonly analysis: { readonly enablePresent: boolean };
  readonly canvas: { readonly enabled: boolean };
}): PopcornFlags {
  return { present: config.analysis.enablePresent, canvas: config.canvas.enabled };
}

/** Analysis follows the current project, independently of a presentation's
 * pinned slides, translations or local hides. No first read or publication. */
export async function readStakeholderFiles(d: PopcornDeps, projectId: string): Promise<Json> {
  const snapshot = await d.deck.currentDeck(projectId);
  const objects = snapshot ? await d.deck.deckObjects(projectId, snapshot.id, true) : NO_OBJECTS;
  if (!objects.ownsStakeholders) {
    const report = await d.store.popcornReport(projectId);
    if (!report) return {};
    const loop = await d.store.loopForReport(String(report.id));
    const state = normalizeState(loop?.popcorn_state);
    const slide = dict(state.analysis).stakeholders;
    if (!isRecord(slide) || isSyntheticSession(state)) return {};
    const files = { "stakeholders.json": slide, "quotes.json": { quotes: state.quotes } };
    // Keep unavailable quote references long enough for the eligibility
    // filter to distinguish a withdrawal from an originally uncited claim.
    return dict(withoutObjects({ files }, await d.deck.excludedObjectIds(projectId)).files);
  }
  const gallery = applyPublishedObjects(
    { files: {} },
    {
      ...NO_OBJECTS,
      ownsStakeholders: objects.ownsStakeholders,
      stakeholders: objects.stakeholders,
      relations: objects.relations,
    },
    { settings: { tabs: { stakeholders: true } }, project: { id: projectId }, host: true },
  );
  return dict(withoutObjects(gallery, await d.deck.excludedObjectIds(projectId)).files);
}
