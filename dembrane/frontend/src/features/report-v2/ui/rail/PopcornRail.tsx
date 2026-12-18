import { t } from "@lingui/core/macro";
import { Button } from "@mantine/core";
import { ChatCircleIcon, LinkIcon, ShuffleIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { useReportV2Catalog } from "../../i18n";
import { popcornVerification } from "../../model/filters";
import type { PopcornNode, ReportIndex, Selection } from "../../types";
import {
	conversationTitle,
	formatReportDay,
	KIND_ICON,
	kindLabel,
	notVerifiedLabel,
	themeTagVar,
} from "../labels";
import { PopcornRow } from "./PopcornRow";
import classes from "./Rail.module.css";

export interface PopcornRailProps {
	popcorn: PopcornNode;
	index: ReportIndex;
	onSelect: (selection: Selection) => void;
	onHoverNode?: (id: string | null) => void;
	onSurprise: () => void;
}

export function PopcornRail({
	popcorn,
	index,
	onSelect,
	onHoverNode,
	onSurprise,
}: PopcornRailProps) {
	useReportV2Catalog();
	const [copied, setCopied] = useState(false);

	const Icon = KIND_ICON[popcorn.kind];
	const theme = popcorn.themeId ? index.themes.get(popcorn.themeId) : undefined;
	const conversation = index.conversations.get(popcorn.conversationId);

	const echoes = useMemo(() => {
		const list: PopcornNode[] = [];
		for (const edge of popcorn.echoes) {
			const node = index.popcorns.get(edge.id);
			if (node) list.push(node);
		}
		return list;
	}, [index.popcorns, popcorn.echoes]);

	const siblings = useMemo(() => {
		const memberIds =
			index.conversationMembers.get(popcorn.conversationId) ?? [];
		const list: PopcornNode[] = [];
		for (const id of memberIds) {
			if (id === popcorn.id) continue;
			const node = index.popcorns.get(id);
			if (node) list.push(node);
		}
		return list;
	}, [
		index.conversationMembers,
		index.popcorns,
		popcorn.conversationId,
		popcorn.id,
	]);

	const handleCopyLink = () => {
		if (typeof window === "undefined") return;
		const url = new URL(window.location.href);
		url.hash = `node=${popcorn.code}`;
		if (navigator.clipboard?.writeText) {
			navigator.clipboard
				.writeText(url.toString())
				.then(() => {
					setCopied(true);
				})
				.catch(() => {});
		}
	};

	return (
		<div className={classes.scrollArea} data-testid="report-v2-popcorn-rail">
			<div className={classes.inlineMeta}>
				<span className={classes.kindLabel}>
					<Icon size={16} />
					<span>{kindLabel(popcorn.kind)}</span>
				</span>
				{theme ? (
					<button
						className={classes.themeTagButton}
						onBlur={() => onHoverNode?.(null)}
						onClick={() => onSelect({ id: theme.id, type: "theme" })}
						onFocus={() => onHoverNode?.(theme.id)}
						onMouseEnter={() => onHoverNode?.(theme.id)}
						onMouseLeave={() => onHoverNode?.(null)}
						style={{ backgroundColor: themeTagVar(theme.colorToken) }}
						type="button"
					>
						{theme.title}
					</button>
				) : null}
				<span className={classes.code}>
					{popcorn.code}
					{popcornVerification(index, popcorn) === "unverified"
						? ` · ${notVerifiedLabel()}`
						: null}
				</span>
			</div>

			<h2 className={classes.phrase}>{popcorn.phrase}</h2>

			{index.isHost && popcorn.quote ? (
				<blockquote
					className={classes.quote}
					data-testid="report-v2-popcorn-quote"
				>
					{popcorn.quote}
				</blockquote>
			) : null}

			{conversation ? (
				<a
					className={classes.colophon}
					data-testid="report-v2-open-conversation"
					href={`#node=${conversation.code}`}
					onBlur={() => onHoverNode?.(null)}
					onClick={(event) => {
						event.preventDefault();
						onSelect({ id: conversation.id, type: "conversation" });
					}}
					onFocus={() => onHoverNode?.(conversation.id)}
					onMouseEnter={() => onHoverNode?.(conversation.id)}
					onMouseLeave={() => onHoverNode?.(null)}
					title={t`Open conversation`}
				>
					<ChatCircleIcon aria-hidden="true" size={16} />
					<span>
						{conversation.code} · {conversationTitle(conversation)} ·{" "}
						{formatReportDay(conversation.createdAt)}
					</span>
				</a>
			) : null}

			{echoes.length > 0 ? (
				<div className={classes.section}>
					<p className={classes.sectionTitle}>
						{t`Echoes across conversations`}
					</p>
					<div className={classes.list}>
						{echoes.map((echo) => (
							<PopcornRow
								index={index}
								key={echo.id}
								onHoverNode={onHoverNode}
								onSelect={onSelect}
								popcorn={echo}
							/>
						))}
					</div>
				</div>
			) : null}

			{siblings.length > 0 ? (
				<div className={classes.section}>
					<p className={classes.sectionTitle}>
						{t`Also from this conversation`}
					</p>
					<div className={classes.list}>
						{siblings.map((sibling) => (
							<PopcornRow
								index={index}
								key={sibling.id}
								onHoverNode={onHoverNode}
								onSelect={onSelect}
								popcorn={sibling}
								showAttribution={false}
							/>
						))}
					</div>
				</div>
			) : null}

			<div className={classes.footerActions}>
				<Button
					data-testid="report-v2-surprise-me"
					leftSection={<ShuffleIcon size={16} />}
					onClick={onSurprise}
					size="xs"
					variant="outline"
				>
					{t`Surprise me`}
				</Button>
				<Button
					data-testid="report-v2-copy-link"
					leftSection={<LinkIcon size={16} />}
					onClick={handleCopyLink}
					size="xs"
					variant="subtle"
				>
					{copied ? t`Link copied` : t`Copy link`}
				</Button>
			</div>
		</div>
	);
}
