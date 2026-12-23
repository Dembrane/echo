import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Badge,
	Button,
	Group,
	Loader,
	Pagination,
	Paper,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Section, sectionClasses } from "@/components/common/SectionLayout";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { RiskyDialog } from "@/components/risky/RiskyDialog";
import { useRisky } from "@/components/risky/useRisky";
import { formatTimestamp } from "@/lib/formatDate";
import { type DeletedItem, deletionApi, type Scope, scopePath } from "./api";
import { TypeName } from "./format";
import { RestoreItem } from "./RestoreItem";
import { useRecentlyDeleted } from "./useRecentlyDeleted";

/** Recently deleted items of a workspace, or an organisation's deleted workspaces. */
export const DeletedItemsList = ({ scope }: { scope: Scope }) => {
	const queryClient = useQueryClient();
	const risky = useRisky(`deleted:${scopePath(scope)}`);
	const [page, setPage] = useState(risky.risk?.page ?? 1);
	const { data, error, isLoading } = useRecentlyDeleted(scope, page);
	const destroying =
		data?.items.find((item) => item.id === risky.risk?.id) ?? null;
	// An organisation's are in its Security and privacy area, each with its time left.
	const organisation = "orgId" in scope;

	const refresh = () => {
		// What was restored comes back in the lists it was removed from.
		queryClient.invalidateQueries();
	};
	const restore = useMutation({
		mutationFn: (item: DeletedItem) => deletionApi.restore(scope, item),
		onError: (e: Error) => void notifyError(e),
		onSuccess: () => {
			toast.success(t`Restored`);
			refresh();
		},
	});
	const restoreBatch = useMutation({
		mutationFn: (batchId: string) =>
			deletionApi.restoreBatch(
				(scope as { workspaceId: string }).workspaceId,
				batchId,
			),
		onError: (e: Error) => void notifyError(e),
		onSuccess: () => {
			toast.success(t`Bulk delete undone`);
			refresh();
		},
	});
	const destroy = useMutation({
		// The dialog shows why in place.
		meta: { errorToast: false },
		mutationFn: ({ item, typed }: { item: DeletedItem; typed: string }) =>
			deletionApi.destroy(scope, item, typed),
		onSuccess: () => {
			risky.close();
			toast.success(t`Permanent deletion started`);
			queryClient.invalidateQueries({ queryKey: ["v2", "deletion"] });
		},
	});

	const pages = data ? Math.ceil(data.total / data.page_size) : 0;
	// Typed to confirm: the name as the list shows it (the server reads it the same way).
	const name = destroying?.name?.trim() || destroying?.id || "";
	// One undo per bulk delete, on its first row of the page.
	const undoRows = new Map<string, string>();
	for (const item of data?.items ?? [])
		if (item.batch_id && !item.destroying && !undoRows.has(item.batch_id))
			undoRows.set(item.batch_id, item.id);

	const buttonSize = organisation ? "sm" : "xs";
	const itemActions = (item: DeletedItem, mode: "report" | "execute") =>
		!item.destroying && (
			<Group gap="xs">
				{item.batch_id && undoRows.get(item.batch_id) === item.id && (
					<Button
						size={buttonSize}
						variant="subtle"
						onClick={() => restoreBatch.mutate(item.batch_id as string)}
						loading={restoreBatch.isPending}
					>
						<Trans>Undo bulk delete</Trans>
					</Button>
				)}
				<Button
					size={buttonSize}
					variant="outline"
					onClick={() => restore.mutate(item)}
					loading={restore.isPending && restore.variables?.id === item.id}
				>
					<Trans>Restore</Trans>
				</Button>
				{mode === "execute" && (
					<Button
						size={buttonSize}
						variant="subtle"
						color="red"
						onClick={() => {
							destroy.reset();
							risky.ask("destroy", item.id, page);
						}}
					>
						<Trans>Delete permanently</Trans>
					</Button>
				)}
			</Group>
		);

	const state = (
		<>
			{data?.mode === "report" && (
				<Text size="sm">
					<Trans>
						Deleted items are kept until permanent deletion is switched on.
					</Trans>
				</Text>
			)}
			{isLoading && <Loader size="sm" />}
			{error && (
				<ErrorNotice error={error} title={t`Could not load deleted items`} />
			)}
			{data && data.items.length === 0 && (
				<Text size="sm">
					<Trans>Nothing to restore.</Trans>
				</Text>
			)}
		</>
	);

	const list = organisation ? (
		data &&
		data.items.length > 0 && (
			<div className={sectionClasses.rows}>
				{data.items.map((item) => (
					<RestoreItem
						key={item.id}
						item={item}
						actions={itemActions(item, data.mode)}
					/>
				))}
			</div>
		)
	) : (
		<>
			{data?.items.map((item) => (
				<Paper withBorder p="sm" key={item.id} data-testid="deleted-item">
					<Group justify="space-between" align="center" gap="sm">
						{/* The buttons go below once the name and dates need the width. */}
						<Stack gap={2} style={{ flex: "1 1 16rem", minWidth: 0 }}>
							<Group gap="xs">
								<Text size="sm" style={{ overflowWrap: "anywhere" }}>
									{item.name || item.id}
								</Text>
								<Badge size="xs" variant="light" color="gray">
									<TypeName type={item.type} />
								</Badge>
							</Group>
							<ItemDates item={item} />
						</Stack>
						{itemActions(item, data.mode)}
					</Group>
				</Paper>
			))}
			{pages > 1 && (
				<Pagination total={pages} value={page} onChange={setPage} />
			)}
		</>
	);

	const confirm = destroying && (
		<RiskyDialog
			risky={risky}
			title={t`Delete permanently`}
			word={name}
			confirmLabel={<Trans>Delete permanently</Trans>}
			onConfirm={(typed) => destroy.mutate({ item: destroying, typed })}
			pending={destroy.isPending}
			error={destroy.error}
		>
			<Text size="sm">
				<WhatGoes item={destroying} name={name} />
			</Text>
		</RiskyDialog>
	);

	if (organisation)
		return (
			<Section
				title={<Trans>Deleted workspaces</Trans>}
				data-testid="recently-deleted"
			>
				{state}
				{list}
				{confirm}
			</Section>
		);

	return (
		<Stack gap="sm" data-testid="recently-deleted">
			<Title order={5}>
				<Trans>Recently deleted</Trans>
			</Title>
			{state}
			{list}
			{confirm}
		</Stack>
	);
};

/** What deleting the item for good takes with it. */
const WhatGoes = ({ item, name }: { item: DeletedItem; name: string }) => {
	if (item.type === "conversation")
		return (
			<>
				<Trans>
					{name} will be deleted for good, with its audio and transcript.
				</Trans>
				{item.with_reports && (
					<>
						{" "}
						<Trans>Reports that used it are deleted too.</Trans>
					</>
				)}
			</>
		);
	if (!item.contents)
		return (
			<Trans>
				{name} and everything in it will be deleted for good. This cannot be
				undone.
			</Trans>
		);
	const items = contentsText(item.contents);
	return (
		<Trans>
			{name} and everything in it will be deleted for good: {items}.
		</Trans>
	);
};

/** The numbers inside a workspace, or inside a project, which holds no projects. */
const contentsText = ({
	projects,
	conversations,
	reports,
}: NonNullable<DeletedItem["contents"]>) =>
	projects === undefined
		? t`${plural(conversations, { one: "# conversation", other: "# conversations" })} and ${plural(reports, { one: "# report", other: "# reports" })}`
		: t`${plural(projects, { one: "# project", other: "# projects" })}, ${plural(conversations, { one: "# conversation", other: "# conversations" })} and ${plural(reports, { one: "# report", other: "# reports" })}`;

const ItemDates = ({ item }: { item: DeletedItem }) => {
	const deletedOn = formatTimestamp(item.deleted_at, "short");
	const deletedBy = item.deleted_by_name;
	const until =
		item.destroy_after && formatTimestamp(item.destroy_after, "short");
	return (
		<>
			<Text size="xs">
				{item.project_name && `${item.project_name} · `}
				{deletedBy ? (
					<Trans>
						Deleted {deletedOn} by {deletedBy}
					</Trans>
				) : (
					<Trans>Deleted {deletedOn}</Trans>
				)}
			</Text>
			<Text size="xs">
				{item.destroying ? (
					<Trans>Being deleted permanently</Trans>
				) : until ? (
					<Trans>Can be restored until {until}</Trans>
				) : (
					<Trans>No time limit</Trans>
				)}
			</Text>
		</>
	);
};
