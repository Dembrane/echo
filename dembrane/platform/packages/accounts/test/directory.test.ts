import { expect, test } from "bun:test";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createDb, schema } from "@dembrane/db";
import { readDirectory } from "../src/directory/export";
import { decodeSnapshot, encodeSnapshot, type Snapshot, VERSION } from "../src/directory/protocol";
import { admin, dropDatabase, freshDatabase } from "./helpers";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const audience = "https://staff.example.test";
const now = new Date("2026-01-02T12:00:00Z");
const base = {
  version: VERSION,
  organisationId: randomUUID(),
  capturedAt: now.toISOString(),
  audience,
  state: "retired",
} as const;
test("directory signatures bind the exact data, destination and validity period", () => {
  const value = encodeSnapshot(base, privateKey);
  expect(decodeSnapshot(value, publicKey, audience, now).data).toEqual(base);
  expect(() =>
    decodeSnapshot(value.replace("retired", "active"), publicKey, audience, now),
  ).toThrow("signature");
  expect(() => decodeSnapshot(value, publicKey, "https://other.example.test", now)).toThrow(
    "Misaddressed",
  );
  expect(() =>
    decodeSnapshot(value, publicKey, audience, new Date(now.getTime() + 900_001)),
  ).toThrow("expired");
  expect(() =>
    decodeSnapshot(value, publicKey, audience, new Date(now.getTime() - 30_001)),
  ).toThrow("expired");
  expect(() =>
    encodeSnapshot({ ...base, privateData: "private" } as Snapshot, privateKey),
  ).toThrow();
});

test.skipIf(!admin)(
  "only the requested organisation, account summary and workspace names leave echo",
  async () => {
    const name = `echo_directory_${randomUUID().replaceAll("-", "")}`;
    const db = createDb({ url: await freshDatabase(name), poolMax: 1 });
    try {
      const id = base.organisationId,
        other = randomUUID(),
        account = randomUUID(),
        workspace = randomUUID();
      await db.db.insert(schema.org).values([
        { id, name: "Example", description: "excluded text" },
        { id: other, name: "Another company" },
      ]);
      await db.db.insert(schema.billing_account).values({
        id: account,
        org_id: id,
        tier: "free",
        billing_email: "private@example.test",
        billing_address_line1: "excluded street",
      });
      await db.db.insert(schema.workspace).values({
        id: workspace,
        name: "Library",
        billing_account_id: account,
        org_id: id,
        context: "excluded context",
        settings: { hidden: "excluded data" },
      });
      const data = await readDirectory(db.db, id, audience);
      const out = encodeSnapshot(data, privateKey);
      expect(out).not.toContain("excluded");
      expect(out).not.toContain("private@example.test");
      expect(out).not.toContain(other);
      const verified = decodeSnapshot(out, publicKey, audience, new Date()).data;
      expect(verified).toMatchObject({
        state: "active",
        organisationId: id,
        accounts: [{ id: account, tier: "free" }],
        workspaces: [{ id: workspace, name: "Library" }],
      });
      await expect(readDirectory(db.db, randomUUID(), audience)).rejects.toThrow("Unknown");
      await db.client`update workspace set org_id=${other} where id=${workspace}`;
      expect(() =>
        encodeSnapshot(
          {
            ...data,
            state: "active",
            accounts: [],
            workspaces: [
              { id: workspace, name: "Library", billingAccountId: account, createdAt: null },
            ],
            memberCount: 0,
            name: "Example",
            partner: false,
            createdAt: null,
          },
          privateKey,
        ),
      ).toThrow("Hold");
      const cross = await readDirectory(db.db, other, audience);
      expect(() => encodeSnapshot(cross, privateKey)).toThrow("Hold");
      await db.client`update org set deleted_at=now() where id=${id}`;
      expect(await readDirectory(db.db, id, audience)).toEqual({
        ...base,
        capturedAt: expect.any(String),
      });
    } finally {
      await db.close();
      await dropDatabase(name);
    }
  },
  60000,
);
