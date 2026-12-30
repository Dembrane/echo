import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchFile } from "./download";
import { nativeConfig } from "./native";

const bytes = new Uint8Array(300_000).map((_, i) => (i * 31) % 251);
const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
let ranges: (string | null)[] = [];
let honoursRange = true;
const server = Bun.serve({
  port: 0,
  fetch(req) {
    const range = req.headers.get("range");
    ranges.push(range);
    const from = Number(/bytes=(\d+)-/.exec(range ?? "")?.[1] ?? 0);
    if (!range || !honoursRange) return new Response(bytes);
    if (from >= bytes.length) return new Response(null, { status: 416 });
    return new Response(bytes.slice(from), { status: 206 });
  },
});
const model = { file: "m.bin", url: `http://localhost:${server.port}/m.bin`, sha256 };
let dir = "";
beforeEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "models-"));
  ranges = [];
  honoursRange = true;
});
afterAll(() => {
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});
const saved = async () => new Uint8Array(await Bun.file(join(dir, "m.bin")).arrayBuffer());

test("downloads and verifies, then skips a verified file", async () => {
  expect(await fetchFile(model, dir)).toBe("downloaded");
  expect(await saved()).toEqual(bytes);
  expect(existsSync(join(dir, "m.bin.part"))).toBe(false);
  expect(await fetchFile(model, dir)).toBe("present");
  expect(ranges).toHaveLength(1);
});

test("never keeps a wrong file", async () => {
  await expect(fetchFile({ ...model, sha256: "0".repeat(64) }, dir)).rejects.toThrow("m.bin");
  expect(existsSync(join(dir, "m.bin"))).toBe(false);
  expect(existsSync(join(dir, "m.bin.part"))).toBe(false);
});

test("a damaged file is downloaded again", async () => {
  await Bun.write(join(dir, "m.bin"), "broken");
  expect(await fetchFile(model, dir)).toBe("downloaded");
  expect(await saved()).toEqual(bytes);
});

test.each([true, false])("resumes a cut-off download (server honours ranges: %s)", async (h) => {
  honoursRange = h;
  await Bun.write(join(dir, "m.bin.part"), bytes.slice(0, 100_000));
  expect(await fetchFile(model, dir)).toBe("downloaded");
  expect(ranges).toEqual(["bytes=100000-"]);
  expect(await saved()).toEqual(bytes);
});

test("a complete part file is used as it is", async () => {
  await Bun.write(join(dir, "m.bin.part"), bytes);
  expect(await fetchFile(model, dir)).toBe("downloaded");
  expect(await saved()).toEqual(bytes);
});

test("a refused download says which file and why, and keeps what it had", async () => {
  await Bun.write(join(dir, "m.bin.part"), bytes.slice(0, 10));
  const down = (async () => new Response("no", { status: 503 })) as unknown as typeof fetch;
  await expect(fetchFile(model, dir, down)).rejects.toThrow("m.bin: the server answered 503");
  expect(Bun.file(join(dir, "m.bin.part")).size).toBe(10);
});

test("the Mac's settings point at our own folders, also with a space in them", async () => {
  const yaml = await Bun.file(join(import.meta.dir, "llama-swap.yaml")).text();
  const own = nativeConfig(yaml, "/Users/a b/models", "/Users/a b/local-ai");
  expect(own).toContain('--model "/Users/a b/models/Qwen3.5-4B-Q4_K_M.gguf"');
  expect(own).toContain('--chat-template-file "/Users/a b/local-ai/qwen-chat-template.jinja"');
  expect(own).not.toMatch(/ \/(models|config)\//);
});
