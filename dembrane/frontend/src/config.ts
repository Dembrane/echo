// ---------------------------------------------------------------------------
// App environment
//
// Deployments are told apart by hostname at runtime instead of per-deploy Vite
// env vars in Vercel. This is the single source of truth: base URLs, feature
// flags, PostHog routing, and the Logo env badge all read from here.
//
// To add or move a deployment, edit ENV_HOSTNAMES. Loopback hosts and dev
// builds resolve to "local". Anything else unmatched (Vercel preview URLs,
// LAN IPs, ...) falls back to "staging": production must be an explicit match so
// stray hosts can never capture into prod analytics or mutate prod data.
// ---------------------------------------------------------------------------

export type AppEnvironment = "production" | "staging" | "testing" | "local";

// Deployments on the platform's web server (dembrane/platform/apps/web) inject these
// through /runtime-config.js before any module loads, so one build runs in every
// environment. Absent in dev and on Vercel, where hostname detection below applies.
interface RuntimeConfig {
	env: AppEnvironment;
	role: "dashboard" | "portal";
	apiBase: string;
	dashboardUrl: string;
	portalUrl: string;
	// Set on PR previews only: the pull request the preview was built from.
	previewPr?: number;
	previewRepo?: string;
	// False on deployments that run without PostHog and Tally; absent otherwise.
	analytics?: boolean;
	// Set on the EU deployment only: shows the EU marker under the logo and in the sign-in footer.
	region?: "eu";
	// WEB_PORTAL_NEXT: the portal serves src/portal/next. Absent means today's portal.
	portalNext?: boolean;
}
const RUNTIME = (globalThis as { __ECHO_RUNTIME__?: RuntimeConfig })
	.__ECHO_RUNTIME__;

/**
 * The pull request a PR preview was built from, or null everywhere else. The
 * logo shows it in place of the env badge and the sign-in footer links to it,
 * so a tester always knows which PR they are looking at.
 */
export const PREVIEW_PR: { number: number; url: string } | null =
	RUNTIME?.previewPr
		? {
				number: RUNTIME.previewPr,
				url: `https://github.com/${RUNTIME.previewRepo ?? "Dembrane/echo"}/pull/${RUNTIME.previewPr}`,
			}
		: null;

/** "eu" on the EU deployment (WEB_REGION=eu), undefined everywhere else. */
export const REGION: "eu" | undefined = RUNTIME?.region;

const ENV_HOSTNAMES: Record<"production" | "staging" | "testing", string[]> = {
	production: ["dashboard.dembrane.com", "portal.dembrane.com"],
	staging: ["dashboard.staging.dembrane.com", "portal.staging.dembrane.com"],
	testing: [
		"dashboard.echo-testing.dembrane.com",
		"portal.echo-testing.dembrane.com",
	],
};

const LOCAL_HOSTNAMES = ["localhost", "127.0.0.1", "0.0.0.0"];

export const APP_ENVIRONMENT: AppEnvironment = (() => {
	if (RUNTIME) return RUNTIME.env;
	if (typeof window === "undefined") return "production";
	const { host, hostname } = window.location;
	for (const [env, hosts] of Object.entries(ENV_HOSTNAMES)) {
		if (hosts.includes(host)) return env as AppEnvironment;
	}
	// Any loopback host counts as local regardless of port (pnpm dev, vite
	// preview, ...) so a prod build run locally never pollutes prod analytics.
	if (LOCAL_HOSTNAMES.includes(hostname) || import.meta.env.DEV) {
		return "local";
	}
	return "staging";
})();

export const IS_PRODUCTION = APP_ENVIRONMENT === "production";

/**
 * Resolve a value for the current environment. List only the environments that
 * differ from the default; everything else falls back to `fallback`.
 *
 *   const apiBase = byEnv({ local: "http://localhost:8000" }, "/api");
 */
export const byEnv = <T>(
	overrides: Partial<Record<AppEnvironment, T>>,
	fallback: T,
): T => overrides[APP_ENVIRONMENT] ?? fallback;

/** `https://<subdomain>.staging.dembrane.com` etc. for the current env. */
const dembraneHost = (subdomain: string): string =>
	byEnv(
		{
			staging: `https://${subdomain}.staging.dembrane.com`,
			testing: `https://${subdomain}.echo-testing.dembrane.com`,
		},
		`https://${subdomain}.dembrane.com`,
	);

// ---------------------------------------------------------------------------
// Routers and base URLs
//
// All resolved in code; no deployment sets env vars for these.
// ---------------------------------------------------------------------------

// The portal (participant) and dashboard (admin) apps share this codebase.
// Deployed portals are portal.* hosts; locally the participant dev server is
// the one on port 5174 (`pnpm participant:dev`).
export const USE_PARTICIPANT_ROUTER = RUNTIME
	? RUNTIME.role === "portal"
	: Boolean(
			globalThis.window?.location.hostname.startsWith("portal.") ||
				globalThis.window?.location.port === "5174",
		);

const PORTAL_VERSION_KEY = "portal_version";

/**
 * Which portal this tab runs: src/portal/next, or today's. The deployment decides
 * (WEB_PORTAL_NEXT); `?portal=next` or `?portal=current` overrides it for the tab, so either
 * can be tried on any environment without a deploy.
 */
export const isPortalNext = (
	search: string,
	tab: Pick<Storage, "getItem" | "setItem">,
	deployed: boolean,
): boolean => {
	let choice = new URLSearchParams(search).get("portal");
	try {
		if (choice === "next" || choice === "current")
			tab.setItem(PORTAL_VERSION_KEY, choice);
		else choice = tab.getItem(PORTAL_VERSION_KEY);
	} catch {
		// Storage refused: the address still decides this load.
	}
	if (choice === "next") return true;
	if (choice === "current") return false;
	return deployed;
};

/** Read once, so a recording never changes portal partway. */
export const PORTAL_NEXT =
	USE_PARTICIPANT_ROUTER &&
	isPortalNext(
		window.location.search,
		{
			getItem: (key) => window.sessionStorage.getItem(key),
			setItem: (key, value) => window.sessionStorage.setItem(key, value),
		},
		RUNTIME?.portalNext === true,
	);

/**
 * The name of the dashboard's portal preview frame (ECHO-1062). The portal starts its
 * preview mode for any page loaded under this name inside a frame, so a page the frame were
 * sent to stays locked down. index.html names it too, to skip Tally's embed there.
 */
export const PREVIEW_FRAME_NAME = "dembrane-portal-preview";

/**
 * The portal drawn inside the dashboard's portal editor (ECHO-1060): the portal's own
 * …/:projectId/preview address, inside a frame. Opened any other way it is not a preview
 * (the participant router sends that address to the start screen). Any page loaded in the
 * dashboard's preview frame (it carries PREVIEW_FRAME_NAME) is the preview too, so the
 * frame can never become a live portal (ECHO-1062).
 */
export const isPortalPreview = (
	win:
		| {
				self: unknown;
				top: unknown;
				name: string;
				location: { pathname: string };
		  }
		| undefined,
	participantRouter: boolean,
): boolean =>
	participantRouter &&
	win !== undefined &&
	win.self !== win.top &&
	(win.name === PREVIEW_FRAME_NAME ||
		/^\/(?:[a-z]{2}-[A-Z]{2}\/)?[^/]+\/preview\/?$/.test(
			win.location.pathname,
		));

export const IS_PORTAL_PREVIEW = isPortalPreview(
	typeof window !== "undefined" ? window : undefined,
	USE_PARTICIPANT_ROUTER,
);

export const ADMIN_BASE_URL =
	RUNTIME?.dashboardUrl ??
	byEnv({ local: "http://localhost:5173" }, dembraneHost("dashboard"));

export const PARTICIPANT_BASE_URL =
	RUNTIME?.portalUrl ??
	byEnv({ local: "http://localhost:5174" }, dembraneHost("portal"));

// FastAPI mounts its routes under /api; locally the Vite proxy forwards
// same-origin /api to localhost:8000.
export const API_BASE_URL =
	RUNTIME?.apiBase ?? byEnv({ local: "/api" }, `${dembraneHost("api")}/api`);

// ---------------------------------------------------------------------------
// PostHog (analytics)
//
// Tokens are project ingest keys, safe to ship publicly. production and staging
// report into their own EU projects; testing and local opt out entirely.
//
// POSTHOG_HOST is a first-party managed reverse proxy (CNAME r.dembrane.com ->
// PostHog EU). Routing ingest through our own domain stops ad blockers from
// dropping client events. One proxy host serves both EU projects; the token in
// the payload selects the project. POSTHOG_UI_HOST stays the real PostHog host
// so the toolbar and dashboard links still resolve.
// ---------------------------------------------------------------------------

export const POSTHOG_HOST = "https://r.dembrane.com";

export const POSTHOG_UI_HOST = "https://eu.posthog.com";

export const POSTHOG_TOKEN = byEnv(
	// echo (production): project 160282
	{ production: "phc_o9ZqNqaop7cwLvbbEU2gwvaY5CczpavbNfCxrnu2Ca4a" },
	// echo-next: project 197841, also used by testing and local
	"phc_qMo8i67hwneqDG3x8NW4iTyUiqPMsR9pZ3H5QaJQ4zkM",
);

// A deployment can switch analytics off for every environment (WEB_ANALYTICS=false).
export const ANALYTICS_ENABLED = RUNTIME?.analytics !== false;

export const POSTHOG_CAPTURE =
	ANALYTICS_ENABLED && byEnv({ local: false, testing: false }, true);

export const SUPPORTED_LANGUAGES = [
	"en-US",
	"nl-NL",
	"de-DE",
	"fr-FR",
	"es-ES",
	"it-IT",
	"uk-UA",
	"cs-CZ",
] as const;

export const PRIVACY_POLICY_URL =
	"https://dembrane.notion.site/Privacy-statements-all-languages-fa97a183f9d841f7a1089079e77ffb52" as const;

// Legal pages (ISSUE-016). Absolute www.dembrane.com/legal/* links so they
// render even if the pages 404 for now (Founder decision D4). Wire now,
// resolve later.
export const LEGAL_TERMS_URL = "https://www.dembrane.com/legal/terms" as const;
export const LEGAL_PRIVACY_URL =
	"https://www.dembrane.com/legal/privacy" as const;
export const LEGAL_DPA_URL = "https://www.dembrane.com/legal/DPA" as const;

// Each environment's documentation describes the product that environment runs:
// docs.dembrane.com is published with a release, docs.staging.dembrane.com from
// main. A PR preview has no site of its own and reads staging's.
const DOCS_BASE_URL = byEnv(
	{
		staging: "https://docs.staging.dembrane.com",
		testing: "https://docs.staging.dembrane.com",
	},
	"https://docs.dembrane.com",
);

export const ASK_DOCS_URL = `${DOCS_BASE_URL}/users/host/chat-and-ask.html`;

// Linked from the retranscribe and regenerate-summary modals, where hosts hit
// the problems it covers.
export const TRANSCRIPT_TROUBLESHOOTING_DOCS_URL = `${DOCS_BASE_URL}/users/host/troubleshooting-transcripts-and-summaries.html`;

export const COMMUNITY_SLACK_URL =
	"https://join.slack.com/t/dembranecommunity/shared_invite/zt-3qzvryh8l-M6w3u5BvuM8LssOhMbJGgQ";

// Documentation, locale-aware. Dutch lives at index.nl-NL.html.
export const DOCS_URL_EN = `${DOCS_BASE_URL}/`;
export const DOCS_URL_NL = `${DOCS_BASE_URL}/index.nl-NL.html`;

export const getDocumentationUrl = (locale = "en-US") =>
	locale === "nl-NL" ? DOCS_URL_NL : DOCS_URL_EN;

export const DEBUG_MODE = import.meta.env.VITE_DEBUG_MODE === "1";

export const ENABLE_WEBHOOKS = true;
// Availability of agentic chat: on in every environment, production included.
//
// Availability and default-ness are deliberately two separate constants. Each
// chat persists its own chat_mode, so agentic chats already exist in the data;
// switching this to false would strand them on the legacy chat UI, which posts
// to /chats/{id} and is rejected for agentic chats. Only flip this off if you
// also have a story for those chats.
export const ENABLE_AGENTIC_CHAT = true;
// Which mode a new chat starts in. False means hosts get Specific Details by
// default and opt in to Agentic from the Ask entry screen. Linear ECHO-898
// decides when (and under what name) agentic becomes the default.
export const AGENTIC_CHAT_IS_DEFAULT = false;
// Re-enabled on echo-next (2026-06-21). Runtime render gate only; the build
// always ships the (lazy) agentation chunk and JSX source metadata — other
// environments just never render or download it. Widen to more envs by adding
// keys here (e.g. local/testing) when ready to roll out further.
export const ENABLE_AGENTATION = byEnv({ staging: true }, false);
// Host live-monitor (page, sidebar item, project-home block) and the portal
// beacons that feed it. Kill switch: flip to false / byEnv to disable a env.
export const ENABLE_MONITOR = true;
// Project Library, dynamic canvases and Popcorn. On everywhere; each project
// still opts in through the experimental toggle (project.is_canvas_enabled).
export const ENABLE_CANVAS = true;
// Present: the room's screen, Analysis and the Map. On everywhere, together with
// the server's ENABLE_PRESENT; it takes the Canvas entry's place in a project's
// navigation. Kill switch: flip to false / byEnv to disable an env.
export const ENABLE_PRESENT = true;
// Map fixture mode: `?fixture=50|150|200` on the Map page renders synthetic
// data with no network requests, for performance checks. Local only.
export const ENABLE_MAP_FIXTURES = byEnv({ local: true }, false);
// Trainings (booking, the roster, the high-risk nudge) are off while the flow is
// reworked: an open or half-booked training will live on the organisation's
// overview. Staff still manage trainings in the admin console.
export const ENABLE_TRAINING = false;
// Asking participants for their email (on the thank-you page) and the report notifications
// it feeds, with the server's ENABLE_PARTICIPANT_EMAIL (ECHO-1052). Off: the portal editor
// hides both settings unless a project already has one on, so its host can switch it off.
export const ENABLE_PARTICIPANT_EMAIL = false;

export const getProductFeedbackUrl = (locale = "en-US") =>
	`https://portal.dembrane.com/${locale}/a2b7fbeb-af8d-41c8-b70b-9ff1f3c6d51a/start?theme=dm-sans`;

// Security / responsible-disclosure report form (Notion). Dutch locales get
// the Dutch form; everyone else gets the English one.
export const getSecurityReportFormUrl = (locale = "en-US") =>
	locale.startsWith("nl")
		? "https://dembrane.notion.site/3ac9cd842705807c8badc71c90be9f01?pvs=105"
		: "https://dembrane.notion.site/cc3d257b14ea462ca8272c6837278eb0?pvs=105";
