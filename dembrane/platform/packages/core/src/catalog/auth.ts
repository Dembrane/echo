import type { Codes } from "./types";

/** Who the caller is: sessions, tokens and sign-in. */
export const auth = {
  "auth.confirmation_required": {
    action: "retry",
    detail: "Confirm your identity to continue.",
    description: "A signature, signer change or access grant needs a recent check on this browser.",
  },
  "auth.confirmation_changed": {
    action: "retry",
    detail: "Your sign-in has changed. Check your account and try again.",
    description: "The sign-in changed between requesting confirmation and completing the action.",
  },
  "auth.session_expired": {
    action: "sign_in",
    detail: "Invalid session",
    description: "The request carried no valid session: never signed in, signed out, or expired.",
  },
  "auth.token_invalid": {
    action: "sign_in",
    detail: "Invalid or expired token",
    audience: "developer",
    description: "A bearer token is missing, malformed, revoked or expired.",
  },
  "auth.user_required": {
    action: "sign_in",
    detail: "Authenticated user required.",
    description: "A per-user rate limit ran without a signed-in user id; answers 403.",
  },
  "auth.token_required": {
    action: "sign_in",
    detail: "Bearer token required",
    audience: "developer",
    description: "An agent route was called without an Authorization bearer token.",
  },
} as const satisfies Codes<"auth">;
