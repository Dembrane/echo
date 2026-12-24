// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import type { ReceiptItemView } from "@/lib/api";
import { type Draft, ReceiptCard } from "./ReceiptCard";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	vi.stubGlobal("matchMedia", (query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	}));
});

afterEach(cleanup);

const base = {
	decided_at: null,
	previous: null,
	rev: 1,
	revising_at: null,
	shown_at: "2026-12-21T09:00:00Z",
	status: "pending",
} as const;

const title = (
	last_source: ReceiptItemView["last_source"],
): ReceiptItemView => ({
	...base,
	block: "title",
	id: "title",
	last_source,
	text: "Market day",
});

const card = (item: ReceiptItemView, draft: Draft | null = null) =>
	render(
		<MantineProvider>
			<I18nProvider i18n={i18n}>
				<ReceiptCard
					item={item}
					note={null}
					draft={draft}
					onDraft={vi.fn()}
					canRevise
					reviseHint={false}
					cardRef={createRef<HTMLDivElement>()}
					onShown={vi.fn()}
					swipeHint={false}
					moves={{ onLeft: vi.fn(), onRight: vi.fn() }}
				/>
			</I18nProvider>
		</MantineProvider>,
	).container.querySelector("[data-model-label]");

const popcorn = (
	last_source: ReceiptItemView["last_source"],
): ReceiptItemView => ({
	...base,
	block: "popcorn",
	id: "p1",
	importance_rank: 1,
	kind: "observation",
	last_source,
	phrase: "The bus stop has no shelter",
	quote: "You stand in the rain for twenty minutes.",
});

const whoTookPart = (value: string): ReceiptItemView => ({
	...base,
	block: "demographics",
	id: "demographics",
	last_source: "ai_fast",
	rows: [{ key: "age", label: "Age", value }],
});

const rewrittenFrom = (text: string): ReceiptItemView => ({
	...title("voice_revise"),
	previous: { text },
});

it.each([
	["a title the model wrote", title("ai_fast"), "Generated"],
	["a title the model reviewed", title("ai_pro"), "Generated"],
	["a popcorn", popcorn("ai_pro"), "Extracted"],
	["who took part", whoTookPart("40s"), "Extracted"],
	["who took part, nothing heard yet", whoTookPart(""), undefined],
	["a rewrite", rewrittenFrom("Market square"), "Rewritten"],
	// Also after a hand edit: the words stay theirs, so the tag must not claim them.
	["a rewrite with the same words", rewrittenFrom("Market day "), "No change"],
	["a hand edit", title("manual_edit"), undefined],
	["a popcorn edited by hand", popcorn("manual_edit"), undefined],
])("says what the model did: %s", (_, item, tag) => {
	expect(card(item)?.textContent).toBe(tag);
});

it("marks a hand edit as Edited, without the model's tint, and hides tags while editing", () => {
	card(title("manual_edit"));
	expect(screen.getByText("Edited")).toBeTruthy();
	cleanup();
	expect(card(title("ai_fast"), { text: "Market day" })).toBeNull();
	expect(screen.queryByText("Edited")).toBeNull();
});
