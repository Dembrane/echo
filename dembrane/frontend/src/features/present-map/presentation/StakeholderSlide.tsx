import { plural, t } from "@lingui/core/macro";
import { type ReactNode, useMemo } from "react";
import { StakeholderViews } from "../stakeholders";
import {
	buildCells,
	type Cell,
	type StakeholderData,
} from "../stakeholders/model";
import { Popcorn } from "./Popcorn";
import { type Branch, Slide } from "./Slide";
import { marker } from "./sequence";

const aspectLabel = (kind: string) => {
	switch (kind) {
		case "power":
			return t`Power`;
		case "opportunity":
			return t`Opportunity`;
		case "risk":
			return t`Risk`;
		default:
			return kind;
	}
};

function voice(rung: string) {
	switch (rung) {
		case "voiced":
			return t`Spoke for themselves`;
		case "named":
			return t`Named by others`;
		case "inferred":
			return t`Inferred by a language model`;
		default:
			return t`Not recorded`;
	}
}

function relationship(cell: Cell) {
	const first = cell.relations[0];
	const sentiment = first?.sentiment;
	const tags: string[] = [];
	let color = "var(--app-control-rule)";
	if (sentiment !== undefined) {
		if (sentiment < 0) {
			tags.push(sentiment <= -0.5 ? t`Strained` : t`Friction`);
			color = sentiment <= -0.55 ? "#ff134e" : "#ef00c0";
		} else if (sentiment > 0) {
			tags.push(sentiment >= 0.5 ? t`Working well` : t`Steady`);
			color = sentiment >= 0.55 ? "#33a900" : "#009b79";
		}
	}
	if (first?.unowned) tags.push(t`Unowned`);
	for (const r of cell.relations)
		for (const a of r.aspects ?? []) tags.push(aspectLabel(a.kind));
	if (!tags.length)
		tags.push(
			cell.conversations
				? plural(cell.conversations, {
						one: "# conversation cited",
						other: "# conversations cited",
					})
				: t`No passage cited`,
		);
	return {
		color,
		dashed: first?.unowned,
		stroke: 1 + Math.round((first?.intensity ?? 0.25) * 4),
		tags: [...new Set(tags)],
	};
}

export function StakeholderPopcorn({
	data,
	person,
	settings,
	select,
}: {
	data: StakeholderData;
	person?: string | null;
	settings: ReactNode;
	select: (id: string) => void;
}) {
	const items = useMemo(
		() =>
			data.stakeholders.map((item, index) => ({
				at: "",
				group: item.id,
				id: item.id,
				label: voice(item.rung),
				marker: marker(index + 1),
				text: item.name,
			})),
		[data],
	);
	return (
		<Popcorn
			source="stakeholders"
			settings={settings}
			items={items}
			startId={person}
			onSelect={(item) => select(item.id)}
		/>
	);
}

export function StakeholderSlide({
	data,
	settings,
	person,
	pair,
	onSelect,
	openPair,
	conversation,
	exit,
}: {
	data: StakeholderData;
	settings?: ReactNode;
	person?: string | null;
	pair?: Cell | null;
	onSelect: (id: string, key?: string) => void;
	openPair: (cell: Cell) => void;
	conversation: (id: string) => void;
	exit: () => void;
}) {
	const { cells } = buildCells(data);
	const all = data.stakeholders;
	const at = all.findIndex((g) => g.id === person);
	const i = at === -1 ? (pair?.a ?? 0) : at;
	const item = all[i];
	if (!item) return null;
	const branches: Branch[] = [];
	for (const cell of cells.values()) {
		if (cell.a !== i && cell.b !== i) continue;
		const other = all[cell.a === i ? cell.b : cell.a];
		if (!other) continue;
		branches.push({
			id: cell.key,
			name: other.name,
			...relationship(cell),
			action: t`See relationship`,
			citations: cell.quotes.map((q) => ({
				label: t`Conversation ${q.conversationNumber}`,
				open: () => conversation(q.conversationId),
				text: q.text,
			})),
			open: () => openPair(cell),
			reading: (
				<>
					{cell.relations.map((r) => (
						<div key={r.id}>
							{r.detail || r.label}
							{r.aspects?.map((a) => (
								<p key={a.kind + a.note}>{a.note}</p>
							))}
						</div>
					))}
					{cell.shared && (
						<small>{t`Shares a passage with another pair`}</small>
					)}
				</>
			),
		});
	}
	return (
		<Slide
			settings={settings}
			order={all.map((g) => g.id)}
			select={onSelect}
			openId={pair?.key}
			subject={{
				basis: voice(item.rung),
				branches,
				id: item.id,
				intro: [item.role, item.stake].filter(Boolean).join(" · "),
				name: item.name,
			}}
			exit={exit}
			neighbor={(id) => {
				const person = all.find((g) => g.id === id);
				return person
					? { branches: [], id, intro: person.role, name: person.name }
					: null;
			}}
			overviewLabel={t`Heatmap`}
			overview={(back) => (
				<StakeholderViews
					data={data}
					workspace={{
						onConversation: conversation,
						onSelect: (key) => {
							const cell = cells.get(key);
							if (cell) {
								onSelect(all[cell.a].id, key);
								back();
							}
						},
						render: ({ stage }) => stage,
						selected: pair?.key ?? null,
						view: "grid",
					}}
				/>
			)}
		/>
	);
}
