import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Modal,
	Radio,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useState } from "react";
import { useLocation } from "react-router";
import {
	AddImagesButton,
	ImageDraftList,
	useImageDrafts,
} from "@/components/common/ImageDrafts";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useLanguage } from "@/hooks/useLanguage";
import { useWorkspace } from "@/hooks/useWorkspace";
import { canRaiseSupport } from "@/lib/roles";
import { useRaiseTicket } from "./api";
import { clientContext } from "./client";
import {
	categoryLabel,
	TOPIC_ORDER,
	TOPICS,
	type Topic,
	workspaceOption,
} from "./labels";
import { type Compose, pageUrl } from "./origin";

export function NewTicketModal({
	opened,
	onClose,
	draft = null,
}: {
	opened: boolean;
	onClose: () => void;
	draft?: Compose | null;
}) {
	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={<Trans>New ticket</Trans>}
			size="lg"
		>
			{/* A new draft restarts the form, even when it is already open. */}
			<NewTicketForm
				key={JSON.stringify(draft)}
				onRaised={onClose}
				draft={draft}
			/>
		</Modal>
	);
}

function NewTicketForm({
	onRaised,
	draft,
}: {
	onRaised: () => void;
	draft: Compose | null;
}) {
	const { workspaceId, workspaces } = useWorkspace();
	const { state } = useLocation();
	const navigate = useI18nNavigate();
	const { language } = useLanguage();
	const raise = useRaiseTicket();
	const places = workspaces.filter((w) => canRaiseSupport(w.role));
	const [picked, setPicked] = useState<string | null>(null);
	const where =
		picked ??
		(places.find((w) => w.id === workspaceId) ?? places[0])?.id ??
		null;
	const [topic, setTopic] = useState<Topic | null>(draft?.topic ?? null);
	const [subject, setSubject] = useState(draft?.subject ?? "");
	const [body, setBody] = useState("");
	const images = useImageDrafts();
	const ready = topic !== null && subject.trim() !== "" && body.trim() !== "";

	const send = () => {
		if (!topic) return;
		raise.mutate(
			{
				body,
				client: clientContext(language, draft?.error_code),
				files: images.files,
				kind: TOPICS[topic].kind,
				page_url: pageUrl(state),
				subject,
				suggested_category: topic,
				workspace_id: where,
			},
			{
				onSuccess: (ticket) => {
					navigate(`/support/${ticket.id}`, { state });
					onRaised();
				},
			},
		);
	};

	return (
		<Stack>
			<Radio.Group
				label={<Trans>What is it about?</Trans>}
				value={topic}
				onChange={(v) => setTopic(v as Topic)}
			>
				<Group mt="xs">
					{TOPIC_ORDER.map((k) => (
						<Radio key={k} value={k} label={categoryLabel(k)} />
					))}
				</Group>
			</Radio.Group>
			{places.length > 0 && (
				<Select
					label={<Trans>Where?</Trans>}
					data={places.map(workspaceOption)}
					value={where}
					onChange={setPicked}
					allowDeselect={false}
				/>
			)}
			<TextInput
				label={<Trans>Subject</Trans>}
				value={subject}
				onChange={(e) => setSubject(e.currentTarget.value)}
				maxLength={255}
			/>
			<Textarea
				label={<Trans>Tell us more</Trans>}
				value={body}
				onChange={(e) => setBody(e.currentTarget.value)}
				onPaste={images.onPaste}
				placeholder={t`Paste a screenshot here to attach it`}
				autosize
				minRows={4}
				maxRows={12}
				maxLength={8000}
			/>
			<ImageDraftList drafts={images} />
			<Group gap="sm">
				<AddImagesButton drafts={images} variant="default" />
			</Group>
			{raise.error && <ErrorNotice error={raise.error} />}
			<Stack gap="xs">
				<Group>
					<Button onClick={send} disabled={!ready} loading={raise.isPending}>
						<Trans>Send</Trans>
					</Button>
				</Group>
				<Text size="sm" c="dimmed">
					<Trans>You, your admins and dembrane can see this ticket.</Trans>
				</Text>
			</Stack>
		</Stack>
	);
}
