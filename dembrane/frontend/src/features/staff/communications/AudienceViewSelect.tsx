import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Select, Stack, Text } from "@mantine/core";
import { useStaffTableAccess } from "@/features/staff/shell/useStaffGrant";
import { STAFF_TABLE_KEYS } from "@/features/staff/shell/workflowTables";
import { useSavedViews } from "@/features/staff/views/api";

// Both pickers read the same records as the organisation directory. A table's
// navigation ID and the record key used by the API are different.
const key = STAFF_TABLE_KEYS.organisations[0];

export function useAudienceViews(enabled: boolean, value: string | null) {
	const { read } = useStaffTableAccess(key);
	const query = useSavedViews(key, enabled && read);
	const records = enabled && read && !query.isError ? (query.data ?? []) : [];
	return {
		available: records.some((item) => item.id === value),
		failed: enabled && read && query.isError,
		options: records.map((item) => ({ label: item.name, value: item.id })),
		pending: enabled && read && query.isLoading,
		read,
		retry: query.refetch,
		value,
	};
}

export function AudienceViewSelect({
	source,
	onChange,
	disabled,
	optional,
	frozen,
}: {
	source: ReturnType<typeof useAudienceViews>;
	onChange: (id: string | null) => void;
	disabled?: boolean;
	optional?: boolean;
	frozen?: boolean;
}) {
	const unavailable = Boolean(
		source.value && !source.available && !source.pending,
	);
	return (
		<Stack gap={4}>
			<Select
				label={optional ? t`Saved view (optional)` : t`Saved organisation view`}
				clearable
				placeholder={
					source.pending
						? t`Loading views…`
						: !source.read
							? t`Saved view requires account access`
							: unavailable
								? t`Saved view unavailable`
								: !source.options.length
									? t`No saved organisation views`
									: t`Select a saved view`
				}
				disabled={disabled || !source.read || source.pending || source.failed}
				value={source.available ? source.value : null}
				onChange={onChange}
				data={source.options}
			/>
			{source.failed && (
				<Button variant="subtle" size="xs" onClick={() => void source.retry()}>
					<Trans>Retry loading saved views</Trans>
				</Button>
			)}
			{optional && unavailable && (
				<Button variant="subtle" size="xs" onClick={() => onChange(null)}>
					<Trans>Use filter rules instead</Trans>
				</Button>
			)}
			{frozen && (
				<Text size="xs" c="dimmed">
					<Trans>
						The estimate uses the rules saved for approval. Editing the campaign
						reapplies the current view.
					</Trans>
				</Text>
			)}
		</Stack>
	);
}
