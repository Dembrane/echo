// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { Dock, PortalFrame, StageScroll } from "./PortalFrame";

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

const frame = (stage: ReactNode) => (
	<MantineProvider>
		<PortalFrame channel={<div data-testid="channel" />}>{stage}</PortalFrame>
	</MantineProvider>
);

const dock = () => document.querySelector("[data-portal-dock]") as HTMLElement;

it("draws the bands in order: channel, alert, lens rail, stage, dock", () => {
	render(
		<MantineProvider>
			<PortalFrame
				channel={<div data-testid="channel" />}
				alert={<div data-testid="alert" />}
				lensRail={{
					active: "talk",
					items: [
						{ id: "talk", label: "Talk" },
						{ id: "verify", label: "Verify" },
					],
					onSelect: vi.fn(),
				}}
			>
				<StageScroll>
					<div data-testid="stage" />
				</StageScroll>
				<Dock>
					<button type="button">Next</button>
				</Dock>
			</PortalFrame>
		</MantineProvider>,
	);
	const order = [
		screen.getByTestId("channel"),
		screen.getByTestId("alert"),
		screen.getByTestId("portal-lens-rail"),
		screen.getByTestId("stage"),
		screen.getByRole("button", { name: "Next" }),
	];
	for (let i = 1; i < order.length; i++)
		expect(
			// biome-ignore lint/style/noNonNullAssertion: built above
			order[i - 1]!.compareDocumentPosition(order[i]!) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
	expect(dock().contains(screen.getByRole("button", { name: "Next" }))).toBe(
		true,
	);
});

it("leaves the dock empty, so it collapses, when the stage renders no Dock", () => {
	render(frame(<StageScroll>Listening</StageScroll>));
	expect(dock().childElementCount).toBe(0);
	expect(dock().className).toContain("empty:hidden");
});

it("two stages never both fill the dock", () => {
	const { rerender } = render(
		frame(
			<Dock>
				<button type="button">Ask</button>
			</Dock>,
		),
	);
	expect(dock().textContent).toBe("Ask");
	rerender(
		frame(
			<Dock>
				<button type="button">Looks right</button>
			</Dock>,
		),
	);
	expect(dock().textContent).toBe("Looks right");
	rerender(frame(<StageScroll>Listening</StageScroll>));
	expect(dock().childElementCount).toBe(0);
});

it("a Dock outside a frame renders nothing", () => {
	render(
		<MantineProvider>
			<Dock>
				<button type="button">Stray</button>
			</Dock>
		</MantineProvider>,
	);
	expect(screen.queryByRole("button", { name: "Stray" })).toBeNull();
});
