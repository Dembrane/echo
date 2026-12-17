// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	addPopcornsToReportV2,
	createReportV2,
	deleteReportV2,
	getHostConversationTranscript,
	getPublicLatestReportWithKinds,
	getPublicReportV2,
	getReportV2Detail,
	getReportV2Readiness,
	listReportsV2,
	reportV2Keys,
	updateReportV2,
	useAddPopcornsMutation,
	useCreateReportV2Mutation,
	useDeleteReportV2Mutation,
	useReportV2Progress,
	useReportV2Readiness,
	useUpdateReportV2Mutation,
} from "./api";
import { tinyArtifact, tinyPublicArtifact } from "./contract/tiny.gen";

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

class MockEventSource {
	static instances: MockEventSource[] = [];
	readonly listeners = new Map<string, Set<(ev: Event) => void>>();
	closed = false;
	readonly url: string;
	readonly init?: EventSourceInit;

	constructor(url: string, init?: EventSourceInit) {
		this.url = url;
		this.init = init;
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
				: new MessageEvent(type, {
						data: typeof data === "string" ? data : JSON.stringify(data),
					});
		for (const cb of this.listeners.get(type) ?? []) {
			cb(ev);
		}
	}

	close() {
		this.closed = true;
	}
}

beforeEach(() => {
	vi.clearAllMocks();
	MockEventSource.instances = [];
	vi.stubGlobal("EventSource", MockEventSource);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function createWrapper(client: QueryClient) {
	return function Wrapper({ children }: { children: ReactNode }) {
		return (
			<QueryClientProvider client={client}>{children}</QueryClientProvider>
		);
	};
}

describe("report-v2 api functions", () => {
	it("lists v2 reports and validates with ReportV2Summary schema", async () => {
		const rows = [
			{
				date_created: "2026-12-01T10:00:00.000Z",
				date_updated: "2026-12-01T10:01:00.000Z",
				error_code: null,
				id: 12,
				language: "en-US",
				status: "published",
			},
		];
		const permissions = { generate: true, manage: false, publish: false };
		apiMocks.api.get.mockResolvedValueOnce({ permissions, reports: rows });

		const result = await listReportsV2("proj-1");

		expect(apiMocks.api.get).toHaveBeenCalledWith(
			"/v2/projects/proj-1/reports-v2",
			{ params: { include: "permissions" } },
		);
		expect(result).toEqual({ permissions, reports: rows });
		apiMocks.api.get.mockResolvedValueOnce(rows);
		expect(await listReportsV2("proj-1")).toEqual({
			permissions: { generate: false, manage: false, publish: false },
			reports: rows,
		});
	});

	it("gets a v2.1 report detail with artifact and hydration counters", async () => {
		const payload = {
			artifact: tinyArtifact,
			can_add: true,
			date_created: "2026-12-01T10:00:00.000Z",
			date_updated: "2026-12-01T10:02:00.000Z",
			edited: 1,
			error_code: null,
			error_message: null,
			id: 12,
			language: "en-US",
			new_conversations: 2,
			new_popcorns: 5,
			prose_dropped: 1,
			revoked: 2,
			show_portal_link: true,
			status: "archived",
		};
		apiMocks.api.get.mockResolvedValueOnce(payload);

		const result = await getReportV2Detail("proj-1", 12);

		expect(apiMocks.api.get).toHaveBeenCalledWith(
			"/v2/projects/proj-1/reports-v2/12",
		);
		expect(result.artifact?.meta.title).toBe("Tiny town listening");
		expect(result.revoked).toBe(2);
		expect(result.edited).toBe(1);
		expect(result.prose_dropped).toBe(1);
		expect(result.new_popcorns).toBe(5);
		expect(result.new_conversations).toBe(2);
		expect(result.can_add).toBe(true);
	});

	it("gets readiness counts and validates with ReportV2Readiness", async () => {
		const readiness = {
			conversations: {
				awaiting_gate: 0,
				recording: 1,
				total: 15,
				unfinished: 3,
				unverified: 2,
				upgrading: 0,
			},
			eligible_popcorns: 42,
		};
		apiMocks.api.get.mockResolvedValueOnce(readiness);

		const result = await getReportV2Readiness("proj-1");

		expect(apiMocks.api.get).toHaveBeenCalledWith(
			"/v2/projects/proj-1/reports-v2/readiness",
		);
		expect(result).toEqual(readiness);
	});

	it("creates a report, omitting blank instructions", async () => {
		apiMocks.api.post.mockResolvedValueOnce({ id: 44, status: "draft" });

		const result = await createReportV2({
			language: "en-US",
			projectId: "proj-1",
			userInstructions: "   ",
		});

		expect(apiMocks.api.post).toHaveBeenCalledWith(
			"/v2/projects/proj-1/reports-v2",
			{
				language: "en-US",
				user_instructions: undefined,
			},
		);
		expect(result).toEqual({ id: 44, status: "draft" });
	});

	it("posts add-popcorns and parses the 202 response", async () => {
		apiMocks.api.post.mockResolvedValueOnce({ id: 12 });

		const result = await addPopcornsToReportV2({
			projectId: "proj-1",
			reportId: 12,
		});

		expect(apiMocks.api.post).toHaveBeenCalledWith(
			"/v2/projects/proj-1/reports-v2/12/add-popcorns",
		);
		expect(result).toEqual({ id: 12 });
	});

	it("patches and deletes via the reused v1 report endpoints", async () => {
		apiMocks.api.patch.mockResolvedValueOnce({
			id: "12",
			show_portal_link: false,
			status: "published",
		});
		apiMocks.api.delete.mockResolvedValueOnce({ deleted: true });

		const updated = await updateReportV2("proj-1", 12, {
			show_portal_link: false,
			status: "published",
		});
		const deleted = await deleteReportV2("proj-1", 12);

		expect(apiMocks.api.patch).toHaveBeenCalledWith(
			"/projects/proj-1/reports/12",
			{ show_portal_link: false, status: "published" },
		);
		expect(apiMocks.api.delete).toHaveBeenCalledWith(
			"/projects/proj-1/reports/12",
		);
		expect(updated.status).toBe("published");
		expect(updated.id).toBe(12);
		expect(deleted.deleted).toBe(true);
	});

	it("fetches public latest with kinds=report,report_v2 and public v2.1 report", async () => {
		apiMocks.apiNoAuth.get
			.mockResolvedValueOnce({
				id: 99,
				kind: "report_v2",
				project_id: "proj-1",
				show_portal_link: true,
				status: "published",
			})
			.mockResolvedValueOnce({
				artifact: tinyPublicArtifact,
				id: 99,
				project_id: "proj-1",
				show_portal_link: true,
			});

		const latest = await getPublicLatestReportWithKinds("proj-1");
		const pub = await getPublicReportV2("proj-1", 99);

		expect(apiMocks.apiNoAuth.get).toHaveBeenNthCalledWith(
			1,
			"/participant/proj-1/report/latest",
			{ params: { kinds: "report,report_v2" } },
		);
		expect(apiMocks.apiNoAuth.get).toHaveBeenNthCalledWith(
			2,
			"/participant/proj-1/report-v2/99",
		);
		expect(latest?.kind).toBe("report_v2");
		expect(pub.artifact.version).toBe(2);
		expect("host" in pub.artifact).toBe(false);
	});

	it("fetches host final transcript via BFF", async () => {
		const transcript = {
			audio_url: null,
			available: true,
			locked: false,
			sentences: [],
			text: "Hello world",
		};
		apiMocks.bff.get.mockResolvedValueOnce(transcript);

		const result = await getHostConversationTranscript("conv-1");

		expect(apiMocks.bff.get).toHaveBeenCalledWith(
			"/conversations/conv-1/final-transcript",
		);
		expect(result).toEqual(transcript);
	});
});

describe("report-v2 query and mutation hooks", () => {
	it("fetches readiness", async () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const wrapper = createWrapper(client);

		apiMocks.api.get.mockResolvedValueOnce({
			conversations: {
				awaiting_gate: 0,
				recording: 1,
				total: 6,
				unfinished: 2,
				unverified: 1,
				upgrading: 0,
			},
			eligible_popcorns: 12,
		});
		const readinessHook = renderHook(() => useReportV2Readiness("proj-1"), {
			wrapper,
		});
		await waitFor(() =>
			expect(readinessHook.result.current.isSuccess).toBe(true),
		);
		expect(readinessHook.result.current.data?.conversations.unfinished).toBe(2);
	});

	it("runs mutations and invalidates report-v2 queries", async () => {
		const client = new QueryClient({
			defaultOptions: { mutations: { retry: false } },
		});
		const invalidateSpy = vi.spyOn(client, "invalidateQueries");
		const wrapper = createWrapper(client);

		apiMocks.api.post.mockResolvedValueOnce({ id: 5, status: "draft" });
		const createHook = renderHook(() => useCreateReportV2Mutation(), {
			wrapper,
		});
		await act(async () => {
			await createHook.result.current.mutateAsync({ projectId: "proj-1" });
		});
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: reportV2Keys.all("proj-1"),
		});

		apiMocks.api.post.mockResolvedValueOnce({ id: 5 });
		const addHook = renderHook(() => useAddPopcornsMutation(), { wrapper });
		await act(async () => {
			const res = await addHook.result.current.mutateAsync({
				projectId: "proj-1",
				reportId: 5,
			});
			expect(res).toEqual({ id: 5 });
		});

		apiMocks.api.patch.mockResolvedValueOnce({
			id: 5,
			show_portal_link: true,
			status: "published",
		});
		const updateHook = renderHook(() => useUpdateReportV2Mutation(), {
			wrapper,
		});
		await act(async () => {
			await updateHook.result.current.mutateAsync({
				payload: { status: "published" },
				projectId: "proj-1",
				reportId: 5,
			});
		});
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: reportV2Keys.all("proj-1"),
		});

		apiMocks.api.delete.mockResolvedValueOnce({ deleted: true });
		const deleteHook = renderHook(() => useDeleteReportV2Mutation(), {
			wrapper,
		});
		await act(async () => {
			await deleteHook.result.current.mutateAsync({
				projectId: "proj-1",
				reportId: 5,
			});
		});
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: reportV2Keys.all("proj-1"),
		});
	});
});

describe("useReportV2Progress", () => {
	it("validates progress events, drops invalid ones, caps at 40 newest last, and closes on terminal events", () => {
		const { result, unmount } = renderHook(
			({ reportId }: { reportId: number | null }) =>
				useReportV2Progress("proj-1", reportId),
			{ initialProps: { reportId: 7 as number | null } },
		);

		expect(MockEventSource.instances).toHaveLength(1);
		const es = MockEventSource.instances[0];
		expect(es.url).toContain("/projects/proj-1/reports/7/progress");
		expect(es.init).toEqual({ withCredentials: true });

		act(() => {
			es.emit("progress", { type: "connected" });
		});
		expect(result.current.isConnected).toBe(true);
		expect(result.current.events).toEqual([]);
		expect(result.current.progress).toBeNull();

		// Invalid payloads are dropped silently.
		act(() => {
			es.emit("progress", "{not-json");
			es.emit("progress", { detail: {}, type: "unknown_step" });
			es.emit("progress", { detail: { by: "invalid" }, type: "mapping" });
			es.emit("progress", { detail: { popcorns: "many" }, type: "proposing" });
		});
		expect(result.current.events).toEqual([]);
		expect(result.current.progress).toBeNull();

		// Valid events are kept in order and strip extra server fields like message.
		act(() => {
			es.emit("progress", {
				detail: {},
				message: "ignored server text",
				type: "collecting",
			});
			es.emit("progress", {
				detail: { by: "meaning" },
				type: "mapping",
			});
		});
		expect(result.current.progress).toEqual({
			detail: { by: "meaning" },
			type: "mapping",
		});
		expect(result.current.events).toEqual([
			{ detail: {}, type: "collecting" },
			{ detail: { by: "meaning" }, type: "mapping" },
		]);

		// Emit 45 checking events to verify the 40-event cap keeps the newest 40 in order.
		act(() => {
			for (let i = 1; i <= 45; i++) {
				es.emit("progress", {
					detail: {
						holds: i % 2 === 0,
						kind: "scale",
						metric: "coverage",
						title: `View ${i}`,
						value: 0.5,
					},
					type: "checking",
				});
			}
		});
		expect(result.current.events).toHaveLength(40);
		expect(result.current.events[0]).toEqual({
			detail: {
				holds: true,
				kind: "scale",
				metric: "coverage",
				title: "View 6",
				value: 0.5,
			},
			type: "checking",
		});
		expect(result.current.events[39]).toEqual({
			detail: {
				holds: false,
				kind: "scale",
				metric: "coverage",
				title: "View 45",
				value: 0.5,
			},
			type: "checking",
		});

		act(() => {
			es.emit("progress", { type: "completed" });
		});
		expect(result.current.progress).toEqual({ type: "completed" });
		expect(es.closed).toBe(true);

		unmount();
	});
});
