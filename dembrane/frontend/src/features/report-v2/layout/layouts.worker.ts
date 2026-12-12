/**
 * Report map layouts off the UI thread: the pairwise layouts take seconds at 1,000 cards.
 * Only the newest request waiting is laid out; useLayouts drops answers to older ones.
 */
import { buildIndex } from "../model/index";
import type { AnyArtifact, Layouts } from "../types";
import { computeLayouts } from "./compute";

export interface LayoutsRequest {
	id: number;
	artifact: AnyArtifact;
}
export interface LayoutsAnswer {
	id: number;
	layouts: Layouts;
}

type WorkerScope = {
	postMessage: (message: LayoutsAnswer) => void;
	onmessage: ((event: MessageEvent<LayoutsRequest>) => void) | null;
};
const scope = self as unknown as WorkerScope;

let latest: LayoutsRequest | null = null;
scope.onmessage = (event) => {
	if (!latest) {
		setTimeout(() => {
			const request = latest;
			latest = null;
			if (!request) return;
			scope.postMessage({
				id: request.id,
				layouts: computeLayouts(buildIndex(request.artifact)),
			});
		}, 0);
	}
	latest = event.data;
};
