import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Button,
	Checkbox,
	Group,
	SegmentedControl,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import { PlusIcon, XIcon } from "@phosphor-icons/react";
import { useState } from "react";
import {
	RECEIPT_FIELD_LABEL_MAX,
	RECEIPT_FIELDS_MAX,
} from "@/lib/receiptTemplate";
import type { HostSettings } from "@/lib/talkCards";
import type { CardRow } from "./cardRows";

const field = (label: string) => ({
	key: crypto.randomUUID().replace(/-/g, ""),
	label,
});

export function demographicsRow(): CardRow {
	const id = crypto.randomUUID();
	return {
		body: t`How do you usually get here, and how long does it take?`,
		host: {
			fields: [field(t`Transport mode`), field(t`Journey duration`)],
			id,
			index: 0,
			kind: "demographics",
			verify: "fields",
		},
		id,
	};
}

type Demographics = Extract<HostSettings, { kind: "demographics" }>;

function FieldList({
	host,
	onChange,
	readOnly,
}: {
	host: Demographics;
	onChange: (host: HostSettings) => void;
	readOnly: boolean;
}) {
	const [adding, setAdding] = useState(false);
	const [draft, setDraft] = useState("");
	const commit = () => {
		const label = draft.trim();
		if (label && host.fields.length < RECEIPT_FIELDS_MAX)
			onChange({ ...host, fields: [...host.fields, field(label)] });
		setAdding(false);
		setDraft("");
	};
	return (
		<Stack gap={5}>
			<Text size="sm" fw={500}>
				<Trans>Fields to collect</Trans>
			</Text>
			<Group gap="xs">
				{host.fields.map(({ key, label }, index) => (
					<TextInput
						key={key}
						style={{ flex: "1 1 10rem" }}
						readOnly={readOnly}
						aria-label={t`Field ${index + 1}`}
						maxLength={RECEIPT_FIELD_LABEL_MAX}
						value={label}
						onChange={(event) => {
							const next = event.currentTarget.value;
							onChange({
								...host,
								fields: host.fields.map((f) =>
									f.key === key ? { ...f, label: next } : f,
								),
							});
						}}
						onBlur={() => {
							if (!label.trim())
								onChange({
									...host,
									fields: host.fields.map((f) =>
										f.key === key ? { ...f, label: t`Answer` } : f,
									),
								});
						}}
						rightSection={
							!readOnly && host.fields.length > 1 ? (
								<ActionIcon
									size="sm"
									variant="subtle"
									color="gray"
									aria-label={t`Remove ${label}`}
									onClick={() =>
										onChange({
											...host,
											fields: host.fields.filter((f) => f.key !== key),
										})
									}
								>
									<XIcon size={15} />
								</ActionIcon>
							) : null
						}
					/>
				))}
				{!readOnly &&
					(adding ? (
						<TextInput
							autoFocus
							style={{ flex: "1 1 10rem" }}
							aria-label={t`New field`}
							placeholder={t`Field name`}
							maxLength={RECEIPT_FIELD_LABEL_MAX}
							value={draft}
							onChange={(event) => setDraft(event.currentTarget.value)}
							onBlur={commit}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									event.currentTarget.blur();
								}
								if (event.key === "Escape") {
									event.preventDefault();
									setAdding(false);
									setDraft("");
								}
							}}
						/>
					) : (
						host.fields.length < RECEIPT_FIELDS_MAX && (
							<Button
								variant="subtle"
								leftSection={<PlusIcon size={16} />}
								onClick={() => setAdding(true)}
							>
								<Trans>Add field</Trans>
							</Button>
						)
					))}
			</Group>
			<Text size="xs" c="dimmed">
				<Trans>
					Only spoken answers are used. These fields stay off shared receipts.
				</Trans>
			</Text>
		</Stack>
	);
}

export function HostAnswerSettings({
	row,
	readOnly,
	onChange,
	verifyOn,
}: {
	row: CardRow;
	readOnly: boolean;
	onChange: (host: HostSettings, enableVerify?: boolean) => void;
	verifyOn: boolean;
}) {
	const host: HostSettings = row.host ?? {
		id: row.id,
		index: 0,
		kind: "question",
		verify: null,
	};
	const structured = host.kind === "demographics";
	const checked = verifyOn && !!host.verify;
	return (
		<Stack gap="xs" mt={4}>
			{structured && (
				<FieldList host={host} onChange={onChange} readOnly={readOnly} />
			)}
			<Group justify="space-between" gap="xs">
				<Checkbox
					size="sm"
					label={structured ? t`Verify these answers` : t`Verify this answer?`}
					disabled={readOnly || !row.body?.trim()}
					checked={checked}
					onChange={({ currentTarget: { checked } }) =>
						onChange(
							structured
								? { ...host, verify: checked ? "fields" : null }
								: {
										...host,
										verify: checked ? (host.verify ?? "points") : null,
									},
							checked,
						)
					}
				/>
				{checked && !structured && (
					<SegmentedControl
						size="xs"
						disabled={readOnly}
						value={host.verify ?? "points"}
						onChange={(v) =>
							onChange({
								...host,
								verify: v === "points" ? "points" : "answer",
							})
						}
						data={[
							{ label: t`Key points`, value: "points" },
							{ label: t`Short answer`, value: "answer" },
						]}
					/>
				)}
			</Group>
			{!verifyOn && (
				<Text c="dimmed" size="xs">
					<Trans>Checking this adds Verify at the end.</Trans>
				</Text>
			)}
		</Stack>
	);
}
