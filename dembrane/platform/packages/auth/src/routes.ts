/**
 * The routes of sign-in, listed by hand. The library and its plugins register many more
 * than dembrane uses, and an upgrade can add to them, so /api/auth answers only what is
 * named here and 404 to the rest. A route that is new after an upgrade fails
 * test/routes.test.ts until someone puts it in one of these lists.
 */

/** Who calls each route that answers. */
export const SIGN_IN_ROUTES: Readonly<Record<string, string>> = {
  "GET /get-session": "dashboard and phone app: who is signed in",
  "POST /sign-in/email": "dashboard and phone app: password",
  "POST /email-otp/send-verification-otp": "dashboard and phone app: send a sign-in code",
  "POST /sign-in/email-otp": "dashboard and phone app: sign in with that code",
  "POST /org-sign-in/discover": "dashboard: how an address signs in",
  "POST /org-sign-in/start": "dashboard: leave for Microsoft",
  "GET /org-sign-in/callback": "Microsoft: back from signing in",
  "POST /sign-out": "dashboard, phone app and the time-outs",
  "GET /other-sessions": "dashboard and phone app: the two-device choice, without tokens",
  "POST /other-sessions/replace-device": "dashboard and phone app: sign one device out",
  "POST /two-factor/enable": "dashboard: start a setup",
  "POST /two-factor/verify-totp": "dashboard and phone app: the code",
  "POST /two-factor/verify-backup-code": "dashboard: a recovery code",
  "POST /two-factor/generate-backup-codes": "dashboard: new recovery codes",
  "POST /request-password-reset": "dashboard: forgot the password",
  "GET /reset-password/:token": "the link in that email",
  "POST /reset-password": "dashboard: the new password",
  "POST /send-verification-email": "dashboard: send the verification link again",
  "GET /verify-email": "dashboard: the verification link",
  "GET /error": "where the routes above send a browser when a link is bad",
};

/** Answered only where a deployment sets Google sign-in up. The dashboard offers no button. */
export const GOOGLE_SIGN_IN_ROUTES: Readonly<Record<string, string>> = {
  "POST /sign-in/social": "leave for Google",
  "GET /callback/:id": "Google: back from signing in",
};

/**
 * Registered and not answered. Sessions, passwords, addresses and linked accounts change
 * through account settings and the screens above, or not at all.
 */
export const CLOSED_SIGN_IN_ROUTES: readonly string[] = [
  "GET /account-info",
  "POST /callback/:id",
  "POST /change-email",
  "POST /change-password",
  "GET /delete-user/callback",
  "POST /delete-user",
  "POST /email-otp/change-email",
  "POST /email-otp/check-verification-otp",
  "POST /email-otp/request-email-change",
  "POST /email-otp/request-password-reset",
  "POST /email-otp/reset-password",
  "POST /email-otp/verify-email",
  "POST /forget-password/email-otp",
  "POST /get-access-token",
  "POST /get-session",
  "POST /link-social",
  "GET /list-accounts",
  "GET /list-sessions",
  "GET /ok",
  "POST /refresh-token",
  "POST /revoke-other-sessions",
  "POST /revoke-session",
  "POST /revoke-sessions",
  "POST /sign-up/email",
  "POST /two-factor/disable",
  "POST /two-factor/get-totp-uri",
  "POST /two-factor/send-otp",
  "POST /two-factor/verify-otp",
  "POST /unlink-account",
  "POST /update-session",
  "POST /update-user",
  "POST /verify-password",
];

const matchers = (routes: Readonly<Record<string, string>>) =>
  Object.keys(routes).map((route) => {
    const [method, path] = route.split(" ") as [string, string];
    return { method, path: new RegExp(`^/api/auth${path.replace(/:\w+/g, "[^/]+")}$`) };
  });
const ALWAYS = matchers(SIGN_IN_ROUTES);
const WITH_GOOGLE = [...ALWAYS, ...matchers(GOOGLE_SIGN_IN_ROUTES)];

/** Whether sign-in answers this request at all. */
export const answers = (method: string, pathname: string, google: boolean): boolean =>
  (google ? WITH_GOOGLE : ALWAYS).some((r) => r.method === method && r.path.test(pathname));
