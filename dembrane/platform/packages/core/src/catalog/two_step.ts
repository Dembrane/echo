import type { Codes } from "./types";

/** Organisations that require two-step sign-in (the Security page's Sign-in part). */
export const two_step = {
  "two_step.required": {
    action: "none",
    detail: "This organisation requires two-step sign-in",
    params: ["org_id"],
    description:
      "The request reaches an organisation that requires two-step sign-in and the caller has not met it: set it up, enter a code, or skip for today while skips are left.",
  },
  "two_step.required_by_org": {
    action: "contact_admin",
    detail: "An organisation you belong to requires two-step sign-in, so it stays on",
    description: "Turning two-step sign-in off while an organisation of the caller requires it.",
  },
  "two_step.yours_first": {
    action: "none",
    detail: "Turn on two-step sign-in for yourself first",
    description:
      "An admin requiring two-step sign-in must have it on their own account, with a code entered in this sign-in.",
  },
  "two_step.no_skips_left": {
    action: "none",
    detail: "No skips left",
    description: "Skipping two-step setup after the organisation's skips are used up.",
  },
  "two_step.provider_not_connected": {
    action: "fix_input",
    detail: "Connect the sign-in provider first",
    description:
      "Confirming that a provider asks for a second step, for a provider the organisation has not connected.",
  },
  "two_step.reset_not_named": {
    action: "none",
    detail: "Only named colleagues at dembrane can reset two-step sign-in. Ask one of them",
    description:
      "A staff member who is not listed in STAFF_TWO_STEP_RESET_ACCOUNTS resetting someone's two-step.",
  },
  "two_step.reset_self": {
    action: "none",
    detail: "Change your own two-step sign-in in your account settings",
    description: "An owner or staff member resetting their own two-step as if it were another's.",
  },
  "two_step.code_needed": {
    action: "sign_in",
    detail: "Log in with your two-step sign-in code to do this",
    description:
      "A staff action on someone's two-step from a sign-in that was never asked for the staff member's code.",
  },
  "two_step.set_up_recently": {
    action: "none",
    detail: "Your two-step sign-in is less than 7 days old. Ask a colleague to reset this one",
    description:
      "A staff member resetting someone's two-step within 7 days of setting their own up.",
  },
  "two_step.reset_staff": {
    action: "none",
    detail: "A dembrane support account cannot be reset here",
    description: "An organisation owner resetting the two-step of a dembrane staff account.",
  },
  "two_step.reset_elsewhere": {
    action: "contact_support",
    detail: "Ask dembrane support to reset this person's two-step sign-in",
    description:
      "An organisation owner resetting the two-step of someone whose login also opens things outside that organisation.",
  },
  "two_step.sign_in_again": {
    action: "sign_in",
    detail: "Sign in again to change two-step sign-in",
    description:
      "An account without a password changing two-step sign-in more than ten minutes after it signed in.",
  },
} as const satisfies Codes<"two_step">;
