import { describe, expect, it } from "vitest";
import { portalDefaults } from "@/components/project/portal-editor/portalForm";
import { buildPreviewMessage } from "@/components/project/portal-editor/preview/buildPreviewMessage";
import {
	isReadyMessage,
	originOf,
	PREVIEW_READY,
	parsePreviewMessage,
	webUrl,
} from "./protocol";

const values = portalDefaults({
	default_conversation_description: "**Hello** <img src=x onerror=alert(1)>",
	default_conversation_title: "The square",
	id: "p1",
	language: "nl",
} as unknown as Project);

const message = () =>
	buildPreviewMessage({
		highlight: "title",
		legal: {
			legal_basis: "consent",
			organiser_name: "Lindenwijk council",
			privacy_policy_url: "https://example.org/privacy",
		},
		screen: "recording",
		tags: [{ id: "t1", text: "Round 1" }],
		topics: {
			available_topics: [
				{
					is_custom: false,
					key: "agreements",
					translations: {
						"en-US": { label: "Table check" },
						"nl-NL": { label: "Tafelcheck" },
					},
				},
				{ is_custom: false, key: "heard", translations: {} },
			],
			selected_topics: ["agreements"],
		} as never,
		values: { ...values, verification_topics: ["agreements"] },
	});

// ECHO-1060: what the portal accepts from the dashboard, and nothing else.
describe("parsePreviewMessage", () => {
	it("accepts what the dashboard builds, unchanged", () => {
		const built = message();
		expect(parsePreviewMessage(built)).toEqual(built);
		expect(built.project.language).toBe("nl");
		// Topics in the portal's language, only the chosen ones.
		expect(built.topics).toEqual([{ key: "agreements", label: "Tafelcheck" }]);
	});

	it("keeps text as text: the parser passes it on, React escapes it", () => {
		expect(
			parsePreviewMessage(message())?.project.default_conversation_description,
		).toContain("<img");
	});

	it("only accepts bounded card images and public round settings", () => {
		const built = message();
		const id = crypto.randomUUID();
		const card = {
			endsAt: null,
			id,
			image: { alt: "Map", data: "data:image/jpeg;base64,QQ==", id },
			rounds: 3,
		};
		const packet = (value: unknown) => ({
			...built,
			project: {
				...built.project,
				portal_card_plan: { explore: [value], hostImages: [] },
			},
		});
		expect(parsePreviewMessage(packet(card))).toEqual(packet(card));
		for (const extra of [
			{ rounds: 6 },
			{ rounds: 0 },
			{ prompt: "private" },
			{ crossPollination: true },
			{ endsAt: "tomorrow" },
			{ id: "opaque/path" },
		])
			expect(parsePreviewMessage(packet({ ...card, ...extra }))).toBeNull();
		for (const data of [
			"https://example.org/tracker",
			"data:image/svg+xml;base64,QQ==",
			`data:image/webp;base64,${"A".repeat(690_001)}`,
		])
			expect(
				parsePreviewMessage(
					packet({ ...card, image: { ...card.image, data } }),
				),
			).toBeNull();
	});

	it("refuses anything else", () => {
		const good = message();
		const bad: unknown[] = [
			null,
			"hello",
			{ ...good, type: "something-else" },
			{ ...good, version: 2 },
			{ ...good, reset: -1 },
			{ ...good, reset: 1.5 },
			{ ...good, reset: "1" },
			{ ...good, screen: "admin" },
			{ ...good, highlight: "everything" },
			{ ...good, project: { ...good.project, language: "xx" } },
			{ ...good, project: { ...good.project, is_verify_enabled: "yes" } },
			{
				...good,
				project: {
					...good.project,
					default_conversation_title: "x".repeat(501),
				},
			},
			{
				...good,
				project: {
					...good.project,
					privacy_policy_url: "javascript:alert(1)",
				},
			},
			{ ...good, project: { ...good.project, tags: "t1" } },
			{ ...good, project: { ...good.project, receipt_template: null } },
			{
				...good,
				project: {
					...good.project,
					receipt_template: {
						...good.project.receipt_template,
						title: { on: "yes", prompt: null },
					},
				},
			},
			{ ...good, topics: [{ key: "", label: "x" }] },
			{ ...good, explore: { key: "k", source: "server", text: "x" } },
			{ ...good, verify: "x" },
		];
		for (const data of bad) expect(parsePreviewMessage(data)).toBeNull();
	});

	it("drops fields it does not know", () => {
		const parsed = parsePreviewMessage({
			...message(),
			extra: "<script>",
			project: { ...message().project, api_key: "secret" },
		});
		expect(parsed).not.toBeNull();
		expect(parsed && "extra" in parsed).toBe(false);
		expect(parsed && "api_key" in parsed.project).toBe(false);
	});

	it("knows the ready message and web addresses", () => {
		expect(isReadyMessage({ type: PREVIEW_READY })).toBe(true);
		expect(isReadyMessage({ type: "other" })).toBe(false);
		expect(originOf("https://portal.dembrane.com/en-US/p1")).toBe(
			"https://portal.dembrane.com",
		);
		expect(originOf("not a url")).toBeNull();
		expect(webUrl("https://example.org/p")).toBe("https://example.org/p");
		expect(webUrl("javascript:alert(1)")).toBeNull();
		expect(webUrl("https://")).toBeNull();
		expect(webUrl("http://example.org/p")).toBe("http://example.org/p");
		expect(webUrl(42)).toBeNull();
		expect(webUrl(`https://example.org/${"x".repeat(2_000)}`)).toBeNull();
	});

	it("carries the receipt template, also one the host is still completing", () => {
		const built = message();
		expect(built.project.receipt_template.popcorns.kinds).toHaveLength(9);
		const midEdit = {
			...built,
			project: {
				...built.project,
				receipt_template: {
					...built.project.receipt_template,
					demographics: { fields: [], on: true },
					popcorns: { kinds: ["idea", "nope"], on: true, prompt: null },
				},
			},
		};
		const parsed = parsePreviewMessage(midEdit)?.project.receipt_template;
		expect(parsed?.demographics).toEqual({ fields: [], on: true });
		expect(parsed?.popcorns.kinds).toEqual(["idea"]);
	});

	it("keeps a policy link that is http or https or none, and refuses any other", () => {
		const built = message();
		const withPolicy = (privacy_policy_url: unknown) =>
			parsePreviewMessage({
				...built,
				project: { ...built.project, privacy_policy_url },
			});
		expect(withPolicy("http://example.org/p")?.project.privacy_policy_url).toBe(
			"http://example.org/p",
		);
		expect(withPolicy(null)?.project.privacy_policy_url).toBeNull();
		expect(withPolicy("")).toBeNull();
		expect(withPolicy("javascript:alert(1)")).toBeNull();
	});
});

describe("buildPreviewMessage", () => {
	it("carries the examples, and lets a real result through", () => {
		const explore = buildPreviewMessage({
			highlight: null,
			legal: null,
			screen: "explore",
			tags: [],
			topics: undefined,
			values: { ...values, get_reply_mode: "brainstorm", language: "en" },
		});
		expect(explore.explore?.source).toBe("example");
		expect(explore.explore?.text).toContain("What if");
		const verify = buildPreviewMessage({
			highlight: null,
			legal: null,
			screen: "verify-deck",
			tags: [],
			topics: undefined,
			values: { ...values, language: "nl" },
		});
		expect(verify.verify?.source).toBe("example");
		expect(verify.verify?.text.startsWith("- ")).toBe(true);
		expect(verify.verify?.text).not.toContain("Concept om samen");
		expect(verify.verify?.text).not.toContain("Klopt dit?");
		const real = buildPreviewMessage({
			highlight: null,
			legal: null,
			screen: "explore",
			tags: [],
			topics: undefined,
			tried: {
				kind: "explore",
				result: { key: "summarize", source: "model", text: "A real reply" },
			},
			values,
		});
		expect(real.explore).toEqual({
			key: "summarize",
			source: "model",
			text: "A real reply",
		});
		// Every screen carries both, so the host can click through to either (ECHO-1062).
		expect(message().explore?.source).toBe("example");
		expect(message().verify?.source).toBe("example");
	});

	it("falls back to the client-managed basis and drops a policy link that is not a web address", () => {
		const built = buildPreviewMessage({
			highlight: null,
			legal: {
				legal_basis: "unknown",
				organiser_name: null,
				privacy_policy_url: "ftp://x",
			},
			screen: "privacy",
			tags: [],
			topics: undefined,
			values,
		});
		expect(built.project.legal_basis).toBe("client-managed");
		expect(built.project.privacy_policy_url).toBeNull();
		expect(parsePreviewMessage(built)).not.toBeNull();
	});
});
