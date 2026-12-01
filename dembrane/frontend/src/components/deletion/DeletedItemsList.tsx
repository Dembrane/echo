import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { type DeletedItem, deletionApi, deletionKey, type Scope } from "./api";
import { formatDate, TypeName } from "./format";

/** Recently deleted items of a workspace, or an organisation's deleted workspaces. */
export const DeletedItemsList = ({ scope }: { scope: Scope }) => {
	const queryClient = useQueryClient();
	const [page, setPage] = useState(1);
	const [destroying, setDestroying] = useState<DeletedItem | null>(null);
	const { data, error, isLoading } = useQuery({
		queryFn: async () => {
			if ("workspaceId" in scope)
				return deletionApi.recentlyDeleted(scope.workspaceId, page);
			const found = await deletionApi.deletedWorkspaces(scope.orgId);
			return {
				...found,
				page: 1,
				page_size: found.items.length || 1,
				total: found.items.length,
			};
		},
		queryKey: deletionKey(scope, "recently-deleted", page),
		// A running deletion finishes on its own; look again until it has.
		refetchInterval: (q) =>
			q.state.data?.items.some((i) => i.destroying) ? 5000 : false,
	});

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
		mutationFn: (item: DeletedItem) => deletionApi.destroy(scope, item),
		onError: (e: Error) => void notifyError(e),
		onSettled: () => setDestroying(null),
		onSuccess: () => {
			toast.success(t`Permanent deletion started`);
			queryClient.invalidateQueries({ queryKey: ["v2", "deletion"] });
		},
	});

	const pages = data ? Math.ceil(data.total / data.page_size) : 0;
	const name = destroying?.name || destroying?.id;
	const backupDays = data?.backup_retention_days ?? 0;
	// One undo per bulk delete, on its first row of the page.
	const undoRows = new Map<string, string>();
	for (const item of data?.items ?? [])
		if (item.batch_id && !item.destroying && !undoRows.has(item.batch_id))
			undoRows.set(item.batch_id, item.id);

	return (
		<Stack gap="sm" data-testid="recently-deleted">
			<Stack gap={4}>
				<Title order={5}>
					{"orgId" in scope ? (
						<Trans>Deleted workspaces</Trans>
					) : (
						<Trans>Recently deleted</Trans>
					)}
				</Title>
				{data?.mode === "report" && (
					<Text size="sm">
						<Trans>
							Permanent deletion is not switched on yet. Deleted items are kept.
						</Trans>
					</Text>
				)}
			</Stack>
			{isLoading && <Loader size="sm" />}
			{error && (
				<ErrorNotice error={error} title={t`Could not load deleted items`} />
			)}
			{data && data.items.length === 0 && (
				<Text size="sm">
					<Trans>Nothing to restore.</Trans>
				</Text>
			)}
			{data?.items.map((item) => (
				<Paper withBorder p="sm" key={item.id} data-testid="deleted-item">
					<Group justify="space-between" align="center" gap="sm">
						<Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
							<Group gap="xs" wrap="nowrap">
								<Text size="sm" truncate>
									{item.name || item.id}
								</Text>
								<Badge size="xs" variant="light" color="gray">
									<TypeName type={item.type} />
								</Badge>
							</Group>
							<ItemDates item={item} />
						</Stack>
						{!item.destroying && (
							<Group gap="xs">
								{item.batch_id && undoRows.get(item.batch_id) === item.id && (
									<Button
										size="xs"
										variant="subtle"
										onClick={() => restoreBatch.mutate(item.batch_id as string)}
										loading={restoreBatch.isPending}
									>
										<Trans>Undo bulk delete</Trans>
									</Button>
								)}
								<Button
									size="xs"
									variant="outline"
									onClick={() => restore.mutate(item)}
									loading={
										restore.isPending && restore.variables?.id === item.id
									}
								>
									<Trans>Restore</Trans>
								</Button>
								{data.mode === "execute" && (
									<Button
										size="xs"
										variant="subtle"
										color="red"
										onClick={() => setDestroying(item)}
									>
										<Trans>Delete permanently</Trans>
									</Button>
								)}
							</Group>
						)}
					</Group>
				</Paper>
			))}
			{pages > 1 && (
				<Pagination total={pages} value={page} onChange={setPage} />
			)}
			<ConfirmModal
				opened={destroying !== null}
				onClose={() => setDestroying(null)}
				title={t`Delete permanently`}
				message={
					destroying?.type === "conversation" ? (
						<Trans>
							{name} and the reports and analysis made from it will be deleted
							for good. This cannot be undone.
						</Trans>
					) : (
						<Trans>
							{name} and everything in it will be deleted for good. This cannot
							be undone.
						</Trans>
					)
				}
				detail={
					<Text size="sm">
						<Plural
							value={backupDays}
							one="Copies in backups expire # day later."
							other="Copies in backups expire # days later."
						/>
					</Text>
				}
				confirmLabel={<Trans>Delete permanently</Trans>}
				confirmColor="red"
				loading={destroy.isPending}
				onConfirm={() => destroying && destroy.mutate(destroying)}
				data-testid="destroy-now-modal"
			/>
		</Stack>
	);
};

const ItemDates = ({ item }: { item: DeletedItem }) => {
	const deletedOn = formatDate(item.deleted_at);
	const deletedBy = item.deleted_by_name;
	const until = formatDate(item.destroy_after);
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
				) : (
					<Trans>Can be restored until {until}</Trans>
				)}
			</Text>
		</>
	);
};
