// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	configure,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ProjectQRCode } from "./ProjectQRCode";

// The unlock box loads Mantine's modal and the legal snapshot; 1s is too tight on a busy runner.
configure({ asyncUtilTimeout: 5000 });

vi.mock("@/components/auth/hooks", () => ({
	useCurrentUser: () => ({ data: { email: "host@example.org" } }),
}));

vi.mock("@/components/common/Toaster", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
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
			is_conversation_allowed: true,
			is_share_gate_pending: true,
			language: "en",
			name: "Town hall",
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
							_legal: {
								effective: {
									legal_basis: "consent",
									privacy_policy_url: "https://example.org/privacy",
								},
								organiser_name: null,
							},
							legal_basis: null,
							privacy_policy_url: null,
						}),
						{ headers: { "Content-Type": "application/json" }, status: 200 },
					);
				}
				return new Response(
					JSON.stringify({ id: "p1", is_share_gate_pending: false }),
					{ headers: { "Content-Type": "application/json" }, status: 200 },
				);
			},
		);
		vi.stubGlobal("fetch", fetchMock);

		renderQr({
			id: "p1",
			is_conversation_allowed: true,
			is_share_gate_pending: true,
			language: "en",
			name: "Town hall",
		});

		fireEvent.click(screen.getByTestId("share-gate-unlock-button"));
		expect(
			await screen.findByText(/Before you share with participants/i),
		).toBeTruthy();

		// The form appears once the project's legal details have loaded.
		const input = await screen.findByTestId("share-gate-host-name");
		fireEvent.change(input, { target: { value: "City of Utrecht" } });

		// The consent card's own words, exactly as the portal shows them.
		expect(screen.getByTestId("share-gate-preview").textContent).toBe(
			"City of Utrecht is responsible for how your data is used in this session. dembrane processes your conversation on their behalf.",
		);
		expect(
			screen.getByLabelText(
				"I consent to my conversation being recorded and processed.",
			),
		).toBeTruthy();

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

	it("previews the card of the basis being chosen: a notice names no host", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(
				async () =>
					new Response(
						JSON.stringify({
							_legal: {
								effective: {
									legal_basis: "consent",
									privacy_policy_url: "https://example.org/privacy",
								},
								organiser_name: null,
							},
							legal_basis: null,
							privacy_policy_url: null,
						}),
						{ headers: { "Content-Type": "application/json" }, status: 200 },
					),
			),
		);
		renderQr({
			id: "p1",
			is_conversation_allowed: true,
			is_share_gate_pending: true,
			language: "en",
			name: "Town hall",
		});
		fireEvent.click(screen.getByTestId("share-gate-unlock-button"));
		fireEvent.change(await screen.findByTestId("share-gate-host-name"), {
			target: { value: "City of Utrecht" },
		});
		fireEvent.click(screen.getByTestId("share-gate-legal-toggle"));
		fireEvent.click(
			await screen.findByRole("radio", { name: /client-managed/i }),
		);
		expect(screen.getByTestId("share-gate-preview").textContent).toBe(
			"The organiser is responsible for how your data is used in this session. dembrane processes your conversation on their behalf.",
		);
		expect(screen.queryByTestId("share-gate-preview-checkbox")).toBeNull();
		// The name still confirms the org, but this card does not show it.
		expect(
			screen.getByText(
				'Confirms your organisation\'s name. With this legal basis, participants read "the organiser" instead.',
			),
		).toBeTruthy();
	});

	it("shows an inline alert when the backend returns 403 share_gate.needs_org_admin", async () => {
		const fetchMock = vi.fn(
			async (input: RequestInfo | URL, _init?: RequestInit) => {
				const url = String(input);
				if (url.includes("/bff")) {
					return new Response(
						JSON.stringify({
							_legal: {
								effective: {
									legal_basis: "client-managed",
									privacy_policy_url: null,
								},
								organiser_name: null,
							},
							legal_basis: null,
							privacy_policy_url: null,
						}),
						{ headers: { "Content-Type": "application/json" }, status: 200 },
					);
				}
				return new Response(
					JSON.stringify({
						code: "share_gate.needs_org_admin",
						detail:
							"Only an organisation admin or owner can confirm the host name.",
					}),
					{ headers: { "Content-Type": "application/json" }, status: 403 },
				);
			},
		);
		vi.stubGlobal("fetch", fetchMock);

		renderQr({
			id: "p1",
			is_conversation_allowed: true,
			is_share_gate_pending: true,
			language: "en",
			name: "Town hall",
		});

		fireEvent.click(screen.getByTestId("share-gate-unlock-button"));
		fireEvent.change(await screen.findByTestId("share-gate-host-name"), {
			target: { value: "City of Utrecht" },
		});
		fireEvent.click(screen.getByTestId("share-gate-submit"));

		expect(await screen.findByTestId("share-gate-admin-error")).toBeTruthy();
	});

	it("shows a workspace-named organiser read-only and unlocks without renaming the org", async () => {
		const fetchMock = vi.fn(
			async (input: RequestInfo | URL, _init?: RequestInit) => {
				const url = String(input);
				if (url.includes("/bff")) {
					return new Response(
						JSON.stringify({
							_legal: {
								effective: {
									legal_basis: "client-managed",
									privacy_policy_url: null,
								},
								organiser_from_workspace: true,
								organiser_name: "City of Utrecht",
							},
							legal_basis: null,
							privacy_policy_url: null,
						}),
						{ headers: { "Content-Type": "application/json" }, status: 200 },
					);
				}
				return new Response(
					JSON.stringify({ id: "p1", is_share_gate_pending: false }),
					{ headers: { "Content-Type": "application/json" }, status: 200 },
				);
			},
		);
		vi.stubGlobal("fetch", fetchMock);

		renderQr({
			id: "p1",
			is_conversation_allowed: true,
			is_share_gate_pending: true,
			language: "en",
			name: "Town hall",
		});

		fireEvent.click(screen.getByTestId("share-gate-unlock-button"));
		const input = (await screen.findByTestId(
			"share-gate-host-name",
		)) as HTMLInputElement;
		expect(input.value).toBe("City of Utrecht");
		expect(input.readOnly).toBe(true);

		fireEvent.click(screen.getByTestId("share-gate-submit"));
		await waitFor(() => {
			const postCall = fetchMock.mock.calls.find(([url]) =>
				String(url).includes("/v2/projects/p1/share-gate"),
			);
			expect(postCall).toBeTruthy();
			expect(JSON.parse(String((postCall?.[1] as RequestInit).body))).toEqual(
				{},
			);
		});
	});

	it("renders the live QR share controls once is_share_gate_pending is false", () => {
		renderQr({
			id: "p1",
			is_conversation_allowed: true,
			is_share_gate_pending: false,
			language: "en",
			name: "Town hall",
		});

		expect(screen.queryByTestId("share-gate-locked")).toBeNull();
		expect(screen.getByRole("button", { name: /Copy link/i })).toBeTruthy();
	});
});
