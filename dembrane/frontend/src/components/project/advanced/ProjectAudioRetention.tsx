import { Trans } from "@lingui/react/macro";
import { Button, Divider, Text } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ProjectSettingsSection } from "@/components/project/ProjectSettingsSection";
import { apiJson } from "@/lib/apiJson";
import { formatDay } from "@/lib/formatDate";
import { testId } from "@/lib/testUtils";

export interface AudioStatus {
	/** `off`: nothing is deleted here, so there is nothing to say. */
	state: "off" | "automatic" | "scheduled" | "kept" | "deleted";
	project_name: string;
	delete_on: string | null;
	/** With any state but `deleted`: part of the audio is gone and the rest is here. */
	deleted_on: string | null;
	can_keep: boolean;
}

const State = ({ status }: { status: AudioStatus }) => {
	if (status.state === "scheduled" && status.delete_on) {
		const date = formatDay(status.delete_on);
		return <Trans>The audio of this project will be deleted on {date}.</Trans>;
	}
	if (status.state === "deleted" && status.deleted_on) {
		const date = formatDay(status.deleted_on);
		return <Trans>The audio was deleted on {date}</Trans>;
	}
	if (status.state === "kept")
		return <Trans>The audio of this project is kept.</Trans>;
	if (status.state === "off")
		return (
			<Trans>The audio of this project is not deleted automatically.</Trans>
		);
	return (
		<Trans>
			After 30 days without activity we email your organisation's admins, and
			delete the audio 30 days later.
		</Trans>
	);
};

const Line = ({ status }: { status: AudioStatus }) => {
	if (status.state === "deleted" || !status.deleted_on)
		return <State status={status} />;
	const date = formatDay(status.deleted_on);
	return (
		<>
			<Trans>Part of the audio was deleted on {date}.</Trans>{" "}
			<State status={status} />
		</>
	);
};

/**
 * When this project's audio is deleted after inactivity, and the one way to keep it. A line in
 * the project's settings, and by itself on the page the email links to (`alone`), which an
 * organisation admin can open without being in the project's workspace.
 */
export const ProjectAudioRetention = ({
	projectId,
	alone = false,
}: {
	projectId: string;
	alone?: boolean;
}) => {
	const client = useQueryClient();
	const queryKey = ["v2", "projects", projectId, "audio"];
	const path = `/v2/projects/${projectId}/audio`;
	const { data, isError } = useQuery({
		queryFn: () => apiJson<AudioStatus>(path),
		queryKey,
	});
	const change = useMutation({
		mutationFn: (keep: boolean) =>
			apiJson<AudioStatus>(`${path}/keep`, {
				method: keep ? "POST" : "DELETE",
			}),
		onSuccess: (status) => client.setQueryData(queryKey, status),
	});
	if (isError && alone)
		return (
			<Text size="sm" p="lg">
				<Trans>This project was not found.</Trans>
			</Text>
		);
	if (!data || (data.state === "off" && !data.deleted_on && !alone))
		return null;
	const kept = data.state === "kept";
	return (
		<>
			{!alone && <Divider />}
			<ProjectSettingsSection
				title={alone ? data.project_name : <Trans>Audio</Trans>}
				align="start"
			>
				<Text size="sm" {...testId("project-audio-line")}>
					<Line status={data} />
				</Text>
				{data.can_keep && data.state !== "deleted" && data.state !== "off" && (
					<Button
						variant="outline"
						loading={change.isPending}
						onClick={() => change.mutate(!kept)}
						{...testId("project-audio-keep")}
					>
						{kept ? (
							<Trans>Stop keeping audio</Trans>
						) : (
							<Trans>Keep audio</Trans>
						)}
					</Button>
				)}
			</ProjectSettingsSection>
		</>
	);
};
