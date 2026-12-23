import {
  type AccessStore,
  DrizzleAccessStore,
  endSupportApprovals,
  hasStaffPolicy,
  heldForDemo,
  requireStaff,
  type StaffAudit,
  type StaffPolicy,
  TIERS,
} from "@dembrane/access";
import { type ProviderModels, readOrgForStaff, setOrg } from "@dembrane/ai-providers";
import {
  accountWorkspaceIds,
  allowanceForWorkspace,
  freeLimitRows,
  freeLimits,
  LIMIT_KEYS,
  type LimitKey,
  type Meter,
  monthStart,
  setFreeLimit,
  usedThisPeriod,
} from "@dembrane/allowance";
import {
  type Billing,
  BillingError,
  dashboardUrl as molliePaymentDashboardUrl,
  pyIso,
  str,
  TIER_CAPACITIES,
} from "@dembrane/billing";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  isUuid,
  NotFoundError,
  newId,
  UnavailableError,
} from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import {
  type Ctx,
  type Env,
  requireOrigin,
  requireUser,
  riskGuard,
  typedName,
  v,
} from "@dembrane/http";
import { directusTime } from "@dembrane/legacy-shape";
import { type RoutingPolicy, routingPolicyOf } from "@dembrane/llm";
import type { Mailer } from "@dembrane/mail";
import type { PriceBook } from "@dembrane/metering";
import type { Logger } from "@dembrane/observability";
import { inArray } from "drizzle-orm";
import { Hono } from "hono";
import { aiCosts } from "./ai-costs";
import { atRisk, billingRollup } from "./rollup";
import { cancelPendingTasks, SUPPORT_TASKS, scheduleTask } from "./scheduled";
import { staffStorage } from "./storage";
import { EVENTS, membershipExpired, REQUEST_TTL_MS, SupportAccess } from "./support";

export interface StaffRouteDeps {
  readonly db: Db;
  readonly staffAudit: StaffAudit;
  readonly billing: Billing;
  readonly mailer: Mailer;
  readonly logger: Logger;
  readonly config: { readonly http: { readonly dashboardUrl: string } };
  readonly clock?: () => Date;
  /**
   * Organisations' Microsoft sign-in, which tenancy owns. Without it, stop-requiring
   * answers 503.
   */
  readonly signIn?: {
    /** False when the organisation has no sign-in connection. */
    stopRequiring(orgId: string, now: Date): Promise<boolean>;
  };
  /** Two-step sign-in, which tenancy owns. Without it, the reset answers 503. */
  readonly twoStep?: {
    /** The sign-in accounts the deployment names to reset someone's two-step. */
    readonly namedToReset: readonly string[];
    find(email: string): Promise<SupportPerson | null>;
    /** Whether the code a sign-in gave at `givenAt` still counts for this account. */
    passedCode(accountId: string, givenAt: Date | null): Promise<boolean>;
    /** Whether this sign-in account finished setting two-step up less than `days` ago. */
    setUpRecently(accountId: string, days: number, now: Date): Promise<boolean>;
    /** `by` is the sign-in account of the staff member who resets. */
    reset(person: SupportPerson, now: Date, by: string): Promise<void>;
  };
  /** The AI providers this deployment has and its default; staff can only grant what exists. */
  readonly aiPolicy?: RoutingPolicy;
  /** The model ids each AI provider uses on this deployment, for the cards staff see. */
  readonly aiModels?: ProviderModels;
  /** The AI price book, for the cost lines under the Google models. */
  readonly aiPrices?: Pick<PriceBook, "current">;
}

export interface SupportPerson {
  readonly appUserId: string;
  readonly accountId: string;
  readonly name: string;
  readonly email: string;
}

const MOLLIE_DASHBOARD_LIVE = "https://www.mollie.com/dashboard/payments";
const MOLLIE_DASHBOARD_TEST = "https://www.mollie.com/dashboard/org_test/payments";
const STAFF_EMAIL_DOMAIN = "@dembrane.com";
const MAX_LIMIT = 10_000_000;
// EUR 1,000: the most a budget, default or per account, may be.
const MAX_AI_BUDGET = 1_000_000_000;
// ISO 8601: a UTC day (what the staff screen sends) or a date and time with a zone.
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2}))?$/;

// The date part must be a real day: Date rolls 2026-02-30 over into March.
function realDay(iso: string): boolean {
  const [y = 0, m = 0, d = 0] = iso.slice(0, 10).split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
const KEY_MAX: Partial<Record<LimitKey, number>> = {
  ai_budget_micro_eur: MAX_AI_BUDGET,
  ai_budget_enforce: 1,
};

// The free limit rows, each naming the staff user who last changed it.
async function freeLimitView(db: Db) {
  const rows = await freeLimitRows(db);
  const ids = [...new Set(rows.flatMap((r) => (r.updated_by ? [r.updated_by] : [])))];
  const users = ids.length
    ? await db
        .select({
          id: schema.directus_users.id,
          email: schema.directus_users.email,
          first: schema.directus_users.first_name,
          last: schema.directus_users.last_name,
        })
        .from(schema.directus_users)
        .where(inArray(schema.directus_users.id, ids))
    : [];
  const names = new Map(
    users.map((u) => {
      const name = [u.first, u.last].filter(Boolean).join(" ");
      return [u.id, name && u.email ? `${name} (${u.email})` : name || u.email || null];
    }),
  );
  return rows.map((r) => ({
    ...r,
    updated_by_name: r.updated_by ? (names.get(r.updated_by) ?? null) : null,
  }));
}

/**
 * The staff console (old admin.py and admin_managed.py). Every route needs a named
 * staff permission and records its use; the old blanket is_admin check is gone.
 */
export function staffRoutes(deps: StaffRouteDeps) {
  const s = staffStorage(deps.db);
  const clock = deps.clock ?? (() => new Date());
  const { service: billing, store: billingStore, notifier } = deps.billing;

  // Free workspaces at their monthly audio limit, read from the allowance ledger.
  async function freeAudioAtCap(now: Date) {
    const limit = (await freeLimits(deps.db, clock, deps.logger)).audio_seconds_month;
    const out = new Map<string, Meter>();
    for (const acc of await s.freeAudioAccountsAtLeast(limit, monthStart(now).toISOString()))
      for (const wsId of await accountWorkspaceIds(deps.db, {
        accountId: acc.id,
        orgId: acc.org_id,
      })) {
        const a = await allowanceForWorkspace(deps.db, wsId, now);
        if (a?.accountId !== acc.id) continue;
        const used = (await usedThisPeriod(deps.db, a)).audio_seconds;
        if (used >= limit) out.set(wsId, { used, limit });
      }
    return out;
  }

  const accessStore: AccessStore = new DrizzleAccessStore(deps.db);
  const supportOn = (db: Db, storage = staffStorage(db)) =>
    new SupportAccess({
      db,
      storage,
      billingStore,
      notifier,
      mailer: deps.mailer,
      logger: deps.logger,
      dashboardUrl: deps.config.http.dashboardUrl,
      clock,
    });
  const support = supportOn(deps.db, s);

  async function staff(
    c: Ctx,
    permission: StaffPolicy,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission,
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  /** The caller's app_user; staff act on customer workspaces as themselves. */
  async function appUser(directusUserId: string) {
    const u = await s.appUserByDirectusId(directusUserId);
    if (!u) throw new ForbiddenError("access.not_onboarded");
    return u;
  }

  async function liveWorkspace(id: string) {
    const ws = isUuid(id) ? await s.workspace(id) : null;
    if (!ws || ws.deleted_at) throw new NotFoundError("workspace.not_found");
    return ws;
  }

  // Downgrade stamps for a tier move, as the workspace tier change sets them.
  function tierMovePatch(fromTier: string | null, toTier: string, now: Date) {
    const from = fromTier || "pioneer";
    const down = { downgraded_at: now.toISOString(), downgraded_from_tier: from };
    const up = { downgraded_at: null, downgraded_from_tier: null };
    if (from === toTier) return {};
    // Legacy tiers are unlimited, so any move into or out of free counts.
    if (toTier === "free") return down;
    if (from === "free") return up;
    const fromIdx = (TIERS as readonly string[]).indexOf(from);
    const toIdx = (TIERS as readonly string[]).indexOf(toTier);
    if (fromIdx < 0 || toIdx < 0) return {};
    return toIdx < fromIdx ? down : up;
  }

  async function liveAccount(id: string) {
    const acc = isUuid(id) ? await billingStore.account(id) : null;
    if (!acc || acc.deleted_at) throw new NotFoundError("billing.account_not_found");
    return acc;
  }

  async function accountManager(appUserId: string) {
    const user = isUuid(appUserId) ? await billingStore.appUser(appUserId) : null;
    if (!user) throw new BadRequestError("billing.account_manager_not_found");
    if (!(user.email ?? "").trim().toLowerCase().endsWith(STAFF_EMAIL_DOMAIN))
      throw new BadRequestError("billing.account_manager_not_staff");
    return user;
  }

  const billingBad = (e: unknown): never => {
    if (e instanceof BillingError)
      throw new BadRequestError("staff.billing_refused", { params: { reason: e.message } });
    throw e;
  };

  const discountBody = {
    type_discount: v.optional(v.literal(["scholarship", "staff_discount"])),
    percent_discount: v.optional(v.int({ ge: 0, le: 100 })),
    clear_type_discount: v.withDefault(v.bool(), false),
    clear_percent_discount: v.withDefault(v.bool(), false),
  };

  function discountPatch(b: {
    type_discount: string | null;
    percent_discount: number | null;
    clear_type_discount: boolean;
    clear_percent_discount: boolean;
  }) {
    const patch: { type_discount?: string | null; percent_discount?: number | null } = {};
    if (b.clear_type_discount) patch.type_discount = null;
    else if (b.type_discount !== null) patch.type_discount = b.type_discount;
    if (b.clear_percent_discount) patch.percent_discount = null;
    else if (b.percent_discount !== null) patch.percent_discount = b.percent_discount;
    if (!Object.keys(patch).length)
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    return patch;
  }

  const app = new Hono<Env>();
  const A = "/api/v2/admin";

  // ── Read-only rollups ────────────────────────────────────────────────
  app.get(`${A}/billing-rollup`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { query } = v.validateRaw(raw, {
      query: { month_offset: v.withDefault(v.int({ ge: -12, le: 0 }), 0) },
    });
    await staff(c, "staff:billing", "admin.billing_rollup.read", undefined, {
      month_offset: query.month_offset,
    });
    return c.json(await billingRollup(s, clock(), query.month_offset));
  });

  app.get(`${A}/at-risk`, async (c) => {
    await staff(c, "staff:billing", "admin.at_risk.read");
    const now = clock();
    return c.json(await atRisk(s, now, await freeAudioAtCap(now)));
  });

  app.get(`${A}/referral-ledger`, async (c) => {
    await staff(c, "staff:billing", "admin.referral_ledger.read");
    const rows = await s.referralLedger();
    const wsNames = new Map(
      (await s.workspaceNames(rows.map((r) => r.workspace_id))).map((w) => [w.id, w.name ?? ""]),
    );
    const orgNames = new Map(
      (await s.orgs(rows.map((r) => r.partner_team_id))).map((o) => [o.id, o.name ?? ""]),
    );
    return c.json(
      rows.map((r) => ({
        id: String(r.id),
        workspace_id: r.workspace_id,
        workspace_name: wsNames.get(r.workspace_id) ?? null,
        partner_team_id: r.partner_team_id,
        partner_team_name: orgNames.get(r.partner_team_id) ?? null,
        // The ledger has no source org, customer discount or kickback cap columns.
        from_org_id: null,
        from_org_name: null,
        partner_kickback_percent: r.partner_kickback_percent,
        to_organisation_discount_percent: null,
        eur_cap_kickback: null,
        starts_at: directusTime(r.starts_at),
        expires_at: directusTime(r.expires_at),
        notes: r.notes,
      })),
    );
  });

  app.get(`${A}/external-led-orgs`, async (c) => {
    await staff(c, "staff:billing", "admin.external_led_orgs.read");
    const ext = await s.externalMemberships();
    if (!ext.length) return c.json([]);
    const wsToOrg = new Map(
      (await s.workspaceNames(ext.map((m) => m.workspace_id))).map((w) => [w.id, w.org_id]),
    );
    const partners = new Map(
      (await s.partnerOrgs([...new Set(wsToOrg.values())])).map((o) => [o.id, o.name ?? ""]),
    );
    const userToPartners = new Map<string, Set<string>>();
    for (const m of ext) {
      const oid = wsToOrg.get(m.workspace_id);
      if (!oid || !partners.has(oid)) continue;
      const set = userToPartners.get(m.user_id) ?? new Set<string>();
      set.add(partners.get(oid) as string);
      userToPartners.set(m.user_id, set);
    }
    if (!userToPartners.size) return c.json([]);
    const created = await s.orgsCreatedBy([...userToPartners.keys()]);
    if (!created.length) return c.json([]);
    const users = new Map(
      (await s.appUsers(created.map((o) => o.created_by as string))).map((u) => [u.id, u]),
    );
    return c.json(
      created.map((o) => {
        const u = users.get(o.created_by ?? "");
        return {
          org_id: o.id,
          org_name: o.name ?? "",
          created_at: directusTime(o.created_at),
          creator_user_id: o.created_by,
          creator_email: u?.email ?? null,
          creator_name: u?.display_name ?? null,
          partner_org_names: [...(userToPartners.get(o.created_by ?? "") ?? [])].sort(),
        };
      }),
    );
  });

  app.get(`${A}/payments`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { query } = v.validateRaw(raw, {
      query: { per_account: v.withDefault(v.int({ ge: 1, le: 50 }), 10) },
    });
    await staff(c, "staff:billing", "admin.payments.read");
    const mollie = deps.billing.mollie;
    const accounts = await s.accountsWithCustomer();
    const orgNames = new Map(
      (await s.orgs(accounts.map((a) => a.org_id).filter((x): x is string => Boolean(x)))).map(
        (o) => [o.id, o.name ?? ""],
      ),
    );
    const rows: Record<string, unknown>[] = [];
    let paid = 0;
    let failed = 0;
    let open = 0;
    if (mollie.enabled)
      for (const a of accounts) {
        let payments: Awaited<ReturnType<typeof mollie.listCustomerPayments>>;
        try {
          payments = await mollie.listCustomerPayments(a.mollie_customer_id as string, {
            limit: query.per_account,
          });
        } catch {
          // One bad customer must not sink the whole rollup.
          continue;
        }
        for (const p of payments) {
          const amt = (p.amount ?? {}) as { value?: string; currency?: string };
          const status = str(p.status);
          if (status === "paid") {
            const n = Number(amt.value);
            if (amt.value !== undefined && !Number.isNaN(n)) paid += n;
          } else if (status && ["failed", "expired", "canceled"].includes(status)) failed += 1;
          else if (status === "open" || status === "pending") open += 1;
          rows.push({
            payment_id: String(p.id),
            billing_account_id: a.id,
            account_label: a.label,
            org_id: a.org_id,
            org_name: orgNames.get(a.org_id ?? "") ?? null,
            tier: a.tier,
            created_at: p.createdAt ?? null,
            amount: amt.value ?? null,
            currency: amt.currency || "EUR",
            status,
            sequence_type: p.sequenceType ?? null,
            method: p.method ?? null,
            description: str(p.description) || "",
            dashboard_url: molliePaymentDashboardUrl(p),
          });
        }
      }
    rows.sort((x, y) => String(y.created_at ?? "").localeCompare(String(x.created_at ?? "")));
    return c.json({
      mollie_enabled: mollie.enabled,
      mollie_test_mode: mollie.testMode,
      mollie_dashboard_url: mollie.testMode ? MOLLIE_DASHBOARD_TEST : MOLLIE_DASHBOARD_LIVE,
      accounts_with_customer: accounts.length,
      payment_count: rows.length,
      paid_eur: Math.round(paid * 100) / 100,
      failed_count: failed,
      open_count: open,
      rows,
    });
  });

  // ── Discounts, partner flag, trials ──────────────────────────────────
  app.patch(`${A}/workspaces/:workspace_id/discount`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, { body: discountBody });
    const id = c.req.param("workspace_id");
    await staff(c, "staff:billing", "workspace.discount.update", ["workspace", id], body);
    const ws = await liveWorkspace(id);
    const patch = discountPatch(body);
    // Discounts live on the billing account; the workspace has no discount columns.
    await billingStore.updateAccount(ws.billing_account_id, patch, clock());
    return c.json({ status: "ok", ...patch });
  });

  app.patch(`${A}/billing-accounts/:account_id/discount`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, { body: discountBody });
    const id = c.req.param("account_id");
    await staff(
      c,
      "staff:billing",
      "billing_account.discount.update",
      ["billing_account", id],
      body,
    );
    const acc = await liveAccount(id);
    const patch = discountPatch(body);
    await billingStore.updateAccount(acc.id, patch, clock());
    return c.json({ status: "ok", ...patch, account_id: acc.id });
  });

  app.patch(`${A}/orgs/:org_id/partner`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, { body: { is_partner: v.bool() } });
    const id = c.req.param("org_id");
    await staff(c, "staff:workspaces", "org.partner.update", ["org", id], body);
    const org = isUuid(id) ? await s.org(id) : null;
    if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
    await s.updateOrg(id, { is_partner: body.is_partner }, clock());
    return c.json({ status: "ok", org_id: id, is_partner: body.is_partner });
  });

  // The way out when an organisation's Microsoft setup locks its people out. It lowers
  // security for all of them, so a person does it: a fresh sign-in and the name typed.
  app.post(`${A}/orgs/:org_id/sign-in/stop-requiring`, async (c) => {
    // The staff console is part of the dashboard.
    requireOrigin(c, deps.config.http.dashboardUrl);
    const id = c.req.param("org_id");
    await staff(c, "staff:workspaces", "org.sign_in.stop_requiring", ["org", id]);
    if (!deps.signIn) throw new UnavailableError("internal.unavailable");
    const guard = await riskGuard(c, deps.config.http.dashboardUrl);
    const org = isUuid(id) ? await s.org(id) : null;
    if (!org) throw new NotFoundError("sso.not_configured");
    guard(typedName({ id, name: org.name }));
    if (!(await deps.signIn.stopRequiring(id, clock())))
      throw new NotFoundError("sso.not_configured");
    return c.json({ status: "ok", org_id: id, enforced: false });
  });

  /** How long a staff member's own two-step must have stood before they may reset another's. */
  const NEW_SETUP_DAYS = 7;

  // For someone who lost their authenticator and recovery codes and belongs to more than
  // one organisation, so no owner can reset them. The address travels in the body.
  app.post(`${A}/people/two-step/reset`, async (c) => {
    requireOrigin(c, deps.config.http.dashboardUrl);
    // Refused before the lookup, so only staff learn whether an address has an account.
    if (!hasStaffPolicy(requireUser(c), "staff:privacy"))
      throw new ForbiddenError("access.staff_only");
    if (!deps.twoStep) throw new UnavailableError("internal.unavailable");
    // Of those, only the accounts the deployment names; where it names none, nobody.
    if (!deps.twoStep.namedToReset.includes(requireUser(c).directusUserId))
      throw new ForbiddenError("two_step.reset_not_named");
    const given = c.get("session")?.secondStepAt ?? null;
    if (!(await deps.twoStep.passedCode(requireUser(c).directusUserId, given)))
      throw new ForbiddenError("two_step.code_needed");
    const { body } = await v.validate(c, { body: { email: v.email() } });
    // Whoever has a password can set two-step up, so a new setup says little about who it is.
    if (await deps.twoStep.setUpRecently(requireUser(c).directusUserId, NEW_SETUP_DAYS, clock()))
      throw new ForbiddenError("two_step.set_up_recently");
    const person = await deps.twoStep.find(body.email);
    if (!person) throw new NotFoundError("privacy.person_not_found");
    const who = await staff(c, "staff:privacy", "person.two_step_reset", [
      "user",
      person.appUserId,
    ]);
    if (person.accountId === who.directusUserId) throw new ForbiddenError("two_step.reset_self");
    const guard = await riskGuard(c, deps.config.http.dashboardUrl);
    guard(person.email, "domain");
    await deps.twoStep.reset(person, clock(), who.directusUserId);
    return c.json({ status: "reset" });
  });

  // ── AI providers ─────────────────────────────────────────────────────
  const aiPolicy = deps.aiPolicy ?? routingPolicyOf({ provider: "openai-compatible" });

  app.get(`${A}/orgs/:org_id/ai-providers`, async (c) => {
    const id = c.req.param("org_id");
    await staff(c, "staff:workspaces", "org.ai_providers.read", ["org", id]);
    return c.json(
      await readOrgForStaff(
        {
          db: deps.db,
          policy: aiPolicy,
          now: clock,
          ...(deps.aiModels && { models: deps.aiModels }),
          ...(deps.aiPrices && { prices: deps.aiPrices }),
        },
        id,
      ),
    );
  });

  // Which providers the account may use and on what basis, what each job runs on, and why.
  app.put(`${A}/orgs/:org_id/ai-providers`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, {
      body: {
        providers: v.list(v.str(), { min: 1 }),
        basis: v.withDefault(v.dict(), {}),
        transcription_provider: v.str(),
        transcription_model: v.optional(v.str()),
        analysis_provider: v.str(),
        analysis_fast_model: v.optional(v.str()),
        analysis_smart_model: v.optional(v.str()),
        // Sent only by a staff page loaded before the fast and smart split. Saving it would
        // null both tiers, so the page is told to reload instead.
        analysis_model: v.optional(v.str()),
        why: v.str({ min: 1, max: 1000 }),
      },
    });
    if (body.analysis_model != null)
      throw new BadRequestError("request.invalid", {
        message: "This page is out of date. Reload it and save again.",
      });
    const id = c.req.param("org_id");
    const who = await staff(c, "staff:workspaces", "org.ai_providers.set", ["org", id], body);
    return c.json(
      await setOrg(
        {
          db: deps.db,
          policy: aiPolicy,
          ...(deps.aiModels && { models: deps.aiModels }),
          ...(deps.aiPrices && { prices: deps.aiPrices }),
          now: clock,
        },
        who.directusUserId,
        id,
        {
          providers: body.providers,
          basis: Object.fromEntries(
            Object.entries(body.basis).filter(
              (e): e is [string, string] => typeof e[1] === "string",
            ),
          ),
          defaults: {
            transcription: {
              provider: body.transcription_provider,
              model: body.transcription_model,
            },
            analysis: {
              provider: body.analysis_provider,
              fast: body.analysis_fast_model,
              smart: body.analysis_smart_model,
            },
          },
          why: body.why,
        },
      ),
    );
  });

  app.post(`${A}/billing-accounts/:account_id/grant-trial`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, {
      body: {
        tier: v.withDefault(v.literal(["innovator", "changemaker", "guardian"]), "changemaker"),
        months: v.withDefault(v.int({ ge: 1, le: 12 }), 1),
      },
    });
    const id = c.req.param("account_id");
    await staff(c, "staff:set_tier", "billing_account.trial.grant", ["billing_account", id], body);
    await liveAccount(id);
    const now = clock();
    const expires = pyIso(new Date(now.getTime() + 30 * body.months * 86_400_000));
    await billingStore.updateAccount(
      id,
      {
        tier: body.tier,
        tier_expires_at: expires,
        pre_warning_sent: false,
        type_discount: "trial",
        payment_mode: "none",
        downgraded_at: null,
        downgraded_from_tier: null,
      },
      now,
    );
    return c.json({
      status: "ok",
      billing_account_id: id,
      tier: body.tier,
      tier_expires_at: expires,
    });
  });

  // ── Workspace controls ───────────────────────────────────────────────
  app.get(`${A}/workspaces/:workspace_id/members`, async (c) => {
    const id = c.req.param("workspace_id");
    await staff(c, "staff:workspaces", "workspace.members.read", ["workspace", id]);
    if (!isUuid(id)) return c.json([]);
    const mems = await s.workspaceMemberships(id);
    const users = new Map((await s.appUsers(mems.map((m) => m.user_id))).map((u) => [u.id, u]));
    return c.json(
      mems.map((m) => ({
        membership_id: m.id,
        user_id: m.user_id,
        display_name: users.get(m.user_id)?.display_name ?? null,
        email: users.get(m.user_id)?.email ?? null,
        role: m.role,
      })),
    );
  });

  app.post(`${A}/workspaces/:workspace_id/change-admin`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, { body: { membership_id: v.str() } });
    const id = c.req.param("workspace_id");
    await staff(c, "staff:workspaces", "workspace.admin.change", ["workspace", id], body);
    await liveWorkspace(id);
    const m = isUuid(body.membership_id) ? await s.membership(body.membership_id) : null;
    if (!m || m.deleted_at || m.workspace_id !== id)
      throw new NotFoundError("member.not_in_workspace");
    if (m.role === "external" || m.role === "observer")
      throw new BadRequestError("staff.outsider_cannot_be_admin");
    if (m.role !== "admin" && m.role !== "owner")
      await s.updateMembership(
        m.id,
        // The built-in admin: a custom role on the row would otherwise still narrow it.
        {
          role: "admin",
          custom_role_id: null,
          granted_by: null,
          granted_at: clock().toISOString(),
        },
        clock(),
      );
    return c.json({
      status: "ok",
      workspace_id: id,
      membership_id: body.membership_id,
      role: "admin",
    });
  });

  app.post(`${A}/workspaces/:workspace_id/reset-usage`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, { body: { reason: v.str({ min: 1, max: 500 }) } });
    const id = c.req.param("workspace_id");
    const who = await staff(
      c,
      "staff:workspaces",
      "workspace.usage.reset",
      ["workspace", id],
      body,
    );
    const ws = await liveWorkspace(id);
    const now = clock();
    const nowIso = pyIso(now);
    const settings = {
      ...((ws.settings ?? {}) as Record<string, unknown>),
      usage_reset_at: nowIso,
      usage_reset_by: who.directusUserId,
      usage_reset_reason: body.reason,
    };
    await s.updateWorkspace(id, { settings }, now);
    return c.json({ status: "ok", workspace_id: id, usage_reset_at: nowIso });
  });

  // ── Free tier limits ─────────────────────────────────────────────────
  app.get(`${A}/free-limits`, async (c) => {
    await staff(c, "staff:set_tier", "free_limit.read");
    return c.json({ limits: await freeLimitView(deps.db) });
  });

  app.put(`${A}/free-limits/:key`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, { body: { value: v.any() } });
    const key = c.req.param("key");
    const value = body.value;
    // Strict: no numeric strings, booleans or fractions.
    if (!(LIMIT_KEYS as readonly string[]).includes(key))
      throw new BadRequestError("request.invalid");
    const max = KEY_MAX[key as LimitKey] ?? MAX_LIMIT;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max)
      throw new BadRequestError("request.invalid");
    const who = await staff(c, "staff:set_tier", "free_limit.update", ["free_limit", key], {
      key,
      value,
    });
    await setFreeLimit(deps.db, key as LimitKey, value, who.directusUserId);
    return c.json({ limits: await freeLimitView(deps.db) });
  });

  // ── AI budget ────────────────────────────────────────────────────────
  app.put(`${A}/billing-accounts/:account_id/ai-budget`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, {
      body: {
        amount_micro_eur: v.withDefault(v.any(), null),
        unlimited: v.withDefault(v.any(), false),
        until: v.withDefault(v.any(), null),
      },
    });
    const { amount_micro_eur: amount, unlimited, until } = body;
    // Strict like the free limits: no numeric strings, lax booleans or past end dates.
    const amountOk =
      typeof amount === "number" &&
      Number.isInteger(amount) &&
      amount >= 0 &&
      amount <= MAX_AI_BUDGET;
    const untilAt =
      typeof until === "string" && ISO_INSTANT.test(until) && realDay(until)
        ? new Date(until)
        : null;
    const now = clock();
    const untilOk = until === null || (untilAt !== null && untilAt > now);
    if (typeof unlimited !== "boolean" || (!unlimited && !amountOk) || !untilOk)
      throw new BadRequestError("request.invalid");
    const id = c.req.param("account_id");
    const patch = {
      ai_budget_micro_eur: unlimited ? null : (amount as number),
      ai_budget_unlimited: unlimited,
      ai_budget_until: untilAt?.toISOString() ?? null,
    };
    // The audit records what is stored, not the raw body.
    await staff(
      c,
      "staff:set_tier",
      "billing_account.ai_budget.set",
      ["billing_account", id],
      patch,
    );
    await liveAccount(id);
    await billingStore.updateAccount(id, patch, now);
    return c.json({ status: "ok", billing_account_id: id, ...patch });
  });

  app.delete(`${A}/billing-accounts/:account_id/ai-budget`, async (c) => {
    const id = c.req.param("account_id");
    await staff(c, "staff:set_tier", "billing_account.ai_budget.clear", ["billing_account", id]);
    await liveAccount(id);
    const patch = { ai_budget_micro_eur: null, ai_budget_unlimited: false, ai_budget_until: null };
    await billingStore.updateAccount(id, patch, clock());
    return c.json({ status: "ok", billing_account_id: id, ...patch });
  });

  app.get(`${A}/ai-costs`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { query } = v.validateRaw(raw, {
      query: { month_offset: v.withDefault(v.int({ ge: 0, le: 1 }), 0) },
    });
    await staff(c, "staff:set_tier", "ai_costs.read", undefined, {
      month_offset: query.month_offset,
    });
    const now = clock();
    const limits = await freeLimits(deps.db, clock, deps.logger);
    return c.json(await aiCosts(deps.db, now, query.month_offset, limits.ai_budget_micro_eur));
  });

  // ── Support access ───────────────────────────────────────────────────
  /**
   * The caller's own visit to a workspace: whether they are in and until when, and whether
   * it can make changes and until when, by the rule the access check itself applies.
   */
  async function visitOf(workspaceId: string, appUserId: string, now: Date) {
    const live = (await s.supportRows(workspaceId, appUserId)).filter(
      (r) => !membershipExpired(r.expires_at, now),
    );
    if (!live.length)
      return {
        active: false,
        membership_id: null,
        expires_at: null,
        can_change: false,
        change_until: null,
      };
    const row = live.reduce((a, b) =>
      String(b.expires_at ?? "") > String(a.expires_at ?? "") ? b : a,
    );
    const membership = await accessStore.workspaceMembership(workspaceId, appUserId, now);
    return {
      active: true,
      membership_id: row.id,
      expires_at: directusTime(row.expires_at),
      can_change: membership?.supportApproved === true,
      change_until: directusTime(membership?.supportChangeUntil ?? null),
    };
  }

  // The account page: an organisation's workspaces, each with the caller's visit and waiting
  // request, so the page asks (and audits) once instead of twice per workspace.
  app.get(`${A}/orgs/:org_id/workspaces`, async (c) => {
    const id = c.req.param("org_id");
    const who = await staff(c, "staff:support_join", "org.workspaces.read", ["org", id]);
    const org = isUuid(id) ? await s.org(id) : null;
    if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
    const me = await appUser(who.directusUserId);
    const now = clock();
    const workspaces = [];
    for (const w of await s.orgWorkspaces(id)) {
      const [pending] = await s.ownRequests(w.id, me.id, "pending");
      workspaces.push({
        workspace_id: w.id,
        name: w.name,
        support_access_enabled: w.allow_support_access,
        held_for_demo: heldForDemo(w.settings) !== null,
        visit: await visitOf(w.id, me.id, now),
        request: pending
          ? {
              id: pending.id,
              created_at: directusTime(pending.created_at),
              expires_at: directusTime(pending.expires_at),
            }
          : null,
      });
    }
    return c.json({ workspaces });
  });

  app.post(`${A}/workspaces/:workspace_id/join-support`, async (c) => {
    const id = c.req.param("workspace_id");
    const who = await staff(c, "staff:support_join", "workspace.support.join", ["workspace", id]);
    const raw = await v.rawRequest(c.req);
    const ticketId = raw.body
      ? v.validateRaw(raw, { body: { ticket_id: v.optional(v.str()) } }).body.ticket_id
      : null;
    const ws = await liveWorkspace(id);
    const me = await appUser(who.directusUserId);
    const now = clock();
    // The switch and the offer are read, and the visit written, under the workspace's lock:
    // a customer taking access back either refuses this join or ends the visit it made.
    const { g, offer } = await deps.db.transaction(async (tx) => {
      const store = staffStorage(tx as unknown as Db);
      const locked = await store.lockWorkspace(id);
      // A ticket that offered access lets staff in as if a request had been approved. The offer
      // stays open until it expires or is withdrawn, for any staff member and for coming back.
      const offer =
        ticketId && isUuid(ticketId) ? await store.ticketAccessOffer(id, ticketId, now) : null;
      if (!locked?.allow_support_access && !offer)
        throw new ForbiddenError("staff.support_access_disabled");
      const g = await supportOn(tx as unknown as Db, store).grant(id, me.id, ws.org_id);
      if (offer && g.status !== "already_member")
        await store.insertRequest({
          id: newId(),
          workspace_id: id,
          requested_by: me.id,
          status: "approved",
          message: `Offered on support ticket #${offer.number}`,
          created_at: pyIso(now),
          resolved_at: pyIso(now),
          resolved_by: offer.requesterAppUserId,
          membership_id: g.membershipId,
        });
      return { g, offer };
    });
    if (g.status !== "already_member")
      await support.record({
        workspaceId: id,
        eventCode: g.status === "joined" ? EVENTS.staffJoined : EVENTS.staffExtended,
        actorUserId: me.id,
        staffUserId: me.id,
        params: {
          membership_id: g.membershipId,
          expires_at: g.expiresIso,
          ...(offer && { ticket_id: ticketId }),
        },
      });
    let role = "admin";
    if (g.status === "already_member") role = (await s.membership(g.membershipId))?.role ?? "";
    return c.json({
      status: g.status,
      workspace_id: id,
      membership_id: g.membershipId,
      role,
      expires_at: g.expiresIso,
    });
  });

  app.get(`${A}/workspaces/:workspace_id/join-support`, async (c) => {
    const id = c.req.param("workspace_id");
    const who = await staff(c, "staff:support_join", "workspace.support.read", ["workspace", id]);
    const me = await appUser(who.directusUserId);
    if (!isUuid(id))
      return c.json({
        active: false,
        membership_id: null,
        expires_at: null,
        can_change: false,
        change_until: null,
      });
    return c.json(await visitOf(id, me.id, clock()));
  });

  app.delete(`${A}/workspaces/:workspace_id/join-support`, async (c) => {
    const id = c.req.param("workspace_id");
    const who = await staff(c, "staff:support_join", "workspace.support.leave", ["workspace", id]);
    const me = await appUser(who.directusUserId);
    const rows = isUuid(id) ? await s.supportRows(id, me.id) : [];
    const inactive = { active: false, membership_id: null, expires_at: null };
    if (!rows.length) return c.json(inactive);
    const now = clock();
    for (const r of rows) {
      await s.updateMembership(r.id, { deleted_at: pyIso(now) }, now);
      await endSupportApprovals(deps.db, r.id);
      await cancelPendingTasks(
        deps.db,
        SUPPORT_TASKS.revokeStaffSupport,
        { membership_id: r.id },
        now,
      );
    }
    for (const r of rows)
      await support.record({
        workspaceId: id,
        eventCode: EVENTS.staffLeft,
        actorUserId: me.id,
        staffUserId: me.id,
        params: { membership_id: r.id },
        notify: false,
      });
    if (!(await support.maybeAutoDisable(id)))
      await support.notice(id, EVENTS.staffLeft, null, me.id, {});
    return c.json(inactive);
  });

  const requestOut = (r: {
    id: string;
    workspace_id: string | null;
    status: string | null;
    message: string | null;
    created_at: string | null;
    expires_at: string | null;
  }) => ({
    id: r.id,
    workspace_id: r.workspace_id ?? "",
    status: r.status ?? "",
    message: r.message,
    created_at: directusTime(r.created_at),
    expires_at: directusTime(r.expires_at),
  });

  app.post(`${A}/workspaces/:workspace_id/support-access/request`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, { body: { message: v.optional(v.str()) } });
    const id = c.req.param("workspace_id");
    const who = await staff(c, "staff:support_join", "workspace.support.request", [
      "workspace",
      id,
    ]);
    const ws = await liveWorkspace(id);
    // Held back for a demo: its organisation does not know it yet, so nobody there could
    // answer, and the request would tell them about it. Staff open the draft instead.
    if (heldForDemo(ws.settings))
      throw new ConflictError("staff.support_access_disabled", {
        message:
          "This workspace holds a demo that is not published yet, so nobody in the organisation can see it or answer a request. Open the demo's draft from the demos page instead.",
      });
    // With the switch on a request still counts: approving it lets a read-only visitor
    // make changes.
    const me = await appUser(who.directusUserId);
    const [existing] = await s.ownRequests(id, me.id, "pending");
    if (existing) return c.json(requestOut(existing));
    const now = clock();
    const expires = new Date(now.getTime() + REQUEST_TTL_MS);
    const message = [...(body.message ?? "").trim()].slice(0, 2000).join("") || null;
    const row = {
      id: newId(),
      workspace_id: id,
      requested_by: me.id,
      status: "pending",
      message,
      created_at: pyIso(now),
      expires_at: pyIso(expires),
    };
    await s.insertRequest(row);
    await scheduleTask(
      deps.db,
      SUPPORT_TASKS.expireSupportRequest,
      expires,
      { request_id: row.id, workspace_id: id },
      now,
    );
    await support.record({
      workspaceId: id,
      eventCode: EVENTS.requestCreated,
      actorUserId: me.id,
      staffUserId: me.id,
      params: { request_id: row.id, message },
    });
    // The old route answered with the object it just built, so its timestamps keep Python's
    // isoformat; a request read back from the database answers in Directus's form.
    return c.json({ ...requestOut(row), created_at: row.created_at, expires_at: row.expires_at });
  });

  app.get(`${A}/workspaces/:workspace_id/support-access/request`, async (c) => {
    const id = c.req.param("workspace_id");
    const who = await staff(c, "staff:support_join", "workspace.support_request.read", [
      "workspace",
      id,
    ]);
    const ws = await liveWorkspace(id);
    const me = await appUser(who.directusUserId);
    const [latest] = await s.ownRequests(id, me.id);
    return c.json({
      support_access_enabled: ws.allow_support_access,
      request: latest ? requestOut(latest) : null,
    });
  });

  app.delete(`${A}/workspaces/:workspace_id/support-access/request`, async (c) => {
    const id = c.req.param("workspace_id");
    const who = await staff(c, "staff:support_join", "workspace.support_request.cancel", [
      "workspace",
      id,
    ]);
    const ws = await liveWorkspace(id);
    const me = await appUser(who.directusUserId);
    const [pending] = await s.ownRequests(id, me.id, "pending");
    if (pending) {
      const now = clock();
      await s.updateRequest(pending.id, {
        status: "cancelled",
        resolved_at: pyIso(now),
        resolved_by: me.id,
      });
      await cancelPendingTasks(
        deps.db,
        SUPPORT_TASKS.expireSupportRequest,
        { request_id: pending.id },
        now,
      );
      await support.record({
        workspaceId: id,
        eventCode: EVENTS.requestCancelled,
        actorUserId: me.id,
        staffUserId: me.id,
        params: { request_id: pending.id, reason: "withdrawn" },
        notify: false,
      });
    }
    const [latest] = await s.ownRequests(id, me.id);
    return c.json({
      support_access_enabled: ws.allow_support_access,
      request: latest ? requestOut(latest) : null,
    });
  });

  // ── Managed billing (admin_managed.py) ──────────────────────────────
  app.post(`${A}/billing-accounts/:account_id/set-managed`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, {
      body: {
        // Known tiers only: a legacy tier string would switch paid features off (spec 7 L-17).
        tier: v.literal(Object.keys(TIER_CAPACITIES)),
        seats: v.optional(v.int({ ge: 0 })),
        account_manager_id: v.optional(v.str()),
      },
    });
    const id = c.req.param("account_id");
    await staff(c, "staff:set_tier", "billing_account.managed.set", ["billing_account", id], body);
    const acc = await liveAccount(id);
    if (acc.payment_mode === "mollie" && acc.mollie_subscription_id)
      throw new ConflictError("staff.active_subscription");
    const now = clock();
    const patch: Parameters<typeof billingStore.updateAccount>[1] = {
      payment_mode: "offline",
      tier: body.tier,
      status: "active",
      tier_expires_at: null,
      pre_warning_sent: false,
      ...tierMovePatch(acc.tier, body.tier, now),
    };
    if (body.seats !== null) patch.provisioned_seats = body.seats;
    if (body.account_manager_id !== null) {
      await accountManager(body.account_manager_id);
      patch.account_manager_id = body.account_manager_id;
    }
    await billingStore.updateAccount(id, patch, now);
    return c.json({ status: "ok", billing_account_id: id, payment_mode: "offline" });
  });

  app.post(`${A}/billing-accounts/:account_id/set-saas`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, {
      body: { to_free: v.bool(), expires_at: v.optional(v.str()) },
    });
    const id = c.req.param("account_id");
    await staff(c, "staff:set_tier", "billing_account.saas.set", ["billing_account", id], body);
    const acc = await liveAccount(id);
    if (acc.payment_mode === "mollie") throw new BadRequestError("staff.already_mollie");
    if (acc.payment_mode !== "offline") throw new BadRequestError("staff.not_managed");
    if (!body.to_free && !body.expires_at) throw new BadRequestError("staff.expiry_required");
    const now = clock();
    await billingStore.updateAccount(
      id,
      body.to_free
        ? {
            payment_mode: "none",
            tier: "free",
            status: "active",
            tier_expires_at: null,
            ...tierMovePatch(acc.tier, "free", now),
          }
        : {
            payment_mode: "none",
            tier_expires_at: body.expires_at,
            status: "active",
            pre_warning_sent: false,
          },
      now,
    );
    return c.json({ status: "ok", billing_account_id: id, payment_mode: "none" });
  });

  app.post(`${A}/billing-accounts/:account_id/account-manager`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, { body: { account_manager_id: v.str() } });
    const id = c.req.param("account_id");
    await staff(
      c,
      "staff:billing",
      "billing_account.manager.assign",
      ["billing_account", id],
      body,
    );
    await liveAccount(id);
    const user = await accountManager(body.account_manager_id);
    await billingStore.updateAccount(id, { account_manager_id: body.account_manager_id }, clock());
    return c.json({
      status: "ok",
      account_manager: { name: user.display_name || user.email, email: user.email },
    });
  });

  app.delete(`${A}/billing-accounts/:account_id/account-manager`, async (c) => {
    const id = c.req.param("account_id");
    await staff(c, "staff:billing", "billing_account.manager.clear", ["billing_account", id]);
    await liveAccount(id);
    await billingStore.updateAccount(id, { account_manager_id: null }, clock());
    return c.json({ status: "ok" });
  });

  app.post(`${A}/billing-accounts/:account_id/issue-payment-link`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, {
      body: {
        amount_eur: v.optional(v.num({ gt: 0 })),
        description: v.optional(v.str()),
        redirect_url: v.optional(v.str()),
      },
    });
    const id = c.req.param("account_id");
    await staff(
      c,
      "staff:billing",
      "billing_account.payment_link.issue",
      ["billing_account", id],
      body,
    );
    await liveAccount(id);
    const out = await billing
      .issueOfflinePaymentLink(id, {
        amountEur: body.amount_eur,
        description: body.description,
        redirectUrl: body.redirect_url,
      })
      .catch(billingBad);
    // The invoice's own status replaces "ok", as the old dict merge did.
    return c.json(Object.assign({ status: "ok" }, out));
  });

  app.post(`${A}/billing-accounts/:account_id/issue-invoice`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, {
      body: {
        seats: v.optional(v.int({ ge: 0 })),
        amount_eur: v.optional(v.num({ gt: 0 })),
        is_einvoice: v.withDefault(v.bool(), false),
      },
    });
    const id = c.req.param("account_id");
    await staff(c, "staff:billing", "billing_account.invoice.issue", ["billing_account", id], body);
    await liveAccount(id);
    const out = await billing
      .issueSalesInvoice(id, {
        seats: body.seats,
        amountEur: body.amount_eur,
        isEInvoice: body.is_einvoice,
        markPaid: false,
      })
      .catch(billingBad);
    // The invoice's own status replaces "ok", as the old dict merge did.
    return c.json(Object.assign({ status: "ok" }, out));
  });

  app.post(`${A}/billing-accounts/:account_id/mark-invoice-paid`, async (c) => {
    const raw = await v.rawRequest(c.req);
    requireUser(c);
    const { body } = v.validateRaw(raw, {
      body: {
        seats: v.optional(v.int({ ge: 0 })),
        amount_eur: v.optional(v.num({ gt: 0 })),
        is_einvoice: v.withDefault(v.bool(), false),
        payment_source: v.withDefault(v.str(), "bank-transfer"),
        payment_reference: v.optional(v.str()),
      },
    });
    const id = c.req.param("account_id");
    await staff(
      c,
      "staff:billing",
      "billing_account.invoice.mark_paid",
      ["billing_account", id],
      body,
    );
    await liveAccount(id);
    const details: Record<string, unknown> = { source: body.payment_source };
    if (body.payment_reference) details.sourceReference = body.payment_reference;
    const out = await billing
      .issueSalesInvoice(id, {
        seats: body.seats,
        amountEur: body.amount_eur,
        isEInvoice: body.is_einvoice,
        markPaid: true,
        paymentDetails: details,
      })
      .catch(billingBad);
    // The invoice's own status replaces "ok", as the old dict merge did.
    return c.json(Object.assign({ status: "ok" }, out));
  });

  return app;
}
