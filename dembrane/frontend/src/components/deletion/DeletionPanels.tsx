import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Divider,
	Group,
	Loader,
	NumberInput,
	Radio,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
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

/**
 * Said while the shorter window is typed, before it is saved: what is already deleted for
 * longer than that cannot come back.
 */
const ShorterWindow = ({
	days,
	mode,
}: {
	days: number;
	mode: "report" | "execute";
}) => (
	<Alert color="red" role="alert">
		{mode === "execute" ? (
			days === 0 ? (
				<Trans>
					A shorter window also applies to items that are already deleted. All
					of them will be permanently deleted within a day.
				</Trans>
			) : (
				<Plural
					value={days}
					one="A shorter window also applies to items that are already deleted. Those deleted more than # day ago will be permanently deleted within a day."
					other="A shorter window also applies to items that are already deleted. Those deleted more than # days ago will be permanently deleted within a day."
				/>
			)
		) : days === 0 ? (
			<Trans>
				A shorter window also applies to items that are already deleted. None of
				them can be restored.
			</Trans>
		) : (
			<Plural
				value={days}
				one="A shorter window also applies to items that are already deleted. Those deleted more than # day ago can no longer be restored."
				other="A shorter window also applies to items that are already deleted. Those deleted more than # days ago can no longer be restored."
			/>
		)}
	</Alert>
);

export const GraceSetting = ({ orgId }: { orgId: string }) => {
	const queryClient = useQueryClient();
	const { data } = useQuery({
		queryFn: () => deletionApi.orgSettings(orgId),
		queryKey: deletionKey({ orgId }, "settings"),
	});
	const [edited, setEdited] = useState<number | string | null>(null);
	const value = edited ?? data?.grace_days ?? "";
	const valid =
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= 0 &&
		value <= 30;
	const save = useMutation({
		mutationFn: (days: number) => deletionApi.setGraceDays(orgId, days),
		onError: (e: Error) => void notifyError(e),
		onSuccess: () => {
			toast.success(t`Saved`);
			setEdited(null);
			queryClient.invalidateQueries({ queryKey: ["v2", "deletion"] });
		},
	});
	if (!data) return null;
	return (
		<Stack gap="sm" maw={420}>
			<Title order={5}>
				<Trans>Time to restore</Trans>
			</Title>
			<NumberInput
				label={<Trans>Days before a deleted item is deleted permanently</Trans>}
				description={t`0 to 30. With 0 nothing can be restored.`}
				min={0}
				max={30}
				allowDecimal={false}
				allowNegative={false}
				clampBehavior="none"
				value={value}
				onChange={setEdited}
			/>
			{typeof value === "number" && valid && value < data.grace_days ? (
				<ShorterWindow days={value} mode={data.mode} />
			) : (
				<Text size="sm">
					<Trans>
						A change also applies to items that are already deleted.
					</Trans>
				</Text>
			)}
			<Group>
				<Button
					size="sm"
					disabled={!valid || value === data.grace_days}
					loading={save.isPending}
					onClick={() => save.mutate(value as number)}
				>
					<Trans>Save</Trans>
				</Button>
			</Group>
		</Stack>
	);
};

export const OrgDeletionPanel = ({ orgId }: { orgId: string }) => {
	const ready = useDeletionCatalog();
	if (!ready) return <Loader size="sm" />;
	return (
		<Stack gap={24}>
			<GraceSetting orgId={orgId} />
			<Divider />
			<DeletedItemsList scope={{ orgId }} />
			<Divider />
			<DeletionLog scope={{ orgId }} />
		</Stack>
	);
};
