import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Collapse,
	Group,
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
import { useEffect, useState } from "react";
import { useCurrentUser } from "@/components/auth/hooks";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import {
	isValidPrivacyPolicyUrl,
	LEGAL_BASIS_LABELS,
	type LegalBasisValue,
} from "@/components/settings/LegalBasisCard";
import { API_BASE_URL } from "@/config";
import { ApiRequestError, errorCode } from "@/lib/errors/read";

type ProjectLegalSnapshot = {
	legal_basis: LegalBasisValue | null;
	privacy_policy_url: string | null;
	_legal: {
		effective: {
			legal_basis: LegalBasisValue;
			privacy_policy_url: string | null;
		};
		organiser_name: string | null;
	};
};

async function fetchProjectLegalSnapshot(
	projectId: string,
): Promise<ProjectLegalSnapshot> {
	const url = new URL(
		`${API_BASE_URL}/v2/projects/${projectId}/bff`,
		window.location.origin,
	);
	url.searchParams.set("include_tags", "false");
	url.searchParams.set("include_legal", "true");
	url.searchParams.set("fields", "legal_basis,privacy_policy_url");
	const res = await fetch(url.toString(), { credentials: "include" });
	if (!res.ok) {
		const data = await res.json().catch(() => ({}));
		throw new ApiRequestError(res.status, data);
	}
	return res.json();
}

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
	const queryClient = useQueryClient();
	const currentUser = useCurrentUser();
	const isDembraneEmail = (currentUser.data?.email ?? "")
		.toLowerCase()
		.endsWith("@dembrane.com");

	const legalQuery = useQuery({
		queryKey: ["projects", projectId, "legal"],
		queryFn: () => fetchProjectLegalSnapshot(projectId),
		enabled: opened && Boolean(projectId),
	});

	const confirmedOrganiser = legalQuery.data?._legal.organiser_name ?? null;
	const baselineBasis =
		legalQuery.data?.legal_basis ??
		legalQuery.data?._legal.effective.legal_basis ??
		"client-managed";
	const baselineUrl =
		legalQuery.data?.privacy_policy_url ??
		legalQuery.data?._legal.effective.privacy_policy_url ??
		"";

	const [hostName, setHostName] = useState("");
	const [legalOpen, setLegalOpen] = useState(false);
	const [legalBasis, setLegalBasis] = useState<LegalBasisValue>(baselineBasis);
	const [privacyPolicyUrl, setPrivacyPolicyUrl] = useState(baselineUrl);
	const [legalTouched, setLegalTouched] = useState(false);
	const [urlTouched, setUrlTouched] = useState(false);
	const [needsOrgAdminError, setNeedsOrgAdminError] = useState(false);

	useEffect(() => {
		if (!opened) return;
		setHostName(confirmedOrganiser ?? "");
		setLegalBasis(baselineBasis);
		setPrivacyPolicyUrl(baselineUrl);
		setLegalTouched(false);
		setUrlTouched(false);
		setNeedsOrgAdminError(false);
	}, [opened, confirmedOrganiser, baselineBasis, baselineUrl]);

	const trimmedHostName = hostName.trim();
	const previewName = trimmedHostName || t`the organiser`;
	const consentSelected = legalBasis === "consent";
	const urlValid = isValidPrivacyPolicyUrl(privacyPolicyUrl);
	const showUrlError =
		legalTouched &&
		consentSelected &&
		(urlTouched || privacyPolicyUrl.length > 0) &&
		!urlValid;

	const mutation = useMutation({
		mutationFn: async () => {
			const payload: Record<string, string | null> = {};
			if (trimmedHostName) {
				payload.host_name = trimmedHostName;
			}
			if (legalTouched) {
				payload.legal_basis = legalBasis;
				payload.privacy_policy_url =
					legalBasis === "consent" ? privacyPolicyUrl.trim() : null;
			}
			const res = await fetch(
				`${API_BASE_URL}/v2/projects/${projectId}/share-gate`,
				{
					method: "POST",
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(payload),
				},
			);
			if (!res.ok) {
				const data = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, data);
			}
			return res.json();
		},
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
			queryClient.invalidateQueries({ queryKey: ["v2", "workspaces"] });
			toast.success(t`Participant link unlocked`);
			onClose();
		},
		onError: (err) => {
			if (errorCode(err) === "share_gate.needs_org_admin") {
				setNeedsOrgAdminError(true);
				return;
			}
			notifyError(err);
		},
	});

	const canSubmit =
		Boolean(trimmedHostName || confirmedOrganiser) &&
		(!legalTouched || !consentSelected || urlValid) &&
		!mutation.isPending;

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`Before you share with participants`}
			centered
			size="md"
			data-testid="share-gate-modal"
		>
			<Stack gap="md">
				<TextInput
					label={t`Who is hosting this project?`}
					description={t`Participants see this exact name before recording starts.`}
					placeholder={t`e.g. City of Utrecht or Community Health Team`}
					value={hostName}
					onChange={(e) => {
						setHostName(e.currentTarget.value);
						if (needsOrgAdminError) setNeedsOrgAdminError(false);
					}}
					maxLength={255}
					required={!confirmedOrganiser}
					data-testid="share-gate-host-name"
				/>

				<Paper withBorder p="sm">
					<Stack gap="xs">
						<Text size="xs" c="dimmed">
							<Trans>What participants will see</Trans>
						</Text>
						<Text size="sm" data-testid="share-gate-preview">
							<Trans>
								{previewName} is responsible for how your data is used in this
								project. dembrane processes your conversation on their behalf.
							</Trans>
						</Text>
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
										value="client-managed"
										label={LEGAL_BASIS_LABELS["client-managed"]()}
									/>
									<Radio value="consent" label={LEGAL_BASIS_LABELS.consent()} />
									{(isDembraneEmail || legalBasis === "dembrane-events") && (
										<Radio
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
								name. Ask an admin to confirm it here or in organisation
								settings.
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
						variant="default"
						onClick={onClose}
						disabled={mutation.isPending}
					>
						<Trans>Cancel</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
};
