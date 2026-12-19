import { describe, expect, it } from "vitest";
import { PROJECT_LANGUAGE_CODES } from "@/components/project/projectLanguage";
import { PREVIEW_SCREENS } from "@/lib/portalPreview/protocol";
import { MAX_EXPLORE_ROUNDS } from "@/lib/talkCards";
import { portalDefaults } from "./portalForm";
import {
	EXAMPLE_EXPLORE_MODES,
	EXAMPLE_TOPIC_KEYS,
	exampleResult,
	exploreCardExample,
} from "./preview/examples";
import {
	applicableOptions,
	nextSection,
	resolveOption,
	SECTIONS,
} from "./sections";

const values = portalDefaults({ id: "p1", language: "en" } as Project);
const flags = {
	classic: false,
	showAskForEmail: false,
	showReportNotifications: false,
};
const keys = (
	section: Parameters<typeof applicableOptions>[0],
	v = values,
	f = flags,
) => applicableOptions(section, v, f).map((o) => o.key);

// ECHO-1060: the pages and options the product owner set, with their conditions.
describe("portal editor sections", () => {
	it("lists each page's options in order", () => {
		expect(keys("welcome")).toEqual([
			"language",
			"tutorial",
			"ask-name",
			"tags",
		]);
		expect(keys("welcome", values, { ...flags, classic: true })).toContain(
			"title",
		);
		expect(keys("privacy")).toEqual(["legal-basis", "anonymise"]);
		expect(keys("finish")).toEqual(["text", "event"]);
	});

	it("offers the separate project invitation only for new receipts and defaults to off", () => {
		const v = { ...values, is_verify_enabled: true };
		expect(v.is_project_invite_enabled).toBe(false);
		expect(keys("finish", v)).toEqual(["text", "event", "map", "invite"]);
		expect(
			applicableOptions("finish", v, { ...flags, classic: true }).map(
				(o) => o.key,
			),
		).not.toContain("invite");
	});

	it("shows a conditional option only while it applies", () => {
		// The label's box sits inside "ask-name"; titles are set on Verify's title card.
		expect(keys("welcome")).toContain("tags");
		expect(
			keys(
				"welcome",
				{
					...values,
					default_conversation_ask_for_participant_name: true,
					enable_ai_title_and_tags: true,
				},
				{ ...flags, showAskForEmail: true },
			),
		).toContain("ask-email");
		expect(keys("explore")).toEqual(["description"]);
		expect(
			keys("explore", {
				...values,
				get_reply_mode: "custom",
				is_get_reply_enabled: true,
			}),
		).toEqual(["description"]);
		const classic = { ...flags, classic: true };
		expect(keys("explore", values, classic)).toEqual([
			"description",
			"enabled",
		]);
		expect(
			keys("explore", { ...values, is_get_reply_enabled: true }, classic),
		).toEqual(["description", "enabled", "mode", "other-conversations"]);
		expect(
			keys(
				"explore",
				{
					...values,
					get_reply_mode: "custom",
					is_get_reply_enabled: true,
				},
				classic,
			),
		).toEqual([
			"description",
			"enabled",
			"mode",
			"prompt",
			"other-conversations",
		]);
		expect(keys("verify")).toEqual(["enabled"]);
		expect(keys("verify", { ...values, is_verify_enabled: true })).toEqual([
			"enabled",
			"title",
			"topics",
			"custom-topics",
			"who",
			"moments",
			"remind",
		]);
		expect(
			keys("finish", values, { ...flags, showReportNotifications: true }),
		).toEqual(["text", "notifications", "event"]);
	});

	it("opens the option the address names, or the first that applies", () => {
		expect(resolveOption("welcome", "tutorial", values, flags).key).toBe(
			"tutorial",
		);
		// The custom prompt does not apply in "One question" mode.
		expect(
			resolveOption(
				"explore",
				"prompt",
				{ ...values, is_get_reply_enabled: true },
				flags,
			).key,
		).toBe("description");
		expect(resolveOption("welcome", undefined, values, flags).key).toBe(
			"language",
		);
	});

	it("names a known screen for every option, and the pages in order", () => {
		for (const def of Object.values(SECTIONS)) {
			for (const o of def.options) expect(PREVIEW_SCREENS).toContain(o.screen);
			for (const s of def.screens) expect(PREVIEW_SCREENS).toContain(s);
		}
		expect(nextSection("welcome")).toBe("privacy");
		expect(nextSection("verify")).toBe("finish");
		expect(nextSection("finish")).toBeNull();
	});
});

describe("preview examples", () => {
	it("previews a different short question on each Explore card in every project language", () => {
		for (const language of PROJECT_LANGUAGE_CODES) {
			for (const style of [
				"default",
				"socratic",
				"brainstorm",
				"democracy",
			] as const) {
				const questions = Array.from(
					{ length: MAX_EXPLORE_ROUNDS },
					(_, index) => exploreCardExample(language, style, index),
				);
				expect(new Set(questions).size).toBe(MAX_EXPLORE_ROUNDS);
				for (const question of questions) {
					expect(question).toMatch(/^[^?]+\?$/u);
					expect(question.length).toBeLessThanOrEqual(140);
					expect(question.split(/\s+/u).length).toBeLessThanOrEqual(22);
				}
			}
		}
	});

	it("has one per built-in Verify topic and Explore mode, in every language", () => {
		expect(EXAMPLE_TOPIC_KEYS.sort()).toEqual(
			[
				"actions",
				"agreements",
				"disagreements",
				"gems",
				"heard",
				"moments",
				"truths",
			].sort(),
		);
		expect(EXAMPLE_EXPLORE_MODES.sort()).toEqual(["brainstorm", "summarize"]);
		for (const lang of ["en", "nl", "de", "fr", "es", "it", "uk", "cs"]) {
			for (const key of EXAMPLE_TOPIC_KEYS) {
				const r = exampleResult("verify", key, lang);
				expect(r.source).toBe("example");
				expect(r.text.startsWith("- ")).toBe(true);
			}
			for (const mode of EXAMPLE_EXPLORE_MODES)
				expect(
					exampleResult("explore", mode, lang).text.length,
				).toBeGreaterThan(10);
		}
		// The Verify examples are plain points, no draft framing around them.
		const en = exampleResult("verify", "agreements", "en").text;
		expect(en.startsWith("- ")).toBe(true);
		expect(en).not.toContain("Draft to correct together.");
		expect(en).not.toContain("Is this right?");
		// A custom topic or mode gets a fitting example, never nothing.
		expect(exampleResult("verify", "our-own", "en").text).toContain(
			"Saturdays",
		);
		expect(exampleResult("explore", "custom", "en").text).toContain("?");
		// No em dashes in the examples.
		for (const lang of ["en", "nl", "de", "fr", "es", "it", "uk", "cs"])
			for (const key of EXAMPLE_TOPIC_KEYS)
				expect(exampleResult("verify", key, lang).text).not.toContain("\u2014");
	});
});
