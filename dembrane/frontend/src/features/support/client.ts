import posthog from "posthog-js";
import { BUILD_ID } from "@/lib/appVersion";
import { recentError } from "@/lib/errors/recent";
import type { ClientContext } from "./api";

// Order matters: Edge, Opera and Samsung also say Chrome; Chrome also says Safari.
const BROWSERS: [string, RegExp][] = [
	["Edge", /Edg(?:e|A|iOS)?\/(\d+)/],
	["Opera", /OPR\/(\d+)/],
	["Samsung Internet", /SamsungBrowser\/(\d+)/],
	["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
	["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
	["Safari", /Version\/(\d+).*Safari\//],
];
// iOS also says Mac OS X; Android also says Linux.
const SYSTEMS: [string, RegExp][] = [
	["Windows", /Windows/],
	["iOS", /iPhone|iPad|iPod/],
	["macOS", /Macintosh|Mac OS X/],
	["Android", /Android/],
	["ChromeOS", /CrOS/],
	["Linux", /Linux/],
];

/** e.g. "Chrome 131 on Windows" */
export function browserLabel(ua: string): string | null {
	const browser = BROWSERS.flatMap(([name, re]) => {
		const m = re.exec(ua);
		return m ? [`${name} ${m[1]}`] : [];
	})[0];
	const system = SYSTEMS.find(([, re]) => re.test(ua))?.[0];
	if (browser && system) return `${browser} on ${system}`;
	return browser ?? system ?? null;
}

// Empty, or a throw, when PostHog is not running here.
function replayUrl(): string | undefined {
	try {
		return posthog.get_session_replay_url({ withTimestamp: true }) || undefined;
	} catch {
		return undefined;
	}
}

// Prefer the ticket's own error over the latest shown.
function lastErrorFor(code: string | null | undefined) {
	const recent = recentError();
	if (!code) return recent;
	return {
		at: recent?.code === code ? recent.at : new Date().toISOString(),
		code,
	};
}

export function clientContext(
	locale: string,
	errorCode?: string | null,
): ClientContext {
	const browser = browserLabel(navigator.userAgent);
	const lastError = lastErrorFor(errorCode);
	const replay = replayUrl();
	return {
		...(BUILD_ID !== "unknown" && { release: BUILD_ID }),
		...(browser && { browser }),
		locale,
		viewport: `${window.innerWidth}x${window.innerHeight}`,
		...(lastError && { last_error: lastError }),
		...(replay && { replay_url: replay }),
	};
}
