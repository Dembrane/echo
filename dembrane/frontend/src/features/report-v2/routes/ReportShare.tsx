import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	CopyButton,
	Group,
	Modal,
	Stack,
	Switch,
	Text,
	Textarea,
} from "@mantine/core";
import { ArrowSquareOutIcon, CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { PARTICIPANT_BASE_URL } from "@/config";
import { testId } from "@/lib/testUtils";
import { useUpdateReportV2Mutation } from "../api";
import type { ReportV2Detail } from "../contract/contract.gen";
import classes from "./ReportV2Route.module.css";

function Copy({ value, label }: { value: string; label: string }) {
	return (
		<CopyButton value={value}>
			{({ copied, copy }) => (
				<Button
					variant="default"
					size="sm"
					onClick={copy}
					leftSection={
						copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />
					}
				>
					{copied ? <Trans>Copied</Trans> : label}
				</Button>
			)}
		</CopyButton>
	);
}

/** The ordinary link follows the project's public report. The frame only
 * ever reads this one map through the public, verified-only endpoint. */
export function ReportShare({
	canManage,
	detail,
	projectId,
	language,
	onClose,
}: {
	canManage: boolean;
	detail: ReportV2Detail;
	projectId: string;
	language: string;
	onClose: () => void;
}) {
	const mutation = useUpdateReportV2Mutation();
	const published = detail.status === "published";
	const link = `${PARTICIPANT_BASE_URL}/${encodeURIComponent(language)}/${encodeURIComponent(projectId)}/report`;
	const frame = `<iframe src="${link}/embed/${detail.id}" title="${t`Report map`}" width="100%" height="720" loading="lazy" referrerpolicy="no-referrer" style="border:0"></iframe>`;
	const update = (payload: {
		status?: "published" | "archived";
		show_portal_link?: boolean;
	}) => {
		if (!mutation.isPending)
			mutation.mutate({ payload, projectId, reportId: detail.id });
	};
	const requested = mutation.variables?.payload;
	const confirmed =
		requested &&
		(requested.status
			? requested.status === detail.status
			: requested.show_portal_link === detail.show_portal_link);
	return (
		<Modal
			opened
			onClose={onClose}
			title={t`Share report map`}
			centered
			size="lg"
		>
			<Stack gap="md">
				{mutation.error && !confirmed && <ErrorNotice error={mutation.error} />}
				<Text size="sm" c="dimmed">
					<Trans>
						Only approved points appear in the public map. Quotes, participant
						details and transcripts stay private.
					</Trans>
				</Text>
				{!published ? (
					<>
						<Text size="sm">
							<Trans>
								Publishing replaces the current public report and may email
								subscribers. Previous versions stay in your history.
							</Trans>
						</Text>
						<Group gap="sm">
							<Button
								variant="filled"
								data-wrap
								loading={mutation.isPending}
								onClick={() => update({ status: "published" })}
								{...testId("report-v2-publish")}
							>
								<Trans>Publish</Trans>
							</Button>

							<Button variant="subtle" color="gray" data-wrap onClick={onClose}>
								<Trans>Cancel</Trans>
							</Button>
						</Group>
					</>
				) : (
					<>
						<div
							className={classes.shareLinkBox}
							{...testId("report-v2-public-link")}
						>
							<Text size="sm" className={classes.shareUrl}>
								{link}
							</Text>
							<Group gap="xs">
								<Copy label={t`Copy link`} value={link} />
								<Button
									variant="default"
									size="sm"
									component="a"
									href={link}
									target="_blank"
									rel="noopener noreferrer"
									leftSection={<ArrowSquareOutIcon size={16} />}
								>
									<Trans>Open</Trans>
								</Button>
							</Group>
						</div>
						{canManage && (
							<Switch
								label={t`Include portal link`}
								description={t`Show an Add your voice link on the published report.`}
								checked={detail.show_portal_link}
								disabled={mutation.isPending}
								onChange={(event) =>
									update({ show_portal_link: event.currentTarget.checked })
								}
							/>
						)}
						<Textarea
							label={t`Embed this version`}
							readOnly
							rows={4}
							value={frame}
							onFocus={(e) => e.currentTarget.select()}
							description={t`The link follows the current public report. The embed works only while this version is published.`}
							{...testId("report-v2-embed-code")}
						/>
						<Group justify="space-between">
							<Copy label={t`Copy embed code`} value={frame} />
							{canManage && (
								<Button
									variant="subtle"
									disabled={mutation.isPending}
									onClick={() => update({ status: "archived" })}
								>
									<Trans>Unpublish</Trans>
								</Button>
							)}
						</Group>
					</>
				)}
			</Stack>
		</Modal>
	);
}
