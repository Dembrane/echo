// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { ParticipantReport } from "./ParticipantReport";

const mocks = vi.hoisted(() => ({
	apiNoAuthGet: vi.fn(),
	createPublicReportMetric: vi.fn(async (..._args: unknown[]) => ({})),
}));

vi.mock("posthog-js", () => ({
	default: { capture: vi.fn() },
}));

vi.mock("@/lib/api", () => ({
	apiNoAuth: {
		get: (...args: unknown[]) => mocks.apiNoAuthGet(...args),
	},
	createPublicReportMetric: (...args: unknown[]) =>
		mocks.createPublicReportMetric(...args),
}));

vi.mock("@/components/report/hooks", () => ({
	usePublicProjectReportViews: () => ({
		data: { recent: 5 },
		refetch: vi.fn(),
	}),
}));

vi.mock("@/components/report/ReportRenderer", () => ({
	ReportRenderer: ({
		projectId,
		reportId,
	}: {
		projectId: string;
		reportId: number;
	}) => (
		<div
			data-testid="v1-report-renderer"
			data-project-id={projectId}
			data-report-id={String(reportId)}
		/>
	),
}));

vi.mock("@/features/report-v2/routes/PublicReportV2", () => ({
	default: ({
		projectId,
		reportId,
	}: {
		projectId?: string;
		reportId: number;
	}) => (
		<div
			data-testid="v2-public-report"
			data-project-id={projectId ?? ""}
			data-report-id={String(reportId)}
		/>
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

beforeEach(() => {
	vi.clearAllMocks();
});

afterEach(cleanup);

function renderParticipantReport() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<I18nProvider i18n={i18n}>
				<MantineProvider env="test">
					<MemoryRouter initialEntries={["/en-US/proj-1/report"]}>
						<Routes>
							<Route
								path="/:language/:projectId/report"
								element={<ParticipantReport />}
							/>
						</Routes>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
}

describe("ParticipantReport", () => {
	it("asks latest with kinds=report,report_v2 and renders v1 when kind is report", async () => {
		mocks.apiNoAuthGet.mockResolvedValueOnce({
			id: 101,
			kind: "report",
			project_id: "proj-1",
			show_portal_link: true,
			status: "published",
		});

		renderParticipantReport();

		const v1 = await screen.findByTestId("v1-report-renderer");
		expect(v1.getAttribute("data-report-id")).toBe("101");
		expect(mocks.apiNoAuthGet).toHaveBeenCalledWith(
			"/participant/proj-1/report/latest",
			{ params: { kinds: "report,report_v2" } },
		);
		expect(screen.queryByTestId("v2-public-report")).toBeNull();
	});

	it("renders v1 unchanged when latest has no kind field", async () => {
		mocks.apiNoAuthGet.mockResolvedValueOnce({
			id: 102,
			project_id: "proj-1",
			show_portal_link: false,
			status: "published",
		});

		renderParticipantReport();

		const v1 = await screen.findByTestId("v1-report-renderer");
		expect(v1.getAttribute("data-report-id")).toBe("102");
		expect(screen.queryByTestId("v2-public-report")).toBeNull();
	});

	it("renders the v2 public viewer when kind is report_v2", async () => {
		mocks.apiNoAuthGet.mockResolvedValueOnce({
			id: 205,
			kind: "report_v2",
			project_id: "proj-1",
			show_portal_link: true,
			status: "published",
		});

		renderParticipantReport();

		const v2 = await screen.findByTestId("v2-public-report");
		expect(v2.getAttribute("data-project-id")).toBe("proj-1");
		expect(v2.getAttribute("data-report-id")).toBe("205");
		expect(screen.queryByTestId("v1-report-renderer")).toBeNull();
	});
});
