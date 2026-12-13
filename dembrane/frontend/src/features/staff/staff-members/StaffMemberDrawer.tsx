import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Group,
	Stack,
	Switch,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import { ArrowSquareOut, Buildings, Key } from "@phosphor-icons/react";
import { type FormEvent, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { useAccessMatrix } from "@/features/staff/access-matrix";
import { SplitDrawer } from "@/features/staff/shell";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import {
	isValidHttpsUrl,
	type StaffMemberRecord,
	useUpdateStaffMember,
} from "./api";

export interface StaffMemberDrawerProps {
	readonly member: StaffMemberRecord | null;
	readonly opened: boolean;
	readonly onClose: () => void;
	readonly hasPrevious?: boolean;
	readonly hasNext?: boolean;
	readonly onPrevious?: () => void;
	readonly onNext?: () => void;
}

const HAIRLINE = { borderTop: "1px solid var(--app-quiet)" } as const;
const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;

export function StaffMemberDrawer({
	member,
	opened,
	onClose,
	hasPrevious,
	hasNext,
	onPrevious,
	onNext,
}: StaffMemberDrawerProps) {
	return (
		<SplitDrawer
			opened={opened && member !== null}
			onClose={onClose}
			title={member?.display_name ?? ""}
			subtitle={member?.email}
			hasPrevious={hasPrevious}
			hasNext={hasNext}
			onPrevious={onPrevious}
			onNext={onNext}
			size="lg"
		>
			{member && (
				<StaffMemberForm
					key={`${member.app_user_id}:${member.updated_at ?? ""}`}
					member={member}
					onClose={onClose}
				/>
			)}
		</SplitDrawer>
	);
}

function StaffMemberForm({
	member,
	onClose,
}: {
	readonly member: StaffMemberRecord;
	readonly onClose: () => void;
}) {
	const permissions = useStaffPermissions();
	const canEdit =
		permissions.write("staff:accounts", "staff:grant") ||
		(permissions.canEditOwnProfile &&
			permissions.viewerId === member.directus_user_id);
	const [jobTitle, setJobTitle] = useState(member.job_title ?? "");
	const [phoneNumber, setPhoneNumber] = useState(member.phone_number ?? "");
	const [calBookingUrl, setCalBookingUrl] = useState(
		member.cal_booking_url ?? "",
	);
	const [bio, setBio] = useState(member.bio ?? "");
	const [activeAccountManager, setActiveAccountManager] = useState(
		member.active_account_manager,
	);
	const [submitAttempted, setSubmitAttempted] = useState(false);

	const updateMutation = useUpdateStaffMember();

	const trimmedCalUrl = calBookingUrl.trim();
	const calUrlInvalid =
		trimmedCalUrl.length > 0 && !isValidHttpsUrl(trimmedCalUrl);
	const calUrlValid = isValidHttpsUrl(trimmedCalUrl);
	const calUrlError =
		calUrlInvalid && (submitAttempted || trimmedCalUrl.length > 0)
			? t`Enter a valid https:// booking URL.`
			: undefined;

	const handleSubmit = async (event: FormEvent) => {
		event.preventDefault();
		setSubmitAttempted(true);
		if (!canEdit || calUrlInvalid) return;

		try {
			await updateMutation.mutateAsync({
				appUserId: member.app_user_id,
				payload: {
					active_account_manager: activeAccountManager,
					bio: bio.trim() || null,
					cal_booking_url: trimmedCalUrl || null,
					job_title: jobTitle.trim() || null,
					phone_number: phoneNumber.trim() || null,
				},
			});
			toast.success(t`Staff member profile saved`);
			onClose();
		} catch {
			toast.error(t`Could not save staff member profile. Try again.`);
		}
	};

	return (
		<Stack gap="lg">
			<form onSubmit={(event) => void handleSubmit(event)} noValidate>
				<fieldset disabled={!canEdit} className="min-w-0 border-0 p-0 m-0">
					<Stack gap="md">
						<TextInput
							label={t`Job title`}
							placeholder={t`Account manager`}
							value={jobTitle}
							onChange={(e) => setJobTitle(e.currentTarget.value)}
						/>

						<TextInput
							label={t`Phone number`}
							placeholder="+31 6 4120 8891"
							description={t`Shown as a direct tel: link in customer sales data rooms.`}
							value={phoneNumber}
							onChange={(e) => setPhoneNumber(e.currentTarget.value)}
						/>

						<Stack gap="xs">
							<TextInput
								label={t`cal.com booking link`}
								placeholder="https://cal.com/your-handle/intro"
								value={calBookingUrl}
								error={calUrlError}
								onChange={(e) => setCalBookingUrl(e.currentTarget.value)}
							/>
							{calUrlValid && (
								<Group gap="xs">
									<Button
										component="a"
										href={trimmedCalUrl}
										target="_blank"
										rel="noopener noreferrer"
										size="xs"
										variant="subtle"
									>
										<Trans>Open link ↗</Trans>
									</Button>
								</Group>
							)}
						</Stack>

						<Textarea
							label={t`Short bio`}
							placeholder={t`Helps municipalities run large-scale citizen dialogues with dembrane.`}
							description={t`One-line client-facing introduction shown in customer sales data rooms.`}
							autosize
							minRows={2}
							value={bio}
							onChange={(e) => setBio(e.currentTarget.value)}
						/>

						<Switch
							label={t`Available as account manager`}
							description={t`Show this staff member in the account manager picker for customer sales data rooms.`}
							checked={activeAccountManager}
							onChange={(e) => setActiveAccountManager(e.currentTarget.checked)}
						/>

						{updateMutation.isError && (
							<Alert color="red">
								<Trans>Could not save staff member profile. Try again.</Trans>
							</Alert>
						)}

						{canEdit && (
							<Group gap="sm">
								<Button
									type="submit"
									variant="filled"
									size="sm"
									loading={updateMutation.isPending}
									disabled={calUrlInvalid}
								>
									<Trans>Save profile</Trans>
								</Button>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={onClose}
								>
									<Trans>Cancel</Trans>
								</Button>
							</Group>
						)}
					</Stack>
				</fieldset>
			</form>

			{permissions.read("staff:grant", "staff:audit") && (
				<StaffMemberPolicies member={member} />
			)}

			{permissions.read("staff:accounts") && (
				<Box pt="md" style={HAIRLINE}>
					<Stack gap="sm">
						<Group gap="xs" align="center">
							<Buildings size={16} weight="light" />
							<Title order={5}>
								<Trans>Managed organisations</Trans>
							</Title>
							<Badge size="sm" variant="outline" color="gray" style={TABULAR}>
								{member.managed_orgs.length}
							</Badge>
						</Group>

						{member.managed_orgs.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>No organisations assigned yet.</Trans>
							</Text>
						) : (
							<Stack gap={0}>
								{member.managed_orgs.map((org) => (
									<Box key={org.id} py="xs" style={HAIRLINE}>
										<Group justify="space-between" gap="sm" wrap="wrap">
											<Group gap="xs" wrap="wrap">
												<Text size="sm">{org.name}</Text>
												{org.stage && (
													<Badge size="xs" variant="outline" color="gray">
														{org.stage.replace(/_/g, " ")}
													</Badge>
												)}
											</Group>
											<Group gap="sm" wrap="nowrap">
												<Anchor
													component={I18nLink}
													to={`/staff/accounts/${org.id}`}
													size="xs"
												>
													<Trans>Org 360</Trans>
												</Anchor>
												<Anchor
													href={`/o/${org.id}/room`}
													target="_blank"
													rel="noopener noreferrer"
													size="xs"
												>
													<Group gap={4} wrap="nowrap">
														<span>
															<Trans>Sales data room</Trans>
														</span>
														<ArrowSquareOut size={16} weight="light" />
													</Group>
												</Anchor>
											</Group>
										</Group>
									</Box>
								))}
							</Stack>
						)}
					</Stack>
				</Box>
			)}
		</Stack>
	);
}

/**
 * The staff policies this person holds: each grant with its level, who gave it and until when,
 * read from the access matrix. Without the matrix, only the names.
 */
function StaffMemberPolicies({
	member,
}: {
	readonly member: StaffMemberRecord;
}) {
	const { data: matrix } = useAccessMatrix();
	const principal = matrix?.principals?.find(
		(p) => p.app_user_id === member.app_user_id,
	);
	const grants = principal
		? matrix?.policies.flatMap((meta) => {
				const grant = principal.grants[meta.policy];
				return grant?.granted ? [{ grant, meta }] : [];
			})
		: null;
	const count = grants?.length ?? member.policies.length;

	return (
		<Box pt="md" style={HAIRLINE} data-testid="staff-member-policies">
			<Stack gap="sm">
				<Group gap="xs" align="center" justify="space-between">
					<Group gap="xs" align="center">
						<Key size={16} weight="light" />
						<Title order={5}>
							<Trans>Staff policies</Trans>
						</Title>
						<Badge size="sm" variant="outline" color="gray" style={TABULAR}>
							{count}
						</Badge>
					</Group>
					<Anchor component={I18nLink} to="/staff/workflows/access" size="xs">
						<Trans>Open access matrix</Trans>
					</Anchor>
				</Group>

				{count === 0 ? (
					<Text size="sm" c="dimmed">
						<Trans>No staff policies. This person has no staff access.</Trans>
					</Text>
				) : grants ? (
					<Stack gap={0}>
						{grants.map(({ grant, meta }) => (
							<Box key={meta.policy} py="xs" style={HAIRLINE}>
								<Group justify="space-between" gap="sm" wrap="wrap">
									<Group gap="xs" wrap="wrap">
										<Text size="sm" ff="monospace">
											{meta.policy}
										</Text>
										<Badge
											size="xs"
											variant="outline"
											color={grant.access === "read" ? "limeYellow" : "green"}
										>
											{grant.access === "read" ? t`Read only` : t`Can change`}
										</Badge>
									</Group>
									<Text size="xs" c="dimmed" style={TABULAR}>
										{[
											grant.granted_by_email
												? t`Granted by ${grant.granted_by_email}`
												: t`Carried over`,
											grant.expires_at
												? t`until ${grant.expires_at.slice(0, 10)}`
												: null,
										]
											.filter(Boolean)
											.join(" · ")}
									</Text>
								</Group>
								{grant.reason && (
									<Text size="xs" c="dimmed">
										{grant.reason}
									</Text>
								)}
							</Box>
						))}
					</Stack>
				) : (
					<Group gap="xs" wrap="wrap">
						{member.policies.map((policy) => (
							<Badge
								key={policy}
								size="sm"
								variant="outline"
								color="gray"
								ff="monospace"
							>
								{policy}
							</Badge>
						))}
					</Group>
				)}
			</Stack>
		</Box>
	);
}
