import type { CaptureResult } from "posthog-js";
import { expect, it } from "vitest";
import { stripShareToken } from "./stripShareToken";

const SHARE = "https://portal.dembrane.com/en-US/p-1/receipt?k=r1.secret&x=1";
const CLEAN = "https://portal.dembrane.com/en-US/p-1/receipt?x=1";

it("removes the share token from every URL the event carries", () => {
	const event = {
		$set: { $current_url: SHARE },
		$set_once: { $initial_current_url: SHARE, $initial_referrer: SHARE },
		event: "$pageview",
		properties: {
			$current_url: SHARE,
			$referrer: `${SHARE.replace("?k", "/?k")}`,
			$set_once: { $initial_referrer: SHARE },
			$web_vitals_LCP_event: { $current_url: SHARE, attribution: [SHARE] },
		},
	} as unknown as CaptureResult;
	const out = JSON.stringify(stripShareToken(event));
	expect(out).not.toContain("r1.secret");
	expect(out).toContain(CLEAN);
});

it("removes the share token from a heatmap's page-URL key", () => {
	const page =
		"https://portal.dembrane.com/en-US/p-1/receipt?k=r1.secret&view=map";
	const points = [{ target_fixed: false, type: "click", x: 0.5, y: 0.2 }];
	const event = {
		event: "$$heatmap",
		properties: { $heatmap_data: { [page]: points } },
	} as unknown as CaptureResult;
	expect(stripShareToken(event)?.properties).toEqual({
		$heatmap_data: {
			"https://portal.dembrane.com/en-US/p-1/receipt?view=map": points,
		},
	});
});

it("also strips a re-encoded receipt or project handoff key from relative URLs", () => {
	const event = {
		event: "$pageview",
		properties: {
			handoff: "/start/%72eceipt?k=r1.secret&p=p-1&k=r1.another",
			link: "/nl-NL/p-1/Receipt?view=map&%6B=r1.secret#here",
		},
	} as unknown as CaptureResult;
	expect(stripShareToken(event)?.properties).toEqual({
		handoff: "/start/%72eceipt?p=p-1",
		link: "/nl-NL/p-1/Receipt?view=map#here",
	});
});

it("leaves other URLs and values as they are", () => {
	const keep = "https://portal.dembrane.com/en-US/p-1/start?k=1";
	const event = {
		event: "$pageview",
		properties: { $current_url: keep, count: 3, title: "k=1" },
	} as unknown as CaptureResult;
	expect(stripShareToken(event)?.properties).toEqual({
		$current_url: keep,
		count: 3,
		title: "k=1",
	});
	expect(stripShareToken(null)).toBeNull();
});
