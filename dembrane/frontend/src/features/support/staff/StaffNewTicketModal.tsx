import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Modal,
	Select,
	Stack,
	Switch,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { ApiRequestError } from "@/lib/errors/read";
import { workspaceOption } from "../labels";
import { draftId, sentBefore } from "../api";
import { usePerson, useStaffOpen } from "./api";

const UNPLACED = "unplaced";

export function StaffNewTicketModal({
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
			<NewTicketForm onOpened={onClose} />
		</Modal>
	);
}

function NewTicketForm({ onOpened }: { onOpened: () => void }) {
	const navigate = useI18nNavigate();
	const open = useStaffOpen();
	const [internal, setInternal] = useState(false);
	const [email, setEmail] = useState("");
	const [looked] = useDebouncedValue(email.trim(), 300);
	const person = usePerson(internal || !looked.includes("@") ? "" : looked);
	const settled = email.trim() === looked;
	const unknown =
		settled &&
		person.error instanceof ApiRequestError &&
		person.error.status === 404;
	const workspaces = settled ? person.data?.workspaces : undefined;
	const [where, setWhere] = useState(UNPLACED);
	const [subject, setSubject] = useState("");
	const [body, setBody] = useState("");
	const ready =
		(internal || !!workspaces) && subject.trim() !== "" && body.trim() !== "";
	// One id per ticket being written; an edited resend after a refusal gets a new one.
	const [id, setId] = useState(draftId);

	const send = () =>
		open.mutate(
			{
				body,
				id,
				internal,
				requester_email: internal ? null : looked,
				subject,
				workspace_id: internal || where === UNPLACED ? null : where,
			},
			{
				onError: (err) => {
					if (sentBefore(err)) setId(draftId());
				},
				onSuccess: (ticket) => {
					navigate(`/admin/support/${ticket.id}`);
					onOpened();
				},
			},
		);

	return (
		<Stack>
			<Switch
				label={t`Internal`}
				description={t`For the team only. No customer sees it.`}
				checked={internal}
				onChange={(e) => setInternal(e.currentTarget.checked)}
			/>
			{!internal && (
				<>
					<TextInput
						label={t`Requester email`}
						type="email"
						value={email}
						onChange={(e) => {
							setEmail(e.currentTarget.value);
							setWhere(UNPLACED);
						}}
						error={unknown && t`No one with this email`}
						maxLength={255}
					/>
					{workspaces && (
						<Select
							label={t`Workspace`}
							data={[
								{ label: t`Not in a workspace`, value: UNPLACED },
								...workspaces.map(workspaceOption),
							]}
							value={where}
							onChange={(v) => setWhere(v ?? UNPLACED)}
							allowDeselect={false}
						/>
					)}
				</>
			)}
			<TextInput
				label={t`Subject`}
				value={subject}
				onChange={(e) => setSubject(e.currentTarget.value)}
				maxLength={255}
			/>
			<Textarea
				label={t`Message`}
				value={body}
				onChange={(e) => setBody(e.currentTarget.value)}
				autosize
				minRows={4}
				maxRows={12}
				maxLength={8000}
			/>
			{person.error && !unknown && (
				<ErrorNotice
					error={person.error}
					onRetry={() => person.refetch()}
					inSupport
				/>
			)}
			<ErrorNotice error={open.error} onRetry={send} inSupport />
			<Group>
				<Button onClick={send} disabled={!ready} loading={open.isPending}>
					<Trans>Open ticket</Trans>
				</Button>
			</Group>
		</Stack>
	);
}
