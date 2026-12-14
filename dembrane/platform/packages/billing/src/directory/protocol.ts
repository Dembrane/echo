import { createHash, type KeyObject, sign, verify } from "node:crypto";
import { z } from "zod";

export const VERSION = "dembrane.directory.v1";
const text = z.string().trim().min(1).max(255);
const timestamp = z.iso.datetime();
const id = z.uuid();
const total = z.number().int().nonnegative().max(2147483647);
const usage = z.strictObject({
  seconds: z.number().nonnegative().finite(),
  members: total,
  externals: total,
  observers: total,
});
const account = z.strictObject({
  id,
  workspaceId: id.nullable(),
  tier: text,
  status: text.nullable(),
  paymentMode: text,
  period: text.nullable(),
  seats: total.nullable(),
  percentDiscount: z.number().int().min(0).max(100).nullable().optional(),
  discountType: text.nullable().optional(),
  seatsUsed: total.optional(),
  expiresAt: timestamp.nullable(),
  createdAt: timestamp.nullable(),
});
const workspace = z.strictObject({
  id,
  name: text,
  billingAccountId: id,
  usage: usage.optional(),
  createdAt: timestamp.nullable(),
});
const frame = {
  version: z.literal(VERSION),
  audience: z.string().url().max(512),
  capturedAt: timestamp,
  organisationId: id,
};
const packet = z.discriminatedUnion("state", [
  z.strictObject({ ...frame, state: z.literal("retired") }),
  z.strictObject({
    ...frame,
    state: z.literal("active"),
    name: text,
    partner: z.boolean(),
    memberCount: z.number().int().nonnegative(),
    createdAt: timestamp.nullable(),
    accounts: z.array(account).max(500),
    workspaces: z.array(workspace).max(500),
  }),
]);
export type Snapshot = z.infer<typeof packet>;
export const MAX_BYTES = 1024 * 1024;
const prefix = Buffer.from(`${VERSION}\0`);
function checked(input: unknown) {
  const data = packet.parse(input);
  const url = new URL(data.audience);
  if (url.protocol !== "https:" || url.origin !== data.audience)
    throw new Error("Expected an HTTPS origin for directory delivery");
  if (data.state === "retired") return data;
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const workspaces = new Map(data.workspaces.map((w) => [w.id, w]));
  if (
    accounts.size !== data.accounts.length ||
    workspaces.size !== data.workspaces.length ||
    data.workspaces.some((w) => {
      const owner = accounts.get(w.billingAccountId);
      return (
        !owner ||
        (owner.workspaceId && owner.workspaceId !== w.id) ||
        (w.usage !== undefined) !== (owner.seatsUsed !== undefined) ||
        (!!w.usage && w.usage.members + w.usage.externals > (owner.seatsUsed ?? 0))
      );
    }) ||
    data.accounts.some(
      (a) => a.workspaceId && workspaces.get(a.workspaceId)?.billingAccountId !== a.id,
    )
  )
    throw new Error(
      "Hold for review. The billing references are ambiguous or cross organisation boundaries.",
    );
  return data;
}

function message(body: string) {
  return Buffer.concat([prefix, Buffer.from(body)]);
}
export function encodeSnapshot(data: Snapshot, key: KeyObject) {
  if (key.type !== "private" || key.asymmetricKeyType !== "ed25519")
    throw new Error("Expected a dedicated Ed25519 signing key");
  const body = JSON.stringify(checked(data));
  const result = JSON.stringify({
    body,
    signature: sign(null, message(body), key).toString("base64url"),
  });
  if (Buffer.byteLength(result) > MAX_BYTES) throw new Error("Directory entry too large");
  return result;
}

export function decodeSnapshot(input: string, key: KeyObject, audience: string, now: Date) {
  if (
    key.type !== "public" ||
    key.asymmetricKeyType !== "ed25519" ||
    Buffer.byteLength(input) > MAX_BYTES
  )
    throw new Error("Invalid directory envelope");
  const { body, signature } = z
    .strictObject({ body: z.string(), signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/) })
    .parse(JSON.parse(input));
  const bytes = Buffer.from(signature, "base64url");
  if (bytes.toString("base64url") !== signature || !verify(null, message(body), key, bytes))
    throw new Error("Invalid directory signature");
  const data = checked(JSON.parse(body));
  const age = now.getTime() - Date.parse(data.capturedAt);
  if (data.audience !== audience || !Number.isFinite(age) || age < -30_000 || age > 15 * 60_000)
    throw new Error("Misaddressed or expired directory entry");
  return { data, digest: createHash("sha256").update(body).digest("hex") };
}
