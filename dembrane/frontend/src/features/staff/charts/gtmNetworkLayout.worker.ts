/** Runs the network map's layout off the page's thread; see useNetworkLayout. */
import {
	type LayoutEdge,
	type LayoutNode,
	layoutNetwork,
} from "./gtmNetworkLayout";

export type LayoutRequest = {
	id: number;
	nodes: LayoutNode[];
	edges: LayoutEdge[];
	aspect: number;
	density: number;
};
export type LayoutResponse = { id: number; points: [string, number, number][] };

const scope = self as unknown as {
	postMessage: (message: LayoutResponse) => void;
	onmessage: ((event: MessageEvent<LayoutRequest>) => void) | null;
};

scope.onmessage = ({ data }) => {
	const points = layoutNetwork(
		data.nodes,
		data.edges,
		data.aspect,
		data.density,
	);
	scope.postMessage({
		id: data.id,
		points: [...points].map(([key, p]) => [key, p.x, p.y]),
	});
};
