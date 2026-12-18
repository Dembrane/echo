import { t } from "@lingui/core/macro";
import { useMemo } from "react";
import { useReportV2Catalog } from "../../i18n";
import type {
	PopcornNode,
	ReceiptKind,
	ReportIndex,
	Selection,
} from "../../types";
import { KIND_ICON, kindLabel } from "../labels";
import { RichText } from "../RichText";
import { PopcornRow } from "./PopcornRow";
import classes from "./Rail.module.css";

export interface KindRailProps {
	kind: ReceiptKind;
	index: ReportIndex;
	onSelect: (selection: Selection) => void;
	onHoverNode?: (id: string | null) => void;
}

/** One kind of Popcorn across the whole report: its summary, then every Popcorn of that kind. */
export function KindRail({
	kind,
	index,
	onSelect,
	onHoverNode,
}: KindRailProps) {
	useReportV2Catalog();
	const Icon = KIND_ICON[kind];
	// Reports built before kind summaries existed carry none.
	const summary = (index.artifact.kindSummaries ?? []).find(
		(s) => s.kind === kind,
	);

	const popcorns = useMemo(() => {
		const list: PopcornNode[] = [];
		for (const p of index.popcorns.values()) if (p.kind === kind) list.push(p);
		return list;
	}, [index.popcorns, kind]);

	const conversationCount = useMemo(
		() => new Set(popcorns.map((p) => p.conversationId)).size,
		[popcorns],
	);
	const totalConversations = index.artifact.conversations.length;

	return (
		<div className={classes.scrollArea} data-testid="report-v2-kind-rail">
			<h2 className={`${classes.heading} ${classes.headingRow}`}>
				<Icon size={20} />
				{kindLabel(kind)}
			</h2>
			<p className={classes.metaText}>
				{t`${popcorns.length} Popcorns across ${conversationCount} of ${totalConversations} conversations`}
			</p>

			{summary?.lead ? (
				<div className={classes.section}>
					<RichText
						index={index}
						onHoverNode={onHoverNode}
						onSelect={onSelect}
						text={summary.lead}
					/>
				</div>
			) : null}

			{summary?.synthesis ? (
				<div className={classes.section}>
					<RichText
						index={index}
						onHoverNode={onHoverNode}
						onSelect={onSelect}
						text={summary.synthesis}
					/>
				</div>
			) : null}

			<div className={classes.section}>
				<div className={classes.list}>
					{popcorns.map((popcorn) => (
						<PopcornRow
							index={index}
							key={popcorn.id}
							onHoverNode={onHoverNode}
							onSelect={onSelect}
							popcorn={popcorn}
						/>
					))}
				</div>
			</div>
		</div>
	);
}
