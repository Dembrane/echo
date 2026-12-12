import { type Db, schema } from "@dembrane/db";
import { and, isNotNull, lte, sql } from "drizzle-orm";

export const ROOM_ACTIVITY_MONTHS = 12;

/** UTC calendar months. On a leap day use the last day of the previous February. */
export function roomActivityCutoff(now: Date) {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - ROOM_ACTIVITY_MONTHS);
  if (cutoff.getUTCDate() !== now.getUTCDate()) cutoff.setUTCDate(0);
  return cutoff;
}

/**
 * Resource opens are daily totals. Old totals that spanned multiple days cannot
 * be separated and expire as soon as the oldest contributing open expires.
 * Item events also have a cached count and last viewer on the item.
 */
export async function purgeRoomActivity(db: Db, now: Date) {
  const cutoff = roomActivityCutoff(now);
  await db.transaction(async (tx) => {
    await tx
      .delete(schema.account_resource_open)
      .where(lte(schema.account_resource_open.firstOpenedAt, cutoff));
    const links = schema.account_resource_share_link;
    await tx
      .update(links)
      .set({ viewCount: 0, lastViewedAt: null })
      .where(and(lte(links.createdAt, cutoff), isNotNull(links.lastViewedAt)));
    await tx.execute(sql`
    with expired as (
      delete from account_room_view_event where viewed_at <= ${cutoff.toISOString()}::timestamptz
      returning room_item_id
    ), totals as (
      select room_item_id, count(*)::int as n from expired group by room_item_id
    )
    update account_room_item i set view_count=greatest(0,i.view_count-totals.n)
    from totals where i.id=totals.room_item_id
  `);
    await tx
      .update(schema.account_room_item)
      .set({ viewCount: 0, lastViewedAt: null, lastViewedByEmail: null })
      .where(lte(schema.account_room_item.lastViewedAt, cutoff));
  });
}
