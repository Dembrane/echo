// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PARTICIPANT_BASE_URL } from "@/config";
import { ProjectAdvancedRoute } from "../advanced/ProjectAdvancedRoute";
import { ProjectBriefRoute } from "./ProjectBriefRoute";

const role = vi.hoisted(() => ({ current: "owner" }));
const projectContext = vi.hoisted(() => ({ current: "ctx" }));
const usageCalls = vi.hoisted(
	() => [] as { id: unknown; opts?: { enabled?: boolean } }[],
);
const panelProps = vi.hoisted(() => ({
	showAudioNotice: undefined as unknown,
	showUpload: undefined as unknown,
}));

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({
		workspace: { id: "w1", role: role.current, tier: "free" },
		workspaceId: "w1",
		workspaces: [{ id: "w1", role: role.current }],
	}),
}));
vi.mock("@/hooks/useWorkspaceUsage", () => ({
	useWorkspaceUsage: (id: unknown, opts?: { enabled?: boolean }) => {
		usageCalls.push({ id, opts });
		return {
			usageGates: {
				over_cap_active: false,
				upgrade_cta_tier: null,
				uploads_locked: false,
			},
		};
	},
}));
vi.mock("@/components/project/hooks", () => ({
	useProjectById: () => ({
		data: {
			context: projectContext.current,
			id: "p1",
			is_canvas_enabled: false,
			name: "Alpha project",
			updated_at: "2026-10-01T00:00:00Z",
			workspace_id: "w1",
		},
		isError: false,
		isLoading: false,
	}),
	useUpdateProjectByIdMutation: () => ({
		isPending: false,
		mutate: vi.fn(),
		mutateAsync: vi.fn(),
	}),
	useVerificationTopicsQuery: () => ({ data: undefined }),
}));
// The settings catalog loads at once in tests.
vi.mock("@/components/project/portal-editor/i18n", () => ({
	useSettingsCatalog: () => true,
}));
vi.mock("@/components/project/setup-suggestions/lazy", () => ({
	LazySuggestKeyTerms: () => null,
}));
vi.mock("@/components/goal/hooks", () => ({
	useProjectGoal: () => ({
		data: { current: null, revisions: [] },
		isError: false,
		isLoading: false,
	}),
	useSaveProjectGoalMutation: () => ({
		isPending: false,
		mutateAsync: vi.fn(),
	}),
}));
vi.mock("@/components/methodology/hooks", () => ({
	useMethodologies: () => ({
		data: [
			{
				id: "m1",
				is_seeded: true,
				latest_version: { id: "v1" },
				name: "dembrane",
			},
			{ id: "m2", is_seeded: false, latest_version: { id: "v2" }, name: "B" },
		],
		isError: false,
		isLoading: false,
	}),
	useSelectProjectMethodologyMutation: () => ({
		isPending: false,
		mutateAsync: vi.fn(),
	}),
}));
vi.mock("@/components/memory/ProjectMemorySection", () => ({
	ProjectMemorySection: () => <div data-testid="memory-section" />,
}));
vi.mock("@/components/project/ProjectMoveWorkspace", () => ({
	ProjectMoveWorkspace: () => null,
}));
vi.mock("@/components/project/ProjectDangerZone", () => ({
	ProjectDangerZone: () => null,
}));
vi.mock("@/components/dropzone/UploadConversationDropzone", () => ({
	UploadConversationDropzone: () => <div data-testid="upload-dropzone" />,
}));
vi.mock("@/components/conversation/ProjectConversationsPanel", () => ({
	ProjectConversationsPanel: (props: {
		showUpload?: boolean;
		showAudioNotice?: boolean;
	}) => {
		panelProps.showUpload = props.showUpload;
		panelProps.showAudioNotice = props.showAudioNotice;
		return null;
	},
}));

i18n.load("en-US", {});
i18n.activate("en-US");

afterEach(() => {
	cleanup();
	role.current = "owner";
	projectContext.current = "ctx";
	usageCalls.length = 0;
	panelProps.showUpload = undefined;
	panelProps.showAudioNotice = undefined;
});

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

const renderAt = (element: ReactNode) =>
	render(
		<QueryClientProvider client={new QueryClient()}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={["/w/w1/projects/p1/x"]}>
						<Routes>
							<Route
								path="/w/:workspaceId/projects/:projectId/x"
								element={element}
							/>
						</Routes>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);

// ECHO-1060: General's settings moved to Brief and Manage, Advanced, with the same
// permissions.
describe("Brief and Advanced role gating", () => {
	// ECHO-1062: the privacy settings are one link away.
	it("links to the portal editor's Privacy page", () => {
		renderAt(<ProjectBriefRoute />);
		expect(
			screen.getByTestId("project-brief-privacy-link").getAttribute("href"),
		).toContain("/w/w1/projects/p1/portal/privacy");
	});

	it("observer sees values but cannot edit or open the goal editor", () => {
		role.current = "observer";
		renderAt(<ProjectBriefRoute />);
		const name = screen.getByTestId(
			"project-settings-name-input",
		) as HTMLInputElement;
		expect(name.value).toBe("Alpha project");
		expect(name.readOnly).toBe(true);
		const context = screen.getByDisplayValue("ctx") as HTMLTextAreaElement;
		expect(context.readOnly).toBe(true);
		expect(screen.queryByRole("button", { name: "Set goal" })).toBeNull();
		expect(
			(screen.getByTestId("project-methodology-select") as HTMLInputElement)
				.disabled,
		).toBe(true);
		// Listing project memory needs chat:use, which observers lack.
		expect(screen.queryByTestId("memory-section")).toBeNull();
		// Key terms show, read-only.
		expect(
			screen.getByTestId("project-brief-key-terms").hasAttribute("inert"),
		).toBe(true);
		cleanup();
		renderAt(<ProjectAdvancedRoute />);
		expect(
			(
				screen.getByTestId(
					"project-experimental-canvas-toggle",
				) as HTMLInputElement
			).disabled,
		).toBe(true);
	});

	it.each(["member", "admin", "owner"])("%s can edit", (r) => {
		role.current = r;
		renderAt(<ProjectBriefRoute />);
		expect(
			(screen.getByTestId("project-settings-name-input") as HTMLInputElement)
				.readOnly,
		).toBe(false);
		expect(screen.getByRole("button", { name: "Set goal" })).toBeTruthy();
		expect(
			(screen.getByTestId("project-methodology-select") as HTMLInputElement)
				.disabled,
		).toBe(false);
		expect(screen.getByTestId("memory-section")).toBeTruthy();
		expect(
			screen.getByTestId("project-brief-key-terms").hasAttribute("inert"),
		).toBe(false);
		cleanup();
		renderAt(<ProjectAdvancedRoute />);
		expect(
			(
				screen.getByTestId(
					"project-experimental-canvas-toggle",
				) as HTMLInputElement
			).disabled,
		).toBe(false);
	});
});

// A project started from a portal receipt keeps its link as the last line of the context.
describe("Brief: the receipt a project started from", () => {
	const PATH =
		"0b6f2c1e-6d3a-4c8e-9a1b-2f4d5e6a7b8c/receipt?k=r1.A1b2-C3d4_A1b2-C3d4_A1b2";

	it("shows a button that opens the receipt", () => {
		const open = vi.fn();
		vi.stubGlobal("open", open);
		projectContext.current = `What we said.\n\nStarted from this receipt: ${PARTICIPANT_BASE_URL}/${PATH}`;
		renderAt(<ProjectBriefRoute />);
		const button = screen.getByTestId("project-brief-receipt-open");
		expect(button.tagName).toBe("BUTTON");
		expect(button.textContent).toBe("Open the receipt");
		fireEvent.click(button);
		expect(open).toHaveBeenCalledWith(
			`${PARTICIPANT_BASE_URL}/${PATH}`,
			"_blank",
			"noopener",
		);
		vi.unstubAllGlobals();
	});

	it("finds the link under any label and with a language in the address", () => {
		projectContext.current = `Begonnen vanuit: ${PARTICIPANT_BASE_URL}/nl-NL/${PATH}`;
		renderAt(<ProjectBriefRoute />);
		expect(screen.getByTestId("project-brief-receipt-open")).toBeTruthy();
	});

	it.each([
		["no link", "ctx"],
		["a link on another host", `https://elsewhere.example/${PATH}`],
	])("shows nothing with %s", (_, context) => {
		projectContext.current = context;
		renderAt(<ProjectBriefRoute />);
		expect(screen.queryByTestId("project-brief-receipt")).toBeNull();
	});
});
