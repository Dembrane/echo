/** The local models without Docker, for Macs: a container cannot use the Apple chip's graphics. */
import { closeSync, openSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fetchFile, type ModelFile } from "./download";

const HERE = import.meta.dir;
const DIR = join(HERE, "models");
const PID = join(DIR, "llama-swap.pid");
export const LOG = join(DIR, "llama-swap.log");

/** The same release as the Docker image in compose.yml. */
export const LLAMA_SWAP_MAC: ModelFile = {
  file: "llama-swap_286_darwin_arm64.tar.gz",
  url: "https://github.com/mostlygeek/llama-swap/releases/download/v286/llama-swap_286_darwin_arm64.tar.gz",
  sha256: "e6711fbe1731db39bba6758acbcdf06b67c81b1b1702bc81a73e62f9248063c5",
};

/** llama-swap.yaml with the container's folders replaced by ours; quoted, as a folder may hold a space. */
export function nativeConfig(yaml: string, models: string, config: string): string {
  return yaml
    .replace(/\/models\/(\S+)/g, (_, f) => `"${join(models, f)}"`)
    .replace(/\/config\/(\S+)/g, (_, f) => `"${join(config, f)}"`);
}

/** The pid we wrote, while that process is still llama-swap: a pid is reused after a restart. */
async function running(): Promise<number | null> {
  const pid = Number(await readFile(PID, "utf8").catch(() => ""));
  if (!pid) return null;
  const ps = Bun.spawnSync(["ps", "-o", "stat=,command=", "-p", String(pid)]).stdout.toString();
  // Z: ended, only not cleared away yet.
  return ps.includes("llama-swap") && !ps.trim().startsWith("Z") ? pid : null;
}

export async function startNative(server: ModelFile = LLAMA_SWAP_MAC): Promise<void> {
  const missing = ["whisper-server", "llama-server", "ffmpeg"].filter((c) => !Bun.which(c));
  if (missing.length)
    throw new Error(`Missing ${missing.join(", ")}. Run: brew install whisper.cpp ffmpeg`);
  if (await running()) return;
  await fetchFile(server, DIR);
  const bin = join(DIR, "bin");
  await mkdir(bin, { recursive: true });
  const tar = Bun.spawnSync(["tar", "-xzf", join(DIR, server.file), "-C", bin, "llama-swap"]);
  if (tar.exitCode !== 0) throw new Error(`Could not unpack ${server.file}`);
  const config = join(DIR, "llama-swap.yaml");
  await writeFile(
    config,
    nativeConfig(await readFile(join(HERE, "llama-swap.yaml"), "utf8"), DIR, HERE),
  );
  const log = openSync(LOG, "w");
  const child = Bun.spawn(
    [join(bin, "llama-swap"), "-config", config, "-listen", "127.0.0.1:9292"],
    { cwd: DIR, stdin: "ignore", stdout: log, stderr: log, detached: true },
  );
  closeSync(log);
  child.unref();
  await writeFile(PID, String(child.pid));
}

/** Asks llama-swap to stop, which stops its models. */
export async function stopNative(): Promise<void> {
  const pid = await running();
  if (pid) {
    process.kill(pid, "SIGTERM");
    for (let i = 0; i < 100 && (await running()); i++) await Bun.sleep(100);
    if (await running()) throw new Error(`The models did not stop (process ${pid}).`);
  }
  await rm(PID, { force: true });
}
