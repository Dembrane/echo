import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Button,
	Group,
	Stack,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import { type FormEvent, useState } from "react";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { sectionClasses } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { CopyField } from "./CopyField";
import { ConfirmRemoveDomain } from "./RemovalDialogs";
import {
	type DomainCheck,
	type SignInDomain,
	useAddDomain,
	useRemoveDomain,
	useVerifyDomain,
} from "./useSignIn";

const checkText = (result: Exclude<DomainCheck, "verified">) =>
	({
		claimed: t`Another organisation has already verified this domain. Contact support if it is yours.`,
		dns_unavailable: t`We could not look up the domain's DNS. Try again in a minute.`,
		record_not_found: t`We could not find the record yet. DNS changes can take up to an hour.`,
	})[result];

const DomainRow = ({
	orgId,
	domain,
	onRemove,
}: {
	orgId: string;
	domain: SignInDomain;
	/** Null for a verified domain that is removed at the end of the page. */
	onRemove: (() => void) | null;
}) => {
	const verify = useVerifyDomain(orgId);
	const result = verify.data?.check.result;
	return (
		<Stack gap="sm" data-testid={`sso-domain-${domain.domain}`}>
			<Group justify="space-between" gap="sm" wrap="nowrap">
				<Group gap="sm" wrap="wrap" style={{ minWidth: 0 }}>
					<Text size="sm" style={{ overflowWrap: "anywhere" }}>
						{domain.domain}
					</Text>
					<Badge color="gray">
						{domain.verified ? (
							<Trans>Verified</Trans>
						) : (
							<Trans>Waiting for DNS</Trans>
						)}
					</Badge>
				</Group>
				{onRemove && (
					<Button
						className="shrink-0"
						h={28}
						// A phone keeps the domain whole beside the longer Dutch word.
						px="xs"
						variant="subtle"
						color="red"
						onClick={onRemove}
					>
						<Trans>Remove</Trans>
					</Button>
				)}
			</Group>
			{!domain.verified && (
				<Stack gap="sm" maw={560}>
					<Text size="sm">
						<Trans>
							Add this TXT record where you manage the domain's DNS, then check
							it.
						</Trans>
					</Text>
					<CopyField label={t`Record name`} value={domain.record_name} />
					<CopyField label={t`Record value`} value={domain.record_value} />
					<Group gap="sm">
						<Button
							loading={verify.isPending}
							onClick={() => verify.mutate(domain.id)}
							data-testid="sso-domain-check"
						>
							<Trans>Check DNS record</Trans>
						</Button>
					</Group>
					{result && result !== "verified" && !verify.isPending && (
						<Alert color="yellow" data-testid="sso-domain-result">
							{checkText(result)}
						</Alert>
					)}
					{verify.error && <ErrorNotice error={verify.error} />}
				</Stack>
			)}
		</Stack>
	);
};

/** The email domains that sign in through this connection. */
export const DomainList = ({
	orgId,
	domains,
	enforced,
}: {
	orgId: string;
	domains: SignInDomain[];
	enforced: boolean;
}) => {
	const [value, setValue] = useState("");
	const [removing, setRemoving] = useState<SignInDomain | null>(null);
	const [adding, setAdding] = useState<string | null>(null);
	const add = useAddDomain(orgId);
	const remove = useRemoveDomain(orgId);
	const verified = domains.filter((d) => d.verified);
	const lastVerified = verified.length === 1 ? verified[0]?.id : null;

	const send = (domain: string) =>
		add.mutate(domain, {
			onSettled: () => setAdding(null),
			onSuccess: () => setValue(""),
		});
	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (!value.trim()) return;
		// While Microsoft is required, verifying the domain later signs people out with
		// nobody at the screen, so it is said now.
		if (enforced) setAdding(value.trim());
		else send(value.trim());
	};
	// As the server will keep it.
	const addingName = (adding ?? "").replace(/^@/, "").toLowerCase();

	return (
		<div className={sectionClasses.part}>
			<Title order={3} size="h5">
				<Trans>Email domains</Trans>
			</Title>
			<Text size="sm" c="dimmed">
				<Trans>
					Microsoft sign-in works for email addresses on domains you have
					verified.
				</Trans>
			</Text>
			{domains.length > 0 && (
				<div className={sectionClasses.rows}>
					{domains.map((d) => (
						<DomainRow
							key={d.id}
							orgId={orgId}
							domain={d}
							onRemove={
								d.verified && (enforced || d.id === lastVerified)
									? null
									: () => setRemoving(d)
							}
						/>
					))}
				</div>
			)}
			<form onSubmit={submit}>
				<Group gap="lg" align="flex-end" wrap="wrap">
					<TextInput
						label={t`Domain`}
						placeholder="example.org"
						value={value}
						onChange={(e) => {
							setValue(e.currentTarget.value);
							add.reset();
						}}
						w={{ base: "100%", sm: 280 }}
					/>
					{/* As tall as the field it sits beside. */}
					<Button type="submit" h={40} loading={add.isPending}>
						<Trans>Add domain</Trans>
					</Button>
				</Group>
			</form>
			{add.error && <ErrorNotice error={add.error} />}
			{remove.error && <ErrorNotice error={remove.error} />}
			<ConfirmModal
				opened={adding !== null}
				title={t`Add ${addingName}?`}
				message={
					<Trans>
						Once its DNS record is found, people on {addingName} are logged out
						and can only log in with Microsoft.
					</Trans>
				}
				confirmLabel={<Trans>Add domain</Trans>}
				loading={add.isPending}
				onClose={() => setAdding(null)}
				onConfirm={() => {
					if (adding !== null) send(adding);
				}}
				data-testid="sso-add-domain"
			/>
			<ConfirmRemoveDomain
				domain={removing?.domain ?? null}
				onClose={() => setRemoving(null)}
				loading={remove.isPending}
				onConfirm={() => {
					if (!removing) return;
					remove.mutate(
						{ id: removing.id },
						{ onSettled: () => setRemoving(null) },
					);
				}}
			/>
		</div>
	);
};
