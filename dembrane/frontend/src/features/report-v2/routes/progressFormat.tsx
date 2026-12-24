import { plural, t } from "@lingui/core/macro";
import { Text } from "@mantine/core";
import { CheckIcon, MinusIcon } from "@phosphor-icons/react";
import type {
	ExploreCandidate,
	ReportV2Progress,
	ReportV2ProgressEvent,
	Signal,
} from "../contract/contract.gen";
import { useReportV2Catalog } from "../i18n";
import classes from "./ReportV2Route.module.css";

export interface CandidateCheckItem {
	holds: boolean;
	kind: ExploreCandidate["type"];
	metric: Signal["metric"];
	title: string;
	value: number;
}

export function stepLabel(step: ReportV2Progress): string {
	switch (step) {
		case "collecting":
			return t`Collecting Popcorns and conversations`;
		case "mapping":
			return t`Mapping Popcorns`;
		case "proposing":
			return t`Reading Popcorns and conversations`;
		case "scoring":
			return t`Testing views`;
		case "checking":
			return t`Checking views`;
		case "planning":
			return t`Planning the report`;
		case "writing":
			return t`Writing the report`;
	}
}

export function formatSignalMetric(
	kind: ExploreCandidate["type"],
	metric: Signal["metric"],
	value: number,
): string {
	switch (metric) {
		case "coverage": {
			if (kind === "bridge") {
				return t`links two themes`;
			}
			const pct = Math.round(value * 100);
			if (kind === "triangle") {
				return t`${pct}% between the three`;
			}
			return t`${pct}% on the axis`;
		}
		case "largest": {
			const pct = Math.round(value * 100);
			return t`largest group ${pct}%`;
		}
		case "lift": {
			const rounded = Number(value.toFixed(1));
			return t`strongest cell ${rounded} times the expected`;
		}
		case "bins": {
			const count = Math.round(value);
			return plural(count, {
				one: "# moment",
				other: "# moments",
			});
		}
	}
}

export function formatCandidateCheck(item: CandidateCheckItem): string {
	const summary = formatSignalMetric(item.kind, item.metric, item.value);
	if (item.holds) {
		return t`${item.title} holds: ${summary}.`;
	}
	return t`${item.title} does not hold: ${summary}.`;
}

export function formatProgressEvent(event: ReportV2ProgressEvent): string {
	switch (event.type) {
		case "collecting":
			return t`Collecting Popcorns and conversations`;
		case "mapping":
			return event.detail.by === "meaning"
				? t`Mapping Popcorns by meaning`
				: t`Mapping Popcorns by shared words`;
		case "proposing": {
			const popcorns = plural(event.detail.popcorns, {
				one: "# Popcorn",
				other: "# Popcorns",
			});
			const conversations = plural(event.detail.conversations, {
				one: "# conversation",
				other: "# conversations",
			});
			return t`Reading ${popcorns} across ${conversations}`;
		}
		case "scoring": {
			const views = plural(event.detail.views, {
				one: "# view",
				other: "# views",
			});
			const popcorns = plural(event.detail.popcorns, {
				one: "# Popcorn",
				other: "# Popcorns",
			});
			return t`Testing ${views} across ${popcorns} (${event.detail.done} of ${event.detail.total})`;
		}
		case "checking":
			return formatCandidateCheck(event.detail);
		case "planning": {
			const views = plural(event.detail.views, {
				one: "# view",
				other: "# views",
			});
			return t`Planning the report around ${views}`;
		}
		case "writing":
			return t`Writing ${event.detail.done} of ${event.detail.total}`;
	}
}

export function CandidateCheckRow({ item }: { item: CandidateCheckItem }) {
	useReportV2Catalog();
	return (
		<li className={classes.feedItem}>
			{item.holds ? (
				<CheckIcon
					size={16}
					className={classes.feedIconHold}
					aria-hidden="true"
				/>
			) : (
				<MinusIcon
					size={16}
					className={classes.feedIconDrop}
					aria-hidden="true"
				/>
			)}
			<Text size="sm">{formatCandidateCheck(item)}</Text>
		</li>
	);
}
