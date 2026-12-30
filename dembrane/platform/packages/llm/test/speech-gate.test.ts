import { expect, test } from "bun:test";
import { retryAfterMs, SpeechGate } from "../src/speech-gate";

const tick = () => new Promise((r) => setTimeout(r, 5));

test("live goes before upload", async () => {
  const gate = new SpeechGate({ secondsPerMinute: 100, concurrency: 1 });
  const order: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>((r) => (release = r));
  const first = gate.run(10, "upload", async () => {
    order.push("first");
    await hold;
  });
  await tick();
  const upload = gate.run(10, "upload", async () => void order.push("upload"));
  const live = gate.run(10, "live", async () => void order.push("live"));
  await tick();
  release();
  await Promise.all([first, upload, live]);
  expect(order).toEqual(["first", "live", "upload"]);
});

test("with no live demand, background work uses the minute but one live piece", async () => {
  const gate = new SpeechGate({ secondsPerMinute: 100, concurrency: 8, windowMs: 80 });
  const done: string[] = [];
  const bg = [1, 2, 3].map((i) =>
    gate.run(30, i === 3 ? "final" : "upload", async () => void done.push(`b${i}`)),
  );
  await tick();
  // Two pieces of 30 and one live piece of 30 fit the 100; the third waits for the window.
  expect(done).toEqual(["b1", "b2"]);
  await Promise.all(bg);
  expect(done.at(-1)).toBe("b3");
});

test("the first live piece after a quiet minute goes at once while background fills the minute", async () => {
  let clock = 0;
  const windowMs = 60_000;
  const gate = new SpeechGate({
    secondsPerMinute: 100,
    concurrency: 8,
    windowMs,
    now: () => clock,
  });
  const done: string[] = [];
  await gate.run(30, "live", async () => void done.push("live1"));
  // A quiet minute: the live audio leaves the window and background asks for more than the limit.
  clock = windowMs + 1;
  const bg = [1, 2, 3, 4].map((i) => gate.run(30, "upload", async () => void done.push(`b${i}`)));
  await tick();
  expect(done).toEqual(["live1", "b1", "b2"]);
  clock += 1;
  let started = false;
  const live = gate.run(30, "live", async () => {
    started = true;
    done.push("live2");
  });
  await tick();
  expect(started).toBe(true);
  // A minute later everything still waiting goes; nudge the gate the way its timer would.
  clock += 2 * windowMs;
  gate.pause(0);
  await Promise.all([live, ...bg]);
  expect(done.slice(0, 4)).toEqual(["live1", "b1", "b2", "live2"]);
  expect(done).toHaveLength(6);
});

test("background work waits while live was sent in the window or is waiting", async () => {
  const gate = new SpeechGate({ secondsPerMinute: 100, concurrency: 8, windowMs: 120 });
  const done: string[] = [];
  await gate.run(40, "live", async () => void done.push("live1"));
  // 40 live seconds in the window: live may send 40 again, so 20 are left, and 30 waits.
  const upload = gate.run(30, "upload", async () => void done.push("upload"));
  const final = gate.run(30, "final", async () => void done.push("final"));
  await tick();
  expect(done).toEqual(["live1"]);
  // Live asking now goes at once, and its next minute is kept too.
  await gate.run(40, "live", async () => void done.push("live2"));
  expect(done).toEqual(["live1", "live2"]);
  await tick();
  expect(done).toEqual(["live1", "live2"]);
  // Once the live audio leaves the window, background takes the minute again.
  await Promise.all([upload, final]);
  expect(done).toEqual(["live1", "live2", "final", "upload"]);
});

test("a live piece waiting for the budget keeps background behind it", async () => {
  const gate = new SpeechGate({ secondsPerMinute: 100, concurrency: 8, windowMs: 120 });
  const done: string[] = [];
  await gate.run(90, "upload", async () => void done.push("upload1"));
  const live = gate.run(30, "live", async () => void done.push("live"));
  const upload = gate.run(5, "upload", async () => void done.push("upload2"));
  await tick();
  // The small upload would fit the minute, but live is waiting for it.
  expect(done).toEqual(["upload1"]);
  await Promise.all([live, upload]);
  expect(done).toEqual(["upload1", "live", "upload2"]);
});

test("a 429 pause holds every caller and Retry-After is read as seconds or a date", async () => {
  const gate = new SpeechGate({ secondsPerMinute: 1000 });
  gate.pause(60);
  let ran = false;
  const p = gate.run(1, "live", async () => {
    ran = true;
  });
  await tick();
  expect(ran).toBe(false);
  await p;
  expect(ran).toBe(true);
  expect(retryAfterMs("7")).toBe(7000);
  expect(
    retryAfterMs("Wed, 21 Oct 2026 07:28:10 GMT", Date.parse("Wed, 21 Oct 2026 07:28:00 GMT")),
  ).toBe(10_000);
  expect(retryAfterMs(null)).toBeNull();
});

test("five long uploads and final passes never starve a live session, and the window is never exceeded", async () => {
  const windowMs = 200;
  const gate = new SpeechGate({ secondsPerMinute: 100, concurrency: 8, windowMs });
  let stop = false;
  let maxUsed = 0;
  let uploaded = 0;
  // Five uploads and a final pass ask for audio as fast as they are let through.
  const background = Array.from({ length: 6 }, (_, i) =>
    (async () => {
      while (!stop) {
        await gate.run(30, i === 5 ? "final" : "upload", async () => {
          maxUsed = Math.max(maxUsed, gate.used());
          uploaded += 30;
        });
      }
    })(),
  );
  // A person records: a 30 second chunk every 40 ms of test time.
  const waits: number[] = [];
  for (let i = 0; i < 15; i++) {
    const asked = Date.now();
    await gate.run(30, "live", async () => {
      waits.push(Date.now() - asked);
      maxUsed = Math.max(maxUsed, gate.used());
    });
    await new Promise((r) => setTimeout(r, 40));
  }
  stop = true;
  await Promise.all(background);
  // Background always leaves one live piece free, so live never waits a whole window, the
  // first piece included.
  expect(Math.max(...waits)).toBeLessThan(windowMs);
  expect(maxUsed).toBeLessThanOrEqual(100);
  expect(uploaded).toBeGreaterThan(0);
});

test("with every background place busy a live request still starts at once", async () => {
  const gate = new SpeechGate({ secondsPerMinute: 100_000, concurrency: 4 });
  const releases: (() => void)[] = [];
  const started: string[] = [];
  const hold = (name: string, priority: "upload" | "live") =>
    gate.run(
      1,
      priority,
      () =>
        new Promise<void>((r) => {
          started.push(name);
          releases.push(r);
        }),
    );
  const background = [
    hold("u1", "upload"),
    hold("u2", "upload"),
    hold("u3", "upload"),
    hold("u4", "upload"),
  ];
  await tick();
  // Three of the four places are background; the fourth waits for a live request.
  expect(started).toEqual(["u1", "u2", "u3"]);
  const live = hold("live", "live");
  await tick();
  expect(started).toEqual(["u1", "u2", "u3", "live"]);
  for (const r of releases.splice(0)) r();
  await tick();
  for (const r of releases.splice(0)) r();
  await Promise.all([...background, live]);
});

test("without a budget per minute, the places in flight, the order and a pause still count", async () => {
  const gate = new SpeechGate({ secondsPerMinute: 0, concurrency: 1 });
  const order: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>((r) => (release = r));
  const first = gate.run(3600, "upload", async () => {
    order.push("first");
    await hold;
  });
  const upload = gate.run(3600, "upload", async () => void order.push("upload"));
  const live = gate.run(30, "live", async () => void order.push("live"));
  await tick();
  expect(order).toEqual(["first"]);
  release();
  await Promise.all([first, upload, live]);
  expect(order).toEqual(["first", "live", "upload"]);

  gate.pause(40);
  const paused = gate.run(30, "live", async () => void order.push("after the pause"));
  await tick();
  expect(order).toHaveLength(3);
  await paused;
  expect(order.at(-1)).toBe("after the pause");
});
