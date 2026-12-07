import { describe, expect, test } from "bun:test";
import { loadTranscripts } from "../src/recipes/services";
import type { AnalysisStore } from "../src/store";

function fakeStore(results: readonly unknown[][]): AnalysisStore {
  let i = 0;
  return {
    sql: {
      unsafe: async () => results[i++] ?? [],
    },
  } as unknown as AnalysisStore;
}

describe("loadTranscripts", () => {
  test("handles both Date instances and Postgres timestamp strings for created_at", async () => {
    const legacyId = "b0000000-0000-4000-8000-000000000001";
    const enteredId = "b0000000-0000-4000-8000-000000000002";
    const store = fakeStore([
      [
        {
          id: legacyId,
          participant_name: "Ada",
          created_at: new Date("2026-11-30T10:01:00.000Z"),
          landscape_status: null,
          landscape_text: null,
        },
        {
          id: enteredId,
          participant_name: "Hidden Name",
          created_at: "2026-11-30 10:07:00+00",
          landscape_status: "accepted",
          landscape_text: "Accepted landscape text",
        },
      ],
      [{ conversation_id: legacyId, transcript: "Legacy chunk transcript" }],
    ]);

    const transcripts = await loadTranscripts(store, "p0000000-0000-4000-8000-000000000001");
    expect(transcripts).toEqual([
      {
        id: legacyId,
        label: "Ada",
        createdAt: "2026-11-30T10:01:00.000Z",
        text: "Legacy chunk transcript",
      },
      {
        id: enteredId,
        label: "Conversation 2",
        createdAt: "2026-11-30T10:07:00.000Z",
        text: "Accepted landscape text",
      },
    ]);
  });

  test("returns null createdAt for null or invalid Date values", async () => {
    const id = "b0000000-0000-4000-8000-000000000003";
    const store = fakeStore([
      [
        {
          id,
          participant_name: null,
          created_at: new Date("invalid"),
          landscape_status: "accepted",
          landscape_text: "Valid accepted text",
        },
      ],
    ]);

    const transcripts = await loadTranscripts(store, "p0000000-0000-4000-8000-000000000001");
    expect(transcripts).toEqual([
      {
        id,
        label: "Conversation 1",
        createdAt: null,
        text: "Valid accepted text",
      },
    ]);
  });
});
