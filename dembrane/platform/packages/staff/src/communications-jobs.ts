import { defineJob, type JobDefinition, type Queue } from "@dembrane/queue";
import { z } from "zod";
import {
  type CommunicationsContext,
  dispatchCampaign,
  enrollFlow,
  fanOutCampaign,
  runCommunicationsTick,
  runEnrollmentStep,
} from "./communications-engine";
import * as store from "./communications-storage";

/**
 * Event-driven & delayed-job execution for email communications via `@dembrane/queue` (DBOS).
 * Replaces the 60-second polling `ticker` with:
 * - `comms.start-campaign`: enqueued with `startAfter: scheduledAt` when staff schedule a campaign.
 * - `comms.deliver-emails`: enqueued immediately after fan-out or flow sends.
 * - `comms.flow-step`: enqueued when a flow activates or with `startAfter: nextRunAt` for drip delays.
 * - `comms.reconcile-backstop`: hourly safety net in case a worker restarted mid-flight.
 */
export const commsStartCampaign = defineJob(
  "comms.start-campaign",
  z.object({ campaignId: z.string().uuid() }),
  { policy: "singleton", retryLimit: 5, expireInSeconds: 10 * 60 },
);

export const commsDeliverEmails = defineJob(
  "comms.deliver-emails",
  z.object({ campaignId: z.string().uuid().optional() }),
  { policy: "singleton", retryLimit: 5, expireInSeconds: 10 * 60 },
);

export const commsFlowStep = defineJob(
  "comms.flow-step",
  z.object({
    flowId: z.string().uuid().optional(),
    enrollmentId: z.string().uuid().optional(),
  }),
  { policy: "singleton", retryLimit: 5, expireInSeconds: 10 * 60 },
);

export const commsReconcileBackstop = defineJob("comms.reconcile-backstop", z.object({}), {
  policy: "singleton",
  retryLimit: 3,
  expireInSeconds: 10 * 60,
});

/** Jobs the API enqueues directly on staff actions; API's queue client registers these. */
export const commsApiJobs: readonly JobDefinition[] = [
  commsStartCampaign,
  commsDeliverEmails,
  commsFlowStep,
];

/** All comms jobs handled by the worker. */
export const commsWorkerJobs: readonly JobDefinition[] = [...commsApiJobs, commsReconcileBackstop];

/** Hourly safety net for any campaign or flow enrollment stranded by a crash. */
export const COMMS_BACKSTOP_CRON = "0 * * * *";

export type CommsEnqueuer = Pick<Queue, "enqueue">;

export async function handleStartCampaignJob(
  ctx: CommunicationsContext,
  campaignId: string,
  enqueuer?: CommsEnqueuer,
): Promise<{ started: boolean; sent: number }> {
  const now = ctx.now();
  const campaign = await store.getCampaign(ctx.db, campaignId);
  if (!campaign) return { started: false, sent: 0 };

  if (campaign.status === "scheduled") {
    if (campaign.scheduledAt && campaign.scheduledAt > now) {
      if (enqueuer) {
        await enqueuer.enqueue(
          commsStartCampaign,
          { campaignId },
          { startAfter: campaign.scheduledAt, singletonKey: campaignId },
        );
      }
      return { started: false, sent: 0 };
    }
    const started = await store.updateCampaign(
      ctx.db,
      campaignId,
      ["scheduled"],
      { status: "sending", startedAt: now },
      now,
    );
    if (!started) return { started: false, sent: 0 };
    await fanOutCampaign(ctx, campaignId);
  } else if (campaign.status !== "sending") {
    return { started: false, sent: 0 };
  }

  if (enqueuer) {
    await enqueuer.enqueue(
      commsDeliverEmails,
      { campaignId },
      { singletonKey: `campaign:${campaignId}` },
    );
    return { started: true, sent: 0 };
  }
  const dispatched = await dispatchCampaign(ctx, campaignId);
  return { started: true, sent: dispatched.sent };
}

export async function handleDeliverEmailsJob(
  ctx: CommunicationsContext,
  campaignId?: string,
): Promise<{ sent: number }> {
  if (campaignId) {
    const res = await dispatchCampaign(ctx, campaignId);
    return { sent: res.sent };
  }
  let sent = 0;
  for (const c of await store.campaignsDue(ctx.db, ctx.now().toISOString())) {
    if (c.status === "sending") {
      sent += (await dispatchCampaign(ctx, c.id)).sent;
    }
  }
  return { sent };
}

export async function handleFlowStepJob(
  ctx: CommunicationsContext,
  payload: { flowId?: string | undefined; enrollmentId?: string | undefined },
  enqueuer?: CommsEnqueuer,
): Promise<{ enrolled: number; steps: number; scheduledNext: number }> {
  const now = ctx.now();
  const flows = await store.listFlows(ctx.db);
  const byId = new Map(flows.map((f) => [f.id, f]));

  let enrolled = 0;
  if (payload.flowId) {
    const flow = byId.get(payload.flowId);
    if (flow) enrolled += await enrollFlow(ctx, flow);
  } else if (!payload.enrollmentId) {
    for (const flow of flows) enrolled += await enrollFlow(ctx, flow);
  }

  const due = await ctx.db.transaction((tx) => store.dueEnrollments(tx, now.toISOString(), 200));
  let steps = 0;
  let scheduledNext = 0;
  for (const enrollment of due) {
    if (payload.enrollmentId && enrollment.id !== payload.enrollmentId) continue;
    if (payload.flowId && enrollment.flowId !== payload.flowId) continue;
    const flow = byId.get(enrollment.flowId);
    if (!flow) continue;
    await runEnrollmentStep(ctx, flow, enrollment);
    steps++;
    if (enqueuer) {
      const refreshed = await store.getEnrollment(ctx.db, enrollment.id);
      if (refreshed?.status === "active" && refreshed.nextRunAt && refreshed.nextRunAt > now) {
        await enqueuer.enqueue(
          commsFlowStep,
          { flowId: flow.id, enrollmentId: refreshed.id },
          { startAfter: refreshed.nextRunAt, singletonKey: `enrollment:${refreshed.id}` },
        );
        scheduledNext++;
      }
    }
  }
  return { enrolled, steps, scheduledNext };
}

/** Worker registration: replaces the 60-second polling tick with durable DBOS jobs + hourly backstop. */
export function communicationsRegistration(ctx: CommunicationsContext | null) {
  return {
    jobs: commsWorkerJobs,
    async register(queue: Queue) {
      await queue.work(commsStartCampaign, { concurrency: 2 }, async ({ campaignId }) => {
        if (!ctx) return;
        await handleStartCampaignJob(ctx, campaignId, queue);
      });
      await queue.work(commsDeliverEmails, { concurrency: 2 }, async ({ campaignId }) => {
        if (!ctx) return;
        await handleDeliverEmailsJob(ctx, campaignId);
      });
      await queue.work(commsFlowStep, { concurrency: 2 }, async (payload) => {
        if (!ctx) return;
        await handleFlowStepJob(ctx, payload, queue);
      });
      await queue.work(commsReconcileBackstop, { concurrency: 1 }, async () => {
        if (!ctx) return;
        await runCommunicationsTick(ctx);
      });
      if (ctx) {
        await queue.schedule(commsReconcileBackstop, COMMS_BACKSTOP_CRON, {}, "UTC");
      }
    },
  };
}
