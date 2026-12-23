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
	delete_on: string | null;
	deleted_on: string | null;
	can_keep: boolean;
}

const Line = ({ status }: { status: AudioStatus }) => {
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
	return (
		<Trans>
			After 30 days without activity we email your organisation's admins, and
			delete the audio 30 days later.
		</Trans>
	);
};

/** When this project's audio is deleted after inactivity, and the one way to keep it. */
export const ProjectAudioRetention = ({ projectId }: { projectId: string }) => {
	const client = useQueryClient();
	const queryKey = ["v2", "projects", projectId, "audio"];
	const path = `/v2/projects/${projectId}/audio`;
	const { data } = useQuery({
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
	if (!data || data.state === "off") return null;
	const kept = data.state === "kept";
	return (
		<>
			<Divider />
			<ProjectSettingsSection title={<Trans>Audio</Trans>} align="start">
				<Text size="sm" {...testId("project-audio-line")}>
					<Line status={data} />
				</Text>
				{data.can_keep && data.state !== "deleted" && (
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
