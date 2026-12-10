import { withPayer } from "@dembrane/observability";
import { type StepConfig, step } from "@dembrane/queue";
import { conversationStore } from "../storage";
import {
  editFinal,
  type FinalPart,
  type FinalPlan,
  finalTreatment,
  loadFinalContext,
  markFinalGaveUp,
  planFinal,
  planFromFirstPass,
  redactFinal,
  storeFinal,
  transcribeFinalPiece,
} from "./final";
import { releaseHeld, transcribeLivePiece, transcribeUnpaired } from "./pair";
import {
  claimFinalize,
  claimFinish,
  closeChunk,
  handOver,
  loadChunk,
  measureDuration,
  mergeAudio,
  type PipelineDeps,
  prepareChunk,
  redactTypedChunk,
  stampOverCap,
  summarize,
  summarizedWebhook,
  updateChunk,
  warmTokenCount,
} from "./steps";

type Retry = Omit<StepConfig, "name">;

/** How often each kind of step is retried. Tests shorten the intervals. */
export interface RetryPolicy {
  /** Every attempt re-sends the audio to Gemini: five retries, 30 s doubling (about fifteen minutes). */
  readonly transcribe: Retry;
  /** ffmpeg on the media service: a killed instance or a network blip. */
  readonly media: Retry;
  /** The summary call and its writes. */
  readonly llm: Retry;
  /** Plain database steps: a dropped connection or a failover. */
  readonly db: Retry;
}

export const RETRIES: RetryPolicy = {
  transcribe: { retriesAllowed: true, maxAttempts: 6, intervalSeconds: 30, backoffRate: 2 },
  media: { retriesAllowed: true, maxAttempts: 8, intervalSeconds: 15, backoffRate: 2 },
  llm: { retriesAllowed: true, maxAttempts: 6, intervalSeconds: 15, backoffRate: 2 },
  db: { retriesAllowed: true, maxAttempts: 5, intervalSeconds: 2, backoffRate: 2 },
};

// Names a run's merged file, so a retried merge overwrites the file it wrote before.
const RUN_NAMESPACE = "2f7c6b1e-3d4a-4e8f-9b0c-1a2b3c4d5e6f";

/**
 * The conversation pipeline as durable workflows, replacing the five-phase
 * Dramatiq saga and the crons that repaired it. Each side effect is a step whose result
 * DBOS checkpoints; after a crash a run resumes at its first unfinished step on any
 * worker. The steps and why each is safe to run twice are in README.md.
 */
export function pipelineWorkflows(d: PipelineDeps, retry: RetryPolicy = RETRIES) {
  return {
    /** conversations.chunk: load, convert and split, transcribe each piece, hand over. */
    async chunk(p: {
      chunkId: string;
      usePiiRedaction: boolean;
      typed?: boolean | undefined;
    }): Promise<void> {
      const typed = p.typed === true;
      const loaded = await step("load", () => loadChunk(d, p.chunkId, typed), retry.db);
      const conversationId = loaded.conversationId;
      if (!conversationId) return;
      // The job names only its chunk: its calls are billed to the conversation the load
      // found, a checkpoint, so a recovered run gets the same one.
      await withPayer({ ref: "conversation", id: conversationId }, async () => {
        // Chunks whose step ran out of attempts, closed with the hand-over below.
        const failed: string[] = [];
        if (!loaded.skip && typed) {
          try {
            await step(
              "redact",
              () =>
                redactTypedChunk(d, p.chunkId, {
                  usePiiRedaction: p.usePiiRedaction,
                  anonymize: loaded.anonymize,
                }),
              retry.transcribe,
            );
          } catch {
            // Out of retries: the chunk counts as done and holds no text: the raw text is
            // cleared with its error, never kept.
            failed.push(p.chunkId);
          }
        } else if (!loaded.skip) {
          let pieces: string[] = [];
          try {
            pieces = await step("prepare", () => prepareChunk(d, p.chunkId), retry.media);
          } catch (err) {
            // Out of retries. The Python left such a chunk pending forever, which kept its
            // conversation from ever finalizing; marking it lets the rest go through.
            const message = (err as Error).message;
            await step(
              "prepare-failed",
              () => updateChunk(d, p.chunkId, conversationId, { error: message }, false),
              retry.db,
            );
          }
          for (const piece of pieces) {
            try {
              await step(
                "transcribe",
                () =>
                  transcribeLivePiece(d, piece, {
                    usePiiRedaction: p.usePiiRedaction,
                    anonymize: loaded.anonymize,
                  }),
                retry.transcribe,
              );
            } catch {
              // Out of retries: the chunk's error is what makes it count as done.
              failed.push(piece);
            }
          }
        }
        // Inside the hand-over step, so the step order of runs already under way is unchanged.
        await step(
          "hand-over",
          async () => {
            for (const id of failed) await closeChunk(d, id);
            return handOver(d, conversationId);
          },
          retry.db,
        );
      });
    },

    /** conversations.chunk-alone: one held live piece, then hand over. */
    async alone(p: {
      chunkId: string;
      usePiiRedaction: boolean;
      stale?: boolean | undefined;
    }): Promise<void> {
      const loaded = await step("load", () => loadChunk(d, p.chunkId), retry.db);
      const conversationId = loaded.conversationId;
      if (!conversationId) return;
      await withPayer({ ref: "conversation", id: conversationId }, async () => {
        let failed = false;
        if (!loaded.skip) {
          try {
            await step(
              "transcribe",
              () =>
                transcribeUnpaired(d, p.chunkId, {
                  usePiiRedaction: p.usePiiRedaction,
                  anonymize: loaded.anonymize,
                  stale: p.stale === true,
                }),
              retry.transcribe,
            );
          } catch {
            // Out of retries: closed with the hand-over below, as in a chunk run, so a
            // failure that could not be saved on the chunk still lets the recording finish.
            failed = true;
          }
        }
        await step(
          "hand-over",
          async () => {
            if (failed) await closeChunk(d, p.chunkId);
            return handOver(d, conversationId);
          },
          retry.db,
        );
      });
    },

    /** conversations.finish: claim, stamp the cap, hand over. */
    async finish(p: { conversationId: string }): Promise<void> {
      const claimed = await step("claim", () => claimFinish(d, p.conversationId), retry.db);
      if (!claimed) return;
      await step("stamp-over-cap", () => stampOverCap(d, p.conversationId), retry.db);
      // Inside the hand-over step, so runs in flight across a deploy replay the same step order.
      await step(
        "hand-over",
        async () => {
          await releaseHeld(d, p.conversationId);
          return handOver(d, p.conversationId);
        },
        retry.db,
      );
    },

    /** conversations.hand-over: after a chunk was removed. */
    async handOver(p: { conversationId: string }): Promise<void> {
      await step("hand-over", () => handOver(d, p.conversationId), retry.db);
    },

    /** conversations.finalize: claim (and the transcribed webhook), merge, summarise, count, measure. */
    async finalize(p: { conversationId: string }, runId: string): Promise<void> {
      const projectId = await step(
        "claim",
        () => claimFinalize(d, p.conversationId, runId),
        retry.db,
      );
      if (!projectId) return;
      const run = Bun.randomUUIDv5(runId, RUN_NAMESPACE);
      try {
        await step("merge", () => mergeAudio(d, p.conversationId, run), retry.media);
      } catch (err) {
        // The merged file is also built on demand when a host plays the conversation.
        d.logger.warn(
          { conversationId: p.conversationId, err: (err as Error).message },
          "merge gave up",
        );
      }
      await summarizeWithWebhook(d, p.conversationId, retry, true);
      await step("token-count", () => warmTokenCount(d, p.conversationId), retry.db);
      // Last, so runs recorded before this step existed resume on the same step order.
      try {
        await step("measure", () => measureDuration(d, p.conversationId), retry.media);
      } catch (err) {
        d.logger.warn(
          { conversationId: p.conversationId, err: (err as Error).message },
          "measure gave up",
        );
      }
    },

    /**
     * conversations.final-transcript: merge, cut at pauses, transcribe each piece, keep the
     * result beside the chunks and, when it is the record, summarise from it. Any failure
     * leaves the live text as the transcript.
     */
    async finalTranscript(p: {
      conversationId: string;
      provider: "gemini" | "whisper";
      record: boolean;
      hash: string;
    }): Promise<void> {
      const final = d.final;
      if (!final) return;
      const transcriber = final.transcribers[p.provider];
      let wrote = false;
      try {
        // An upload whose first reading is kept: its own sentences, moved to their place in
        // the merged file; nothing is sent to the speech model again. When the first reading
        // cannot give the times, the recording is read again as for a recorded conversation.
        const kind = await step(
          "final-kind",
          async () => {
            const conv = await conversationStore(d.db).conversation(p.conversationId);
            const treatment = finalTreatment(final, conv?.source);
            return {
              treatment,
              // The first reading's sentences are Whisper's: only a Whisper run keeps them.
              firstPass:
                treatment === "first-pass" && p.provider === "whisper"
                  ? await planFromFirstPass(d, p.conversationId, p.hash)
                  : null,
            };
          },
          retry.media,
        );
        if (kind.treatment === "none") return;
        let plan: FinalPlan | null = kind.firstPass?.plan ?? null;
        let parts: FinalPart[] = kind.firstPass ? [...kind.firstPass.parts] : [];
        if (!plan) {
          if (!transcriber) return;
          plan = await step(
            "final-plan",
            () => planFinal(d, p.conversationId, p.hash, transcriber),
            retry.media,
          );
          if (!plan) return;
        }
        const ctx = await step(
          "final-context",
          () => loadFinalContext(d, p.conversationId),
          retry.db,
        );
        if (!kind.firstPass) {
          parts = [];
          for (const piece of (plan as FinalPlan).pieces)
            parts.push(
              await step(
                "final-transcribe",
                () =>
                  transcribeFinalPiece(
                    d,
                    piece,
                    transcriber as NonNullable<typeof transcriber>,
                    ctx,
                  ),
                retry.transcribe,
              ),
            );
        }
        const done = plan as FinalPlan;
        // The text pass, then redaction, each once over the whole transcript. A failed text
        // pass leaves Whisper's words; redaction that fails stops the run, since an anonymised
        // conversation must never show text that was not redacted.
        const edited = await step(
          "final-edit",
          () => editFinal(final, p.provider, parts, ctx),
          retry.llm,
        );
        const assembled = ctx.anonymized
          ? {
              sentences: [],
              text: await step(
                "final-redact",
                () => redactFinal(final, edited.sentences, ctx),
                retry.llm,
              ),
              edit: edited.edit,
              raw: null,
            }
          : {
              sentences: edited.sentences,
              text: edited.sentences.map((s) => s.text).join(" "),
              edit: edited.edit,
              raw: edited.raw,
            };
        wrote = await step(
          "final-store",
          () =>
            storeFinal(
              d,
              p.conversationId,
              p.hash,
              p.provider,
              p.record,
              done,
              parts,
              assembled,
              final.profile,
            ),
          retry.db,
        );
        if (wrote && p.record) await summarizeWithWebhook(d, p.conversationId, retry, true, false);
      } catch (err) {
        d.logger.warn(
          {
            conversationId: p.conversationId,
            provider: p.provider,
            err: (err as Error).message,
            signal: "conversation.final_transcript_gave_up",
          },
          "final transcript gave up; the live text stays",
        );
      } finally {
        if (!wrote && p.record)
          await step(
            "final-gave-up",
            () => markFinalGaveUp(d, p.conversationId, p.hash),
            retry.db,
          ).catch(() => undefined);
      }
    },

    /** conversations.summarize: the catch-up for a summary that failed or was locked. */
    async summarize(p: { conversationId: string }): Promise<void> {
      await summarizeWithWebhook(d, p.conversationId, retry);
    },
  };
}

async function summarizeWithWebhook(
  d: PipelineDeps,
  conversationId: string,
  retry: RetryPolicy,
  fresh = false,
  announce = true,
) {
  let wrote = false;
  try {
    wrote = await step("summarize", () => summarize(d, conversationId, { fresh }), retry.llm);
  } catch (err) {
    // The summary catch-up picks it up again in five minutes.
    d.logger.warn({ conversationId, err: (err as Error).message }, "summary gave up");
  }
  if (wrote && announce)
    await step("summarized-webhook", () => summarizedWebhook(d, conversationId), retry.db);
}
