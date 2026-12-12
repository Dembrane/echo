import { plural, t } from "@lingui/core/macro";
import type { AnyArtifact } from "../../types";
import { reportTitle } from "../labels";
import classes from "./Rail.module.css";

export function ReportCover({ meta }: { meta: AnyArtifact["meta"] }) {
	const { counts, ai } = meta;
	const usesAI =
		ai.story || ai.themes || ai.views || meta.vectorSource === "embedding";
	const conversations = plural(counts.conversations, {
		one: "# conversation",
		other: "# conversations",
	});
	const popcorns = plural(counts.popcorns, {
		one: "# Popcorn",
		other: "# Popcorns",
	});
	const themes = plural(counts.themes, {
		one: "# theme",
		other: "# themes",
	});

	return (
		<>
			<h1 className={classes.coverTitle} dir="auto">
				{reportTitle(meta.title)}
			</h1>
			<p className={classes.coverSubtitle}>
				<span>{conversations}</span> · <span>{popcorns}</span> ·{" "}
				<span>{themes}</span>
			</p>
			<p className={classes.coverNote}>
				{meta.capped && (
					<>{t`This report shows a selection of contributions.`} </>
				)}
				{usesAI
					? t`AI helped prepare this report and may have missed context. Check key points with participants.`
					: t`This map groups similar words. People using the same words may disagree.`}
			</p>
		</>
	);
}
