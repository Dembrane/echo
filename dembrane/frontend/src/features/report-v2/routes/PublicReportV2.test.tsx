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
import { tinyPublicArtifact } from "../contract/tiny.gen";
import type { ReportV2Props } from "../types";
import PublicReportV2Default, {
	PublicReportV2,
	ReportEmbed,
} from "./PublicReportV2";

const captured = vi.hoisted(() => ({
	props: null as ReportV2Props | null,
}));

const apiMocks = vi.hoisted(() => ({
	apiNoAuthGet: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
	api: {},
	apiNoAuth: {
		get: (...args: unknown[]) => apiMocks.apiNoAuthGet(...args),
	},
}));

vi.mock("../i18n", () => ({
	useReportV2Catalog: () => true,
}));

vi.mock("../ui/ReportV2", () => ({
	ReportV2: (props: ReportV2Props) => {
		captured.props = props;
		return (
			<div
				data-testid="mock-public-report-v2"
				data-portal-href={props.portalHref ?? ""}
				data-initial-view-id={props.initialViewId ?? ""}
				data-has-transcript={String(Boolean(props.renderTranscript))}
			/>
		);
	},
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
	captured.props = null;
});

afterEach(cleanup);

function renderPublic(reportId = 21, initialEntry = "/en-US/proj-1/report") {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>
			<I18nProvider i18n={i18n}>
				<MantineProvider env="test">
					<MemoryRouter initialEntries={[initialEntry]}>
						<Routes>
							<Route
								path="/:language/:projectId/report/embed/:reportId"
								element={<ReportEmbed />}
							/>
							<Route
								path="/:language/:projectId/report"
								element={<PublicReportV2 reportId={reportId} />}
							/>
						</Routes>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
}

describe("PublicReportV2", () => {
	it("keeps both named and default export", () => {
		expect(PublicReportV2Default).toBe(PublicReportV2);
	});

	it("renders v2.1 public artifact without transcript, with portal link and initialViewId", async () => {
		apiMocks.apiNoAuthGet.mockResolvedValueOnce({
			artifact: tinyPublicArtifact,
			id: 21,
			project_id: "proj-1",
			show_portal_link: true,
		});

		renderPublic(21, "/en-US/proj-1/report?view=themes");

		const el = await screen.findByTestId("mock-public-report-v2");
		expect(el.getAttribute("data-has-transcript")).toBe("false");
		expect(el.getAttribute("data-initial-view-id")).toBe("themes");
		expect(el.getAttribute("data-portal-href")).toContain(
			"/en-US/proj-1/start?utm_source=report",
		);
		expect(captured.props?.renderTranscript).toBeUndefined();
		expect(captured.props?.initialViewId).toBe("themes");
		expect("host" in (captured.props?.artifact ?? {})).toBe(false);
	});

	it("requests only the pinned public version, without a transcript or a host session", async () => {
		apiMocks.apiNoAuthGet.mockResolvedValueOnce({
			artifact: tinyPublicArtifact,
			id: 17,
			project_id: "proj-1",
			show_portal_link: false,
		});
		renderPublic(21, "/en-US/proj-1/report/embed/17?version=21");
		await screen.findByTestId("mock-public-report-v2");
		expect(apiMocks.apiNoAuthGet).toHaveBeenCalledTimes(1);
		expect(apiMocks.apiNoAuthGet).toHaveBeenCalledWith(
			"/participant/proj-1/report-v2/17",
		);
		expect(captured.props?.reportKey).toBe("17");
		expect(captured.props?.renderTranscript).toBeUndefined();
	});

	it("never substitutes a newer version when the pinned map is unpublished", async () => {
		apiMocks.apiNoAuthGet.mockRejectedValueOnce(new Error("404"));
		renderPublic(21, "/en-US/proj-1/report/embed/17");
		await screen.findByTestId("public-report-not-available");
		expect(apiMocks.apiNoAuthGet).toHaveBeenCalledTimes(1);
		expect(captured.props).toBeNull();
	});

	it("ignores an invalid embed ID", async () => {
		renderPublic(21, "/en-US/proj-1/report/embed/1e3");
		await screen.findByTestId("public-report-not-available");
		expect(apiMocks.apiNoAuthGet).not.toHaveBeenCalled();
	});

	it("omits portalHref when show_portal_link is false", async () => {
		apiMocks.apiNoAuthGet.mockResolvedValueOnce({
			artifact: tinyPublicArtifact,
			id: 21,
			project_id: "proj-1",
			show_portal_link: false,
		});

		renderPublic(21);

		const el = await screen.findByTestId("mock-public-report-v2");
		expect(el.getAttribute("data-portal-href")).toBe("");
		expect(captured.props?.portalHref).toBeNull();
	});

	it("renders unavailable state when fetch fails", async () => {
		apiMocks.apiNoAuthGet.mockRejectedValueOnce(new Error("404"));

		renderPublic(21);

		await screen.findByTestId("public-report-not-available");
	});
});
