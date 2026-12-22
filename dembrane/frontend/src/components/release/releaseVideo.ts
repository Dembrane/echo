import { API_BASE_URL } from "@/config";
import { getReleases, type Release } from "./releases";

/**
 * Flat key under `app_user.settings` holding the last release the user
 * dismissed.
 *
 * It has to stay FLAT and top level. `PATCH /v2/me` merges settings one level
 * deep server-side (`{**existing, **incoming}` in api/v2/me.py), so a top-level
 * key is merged alongside its siblings and nothing else is touched. A nested
 * object under a shared parent would be replaced wholesale by the next writer
 * and would silently drop whatever else lived under that parent.
 */
export const RELEASE_VIDEO_SEEN_KEY = "release_video_seen";

/** Browser fallback is account-scoped and survives reloads if PATCH fails. */
export const locallySeenRelease = (
	userId: string | undefined,
): string | null => {
	if (!userId) return null;
	try {
		return localStorage.getItem(`${RELEASE_VIDEO_SEEN_KEY}:${userId}`);
	} catch {
		return null;
	}
};

export const rememberReleaseLocally = (
	userId: string,
	version: string,
): void => {
	try {
		localStorage.setItem(`${RELEASE_VIDEO_SEEN_KEY}:${userId}`, version);
	} catch {
		// Storage may be disabled. In-memory dismissal and the server still work.
	}
};

/** Records the release as seen on the server; the flat key merges beside its siblings. */
export const saveSeenRelease = async (version: string): Promise<void> => {
	const response = await fetch(`${API_BASE_URL}/v2/me`, {
		body: JSON.stringify({ settings: { [RELEASE_VIDEO_SEEN_KEY]: version } }),
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		method: "PATCH",
	});
	if (!response.ok) throw new Error("Failed to record release as seen");
};

/**
 * The release the modal shows, or undefined if the history is empty.
 *
 * The default evaluates per call (default params re-run each time), which is
 * what lets getReleases() resolve its `t` strings against the active locale.
 */
export const latestRelease = (
	releases: Release[] = getReleases(),
): Release | undefined => releases[0];

/**
 * The seen/unseen gate.
 *
 * Plain string inequality against the newest entry's `version`, deliberately
 * not semver: `version` is an opaque label chosen by whoever adds the release,
 * and the app has no version constant to compare against.
 *
 * Anything that is not exactly the latest version counts as unseen, including
 * null, undefined, an older version, and a non-string value left behind by some
 * other writer. Erring towards showing it is the recoverable direction: the
 * user closes it and the correct value is written.
 */
export const shouldShowReleaseVideo = (
	seen: unknown,
	latestVersion: string | undefined,
): boolean => {
	if (!latestVersion) return false;
	return seen !== latestVersion;
};

/**
 * The one YouTube origin the CSP lets us frame (`frame-src` in vercel.json),
 * and therefore also the postMessage peer for the watch-progress bridge.
 */
export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";

/**
 * Convert a YouTube link into a privacy-mode embed URL.
 *
 * The embed host is www.youtube-nocookie.com, which is the only YouTube origin
 * added to `frame-src` in vercel.json. Returning null for anything unrecognised
 * means a malformed link in the releases array degrades to a modal with no
 * video rather than a broken frame or an unexpected origin.
 */
export const youtubeEmbedUrl = (
	videoUrl: string,
	captionLanguage?: string,
): string | null => {
	const id = youtubeVideoId(videoUrl);
	if (!id) return null;
	const url = new URL(`${YOUTUBE_EMBED_ORIGIN}/embed/${id}`);
	url.searchParams.set("rel", "0");
	// Captions on from the first frame. The walkthroughs are spoken in Dutch
	// and most hosts read English, so the player starts with the track for the
	// app language and falls back to whatever the video carries.
	url.searchParams.set("cc_load_policy", "1");
	const code = captionLanguage?.split("-")[0]?.toLowerCase();
	if (code) url.searchParams.set("cc_lang_pref", code);
	return url.toString();
};

/**
 * Add the query params that make the embed talk back. `enablejsapi` switches
 * on the player's widget postMessage protocol; `origin` names the parent
 * window it may trust with it. No script loads and no new origin appears
 * anywhere: the bridge is window.postMessage against the frame that is
 * already there, which is what keeps the CSP and the nocookie posture intact.
 */
export const playerBridgeUrl = (embedUrl: string, origin: string): string => {
	const url = new URL(embedUrl);
	url.searchParams.set("enablejsapi", "1");
	url.searchParams.set("origin", origin);
	return url.toString();
};

const YOUTUBE_HOSTS = new Set([
	"m.youtube.com",
	"www.youtube-nocookie.com",
	"www.youtube.com",
	"youtu.be",
	"youtube-nocookie.com",
	"youtube.com",
]);

/** YouTube ids are 11 chars today; the range is loose so an id change does not break playback. */
const VIDEO_ID = /^[\w-]{6,20}$/;

const youtubeVideoId = (videoUrl: string): string | null => {
	let url: URL;
	try {
		url = new URL(videoUrl);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" || !YOUTUBE_HOSTS.has(url.hostname))
		return null;

	const segments = url.pathname.split("/").filter(Boolean);

	// youtu.be/<id>
	if (url.hostname === "youtu.be") return validId(segments[0]);

	// youtube.com/watch?v=<id>
	if (segments[0] === "watch") return validId(url.searchParams.get("v"));

	// youtube.com/{embed,shorts,live,v}/<id>
	if (
		segments.length === 2 &&
		["embed", "live", "shorts", "v"].includes(segments[0])
	) {
		return validId(segments[1]);
	}

	return null;
};

const validId = (candidate: string | null | undefined): string | null =>
	candidate && VIDEO_ID.test(candidate) ? candidate : null;
