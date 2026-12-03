// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { type ReactNode, StrictMode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { getReceipt } from "@/lib/api";
import {
	clearAllParticipantTokens,
	getParticipantToken,
	setParticipantToken,
} from "@/lib/participantToken";
import { ParticipantPostConversation } from "./ParticipantPostConversation";

const projectState = vi.hoisted(() => ({
	data: {
		default_conversation_ask_for_participant_email: false,
		default_conversation_finish_text: null,
		id: "p-1",
		is_dembrane_event_cta_enabled: false,
		is_project_notification_subscription_allowed: false,
		is_verify_enabled: true as boolean,
	},
}));

/** A fake receipt server: every route answers the whole view, `seq` rises on every write. */
const server = vi.hoisted(() => {
	const base = (id: string, status = "approved") => ({
		decided_at: null,
		id,
		last_source: "ai_fast",
		previous: null,
		rev: 1,
		revising_at: null,
		shown_at: "2026-12-03T10:00:00.000Z",
		status,
	});
	const seed = () => [
		{ ...base("title"), block: "title", text: "Market day" },
		{
			...base("summary:gems"),
			block: "summary",
			label: "Gems",
			text: "We spoke about the market.",
			topic_key: "gems",
		},
		{
			...base("p1"),
			block: "popcorn",
			importance_rank: 1,
			kind: "need",
			phrase: "More benches",
			quote: null,
		},
		{
			...base("p2", "pending"),
			block: "popcorn",
			importance_rank: 2,
			kind: "idea",
			phrase: "A Sunday market",
			quote: null,
		},
	];
	const s = {
		calls: [] as string[],
		exists: false,
		items: seed() as Record<string, unknown>[],
		seq: 1,
	};
	const view = () => ({
		artifact_id: "a1",
		blocks: ["title", "summary:gems", "popcorns"],
		conversation_id: "c-1",
		finish_unlocked: true,
		items: s.items.map((i) => ({ ...i })),
		landscape_status: null,
		plan: [],
		seq: s.seq,
		title_max: 60,
		upgrade: { due: false, state: null },
	});
	const bump = () => {
		s.seq += 1;
		return view();
	};
	const reset = () => {
		s.calls = [];
		s.exists = false;
		s.items = seed();
		s.seq = 1;
	};
	return { bump, reset, s, view };
});

vi.mock("@/lib/api", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/api")>()),
	decideReceiptItem: vi.fn(
		async (_c: string, id: string, body: { status: string }) => {
			server.s.calls.push(`decide ${id} ${body.status}`);
			const item = server.s.items.find((i) => i.id === id);
			if (item) item.status = body.status;
			return server.bump();
		},
	),
	editReceiptItem: vi.fn(
		async (
			_c: string,
			id: string,
			body: { text?: string; approve?: boolean },
		) => {
			server.s.calls.push(`edit ${id} ${body.text} ${body.approve}`);
			const item = server.s.items.find((i) => i.id === id);
			if (item) {
				item.text = body.text;
				item.last_source = "manual_edit";
				if (body.approve) item.status = "approved";
			}
			return server.bump();
		},
	),
	getReceipt: vi.fn(async () => {
		if (!server.s.exists)
			throw {
				response: { data: { code: "verify.receipt_not_found" }, status: 404 },
			};
		return server.view();
	}),
}));

vi.mock("@/components/common/Toaster", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/portal/hooks/useParticipantProjectById", () => ({
	useParticipantProjectById: () => ({
		data: projectState.data,
		isLoading: false,
	}),
}));

vi.mock("@/portal/routes/useSubmitNotificationParticipant", () => ({
	useSubmitNotificationParticipant: () => ({
		isPending: false,
		mutate: vi.fn(),
	}),
}));

vi.mock("@/portal/components/ParticipantShareModal", () => ({
	ParticipantShareModal: () => null,
}));

vi.mock("@/portal/components/finish/DembraneEventCta", () => ({
	DembraneEventCta: () => null,
}));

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

afterEach(() => {
	cleanup();
	server.reset();
	sessionStorage.clear();
	clearAllParticipantTokens();
	projectState.data = {
		default_conversation_ask_for_participant_email: false,
		default_conversation_finish_text: null,
		id: "p-1",
		is_dembrane_event_cta_enabled: false,
		is_project_notification_subscription_allowed: false,
		is_verify_enabled: true,
	};
});

const finish = (): ReactNode => (
	<QueryClientProvider
		client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
	>
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={["/p-1/conversation/c-1/finish"]}>
					<Routes>
						<Route
							path="/:projectId/conversation/:conversationId/finish"
							element={<ParticipantPostConversation />}
						/>
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>
	</QueryClientProvider>
);

const renderFinish = () => render(finish());

// The finish screen is where a participant still acts on their conversation (report
// sign-up, and the landscape choice that follows), so the token stays while it is open.
it("keeps the participant token on the finish screen and clears it on leaving", async () => {
	setParticipantToken("c-1", "p1.done.sig");
	const view = renderFinish();
	expect(getParticipantToken("c-1")).toBe("p1.done.sig");

	view.unmount();
	await new Promise((r) => setTimeout(r, 0));
	expect(getParticipantToken("c-1")).toBeNull();
});

it("a remount, as StrictMode does in dev, keeps the token", async () => {
	setParticipantToken("c-1", "p1.done.sig");
	render(<StrictMode>{finish()}</StrictMode>);
	await new Promise((r) => setTimeout(r, 0));
	expect(getParticipantToken("c-1")).toBe("p1.done.sig");
});

const item = (id: string) => screen.getByTestId(`portal-receipt-item-${id}`);

it("shows no receipt section when the conversation has none", async () => {
	renderFinish();
	await waitFor(() =>
		expect(screen.getByTestId("portal-finish-show-qr-button")).toBeTruthy(),
	);
	await new Promise((r) => setTimeout(r, 0));
	expect(getReceipt).toHaveBeenCalledWith("c-1");
	expect(screen.queryByTestId("portal-receipt-section")).toBeNull();
});

it("asks for no receipt when the project has Verify off", async () => {
	projectState.data.is_verify_enabled = false;
	server.s.exists = true;
	vi.mocked(getReceipt).mockClear();
	renderFinish();
	await waitFor(() =>
		expect(screen.getByTestId("portal-finish-show-qr-button")).toBeTruthy(),
	);
	await new Promise((r) => setTimeout(r, 0));
	expect(getReceipt).not.toHaveBeenCalled();
	expect(screen.queryByTestId("portal-receipt-section")).toBeNull();
});

it("shows decided items above and pending ones under Not checked yet", async () => {
	server.s.exists = true;
	renderFinish();
	await screen.findByTestId("portal-receipt-section");

	expect(screen.getByText("Market day")).toBeTruthy();
	expect(screen.getByText("Gems")).toBeTruthy();
	const moments = screen.getByTestId("portal-receipt-moments");
	expect(within(moments).getByText("More benches")).toBeTruthy();
	const notChecked = screen.getByTestId("portal-receipt-not-checked");
	expect(within(notChecked).getByText("A Sunday market")).toBeTruthy();
	expect(within(moments).queryByText("A Sunday market")).toBeNull();

	fireEvent.click(within(item("p2")).getByTestId("portal-receipt-keep-button"));
	await waitFor(() =>
		expect(screen.queryByTestId("portal-receipt-not-checked")).toBeNull(),
	);
	expect(server.s.calls).toEqual(["decide p2 approved"]);
	expect(
		within(screen.getByTestId("portal-receipt-moments")).getByText(
			"A Sunday market",
		),
	).toBeTruthy();
});

it("leaves a moment out and puts it back", async () => {
	server.s.exists = true;
	renderFinish();
	await screen.findByTestId("portal-receipt-section");

	fireEvent.click(
		within(item("p1")).getByTestId("portal-receipt-leave-out-button"),
	);
	const putBack = await within(item("p1")).findByTestId(
		"portal-receipt-put-back-button",
	);
	expect(
		within(item("p1"))
			.getByText("More benches")
			.closest("[style*='line-through']"),
	).toBeTruthy();

	fireEvent.click(putBack);
	await waitFor(() =>
		expect(
			within(item("p1")).queryByTestId("portal-receipt-put-back-button"),
		).toBeNull(),
	);
	expect(server.s.calls).toEqual(["decide p1 dropped", "decide p1 approved"]);
	expect(
		within(screen.getByTestId("portal-receipt-moments")).getByText(
			"More benches",
		),
	).toBeTruthy();
	expect(
		within(item("p1"))
			.getByText("More benches")
			.closest("[style*='line-through']"),
	).toBeNull();
});

it("edits an item and saves it", async () => {
	server.s.exists = true;
	renderFinish();
	await screen.findByTestId("portal-receipt-section");

	fireEvent.click(
		within(item("title")).getByTestId("portal-receipt-edit-button"),
	);
	fireEvent.change(
		within(item("title")).getByTestId("portal-receipt-edit-field"),
		{ target: { value: "Market morning" } },
	);
	fireEvent.click(
		within(item("title")).getByTestId("portal-receipt-save-button"),
	);
	await screen.findByText("Market morning");
	expect(server.s.calls).toEqual(["edit title Market morning true"]);
});
