// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ChatAccordionItemMenu } from "./ChatAccordion";

const holder = vi.hoisted(() => ({
	policies: undefined as string[] | undefined,
}));

vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({
		workspace: {
			id: "w1",
			policies: holder.policies,
			role: holder.policies ? "member" : "owner",
			tier: "pro",
		},
	}),
}));
vi.mock("@/hooks/useI18nNavigate", () => ({
	useI18nNavigate: () => vi.fn(),
}));
vi.mock("./hooks", () => ({
	useDeleteChatMutation: () => ({ isPending: false, mutate: vi.fn() }),
	useInfiniteProjectChats: () => ({}),
	useProjectChatsCount: () => ({}),
	useUpdateChatMutation: () => ({ isPending: false, mutate: vi.fn() }),
}));

i18n.load("en-US", {});
i18n.activate("en-US");

beforeAll(() => {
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

afterEach(() => {
	cleanup();
	holder.policies = undefined;
});

/** A custom role that opens projects and reads what is in them, nothing more. */
const READER = ["project:read", "conversation:read", "report:view"];

const renderMenu = () =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter>
					<ChatAccordionItemMenu chat={{ id: "ch1", name: "Heat" }} />
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

describe("chat menu custom roles", () => {
	it.each([
		[[...READER, "project:update"], true],
		[[...READER, "chat:use"], false],
	])("%j: rename and delete offered %s", (policies, offered) => {
		holder.policies = policies;
		renderMenu();
		// The menu's own id lands on the button that opens it.
		expect(!!screen.queryByTestId("chat-item-menu")).toBe(offered);
	});
});
