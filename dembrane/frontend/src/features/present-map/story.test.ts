import { describe, expect, it } from "vitest";
import {
	CHAPTER_MAX,
	Chapter,
} from "@/features/report-v2/contract/contract.gen";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import {
	captureStep,
	captureView,
	initialStory,
	resolveStep,
	storyReducer,
} from "./story";
import { initialPilotView } from "./viewer";

const sample: PilotSnapshot = {
	audience: "host",
	conversations: [
		{ id: "conversation", number: 1, recordedAt: null, title: "A title" },
		{ id: "secondroom02", number: 2, recordedAt: null, title: null },
	],
	points: [
		{
			conversationId: "conversation",
			evidence: "I sit there",
			id: "point0000001",
			kind: "idea",
			origin: "receipt",
			phrase: "Keep the benches",
			revision: "one",
			roomEligible: true,
			verbatim: false,
			verified: true,
		},
		{
			conversationId: "secondroom02",
			evidence: null,
			id: "point0000002",
			kind: "need",
			origin: "present",
			phrase: "Leave enough space for a wheelchair",
			revision: "one",
			roomEligible: false,
			verbatim: false,
			verified: false,
		},
	],
	truncated: false,
};
function mustCapture(...args: Parameters<typeof captureStep>) {
	const step = captureStep(...args);
	if (!step) throw new Error("Missing step in the sample");
	return step;
}

const overview = mustCapture(sample, initialPilotView, "step-1");
const focus = mustCapture(
	sample,
	{
		...initialPilotView,
		layout: "timeline",
		query: "benches",
		selectedId: "point0000001",
	},
	"step-2",
);

describe("private Map views", () => {
	it("saves the filtered map, independently of the marker being inspected", () => {
		const view = { ...initialPilotView, selectedId: "point0000001" };
		const step = captureView(sample, view, "selection");
		if (!step) throw new Error("expected a view");
		expect(step.chapter.stage.camera).toEqual({ type: "fit_all" });
		expect(resolveStep(step, sample)).toMatchObject({
			roomEligible: false,
			snapshot: { points: sample.points },
			view: { selectedId: null },
		});
		const filtered = captureView(
			sample,
			{ ...view, query: "benches" },
			"subset",
		);
		expect(filtered?.chapter.sourcePopcornIds).toEqual(["point0000001"]);
		expect(filtered?.chapter.stage.camera).toEqual({ type: "fit_all" });
		// Projecting a specific marker is a separate, deliberately narrow action.
		expect(
			mustCapture(sample, view, "project").chapter.sourcePopcornIds,
		).toEqual(["point0000001"]);
	});
	it("does not capture only part of a mixed conversation selection", () => {
		const mixed = {
			...sample,
			conversations: [
				sample.conversations[0],
				{ ...sample.conversations[1], summary: "Provide evening service." },
			],
			points: [sample.points[0]],
		};
		const view = { ...initialPilotView, entity: "conversations" as const };
		expect(captureStep(mixed, view, "both")).toBeNull();
		expect(
			captureStep(mixed, { ...view, selectedId: "secondroom02" }, "summary"),
		).toBeNull();
		expect(
			mustCapture(mixed, { ...view, selectedId: "conversation" }, "point")
				.chapter.sourcePopcornIds,
		).toEqual(["point0000001"]);
		expect(
			mustCapture(mixed, initialPilotView, "points").chapter.sourcePopcornIds,
		).toEqual(["point0000001"]);
	});

	it("opens the right slide in a Popcorn step without losing neighbours or clearing privacy restrictions", () => {
		const view = {
			...initialPilotView,
			layout: "popcorn" as const,
			playback: true,
			selectedId: sample.points[0]?.id ?? null,
		};
		const step = mustCapture(sample, view, "phrases");
		expect(step.chapter.sourcePopcornIds).toHaveLength(2);
		expect(resolveStep(step, sample)).toMatchObject({
			roomEligible: false,
			view,
		});
		const filtered = mustCapture(
			sample,
			{ ...view, query: "benches" },
			"filtered",
		);
		expect(resolveStep(filtered, sample)?.roomEligible).toBe(true);
		expect(filtered.chapter.sourcePopcornIds).toEqual([view.selectedId]);
	});
	it("uses the report map's chapter contract without storing the search, title or passage", () => {
		expect(Chapter.parse(focus.chapter)).toEqual(focus.chapter);
		for (const text of ["benches", "A title", "I sit there"])
			expect(JSON.stringify(focus)).not.toContain(text);
		expect(resolveStep(focus, sample)?.view).toMatchObject({
			layout: "timeline",
			query: "",
			selectedId: "point0000001",
		});
		expect(resolveStep(focus, sample)?.snapshot.points).toHaveLength(1);
		expect(resolveStep(overview, sample)?.roomEligible).toBe(false);
		expect(resolveStep(focus, sample)?.roomEligible).toBe(true);
	});

	it("keeps all points for one selected conversation and rejects an empty selection", () => {
		const pick = mustCapture(
			sample,
			{
				...initialPilotView,
				entity: "conversations",
				selectedId: "secondroom02",
			},
			"c",
		);
		expect(resolveStep(pick, sample)?.view.entity).toBe("conversations");
		expect(pick.chapter.sourcePopcornIds).toEqual(["point0000002"]);
		expect(
			captureStep(
				sample,
				{ ...initialPilotView, query: "zzznonexistent" },
				"empty",
			),
		).toBeNull();
	});

	it("never substitutes a new result or keeps a stale chapter on a later read", () => {
		expect(
			resolveStep(focus, { ...sample, points: sample.points.slice(1) }),
		).toBeNull();
		expect(resolveStep(focus, { ...sample, conversations: [] })).toBeNull();
		expect(
			resolveStep(overview, {
				...sample,
				points: sample.points.map((p) => ({ ...p, revision: "two" })),
			}),
		).toBeNull();
		expect(
			resolveStep(focus, {
				...sample,
				points: sample.points.map((p) => ({ ...p, roomEligible: false })),
			})?.roomEligible,
		).toBe(false);
		expect(
			resolveStep(focus, {
				...sample,
				points: [...sample.points].reverse(),
			})?.snapshot.points.map((p) => p.id),
		).toEqual(["point0000001"]);
	});

	it("keeps a partial project notice on an overview but not on a single example", () => {
		const partial = { ...sample, truncated: true };
		expect(resolveStep(overview, partial)?.snapshot.truncated).toBe(true);
		expect(resolveStep(focus, partial)?.snapshot.truncated).toBe(false);
	});

	it("bounds the story and undo history and keeps the selected item identifiable", () => {
		let state = initialStory;
		for (let i = 0; i < CHAPTER_MAX + 2; i++) {
			const step = mustCapture(sample, initialPilotView, `step-${i}`);
			state = storyReducer(state, { step, type: "add" });
			expect(storyReducer(state, { step, type: "add" })).toBe(state);
		}
		expect(state.steps).toHaveLength(CHAPTER_MAX);
		expect(state.undo).toHaveLength(20);
	});

	it("retains focus during reordering and undoes movement or removal", () => {
		const one = storyReducer(initialStory, { step: overview, type: "add" });
		const two = storyReducer(one, { step: focus, type: "add" });
		const moved = storyReducer(two, { delta: -1, id: "step-2", type: "move" });
		expect(moved.steps).toEqual([focus, overview]);
		expect(moved.activeId).toBe("step-2");
		const reduced = storyReducer(moved, { id: "step-2", type: "remove" });
		expect(reduced.activeId).toBe("step-1");
		expect(storyReducer(reduced, { type: "undo" })).toEqual(moved);
		expect(storyReducer(moved, { type: "undo" })).toEqual(two);
	});
});
