import { describe, expect, test } from "bun:test";
import {
  COMMS_BACKSTOP_CRON,
  commsApiJobs,
  commsDeliverEmails,
  commsFlowStep,
  commsReconcileBackstop,
  commsStartCampaign,
  commsWorkerJobs,
  communicationsRegistration,
} from "../src/communications-jobs";

describe("@dembrane/queue event-driven communications jobs", () => {
  test("exports delayed/event-driven API jobs and hourly backstop worker schedule", () => {
    expect(commsApiJobs.map((j) => j.name)).toEqual([
      "comms.start-campaign",
      "comms.deliver-emails",
      "comms.flow-step",
    ]);
    expect(commsWorkerJobs.map((j) => j.name)).toEqual([
      "comms.start-campaign",
      "comms.deliver-emails",
      "comms.flow-step",
      "comms.reconcile-backstop",
    ]);
    expect(COMMS_BACKSTOP_CRON).toBe("0 * * * *");
    expect(commsStartCampaign.name).toBe("comms.start-campaign");
    expect(commsDeliverEmails.name).toBe("comms.deliver-emails");
    expect(commsFlowStep.name).toBe("comms.flow-step");
    expect(commsReconcileBackstop.name).toBe("comms.reconcile-backstop");
  });

  test("registers all four workers and schedules hourly backstop only when email context is configured", async () => {
    const worked: string[] = [];
    const scheduled: Array<{ name: string; cron: string; tz: string }> = [];
    const fakeQueue = {
      async work(def: { name: string }) {
        worked.push(def.name);
      },
      async schedule(def: { name: string }, cron: string, _payload: unknown, tz: string) {
        scheduled.push({ name: def.name, cron, tz });
      },
    };

    // Without emailContext: workers register cleanly, no backstop schedule is created.
    await communicationsRegistration(null).register(fakeQueue as never);
    expect(worked).toEqual([
      "comms.start-campaign",
      "comms.deliver-emails",
      "comms.flow-step",
      "comms.reconcile-backstop",
    ]);
    expect(scheduled).toEqual([]);

    // With emailContext: hourly backstop schedule is registered on UTC.
    worked.length = 0;
    await communicationsRegistration({} as never).register(fakeQueue as never);
    expect(scheduled).toEqual([{ name: "comms.reconcile-backstop", cron: "0 * * * *", tz: "UTC" }]);
  });
});
