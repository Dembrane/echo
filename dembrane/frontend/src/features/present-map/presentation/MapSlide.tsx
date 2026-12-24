import { plural, t } from "@lingui/core/macro";
import { Button, TextInput } from "@mantine/core";
import { MapTrifoldIcon } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import type { MapIndex } from "@/features/report-v2/types";
import { KIND_ICON } from "@/features/report-v2/ui/labels";
import { kindLabel } from "@/lib/receiptKind";
import { wordsInCommon } from "../viewer/sharedWords";
import { Items } from "../workspace/Browse";
import { type Branch, type Citation, Slide, type Subject } from "./Slide";
import classes from "./Slide.module.css";
import { marker, openingLine } from "./sequence";

export interface MapSlideProps {
	settings?: ReactNode;
	index: MapIndex;
	entity: "points" | "conversations";
	current: string;
	order: readonly string[];
	select: (id: string) => void;
	switchTo: (entity: "points" | "conversations", id: string) => void;
	exit?: () => void;
	showOnMap?: () => void;
	actions?: ReactNode;
	privateSnapshot?: PilotSnapshot;
	navigation?: boolean;
	allowedPoints?: ReadonlySet<string>;
	remoteBranch?: string | null;
	onBranch?: (id: string | null) => void;
}

export function subjectOf({
	index,
	entity,
	current,
	order,
	select,
	switchTo,
	privateSnapshot,
	allowedPoints,
}: MapSlideProps): Subject | null {
	const point = entity === "points" ? index.popcorns.get(current) : null;
	const c = index.conversations.get(point?.conversationId ?? current);
	if (!c || (!point && entity === "points")) return null;
	const caption = (id: string) => {
		const group = index.conversations.get(id);
		const code = group?.code ?? "";
		return group?.title || t`Conversation ${code}`;
	};
	const visible = new Set(order);
	const evidence = (id: string): Citation[] => {
		const point = index.popcorns.get(id);
		if (!point) return [];
		const hostPoint =
			privateSnapshot?.audience === "host"
				? privateSnapshot.points.find((p) => p.id === id)
				: null;
		const text = privateSnapshot
			? hostPoint?.evidence
			: index.isHost
				? point.quote
				: null;
		return text
			? [
					{
						label: caption(point.conversationId),
						open: () => switchTo("conversations", point.conversationId),
						possible: hostPoint?.possibleSource,
						text,
					},
				]
			: [];
	};
	const branches: Branch[] = [];
	const contents = index.conversationMembers.get(c.id) ?? [];
	if (point) {
		const add = (id: string, relation: string) => {
			const other = index.popcorns.get(id);
			if (
				!other ||
				!visible.has(id) ||
				id === current ||
				branches.some((b) => b.id === id)
			)
				return;
			const shared = wordsInCommon(point.phrase, other.phrase)
				.slice(0, 5)
				.join(", ");
			branches.push({
				action: t`Follow this point`,
				citations: evidence(id),
				id,
				name: other.phrase,
				open: () => select(id),
				reading: (
					<>
						{caption(other.conversationId)}
						{shared && (
							<div>
								{t`Words in common`} · {shared}
							</div>
						)}
					</>
				),
				tags: [relation],
			});
		};
		for (const e of point.echoes) add(e.id, t`Another conversation`);
		for (const e of point.mstNeighbors)
			if (!contents.includes(e.id)) add(e.id, t`Linked on the Map`);
		for (const id of contents) add(id, t`Same conversation`);
		const theme = point.themeId ? index.themes.get(point.themeId) : undefined;
		return {
			basis: (
				<>
					{[
						KIND_ICON[point.kind] && kindLabel(point.kind),
						theme?.title,
						point.verified ? t`Verified by the participant` : t`Not verified`,
					]
						.filter(Boolean)
						.join(" · ")}
					<div>
						<Button
							mt="sm"
							size="sm"
							color="gray"
							variant="subtle"
							onClick={() => switchTo("conversations", c.id)}
						>{t`See this conversation`}</Button>
					</div>
				</>
			),
			branches,
			citations: evidence(current),
			id: point.id,
			intro: caption(c.id),
			marker: marker(Number(c.code) || 1),
			name: point.phrase,
		};
	}
	for (const id of contents) {
		const p = index.popcorns.get(id);
		if (!p || (allowedPoints && !allowedPoints.has(id))) continue;
		const theme = p.themeId ? index.themes.get(p.themeId) : undefined;
		branches.push({
			action: t`Follow this point`,
			citations: evidence(id),
			id,
			name: p.phrase,
			open: () => switchTo("points", id),
			reading: [
				theme?.title,
				p.verified ? t`Verified by the participant` : t`Not verified`,
			]
				.filter(Boolean)
				.join(" · "),
			tags: KIND_ICON[p.kind] ? [kindLabel(p.kind)] : [],
		});
	}
	// When an approved summary is the whole slide, keep its opening words
	// in the same place they occupied in Popcorn. Never drop a qualification
	// from a line shortened for the stage.
	if (
		index.artifact.standaloneConversations &&
		!contents.length &&
		c.provenance === "verified" &&
		(c.title || c.summary)
	) {
		const lines = c.summary?.split(/\r?\n/) ?? [];
		const lead = !c.title && c.summary ? openingLine(c.summary) : "";
		const complete = !!lead && lines[0]?.trimEnd().endsWith(lead);
		const rest = complete ? lines.slice(1) : lines;
		return {
			basis: [
				c.title || complete ? t`Conversation ${c.code}` : null,
				t`Verified by the participant`,
			]
				.filter(Boolean)
				.join(" · "),
			branches,
			id: c.id,
			intro:
				rest.length === 1
					? rest[0]?.replace(/^[-*•]\s+/u, "")
					: rest.join("\n").trim(),
			marker: marker(Number(c.code) || 1),
			name: c.title || (complete ? lead : caption(c.id)),
		};
	}
	return {
		basis: plural(branches.length, {
			one: "# key point",
			other: "# key points",
		}),
		branches,
		id: c.id,
		intro:
			c.provenance === "verified" &&
			c.summary &&
			!index.artifact.standaloneConversations
				? c.summary
				: null,
		marker: marker(Number(c.code) || 1),
		name: caption(c.id),
	};
}

function SlideIndex({
	index,
	current,
	order,
	entity,
	select,
}: Pick<MapSlideProps, "index" | "current" | "order" | "entity" | "select">) {
	const [query, setQuery] = useState("");
	const words = query.toLocaleLowerCase().trim();
	const matches = words
		? order.filter((id) => {
				const p = index.popcorns.get(id);
				const c = index.conversations.get(p?.conversationId ?? id);
				return [
					p?.phrase,
					c?.title,
					p ? undefined : c?.summary,
					c?.code,
					p?.code,
				].some((s) => s?.toLocaleLowerCase().includes(words));
			})
		: order;
	return (
		<div className={classes.catalog}>
			<TextInput
				type="search"
				value={query}
				onChange={(event) => setQuery(event.currentTarget.value)}
				aria-label={t`Find a slide`}
				placeholder={t`Find a slide`}
			/>
			{matches.length ? (
				<Items
					map={{ current, index, order: matches }}
					view={{ entity }}
					select={select}
				/>
			) : (
				<output>{t`No slides match your search.`}</output>
			)}
		</div>
	);
}

export function MapSlide(props: MapSlideProps) {
	const subject = subjectOf(props);
	if (!subject) return null;
	return (
		<Slide
			settings={props.settings}
			order={props.order}
			subject={subject}
			select={props.select}
			exit={props.exit}
			navigation={props.navigation}
			overviewLabel={
				props.entity === "points" ? t`All key points` : t`Conversations`
			}
			overview={(back) => (
				<SlideIndex
					{...props}
					select={(id) => {
						props.select(id);
						back();
					}}
				/>
			)}
			neighbor={(id) => subjectOf({ ...props, current: id })}
			remoteBranch={props.remoteBranch}
			opened={
				props.onBranch ? (b) => props.onBranch?.(b?.id ?? null) : undefined
			}
			actions={
				<>
					{props.actions}
					{props.showOnMap && (
						<Button
							size="sm"
							color="gray"
							variant="subtle"
							leftSection={<MapTrifoldIcon size={16} aria-hidden />}
							onClick={props.showOnMap}
						>{t`Show on Map`}</Button>
					)}
				</>
			}
		/>
	);
}
