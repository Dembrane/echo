import { plural, t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Button,
	Divider,
	Group,
	Loader,
	NumberInput,
	Radio,
	Skeleton,
	Stack,
	Text,
} from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Section } from "@/components/common/SectionLayout";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { RiskyDialog } from "@/components/risky/RiskyDialog";
import { useRisky } from "@/components/risky/useRisky";
import {
	deletionApi,
	deletionKey,
	type MetadataMode,
	useWorkspaceDeletionSettings,
} from "./api";
import { BulkDelete } from "./BulkDelete";
import { DeletedItemsList } from "./DeletedItemsList";
import { DeletionLog } from "./DeletionLog";
import { useDeletionCatalog } from "./i18n";

const MetadataSetting = ({
	workspaceId,
	canEdit,
}: {
	workspaceId: string;
	canEdit: boolean;
}) => {
	const queryClient = useQueryClient();
	const { data } = useWorkspaceDeletionSettings(workspaceId);
	const save = useMutation({
		mutationFn: (mode: MetadataMode) =>
			deletionApi.setMetadataMode(workspaceId, mode),
		onError: (e: Error) => void notifyError(e),
		onSuccess: () => {
			toast.success(t`Saved`);
			queryClient.invalidateQueries({
				queryKey: deletionKey({ workspaceId }, "settings"),
			});
		},
	});
	if (!data) return null;
	return (
		<Radio.Group
			label={<Trans>What the deletion log keeps</Trans>}
			value={data.metadata_on_destruction}
			onChange={(v) => save.mutate(v as MetadataMode)}
		>
			<Stack gap="xs" mt="xs">
				<Radio
					value="delete"
					disabled={!canEdit}
					label={t`Only ID, type, dates and who deleted it`}
				/>
				<Radio
					value="anonymise"
					disabled={!canEdit}
					label={t`Also creation date, length, language and project ID`}
				/>
				<Radio
					value="keep"
					disabled={!canEdit}
					label={t`Also the title, which can contain a name`}
				/>
			</Stack>
		</Radio.Group>
	);
};

export const WorkspaceDeletionPanel = ({
	workspaceId,
	canEditSettings,
}: {
	workspaceId: string;
	canEditSettings: boolean;
}) => {
	const ready = useDeletionCatalog();
	if (!ready) return <Loader size="sm" />;
	return (
		<Stack gap={24}>
			<DeletedItemsList scope={{ workspaceId }} />
			<Divider />
			<BulkDelete workspaceId={workspaceId} />
			<Divider />
			<MetadataSetting workspaceId={workspaceId} canEdit={canEditSettings} />
			<Divider />
			<DeletionLog scope={{ workspaceId }} />
		</Stack>
	);
};

/** What a shorter time to restore ends: how many deleted items, older than what. */
const Destroyed = ({ items, days }: { items: number; days: number }) => {
	if (days === 0)
		return (
			<Plural
				value={items}
				one="# deleted item can no longer be restored."
				other="# deleted items can no longer be restored."
			/>
		);
	const age = plural(days, { one: "# day", other: "# days" });
	return (
		<Plural
			value={items}
			one={`# deleted item older than ${age} can no longer be restored.`}
			other={`# deleted items older than ${age} can no longer be restored.`}
		/>
	);
};

export const GraceSetting = ({ orgId }: { orgId: string }) => {
	const queryClient = useQueryClient();
	const { data } = useQuery({
		queryFn: () => deletionApi.orgSettings(orgId),
		queryKey: deletionKey({ orgId }, "settings"),
	});
	const risky = useRisky(`grace:${orgId}`);
	const shortening = risky.risk ? Number(risky.risk.id) : null;
	const preview = useQuery({
		enabled: shortening !== null,
		gcTime: 0,
		meta: { errorToast: false },
		queryFn: () => deletionApi.gracePreview(orgId, shortening as number),
		queryKey: deletionKey({ orgId }, "grace-preview", shortening),
		staleTime: 0,
	});
	const [edited, setEdited] = useState<number | string | null>(null);
	// Back from logging in again, the field still holds what was asked for.
	const value = edited ?? shortening ?? data?.grace_days ?? "";
	const valid =
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= 0 &&
		value <= 30;
	const save = useMutation({
		// The dialog shows its failure in place; the one-step save toasts it.
		meta: { errorToast: false },
		mutationFn: ({ days, confirm }: { days: number; confirm?: string }) =>
			deletionApi.setGraceDays(orgId, days, confirm),
		onError: (e: Error, { confirm }) => {
			if (confirm === undefined) void notifyError(e);
		},
		onSuccess: () => {
			risky.close();
			toast.success(t`Saved`);
			setEdited(null);
			queryClient.invalidateQueries({ queryKey: ["v2", "deletion"] });
		},
	});
	if (!data) return null;
	const submit = () => {
		const days = value as number;
		save.reset();
		if (days < data.grace_days) risky.ask("shorten", String(days));
		else save.mutate({ days });
	};
	return (
		<Section title={<Trans>Time to restore</Trans>}>
			<NumberInput
				label={<Trans>Days before a deleted item is deleted permanently</Trans>}
				description={t`0 to 30 days.`}
				min={0}
				max={30}
				allowDecimal={false}
				allowNegative={false}
				hideControls
				clampBehavior="none"
				value={value}
				onChange={setEdited}
				styles={{ wrapper: { width: 120 } }}
			/>
			{data.mode === "report" && (
				<Text size="sm">
					<Trans>
						Permanent deletion is not switched on yet: everything deleted can
						still be restored.
					</Trans>
				</Text>
			)}
			<Group>
				<Button
					variant="filled"
					disabled={!valid || value === data.grace_days}
					loading={save.isPending}
					onClick={submit}
				>
					<Trans>Save</Trans>
				</Button>
			</Group>
			{shortening !== null && (
				<RiskyDialog
					risky={risky}
					title={t`Shorten the time to restore?`}
					word={preview.data?.confirm_word ?? null}
					confirmLabel={<Trans>Shorten time to restore</Trans>}
					onConfirm={(confirm) => save.mutate({ confirm, days: shortening })}
					pending={save.isPending}
					error={preview.error ?? save.error}
				>
					{preview.data ? (
						<Text size="sm">
							{data.mode === "report" ? (
								<Trans>
									Nothing is lost now. This applies once permanent deletion is
									switched on.
								</Trans>
							) : (
								<Destroyed items={preview.data.items} days={shortening} />
							)}
						</Text>
					) : (
						<Skeleton height={20} />
					)}
				</RiskyDialog>
			)}
		</Section>
	);
};

/** Security and privacy > Deleted data: what can come back, the setting, then the log. */
export const OrgDeletionPanel = ({ orgId }: { orgId: string }) => {
	const ready = useDeletionCatalog();
	if (!ready) return <Loader size="sm" />;
	return (
		<div>
			<DeletedItemsList scope={{ orgId }} />
			<GraceSetting orgId={orgId} />
			<DeletionLog scope={{ orgId }} />
		</div>
	);
};
