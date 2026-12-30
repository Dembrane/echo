#!/usr/bin/env bun
/**
 * Starts and stops all of echo on one computer.
 *   bun run start
 *   bun run stop
 */
import { closeSync, openSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startModels, stopModels } from "../local-ai/models";
import { localAccount } from "../packages/auth/scripts/local-account";
import journal from "../packages/db/migrations/meta/_journal.json";
import { connect, createDb } from "../packages/db/src";

const PLATFORM = join(import.meta.dir, "..");
const FRONTEND = join(PLATFORM, "../frontend");
const RUN = join(PLATFORM, ".data/run");
const STATE = join(RUN, "started.json");
const DASHBOARD = "http://localhost:5173";
const say = (line: string) => process.stdout.write(`${line}\n`);

interface Started {
  readonly name: string;
  readonly pid: number;
  /** When the system says it began: a pid is reused, the pair is not. */
  readonly since: string;
}
interface State {
  readonly programs: readonly Started[];
  readonly models: boolean;
  readonly database: boolean;
}

/** Empty once it ended, also when the system has not cleared it away yet (Z). */
const sinceOf = (pid: number) => {
  const env = { ...process.env, LC_ALL: "C" };
  const ps = Bun.spawnSync(["ps", "-o", "stat=,lstart=", "-p", String(pid)], { env });
  const [stat = "", ...since] = ps.stdout.toString().trim().split(/\s+/);
  return stat.startsWith("Z") ? "" : since.join(" ");
};
export const alive = (p: Started) => p.since !== "" && sinceOf(p.pid) === p.since;

const answers = async (url: string) => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2_000) })).ok;
  } catch {
    return false;
  }
};

/** Whether anything holds the port, also something that speaks no HTTP. */
const taken = async (port: number) => {
  for (const hostname of ["127.0.0.1", "::1"])
    try {
      (await Bun.connect({ hostname, port, socket: { data() {} } })).end();
      return true;
    } catch {}
  return false;
};

function must(what: string, cmd: string[], cwd = PLATFORM) {
  say(`${what}...`);
  const r = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) {
    const tail = `${r.stdout}${r.stderr}`.trim().split("\n").slice(-15).join("\n");
    throw new Error(`${what} failed:\n${tail}`);
  }
}

export function launch(name: string, cmd: string[], cwd: string, dir = RUN): Started {
  const log = openSync(join(dir, `${name}.log`), "w");
  // Detached: it outlives this window, and leads a group that stop ends as a whole.
  const child = Bun.spawn(cmd, { cwd, stdin: "ignore", stdout: log, stderr: log, detached: true });
  closeSync(log);
  child.unref();
  return { name, pid: child.pid, since: sinceOf(child.pid) };
}

export async function end(p: Started): Promise<void> {
  if (!alive(p)) return;
  process.kill(-p.pid, "SIGTERM");
  for (let i = 0; i < 150 && alive(p); i++) await Bun.sleep(100);
  if (alive(p)) process.kill(-p.pid, "SIGKILL");
}

const readState = async (): Promise<State | null> =>
  JSON.parse(await readFile(STATE, "utf8").catch(() => "null"));
const writeState = (s: State) => writeFile(STATE, JSON.stringify(s));

/** Copies the database to .data/backups when an update is about to change one that is in use. */
async function backUp(url: string) {
  const sql = connect(url, { max: 1 });
  try {
    const [used] = await sql<{ v: boolean }[]>`
      select to_regclass('drizzle.__drizzle_migrations') is not null
        and to_regclass('public.auth_user') is not null as v`;
    if (!used?.v) return;
    const [done] = await sql<{ migrations: number; people: number }[]>`
      select (select count(*)::int from drizzle.__drizzle_migrations) as migrations,
        (select count(*)::int from auth_user) as people`;
    if (!done?.people || done.migrations >= journal.entries.length) return;
  } finally {
    await sql.end();
  }
  const dir = join(PLATFORM, ".data/backups");
  await mkdir(dir, { recursive: true });
  const file = `${dir}/${new Date().toISOString().replaceAll(":", "-")}.dump`;
  must(`Backing up your data to ${file}`, [
    "sh",
    "-c",
    'docker compose exec -T db pg_dump -U echo -Fc echo > "$1"',
    "sh",
    file,
  ]);
}

async function start() {
  const env = process.env;
  if (env.APP_ENV !== "local" || !env.DATABASE_URL)
    throw new Error("No local settings found. Run this once first: bun run setup");
  await mkdir(RUN, { recursive: true });
  const before = await readState();
  if (before?.programs.length && before.programs.every(alive) && (await answers(DASHBOARD)))
    return say(`dembrane already runs at ${DASHBOARD}. To start it again: bun run stop`);
  if (before) await stop();
  for (const port of [8080, 5173, 5174])
    if (await taken(port))
      throw new Error(`Another program uses port ${port}. Close it and run this again.`);
  if (Bun.spawnSync(["docker", "info"], { stdout: "ignore", stderr: "ignore" }).exitCode !== 0)
    throw new Error(
      "Docker is not running. Open Docker Desktop, wait until it is ready, try again.",
    );

  const up = Bun.spawnSync(["docker", "compose", "ps", "-q", "--status", "running", "db"], {
    cwd: PLATFORM,
  });
  let state: State = { programs: [], models: false, database: !up.stdout.toString().trim() };
  const add = async (p: Started) => {
    state = { ...state, programs: [...state.programs, p] };
    await writeState(state);
  };
  await writeState(state);
  try {
    must("Starting the database", ["docker", "compose", "up", "-d", "--wait", "db"]);
    must("Installing what the server needs", ["bun", "install", "--frozen-lockfile"]);
    must("Installing what the pages need", ["pnpm", "install", "--frozen-lockfile"], FRONTEND);
    await backUp(env.DATABASE_URL);
    must("Updating the database", ["bun", "packages/db/src/migrate.ts"]);
    must("Adding the standard topics", ["bun", "packages/verify/src/seed-cli.ts"]);
    if (env.LOCAL_AI === "local") {
      state = { ...state, models: true };
      await writeState(state);
      await startModels();
    }
    const { db, close } = createDb({ url: env.DATABASE_URL, poolMax: 1 });
    const account = await localAccount(db, env, join(PLATFORM, ".data/local-account.txt")).finally(
      close,
    );

    const wait = async (p: Started, url: string) => {
      say(`Waiting for the ${p.name}...`);
      for (const until = Date.now() + 120_000; Date.now() < until; await Bun.sleep(500)) {
        if (!alive(p)) break;
        if (await answers(url)) return;
      }
      throw new Error(`The ${p.name} did not start. See ${join(RUN, `${p.name}.log`)}`);
    };
    const run = async (name: string, cmd: string[], cwd: string, url?: string) => {
      const p = launch(name, cmd, cwd);
      await add(p);
      if (url) await wait(p, url);
    };
    await run("api", ["bun", "apps/api/src/main.ts"], PLATFORM, "http://localhost:8080/health");
    await run("worker", ["bun", "apps/worker/src/main.ts"], PLATFORM);
    // One after the other: both prepare the same cache, and together they break it.
    await run("dashboard", ["pnpm", "dev"], FRONTEND, DASHBOARD);
    await run("portal", ["pnpm", "participant:dev"], FRONTEND, "http://localhost:5174");
    const dead = state.programs.find((p) => !alive(p));
    if (dead) throw new Error(`The ${dead.name} stopped. See ${join(RUN, `${dead.name}.log`)}`);

    say(`\ndembrane runs at ${DASHBOARD}`);
    say(`  email     ${account.email}`);
    say(`  password  ${account.password ?? "the one you set"}`);
    say("To stop it: bun run stop");
    if (process.platform === "darwin") Bun.spawnSync(["open", DASHBOARD]);
  } catch (err) {
    await stop();
    throw err;
  }
}

/** Stops what start started, and nothing else. */
async function stop() {
  const state = await readState();
  if (!state) return say("Nothing to stop.");
  await Promise.all(state.programs.map(end));
  if (state.models) await stopModels();
  if (state.database) must("Stopping the database", ["docker", "compose", "stop", "db"]);
  await rm(STATE, { force: true });
  say("dembrane is stopped. Your data is kept.");
}

if (import.meta.main) {
  // Homebrew keeps these two versions off the PATH.
  if (process.platform === "darwin")
    process.env.PATH = `/opt/homebrew/opt/node@24/bin:/opt/homebrew/opt/pnpm@10/bin:${process.env.PATH}`;
  try {
    await (process.argv[2] === "stop" ? stop() : start());
    process.exit(0);
  } catch (err) {
    process.stderr.write(`\n${(err as Error).message}\n`);
    process.exit(1);
  }
}
