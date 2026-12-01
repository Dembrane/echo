import { describe, expect, test } from "bun:test";
import { recheckedResponse } from "../src/sse";

const enc = new TextEncoder();

/** A producer that writes as fast as it is read, or never, and says when it was cancelled. */
function source(chatty: boolean) {
  const seen = { cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      if (!chatty) return new Promise<void>(() => {});
      await Bun.sleep(1);
      c.enqueue(enc.encode("data: x\n\n"));
    },
    cancel() {
      seen.cancelled = true;
    },
  });
  const res = new Response(body, { headers: { "content-type": "text/event-stream" } });
  return { res, seen };
}

const drain = async (res: Response) => {
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  let chunks = 0;
  while (!(await reader.read()).done) chunks++;
  return chunks;
};

describe("a stream that checks access while it runs", () => {
  for (const chatty of [false, true]) {
    test(`ends and cancels a ${chatty ? "busy" : "silent"} producer once refused`, async () => {
      const { res, seen } = source(chatty);
      let asked = 0;
      const out = recheckedResponse(res, async () => ++asked < 3, { everyMs: 20 });
      expect(out.headers.get("content-type")).toBe("text/event-stream");
      const chunks = await drain(out);
      expect(asked).toBe(3);
      expect(seen.cancelled).toBe(true);
      if (chatty) expect(chunks).toBeGreaterThan(0);
    });
  }

  test("takes a check that fails as a refusal", async () => {
    const { res, seen } = source(false);
    const out = recheckedResponse(res, () => Promise.reject(new Error("no database")), {
      everyMs: 5,
    });
    expect(await drain(out)).toBe(0);
    expect(seen.cancelled).toBe(true);
  });

  test("stops asking once the producer is done", async () => {
    let asked = 0;
    const out = recheckedResponse(
      new Response("data: only\n\n"),
      async () => {
        asked++;
        return true;
      },
      { everyMs: 5 },
    );
    expect(await out.text()).toBe("data: only\n\n");
    await Bun.sleep(20);
    expect(asked).toBeLessThan(2);
  });

  test("a reader that leaves cancels the producer and ends the checks", async () => {
    const { res, seen } = source(false);
    let asked = 0;
    const out = recheckedResponse(
      res,
      async () => {
        asked++;
        return true;
      },
      { everyMs: 5 },
    );
    await out.body?.cancel();
    const before = asked;
    await Bun.sleep(20);
    expect(asked).toBe(before);
    expect(seen.cancelled).toBe(true);
  });
});
