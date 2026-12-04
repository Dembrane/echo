import { describe, expect, it } from "vitest";
import { CONTEXT_BUDGET } from "@/components/project/digest/limits";
import type { SharedReceiptView } from "@/lib/api";
import { receiptTitle, seedContext } from "./receiptSeed";

const LINK =
	"https://portal.example/2f1c6f9e-1d2b-4c3a-9e8f-0a1b2c3d4e5f/receipt?k=r1.abcdefghijklmnopqrstuvwxyz";
const LABEL = "Started from this receipt";
const LINE = `${LABEL}: ${LINK}`;

const view = (o: Partial<SharedReceiptView>): SharedReceiptView => ({
	checked_at: null,
	items: [],
	language: "en",
	markdown: "",
	...o,
});

describe("seedContext", () => {
	it("removes the title line and ends with the link line", () => {
		expect(
			seedContext("# Our table\n\n## What we said\n\nMore trees.", LINK, LABEL),
		).toBe(`## What we said\n\nMore trees.\n\n${LINE}`);
	});

	it("keeps a first line that is not a title", () => {
		expect(seedContext("## Summary\n\nText", LINK, LABEL)).toBe(
			`## Summary\n\nText\n\n${LINE}`,
		);
	});

	it("is only the link line when the receipt has nothing but a title", () => {
		expect(seedContext("# Only a title", LINK, LABEL)).toBe(LINE);
	});

	it("cuts a long receipt before the link, never through it", () => {
		const long = `# T\n\n${"A sentence about the room. ".repeat(400)}`;
		const out = seedContext(long, LINK, LABEL);
		expect(out.length).toBeLessThanOrEqual(CONTEXT_BUDGET);
		expect(out.endsWith(`\n\n${LINE}`)).toBe(true);
		expect(out.length).toBeGreaterThan(CONTEXT_BUDGET * 0.5);
	});
});

describe("receiptTitle", () => {
	it("takes the approved title card", () => {
		expect(
			receiptTitle(
				view({
					items: [{ block: "title", id: "t", text: " Our table " }],
					markdown: "# Other",
				}),
			),
		).toBe("Our table");
	});

	it("falls back to the markdown's title line", () => {
		expect(receiptTitle(view({ markdown: "# From markdown\n\nBody" }))).toBe(
			"From markdown",
		);
	});

	it("is null without either", () => {
		expect(receiptTitle(view({ markdown: "Body" }))).toBeNull();
	});
});
