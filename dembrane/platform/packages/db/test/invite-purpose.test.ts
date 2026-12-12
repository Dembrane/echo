import { describe, expect, test } from "bun:test";
import { connect, createTestDatabase } from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const migration = await Bun.file(
  new URL("../migrations/0074_expand_org_invite_purpose.sql", import.meta.url),
).text();

type TestDb = ReturnType<typeof connect>;
async function inDatabase(f: (db: TestDb) => Promise<void>) {
  const name = `invite_purpose_${process.pid}`;
  const url = await createTestDatabase(admin as string, name);
  const db = connect(url, { max: 1, onnotice: () => {} });
  try {
    await f(db);
  } finally {
    await db.end();
    const control = connect(admin as string, { max: 1, onnotice: () => {} });
    try {
      await control.unsafe(`drop database if exists "${name}" with (force)`);
    } finally {
      await control.end();
    }
  }
}
async function migrateTwice(db: TestDb) {
  for (let i = 0; i < 2; i++)
    await db.begin(async (tx) => {
      for (const statement of migration.split("--> statement-breakpoint"))
        if (statement.trim()) await tx.unsafe(statement);
    });
}
run("invitation purpose migration", () => {
  test(
    "preserves live shared links, isolates ordinary roles and never revives older links",
    () =>
      inDatabase(async (db) => {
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
        await migrateTwice(db);
        const invitations = await db`select id, purpose, role, expires_at from org_invite`;
        expect(invitations).toHaveLength(6);
        const original = invitations.find((i) => i.id === signer);
        expect(original?.purpose).toBe("signer");
        expect(invitations.find((i) => i.id === member)?.purpose).toBe("membership");
        expect(invitations.find((i) => i.id === room)?.purpose).toBe("room");
        const [split] = await db`select i.purpose, i.role, i.expires_at from account_room_person r
        join org_invite i on i.id = r.org_invite_id where r.email = 'shared@example.test'`;
        expect(split).toEqual({
          purpose: "room",
          role: "member",
          expires_at: original?.expires_at,
        });
        const promote = async () => {
          await db`update org_invite set role = 'admin' where id = ${room}`;
        };
        await expect(promote()).rejects.toThrow("org_invite_purpose_check");
      }),
    60_000,
  );

  test(
    "preserves accepted grants, never guesses from prior accounts or later membership",
    () =>
      inDatabase(async (db) => {
        const org = crypto.randomUUID();
        await db`insert into org (id,name) values (${org},'One')`;
        const cases = [
          "accepted",
          "inbox",
          "stale",
          "direct",
          "withdrawn",
          "unverified",
          "pending",
          "recycled",
        ] as const;
        for (const kind of cases) {
          const email = `${kind}@example.test`;
          const issued = crypto.randomUUID();
          const user = crypto.randomUUID();
          const auth = crypto.randomUUID();
          const person = crypto.randomUUID();
          const accepted = ["accepted", "inbox", "unverified", "recycled"].includes(kind);
          const hasFK = kind === "inbox" || kind === "pending";
          await db`insert into auth_user(id,name,email,email_verified) values (${auth},${kind},${email},${kind !== "unverified"})`;
          await db`insert into app_user(id,directus_user_id) values(${user},${auth})`;
          if (kind !== "pending")
            await db`insert into org_membership(id,org_id,user_id,role,created_at)
          values(gen_random_uuid(),${org},${user},'member',
          case when ${kind === "recycled" || kind === "stale"} then now() else now() - interval '39 days' end)`;
          await db`insert into org_invite(id,org_id,email,role,created_at,expires_at,accepted_at,deleted_at)
          values (${issued},${org},${email},'member',now() - interval '42 days',
            case when ${kind === "pending"} then now() + interval '1 day' else now() - interval '36 days' end,
            case when ${accepted} then now() - interval '38 days' end,
            case when ${kind === "withdrawn"} then now() - interval '38 days' end)`;
          await db`insert into account_room_person(id,org_id,email,name,app_user_id,access_granted_at,org_invite_id)
          values (${person},${org},${email},${kind},${accepted ? null : user},now()-interval '40 days',${hasFK ? issued : null})`;
          await db`insert into account_event(id, org_id,actor_kind,type,subject_id,created_at)
          values (gen_random_uuid(),${org},'customer','room.person_invited',${person},now() - interval '40 days')`;
          if (kind === "direct")
            await db`insert into account_event(id,org_id,actor_kind,type,subject_id)
            values (gen_random_uuid(),${org},'customer','room.person_added',${person})`;
        }
        await migrateTwice(db);
        const people = await db`select r.name, r.app_user_id = u.id as bound,
          i.purpose, i.accepted_at is not null as accepted
        from account_room_person r join auth_user a on a.email=r.email
        join app_user u on u.directus_user_id=a.id left join org_invite i on i.id=r.org_invite_id`;
        expect(people).toHaveLength(cases.length);
        expect(
          people
            .filter((row) => row.bound)
            .map((row) => row.name)
            .sort(),
        ).toEqual(["accepted", "direct", "inbox"]);
        for (const kind of ["accepted", "inbox"])
          expect(people.find((row) => row.name === kind)).toMatchObject({
            purpose: "room",
            accepted: true,
          });
        expect(people.find((row) => row.name === "direct")?.purpose).toBeNull();
        expect((await db`select count(*)::int as n from org_membership`)[0]?.n).toBe(
          cases.length - 1,
        );
      }),
    60_000,
  );
});
