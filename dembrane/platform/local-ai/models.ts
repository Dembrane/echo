#!/usr/bin/env bun
/**
 * Runs the local models: downloads what is missing, starts the server, waits until all answer.
 *   bun run local:models
 */
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import models from "./models.json";

export interface ModelFile {
  readonly file: string;
  readonly url: string;
  readonly sha256: string;
}

const HERE = import.meta.dir;
const ADDRESS = "http://localhost:9292";
const say = (line: string) => process.stdout.write(`${line}\n`);

async function sha256Of(path: string): Promise<string> {
  const hash = new Bun.CryptoHasher("sha256");
  for await (const piece of Bun.file(path).stream()) hash.update(piece);
  return hash.digest("hex");
}

/** Downloads one model unless a verified copy is there. A cut-off download continues where it stopped. */
export async function fetchModel(
  m: ModelFile,
  dir: string,
  fetcher: typeof fetch = fetch,
): Promise<"present" | "downloaded"> {
  const path = join(dir, m.file);
  if ((await Bun.file(path).exists()) && (await sha256Of(path)) === m.sha256) return "present";
  await mkdir(dir, { recursive: true });
  const part = `${path}.part`;
  const have = (await Bun.file(part).exists()) ? Bun.file(part).size : 0;
  const res = await fetcher(m.url, have ? { headers: { range: `bytes=${have}-` } } : {});
  // 416: the part already holds the whole file.
  if (res.status !== 416) {
    if (!res.ok || !res.body) throw new Error(`${m.file}: the server answered ${res.status}`);
    const out = createWriteStream(part, { flags: res.status === 206 ? "a" : "w" });
    const failed = new Promise<never>((_, reject) => out.once("error", reject));
    // Waited for below; without this an early disk error also prints a raw crash.
    failed.catch(() => {});
    for await (const piece of res.body)
      if (!out.write(piece)) await Promise.race([new Promise((r) => out.once("drain", r)), failed]);
    await Promise.race([new Promise<void>((r) => out.end(r)), failed]);
  }
  if ((await sha256Of(part)) !== m.sha256) {
    await rm(part, { force: true });
    await rm(path, { force: true });
    throw new Error(`${m.file}: the download does not match its checksum, so it was removed`);
  }
  await rename(part, path);
  return "downloaded";
}

const works = (cmd: string[]) => {
  try {
    return Bun.spawnSync(cmd, { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
  } catch {
    return false;
  }
};

async function ready(): Promise<number> {
  try {
    const res = await fetch(`${ADDRESS}/running`, { signal: AbortSignal.timeout(2_000) });
    const body = (await res.json()) as { running?: { state?: string }[] };
    return (body.running ?? []).filter((r) => r.state === "ready").length;
  } catch {
    return 0;
  }
}

async function main() {
  if (!works(["docker", "info"])) throw new Error("Docker is not running. Start it and try again.");
  if (!works(["nvidia-smi"]))
    throw new Error(
      "No NVIDIA card found. Local models need one with 8 GB; use LOCAL_AI=scaleway or google instead.",
    );
  for (const m of models) {
    say(`${m.file}: checking`);
    say(`${m.file}: ${await fetchModel(m, join(HERE, "models"))}`);
  }
  const compose = ["docker", "compose", "-f", join(HERE, "compose.yml"), "up", "-d"];
  if (Bun.spawnSync(compose, { stdout: "inherit", stderr: "inherit" }).exitCode !== 0)
    throw new Error("Docker could not start the models; its message is above.");
  const until = Date.now() + 180_000;
  let n = 0;
  while (Date.now() < until) {
    n = await ready();
    if (n === models.length) return say(`${n} models ready at ${ADDRESS}/v1`);
    await Bun.sleep(1_000);
  }
  throw new Error(
    `${n} of ${models.length} models started in 3 minutes. See: docker compose -f local-ai/compose.yml logs`,
  );
}

if (import.meta.main)
  main().catch((err) => {
    process.stderr.write(`${(err as Error).message}\n`);
    process.exit(1);
  });
