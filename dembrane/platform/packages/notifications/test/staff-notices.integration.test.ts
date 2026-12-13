import { expect, test } from "bun:test";
import { staffNoticeRecipients } from "@dembrane/access";
import { newId } from "@dembrane/core";
import { connect, createDb, createTestDatabase } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import { listNotifications, markAllRead, markRead, unreadCount } from "../src/service";
import { notificationStorage } from "../src/storage";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const fixture = admin ? test : test.skip;
fixture(
  "the bell, badge and mark-read actions use live grants, including for previously delivered alerts",
  async () => {
    const name = `staff_notices_${process.pid}`;
    const url = await createTestDatabase(admin!, name);
    const { db, close } = createDb({ url, poolMax: 2 });
    const sql = connect(url, { max: 1, onnotice: () => {} });
    try {
      const role = newId(),
        user = newId(),
        id = newId(),
        grant = newId();
      await sql`insert into directus_roles(id,name) values(${role},'Administrator')`;
      await sql`insert into directus_users(id,role,status) values(${user},${role},'active')`;
      await sql`insert into app_user(id,directus_user_id) values(${id},${user})`;
      const grants = async () => staffNoticeRecipients(db, "EXTERNAL_CREATED_ORG");
      expect(await grants()).toEqual([]);
      await sql`insert into staff_policy_grant(id,app_user_id,policy,access,reason,created_at)
    values(${grant},${id},'staff:partners','read','partner work',now()-interval '2 days')`;
      expect(await grants()).toEqual([id]);
      await sql`update directus_users set status='suspended' where id=${user}`;
      expect(await grants()).toEqual([]);
      await sql`update directus_users set status='active' where id=${user}`;
      const viewer: Signed = {
        isStaff: true,
        appUserId: id,
        directusUserId: user,
        staffReadOnly: ["staff:partners"],
      };
      const store = notificationStorage(db);
      const partner = newId(),
        personal = newId();
      await sql`insert into notification(id,event_code,audience_user_id,title,created_at) values
    (${personal},'WORKSPACE_CREATED',${id},'My workspace',now()-interval '1 day'),
    (${partner},'EXTERNAL_CREATED_ORG',${id},'Partner customer',now()-interval '2 hours'),
    (gen_random_uuid(),'ONBOARDING_PROBLEM_SHARED',${id},'Customer problem',now()-interval '1 hour')`;
      const list = async (who: Signed) =>
        (await listNotifications(store, who, { limit: 2, unread_only: false }, new Date())).map(
          (r) => r.id,
        );
      expect(await list(viewer)).toEqual([partner, personal]);
      expect(await list({ ...viewer, isStaff: false })).toEqual([personal]);
      expect(await list({ ...viewer, staffReadOnly: [] })).toEqual([personal]);
      expect(await unreadCount(store, viewer, new Date())).toEqual({ unread: 2 });
      await sql`update staff_policy_grant set revoked_at=now(),revoked_reason='left team' where id=${grant}`;
      expect(await list(viewer)).toEqual([personal]);
      expect(await grants()).toEqual([]);
      await sql`insert into staff_policy_grant(id,app_user_id,policy,access,reason)
    values(gen_random_uuid(),${id},'staff:partners','write','new project')`;
      expect(await list(viewer)).toEqual([personal]);
      expect(await unreadCount(store, viewer, new Date())).toEqual({ unread: 1 });
      await expect(markRead(store, viewer, partner, new Date())).rejects.toMatchObject({
        code: "notification.not_found",
      });
      expect(await markAllRead(store, viewer, new Date())).toEqual({ status: "read", marked: 1 });
      expect(await sql`select id from notification where read_at is null`).toHaveLength(2);
    } finally {
      await sql.end();
      await close();
      const root = connect(admin!, { max: 1, onnotice: () => {} });
      await root.unsafe(`drop database if exists ${name} with (force)`);
      await root.end();
    }
  },
  30_000,
);
