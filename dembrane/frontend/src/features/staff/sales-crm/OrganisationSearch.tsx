import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { I18nLink } from "@/components/common/i18nLink";
import { organisationLabel, useCrmOrganisations } from "./api";

export type OrganisationChoice =
	| { kind: "search"; text: string }
	| { kind: "selected"; id: string; label: string };

export const emptySearch: OrganisationChoice = { kind: "search", text: "" };

export function OrganisationSearch({
	label,
	value,
	onChange,
	optional = false,
}: {
	label: string;
	value: OrganisationChoice;
	onChange: (choice: OrganisationChoice) => void;
	optional?: boolean;
}) {
	const search = value.kind === "search" ? value.text.trim() : "";
	const [q] = useDebouncedValue(search, 300);
	const ready = q.length >= 2 && search === q;
	const results = useCrmOrganisations({ q }, ready);
	const matches = ready && !results.isError ? (results.data ?? []) : [];
	if (value.kind === "selected") {
		return (
			<Stack gap={2}>
				<Text size="sm" fw={500}>
					{label}
				</Text>
				<Group gap="xs">
					<Text
						component={I18nLink}
						to={`/staff/accounts/${encodeURIComponent(value.id)}`}
						target="_blank"
						rel="noopener noreferrer"
						size="sm"
						td="underline"
					>
						{value.label}
					</Text>
					<Button
						type="button"
						size="compact-sm"
						variant="subtle"
						aria-label={t`Change ${label}`}
						onClick={() => onChange(emptySearch)}
					>
						<Trans>Change</Trans>
					</Button>
				</Group>
			</Stack>
		);
	}
	return (
		<Stack gap={4}>
			<TextInput
				label={label}
				description={
					optional
						? t`Choose a result or leave this field empty.`
						: t`Type at least two characters and choose a result.`
				}
				autoComplete="off"
				maxLength={100}
				value={value.text}
				onChange={(event) =>
					onChange({ kind: "search", text: event.currentTarget.value })
				}
			/>
			{search.length >= 2 && (
				<Text role="status" size="xs" c="dimmed">
					{!ready || results.isLoading
						? t`Searching…`
						: results.isError
							? t`Organisation search failed.`
							: !matches.length
								? t`No matching organisations.`
								: matches.length > 10
									? t`Showing the first ten results. Refine your search to see others.`
									: null}
				</Text>
			)}
			{ready && results.isError && (
				<Button
					type="button"
					variant="default"
					size="xs"
					onClick={() => void results.refetch()}
				>
					<Trans>Try again</Trans>
				</Button>
			)}
			{matches.slice(0, 10).map((org) => {
				const name = organisationLabel(org);
				return (
					<Button
						key={org.id}
						type="button"
						justify="start"
						variant="light"
						size="sm"
						onClick={() =>
							onChange({ id: org.id, kind: "selected", label: name })
						}
					>
						{name}
					</Button>
				);
			})}
		</Stack>
	);
}
