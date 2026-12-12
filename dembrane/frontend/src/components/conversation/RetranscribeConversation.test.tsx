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
	waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

const { retranscribe, toastError, toastSuccess, workspaceRole } = vi.hoisted(
	() => ({
		retranscribe: vi.fn(),
		toastError: vi.fn(),
		toastSuccess: vi.fn(),
		workspaceRole: { current: "member" },
	}),
);

vi.mock("@/lib/api", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/api")>()),
	retranscribeConversation: retranscribe,
}));
vi.mock("@/components/common/Toaster", () => ({
	toast: { error: toastError, success: toastSuccess },
}));
vi.mock("sonner", () => ({
	toast: { error: toastError, success: toastSuccess },
}));
vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({ workspace: { role: workspaceRole.current } }),
}));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("@/hooks/useI18nNavigate", () => ({ useI18nNavigate: () => vi.fn() }));
vi.mock("../project/hooks", () => ({
	useProjectById: () => ({ data: { anonymize_transcripts: false } }),
}));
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

import { RetranscribeConversationModalActionIcon } from "./RetranscribeConversation";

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
	vi.clearAllMocks();
	workspaceRole.current = "member";
});

const renderIcon = (
	props: Partial<
		Parameters<typeof RetranscribeConversationModalActionIcon>[0]
	> = {},
) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<QueryClientProvider
					client={
						new QueryClient({
							defaultOptions: {
								mutations: { retry: false },
								queries: { retry: false },
							},
						})
					}
				>
					<MemoryRouter initialEntries={["/w/ws-1/projects/p-1"]}>
						<Routes>
							<Route
								path="/w/:workspaceId/projects/:projectId"
								element={
									<RetranscribeConversationModalActionIcon
										conversationId="c-1"
										conversationName="Interview"
										{...props}
									/>
								}
							/>
						</Routes>
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);

const retranscribeNow = async () => {
	fireEvent.click(screen.getByTestId("transcript-retranscribe-button"));
	const confirm = await screen.findByTestId(
		"transcript-retranscribe-confirm-button",
	);
	await act(async () => {
		fireEvent.click(confirm);
	});
};

it("closes and opens the AI wall, with no failure toast, when the AI budget is used up", async () => {
	retranscribe.mockRejectedValueOnce({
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
	});
	const unhandled = vi.fn();
	process.on("unhandledRejection", unhandled);
	renderIcon();
	await retranscribeNow();
	const modal = await screen.findByTestId("upgrade-modal");
	expect(modal.dataset.wall).toBe("ai_budget");
	expect(modal.dataset.action).toBe("retranscribe");
	expect(modal.dataset.resets).toBe("2026-12-01T00:00:00Z");
	await waitFor(() =>
		expect(
			screen.queryByTestId("transcript-retranscribe-confirm-button"),
		).toBeNull(),
	);
	expect(toastError).not.toHaveBeenCalled();
	await new Promise((r) => setTimeout(r, 0));
	process.off("unhandledRejection", unhandled);
	expect(unhandled).not.toHaveBeenCalled();
});

it("still toasts any other failure, and opens no wall", async () => {
	retranscribe.mockRejectedValueOnce(new Error("boom"));
	renderIcon();
	await retranscribeNow();
	await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
	expect(screen.queryByTestId("upgrade-modal")).toBeNull();
});

it("retranscribes a conversation with audio and points to the new one", async () => {
	retranscribe.mockResolvedValueOnce({
		message: "Retranscription in progress",
		new_conversation_id: "c-2",
		status: "success",
	});
	renderIcon({ blocked: null });
	await retranscribeNow();
	await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(1));
	expect(retranscribe).toHaveBeenCalledWith("c-1", "Interview", false, false);
	expect(toastError).not.toHaveBeenCalled();
});

it("can copy the approved outcomes already loaded by the host", async () => {
	retranscribe.mockResolvedValueOnce({
		new_conversation_id: "c-2",
		status: "success",
	});
	renderIcon({ hasVerifiedArtifacts: true });
	await retranscribeNow();
	await waitFor(() =>
		expect(retranscribe).toHaveBeenCalledWith("c-1", "Interview", false, true),
	);
});

it("leaves all approved text on the original when anonymizing a copy", async () => {
	retranscribe.mockResolvedValueOnce({
		new_conversation_id: "c-2",
		status: "success",
	});
	renderIcon({ hasVerifiedArtifacts: true });
	fireEvent.click(screen.getByTestId("transcript-retranscribe-button"));
	const attach = (await screen.findByTestId(
		"transcript-retranscribe-attach-artifacts-toggle",
	)) as HTMLInputElement;
	expect(attach.checked).toBe(true);
	const redact = screen.getByTestId("transcript-retranscribe-pii-toggle");
	fireEvent.click(redact);
	expect(attach.disabled).toBe(true);
	expect(attach.checked).toBe(false);
	expect(screen.getByText(/Approved outcomes can contain names/)).toBeTruthy();
	fireEvent.click(redact);
	expect(attach.checked).toBe(true);
	fireEvent.click(redact);
	await act(async () => {
		fireEvent.click(
			screen.getByTestId("transcript-retranscribe-confirm-button"),
		);
	});
	await waitFor(() =>
		expect(retranscribe).toHaveBeenCalledWith("c-1", "Interview", true, false),
	);
});

it("shows an error when the server answers with an error body", async () => {
	retranscribe.mockResolvedValueOnce({
		error_detail: "internal error",
		message: "Failed to retranscribe conversation",
		status: "error",
	});
	renderIcon();
	await retranscribeNow();
	await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
	expect(toastSuccess).not.toHaveBeenCalled();
});

it.each([
	[
		{ blocked: "typed" as const },
		"This conversation is text only, so there is no audio to transcribe",
	],
	[
		{ blocked: "no_audio" as const },
		"This conversation has no audio to transcribe",
	],
	[
		{ blocked: "over_free_limit" as const },
		"This conversation's audio went over the free plan's recording limit",
	],
	[
		{ isAnonymized: true },
		"Retranscription not available for anonymized conversations",
	],
])("is unavailable with its reason for %o", async (props, reason) => {
	renderIcon(props);
	const button = screen.getByTestId("transcript-retranscribe-button");
	expect(button.getAttribute("aria-disabled")).toBe("true");
	fireEvent.click(button);
	expect(
		screen.queryByTestId("transcript-retranscribe-confirm-button"),
	).toBeNull();
	fireEvent.mouseEnter(button);
	expect(await screen.findByText(reason)).toBeTruthy();
	expect(retranscribe).not.toHaveBeenCalled();
});

it("is unavailable to observers, with its reason", async () => {
	workspaceRole.current = "observer";
	renderIcon({ blocked: null });
	const button = screen.getByTestId("transcript-retranscribe-button");
	expect(button.getAttribute("aria-disabled")).toBe("true");
	fireEvent.mouseEnter(button);
	expect(
		await screen.findByText("Observers can't retranscribe conversations"),
	).toBeTruthy();
});
