import { purgeRoomActivity, queueJobs } from "@dembrane/accounts";
import { HttpMedia, LocalMedia, mediaAuth } from "@dembrane/audio";
import { createBilling, HttpMollie, UnconfiguredMollie } from "@dembrane/billing";
import { describe, FIXED_CONNECTIONS, loadSections } from "@dembrane/config";
import { AudioUrls, buildSpeechKit, type SpeechRouter, speechKits } from "@dembrane/conversations";
import { bootAssets } from "@dembrane/core";
import { createDb, describeDbFailure, withDatabase } from "@dembrane/db";
import { bootGaps, checkProfileModels, decide, settingsFor } from "@dembrane/llm";
import {
  broadcastMailerFromSettings,
  type Mailer,
  mailerFromSettings,
  missingMailKey,
  StreamRouterMailer,
} from "@dembrane/mail";
import {
  aiRouting,
  type CostAlertSink,
  configuredModels,
  httpText,
  modelCallRecorder,
  modelCallTable,
  priceBook,
  priceStartup,
} from "@dembrane/metering";
import { createLogger, initTracing } from "@dembrane/observability";
import { Queue } from "@dembrane/queue";
import {
  automationsTick,
  communicationsRegistration,
  communicationsSecrets,
  purgeGtmSignals,
} from "@dembrane/staff";
import { FilesystemStorage, requireBucket, S3Storage } from "@dembrane/storage";
import { queueSink } from "@dembrane/tenancy";
import { samInboxAll } from "@dembrane/webhooks";
import { WORKER_ASSETS } from "./assets";
import { registrations } from "./jobs";
import { ticker } from "./ticker";

// Before anything else, and before the configuration that needs secrets: an image that
// lacks a file the worker reads exits here instead of failing jobs. `--check-assets` stops
// after this check, which is how CI proves the image without a database.
bootAssets("echo-worker", loadSections(["assets"]).values.assets.root, WORKER_ASSETS);

// Only what the worker reads: it never serves sign-in, so it is not given the auth secret.
const loaded = loadSections([
  "app",
  "database",
  "observability",
  "llm",
  "webhooks",
  "conversations",
  "http",
  "mail",
  "audio",
  "media",
  "billing",
  "support",
  "analysis",
  "canvas",
  "reports",
  "agentic",
  "accounts",
  "samInbox",
  "samples",
  "files",
  "metering",
  "projects",
]);
const config = loaded.values;
const service = "echo-worker";
const logger = createLogger({
  service,
  release: config.app.release,
  env: config.app.env,
  level: config.observability.logLevel,
  ...(config.observability.gcpProject && { gcpProject: config.observability.gcpProject }),
});
const tracing = initTracing({
  service,
  release: config.app.release,
  env: config.app.env,
  otlpEndpoint: config.observability.otlpEndpoint,
  sampleRatio: config.observability.traceSampleRatio,
});

const databaseUrl = withDatabase(config.database.url, config.database.name);
const queue = new Queue(databaseUrl, logger, tracing.tracer, {
  maxConnections: config.database.queuePoolMax,
  clientConnections: FIXED_CONNECTIONS.workerQueueClient,
  release: config.app.release,
});
const database = createDb({ url: databaseUrl, poolMax: config.database.poolMax });
// Without a sender configured (local, preview) mail is logged, never sent.
const mailer: Mailer = mailerFromSettings(config.mail, undefined, logger) ?? {
  send: async (msg) => {
    logger.warn(
      { tags: msg.tags },
      config.mail.provider === "scaleway"
        ? `mail not sent: no ${missingMailKey(config.mail)}`
        : "mail not sent: no SendGrid key",
    );
    return { provider: "log", messageId: null };
  },
};
const billing = createBilling({
  db: database.db,
  mollie: config.billing.mollieApiKey
    ? new HttpMollie(config.billing.mollieApiKey)
    : new UnconfiguredMollie(),
  mailer,
  logger,
  billingConfig: {
    webhookUrl: config.billing.mollieWebhookUrl ?? null,
    forceReconcileFailure: config.billing.forceReconcileFailure,
    dashboardUrl: config.http.dashboardUrl,
  },
});
// The model groups serve the conversation pipeline (with the audio bucket, ffmpeg from the
// media service in the cloud or in-process locally, and Gemini transcription) and the
// analysis, map, canvas and report jobs, which also embed, and the chat assistant.
// AI prices held in memory; the daily sync job reloads them, a timer every few minutes too.
const prices = priceBook(database.db, logger);
// AI cost alerts: sam's inbox where it takes everything, else only the log; sent once the queue starts.
let markQueueStarted = () => {};
const queueStarted = new Promise<void>((resolve) => {
  markQueueStarted = resolve;
});
const toSam = samInboxAll(config.samInbox, queue);
const costAlerts: CostAlertSink | null =
  toSam &&
  (async (m) => {
    await queueStarted;
    await toSam(m);
  });
// Every model call is metered: one log line at once, one model_call row and its spend per batch.
const metering = modelCallRecorder({
  sink: modelCallTable(database.db),
  logger,
  service,
  prices,
  alerts: costAlerts,
});
// One structured line per request to a speech model: what is sent, how long it took, how it ended.
const logSpeech = (e: object) => logger.info({ signal: "speech.request", ...e }, "speech request");
const modelHooks = {
  onSpeechRequest: logSpeech,
  observe: metering.observe,
  onObserverFault: (err: unknown) =>
    logger.warn({ err }, "model call metering failed; later faults are silent"),
};
// The configuration says which AI providers exist and which is the default; each call then
// goes to the provider its project resolves to (packages/metering/src/routing.ts). A provider
// whose credentials or transcription profile are missing stops the worker here, naming
// what is missing, instead of failing the recordings of an account that was allowed it.
const ai = (() => {
  try {
    const routing = aiRouting({ settings: config.llm, db: database.db, hooks: modelHooks });
    const gaps = bootGaps(config.llm, routing.policy, routing.profileOf);
    if (gaps.length) throw new Error(gaps.join("; "));
    return routing;
  } catch (err) {
    logger.fatal({ signal: "worker.boot_failed" }, (err as Error).message);
    logger.flush();
    process.exit(1);
  }
})();
for (const id of ai.policy.providers) {
  const profile = ai.profileOf(id);
  logger.info({ provider: id, profile: profile.name }, "transcription profile");
  void checkProfileModels(profile, config.llm, (line) =>
    logger.warn({ signal: "transcription.profile_models", profile: profile.name }, line),
  );
}
// One speech kit per provider: its live transcriber, final pass and clean-up. A conversation
// uses the kit of the provider it resolves to at each call (conversations/src/speech.ts).
const { kits: speechKitsByProvider, kitFor } = speechKits({
  providers: ai.policy.providers,
  profileOf: ai.profileOf,
  build: (profile) =>
    buildSpeechKit({
      settings: config.llm,
      profile,
      hooks: modelHooks,
      logger,
      withFinal: true,
      whisperMaxRequestSeconds: config.llm.whisperMaxRequestSeconds,
    }),
});
const speech: SpeechRouter = {
  default: ai.policy.default,
  kits: speechKitsByProvider,
  kitFor,
  decide: (who) => decide(ai.resolver, ai.policy, "transcription", who),
};
const defaultKit = speech.kits[ai.policy.default];
if (!defaultKit) throw new Error("the default provider has no speech kit");
const { models, completer, embedder } = ai.kit;
const audio = config.audio.s3Bucket
  ? new S3Storage({
      endpoint: config.audio.s3Endpoint ?? "",
      bucket: config.audio.s3Bucket,
      region: config.audio.s3Region,
      accessKeyId: config.audio.s3AccessKeyId ?? "",
      secretAccessKey: config.audio.s3SecretAccessKey ?? "",
      prefix: config.audio.s3Prefix,
    })
  : new FilesystemStorage(config.audio.localRoot, config.http.publicUrl, "/_local-audio");
// The API's file bucket: offer PDFs of demos made in echo are written here and served by the API.
const files = config.files.s3Bucket
  ? new S3Storage({
      endpoint: config.files.s3Endpoint ?? "",
      bucket: config.files.s3Bucket,
      region: config.files.s3Region,
      accessKeyId: config.files.s3AccessKeyId ?? "",
      secretAccessKey: config.files.s3SecretAccessKey ?? "",
      prefix: config.files.s3Prefix,
    })
  : new FilesystemStorage(config.files.localRoot, config.http.publicUrl);
// Deployed environments keep files and audio in their buckets; refuse to start otherwise.
requireBucket(config.app.env, files, "Offer PDFs of demos", "FILES_S3_BUCKET");
requireBucket(config.app.env, audio, "Participant audio", "STORAGE_S3_BUCKET");
const local = config.app.env === "local" || config.app.env === "test";
const media = config.media.url
  ? new HttpMedia(config.media.url, {
      timeoutMs: config.media.timeoutSeconds * 1000,
      ...(!local && mediaAuth(config.media.auth, config.media.url)),
    })
  : new LocalMedia();

// Schedules of jobs no release runs any more; feedback.forward-support became support's ticket outbox.
const RETIRED_SCHEDULES = ["feedback.forward-support"];
const regs = registrations({
  logger,
  db: database.db,
  config,
  mailer,
  jobs: queueSink(queue),
  accountsJobs: queueJobs(queue),
  files,
  dashboardUrl: config.http.dashboardUrl,
  billing,
  conversations: {
    db: database.db,
    audio,
    audioUrls: new AudioUrls(
      config.audio.s3Endpoint ?? `${config.http.publicUrl}/_local-audio`,
      config.audio.s3Bucket ?? "local",
    ),
    media,
    transcriber: defaultKit.transcriber,
    liveProvider: defaultKit.liveProvider,
    releaseStuck: config.conversations.releaseStuck,
    pairLivePieces: defaultKit.pairLivePieces,
    ...(defaultKit.requestLimits && { requestLimits: defaultKit.requestLimits }),
    ...(defaultKit.final && { final: defaultKit.final }),
    speech,
    models,
    jobs: queue,
    logger,
    now: () => new Date(),
    webhooks: { enabled: config.webhooks.enabled, dashboardUrl: config.http.dashboardUrl },
  },
  completer,
  embedder,
  models,
  databaseUrl,
  popcorn: { databaseUrl, portalUrl: config.http.portalUrl },
  prices,
});
// A worker that cannot start says why in one line before it exits: Cloud Run restarts it
// either way, and the line (signal worker.boot_failed) is what the person on call reads.
try {
  // The database first, through the same connect() every pool uses, so an unreachable
  // server is named before DBOS's own retries fill the log.
  await database.ping();
  // Jobs start on loaded prices; a first sync and the missing-price check run in the background.
  await priceStartup(
    {
      db: database.db,
      fetchText: httpText,
      logger,
      alerts: costAlerts,
      modelsDevUrl: config.metering.modelsDevUrl,
      ecbUrl: config.metering.ecbRatesUrl,
      vertexLocation: config.llm.vertexLocation,
      now: () => new Date(),
    },
    prices,
    ai.policy.providers.flatMap((id) =>
      configuredModels(settingsFor(config.llm, id), ai.profileOf(id)),
    ),
  );
  // Email campaigns and automated flows run on `@dembrane/queue` (delayed `startAfter` jobs
  // when scheduled/activated plus an hourly reconciliation backstop), replacing the old
  // 60-second polling tick. Product and marketing mail leaves on the broadcast sender only,
  // never on the transactional sender.
  const emailSecrets = communicationsSecrets(config.app.env, {
    suppressionHmacKey: config.mail.suppressionHmacKey,
    unsubscribeSecret: config.mail.unsubscribeSecret,
    webhookSecret: config.mail.webhookSecret,
  });
  const broadcastMailer = broadcastMailerFromSettings(config.mail, undefined, logger);
  if (config.mail.broadcastProvider !== "none" && !broadcastMailer)
    logger.warn(
      "broadcast mail not sent: BROADCAST_EMAIL_FROM or a SendGrid key for it is missing",
    );
  const emailContext = emailSecrets && {
    db: database.db,
    mailer: new StreamRouterMailer({
      transactional: mailer,
      broadcast: broadcastMailer,
      allowDevFallback: local,
    }),
    secrets: emailSecrets,
    apiPublicUrl: config.http.publicUrl,
    dashboardUrl: config.http.dashboardUrl,
    now: () => new Date(),
    sendingEnabled: config.mail.sendingEnabled,
    logger,
  };
  const allRegs = [...regs, communicationsRegistration(emailContext)];

  await queue.start(allRegs.flatMap((r) => r.jobs));
  markQueueStarted();
  for (const r of allRegs) await r.register(queue);
  queue.retireSchedules(RETIRED_SCHEDULES);
  await queue.run();
} catch (err) {
  const db = describeDbFailure(err, databaseUrl);
  if (db)
    logger.fatal(
      { signal: "worker.boot_failed", cause: db.cause, target: db.target, detail: db.detail },
      db.message,
    );
  else logger.fatal({ signal: "worker.boot_failed", err }, "worker failed to start");
  logger.flush();
  process.exit(1);
}
logger.info(
  { jobs: regs.flatMap((r) => r.jobs.map((j) => j.name)), config: describe(loaded) },
  "worker started",
);

// Queue depth is a health signal: logged each minute so a log-based metric can alert on it.
const signals = setInterval(async () => {
  try {
    for (const q of await queue.health())
      logger.info({ signal: "queue.depth", ...q }, "queue health");
  } catch (err) {
    logger.warn({ err }, "queue health unavailable");
  }
}, 60_000);

// Staff automations follow their schedules on a one-minute claim loop: the ones switched on
// and due are claimed under a row lock and run on record.
const emailSecretsForAutomations = communicationsSecrets(config.app.env, {
  suppressionHmacKey: config.mail.suppressionHmacKey,
  unsubscribeSecret: config.mail.unsubscribeSecret,
  webhookSecret: config.mail.webhookSecret,
});
const broadcastMailerForAutomations = broadcastMailerFromSettings(config.mail, undefined, logger);
const automationsEmailContext = emailSecretsForAutomations && {
  db: database.db,
  mailer: new StreamRouterMailer({
    transactional: mailer,
    broadcast: broadcastMailerForAutomations,
    allowDevFallback: local,
  }),
  secrets: emailSecretsForAutomations,
  apiPublicUrl: config.http.publicUrl,
  dashboardUrl: config.http.dashboardUrl,
  now: () => new Date(),
  sendingEnabled: config.mail.sendingEnabled,
  logger,
};
const automations = ticker(
  automationsTick({
    db: database.db,
    services: { communications: automationsEmailContext },
    logger,
  }),
  60_000,
  (err) => logger.warn({ err }, "automations tick failed"),
);

const retention = ticker(
  async () => {
    const now = new Date();
    await Promise.all([purgeGtmSignals(database.db, now), purgeRoomActivity(database.db, now)]);
  },
  3_600_000,
  (err) => logger.warn({ err }, "staff retention failed"),
);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "worker stopping");
  clearInterval(signals);
  // No new pass once the worker stops; one in flight fails into its own log line.
  automations.stop();
  retention.stop();
  // The queue hands this worker's running jobs to the others only after everything here is
  // closed, and the exit follows at once: a step still in flight ends with the process.
  await queue.stop(async () => {
    await metering.flush();
    await Promise.allSettled([database.close(), tracing.shutdown()]);
  });
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
