import { describe, expect, it } from "vitest";
import { createLiveSimulation, type LiveNode } from "./liveNetworkSimulation";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("createLiveSimulation", () => {
	it("pulls a dragged card's neighbour along, leaves unlinked cards near their place, and keeps the drop", async () => {
		let last: readonly LiveNode[] = [];
		const at = (x: number, y: number) => ({ x, y });
		const sim = createLiveSimulation({
			edges: [{ a: "hub", b: "near", weight: 5 }],
			nodes: [
				{ anchor: at(0, 0), key: "hub", size: 72, start: at(0, 0) },
				{ anchor: at(120, 0), key: "near", size: 72, start: at(120, 0) },
				{ anchor: at(0, 600), key: "far", size: 72, start: at(0, 600) },
			],
			onTick: (ns) => {
				last = ns;
			},
			still: true,
		});
		const pos = (key: string) => last.find((n) => n.key === key);
		sim.grab("hub");
		sim.move("hub", at(-400, 0));
		await wait(600);
		const near = pos("near");
		expect(pos("hub")?.x).toBe(-400);
		// The neighbour moved towards the dragged hub; the unlinked card stayed put.
		expect(near?.x ?? 0).toBeLessThan(100);
		expect(Math.abs((pos("far")?.y ?? 0) - 600)).toBeLessThan(5);
		sim.drop("hub");
		await wait(400);
		expect(Math.abs((pos("hub")?.x ?? 0) + 400)).toBeLessThan(5);
		sim.stop();
	});
});
