import { t } from "@lingui/core/macro";
import { Button } from "@mantine/core";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useReportV2Catalog } from "../../i18n";
import type { EntityMode, ReportIndex, Selection } from "../../types";
import { ConversationRail } from "./ConversationRail";
import { KindRail } from "./KindRail";
import { PopcornRail } from "./PopcornRail";
import { ProjectRail } from "./ProjectRail";
import classes from "./Rail.module.css";
import { StoryRail } from "./StoryRail";
import { ThemeRail } from "./ThemeRail";

export interface RailProps {
	index: ReportIndex;
	selection: Selection;
	backDepth: number;
	activeChapter: number | null;
	onBack: () => void;
	onBackToStory: () => void;
	onSelect: (selection: Selection) => void;
	onHoverNode?: (id: string | null) => void;
	/** The map's building blocks; the theme rail's tabs follow and switch it. */
	entityMode: EntityMode;
	onEntityModeChange: (mode: EntityMode) => void;
	onChapterChange: (chapterIndex: number | null) => void;
	onSurprise: () => void;
	onShowWholeMap: () => void;
	renderTranscript?: (conversationDbId: string) => ReactNode;
}

export function Rail({
	index,
	selection,
	backDepth,
	activeChapter,
	onBack,
	onBackToStory,
	onSelect,
	onHoverNode,
	entityMode,
	onEntityModeChange,
	onChapterChange,
	onSurprise,
	onShowWholeMap,
	renderTranscript,
}: RailProps) {
	useReportV2Catalog();
	if (selection.type === "none") {
		return (
			<aside aria-label={t`Report story`} className={classes.rail}>
				<StoryRail
					activeChapter={activeChapter}
					index={index}
					onChapterChange={onChapterChange}
					onHoverNode={onHoverNode}
					onSelect={onSelect}
					onShowWholeMap={onShowWholeMap}
					onSurprise={onSurprise}
				/>
			</aside>
		);
	}

	let content: ReactNode = null;
	if (selection.type === "theme") {
		const theme = index.themes.get(selection.id);
		if (theme) {
			content = (
				<ThemeRail
					entityMode={entityMode}
					index={index}
					key={theme.id}
					onEntityModeChange={onEntityModeChange}
					onHoverNode={onHoverNode}
					onSelect={onSelect}
					theme={theme}
				/>
			);
		}
	} else if (selection.type === "popcorn") {
		const popcorn = index.popcorns.get(selection.id);
		if (popcorn) {
			content = (
				<PopcornRail
					index={index}
					key={popcorn.id}
					onHoverNode={onHoverNode}
					onSelect={onSelect}
					onSurprise={onSurprise}
					popcorn={popcorn}
				/>
			);
		}
	} else if (selection.type === "kind") {
		content = (
			<KindRail
				index={index}
				key={selection.id}
				kind={selection.id}
				onHoverNode={onHoverNode}
				onSelect={onSelect}
			/>
		);
	} else if (selection.type === "project") {
		const project = index.projects.get(selection.id);
		if (project) {
			content = (
				<ProjectRail
					index={index}
					key={project.id}
					onHoverNode={onHoverNode}
					onSelect={onSelect}
					project={project}
				/>
			);
		}
	} else if (selection.type === "conversation") {
		const conversation = index.conversations.get(selection.id);
		if (conversation) {
			content = (
				<ConversationRail
					conversation={conversation}
					index={index}
					key={conversation.id}
					onHoverNode={onHoverNode}
					onSelect={onSelect}
					renderTranscript={renderTranscript}
				/>
			);
		}
	}

	return (
		<aside aria-label={t`Details`} className={classes.rail}>
			<div className={classes.railHeader}>
				<Button
					data-testid="report-v2-rail-back"
					leftSection={<ArrowLeftIcon size={16} />}
					onClick={onBack}
					size="xs"
					variant="subtle"
				>
					{t`Back`}
				</Button>
				{backDepth > 1 ? (
					<Button onClick={onBackToStory} size="xs" variant="subtle">
						{t`Story`}
					</Button>
				) : null}
			</div>
			{content}
		</aside>
	);
}
