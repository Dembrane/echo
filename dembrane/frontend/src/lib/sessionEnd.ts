/**
 * What the dashboard knows about a session running out, for code the participant portal
 * also loads. lib/sessionTimeout.ts fills it in; the portal has no sign-in and never
 * loads that, so it stays empty there.
 */
export const sessionEnd: {
	/** Told the body of each refused API answer. */
	refused?: (body: unknown) => void;
	/** Whether a time-out ended the session, which the log in page then explains. */
	timedOut?: () => boolean;
} = {};
