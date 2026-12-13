import { DrizzleAccessStore } from "@dembrane/access";
import { accountRoutes } from "@dembrane/account";
import {
  accountsRoutes,
  demoDeckHook,
  demoProspectHook,
  httpFetchText,
  onboardingSignals,
  queueJobs,
} from "@dembrane/accounts";
import { agentAccessRoutes } from "@dembrane/agent-access";
import { agenticRoutes } from "@dembrane/agentic";
import { aiProviderRoutes } from "@dembrane/ai-providers";
import { analysisRoutes, analysisRuntime, clientOf } from "@dembrane/analysis";
import { posthogCapture } from "@dembrane/analytics";
import { AUTH_CLIENT_IP_HEADER } from "@dembrane/auth";
import { billingRoutes, mollieWebhookRoutes } from "@dembrane/billing";
import { canvasRoutes } from "@dembrane/canvas";
import { chatRoutes } from "@dembrane/chats";
import {
  AudioUrls,
  type ConversationsDeps,
  conversationRoutes,
  PARTICIPANT_TOKEN_HEADER,
  ParticipantTokens,
} from "@dembrane/conversations";
import { reportAttachmentRoutes, responseRoutes } from "@dembrane/feedback";
import {
  canGround,
  completerConfigOf,
  embedderConfigOf,
  embeddingLocationOf,
  embeddingModelOf,
  improves,
  profileOf,
  providerModelsOf,
  routingPolicyOf,
  searchGroundingOn,
  vertexCompleter,
  vertexEmbedder,
} from "@dembrane/llm";
import { broadcastMailerFromSettings, StreamRouterMailer } from "@dembrane/mail";
import { MapStore, mapRoutes } from "@dembrane/map";
import { notificationRoutes } from "@dembrane/notifications";
import {
  analysisDeck,
  draftDeckRoutes,
  popcornDemoRoutes,
  popcornDeps,
  popcornFlags,
  popcornProjectNudge,
  popcornRoutes,
  publicRoutes,
  queueDispatch,
} from "@dembrane/popcorn";
import { analysisMapStore, presentRoutes, publicAudienceMap } from "@dembrane/present";
import { environmentName, pricingRoutes } from "@dembrane/pricing";
import { projectRoutes, projectSetupRoutes } from "@dembrane/projects";
import { sharedHub } from "@dembrane/realtime";
import { reportRoutes } from "@dembrane/reports";
import {
  communicationsSecrets,
  createStaffAccessMatrixRoutes,
  createStaffAutomationsRoutes,
  createStaffBillingLedgerRoutes,
  createStaffCommunicationsRoutes,
  createStaffGovernanceRoutes,
  createStaffGtmRoutes,
  createStaffMembersRoutes,
  createStaffOverviewTriageRoutes,
  createStaffPartnersRoutes,
  createStaffViewsRoutes,
  privacyRoutes,
  staffRoutes,
  supportAccessOf,
  suppressionHmacKey,
} from "@dembrane/staff";
import { statsRoutes } from "@dembrane/stats";
import { FilesystemStorage, localStorageHandler } from "@dembrane/storage";
import {
  limitedAgentTicket,
  type ReplyEmail,
  staffProposalTicket,
  supportRoutes,
} from "@dembrane/support";
import { confirmOrgName, queueSink, tenancyRoutes } from "@dembrane/tenancy";
import { trainingRoutes } from "@dembrane/training";
import { verifyRoutes } from "@dembrane/verify";
import { enqueueSamMessage, webhookRoutes } from "@dembrane/webhooks";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import type { Deps, Env } from "./deps";
import { installAccountConfirmation } from "./middleware/account-confirmation";
import { clientAddress } from "./middleware/client-ip";
import { correlation } from "./middleware/correlation";
import { notFound, onError } from "./middleware/errors";
import { payerMiddleware } from "./middleware/payer";
import { session } from "./middleware/session";
import { installStaffGuard, limitedStaffAudit } from "./middleware/staff-guard";
import { systemRoutes } from "./routes/system";

const EMAIL_CODE_LIMIT = { name: "email_code", capacity: 1, windowSeconds: 60 };

/** Pure composition: no I/O at build time, so tests call app.request() with fake deps. */
/**
 * Whether setup suggestions may look the host's organisation up with search: off unless
 * PROJECT_SETUP_WEB_SEARCH is on, and never where the provider cannot ground (not vertex,
 * or LLM_SEARCH_GROUNDING off). On, the project name and the start of the description go
 * to the search provider.
 */
export const projectSetupWebSearch = (config: Deps["config"], routed = false): boolean =>
  config.projects.setupWebSearch &&
  (routed ? config.llm.searchGrounding : searchGroundingOn(config.llm));

export function buildApp(options: Deps) {
  const deps: Deps = { ...options, staffAudit: limitedStaffAudit(options) };
  const app = new Hono<Env>();
  app.use(correlation(deps));
  app.use(payerMiddleware());
  app.use(clientAddress(deps));
  // The local file routes stand in for the buckets, whose URLs the dashboard and portal load
  // from their own origin (an <audio src>), so those may be read by the rest of the site.
  const localStorePaths = [deps.files, deps.audio].flatMap((s) =>
    s instanceof FilesystemStorage ? [s.routePath] : [],
  );
  const headers = secureHeaders();
  const localStoreHeaders = secureHeaders({ crossOriginResourcePolicy: "same-site" });
  app.use((c, next) =>
    localStorePaths.some((p) => c.req.path === p || c.req.path.startsWith(`${p}/`))
      ? localStoreHeaders(c, next)
      : headers(c, next),
  );
  app.use(
    "/api/*",
    cors({
      origin: [deps.config.http.dashboardUrl, deps.config.http.portalUrl],
      credentials: true,
      // The portal reads its participant token from initiate's response. The login page
      // reads how long a rate-limited sign-in must wait: Better Auth sends X-Retry-After.
      exposeHeaders: ["x-request-id", PARTICIPANT_TOKEN_HEADER, "X-Retry-After", "Retry-After"],
    }),
  );
  // One emailed code per address a minute, checked here: Better Auth replaces the stored code
  // before its send hook runs, so a refusal there would void the code already in the inbox.
  app.post("/api/auth/email-otp/send-verification-otp", async (c, next) => {
    const body = (await c.req.raw
      .clone()
      .json()
      .catch(() => ({}))) as { email?: unknown };
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    await deps.limiter.check(EMAIL_CODE_LIMIT, email);
    await next();
  });
  // Sign-in keys its rate limits on the address the API resolved, never on a header the
  // caller sent.
  app.on(["GET", "POST"], "/api/auth/*", (c) => {
    const headers = new Headers(c.req.raw.headers);
    headers.set(AUTH_CLIENT_IP_HEADER, c.get("clientIp"));
    return deps.auth.handler(new Request(c.req.raw, { headers }));
  });
  app.use("/api/*", session(deps));
  installStaffGuard(app, deps);
  installAccountConfirmation(app, deps);
  // Account events, project webhooks and MCP tool requests take sam's inbox only when it is
  // set and SAM_INBOX_SCOPE is all; support requests go there from the worker either way.
  const inboxAll = Boolean(deps.config.samInbox.url) && deps.config.samInbox.scope === "all";
  const accounts = {
    db: deps.db,
    access: deps.access,
    staffAudit: deps.staffAudit,
    jobs: queueJobs(deps.queue),
    files: deps.files,
    logger: deps.logger,
    limiter: deps.limiter,
    now: () => new Date(),
    fetchText: deps.fetchText ?? httpFetchText,
    capture: posthogCapture(deps.config.http.dashboardUrl, deps.logger),
    settings: {
      dashboardUrl: deps.config.http.dashboardUrl,
      company: {
        name: "dembrane B.V.",
        address: deps.config.accounts.companyAddress,
        vat: deps.config.accounts.companyVat,
        kvk: deps.config.accounts.companyKvk,
        iban: deps.config.accounts.bankIban,
        bic: deps.config.accounts.bankBic,
        accountName: deps.config.accounts.bankAccountName,
      },
      signatory: deps.config.accounts.signatoryEmail
        ? {
            email: deps.config.accounts.signatoryEmail,
            name: deps.config.accounts.signatoryName ?? null,
            role: deps.config.accounts.signatoryRole ?? null,
          }
        : null,
      eventsEnabled: Boolean(deps.config.accounts.eventsUrl),
      slackEnabled: Boolean(deps.config.accounts.slackWebhookUrl),
      // The config check sets SAM_INBOX_* together, so the URL stands for all three.
      samInbox: inboxAll,
      offerMessages: deps.config.accounts.offerMessages,
      ticketContent: deps.config.support.forwardContent,
      supportDefaultAssigneeEmail: deps.config.support.defaultAssigneeEmail ?? null,
      reminderIntervalDays: deps.config.accounts.reminderIntervalDays,
      inviteSecret: deps.config.account.inviteHashSecret,
      demo: {
        portalUrl: deps.config.http.portalUrl,
        apiUrl: deps.config.http.publicUrl,
        workspaceId: deps.config.accounts.demoWorkspaceId ?? null,
      },
    },
  };
  // Customer accounts hear when a prospect takes an onboarding step elsewhere in the product.
  const onboarding = onboardingSignals(accounts);
  app.route("/", systemRoutes(deps));
  app.route("/", accountRoutes(deps));
  app.route(
    "/",
    projectRoutes({
      ...deps,
      onProjectOpened: onboarding.projectOpened,
      onProjectCreated: onboarding.projectCreated,
      participantEmail: deps.config.projects.participantEmail,
      renameOrg: confirmOrgName,
    }),
  );
  app.route(
    "/",
    webhookRoutes({
      ...deps,
      deliver: deps.deliverWebhook,
      staffOrgId: deps.config.accounts.staffOrgId,
      allowPrivateTargets: deps.config.webhooks.allowPrivateTargets,
      dashboardUrl: deps.config.http.dashboardUrl,
      samInbox: inboxAll && deps.config.webhooks.enabled,
    }),
  );
  app.route("/", notificationRoutes(deps));
  app.route("/", reportRoutes(deps));
  // One set of model calls for the analysis, map, canvas and popcorn routes.
  const completer =
    deps.ai?.completer ?? vertexCompleter(deps.models, completerConfigOf(deps.config.llm));
  const embedder =
    deps.ai?.embedder ?? vertexEmbedder(deps.models, embedderConfigOf(deps.config.llm));
  app.route(
    "/",
    analysisRoutes({
      ...deps,
      jobs: deps.queue,
      completer,
      embedder,
      enablePresent: deps.config.analysis.enablePresent,
      embeddingModel: embeddingModelOf(deps.config.llm),
      embeddingLocation: embeddingLocationOf(deps.config.llm),
    }),
  );
  app.route(
    "/",
    mapRoutes({
      ...deps,
      jobs: deps.queue,
      completer,
      embedder,
      embeddingModel: embeddingModelOf(deps.config.llm),
      embeddingLocation: embeddingLocationOf(deps.config.llm),
      // Asked per request, for the project in scope: only a project on Google can ground.
      factCheck: deps.ai
        ? async () => deps.ai?.groundingPossible === true && (await canGround(completer))
        : searchGroundingOn(deps.config.llm),
      nodeLimitCeiling: deps.config.analysis.nodeLimitCeiling ?? null,
      edgeLimitCeiling: deps.config.analysis.edgeLimitCeiling ?? null,
      // The room shows the project's groups and follows its popcorn session's channel.
      onGroupChanged: popcornProjectNudge(deps.db, deps.logger),
    }),
  );
  // Setup suggestions while creating a project (ECHO-1043). Web search only where the
  // provider grounds with it, and only when PROJECT_SETUP_WEB_SEARCH turns it on.
  app.route(
    "/",
    projectSetupRoutes({
      db: deps.db,
      access: deps.access,
      completer,
      limiter: deps.limiter,
      logger: deps.logger,
      allowPrivateTargets: deps.config.webhooks.allowPrivateTargets,
      webSearch: projectSetupWebSearch(deps.config, deps.ai !== undefined),
    }),
  );
  app.route(
    "/",
    canvasRoutes({
      ...deps,
      completer,
      canvasEnabled: deps.config.canvas.enabled,
    }),
  );
  app.route(
    "/",
    tenancyRoutes({
      db: deps.db,
      accessStore: new DrizzleAccessStore(deps.db),
      jobs: queueSink(deps.queue),
      dashboardUrl: deps.config.http.dashboardUrl,
      inviteSecret: deps.config.account.inviteHashSecret,
      logos: { objects: deps.files, location: deps.config.files.directusLocation },
      onProjectCreated: onboarding.projectCreated,
    }),
  );
  app.route("/", billingRoutes(deps));
  app.route("/", mollieWebhookRoutes(deps));
  const aiModels = {
    scaleway: providerModelsOf(deps.config.llm, "scaleway"),
    google: providerModelsOf(deps.config.llm, "google"),
  };
  app.route(
    "/",
    staffRoutes({
      ...deps,
      aiModels,
      ...(deps.ai && { aiPolicy: deps.ai.policy }),
      ...(deps.prices && { aiPrices: deps.prices }),
    }),
  );
  app.route(
    "/",
    aiProviderRoutes({
      db: deps.db,
      access: deps.access,
      policy: deps.ai?.policy ?? routingPolicyOf(deps.config.llm),
      models: aiModels,
      ...(deps.prices && { prices: deps.prices }),
      now: () => new Date(),
    }),
  );
  app.route("/", createStaffViewsRoutes(deps));
  app.route("/", createStaffOverviewTriageRoutes(deps));
  app.route("/", createStaffBillingLedgerRoutes(deps));
  app.route("/", createStaffPartnersRoutes(deps));
  app.route("/", createStaffGtmRoutes({ ...deps, signalSecret: deps.config.mail.gtmSignalSecret }));
  app.route("/", createStaffGovernanceRoutes({ ...deps, support: supportAccessOf(deps) }));
  // Who holds which staff policy (what the principal lookup enforces), access reviews and
  // the company stack.
  app.route("/", createStaffAccessMatrixRoutes(deps));
  app.route("/", createStaffMembersRoutes(deps));
  // Announcement emails and automated flows. A product or marketing email leaves on the
  // broadcast sender (BROADCAST_MAIL_PROVIDER, BROADCAST_EMAIL_FROM) and never on the
  // transactional one; outside local and test, a deployment without a broadcast sender sends
  // only service notices. Without the email secrets every route answers 503.
  const localMail = deps.config.app.env === "local" || deps.config.app.env === "test";
  const emailSecrets = communicationsSecrets(deps.config.app.env, {
    suppressionHmacKey: deps.config.mail.suppressionHmacKey,
    unsubscribeSecret: deps.config.mail.unsubscribeSecret,
    webhookSecret: deps.config.mail.webhookSecret,
  });
  const broadcastMailer = broadcastMailerFromSettings(deps.config.mail, undefined, deps.logger);
  if (deps.config.mail.broadcastProvider !== "none" && !broadcastMailer)
    deps.logger.warn(
      "broadcast mail not sent: BROADCAST_EMAIL_FROM or a SendGrid key for it is missing",
    );
  const streamMailer = new StreamRouterMailer({
    transactional: deps.mailer,
    broadcast: broadcastMailer,
    allowDevFallback: localMail,
  });
  app.route(
    "/",
    createStaffCommunicationsRoutes({
      db: deps.db,
      staffAudit: deps.staffAudit,
      limiter: deps.limiter,
      mailer: streamMailer,
      secrets: emailSecrets,
      apiPublicUrl: deps.config.http.publicUrl,
      dashboardUrl: deps.config.http.dashboardUrl,
      sendingEnabled: deps.config.mail.sendingEnabled,
      broadcastAvailable: localMail || broadcastMailer !== null,
      queue: deps.queue,
      logger: deps.logger,
    }),
  );
  app.route("/", trainingRoutes(deps));
  app.route("/", reportAttachmentRoutes({ ...deps, storage: deps.files }));
  app.route("/", responseRoutes(deps));
  app.route("/", pricingRoutes({ ...deps, storage: deps.files }));
  app.route("/", statsRoutes(deps));
  // Every ticket opener and reply takes these: emails, sam's Slack note, the default assignee.
  const supportNotices: ReplyEmail = {
    jobs: accounts.jobs,
    dashboardUrl: deps.config.http.dashboardUrl,
    content: deps.config.support.forwardContent,
    defaultAssigneeEmail: deps.config.support.defaultAssigneeEmail ?? null,
    toSam: deps.config.samInbox.url ? (tx, m) => enqueueSamMessage(accounts.jobs, m, { tx }) : null,
  };
  app.route(
    "/",
    supportRoutes({
      ...deps,
      completer,
      now: () => new Date(),
      replyEmail: supportNotices,
      storage: deps.files,
    }),
  );
  // Staff automations: defined in code, written to the database on the first request here.
  // Their email steps run the same engine, mailer and secrets as the communications routes;
  // a proposal to change one opens an internal support ticket.
  app.route(
    "/",
    createStaffAutomationsRoutes({
      db: deps.db,
      staffAudit: deps.staffAudit,
      limiter: deps.limiter,
      services: {
        communications: emailSecrets && {
          db: deps.db,
          mailer: streamMailer,
          secrets: emailSecrets,
          apiPublicUrl: deps.config.http.publicUrl,
          dashboardUrl: deps.config.http.dashboardUrl,
          now: () => new Date(),
          sendingEnabled: deps.config.mail.sendingEnabled,
          logger: deps.logger,
        },
      },
      openProposalTicket: staffProposalTicket(deps.db, supportNotices),
    }),
  );
  const conversations: ConversationsDeps = {
    db: deps.db,
    access: deps.access,
    audio: deps.audio,
    audioUrls: new AudioUrls(
      deps.config.audio.s3Endpoint ?? `${deps.config.http.publicUrl}/_local-audio`,
      deps.config.audio.s3Bucket ?? "local",
    ),
    jobs: deps.queue,
    models: deps.models,
    media: deps.media,
    transcriber: deps.transcriber,
    ...(deps.ai && {
      speech: deps.ai.speech,
      transcriptionProviderFor: deps.ai.transcriptionProviderFor,
    }),
    hub: deps.hub,
    limiter: deps.limiter,
    logger: deps.logger,
    tokens: new ParticipantTokens(
      deps.config.auth.secret,
      deps.config.conversations.participantTokenRequired,
    ),
    settings: {
      participantTokenRequired: deps.config.conversations.participantTokenRequired,
      monitorEnabled: deps.config.conversations.monitorEnabled,
      webhooksEnabled: deps.config.webhooks.enabled,
      dashboardUrl: deps.config.http.dashboardUrl,
      improves: {
        recordings: improves(profileOf(deps.config.llm), false),
        uploads: improves(profileOf(deps.config.llm), true),
      },
    },
    now: () => new Date(),
    capture: posthogCapture(deps.config.http.dashboardUrl, deps.logger),
  };
  app.route("/", conversationRoutes(conversations));
  app.route("/", verifyRoutes(conversations));
  app.route(
    "/",
    privacyRoutes({
      ...deps,
      audioKeyOf: (path) => conversations.audioUrls.keyOf(path),
      // The hash key on its own, not through the email secrets as a set: an erasure leaves
      // the address's hash on the suppression list whether or not unsubscribe links are
      // configured here (MAIL_UNSUBSCRIBE_SECRET), so an erased person is never written to.
      gtmSignalSecret: deps.config.mail.gtmSignalSecret,
      emailHmacKey: suppressionHmacKey(deps.config.app.env, deps.config.mail.suppressionHmacKey),
    }),
  );
  // Local and test only: the stand-in for the buckets' presigned URLs.
  const local = deps.config.app.env === "local" || deps.config.app.env === "test";
  for (const store of [deps.files, deps.audio])
    if (local && store instanceof FilesystemStorage) {
      const handle = localStorageHandler(store, store.routePath);
      // Browsers upload to the presigned URL straight from the dashboard or portal origin.
      const storeCors = cors({
        origin: [deps.config.http.dashboardUrl, deps.config.http.portalUrl],
      });
      app.use(store.routePath, storeCors);
      app.use(`${store.routePath}/*`, storeCors);
      app.all(store.routePath, (c) => handle(c.req.raw));
      app.all(`${store.routePath}/*`, (c) => handle(c.req.raw));
    }
  const capture = posthogCapture(deps.config.http.dashboardUrl, deps.logger);
  const openTicket = limitedAgentTicket(deps.db, deps.limiter, supportNotices);
  app.route("/", chatRoutes({ ...deps, capture }));
  app.route(
    "/",
    agenticRoutes({
      ...deps,
      capture,
      participantEmail: deps.config.projects.participantEmail,
      openTicket,
    }),
  );
  const sql = clientOf(deps.db);
  // Popcorn and Present read the deck and the map from the analysis store, and a deck
  // snapshot they assemble is dispatched through the analysis outbox like any other.
  const analysis = analysisRuntime({
    db: deps.db,
    logger: deps.logger,
    completer,
    embedder,
    jobs: deps.queue,
    config: {
      embeddingModel: embeddingModelOf(deps.config.llm),
      embeddingLocation: embeddingLocationOf(deps.config.llm),
    },
  });
  const popcorn = popcornDeps({
    db: deps.db,
    deck: analysisDeck(analysis.store),
    flags: popcornFlags(deps.config),
    participantBaseUrl: deps.config.http.portalUrl,
    adminBaseUrl: deps.config.http.dashboardUrl,
    showFlow: deps.config.popcorn.showFlow,
    dispatchTick: queueDispatch(deps.queue),
    limiter: deps.limiter,
    logger: deps.logger,
  });
  const hub = () => sharedHub(sql, deps.logger);
  app.route("/", popcornRoutes({ ...popcorn, access: deps.access, hub, capture }));
  const map = analysisMapStore(
    analysis,
    new MapStore(sql),
    {
      nodeLimit: deps.config.analysis.nodeLimitCeiling ?? null,
      edgeLimit: deps.config.analysis.edgeLimitCeiling ?? null,
    },
    deps.db,
  );
  const presentDeps = { ...popcorn, access: deps.access, hub, map };
  app.route("/", presentRoutes(presentDeps));
  app.route("/", publicRoutes({ ...popcorn, hub, audienceMap: publicAudienceMap(presentDeps) }));
  // Before the accounts routes: a demo's draft deck sits under their demo paths.
  app.route("/", draftDeckRoutes({ ...popcorn, hub, open: demoDeckHook(accounts) }));
  app.route(
    "/",
    accountsRoutes({ ...accounts, staffOrgId: deps.config.accounts.staffOrgId ?? null }),
  );
  app.route(
    "/",
    popcornDemoRoutes({
      db: deps.db,
      staffAudit: deps.staffAudit,
      prospect: demoProspectHook(accounts),
      ownUrls: [
        deps.config.http.publicUrl,
        deps.config.http.dashboardUrl,
        deps.config.http.portalUrl,
      ],
    }),
  );
  app.route(
    "/",
    agentAccessRoutes({
      ...deps,
      accessStore: new DrizzleAccessStore(deps.db),
      capture,
      publicUrl: deps.config.http.publicUrl,
      dashboardUrl: deps.config.http.dashboardUrl,
      docsUrl: deps.config.http.docsUrl,
      buildVersion: deps.config.app.release,
      clientSecretKey:
        deps.config.agentAccess.clientSecretKey ?? deps.config.account.inviteHashSecret,
      samInbox: inboxAll
        ? { sink: deps.queue, environment: environmentName(deps.config.http.dashboardUrl) }
        : null,
      openTicket,
    }),
  );
  app.onError(onError);
  app.notFound(notFound);
  return app;
}
