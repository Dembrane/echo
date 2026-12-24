import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, UnstyledButton } from "@mantine/core";
import {
	ArrowRightIcon,
	ChatCircleIcon,
	PopcornIcon,
	SealCheckIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { KIND_ICON } from "@/features/report-v2/ui/labels";
import { kindLabel } from "@/lib/receiptKind";
import { openingLine } from "../presentation/sequence";
import type { PilotView } from "../viewer/model";
import type { MapLayers } from "../viewer/PilotViewer";
import { wordsInCommon } from "../viewer/sharedWords";
import classes from "./workspace.module.css";

export function Items({
	map,
	view,
	select,
	ids,
	showLinks = false,
}: {
	map: Pick<MapLayers, "index" | "current"> & {
		order: readonly string[];
		hover?: MapLayers["hover"];
	};
	view: Pick<PilotView, "entity">;
	select: (id: string) => void;
	ids?: string[];
	showLinks?: boolean;
}) {
	const { index, order, current, hover } = map;
	const list = ids ?? order;
	const [limit, setLimit] = useState(40);
	const point = view.entity === "points";
	const phrase = (id: string) => {
		if (point) return index.popcorns.get(id)?.phrase;
		const c = index.conversations.get(id);
		return c?.title || (c?.summary && openingLine(c.summary));
	};
	const words = (id: string) =>
		point
			? (phrase(id) ?? "")
			: [
					phrase(id),
					...(index.conversationMembers.get(id) ?? []).map(
						(p) => index.popcorns.get(p)?.phrase,
					),
				].join(" ");
	return (
		<>
			<ul className={classes.results}>
				{list.slice(0, limit).map((id) => {
					const row = index.popcorns.get(id);
					const code = (row ?? index.conversations.get(id))?.code ?? "";
					const kind = row?.kind;
					const Icon = kind ? (KIND_ICON[kind] ?? PopcornIcon) : ChatCircleIcon;
					const common =
						showLinks && current
							? wordsInCommon(words(current), words(id)).slice(0, 4)
							: [];
					return (
						<li key={id}>
							<UnstyledButton
								className={classes.item}
								aria-current={current === id || undefined}
								onPointerEnter={() => hover?.(id)}
								onPointerLeave={() => hover?.(null)}
								onFocus={() => hover?.(id)}
								onBlur={() => hover?.(null)}
								onClick={() => {
									hover?.(null);
									select(id);
								}}
							>
								<Group gap="xs" align="center" wrap="nowrap">
									<Icon size={16} aria-hidden />
									<Text component="span" size="xs" c="dimmed">
										{code}
										{kind && KIND_ICON[kind] ? ` · ${kindLabel(kind)}` : ""}
									</Text>
									{row?.verified && (
										<SealCheckIcon aria-label={t`Verified`} size={16} />
									)}
								</Group>
								<Text component="span" lineClamp={3}>
									{phrase(id) || t`Conversation ${code}`}
								</Text>
								{common.length > 0 && (
									<Text component="span" c="dimmed" size="xs">
										{common.join(" · ")}
									</Text>
								)}
							</UnstyledButton>
						</li>
					);
				})}
			</ul>
			{list.length > limit && (
				<Button
					variant="subtle"
					color="gray"
					onClick={() => setLimit((n) => n + 40)}
				>
					<Trans>Show more</Trans>
				</Button>
			)}
		</>
	);
}

export function Inspector({
	view,
	map,
	snapshot,
	visit,
	focus,
}: {
	view: PilotView;
	map: MapLayers;
	snapshot: PilotSnapshot;
	visit: (patch: Partial<PilotView>) => void;
	focus: (conversations: string[]) => void;
}) {
	const id = map.current;
	if (!id) return null;
	const point = view.entity === "points";
	const node = point
		? map.index.popcorns.get(id)
		: map.index.conversations.get(id);
	const neighbors = node?.mstNeighbors.map((n) => n.id) ?? [];
	const home = point
		? snapshot.points.find((p) => p.id === id)?.conversationId
		: id;
	return (
		<Stack gap="md">
			{map.detail}
			{home && (point || !!map.index.conversationMembers.get(home)?.length) && (
				<Button
					color="gray"
					size="sm"
					onClick={() =>
						point
							? visit({ entity: "conversations", selectedId: home })
							: focus([home])
					}
					rightSection={<ArrowRightIcon size={16} aria-hidden />}
				>
					{point ? (
						<Trans>See this conversation</Trans>
					) : (
						<Trans>Explore these key points</Trans>
					)}
				</Button>
			)}
			{view.layout === "connections" && neighbors.length > 0 && (
				<section>
					<Text size="sm" mb="xs">
						<Trans>Connected by shared words</Trans>
					</Text>
					<Items
						ids={neighbors}
						showLinks
						view={view}
						map={map}
						select={(selectedId) => visit({ selectedId })}
					/>
				</section>
			)}
		</Stack>
	);
}
