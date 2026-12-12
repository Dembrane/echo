import { aiBudgetForProject } from "@dembrane/allowance";
import { AnalysisStore, clientOf } from "@dembrane/analysis";
import type { Db } from "@dembrane/db";
import type { Completer, Embedder } from "@dembrane/llm";
import { Notifier } from "@dembrane/notifications";
import type { Logger } from "@dembrane/observability";
import { notifyReportSubscribers } from "@dembrane/projects";
import type { Queue } from "@dembrane/queue";
import { phraseVectors } from "@dembrane/verify";
import { enqueueConversationEvent, enqueueReportEvent, webhooksStorage } from "@dembrane/webhooks";
import type postgres from "postgres";
import { registerReportJobs, reportWorkerJobs } from "./jobs";
import { emailReportSubscribers } from "./notify";
import { reportsStorage } from "./storage";
import { type Summarizer, summarizeConversation } from "./summarize";
import {
  extendReportV2,
  extendReportV2Workflow,
  generateReportV2,
  generateReportV2Workflow,
} from "./v2/jobs";

export interface ReportsWorkerDeps {
  readonly db: Db;
  readonly logger: Logger;
  readonly completer: Completer;
  readonly embedder: Embedder;
  readonly dashboardUrl: string;
  /** The participant portal, which a published report's emails link to. */
  readonly portalUrl: string;
  readonly config: {
    readonly reports: { readonly maxContextTokens: number };
    readonly webhooks: { readonly enabled: boolean };
  };
  /** The conversations namespace's summarizer once it exists; the port below until then. */
  readonly summarizer?: Summarizer;
}

/**
 * Report generation (v1 and v2), the scheduled report runner and its reconciler, and the emails
 * to a published report's subscribers, for the worker.
 */
export function reportsWorker(deps: ReportsWorkerDeps) {
  return {
    jobs: reportWorkerJobs,
    async register(queue: Queue) {
      const now = () => new Date();
      const store = reportsStorage(deps.db);
      const webhookDeps = {
        store: webhooksStorage(deps.db),
        jobs: { enqueue: queue.enqueue.bind(queue) },
        now,
        enabled: deps.config.webhooks.enabled,
        dashboardUrl: deps.dashboardUrl,
      };
      const summarizer =
        deps.summarizer ??
        summarizeConversation({
          sql: (deps.db as unknown as { $client: postgres.Sql }).$client,
          completer: deps.completer,
          logger: deps.logger,
          now,
          onSummarized: (projectId, conversationId) =>
            enqueueConversationEvent(
              webhookDeps,
              projectId,
              conversationId,
              "conversation.summarized",
            ),
        });
      const budgetLeft = (projectId: string) =>
        aiBudgetForProject(deps.db, projectId, new Date()).then((b) => b?.exhausted !== true);
      await registerReportJobs(queue, {
        store,
        completer: deps.completer,
        summarizer,
        logger: deps.logger,
        now,
        maxContextTokens: deps.config.reports.maxContextTokens,
        notifier: new Notifier(deps.db, deps.logger),
        reportGenerated: (projectId, reportId) =>
          enqueueReportEvent(webhookDeps, projectId, reportId, "report.generated"),
        budgetLeft,
        jobs: { enqueue: (def, payload, opts) => queue.enqueue(def, payload, opts as never) },
      });
      const vectors = phraseVectors({
        store: new AnalysisStore(clientOf(deps.db)),
        embedder: deps.embedder,
        batch: true,
      });
      const v2Deps = {
        db: deps.db,
        store,
        completer: deps.completer,
        vectors,
        logger: deps.logger,
        now,
        budgetLeft,
      };
      await queue.workflow(generateReportV2, { concurrency: 4 }, generateReportV2Workflow(v2Deps));
      await queue.workflow(extendReportV2, { concurrency: 4 }, extendReportV2Workflow(v2Deps));
      await queue.work(notifyReportSubscribers, { concurrency: 2 }, async (p, job) => {
        const n = await emailReportSubscribers(
          { store, portalUrl: deps.portalUrl, jobs: { enqueue: queue.enqueue.bind(queue) } },
          p,
          job.id,
        );
        deps.logger.info({ reportId: p.reportId, emails: n }, "report subscribers emailed");
      });
    },
  };
}
