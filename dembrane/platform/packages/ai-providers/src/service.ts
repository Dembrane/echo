import { type Access, orgRoleHas, type Principal } from "@dembrane/access";
import { aiBudgetFor, allowanceForWorkspace } from "@dembrane/allowance";
import { BadRequestError, ForbiddenError, isUuid, NotFoundError, newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import {
  accountProviders,
  allowedAmong,
  isJob,
  isProviderId,
  JOBS,
  type Job,
  jobOfSlot,
  modelOf,
  ORG_PROVIDER_EVENT,
  type PerJob,
  type PerSlot,
  PROJECT_PROVIDER_EVENT,
  PROVIDERS,
  type ProviderId,
  type RoutingPolicy,
  SLOTS,
  type Slot,
  type StoredAccountProviders,
  serves,
  slotsOf,
} from "@dembrane/llm";
import {
  type ModelCosts,
  modelCosts,
  modelUsage,
  NO_MODEL_COSTS,
  type OutputRatios,
  type PriceBook,
  speechOutputRatios,
} from "@dembrane/metering";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

const refused = (message: string) => new BadRequestError("request.invalid", { message });

const { account_event, app_user, auth_user, org, project, workspace } = schema;

export interface AiProvidersDeps {
  readonly db: Db;
  readonly access: Access;
  /** What the deployment has and its default: the database only chooses among it. */
  readonly policy: RoutingPolicy;
  /** The model ids each provider uses here for each slot, from the deployment's config. */
  readonly models?: ProviderModels;
  /** The AI price book the cost estimates read; without it the estimates are empty. */
  readonly prices?: Pick<PriceBook, "current">;
  readonly now: () => Date;
}

/** The models each provider offers for each slot (transcription, fast, smart) on this deployment. */
export type ProviderModels = Partial<Record<ProviderId, PerSlot<readonly string[]>>>;

const RATIO_TTL_MS = 60 * 60 * 1000;
const ratioCache = new WeakMap<object, { at: number; ratios: Promise<OutputRatios> }>();

/** The speech models' output ratios, read across all accounts at most once an hour per database. */
function outputRatios(db: Db, now: Date): Promise<OutputRatios> {
  const hit = ratioCache.get(db);
  if (hit && now.getTime() - hit.at < RATIO_TTL_MS) return hit.ratios;
  const ratios = speechOutputRatios(db, now).catch((err) => {
    ratioCache.delete(db);
    throw err;
  });
  ratioCache.set(db, { at: now.getTime(), ratios });
  return ratios;
}

/**
 * What each Google model in the catalog would cost this account: per hour of audio and at its
 * last 30 days of use. Empty where the deployment has no prices or no Google catalog. An
 * estimate never stops the page: a failed read leaves it empty.
 */
async function costsOf(
  d: Pick<AiProvidersDeps, "db" | "policy" | "models" | "prices" | "now">,
  orgId: string,
): Promise<ModelCosts> {
  const google = catalogOf(d).google;
  if (!d.prices || !google) return NO_MODEL_COSTS();
  try {
    const now = d.now();
    const [usage, ratios] = await Promise.all([
      modelUsage(d.db, orgId, now),
      outputRatios(d.db, now),
    ]);
    return modelCosts(d.prices.current(), google, ratios, usage, now);
  } catch {
    return NO_MODEL_COSTS();
  }
}

export const ORG_EVENT = ORG_PROVIDER_EVENT;
export const PROJECT_EVENT = PROJECT_PROVIDER_EVENT;

/** The account's setting: what it may use for each job, and what it uses for each. */
export interface Setting {
  readonly enabled: Record<Job, ProviderId[]>;
  readonly defaults: Record<Job, ProviderId>;
}

/** One account setting as the screens read it. */
export interface OrgProviders extends Setting {
  readonly jobs: readonly Job[];
  /**
   * The model each slot runs on the account's default provider for its job: the stored one
   * while the catalog still lists it, else the provider's first. Null where the deployment names
   * no catalog.
   */
  readonly chosen_models: Record<Slot, string | null>;
  /** The providers this deployment has. */
  readonly available: ProviderId[];
  /** The jobs each of them serves. */
  readonly serves: Record<ProviderId, Job[]>;
  readonly models: ProviderModels;
}

/** A provider and one of its models; the model is null where the deployment names none. */
export interface ModelChoice {
  readonly provider: ProviderId;
  readonly model: string | null;
}

/** One line of the account's change log. */
export type HistoryLine = {
  readonly at: string;
  /** Made by dembrane staff: the customer reads "dembrane" instead of a name. */
  readonly staff: boolean;
  readonly by: string | null;
  readonly why: string | null;
} & (
  | { readonly kind: "allowed" | "disallowed"; readonly provider: ProviderId }
  | {
      readonly kind: "changed";
      /** Which model changed: transcription, or the fast or smart tier of analysis. */
      readonly slot: Slot;
      readonly from: ModelChoice;
      readonly to: ModelChoice;
    }
);

const isSetting = (v: unknown): v is Setting => {
  const s = v as Setting | null;
  return (
    typeof s === "object" &&
    s !== null &&
    typeof s.enabled === "object" &&
    s.enabled !== null &&
    typeof s.defaults === "object" &&
    s.defaults !== null &&
    JOBS.every((j) => Array.isArray(s.enabled[j]) && isProviderId(s.defaults[j]))
  );
};

/** What an organisation row holds of the account's setting. */
export interface OrgRow {
  ai_transcription_providers: string[] | null;
  ai_analysis_providers: string[] | null;
  ai_transcription_default: string | null;
  ai_analysis_default: string | null;
  /** Optional so a row read before the model columns existed still describes. */
  ai_transcription_model?: string | null;
  ai_fast_model?: string | null;
  ai_smart_model?: string | null;
}

const orgColumns = {
  ai_transcription_providers: org.ai_transcription_providers,
  ai_analysis_providers: org.ai_analysis_providers,
  ai_transcription_default: org.ai_transcription_default,
  ai_analysis_default: org.ai_analysis_default,
  ai_transcription_model: org.ai_transcription_model,
  ai_fast_model: org.ai_fast_model,
  ai_smart_model: org.ai_smart_model,
};

const storedOf = (row: OrgRow): StoredAccountProviders => ({
  enabled: {
    transcription: row.ai_transcription_providers,
    analysis: row.ai_analysis_providers,
  },
  defaults: {
    transcription: row.ai_transcription_default,
    analysis: row.ai_analysis_default,
  },
});

/** The setting an account has: what it stored, over the deployment's policy. */
export function settingOf(policy: RoutingPolicy, row: OrgRow): Setting {
  const stored = storedOf(row);
  const per = (job: Job) => accountProviders(policy, stored, job);
  const pick = <T>(f: (a: ReturnType<typeof per>) => T): PerJob<T> => ({
    transcription: f(per("transcription")),
    analysis: f(per("analysis")),
  });
  const enabled = pick((a) => (a.enabled.length ? a.enabled : [policy.default]));
  const defaults = pick((a) => a.default ?? policy.default);
  return { enabled: { ...enabled }, defaults: { ...defaults } };
}

/** What the deployment offers: its configured catalog, else the policy's. */
const catalogOf = (d: Pick<AiProvidersDeps, "policy" | "models">): ProviderModels =>
  d.models ?? d.policy.catalog ?? {};

/**
 * The model each slot runs under a setting: the one stored for it while it is the account's
 * default provider's for the slot's job and the catalog lists it, else that provider's first.
 */
const effectiveModels = (
  d: Pick<AiProvidersDeps, "policy" | "models">,
  setting: Setting,
  stored: Readonly<Partial<Record<Slot, string | null | undefined>>>,
): Record<Slot, string | null> => {
  const catalog = { catalog: catalogOf(d) };
  return Object.fromEntries(
    SLOTS.map((slot) => [
      slot,
      modelOf(catalog, setting.defaults[jobOfSlot(slot)], slot, stored[slot]),
    ]),
  ) as Record<Slot, string | null>;
};

const storedModels = (row: OrgRow): Record<Slot, string | null | undefined> => ({
  transcription: row.ai_transcription_model,
  fast: row.ai_fast_model,
  smart: row.ai_smart_model,
});

export function describe(d: Pick<AiProvidersDeps, "policy" | "models">, row: OrgRow): OrgProviders {
  const setting = settingOf(d.policy, row);
  return {
    ...setting,
    chosen_models: effectiveModels(d, setting, storedModels(row)),
    jobs: JOBS,
    available: [...d.policy.providers],
    serves: Object.fromEntries(
      d.policy.providers.map((id) => [id, JOBS.filter((j) => serves(id, j))]),
    ) as Record<ProviderId, Job[]>,
    models: catalogOf(d),
  };
}

async function liveOrg(db: Db, orgId: string, lock = false) {
  const query = db
    .select({ id: org.id, ...orgColumns })
    .from(org)
    .where(and(eq(org.id, orgId), isNull(org.deleted_at)))
    .limit(1);
  const [row] = isUuid(orgId) ? await (lock ? query.for("update") : query) : [];
  if (!row) throw new NotFoundError("organisation.not_found");
  return row;
}

const allowedOf = (s: Setting): ProviderId[] => [...new Set(JOBS.flatMap((job) => s.enabled[job]))];

const MAX_NOTE = 1000;

const textOf = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** The account's change log, newest first, from the events its changes wrote. */
export async function orgHistory(db: Db, orgId: string): Promise<HistoryLine[]> {
  const rows = await db
    .select({
      createdAt: account_event.createdAt,
      actorKind: account_event.actorKind,
      detail: account_event.detail,
      by: sql<
        string | null
      >`nullif(trim(coalesce(${app_user.display_name}, ${auth_user.name})), '')`,
    })
    .from(account_event)
    .leftJoin(auth_user, eq(auth_user.id, account_event.actorUserId))
    .leftJoin(app_user, eq(app_user.directus_user_id, auth_user.id))
    .where(and(eq(account_event.orgId, orgId), eq(account_event.type, ORG_EVENT)))
    .orderBy(desc(account_event.createdAt))
    .limit(500);
  const out: HistoryLine[] = [];
  for (const r of rows) {
    const detail = (r.detail ?? {}) as {
      before?: unknown;
      after?: unknown;
      why?: unknown;
      basis?: Record<string, unknown>;
      models?: { before?: Record<string, unknown>; after?: Record<string, unknown> };
    };
    // A line from before the split names one analysis model, which then led every group: both tiers.
    const modelAt = (side: "before" | "after", slot: Slot) =>
      textOf(
        detail.models?.[side]?.[slot] ??
          (slot === "transcription" ? undefined : detail.models?.[side]?.analysis),
      );
    const { before, after } = detail;
    if (!isSetting(before) || !isSetting(after)) continue;
    const staff = r.actorKind === "staff";
    const line = {
      at: r.createdAt.toISOString(),
      staff,
      by: staff ? null : r.by,
      why: textOf(detail.why),
    };
    for (const slot of SLOTS) {
      const job = jobOfSlot(slot);
      const from = before.defaults[job];
      const to = after.defaults[job];
      const fromModel = modelAt("before", slot);
      const toModel = modelAt("after", slot);
      // A change of model alone, within one provider, is a change too.
      if (from === to && fromModel === toModel) continue;
      out.push({
        ...line,
        kind: "changed",
        slot,
        from: { provider: from, model: fromModel },
        to: { provider: to, model: toModel },
      });
    }
    const had = allowedOf(before);
    const has = allowedOf(after);
    // A provider allowed also says on what basis, each on a line of its own.
    for (const provider of has)
      if (!had.includes(provider)) {
        const said = new Set([line.why, textOf(detail.basis?.[provider])].filter(Boolean));
        out.push({ ...line, why: [...said].join("\n") || null, kind: "allowed", provider });
      }
    for (const provider of had)
      if (!has.includes(provider)) out.push({ ...line, kind: "disallowed", provider });
  }
  return out;
}

const FIRST_WHY = "EU hosting";

/**
 * Starts the change log of every account that has none with "Scaleway allowed", so the page
 * says since when and why. Only where Scaleway is the deployment's default: elsewhere the line
 * would not be true. The id follows from the organisation, so processes starting at once
 * write one line between them. With `orgId` it covers one account made since the last start,
 * dated when that account was made.
 */
export async function writeFirstRows(
  d: Pick<AiProvidersDeps, "db" | "policy" | "now">,
  orgId?: string,
): Promise<void> {
  if (d.policy.default !== "scaleway") return;
  const both = (list: ProviderId[]) => ({ transcription: list, analysis: list });
  const defaults = { transcription: "scaleway", analysis: "scaleway" };
  const detail = JSON.stringify({
    before: { enabled: both([]), defaults },
    after: { enabled: both(["scaleway"]), defaults },
    why: FIRST_WHY,
  });
  // A millisecond early, so a change made in the same instant still reads as the later one.
  const now = new Date(d.now().getTime() - 1).toISOString();
  const at = orgId
    ? sql`least(coalesce(o.created_at, ${now}::timestamptz), ${now}::timestamptz)`
    : sql`${now}::timestamptz`;
  await d.db.execute(sql`
    insert into account_event (id, org_id, actor_kind, type, subject_type, subject_id, detail, created_at)
    select md5(${`${ORG_EVENT}:first:`} || o.id::text)::uuid, o.id, 'staff', ${ORG_EVENT}, 'org', o.id::text,
      ${detail}::json, ${at}
    from org o
    where o.deleted_at is null ${orgId ? sql`and o.id = ${orgId}::uuid` : sql``}
      and not exists (select 1 from account_event e where e.org_id = o.id and e.type = ${ORG_EVENT})
    on conflict (id) do nothing`);
}

/**
 * When the account last asked about each provider, from the questions sent from the AI models
 * page. An ask from before the provider was taken away no longer counts, so it can be asked
 * about again.
 */
async function askedAbout(
  db: Db,
  orgId: string,
  history: readonly HistoryLine[],
): Promise<Partial<Record<ProviderId, string>>> {
  const rows = await db
    .select({ at: account_event.createdAt, detail: account_event.detail })
    .from(account_event)
    .where(and(eq(account_event.orgId, orgId), eq(account_event.type, "ticket.opened")))
    .orderBy(desc(account_event.createdAt));
  const out: Partial<Record<ProviderId, string>> = {};
  for (const r of rows) {
    const provider = (r.detail as { ai_provider?: unknown } | null)?.ai_provider;
    if (!isProviderId(provider) || out[provider]) continue;
    const at = r.at.toISOString();
    if (history.some((h) => h.kind === "disallowed" && h.provider === provider && h.at > at))
      continue;
    out[provider] = at;
  }
  return out;
}

// ── Accounts ────────────────────────────────────────────────────────

/**
 * What anyone in the organisation reads: the setting, its change log and what each Google
 * model would cost the account at its last 30 days of use. Owners and admins may also change
 * it. No spend or budget.
 */
export async function readOrg(d: AiProvidersDeps, who: Principal, orgId: string) {
  const { role } = await d.access.org(who, orgId, "ai:read");
  const row = await liveOrg(d.db, orgId);
  await writeFirstRows(d, orgId);
  const history = await orgHistory(d.db, orgId);
  return {
    ...describe(d, row),
    model_costs: await costsOf(d, orgId),
    can_change: orgRoleHas(role, "org:manage"),
    history,
    asked: await askedAbout(d.db, orgId, history),
  };
}

/**
 * What a person picks: a provider and model for transcription, and a provider with a fast and
 * a smart model for analysis. A model is null to take the provider's first.
 */
export interface JobChoices {
  readonly transcription: { provider: string; model: string | null };
  readonly analysis: { provider: string; fast: string | null; smart: string | null };
}

/** The model of each slot a choice names. */
const modelsOfChoices = (c: JobChoices): Record<Slot, string | null> => ({
  transcription: c.transcription.model,
  fast: c.analysis.fast,
  smart: c.analysis.smart,
});

/** A provider the account may use for the job, running models that provider offers for its slots. */
function checkChoice(
  d: Pick<AiProvidersDeps, "models" | "policy">,
  enabled: Record<Job, ProviderId[]>,
  job: Job,
  provider: string,
  models: Readonly<Record<Slot, string | null>>,
): ProviderId {
  if (!isProviderId(provider) || !enabled[job].includes(provider))
    throw refused(`The account has not enabled ${provider} for ${job}`);
  for (const slot of slotsOf(job)) {
    const model = models[slot];
    const offered = catalogOf(d)[provider]?.[slot] ?? [];
    if (model !== null && !offered.includes(model))
      throw refused(`${provider} does not offer ${model} for ${slot}`);
  }
  return provider;
}

/**
 * An owner or admin picks, for each job, a provider the account may use and one of its models.
 * Read under the organisation's row lock, so staff taking a provider away either finish first
 * (and this refuses) or wait for this to commit.
 */
export async function chooseOrg(
  d: AiProvidersDeps,
  who: Principal,
  orgId: string,
  choices: JobChoices,
  why?: string | null,
) {
  await d.access.org(who, orgId, "org:manage");
  const reason = why?.trim() ?? "";
  if (reason.length > MAX_NOTE) throw refused("Say why in 1000 characters or fewer");
  await d.db.transaction(async (tx) => {
    const db = tx as unknown as Db;
    const row = await liveOrg(db, orgId, true);
    const was = settingOf(d.policy, row);
    const models = modelsOfChoices(choices);
    const defaults = {
      transcription: checkChoice(
        d,
        was.enabled,
        "transcription",
        choices.transcription.provider,
        models,
      ),
      analysis: checkChoice(d, was.enabled, "analysis", choices.analysis.provider, models),
    };
    const next: Setting = { enabled: was.enabled, defaults };
    const before = effectiveModels(d, was, storedModels(row));
    const after = effectiveModels(d, next, models);
    if (
      JOBS.every((job) => was.defaults[job] === defaults[job]) &&
      SLOTS.every((slot) => before[slot] === after[slot])
    )
      return;
    await writeFirstRows({ ...d, db }, orgId);
    await db
      .update(org)
      .set({
        ai_transcription_default: defaults.transcription,
        ai_analysis_default: defaults.analysis,
        ai_transcription_model: models.transcription,
        ai_fast_model: models.fast,
        ai_smart_model: models.smart,
      })
      .where(eq(org.id, orgId));
    await db.insert(account_event).values({
      id: newId(),
      orgId,
      actorKind: "customer",
      actorUserId: who.directusUserId,
      type: ORG_EVENT,
      subjectType: "org",
      subjectId: orgId,
      detail: {
        before: was,
        after: next,
        models: { before, after },
        ...(reason && { why: reason }),
      },
      createdAt: d.now(),
    });
  });
  return readOrg(d, who, orgId);
}

/** Why each allowed provider may be used (a DPA annex, say), as staff last wrote it. */
async function basisOf(db: Db, orgId: string): Promise<Partial<Record<ProviderId, string>>> {
  const [row] = await db
    .select({ detail: account_event.detail })
    .from(account_event)
    .where(
      and(
        eq(account_event.orgId, orgId),
        eq(account_event.type, ORG_EVENT),
        eq(account_event.actorKind, "staff"),
      ),
    )
    .orderBy(desc(account_event.createdAt))
    .limit(1);
  return (row?.detail as { basis?: Partial<Record<ProviderId, string>> } | undefined)?.basis ?? {};
}

/** How much of this month's AI budget the account has used; null where no budget applies. */
async function budgetUsed(db: Db, orgId: string, now: Date): Promise<number | null> {
  const [first] = await db
    .select({ id: workspace.id })
    .from(workspace)
    .where(and(eq(workspace.org_id, orgId), isNull(workspace.deleted_at)))
    .orderBy(desc(workspace.is_default))
    .limit(1);
  const account = first ? await allowanceForWorkspace(db, first.id, now) : null;
  if (!account) return null;
  const budget = await aiBudgetFor(db, account, now);
  return budget.limitMicroEur === null ? null : budget.percentUsed;
}

/** What staff read: the setting, the basis of each allowed provider and the budget used. */
export async function readOrgForStaff(
  d: Pick<AiProvidersDeps, "db" | "policy" | "models" | "prices" | "now">,
  orgId: string,
) {
  const row = await liveOrg(d.db, orgId);
  const [basis, used] = await Promise.all([basisOf(d.db, orgId), budgetUsed(d.db, orgId, d.now())]);
  return {
    ...describe(d, row),
    model_costs: await costsOf(d, orgId),
    basis,
    ai_budget_percent: used,
  };
}

export interface SetOrgInput {
  /** The providers the account may use. */
  readonly providers: readonly string[];
  /** For each of them, on what basis (a DPA annex, say). */
  readonly basis: Readonly<Record<string, string>>;
  /** The provider and model each job uses: a provider from the list above. */
  readonly defaults: JobChoices;
  readonly why: string;
}

/**
 * Staff set which providers an account may use, on what basis, and what each job uses, and
 * say why. The change and its account_event commit together. A provider taken away also
 * clears the projects that chose it, so giving it back later does not send them there again
 * without a project admin choosing it.
 */
export async function setOrg(
  d: Pick<AiProvidersDeps, "db" | "policy" | "models" | "prices" | "now">,
  staffUserId: string | null,
  orgId: string,
  input: SetOrgInput,
) {
  const wanted = [...new Set(input.providers)];
  const bad = wanted.filter((p) => !isProviderId(p));
  if (bad.length || !wanted.length)
    throw refused(`Not an AI provider: ${bad.join(", ") || "none given"}`);
  const missing = wanted.filter((p) => !d.policy.providers.includes(p as ProviderId));
  if (missing.length) throw refused(`This deployment has no provider ${missing.join(", ")}`);
  const why = input.why.trim();
  if (!why || why.length > MAX_NOTE) throw refused("Say why, in 1000 characters or fewer");
  const allowed = allowedAmong(d.policy, wanted);
  const enabled = {} as Record<Job, ProviderId[]>;
  for (const job of JOBS) {
    enabled[job] = allowed.filter((p) => serves(p, job));
    if (!enabled[job].length) throw refused(`No allowed provider serves ${job}`);
  }
  const models = modelsOfChoices(input.defaults);
  const defaults = {
    transcription: checkChoice(
      d,
      enabled,
      "transcription",
      input.defaults.transcription.provider,
      models,
    ),
    analysis: checkChoice(d, enabled, "analysis", input.defaults.analysis.provider, models),
  };
  const basis: Partial<Record<ProviderId, string>> = {};
  for (const id of allowed) {
    const text = (input.basis[id] ?? "").trim();
    if (text.length > MAX_NOTE) throw refused("A basis has at most 1000 characters");
    if (text) basis[id] = text;
    // Billed on top and outside the default's processor: nobody is given it without a basis.
    else if (PROVIDERS[id].billing === "on_top")
      throw refused(`Say on what basis ${id} is allowed`);
  }
  const next: Setting = { enabled, defaults };

  const done = await d.db.transaction(async (tx) => {
    const db = tx as unknown as Db;
    const row = await liveOrg(db, orgId, true);
    const was = settingOf(d.policy, row);
    await writeFirstRows({ ...d, db }, orgId);
    const removed = (job: Job) => was.enabled[job].filter((p) => !enabled[job].includes(p));
    await db
      .update(org)
      .set({
        ai_transcription_providers: enabled.transcription,
        ai_analysis_providers: enabled.analysis,
        ai_transcription_default: defaults.transcription,
        ai_analysis_default: defaults.analysis,
        ai_transcription_model: models.transcription,
        ai_fast_model: models.fast,
        ai_smart_model: models.smart,
      })
      .where(eq(org.id, orgId));
    const inAccount = db
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.org_id, orgId));
    let reset = 0;
    const gone = { transcription: removed("transcription"), analysis: removed("analysis") };
    const column = {
      transcription: project.ai_transcription_provider,
      analysis: project.ai_analysis_provider,
    } as const;
    // Each cleared choice is written to the account's history as a change to null, in this
    // transaction: the daily provider check reads a project's choice from these events, and a
    // project that later moves to another account carries no event there to say it was cleared.
    for (const job of JOBS) {
      if (!gone[job].length) continue;
      const col = column[job];
      const key = job === "transcription" ? "ai_transcription_provider" : "ai_analysis_provider";
      const chosen = await db
        .select({ id: project.id, before: col })
        .from(project)
        .where(and(inArray(col, gone[job]), inArray(project.workspace_id, inAccount)))
        .for("update");
      if (!chosen.length) continue;
      await db
        .update(project)
        .set({ [key]: null })
        .where(
          inArray(
            project.id,
            chosen.map((c) => c.id),
          ),
        );
      await db.insert(account_event).values(
        chosen.map((c) => ({
          id: newId(),
          orgId,
          actorKind: "staff",
          actorUserId: staffUserId,
          type: PROJECT_EVENT,
          subjectType: "project",
          subjectId: c.id,
          detail: { job, before: c.before, after: null, cause: "provider_removed" },
          createdAt: d.now(),
        })),
      );
      reset += chosen.length;
    }
    await db.insert(account_event).values({
      id: newId(),
      orgId,
      actorKind: "staff",
      actorUserId: staffUserId,
      type: ORG_EVENT,
      subjectType: "org",
      subjectId: orgId,
      detail: {
        before: was,
        after: next,
        models: {
          before: effectiveModels(d, was, storedModels(row)),
          after: effectiveModels(d, next, models),
        },
        basis,
        why,
        projects_reset: reset,
      },
      createdAt: d.now(),
    });
    return {
      ...describe(d, {
        ai_transcription_providers: enabled.transcription,
        ai_analysis_providers: enabled.analysis,
        ai_transcription_default: defaults.transcription,
        ai_analysis_default: defaults.analysis,
        ai_transcription_model: models.transcription,
        ai_fast_model: models.fast,
        ai_smart_model: models.smart,
      }),
      basis,
    };
  });
  return { ...done, model_costs: await costsOf(d, orgId) };
}

// ── Projects ────────────────────────────────────────────────────────

/** What a project admin sees of one job's choice: the options the account enabled, and where the project is now. */
export interface JobChoice {
  /** What the account has enabled for the job; the field is shown only when there are two or more. */
  readonly options: ProviderId[];
  readonly account_default: ProviderId;
  /** The project's own choice; null follows the account default. */
  readonly current: ProviderId | null;
  readonly effective: ProviderId;
}

export interface ProjectProviders {
  readonly jobs: Record<Job, JobChoice>;
  readonly can_change: boolean;
  readonly models: ProviderModels;
}

type ProjectContext = Awaited<ReturnType<typeof projectContext>>;

async function projectContext(db: Db, projectId: string) {
  const [row] = isUuid(projectId)
    ? await db
        .select({
          id: project.id,
          ai_transcription_provider: project.ai_transcription_provider,
          ai_analysis_provider: project.ai_analysis_provider,
          workspace_id: project.workspace_id,
          org_id: workspace.org_id,
          ...orgColumns,
        })
        .from(project)
        .innerJoin(workspace, eq(workspace.id, project.workspace_id))
        .innerJoin(org, eq(org.id, workspace.org_id))
        .where(and(eq(project.id, projectId), isNull(project.deleted_at)))
        .limit(1)
    : [];
  if (!row) throw new NotFoundError("project.not_found");
  return row;
}

const choiceOf = (row: ProjectContext, job: Job) =>
  job === "transcription" ? row.ai_transcription_provider : row.ai_analysis_provider;

function projectView(
  d: Pick<AiProvidersDeps, "policy" | "models">,
  row: ProjectContext,
  canChange: boolean,
): ProjectProviders {
  const account = settingOf(d.policy, row);
  const jobs = {} as Record<Job, JobChoice>;
  for (const job of JOBS) {
    const own = allowedAmong(d.policy, [choiceOf(row, job)])[0];
    const current = own && account.enabled[job].includes(own) ? own : null;
    jobs[job] = {
      options: account.enabled[job],
      account_default: account.defaults[job],
      current,
      effective: current ?? account.defaults[job],
    };
  }
  return { jobs, can_change: canChange, models: catalogOf(d) };
}

export async function readProject(d: AiProvidersDeps, who: Principal, projectId: string) {
  await d.access.project(who, projectId, "project:read");
  const row = await projectContext(d.db, projectId);
  let canChange = true;
  try {
    await d.access.project(who, projectId, "settings:manage");
  } catch (err) {
    if (!(err instanceof ForbiddenError)) throw err;
    canChange = false;
  }
  return projectView(d, row, canChange);
}

/**
 * A project admin picks, for one job, among what the account has enabled for it, or null to
 * follow the account's default. Going back to Scaleway applies to the project's very next call.
 */
export async function setProject(
  d: AiProvidersDeps,
  who: Principal,
  projectId: string,
  job: string,
  provider: string | null,
) {
  await d.access.project(who, projectId, "settings:manage");
  if (!isJob(job)) throw refused(`Not a job: ${job}`);
  if (provider !== null && !isProviderId(provider))
    throw refused(`Not an AI provider: ${provider}`);
  const done = await d.db.transaction(async (tx) => {
    const db = tx as unknown as Db;
    const context = await projectContext(db, projectId);
    // The setting is read under the organisation's row lock, so staff taking Google away
    // either finish first (and this refuses) or wait for this to commit (and then clear the project).
    const [locked] = await db
      .select(orgColumns)
      .from(org)
      .where(eq(org.id, context.org_id))
      .for("update");
    const row = { ...context, ...(locked ?? {}) };
    const account = settingOf(d.policy, row);
    if (provider !== null && !account.enabled[job].includes(provider as ProviderId))
      throw refused(`The account has not enabled ${provider} for ${job}`);
    const before = projectView(d, row, true).jobs[job].current;
    if (before !== provider) {
      await db
        .update(project)
        .set(
          job === "transcription"
            ? { ai_transcription_provider: provider }
            : { ai_analysis_provider: provider },
        )
        .where(eq(project.id, projectId));
      await db.insert(account_event).values({
        id: newId(),
        orgId: row.org_id,
        actorKind: "customer",
        actorUserId: who.directusUserId,
        type: PROJECT_EVENT,
        subjectType: "project",
        subjectId: projectId,
        detail: { job, before, after: provider },
        createdAt: d.now(),
      });
    }
    return {
      ...row,
      ...(job === "transcription"
        ? { ai_transcription_provider: provider }
        : { ai_analysis_provider: provider }),
    };
  });
  return projectView(d, done, true);
}
