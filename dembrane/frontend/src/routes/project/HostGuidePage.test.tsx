// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { HostGuidePage } from "./HostGuidePage";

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
const project = vi.hoisted(() => ({
	host_guide: null,
	id: "p1",
	is_conversation_allowed: true,
	language: "en",
	name: "Heat",
}));

vi.mock("@/components/project/hooks", () => ({
	useProjectById: () => ({ data: project, isLoading: false }),
	useUpdateProjectHostGuideMutation: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/components/project/ProjectQRCode", () => ({
	useProjectSharingLink: () => "https://portal.example/p1",
}));
vi.mock("@/hooks/useLiveConversations", () => ({
	useLiveConversations: () => ({ conversations: [] }),
}));
vi.mock("react-qrcode-logo", () => ({ QRCode: () => null }));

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

const renderGuide = () =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={["/projects/p1/host-guide"]}>
					<Routes>
						<Route
							path="/projects/:projectId/host-guide"
							element={<HostGuidePage />}
						/>
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

const EDITING = [/^Reset$/, /Add step/, /Add tip/];
const editable = (root: HTMLElement) =>
	root.querySelectorAll('[contenteditable="true"]').length;

describe("host guide custom roles", () => {
	it("offers editing to a role that may change projects", () => {
		holder.policies = [...READER, "project:update"];
		const { container } = renderGuide();
		for (const name of EDITING)
			expect(screen.queryByRole("button", { name })).toBeTruthy();
		expect(screen.queryByText("Click to edit")).toBeTruthy();
		expect(editable(container)).toBeGreaterThan(0);
	});

	it("shows a reader the guide to read and print, with nothing to edit", () => {
		holder.policies = READER;
		const { container } = renderGuide();
		for (const name of EDITING)
			expect(screen.queryByRole("button", { name })).toBeNull();
		expect(screen.queryByText("Click to edit")).toBeNull();
		expect(editable(container)).toBe(0);
		expect(
			screen.getByRole("button", { name: /Download event printouts/ }),
		).toBeTruthy();
	});
});
