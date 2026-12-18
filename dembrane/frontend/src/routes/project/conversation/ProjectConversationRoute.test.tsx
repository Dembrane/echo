// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ConversationFlow } from "@/components/conversation/flow";
import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/errors/read";
import { ProjectConversationRoute } from "./ProjectConversationRoute";

const role = vi.hoisted(() => ({ current: "owner" }));
const locked = vi.hoisted(() => ({ current: false }));
const summary = vi.hoisted(() => ({ current: null as string | null }));
// Set to make the conversation request fail.
const failure = vi.hoisted(() => ({ current: null as unknown }));
const navigateMock = vi.hoisted(() => vi.fn());
const { summarize, toastMock } = vi.hoisted(() => ({
	summarize: vi.fn(),
	toastMock: {
		dismiss: vi.fn(),
		error: vi.fn(),
		loading: vi.fn(() => "t1"),
		promise: vi.fn(),
		success: vi.fn(),
	},
}));

vi.mock("@/lib/api", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/api")>()),
	api: {
		get: vi.fn(async () => ({
			abridged_transcript: null,
			artifacts: [],
			events: [],
			has_transcript: true,
			outcomes: [],
		})),
		post: vi.fn(),
	},
	generateConversationSummary: summarize,
}));
vi.mock("@/components/common/Toaster", () => ({ toast: toastMock }));
vi.mock("@/components/workspace/FeatureGate", () => ({
	UpgradeModal: ({
		aiAction,
		opened,
		resetsAt,
		wallKey,
	}: {
		aiAction?: string;
		opened: boolean;
		resetsAt?: string | null;
		wallKey: string;
	}) =>
		opened ? (
			<div
				data-testid="upgrade-modal"
				data-wall={wallKey}
				data-action={aiAction}
				data-resets={resetsAt ?? ""}
			/>
		) : null,
}));

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({
		workspace: { id: "w1", role: role.current, tier: "free" },
	}),
}));
vi.mock("@/hooks/useI18nNavigate", () => ({
	useI18nNavigate: () => navigateMock,
}));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
vi.mock("@/components/conversation/hooks", () => ({
	useConversationById: () =>
		failure.current
			? {
					data: undefined,
					error: failure.current,
					isError: true,
					isFetching: false,
					isLoading: false,
				}
			: {
					data: {
						id: "c1",
						is_finished: true,
						locked: locked.current,
						participant_name: "P",
						summary: summary.current,
					},
					isFetching: false,
					isLoading: false,
				},
	useConversationChunks: () => ({ data: [{ id: "k1" }] }),
	useConversationHasTranscript: () => ({ data: 1 }),
}));
vi.mock("@/components/project/hooks", () => ({
	useProjectById: () => ({ data: { id: "p1", language: "en" } }),
}));
vi.mock("@/components/conversation/ConversationDangerZone", () => ({
	ConversationDangerZone: () => null,
}));
vi.mock("@/components/conversation/ConversationLink", () => ({
	ConversationLink: () => null,
}));
vi.mock("@/components/conversation/ConversationTranscriptSection", () => ({
	ConversationTranscriptSection: () => null,
}));
vi.mock("@/components/conversation/VerifiedArtefactsSection", () => ({
	VerifiedArtefactsSection: () => null,
}));
vi.mock("@/components/common/Markdown", () => ({
	Markdown: ({ content }: { content: string }) => <div>{content}</div>,
}));

i18n.load("en-US", {});
i18n.activate("en-US");

afterEach(() => {
	cleanup();
	role.current = "owner";
	summary.current = null;
	locked.current = false;
	vi.unstubAllGlobals();
	vi.mocked(api.get).mockClear();
	vi.mocked(api.post).mockReset();
	failure.current = null;
	navigateMock.mockReset();
	summarize.mockReset();
	for (const f of Object.values(toastMock)) f.mockClear();
});

beforeAll(() => {
	window.ResizeObserver ||= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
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

const renderConversation = () =>
	render(
		<QueryClientProvider client={new QueryClient()}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={["/w/w1/projects/p1/conversations/c1"]}>
						<Routes>
							<Route
								path="/w/:workspaceId/projects/:projectId/conversations/:conversationId"
								element={<ProjectConversationRoute />}
							/>
						</Routes>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);

describe("ProjectConversationRoute summary role gating", () => {
	it.each([
		// /summarize needs project:update
		["owner", true],
		["member", true],
		["external", true],
		["observer", false],
	])("%s: generate summary %s", (r, canGenerate) => {
		role.current = r;
		renderConversation();
		expect(
			!!screen.queryByTestId("conversation-overview-generate-summary-button"),
		).toBe(canGenerate);
	});

	it.each([
		["member", true],
		["observer", false],
	])("%s: regenerate summary %s, copy always", (r, canGenerate) => {
		role.current = r;
		summary.current = "A summary";
		renderConversation();
		expect(
			!!screen.queryByTestId("conversation-overview-regenerate-summary-button"),
		).toBe(canGenerate);
		expect(
			screen.getByTestId("conversation-overview-copy-summary-button"),
		).toBeTruthy();
		expect(screen.getByText("A summary")).toBeTruthy();
	});
});

describe("ProjectConversationRoute when the conversation is gone", () => {
	it("a deleted conversation says so instead of showing an empty page", () => {
		failure.current = new ApiRequestError(404, {
			code: "conversation.not_found",
		});
		renderConversation();
		expect(screen.queryByText("Untitled conversation")).toBeNull();
		expect(
			screen.getByText("This conversation is no longer available"),
		).toBeTruthy();
		fireEvent.click(screen.getByText("Back to conversations"));
		expect(navigateMock).toHaveBeenCalledWith(
			"/w/w1/projects/p1/conversations",
		);
	});
});

describe("ProjectConversationRoute summary at a used-up AI budget", () => {
	const usedUp = {
		response: {
			data: {
				code: "billing.tier_limit",
				detail: {
					error: "FREE_TIER_LIMIT",
					limit: "ai_budget",
					resets_at: "2026-12-01T00:00:00Z",
				},
				params: { limit: "ai_budget" },
			},
			status: 402,
		},
	};

	it("regenerate opens the AI wall instead of the failure toast", async () => {
		summary.current = "A summary";
		summarize.mockRejectedValueOnce(usedUp);
		renderConversation();
		fireEvent.click(
			screen.getByTestId("conversation-overview-regenerate-summary-button"),
		);
		await act(async () => {
			fireEvent.click(await screen.findByText("Regenerate"));
		});
		const modal = await screen.findByTestId("upgrade-modal");
		expect(modal.dataset.wall).toBe("ai_budget");
		expect(modal.dataset.action).toBe("summary_again");
		expect(modal.dataset.resets).toBe("2026-12-01T00:00:00Z");
		expect(toastMock.error).not.toHaveBeenCalled();
	});

	it("a first generate names generating, not regenerating", async () => {
		summarize.mockRejectedValueOnce(usedUp);
		renderConversation();
		await act(async () => {
			fireEvent.click(
				screen.getByTestId("conversation-overview-generate-summary-button"),
			);
		});
		const modal = await screen.findByTestId("upgrade-modal");
		expect(modal.dataset.action).toBe("summary");
		expect(toastMock.error).not.toHaveBeenCalled();
	});

	it("any other failure still toasts and opens no wall", async () => {
		summarize.mockRejectedValueOnce(new Error("boom"));
		renderConversation();
		await act(async () => {
			fireEvent.click(
				screen.getByTestId("conversation-overview-generate-summary-button"),
			);
		});
		await vi.waitFor(() =>
			expect(toastMock.error).toHaveBeenCalledWith(
				"Failed to generate the summary. Please try again later.",
				expect.anything(),
			),
		);
		expect(screen.queryByTestId("upgrade-modal")).toBeNull();
	});
});

describe("Explore and Verify on the conversation page", () => {
	const at = "2026-12-01T10:01:00Z";
	const then = "2026-12-01T10:02:00Z";
	const flow: ConversationFlow = {
		abridged_transcript: null,
		artifacts: [],
		events: [
			{
				at,
				rating: null,
				source: "host",
				text: "What should change?",
				type: "explore",
			},
			{
				at,
				discussion: {
					approximate: true,
					text: "The budget is limited.",
					until: then,
				},
				rating: "good",
				source: "ai",
				text: "What about the cost?",
				type: "explore",
			},
			{
				at,
				rating: null,
				source: "host",
				text: "What should change?",
				type: "explore",
			},
			{ at, type: "verify_started" },
			{ at, item_id: "choice", rev: 1, type: "version" },
			{
				at,
				discussion: {
					approximate: false,
					text: "I am still deciding.",
					until: then,
				},
				item_id: "choice",
				rev: 1,
				type: "shown",
			},
			{ at, item_id: "choice", rev: 1, type: "skipped" },
			{ at: then, item_id: "choice", rev: 2, type: "version" },
			{
				at: then,
				item_id: "choice",
				rev: 2,
				status: "approved",
				type: "decision",
			},
		],
		has_transcript: true,
		outcomes: [
			{
				block: "popcorn",
				id: "choice",
				label: null,
				status: "approved",
				versions: [
					{
						at,
						rev: 1,
						snapshot: { kind: "decision", phrase: "We agreed", quote: null },
						source: "ai_fast",
					},
					{
						at: then,
						feedback: {
							about_rev: 1,
							from: at,
							text: "We haven’t agreed yet.",
							until: then,
						},
						rev: 2,
						snapshot: {
							kind: "idea",
							phrase: "One option",
							quote: "This might work.",
						},
						source: "voice_revise",
					},
				],
			},
		],
	};
	it("retains repeat visits, orders actual questions and ties a spoken revision to the previous wording", async () => {
		vi.mocked(api.get).mockResolvedValueOnce(flow);
		renderConversation();
		fireEvent.click(await screen.findByRole("radio", { name: "Questions" }));
		expect(
			screen
				.getAllByText(/^(What should change|What about the cost)\?/)
				.map((el) => el.textContent),
		).toEqual([
			"What should change?",
			"What about the cost?",
			"What should change?",
		]);
		expect(screen.getByText("Rated helpful")).toBeTruthy();
		expect(screen.getByText("Response")).toBeTruthy();
		expect(
			screen.getByText("The budget is limited.").closest("details"),
		).toBeNull();
		expect(
			screen.getByText("A recording clip may start before this card appeared."),
		).toBeTruthy();
		expect(screen.queryByText("Verification started")).toBeNull();
		fireEvent.click(screen.getByRole("radio", { name: "Outcomes" }));
		const heading = screen
			.getByText("One option", { selector: "summary span" })
			.closest("summary");
		expect(heading?.textContent).toContain("Approved");
		fireEvent.click(heading as HTMLElement);
		const feedback = screen.getByText("We haven’t agreed yet.");
		expect(feedback.parentElement?.textContent).toContain(
			"Spoken feedback on version 1",
		);
		expect(
			screen.getByText("We agreed").compareDocumentPosition(feedback) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(screen.getByText("Skipped")).toBeTruthy();
		expect(screen.getByText("I am still deciding.")).toBeTruthy();
		expect(screen.getByText("Approved outcomes · 1 of 1")).toBeTruthy();
		expect(screen.getByText("This might work.")).toBeTruthy();
	});
	it("filters to spoken question feedback on mobile and keeps the desktop selection in sync", async () => {
		vi.mocked(api.get).mockResolvedValueOnce({
			...flow,
			events: [
				{
					at,
					rating: null,
					source: "host",
					text: "Which bus?",
					type: "explore",
				},
				{
					at: then,
					feedback: ["repetitive"],
					rating: null,
					source: "ai",
					text: "Which bus did you ride?",
					type: "explore",
				},
			],
			outcomes: [],
		} satisfies ConversationFlow);
		renderConversation();
		const mobile = await screen.findByRole("combobox", {
			name: "Conversation activity",
		});
		expect(screen.getByText("Which bus?")).toBeTruthy();
		fireEvent.change(mobile, { target: { value: "feedback" } });
		expect(screen.queryByText("Which bus?")).toBeNull();
		expect(screen.getByText("Which bus did you ride?")).toBeTruthy();
		expect(screen.getByText("Question feedback · Repetitive")).toBeTruthy();
		expect(screen.queryByText("Rated helpful")).toBeNull();
		expect(
			screen.getByRole("radio", { checked: true, name: "Question feedback" }),
		).toBeTruthy();
		fireEvent.click(screen.getByRole("radio", { name: "Timeline" }));
		expect((mobile as HTMLSelectElement).value).toBe("all");
		expect(screen.getByText("Which bus?")).toBeTruthy();
	});

	it("shows only recorded discussion and lets the reader expand a long passage in place", async () => {
		const text = `${"Most riders use the bus. ".repeat(20)}One rider needs a lift.`;
		vi.mocked(api.get).mockResolvedValueOnce({
			...flow,
			events: [
				{
					at,
					discussion: { approximate: false, text, until: then },
					rating: null,
					source: "host",
					text: "How do you travel?",
					type: "explore",
				},
				{ at: then, rating: null, source: "ai", text: null, type: "explore" },
			],
			outcomes: [],
		} satisfies ConversationFlow);
		renderConversation();
		const more = await screen.findByRole("button", { name: "Read more" });
		expect(more.getAttribute("aria-expanded")).toBe("false");
		expect(screen.queryByText(/One rider needs a lift/)).toBeNull();
		fireEvent.click(more);
		expect(screen.getByText(text)).toBeTruthy();
		expect(screen.getByText("Question no longer available")).toBeTruthy();
		expect(screen.getAllByText("Response")).toHaveLength(1);
		fireEvent.click(screen.getByRole("button", { name: "Show less" }));
		expect(screen.queryByText(/One rider needs a lift/)).toBeNull();
	});

	it("never attributes newer wording to an earlier decision", async () => {
		vi.mocked(api.get).mockResolvedValueOnce({
			...flow,
			events: [
				{ at, item_id: "old", rev: 1, type: "shown" },
				{
					at: then,
					item_id: "old",
					rev: 1,
					status: "dropped",
					type: "decision",
				},
			],
			outcomes: [
				{
					block: "title",
					current: { rev: 2, snapshot: { text: "A later title" } },
					id: "old",
					label: null,
					status: "pending",
					versions: [],
				},
			],
		} satisfies ConversationFlow);
		renderConversation();
		expect(await screen.findByText("Left out")).toBeTruthy();
		expect(screen.queryByText("A later title")).toBeNull();
		fireEvent.click(screen.getByRole("radio", { name: "Outcomes" }));
		expect(
			screen.getByText("A later title", { selector: "summary span" }),
		).toBeTruthy();
	});

	it("shows imported wording even when there are no events to put on a timeline", async () => {
		vi.mocked(api.get).mockResolvedValueOnce({
			...flow,
			events: [],
			outcomes: [
				{
					block: "title",
					current: { rev: 1, snapshot: { text: "An older title" } },
					id: "old",
					label: null,
					status: "pending",
					versions: [],
				},
			],
		});
		renderConversation();
		expect(
			await screen.findByText("An older title", { selector: "summary span" }),
		).toBeTruthy();
		expect(screen.queryByText("Timeline")).toBeNull();
	});
	it("shows a private abridgement next to the summary and rates the format, without generating on page load", async () => {
		const fetch = vi.fn(async () => new Response("[]", { status: 200 }));
		vi.stubGlobal("fetch", fetch);
		summary.current = "Meeting summary";
		vi.mocked(api.post).mockResolvedValueOnce({
			created_at: at,
			id: "abridgement-1",
			text: "Source … words.",
			type: "abridged_transcript",
		});
		renderConversation();
		const button = await screen.findByText("Generate abridged transcript");
		expect(api.post).not.toHaveBeenCalled();
		fireEvent.click(button);
		expect(await screen.findByText("Source … words.")).toBeTruthy();
		expect(screen.getByText("Meeting summary")).toBeTruthy();
		expect(api.post).toHaveBeenCalledWith(
			"/v2/conversations/c1/abridged-transcript",
		);
		expect(fetch).toHaveBeenCalledWith(
			expect.stringContaining(
				"target_ids=abridgement-1&target_type=abridged_transcript",
			),
			expect.anything(),
		);
		expect(screen.getByText("Do you like this format?")).toBeTruthy();
		expect(screen.getByLabelText("I like this format")).toBeTruthy();
	});
	it("does not fetch private activity for a locked recording", () => {
		locked.current = true;
		renderConversation();
		expect(api.get).not.toHaveBeenCalled();
		expect(screen.queryByText("Activity")).toBeNull();
	});
	it("offers no paid generation to observers", async () => {
		role.current = "observer";
		renderConversation();
		await screen.findByText("Activity");
		expect(screen.queryByText("Generate abridged transcript")).toBeNull();
	});
});
