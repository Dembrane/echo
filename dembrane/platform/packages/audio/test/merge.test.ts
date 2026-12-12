import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalMedia, type MediaSource } from "../src/media";

const run = Bun.which("ffmpeg") && Bun.which("ffprobe") ? describe : describe.skip;

run("merging a recording", () => {
  setDefaultTimeout(60_000);
  const dir = mkdtempSync(join(tmpdir(), "merge-"));
  const uploaded: number[] = [];
  let server: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    const p = Bun.spawn([
      "ffmpeg",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-c:a",
      "libmp3lame",
      join(dir, "good.mp3"),
    ]);
    expect(await p.exited).toBe(0);
    server = Bun.serve({
      port: 0,
      async fetch(req) {
        const path = new URL(req.url).pathname;
        if (req.method === "PUT") {
          uploaded.push((await req.arrayBuffer()).byteLength);
          return new Response("ok");
        }
        if (path === "/unavailable") return new Response("busy", { status: 503 });
        if (path === "/absent") return new Response("no such key", { status: 404 });
        if (path === "/garbled") return new Response(new Uint8Array(4096).fill(7));
        return new Response(Bun.file(join(dir, "good.mp3")));
      },
    });
  });
  afterAll(() => {
    server?.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });

  const merge = (...names: string[]) => {
    const url = (n: string) => `http://127.0.0.1:${server.port}/${n}`;
    const sources: MediaSource[] = names.map((name) => ({ url: url(name), format: "mp3", name }));
    uploaded.length = 0;
    return new LocalMedia().merge({
      sources,
      target: { url: url("out"), contentType: "audio/mpeg" },
      outputFormat: "mp3",
    });
  };

  test("fails when a chunk cannot be read for now, and writes no file", async () => {
    await expect(merge("good", "unavailable")).rejects.toMatchObject({ kind: "transient" });
    expect(uploaded).toEqual([]);
  });

  test.each(["garbled", "absent"])("leaves out a %s chunk and keeps the rest", async (name) => {
    const out = await merge("good", name);
    expect(out.skipped.map((s) => s.name)).toEqual([name]);
    expect(uploaded).toHaveLength(1);
  });

  test("keeps trying when not one file is there", async () => {
    await expect(merge("absent", "absent")).rejects.toMatchObject({ kind: "transient" });
  });
});
