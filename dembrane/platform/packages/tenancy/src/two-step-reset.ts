import { endLapsedBackup, resetTwoStep } from "@dembrane/auth";
import { localesOfAppUsers, translator } from "@dembrane/i18n";
import { sql } from "drizzle-orm";
import type { Conn } from "./db";
import { ownerNoticeEmail } from "./emails";
import { emailJob, type JobSink } from "./jobs";
import { tellOwners } from "./owner-notices";
import { staffAppUserIds } from "./storage/notifications";
import { appUsersByIds } from "./storage/people";

export interface TwoStepPerson {
  readonly appUserId: string;
  /** The sign-in account. */
  readonly accountId: string;
  readonly name: string;
  readonly email: string;
}

/**
 * Takes a person's two-step away inside the caller's transaction: they are signed out, and
 * they and the owners of `orgIds` hear. `by` null is dembrane support.
 */
export async function removeTwoStep(
  tx: Conn,
  jobs: JobSink,
  now: Date,
  person: TwoStepPerson,
  orgIds: readonly string[],
  by: { appUserId: string; name: string } | null,
): Promise<void> {
  await resetTwoStep(tx as never, person.accountId);
  await endLapsedBackup(tx, person.accountId, "two_step");
  for (const orgId of orgIds)
    await tellOwners(tx, jobs, now, orgId, [{ what: "two_step_reset", name: person.name }], by);
  if (!person.email) return;
  const locale = (await localesOfAppUsers(tx, [person.appUserId])).get(person.appUserId);
  const tr = translator(locale);
  await jobs.enqueue(
    emailJob,
    {
      to: person.email,
      ...ownerNoticeEmail(
        {
          title: tr("notice.two_step.yours_reset"),
          message: tr("notice.two_step.yours_reset_body", {
            name: by?.name ?? "dembrane support",
          }),
        },
        locale,
      ),
    },
    { tx },
  );
}

/** The account behind an address, for dembrane support. */
export async function findTwoStepPerson(db: Conn, email: string): Promise<TwoStepPerson | null> {
  const [row] = (await db.execute(sql`
    select a.id::text as app_user_id, u.id::text as account_id, a.display_name, u.email
    from auth_user u join app_user a on a.directus_user_id = u.id
    where lower(u.email) = lower(${email.trim()})`)) as unknown as {
    app_user_id: string;
    account_id: string;
    display_name: string | null;
    email: string;
  }[];
  return row
    ? {
        appUserId: row.app_user_id,
        accountId: row.account_id,
        name: row.display_name || row.email,
        email: row.email,
      }
    : null;
}

/** A staff account's two-step is watched by the other staff: each of them hears. */
async function tellStaff(
  tx: Conn,
  jobs: JobSink,
  person: TwoStepPerson,
  by: string,
): Promise<void> {
  const ids = await staffAppUserIds(tx);
  if (!ids.includes(person.appUserId)) return;
  const staff = await appUsersByIds(tx, ids);
  const actor = staff.find((s) => s.directus_user_id === by);
  const others = staff.filter((s) => s !== actor && s.id !== person.appUserId && s.email);
  const locales = await localesOfAppUsers(
    tx,
    others.map((s) => s.id),
  );
  for (const other of others) {
    const locale = locales.get(other.id);
    const tr = translator(locale);
    await jobs.enqueue(
      emailJob,
      {
        to: other.email as string,
        ...ownerNoticeEmail(
          {
            title: tr("notice.two_step.reset", { name: person.name }),
            message: tr("notice.two_step.staff_reset_body", {
              name: actor?.display_name || actor?.email || "dembrane support",
            }),
          },
          locale,
        ),
      },
      { tx },
    );
  }
}

/**
 * Support's reset, for someone no single organisation may reset. The owners of every
 * organisation they belong to hear, and for a staff account so do the other staff.
 */
export async function supportResetTwoStep(
  db: Conn,
  jobs: JobSink,
  person: TwoStepPerson,
  now: Date,
  by: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const orgs = (await tx.execute(sql`
      select distinct x.org_id::text as org_id from (
        select m.org_id from org_membership m
          where m.user_id = ${person.appUserId}::uuid and m.deleted_at is null
        union
        select w.org_id from workspace_membership wm join workspace w on w.id = wm.workspace_id
          where wm.user_id = ${person.appUserId}::uuid
            and wm.deleted_at is null and w.deleted_at is null
      ) x join org o on o.id = x.org_id where o.deleted_at is null`)) as unknown as {
      org_id: string;
    }[];
    await removeTwoStep(
      tx,
      jobs,
      now,
      person,
      [...orgs].map((o) => o.org_id),
      null,
    );
    await tellStaff(tx, jobs, person, by);
  });
}
