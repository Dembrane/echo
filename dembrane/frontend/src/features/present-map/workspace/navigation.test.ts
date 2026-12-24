import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";
import type {
	PilotSnapshot,
	StakeholderData,
} from "@/features/report-v2/contract/present-map.gen";
import {
	tinyArtifact,
	tinyPublicArtifact,
} from "@/features/report-v2/contract/tiny.gen";
import { buildIndex } from "@/features/report-v2/model/index";
import {
	arrival,
	carryStageSelection,
	changeFormat,
	formatOf,
	inScope,
	navigation,
	restrict,
	resultSet,
	scopedPeople,
	start,
	switchEntity,
} from "./navigation";
import { preparePoints, reportSelection } from "./selection";

const index = buildIndex(tinyArtifact);
const snapshot: PilotSnapshot = {
	audience: "host",
	conversations: tinyArtifact.conversations.map(({ id, title }, n) => ({
		id,
		number: n + 1,
		recordedAt: null,
		title,
	})),
	points: tinyArtifact.popcorns.map((p) => ({
		conversationId: p.conversationId,
		evidence: "unpublished transcript",
		id: p.id,
		kind: p.kind,
		origin: "receipt",
		phrase: p.phrase,
		revision: "abcdefghijklmnopqrst",
		roomEligible: true,
		verbatim: false,
		verified: p.verified,
	})),
	truncated: false,
};
const [one, two] = snapshot.points;
if (!one || !two || one.conversationId !== two.conversationId)
	throw new Error("Two points in one conversation required.");
const view = { ...start.view, layout: "popcorn" as const, selectedId: one.id };
const ids = new Set([one.id]);
beforeAll(() => {
	i18n.loadAndActivate({ locale: "en-US", messages: {} });
});

describe("moving between the Map and its subjects", () => {
	it("keeps the Local Map, filter and exact point across playback and title detours", () => {
		const place = {
			...arrival("?view=local").trail.here,
			focus: { points: [one.id, two.id] },
		};
		const stage = { ...place, ...changeFormat(place, "popcorn", two.id) };
		const slide = { ...stage, ...changeFormat(stage, "slides") };
		const map = { ...slide, ...changeFormat(slide, "map") };
		expect([stage, slide, map].map(formatOf)).toEqual([
			"popcorn",
			"slides",
			"map",
		]);
		expect(map.view).toMatchObject({
			layout: "local",
			playback: false,
			selectedId: two.id,
		});
		const filtered = inScope(snapshot, map);
		expect(filtered.points).toEqual([one, two]);
		const titles = switchEntity(filtered, map.view, "conversations");
		expect(titles.selectedId).toBe(one.conversationId);
		expect(switchEntity(filtered, titles, "points", two.id).selectedId).toBe(
			two.id,
		);
		expect(
			switchEntity(
				restrict(filtered, { points: [one.id] }),
				titles,
				"points",
				two.id,
			).selectedId,
		).toBe(one.id);
	});

	it("stores the private argument cursor separately from the point on the Map", () => {
		const place = { ...arrival("?view=arguments&id=ignored").trail.here, view };
		expect(place.argument?.id).toBeNull();
		const stage = { ...place, ...changeFormat(place, "popcorn", "claim-1") };
		const slide = { ...stage, ...changeFormat(stage, "slides") };
		expect(slide.argument).toMatchObject({ id: "claim-1", mode: "slides" });
		expect(slide.view).toBe(view);
		expect(formatOf({ ...slide, argument: null })).toBe("popcorn");
	});

	it("keeps a cropped set on the Map and restores the full keyboard on return", () => {
		const source = { ...start, view };
		const map = {
			...source,
			...carryStageSelection(source, { view: start.view }, "points", [one.id]),
		};
		expect(inScope(snapshot, map).points).toEqual([one]);
		const returned = {
			...map,
			...carryStageSelection(map, { view }, "points", null),
		};
		expect(inScope(snapshot, returned).points).toEqual(snapshot.points);
		expect(returned.beforeCrop).toBeNull();
	});

	it("a subset of conversation titles cannot restore excluded sibling points", () => {
		const source = {
			...start,
			focus: { points: [one.id] },
			view: { ...view, entity: "conversations" as const },
		};
		const map = {
			...source,
			...carryStageSelection(source, { view: start.view }, "conversations", [
				one.conversationId,
			]),
		};
		expect(inScope(snapshot, map).points).toEqual([one]);
		const away = carryStageSelection(
			map,
			{ focus: { points: [two.id] } },
			"points",
			null,
		);
		expect(away.beforeCrop).toBeNull();
	});
	it("opens a named surface, ignores URL text, and keeps browser detours out of a story", () => {
		const entry = arrival("?view=popcorn&query=secret&selectedId=anything");
		expect(entry.trail.here.view).toMatchObject({
			layout: "popcorn",
			query: "",
			selectedId: null,
		});
		expect(arrival("?story=a&panel=results").panel).toBe("story");
		expect(arrival("?views=a&viewIndex=2").panel).toBe("story");
		expect(arrival("?panel=views").panel).toBe("story");
		const picked = navigation(entry.trail, { patch: { view }, type: "visit" });
		const source = switchEntity(snapshot, view, "conversations");
		expect(source.selectedId).toBe(one.conversationId);
		const second = navigation(picked, {
			patch: { view: source },
			type: "visit",
		});
		const back = navigation(second, { type: "back" });
		expect(back.here.view).toEqual(view);
		expect(navigation(back, { type: "forward" }).here.view).toEqual(source);
		expect(
			navigation(back, { patch: { kind: "need" }, type: "visit" }).forward,
		).toHaveLength(0);
		expect(
			switchEntity(
				snapshot,
				{ ...source, query: "unpublished transcript" },
				"points",
			).selectedId,
		).toBeNull();
	});
	it("intersects an active crop, type and search, never searching private passages", () => {
		const restricted = restrict(snapshot, { points: [one.id, two.id] });
		expect(restricted.conversations).toHaveLength(1);
		expect(
			resultSet(restricted, { ...view, query: "unpublished transcript" })
				.points,
		).toHaveLength(0);
		const narrowed = inScope(restricted, {
			...start,
			facet: "verified",
			focus: { points: [one.id] },
			kind: one.kind,
		});
		expect(narrowed.points).toEqual([one]);
		expect(restrict(restricted, { points: [] }).conversations).toEqual([]);
		expect(
			inScope(narrowed, { ...start, facet: "unverified" }).points,
		).toHaveLength(0);
	});
	it("drops uncited relationships and claims about who spoke when working in a subset", () => {
		const data: StakeholderData = {
			conversationCount: 2,
			quotes: [
				{
					conversationId: one.conversationId,
					conversationNumber: 1,
					id: "a",
					text: "We walk",
				},
				{
					conversationId: "another",
					conversationNumber: 2,
					id: "b",
					text: "They ride",
				},
			],
			relations: [
				{
					between: ["s", "r"],
					detail: "Whole project",
					id: "e",
					intensity: 0.82,
					keyword: "Journey",
					label: "Journey",
					quoteIds: ["a", "b"],
					sentiment: 0.72,
				},
				{ between: ["s", "r"], id: "f", label: "Routes", quoteIds: ["b"] },
			],
			stakeholders: [
				{ id: "s", name: "Neighbours", role: "Private role", rung: "voiced" },
				{ id: "r", name: "Riders", rung: "named" },
			],
		};
		const filtered = scopedPeople(
			data,
			restrict(snapshot, { points: [one.id] }),
			true,
		);
		expect(filtered.relations).toEqual([
			{ between: ["s", "r"], id: "e", label: "", quoteIds: ["a"] },
		]);
		expect(
			scopedPeople(
				data,
				{
					...snapshot,
					conversations: [
						...snapshot.conversations,
						{ ...snapshot.conversations[0], id: "another" },
					],
				},
				true,
			).relations[0],
		).toMatchObject({
			intensity: 0.82,
			keyword: "Journey",
			label: "Journey",
			sentiment: 0.72,
		});
		expect(filtered.stakeholders[0]).toEqual({
			id: "s",
			name: "Neighbours",
			rung: "unknown",
		});
		expect(filtered.conversationCount).toBe(1);
		expect(filtered.quotes).toEqual(data.quotes.slice(0, 1));
		expect(scopedPeople(data, snapshot, false)).toBe(data);
	});
});

describe("staging a Map selection in Ask", () => {
	it("keeps a second conversation without points available in Conversations and Ask", () => {
		const row = {
			id: "standalone12",
			number: 200,
			recordedAt: null,
			revision: one.revision,
			summary: "Evening service matters.",
			title: null,
		};
		const mixed = {
			...snapshot,
			conversations: [...snapshot.conversations, row],
		};
		const all = { ...start.view, entity: "conversations" as const };
		expect(resultSet(mixed, all).conversations).toContain(row);
		expect(resultSet(mixed, start.view).conversations).not.toContain(row);
		const hit = resultSet(mixed, { ...all, query: "Evening service" });
		expect(hit.conversations).toEqual([row]);
		expect(hit.points).toEqual([]);
		expect(preparePoints(mixed, { ...all, selectedId: row.id })?.focus).toEqual(
			{ refs: [{ id: row.id, revision: row.revision }], type: "conversations" },
		);
		expect(preparePoints(mixed, all)).toBeNull();
	});
	it("stages just the approved conversation reference before any points exist", () => {
		const row = {
			...snapshot.conversations[0],
			revision: one.revision,
			summary: "A private source.",
		};
		const opening = { ...snapshot, conversations: [row], points: [] };
		const target = { entity: "conversations" as const, selectedId: row.id };
		const selection = preparePoints(opening, target);
		expect(selection?.focus).toEqual({
			refs: [{ id: row.id, revision: row.revision }],
			type: "conversations",
		});
		expect(selection?.count).toBe(1);
		expect(JSON.stringify(selection)).not.toContain(row.summary);
		expect(preparePoints({ ...opening, audience: "room" }, target)).toBeNull();
		expect(
			preparePoints(
				{ ...opening, conversations: [{ ...row, revision: undefined }] },
				target,
			),
		).toBeNull();
		expect(
			preparePoints(opening, { ...target, selectedId: "missing" }),
		).toBeNull();
	});

	it("uses only the selected reference, with a source label and no passage", () => {
		const selection = reportSelection(index, snapshot, ids, view);
		expect(selection?.focus).toEqual({
			refs: [{ id: one.id, revision: one.revision }],
			type: "points",
		});
		expect(selection?.count).toBe(1);
		expect(selection?.sources).toEqual([snapshot.conversations[0]?.title]);
		expect(selection?.prompt).toContain(one.phrase);
		expect(selection?.prompt).not.toContain(`“${one.phrase}”`);
		expect(JSON.stringify(selection)).not.toContain("unpublished transcript");
	});
	it("never broadens a stale or public selection on a newer project", () => {
		for (const change of [
			{ phrase: "new wording" },
			{ kind: "changed" },
			{ verified: false },
			{ conversationId: "moved" },
		]) {
			expect(
				reportSelection(
					index,
					{ ...snapshot, points: [{ ...one, ...change }] },
					ids,
					view,
				),
			).toBeNull();
		}
		expect(
			reportSelection(index, snapshot, new Set([...ids, "missing"]), view),
		).toBeNull();
		expect(
			reportSelection(buildIndex(tinyPublicArtifact), snapshot, ids, view),
		).toBeNull();
		expect(
			reportSelection(index, { ...snapshot, audience: "room" }, ids, view),
		).toBeNull();
		expect(preparePoints({ ...snapshot, conversations: [] }, view)).toBeNull();
	});
});
