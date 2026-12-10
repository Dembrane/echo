import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Button,
	Drawer,
	Group,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { type DataRoomResource, submitDataRoomQuestion } from "./api";

/** `resource` is the document the question is about; null asks about the room. */
export function AskQuestionDrawer({
	orgId,
	opened,
	resource,
	accountLeadName,
	onClose,
}: {
	orgId: string;
	opened: boolean;
	resource: DataRoomResource | null;
	accountLeadName: string;
	onClose: () => void;
}) {
	return (
		<Drawer
			opened={opened}
			onClose={onClose}
			position="right"
			size="md"
			title={t`Ask a question`}
		>
			{opened && (
				<AskBody
					key={resource?.id ?? "room"}
					orgId={orgId}
					resource={resource}
					accountLeadName={accountLeadName}
					onClose={onClose}
				/>
			)}
		</Drawer>
	);
}

function AskBody({
	orgId,
	resource,
	accountLeadName,
	onClose,
}: {
	orgId: string;
	resource: DataRoomResource | null;
	accountLeadName: string;
	onClose: () => void;
}) {
	const versionLabel = resource?.version
		? ` v${resource.version.replace(/^v/, "")}`
		: "";
	const contextLabel = resource ? `${resource.title}${versionLabel}` : null;
	const [subject, setSubject] = useState(
		resource ? t`Question about ${resource.title}` : "",
	);
	const [body, setBody] = useState("");
	const send = useMutation({
		mutationFn: () =>
			submitDataRoomQuestion(orgId, {
				body: body.trim(),
				document_id:
					resource?.entry_kind === "account_document" ? resource.id : undefined,
				resource_slug: resource?.slug ?? undefined,
				resource_title: contextLabel ?? undefined,
				subject: subject.trim(),
			}),
	});

	if (send.isSuccess) {
		return (
			<Stack gap="md" data-testid="question-sent">
				<Alert color="green">
					<Trans>
						Thank you. {accountLeadName} and the dembrane team will answer you
						directly by email.
					</Trans>
				</Alert>
				<Group>
					<Button onClick={onClose}>
						<Trans>Close</Trans>
					</Button>
				</Group>
			</Stack>
		);
	}

	const ready = subject.trim().length > 0 && body.trim().length > 0;
	return (
		<Stack gap="md">
			{contextLabel && (
				<Group gap="xs">
					<Text size="sm" c="dimmed">
						<Trans>Asking about:</Trans>
					</Text>
					<Badge color="gray">{contextLabel}</Badge>
				</Group>
			)}
			<TextInput
				label={t`Subject`}
				value={subject}
				onChange={(e) => setSubject(e.currentTarget.value)}
				required
			/>
			<Textarea
				label={t`Your question`}
				value={body}
				onChange={(e) => setBody(e.currentTarget.value)}
				minRows={6}
				autosize
				required
			/>
			<Text size="sm" c="dimmed">
				<Trans>
					The dembrane team answers you directly. Write in your own language; we
					translate automatically.
				</Trans>
			</Text>
			{send.isError && (
				<Alert color="red">
					<Trans>Your question could not be sent. Try again in a moment.</Trans>
				</Alert>
			)}
			<Group>
				<Button
					variant="filled"
					disabled={!ready}
					loading={send.isPending}
					onClick={() => send.mutate()}
				>
					<Trans>Send question</Trans>
				</Button>
			</Group>
		</Stack>
	);
}
