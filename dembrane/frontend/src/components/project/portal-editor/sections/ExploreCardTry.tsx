import type { ExploreBehavior } from "@/lib/talkCards";
import type { PortalFormValues } from "../portalForm";
import { TryItAction } from "../try-it/TryItAction";
import { tryRequest } from "../try-it/tryIt";
import { useTryIt } from "../try-it/useTryIt";
import { asCustom } from "./explorePrompts";
import type { CardPreview } from "./types";

/** Each row owns its in-flight request. Moving, closing or deleting a card
 * never puts its example on a different card. */
export function ExploreCardTry({
	projectId,
	id,
	settings,
	language,
	onSelect,
	preview,
}: {
	projectId: string;
	id: string;
	settings: ExploreBehavior;
	language: PortalFormValues["language"];
	onSelect: () => void;
	preview: CardPreview;
}) {
	const request = tryRequest("explore", {
		get_reply_mode: "custom",
		get_reply_prompt: asCustom(settings).prompt,
		language,
		verification_topics: [],
	});
	const trial = useTryIt({
		eventKey: settings.mode,
		projectId,
		request,
		section: "explore",
	});
	return (
		<TryItAction
			section="explore"
			status={trial.status}
			hasResult={!!trial.result}
			fallback={trial.result?.fallback}
			stale={trial.stale}
			error={trial.error}
			unavailable={!request}
			crossPollination={settings.crossPollination}
			onTry={() => {
				onSelect();
				preview.startTry();
				void trial.run().then((result) => {
					if (result) preview.finishTry(id, result);
				});
			}}
		/>
	);
}
