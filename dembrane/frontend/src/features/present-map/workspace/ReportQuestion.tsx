import { t } from "@lingui/core/macro";
import { Button, Group, Text } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useProjectAsk } from "@/features/ask/ProjectAsk";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import type { ReportSurface } from "@/features/report-v2/types";
import { bff } from "@/lib/bff";
import { pilotPath } from "../api";
import { programSelection } from "../presentation/sequence";
import { reportSelection } from "./selection";

/** A group can contain points and their conversations. Resolve the visible
 * points once, without borrowing an unrelated selection from the story. */
export function ReportGroupQuestion({
	projectId,
	index,
	group,
	visible,
}: {
	projectId: string;
	index: ReportSurface["index"];
	group: string[];
	visible: ReadonlySet<string> | null;
}) {
	const ask = useProjectAsk();
	if (!ask.enabled || !index.isHost) return null;
	const included = programSelection(index, visible, group);
	const ids = new Set(
		[...(included ?? [])].filter((id) => index.popcorns.has(id)),
	);
	if (!ids.size) return null;
	return (
		<SelectionButton
			key={`${projectId}:${[...ids].join(".")}`}
			projectId={projectId}
			index={index}
			ids={ids}
			subject={null}
			compact
		/>
	);
}

/** A private host action. Resolving the attached conversations requires a
 * deliberate click and never starts a chat or sends the report text. */
export function ReportQuestion({
	projectId,
	surface,
	slide,
}: {
	projectId: string;
	surface: ReportSurface;
	slide?: { entity: "points" | "conversations"; id: string };
}) {
	const ask = useProjectAsk();
	const {
		index,
		state: { selection },
		matches,
	} = surface;
	if (!ask.enabled || !index.isHost || (!slide && (!ask.host || !ask.opened)))
		return null;
	const subject =
		slide ??
		(selection.type === "popcorn" || selection.type === "conversation"
			? {
					entity:
						selection.type === "popcorn"
							? ("points" as const)
							: ("conversations" as const),
					id: selection.id,
				}
			: null);
	const single = subject?.entity === "points";
	const selected = subject
		? single
			? [subject.id]
			: (index.conversationMembers.get(subject.id) ?? [])
		: selection.type === "theme"
			? (index.themeMembers.get(selection.id)?.popcorns ?? [])
			: selection.type === "kind"
				? (index.kindMembers.get(selection.id) ?? [])
				: matches
					? [...matches].filter((id) => index.popcorns.has(id))
					: [];
	const ids = new Set(
		matches && !single ? selected.filter((id) => matches.has(id)) : selected,
	);
	if (!ids.size) return null;
	const label = subject
		? single
			? index.popcorns.get(subject.id)?.phrase
			: index.conversations.get(subject.id)?.title
		: null;
	const action = (
		<SelectionButton
			key={`${projectId}:${[...ids].join(".")}`}
			projectId={projectId}
			index={index}
			ids={ids}
			subject={subject}
			label={slide ? undefined : label || t`Map selection`}
		/>
	);
	return slide ? action : ask.host && createPortal(action, ask.host);
}

function SelectionButton({
	projectId,
	index,
	ids,
	subject,
	label,
	compact,
}: {
	projectId: string;
	index: ReportSurface["index"];
	ids: Set<string>;
	subject: { entity: "points" | "conversations"; id: string } | null;
	label?: string;
	compact?: boolean;
}) {
	const ask = useProjectAsk();
	const pending = useRef<AbortController | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	useEffect(() => () => pending.current?.abort(), []);
	const attach = async () => {
		if (pending.current) return;
		const request = new AbortController();
		pending.current = request;
		setBusy(true);
		setError("");
		try {
			const snapshot = await bff.get<PilotSnapshot>(
				`${pilotPath(projectId)}/host`,
				undefined,
				{ cache: "no-store", signal: request.signal },
			);
			if (request.signal.aborted) return;
			const selection = reportSelection(index, snapshot, ids, {
				entity: subject?.entity ?? "points",
				selectedId: subject?.id ?? null,
			});
			if (selection) ask.prepare(selection);
			else
				setError(t`The Map selection changed. Select it again before sending.`);
		} catch {
			if (!request.signal.aborted)
				setError(
					t`Could not add the Map selection. Your message has not been sent.`,
				);
		} finally {
			pending.current = null;
			if (!request.signal.aborted) setBusy(false);
		}
	};
	return (
		<Group align="start" gap="xs" className="ph-no-capture">
			{label && (
				<Text size="sm" lineClamp={2} style={{ flex: 1 }} dir="auto">
					{label}
				</Text>
			)}
			<Button
				size={label || compact ? "xs" : "sm"}
				variant="subtle"
				color="gray"
				loading={busy}
				onClick={attach}
			>
				{label ? t`Use selection` : t`Ask about this`}
			</Button>
			{error && (
				<Text size="sm" role="alert">
					{error}
				</Text>
			)}
		</Group>
	);
}
