import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";

export interface ModelFile {
  readonly file: string;
  readonly url: string;
  readonly sha256: string;
}

async function sha256Of(path: string): Promise<string> {
  const hash = new Bun.CryptoHasher("sha256");
  for await (const piece of Bun.file(path).stream()) hash.update(piece);
  return hash.digest("hex");
}

/** Downloads one file unless a verified copy is there. A cut-off download continues where it stopped. */
export async function fetchFile(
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
