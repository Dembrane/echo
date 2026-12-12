import {
	ANALYTICS_ENABLED,
	IS_PORTAL_PREVIEW,
	PREVIEW_FRAME_NAME,
} from "@/config";
import { mayCaptureUrl } from "./privatePaths";

type FormWindow = Window & { Tally?: { loadEmbeds(): void } };

function hasPublicEmbed() {
	return (
		ANALYTICS_ENABLED &&
		!IS_PORTAL_PREVIEW &&
		window.name !== PREVIEW_FRAME_NAME &&
		mayCaptureUrl(window.location.href) &&
		mayCaptureUrl(document.referrer) &&
		document.querySelector(
			'iframe[data-tally-src], [data-tally-open], a[href*="#tally-open="]',
		)
	);
}

/** Survey links can be added by Markdown after the initial page load. */
export function loadTallyEmbeds() {
	if (!hasPublicEmbed()) return;
	const win: FormWindow = window;
	if (win.Tally) {
		win.Tally.loadEmbeds();
		return;
	}
	if (document.querySelector("script[data-echo-tally]")) return;
	const script = document.createElement("script");
	script.dataset.echoTally = "true";
	script.referrerPolicy = "no-referrer";
	script.src = "https://tally.so/widgets/embed.js";
	script.addEventListener("load", () => {
		if (hasPublicEmbed()) win.Tally?.loadEmbeds();
	});
	script.addEventListener("error", () => script.remove());
	document.head.appendChild(script);
}
