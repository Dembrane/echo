import { Trans } from "@lingui/react/macro";
import { useEffect, useReducer, useState } from "react";
import { useBlocker } from "react-router";
import { openConfirm } from "@/lib/openConfirm";
import { initialStory, storyReducer } from "./story";

export function useRehearsal() {
	const [story, dispatch] = useReducer(storyReducer, initialStory);
	const [following, setFollowing] = useState(false);
	const [hidden, setHidden] = useState(false);
	const dirty = story.steps.length > 0;
	const blocker = useBlocker(
		({ currentLocation, nextLocation }) =>
			dirty && currentLocation.pathname !== nextLocation.pathname,
	);

	useEffect(() => {
		if (!dirty) {
			setFollowing(false);
			return;
		}
		const warn = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = true;
		};
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [dirty]);

	useEffect(() => {
		if (blocker.state !== "blocked") return;
		openConfirm({
			children: (
				<Trans>
					These steps will be lost when you leave. The presentation and your
					results will stay as they are.
				</Trans>
			),
			danger: true,
			labels: {
				cancel: <Trans>Keep rehearsing</Trans>,
				confirm: <Trans>Discard rehearsal</Trans>,
			},
			onCancel: blocker.reset,
			onConfirm: blocker.proceed,
			title: <Trans>Discard this rehearsal?</Trans>,
		});
	}, [blocker]);
	return {
		dispatch,
		following: following && dirty,
		hidden,
		onFollow: setFollowing,
		onHide: (hide: boolean) => {
			setHidden(hide);
			if (hide) setFollowing(false);
		},
		story,
	};
}
