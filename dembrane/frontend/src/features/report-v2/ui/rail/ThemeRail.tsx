import { t } from "@lingui/core/macro";
import { useEffect, useMemo, useState } from "react";
import { RECEIPT_KINDS } from "../../contract/contract.gen";
import { useReportV2Catalog } from "../../i18n";
import type {
	ConversationNode,
	EntityMode,
	PopcornNode,
	ReceiptKind,
	ReportIndex,
	Selection,
	Theme,
} from "../../types";
import {
	conversationTitle,
	KIND_ICON,
	kindLabel,
	themeTagVar,
} from "../labels";
import { RichText } from "../RichText";
import { PopcornRow } from "./PopcornRow";
import classes from "./Rail.module.css";
import { ThemeEvidence } from "./ThemeEvidence";

type ThemeTab = "popcorns" | "conversations";

export interface ThemeRailProps {
	theme: Theme;
	index: ReportIndex;
	onSelect: (selection: Selection) => void;
	onHoverNode?: (id: string | null) => void;
	entityMode: EntityMode;
	onEntityModeChange: (mode: EntityMode) => void;
}

export function ThemeRail({
	theme,
	index,
	onSelect,
	onHoverNode,
	entityMode,
	onEntityModeChange,
}: ThemeRailProps) {
	useReportV2Catalog();
	const [tab, setTab] = useState<ThemeTab>(
		entityMode === "conversations" ? "conversations" : "popcorns",
	);
	// The tab follows the map; "both" keeps whichever list is open.
	useEffect(() => {
		if (entityMode === "popcorns" || entityMode === "conversations")
			setTab(entityMode);
	}, [entityMode]);

	const showTab = (next: ThemeTab) => {
		setTab(next);
		onEntityModeChange(next);
	};

	const popcorns = useMemo(() => {
		const list: PopcornNode[] = [];
		for (const id of theme.popcornIds) {
			const p = index.popcorns.get(id);
			if (p) list.push(p);
		}
		return list;
	}, [index.popcorns, theme.popcornIds]);

	const conversations = useMemo(() => {
		const list: ConversationNode[] = [];
		for (const id of theme.conversationIds) {
			const c = index.conversations.get(id);
			if (c) list.push(c);
		}
		return list;
	}, [index.conversations, theme.conversationIds]);

	const kindCounts = useMemo(() => {
		const map = new Map<ReceiptKind, number>();
		for (const p of popcorns) {
			map.set(p.kind, (map.get(p.kind) ?? 0) + 1);
		}
		const ordered: { kind: ReceiptKind; count: number }[] = [];
		for (const kind of RECEIPT_KINDS) {
			const count = map.get(kind);
			if (count) ordered.push({ count, kind });
		}
		return ordered;
	}, [popcorns]);

	const totalConversations = index.artifact.conversations.length;

	return (
		<div className={classes.scrollArea} data-testid="report-v2-theme-rail">
			<h2 className={classes.heading}>
				<span
					aria-hidden="true"
					className={classes.headingSwatch}
					style={{ backgroundColor: themeTagVar(theme.colorToken) }}
				/>
				{theme.title}
			</h2>
			<p className={classes.metaText}>
				{t`${popcorns.length} Popcorns across ${conversations.length} of ${totalConversations} conversations`}
			</p>

			{kindCounts.length > 0 ? (
				<>
					<div aria-hidden="true" className={classes.kindBar}>
						{kindCounts.map(({ kind, count }) => (
							<span
								className={classes.kindBarSegment}
								key={kind}
								style={{ flexGrow: count }}
							/>
						))}
					</div>
					<div className={classes.kindSummary}>
						{kindCounts.map(({ kind, count }) => {
							const Icon = KIND_ICON[kind];
							return (
								<span className={classes.kindLabel} key={kind}>
									<Icon size={16} />
									<span>
										{kindLabel(kind)} {count}
									</span>
								</span>
							);
						})}
					</div>
				</>
			) : null}

			{theme.lead ? (
				<div className={classes.section}>
					<RichText
						index={index}
						onHoverNode={onHoverNode}
						onSelect={onSelect}
						text={theme.lead}
					/>
				</div>
			) : null}

			<ThemeEvidence
				index={index}
				theme={theme}
				onSelect={onSelect}
				onHoverNode={onHoverNode}
			/>
			{theme.synthesis ? (
				<div className={classes.section}>
					<RichText
						index={index}
						onHoverNode={onHoverNode}
						onSelect={onSelect}
						text={theme.synthesis}
					/>
				</div>
			) : null}

			<div className={classes.section}>
				<div
					aria-label={t`Evidence in this theme`}
					className={classes.tabBar}
					role="tablist"
				>
					<button
						aria-selected={tab === "popcorns"}
						className={classes.tabButton}
						data-active={tab === "popcorns"}
						onClick={() => showTab("popcorns")}
						role="tab"
						type="button"
					>
						<span>{t`Popcorns`}</span>
						<span className={classes.code}>{popcorns.length}</span>
					</button>
					<button
						aria-selected={tab === "conversations"}
						className={classes.tabButton}
						data-active={tab === "conversations"}
						onClick={() => showTab("conversations")}
						role="tab"
						type="button"
					>
						<span>{t`Conversations`}</span>
						<span className={classes.code}>{conversations.length}</span>
					</button>
				</div>

				{tab === "popcorns" ? (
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
				) : (
					<div className={classes.list}>
						{conversations.map((conversation) => (
							<button
								className={classes.listButton}
								key={conversation.id}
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
							</button>
						))}
					</div>
				)}
			</div>
		</div>
	);
}
