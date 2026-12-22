import type { Codes } from "./types";

/** An organisation's own sign-in (Microsoft Entra ID): its connection and domains. */
export const sso = {
  "sso.required": {
    action: "sign_in",
    detail: "Your organisation signs in with Microsoft",
    description:
      "A password sign-up was asked for an address whose domain requires Microsoft sign-in.",
  },
  "sso.tenant_id_invalid": {
    action: "fix_input",
    detail: "The tenant ID is not a valid ID",
    description: "The tenant ID of a sign-in connection is not a UUID.",
  },
  "sso.tenant_id_personal": {
    action: "fix_input",
    detail: "Personal Microsoft accounts cannot be used",
    description: "The tenant ID given is the one of Microsoft's personal accounts.",
  },
  "sso.client_id_invalid": {
    action: "fix_input",
    detail: "The client ID is not a valid ID",
    description: "The application (client) ID of a sign-in connection is not a UUID.",
  },
  "sso.tenant_not_found": {
    action: "fix_input",
    detail: "Microsoft does not know this tenant",
    description: "The tenant's discovery document was not found when saving the connection.",
  },
  "sso.microsoft_unreachable": {
    action: "retry",
    detail: "Microsoft did not answer",
    description: "The tenant's discovery document could not be fetched when saving.",
  },
  "sso.secret_required": {
    action: "fix_input",
    detail: "A client secret is required",
    description: "A new connection, or a changed tenant or client ID, came without a secret.",
  },
  "sso.expiry_invalid": {
    action: "fix_input",
    detail: "The expiry date is not a valid date",
    description: "The client secret's expiry date is not a calendar date (YYYY-MM-DD).",
  },
  "sso.not_configured": {
    action: "fix_input",
    detail: "Save the Microsoft connection first",
    description: "A domain or enforcement change needs a saved connection.",
  },
  "sso.domain_invalid": {
    action: "fix_input",
    detail: "Not a valid domain",
    description: "The value given as an email domain is not a domain name.",
  },
  "sso.domain_public": {
    action: "fix_input",
    detail: "A public email provider's domain cannot be used",
    description: "The domain belongs to a public mail service, such as a free webmail provider.",
  },
  "sso.domain_claimed": {
    action: "contact_support",
    detail: "Another organisation has verified this domain",
    description: "A verified domain belongs to one organisation.",
  },
  "sso.domain_limit": {
    action: "contact_support",
    detail: "This organisation has the most domains it can have",
    description: "An organisation holds at most 20 sign-in domains.",
  },
  "sso.domain_not_found": {
    action: "none",
    detail: "Domain not found",
    description: "The domain is not one of this organisation's sign-in domains.",
  },
  "sso.enforce_needs_domain": {
    action: "fix_input",
    detail: "Verify a domain before requiring Microsoft sign-in",
    description: "Microsoft sign-in was required without a verified domain.",
  },
  "sso.enforce_needs_test": {
    action: "fix_input",
    detail: "Test the Microsoft sign-in yourself before requiring it",
    description:
      "Microsoft sign-in was required without the caller's own passing test since the last change.",
  },
  "sso.enforce_needs_second_step": {
    action: "fix_input",
    detail: "Confirm that your Microsoft requires two-step sign-in first",
    description:
      "Microsoft sign-in was required in an organisation that requires two-step sign-in, without an admin's confirmation or a test login that reported a second step.",
  },
  "sso.app_not_in_tenant": {
    action: "fix_input",
    detail: "This app is not in tenant {tenant}",
    description: "Microsoft did not find the application in the tenant being set up.",
  },
  "sso.secret_refused": {
    action: "fix_input",
    detail: "Microsoft refused this secret",
    description: "Microsoft refused the client secret when saving the app details.",
  },
  "sso.secret_expired": {
    action: "fix_input",
    detail: "The client secret has expired",
    description: "Microsoft refused the client secret as expired when saving the app details.",
  },
  "sso.requirement_on": {
    action: "none",
    detail: "Microsoft sign-in is required",
    audience: "developer",
    description:
      "Stopping a set-up, or setting up another tenant, was asked while Microsoft sign-in is required.",
  },
  "sso.setup_not_started": {
    action: "fix_input",
    detail: "Add your email domain first",
    description: "A step of setting up Microsoft sign-in needs a set-up under way.",
  },
  "sso.setup_not_ready": {
    action: "fix_input",
    detail: "Verify a domain and save the app details first",
    description: "Setting up Microsoft sign-in was finished before it can be used.",
  },
  "sso.setup_link_closed": {
    action: "none",
    detail: "This setup link no longer works",
    description: "The setup link is unknown, used, expired or revoked.",
  },
} as const satisfies Codes<"sso">;
