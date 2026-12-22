import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Combobox,
	Group,
	Loader,
	Modal,
	Select,
	Stack,
	Switch,
	Text,
	Textarea,
	TextInput,
	useCombobox,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { draftId, sentBefore } from "../api";
import { workspaceLabel } from "../labels";
import { OfflineNote } from "../parts";
import { type PersonMatch, usePeopleSearch, useStaffOpen } from "./api";

const UNPLACED = "unplaced";

type Person = PersonMatch & { email: string };

const personLabel = (p: PersonMatch) =>
	[p.email, p.name].filter(Boolean).join(" · ");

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
	const [person, setPerson] = useState<Person | null>(null);
	const [where, setWhere] = useState(UNPLACED);
	const [subject, setSubject] = useState("");
	const [body, setBody] = useState("");
	const ready =
		(internal || !!person) && subject.trim() !== "" && body.trim() !== "";
	// One id per ticket being written; an edited resend after a refusal gets a new one.
	const [id, setId] = useState(draftId);
	const workspaces = (person?.orgs ?? []).flatMap((o) =>
		o.workspaces.map((w) => ({
			label: workspaceLabel(w.name, o.name),
			value: w.id,
		})),
	);

	const pickPerson = (p: Person | null) => {
		setPerson(p);
		// A person in exactly one workspace most likely asks about that one.
		const only = p?.orgs.flatMap((o) => o.workspaces) ?? [];
		setWhere(only.length === 1 ? only[0].id : UNPLACED);
	};

	const send = () =>
		open.mutate(
			{
				body,
				id,
				internal,
				requester_email: internal ? null : (person?.email ?? null),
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
				data-testid="new-ticket-form-internal-switch"
				label={t`Internal`}
				description={t`For the team only. No customer sees it.`}
				checked={internal}
				onChange={(e) => setInternal(e.currentTarget.checked)}
			/>
			{!internal && (
				<>
					<CustomerSearch person={person} onPick={pickPerson} />
					<Select
						label={t`Workspace`}
						placeholder={t`Pick a customer first`}
						data={
							person
								? [
										{ label: t`Not in a workspace`, value: UNPLACED },
										...workspaces,
									]
								: []
						}
						value={person ? where : null}
						onChange={(v) => setWhere(v ?? UNPLACED)}
						allowDeselect={false}
						disabled={!person}
						data-testid="support-new-workspace"
					/>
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
			<ErrorNotice error={open.error} onRetry={send} inSupport />
			<OfflineNote waiting={open.isPaused} />
			<Group>
				<Button
					data-testid="new-ticket-form-open-ticket-button"
					onClick={send}
					disabled={!ready}
					loading={open.isPending}
				>
					<Trans>Open ticket</Trans>
				</Button>
			</Group>
		</Stack>
	);
}

/** Finds a person by part of their email, name, org or workspace; the field then holds their email. */
function CustomerSearch({
	person,
	onPick,
}: {
	person: Person | null;
	onPick: (p: Person | null) => void;
}) {
	const combobox = useCombobox();
	const [text, setText] = useState("");
	const [q] = useDebouncedValue(text.trim(), 300);
	const found = usePeopleSearch(q);
	const people = (found.data?.people ?? []).filter(
		(p): p is Person => !!p.email,
	);
	const typed = text.trim();
	// From the first keystroke until the people arrive: a loader in place of stale or no rows.
	const asking = typed.length >= 2 && (q !== typed || found.isFetching);

	return (
		<Combobox
			store={combobox}
			onOptionSubmit={(v) => {
				const p = people.find((p) => p.user_id === v) ?? null;
				onPick(p);
				if (p) setText(p.email);
				combobox.closeDropdown();
			}}
		>
			<Combobox.Target>
				<TextInput
					label={t`Customer email`}
					placeholder={t`Part of an email, name, organisation or workspace`}
					value={text}
					onChange={(e) => {
						setText(e.currentTarget.value);
						onPick(null);
						combobox.openDropdown();
					}}
					onClick={() => combobox.openDropdown()}
					onFocus={() => combobox.openDropdown()}
					onBlur={() => combobox.closeDropdown()}
					maxLength={255}
					data-testid="support-new-customer"
				/>
			</Combobox.Target>
			<Combobox.Dropdown hidden={typed.length < 2 || !!person}>
				<Combobox.Options mah={320} style={{ overflowY: "auto" }}>
					{asking && (
						<Combobox.Empty>
							<Group gap="xs" justify="center">
								<Loader size={14} />
								<Trans>Searching…</Trans>
							</Group>
						</Combobox.Empty>
					)}
					{!asking &&
						people.map((p) => (
							<Combobox.Option key={p.user_id} value={p.user_id}>
								<Text size="sm">{personLabel(p)}</Text>
								{p.orgs.length > 0 && (
									<Text size="xs" c="dimmed">
										{p.orgs.map((o) => o.name).join(", ")}
									</Text>
								)}
							</Combobox.Option>
						))}
					{!asking && found.isSuccess && people.length === 0 && (
						<Combobox.Empty>
							<Trans>No one matches</Trans>
						</Combobox.Empty>
					)}
					{!asking && found.error && (
						<Combobox.Empty>
							<Trans>Search failed. Type again to retry.</Trans>
						</Combobox.Empty>
					)}
				</Combobox.Options>
			</Combobox.Dropdown>
		</Combobox>
	);
}
