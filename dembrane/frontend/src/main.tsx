import React from "react";
import ReactDOM from "react-dom/client";
import { App, type AppRouter } from "./App";
import "./index.css";
import "./lib/tamper";

import { PostHogProvider } from "@posthog/react";
import posthog from "posthog-js";
import {
	ANALYTICS_ENABLED,
	IS_PORTAL_PREVIEW,
	IS_REPORT_EMBED,
	POSTHOG_CAPTURE,
	POSTHOG_HOST,
	POSTHOG_TOKEN,
	POSTHOG_UI_HOST,
	USE_PARTICIPANT_ROUTER,
} from "./config";
import { mapScreenPath } from "./features/present-map/paths";
import { recoverFromChunkFailure } from "./lib/appVersion";
import { holdDraftsAtStart } from "./lib/authCacheBoundary";
import { errorFilter } from "./lib/errorFilter";
import { stripShareToken } from "./lib/stripShareToken";
import { pruneTrailAtStart } from "./lib/trail";
import { loadMainRouter, participantRouter } from "./Router";

// With analytics switched off PostHog is never initialised: no request, script or cookie.
// The portal preview (ECHO-1060) never counts as a visit, so it never starts it either.
// A room pairing code must stay inside this browser.
if (
	ANALYTICS_ENABLED &&
	!IS_PORTAL_PREVIEW &&
	!IS_REPORT_EMBED &&
	window.location.pathname.toLowerCase().replace(/\/+$/, "") !== mapScreenPath
)
	posthog.init(POSTHOG_TOKEN, {
		api_host: POSTHOG_HOST,
		// Strips the receipt share token from every URL, drops known browser noise and
		// caps repeated exceptions; the portal and the dashboard share this one init.
		before_send: [stripShareToken, errorFilter],
		// Error tracking: autocapture unhandled errors and promise rejections.
		// React render errors are reported separately via ErrorBoundary.
		capture_exceptions: {
			capture_console_errors: false,
			capture_unhandled_errors: true,
			capture_unhandled_rejections: true,
		},
		// Share the cookie across .dembrane.com so a visitor's distinct id carries
		// over from the marketing site, stitching both into one person profile.
		cross_subdomain_cookie: true,
		defaults: "2026-01-30",
		// Session replay stays off on the portal and the dashboard: our data
		// processing terms limit PostHog to error tracking and explicit events.
		// Error capture above is unaffected (forward-port of #1388).
		disable_session_recording: true,
		loaded: (ph) => {
			// testing + local never send analytics (see POSTHOG_CAPTURE in config.ts).
			// The opt-out persists per-domain, so explicitly opt back in when the
			// config says capture: otherwise flipping an environment to capture-on
			// would silently keep returning visitors opted out.
			if (!POSTHOG_CAPTURE) {
				ph.opt_out_capturing();
			} else if (ph.has_opted_out_capturing()) {
				// Use the singleton: the `loaded` param is typed without the
				// options bag, and we don't want a $opt_in event in the data.
				posthog.opt_in_capturing({ captureEventName: null });
			}
		},
		// api_host is our reverse proxy; ui_host must stay the real PostHog host so
		// the toolbar and in-app links resolve (required when api_host is proxied).
		ui_host: POSTHOG_UI_HOST,
	});

// Not calling preventDefault: cancelling makes Vite resolve the import to
// `undefined`, so LazyRoute throws a misleading error instead of the real one.
window.addEventListener("vite:preloadError", () => {
	void recoverFromChunkFailure();
});

const root = document.getElementById("root");

if (root === null) {
	throw new Error("Root element not found");
}

const render = (router: AppRouter) =>
	ReactDOM.createRoot(root).render(
		<React.StrictMode>
			<PostHogProvider client={posthog}>
				<App router={router} />
			</PostHogProvider>
		</React.StrictMode>,
	);

if (IS_PORTAL_PREVIEW) {
	// The dashboard's portal editor preview (ECHO-1060): its own small app, loaded only here.
	void import("./portal/preview/entry").then((m) => m.renderPreview(root));
} else if (USE_PARTICIPANT_ROUTER) {
	render(participantRouter);
} else {
	// Stale support trail and drafts from an earlier visit go before anything reads them.
	pruneTrailAtStart();
	holdDraftsAtStart();
	void loadMainRouter().then(render);
}
