import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alive, end, launch } from "./local-run";

const dir = mkdtempSync(join(tmpdir(), "local-run-"));

test("stop ends a program and what that program started", async () => {
  const p = launch("family", ["sh", "-c", "sleep 60 & echo $!; wait"], dir, dir);
  let child = 0;
  for (let i = 0; i < 50 && !child; i++) {
    await Bun.sleep(20);
    child = Number(readFileSync(join(dir, "family.log"), "utf8"));
  }
  expect(alive(p)).toBe(true);
  await end(p);
  expect(alive(p)).toBe(false);
  const left = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(child)])
    .stdout.toString()
    .trim();
  expect(left === "" || left.startsWith("Z")).toBe(true);
});

test("a program that got the number of one of ours is left alone", async () => {
  const other = launch("other", ["sleep", "60"], dir, dir);
  await end({ ...other, since: "Thu Jan  1 00:00:00 1970" });
  expect(alive(other)).toBe(true);
  await end(other);
});
