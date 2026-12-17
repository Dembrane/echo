import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { APICallError, type LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { createDb } from "@dembrane/db";
import { fakeLanguageModel, fakeModels, type Models } from "@dembrane/llm";
import type { Emit } from "@dembrane/notifications";
import { createLogger, withPayer } from "@dembrane/observability";
import { createAgent } from "../src/agent/agent";
import type { AgentData } from "../src/agent/data";
import { createKnowledge } from "../src/agent/knowledge";
import type { Agent } from "../src/agent/types";
import { watchers, watchRun } from "../src/runs/live";
import { runsStorage } from "../src/runs/storage";
import { runTurn, type TurnDeps } from "../src/runs/turn";
import { fakeAgent } from "./fixtures/fake-agent";
import { ids, prepareDb, seedRun } from "./fixtures/runs-db";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const CONVERSATION = "c0000000-0000-4000-8000-00000000e001";
const run = admin ? describe : describe.skip;
const logger = createLogger(
  { service: "test", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);

run("turn workflow on a fake model", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let url = "";
  const captured: { event: string; props: Record<string, unknown> }[] = [];
  const notified: Emit[] = [];
  const deps = (agent: Agent, over: Partial<TurnDeps> = {}): TurnDeps => ({
    store: runsStorage(database.db),
    logger,
    models: fakeModels(),
    config: {
      agentic: { modelGroup: "multi_modal_pro", runTimeoutSeconds: 600 },
      canvas: { enabled: false },
      http: { dashboardUrl: "http://localhost:5173", portalUrl: "http://localhost:5174" },
    },
    agent,
    bindData: () => ({}) as AgentData,
    capture: async (_id, event, props) => {
      captured.push({ event, props });
    },
    notify: async (e) => {
      notified.push(e);
    },
    now: () => new Date(),
    budgetLeft: async () => true,
    startNext: async () => true,
    cancelPollMs: 50,
    ...over,
  });
  const direct = <T>(_name: string, fn: () => Promise<T>) => fn();
  const args = {
    runId: ids.run,
    turnSeq: 1,
    projectId: ids.project,
    userMessage: "User Message: What did people say about parking?",
    hostUserMessage: "What did people say about parking?",
  };
  const events = async () =>
    (await database.db.$client`
      select seq, event_type, payload from project_agentic_run_event
      where project_agentic_run_id = ${ids.run} order by seq`) as unknown as {
      seq: number;
      event_type: string;
      payload: Record<string, unknown>;
    }[];
  const runRow = async () =>
    (
      await database.db.$client`select * from project_agentic_run where id = ${ids.run}`
    )[0] as Record<string, unknown>;

  beforeAll(async () => {
    url = await prepareDb(admin as string, "chat_turn_test");
    database = createDb({ url, poolMax: 4 });
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await seedRun(url);
    await database.db.$client`delete from project_chat_message where project_chat_id = ${ids.chat}`;
    captured.length = 0;
    notified.length = 0;
  });

  test("the lookup model reaches the agent only where the setting names one and the account has one", async () => {
    const lookup = fakeLanguageModel({ modelId: "flash" });
    const asked: unknown[] = [];
    const modelsWith = (answer: typeof lookup | null): Models =>
      ({
        ...fakeModels(),
        leading: async (group: string, lead: unknown) => {
          asked.push([group, lead]);
          return answer;
        },
      }) as unknown as Models;
    const configWith = (lookupModel?: string) => ({
      ...deps(fakeAgent()).config,
      agentic: { modelGroup: "multi_modal_pro" as const, runTimeoutSeconds: 600, lookupModel },
    });
    const stepsSeen = async (models: Models, lookupModel?: string) => {
      await seedRun(url);
      const seen: Parameters<Agent["step"]>[0][] = [];
      await runTurn(
        deps(fakeAgent({ seen }), { models, config: configWith(lookupModel) }),
        args,
        direct,
      );
      return seen;
    };
    const on = await stepsSeen(modelsWith(lookup), "flash");
    expect(on.length).toBeGreaterThan(0);
    expect(on.every((s) => s.lookupModel === lookup)).toBe(true);
    expect(asked[0]).toEqual(["multi_modal_pro", { scaleway: "flash" }]);
    asked.length = 0;
    // Switched off, or unset, the models are not even asked.
    for (const setting of ["off", undefined]) {
      const seen = await stepsSeen(modelsWith(lookup), setting);
      expect(seen.every((s) => s.lookupModel === undefined)).toBe(true);
    }
    expect(asked).toEqual([]);
    for (const models of [modelsWith(null), fakeModels()]) {
      const seen = await stepsSeen(models, "flash");
      expect(seen.every((s) => s.lookupModel === undefined)).toBe(true);
    }
  });

  test("a turn stores the dashboard's events, the chat messages and completes", async () => {
    await runTurn(deps(fakeAgent()), args, direct);
    const ev = await events();
    expect(ev.map((e) => e.event_type)).toEqual([
      "user.message",
      "on_chat_model_end",
      "on_tool_start",
      "on_tool_end",
      "assistant.message",
      "on_chat_model_end",
      "on_tool_start",
      "on_tool_end",
      "assistant.message",
      "on_chat_model_end",
    ]);
    const ack = ev[4]?.payload as Record<string, unknown>;
    expect(ack.content).toBe("I'll look through the conversations.");
    // The ack message takes the id of the model call that made it, so its draft resolves into it.
    expect(ack.message_id).toBe(ack.persisted_message_id);
    const toolEnd = ev[3]?.payload as {
      data: { output: { kwargs: { content: string } } };
      name: string;
    };
    expect(toolEnd.name).toBe("ack");
    expect(JSON.parse(toolEnd.data.output.kwargs.content).kind).toBe("progress_update");
    const r = await runRow();
    expect(r.status).toBe("completed");
    expect(r.latest_output).toBe("People mostly want more parking near the station.");
    expect(r.completed_at).not.toBeNull();
    const msgs = await database.db.$client`
      select id, message_from, text from project_chat_message where project_chat_id = ${ids.chat} order by date_created`;
    expect(msgs.map((m) => m.text)).toEqual([
      "I'll look through the conversations.",
      "People mostly want more parking near the station.",
    ]);
    expect(captured.map((c) => c.event)).toEqual(["server_chat_response_received"]);
    expect(captured[0]?.props).toMatchObject({ has_output: true, mode: "agentic" });
    expect(notified[0]).toMatchObject({
      eventCode: "AGENTIC_RUN_FINISHED",
      title: "Your answer is ready",
      refChatId: ids.chat,
    });
  });

  test("past the reading budget the turn still ends with an answer, and the stored events keep every result whole", async () => {
    const transcript = "Ingrid: the night bus 14 stops too early for the market. ".repeat(300);
    const calls: LanguageModelV4CallOptions[] = [];
    const scripted = [
      [
        {
          type: "tool-call" as const,
          toolCallId: "t1",
          toolName: "listConversationFullTranscript",
          input: JSON.stringify({ conversation_id: CONVERSATION }),
        },
      ],
      ["People want the night bus to run later."],
    ];
    let n = 0;
    const model = fakeLanguageModel({ stream: () => scripted[n++] ?? [], calls });
    const conv = { conversation_id: CONVERSATION, participant_name: "Ingrid" };
    const data = new Proxy({} as AgentData, {
      get: (_t, method: string) => async () =>
        method === "transcript"
          ? transcript
          : method === "conversations"
            ? { project_id: ids.project, count: 1, conversations: [conv] }
            : method === "memory"
              ? { memories: [] }
              : {},
    });
    const agent = createAgent({
      knowledge: createKnowledge({ docsDir: join(tmpdir(), "no-docs-folder-here") }),
      readingBudgetTokens: 2_000,
    });
    // The worker bills a turn to its run.
    await withPayer({ ref: "agent_run", id: ids.run }, () =>
      runTurn(
        deps(agent, {
          models: { ...fakeModels(), model: () => model } as unknown as Models,
          bindData: () => data,
        }),
        args,
        direct,
      ),
    );
    expect(calls).toHaveLength(2);
    expect(calls[1]?.tools ?? []).toHaveLength(0);
    const r = await runRow();
    expect(r.status).toBe("completed");
    expect(r.latest_output).toBe("People want the night bus to run later.");
    const ev = await events();
    expect(ev.at(-1)?.event_type).toBe("on_chat_model_end");
    const stored = ev.find((e) => e.event_type === "on_tool_end")?.payload as {
      data: { output: { kwargs: { content: string } } };
    };
    expect(JSON.parse(stored.data.output.kwargs.content).transcript).toBe(transcript);
  });

  test("a replayed step clears what its dead attempt wrote", async () => {
    const d = deps(fakeAgent());
    let crashed = false;
    await runTurn(d, args, async (name, fn) => {
      if (name === "agent-1" && !crashed) {
        crashed = true;
        // First attempt writes its events and then the process "dies" before checkpointing.
        await fn();
      }
      return fn();
    });
    const types = (await events()).map((e) => e.event_type);
    expect(types.filter((t) => t === "on_tool_start")).toHaveLength(2);
    expect(types.filter((t) => t === "assistant.message")).toHaveLength(2);
  });

  test("a newer host message queues the run again instead of completing it", async () => {
    const agent = fakeAgent({
      inLookup: async () => {
        await database.db.$client`
          insert into project_agentic_run_event (project_agentic_run_id, seq, event_type, payload, timestamp)
          values (${ids.run}, 999, 'user.message', ${JSON.stringify({ content: "and bikes?" })}::json, now())`;
      },
    });
    await runTurn(deps(agent), args, direct);
    expect((await runRow()).status).toBe("queued");
    expect(notified).toHaveLength(0);
  });

  test("Stop wins: the turn ends quietly and never overwrites the failed status", async () => {
    const agent = fakeAgent({
      inLookup: async () => {
        await database.db
          .$client`update project_agentic_run set status = 'failed' where id = ${ids.run}`;
        await Bun.sleep(200);
      },
    });
    await runTurn(deps(agent), args, direct);
    const r = await runRow();
    expect(r.status).toBe("failed");
    const types = (await events()).map((e) => e.event_type);
    expect(types).not.toContain("run.failed");
    expect(captured.map((c) => c.props.error_code)).toEqual(["AGENT_CANCELLED"]);
  });

  test("upstream failures end the run with the error code only", async () => {
    const agent: Agent = {
      step: async () => {
        throw new APICallError({
          message: "429 Resource exhausted",
          url: "u",
          requestBodyValues: {},
          statusCode: 429,
        });
      },
    };
    await runTurn(deps(agent), args, direct);
    const ev = await events();
    expect(ev.at(-1)).toMatchObject({
      event_type: "run.failed",
      payload: { error_code: "AGENT_UPSTREAM_429", status_code: 429 },
    });
    const r = await runRow();
    expect(r.status).toBe("failed");
    expect(r.latest_error_code).toBe("AGENT_UPSTREAM_429");
    expect(notified[0]).toMatchObject({ eventCode: "AGENTIC_RUN_STOPPED" });
  });

  test("a transient failure before any output is retried once", async () => {
    const inner = fakeAgent();
    let failed = false;
    const agent: Agent = {
      step: async (input, emit) => {
        if (!failed) {
          failed = true;
          throw new APICallError({
            message: "unavailable",
            url: "u",
            requestBodyValues: {},
            statusCode: 503,
          });
        }
        return inner.step(input, emit);
      },
    };
    await runTurn(deps(agent), args, direct);
    expect((await runRow()).status).toBe("completed");
  });

  test("the per-turn tool limit ends the turn with one honest message", async () => {
    const agent: Agent = {
      step: async (input, emit) => {
        await emit({
          type: "model-end",
          messageId: `m${input.stepIndex}`,
          content: "",
          toolCalls: [],
          model: "fake",
        });
        for (let i = 0; ; i++)
          await emit({
            type: "tool-start",
            runId: `t${input.stepIndex}-${i}`,
            toolCallId: `c${i}`,
            name: "grepDocs",
            input: { patterns: [String(i)] },
          });
      },
    };
    await runTurn(deps(agent), args, direct);
    const ev = await events();
    expect(ev.filter((e) => e.event_type === "on_tool_start")).toHaveLength(149);
    expect(ev.filter((e) => e.event_type === "agent.nudge").length).toBeGreaterThan(0);
    const last = ev.filter((e) => e.event_type === "assistant.message").at(-1);
    expect(String(last?.payload.content)).toContain(
      'I need to pause this pass on your request: "What did people say about parking?"',
    );
    expect((await runRow()).status).toBe("completed");
  });

  test("a used-up AI budget stops the turn before its next step", async () => {
    const seen: unknown[] = [];
    let checks = 0;
    const budgetLeft = async () => ++checks < 2;
    await runTurn(deps(fakeAgent({ seen: seen as never }), { budgetLeft }), args, direct);
    expect(seen).toHaveLength(2);
    const said = (await events()).filter((e) => e.event_type === "assistant.message");
    const stops = said.filter((e) => String(e.payload.content).includes("AI budget is used up"));
    expect(stops).toHaveLength(1);
    expect(said.at(-1)).toBe(stops[0]);
    const r = await runRow();
    expect(r.status).toBe("completed");
    expect(r.latest_output).toContain("AI budget is used up");
    expect(notified[0]).toMatchObject({ eventCode: "AGENTIC_RUN_FINISHED" });
  });

  test("a turn started at zero well after its message was admitted runs no step", async () => {
    await database.db.$client`
      update project_agentic_run_event set timestamp = now() - interval '10 minutes'
      where project_agentic_run_id = ${ids.run} and seq = 1`;
    const seen: unknown[] = [];
    await runTurn(
      deps(fakeAgent({ seen: seen as never }), { budgetLeft: async () => false }),
      args,
      direct,
    );
    expect(seen).toHaveLength(0);
    const said = (await events()).filter((e) => e.event_type === "assistant.message");
    expect(said.map((e) => String(e.payload.content))).toEqual([
      expect.stringContaining("AI budget is used up"),
    ]);
    const r = await runRow();
    expect(r.status).toBe("completed");
    expect(r.latest_output).toContain("AI budget is used up");
  });

  test("a turn started right after its admit reads no budget before its first step", async () => {
    const seen: unknown[] = [];
    const checked: number[] = [];
    const budgetLeft = async () => {
      checked.push(seen.length);
      return true;
    };
    await runTurn(deps(fakeAgent({ seen: seen as never }), { budgetLeft }), args, direct);
    expect(seen.length).toBeGreaterThan(1);
    expect(checked[0]).toBe(1);
  });

  test("a failed budget read at the first step lets the turn run", async () => {
    await database.db.$client`
      update project_agentic_run_event set timestamp = now() - interval '10 minutes'
      where project_agentic_run_id = ${ids.run} and seq = 1`;
    const seen: unknown[] = [];
    const budgetLeft = async (): Promise<boolean> => {
      throw new Error("db down");
    };
    await runTurn(deps(fakeAgent({ seen: seen as never }), { budgetLeft }), args, direct);
    expect(seen.length).toBeGreaterThan(0);
    expect((await runRow()).status).toBe("completed");
  });

  test("a turn that is no longer the latest does not start", async () => {
    await database.db.$client`
      insert into project_agentic_run_event (project_agentic_run_id, seq, event_type, payload, timestamp)
      values (${ids.run}, 2, 'user.message', ${JSON.stringify({ content: "newer" })}::json, now())`;
    const seen: unknown[] = [];
    await runTurn(deps(fakeAgent({ seen: seen as never })), args, direct);
    expect(seen).toHaveLength(0);
    expect((await runRow()).status).toBe("queued");
  });

  test("an open stream marks the run watched, so no inbox notification is sent", async () => {
    const sql = database.db.$client;
    const end = await watchRun(sql, ids.run);
    expect(await watchers(sql, ids.run)).toBe(1);
    await runTurn(deps(fakeAgent()), args, direct);
    expect(notified).toHaveLength(0);
    await end();
    expect(await watchers(sql, ids.run)).toBe(0);
  });
});
