import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Button, Stack, Text } from "@mantine/core";
import { DownloadSimpleIcon } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Section } from "@/components/common/SectionLayout";
import { notifyError } from "@/components/error/notifyError";
import { formatDay } from "@/lib/formatDate";
import classes from "./AccessReportPanel.module.css";
import { type AccessReport, downloadReportCsv } from "./api";
import { builtInRoleName } from "./permissions";

const day = (v: string | null) => (v ? formatDay(v) : "");
const dotted = (...parts: (string | null | false)[]) =>
	parts.filter(Boolean).join(" · ");

/** One list of the report that is not about people's memberships, with its own file. */
const Listed = ({
	orgId,
	file,
	title,
	none,
	rows,
}: {
	orgId: string;
	file: "invitations" | "agents" | "webhooks";
	title: ReactNode;
	none: ReactNode;
	rows: { key: string; name: string; lines: string[] }[];
}) => {
	const { i18n } = useLingui();
	const download = useMutation({
		mutationFn: () => downloadReportCsv(orgId, file, i18n.locale),
		onError: (e: Error) => void notifyError(e),
	});
	return (
		<Section
			wide
			title={title}
			action={
				rows.length > 0 && (
					<Button
						variant="outline"
						leftSection={<DownloadSimpleIcon size={16} />}
						loading={download.isPending}
						onClick={() => download.mutate()}
					>
						<Trans>Download CSV</Trans>
					</Button>
				)
			}
		>
			{rows.length === 0 ? (
				<Text size="sm" c="dimmed">
					{none}
				</Text>
			) : (
				<div className={classes.stack} data-testid={`access-${file}`}>
					{rows.map((row) => (
						<Stack key={row.key} gap={0}>
							<Text size="sm" style={{ overflowWrap: "anywhere" }}>
								{row.name}
							</Text>
							{row.lines.map((line) => (
								<Text key={line} size="xs" c="dimmed">
									{line}
								</Text>
							))}
						</Stack>
					))}
				</div>
			)}
		</Section>
	);
};

/** What else can reach the organisation's data: who is on the way in, and what sends it out. */
export const AccessConnections = ({
	orgId,
	report,
}: {
	orgId: string;
	report: AccessReport;
}) => {
	const invitations = (report.invitations ?? []).map((i) => {
		const inviter = i.invited_by;
		const sent = day(i.invited_at);
		const ends = day(i.expires_at);
		return {
			key: `${i.email}:${i.workspace_name}:${i.project_name}`,
			lines: [
				dotted(
					i.workspace_name ?? t`Whole organisation`,
					i.project_name,
					builtInRoleName(i.role),
				),
				dotted(
					inviter ? t`Invited by ${inviter} on ${sent}` : t`Invited ${sent}`,
					t`Ends ${ends}`,
				),
			],
			name: i.email,
		};
	});
	const agents = (report.agents ?? []).map((a) => {
		const connected = day(a.connected_at);
		const used = day(a.last_used_at);
		const ends = day(a.expires_at);
		const person = a.dembrane_support
			? dotted(a.name, t`dembrane support`)
			: dotted(a.name, a.email);
		return {
			key: `${a.user_id}:${a.agent}:${a.connected_at}`,
			lines: [
				t`Acts as ${person}`,
				dotted(
					t`Connected ${connected}`,
					used ? t`Last used ${used}` : t`Not used yet`,
					t`Ends ${ends}`,
				),
			],
			name: a.agent,
		};
	});
	const webhooks = (report.webhooks ?? []).map((w) => {
		const host = w.host;
		const adder = w.created_by;
		return {
			key: `${w.workspace_name}:${w.project_name}:${w.name}:${w.created_at}`,
			lines: [
				dotted(w.workspace_name, w.project_name),
				dotted(
					t`Sends to ${host}`,
					w.status !== "published" && t`Off`,
					adder ? t`Added by ${adder}` : null,
				),
			],
			name: w.name || host,
		};
	});
	return (
		<>
			<Listed
				orgId={orgId}
				file="invitations"
				title={<Trans>Open invitations</Trans>}
				none={<Trans>No invitations are waiting.</Trans>}
				rows={invitations}
			/>
			<Listed
				orgId={orgId}
				file="agents"
				title={<Trans>Connected agents</Trans>}
				none={<Trans>No agents are connected.</Trans>}
				rows={agents}
			/>
			<Listed
				orgId={orgId}
				file="webhooks"
				title={<Trans>Webhooks</Trans>}
				none={<Trans>No webhooks are set up.</Trans>}
				rows={webhooks}
			/>
		</>
	);
};
