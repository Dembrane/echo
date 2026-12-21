// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { ChatContextProgress } from "./ChatContextProgress";

const context = vi.hoisted(() => ({
	data: undefined as unknown,
	isLoading: false,
}));
vi.mock("./hooks", () => ({ useProjectChatContext: () => context }));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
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

afterEach(() => cleanup());

const conv = (id: string, usage: number) => ({
	conversation_id: id,
	conversation_participant_name: id,
	locked: false,
	token_usage: usage,
});

const show = (extra: Record<string, unknown>) => {
	context.data = {
		conversations: [conv("a", 0.4), conv("b", 0.4), conv("c", 0.01)],
		messages: [],
		conversation_id_list: ["a", "b", "c"],
		locked_conversation_id_list: [],
		...extra,
	};
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<ChatContextProgress chatId="chat" />
			</MantineProvider>
		</I18nProvider>,
	);
	return document.body.textContent ?? "";
};

it("says nothing when every conversation is read whole", () => {
	expect(show({})).not.toContain("summar");
});

it("says how many conversations a reply will read as summaries", () => {
	expect(show({ summarized_conversation_ids: ["c"] })).toContain(
		"1 conversation will be read as a summary, without its exact words.",
	);
	cleanup();
	expect(show({ summarized_conversation_ids: ["b", "c"] })).toContain(
		"2 conversations will be read as summaries, without their exact words.",
	);
});

it("says how many will be left out", () => {
	expect(show({ omitted_conversation_ids: ["a", "b", "c"] })).toContain(
		"3 conversations will be left out.",
	);
});
