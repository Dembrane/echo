import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Modal,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { ArticleIcon } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import { reportV2Keys } from "@/features/report-v2/api";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { bff } from "@/lib/bff";
import { errorCode } from "@/lib/errors/read";
import { pilotPath } from "../api";
import { projectHref } from "../paths";
import { resolveStep, type SavedView } from "../story";
import type { SavedViewsSession } from "../useSavedViews";

/** Counts are for the host to review. The server independently resolves the
 * pinned revision. Never send text, private annotations or client-picked ids. */
export function reportCoverage(snapshot: PilotSnapshot, steps: SavedView[]) {
	const ids = new Set<string>();
	const homes = new Set<string>();
	const skipped = new Set<string>();
	const blocked: number[] = [];
	for (const [i, step] of steps.entries()) {
		const resolved = resolveStep(step, snapshot);
		const { entity, selectedId } = resolved?.view ?? {};
		let usable = false;
		for (const point of resolved?.snapshot.points ?? []) {
			if (point.origin !== "receipt" || !point.verified) {
				skipped.add(point.id);
				continue;
			}
			ids.add(point.id);
			homes.add(point.conversationId);
			if (
				!selectedId ||
				selectedId === (entity === "points" ? point.id : point.conversationId)
			)
				usable = true;
		}
		if (!usable) blocked.push(i + 1);
	}
	return {
		approved: ids.size,
		blocked,
		conversations: homes.size,
		excluded: skipped.size,
	};
}

export function ReportDraft({
	projectId,
	snapshot,
	session,
}: {
	projectId: string;
	snapshot: PilotSnapshot;
	session: SavedViewsSession;
}) {
	const { workspaceId } = useParams();
	const navigate = useI18nNavigate();
	const client = useQueryClient();
	const [opened, setOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const busy = useRef(false);
	const [title, setTitle] = useState("");
	const [instructions, setInstructions] = useState("");
	const [failure, setFailure] = useState<string | null>(null);
	const { saved, dirty, story } = session;
	const { approved, conversations, excluded, blocked } = useMemo(
		() => reportCoverage(snapshot, story.steps),
		[snapshot, story.steps],
	);
	const canBuild = approved >= 3 && !blocked.length;
	const start = async () => {
		if (busy.current || !canBuild) return;
		busy.current = true;
		setSaving(true);
		setFailure(null);
		try {
			const revision = dirty || !saved ? await session.save(title) : saved;
			if (!revision) return;
			const result = await bff.post<{ id: number }>(
				`${pilotPath(projectId)}/stories/${revision.id}/report`,
				{
					excluded,
					instructions: instructions.trim(),
					version: revision.version,
				},
			);
			await client.invalidateQueries({ queryKey: reportV2Keys.all(projectId) });
			navigate(
				`${projectHref(projectId, workspaceId)}/report/map?version=${result.id}`,
			);
		} catch (e) {
			setFailure(
				errorCode(e) === "report.already_generating"
					? t`A report is already being prepared. You can open it in the library.`
					: errorCode(e) === "map.selection_other_snapshot"
						? t`A source changed. Check the views before trying again.`
						: t`Could not start the report. Your saved views are still here.`,
			);
		} finally {
			busy.current = false;
			setSaving(false);
		}
	};
	const points = plural(approved, {
		one: "# verified key point",
		other: "# verified key points",
	});
	const sources = plural(conversations, {
		one: "# conversation",
		other: "# conversations",
	});
	const missing = blocked.join(", ");
	return (
		<>
			<Button
				size="sm"
				leftSection={<ArticleIcon size={17} aria-hidden />}
				onClick={() => {
					setFailure(null);
					session.dismiss();
					setTitle(saved?.title ?? "");
					setOpen(true);
				}}
			>
				<Trans>Build a report</Trans>
			</Button>
			<Modal
				opened={opened}
				onClose={() => {
					if (!saving) setOpen(false);
				}}
				title={t`Build a report`}
				centered
			>
				<form
					className="ph-no-capture"
					onSubmit={(event) => {
						event.preventDefault();
						void start();
					}}
				>
					<Stack gap="md">
						<Stack gap={4}>
							<Text>{t`${points} from ${sources}`}</Text>
							{excluded > 0 && (
								<Text size="sm">
									{plural(excluded, {
										one: "# live point will be left out.",
										other: "# live points will be left out.",
									})}
								</Text>
							)}
							{blocked.length > 0 ? (
								<Text
									role="alert"
									size="sm"
								>{t`Check the following views before creating a report. Their sources have changed or need verification. ${missing}`}</Text>
							) : approved < 3 ? (
								<Text size="sm">
									<Trans>
										Add views with at least three different verified key points.
									</Trans>
								</Text>
							) : (
								<Text size="sm" c="dimmed">
									<Trans>
										dembrane will explain each view in order. Transcripts and
										speaker notes stay private. Review the draft before
										publishing.
									</Trans>
								</Text>
							)}
						</Stack>
						{canBuild && (
							<>
								{!saved && (
									<TextInput
										label={t`Sequence name`}
										value={title}
										onChange={(e) => setTitle(e.currentTarget.value)}
										maxLength={160}
										required
										data-autofocus
									/>
								)}
								<Textarea
									label={t`What should the report explain?`}
									placeholder={t`Optional`}
									autosize
									minRows={2}
									maxRows={6}
									value={instructions}
									maxLength={1600}
									onChange={(e) => setInstructions(e.currentTarget.value)}
								/>
							</>
						)}
						{(failure || session.failure) && (
							<Text role="alert" size="sm">
								{failure ??
									(session.failure === "conflict"
										? t`A newer version exists. Save your changes as a copy or open the latest version in the library.`
										: t`Could not save your views. Your changes are still here.`)}
							</Text>
						)}
						<Group justify="flex-end">
							<Button
								variant="subtle"
								color="gray"
								disabled={saving}
								onClick={() => setOpen(false)}
							>{t`Back`}</Button>
							{canBuild && (
								<Button
									type="submit"
									disabled={!saved && !title.trim()}
									loading={saving}
								>
									{dirty || !saved ? t`Save and create draft` : t`Create draft`}
								</Button>
							)}
						</Group>
					</Stack>
				</form>
			</Modal>
		</>
	);
}
