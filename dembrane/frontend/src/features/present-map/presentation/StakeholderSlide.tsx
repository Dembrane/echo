import { t } from "@lingui/core/macro";
import { type ReactNode, useMemo } from "react";
import { StakeholderViews } from "../stakeholders";
import {
	buildCells,
	type Cell,
	type StakeholderData,
} from "../stakeholders/model";
import { relationship, voice } from "../stakeholders/relationship";
import { Popcorn } from "./Popcorn";
import { type Branch, Slide } from "./Slide";
import { marker } from "./sequence";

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
