// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { tagTints } from "@/colors";
import { AgenticMark } from "./AgenticMark";
import { ChatMessage } from "./ChatMessage";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	vi.stubGlobal(
		"matchMedia",
		vi.fn().mockImplementation((media: string) => ({
			addEventListener: vi.fn(),
			addListener: vi.fn(),
			matches: false,
			media,
			removeEventListener: vi.fn(),
			removeListener: vi.fn(),
		})),
	);
});

afterEach(cleanup);

const renderUi = (ui: ReactNode) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">{ui}</MantineProvider>
		</I18nProvider>,
	);

describe("Agentic Chat colour", () => {
	it("marks the mode with a sparkle on the soft teal that means AI", () => {
		renderUi(<AgenticMark size={20} />);
		const mark = screen.getByTestId("agentic-mark");
		expect(mark.style.backgroundColor).toBe(tagTints.cyan);
		expect(mark.querySelector("svg")).not.toBeNull();
	});
});

describe("the agentic chat is neutral apart from the mark", () => {
	it("your own message has the same neutral border as the assistant's", () => {
		renderUi(
			// biome-ignore lint/a11y/useValidAriaRole: ChatMessage's own role prop, not ARIA
			<ChatMessage role="user" chatMode="agentic">
				hello
			</ChatMessage>,
		);
		const bubble = screen.getByText("hello").closest(".mantine-Paper-root");
		expect((bubble as HTMLElement).style.borderColor).toBe("");
	});

	it("keeps a Specific Details message neutral too", () => {
		renderUi(
			// biome-ignore lint/a11y/useValidAriaRole: ChatMessage's own role prop, not ARIA
			<ChatMessage role="user" chatMode="deep_dive">
				hi
			</ChatMessage>,
		);
		const bubble = screen.getByText("hi").closest(".mantine-Paper-root");
		expect((bubble as HTMLElement).style.borderColor).toBe("");
	});
});
