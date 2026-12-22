import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeCompleter } from "@dembrane/llm";
import { initTracing } from "@dembrane/observability";
import { Queue } from "@dembrane/queue";
import type { Json } from "../src/contracts";
import { requestRun } from "../src/executor";
import { analysisJobs, analysisRuntime } from "../src/runtime";
import { appClient, dropDatabase, freshDatabase, hasTemplate, P1, quiet } from "./harness";

/**
 * The proof that an analysis run survives its worker: worker A is killed with kill -9 while
 * one conversation's extraction is in flight; worker B resumes the workflow at its execute
 * step with the same lease, reuses the extraction A already saved, calls the model only for
 * the unfinished conversation, and publishes.
 */
const suffix = `${process.pid}_${crypto.randomUUID().slice(0, 8)}`;
const DB = `analysis_recovery_${suffix}`;
const run = (await hasTemplate()) ? describe : describe.skip;
const trace = join(tmpdir(), `analysis-recovery-${suffix}.log`);
const fixture = new URL("./fixtures/worker.ts", import.meta.url).pathname;
const lines = () => readFileSync(trace, "utf8").trim().split("\n").filter(Boolean);

interface Worker {
  readonly name: string;
  readonly proc: ReturnType<typeof Bun.spawn>;
  readonly stderr: () => string;
}

async function until(
  check: () => boolean | Promise<boolean>,
  alive: readonly Worker[] = [],
  ms = 45_000,
) {
  const end = Date.now() + ms;
  while (!(await check())) {
    for (const w of alive) {
      if (w.proc.exitCode !== null) {
        await Bun.sleep(50);
        throw new Error(
          `${w.name} exited unexpectedly (${w.proc.exitCode}); trace:\n${readFileSync(trace, "utf8")}\nstderr:\n${w.stderr()}`,
        );
      }
    }
    if (Date.now() > end) {
      const errs = alive
        .filter((w) => w.stderr().trim().length > 0)
        .map((w) => `[${w.name}] ${w.stderr().trim()}`)
        .join("\n");
      throw new Error(`timed out; trace:\n${readFileSync(trace, "utf8")}\nstderr:\n${errs}`);
    }
    await Bun.sleep(50);
  }
}

run("analysis run recovery", () => {
  setDefaultTimeout(90_000);
  const procs: Worker[] = [];
  afterAll(async () => {
    for (const w of procs) w.proc.kill(9);
    await Promise.all(procs.map((w) => w.proc.exited));
    rmSync(trace, { force: true });
    await dropDatabase(DB);
  });

  test("a run on a killed worker resumes elsewhere without paying for finished model steps", async () => {
    const url = await freshDatabase(DB);
    writeFileSync(trace, "");
    const spawn = (executor: string, env: Record<string, string>): Worker => {
      const proc = Bun.spawn(["bun", fixture], {
        env: { ...process.env, QUEUE_URL: url, TRACE_FILE: trace, EXECUTOR: executor, ...env },
        stdout: "ignore",
        stderr: "pipe",
      });
      let err = "";
      void new Response(proc.stderr).text().then((t) => {
        err = t;
      });
      return { name: executor, proc, stderr: () => err };
    };

    const a = spawn("worker-a", { HANG: "cycle lanes" });
    procs.push(a);
    await until(() => lines().includes("worker-a ready"), [a]);

    // The API side: request the run, which enqueues the workflow on the shared queue.
    const { sql, close } = appClient(url);
    const { tracer } = initTracing({ service: "t", release: "r", env: "test", sampleRatio: 0 });
    const queue = new Queue(url, quiet, tracer, { maxConnections: 2 });
    await queue.start(analysisJobs);
    const rt = analysisRuntime({
      db: { $client: sql } as never,
      logger: quiet,
      completer: new FakeCompleter((g) => `vertex_ai/fake-${g}`),
      embedder: { model: "m", endpoint: "e", dimensions: 8, embed: async () => [1] },
      jobs: queue,
      config: { embeddingModel: "text-embedding-004", embeddingLocation: "europe-west4" },
    });
    const outcome = await requestRun(
      { projectId: P1, recipeId: "arguments", scopeKey: "project" },
      rt.executor,
    );
    const runId = outcome.run.id;

    // Worker A saved the first conversation's extraction and hangs in the second one.
    await until(async () => {
      const [row] = await sql`select count(*)::int as n from analysis_step
        where run_id = ${runId} and step_key like 'extract:%' and status = 'completed'`;
      return (row?.n ?? 0) >= 1 && lines().includes("worker-a model cycle lanes");
    }, [a]);
    a.proc.kill(9);
    await a.proc.exited;

    const b = spawn("worker-b", {});
    procs.push(b);
    await until(async () => {
      const [row] = await sql`select status from analysis_run where id = ${runId}`;
      return row?.status === "ready";
    }, [b]);

    const models = lines().filter((l) => l.includes(" model "));
    expect(models).toEqual([
      expect.stringMatching(/^worker-a model (charging points|cycle lanes)$/),
      expect.stringMatching(/^worker-a model (charging points|cycle lanes)$/),
      "worker-b model cycle lanes",
    ]);
    expect(models.filter((l) => l === "worker-a model charging points").length).toBe(1);
    const [done] =
      await sql`select output_manifest, metrics, attempt from analysis_run where id = ${runId}`;
    expect((((done?.output_manifest ?? {}) as Json).objects as Json[]).length).toBe(3);
    // The resumed workflow kept its lease: one claim, the same attempt.
    expect(done?.attempt).toBe(1);
    expect(Number(((done?.metrics ?? {}) as Json).stepsResumed ?? 0)).toBeGreaterThanOrEqual(1);
    await queue.stop();
    await close();
  }, 90_000);
});
