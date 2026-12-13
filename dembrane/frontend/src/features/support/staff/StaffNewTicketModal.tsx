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
import { I18nLink } from "@/components/common/i18nLink";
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

const newDraft = () => ({ body: "", id: draftId(), subject: "" });

function NewTicketForm({ onOpened }: { onOpened: () => void }) {
	const navigate = useI18nNavigate();
	const open = useStaffOpen();
	const [internal, setInternal] = useState(false);
	const [person, setPerson] = useState<Person | null>(null);
	const [where, setWhere] = useState(UNPLACED);
	// Only the unaddressed customer draft can follow the first selection.
	// An internal draft and each named customer have separate words and retry IDs.
	const [drafts, setDrafts] = useState<
		Record<string, ReturnType<typeof newDraft>>
	>(() => ({
		internal: newDraft(),
		unaddressed: newDraft(),
	}));
	const key = internal ? "internal" : (person?.user_id ?? "unaddressed");
	const { subject, body, id } = drafts[key];
	const change = (
		patch: Partial<Pick<ReturnType<typeof newDraft>, "subject" | "body">>,
	) => setDrafts((all) => ({ ...all, [key]: { ...all[key], ...patch } }));
	const prior = sentBefore(open.error);
	const ready =
		!prior &&
		!open.isPending &&
		(internal || !!person) &&
		subject.trim() !== "" &&
		body.trim() !== "";
	const workspaces = (person?.orgs ?? []).flatMap((o) =>
		o.workspaces.map((w) => ({
			label: workspaceLabel(w.name, o.name),
			value: w.id,
		})),
	);

	const pickPerson = (p: Person | null) => {
		if (open.isPending) return;
		open.reset();
		if (p) {
			const first = drafts.unaddressed;
			const fresh = newDraft();
			setDrafts((all) => ({
				...all,
				[p.user_id]:
					first.subject || first.body ? first : (all[p.user_id] ?? first),
				unaddressed: fresh,
			}));
		}
		setPerson(p);
		// A person in exactly one workspace most likely asks about that one.
		const only = p?.orgs.flatMap((o) => o.workspaces) ?? [];
		setWhere(only.length === 1 ? only[0].id : UNPLACED);
	};

	const send = () => {
		if (!ready) return;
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
				onSuccess: (ticket) => {
					navigate(`/staff/support/${ticket.id}`);
					onOpened();
				},
			},
		);
	};

	return (
		<Stack>
			<Switch
				label={t`Internal`}
				description={t`For the team only. No customer sees it.`}
				checked={internal}
				disabled={open.isPending}
				onChange={(e) => {
					open.reset();
					setInternal(e.currentTarget.checked);
				}}
			/>
			{!internal && (
				<>
					<CustomerSearch
						person={person}
						onPick={pickPerson}
						disabled={open.isPending}
					/>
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
						disabled={!person || open.isPending}
						data-testid="support-new-workspace"
					/>
					{person && workspaces.length === 0 && (
						<Text role="status" size="sm">
							<Trans>
								This customer has no listed workspace. You can open a ticket
								without one.
							</Trans>
						</Text>
					)}
				</>
			)}
			<TextInput
				label={t`Subject`}
				value={subject}
				disabled={open.isPending || prior}
				onChange={(e) => change({ subject: e.currentTarget.value })}
				maxLength={255}
			/>
			<Textarea
				label={t`Message`}
				value={body}
				disabled={open.isPending || prior}
				onChange={(e) => change({ body: e.currentTarget.value })}
				autosize
				minRows={4}
				maxRows={12}
				maxLength={8000}
			/>
			{prior ? (
				<Text role="alert" size="sm">
					<Trans>An earlier version of this ticket was already saved.</Trans>{" "}
					<I18nLink to={`/staff/support/${id}`}>
						<Trans>Check the existing ticket</Trans>
					</I18nLink>
				</Text>
			) : (
				<ErrorNotice error={open.error} onRetry={send} inSupport />
			)}
			<OfflineNote waiting={open.isPaused} />
			<Group>
				<Button onClick={send} disabled={!ready} loading={open.isPending}>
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
	disabled,
}: {
	disabled: boolean;
	person: Person | null;
	onPick: (p: Person | null) => void;
}) {
	const combobox = useCombobox();
	const [text, setText] = useState("");
	const [q] = useDebouncedValue(text.trim(), 300);
	const found = usePeopleSearch(person ? "" : q);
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
				if (disabled || asking || !found.isSuccess) return;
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
					value={person?.email ?? text}
					disabled={disabled}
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
						found.isSuccess &&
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
