import { describe, expect, it } from "vitest";
import { cosineDistanceGuarded } from "@/components/map/graph/mst";
import {
	geometryResultOf,
	registerGeometryResult,
} from "@/components/map/layout/geometryResult";
import { tinyArtifact } from "@/features/report-v2/contract/tiny.gen";
import { buildIndex } from "@/features/report-v2/model/index";
import type { Piece } from "../presentation/sequence";
import {
	lexicalGeometry,
	localNodes,
	sharedWording,
	termFrequency,
} from "./words";

const row = (text: string, id = text): Piece => ({
	at: "",
	group: id,
	id,
	label: "",
	marker: "",
	text,
});
const distance = (items: Piece[], allowed?: Set<string>) => {
	const index = buildIndex(tinyArtifact);
	const [a, b] = localNodes(items, index, allowed);
	return cosineDistanceGuarded(a.embedding, b.embedding);
};

describe("Local Map", () => {
	it("retains a repeated phrase, without joining sentences or repeating its individual words", () => {
		const labels = [
			"People need a late bus",
			"The late bus costs less",
			"People like the bus",
		];
		const corpus = termFrequency([
			...labels,
			"People visit family",
			"People crossing",
		]);
		expect(sharedWording(labels, corpus)).toBe("late bus");
		expect(
			sharedWording(["Delayed. Bus again", "Delayed. Bus broken"]),
		).not.toContain("Delayed Bus");
	});
	it("removes unrelated attractions from the registered layout without changing the original", () => {
		const items = [
			row("train platform", "a"),
			row("train station", "b"),
			row("night market", "c"),
		];
		const nodes = localNodes(items, buildIndex(tinyArtifact));
		const match = { source: "a", strength: 1, target: "b" };
		const other = { source: "a", strength: 1, target: "c" };
		const raw = registerGeometryResult({
			centerId: "a",
			key: "test",
			mstEdges: [],
			neighbours: { fpLinks: [], nnLinks: [match, other] },
		});
		const local = lexicalGeometry(
			raw,
			new Map(nodes.map((node) => [node.id, node])),
		);
		expect(geometryResultOf(local.mstEdges)?.neighbours.nnLinks).toEqual([
			match,
		]);
		expect(geometryResultOf(raw.mstEdges)?.neighbours.nnLinks).toEqual([
			match,
			other,
		]);
	});
	it("uses only repeated, recognisable words to describe a group", () => {
		expect(
			sharedWording([
				"Café café on a weekday",
				"The cafe opens late",
				"A bus to the airport",
			]),
		).toBe("Café");
		expect(sharedWording(["snow snow", "rain", "wind"])).toBeUndefined();
		expect(
			sharedWording(["rain", "rain", "snow", "cloud", "ice", "mist", "wind"]),
		).toBeUndefined();
		expect(
			sharedWording([
				"words people",
				"words people",
				"more",
				"new",
				"old",
				"late",
				"bus",
			]),
		).toBeUndefined();
		expect(
			sharedWording([
				"words",
				"words",
				"words",
				"people",
				"people",
				"every",
				"every",
			]),
		).toBeUndefined();
		expect(
			sharedWording(
				["people", "people", "people"],
				termFrequency(["people", "people", "people", "people"]),
			),
		).toBeUndefined();
		expect(distance([row("airport bus"), row("station tram")])).toBe(1);
		expect(distance([row("airport bus"), row("station bus")])).toBeLessThan(1);
	});

	it("an excluded point cannot link an otherwise unrelated conversation", () => {
		const p = tinyArtifact.popcorns[0];
		const pair = [row("Zeppelin", p.conversationId), row(p.phrase)];
		expect(distance(pair, new Set([p.id]))).toBeLessThan(1);
		expect(distance(pair, new Set())).toBe(1);
	});

	it("bounds dimensions and never carries passages into the layout", () => {
		const text = Array.from(
			{ length: 400 },
			(_, i) =>
				`token${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`,
		).join(" ");
		const nodes = localNodes(
			[row(text, "a"), row(text, "b"), row("lone", "c")],
			buildIndex(tinyArtifact),
		);
		expect(nodes.map((n) => n.embedding.length)).toEqual([256, 256, 256]);
		expect(nodes[2].embedding.every((x) => x === 0)).toBe(true);
		expect(
			nodes.every(
				(n) => n.metadata.quotes.length === 0 && !n.metadata.factCheckEligible,
			),
		).toBe(true);
	});
});
