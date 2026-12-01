import { plural, t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	MultiSelect,
	Stack,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import { DatePickerInput } from "@mantine/dates";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { type BulkFilters, deletionApi, deletionKey } from "./api";
import { DeleteReportsChoice } from "./DeletionNotice";

/**
 * Deletes every conversation the filters match: count first, then type the count. The
 * count and the confirmation sit under the button that asked for them.
 */
export const BulkDelete = ({ workspaceId }: { workspaceId: string }) => {
	const queryClient = useQueryClient();
	const [projectIds, setProjectIds] = useState<string[]>([]);
	const [tagIds, setTagIds] = useState<string[]>([]);
	const [endedBefore, setEndedBefore] = useState<Date | null>(null);
	const [typed, setTyped] = useState("");
	const [deleteReports, setDeleteReports] = useState(false);

	const options = useQuery({
		queryFn: () => deletionApi.bulkOptions(workspaceId),
		queryKey: deletionKey({ workspaceId }, "bulk-options"),
	});
	const filters: BulkFilters = {
		ended_before: endedBefore?.toISOString() ?? null,
		project_ids: projectIds,
		tag_ids: tagIds,
	};
	const empty = !projectIds.length && !tagIds.length && !endedBefore;
	const preview = useMutation({
		mutationFn: () => deletionApi.bulkPreview(workspaceId, filters),
	});
	const remove = useMutation({
		mutationFn: (count: number) =>
			deletionApi.bulk(workspaceId, {
				...filters,
				confirm_count: count,
				delete_reports: deleteReports,
			}),
		onError: () => {
			// The selection moved under the person: count again before they retype.
			setTyped("");
			preview.mutate();
		},
		onSuccess: ({ deleted }) => {
			toast.success(
				plural(deleted, {
					one: "# conversation deleted",
					other: "# conversations deleted",
				}),
			);
			reset();
			queryClient.invalidateQueries();
		},
	});
	function reset() {
		setTyped("");
		setDeleteReports(false);
		preview.reset();
	}
	const count = preview.data?.conversations;
	const projectName = new Map(
		options.data?.projects.map((p) => [p.id, p.name || p.id]),
	);
	const tags = (options.data?.tags ?? []).filter(
		(tag) => !projectIds.length || projectIds.includes(tag.project_id),
	);

	return (
		<Stack gap="sm" maw={480} data-testid="bulk-delete">
			<Stack gap={4}>
				<Title order={5}>
					<Trans>Delete conversations in bulk</Trans>
				</Title>
				<Text size="sm">
					<Trans>Only conversations that match every filter are deleted.</Trans>
				</Text>
			</Stack>
			<MultiSelect
				label={<Trans>Projects</Trans>}
				data={(options.data?.projects ?? []).map((p) => ({
					label: p.name || p.id,
					value: p.id,
				}))}
				value={projectIds}
				onChange={(value) => {
					setProjectIds(value);
					setTagIds([]);
					reset();
				}}
				searchable
				clearable
			/>
			<MultiSelect
				label={<Trans>Tags</Trans>}
				data={tags.map((tag) => ({
					label: `${tag.text || tag.id} (${projectName.get(tag.project_id) ?? ""})`,
					value: tag.id,
				}))}
				value={tagIds}
				onChange={(value) => {
					setTagIds(value);
					reset();
				}}
				searchable
				clearable
			/>
			<DatePickerInput
				label={<Trans>Conversation ended before</Trans>}
				value={endedBefore}
				onChange={(value) => {
					setEndedBefore(value);
					reset();
				}}
				maxDate={new Date()}
				clearable
			/>
			<Group>
				<Button
					variant="outline"
					size="sm"
					disabled={empty}
					loading={preview.isPending}
					onClick={() => {
						setTyped("");
						preview.mutate();
					}}
				>
					<Trans>Count conversations</Trans>
				</Button>
			</Group>
			{(preview.error || remove.error) && (
				<ErrorNotice
					error={remove.error ?? preview.error}
					title={t`Could not delete conversations`}
				/>
			)}
			{count !== undefined && (
				<Stack gap="sm" data-testid="bulk-delete-result">
					<Text size="sm">
						<Plural
							value={count}
							_0="No conversation matches."
							one="# conversation matches."
							other="# conversations match."
						/>
					</Text>
					{count > 0 && (
						<>
							<DeleteReportsChoice
								many
								workspaceId={workspaceId}
								checked={deleteReports}
								onChange={setDeleteReports}
							/>
							<TextInput
								label={<Trans>Type {count} to confirm</Trans>}
								value={typed}
								inputMode="numeric"
								onChange={(e) => setTyped(e.currentTarget.value)}
							/>
							<Group>
								<Button
									variant="filled"
									color="red"
									size="sm"
									disabled={typed.trim() !== String(count)}
									loading={remove.isPending}
									onClick={() => remove.mutate(count)}
								>
									<Plural
										value={count}
										one="Delete # conversation"
										other="Delete # conversations"
									/>
								</Button>
							</Group>
						</>
					)}
				</Stack>
			)}
		</Stack>
	);
};
