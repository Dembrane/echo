import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Checkbox,
	MultiSelect,
	Select,
	SimpleGrid,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import type { ReactNode } from "react";
import { SUPPORTED_LANGUAGES } from "@/config";
import type {
	AudienceBase,
	AudienceFilterSpec,
	AudienceOrgRole,
	AudienceOrgStage,
	AudienceRoomLabel,
	AudienceTier,
} from "./api";

const hasMembers = (base: AudienceBase) =>
	base === "org_members" || base === "both";
const hasRoom = (base: AudienceBase) =>
	base === "room_people" || base === "both";

// A saved view replaces only part of the filter. Keep every other recipient
// source visible, including the contacts added separately to service notices.
export function AudienceRules({
	filter,
	onChange,
	disabled,
	usesView,
	applied,
	invalidView,
	service,
	children,
}: {
	filter: AudienceFilterSpec;
	onChange: (patch: Partial<AudienceFilterSpec>) => void;
	disabled?: boolean;
	usesView: boolean;
	applied?: AudienceFilterSpec;
	invalidView?: boolean;
	service?: boolean;
	children?: ReactNode;
}) {
	const stages = [
		{ label: t`Customer`, value: "customer" },
		{ label: t`Prospect`, value: "prospect" },
		{ label: t`Churned`, value: "churned" },
	];
	const tiers = [
		{ label: t`Free`, value: "free" },
		{ label: t`Innovator`, value: "innovator" },
		{ label: t`Changemaker`, value: "changemaker" },
		{ label: t`Guardian`, value: "guardian" },
	];
	const roles = [
		{ label: t`Owner`, value: "owner" },
		{ label: t`Admin`, value: "admin" },
		{ label: t`Billing`, value: "billing" },
		{ label: t`Member`, value: "member" },
	];
	const source = filter.base;
	const labels = (
		values: readonly string[] | undefined,
		choices: { label: string; value: string }[],
		all: string,
	) =>
		values?.length
			? values
					.map(
						(value) =>
							choices.find((choice) => choice.value === value)?.label ?? value,
					)
					.join(", ")
			: all;
	return (
		<Stack gap="sm">
			<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
				<Select
					label={t`Contact source`}
					disabled={disabled}
					value={source}
					onChange={(v) => {
						if (!v || v === source) return;
						const base = v as AudienceBase;
						onChange({
							base,
							...(!hasMembers(base) && filter.orgRoles?.length
								? { orgRoles: [] }
								: {}),
							...(!hasRoom(base) && filter.roomLabels?.length
								? { roomLabels: [] }
								: {}),
						});
					}}
					data={[
						{ label: t`Organisation members`, value: "org_members" },
						{ label: t`Data room people`, value: "room_people" },
						{ label: t`Members and room people`, value: "both" },
						{ label: t`Training attendees`, value: "training_attendees" },
					]}
				/>
				{children}
				{!usesView && (
					<>
						<MultiSelect
							label={t`Organisation stages`}
							disabled={disabled}
							value={[...(filter.orgStages ?? [])]}
							onChange={(vals) =>
								onChange({ orgStages: vals as AudienceOrgStage[] })
							}
							data={stages}
						/>
						<MultiSelect
							label={t`Plan tiers`}
							disabled={disabled}
							value={[...(filter.tiers ?? [])]}
							onChange={(vals) => onChange({ tiers: vals as AudienceTier[] })}
							data={tiers}
						/>
						{hasMembers(source) && (
							<MultiSelect
								label={t`Organisation roles`}
								disabled={disabled}
								value={[...(filter.orgRoles ?? [])]}
								onChange={(vals) =>
									onChange({ orgRoles: vals as AudienceOrgRole[] })
								}
								data={roles}
							/>
						)}
						<MultiSelect
							label={t`Locales`}
							disabled={disabled}
							value={[...(filter.locales ?? [])]}
							onChange={(locales) => onChange({ locales })}
							data={[...SUPPORTED_LANGUAGES]}
						/>
						<TextInput
							label={t`Organisation name contains`}
							disabled={disabled}
							maxLength={200}
							value={filter.search ?? ""}
							onChange={(e) =>
								onChange({ search: e.target.value || undefined })
							}
						/>
					</>
				)}
				{hasRoom(source) && (
					<MultiSelect
						label={t`Buyer-committee room labels`}
						disabled={disabled}
						value={[...(filter.roomLabels ?? [])]}
						onChange={(vals) =>
							onChange({ roomLabels: vals as AudienceRoomLabel[] })
						}
						data={[
							{ label: t`Go-ahead`, value: "go_ahead" },
							{ label: t`Rollout`, value: "rollout" },
							{ label: t`IT and security`, value: "it_security" },
							{ label: t`Privacy and AI`, value: "privacy_ai" },
							{
								label: t`Contract and purchasing`,
								value: "contract_purchasing",
							},
							{ label: t`Staff stakeholders`, value: "staff_stakeholders" },
						]}
					/>
				)}
			</SimpleGrid>
			{usesView &&
				(invalidView ? (
					<Alert color="red" role="alert">
						<Trans>
							Check the saved view. It can filter by stage, tier, role, language
							and organisation name. A role filter requires organisation members
							only, without additional contacts.
						</Trans>
					</Alert>
				) : applied ? (
					<Text size="sm">
						<Trans>Applied rules</Trans>
						{" · "}
						{[
							labels(applied.orgStages, stages, t`All organisation stages`),
							labels(applied.tiers, tiers, t`All tiers`),
							hasMembers(applied.base) &&
								labels(applied.orgRoles, roles, t`All organisation roles`),
							applied.locales?.length
								? applied.locales.join(", ")
								: t`All languages`,
							applied.search && t`Name contains “${applied.search}”`,
						]
							.filter(Boolean)
							.join(" · ")}
					</Text>
				) : (
					<Text size="sm" c="dimmed">
						<Trans>
							The saved view replaces the stage, tier, role, language and name
							filters. Check eligibility to see which rules apply.
						</Trans>
					</Text>
				))}
			{source === "both" && (
				<Text size="xs" c="dimmed">
					<Trans>
						Roles apply to members. Room labels select guests separately.
					</Trans>
				</Text>
			)}
			{service && (
				<Checkbox
					label={t`Include billing and data owner governance contacts (DPA Art. 9.2 / GT&C Art. 15)`}
					disabled={disabled}
					checked={Boolean(filter.includeGovernanceContacts)}
					onChange={(e) =>
						onChange({ includeGovernanceContacts: e.target.checked })
					}
				/>
			)}
		</Stack>
	);
}
