import { Access, DrizzleAccessStore, DrizzleStaffAudit } from "@dembrane/access";
import { render, sendEmail, subjectOf } from "@dembrane/account";
import { accountsApiJobs, codeSignInGate, invitationGate } from "@dembrane/accounts";
import { writeFirstRows } from "@dembrane/ai-providers";
import { analysisJobs } from "@dembrane/analysis";
import { posthogCapture } from "@dembrane/analytics";
import { HttpMedia, LocalMedia, mediaAuth } from "@dembrane/audio";
import { auditTrail, noteOrgSignIn } from "@dembrane/audit";
import {
  createAuth,
  followSessionPolicyChanges,
  identityAccount,
  type OrgSignInEvent,
} from "@dembrane/auth";
import { billingApiJobs, createBilling, HttpMollie, UnconfiguredMollie } from "@dembrane/billing";
import { canvasApiJobs } from "@dembrane/canvas";
import {
  describe,
  FIXED_CONNECTIONS,
  loadConfig,
  loadSections,
  publicValues,
} from "@dembrane/config";
import {
  buildSpeechKit,
  conversationApiJobs,
  type SpeechRouter,
  speechKits,
} from "@dembrane/conversations";
import { bootAssets, withoutTrailingSlashes } from "@dembrane/core";
import { connect, createDb, withDatabase } from "@dembrane/db";
import { destroyNow } from "@dembrane/destruction";
import { localeOfEmail } from "@dembrane/i18n";
import {
  bootGaps,
  checkProfileModels,
  decide,
  groundingPossible,
  settingsFor,
} from "@dembrane/llm";
import { type Mailer, MemoryMailer, mailerFromSettings, missingMailKey } from "@dembrane/mail";
import { mapJobs } from "@dembrane/map";
import {
  aiRouting,
  configuredModels,
  httpText,
  modelCallRecorder,
  modelCallTable,
  priceBook,
  priceStartup,
} from "@dembrane/metering";
import { Notifier } from "@dembrane/notifications";
import { createLogger, initTracing } from "@dembrane/observability";
import { popcornApiJobs } from "@dembrane/popcorn";
import { projectJobs } from "@dembrane/projects";
import { Queue, workerFreshness } from "@dembrane/queue";
import { PostgresRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hub } from "@dembrane/realtime";
import { samplesApiJobs } from "@dembrane/samples/jobs";
import { FilesystemStorage, requireBucket, S3Storage } from "@dembrane/storage";
import { notifySecretExpired, tenancyApiJobs } from "@dembrane/tenancy";
import { httpDeliver, samInboxAll, webhookJobs } from "@dembrane/webhooks";
import { buildApp } from "./app";
import { API_ASSETS } from "./assets";
import { principalLookup } from "./principals";
import { shutDown } from "./shutdown";
import { signInCallbackOrigin } from "./sign-in-origin";
import { overlapReporter } from "./sign-in-overlap";

// Before anything else, and before the configuration that needs secrets: an image that
// lacks a file the API reads exits here instead of serving 500s.
bootAssets("echo-api", loadSections(["assets"]).values.assets.root, API_ASSETS);

const loaded = loadConfig();
const config = loaded.values;
const service = "echo-api";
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
const database = createDb({ url: databaseUrl, poolMax: config.database.poolMax });

// Auth emails go out inside the request: the person is waiting for the code or the link.
const sender = mailerFromSettings(config.mail, undefined, logger);
const mailer: Mailer = sender ?? new MemoryMailer();
if (!sender) logger.warn(`no ${missingMailKey(config.mail)}: emails are kept in memory, not sent`);

const auth = createAuth({
  db: database.db,
  secret: config.auth.secret,
  baseURL: config.http.publicUrl,
  trustedOrigins: [config.http.dashboardUrl, config.http.portalUrl],
  cookieDomain: config.auth.cookieDomain,
  cookiePrefix: config.auth.cookiePrefix,
  secureCookies: config.app.env !== "local" && config.app.env !== "test",
  google:
    config.auth.googleClientId && config.auth.googleClientSecret
      ? { clientId: config.auth.googleClientId, clientSecret: config.auth.googleClientSecret }
      : undefined,
  // Codes go only to people with an account or a pending invitation (org, workspace, or
  // named to sign a document); anyone else gets the same answer and no email.
  codeSignInAllowed: codeSignInGate({ db: database.db, now: () => new Date() }),
  // Both speak the language the person's dashboard is set to, English for a new account.
  sendCode: async (email, code, purpose) => {
    const language = await localeOfEmail(database.db, email).catch(() => null);
    const mail = { template: "sign_in_code", data: { code } } as const;
    await mailer.send({
      to: email,
      subject: subjectOf(mail, language) as string,
      ...render(mail, language),
      tags: ["sign_in_code", purpose],
    });
  },
  // The link carries the dashboard page the signup named (Directus's verification_url
  // contract), which then confirms the token with Better Auth.
  sendVerification: async (email, url, token) => {
    const page = new URL(url).searchParams.get("callbackURL");
    const link = page ? `${page}${page.includes("?") ? "&" : "?"}token=${token}` : url;
    const language = await localeOfEmail(database.db, email).catch(() => null);
    const mail = { template: "verify_email", data: { verify_url: link } } as const;
    await mailer.send({
      to: email,
      subject: subjectOf(mail, language) as string,
      ...render(mail, language),
      tags: ["verify_email"],
    });
  },
  // Same shape: the dashboard page the request named (origin-checked), with the token.
  sendResetPassword: async (email, url, token) => {
    const page = new URL(url).searchParams.get("callbackURL");
    const link = page ? `${page}${page.includes("?") ? "&" : "?"}token=${token}` : url;
    const language = await localeOfEmail(database.db, email).catch(() => null);
    const mail = { template: "reset_password", data: { reset_url: link } } as const;
    await mailer.send({
      to: email,
      subject: subjectOf(mail, language) as string,
      ...render(mail, language),
      tags: ["reset_password"],
    });
  },
  onResetNotSent: (err) => logger.warn({ err }, "password reset link not sent"),
  defaultDirectusRoleId: null,
  onOverlap: (overlap) => void reportOverlap(overlap),
  orgSignIn: {
    loginURL: `${withoutTrailingSlashes(config.http.dashboardUrl)}/login`,
    callbackOrigin: signInCallbackOrigin(config),
    mayJoin: invitationGate({ db: database.db, now: () => new Date() }),
    onEvent: (event) => onSignInEvent(event),
  },
});

/** What happens beside a Microsoft sign-in. It never fails the sign-in. */
async function onSignInEvent(event: OrgSignInEvent): Promise<void> {
  logger.info({ signal: "auth.org_sign_in", ...event }, "organisation sign-in");
  // A sign-in or a test is on the audit trail of the request it happened in.
  if (event.type !== "secret_expired") return noteOrgSignIn(event);
  await notifySecretExpired(database.db, event.orgId).catch((err: unknown) =>
    logger.warn({ err, orgId: event.orgId }, "secret expiry notice not written"),
  );
}

const reportOverlap = overlapReporter(
  database.db,
  posthogCapture(config.http.dashboardUrl, logger),
  logger,
);

// The API only enqueues: a DBOS client, no executor. Boot does not wait on it, so a
// database that is briefly unreachable does not keep the API from serving; enqueues wait.
const queue = new Queue(databaseUrl, logger, tracing.tracer, {
  maxConnections: FIXED_CONNECTIONS.apiQueueClient,
});
const queueReady = (async () => {
  for (let attempt = 1; ; attempt++) {
    try {
      await queue.start([
        ...projectJobs,
        ...webhookJobs,
        ...tenancyApiJobs,
        ...billingApiJobs,
        destroyNow,
        ...conversationApiJobs,
        ...analysisJobs,
        ...mapJobs,
        ...canvasApiJobs,
        ...popcornApiJobs,
        ...accountsApiJobs,
        ...samplesApiJobs,
        sendEmail,
      ]);
      return;
    } catch (err) {
      logger.warn(
        { err: { message: (err as Error).message }, attempt },
        "queue not ready, retrying",
      );
      await Bun.sleep(Math.min(attempt, 10) * 1000);
    }
  }
})();
const enqueuer = {
  enqueue: (async (def, payload, opts) => {
    await queueReady;
    return queue.enqueue(def, payload, opts);
  }) as Queue["enqueue"],
};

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
requireBucket(config.app.env, files, "Uploads and signed documents", "FILES_S3_BUCKET");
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

// Participant audio: the Python API's STORAGE_S3 bucket; a local directory without one.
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

requireBucket(config.app.env, audio, "Participant audio", "STORAGE_S3_BUCKET");

// The media service when MEDIA_URL is set, authenticated per MEDIA_AUTH; ffmpeg in-process locally.
const media = config.media.url
  ? new HttpMedia(config.media.url, {
      timeoutMs: config.media.timeoutSeconds * 1000,
      ...(config.app.env !== "local" &&
        config.app.env !== "test" &&
        mediaAuth(config.media.auth, config.media.url)),
    })
  : new LocalMedia();

// One LISTEN connection per instance feeds every open live stream.
const listener = connect(databaseUrl, { max: FIXED_CONNECTIONS.apiListener, onnotice: () => {} });
const hub = new Hub(listener, logger);
// An organisation's new time-outs apply here too, whichever process saved them.
followSessionPolicyChanges(database.db, hub);
// postgres.js re-listens after a dropped connection; the first connect is retried here so a
// database that is briefly away at boot does not leave live streams silent until a restart.
void (async () => {
  for (let attempt = 1; ; attempt++) {
    try {
      await hub.start();
      return;
    } catch (err) {
      logger.warn(
        { err: { message: (err as Error).message }, attempt },
        "live events not listening, retrying",
      );
      await Bun.sleep(Math.min(attempt, 10) * 1000);
    }
  }
})();

// AI prices held in memory and reloaded every few minutes; every model call is priced from them.
const prices = priceBook(database.db, logger);
// AI cost alerts go to sam's inbox where it takes everything (production, staging), else only the log.
const costAlerts = samInboxAll(config.samInbox, enqueuer);
// Every model call is metered: one log line at once, one model_call row and its spend per batch.
const metering = modelCallRecorder({
  sink: modelCallTable(database.db),
  logger,
  service,
  prices,
  alerts: costAlerts,
});
// One structured line per request to a speech model, as the worker logs them.
const logSpeech = (e: object) => logger.info({ signal: "speech.request", ...e }, "speech request");
const modelHooks = {
  onSpeechRequest: logSpeech,
  observe: metering.observe,
  onObserverFault: (err: unknown) =>
    logger.warn({ err }, "model call metering failed; later faults are silent"),
};
// The configuration says which AI providers exist and which is the default; each call goes
// to the provider its project resolves to. A provider the deployment lacks credentials or a
// transcription profile for stops the API here, naming what is missing.
const ai = (() => {
  try {
    const routing = aiRouting({ settings: config.llm, db: database.db, hooks: modelHooks });
    const gaps = bootGaps(config.llm, routing.policy, routing.profileOf);
    if (gaps.length) throw new Error(gaps.join("; "));
    return routing;
  } catch (err) {
    logger.fatal({ signal: "api.boot_failed" }, (err as Error).message);
    logger.flush();
    process.exit(1);
  }
})();
for (const id of ai.policy.providers) {
  const profile = ai.profileOf(id);
  void checkProfileModels(profile, config.llm, (line) =>
    logger.warn({ signal: "transcription.profile_models", profile: profile.name }, line),
  );
}
// The API transcribes typed text and short audio with each provider's live model.
const { kits: speechKitsByProvider, kitFor } = speechKits({
  providers: ai.policy.providers,
  profileOf: ai.profileOf,
  build: (profile) =>
    buildSpeechKit({
      settings: config.llm,
      profile,
      hooks: modelHooks,
      logger,
      withFinal: false,
    }),
});
const speech: SpeechRouter = {
  default: ai.policy.default,
  kits: speechKitsByProvider,
  kitFor,
  decide: (who) => decide(ai.resolver, ai.policy, "transcription", who),
  decideAnalysis: (who) => decide(ai.resolver, ai.policy, "analysis", who),
};
const defaultKit = speech.kits[ai.policy.default];
if (!defaultKit) throw new Error("the default provider has no speech kit");
// Serving waits for the prices to load (one read); a first sync and the missing-price check
// run in the background.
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

// Every account's AI change log has its first line once Scaleway is the default.
await writeFirstRows({ db: database.db, policy: ai.policy, now: () => new Date() }).catch((err) =>
  logger.warn({ err, signal: "ai_providers.first_rows" }, "first AI change log lines not written"),
);

const audit = auditTrail(database.db, logger);

const app = buildApp({
  config,
  prices,
  publicConfig: publicValues(loaded),
  logger,
  tracer: tracing.tracer,
  pingDb: database.ping,
  workerFreshness: (release) => workerFreshness(database.client, release),
  auth,
  principalFor: principalLookup(database.db),
  access: new Access(new DrizzleAccessStore(database.db)),
  db: database.db,
  models: ai.kit.models,
  ai: {
    policy: ai.policy,
    completer: ai.kit.completer,
    embedder: ai.kit.embedder,
    speech,
    transcriptionProviderFor: async (projectId) =>
      (await decide(ai.resolver, ai.policy, "transcription", { ref: "project", id: projectId }))
        .provider,
    groundingPossible: groundingPossible(config.llm, ai.policy),
  },
  queue: enqueuer,
  deliverWebhook: httpDeliver({
    enabled: config.webhooks.enabled,
    allowPrivate: config.webhooks.allowPrivateTargets,
  }),
  identity: identityAccount(auth, database.db),
  notifier: new Notifier(database.db, logger),
  limiter: new RateLimiter(new PostgresRateCounter(database.db), undefined, (err, limit) =>
    logger.error(
      {
        err: { message: (err as Error).message },
        limit: limit.name,
        signal: "ratelimit.store_failed",
      },
      "rate limit store failed; request not limited",
    ),
  ),
  jobs: enqueuer,
  files,
  audit,
  staffAudit: new DrizzleStaffAudit(database.db),
  mailer,
  billing,
  siteToken: config.site.apiToken ?? config.support.forwardWebhookToken ?? null,
  audio,
  media,
  transcriber: defaultKit.transcriber,
  hub,
});

// reusePort lets several processes share the port when one instance has more than one core.
const server = Bun.serve({
  port: config.http.port,
  fetch: app.fetch,
  idleTimeout: 255,
  reusePort: true,
});
logger.info({ port: server.port, config: describe(loaded) }, "api started");

// Cloud Run sends SIGTERM and allows 10s: see shutdown.ts for what gets how much of it.
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "shutting down");
  await shutDown(
    {
      drain: () => server.stop(),
      usage: () => metering.flush(),
      audit: (limitMs) => audit.writer.flush(limitMs),
      close: () =>
        Promise.allSettled([
          queue.stop(),
          hub.stop(),
          listener.end(),
          database.close(),
          tracing.shutdown(),
        ]),
    },
    logger,
  );
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
