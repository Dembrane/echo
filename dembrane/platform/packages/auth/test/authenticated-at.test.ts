import { describe, expect, test } from "bun:test";
import { sessionAuthenticatedAt } from "../src/org-sign-in";

// When a session counts its sign-in from, where no integration test can make the sign-in:
// Google's own callback, and a session that replaces another.

const ctx = (path: string, current?: { userId: string; authenticatedAt: Date | null }) =>
  ({
    path,
    headers: new Headers(),
    context: {
      session: current && {
        user: { id: current.userId },
        session: { authenticatedAt: current.authenticatedAt },
      },
    },
  }) as never;

describe("when a new session's sign-in happened", () => {
  const session = { userId: "u1" };
  const yesterday = new Date(Date.now() - 86_400_000);

  test("never recently through Google, which says nothing of its age", () => {
    for (const path of ["/callback/:id", "/sign-in/social"])
      expect(sessionAuthenticatedAt(ctx(path), session)).toEqual(new Date(0));
  });

  test("by the session itself for a password or an emailed code", () => {
    for (const path of ["/sign-in/email", "/sign-in/email-otp", "/two-factor/verify-totp"])
      expect(sessionAuthenticatedAt(ctx(path), session)).toBeNull();
  });

  test("no later than before for a session that replaces another", () => {
    const current = { userId: "u1", authenticatedAt: yesterday };
    for (const path of ["/change-password", "/two-factor/disable"])
      expect(sessionAuthenticatedAt(ctx(path, current), session)).toEqual(yesterday);
    // Someone else's session in the same browser passes nothing on.
    expect(sessionAuthenticatedAt(ctx("/change-password", current), { userId: "u2" })).toBeNull();
  });
});
