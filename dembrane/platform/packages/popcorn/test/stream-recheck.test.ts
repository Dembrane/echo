import { expect, test } from "bun:test";
import type { Hub } from "@dembrane/realtime";
import { Hono } from "hono";
import { updateStream } from "../src/events";

// A hub with 20 nudges already waiting when the stream starts writing.
const busy = {
  subscribe(_channels: readonly string[], handler: () => void) {
    for (let i = 0; i < 20; i++) handler();
    return () => {};
  },
} as unknown as Hub;

async function read(allowed: boolean, recheckMs: number | undefined) {
  let checks = 0;
  const app = new Hono().get("/live", (c) =>
    updateStream(c, async () => busy, "r1", {
      ...(recheckMs === undefined ? {} : { recheckMs }),
      stillAllowed: async () => {
        checks++;
        return allowed;
      },
      bounds: { lifetimeMs: 200 },
    }),
  );
  const text = await (await app.request("/live")).text();
  return { events: text.split("event: update").length - 1, checks };
}

test("a due access check runs before waiting updates are sent", async () => {
  expect(await read(false, 0)).toEqual({ events: 0, checks: 1 });
});

test("updates within the interval are sent without an access check each", async () => {
  expect(await read(true, undefined)).toEqual({ events: 20, checks: 0 });
});
