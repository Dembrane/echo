import { defineJob, type Queue } from "@dembrane/queue";
import { z } from "zod";
import { clientOf } from "../sql";
import { type NoticeSender, sendNotice } from "./email";
import { runAudioInactivity } from "./run";
import { leave } from "./state";
import type { AudioInactivityDeps } from "./types";

export const audioInactivityDue = defineJob("destruction.audio-inactivity", z.object({}), {
  policy: "singleton",
  retryLimit: 0,
  expireInSeconds: 12 * 60 * 60,
});

/** One person's email about their organisation; ids only, so the queue holds no address. */
export const audioNoticeEmail = defineJob(
  "destruction.audio-notice-email",
  z.object({ orgId: z.string(), userId: z.string() }),
  { retryLimit: 8, retryDelaySeconds: 900, expireInSeconds: 600 },
);

export function audioInactivityWorker(deps: AudioInactivityDeps & NoticeSender) {
  return {
    jobs: [audioInactivityDue, audioNoticeEmail],
    async register(queue: Queue) {
      // Switched to report or off: going back to execute then needs a new start day.
      if (deps.mode !== "execute") await leave(clientOf(deps.db), deps.now());
      await queue.work(audioInactivityDue, { concurrency: 1 }, async () => {
        await runAudioInactivity(deps, async (tx, p) => {
          await queue.enqueue(audioNoticeEmail, p, { tx });
        });
      });
      await queue.work(audioNoticeEmail, { concurrency: 1 }, (p) => sendNotice(deps, deps, p));
      // Mid-afternoon: a reply sent the evening before the date has a morning to be acted on,
      // and notices arrive while people are at work.
      await queue.schedule(audioInactivityDue, "0 15 * * *", {}, "Europe/Amsterdam");
    },
  };
}
