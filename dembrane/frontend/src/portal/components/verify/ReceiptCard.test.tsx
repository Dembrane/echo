// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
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

it("tags a card the model wrote as Generated", () => {
	expect(card(title("ai_fast"))?.textContent).toBe("Generated");
	cleanup();
	expect(card(title("ai_pro"))?.textContent).toBe("Generated");
});

it("keeps the tag through a Rewrite and drops it once someone edits by hand", () => {
	for (const text of ["Market day", "Market square"]) {
		expect(
			card({ ...title("voice_revise"), previous: { text } })?.textContent,
		).toBe("Generated");
		cleanup();
	}
	expect(card(title("manual_edit"))).toBeNull();
	cleanup();
	expect(card(title("ai_fast"), { text: "Market day" })).toBeNull();
});

it("leaves a popcorn untagged: it can quote the participant word for word", () => {
	for (const last_source of ["ai_fast", "ai_pro"] as const) {
		expect(
			card({
				...base,
				block: "popcorn",
				id: "p1",
				importance_rank: 1,
				kind: "observation",
				last_source,
				phrase: "The bus stop has no shelter",
				quote: "You stand in the rain for twenty minutes.",
			}),
		).toBeNull();
		cleanup();
	}
});

it("leaves who took part untagged: its fields are the host's", () => {
	expect(
		card({
			...base,
			block: "demographics",
			id: "demographics",
			last_source: "ai_fast",
			rows: [{ key: "age", label: "Age", value: "40s" }],
		}),
	).toBeNull();
});
