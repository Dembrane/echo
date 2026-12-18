import { t } from "@lingui/core/macro";
import { useMemo } from "react";
import { useReportV2Catalog } from "../../i18n";
import type {
	ConversationNode,
	PopcornNode,
	ReportIndex,
	ReportProject,
	Selection,
} from "../../types";
import { conversationTitle, formatReportDay } from "../labels";
import { PopcornRow } from "./PopcornRow";
import classes from "./Rail.module.css";

export interface ProjectRailProps {
	project: ReportProject;
	index: ReportIndex;
	onSelect: (selection: Selection) => void;
	onHoverNode?: (id: string | null) => void;
}

/** One project of a map of several (decision B): its conversations, each with its Popcorns. */
export function ProjectRail({
	project,
	index,
	onSelect,
	onHoverNode,
}: ProjectRailProps) {
	useReportV2Catalog();
	const rows = useMemo(() => {
		const list: { conversation: ConversationNode; popcorns: PopcornNode[] }[] =
			[];
		for (const id of index.projectMembers.get(project.id) ?? []) {
			const conversation = index.conversations.get(id);
			if (!conversation) continue;
			const popcorns: PopcornNode[] = [];
			for (const pid of index.conversationMembers.get(id) ?? []) {
				const p = index.popcorns.get(pid);
				if (p) popcorns.push(p);
			}
			list.push({ conversation, popcorns });
		}
		return list;
	}, [index, project.id]);
	// Named as in the map's count strings, so the reader's catalog already has them.
	const popcorns = rows.reduce((n, c) => n + c.popcorns.length, 0);
	const conversations = rows.length;

	return (
		<div className={classes.scrollArea} data-testid="report-v2-project-rail">
			<div className={classes.inlineMeta}>
				<span className={classes.code}>{project.code}</span>
				<span className={classes.metaText}>
					{conversations === 1
						? t`1 conversation`
						: t`${conversations} conversations`}
					{" · "}
					{popcorns === 1 ? t`1 Popcorn` : t`${popcorns} Popcorns`}
				</span>
			</div>
			<h2 className={classes.heading}>{project.name || project.code}</h2>

			{rows.map(({ conversation, popcorns: members }) => (
				<div className={classes.section} key={conversation.id}>
					<button
						className={classes.listButton}
						data-testid="report-v2-project-conversation"
						onBlur={() => onHoverNode?.(null)}
						onClick={() =>
							onSelect({ id: conversation.id, type: "conversation" })
						}
						onFocus={() => onHoverNode?.(conversation.id)}
						onMouseEnter={() => onHoverNode?.(conversation.id)}
						onMouseLeave={() => onHoverNode?.(null)}
						type="button"
					>
						<span className={classes.code}>{conversation.code}</span>
						<span className={classes.listRowTitle}>
							{conversationTitle(conversation)}
						</span>
						<span className={classes.metaText}>
							{formatReportDay(conversation.createdAt)}
						</span>
					</button>
					<div className={classes.list}>
						{members.map((popcorn) => (
							<PopcornRow
								index={index}
								key={popcorn.id}
								onHoverNode={onHoverNode}
								onSelect={onSelect}
								popcorn={popcorn}
								showAttribution={false}
							/>
						))}
					</div>
				</div>
			))}
		</div>
	);
}
