import { expect, test } from "bun:test";
import type { Db } from "@dembrane/db";
import { scopeResolver } from "../src/scope";

const ORG = "0192f5a0-0000-7000-8000-000000000001";
const ref = { kind: "org", id: ORG } as const;

/** A database that fails the first `failures` queries. */
function flaky(failures: number) {
  let calls = 0;
  const db = {
    execute: async () => {
      if (++calls <= failures) throw new Error("connection reset");
      return [{ org_id: ORG, workspace_id: null, project_id: null }];
    },
  } as unknown as Db;
  return { db, calls: () => calls };
}

test("a lookup that fails once is tried again", async () => {
  const f = flaky(1);
  expect(await scopeResolver(f.db)(ref)).toEqual([
    { orgId: ORG, workspaceId: null, projectId: null },
  ]);
  expect(f.calls()).toBe(2);
});

test("a lookup that fails twice is given up", async () => {
  const f = flaky(2);
  await expect(scopeResolver(f.db)(ref)).rejects.toThrow("connection reset");
  expect(f.calls()).toBe(2);
});
