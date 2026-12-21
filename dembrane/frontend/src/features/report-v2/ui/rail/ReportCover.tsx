import { plural, t } from "@lingui/core/macro";
import { useMemo } from "react";
import type { AnyArtifact } from "../../types";
import { reportTitle } from "../labels";
import classes from "./Rail.module.css";

// Count only live items in this projection. A conversation may have a verified
// title or Popcorn without a summary, and public reports can include host text.
function reviewCounts({ meta, popcorns, conversations }: AnyArtifact) {
	if (!meta.verifyEnabled) return null;
	let verifiedPoints = 0;
	let summaries = 0;
	let verifiedSummaries = 0;
	for (const point of popcorns) {
		if (point.verified) verifiedPoints++;
	}
	for (const conversation of conversations) {
		if (!conversation.summary?.trim()) continue;
		summaries++;
		if (conversation.provenance === "verified") verifiedSummaries++;
	}
	if (!verifiedPoints && !verifiedSummaries) return null;
	return {
		points: popcorns.length,
		summaries,
		verifiedPoints,
		verifiedSummaries,
	};
}

function verificationNote(review: ReturnType<typeof reviewCounts>) {
	if (!review) return null;
	const { points, verifiedPoints, summaries, verifiedSummaries } = review;
	if (
		points &&
		summaries &&
		points === verifiedPoints &&
		summaries === verifiedSummaries
	) {
		return t`Key points and summaries were verified with participants.`;
	}
	const checkedPoints =
		verifiedPoints === points
			? plural(points, { one: "the key point", other: "all # key points" })
			: t`${verifiedPoints} of ${points} key points`;
	const checkedSummaries =
		verifiedSummaries === summaries
			? plural(summaries, { one: "the summary", other: "all # summaries" })
			: t`${verifiedSummaries} of ${summaries} summaries`;
	if (verifiedPoints && verifiedSummaries) {
		return t`Participants verified ${checkedPoints} and ${checkedSummaries}.`;
	}
	const checked = verifiedPoints ? checkedPoints : checkedSummaries;
	return t`Participants verified ${checked}.`;
}

export function ReportCover({ artifact }: { artifact: AnyArtifact }) {
	const { meta } = artifact;
	const { counts, ai } = meta;
	const usesLanguageModels =
		ai.story ||
		ai.themes ||
		ai.views ||
		meta.vectorSource === "embedding" ||
		artifact.kindSummaries.some((kind) => kind.lead || kind.synthesis) ||
		artifact.themes.some((theme) => theme.position);
	const review = useMemo(() => reviewCounts(artifact), [artifact]);
	const verification = verificationNote(review);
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
				<span>{conversations}</span> · <span>{popcorns}</span>
				{counts.themes > 0 && (
					<>
						{" "}
						· <span>{themes}</span>
					</>
				)}
			</p>
			<p className={classes.coverNote}>
				{meta.capped && (
					<>{t`This report shows a selection of contributions.`} </>
				)}
				{usesLanguageModels
					? t`This report was made using language models.`
					: t`This map groups similar words. People using the same words may disagree.`}
				{verification && <> {verification}</>}
			</p>
		</>
	);
}
