import { describe, expect, test } from "bun:test";
import { connect, createTestDatabase, migrationSchemaHash } from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;

describe("migrationSchemaHash", () => {
  test("returns a stable 12-char hex digest", () => {
    const a = migrationSchemaHash();
    const b = migrationSchemaHash();
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(a).toBe(b);
  });
});

run("createTestDatabase", () => {
  test("creates isolated migrated databases safely under parallel calls", async () => {
    const names = Array.from({ length: 6 }, (_, i) => `tpl_parallel_${process.pid}_${i}`);
    const urls = await Promise.all(names.map((n) => createTestDatabase(admin as string, n)));
    expect(urls).toHaveLength(6);

    // Every cloned database has the migrated schema and is isolated from its siblings.
    const marker = `org-${crypto.randomUUID()}`;
    const first = connect(urls[0] as string, { max: 1, onnotice: () => {} });
    const second = connect(urls[1] as string, { max: 1, onnotice: () => {} });
    try {
      await first`insert into org (id, name) values (${crypto.randomUUID()}, ${marker})`;
      const inFirst = await first`select count(*)::int as c from org where name = ${marker}`;
      const inSecond = await second`select count(*)::int as c from org where name = ${marker}`;
      expect(inFirst[0]?.c).toBe(1);
      expect(inSecond[0]?.c).toBe(0);
    } finally {
      await first.end();
      await second.end();
      const a = connect(admin as string, { max: 1, onnotice: () => {} });
      try {
        for (const n of names) await a.unsafe(`drop database if exists "${n}" with (force)`);
      } finally {
        await a.end();
      }
    }
  }, 60_000);
});
