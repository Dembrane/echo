// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { Dock, PortalFrame, StageScroll } from "./PortalFrame";
import { type AgendaProject, recordingRail } from "./RecordingAgenda";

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
				<button type="button">Approve</button>
			</Dock>,
		),
	);
	expect(dock().textContent).toBe("Approve");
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

it("opens the public plan in order without losing a draft or changing the recording route", async () => {
	const select = vi.fn();
	const project = {
		default_conversation_description:
			"Who takes the bus?\n---\nWhat would help?",
		default_conversation_title: "A better bus ride",
		explore_card_positions: [1],
		is_get_reply_enabled: true,
		is_project_invite_enabled: true,
		is_verify_enabled: true,
		portal_card_plan: {
			explore: [{ endsAt: null, id: "ex", rounds: 3 }],
			hostImages: [],
		},
	} satisfies AgendaProject;
	render(
		<MantineProvider>
			<I18nProvider i18n={i18n}>
				<PortalFrame
					channel={null}
					lensRail={recordingRail(project, "verify", select)}
				>
					<StageScroll>
						<input aria-label="Draft" />
					</StageScroll>
					<Dock>
						<button type="button">Save</button>
					</Dock>
				</PortalFrame>
			</I18nProvider>
		</MantineProvider>,
	);
	const draft = screen.getByRole("textbox");
	fireEvent.change(draft, { target: { value: "Our new wording" } });
	fireEvent.click(screen.getByRole("tab", { name: "Agenda" }));
	const agenda = screen.getByTestId("portal-agenda");
	const items = await within(agenda).findAllByRole("listitem");
	const rows = items.map((row) => row.textContent);
	expect(rows).toEqual([
		"Host questionWho takes the bus?",
		"Explore3 follow-up questions",
		"Host questionWhat would help?",
		"VerifyReview and correct what you shared.",
		"Receipt",
		"MapAvailable if you approve key points.",
		"Create a dembrane portal",
	]);
	// Explore and Verify are steps like the others, without the Generated teal.
	expect(agenda.querySelector("[data-model-label]")).toBeNull();
	expect(screen.queryByRole("textbox")).toBeNull();
	expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Continue review" }));
	expect(screen.getByDisplayValue("Our new wording")).toBe(draft);
	expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
	expect(select).not.toHaveBeenCalled();
});

it("uses the configured clock and leaves disabled steps off the agenda", async () => {
	const project = {
		default_conversation_description: null,
		default_conversation_title: null,
		is_get_reply_enabled: true,
		is_verify_enabled: false,
		portal_card_plan: {
			explore: [
				{
					duration: { from: "recording", minutes: 8 },
					endsAt: null,
					id: "ex",
					rounds: 5,
				},
			],
			hostImages: [],
		},
	} satisfies AgendaProject;
	render(
		<MantineProvider>
			<I18nProvider i18n={i18n}>
				<PortalFrame
					channel={null}
					lensRail={recordingRail(project, "talk", vi.fn())}
				/>
			</I18nProvider>
		</MantineProvider>,
	);
	fireEvent.click(screen.getByRole("tab", { name: "Agenda" }));
	expect(
		await screen.findByText("Until 8 min after recording starts"),
	).toBeTruthy();
	expect(screen.queryByText("Verify")).toBeNull();
	expect(screen.queryByText("Map")).toBeNull();
	expect(screen.queryByText("Create a dembrane portal")).toBeNull();
});
