// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CanvasRoute } from "./CanvasRoute";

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
const canvas = vi.hoisted(() => ({
	created_from_chat_id: "ch1",
	latest_generation: null,
	loop: { expires_at: null, status: "active" },
	name: "Heat",
	project_id: "p1",
}));

vi.mock("@/components/canvas/hooks", () => ({
	useCanvas: () => ({ data: canvas, isError: false, isLoading: false }),
	useCanvasGenerations: () => ({ data: [], isLoading: false }),
	useCanvasLifecycleMutation: idle,
	useCanvasLoopSettingsMutation: idle,
	useInvalidateCanvasQueries: () => () => {},
	useRefreshCanvasMutation: idle,
}));
vi.mock("@/components/canvas/CanvasFrame", () => ({
	CanvasFrame: () => null,
}));
vi.mock("@/components/workspace/AiBudgetWall", () => ({
	AiBudgetWall: () => null,
	useAiBudgetWall: () => ({ openFor: () => {} }),
}));
vi.mock("@/hooks/useI18nNavigate", () => ({
	useI18nNavigate: () => vi.fn(),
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

beforeAll(() => {
	vi.stubGlobal(
		"EventSource",
		class {
			addEventListener() {}
			close() {}
		},
	);
});

const renderCanvas = () =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={["/w/w1/projects/p1/canvases/c1"]}>
					<Routes>
						<Route
							path="/w/:workspaceId/projects/:projectId/canvases/:canvasId"
							element={<CanvasRoute />}
						/>
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

const shown = (id: string) => !!screen.queryByTestId(id);

describe("canvas custom roles", () => {
	it("offers settings, the chat and regenerating to a role that holds both", async () => {
		holder.policies = [...READER, "project:update", "chat:use"];
		renderCanvas();
		expect(shown("canvas-freshness-settings-button")).toBe(true);
		expect(shown("canvas-open-chat-button")).toBe(true);
		fireEvent.click(screen.getByTestId("canvas-actions-menu-button"));
		await waitFor(() => expect(shown("canvas-refresh-button")).toBe(true));
		expect(shown("canvas-lifecycle-button")).toBe(true);
	});

	it("shows a reader the canvas with none of them", () => {
		holder.policies = READER;
		renderCanvas();
		expect(shown("canvas-fullscreen-button")).toBe(true);
		for (const id of [
			"canvas-freshness-settings-button",
			"canvas-open-chat-button",
			"canvas-new-chat-button",
			"canvas-actions-menu-button",
		])
			expect([id, shown(id)]).toEqual([id, false]);
	});
});
