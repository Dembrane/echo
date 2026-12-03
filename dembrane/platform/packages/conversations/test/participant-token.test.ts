import { expect, test } from "bun:test";
import { ForbiddenError, type PlatformError } from "@dembrane/core";
import { ParticipantTokens } from "../src/participant-token";

const C = "C1000000-0000-4000-8000-00000000000A";
const P = "f0000000-0000-4000-8000-000000000001";
const tokens = new ParticipantTokens("s".repeat(48), false);

test("a share token reads back as the lowercase conversation id", () => {
  const token = tokens.issueShare(C);
  expect(token).toStartWith("r1.");
  expect(token).toHaveLength(62);
  expect(tokens.readShare(token)).toBe(C.toLowerCase());
});

test("the same id gives the same token, and the token shows no id", () => {
  const token = tokens.issueShare(C);
  expect(tokens.issueShare(C.toLowerCase())).toBe(token);
  expect(tokens.issueShare("c1000000-0000-4000-8000-00000000000b")).not.toBe(token);
  const hex = C.replace(/-/g, "").toLowerCase();
  expect(token.toLowerCase()).not.toContain(hex.slice(0, 8));
  expect(Buffer.from(token.slice(3), "base64url").toString("hex")).not.toContain(hex);
});

test("a flipped character, a foreign secret or a malformed token gives null", () => {
  const token = tokens.issueShare(C);
  for (let i = 3; i < token.length; i++) {
    const flipped = token.slice(0, i) + (token[i] === "A" ? "B" : "A") + token.slice(i + 1);
    expect(tokens.readShare(flipped)).toBeNull();
  }
  expect(new ParticipantTokens("x".repeat(48), false).readShare(token)).toBeNull();
  for (const bad of ["", "r1", "r1.", `${token}.x`, `p1.${token.slice(3)}`, "r1.!!!"])
    expect(tokens.readShare(bad)).toBeNull();
});

test("issueShare throws on a non-UUID", () => {
  expect(() => tokens.issueShare("not-a-uuid")).toThrow();
});

test("a participant token is not a share token", () => {
  expect(tokens.readShare(tokens.issue({ conversationId: C, projectId: P }))).toBeNull();
});

const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof ForbiddenError ? [e.status, (e as PlatformError).code] : e;
  }
  return "accepted";
};

test("a share token is refused as a participant token (403 participant.token_invalid)", () => {
  const share = tokens.issueShare(C);
  const id = C.toLowerCase();
  const refused = [403, "participant.token_invalid"];
  for (const t of [tokens, new ParticipantTokens("s".repeat(48), true)]) {
    expect(refusal(() => t.check(share, id, P))).toEqual(refused);
    expect(refusal(() => t.check(share, id))).toEqual(refused);
    expect(refusal(() => t.require(share, id, P))).toEqual(refused);
    expect(refusal(() => t.require(share, id))).toEqual(refused);
  }
});
