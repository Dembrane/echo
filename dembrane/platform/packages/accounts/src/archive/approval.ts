import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { z } from "zod";
import { externalId, hash, requireArchive, sha256 } from "./model";

const roles = z.enum(["prepare", "publish"]);
export type Role = z.infer<typeof roles>;
export const trustSchema = z.strictObject({
  target: externalId,
  signers: z
    .array(
      z.strictObject({
        actor: externalId,
        role: roles,
        publicKey: z.string().startsWith("-----BEGIN PUBLIC KEY-----"),
      }),
    )
    .min(2),
});
export type Trust = z.infer<typeof trustSchema>;
export const approvalSchema = z.strictObject({
  actor: externalId,
  role: roles,
  batchDigest: hash,
  signature: z.string().base64(),
});
export type Approval = z.infer<typeof approvalSchema>;
const message = (role: Role, actor: string, digest: string) =>
  Buffer.from(JSON.stringify(["echo-archive-v1", role, actor, digest]));

export function approve(
  role: Role,
  actor: string,
  batchDigest: string,
  privateKey: string,
): Approval {
  const key = createPrivateKey(privateKey);
  requireArchive(key.asymmetricKeyType === "ed25519", "Expected an Ed25519 signing key");
  return {
    role,
    actor,
    batchDigest,
    signature: sign(null, message(role, actor, batchDigest), key).toString("base64"),
  };
}

export function checkApproval(trust: Trust, receipt: Approval, batchDigest: string, role: Role) {
  requireArchive(
    receipt.role === role && receipt.batchDigest === batchDigest,
    "Wrong approval or batch",
  );
  const actor = trust.signers.find((s) => s.actor === receipt.actor && s.role === role);
  requireArchive(actor, "Unauthorised archive operator");
  const key = createPublicKey(actor.publicKey);
  const bytes = Buffer.from(receipt.signature, "base64");
  requireArchive(
    key.asymmetricKeyType === "ed25519" &&
      bytes.length === 64 &&
      verify(null, message(role, actor.actor, batchDigest), key, bytes),
    "Invalid archive approval",
  );
  return sha256(key.export({ format: "der", type: "spki" }));
}

export function authorise(
  trust: Trust,
  batchDigest: string,
  prepare: Approval,
  publish?: Approval,
) {
  const key = checkApproval(trust, prepare, batchDigest, "prepare");
  if (publish) {
    const reviewer = checkApproval(trust, publish, batchDigest, "publish");
    requireArchive(
      prepare.actor.toLowerCase() !== publish.actor.toLowerCase() && key !== reviewer,
      "A second operator with a different key is required",
    );
  }
}
