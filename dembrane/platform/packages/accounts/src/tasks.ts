import { newId } from "@dembrane/core";
import { signingState, waitingToSign } from "./access";
import { identified } from "./billing-rules";
import type { AccountsDeps, Conn } from "./deps";
import { type BillingRow, type OpenTask, store, type TaskRow } from "./storage";
import type { TaskCode } from "./task-text";

const DAY_MS = 86_400_000;

export const TASK_KINDS = ["sign", "billing_details", "upload", "generic"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

/** Statuses in which a task waits on the customer, and so has the account's owner check in. */
export const WAITING_ON_CUSTOMER = ["open", "changes_requested"] as const;

/** Keep the same signing gates as the document and Tasks screens. Once the offer
 * expires it stops blocking its DPA, which has an independent signing period. */
export function actionableTasks(
  open: readonly OpenTask[],
  viewer: { userId: string; email: string; role: string },
  now: Date,
) {
  const whoSigns = open.filter(
    (t) => t.code === "who_signs" && t.doc && !t.first && waitingToSign(t.doc, now),
  );
  return open.filter((task) => {
    if (task.code === "who_signs") return whoSigns.includes(task);
    if (task.documentId && !task.doc) return false;
    if (task.kind !== "sign") return true;
    const { doc, first } = task;
    if (!doc || signingState(doc, first, now, viewer) !== "ready") return false;
    return !whoSigns.some(
      (q) =>
        q.documentId === task.documentId ||
        (doc.kind === "dpa" && !!task.dpaTextId && q.dpaTextId === task.dpaTextId),
    );
  });
}

export interface NewTask {
  /** A fixed id (demo seeds); otherwise a new one. */
  readonly id?: string;
  readonly orgId: string;
  /** Tasks echo creates carry a code and params; staff tasks a title and body. */
  readonly code?: TaskCode | null;
  readonly params?: Record<string, string> | null;
  readonly title: string | null;
  readonly body?: string | null;
  readonly kind: TaskKind;
  readonly documentId?: string | null;
  readonly dueOn?: string | null;
  readonly locked?: boolean;
  readonly unlockOnDocumentId?: string | null;
  readonly reminderIntervalDays?: number | null;
  /** False for a nudge that is no obligation: nobody is asked to check in on it. */
  readonly remind?: boolean;
  readonly createdBy?: string | null;
  /** Orders tasks made in one go; the page and the summary list by creation time. */
  readonly createdAt?: Date;
}

/** When the account's owner is first asked to check in on a task that opens now. */
export function firstReminder(d: AccountsDeps, now: Date, interval: number | null | undefined) {
  return new Date(now.getTime() + (interval ?? d.settings.reminderIntervalDays) * DAY_MS);
}

export async function createTask(d: AccountsDeps, tx: Conn, t: NewTask): Promise<TaskRow> {
  const now = t.createdAt ?? d.now();
  const id = t.id ?? newId();
  const locked = t.locked === true;
  const remind = t.remind !== false;
  await store.insertTask(tx, {
    id,
    orgId: t.orgId,
    code: t.code ?? null,
    params: t.params ?? null,
    title: t.code ? null : t.title,
    body: t.code ? null : (t.body ?? null),
    kind: t.kind,
    documentId: t.documentId ?? null,
    unlockOnDocumentId: t.unlockOnDocumentId ?? null,
    dueOn: t.dueOn ?? null,
    status: locked ? "locked" : "open",
    openedAt: locked ? null : now,
    nextReminderAt: locked || !remind ? null : firstReminder(d, now, t.reminderIntervalDays),
    reminderIntervalDays: t.reminderIntervalDays ?? null,
    createdBy: t.createdBy ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return (await store.taskById(tx, id)) as TaskRow;
}

/** Opens a locked task: its check-in interval starts now. */
export async function unlockTask(d: AccountsDeps, tx: Conn, t: TaskRow): Promise<void> {
  const now = d.now();
  await store.updateTask(tx, t.id, {
    status: "open",
    openedAt: now,
    nextReminderAt: firstReminder(d, now, t.reminderIntervalDays),
    updatedAt: now,
  });
}

/** Ends a task's check-ins: done, withdrawn, or waiting on us. */
export async function settleTask(
  d: AccountsDeps,
  tx: Conn,
  taskId: string,
  status: "done" | "withdrawn" | "submitted",
  extra: Parameters<typeof store.updateTask>[2] = {},
): Promise<void> {
  await store.updateTask(tx, taskId, {
    status,
    nextReminderAt: null,
    updatedAt: d.now(),
    ...extra,
  });
}

/**
 * Whether the organisation's stored billing details hold everything the billing form asks
 * for, so Exact can invoice without asking again. Who the customer is follows the country:
 * a number, the statement that there is no VAT number, or nothing outside the EU.
 */
export function billingComplete(b: BillingRow | null): boolean {
  if (!b) return false;
  const filled = (v: string | null) => v !== null && v.trim() !== "";
  return (
    filled(b.billing_legal_name) &&
    filled(b.billing_email) &&
    filled(b.billing_address_line1) &&
    filled(b.billing_postal_code) &&
    filled(b.billing_city) &&
    filled(b.billing_country) &&
    identified({
      country_code: b.billing_country_code,
      country: b.billing_country,
      vat_id: b.billing_vat_id,
      no_vat_number: b.no_vat_number,
      kvk_number: b.kvk_number,
      kbo_number: b.kbo_number,
    })
  );
}

/**
 * The billing details task exists from the start, locked until an offer is signed. Only
 * one is kept per organisation while it is not done or withdrawn. An organisation that
 * already completed it and whose stored details are complete gets none: a repeat offer
 * does not ask for the same details again. They change through the billing page.
 */
export async function ensureBillingTask(
  d: AccountsDeps,
  tx: Conn,
  orgId: string,
  createdBy: string | null,
): Promise<void> {
  const billingTasks = (await store.tasks(tx, orgId)).filter((t) => t.kind === "billing_details");
  if (billingTasks.some((t) => !["done", "withdrawn"].includes(t.status))) return;
  if (
    billingTasks.some((t) => t.status === "done") &&
    billingComplete(await store.billing(tx, orgId))
  )
    return;
  await createTask(d, tx, {
    orgId,
    code: "billing_details",
    params: {},
    title: null,
    kind: "billing_details",
    locked: true,
    createdBy,
  });
}
