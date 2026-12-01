// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PopcornDetail } from "@/components/popcorn/hooks";
import { PopcornActions } from "./PopcornActions";
import { PopcornShare } from "./PopcornShare";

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
const idle = vi.hoisted(() => () => ({ isPending: false, mutate: () => {} }));

vi.mock("@/components/popcorn/hooks", () => ({
	liveBooking: () => null,
	popcornEmbedSnippet: () => "",
	popcornPresenterUrl: (id: string) => `/present/${id}`,
	popcornPublicUrl: (token: string) => `/p/${token}`,
	usePopcornLiveMutation: idle,
	usePopcornSettingsMutation: idle,
	usePopcornStopLiveMutation: idle,
	useRefreshPopcornMutation: idle,
	useRerunPopcornMutation: idle,
}));
vi.mock("@/components/sharing/LiveButton", () => ({
	LiveButton: () => (
		<button type="button" data-testid="live-button">
			live
		</button>
	),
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

const popcorn = {
	id: "pc1",
	name: "Heat",
	settings: { public: false },
} as PopcornDetail;

const renderIn = (node: React.ReactNode) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>{node}</MantineProvider>
		</I18nProvider>,
	);

const CONTROLS = [
	"popcorn-refresh-button",
	"popcorn-rerun-button",
	"live-button",
];

describe("popcorn custom roles", () => {
	it.each([
		[[...READER, "project:update"], true],
		[READER, false],
	])("%j: reading and live controls offered %s", (policies, offered) => {
		holder.policies = policies;
		renderIn(<PopcornActions projectId="p1" popcorn={popcorn} />);
		for (const id of CONTROLS)
			expect([id, !!screen.queryByTestId(id)]).toEqual([id, offered]);
		// Watching the screen is open to every reader.
		expect(screen.getByTestId("popcorn-open-presenter")).toBeTruthy();
	});

	it.each([
		[[...READER, "project:share", "report:publish"], true],
		[[...READER, "project:update"], false],
	])("%j: the public page switch offered %s", (policies, offered) => {
		holder.policies = policies;
		renderIn(<PopcornShare projectId="p1" popcorn={popcorn} />);
		expect(!!screen.queryByTestId("share-public-toggle")).toBe(offered);
	});
});
