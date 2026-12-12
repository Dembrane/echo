import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Button,
	FileButton,
	Group,
	Modal,
	Select,
	Stack,
	Text,
	Textarea,
} from "@mantine/core";
import { CheckCircle, ShieldCheck, UploadSimple } from "@phosphor-icons/react";
import { useMemo, useRef, useState } from "react";
import { isValidEmail } from "@/lib/emailRule";
import {
	type ImportSuppressionsResponse,
	useImportBrevoSuppressions,
} from "./api";

export function estimateEmailsInCsv(csvText: string): number {
	const addresses = new Set<string>();
	for (const [word] of csvText.matchAll(/[^\s,;'"<>]+/g)) {
		if (isValidEmail(word)) addresses.add(word.toLowerCase());
	}
	return addresses.size;
}

export interface BrevoImportModalProps {
	readonly opened: boolean;
	readonly onClose: () => void;
}

export function BrevoImportModal({ opened, onClose }: BrevoImportModalProps) {
	const [format, setFormat] = useState<"brevo_csv" | "plain_csv">("brevo_csv");
	const [defaultReason, setDefaultReason] = useState<
		"unsubscribe_all" | "hard_bounce" | "complaint"
	>("unsubscribe_all");
	const [csvText, setCsvText] = useState("");
	const [fileName, setFileName] = useState<string | null>(null);
	const [result, setResult] = useState<ImportSuppressionsResponse | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const resetFileRef = useRef<() => void>(null);

	const importMutation = useImportBrevoSuppressions();
	const estimatedCount = useMemo(() => estimateEmailsInCsv(csvText), [csvText]);

	const handleFileSelected = async (file: File | null) => {
		if (!file) return;
		setFileName(file.name);
		setResult(null);
		setErrorMsg(null);
		const text = await file.text();
		setCsvText(text);
	};

	const handleImport = async () => {
		setErrorMsg(null);
		setResult(null);
		try {
			const res = await importMutation.mutateAsync({
				csvText,
				defaultReason,
				format,
			});
			setResult(res);
		} catch (err) {
			setErrorMsg(
				err instanceof Error
					? err.message
					: t`Could not import the suppression CSV.`,
			);
		}
	};

	const handleClose = () => {
		setResult(null);
		setErrorMsg(null);
		onClose();
	};

	return (
		<Modal
			opened={opened}
			onClose={handleClose}
			title={t`Import Brevo unsubscribes and bounces`}
			size="lg"
		>
			<Stack gap="md">
				<Alert color="primary" icon={<ShieldCheck size={16} weight="light" />}>
					<Text size="sm">
						<Trans>
							Uploaded addresses are hashed with keyed HMAC-SHA256 on the server
							and stored only as zero-PII suppression hashes. Plaintext emails
							from your CSV are never saved to the suppression table.
						</Trans>
					</Text>
				</Alert>

				<Group gap="md" grow align="flex-end">
					<Select
						label={t`CSV format`}
						value={format}
						onChange={(v) => {
							if (v === "brevo_csv" || v === "plain_csv") setFormat(v);
						}}
						data={[
							{
								label: t`Brevo export CSV (email, blacklisted, bounced)`,
								value: "brevo_csv",
							},
							{
								label: t`Plain CSV or one email per line`,
								value: "plain_csv",
							},
						]}
					/>
					<Select
						label={t`Default suppression reason`}
						value={defaultReason}
						onChange={(v) => {
							if (
								v === "unsubscribe_all" ||
								v === "hard_bounce" ||
								v === "complaint"
							) {
								setDefaultReason(v);
							}
						}}
						data={[
							{ label: t`Unsubscribed all`, value: "unsubscribe_all" },
							{ label: t`Hard bounce`, value: "hard_bounce" },
							{ label: t`Spam complaint`, value: "complaint" },
						]}
					/>
				</Group>

				<Group gap="sm" align="center">
					<FileButton
						resetRef={resetFileRef}
						onChange={handleFileSelected}
						accept=".csv,text/csv,text/plain"
					>
						{(props) => (
							<Button
								{...props}
								variant="default"
								size="sm"
								leftSection={<UploadSimple size={16} weight="light" />}
							>
								<Trans>Upload CSV file</Trans>
							</Button>
						)}
					</FileButton>
					{fileName && (
						<Text size="xs" c="dimmed">
							{fileName}
						</Text>
					)}
					{estimatedCount > 0 && (
						<Badge size="sm" variant="outline" color="primary">
							{t`${estimatedCount} unique email addresses detected`}
						</Badge>
					)}
				</Group>

				<Textarea
					label={t`Paste CSV contents`}
					placeholder="EMAIL;EMAIL_BLACKLISTED;HARD_BOUNCED&#10;person@example.org;true;false"
					minRows={6}
					autosize
					maxRows={12}
					value={csvText}
					onChange={(e) => {
						setCsvText(e.currentTarget.value);
						setResult(null);
					}}
				/>

				{errorMsg && <Alert color="red">{errorMsg}</Alert>}

				{result && (
					<Alert color="green" icon={<CheckCircle size={16} weight="light" />}>
						<Stack gap="xs">
							<Text size="sm">
								<Trans>
									Suppression import complete. {result.importedCount} new hashes
									added, {result.alreadySuppressedCount} already suppressed,{" "}
									{result.invalidRowsCount} invalid rows skipped.
								</Trans>
							</Text>
						</Stack>
					</Alert>
				)}

				<Group gap="sm">
					<Button
						variant="filled"
						disabled={csvText.trim().length === 0}
						loading={importMutation.isPending}
						onClick={handleImport}
					>
						<Trans>Import and hash suppressions</Trans>
					</Button>
					<Button variant="subtle" color="gray" onClick={handleClose}>
						<Trans>Close</Trans>
					</Button>
				</Group>
			</Stack>
		</Modal>
	);
}
