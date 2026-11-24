import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Modal,
	Radio,
	Select,
	Stack,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useState } from "react";
import { useLocation } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useWorkspace } from "@/hooks/useWorkspace";
import { canRaiseSupport } from "@/lib/roles";
import { useRaiseTicket } from "./api";
import { categoryLabel, TOPIC_ORDER, TOPICS, type Topic } from "./labels";
import { pageUrl } from "./origin";
import { WhoCanSee } from "./parts";

export function NewTicketModal({
	opened,
	onClose,
}: {
	opened: boolean;
	onClose: () => void;
}) {
	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={<Trans>New ticket</Trans>}
			size="lg"
		>
			<NewTicketForm onRaised={onClose} />
		</Modal>
	);
}

function NewTicketForm({ onRaised }: { onRaised: () => void }) {
	const { workspaceId, workspaces } = useWorkspace();
	const { state } = useLocation();
	const navigate = useI18nNavigate();
	const raise = useRaiseTicket();
	const places = workspaces.filter((w) => canRaiseSupport(w.role));
	const [picked, setPicked] = useState<string | null>(null);
	const where =
		picked ??
		(places.find((w) => w.id === workspaceId) ?? places[0])?.id ??
		null;
	const [topic, setTopic] = useState<Topic | null>(null);
	const [subject, setSubject] = useState("");
	const [body, setBody] = useState("");
	const [priv, setPriv] = useState(false);
	const ready = topic !== null && subject.trim() !== "" && body.trim() !== "";

	const send = () => {
		if (!topic) return;
		raise.mutate(
			{
				body,
				kind: TOPICS[topic].kind,
				page_url: pageUrl(state),
				private: priv,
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
					data={places.map((w) => ({ label: w.name, value: w.id }))}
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
				autosize
				minRows={4}
				maxRows={12}
				maxLength={8000}
			/>
			<WhoCanSee value={priv} onChange={setPriv} />
			{raise.error && <ErrorNotice error={raise.error} />}
			<Group>
				<Button onClick={send} disabled={!ready} loading={raise.isPending}>
					<Trans>Send</Trans>
				</Button>
			</Group>
		</Stack>
	);
}
