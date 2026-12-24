import type { CardBox } from "@/components/map/cards/layout";
import type { Edge } from "@/components/map/types";
import type { MapPoint } from "../types";
import { bestFit } from "./columns";

type Layout = (
	nodes: ReadonlyArray<{ id: string }>,
	edges: readonly Edge[],
	box: CardBox,
) => Map<string, MapPoint>;

/** A filtered map can be a forest. A planar start has a single centre, so
 * settle each connected tree separately and pack their bounds, largest first.
 * No invisible links, no distant ring of nodes, no overlapping components. */
export function forestLayout(
	nodes: ReadonlyArray<{ id: string }>,
	edges: readonly Edge[],
	box: CardBox,
	settle: Layout,
	aspect?: number,
) {
	const links = new Map(nodes.map((node) => [node.id, [] as Edge[]]));
	for (const edge of edges) {
		links.get(edge.source)?.push(edge);
		links.get(edge.target)?.push(edge);
	}
	const seen = new Set<string>();
	const blocks: {
		positions: Map<string, MapPoint>;
		x: number;
		y: number;
		w: number;
		h: number;
	}[] = [];
	for (const root of nodes) {
		if (seen.has(root.id)) continue;
		const members = [root];
		const lines: Edge[] = [];
		seen.add(root.id);
		for (const { id } of members) {
			for (const edge of links.get(id) ?? []) {
				const other = edge.source === id ? edge.target : edge.source;
				if (!links.has(other) || seen.has(other)) continue;
				seen.add(other);
				members.push({ id: other });
				lines.push(edge);
			}
		}
		const positions = settle(members, lines, box);
		const points = [...positions.values()];
		const x = Math.min(...points.map((p) => p.x));
		const y = Math.min(...points.map((p) => p.y));
		const w = Math.max(...points.map((p) => p.x)) - x + box.w;
		const h = Math.max(...points.map((p) => p.y)) - y + box.h;
		blocks.push({ h, positions, w, x, y });
	}
	blocks.sort((a, b) => b.h - a.h || b.w - a.w);
	const gap = box.gap * 2;
	const pack = (
		width: number,
		write?: (id: string, point: MapPoint) => void,
	) => {
		let x = 0;
		let y = 0;
		let w = 0;
		let rowHeight = 0;
		for (const b of blocks) {
			if (x && x + b.w > width) {
				y += rowHeight + gap;
				x = 0;
				rowHeight = 0;
			}
			if (write)
				for (const [id, p] of b.positions) {
					write(id, {
						x: x + box.w / 2 + p.x - b.x,
						y: y + box.h / 2 + p.y - b.y,
					});
				}
			w = Math.max(w, x + b.w);
			x += b.w + gap;
			rowHeight = Math.max(rowHeight, b.h);
		}
		return { h: y + rowHeight, w };
	};
	const min = Math.max(...blocks.map((b) => b.w));
	const ideal = Math.sqrt(
		blocks.reduce((sum, b) => sum + (b.w + gap) * (b.h + gap), 0) * 1.4,
	);
	const widths = Array.from({ length: 25 }, (_, i) =>
		Math.max(min, ideal * (0.6 + i / 20)),
	);
	const width = bestFit(widths, pack, aspect);
	const { w, h } = pack(width);
	const out = new Map<string, MapPoint>();
	pack(width, (id, p) => out.set(id, { x: p.x - w / 2, y: p.y - h / 2 }));
	return out;
}
