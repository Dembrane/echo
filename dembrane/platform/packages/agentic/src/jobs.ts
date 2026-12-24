import { DBOSClient } from "@dbos-inc/dbos-sdk";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { aiBudgetForProject } from "@dembrane/allowance";
import { type Capture, posthogCapture } from "@dembrane/analytics";
import type { Config } from "@dembrane/config";
import type { Db } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import type { Models } from "@dembrane/llm";
import { Notifier } from "@dembrane/notifications";
import type { Logger } from "@dembrane/observability";
import {
  defineJob,
  type JobDefinition,
  type Queue,
  step,
  WORKFLOW_VERSION,
  workflow,
} from "@dembrane/queue";
import { z } from "zod";
import { createAgent } from "./agent";
import type { AgentData, TurnContext } from "./agent/data";
import type { Agent } from "./agent/types";
import type { OpenTicket } from "./data/deps";
import { type BindingDeps, bindAgentData } from "./runs/binding";
import { type EndDeps, endTurn } from "./runs/end";
import { runsStorage } from "./runs/storage";
import { releaseStuckRuns } from "./runs/stuck";
import { runTurn, TURN_WORKFLOW, type TurnArgs, type TurnDeps } from "./runs/turn";

/**
 * Starts one assistant turn. The API only has a queue client, so it enqueues this job;
 * the worker turns it into the durable turn workflow. At most one per run and turn is
 * queued or running (singleton key), and the workflow id repeats that key, so a second
 * Stream call never starts a second turn.
 */
export const startTurn = defineJob(
  "agentic.turn",
  z.object({
    runId: z.string(),
    turnSeq: z.number().int().positive(),
    projectId: z.string(),
    userMessage: z.string(),
    hostUserMessage: z.string().nullable(),
  }),
  { retryLimit: 3, retryDelaySeconds: 2, expireInSeconds: 60, policy: "singleton" },
);

export const turnWorkflowId = (runId: string, turnSeq: number) =>
  `agentic-turn:${runId}:${turnSeq}`;
/** The job a finishing turn queues for the message that arrived during it. */
const nextTurnJobId = (runId: string, turnSeq: number) => `agentic-turn-job:${runId}:${turnSeq}`;

/** Every ten minutes: count, and when switched on end, runs left open with nothing working on them. */
export const releaseStuckAgentRuns = defineJob("agentic.stuck-runs", z.object({}), {
  policy: "singleton",
  retryLimit: 0,
  expireInSeconds: 300,
});

export interface AgenticWorkerDeps {
  readonly map?: BindingDeps["map"];
  readonly db: Db;
  readonly logger: Logger;
  readonly models: Models;
  readonly config: Pick<Config, "agentic" | "canvas" | "http">;
  /** Where the turn workflow is enqueued; the worker's own database. */
  readonly databaseUrl?: string;
  readonly agent?: Agent;
  readonly bindData?: (who: Signed, ctx: TurnContext) => AgentData;
  readonly capture?: Capture;
  readonly now?: () => Date;
  /** ENABLE_PARTICIPANT_EMAIL, for the assistant's view of a project's settings. */
  readonly participantEmail?: boolean;
  readonly openTicket: OpenTicket;
}

/** Jobs the API enqueues for this namespace. */
export const agenticApiJobs: readonly JobDefinition[] = [startTurn];

/**
 * The worker's registration. The turn workflow is registered before the queue launches;
 * the job handler enqueues it by name on the job's own queue through a DBOS client,
 * because DBOS does not let a step start a workflow. Workflow id plus the executor
 * heartbeat is the turn lease: one executor holds a turn, and a silent one's turns are
 * resumed elsewhere at their first unfinished step.
 */
export function agenticWorker(deps: AgenticWorkerDeps): {
  jobs: readonly JobDefinition[];
  register(queue: Queue): Promise<void>;
} {
  const access = new Access(new DrizzleAccessStore(deps.db));
  const notifier = new Notifier(deps.db, deps.logger);
  const now = deps.now ?? (() => new Date());
  const turnDeps: TurnDeps = {
    store: runsStorage(deps.db),
    logger: deps.logger,
    models: deps.models,
    config: deps.config,
    agent:
      deps.agent ??
      createAgent({
        logger: deps.logger,
        readingBudgetTokens: deps.config.agentic.readingBudgetTokens,
      }),
    bindData:
      deps.bindData ??
      ((who, ctx) =>
        bindAgentData(
          {
            db: deps.db,
            access,
            ...(deps.map && { map: deps.map }),
            logger: deps.logger,
            enableCanvas: deps.config.canvas.enabled,
            participantEmail: deps.participantEmail ?? false,
            openTicket: deps.openTicket,
          },
          who,
          ctx,
        )),
    capture: deps.capture ?? posthogCapture(deps.config.http.dashboardUrl, deps.logger),
    notify: (e) => notifier.emit(e),
    now,
    budgetLeft: async (projectId) =>
      (await aiBudgetForProject(deps.db, projectId, now()))?.exhausted !== true,
    startNext: async (next, tx) => {
      if (!queue) throw new Error("agentic worker is not registered");
      // A fixed id, not a singleton key: the queue cannot join one inside a transaction. A Stream
      // call that starts the same turn is harmless, the turn workflow's id is the same.
      const job = nextTurnJobId(next.runId, next.turnSeq);
      const [seen] = await tx`
        select 1 from dbos.workflow_status
        where workflow_uuid in (${job}, ${turnWorkflowId(next.runId, next.turnSeq)})`;
      if (seen) return false;
      await queue.enqueue(startTurn, next, { tx, workflowId: job });
      return true;
    },
  };
  let queue: Queue | null = null;
  let client: Promise<DBOSClient> | null = null;
  const dbos = () => {
    if (!deps.databaseUrl) throw new Error("agentic worker needs databaseUrl to enqueue turns");
    client ??= DBOSClient.create({
      systemDatabaseUrl: deps.databaseUrl,
      systemDatabaseSchemaName: "dbos",
      systemDatabasePoolSize: 2,
      applicationName: "echo",
    });
    return client;
  };
  return {
    jobs: [...agenticApiJobs, releaseStuckAgentRuns],
    async register(registered) {
      queue = registered;
      // Three turn timeouts without a write, half an hour at least.
      const quietMs = Math.max(30 * 60, 3 * deps.config.agentic.runTimeoutSeconds) * 1000;
      await registered.work(releaseStuckAgentRuns, { concurrency: 1 }, async () => {
        await releaseStuckRuns(
          {
            store: turnDeps.store,
            logger: deps.logger,
            now,
            cancel: async (id) => (await dbos()).cancelWorkflow(id),
          },
          { apply: deps.config.agentic.releaseStuck, quietMs },
        );
      });
      await registered.schedule(releaseStuckAgentRuns, "*/10 * * * *", {});
      workflow(
        TURN_WORKFLOW,
        async (args: TurnArgs) => {
          try {
            await runTurn(turnDeps, args, (name, fn) =>
              step(name, fn, { retriesAllowed: true, maxAttempts: 3, intervalSeconds: 2 }),
            );
          } catch (err) {
            deps.logger.error({ err, runId: args.runId }, "turn workflow failed");
            await step("abandon", () => abandonTurn(turnDeps, args));
          }
        },
        { payer: (args) => ({ ref: "agent_run", id: args.runId }) },
      );
      await registered.work(
        startTurn,
        { concurrency: deps.config.agentic.turnConcurrency },
        async (p) => {
          const c = await dbos();
          await c.enqueue(
            {
              queueName: startTurn.name,
              workflowName: TURN_WORKFLOW,
              workflowID: turnWorkflowId(p.runId, p.turnSeq),
              appVersion: WORKFLOW_VERSION,
            },
            p,
          );
        },
      );
    },
  };
}

/**
 * A turn whose workflow failed outright ends visibly instead of showing "working" forever,
 * also one that failed before it could mark the run running.
 */
export async function abandonTurn(d: EndDeps, a: TurnArgs) {
  await endTurn(d, a, {
    from: ["queued", "running"],
    status: "failed",
    event: { type: "run.failed", payload: { error_code: "AGENT_UNEXPECTED_ERROR" } },
    latestError: "Turn workflow failed",
    latestErrorCode: "AGENT_UNEXPECTED_ERROR",
  });
}
