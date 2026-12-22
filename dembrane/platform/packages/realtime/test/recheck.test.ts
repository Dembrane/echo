import { expect, test } from "bun:test";
import { Hono } from "hono";
import { type Hub, sseResponse } from "../src";

// A hub with 20 events already waiting when the stream starts writing.
const busy = {
  subscribe(_channels: readonly string[], handler: (e: { type: string }) => void) {
    for (let i = 0; i < 20; i++) handler({ type: "step" });
    return () => {};
  },
} as unknown as Hub;

async function read(allowed: boolean, recheckMs: number | undefined) {
  let checks = 0;
  const app = new Hono().get("/live", (c) =>
    sseResponse(c, busy, ["run:r1"], {
      ...(recheckMs === undefined ? {} : { recheckMs }),
      stillAllowed: async () => {
        checks++;
        return allowed;
      },
      bounds: { lifetimeMs: 200 },
    }),
  );
  const text = await (await app.request("/live")).text();
  return { events: text.split("event: step").length - 1, checks };
}

test("a due access check runs before waiting events are sent", async () => {
  expect(await read(false, 0)).toEqual({ events: 0, checks: 1 });
});

test("events within the interval are sent without an access check each", async () => {
  expect(await read(true, undefined)).toEqual({ events: 20, checks: 0 });
});
