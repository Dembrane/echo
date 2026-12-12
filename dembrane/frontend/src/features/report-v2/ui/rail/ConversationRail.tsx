import { t } from "@lingui/core/macro";
import { CaretDownIcon, CaretRightIcon } from "@phosphor-icons/react";
import { type ReactNode, useMemo, useState } from "react";
import { useReportV2Catalog } from "../../i18n";
import type {
	ConversationNode,
	PopcornNode,
	ReportIndex,
	Selection,
} from "../../types";
import { conversationTitle, formatReportDay } from "../labels";
import { PopcornRow } from "./PopcornRow";
import classes from "./Rail.module.css";

export interface ConversationRailProps {
	conversation: ConversationNode;
	index: ReportIndex;
	onSelect: (selection: Selection) => void;
	onHoverNode?: (id: string | null) => void;
	renderTranscript?: (conversationDbId: string) => ReactNode;
}

export function ConversationRail({
	conversation,
	index,
	onSelect,
	onHoverNode,
	renderTranscript,
}: ConversationRailProps) {
	useReportV2Catalog();
	const [transcriptOpen, setTranscriptOpen] = useState(false);

	const popcorns = useMemo(() => {
		const ids =
			index.conversationMembers.get(conversation.id) ?? conversation.popcornIds;
		const list: PopcornNode[] = [];
		for (const id of ids) {
			const p = index.popcorns.get(id);
			if (p) list.push(p);
		}
		return list;
	}, [
		conversation.id,
		conversation.popcornIds,
		index.conversationMembers,
		index.popcorns,
	]);

	const similarConversations = useMemo(() => {
		const list: ConversationNode[] = [];
		for (const edge of conversation.similar) {
			const c = index.conversations.get(edge.id);
			if (c) list.push(c);
		}
		return list;
	}, [conversation.similar, index.conversations]);

	const provenanceLabel =
		conversation.provenance === "verified"
			? t`Verified by the participant`
			: t`From the host's summary`;

	const project = conversation.projectId
		? index.projects.get(conversation.projectId)
		: undefined;

	const hostDbId =
		index.isHost && "host" in index.artifact
			? index.artifact.host?.conversationIds[conversation.id]
			: undefined;

	return (
		<div
			className={classes.scrollArea}
			data-testid="report-v2-conversation-rail"
		>
			<div className={classes.inlineMeta}>
				<span className={classes.code}>{conversation.code}</span>
				<span className={classes.metaText}>
					{formatReportDay(conversation.createdAt)}
				</span>
				<span className={classes.metaText}>·</span>
				<span className={classes.metaText}>{provenanceLabel}</span>
			</div>

			<h2 className={classes.heading}>{conversationTitle(conversation)}</h2>

			{project ? (
				<button
					className={classes.listButton}
					data-testid="report-v2-conversation-project"
					onBlur={() => onHoverNode?.(null)}
					onClick={() => onSelect({ id: project.id, type: "project" })}
					onFocus={() => onHoverNode?.(project.id)}
					onMouseEnter={() => onHoverNode?.(project.id)}
					onMouseLeave={() => onHoverNode?.(null)}
					type="button"
				>
					<span className={classes.code}>{project.code}</span>
					<span className={classes.listRowTitle}>
						{project.name || project.code}
					</span>
				</button>
			) : null}

			{conversation.tags.length > 0 ? (
				<div className={classes.tagRow}>
					{conversation.tags.map((tag) => (
						<span className={classes.tag} key={tag}>
							{tag}
						</span>
					))}
				</div>
			) : null}

			{index.isHost && conversation.demographics.length > 0 ? (
				<div
					className={classes.tagRow}
					data-testid="report-v2-conversation-demographics"
				>
					{conversation.demographics.map((item) => (
						<span className={classes.tag} key={`${item.key}-${item.value}`}>
							{item.label}: {item.value}
						</span>
					))}
				</div>
			) : null}

			{conversation.summary ? (
				<div className={classes.section}>
					<p className={classes.phrase}>{conversation.summary}</p>
				</div>
			) : null}

			{popcorns.length > 0 ? (
				<div className={classes.section}>
					<p className={classes.sectionTitle}>{t`Popcorns`}</p>
					<div className={classes.list}>
						{popcorns.map((popcorn) => (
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
			) : null}

			{similarConversations.length > 0 ? (
				<div className={classes.section}>
					<p className={classes.sectionTitle}>{t`Similar conversations`}</p>
					<div className={classes.list}>
						{similarConversations.map((other) => (
							<button
								className={classes.listButton}
								key={other.id}
								onBlur={() => onHoverNode?.(null)}
								onClick={() => onSelect({ id: other.id, type: "conversation" })}
								onFocus={() => onHoverNode?.(other.id)}
								onMouseEnter={() => onHoverNode?.(other.id)}
								onMouseLeave={() => onHoverNode?.(null)}
								type="button"
							>
								<span className={classes.code}>{other.code}</span>
								<span className={classes.listRowTitle}>
									{conversationTitle(other)}
								</span>
							</button>
						))}
					</div>
				</div>
			) : null}

			<div className={classes.section}>
				{index.isHost ? (
					hostDbId && renderTranscript ? (
						<div className={classes.transcriptBox}>
							<button
								aria-expanded={transcriptOpen}
								className={classes.transcriptToggle}
								data-testid="report-v2-transcript-toggle"
								onClick={() => setTranscriptOpen((o) => !o)}
								type="button"
							>
								{transcriptOpen ? (
									<CaretDownIcon size={16} />
								) : (
									<CaretRightIcon size={16} />
								)}
								<span>{t`Full transcript`}</span>
							</button>
							{transcriptOpen ? (
								<div data-testid="report-v2-transcript-body">
									{renderTranscript(hostDbId)}
								</div>
							) : null}
						</div>
					) : null
				) : (
					<p
						className={classes.metaText}
						data-testid="report-v2-public-transcript-note"
					>
						{t`Transcripts stay private.`}
					</p>
				)}
			</div>
		</div>
	);
}
