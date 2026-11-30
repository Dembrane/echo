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
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ProjectQRCode } from "./ProjectQRCode";

vi.mock("@/components/auth/hooks", () => ({
	useCurrentUser: () => ({ data: { email: "host@example.org" } }),
}));

vi.mock("@/components/common/Toaster", () => ({
	toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/components/error/notifyError", () => ({
	notifyError: vi.fn(),
}));

vi.mock("react-qrcode-logo", () => ({
	QRCode: ({ value }: { value: string }) => (
		<div data-testid="qr-code-mock" data-value={value} />
	),
}));

vi.mock("@/lib/analytics/events", () => ({
	track: vi.fn(),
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
	window.ResizeObserver =
		window.ResizeObserver ||
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const renderQr = (project: Partial<Project>) => {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={qc}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={["/w/w1/projects/p1/overview"]}>
						<Routes>
							<Route
								path="/w/:workspaceId/projects/:projectId/overview"
								element={<ProjectQRCode project={project as Project} />}
							/>
						</Routes>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
};

describe("ProjectQRCode share gate", () => {
	it("shows a locked overlay without exposing any participant link while is_share_gate_pending is true", () => {
		const { container } = renderQr({
			id: "p1",
			name: "Town hall",
			language: "en",
			is_conversation_allowed: true,
			is_share_gate_pending: true,
		});

		expect(screen.getByTestId("share-gate-locked")).toBeTruthy();
		expect(
			screen.getByRole("button", { name: /Set host name and unlock link/i }),
		).toBeTruthy();
		expect(container.innerHTML).not.toContain("/p1/start");
	});

	it("opens the modal, previews the live consent text, and posts to /share-gate", async () => {
		const fetchMock = vi.fn(
			async (input: RequestInfo | URL, _init?: RequestInit) => {
				const url = String(input);
				if (url.includes("/bff")) {
					return new Response(
						JSON.stringify({
							legal_basis: null,
							privacy_policy_url: null,
							_legal: {
								effective: {
									legal_basis: "client-managed",
									privacy_policy_url: null,
								},
								organiser_name: null,
							},
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({ id: "p1", is_share_gate_pending: false }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		);
		vi.stubGlobal("fetch", fetchMock);

		renderQr({
			id: "p1",
			name: "Town hall",
			language: "en",
			is_conversation_allowed: true,
			is_share_gate_pending: true,
		});

		fireEvent.click(screen.getByTestId("share-gate-unlock-button"));
		expect(
			await screen.findByText(/Before you share with participants/i),
		).toBeTruthy();

		const input = screen.getByTestId("share-gate-host-name");
		fireEvent.change(input, { target: { value: "City of Utrecht" } });

		expect(screen.getByTestId("share-gate-preview").textContent).toContain(
			"City of Utrecht is responsible for how your data is used in this project. dembrane processes your conversation on their behalf.",
		);

		fireEvent.click(screen.getByTestId("share-gate-submit"));

		await waitFor(() => {
			const postCall = fetchMock.mock.calls.find(([url]) =>
				String(url).includes("/v2/projects/p1/share-gate"),
			);
			expect(postCall).toBeTruthy();
			const init = postCall?.[1] as RequestInit;
			expect(init.method).toBe("POST");
			expect(JSON.parse(String(init.body))).toEqual({
				host_name: "City of Utrecht",
			});
		});
	});

	it("shows an inline alert when the backend returns 403 share_gate.needs_org_admin", async () => {
		const fetchMock = vi.fn(
			async (input: RequestInfo | URL, _init?: RequestInit) => {
				const url = String(input);
				if (url.includes("/bff")) {
					return new Response(
						JSON.stringify({
							legal_basis: null,
							privacy_policy_url: null,
							_legal: {
								effective: {
									legal_basis: "client-managed",
									privacy_policy_url: null,
								},
								organiser_name: null,
							},
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({
						code: "share_gate.needs_org_admin",
						detail:
							"Only an organisation admin or owner can confirm the host name.",
					}),
					{ status: 403, headers: { "Content-Type": "application/json" } },
				);
			},
		);
		vi.stubGlobal("fetch", fetchMock);

		renderQr({
			id: "p1",
			name: "Town hall",
			language: "en",
			is_conversation_allowed: true,
			is_share_gate_pending: true,
		});

		fireEvent.click(screen.getByTestId("share-gate-unlock-button"));
		fireEvent.change(await screen.findByTestId("share-gate-host-name"), {
			target: { value: "City of Utrecht" },
		});
		fireEvent.click(screen.getByTestId("share-gate-submit"));

		expect(await screen.findByTestId("share-gate-admin-error")).toBeTruthy();
	});

	it("renders the live QR share controls once is_share_gate_pending is false", () => {
		renderQr({
			id: "p1",
			name: "Town hall",
			language: "en",
			is_conversation_allowed: true,
			is_share_gate_pending: false,
		});

		expect(screen.queryByTestId("share-gate-locked")).toBeNull();
		expect(screen.getByRole("button", { name: /Copy link/i })).toBeTruthy();
	});
});
