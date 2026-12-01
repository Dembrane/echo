import { expect, test } from "bun:test";
import { isDefaultOrgName } from "@dembrane/tenancy";
import { hashMatches, inviteAcceptUrl, inviteHash, urlencode } from "../src/invites/hash";
import { isOutsider, rank } from "../src/invites/membership";
import { flagReview, problemFrom } from "../src/onboarding";
import { passwordProblems } from "../src/password";
import { fileTitle } from "../src/settings";

test("invite hash is the first 32 hex chars of HMAC-SHA256 and compares in constant time", () => {
  // Same value Python's hmac.new(secret, id, sha256).hexdigest()[:32] gives.
  const h = inviteHash("secret", "aa000000-0000-4000-8000-000000000001");
  expect(h).toMatch(/^[0-9a-f]{32}$/);
  expect(hashMatches("secret", "aa000000-0000-4000-8000-000000000001", h)).toBe(true);
  expect(hashMatches("secret", "aa000000-0000-4000-8000-000000000001", "short")).toBe(false);
});

test("urlencode follows Python's quote_plus", () => {
  expect(urlencode({ a: "x y", b: "a+b@c.d~!*" })).toBe("a=x+y&b=a%2Bb%40c.d~%21%2A");
  expect(
    inviteAcceptUrl({
      type: "workspace",
      dashboardUrl: "https://d",
      hash: "h",
      inviterName: "Ann",
      subjectName: "Team A",
      role: "member",
      email: "a@b.co",
    }),
  ).toBe("https://d/invite/accept?iss=Ann&role=member&email=a%40b.co&h=h&ws=Team+A");
});

test("outsiders are external and observer; unknown roles rank 0 unless told otherwise", () => {
  expect(isOutsider("observer")).toBe(true);
  expect(isOutsider("member")).toBe(false);
  expect(rank("owner")).toBe(5);
  expect(rank("nonsense")).toBe(0);
  expect(rank("nonsense", -1)).toBe(-1);
});

test("onboarding follow-up flags come from q1, q2 and the last q3", () => {
  expect(
    flagReview([
      { q1: ["Internal", "With clients"] },
      { q2: " Yes " },
      { q3: "Yes" },
      { q3: "No" },
    ]),
  ).toEqual({
    partner: true,
    highRisk: true,
    training: "no",
  });
  expect(flagReview([1, { q2: false }])).toEqual({
    partner: false,
    highRisk: false,
    training: null,
  });
});

test("the problem to solve is the last string q4, trimmed and cut at 5000 characters", () => {
  expect(problemFrom([{ q1: "internal" }, { q4: "  first  " }, { q4: " Too many notes. " }])).toBe(
    "Too many notes.",
  );
  expect(problemFrom([{ q4: ` ${"a".repeat(6000)} ` }])).toBe("a".repeat(5000));
  // A later non-string q4 does not hide the last string one.
  expect(problemFrom([{ q4: "kept" }, { q4: 42 }])).toBe("kept");
});

test("no problem text when q4 is missing, not a string or blank", () => {
  expect(problemFrom([])).toBeNull();
  expect(problemFrom([{ q1: "internal" }, { q2: "no" }])).toBeNull();
  expect(problemFrom([{ q4: 7 }, { q4: ["a"] }, { q4: null }, 1, null])).toBeNull();
  expect(problemFrom([{ q4: "   " }])).toBeNull();
});

test("a q4 entry does not change the follow-up flags", () => {
  const base = [{ q1: "internal" }, { q2: "no" }];
  expect(flagReview([...base, { q4: "We serve clients with high-risk yes" }])).toEqual(
    flagReview(base),
  );
});

test("password policy lists every unmet rule", () => {
  expect(passwordProblems("abc")).toEqual([
    "Password must be at least 8 characters",
    "Password must contain an uppercase letter",
    "Password must contain a number",
    "Password must contain a symbol",
  ]);
  expect(passwordProblems("Str0ng!pass")).toEqual([]);
});

test("password length counts code points, so an emoji is one character (the form counts the same)", () => {
  // Eight UTF-16 units, seven characters.
  expect(passwordProblems("Ab1!xy\u{1F600}")).toEqual(["Password must be at least 8 characters"]);
  expect(passwordProblems("Ab1!xyz\u{1F600}")).toEqual([]);
});

test("upload titles read like Directus's", () => {
  expect(fileTitle("my_avatar-2.png")).toBe("My Avatar 2");
});

test("isDefaultOrgName matches auto-generated onboarding names so the share gate arms", () => {
  expect(isDefaultOrgName("Jane's Organisation")).toBe(true);
  expect(isDefaultOrgName("My Organisation")).toBe(true);
  expect(isDefaultOrgName("  Alex's Organisation  ")).toBe(true);
  expect(isDefaultOrgName("City of Utrecht")).toBe(false);
  expect(isDefaultOrgName("Community Health Team")).toBe(false);
});
