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
import { createMemoryRouter, RouterProvider } from "react-router";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { loadErrorMessages } from "@/lib/errors/present";
import type {
	ReportV2Detail,
	ReportV2Readiness,
	ReportV2Summary,
} from "../contract/contract.gen";
import { tinyArtifact } from "../contract/tiny.gen";
import type { ReportV2Props } from "../types";
import { ReportV2Route } from "./ReportV2Route";

const state = vi.hoisted(() => ({
	enableFlag: true,
	lastReportV2Props: null as ReportV2Props | null,
	renderTranscript: true,
}));

const apiMocks = vi.hoisted(() => ({
	api: {
		delete: vi.fn(),
		get: vi.fn(),
		patch: vi.fn(),
		post: vi.fn(),
	},
	apiNoAuth: {
		get: vi.fn(),
	},
	bff: {
		get: vi.fn(),
	},
}));

vi.mock("@/lib/api", () => ({
	api: apiMocks.api,
	apiNoAuth: apiMocks.apiNoAuth,
}));

vi.mock("@/lib/bff", () => ({
	bff: apiMocks.bff,
}));

vi.mock("../flag", () => ({
	get ENABLE_REPORT_V2() {
		return state.enableFlag;
	},
}));

vi.mock("../i18n", () => ({
	useReportV2Catalog: () => true,
}));

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ iso639_1: "en", language: "en-US" }),
}));

vi.mock("../ui/ReportV2", () => ({
	ReportV2: (props: ReportV2Props) => {
		state.lastReportV2Props = props;
		return (
			<div
				data-testid="mock-report-v2"
				data-report-key={props.reportKey ?? ""}
				data-initial-view-id={props.initialViewId ?? ""}
			>
				<div data-testid="mock-topbar">{props.topBarActions}</div>
				<div data-testid="mock-notice">{props.notice}</div>
				{state.renderTranscript && props.renderTranscript && (
					<div data-testid="mock-transcript">
						{props.renderTranscript("conv-db-1")}
					</div>
				)}
			</div>
		);
	},
}));

class MockEventSource {
	static instances: MockEventSource[] = [];
	readonly listeners = new Map<string, Set<(ev: Event) => void>>();
	closed = false;
	readonly url: string;

	constructor(url: string) {
		this.url = url;
		MockEventSource.instances.push(this);
	}

	addEventListener(type: string, cb: (ev: Event) => void) {
		const set = this.listeners.get(type) ?? new Set();
		set.add(cb);
		this.listeners.set(type, set);
	}

	emit(type: string, data?: unknown) {
		const ev =
			data === undefined
				? new Event(type)
				: new MessageEvent(type, { data: JSON.stringify(data) });
		for (const cb of this.listeners.get(type) ?? []) {
			cb(ev);
		}
	}

	close() {
		this.closed = true;
	}
}

beforeAll(async () => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	await loadErrorMessages(i18n);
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
	state.enableFlag = true;
	state.lastReportV2Props = null;
	state.renderTranscript = true;
	MockEventSource.instances = [];
	vi.stubGlobal("EventSource", MockEventSource);
});

afterEach(() => {
	vi.useRealTimers();
	cleanup();
	vi.unstubAllGlobals();
});

function historyFor(
	reports: ReportV2Summary[],
	permissions = { generate: true, manage: true, publish: true },
) {
	return { permissions, reports };
}

function makeReadiness(unfinished: number): ReportV2Readiness {
	return {
		conversations: {
			awaiting_gate: 0,
			recording: unfinished,
			total: 10 + unfinished,
			unfinished,
			unverified: 0,
			upgrading: 0,
		},
		eligible_popcorns: 28,
	};
}

const baseHost: NonNullable<typeof tinyArtifact.host> = tinyArtifact.host ?? {
	conversationIds: {},
	explore: { candidates: [], usage: { calls: 0, tokens: 0 } },
};

function makeDetail(overrides: Partial<ReportV2Detail> = {}): ReportV2Detail {
	return {
		artifact: {
			...tinyArtifact,
			host: {
				...baseHost,
				explore: {
					...baseHost.explore,
					candidates: [],
				},
			},
			meta: {
				...tinyArtifact.meta,
				vectorSource: "embedding",
			},
		},
		can_add: true,
		date_created: "2026-12-01T10:00:00.000Z",
		date_updated: "2026-12-01T10:01:00.000Z",
		edited: 0,
		error_code: null,
		error_message: null,
		id: 5,
		language: "en-US",
		new_conversations: 0,
		new_popcorns: 0,
		prose_dropped: 0,
		revoked: 0,
		show_portal_link: true,
		status: "published",
		...overrides,
	};
}

function toSummary(detail: ReportV2Detail): ReportV2Summary {
	return {
		date_created: detail.date_created,
		date_updated: detail.date_updated,
		error_code: detail.error_code,
		id: detail.id,
		language: detail.language,
		status: detail.status,
	};
}

function renderRoute(initialEntry = "/projects/proj-1/report-v2") {
	const client = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	const router = createMemoryRouter(
		[{ element: <ReportV2Route />, path: "/projects/:projectId/report-v2" }],
		{ initialEntries: [initialEntry] },
	);
	return render(
		<QueryClientProvider client={client}>
			<I18nProvider i18n={i18n}>
				<MantineProvider env="test">
					<RouterProvider router={router} />
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
}

describe("ReportV2Route", () => {
	it("shows not-found error page when feature flag is off", () => {
		state.enableFlag = false;
		renderRoute();
		expect(screen.queryByTestId("report-v2-empty")).toBeNull();
		expect(apiMocks.api.get).not.toHaveBeenCalled();
	});

	it("renders empty state with hidden readiness notice when unfinished is 0", async () => {
		apiMocks.api.get.mockImplementation((url: string) => {
			if (url === "/v2/projects/proj-1/reports-v2")
				return Promise.resolve(historyFor([]));
			if (url === "/v2/projects/proj-1/reports-v2/readiness") {
				return Promise.resolve(makeReadiness(0));
			}
			return Promise.reject(new Error(`Unexpected GET ${url}`));
		});
		apiMocks.api.post.mockResolvedValueOnce({ id: 10, status: "draft" });

		renderRoute();

		await screen.findByTestId("report-v2-empty");
		await waitFor(() =>
			expect(apiMocks.api.get).toHaveBeenCalledWith(
				"/v2/projects/proj-1/reports-v2/readiness",
			),
		);
		expect(screen.queryByTestId("report-v2-readiness-notice")).toBeNull();

		const button = screen.getByRole("button", { name: "Generate report" });
		expect((button as HTMLButtonElement).disabled).toBe(false);
		fireEvent.click(button);

		await waitFor(() =>
			expect(apiMocks.api.post).toHaveBeenCalledWith(
				"/v2/projects/proj-1/reports-v2",
				{ language: "en-US", story_from: "all", user_instructions: undefined },
			),
		);
	});

	it("renders readiness notice above Generate report in empty state when unfinished > 0 and keeps button enabled", async () => {
		apiMocks.api.get.mockImplementation((url: string) => {
			if (url === "/v2/projects/proj-1/reports-v2")
				return Promise.resolve(historyFor([]));
			if (url === "/v2/projects/proj-1/reports-v2/readiness") {
				return Promise.resolve(makeReadiness(3));
			}
			return Promise.reject(new Error(`Unexpected GET ${url}`));
		});

		renderRoute();

		const notice = await screen.findByTestId("report-v2-readiness-notice");
		expect(notice.textContent).toContain(
			"3 conversations are still recording or not verified yet. A report made now leaves their Popcorns out. Generate another version later to include them.",
		);
		const button = screen.getByRole("button", { name: "Generate report" });
		expect((button as HTMLButtonElement).disabled).toBe(false);
	});

	it("renders generating state with all seven steps, formatted step details, and ordered checking feed", async () => {
		apiMocks.api.get.mockResolvedValueOnce(
			historyFor([
				{
					date_created: "2026-12-01T10:00:00.000Z",
					date_updated: "2026-12-01T10:00:00.000Z",
					error_code: null,
					id: 11,
					language: "en-US",
					status: "draft",
				},
			]),
		);

		renderRoute();

		await screen.findByTestId("report-v2-generating");
		expect(MockEventSource.instances).toHaveLength(1);
		const es = MockEventSource.instances[0];

		act(() => {
			es.emit("progress", { type: "connected" });
			es.emit("progress", {
				detail: {},
				message: "RAW SERVER COLLECTING MESSAGE",
				type: "collecting",
			});
			es.emit("progress", {
				detail: { by: "meaning" },
				message: "RAW SERVER MAPPING MESSAGE",
				type: "mapping",
			});
			es.emit("progress", {
				detail: { conversations: 12, popcorns: 42 },
				type: "proposing",
			});
			es.emit("progress", {
				detail: { done: 2, popcorns: 42, total: 4, views: 6 },
				type: "scoring",
			});
			es.emit("progress", {
				detail: {
					holds: true,
					kind: "scale",
					metric: "coverage",
					title: "Speed vs Trust",
					value: 0.64,
				},
				message: "RAW SERVER CHECKING MESSAGE",
				type: "checking",
			});
			es.emit("progress", {
				detail: {
					holds: false,
					kind: "scale",
					metric: "coverage",
					title: "Old vs New",
					value: 0.18,
				},
				type: "checking",
			});
			es.emit("progress", {
				detail: {
					holds: true,
					kind: "triangle",
					metric: "coverage",
					title: "Cost, speed, care",
					value: 0.72,
				},
				type: "checking",
			});
			es.emit("progress", {
				detail: {
					holds: true,
					kind: "categories",
					metric: "largest",
					title: "Who speaks",
					value: 0.45,
				},
				type: "checking",
			});
			es.emit("progress", {
				detail: {
					holds: true,
					kind: "matrix",
					metric: "lift",
					title: "Theme by area",
					value: 1.8,
				},
				type: "checking",
			});
			es.emit("progress", {
				detail: {
					holds: true,
					kind: "timeline",
					metric: "bins",
					title: "Over the week",
					value: 6,
				},
				type: "checking",
			});
			es.emit("progress", {
				detail: { views: 5 },
				type: "planning",
			});
			es.emit("progress", {
				detail: { done: 3, total: 9 },
				type: "writing",
			});
		});

		const container = screen.getByTestId("report-v2-generating");
		expect(container.textContent).not.toContain("RAW SERVER");
		expect(container.textContent).toContain("Mapping Popcorns by meaning");
		expect(container.textContent).toContain(
			"Reading 42 Popcorns across 12 conversations",
		);
		expect(container.textContent).toContain(
			"Testing 6 views across 42 Popcorns (2 of 4)",
		);
		expect(container.textContent).toContain(
			"Planning the report around 5 views",
		);
		expect(container.textContent).toContain("Writing 3 of 9");

		const feed = screen.getByTestId("report-v2-progress-feed");
		const items = Array.from(feed.querySelectorAll("li")).map(
			(li) => li.textContent ?? "",
		);
		expect(items).toEqual([
			"Speed vs Trust holds: 64% on the axis.",
			"Old vs New does not hold: 18% on the axis.",
			"Cost, speed, care holds: 72% between the three.",
			"Who speaks holds: largest group 45%.",
			"Theme by area holds: strongest cell 1.8 times the expected.",
			"Over the week holds: 6 moments.",
		]);

		// Completing triggers a list refetch.
		apiMocks.api.get.mockResolvedValueOnce(historyFor([]));
		act(() => {
			es.emit("progress", { type: "completed" });
		});
		await waitFor(() => expect(apiMocks.api.get).toHaveBeenCalledTimes(2));
	});

	it("renders error state with Try again for a failed report", async () => {
		apiMocks.api.get.mockResolvedValueOnce(
			historyFor([
				{
					date_created: "2026-12-01T10:00:00.000Z",
					date_updated: "2026-12-01T10:00:00.000Z",
					error_code: "report.v2_too_few_popcorns",
					id: 12,
					language: "en-US",
					status: "error",
				},
			]),
		);

		renderRoute();

		await screen.findByTestId("report-v2-error");
		expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
	});

	it("renders ready state with Share, history, Generate again, initialViewId, and readiness inside Generate again dialog", async () => {
		const detail = makeDetail();
		apiMocks.api.get.mockImplementation((url: string) => {
			if (url === "/v2/projects/proj-1/reports-v2") {
				return Promise.resolve(historyFor([toSummary(detail)]));
			}
			if (url === "/v2/projects/proj-1/reports-v2/5") {
				return Promise.resolve(detail);
			}
			if (url === "/v2/projects/proj-1/reports-v2/readiness") {
				return Promise.resolve(makeReadiness(2));
			}
			return Promise.reject(new Error(`Unexpected GET ${url}`));
		});
		apiMocks.bff.get.mockResolvedValueOnce({
			audio_url: null,
			available: true,
			locked: false,
			sentences: [],
			text: "Live transcript text",
		});

		renderRoute("/projects/proj-1/report-v2?view=themes");

		const reportEl = await screen.findByTestId("mock-report-v2");
		expect(reportEl.getAttribute("data-report-key")).toBe("5");
		expect(reportEl.getAttribute("data-initial-view-id")).toBe("themes");
		expect(state.lastReportV2Props?.initialViewId).toBe("themes");
		expect(state.lastReportV2Props?.notice).toBeUndefined();

		expect(screen.getByRole("button", { name: "Share" })).toBeDefined();
		expect(screen.getByLabelText("Version history")).toBeTruthy();
		const regenBtn = screen.getByRole("button", { name: "Generate again" });
		fireEvent.click(regenBtn);

		const readinessNotice = await screen.findByTestId(
			"report-v2-readiness-notice",
		);
		expect(readinessNotice.textContent).toContain(
			"2 conversations are still recording or not verified yet.",
		);
		expect(
			(
				screen.getByRole("button", {
					name: "Generate report",
				}) as HTMLButtonElement
			).disabled,
		).toBe(false);
	});

	it("renders Views tested disclosure listing artifact.host.explore.candidates", async () => {
		const detail = makeDetail({
			artifact: {
				...tinyArtifact,
				host: {
					...baseHost,
					explore: {
						candidates: [
							{
								signal: {
									holds: true,
									metric: "coverage",
									metrics: { labelled: 1 },
									value: 0.88,
								},
								title: "Keep what works or change the evening",
								type: "scale",
							},
							{
								signal: {
									holds: false,
									metric: "largest",
									metrics: { labelled: 1 },
									value: 0.75,
								},
								title: "Team role",
								type: "categories",
							},
						],
						usage: { calls: 4, tokens: 5200 },
					},
				},
				meta: { ...tinyArtifact.meta, vectorSource: "embedding" },
			},
		});

		apiMocks.api.get.mockImplementation((url: string) => {
			if (url === "/v2/projects/proj-1/reports-v2") {
				return Promise.resolve(historyFor([toSummary(detail)]));
			}
			if (url === "/v2/projects/proj-1/reports-v2/5") {
				return Promise.resolve(detail);
			}
			return Promise.reject(new Error(`Unexpected GET ${url}`));
		});
		state.renderTranscript = false;

		renderRoute();

		await screen.findByTestId("report-v2-views-tested");
		const toggle = screen.getByRole("button", { name: "Views tested" });
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(
			screen.queryByText(
				"Keep what works or change the evening holds: 88% on the axis.",
			),
		).toBeNull();

		fireEvent.click(toggle);
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(
			screen.getByText(
				"Keep what works or change the evening holds: 88% on the axis.",
			),
		).toBeDefined();
		expect(
			screen.getByText("Team role does not hold: largest group 75%."),
		).toBeDefined();
	});

	it("starts a private version instead of adding new cards to a public map", async () => {
		state.renderTranscript = false;
		const existing = makeDetail({ new_conversations: 3, new_popcorns: 9 });
		const rows = [toSummary(existing)];
		apiMocks.api.get.mockImplementation(async (url: string) => {
			if (url.endsWith("/readiness")) return makeReadiness(0);
			if (url.endsWith("/reports-v2")) return historyFor([...rows]);
			if (url.endsWith("/5")) return existing;
			throw new Error(url);
		});
		apiMocks.api.post.mockImplementationOnce(async () => {
			rows.unshift({ ...rows[0], id: 6, status: "draft" });
			return { id: 6, status: "draft" };
		});
		renderRoute();
		const notice = await screen.findByTestId("report-v2-new-popcorns-notice");
		expect(notice.textContent).toContain(
			"9 new Popcorns from 3 conversations since this report.",
		);
		fireEvent.click(screen.getByRole("button", { name: "New version" }));
		fireEvent.click(
			await screen.findByRole("button", { name: "Generate report" }),
		);
		await screen.findByTestId("report-v2-generating");
		expect(apiMocks.api.post).toHaveBeenCalledTimes(1);
		expect(apiMocks.api.post).toHaveBeenCalledWith(
			"/v2/projects/proj-1/reports-v2",
			expect.anything(),
		);
		expect(apiMocks.api.patch).not.toHaveBeenCalled();
		const history = screen.getByLabelText(
			"Version history",
		) as HTMLSelectElement;
		expect(history.value).toBe("6");
		fireEvent.change(history, { target: { value: "5" } });
		expect(
			(await screen.findByTestId("mock-report-v2")).dataset.reportKey,
		).toBe("5");
		expect(
			(
				screen.getByRole("button", {
					name: "Generate again",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
	});

	it("keeps older maps reachable after a generation fails, and selects versions by URL", async () => {
		state.renderTranscript = false;
		const earlier = makeDetail();
		const failed = makeDetail({
			error_code: "report.v2_report_full",
			id: 9,
			status: "error",
		});
		apiMocks.api.get.mockImplementation(async (url: string) =>
			url.endsWith("/reports-v2")
				? historyFor([toSummary(failed), toSummary(earlier)])
				: earlier,
		);
		renderRoute("/projects/proj-1/report-v2?version=5");
		expect(
			(await screen.findByTestId("mock-report-v2")).dataset.reportKey,
		).toBe("5");
		fireEvent.change(screen.getByLabelText("Version history"), {
			target: { value: "9" },
		});
		await screen.findByTestId("report-v2-error");
		fireEvent.change(screen.getByLabelText("Version history"), {
			target: { value: "5" },
		});
		expect(
			(await screen.findByTestId("mock-report-v2")).dataset.reportKey,
		).toBe("5");
		expect(apiMocks.api.patch).not.toHaveBeenCalled();
	});

	it("renders capped notice with no Add button when can_add is false and artifact is capped", async () => {
		const cappedDetail = makeDetail({
			artifact: {
				...tinyArtifact,
				host: {
					...baseHost,
					explore: { candidates: [], usage: { calls: 0, tokens: 0 } },
				},
				meta: { ...tinyArtifact.meta, capped: true, vectorSource: "embedding" },
			},
			can_add: false,
			new_conversations: 0,
			new_popcorns: 0,
		});
		apiMocks.api.get.mockImplementation((url: string) => {
			if (url === "/v2/projects/proj-1/reports-v2") {
				return Promise.resolve(historyFor([toSummary(cappedDetail)]));
			}
			if (url === "/v2/projects/proj-1/reports-v2/5") {
				return Promise.resolve(cappedDetail);
			}
			return Promise.reject(new Error(`Unexpected GET ${url}`));
		});
		state.renderTranscript = false;

		renderRoute();

		const notice = await screen.findByTestId("report-v2-new-popcorns-notice");
		expect(notice.textContent).toContain(
			"This version shows the maximum number of key points.",
		);
		expect(
			screen.queryByRole("button", { name: "Add new Popcorns" }),
		).toBeNull();
	});

	it("shows a first-time observer an empty state without asking for generation settings", async () => {
		apiMocks.api.get.mockResolvedValueOnce(
			historyFor([], { generate: false, manage: false, publish: false }),
		);
		renderRoute();
		await screen.findByTestId("report-v2-empty");
		expect(screen.queryByText("Generate report")).toBeNull();
		expect(screen.queryByLabelText("Instructions (optional)")).toBeNull();
		expect(apiMocks.api.get).toHaveBeenCalledTimes(1);
	});

	it("lets a draft author generate another map without offering publication", async () => {
		state.renderTranscript = false;
		const detail = makeDetail({ status: "archived" });
		apiMocks.api.get.mockImplementation(async (url: string) =>
			url.endsWith("/reports-v2")
				? historyFor([toSummary(detail)], {
						generate: true,
						manage: true,
						publish: false,
					})
				: detail,
		);
		renderRoute();
		await screen.findByTestId("mock-report-v2");
		expect(screen.getByText("Generate again")).toBeDefined();
		expect(screen.queryByTestId("report-v2-share")).toBeNull();
	});

	it("lets a project editor withdraw a live map but keeps the replacement private", async () => {
		state.renderTranscript = false;
		const detail = makeDetail({ status: "published" });
		apiMocks.api.get.mockImplementation(async (url: string) =>
			url.endsWith("/reports-v2")
				? historyFor([toSummary(detail)], {
						generate: true,
						manage: true,
						publish: false,
					})
				: detail,
		);
		renderRoute();
		fireEvent.click(await screen.findByTestId("report-v2-share"));
		expect(await screen.findByText("Unpublish")).toBeDefined();
		expect(screen.getByText("Include portal link")).toBeDefined();
		expect(screen.queryByTestId("report-v2-publish")).toBeNull();
	});

	it("lets observers copy a published embed without editing, unpublishing or generating", async () => {
		state.renderTranscript = false;
		const detail = makeDetail({ new_popcorns: 2, status: "published" });
		apiMocks.api.get.mockImplementation(async (url: string) =>
			url.endsWith("/reports-v2")
				? historyFor([toSummary(detail)], {
						generate: false,
						manage: false,
						publish: false,
					})
				: detail,
		);
		renderRoute();
		fireEvent.click(await screen.findByTestId("report-v2-share"));
		await screen.findByTestId("report-v2-embed-code");
		expect(screen.queryByText("Generate again")).toBeNull();
		expect(screen.queryByText("New version")).toBeNull();
		expect(screen.queryByText("Unpublish")).toBeNull();
		expect(screen.queryByText("Include portal link")).toBeNull();
		expect(apiMocks.api.patch).not.toHaveBeenCalled();
	});

	it("requires explicit publication before offering a live link or embed, then removes both on unpublish", async () => {
		state.renderTranscript = false;
		let detail = makeDetail({ status: "archived" });
		apiMocks.api.get.mockImplementation(async (url: string) =>
			url.endsWith("/reports-v2") ? historyFor([toSummary(detail)]) : detail,
		);
		apiMocks.api.patch.mockImplementation(
			async (_url: string, payload: Partial<ReportV2Detail>) => {
				detail = { ...detail, ...payload };
				return {
					id: String(detail.id),
					show_portal_link: detail.show_portal_link,
					status: detail.status,
				};
			},
		);
		renderRoute();
		fireEvent.click(await screen.findByTestId("report-v2-share"));
		expect(screen.queryByTestId("report-v2-public-link")).toBeNull();
		expect(screen.queryByTestId("report-v2-embed-code")).toBeNull();
		expect(apiMocks.api.patch).not.toHaveBeenCalled();
		fireEvent.click(await screen.findByTestId("report-v2-publish"));
		await screen.findByTestId("report-v2-public-link");
		expect(apiMocks.api.patch).toHaveBeenCalledWith(
			"/projects/proj-1/reports/5",
			{ status: "published" },
		);
		const frame = screen.getByTestId(
			"report-v2-embed-code",
		) as HTMLTextAreaElement;
		expect(frame.value).toContain('/en-US/proj-1/report/embed/5"');
		expect(frame.value).not.toContain("conversation");
		fireEvent.click(screen.getByText("Unpublish"));
		await waitFor(() =>
			expect(screen.queryByTestId("report-v2-embed-code")).toBeNull(),
		);
		expect(screen.queryByTestId("report-v2-public-link")).toBeNull();
	});

	it("keeps the share link hidden if publishing fails and lets the host retry", async () => {
		state.renderTranscript = false;
		const detail = makeDetail({ status: "archived" });
		apiMocks.api.get.mockImplementation(async (url: string) =>
			url.endsWith("/reports-v2") ? historyFor([toSummary(detail)]) : detail,
		);
		apiMocks.api.patch.mockRejectedValueOnce({
			isAxiosError: true,
			response: {
				data: { action: "none", code: "report.v2_multi_project_not_shareable" },
				status: 400,
			},
		});
		renderRoute();
		fireEvent.click(await screen.findByTestId("report-v2-share"));
		fireEvent.click(await screen.findByTestId("report-v2-publish"));
		await waitFor(() => expect(apiMocks.api.patch).toHaveBeenCalledTimes(1));
		await waitFor(() =>
			expect(
				(screen.getByTestId("report-v2-publish") as HTMLButtonElement).disabled,
			).toBe(false),
		);
		expect(screen.queryByTestId("report-v2-public-link")).toBeNull();
		expect(screen.queryByTestId("report-v2-embed-code")).toBeNull();
	});

	it("reconciles a lost response after a successful publication without a repeat write", async () => {
		state.renderTranscript = false;
		let detail = makeDetail({ status: "archived" });
		apiMocks.api.get.mockImplementation(async (url: string) =>
			url.endsWith("/reports-v2") ? historyFor([toSummary(detail)]) : detail,
		);
		apiMocks.api.patch.mockImplementationOnce(async () => {
			detail = makeDetail({ status: "published" });
			throw new Error("offline");
		});
		renderRoute();
		fireEvent.click(await screen.findByTestId("report-v2-share"));
		fireEvent.click(await screen.findByTestId("report-v2-publish"));
		await screen.findByTestId("report-v2-public-link");
		expect(apiMocks.api.patch).toHaveBeenCalledTimes(1);
	});

	it("renders withdrawn and prose-dropped lines together and lexical notice", async () => {
		const detail = makeDetail({
			artifact: {
				...tinyArtifact,
				host: {
					...baseHost,
					explore: { candidates: [], usage: { calls: 0, tokens: 0 } },
				},
				meta: { ...tinyArtifact.meta, vectorSource: "lexical" },
			},
			prose_dropped: 2,
			revoked: 3,
		});
		apiMocks.api.get.mockImplementation((url: string) => {
			if (url === "/v2/projects/proj-1/reports-v2") {
				return Promise.resolve(historyFor([toSummary(detail)]));
			}
			if (url === "/v2/projects/proj-1/reports-v2/5") {
				return Promise.resolve(detail);
			}
			return Promise.reject(new Error(`Unexpected GET ${url}`));
		});
		state.renderTranscript = false;

		renderRoute();

		const revokedNotice = await screen.findByTestId("report-v2-revoked-notice");
		expect(revokedNotice.textContent).toContain(
			"3 Popcorns were withdrawn since this report was made.",
		);
		expect(revokedNotice.textContent).toContain(
			"2 chapters went back to standard text. Generate again to rewrite them.",
		);
		const layout = screen.getByTestId("report-v2-lexical-notice");
		expect(layout.textContent).toContain(
			"This map groups Popcorns by shared words.",
		);
		expect(layout.textContent).not.toContain("without AI");
	});
});
