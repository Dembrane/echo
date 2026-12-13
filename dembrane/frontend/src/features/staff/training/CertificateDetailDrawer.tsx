import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Badge,
	Box,
	Button,
	Group,
	Stack,
	Text,
	Textarea,
} from "@mantine/core";
import {
	ArrowCounterClockwise,
	ArrowSquareOut,
	Check,
	Copy,
	Prohibit,
} from "@phosphor-icons/react";
import { format } from "date-fns";
import { type CSSProperties, useEffect, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { SplitDrawer } from "../shell";
import { useStaffPermissions } from "../shell/useStaffGrant";
import { type PractitionerCertificate, useBulkPractitionerAction } from "./api";

export interface CertificateDetailDrawerProps {
	license: PractitionerCertificate | null;
	opened: boolean;
	onClose: () => void;
	hasPrevious?: boolean;
	hasNext?: boolean;
	onPrevious?: () => void;
	onNext?: () => void;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };
const MONO: CSSProperties = {
	fontFamily: "var(--mantine-font-family-monospace)",
};

type CredentialLifecycle = "active" | "expiring_60d" | "expired" | "revoked";

function getCredentialLifecycle(
	license: PractitionerCertificate,
): CredentialLifecycle {
	if (license.status === "revoked") return "revoked";
	if (
		license.status === "expired" ||
		(license.days_until_expiry !== null && license.days_until_expiry < 0)
	) {
		return "expired";
	}
	if (license.days_until_expiry !== null && license.days_until_expiry <= 60) {
		return "expiring_60d";
	}
	return "active";
}

function getStatusMeta(lifecycle: CredentialLifecycle): {
	label: string;
	color: "green" | "primary" | "red" | "gray";
} {
	switch (lifecycle) {
		case "active":
			return { color: "green", label: t`Active` };
		case "expiring_60d":
			return { color: "primary", label: t`Expiring <60d` };
		case "expired":
			return { color: "gray", label: t`Expired` };
		case "revoked":
			return { color: "red", label: t`Revoked` };
	}
}

function formatShortDate(iso: string | null): string {
	if (!iso) return "-";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return format(d, "d MMM yyyy");
}

function formatDaysRemaining(license: PractitionerCertificate): string {
	if (license.status === "revoked") return t`Revoked`;
	const days = license.days_until_expiry;
	if (license.status === "expired") {
		if (days !== null && days < 0) {
			const ago = Math.abs(days);
			return ago === 1 ? t`Expired 1 day ago` : t`Expired ${ago} days ago`;
		}
		return t`Expired`;
	}
	if (days === null) return "-";
	if (days < 0) {
		const ago = Math.abs(days);
		return ago === 1 ? t`Expired 1 day ago` : t`Expired ${ago} days ago`;
	}
	if (days === 0) return t`Expires today`;
	return days === 1 ? t`1 day remaining` : t`${days} days remaining`;
}

function buildPublicVerificationPath(code: string | null): string | null {
	const trimmed = code?.trim();
	if (!trimmed) return null;
	return `/verify/${encodeURIComponent(trimmed)}`;
}

function buildPublicVerificationUrl(code: string | null): string | null {
	const path = buildPublicVerificationPath(code);
	if (!path) return null;
	if (typeof window !== "undefined" && window.location?.origin) {
		return `${window.location.origin}${path}`;
	}
	return path;
}

function buildVerificationSummary(license: PractitionerCertificate): string {
	const meta = getStatusMeta(getCredentialLifecycle(license));
	const originatingOrg = license.org_name ?? license.org_id ?? "-";
	const affiliatedOrgs =
		license.orgs.length > 0
			? license.orgs.map((o) => o.name).join(", ")
			: originatingOrg;
	const verifyUrl = buildPublicVerificationUrl(license.certificate_code);

	const lines = [
		t`Certified host: ${license.user_name}`,
		...(license.user_email ? [t`Email: ${license.user_email}`] : []),
		t`Certificate code: ${license.certificate_code ?? "-"}`,
		...(verifyUrl ? [t`Verification link: ${verifyUrl}`] : []),
		t`Status: ${meta.label}`,
		t`Issued: ${formatShortDate(license.completed_at)}`,
		t`Expires: ${formatShortDate(license.expires_at)}`,
		t`Days remaining: ${formatDaysRemaining(license)}`,
		t`Originating organisation: ${originatingOrg}`,
		t`Affiliated organisations: ${affiliatedOrgs}`,
	];

	if (license.revoked_reason) {
		lines.push(t`Revocation reason: ${license.revoked_reason}`);
	}

	return lines.join("\n");
}

function DetailRow({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		<Group
			justify="space-between"
			align="flex-start"
			gap="md"
			py="sm"
			style={{
				borderBottom: "1px solid var(--border-subtle)",
			}}
		>
			<Text size="xs" c="dimmed" style={{ minWidth: 160 }}>
				{label}
			</Text>
			<Box style={{ flex: 1, minWidth: 0, textAlign: "right" }}>{children}</Box>
		</Group>
	);
}

export function CertificateDetailDrawer({
	license,
	opened,
	onClose,
	hasPrevious,
	hasNext,
	onPrevious,
	onNext,
}: CertificateDetailDrawerProps) {
	const { read, write } = useStaffPermissions();
	const canManage = write("staff:training");
	const bulkMutation = useBulkPractitionerAction();
	const [copied, setCopied] = useState(false);
	const [copiedLink, setCopiedLink] = useState(false);
	const [revokeOpen, setRevokeOpen] = useState(false);
	const [revokeReason, setRevokeReason] = useState("");

	const licenseId = license?.id ?? null;

	useEffect(() => {
		if (!opened || !licenseId) {
			setCopied(false);
			setCopiedLink(false);
			setRevokeOpen(false);
			setRevokeReason("");
			return;
		}
		setCopied(false);
		setCopiedLink(false);
		setRevokeOpen(false);
		setRevokeReason("");
	}, [opened, licenseId]);

	const lifecycle = license ? getCredentialLifecycle(license) : "active";
	const statusMeta = getStatusMeta(lifecycle);
	const verifyPath = buildPublicVerificationPath(
		license?.certificate_code ?? null,
	);
	const verifyUrl = buildPublicVerificationUrl(
		license?.certificate_code ?? null,
	);

	const subtitleParts = license
		? [license.user_email, license.certificate_code].filter(Boolean)
		: [];

	const handleCopySummary = async () => {
		if (!license) return;
		const summary = buildVerificationSummary(license);
		try {
			if (navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(summary);
			}
			setCopied(true);
			toast.success(t`Certificate verification summary copied`);
			window.setTimeout(() => setCopied(false), 2000);
		} catch {
			setCopied(false);
		}
	};

	const handleCopyLink = async () => {
		if (!verifyUrl) return;
		try {
			if (navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(verifyUrl);
			}
			setCopiedLink(true);
			toast.success(t`Public verification link copied`);
			window.setTimeout(() => setCopiedLink(false), 2000);
		} catch {
			setCopiedLink(false);
		}
	};

	const handleRenew = () => {
		if (!license) return;
		bulkMutation.mutate({
			action: "renew",
			extend_days: 365,
			license_ids: [license.id],
		});
	};

	const handleConfirmRevoke = () => {
		if (!license) return;
		const trimmed = revokeReason.trim();
		if (!trimmed) return;
		bulkMutation.mutate(
			{
				action: "revoke",
				license_ids: [license.id],
				reason: trimmed,
			},
			{
				onSuccess: () => {
					setRevokeOpen(false);
					setRevokeReason("");
				},
			},
		);
	};

	return (
		<SplitDrawer
			opened={opened && license !== null}
			onClose={onClose}
			title={license?.user_name ?? t`Host certificate`}
			subtitle={subtitleParts.join(" · ")}
			size="lg"
			hasPrevious={hasPrevious}
			hasNext={hasNext}
			onPrevious={onPrevious}
			onNext={onNext}
			actions={
				read("staff:accounts") && license?.app_user_id ? (
					<Button
						component={I18nLink}
						to={`/staff/people/${license.app_user_id}`}
						size="xs"
						variant="outline"
						rightSection={<ArrowSquareOut size={16} weight="light" />}
					>
						<Trans>Person 360°</Trans>
					</Button>
				) : undefined
			}
		>
			{license && (
				<Stack gap="lg">
					<Group justify="space-between" align="center" gap="sm" wrap="wrap">
						<Group gap="sm" wrap="wrap">
							<Badge color={statusMeta.color} variant="outline">
								{statusMeta.label}
							</Badge>
							{license.certificate_code && (
								<Text size="sm" style={MONO}>
									<b>{license.certificate_code}</b>
								</Text>
							)}
						</Group>

						<Button
							size="xs"
							variant="outline"
							leftSection={
								copied ? (
									<Check size={16} weight="light" />
								) : (
									<Copy size={16} weight="light" />
								)
							}
							onClick={handleCopySummary}
						>
							{copied ? (
								<Trans>Copied verification summary</Trans>
							) : (
								<Trans>Copy certificate verification summary</Trans>
							)}
						</Button>
					</Group>

					<Stack
						gap={0}
						style={{ borderTop: "1px solid var(--border-subtle)" }}
					>
						<DetailRow label={t`Certificate code`}>
							<Text
								size="sm"
								c={license.certificate_code ? undefined : "dimmed"}
								style={MONO}
							>
								{license.certificate_code ?? "-"}
							</Text>
						</DetailRow>

						{verifyPath && (
							<DetailRow label={t`Public verification`}>
								<Group gap="xs" wrap="nowrap">
									<Anchor
										href={verifyPath}
										target="_blank"
										rel="noreferrer"
										size="sm"
										style={MONO}
										data-testid="certificate-verify-link"
									>
										{verifyPath}
									</Anchor>
									<Button
										size="compact-xs"
										variant="subtle"
										leftSection={
											copiedLink ? (
												<Check size={16} weight="light" />
											) : (
												<Copy size={16} weight="light" />
											)
										}
										onClick={() => void handleCopyLink()}
									>
										{copiedLink ? (
											<Trans>Copied</Trans>
										) : (
											<Trans>Copy link</Trans>
										)}
									</Button>
								</Group>
							</DetailRow>
						)}

						<DetailRow label={t`Issued`}>
							<Text size="sm" style={TABULAR}>
								{formatShortDate(license.completed_at)}
							</Text>
						</DetailRow>

						<DetailRow label={t`Expires`}>
							<Text size="sm" style={TABULAR}>
								{formatShortDate(license.expires_at)}
							</Text>
						</DetailRow>

						<DetailRow label={t`Days remaining`}>
							<Text
								size="sm"
								c={
									lifecycle === "expired" ||
									lifecycle === "revoked" ||
									lifecycle === "expiring_60d"
										? "red"
										: undefined
								}
								style={TABULAR}
							>
								{formatDaysRemaining(license)}
							</Text>
						</DetailRow>

						<DetailRow label={t`Originating organisation`}>
							<Text
								size="sm"
								c={license.org_name || license.org_id ? undefined : "dimmed"}
							>
								{license.org_name ?? license.org_id ?? "-"}
							</Text>
						</DetailRow>

						<DetailRow label={t`Affiliated organisations`}>
							{license.orgs.length > 0 ? (
								<Group gap="xs" justify="flex-end" wrap="wrap">
									{license.orgs.map((org) => (
										<Badge
											key={org.id}
											color="gray"
											variant="outline"
											size="xs"
										>
											{org.name}
										</Badge>
									))}
								</Group>
							) : (
								<Text size="sm" c="dimmed">
									-
								</Text>
							)}
						</DetailRow>

						{license.revoked_reason && (
							<DetailRow label={t`Revocation reason`}>
								<Text size="sm" c="red">
									{license.revoked_reason}
								</Text>
							</DetailRow>
						)}
					</Stack>

					{canManage && (
						<Stack
							gap="md"
							pt="md"
							style={{ borderTop: "1px solid var(--border-subtle)" }}
						>
							<Group justify="flex-start" gap="sm" wrap="wrap">
								<Button
									variant="filled"
									size="xs"
									leftSection={
										<ArrowCounterClockwise size={16} weight="light" />
									}
									loading={bulkMutation.isPending}
									onClick={handleRenew}
								>
									<Trans>Renew +1 year</Trans>
								</Button>

								{license.status !== "revoked" && !revokeOpen && (
									<Button
										variant="outline"
										color="red"
										size="xs"
										leftSection={<Prohibit size={16} weight="light" />}
										disabled={bulkMutation.isPending}
										onClick={() => setRevokeOpen(true)}
									>
										<Trans>Revoke</Trans>
									</Button>
								)}
							</Group>

							{revokeOpen && (
								<Box
									p="md"
									style={{
										border: "1px solid var(--border-subtle)",
									}}
								>
									<Stack gap="sm">
										<Text size="xs" c="dimmed">
											<Trans>
												Revoking this certificate removes high-risk facilitation
												access across all affiliated organisations.
											</Trans>
										</Text>
										<Textarea
											label={t`Revocation reason`}
											placeholder={t`State why this certificate is being revoked`}
											minRows={2}
											value={revokeReason}
											onChange={(e) => setRevokeReason(e.currentTarget.value)}
											required
										/>
										<Group justify="flex-start" gap="sm">
											<Button
												variant="filled"
												color="red"
												size="xs"
												loading={bulkMutation.isPending}
												disabled={!revokeReason.trim()}
												onClick={handleConfirmRevoke}
											>
												<Trans>Confirm revoke</Trans>
											</Button>
											<Button
												variant="subtle"
												color="gray"
												size="xs"
												onClick={() => {
													setRevokeOpen(false);
													setRevokeReason("");
												}}
											>
												<Trans>Cancel</Trans>
											</Button>
										</Group>
									</Stack>
								</Box>
							)}
						</Stack>
					)}
				</Stack>
			)}
		</SplitDrawer>
	);
}
