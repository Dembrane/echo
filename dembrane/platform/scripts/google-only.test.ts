import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { googleOnly } from "../packages/config/src";

const root = join(import.meta.dir, "..");
const home = mkdtempSync(join(tmpdir(), "google-only-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

test("a Google script runs without a mode or in google mode only", () => {
  expect(() => googleOnly({})).not.toThrow();
  expect(() => googleOnly({ LOCAL_AI: "google" })).not.toThrow();
  for (const LOCAL_AI of ["local", "scaleway", "lokal"])
    expect(() => googleOnly({ LOCAL_AI })).toThrow("only uses Google");
});

// Empty credentials and an empty home: nothing can reach Google even if a script does not refuse.
const scripts = [
  ["packages/popcorn/eval/run.ts", "--label", "google-only-test"],
  ["packages/samples/scripts/generate-millbrook.ts"],
  ["packages/i18n/src/cli.ts", "--write"],
  ["loadtest/gemini-latency.ts"],
  ["packages/transcription/scripts/replay-refusals.ts", "none.mp3"],
];
test.each(scripts.map((cmd) => ({ cmd, name: cmd[0] })))(
  "$name refuses in local mode",
  async ({ cmd }) => {
    const key = join(home, "key.json");
    await Bun.write(key, "{}");
    const p = Bun.spawn(["bun", "--env-file=/dev/null", ...cmd], {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        NODE_ENV: "test",
        APP_ENV: "local",
        LOCAL_AI: "local",
        LLM_VERTEX_PROJECT: "none",
        GOOGLE_APPLICATION_CREDENTIALS: key,
      },
      stdout: "ignore",
      stderr: "pipe",
      timeout: 4_000,
    });
    const err = await new Response(p.stderr).text();
    expect(await p.exited).not.toBe(0);
    expect(err).toContain("only uses Google");
  },
);
