import { DBOS, DBOSClient } from "@dbos-inc/dbos-sdk";
import {
  context,
  correlation,
  inSpan,
  type Logger,
  propagation,
  type Tracer,
  withCorrelation,
  withPayer,
} from "@dembrane/observability";
import type postgres from "postgres";
import { DEFAULT_LOST_WORKER_LIMIT, type JobDefinition, type Parsed, type Payload } from "./define";
import { ExecutorHeartbeat, executorIdFor, type LostWorkflow } from "./recovery";
import { ScheduleLocks } from "./schedule-lock";

/**
 * Bumped by hand when a workflow's sequence of steps changes. DBOS resumes a crashed
 * workflow only under the version that started it; keeping this stable across ordinary
 * deploys lets new code finish old work, and bumping it after a step change stops new
 * code from replaying old checkpoints against a different step order.
 */
export const WORKFLOW_VERSION = "1";
const SCHEMA = "dbos";

interface Envelope {
  readonly payload: unknown;
  readonly meta: { readonly causedByRequestId?: string; readonly carrier: Record<string, string> };
}

export interface EnqueueOptions {
  /** Enqueue inside the caller's transaction: the job exists only if the transaction commits. */
  readonly tx?: postgres.TransactionSql | postgres.Sql;
  /** At most one queued or running job per key. */
  readonly singletonKey?: string;
  readonly startAfter?: Date | number;
  readonly priority?: number;
  /**
   * The run's id. A second enqueue with the same id returns the first run instead of
   * starting another, for as long as DBOS keeps the run; durable workflows use it so a
   * repeated trigger (a retried request, a second finish) is a no-op.
   */
  readonly workflowId?: string;
}

interface Scheduled {
  readonly def: JobDefinition;
  readonly cron: string;
  readonly payload: unknown;
  readonly tz: string;
}

export interface WorkOptions {
  /** Jobs one worker instance runs at once for this queue. */
  readonly concurrency: number;
}

export interface QueueHealth {
  readonly name: string;
  readonly ready: number;
  readonly active: number;
  readonly failed: number;
  readonly deferred: number;
  /** Jobs set aside in the last day after losing their worker repeatedly; each waits for a person. */
  readonly setAside: number;
  /** Seconds the oldest ready job has waited; null when none is ready. Alerts read it. */
  readonly oldestReadyS: number | null;
}

type Handler = (
  payload: unknown,
  job: { id: string; attempt: number; signal: AbortSignal },
) => Promise<void>;

/**
 * Jobs and schedules on DBOS: durable, stored in our Postgres, claimed across any number
 * of workers. The API process only enqueues (a client, no executor); the worker registers
 * handlers and then calls run(). Handlers are idempotent on a key the producer sets.
 */
export class Queue {
  private readonly defs = new Map<string, JobDefinition>();
  /** The URL for postgres.js as given, and the one for node-postgres (DBOS) with its mode spelled out. */
  private readonly connectionString: string;
  private readonly dbosUrl: string;
  private readonly concurrency = new Map<string, number>();
  private readonly schedules: Scheduled[] = [];
  private readonly retired: string[] = [];
  private client: DBOSClient | null = null;
  private heartbeat: ExecutorHeartbeat | null = null;
  private locks: ScheduleLocks | null = null;
  private running = false;

  constructor(
    connectionString: string,
    private readonly logger: Logger,
    private readonly tracer: Tracer,
    private readonly opts: {
      /** The executor's pool (worker). */
      readonly maxConnections?: number;
      /** The enqueue-only client's pool; defaults to maxConnections. */
      readonly clientConnections?: number;
      readonly executorId?: string;
      /** The build this process runs (APP_RELEASE); it prefixes the generated executor id. */
      readonly release?: string;
      /** Tests shorten these; production uses the defaults in recovery.ts. */
      readonly recovery?: { readonly beatMs: number; readonly deadAfterS: number };
      /** How often an idle worker checks each queue; lower in tests, DBOS's default in production. */
      readonly pollingIntervalMs?: number;
    } = {},
  ) {
    this.connectionString = connectionString;
    this.dbosUrl = verifyFullUrl(connectionString);
  }

  /** Declares the jobs this process knows. Enqueue-only processes stop here. */
  async start(defs: readonly JobDefinition[]): Promise<void> {
    for (const d of defs) this.defs.set(d.name, d);
    this.client = await DBOSClient.create({
      systemDatabaseUrl: this.dbosUrl,
      systemDatabaseSchemaName: SCHEMA,
      systemDatabasePoolSize: this.opts.clientConnections ?? this.opts.maxConnections ?? 4,
      applicationName: "echo",
    });
  }

  async enqueue<J extends JobDefinition>(
    def: J,
    payload: Payload<J>,
    opts: EnqueueOptions = {},
  ): Promise<string | null> {
    if (!this.client) throw new Error("queue not started");
    const parsed = def.schema.parse(payload);
    const carrier: Record<string, string> = {};
    propagation.inject(context.active(), carrier);
    const c = correlation();
    const envelope: Envelope = {
      payload: parsed,
      meta: { ...(c?.requestId && { causedByRequestId: c.requestId }), carrier },
    };
    const delay =
      opts.startAfter === undefined
        ? undefined
        : Math.max(
            0,
            Math.round(
              ((opts.startAfter instanceof Date ? opts.startAfter.getTime() : opts.startAfter) -
                Date.now()) /
                1000,
            ),
          );
    const options = {
      queueName: def.name,
      workflowName: def.name,
      appVersion: WORKFLOW_VERSION,
      workflowTimeoutMS: timeoutOf(def),
      ...(opts.singletonKey && {
        deduplicationID: `${def.name}:${opts.singletonKey}`,
        duplicationPolicy: "return-existing" as const,
      }),
      ...(opts.priority !== undefined && { priority: opts.priority }),
      ...(delay && { delaySeconds: delay }),
      ...(opts.workflowId && { workflowID: opts.workflowId }),
    };
    const handle = opts.tx
      ? await this.client.enqueueInTransaction(adaptTx(opts.tx) as never, options, envelope)
      : await this.client.enqueue(options, envelope);
    return handle.workflowID;
  }

  /**
   * Runs a job again under a new id from the first step its run did not finish; a plain
   * enqueue cannot, the old id stays taken. In a run that ended in an error that is the
   * step that failed: it is recorded with its error, and keeping it would only repeat the
   * failure. False when the new id already exists.
   */
  async rerun(def: JobDefinition, workflowId: string, newWorkflowId: string): Promise<boolean> {
    if (!this.client) throw new Error("queue not started");
    if (await this.client.getWorkflow(newWorkflowId)) return false;
    const steps = (await this.client.listWorkflowSteps(workflowId)) ?? [];
    const last = steps.reduce<(typeof steps)[number] | null>(
      (a, s) => (a && a.functionID > s.functionID ? a : s),
      null,
    );
    // Earlier errors were handled by the job and stay as they were. A cancelled run has no
    // record of the step it was cut off in, so it goes on after the last one.
    const failed = last?.error && (await this.client.getWorkflow(workflowId))?.status === "ERROR";
    const next = last ? last.functionID + (failed ? 0 : 1) : 0;
    try {
      await this.client.forkWorkflow(workflowId, next, {
        newWorkflowID: newWorkflowId,
        queueName: def.name,
        timeoutMS: timeoutOf(def),
      });
    } catch (err) {
      // Lost the race to another sweep.
      if ((err as { code?: string }).code === "23505") return false;
      throw err;
    }
    return true;
  }

  /** Registers a handler; must be called before run(). */
  async work<J extends JobDefinition>(
    def: J,
    opts: WorkOptions,
    handler: (
      payload: Parsed<J>,
      job: { id: string; attempt: number; signal: AbortSignal },
    ) => Promise<void>,
  ): Promise<void> {
    if (this.running) throw new Error(`register ${def.name} before run()`);
    this.defs.set(def.name, def);
    this.concurrency.set(def.name, opts.concurrency);
    const run = this.wrap(def, handler as Handler);
    DBOS.registerWorkflow(
      async (envelope: Envelope) => {
        let attempt = 0;
        await DBOS.runStep(() => run(envelope, attempt++), retriesOf(def));
      },
      { name: def.name },
    );
  }

  /**
   * Registers a durable workflow on the job's queue. Unlike work(), the handler is not one
   * step: it calls step() for each side effect, DBOS checkpoints each result, and a crash
   * resumes at the first unfinished step. Retries belong to the steps; the def's
   * expireInSeconds bounds the whole run.
   */
  async workflow<J extends JobDefinition>(
    def: J,
    opts: WorkOptions,
    handler: (
      payload: Parsed<J>,
      job: { id: string; attempt: number; signal: AbortSignal },
    ) => Promise<void>,
  ): Promise<void> {
    if (this.running) throw new Error(`register ${def.name} before run()`);
    this.defs.set(def.name, def);
    this.concurrency.set(def.name, opts.concurrency);
    const run = this.wrap(def, handler as Handler);
    DBOS.registerWorkflow(async (envelope: Envelope) => run(envelope, 0), { name: def.name });
  }

  /**
   * A cron schedule in a named timezone; each tick runs once across all instances, and a
   * tick that comes due while the job's last run is still going is skipped.
   */
  async schedule<J extends JobDefinition>(
    def: J,
    cron: string,
    payload: Payload<J>,
    tz = "Europe/Amsterdam",
  ): Promise<void> {
    if (this.running) throw new Error(`schedule ${def.name} before run()`);
    this.schedules.push({ def, cron, payload: def.schema.parse(payload), tz });
  }

  /** Jobs removed from the code: DBOS stores schedules, and would keep firing runs nobody executes. */
  retireSchedules(names: readonly string[]): void {
    if (this.running) throw new Error("retire schedules before run()");
    this.retired.push(...names);
  }

  /** Starts executing: launches DBOS, registers queues and schedules, and starts dead-worker recovery. */
  async run(): Promise<void> {
    const executorId =
      this.opts.executorId ??
      executorIdFor(
        this.opts.release,
        `${process.env.HOSTNAME ?? "worker"}-${crypto.randomUUID().slice(0, 8)}`,
      );
    this.locks = new ScheduleLocks(this.connectionString);
    const scheduled = this.schedules.map((s) => {
      const fn = DBOS.registerWorkflow(
        async (_at: Date, _ctx: unknown) => {
          const run = this.wrap(s.def, this.handlerFor(s.def));
          let attempt = 0;
          await DBOS.runStep(async () => {
            const ran = await this.locks?.only(s.def.name, () =>
              run({ payload: s.payload, meta: { carrier: {} } }, attempt++),
            );
            if (!ran) this.logger.info({ job: s.def.name }, "tick skipped, last run still going");
          }, retriesOf(s.def));
        },
        { name: `${s.def.name}.scheduled` },
      );
      return { s, fn };
    });
    const heartbeat = new ExecutorHeartbeat(
      this.connectionString,
      executorId,
      this.logger,
      this.opts.recovery,
      (wf) => this.lostWorkerLimit(wf),
    );
    // Before DBOS takes any work: recovery only looks at executors that have a beat.
    await heartbeat.start(() => this.running);
    this.heartbeat = heartbeat;
    try {
      await this.launch(executorId, scheduled);
    } catch (err) {
      // Nothing will run here: hand over whatever was claimed on the way.
      this.heartbeat = null;
      await heartbeat
        .stop(async () => {
          if (this.running) await DBOS.shutdown();
          this.running = false;
        })
        .catch(() => {});
      throw err;
    }
    this.logger.info(
      { executorId, jobs: [...this.concurrency.keys()], schedules: this.schedules.length },
      "queue running",
    );
  }

  private async launch(
    executorId: string,
    scheduled: readonly {
      s: Scheduled;
      fn: (at: Date, ctx: unknown) => Promise<void>;
    }[],
  ): Promise<void> {
    DBOS.setConfig({
      name: "echo",
      systemDatabaseUrl: this.dbosUrl,
      systemDatabaseSchemaName: SCHEMA,
      systemDatabasePoolSize: this.opts.maxConnections ?? 4,
      applicationVersion: WORKFLOW_VERSION,
      executorID: executorId,
      runAdminServer: false,
      logLevel: "warn",
    });
    await DBOS.launch();
    this.running = true;
    for (const [name, workerConcurrency] of this.concurrency) {
      await DBOS.registerQueue(name, {
        workerConcurrency,
        ...(this.opts.pollingIntervalMs !== undefined && {
          minPollingIntervalMs: this.opts.pollingIntervalMs,
        }),
      });
    }
    await DBOS.applySchedules(
      scheduled.map(({ s, fn }) => ({
        scheduleName: s.def.name,
        workflowFn: fn,
        schedule: s.cron,
        cronTimezone: s.tz,
        automaticBackfill: false,
      })),
    );
    for (const name of this.retired) await DBOS.deleteSchedule(name);
  }

  /**
   * The limit of the job a workflow belongs to, found by its queue, which carries the job's
   * name. A schedule's runs sit on DBOS's own queue and get the default: the next tick
   * replaces a run that was set aside.
   */
  private lostWorkerLimit(wf: LostWorkflow): number {
    return this.defs.get(wf.queueName ?? "")?.lostWorkerLimit ?? DEFAULT_LOST_WORKER_LIMIT;
  }

  async health(): Promise<QueueHealth[]> {
    if (!this.heartbeat) return [];
    return this.heartbeat.queueHealth([...this.defs.keys()]);
  }

  /**
   * Stops executing and hands the workflows still running here to the other workers.
   * DBOS.shutdown() takes no more work and writes no more checkpoints, but a step already
   * running goes on until the process exits. So `beforeLeaving` is the caller's own
   * teardown, and the hand-over comes after it, as the last thing: exit right after stop().
   */
  async stop(beforeLeaving: () => Promise<void> = async () => {}): Promise<void> {
    const quiesce = async () => {
      if (this.running) await DBOS.shutdown();
      await beforeLeaving();
      // Before the hand-over, so the worker that takes a scheduled run over can lock it.
      await this.locks?.close();
    };
    if (this.heartbeat) await this.heartbeat.stop(quiesce);
    else await quiesce();
    await this.client?.destroy();
  }

  private readonly handlers = new Map<string, Handler>();
  private handlerFor(def: JobDefinition): Handler {
    const h = this.handlers.get(def.name);
    if (!h) throw new Error(`no handler registered for scheduled job ${def.name}`);
    return h;
  }

  /** Correlation, payer, span, payload check and logging, done once for every job. */
  private wrap(def: JobDefinition, handler: Handler) {
    this.handlers.set(def.name, handler);
    return async (envelope: Envelope, attempt: number) => {
      const jobId = DBOS.workflowID ?? "unknown";
      const parent = propagation.extract(context.active(), envelope.meta?.carrier ?? {});
      await context.with(parent, () =>
        inSpan(
          this.tracer,
          `job ${def.name}`,
          { "job.id": jobId, "job.attempt": attempt },
          async (span) => {
            const sc = span.spanContext();
            await withCorrelation(
              {
                requestId: jobId,
                traceId: sc.traceId,
                spanId: sc.spanId,
                operation: def.name,
                ...(envelope.meta?.causedByRequestId && {
                  causedByRequestId: envelope.meta.causedByRequestId,
                }),
              },
              async () => {
                const started = performance.now();
                try {
                  const payload = def.schema.parse(envelope.payload);
                  const call = () =>
                    handler(payload, { id: jobId, attempt, signal: new AbortController().signal });
                  const paidBy = def.payer?.(payload) ?? null;
                  await (paidBy ? withPayer(paidBy, call) : call());
                  this.logger.info(
                    { job: def.name, attempt, ms: Math.round(performance.now() - started) },
                    "job done",
                  );
                } catch (err) {
                  this.logger.warn({ err, job: def.name, attempt }, "job failed");
                  throw err;
                }
              },
            );
          },
        ),
      );
    };
  }
}

/** The job's own retry settings, for the step that runs its handler. */
function retriesOf(def: JobDefinition) {
  return {
    name: def.name,
    retriesAllowed: def.retryLimit > 0,
    maxAttempts: def.retryLimit + 1,
    intervalSeconds: def.retryDelaySeconds,
    backoffRate: def.retryBackoff ? 2 : 1,
  };
}

function timeoutOf(def: JobDefinition): number {
  return def.expireInSeconds * 1000 * (def.retryLimit + 1);
}

/** A node-postgres-shaped client over a postgres.js connection or transaction, for enqueueInTransaction. */
function adaptTx(sql: postgres.TransactionSql | postgres.Sql) {
  return {
    query: async (text: string, values: unknown[] = []) => {
      const rows = await sql.unsafe(text, values as postgres.ParameterOrJSON<never>[]);
      return { rows: rows as unknown as unknown[], rowCount: rows.count };
    },
  };
}

/**
 * Creates or upgrades the DBOS system schema. Run by the migration job with the owner
 * login: only a launch runs DBOS's migrations, so it launches with no workflows under
 * its own executor id and shuts down again.
 */
export async function installQueueSchema(connectionString: string): Promise<void> {
  DBOS.setConfig({
    name: "echo",
    systemDatabaseUrl: verifyFullUrl(connectionString),
    systemDatabaseSchemaName: SCHEMA,
    applicationVersion: WORKFLOW_VERSION,
    executorID: "migrate",
    // Counted in the migration job's share of the connection budget (config capacity.ts).
    systemDatabasePoolSize: 2,
    runAdminServer: false,
    logLevel: "warn",
  });
  await DBOS.launch();
  await DBOS.shutdown();
}

/**
 * node-postgres (under DBOS) treats sslmode prefer, require and verify-ca as verify-full and
 * warns about it on every start. Naming verify-full says what it already does, so the logs
 * stay clean and nothing about the connection changes. A URL that asks for libpq's own
 * semantics (uselibpqcompat) or any other mode is left alone.
 */
export function verifyFullUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const mode = u.searchParams.get("sslmode");
  if (!mode || u.searchParams.has("uselibpqcompat")) return url;
  if (mode !== "prefer" && mode !== "require" && mode !== "verify-ca") return url;
  u.searchParams.set("sslmode", "verify-full");
  return u.toString();
}
