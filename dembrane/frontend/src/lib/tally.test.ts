// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Markdown } from "@/components/common/Markdown";
import { loadTallyEmbeds } from "./tally";

const config = vi.hoisted(() => ({
	ANALYTICS_ENABLED: true,
	IS_PORTAL_PREVIEW: false,
	PREVIEW_FRAME_NAME: "dembrane-portal-preview",
}));
vi.mock("@/config", () => config);

const scripts = () =>
	document.querySelectorAll<HTMLScriptElement>('script[src*="tally.so"]');
function survey(url = "/en-US/project/sample") {
	window.history.replaceState({}, "", url);
	const a = document.createElement("a");
	a.href = "#tally-open=sample";
	document.body.appendChild(a);
}
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	document.body.replaceChildren();
	for (const script of scripts()) script.remove();
	window.history.replaceState({}, "", "/");
	window.name = "";
	config.ANALYTICS_ENABLED = true;
	config.IS_PORTAL_PREVIEW = false;
});
describe("Survey loading", () => {
	it("loads an embedded questionnaire from public Markdown only when the link appears", () => {
		const { rerender } = render(
			createElement(Markdown, { content: "Read about the survey." }),
		);
		expect(scripts()).toHaveLength(0);
		rerender(
			createElement(Markdown, {
				content: "[Take the survey](#tally-open=sample)",
			}),
		);
		expect(scripts()).toHaveLength(1);
	});
	it("keeps the same Markdown on a staff page free of third-party requests", () => {
		window.history.replaceState({}, "", "/en-US/staff/support/123");
		render(
			createElement(Markdown, {
				content: "[Take the survey](#tally-open=sample)",
			}),
		);
		expect(scripts()).toHaveLength(0);
	});
	it.each([
		"/staff",
		"/en-US/staff/workflows/gtm",
		"/nl-NL/staff/accounts/org-id",
		"/en-US/%73taff/support",
		"/admin",
		"/en-US/r/private",
		"/verify/code",
		"/auth?token=sample",
	])("keeps the form script off %s even with an embed", (path) => {
		survey(path);
		loadTallyEmbeds();
		expect(scripts()).toHaveLength(0);
	});
	it("does not fetch a form for ordinary content, disabled analytics or previews", () => {
		loadTallyEmbeds();
		expect(scripts()).toHaveLength(0);
		survey();
		config.ANALYTICS_ENABLED = false;
		loadTallyEmbeds();
		expect(scripts()).toHaveLength(0);
		config.ANALYTICS_ENABLED = true;
		config.IS_PORTAL_PREVIEW = true;
		loadTallyEmbeds();
		expect(scripts()).toHaveLength(0);
		config.IS_PORTAL_PREVIEW = false;
		window.name = config.PREVIEW_FRAME_NAME;
		loadTallyEmbeds();
		expect(scripts()).toHaveLength(0);
	});
	it("does not load from a private referrer", () => {
		survey();
		vi.spyOn(document, "referrer", "get").mockReturnValue(
			"https://dashboard.example/en-US/staff/accounts/record",
		);
		loadTallyEmbeds();
		expect(scripts()).toHaveLength(0);
	});
	it("loads once for a public survey and can retry a failed load", () => {
		survey();
		loadTallyEmbeds();
		loadTallyEmbeds();
		expect(scripts()).toHaveLength(1);
		expect(scripts()[0]?.referrerPolicy).toBe("no-referrer");
		scripts()[0]?.dispatchEvent(new Event("error"));
		expect(scripts()).toHaveLength(0);
		loadTallyEmbeds();
		expect(scripts()).toHaveLength(1);
		const loadEmbeds = vi.fn();
		vi.stubGlobal("Tally", { loadEmbeds });
		scripts()[0]?.dispatchEvent(new Event("load"));
		expect(loadEmbeds).toHaveBeenCalledTimes(1);
		loadTallyEmbeds();
		expect(loadEmbeds).toHaveBeenCalledTimes(2);
	});
	it("rechecks the current page before activating a delayed embed", () => {
		survey();
		loadTallyEmbeds();
		expect(scripts()).toHaveLength(1);
		window.history.replaceState({}, "", "/en-US/staff/overview");
		const loadEmbeds = vi.fn();
		vi.stubGlobal("Tally", { loadEmbeds });
		scripts()[0]?.dispatchEvent(new Event("load"));
		loadTallyEmbeds();
		expect(loadEmbeds).not.toHaveBeenCalled();
	});
});
