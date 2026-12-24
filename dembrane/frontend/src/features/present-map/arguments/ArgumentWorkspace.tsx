import { t } from "@lingui/core/macro";
import {
	Button,
	Group,
	Loader,
	Stack,
	Text,
	UnstyledButton,
} from "@mantine/core";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { LEGACY_BUDGET_BOUNDS } from "@/components/map/budgets";
import {
	buildMapGraph,
	type EvidenceGroup,
	factCheckFor,
	type MapGraphData,
} from "@/components/map/data/adapter";
import { GenerationControls } from "@/components/map/GenerationControls";
import { deriveDisplayVerdict } from "@/components/map/graph/nodeStyle";
import {
	isAttemptRunning,
	useGenerateMap,
	useMapEvents,
	useMapGraph,
	useProjectMap,
	useProjectMapSummary,
} from "@/components/map/hooks";
import { useMapFactCheck } from "@/components/map/hooks/useMapFactCheck";
import { ClaimCheck } from "@/components/map/panels/ClaimCheck";
import {
	basisLabel,
	relationLabel,
	verdictLabel,
} from "@/components/map/panels/shared";
import {
	AiBudgetWall,
	useAiBudgetWall,
} from "@/components/workspace/AiBudgetWall";
import type { PilotConversation } from "@/features/report-v2/contract/present-map.gen";
import type { MapNote } from "@/features/report-v2/engine/draw/nodes";
import type { MapIndex } from "@/features/report-v2/types";
import { useWorkspace } from "@/hooks/useWorkspace";
import { isReadOnlyRole } from "@/lib/roles";
import { LocalStage } from "../local/LocalStage";
import { Popcorn } from "../presentation/Popcorn";
import {
	type Branch,
	type Citation,
	Citations,
	Slide,
} from "../presentation/Slide";
import type { DeskLayers } from "../workspace/Desk";
import type { ArgumentPlace, Panel } from "../workspace/navigation";
import classes from "../workspace/workspace.module.css";
import {
	type ArgumentPiece,
	argumentPieces,
	conversationKeys,
	relatedArguments,
} from "./model";

interface Props {
	index: MapIndex;
	projectId: string;
	place: ArgumentPlace;
	conversations: PilotConversation[];
	sources?: PilotConversation[];
	settings: ReactNode;
	render: (layers: DeskLayers) => ReactNode;
	setPanel: (panel: Panel) => void;
	update: (patch: Partial<ArgumentPlace>, replace?: boolean) => void;
	openSources: (
		ids: string[],
		entity: "conversations",
		selectedId: string,
	) => void;
}

/** Reuse the private graph and its revision-scoped actions. No graph,
 * passage or fact-check data becomes part of a room or a story step. */
export default function ArgumentWorkspace(props: Props) {
	const { projectId, render } = props;
	const { workspace, workspaceId } = useWorkspace();
	const linkWorkspaceId = useParams().workspaceId ?? workspaceId;
	const readOnly = !workspace?.role || isReadOnlyRole(workspace.role);
	const summary = useProjectMapSummary(projectId);
	useMapEvents(projectId);
	const enabled = !!summary.data?.current && !summary.isError;
	const current = useMapGraph(
		projectId,
		{ edgeLimit: null, nodeLimit: null, scope: null, types: null },
		{ enabled },
	);
	const fallback = enabled && current.data === null;
	const earlier = useProjectMap(projectId, { enabled: fallback });
	const response = fallback ? earlier.data?.current : current.data;
	const graph = useMemo(
		() =>
			enabled && response && !current.isPlaceholderData
				? buildMapGraph(response)
				: null,
		[response, enabled, current.isPlaceholderData],
	);
	const attempt = summary.data?.attempt ?? null;
	const empty = summary.data?.source?.conversations_with_transcripts === 0;
	const generate = useGenerateMap(projectId);
	const wall = useAiBudgetWall();
	const controls = (
		<GenerationControls
			hasResult={!!graph}
			nothingToRead={empty}
			attempt={attempt}
			readOnly={readOnly}
			isStarting={generate.isPending}
			generateLabel={t`Extract arguments`}
			onGenerate={() =>
				generate.mutate(undefined, {
					onError: (error) => {
						wall.openFor(error);
					},
				})
			}
		/>
	);
	const status = (children: ReactNode) =>
		render({
			count: 0,
			hideSearch: true,
			stage: (
				<Stack align="center" justify="center" h="100%" p="lg" gap="md">
					{children}
				</Stack>
			),
		});
	const failed = summary.isError
		? summary
		: enabled && current.isError
			? current
			: fallback && earlier.isError
				? earlier
				: null;
	if (failed)
		return status(
			<ErrorNotice
				error={failed.error}
				onRetry={() => void failed.refetch()}
			/>,
		);
	if (
		summary.isPending ||
		(enabled &&
			(current.isPending ||
				current.isPlaceholderData ||
				(fallback && earlier.isPending)))
	)
		return status(<Loader size="sm" />);
	const content = () => {
		if (graph?.overBudget)
			return status(
				<Text role="status">{t`There are too many arguments for this map.`}</Text>,
			);
		if (!graph)
			return status(
				<>
					<Text size="lg">{t`Arguments`}</Text>
					<Text c="dimmed" size="sm" maw="42ch" role="status">
						{empty
							? t`Arguments need a conversation with a transcript.`
							: readOnly
								? t`No arguments yet.`
								: isAttemptRunning(attempt)
									? t`You can keep exploring while the arguments are prepared.`
									: t`A language model can extract arguments and checkable claims from the project transcripts. You choose which claims to fact-check.`}
					</Text>
					{!empty && controls}
				</>,
			);
		return (
			<Arguments
				{...props}
				key={graph.resultId}
				graph={graph}
				readOnly={readOnly}
				onRefused={wall.openFor}
				controls={controls}
			/>
		);
	};
	return (
		<>
			{content()}
			{linkWorkspaceId && (
				<AiBudgetWall
					{...wall.props}
					action="map"
					workspaceId={linkWorkspaceId}
					projectId={projectId}
				/>
			)}
		</>
	);
}

function Arguments({
	index,
	projectId,
	graph,
	place,
	sources,
	conversations,
	openSources,
	update,
	render,
	settings,
	setPanel,
	readOnly,
	onRefused,
	controls,
}: Props & {
	graph: MapGraphData;
	readOnly: boolean;
	onRefused: (error: unknown) => boolean;
	controls: ReactNode;
}) {
	const [linked, link] = useState<{
		graph: MapGraphData;
		keys: Map<string, string>;
	}>();
	useEffect(() => {
		let active = true;
		conversationKeys(projectId, graph)
			.catch(() => new Map<string, string>())
			.then((keys) => {
				if (active) link({ graph, keys });
			});
		return () => {
			active = false;
		};
	}, [graph, projectId]);
	const keys = linked?.graph === graph ? linked.keys : null;
	const all = useMemo(
		() => (keys ? argumentPieces(graph, keys, sources) : []),
		[graph, keys, sources],
	);
	const visible = useMemo(() => {
		const query = place.query.trim().toLocaleLowerCase();
		const subset = place.subset && new Set(place.subset);
		return all.filter(
			(item) =>
				(!subset || subset.has(item.id)) &&
				item.text.toLocaleLowerCase().includes(query),
		);
	}, [all, place.query, place.subset]);
	const nodes = useMemo(
		() => visible.filter((item) => item.placed).map((item) => item.node),
		[visible],
	);
	const notes = useMemo(() => {
		const notes = new Map<string, MapNote>();
		for (const { id, label, group, text, node } of visible) {
			const count = node.metadata.consolidation?.memberCount ?? 0;
			notes.set(id, {
				icon: group,
				id,
				label: count > 1 ? t`Combined from ${count} arguments` : label,
				phrase: text,
				tint: group === "claim" ? "mauve" : "lime",
			});
		}
		return notes;
	}, [visible]);
	const relations = useMemo(() => {
		const ids = new Set(nodes.map((n) => n.id));
		return graph.relations.filter(
			(r) => ids.has(r.source) && ids.has(r.target),
		);
	}, [nodes, graph.relations]);
	const checks = useMapFactCheck({
		onRefused,
		readOnly,
		resultId: graph.resultId,
	});
	const current =
		visible.find((item) => item.id === place.id) ??
		(place.mode === "slides" ? visible[0] : undefined);
	const check = current && factCheckFor(current.node, checks.states);
	const choose = (id: string, mode: ArgumentPlace["mode"] = place.mode) => {
		update({ id, mode }, place.mode === "slides" && mode === "slides");
		setPanel(mode === "map" ? "details" : null);
	};
	const citations = (groups: EvidenceGroup[]): Citation[] => {
		const rows = new Map<string, Citation>();
		for (const group of groups) {
			const id = keys?.get(group.conversationId);
			const conversation = conversations.find((c) => c.id === id);
			const label = conversation
				? t`Conversation ${conversation.number}`
				: t`Cited passage`;
			for (const text of group.quotes) {
				rows.set(label + text, {
					label,
					open: conversation
						? () =>
								openSources([conversation.id], "conversations", conversation.id)
						: undefined,
					text,
				});
			}
		}
		return [...rows.values()];
	};
	const status = check && (
		<Stack align="start" gap="xs" data-testid="argument-claim">
			<Text size="sm">
				{check.status === "done"
					? verdictLabel(deriveDisplayVerdict(check))
					: t`Claim`}
			</Text>
			{!checks.ready && checks.error ? (
				<ErrorNotice
					error={checks.error}
					onRetry={() => void checks.reload()}
				/>
			) : !checks.ready ? (
				<Loader size="xs" />
			) : (
				<ClaimCheck
					nodeId={current.node.id}
					canFactCheck={checks.ready && !readOnly}
					factCheck={check}
					onFactCheck={checks.run}
					onCancelFactCheck={checks.cancel}
				/>
			)}
		</Stack>
	);
	const branches = (item: ArgumentPiece): Branch[] => [
		...(item.detail.consolidation?.members.map((member) => ({
			citations: citations(member.evidence),
			id: member.revisionId,
			name: member.statement,
			tags: [t`Original argument`],
		})) ?? []),
		...relatedArguments(item, visible, graph.relations).map(
			({ item: peer, relation }) => ({
				citations: citations(peer.evidence),
				id: peer.id,
				name: peer.text,
				open: () => choose(peer.id, "slides"),
				tags: relation
					? [
							`${relation.source === item.id ? "→" : "←"} ${relationLabel(relation.type)}`,
							basisLabel(relation.basis),
						]
					: [t`From the same conversation`],
			}),
		),
	];
	const slide = current && place.mode === "slides" && (
		<Slide
			subject={{
				basis: status || current.label,
				branches: branches(current),
				citations: citations(current.evidence),
				id: current.id,
				name: current.text,
			}}
			neighbor={(id) => {
				const item = visible.find((p) => p.id === id);
				return item ? { branches: [], id, name: item.text } : null;
			}}
			settings={settings}
			order={visible.map((p) => p.id)}
			select={(id) => choose(id, "slides")}
			exit={() => choose(current.id, "map")}
		/>
	);
	const detail = current && (
		<Stack gap="md">
			<Text size="lg">{current.text}</Text>
			{status}
			<Citations citations={citations(current.evidence)} />
			<Button
				size="sm"
				color="gray"
				onClick={() => choose(current.id, "slides")}
			>{t`Open slides`}</Button>
		</Stack>
	);
	const results = (
		<Stack gap="md">
			<Group justify="space-between">
				<Text size="sm">{t`Arguments (${visible.length})`}</Text>
				{controls}
			</Group>
			<ul className={classes.results}>
				{visible.map((item) => (
					<li key={item.id}>
						<UnstyledButton
							className={classes.item}
							aria-current={item.id === current?.id || undefined}
							onClick={() => choose(item.id)}
						>
							<Text component="span" c="dimmed" size="xs">
								{item.label}
							</Text>
							{item.text}
						</UnstyledButton>
					</li>
				))}
			</ul>
		</Stack>
	);
	const stage = () => {
		if (!keys || !visible.length)
			return (
				<Stack h="100%" justify="center" align="center" p="lg">
					{!keys ? (
						<Loader size="sm" />
					) : all.length || sources ? (
						<Text role="status">{t`No matches`}</Text>
					) : (
						<>
							<Text role="status">{t`No arguments yet.`}</Text>
							{controls}
						</>
					)}
				</Stack>
			);
		if (slide) return slide;
		if (place.mode === "popcorn")
			return (
				<Popcorn
					source="arguments"
					settings={settings}
					items={visible}
					startId={current?.id}
					onSelect={(item) => choose(item.id, "slides")}
				/>
			);
		if (!nodes.length)
			return (
				<Stack h="100%" align="center" justify="center" p="lg">
					<Text size="sm">{t`These arguments have no map positions.`}</Text>
					<Button
						color="gray"
						onClick={() => setPanel("results")}
					>{t`Browse results`}</Button>
				</Stack>
			);
		return (
			<LocalStage
				index={index}
				notes={notes}
				colorBy="none"
				nodes={nodes}
				selected={current?.id ?? null}
				select={(id) => choose(id)}
				focus={(ids) => {
					update({ id: null, subset: ids });
					setPanel("results");
				}}
				analysis={{
					...(graph.serverBudgets ?? LEGACY_BUDGET_BOUNDS.defaults),
					canEdit: !readOnly,
					relations,
					resultId: graph.resultId,
					snapshotId: graph.snapshotId,
				}}
			/>
		);
	};
	return render({
		count: visible.length,
		detail,
		results,
		stage: stage(),
		tools: nodes.length < visible.length && (
			<Text
				size="xs"
				c="dimmed"
			>{t`${nodes.length} of ${visible.length} on map`}</Text>
		),
	});
}
