import { describe, expect, test } from "bun:test";
import { connect, createTestDatabase } from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const migration = await Bun.file(
  new URL("../migrations/0074_expand_org_invite_purpose.sql", import.meta.url),
).text();

run("invitation purpose migration", () => {
  test("preserves live shared links, isolates ordinary roles and never revives older links", async () => {
    const name = `invite_purpose_${process.pid}`;
    const url = await createTestDatabase(admin as string, name);
    const db = connect(url, { max: 1, onnotice: () => {} });
    try {
      const org = crypto.randomUUID();
      const other = crypto.randomUUID();
      const signer = crypto.randomUUID();
      const member = crypto.randomUUID();
      const room = crypto.randomUUID();
      await db`insert into org (id, name) values (${org}, 'One'), (${other}, 'Two')`;
      await db`insert into org_invite (id, org_id, email, role, created_at, expires_at) values
        (${signer}, ${org}, 'shared@example.test', 'billing', now() - interval '1 day', now() + interval '2 days'),
        (${member}, ${other}, 'shared@example.test', 'billing', now() - interval '1 day', now() + interval '2 days'),
        (${room}, ${org}, 'room@example.test', 'member', now(), now() + interval '30 days'),
        (gen_random_uuid(), ${org}, 'later@example.test', 'member', now(), now() + interval '7 days'),
        (gen_random_uuid(), ${org}, 'expired@example.test', 'billing', now() - interval '4 days', now() - interval '1 day')`;
      await db`insert into account_room_person (id, org_id, email, name, access_granted_at, org_invite_id) values
        (gen_random_uuid(), ${org}, 'room@example.test', 'Room', now(), ${room}),
        (gen_random_uuid(), ${org}, 'shared@example.test', 'Shared', now(), null),
        (gen_random_uuid(), ${org}, 'later@example.test', 'Later', now() - interval '1 day', null),
        (gen_random_uuid(), ${org}, 'expired@example.test', 'Expired', now() - interval '2 days', null)`;
      await db`insert into account_event (id, org_id, actor_kind, type, subject_id)
        select gen_random_uuid(), org_id, 'customer', 'room.person_invited', id::text from account_room_person`;
      for (const id of [signer, member])
        await db`insert into account_event (id, org_id, actor_kind, type, detail)
          values (gen_random_uuid(), ${org}, 'customer', 'document.signer_named',
            json_build_object('invite_id', ${id}::text, 'email', 'Shared@example.test'))`;
      for (let i = 0; i < 2; i++)
        await db.begin(async (tx) => {
          for (const statement of migration.split("--> statement-breakpoint"))
            if (statement.trim()) await tx.unsafe(statement);
        });
      const invitations = await db`select id, purpose, role, expires_at from org_invite`;
      expect(invitations).toHaveLength(6);
      const original = invitations.find((i) => i.id === signer);
      expect(original?.purpose).toBe("signer");
      expect(invitations.find((i) => i.id === member)?.purpose).toBe("membership");
      expect(invitations.find((i) => i.id === room)?.purpose).toBe("room");
      const [split] = await db`select i.purpose, i.role, i.expires_at from account_room_person r
        join org_invite i on i.id = r.org_invite_id where r.email = 'shared@example.test'`;
      expect(split).toEqual({ purpose: "room", role: "member", expires_at: original?.expires_at });
      const promote = async () => {
        await db`update org_invite set role = 'admin' where id = ${room}`;
      };
      await expect(promote()).rejects.toThrow("org_invite_purpose_check");
    } finally {
      await db.end();
      const control = connect(admin as string, { max: 1, onnotice: () => {} });
      try {
        await control.unsafe(`drop database if exists "${name}" with (force)`);
      } finally {
        await control.end();
      }
    }
  }, 60_000);
});
