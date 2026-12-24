// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ProjectHomeView } from "./ProjectHomeView";

const flag = vi.hoisted(() => ({ enabled: true, invited: false }));

vi.mock("@/features/ask/ProjectAsk", () => ({
	useProjectAsk: () => ({ enabled: flag.invited }),
}));

vi.mock("@/features/report-v2/flag", () => ({
	get ENABLE_REPORT_V2() {
		return flag.enabled;
	},
}));

vi.mock("@/features/report-v2/i18n", () => ({
	useReportV2Catalog: () => true,
}));

vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({
		workspace: { id: "w1", name: "W", role: "owner", tier: "free" },
	}),
}));

vi.mock("@/components/project/hooks", () => ({
	useProjectById: () => ({
		data: { id: "p1", is_canvas_enabled: false, name: "Demo" },
	}),
}));

vi.mock("@/components/conversation/hooks", () => ({
	useConversationsCountByProjectId: () => ({ data: 3 }),
}));

vi.mock("@/components/chat/hooks", () => ({
	useProjectChatsCountQuery: () => ({ data: 1 }),
}));

vi.mock("@/features/processes/store", () => ({
	useToolStatuses: () => ({ present: { running: 1, total: 49 } }),
}));

vi.mock("../../primitives/BackButton", () => ({ BackButton: () => null }));

vi.mock("../../primitives/NavItem", () => ({
	NavItem: ({
		badge,
		label,
		process,
		to,
	}: {
		badge?: ReactNode;
		label: ReactNode;
		process?: { status?: { total?: number } };
		to: string;
	}) => (
		<a href={to} data-progress={process?.status?.total}>
			<span>{label}</span>
			{badge ? <span data-badge="true">{badge}</span> : null}
		</a>
	),
}));

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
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
	flag.invited = false;
});

function renderSidebar() {
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<MemoryRouter initialEntries={["/w/w1/projects/p1/home"]}>
					<Routes>
						<Route
							path="/w/:workspaceId/projects/:projectId/*"
							element={<ProjectHomeView />}
						/>
					</Routes>
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);
}

it("puts Portal editor between Project brief and Ask", () => {
	renderSidebar();
	expect(
		screen
			.getAllByRole("link")
			.slice(0, 5)
			.map((link) =>
				link.getAttribute("href")?.replace("/w/w1/projects/p1/", ""),
			),
	).toEqual(["home", "brief", "portal/welcome", "chats/new", "conversations"]);
});

it.each([false, true])(
	"only shows editor progress on the editor shortcut (invited: %s)",
	(invited) => {
		flag.invited = invited;
		renderSidebar();
		const link = screen.getByRole("link", { name: /Present/ });
		expect(link.getAttribute("href")).toBe(
			`/w/w1/projects/p1/present${invited ? "/map?view=popcorn" : ""}`,
		);
		expect(link.getAttribute("data-progress")).toBe(invited ? null : "49");
	},
);

describe("ProjectHomeView report map entry", () => {
	it("uses the story library in the unified workspace", () => {
		flag.enabled = true;
		flag.invited = true;
		renderSidebar();
		expect(screen.queryByRole("link", { name: /Report/ })).toBeNull();
		expect(
			screen.getByRole("link", { name: /^Map/ }).getAttribute("href"),
		).toBe("/w/w1/projects/p1/present/map");
	});
	it("shows Report map with Beta badge when ENABLE_REPORT_V2 is true", () => {
		flag.enabled = true;
		renderSidebar();
		const link = screen.getByRole("link", { name: /Report map/ });
		expect(link.getAttribute("href")).toBe("/w/w1/projects/p1/report/map");
		expect(link.textContent).toContain("Beta");
	});

	it("hides Report map when ENABLE_REPORT_V2 is false", () => {
		flag.enabled = false;
		renderSidebar();
		expect(screen.queryByRole("link", { name: /Report map/ })).toBeNull();
	});
});
