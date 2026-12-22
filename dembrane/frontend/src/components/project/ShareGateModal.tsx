import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Checkbox,
	Collapse,
	Group,
	Loader,
	Modal,
	Paper,
	Radio,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import {
	CaretDownIcon,
	CaretRightIcon,
	WarningIcon,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useCurrentUser } from "@/components/auth/hooks";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import {
	isValidPrivacyPolicyUrl,
	LEGAL_BASIS_LABELS,
	type LegalBasisValue,
} from "@/components/settings/LegalBasisCard";
import { apiJson, postJson } from "@/lib/apiJson";
import { errorCode } from "@/lib/errors/read";
import { privacyCardPreview } from "@/lib/privacyCards";

type ProjectLegalSnapshot = {
	legal_basis: LegalBasisValue | null;
	privacy_policy_url: string | null;
	_legal: {
		effective: {
			legal_basis: LegalBasisValue;
			privacy_policy_url: string | null;
		};
		organiser_name: string | null;
		organiser_from_workspace?: boolean;
	};
};

const fetchProjectLegalSnapshot = (projectId: string) =>
	apiJson<ProjectLegalSnapshot>(
		`/v2/projects/${projectId}/bff?${new URLSearchParams({
			fields: "legal_basis,privacy_policy_url",
			include_legal: "true",
			include_tags: "false",
		})}`,
	);

export interface ShareGateModalProps {
	projectId: string;
	opened: boolean;
	onClose: () => void;
}

export const ShareGateModal = ({
	projectId,
	opened,
	onClose,
}: ShareGateModalProps) => {
	const legalQuery = useQuery({
		enabled: opened && Boolean(projectId),
		queryFn: () => fetchProjectLegalSnapshot(projectId),
		queryKey: ["projects", projectId, "legal"],
	});

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`Before you share with participants`}
			centered
			size="md"
			data-testid="share-gate-modal"
		>
			{legalQuery.data ? (
				<ShareGateForm
					projectId={projectId}
					snapshot={legalQuery.data}
					onClose={onClose}
				/>
			) : legalQuery.isError ? (
				<Alert color="red" variant="light" icon={<WarningIcon size={20} />}>
					<Trans>Could not load this project's host details. Try again.</Trans>
				</Alert>
			) : (
				<Group justify="center" py="lg">
					<Loader size="sm" />
				</Group>
			)}
		</Modal>
	);
};

// Mounted once the legal snapshot is in, so its fields start from real values and a
// late response never overwrites what the host typed.
const ShareGateForm = ({
	projectId,
	snapshot,
	onClose,
}: {
	projectId: string;
	snapshot: ProjectLegalSnapshot;
	onClose: () => void;
}) => {
	const queryClient = useQueryClient();
	const { i18n } = useLingui();
	const currentUser = useCurrentUser();
	const isDembraneEmail = (currentUser.data?.email ?? "")
		.toLowerCase()
		.endsWith("@dembrane.com");

	const confirmedOrganiser = snapshot._legal.organiser_name ?? null;
	// An external-client workspace names the organiser; it is changed in workspace settings.
	const organiserFromWorkspace =
		snapshot._legal.organiser_from_workspace === true;
	const baselineBasis =
		snapshot.legal_basis ??
		snapshot._legal.effective.legal_basis ??
		"client-managed";
	const baselineUrl =
		snapshot.privacy_policy_url ??
		snapshot._legal.effective.privacy_policy_url ??
		"";

	const [hostName, setHostName] = useState(confirmedOrganiser ?? "");
	const [legalOpen, setLegalOpen] = useState(false);
	const [legalBasis, setLegalBasis] = useState<LegalBasisValue>(baselineBasis);
	const [privacyPolicyUrl, setPrivacyPolicyUrl] = useState(baselineUrl);
	const [legalTouched, setLegalTouched] = useState(false);
	const [urlTouched, setUrlTouched] = useState(false);
	const [needsOrgAdminError, setNeedsOrgAdminError] = useState(false);

	const trimmedHostName = hostName.trim();
	const consentSelected = legalBasis === "consent";
	// The card participants get for this basis, in your language: only consent names the host.
	const preview = privacyCardPreview(
		i18n.locale,
		legalBasis,
		trimmedHostName || null,
	);
	const urlValid = isValidPrivacyPolicyUrl(privacyPolicyUrl);
	const showUrlError =
		legalTouched &&
		consentSelected &&
		(urlTouched || privacyPolicyUrl.length > 0) &&
		!urlValid;

	const mutation = useMutation({
		mutationFn: async () => {
			const payload: Record<string, string | null> = {};
			if (trimmedHostName && !organiserFromWorkspace) {
				payload.host_name = trimmedHostName;
			}
			if (legalTouched) {
				payload.legal_basis = legalBasis;
				payload.privacy_policy_url =
					legalBasis === "consent" ? privacyPolicyUrl.trim() : null;
			}
			return postJson(`/v2/projects/${projectId}/share-gate`, payload);
		},
		onError: (err) => {
			if (errorCode(err) === "share_gate.needs_org_admin") {
				setNeedsOrgAdminError(true);
				return;
			}
			notifyError(err);
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
			// The host name may have renamed the org: refresh what shows its name.
			queryClient.invalidateQueries({ queryKey: ["v2", "workspaces"] });
			queryClient.invalidateQueries({ queryKey: ["v2", "workspaces-context"] });
			queryClient.invalidateQueries({ queryKey: ["v2", "organisation"] });
			toast.success(t`Participant link unlocked`);
			onClose();
		},
	});

	const canSubmit =
		(organiserFromWorkspace ||
			Boolean(trimmedHostName || confirmedOrganiser)) &&
		(!legalTouched || !consentSelected || urlValid) &&
		!mutation.isPending;

	return (
		<Stack gap="md">
			<TextInput
				label={t`Who is hosting this project?`}
				description={
					organiserFromWorkspace
						? t`Set in this workspace's data ownership settings. Participants see this exact name before recording starts.`
						: consentSelected
							? t`Participants see this exact name before recording starts.`
							: t`Confirms your organisation's name. With this legal basis, participants read "the organiser" instead.`
				}
				readOnly={organiserFromWorkspace}
				placeholder={t`e.g. City of Utrecht or Community Health Team`}
				value={hostName}
				onChange={(e) => {
					setHostName(e.currentTarget.value);
					if (needsOrgAdminError) setNeedsOrgAdminError(false);
				}}
				maxLength={255}
				required={!confirmedOrganiser && !organiserFromWorkspace}
				data-testid="share-gate-host-name"
			/>

			<Paper withBorder p="sm">
				<Stack gap="xs">
					<Text size="xs" c="dimmed">
						<Trans>What participants will see</Trans>
					</Text>
					<Text size="sm" data-testid="share-gate-preview">
						{preview?.content}
					</Text>
					{preview?.checkbox && (
						<Checkbox
							size="xs"
							readOnly
							tabIndex={-1}
							checked={false}
							label={preview.checkbox}
							data-testid="share-gate-preview-checkbox"
						/>
					)}
				</Stack>
			</Paper>

			<div>
				<Button
					variant="subtle"
					color="gray"
					size="sm"
					px={0}
					leftSection={
						legalOpen ? (
							<CaretDownIcon size={16} />
						) : (
							<CaretRightIcon size={16} />
						)
					}
					onClick={() => setLegalOpen((open) => !open)}
					data-testid="share-gate-legal-toggle"
				>
					<Trans>Legal basis and privacy link</Trans>
				</Button>

				<Collapse in={legalOpen}>
					<Stack gap="sm" pt="xs">
						<Radio.Group
							value={legalBasis}
							onChange={(value) => {
								setLegalBasis(value as LegalBasisValue);
								setLegalTouched(true);
							}}
							aria-label={t`Legal basis`}
						>
							<Stack gap="xs">
								<Radio
									data-testid="share-gate-form-client-managed-radio"
									value="client-managed"
									label={LEGAL_BASIS_LABELS["client-managed"]()}
								/>
								<Radio
									data-testid="share-gate-form-consent-radio"
									value="consent"
									label={LEGAL_BASIS_LABELS.consent()}
								/>
								{(isDembraneEmail || legalBasis === "dembrane-events") && (
									<Radio
										data-testid="share-gate-form-dembrane-events-radio"
										value="dembrane-events"
										label={LEGAL_BASIS_LABELS["dembrane-events"]()}
									/>
								)}
							</Stack>
						</Radio.Group>

						{consentSelected && (
							<TextInput
								label={t`Privacy policy link`}
								placeholder="https://example.org/privacy"
								value={privacyPolicyUrl}
								onChange={(e) => {
									setPrivacyPolicyUrl(e.currentTarget.value);
									setLegalTouched(true);
								}}
								onBlur={() => setUrlTouched(true)}
								error={
									showUrlError
										? t`Enter a valid link starting with http:// or https:// (up to 255 characters).`
										: undefined
								}
								maxLength={255}
								required
								data-testid="share-gate-privacy-url"
							/>
						)}
					</Stack>
				</Collapse>
			</div>

			{needsOrgAdminError && (
				<Alert
					color="red"
					variant="light"
					icon={<WarningIcon size={20} />}
					data-testid="share-gate-admin-error"
				>
					<Text size="sm">
						<Trans>
							Only an organisation admin or owner can set or change the host
							name. Ask an admin to confirm it here or in organisation settings.
						</Trans>
					</Text>
				</Alert>
			)}

			<Group gap="sm" pt="xs">
				<Button
					loading={mutation.isPending}
					disabled={!canSubmit}
					onClick={() => mutation.mutate()}
					data-testid="share-gate-submit"
				>
					<Trans>Save and unlock participant link</Trans>
				</Button>
				<Button
					data-testid="share-gate-form-cancel-button"
					variant="default"
					onClick={onClose}
					disabled={mutation.isPending}
				>
					<Trans>Cancel</Trans>
				</Button>
			</Group>
		</Stack>
	);
};
