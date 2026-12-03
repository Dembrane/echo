import { expect, test } from "bun:test";
import { ForbiddenError, UnauthenticatedError } from "@dembrane/core";
import type { Issue } from "@dembrane/legacy-shape";
import { AudioUrls, sanitizeFilenameComponent, uploadKeyName } from "../src/audio-urls";
import { ParticipantTokens } from "../src/participant-token";
import { InitiateBody } from "../src/portal/routes";
import { resolveConsentColumns } from "../src/portal/service";

const C = "c1000000-0000-4000-8000-000000000001";
const P = "f0000000-0000-4000-8000-000000000001";

test("a participant token names one conversation and project and cannot be forged", () => {
  const t = new ParticipantTokens("s".repeat(48), false);
  const token = t.issue({ conversationId: C, projectId: P });
  expect(t.read(token)).toEqual({ conversationId: C, projectId: P });
  expect(t.check(token, C, P)).toBe(true);
  expect(() => t.check(token, "other", P)).toThrow(ForbiddenError);
  expect(() => t.check(token, C, "other")).toThrow(ForbiddenError);
  expect(() => t.check(`${token}x`, C)).toThrow(ForbiddenError);
  expect(new ParticipantTokens("x".repeat(48), false).read(token)).toBeNull();
});

test("without a token the conversation id still works, until tokens are required", () => {
  expect(new ParticipantTokens("s".repeat(48), false).check(undefined, C)).toBe(false);
  expect(() => new ParticipantTokens("s".repeat(48), true).check(undefined, C)).toThrow(
    UnauthenticatedError,
  );
});

test("require rejects missing, wrong, and forged tokens even when PARTICIPANT_TOKEN_REQUIRED is false", () => {
  const t = new ParticipantTokens("s".repeat(48), false);
  const token = t.issue({ conversationId: C, projectId: P });

  expect(() => t.require(undefined, C, P)).toThrow(UnauthenticatedError);
  expect(() => t.require("", C, P)).toThrow(UnauthenticatedError);
  expect(() => t.require(token, "other", P)).toThrow(ForbiddenError);
  expect(() => t.require(token, C, "other")).toThrow(ForbiddenError);
  expect(() => t.require(`${token}x`, C, P)).toThrow(ForbiddenError);
  expect(() => new ParticipantTokens("x".repeat(48), false).require(token, C, P)).toThrow(
    ForbiddenError,
  );

  expect(t.require(token, C, P)).toEqual({ conversationId: C, projectId: P });
  expect(t.require(token, C)).toEqual({ conversationId: C, projectId: P });
});

test("stored audio paths round-trip to keys the way get_sanitized_s3_key parsed them", () => {
  const u = new AudioUrls("https://ams3.digitaloceanspaces.com", "dembrane");
  const key = `conversation/${C}/chunks/x-a.webm`;
  expect(u.fileUrl(key)).toBe(`https://ams3.digitaloceanspaces.com/dembrane/${key}`);
  expect(u.keyOf(u.fileUrl(key))).toBe(key);
  expect(u.keyOf(`${u.fileUrl(key)}?X-Amz-Signature=abc`)).toBe(key);
  expect(u.keyOf(`https://other.example/bucket/${key}`)).toBe(key);
  expect(u.keyOf(`/${key}`)).toBe(key);
  expect(u.keyOf("a.webm")).toBe("a.webm");
  expect(() => u.keyOf("../etc/passwd")).toThrow("path traversal");
  expect(() => u.keyOf(`${u.fileUrl("")}../x`)).toThrow("path traversal");
  expect(() => u.keyOf("")).toThrow("Empty file name");
});

test("file name components keep letters, digits, dash and underscore", () => {
  expect(sanitizeFilenameComponent("c1-ä_b/../x.mp3")).toBe("c1-ä_bxmp3");
});

test("an upload's key name is short and safe and keeps the extension", () => {
  expect(uploadKeyName("rec.webm")).toBe("rec.webm");
  expect(uploadKeyName("(Audio) Gesprek - deel 2.M4A")).toBe("Audio-Gesprek-deel-2.m4a");
  expect(uploadKeyName("Interview... deel 2.mp3")).toBe("Interview-deel-2.mp3");
  expect(uploadKeyName("../../etc/x.wav")).toBe("x.wav");
  expect(uploadKeyName("Café ñandú.ogg")).toBe("Café-ñandú.ogg");
  // macOS names spell an accent as letter plus combining mark.
  expect(uploadKeyName("Café ñandú.ogg".normalize("NFD"))).toBe("Café-ñandú.ogg");
  expect(uploadKeyName("a.verylongextension")).toBe("a.verylongex");
  expect(uploadKeyName(".m4a")).toBe("audio.m4a");
  expect(uploadKeyName("recording")).toBe("recording");
  expect(uploadKeyName("?.mp3")).toBe("audio.mp3");
  const long = uploadKeyName(`${"ab ".repeat(200)}.m4a`);
  expect(long.length).toBeLessThanOrEqual(84);
  expect(long.endsWith("ab.m4a")).toBe(true);
});

test("InitiateBody accepts optional consent and enforces max 32 chars on consent.version", () => {
  const withoutIssues: Issue[] = [];
  const without = InitiateBody.parse({ name: "P", pin: "" }, ["body"], withoutIssues);
  expect(withoutIssues).toEqual([]);
  expect(without).toMatchObject({ data: { consent: null } });

  const withIssues: Issue[] = [];
  const accepted = InitiateBody.parse(
    { name: "P", pin: "", consent: { accepted: true, version: "2026-11-30" } },
    ["body"],
    withIssues,
  );
  expect(withIssues).toEqual([]);
  expect(accepted).toMatchObject({
    data: { consent: { accepted: true, version: "2026-11-30" } },
  });

  const tooLongIssues: Issue[] = [];
  InitiateBody.parse(
    { name: "P", pin: "", consent: { accepted: true, version: "v".repeat(33) } },
    ["body"],
    tooLongIssues,
  );
  expect(tooLongIssues).toHaveLength(1);
  expect(tooLongIssues[0]?.type).toBe("string_too_long");

  const emptyIssues: Issue[] = [];
  InitiateBody.parse(
    { name: "P", pin: "", consent: { accepted: true, version: "" } },
    ["body"],
    emptyIssues,
  );
  expect(emptyIssues).toHaveLength(1);
  expect(emptyIssues[0]?.type).toBe("string_too_short");
});

test("resolveConsentColumns: basis from the server, version when a card was shown, accepted only on a consent basis", () => {
  const now = "2026-11-30T12:00:00.000Z";
  const v = "2026-11-30";
  expect(resolveConsentColumns("consent", { accepted: true, version: v }, now)).toEqual({
    consent_basis: "consent",
    consent_accepted_at: now,
    consent_version: v,
  });
  // Older clients send nothing: only the basis.
  for (const basis of ["client-managed", "dembrane-events", "consent"])
    expect(resolveConsentColumns(basis, null, now)).toEqual({
      consent_basis: basis,
      consent_accepted_at: null,
      consent_version: null,
    });
  // Notice-only cards have no checkbox, so a claimed acceptance is not recorded.
  for (const basis of ["client-managed", "dembrane-events"])
    expect(resolveConsentColumns(basis, { accepted: true, version: v }, now)).toEqual({
      consent_basis: basis,
      consent_accepted_at: null,
      consent_version: v,
    });
  expect(resolveConsentColumns("consent", { accepted: false, version: v }, now)).toEqual({
    consent_basis: "consent",
    consent_accepted_at: null,
    consent_version: v,
  });
});
