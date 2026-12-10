import { expect, test } from "bun:test";
import { type CompletionRequest, FakeCompleter } from "@dembrane/llm";
import { withPayer } from "@dembrane/observability";
import { freshCanvasState } from "../src/ledgers";
import { mergeExtractionForTick } from "../src/ticks";

const conversation = (id: string, chars: number) => ({
  id,
  label: id,
  created_at: "2026-09-01T10:00:00.000Z",
  latest_transcript: "",
  chunks: [
    {
      id: `${id}-k`,
      transcript: "word ".repeat(chars / 5),
      created_at: "2026-09-01T10:01:00.000Z",
    },
  ],
});

async function backfill(conversations: ReturnType<typeof conversation>[]) {
  const read: string[] = [];
  const completer = new FakeCompleter().on(
    () => true,
    (r: CompletionRequest) => {
      const sent = JSON.parse(r.user as string) as { new_transcript?: unknown };
      if (sent.new_transcript)
        read.push(...(JSON.stringify(sent.new_transcript).match(/c-[a-z]+-\d+|c-long/) ?? []));
      return "{}";
    },
  );
  const [, detail] = await withPayer({ ref: "canvas", id: "loop" }, () =>
    mergeExtractionForTick(completer, {
      bundle: { project: { id: "p" }, conversations },
      state: freshCanvasState({}),
      backfill: true,
      reportName: "r",
      brief: "b",
      now: new Date("2026-09-01T11:00:00Z"),
    }),
  );
  return { read, detail, calls: completer.calls.length };
}

test("a large first read stops at 120 windows and still reads every conversation", async () => {
  // One recording of 400 windows ahead of eighty short ones.
  const long = conversation("c-long", 400 * 20_000);
  const short = Array.from({ length: 80 }, (_, i) => conversation(`c-short-${i}`, 500));
  const { read, detail, calls } = await backfill([long, ...short]);
  // The windows, and the one call for the open questions.
  expect(calls).toBe(121);
  expect(new Set(read.filter((id) => id.startsWith("c-short"))).size).toBe(80);
  expect(read.filter((id) => id === "c-long").length).toBe(40);
  expect(detail.rejections).toContain("360 transcript windows over the limit of 120 were not read");
});

test("a first read within the limit reads every window", async () => {
  const { calls, detail } = await backfill([conversation("c-long", 3 * 20_000)]);
  expect(calls).toBe(4);
  expect(detail.rejections.join()).not.toContain("over the limit");
});
