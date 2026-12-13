import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Checkbox,
	Group,
	Loader,
	Stack,
	Text,
	Textarea,
	Title,
} from "@mantine/core";
import { NotePencil, PaperPlaneTilt, PushPin } from "@phosphor-icons/react";
import { type CSSProperties, type KeyboardEvent, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import { type CrmNoteRecord, useCreateCrmNote, useCrmNotes } from "./api";

export interface CrmNotesSectionProps {
	orgId: string;
	dealId?: string;
	enabled?: boolean;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

function formatNoteTimestamp(iso: string): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return new Intl.DateTimeFormat("en-GB", {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(parsed);
}

function resolveAuthorLabel(note: CrmNoteRecord): string {
	if (note.author_name && note.author_email) {
		return `${note.author_name} (${note.author_email})`;
	}
	return note.author_name ?? note.author_email ?? t`Staff`;
}

export function CrmNotesSection({
	orgId,
	dealId,
	enabled = true,
}: CrmNotesSectionProps) {
	const { write: canEdit } = useStaffGrant("staff:accounts");
	const notesQuery = useCrmNotes(orgId, dealId, { enabled });
	const createNote = useCreateCrmNote();

	const [draft, setDraft] = useState("");
	const [pinned, setPinned] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);

	const notes = notesQuery.data ?? [];

	const handleSubmit = async () => {
		const trimmed = draft.trim();
		if (!trimmed || createNote.isPending) return;
		setSubmitError(null);
		try {
			await createNote.mutateAsync({
				body: trimmed,
				deal_id: dealId ?? null,
				orgId,
				pinned,
			});
			setDraft("");
			setPinned(false);
		} catch (err) {
			setSubmitError(
				err instanceof Error ? err.message : t`Could not save note.`,
			);
		}
	};

	const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
			event.preventDefault();
			void handleSubmit();
		}
	};

	return (
		<Box
			p="md"
			data-testid="crm-notes-section"
			style={{ border: "1px solid var(--border-subtle)" }}
		>
			<Stack gap="md">
				<Group justify="space-between" align="flex-start" gap="sm">
					<Group gap="xs" align="center">
						<NotePencil size={20} weight="light" />
						<Stack gap={0}>
							<Title order={4}>
								<Trans>Call and activity notes</Trans>
							</Title>
							<Text size="xs" c="dimmed" style={TABULAR}>
								{notes.length === 1 ? (
									<Trans>1 note logged</Trans>
								) : (
									<Trans>{notes.length} notes logged</Trans>
								)}
							</Text>
						</Stack>
					</Group>
				</Group>

				{canEdit && (
					<Stack gap={24}>
						<Textarea
							aria-label={t`Call note or next step`}
							placeholder={t`Log a call summary, stakeholder context, or next step...`}
							minRows={2}
							autosize
							value={draft}
							onChange={(event) => setDraft(event.currentTarget.value)}
							onKeyDown={handleComposerKeyDown}
						/>

						{submitError && (
							<Alert color="red">
								<Text size="sm">{submitError}</Text>
							</Alert>
						)}

						<Group justify="space-between" align="center" gap="sm" wrap="wrap">
							<Group justify="flex-start" gap="sm" align="center">
								<Button
									size="xs"
									variant="outline"
									leftSection={<PaperPlaneTilt size={16} weight="light" />}
									disabled={!draft.trim() || createNote.isPending}
									loading={createNote.isPending}
									onClick={() => void handleSubmit()}
								>
									<Trans>Log note</Trans>
								</Button>
								<Checkbox
									size="xs"
									label={t`Pin note`}
									checked={pinned}
									onChange={(event) => setPinned(event.currentTarget.checked)}
								/>
							</Group>

							<Text size="xs" c="dimmed">
								<Trans>Shortcut: cmd+enter or ctrl+enter</Trans>
							</Text>
						</Group>
					</Stack>
				)}

				{notesQuery.isLoading ? (
					<Box py="sm" style={{ borderTop: "1px solid var(--border-subtle)" }}>
						<Group gap="sm">
							<Loader size="xs" />
							<Text size="sm" c="dimmed">
								<Trans>Loading notes...</Trans>
							</Text>
						</Group>
					</Box>
				) : notesQuery.isError ? (
					<Alert color="red">
						<Text size="sm">
							<Trans>Could not load notes.</Trans>
						</Text>
					</Alert>
				) : notes.length === 0 ? (
					<Box py="sm" style={{ borderTop: "1px solid var(--border-subtle)" }}>
						<Text size="sm" c="dimmed" data-testid="crm-notes-empty">
							<Trans>No call notes or next steps logged yet.</Trans>
						</Text>
					</Box>
				) : (
					<Stack gap={0} data-testid="crm-notes-feed">
						{notes.map((note) => (
							<Box
								key={note.id}
								py="sm"
								data-testid={`crm-note-${note.id}`}
								style={{ borderTop: "1px solid var(--border-subtle)" }}
							>
								<Stack gap="xs">
									<Group
										justify="space-between"
										align="center"
										gap="sm"
										wrap="wrap"
									>
										<Group gap="xs" align="center" wrap="wrap">
											<Text size="xs" c="primary">
												<b>{resolveAuthorLabel(note)}</b>
											</Text>
											{note.pinned && (
												<Badge
													size="xs"
													variant="outline"
													color="primary"
													leftSection={<PushPin size={16} weight="light" />}
												>
													<Trans>Pinned</Trans>
												</Badge>
											)}
											{!dealId && note.deal_id && (
												<Anchor
													component={I18nLink}
													to={`/staff/deals/${note.deal_id}`}
													size="xs"
													c="primary"
												>
													{note.deal_name ?? t`Linked deal`}
												</Anchor>
											)}
										</Group>
										<Text size="xs" c="dimmed" style={TABULAR}>
											{formatNoteTimestamp(note.created_at)}
										</Text>
									</Group>
									<Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
										{note.body}
									</Text>
								</Stack>
							</Box>
						))}
					</Stack>
				)}
			</Stack>
		</Box>
	);
}
