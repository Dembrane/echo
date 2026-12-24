import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { RateLimitedError } from "@dembrane/core";
import { type FakeStreamItem, fakeLanguageModel } from "@dembrane/llm";
import { withPayer } from "@dembrane/observability";
import type { ModelMessage } from "ai";
import { createAgent, stepMessageId } from "../src/agent/agent";
import type { AgentData, Json, TurnContext } from "../src/agent/data";
import { createKnowledge, type Knowledge, NO_DOCS, safePattern } from "../src/agent/knowledge";
import {
  LOOKUP_ANSWER_CHARS,
  LOOKUP_MAX_INPUT_TOKENS,
  LOOKUP_MAX_STEPS,
  lookupModelId,
} from "../src/agent/lookup";
import { systemPromptFor } from "../src/agent/prompt";
import { condenseEarlierResults } from "../src/agent/reading";
import {
  READING_BUDGET_FALLBACK_ANSWER,
  READING_BUDGET_NOTE,
  REPEATED_CALL_MESSAGE,
  REPEATED_CALL_STOP_MESSAGE,
} from "../src/agent/text";
import { CANVAS_TOOL_NAMES, TOOLS, toolsFor } from "../src/agent/tools";
import type { StepEvent, StepInput } from "../src/agent/types";

const P = "f0000000-0000-4000-8000-000000000001";
const ctx = (over: Partial<TurnContext> = {}): TurnContext => ({
  projectId: P,
  threadId: "11111111-1111-4111-8111-111111111111",
  chatId: "c3000000-0000-4000-8000-000000000001",
  appUserId: "a0000000-0000-4000-8000-000000000002",
  messageId: "42",
  canvasEnabled: true,
  docsBaseUrl: "",
  portalUrl: "http://localhost:5174",
  ...over,
});

type Calls = { method: string; args: unknown[] }[];

/** Canned answers shaped like the /api/agentic routes; records every call. */
function fakeData(calls: Calls, over: Partial<Record<keyof AgentData, unknown>> = {}): AgentData {
  const conv = {
    conversation_id: "c1",
    participant_name: "Alice",
    status: "done",
    summary: "About buses",
    started_at: "2026-09-01T09:00:00.000Z",
    last_chunk_at: "2026-09-01T09:30:00.000Z",
    matches: [{ chunk_id: "k1", snippet: "bus stop" }],
  };
  const canned: { [K in keyof AgentData]: unknown } = {
    projectSettings: {
      name: "P",
      language: "nl",
      context: "",
      default_conversation_ask_for_participant_name: null,
    },
    portalAdmission: {
      is_conversation_allowed: true,
      is_share_gate_pending: false,
    },
    projectTags: [
      { id: "t1", text: "Energy" },
      { id: "t2", text: "Mobility" },
    ],
    editProjectTags: {},
    projectGoal: { project_id: P, current: null, revisions: [] },
    methodologies: { project_id: P, methodologies: [{ id: "m1", name: "dembrane" }] },
    reports: [{ id: 7, status: "published" }],
    report: { id: 7, content: "# Title", title: "Title" },
    monitor: { summary: { live: 1 }, conversations: [] },
    conversations: { project_id: P, count: 1, offset: 0, has_more: false, conversations: [conv] },
    focusedConversations: {
      total: 1,
      count: 1,
      has_more: false,
      conversations: [{ id: "c1", name: "Alice" }],
    },
    transcript: "Alice: hello",
    searchHome: { conversations: [], transcripts: [] },
    chats: [{ id: "chat1", name: "Earlier" }],
    chatMessages: [{ message_from: "user", text: "hi", date_created: "x" }],
    memory: {
      project_id: P,
      count: 1,
      memories: [
        { id: "mem1", scope: "project", content: "Spell it Akshita", updated_at: "2026-09-01" },
      ],
    },
    writeMemory: { id: "mem2", scope: "project", action: "created" },
    amendMemory: { id: "mem1", scope: "project", action: "amended" },
    forgetMemory: { id: "mem1", deleted: true },
    supportRequest: { id: "t1", number: 12 },
    noteInsight: { id: "i1", status: "new" },
    editInsight: {
      id: "i1",
      kind: "wish",
      content: "Needs X",
      suggested_capability: null,
      status: "new",
    },
    retractInsight: {
      id: "i1",
      kind: "wish",
      content: "Needs X",
      suggested_capability: null,
      status: "retracted",
    },
    canvases: [
      { id: "cv1", name: "The wall" },
      { id: "cv2", name: "Pulse" },
    ],
    canvasActivity: {
      canvases: [
        {
          id: "cv1",
          name: "The wall",
          recent_runs: [{ status: "ok", detail: "added 2", started_at: "t" }],
        },
      ],
    },
    canvas: { id: "cv1", latest_generation: { id: "g1", content_html: "<p>x</p>" } },
    canvasHistory: { id: "cv1", name: "The wall", history: [{ kind: "edit" }] },
    editCanvas: { id: "cv1", status: "edited", generation: { id: "g2" } },
    addCanvasHostItem: { status: "added", host_item: { id: "h1" } },
    removeCanvasHostItem: { status: "removed", item: { id: "h1" } },
    canvasLoop: { status: "paused", expires_at: null, cadence_minutes: 5 },
    ...over,
  };
  return new Proxy({} as AgentData, {
    get: (_t, method: string) =>
      method === "readMap" && !("readMap" in canned)
        ? undefined
        : async (...args: unknown[]) => {
            calls.push({ method, args });
            const v = canned[method as keyof AgentData];
            if (v instanceof Error) throw v;
            return typeof v === "function"
              ? (v as (...a: unknown[]) => unknown)(...args)
              : structuredClone(v);
          },
  });
}

const text = (t: string): string[] => t.split(" ").map((w, i) => (i ? ` ${w}` : w));
const call = (id: string, name: string, input: unknown): LanguageModelV4StreamPart => ({
  type: "tool-call",
  toolCallId: id,
  toolName: name,
  input: JSON.stringify(input),
});
const turn = (...items: FakeStreamItem[]) => items;

/** Answers the nth stream call with the nth turn, and keeps every call's options. */
function model(...turns: FakeStreamItem[][]) {
  const doStreamCalls: LanguageModelV4CallOptions[] = [];
  let n = 0;
  const m = fakeLanguageModel({
    stream: () => {
      const t = turns[n++];
      if (!t) throw new Error("no turn scripted for this call");
      return t;
    },
    usage: { input: 10, output: 5 },
    calls: doStreamCalls,
  });
  return Object.assign(m, { doStreamCalls });
}

// The images carry no docs folder, and a step here must not read the repository's own.
const withoutDocs = createKnowledge({ docsDir: join(tmpdir(), "no-docs-folder-here") });

async function runStep(
  over: Partial<StepInput> & { model: LanguageModelV4 },
  data?: AgentData,
  knowledge: Knowledge = withoutDocs,
  readingBudgetTokens?: number,
) {
  const events: StepEvent[] = [];
  const calls: Calls = [];
  const agent = createAgent({
    now: () => new Date("2026-09-27T12:00:00.000Z"),
    knowledge,
    ...(readingBudgetTokens !== undefined && { readingBudgetTokens }),
  });
  // A step runs inside the turn workflow, which bills the run.
  const result = await withPayer({ ref: "agent_run", id: "run-1" }, () =>
    agent.step(
      {
        ctx: ctx(),
        data: data ?? fakeData(calls),
        messages: [{ role: "user", content: "Hello" }],
        stepIndex: 0,
        signal: new AbortController().signal,
        ...over,
      },
      async (e) => {
        events.push(e);
      },
    ),
  );
  return { events, result, calls };
}

const outputOf = (events: StepEvent[], name: string) =>
  (events.find((e) => e.type === "tool-end" && e.name === name) as { output: unknown } | undefined)
    ?.output;

describe("agent step", () => {
  test("registers the 46 tools, canvas tools only when canvas is on", () => {
    expect(TOOLS.length).toBe(46);
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(46);
    const off = toolsFor(false).map((t) => t.name);
    expect(off.length).toBe(46 - CANVAS_TOOL_NAMES.size);
    for (const n of CANVAS_TOOL_NAMES) expect(off).not.toContain(n);
  });

  test("the model sees only canvas-free tools and prompt when canvas is off", async () => {
    const m = model(turn(...text("Hi there")));
    await runStep({ model: m, ctx: ctx({ canvasEnabled: false }) });
    const sent = m.doStreamCalls[0];
    const names = (sent?.tools ?? []).map((t) => t.name);
    expect(names).not.toContain("proposeCanvas");
    expect(names).not.toContain("readMap");
    expect(names).not.toContain("proposeReport");
    expect(names).toContain("navigateTo");
    const system = sent?.prompt.find((p) => p.role === "system")?.content as string;
    expect(system).not.toContain("## Canvases");
    expect(system).not.toContain("proposeReport");
    expect(system).not.toContain("Canvas activity since last turn");
    expect(systemPromptFor(false)).toContain(
      "- Library: conversations, reports, and analysis materials.",
    );
  });

  test("Map gives the host exact view references and the model a bounded page, then only an acknowledgement", async () => {
    const calls: Calls = [];
    const points = Array.from({ length: 23 }, (_, i) => ({
      conversation: (i % 2) + 1,
      id: String(i).padStart(12, "p"),
      revision: String(i).padStart(20, "v"),
      phrase: i === 0 ? "Keep the shelter" : `Bus stop ${i}`,
      kind: i === 0 ? "need" : "idea",
    }));
    const data = fakeData(calls, { readMap: () => ({ truncated: false, points }) });
    const invoke = async (tool: string, args: Record<string, unknown>) => {
      const m = model(turn(call("a", tool, args)));
      const { events, result } = await runStep(
        { model: m, ctx: ctx({ canvasEnabled: false }) },
        data,
      );
      const msg = result.responseMessages[1] as { content: { output: { value: string } }[] };
      const answer = msg.content[0]?.output.value ?? "";
      return { events, answer, card: outputOf(events, tool) };
    };
    const first = await invoke("readMap", {});
    expect(first.card).toEqual({ total_points: 23 });
    const page = JSON.parse(first.answer);
    expect(page.points).toHaveLength(20);
    expect(page).toMatchObject({
      total_points: 23,
      conversations: 2,
      by_kind: { need: 1, idea: 22 },
      next_offset: 20,
    });
    expect(first.answer).not.toContain(points[0]?.revision ?? "");
    const last = await invoke("readMap", { kinds: ["idea"], offset: 20 });
    expect(JSON.parse(last.answer)).toMatchObject({
      total_points: 22,
      next_offset: null,
      points: [{ number: 22 }, { number: 23 }],
    });
    const views = [
      { title: "Overview", layout: "connections" },
      {
        title: "Where to wait",
        layout: "columns",
        context: "An open question",
        query: "STOP",
        numbers: [1, 2, 3],
      },
    ];
    const proposed = await invoke("proposeReport", { snapshot: page.snapshot, views });
    expect(proposed.card).toMatchObject({
      type: "map_report_proposal",
      project_id: P,
      views: [
        { title: "Overview", body: null, entity: "points", indices: points.map((_, i) => i) },
        { body: "An open question", indices: [1, 2] },
      ],
      refs: points.map(({ id, revision }) => ({ id, revision })),
    });
    expect(JSON.stringify(proposed.card)).not.toContain("Keep the shelter");
    expect(JSON.parse(proposed.answer)).toEqual({ proposed: true, saved: false });
    for (const filter of [{ numbers: [1, 1, 2] }, { numbers: [85] }, { query: "no match" }]) {
      const rejected = await invoke("proposeReport", {
        snapshot: page.snapshot,
        views: [{ ...views[0], ...filter }],
      });
      expect(rejected.events.at(-1)?.type).toBe("tool-error");
    }
    points.shift();
    const stale = await invoke("proposeReport", { snapshot: page.snapshot, views });
    expect(stale.answer).toContain("selection changed");
    expect(stale.card).toBeUndefined();
    expect(
      calls
        .map((c) => c.method)
        .every((m) =>
          ["readMap", "memory", "projectGoal", "focusedConversations", "projectSettings"].includes(
            m,
          ),
        ),
    ).toBe(true);
  });

  test("a text answer streams deltas, then ends the turn", async () => {
    const { events, result } = await runStep({ model: model(turn(...text("All good here"))) });
    expect(events.map((e) => e.type)).toEqual([
      "text-delta",
      "text-delta",
      "text-delta",
      "model-end",
    ]);
    const end = events.at(-1) as Extract<StepEvent, { type: "model-end" }>;
    expect(end.content).toBe("All good here");
    expect(end.messageId).toBe(stepMessageId(ctx(), 0));
    expect(result.done).toBe(true);
    expect(result.responseMessages).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(result.responseMessages))).toEqual(result.responseMessages);
  });

  test("message ids are stable per turn and step", () => {
    expect(stepMessageId(ctx(), 1)).toBe(stepMessageId(ctx(), 1));
    expect(stepMessageId(ctx(), 1)).not.toBe(stepMessageId(ctx(), 2));
    expect(stepMessageId(ctx(), 1)).not.toBe(stepMessageId(ctx({ messageId: "43" }), 1));
    expect(stepMessageId(ctx(), 0)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  test("tool calls run and report in order: model-end, tool-start, tool-end", async () => {
    const { events, result } = await runStep({
      model: model(turn(call("a", "listReports", {}), call("b", "readGoal", {}))),
    });
    expect(events.map((e) => `${e.type}:${"name" in e ? e.name : ""}`)).toEqual([
      "model-end:",
      "tool-start:listReports",
      "tool-start:readGoal",
      "tool-end:listReports",
      "tool-end:readGoal",
    ]);
    expect(result.done).toBe(false);
    const toolMsg = result.responseMessages[1] as {
      role: string;
      content: { output: { value: string } }[];
    };
    expect(toolMsg.role).toBe("tool");
    expect(JSON.parse(toolMsg.content[0]?.output.value as string)).toEqual({
      reports: [{ id: 7, status: "published" }],
      count: 1,
    });
  });

  test("tool errors reach the model as Tool error text and the dashboard as on_tool_error", async () => {
    const { events, result } = await runStep({
      model: model(turn(call("a", "readReport", { report_id: "  " }))),
    });
    expect(events.map((e) => e.type)).toEqual(["model-end", "tool-start", "tool-error"]);
    const value = (result.responseMessages[1] as { content: { output: { value: string } }[] })
      .content[0]?.output.value;
    expect(value).toBe(
      "Tool error: ValueError: report_id is required. Continue with available evidence, avoid repeating failing calls, and summarize constraints.",
    );
  });

  test("invalid arguments are a ValidationError, an unknown tool an error without events", async () => {
    const { events, result } = await runStep({
      model: model(turn(call("a", "readReport", { report_id: 5 }), call("b", "noSuchTool", {}))),
    });
    expect(events.map((e) => e.type)).toEqual(["model-end", "tool-start", "tool-error"]);
    const values = (
      result.responseMessages[1] as { content: { output: { value: string } }[] }
    ).content.map((c) => c.output.value);
    expect(values[0]).toStartWith("Tool error: ValidationError: report_id:");
    expect(values[1]).toStartWith(
      "Error: noSuchTool is not a valid tool, try one of [get_project_scope, ",
    );
  });

  test("old tool names run as the renamed tool and history carries the new name", async () => {
    const { events, result } = await runStep({
      model: model(turn(call("a", "findConvosByKeywords", { keywords: "buses and trams" }))),
    });
    expect(events[1]).toMatchObject({ type: "tool-start", name: "findConversationsByKeywords" });
    const assistant = result.responseMessages[0] as {
      content: { type: string; toolName?: string }[];
    };
    expect(assistant.content.find((p) => p.type === "tool-call")?.toolName).toBe(
      "findConversationsByKeywords",
    );
  });

  test("a fused tool name is split into its registered tools", async () => {
    const { events, result } = await runStep({
      model: model(
        turn({
          type: "tool-call",
          toolCallId: "f",
          toolName: "listReportsreadGoal",
          input: "{}{}",
        }),
      ),
    });
    expect(
      events.filter((e) => e.type === "tool-end").map((e) => ("name" in e ? e.name : "")),
    ).toEqual(["listReports", "readGoal"]);
    const parts = (result.responseMessages[0] as { content: { toolCallId?: string }[] }).content;
    expect(parts.map((p) => p.toolCallId)).toEqual(["f-0", "f-1"]);
  });

  test("the repetition guard answers repeats, then tells the model to stop, across replayed steps", async () => {
    const q = { conversation_id: "c1" };
    // Step 0 ran listConversationSummary; step 1 repeats it twice; step 2 repeats once more.
    const first = await runStep({ model: model(turn(call("a", "listConversationSummary", q))) });
    const history: ModelMessage[] = [
      { role: "user", content: "Hello" },
      ...first.result.responseMessages,
    ];
    const second = await runStep({
      model: model(
        turn(call("b", "listConversationSummary", q), call("c", "listConversationSummary", q)),
      ),
      messages: history,
      stepIndex: 1,
    });
    // Skipped repeats never ran: no tool events, as before.
    expect(second.events.map((e) => e.type)).toEqual(["model-end"]);
    const values = (
      second.result.responseMessages[1] as { content: { output: { value: string } }[] }
    ).content.map((c) => c.output.value);
    expect(values).toEqual([REPEATED_CALL_MESSAGE, REPEATED_CALL_MESSAGE]);
    // A replay of step 2 rebuilds the count from the messages alone.
    const third = await runStep({
      model: model(turn(call("d", "listConversationSummary", q))),
      messages: [...history, ...second.result.responseMessages],
      stepIndex: 2,
    });
    expect(
      (third.result.responseMessages[1] as { content: { output: { value: string } }[] }).content[0]
        ?.output.value,
    ).toBe(REPEATED_CALL_STOP_MESSAGE);
  });

  test("a new user turn clears the guard", async () => {
    const q = { conversation_id: "c1" };
    const first = await runStep({ model: model(turn(call("a", "listConversationSummary", q))) });
    const next = await runStep({
      model: model(turn(call("b", "listConversationSummary", q))),
      messages: [
        { role: "user", content: "Hello" },
        ...first.result.responseMessages,
        { role: "assistant", content: "Done." },
        { role: "user", content: "Again please" },
      ],
    });
    expect(next.events.map((e) => e.type)).toEqual(["model-end", "tool-start", "tool-end"]);
  });

  test("three identical results in a row get the note", async () => {
    const steps: ModelMessage[] = [{ role: "user", content: "Hi" }];
    let last = "";
    for (const [i, name] of ["listReports", "listReports", "listReports"].entries()) {
      // Same tool, different arguments each time, same result.
      const r = await runStep({
        model: model(turn(call(`x${i}`, "readReport", { report_id: `${i + 1}` }))),
        messages: steps,
        stepIndex: i,
      });
      void name;
      steps.push(...r.result.responseMessages);
      last = (r.result.responseMessages[1] as { content: { output: { value: string } }[] })
        .content[0]?.output.value as string;
    }
    expect(last).toContain("(Note: your last 3 lookups returned the same result.");
  });

  test("the automatic nudge rides in the system prompt after six silent calls, once", async () => {
    const history: ModelMessage[] = [{ role: "user", content: "Dig in" }];
    for (let i = 0; i < 6; i++) {
      history.push({
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: `t${i}`,
            toolName: "readReport",
            input: { report_id: `${i}` },
          },
        ],
      });
      history.push({
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: `t${i}`,
            toolName: "readReport",
            output: { type: "text", value: `r${i}` },
          },
        ],
      });
    }
    const m = model(turn(...text("Here is what I found")));
    await runStep({ model: m, messages: history, stepIndex: 6 });
    const system = m.doStreamCalls[0]?.prompt.find((p) => p.role === "system")?.content as string;
    expect(system).toContain("## Runtime note (from the app, not the host)");
    expect(system).toContain("You have made 6 tool calls without telling the host anything.");

    // The same milestone does not fire again at the next call of the turn.
    history.push({
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "t6", toolName: "readReport", input: { report_id: "6" } },
      ],
    });
    history.push({
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "t6",
          toolName: "readReport",
          output: { type: "text", value: "r6" },
        },
      ],
    });
    const m2 = model(turn(...text("Done")));
    await runStep({ model: m2, messages: history, stepIndex: 7 });
    expect(m2.doStreamCalls[0]?.prompt.find((p) => p.role === "system")?.content).not.toContain(
      "Runtime note",
    );
  });

  test("an empty reply after a nudge is retried once with the continuation note", async () => {
    const history: ModelMessage[] = [{ role: "user", content: "Dig in" }];
    for (let i = 0; i < 6; i++) {
      history.push({
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: `t${i}`, toolName: "listDocs", input: { i } }],
      });
      history.push({
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: `t${i}`,
            toolName: "listDocs",
            output: { type: "text", value: `r${i}` },
          },
        ],
      });
    }
    const m = model(turn(), turn(...text("Final answer")));
    const { events, result } = await runStep({ model: m, messages: history, stepIndex: 6 });
    expect(m.doStreamCalls).toHaveLength(2);
    expect(m.doStreamCalls[1]?.prompt.find((p) => p.role === "system")?.content).toContain(
      "Your last attempt answered nobody",
    );
    expect(result.done).toBe(true);
    expect((events.at(-1) as { content: string }).content).toBe("Final answer");
  });

  test("the system prompt carries remembered notes and canvas activity", async () => {
    const m = model(turn(...text("ok")));
    await runStep({ model: m });
    const system = m.doStreamCalls[0]?.prompt.find((p) => p.role === "system")?.content as string;
    expect(system).toContain("## What you remember\n- project: Spell it Akshita");
    expect(system).toContain(
      "## Canvas activity since last turn\n- The wall (cv1)\n  - ok at t: added 2",
    );
    expect(system).toContain("Available skills (read the body with readSkill when one applies):");
  });
});

/** One finished step: the model's tool call and its result, as the turn keeps them. */
const stepOf = (id: string, name: string, input: unknown, value: string): ModelMessage[] => [
  { role: "assistant", content: [{ type: "tool-call", toolCallId: id, toolName: name, input }] },
  {
    role: "tool",
    content: [
      { type: "tool-result", toolCallId: id, toolName: name, output: { type: "text", value } },
    ],
  },
];
const sentResults = (m: { doStreamCalls: LanguageModelV4CallOptions[] }, n = 0) =>
  (m.doStreamCalls[n]?.prompt ?? [])
    .filter((p) => p.role === "tool")
    .flatMap((p) => p.content as { toolCallId: string; output: { value: string } }[])
    .map((c) => [c.toolCallId, c.output.value] as const);
const systemOf = (m: { doStreamCalls: LanguageModelV4CallOptions[] }, n = 0) =>
  m.doStreamCalls[n]?.prompt.find((p) => p.role === "system")?.content as string;
const resultsOf = (r: { responseMessages: ModelMessage[] }) =>
  (r.responseMessages[1] as { content: { output: { value: string } }[] }).content.map(
    (c) => c.output.value,
  );

describe("what a model call is sent", () => {
  const long = (tag: string) =>
    `${tag}: ${"they said a great deal about the harbour. ".repeat(120)}`;

  test("with one step the request is the turn's messages as they are, byte for byte", async () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "Read c1" },
      ...stepOf("a", "listConversationFullTranscript", { conversation_id: "c1" }, long("c1")),
    ];
    expect(condenseEarlierResults(messages)).toBe(messages);
    const m = model(turn(...text("Done")));
    await runStep({ model: m, messages, stepIndex: 1 });
    expect(sentResults(m)).toEqual([["a", long("c1")]]);
    expect(m.doStreamCalls[0]?.tools).toHaveLength(46);
    expect(systemOf(m)).not.toContain("Runtime note");
  });

  test("results before the newest step go as stand-ins; the turn's messages stay whole", async () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "Compare c1 and c2" },
      ...stepOf("a", "listConversationFullTranscript", { conversation_id: "c1" }, long("c1")),
      ...stepOf("b", "listReports", {}, "short result"),
      ...stepOf("c", "listConversationFullTranscript", { conversation_id: "c2" }, long("c2")),
    ];
    const before = structuredClone(messages);
    const m = model(turn(...text("Both talk about the harbour.")));
    const { result } = await runStep({ model: m, messages, stepIndex: 3 });
    const sent = new Map(sentResults(m));
    // The older transcript is a stand-in naming the call, its arguments and its size.
    expect(sent.get("a")).toBe(
      `[Earlier result of listConversationFullTranscript({"conversation_id":"c1"}), ${long("c1").length.toLocaleString("en")} characters, left out here to keep this request small. You saw it in full when it came in. To read it again, call listConversationFullTranscript again with the same arguments.]`,
    );
    // Short results and the newest step's go as they are.
    expect(sent.get("b")).toBe("short result");
    expect(sent.get("c")).toBe(long("c2"));
    // What the turn keeps (and the dashboard replays) is untouched.
    expect(messages).toEqual(before);
    expect(result.done).toBe(true);
  });

  test("snippet-sized results stay whole; a transcript's stand-in keeps who it was", async () => {
    const snippet = JSON.stringify({
      participant_name: "Rob Hoekstra",
      matches: ["x".repeat(1_500)],
    });
    const transcript = JSON.stringify({
      conversation_id: "c1",
      participant_name: "Ingrid Bakker",
      transcript: long("c1"),
    });
    const messages: ModelMessage[] = [
      { role: "user", content: "Who said what?" },
      ...stepOf("a", "grepConversationSnippets", { conversation_id: "c9", query: "bus" }, snippet),
      ...stepOf("b", "listConversationFullTranscript", { conversation_id: "c1" }, transcript),
      ...stepOf("c", "listReports", {}, long("reports")),
    ];
    const m = model(turn(...text("Done")));
    await runStep({ model: m, messages, stepIndex: 3 });
    const sent = new Map(sentResults(m));
    expect(sent.get("a")).toBe(snippet);
    expect(sent.get("b")).toStartWith(
      '[Earlier result of listConversationFullTranscript({"conversation_id":"c1"}) about Ingrid Bakker, ',
    );
  });

  test("plan and progress steps do not push what was just read out of view", async () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "Compare c1 and c2" },
      ...stepOf("a", "listConversationFullTranscript", { conversation_id: "c1" }, long("c1")),
      ...stepOf("b", "listConversationFullTranscript", { conversation_id: "c2" }, long("c2")),
      ...stepOf("p1", "updatePlan", { done: 2 }, long("plan")),
      ...stepOf("p2", "ack", { message: "Writing it up" }, "ok"),
    ];
    const m = model(turn(...text("Both talk about the harbour.")));
    await runStep({ model: m, messages, stepIndex: 4 });
    const sent = new Map(sentResults(m));
    expect(sent.get("a")).toStartWith("[Earlier result of listConversationFullTranscript");
    expect(sent.get("b")).toBe(long("c2"));
    expect(sent.get("p1")).toBe(long("plan"));
  });

  test("a condensed result is read again by calling the tool again; a visible one is not", async () => {
    const calls: Calls = [];
    const data = fakeData(calls, { transcript: long("c1") });
    const messages: ModelMessage[] = [
      { role: "user", content: "Compare c1 and c2" },
      ...stepOf("a", "listConversationFullTranscript", { conversation_id: "c1" }, long("c1")),
      ...stepOf("b", "listConversationFullTranscript", { conversation_id: "c2" }, long("c2")),
    ];
    const m = model(
      turn(
        call("x", "listConversationFullTranscript", { conversation_id: "c1" }),
        call("y", "listConversationFullTranscript", { conversation_id: "c2" }),
      ),
    );
    const { events, result } = await runStep({ model: m, messages, stepIndex: 2 }, data);
    // c1 ran again and came back whole; c2 is still in view, so the guard answers it.
    expect(events.filter((e) => e.type === "tool-start").map((e) => e.input)).toEqual([
      { conversation_id: "c1" },
    ]);
    const [reread, repeat] = resultsOf(result);
    expect(JSON.parse(reread as string).transcript).toBe(long("c1"));
    expect(repeat).toBe(REPEATED_CALL_MESSAGE);
  });

  test("rereads of one call are bounded", async () => {
    const q = { conversation_id: "c1" };
    const messages: ModelMessage[] = [{ role: "user", content: "Read c1" }];
    // Read three times (once, then two rereads), each pushed out of view by another step.
    for (const id of ["a", "b", "c"])
      messages.push(
        ...stepOf(id, "listConversationFullTranscript", q, long("c1")),
        ...stepOf(`${id}2`, "listReports", {}, long("reports")),
      );
    const m = model(turn(call("x", "listConversationFullTranscript", q)));
    const { events, result } = await runStep(
      { model: m, messages, stepIndex: 6 },
      undefined,
      withoutDocs,
      0,
    );
    expect(events.map((e) => e.type)).toEqual(["model-end"]);
    expect(resultsOf(result)[0]).not.toContain("harbour");
  });
});

describe("reading budget", () => {
  const big = "Westerkade residents talk about the rail yard and the night bus. ".repeat(400);
  const read: ModelMessage[] = [
    { role: "user", content: "What do people want?" },
    ...stepOf("a", "listConversationFullTranscript", { conversation_id: "c1" }, big),
  ];

  test("past the budget the call is told to answer, is offered no tools, and the turn ends with its answer", async () => {
    const m = model(turn(...text("People want a park on the rail yard.")));
    const { events, result } = await runStep(
      { model: m, messages: read, stepIndex: 1 },
      undefined,
      withoutDocs,
      2_000,
    );
    expect(m.doStreamCalls).toHaveLength(1);
    expect(m.doStreamCalls[0]?.tools ?? []).toHaveLength(0);
    expect(systemOf(m)).toContain(READING_BUDGET_NOTE);
    // The request still carries what was read, and ends with the app's note to answer.
    expect(sentResults(m)).toEqual([["a", big]]);
    const last = m.doStreamCalls[0]?.prompt.at(-1);
    expect(last?.role).toBe("user");
    expect(JSON.stringify(last?.content)).toContain("updatePlan and ack included");
    expect(result.done).toBe(true);
    expect(result.responseMessages).toEqual([
      {
        role: "assistant",
        content: [{ type: "text", text: "People want a park on the rail yard." }],
      },
    ]);
    const end = events.at(-1) as Extract<StepEvent, { type: "model-end" }>;
    expect(end).toMatchObject({ content: "People want a park on the rail yard.", toolCalls: [] });
  });

  test("an empty reply past the budget is retried, and the host always gets an answer", async () => {
    const retried = model(turn(), turn(...text("Here is what I have.")));
    const r1 = await runStep(
      { model: retried, messages: read, stepIndex: 1 },
      undefined,
      withoutDocs,
      2_000,
    );
    expect(retried.doStreamCalls).toHaveLength(2);
    expect(systemOf(retried, 1)).toContain("Your last attempt was empty.");
    expect((r1.events.at(-1) as { content: string }).content).toBe("Here is what I have.");
    expect(r1.result.done).toBe(true);

    const silent = model(turn(), turn());
    const r2 = await runStep(
      { model: silent, messages: read, stepIndex: 1 },
      undefined,
      withoutDocs,
      2_000,
    );
    expect(r2.result.done).toBe(true);
    expect((r2.events.at(-1) as { content: string }).content).toBe(READING_BUDGET_FALLBACK_ANSWER);
    expect(r2.result.responseMessages).toHaveLength(1);
  });

  test("a question's first call always gets its tools, however long the chat", async () => {
    const m = model(turn(...text("Hi")));
    await runStep(
      { model: m, messages: [{ role: "user", content: big }], stepIndex: 0 },
      undefined,
      withoutDocs,
      2_000,
    );
    expect(m.doStreamCalls[0]?.tools).toHaveLength(46);
    expect(systemOf(m)).not.toContain(READING_BUDGET_NOTE);
  });

  test("under the budget, or with it off, nothing changes", async () => {
    for (const budget of [1_000_000, 0]) {
      const m = model(turn(...text("Fine")));
      await runStep({ model: m, messages: read, stepIndex: 1 }, undefined, withoutDocs, budget);
      expect(m.doStreamCalls[0]?.tools).toHaveLength(46);
      expect(systemOf(m)).not.toContain(READING_BUDGET_NOTE);
    }
  });
});

describe("lookup model", () => {
  const search = call("s1", "findConversationsByKeywords", { keywords: "parking" });
  const named = (modelId: string, ...turns: FakeStreamItem[][]) => {
    const seen: LanguageModelV4CallOptions[] = [];
    let n = 0;
    const m = fakeLanguageModel({
      modelId,
      stream: () => {
        const t = turns[n++];
        if (!t) throw new Error("no turn scripted for this call");
        return t;
      },
      calls: seen,
    });
    return Object.assign(m, { seen });
  };
  const texts = (events: StepEvent[]) =>
    events.filter((e) => e.type === "text-delta").map((e) => (e as { delta: string }).delta);
  const ended = (events: StepEvent[]) =>
    events.find((e) => e.type === "model-end") as Extract<StepEvent, { type: "model-end" }>;

  test("a step that calls a tool runs on the lookup model alone", async () => {
    const main = named("glm", turn(...text("never")));
    const lookup = named("flash", turn(search));
    const { events, result } = await runStep({ model: main, lookupModel: lookup });
    expect(main.seen).toHaveLength(0);
    expect(lookup.seen).toHaveLength(1);
    expect(ended(events).model).toBe("flash");
    expect(ended(events).toolCalls.map((c) => c.name)).toEqual(["findConversationsByKeywords"]);
    expect(result.done).toBe(false);
  });

  test("narration ahead of the tool call is shown, after the call is known", async () => {
    const lookup = named("flash", turn(...text("Looking for parking talk"), search));
    const { events } = await runStep({ model: named("glm"), lookupModel: lookup });
    expect(texts(events).join("")).toBe("Looking for parking talk");
    expect(events.findIndex((e) => e.type === "text-delta")).toBeLessThan(
      events.findIndex((e) => e.type === "model-end"),
    );
  });

  test("a lookup model that answers is discarded and the step runs again on the main model", async () => {
    const main = named("glm", turn(...text("Parking worries residents")));
    const lookup = named("flash", turn(...text("A draft answer from the lookup model")));
    const { events, result } = await runStep({ model: main, lookupModel: lookup });
    expect(lookup.seen).toHaveLength(1);
    expect(main.seen).toHaveLength(1);
    expect(texts(events).join("")).toBe("Parking worries residents");
    expect(ended(events).model).toBe("glm");
    expect(result.done).toBe(true);
  });

  test("a lookup step that starts writing a long answer is stopped and runs on the main model", async () => {
    const long = Array.from({ length: LOOKUP_ANSWER_CHARS / 10 + 5 }, () => "ten chars ");
    const main = named("glm", turn(...text("Short answer")));
    const lookup = named("flash", turn(...long, search));
    const { events, result } = await runStep({ model: main, lookupModel: lookup });
    expect(main.seen).toHaveLength(1);
    expect(texts(events).join("")).toBe("Short answer");
    expect(ended(events).model).toBe("glm");
    expect(result.done).toBe(true);
  });

  test("an empty lookup reply runs the step on the main model", async () => {
    const main = named("glm", turn(search));
    const { events } = await runStep({ model: main, lookupModel: named("flash", turn()) });
    expect(main.seen).toHaveLength(1);
    expect(ended(events).model).toBe("glm");
  });

  test("the step past the reading budget is written by the main model", async () => {
    const big = "Westerkade residents talk about the rail yard and the night bus. ".repeat(400);
    const main = named("glm", turn(...text("People want a park.")));
    const lookup = named("flash", turn(search));
    const { result } = await runStep(
      {
        model: main,
        lookupModel: lookup,
        stepIndex: 1,
        messages: [
          { role: "user", content: "What do people want?" },
          ...stepOf("a", "listConversationFullTranscript", { conversation_id: "c1" }, big),
        ],
      },
      undefined,
      withoutDocs,
      2_000,
    );
    expect(lookup.seen).toHaveLength(0);
    expect(main.seen).toHaveLength(1);
    expect(result.done).toBe(true);
  });

  test("the lookup model gets the same request as the main model would", async () => {
    const main = named("glm", turn(search));
    await runStep({ model: main });
    const lookup = named("flash", turn(search));
    await runStep({ model: named("glm"), lookupModel: lookup });
    expect(lookup.seen[0]?.prompt).toEqual(main.seen[0]?.prompt);
    expect(lookup.seen[0]?.tools).toEqual(main.seen[0]?.tools);
  });

  test("a lookup step runs with thinking off and the main model keeps its own setting", async () => {
    const lookup = named("flash", turn(search));
    await runStep({ model: named("glm"), lookupModel: lookup });
    expect(lookup.seen[0]?.providerOptions).toEqual({
      vertex: { thinkingConfig: { thinkingBudget: 0 } },
    });
    const main = named("glm", turn(search));
    await runStep({ model: main });
    expect(main.seen[0]?.providerOptions?.vertex).toBeUndefined();
  });

  test("a question that has taken many lookup steps runs the rest on the main model", async () => {
    const steps = (n: number): ModelMessage[] => [
      { role: "user", content: "What do people want?" },
      ...Array.from({ length: n }, (_, i) => stepOf(`c${i}`, "getProjectTags", {}, "[]")).flat(),
    ];
    for (const [n, onLookup] of [
      [LOOKUP_MAX_STEPS - 1, true],
      [LOOKUP_MAX_STEPS, false],
    ] as const) {
      const main = named("glm", turn(search));
      const lookup = named("flash", turn(search));
      await runStep({ model: main, lookupModel: lookup, messages: steps(n), stepIndex: n });
      expect(lookup.seen.length, `after ${n} steps`).toBe(onLookup ? 1 : 0);
      expect(main.seen.length, `after ${n} steps`).toBe(onLookup ? 0 : 1);
    }
  });

  test("a step whose request is large runs on the main model", async () => {
    const page = "Westerkade residents talk about the rail yard and the night bus. ";
    const messages = (copies: number): ModelMessage[] => [
      { role: "user", content: "What do people want?" },
      ...stepOf("a", "findConversationsByKeywords", { keywords: "bus" }, page.repeat(copies)),
    ];
    // The tool definitions and the prompt alone are about ten thousand tokens: this is under
    // the limit, that over it and still under the reading budget.
    for (const [copies, onLookup] of [
      [100, true],
      [1_500, false],
    ] as const) {
      const main = named("glm", turn(search));
      const lookup = named("flash", turn(search));
      await runStep({ model: main, lookupModel: lookup, messages: messages(copies), stepIndex: 1 });
      expect(lookup.seen.length, `${copies} copies`).toBe(onLookup ? 1 : 0);
    }
  });

  test("the setting names a model, or turns it off", () => {
    expect(lookupModelId("deepseek-v4.1-flash-1017")).toBe("deepseek-v4.1-flash-1017");
    for (const off of ["off", "OFF", " off ", "", "  ", undefined])
      expect(lookupModelId(off)).toBeNull();
  });
});

describe("tool results", () => {
  const cases: [string, unknown, (o: Json) => void][] = [
    ["get_project_scope", {}, (o) => expect(o).toEqual({ project_id: P })],
    [
      "findConversationsByKeywords",
      { keywords: "bus stop" },
      (o) => expect(o).toMatchObject({ project_id: P, query: "bus stop", count: 1 }),
    ],
    [
      "findConversationsByKeywords",
      { keywords: "a b" },
      (o) => expect((o.guardrail as Json).code).toBe("LOW_SIGNAL_QUERY"),
    ],
    [
      "listProjectConversations",
      { limit: 500 },
      (o) =>
        expect(o).toEqual({
          project_id: P,
          count: 1,
          offset: 0,
          has_more: false,
          conversations: [
            {
              conversation_id: "c1",
              project_id: P,
              project_name: null,
              participant_name: "Alice",
              status: "done",
              started_at: "2026-09-01T09:00:00.000Z",
              last_chunk_at: "2026-09-01T09:30:00.000Z",
              summary: "About buses",
              matches: [{ chunk_id: "k1", snippet: "bus stop" }],
            },
          ],
        }),
    ],
    [
      "listFocusedConversations",
      {},
      (o) => expect(o).toMatchObject({ total: 1, count: 1, offset: 0 }),
    ],
    [
      "listConversationSummary",
      { conversation_id: "c1" },
      (o) => expect((o.conversation as Json).participant_name).toBe("Alice"),
    ],
    [
      "listConversationFullTranscript",
      { conversation_id: "c1" },
      (o) =>
        expect(o).toEqual({
          project_id: P,
          conversation_id: "c1",
          participant_name: "Alice",
          transcript: "Alice: hello",
        }),
    ],
    [
      "grepConversationSnippets",
      { conversation_id: "c1", query: "bus" },
      (o) => expect(o).toMatchObject({ query: "bus", count: 1 }),
    ],
    ["listDocs", {}, (o) => expect(o).toEqual({ docs: [], note: NO_DOCS })],
    [
      "readDoc",
      { paths: ["../../etc/passwd"] },
      (o) => expect(o).toEqual({ docs: [{ path: "../../etc/passwd", content: NO_DOCS }] }),
    ],
    [
      "grepDocs",
      { patterns: ["portal"] },
      (o) => expect(o).toEqual({ results: [{ pattern: "portal", matches: [] }], note: NO_DOCS }),
    ],
    ["readSkill", { path: "interviewing.md" }, (o) => expect(o.text).toStartWith("---")],
    [
      "listReports",
      {},
      (o) => expect(o).toEqual({ reports: [{ id: 7, status: "published" }], count: 1 }),
    ],
    ["readReport", { report_id: "7" }, (o) => expect(o.title).toBe("Title")],
    [
      "getProjectSettings",
      {},
      (o) =>
        expect(o).toEqual({
          name: "P",
          language: "nl",
          context: "default",
          default_conversation_ask_for_participant_name: "default",
        }),
    ],
    ["getProjectTags", {}, (o) => expect(o).toMatchObject({ project_id: P, count: 2 })],
    [
      "getPortalLink",
      {},
      (o) =>
        expect(o).toEqual({
          project_id: P,
          language: "nl",
          portal_link: `http://localhost:5174/nl/${P}/start`,
          dashboard_locations: ["Overview", "Host guide"],
        }),
    ],
    [
      "navigateTo",
      { page: "host-guide" },
      (o) =>
        expect(o).toEqual({
          type: "navigation_suggestion",
          project_id: P,
          page: "host-guide",
          entity_id: null,
          label: "host guide",
          visible_to_user: true,
        }),
    ],
    [
      "proposeProjectUpdate",
      {
        changes: [{ field: "context", value: "x", reason: " r " }, { field: "nope" }],
        summary: " s ",
      },
      (o) =>
        expect(o).toEqual({
          kind: "project_update_suggestion",
          project_id: P,
          summary: "s",
          changes: [{ field: "context", current: "", proposed: "x", reason: "r" }],
          rejected_fields: ["nope"],
          visible_to_user: true,
        }),
    ],
    [
      "proposeTagsUpdate",
      { add: ["Food", "food"], remove: ["energy", "Ghost"], summary: "why" },
      (o) =>
        expect(o).toEqual({
          kind: "tags_update_suggestion",
          project_id: P,
          summary: "why",
          add: ["Food"],
          remove: ["energy"],
          current_tags: ["Energy", "Mobility"],
          rejected_removals: ["Ghost"],
          visible_to_user: true,
        }),
    ],
    [
      "proposeCustomVerificationTopic",
      { label: "L", prompt: "Check X" },
      (o) =>
        expect(o).toEqual({
          kind: "custom_verification_topic_suggestion",
          project_id: P,
          label: "L",
          prompt: "Check X",
          reason: "",
          visible_to_user: true,
        }),
    ],
    [
      "proposeCanvas",
      { name: "Wall", brief: "Show themes", target_canvas_id: "pulse" },
      (o) =>
        expect(o).toEqual({
          type: "canvas_proposal",
          name: "Wall",
          brief: "Show themes",
          gather_spec: { window_minutes: 60 },
          cadence_minutes: 5,
          expires_at: "2026-09-27T20:00:00.000000+00:00",
          visible_to_user: true,
          target_canvas_id: "cv2",
          target_canvas_name: "Pulse",
        }),
    ],
    [
      "ack",
      { message: " On it ", plan: ["a", " ", "b"] },
      (o) =>
        expect(o).toEqual({
          kind: "progress_update",
          update: "On it",
          plan: ["a", "b"],
          visible_to_user: true,
        }),
    ],
    [
      "updatePlan",
      { steps: ["a", "b"], done: 5, note: "n" },
      (o) =>
        expect(o).toEqual({
          kind: "plan",
          steps: ["a", "b"],
          done: 2,
          note: "n",
          visible_to_user: false,
        }),
    ],
    [
      "sendProgressUpdate",
      { update: "u" },
      (o) =>
        expect(o).toEqual({
          kind: "progress_update",
          update: "u",
          next_steps: "",
          visible_to_user: true,
        }),
    ],
    [
      "listProjectChats",
      {},
      (o) => expect(o).toEqual({ chats: [{ id: "chat1", name: "Earlier" }] }),
    ],
    ["readChat", { chat_id: "chat1" }, (o) => expect((o.messages as Json[]).length).toBe(1)],
    ["getLiveConversationStatus", {}, (o) => expect(o.summary).toEqual({ live: 1 })],
    [
      "reachOutToDembraneSupport",
      { message: "Broken" },
      (o) => expect(o).toEqual({ sent: true, ticket_number: 12, ticket_url: "/support/t1" }),
    ],
    [
      "noteInsight",
      { kind: "wish", content: "Needs X" },
      (o) =>
        expect(o).toEqual({
          type: "agent_insight_proposal",
          mode: "proposed",
          recorded: false,
          insight_kind: "wish",
          content: "Needs X",
          suggested_capability: null,
          visible_to_user: true,
        }),
    ],
    [
      "editInsight",
      { insight_id: "i1", content: "Needs X" },
      (o) =>
        expect(o).toEqual({
          type: "agent_insight_note",
          mode: "edited",
          recorded: true,
          agent_insight_id: "i1",
          insight_kind: "wish",
          content: "Needs X",
          suggested_capability: null,
          visible_to_user: true,
        }),
    ],
    [
      "retractInsight",
      { insight_id: "i1", reason: "wrong" },
      (o) => expect(o).toMatchObject({ mode: "retracted", reason: "wrong", status: "retracted" }),
    ],
    ["readMemory", {}, (o) => expect((o.memories as Json[]).length).toBe(1)],
    ["readGoal", {}, (o) => expect(o).toEqual({ project_id: P, current: null, revisions: [] })],
    [
      "proposeGoal",
      { content: " Hear everyone " },
      (o) =>
        expect(o).toEqual({
          type: "goal_proposal",
          content: "Hear everyone",
          project_id: P,
          visible_to_user: true,
        }),
    ],
    [
      "listMethodologies",
      {},
      (o) => expect(o).toEqual({ methodologies: [{ id: "m1", name: "dembrane" }] }),
    ],
    ["listCanvases", {}, (o) => expect((o.canvases as Json[]).length).toBe(2)],
    [
      "readCanvasHistory",
      { canvas: "the wall" },
      (o) =>
        expect(o).toEqual({
          canvas_id: "cv1",
          canvas_name: "The wall",
          history: [{ kind: "edit" }],
        }),
    ],
    [
      "editCanvas",
      { canvas: "cv1", instruction: "drop footer" },
      (o) =>
        expect(o).toMatchObject({
          canvas_id: "cv1",
          latest_html: "<p>x</p>",
          requires_edited_html: true,
        }),
    ],
    [
      "editCanvas",
      { canvas: "cv1", instruction: "drop footer", edited_html: "<p>y</p>" },
      (o) =>
        expect(o).toEqual({
          canvas_id: "cv1",
          canvas_name: "The wall",
          status: "edited",
          generation_id: "g2",
        }),
    ],
    [
      "addToCanvas",
      { canvas: "wall", text: "Pin me" },
      (o) =>
        expect(o).toEqual({
          canvas_id: "cv1",
          canvas_name: "The wall",
          status: "added",
          host_item: { id: "h1" },
        }),
    ],
    [
      "removeFromCanvas",
      { canvas: "cv1", item: "h1" },
      (o) =>
        expect(o).toEqual({
          canvas_id: "cv1",
          canvas_name: "The wall",
          status: "removed",
          item: { id: "h1" },
        }),
    ],
    [
      "pauseCanvasLoop",
      { canvas_id: "cv1" },
      (o) => expect(o).toMatchObject({ canvas_id: "cv1", loop: { status: "paused" } }),
    ],
    ["resumeCanvasLoop", { canvas_id: "cv1" }, (o) => expect(o.canvas_name).toBe("The wall")],
    ["stopCanvasLoop", { canvas_id: "cv1" }, (o) => expect(o.canvas_id).toBe("cv1")],
    [
      "remember",
      { content: "Likes tables" },
      (o) =>
        expect(o).toEqual({
          kind: "memory_saved",
          scope: "project",
          memory_key: "",
          action: "created",
          id: "mem2",
          visible_to_user: true,
        }),
    ],
    [
      "amendMemory",
      { memory_id: "mem1", content: "x" },
      (o) =>
        expect(o).toEqual({
          kind: "memory_amended",
          id: "mem1",
          scope: "project",
          action: "amended",
          visible_to_user: true,
        }),
    ],
    [
      "forgetMemory",
      { memory_id: "mem1", reason: "asked" },
      (o) =>
        expect(o).toEqual({
          kind: "memory_forgotten",
          id: "mem1",
          reason: "asked",
          forgotten: true,
          visible_to_user: true,
        }),
    ],
  ];

  test("every tool has a case", () => {
    expect(new Set(cases.map(([n]) => n)).size).toBe(46);
  });

  for (const [name, args, check] of cases) {
    test(`${name} ${JSON.stringify(args)}`, async () => {
      const { events } = await runStep({ model: model(turn(call("a", name, args))) });
      const end = outputOf(events, name);
      expect(events.find((e) => e.type === "tool-error")).toBeUndefined();
      check((typeof end === "string" ? { text: end } : end) as Json);
    });
  }

  test("a path that leaves the knowledge root is refused", async () => {
    const { events } = await runStep({
      model: model(turn(call("a", "readSkill", { path: "../../../etc/passwd" }))),
    });
    const err = events.find((e) => e.type === "tool-error") as { error: string } | undefined;
    expect(err?.error).toContain("escapes the knowledge root");
  });

  test("with a docs folder the docs tools read it, and a path that leaves it is refused", async () => {
    const dir = mkdtempSync(join(tmpdir(), "docs-"));
    writeFileSync(join(dir, "index.md"), "# Home\n\nShare the portal link.\n");
    const docs = createKnowledge({ docsDir: dir });
    const run = (name: string, args: unknown) =>
      runStep({ model: model(turn(call("a", name, args))) }, undefined, docs);

    expect(outputOf((await run("listDocs", {})).events, "listDocs")).toEqual({
      docs: ["index.md"],
    });
    expect(outputOf((await run("grepDocs", { patterns: ["portal"] })).events, "grepDocs")).toEqual({
      results: [
        {
          pattern: "portal",
          matches: [{ path: "index.md", line: 3, text: "Share the portal link." }],
        },
      ],
    });
    const { events } = await run("readDoc", { paths: ["../../etc/passwd"] });
    const err = events.find((e) => e.type === "tool-error") as { error: string } | undefined;
    expect(err?.error).toContain("escapes the knowledge root");
  });

  test("getPortalLink withholds the portal URL while the pre-share organiser gate is pending", async () => {
    const calls: Calls = [];
    const { events } = await runStep(
      { model: model(turn(call("g", "getPortalLink", {}))) },
      fakeData(calls, {
        portalAdmission: { is_conversation_allowed: true, is_share_gate_pending: true },
      }),
    );
    expect(outputOf(events, "getPortalLink")).toEqual({
      project_id: P,
      language: "nl",
      portal_link: null,
      reason:
        "The participant link is locked until an organisation admin confirms the host name on the Overview page.",
      dashboard_locations: ["Overview"],
    });
  });

  test("a failed support request is reported honestly, never as sent", async () => {
    const calls: Calls = [];
    const { events } = await runStep(
      { model: model(turn(call("a", "reachOutToDembraneSupport", { message: "x" }))) },
      fakeData(calls, { supportRequest: new Error("down") }),
    );
    const out = outputOf(events, "reachOutToDembraneSupport") as { sent: boolean; error: string };
    expect(out.sent).toBe(false);
    expect(out.error).toContain("did not go through");
    const support = out.error.indexOf("Support page (Help > Support)");
    expect(support).toBeGreaterThan(-1);
    expect(support).toBeLessThan(out.error.indexOf("support@dembrane.com"));
  });

  test("a support request over the hourly limit is reported as not sent", async () => {
    const { events } = await runStep(
      { model: model(turn(call("a", "reachOutToDembraneSupport", { message: "x" }))) },
      fakeData([], { supportRequest: new RateLimitedError("rate_limit.exceeded") }),
    );
    const out = outputOf(events, "reachOutToDembraneSupport") as { sent: boolean; error: string };
    expect(out).toMatchObject({ sent: false });
    expect(out.error).toContain("did not go through");
  });

  test("the prompt tells the host where a logged request is followed and who else sees it", () => {
    const after = systemPromptFor(false).split("## Getting help from the dembrane team\n")[1];
    const help = (after?.split("\n## ")[0] ?? "").replace(/\s+/g, " ");
    expect(help).toContain("ticket number on the Support page (Help > Support)");
    expect(help).toContain("they get an email");
    expect(help).toContain("Their workspace admins can see the ticket too.");
    expect(help).toContain("Never promise when");
  });

  test("keyword searches stop after three empty results in a turn", async () => {
    const calls: Calls = [];
    const data = fakeData(calls, { conversations: { conversations: [] } });
    const msgs: ModelMessage[] = [{ role: "user", content: "find" }];
    let last: unknown;
    for (const [i, k] of ["alpha beta", "gamma delta", "epsilon zeta"].entries()) {
      const r = await runStep(
        {
          model: model(turn(call(`k${i}`, "findConversationsByKeywords", { keywords: k }))),
          messages: msgs,
          stepIndex: i,
        },
        data,
      );
      msgs.push(...r.result.responseMessages);
      last = outputOf(r.events, "findConversationsByKeywords");
    }
    expect((last as Json).guardrail).toMatchObject({
      code: "NO_MATCHES_AFTER_RETRIES",
      attempts: 3,
      stop_search: true,
    });
  });
});

describe("knowledge", () => {
  test("a catastrophic pattern is searched as literal text", () => {
    const re = safePattern("(a+)+$");
    expect(re.source).toBe("\\(a\\+\\)\\+\\$");
    expect(safePattern("portal link").source).toBe("portal link");
    expect(safePattern("[unclosed").source).toBe("\\[unclosed");
  });
});
