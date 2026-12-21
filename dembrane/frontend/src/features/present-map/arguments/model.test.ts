import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";
import { buildMapGraph, factCheckFor } from "@/components/map/data/adapter";
import type { MapArgument } from "@/components/map/hooks";
import { argumentPieces, conversationKeys, relatedArguments } from "./model";

beforeAll(() => i18n.loadAndActivate({ locale: "en-US", messages: {} }));
const source = { id: "Z3hfwReq8vMM", number: 1, recordedAt: null, title: null };
const entry = (
	id: string,
	owner: string,
	props: Partial<MapArgument> = {},
): MapArgument => ({
	claim_key: null,
	created_at: null,
	embedding: [1, 0],
	evidence: [
		{
			conversation_id: owner,
			created_at: null,
			label: "Private name",
			quotes: [`Quote ${id}`],
		},
	],
	id,
	kind: "argument",
	statement: `Statement ${id}`,
	valence: "neutral",
	...props,
});
const data = () =>
	buildMapGraph({
		arguments: [
			entry("first", "a"),
			entry("second", "a", { embedding: null }),
			entry("claim", "b", { claim_key: "claim-key", kind: "claim" }),
			entry("stale", "a"),
		],
		completed_at: null,
		conversations: [],
		created_at: null,
		embedding: { dims: 2, key: "k", model: "m" },
		id: "result",
		missing_embeddings: ["second"],
		recipe_version: "v1",
		source_fingerprint: "test",
		stats: {},
		status: "ready",
	});

describe("structured arguments in the presenter", () => {
	it("matches sources using the project key and fails closed if a selected source cannot be identified", async () => {
		const graph = data();
		graph.stale = [{ revisionId: "stale" }];
		const keys = await conversationKeys("project", graph);
		expect(keys.get("a")).toBe(source.id);
		expect((await conversationKeys("elsewhere", graph)).get("a")).not.toBe(
			source.id,
		);
		const selected = argumentPieces(graph, keys, [source]);
		expect(selected.map((item) => item.id)).toEqual(["first", "second"]);
		expect(selected[1]).toMatchObject({
			evidence: [{ quotes: ["Quote second"] }],
			placed: false,
			text: "Statement second",
		});
		expect(selected[1].label).not.toContain("Private name");
		expect(argumentPieces(graph, new Map(), [source])).toEqual([]);
		expect(argumentPieces(graph, keys, [])).toEqual([]);
	});

	it("keeps claims checkable and shows typed relations before other points from the same source", () => {
		const graph = data();
		graph.stale = [{ revisionId: "stale" }];
		const pieces = argumentPieces(graph, new Map());
		const [first, , claim] = pieces;
		expect(factCheckFor(first.node, {})).toBeUndefined();
		expect(factCheckFor(claim.node, {})).toEqual({ status: "idle" });
		const edge = {
			basis: "extracted" as const,
			id: "edge",
			source: claim.id,
			target: first.id,
			type: "supports",
		};
		const related = relatedArguments(first, pieces, [edge]);
		expect(related.map((p) => p.item.id)).toEqual(["claim", "second"]);
		expect(related[0].relation).toEqual(edge);
		expect(relatedArguments(first, [first], [edge])).toEqual([]);
	});

	it("never splits a combined argument across an excluded or stale member", () => {
		const graph = data();
		const object = graph.objectsById.get("first");
		if (!object) throw new Error("Missing argument");
		object.detail = {
			consolidation: {
				legacy: false,
				memberCount: 2,
				members: ["second", "claim"].map((revisionId) => ({
					evidence: graph.evidenceById.get(revisionId) ?? [],
					objectId: revisionId,
					revisionId,
					statement: revisionId,
				})),
			},
			statement: "Combined",
			type: "deduplicated_argument",
		};
		const keys = new Map([
			["a", source.id],
			["b", "other"],
		]);
		const ids = (items: ReturnType<typeof argumentPieces>) =>
			items.map((p) => p.id);
		expect(ids(argumentPieces(graph, keys))).toContain("first");
		expect(ids(argumentPieces(graph, keys, [source]))).not.toContain("first");
		graph.stale = [{ revisionId: "claim" }];
		expect(ids(argumentPieces(graph, keys))).toEqual(["second", "stale"]);
	});
});
