#!/usr/bin/env bun
/**
 * Runs the local models: downloads what is missing, starts the server, waits until all answer.
 *   bun run local:models
 *   bun run local:models:stop
 */
import { join } from "node:path";
import { fetchFile } from "./download";
import { judge, thisMachine } from "./machine";
import models from "./models.json";
import { LOG, startNative, stopNative } from "./native";

const HERE = import.meta.dir;
const ADDRESS = "http://localhost:9292";
const COMPOSE = ["docker", "compose", "-f", join(HERE, "compose.yml")];
const mac = process.platform === "darwin";
const say = (line: string) => process.stdout.write(`${line}\n`);

function docker(args: string[], failure: string) {
  const r = Bun.spawnSync([...COMPOSE, ...args], { stdout: "inherit", stderr: "inherit" });
  if (r.exitCode !== 0) throw new Error(failure);
}

async function ready(): Promise<number> {
  try {
    const res = await fetch(`${ADDRESS}/running`, { signal: AbortSignal.timeout(2_000) });
    const body = (await res.json()) as { running?: { state?: string }[] };
    return (body.running ?? []).filter((r) => r.state === "ready").length;
  } catch {
    return 0;
  }
}

export async function startModels(): Promise<void> {
  if ((await ready()) === models.length) {
    say(`Models already run at ${ADDRESS}/v1`);
    return;
  }
  const machine = thisMachine();
  const verdict = judge(machine);
  if (verdict.fit === "no") throw new Error(verdict.notes.join(" "));
  if (!mac && !machine.dockerRuns)
    throw new Error("Docker is not running. Start it and try again.");
  for (const m of models) {
    say(`${m.file}: checking`);
    say(`${m.file}: ${await fetchFile(m, join(HERE, "models"))}`);
  }
  if (mac) await startNative();
  else docker(["up", "-d"], "Docker could not start the models; its message is above.");
  const until = Date.now() + 180_000;
  let n = 0;
  while (Date.now() < until) {
    n = await ready();
    if (n === models.length) {
      say(`${n} models ready at ${ADDRESS}/v1`);
      return;
    }
    await Bun.sleep(1_000);
  }
  const log = mac ? LOG : "docker compose -f local-ai/compose.yml logs";
  throw new Error(`${n} of ${models.length} models started in 3 minutes. See: ${log}`);
}

export async function stopModels(): Promise<void> {
  if (mac) await stopNative();
  else docker(["down"], "Docker could not stop the models; its message is above.");
}

if (import.meta.main)
  (process.argv[2] === "stop" ? stopModels() : startModels()).catch((err) => {
    process.stderr.write(`${(err as Error).message}\n`);
    process.exit(1);
  });
