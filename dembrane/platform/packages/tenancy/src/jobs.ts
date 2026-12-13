import type { Mailer } from "@dembrane/mail";
import type { Logger } from "@dembrane/observability";
import { defineJob, type JobDefinition, type Payload, type Queue } from "@dembrane/queue";
import type postgres from "postgres";
import { z } from "zod";
import type { Conn } from "./db";
import { clock, type TenancyDeps } from "./deps";
import { orgInviteEmail } from "./emails";
import { expireOverdueSupportMemberships, runDueScheduledTasks } from "./scheduled";
import { pendingOrgInvites } from "./storage/invites";
import { orgById } from "./storage/tenancy";

/** One rendered email. Retried by the queue until SendGrid accepts it. */
export const emailJob = defineJob(
  "tenancy.email",
  z.object({
    to: z.union([z.string(), z.array(z.string())]),
    subject: z.string(),
    html: z.string(),
    text: z.string(),
    tags: z.array(z.string()).optional(),
    membership: z
      .object({ id: z.string(), orgId: z.string(), role: z.string(), expiresAt: z.string() })
      .optional(),
  }),
  { retryLimit: 3, retryDelaySeconds: 15 },
);

/** The first message and every resend describe the same grant and deadline. */
export function membershipMail(
  grant: { id: string; orgId: string; role: string; expiresAt: string },
  recipient: { email: string; inviterName: string; orgName: string; inviteUrl: string },
  language?: string | null,
) {
  const { email, ...details } = recipient;
  return {
    to: email,
    ...orgInviteEmail({ ...details, role: grant.role, expiresAt: grant.expiresAt }, language),
    tags: ["org_invite"],
    membership: grant,
  };
}

/** Retries may run after an invitation was withdrawn, accepted or replaced. */
export async function deliverTenancyEmail(
  deps: Pick<TenancyWorkerDeps, "db" | "mailer" | "now">,
  msg: Payload<typeof emailJob>,
) {
  const { membership: grant, tags, ...message } = msg;
  const mail = { ...message, ...(tags && { tags }) };
  if (!grant) {
    // Older queued invitations carry a rendered link only. Fail visibly so
    // an operator can check the grant and resend from Members if still due.
    if (tags?.includes("org_invite")) throw new Error("Missing membership email delivery evidence");
    await deps.mailer.send(mail);
    return;
  }
  try {
    if (typeof msg.to !== "string" || (await orgById(deps.db, grant.orgId))?.deleted_at !== null)
      return;
    const pending = await pendingOrgInvites(
      deps.db,
      grant.orgId,
      clock(deps).toISOString(),
      msg.to,
    );
    if (
      !pending.some(
        (i) =>
          i.id === grant.id &&
          i.role === grant.role &&
          Date.parse(i.expires_at) === Date.parse(grant.expiresAt),
      )
    )
      return;
    await deps.mailer.send(mail);
  } catch {
    // The provider may echo the invitation URL or recipient in its exception.
    throw new Error("Membership invitation delivery failed");
  }
}

/** Every minute: run the due one-shot rows of scheduled_task this namespace owns. */
export const scheduledTasksJob = defineJob("tenancy.scheduled-tasks", z.object({}), {
  policy: "singleton",
  retryLimit: 0,
  expireInSeconds: 5 * 60,
});

/** Every 15 minutes: end staff support grants whose 24 hours passed but whose revoke row was lost. */
export const expireSupportJob = defineJob("tenancy.expire-staff-support", z.object({}), {
  policy: "singleton",
  retryLimit: 0,
  expireInSeconds: 5 * 60,
});

/** The jobs the API enqueues; its queue client creates exactly these. */
export const tenancyApiJobs: readonly JobDefinition[] = [emailJob];

/**
 * Enqueues a job inside the caller's transaction, so a job exists only if the write that
 * caused it committed.
 */
export interface JobSink {
  enqueue<J extends JobDefinition>(
    def: J,
    payload: Payload<J>,
    opts?: { tx?: Conn; startAfter?: Date },
  ): Promise<void>;
}

/** The postgres.js handle under a Drizzle pool or transaction. */
function rawSql(conn: Conn): postgres.Sql | postgres.TransactionSql {
  return (conn as unknown as { session: { client: postgres.Sql | postgres.TransactionSql } })
    .session.client;
}

export function queueSink(queue: Pick<Queue, "enqueue">): JobSink {
  return {
    async enqueue(def, payload, opts = {}) {
      await queue.enqueue(def, payload, {
        ...(opts.tx && { tx: rawSql(opts.tx) }),
        ...(opts.startAfter && { startAfter: opts.startAfter }),
      });
    },
  };
}

/** Records jobs instead of queueing them; for tests. */
export class MemoryJobSink implements JobSink {
  readonly jobs: { name: string; payload: unknown }[] = [];
  async enqueue<J extends JobDefinition>(def: J, payload: Payload<J>) {
    this.jobs.push({ name: def.name, payload: def.schema.parse(payload) });
  }
}

/** What the worker needs to run this namespace's jobs. */
export interface TenancyWorkerDeps extends Pick<TenancyDeps, "db" | "jobs" | "dashboardUrl"> {
  readonly mailer: Mailer;
  readonly logger: Logger;
  readonly now?: () => Date;
}

export function tenancyWorker(deps: TenancyWorkerDeps) {
  const jobs: JobDefinition[] = [emailJob, scheduledTasksJob, expireSupportJob];
  return {
    jobs,
    async register(queue: Queue) {
      await queue.work(emailJob, { concurrency: 5 }, (msg) => deliverTenancyEmail(deps, msg));
      await queue.work(scheduledTasksJob, { concurrency: 1 }, async () => {
        const done = await runDueScheduledTasks(deps);
        if (done) deps.logger.info({ tasks: done }, "scheduled tasks processed");
      });
      await queue.work(expireSupportJob, { concurrency: 1 }, async () => {
        const n = await expireOverdueSupportMemberships(deps);
        if (n) deps.logger.info({ memberships: n }, "overdue staff support ended");
      });
      await queue.schedule(scheduledTasksJob, "* * * * *", {});
      await queue.schedule(expireSupportJob, "*/15 * * * *", {});
    },
  };
}
