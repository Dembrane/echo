import { expect, test } from "bun:test";
import { ticker } from "../src/ticker";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a pass still running is never joined by a second one", async () => {
  let running = 0;
  let most = 0;
  let passes = 0;
  // Each pass takes several intervals.
  const t = ticker(
    async () => {
      running++;
      most = Math.max(most, running);
      await wait(35);
      running--;
      passes++;
    },
    5,
    () => {},
  );
  await wait(150);
  t.stop();
  await wait(50);
  expect(most).toBe(1);
  expect(passes).toBeGreaterThanOrEqual(2);
});

test("a pass that fails is reported and the next one runs: nothing is thrown", async () => {
  const errors: string[] = [];
  let calls = 0;
  const t = ticker(
    async () => {
      calls++;
      // As when the worker stops and the pool is gone under a running pass.
      if (calls <= 2) throw new Error("the database connection is closed");
    },
    5,
    (err) => errors.push((err as Error).message),
  );
  await wait(80);
  t.stop();
  expect(errors).toEqual([
    "the database connection is closed",
    "the database connection is closed",
  ]);
  expect(calls).toBeGreaterThan(2);
});

test("stop ends it: no pass starts afterwards", async () => {
  let calls = 0;
  const t = ticker(
    async () => {
      calls++;
    },
    5,
    () => {},
  );
  await wait(30);
  t.stop();
  const at = calls;
  expect(at).toBeGreaterThan(0);
  await wait(40);
  expect(calls).toBe(at);
});
