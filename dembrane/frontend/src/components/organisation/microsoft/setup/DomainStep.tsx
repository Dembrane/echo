import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Button,
	CopyButton,
	Group,
	Text,
	TextInput,
} from "@mantine/core";
import { CopyIcon, WarningIcon } from "@phosphor-icons/react";
import { type FormEvent, useState } from "react";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { errorCode } from "@/lib/errors/read";
import { formatDay, formatTime } from "@/lib/formatDate";
import { CopyField } from "../CopyField";
import {
	type DomainCheck,
	type SignInDomain,
	type SignInState,
	useVerifyDomain,
} from "../useSignIn";
import classes from "./Setup.module.css";
import { Step } from "./Step";
import { type DomainTenant, useLookupDomain, useStartSetup } from "./useSetup";

const claimedText = () => (
	<Trans>
		Another organisation has already verified this domain.{" "}
		<Anchor href="mailto:support@dembrane.com" inherit underline="always">
			Contact support
		</Anchor>{" "}
		if it is yours.
	</Trans>
);

/** Why the domain itself was refused, said under its field. */
const domainProblem = (code: string | null) => {
	if (code === "sso.domain_public")
		return t`Public email services cannot be used. Enter your own domain.`;
	if (code === "sso.domain_claimed") return claimedText();
	if (code === "sso.domain_invalid") return t`Enter a domain like example.org.`;
	return null;
};

const personalText = () =>
	t`Personal Microsoft accounts cannot be used. Enter your organisation's Directory (tenant) ID.`;

const tenantProblem = (code: string | null) => {
	if (code === "sso.tenant_id_personal") return personalText();
	if (code === "sso.tenant_id_invalid")
		return t`That is not a tenant ID. Copy the Directory (tenant) ID from the app registration.`;
	if (code === "sso.tenant_not_found")
		return t`Microsoft does not know this tenant ID. Check the Directory (tenant) ID.`;
	return null;
};

/**
 * The domain, then the tenant Microsoft names for it. The first Add domain asks Microsoft;
 * the second, with the tenant in view, confirms it.
 */
const DomainForm = ({
	orgId,
	initialDomain,
	initialTenant,
	onAdded,
	onCancel,
}: {
	orgId: string;
	initialDomain: string;
	/** The tenant already chosen, when a saved step is being changed. */
	initialTenant: string | null;
	onAdded: () => void;
	onCancel?: () => void;
}) => {
	const [domain, setDomain] = useState(initialDomain);
	const [tenant, setTenant] = useState(initialTenant ?? "");
	const [looked, setLooked] = useState<
		| (Pick<DomainTenant, "tenant"> & { input: string })
		| { input: string }
		| null
	>(initialTenant ? { input: initialDomain } : null);
	const lookup = useLookupDomain(orgId);
	const start = useStartSetup(orgId);

	const asked = looked?.input === domain.trim() ? looked : null;
	const outcome = asked && "tenant" in asked ? asked.tenant : null;
	const failed = start.error ?? lookup.error;
	const code = failed ? errorCode(failed) : null;
	const underDomain = domainProblem(code);
	const underTenant =
		tenantProblem(code) ??
		(outcome === "personal" && !start.error ? personalText() : null);
	const unreachable = code === "sso.microsoft_unreachable";

	const reset = () => {
		lookup.reset();
		start.reset();
	};
	const submit = (e: FormEvent) => {
		e.preventDefault();
		const input = domain.trim();
		if (!input) return;
		reset();
		if (asked)
			start.mutate(
				{ domain: input, tenant_id: tenant.trim() },
				{ onSuccess: onAdded },
			);
		else
			lookup.mutate(input, {
				onSuccess: (found) => {
					setTenant(found.tenant_id ?? "");
					setLooked({ input, tenant: found.tenant });
				},
			});
	};
	const found = outcome === "found" && asked ? asked.input : null;

	return (
		<form onSubmit={submit} className={classes.stack} noValidate>
			<TextInput
				label={t`Email domain`}
				placeholder="example.org"
				value={domain}
				onChange={(e) => {
					setDomain(e.currentTarget.value);
					reset();
				}}
				error={underDomain}
				autoComplete="off"
				autoFocus={!initialDomain}
			/>
			{(outcome === "none" || outcome === "personal") && (
				<Alert color="gray">
					<Trans>
						Microsoft has no organisation for this domain. Enter your
						organisation's Directory (tenant) ID.
					</Trans>
				</Alert>
			)}
			{asked && (
				<TextInput
					label={t`Directory (tenant) ID`}
					placeholder="00000000-0000-0000-0000-000000000000"
					value={tenant}
					onChange={(e) => {
						setTenant(e.currentTarget.value);
						start.reset();
					}}
					inputWrapperOrder={["label", "input", "description", "error"]}
					description={
						found ? (
							<Trans>
								Found at Microsoft for {found}. Check it against Tenant ID on
								the Overview page of Microsoft Entra ID.
							</Trans>
						) : undefined
					}
					error={underTenant}
					autoComplete="off"
				/>
			)}
			{unreachable && (
				<Alert color="yellow" icon={<WarningIcon size={20} />}>
					<Trans>Microsoft did not respond. Try again in a few minutes.</Trans>
				</Alert>
			)}
			{failed && !underDomain && !underTenant && !unreachable && (
				<ErrorNotice error={failed} />
			)}
			<Group gap="sm">
				<Button
					type="submit"
					variant="filled"
					loading={lookup.isPending || start.isPending}
				>
					<Trans>Add domain</Trans>
				</Button>
				{onCancel && (
					<Button variant="subtle" color="gray" onClick={onCancel}>
						<Trans>Cancel</Trans>
					</Button>
				)}
			</Group>
		</form>
	);
};

const AutomaticChecks = ({ domain }: { domain: SignInDomain }) => {
	const date = domain.check_until ? formatDay(domain.check_until) : null;
	const time = domain.last_checked_at
		? formatTime(domain.last_checked_at)
		: null;
	return (
		<div>
			{date && (
				<Text size="sm" c="dimmed">
					<Trans>We check every 15 minutes until {date}.</Trans>
				</Text>
			)}
			{time && (
				<Text size="sm" c="dimmed">
					<Trans>Last checked at {time}</Trans>
				</Text>
			)}
		</div>
	);
};

const checkResult = (result: DomainCheck | undefined) => {
	if (result === "record_not_found")
		return t`We could not find the record yet. DNS changes can take up to an hour.`;
	if (result === "dns_unavailable")
		return t`We could not look up the domain's DNS. Try again in a minute.`;
	if (result === "claimed") return claimedText();
	return null;
};

/** Step 1: the email domain, proven by a DNS record. */
export const DomainStep = ({
	orgId,
	state,
}: {
	orgId: string;
	state: SignInState;
}) => {
	const domain = state.setup ? state.domains[0] : undefined;
	const verify = useVerifyDomain(orgId);
	const [changing, setChanging] = useState(false);
	const [shown, setShown] = useState(false);
	const result = verify.isPending ? undefined : verify.data?.check.result;
	const props = {
		number: 1,
		title: <Trans>Email domain</Trans>,
		who: <Trans>You and whoever manages your DNS</Trans>,
	};
	const change = (
		<Button variant="subtle" onClick={() => setChanging(true)}>
			<Trans>Change</Trans>
		</Button>
	);

	if (!domain || changing)
		return (
			<Step {...props} state="current">
				<DomainForm
					orgId={orgId}
					initialDomain={domain?.domain ?? state.domains[0]?.domain ?? ""}
					initialTenant={domain ? (state.setup?.tenant_id ?? null) : null}
					onAdded={() => {
						setChanging(false);
						setShown(true);
						verify.reset();
					}}
					onCancel={domain ? () => setChanging(false) : undefined}
				/>
			</Step>
		);

	if (domain.verified)
		return (
			<Step
				{...props}
				state="done"
				collapsed
				tag={
					<Badge color="gray">
						<Trans>Verified</Trans>
					</Badge>
				}
			>
				<Text size="sm">{domain.domain}</Text>
				<Group gap="sm">
					<div className={classes.flushStart}>{change}</div>
				</Group>
			</Step>
		);

	const stopped = domain.check_stopped;
	const open = stopped || shown || result !== undefined;
	const words = checkResult(result);
	const check = (
		<Button
			variant={stopped ? "filled" : "outline"}
			loading={verify.isPending}
			onClick={() => verify.mutate(domain.id)}
			data-testid="sso-domain-check"
		>
			<Trans>Check DNS record</Trans>
		</Button>
	);
	const record = domain.record_name;
	const value = domain.record_value;

	return (
		<Step
			{...props}
			state={open ? "current" : "wait"}
			collapsed={!open}
			tag={
				<Badge color="gray">
					{stopped ? (
						<Trans>Record not found</Trans>
					) : (
						<Trans>Waiting for DNS</Trans>
					)}
				</Badge>
			}
		>
			<Text size="sm">{domain.domain}</Text>
			{!open && (
				<>
					<AutomaticChecks domain={domain} />
					<Group gap="sm">
						{check}
						<Button variant="subtle" onClick={() => setShown(true)}>
							<Trans>Show record</Trans>
						</Button>
						{change}
					</Group>
				</>
			)}
			{open && (
				<div className={classes.stack}>
					<Text size="sm">
						<Trans>
							Add this TXT record where you manage the domain's DNS, then check
							it.
						</Trans>
					</Text>
					<CopyField label={t`Record name`} value={record} />
					<CopyField label={t`Record value`} value={value} />
					{stopped && !words && (
						<Alert color="yellow" icon={<WarningIcon size={20} />}>
							<Trans>
								Not found in 7 days of checking. Once the record is in place,
								check it again.
							</Trans>
						</Alert>
					)}
					{words && (
						<Alert
							color="yellow"
							icon={<WarningIcon size={20} />}
							data-testid="sso-domain-result"
						>
							{words}
						</Alert>
					)}
					{verify.error && <ErrorNotice error={verify.error} />}
					<Group gap="sm">
						<CopyButton
							value={`${t`Add this TXT record where you manage the domain's DNS, then check it.`}\n\n${t`Record name`}: ${record}\n${t`Record value`}: ${value}`}
							timeout={2000}
						>
							{({ copied, copy }) => (
								<Button leftSection={<CopyIcon size={16} />} onClick={copy}>
									{copied ? (
										<Trans>Copied</Trans>
									) : (
										<Trans>Copy instructions</Trans>
									)}
								</Button>
							)}
						</CopyButton>
						{check}
						{change}
					</Group>
					{!stopped && <AutomaticChecks domain={domain} />}
				</div>
			)}
		</Step>
	);
};
