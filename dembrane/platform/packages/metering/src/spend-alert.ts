import { claimOnce, monthStart, nextReset } from "@dembrane/allowance";
import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { sql } from "drizzle-orm";
import { type CostAlertSink, postCostAlert } from "./alerts";

/** One account's model cost on one provider and model in a stretch of time. */
export interface AccountSpend {
  readonly accountId: string;
  readonly orgId: string | null;
  /** The organisation's name, else the account's label; email addresses withheld. */
  readonly name: string | null;
  readonly provider: string;
  readonly model: string;
  readonly costMicroEur: number;
}

/** Cost per billing account, provider and model over [from, to). */
export async function accountSpend(db: Db, from: Date, to: Date): Promise<AccountSpend[]> {
  const rows = await db.execute<{
    account_id: string;
    org_id: string | null;
    name: string | null;
    provider: string;
    model: string;
    cost: string;
  }>(sql`
    with spend as (
      select billing_account_id, coalesce(provider, 'unknown') as provider, model,
        coalesce(sum(cost_micro_eur), 0) as cost
      from model_call
      where billing_account_id is not null
        and started_at >= ${from.toISOString()}::timestamptz
        and started_at < ${to.toISOString()}::timestamptz
      group by 1, 2, 3
    )
    select s.billing_account_id::text as account_id, o.id::text as org_id,
      regexp_replace(coalesce(nullif(btrim(o.name), ''), nullif(btrim(b.label), '')),
        '\S+@\S+', '(email)', 'g') as name,
      s.provider, s.model, s.cost::text as cost
    from spend s
    left join billing_account b on b.id = s.billing_account_id
    left join org o on o.id = coalesce(b.org_id,
      (select w.org_id from workspace w where w.billing_account_id = b.id
        order by w.deleted_at nulls first, w.id limit 1))
    order by s.billing_account_id, s.cost desc, s.provider, s.model`);
  return rows.map((r) => ({
    accountId: r.account_id,
    orgId: r.org_id,
    name: r.name,
    provider: r.provider,
    model: r.model,
    costMicroEur: Number(r.cost),
  }));
}

export interface SpendAlertDeps {
  readonly db: Db;
  readonly logger: Logger;
  readonly alerts: CostAlertSink | null;
  /** What the account pays a month in EUR; null when that is not filled in. */
  readonly monthlyPriceEur: (accountId: string) => Promise<number | null>;
  /** Share of the monthly price, in percent, that a month's spend is reported at; 0 turns it off. */
  readonly pricePercent: number;
  /** Monthly price in EUR assumed for accounts without one, judged at the same percent; 0 turns it off. */
  readonly fallbackMonthlyEur: number;
  readonly now: () => Date;
}

const HOUR_MS = 3_600_000;
const MICRO = 1_000_000;
const MODELS_NAMED = 8;

const eur = (micro: number) => `EUR ${(micro / MICRO).toFixed(2)}`;
const total = (rows: readonly AccountSpend[]) => rows.reduce((s, r) => s + r.costMicroEur, 0);

function byAccount(rows: readonly AccountSpend[]): Map<string, AccountSpend[]> {
  const out = new Map<string, AccountSpend[]>();
  for (const r of rows) out.set(r.accountId, [...(out.get(r.accountId) ?? []), r]);
  return out;
}

function breakdown(rows: readonly AccountSpend[]): string {
  const named = rows
    .slice(0, MODELS_NAMED)
    .map((r) => `${r.provider}/${r.model} ${eur(r.costMicroEur)}`);
  const rest = rows.slice(MODELS_NAMED);
  if (rest.length) named.push(`${rest.length} more ${eur(total(rest))}`);
  return named.join(", ");
}

/**
 * Reports accounts whose AI spend is high against what they pay, once per account and month.
 * Accounts without a monthly price are judged against a monthly reference instead. It only
 * reports; model calls are not affected. Returns how many alerts it sent.
 */
export async function runSpendAlert(d: SpendAlertDeps): Promise<number> {
  const now = d.now();
  // The hour before is looked at too, so the last minutes of a day or month are not missed.
  const moments = [new Date(now.getTime() - HOUR_MS), now];
  const prices = new Map<string, number | null>();
  let sent = 0;

  const priceOf = async (accountId: string): Promise<number | null> => {
    if (!prices.has(accountId)) prices.set(accountId, await d.monthlyPriceEur(accountId));
    return prices.get(accountId) as number | null;
  };

  const check = async (
    from: Date,
    to: Date,
    marker: `notice:ai_spend:${string}`,
    judge: (
      price: number | null,
      spent: number,
    ) => { line: string; fields: Record<string, unknown> } | null,
  ) => {
    for (const [accountId, rows] of byAccount(await accountSpend(d.db, from, to))) {
      // One account that cannot be priced never holds back the others.
      try {
        const spent = total(rows);
        if (spent <= 0) continue;
        const found = judge(await priceOf(accountId), spent);
        if (!found) continue;
        if (!(await claimOnce(d.db, { accountId, periodStart: from }, marker))) continue;
        const { orgId, name } = rows[0] as AccountSpend;
        d.logger.warn(
          {
            signal: "metering.account_spend_alert",
            billing_account_id: accountId,
            org_id: orgId,
            spent_eur: Math.round(spent / 10_000) / 100,
            ...found.fields,
            models: rows.map((r) => ({
              provider: r.provider,
              model: r.model,
              eur: Math.round(r.costMicroEur / 10_000) / 100,
            })),
          },
          "account AI spend over its alert level",
        );
        const who = `${name ?? "unnamed"} (organisation ${orgId ?? "none"}, account ${accountId})`;
        await postCostAlert(
          d.alerts,
          `AI spend for ${who}: ${found.line} By model: ${breakdown(rows)}.`,
          d.logger,
          now,
        );
        sent++;
      } catch (err) {
        d.logger.warn({ err, billing_account_id: accountId }, "account AI spend not checked");
      }
    }
  };

  if (d.pricePercent > 0)
    for (const from of new Set(moments.map((m) => monthStart(m).getTime()))) {
      const month = new Date(from);
      await check(
        month,
        nextReset(month),
        `notice:ai_spend:price_${d.pricePercent}`,
        (price, spent) => {
          const reference = price ?? (d.fallbackMonthlyEur > 0 ? d.fallbackMonthlyEur : null);
          if (reference === null || spent < (reference * MICRO * d.pricePercent) / 100) return null;
          const percent = Math.round(spent / (reference * 10_000));
          const ym = month.toISOString().slice(0, 7);
          if (price === null)
            return {
              line: `${eur(spent)} in ${ym}, ${percent}% of EUR ${reference.toFixed(2)}, the monthly reference for an account without a monthly price (alert at ${d.pricePercent}%).`,
              fields: { rule: "monthly_reference", monthly_reference_eur: reference, percent },
            };
          return {
            line: `${eur(spent)} in ${ym}, ${percent}% of the EUR ${price.toFixed(2)} it pays a month (alert at ${d.pricePercent}%).`,
            fields: { rule: "monthly_price", monthly_price_eur: price, percent },
          };
        },
      );
    }
  return sent;
}

/** One log line per account, provider and model: this month's spend up to `to`. */
export async function logAccountSpend(db: Db, logger: Logger, to: Date): Promise<void> {
  // The run just after midnight on the 1st reports the month that ended.
  const from = monthStart(new Date(to.getTime() - 1));
  for (const r of await accountSpend(db, from, to))
    logger.info(
      {
        signal: "metering.account_spend",
        month: from.toISOString().slice(0, 7),
        org_id: r.orgId,
        billing_account_id: r.accountId,
        provider: r.provider,
        model: r.model,
        eur: Math.round(r.costMicroEur / 10_000) / 100,
      },
      "account AI spend this month",
    );
}
