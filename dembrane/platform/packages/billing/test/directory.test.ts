import { expect, test } from "bun:test";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { connect, createDb, createTestDatabase, schema } from "@dembrane/db";
import { readDirectory } from "../src/directory/export";
import { decodeSnapshot, encodeSnapshot, type Snapshot, VERSION } from "../src/directory/protocol";

const admin = process.env.TEST_DATABASE_ADMIN_URL;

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
    const db = createDb({ url: await createTestDatabase(admin as string, name), poolMax: 1 });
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
      expect(out).not.toContain("seatsUsed");
      const second = randomUUID(),
        member = randomUUID(),
        guest = randomUUID(),
        p = randomUUID(),
        sample = randomUUID();
      await db.db
        .insert(schema.workspace)
        .values({ id: second, name: "Studio", billing_account_id: account, org_id: id });
      await db.db.insert(schema.project).values(
        [p, sample].map((projectId) => ({
          id: projectId,
          is_conversation_allowed: true,
          is_sample: projectId === sample,
          workspace_id: workspace,
        })),
      );
      await db.db.insert(schema.conversation).values([
        { id: randomUUID(), project_id: p, duration: 4500, merged_transcript: "excluded audio" },
        { id: randomUUID(), project_id: p, duration: 800, deleted_at: new Date().toISOString() },
        { id: randomUUID(), project_id: p, duration: 900, created_at: "2001-01-01T00:00:00Z" },
        { id: randomUUID(), project_id: sample, duration: 9999 },
      ]);
      await db.db.insert(schema.app_user).values([
        { id: member, email: "customer@example.test" },
        { id: guest, email: "guest@dembrane.com" },
      ]);
      await db.db.insert(schema.workspace_membership).values([
        { id: randomUUID(), workspace_id: workspace, user_id: member, role: "member" },
        { id: randomUUID(), workspace_id: second, user_id: member, role: "external" },
        { id: randomUUID(), workspace_id: workspace, user_id: guest, role: "admin" },
      ]);
      const metered = encodeSnapshot(await readDirectory(db.db, id, audience, true), privateKey);
      for (const token of [p, sample, guest, member, "@", "excluded"])
        expect(metered).not.toContain(token);
      const measured = decodeSnapshot(metered, publicKey, audience, new Date()).data;
      if (measured.state !== "active") throw new Error("Missing active entry");
      expect(measured.accounts[0]?.seatsUsed).toBe(1);
      expect(measured.workspaces.find((w) => w.id === workspace)?.usage).toEqual({
        seconds: 4500,
        members: 1,
        externals: 0,
        observers: 0,
      });
      expect(measured.workspaces.find((w) => w.id === second)?.usage).toEqual({
        seconds: 0,
        members: 0,
        externals: 1,
        observers: 0,
      });
      await expect(readDirectory(db.db, randomUUID(), audience)).rejects.toThrow("Unknown");
      // Never file an external owner's activity under the host's directory entry.
      for (const patch of [
        { billed_to_workspace_id: second },
        { effective_client_team_id: other },
        { handoff_status: "pending" },
        { handoff_target_team_id: other },
        { usage_context: "external" },
      ]) {
        await db.client`update workspace set ${db.client(patch)} where id=${workspace}`;
        await expect(readDirectory(db.db, id, audience, true)).rejects.toThrow("Hold");
        await db.client`update workspace set billed_to_workspace_id=null,effective_client_team_id=null,
          handoff_status=null,handoff_target_team_id=null,usage_context=null where id=${workspace}`;
      }
      await db.client`update billing_account set workspace_id=${workspace} where id=${account}`;
      await expect(readDirectory(db.db, id, audience)).rejects.toThrow("Hold");
      await db.client`update billing_account set workspace_id=null where id=${account}`;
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
      const pool = connect(admin as string, { max: 1, onnotice: () => {} });
      try {
        await pool`drop database if exists ${pool(name)} with (force)`;
      } finally {
        await pool.end();
      }
    }
  },
  60000,
);
