import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Box,
	Button,
	Checkbox,
	Container,
	Divider,
	Group,
	Input,
	Radio,
	SegmentedControl,
	SimpleGrid,
	Stack,
	Switch,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import { useDebouncedValue, useDocumentTitle } from "@mantine/hooks";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { displayRole } from "@/lib/roles";
import { AccountsApiError, call } from "../api/client";
import { DemoCheckRequest, type DemoCheckT } from "../contract/contract.gen";
import { AccountsI18n } from "../i18n";
import { Whole } from "../ui";
import { StaffOnly } from "./AccountCardRoute";
import { emptyLine, type Line, LinesEditor, toItems } from "./LinesEditor";

/**
 * Staff: a synthetic demo for a prospect. This screen only collects what the generator
 * needs; the progress, the draft and "Publish" are the next screen, so the decision to
 * send anything to the prospect is made there, with the draft in front of staff.
 */
export const NewDemoRoute = () => (
	<AccountsI18n>
		<StaffOnly requireWrite>
			<NewDemo />
		</StaffOnly>
	</AccountsI18n>
);

/** The radio value for "A new organisation"; every other value is an organisation's id. */
const NEW_ORGANISATION = "new";

/** An address the check route takes, by the contract's own rule; half typed is not one. */
const checkableEmail = (value: string): string | null => {
	const email = value.trim().toLowerCase();
	return email && DemoCheckRequest.safeParse({ contact_email: email }).success
		? email
		: null;
};

/**
 * What the form knows before staff build, asked as soon as there is something to ask
 * with: an organisation name of two characters or more, a complete address, or both.
 * The name brings earlier demos and organisations under that name; the address brings
 * whether they have an account, the organisations the demo could go to, and their earlier
 * demos. Nothing is drawn while the check runs, and the previous answer stays on screen
 * until the next one lands. What it says about the contact stands only for the address it
 * was asked about, so changing the address hides that at once and resets the choice.
 */
function useDemoCheck(email: string, organisationName: string) {
	const [debouncedEmail] = useDebouncedValue(email, 400);
	const [debouncedName] = useDebouncedValue(organisationName.trim(), 400);
	const askedEmail = checkableEmail(debouncedEmail);
	const askedName = debouncedName.length >= 2 ? debouncedName : null;
	const check = useQuery({
		enabled: askedEmail !== null || askedName !== null,
		placeholderData: keepPreviousData,
		queryFn: async () => ({
			answer: await call("checkDemo", {
				body: {
					contact_email: askedEmail,
					organisation_name: askedName ?? undefined,
				},
			}),
			email: askedEmail,
			name: askedName,
		}),
		queryKey: ["accounts", "staff", "demo-check", askedEmail, askedName],
		retry: false,
		staleTime: 60_000,
	});
	const typedEmail = checkableEmail(email);
	const typedName = organisationName.trim();
	const aboutContact =
		typedEmail !== null && typedEmail === askedEmail && !check.isError;
	const answer = check.data;
	const forContact =
		aboutContact && answer?.email === typedEmail ? answer.answer : undefined;
	const forName =
		typedName.length >= 2 && answer?.name && !check.isError
			? answer.answer
			: undefined;
	return {
		contact: forContact?.contact ?? null,
		contactDemos: forContact?.demos.filter((d) => d.same_contact) ?? [],
		email: askedEmail,
		failed: check.isError && typedEmail !== null && typedEmail === askedEmail,
		nameDemos:
			forName?.demos.filter((d) => d.same_organisation && !d.same_contact) ??
			[],
		organisationsNamed: forName?.organisations_named ?? [],
		// Something checkable is typed and its answer is not in: building now could put
		// the demo in a new organisation for someone who already has one. A failed check
		// stops the wait.
		waiting:
			!check.isError &&
			((typedEmail !== null && answer?.email !== typedEmail) ||
				(typedName.length >= 2 && answer?.name !== typedName)),
	};
}

function NewDemo() {
	useDocumentTitle(t`New demo | dembrane`);
	const navigate = useI18nNavigate();
	const [searchParams] = useSearchParams();
	const preselectedOrgId = searchParams.get("org_id")?.trim() || null;
	const prefilledOrgRef = useRef<string | null>(null);
	const [form, setForm] = useState({
		brief: "",
		contact_email: "",
		contact_name: "",
		example: "",
		organisation_name: "",
		website_url: "",
	});
	const [language, setLanguage] = useState<"nl" | "en">("nl");
	const [signIn, setSignIn] = useState(false);
	const [withOffer, setWithOffer] = useState(false);
	const [template, setTemplate] = useState<"subscription" | "event">(
		"subscription",
	);
	const [offerLanguage, setOfferLanguage] = useState<"nl" | "en">("nl");
	const [lines, setLines] = useState<Line[]>([emptyLine()]);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<AccountsApiError | Error | null>(null);
	const fields = error instanceof AccountsApiError ? error.fields : {};

	const preselectedCard = useQuery({
		enabled: Boolean(preselectedOrgId),
		queryFn: () =>
			call("accountCard", { params: { orgId: preselectedOrgId as string } }),
		queryKey: ["accounts", "staff", "card", preselectedOrgId ?? ""],
		retry: false,
	});

	useEffect(() => {
		const card = preselectedCard.data;
		if (!preselectedOrgId || !card) return;
		if (prefilledOrgRef.current === preselectedOrgId) return;
		prefilledOrgRef.current = preselectedOrgId;
		const primaryMember =
			card.members.find((m) => Boolean(m.email) && m.role === "owner") ??
			card.members.find((m) => Boolean(m.email) && m.role === "admin") ??
			card.members.find((m) => Boolean(m.email)) ??
			null;
		setForm((f) => ({
			...f,
			contact_email: f.contact_email || primaryMember?.email || "",
			contact_name: f.contact_name || primaryMember?.name || "",
			organisation_name: f.organisation_name || card.organisation.name,
		}));
	}, [preselectedCard.data, preselectedOrgId]);

	const check = useDemoCheck(form.contact_email, form.organisation_name);
	const contact = check.contact;
	const organisations = contact?.organisations ?? [];
	// The choice belongs to the address it was made for; a new address starts from the
	// pre-selected organisation if present, otherwise the first of its organisations.
	const [picked, setPicked] = useState<{ email: string; value: string } | null>(
		null,
	);
	const defaultDestination =
		(preselectedOrgId && organisations.some((o) => o.id === preselectedOrgId)
			? preselectedOrgId
			: organisations[0]?.id) ?? NEW_ORGANISATION;
	const destination =
		picked &&
		picked.email === check.email &&
		(picked.value === NEW_ORGANISATION ||
			organisations.some((o) => o.id === picked.value))
			? picked.value
			: defaultDestination;
	const existing = organisations.find((o) => o.id === destination) ?? null;
	const subject = form.organisation_name.trim();

	const contactLine = check.failed
		? t`Could not check this address. If they already use dembrane, they get a second organisation.`
		: contact && !contact.has_account
			? t`New to dembrane. The demo gets a new organisation.`
			: contact && organisations.length === 0
				? t`They have an account but no organisation yet. The demo gets a new organisation.`
				: undefined;

	const input = (
		key: keyof typeof form,
		label: string,
		extra: Record<string, unknown> = {},
	) => (
		<TextInput
			label={label}
			value={form[key]}
			onChange={(e) => {
				const value = e.currentTarget.value;
				setForm((f) => ({ ...f, [key]: value }));
			}}
			error={fields[key]}
			data-testid={`demo-${key}`}
			{...extra}
		/>
	);

	const signInSwitch = existing ? (
		<Switch
			checked={signIn}
			onChange={(e) => setSignIn(e.currentTarget.checked)}
			label={t`Email them when you publish`}
			description={t`Publishing adds them to the demo's workspace and emails them the link. Off: no email goes out and they are not added.`}
			data-testid="demo-sign-in"
		/>
	) : (
		<Switch
			checked={signIn}
			onChange={(e) => setSignIn(e.currentTarget.checked)}
			label={t`Let them sign in with an email code`}
			description={t`Publishing sends them the sign-in invitation. Off: no email goes out.`}
			data-testid="demo-sign-in"
		/>
	);

	const submit = async () => {
		if (check.waiting) return;
		setPending(true);
		setError(null);
		try {
			const demo = await call("createDemo", {
				body: {
					...form,
					language,
					...(existing ? { org_id: existing.id } : {}),
					offer:
						withOffer && !existing
							? {
									items: toItems(lines),
									language: offerLanguage,
									person_name: form.contact_name,
									template,
								}
							: null,
					sign_in: signIn,
				},
			});
			navigate(`/staff/accounts/demos/${demo.id}`);
		} catch (e) {
			setError(e instanceof Error ? e : new Error(String(e)));
		} finally {
			setPending(false);
		}
	};

	return (
		<Container size="md" px={{ base: "md", sm: "lg" }} py="xl">
			<Stack gap="lg" data-testid="new-demo-form">
				<Stack gap={4}>
					<Anchor
						component={I18nLink}
						to="/staff/accounts"
						size="sm"
						c="dimmed"
					>
						<Group gap={4}>
							<ArrowLeftIcon size={14} />
							<Trans>Accounts</Trans>
						</Group>
					</Anchor>
					<Title order={3}>
						<Trans>New demo</Trans>
					</Title>
					<Text size="sm" c="dimmed">
						<Trans>
							We build a synthetic demo from their website and your brief.
							Nothing reaches them until you publish.
						</Trans>
					</Text>
				</Stack>

				<Stack gap="md">
					<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
						{input("organisation_name", t`Organisation name`, {
							required: true,
						})}
						{input("website_url", t`Website`, {
							placeholder: "https://",
							required: true,
							type: "url",
						})}
					</SimpleGrid>
					<Repeats
						demos={check.nameDemos}
						organisations={check.organisationsNamed}
						testId="demo-name-repeats"
					/>
					<Textarea
						label={t`Brief`}
						description={t`What they want to hear from whom, and why now.`}
						autosize
						minRows={3}
						required
						value={form.brief}
						onChange={(e) => {
							const value = e.currentTarget.value;
							setForm((f) => ({ ...f, brief: value }));
						}}
						error={fields.brief}
						data-testid="demo-brief"
					/>
					<Textarea
						label={t`Event or customer example`}
						description={t`Optional. A past event or customer to model the demo on.`}
						autosize
						minRows={2}
						value={form.example}
						onChange={(e) => {
							const value = e.currentTarget.value;
							setForm((f) => ({ ...f, example: value }));
						}}
					/>
					<Stack gap={4}>
						<Text size="sm">
							<Trans>Demo language</Trans>
						</Text>
						<SegmentedControl
							value={language}
							onChange={(v) => setLanguage(v as typeof language)}
							data={[
								{ label: "Nederlands", value: "nl" },
								{ label: "English", value: "en" },
							]}
							w={260}
						/>
					</Stack>
				</Stack>

				<Stack gap="md">
					<Divider label={t`Contact`} labelPosition="left" />
					<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
						{input("contact_name", t`Contact name`, { required: true })}
						{input("contact_email", t`Contact email`, {
							description: contactLine,
							inputWrapperOrder: ["label", "input", "description", "error"],
							required: true,
							type: "email",
						})}
					</SimpleGrid>
					<Repeats demos={check.contactDemos} testId="demo-contact-repeats" />
					{organisations.length === 0 && signInSwitch}
				</Stack>

				{organisations.length > 0 && (
					<Stack gap="md">
						<Divider label={t`Where the demo goes`} labelPosition="left" />
						{/* The sentence that introduces the choice, in the form's own description
						    style; the options sit closer to each other than to it or the switch. */}
						<Input.Description data-testid="demo-destination-intro">
							{subject ? (
								<Trans>
									In an organisation they already work in, the demo gets its own
									workspace: {subject}.
								</Trans>
							) : (
								<Trans>
									In an organisation they already work in, the demo gets its own
									workspace.
								</Trans>
							)}
						</Input.Description>
						<Radio.Group
							value={destination}
							onChange={(value) =>
								check.email && setPicked({ email: check.email, value })
							}
							error={fields.org_id}
							data-testid="demo-destination"
						>
							<Stack gap="sm">
								{organisations.map((o) => (
									<Radio
										key={o.id}
										value={o.id}
										label={o.name}
										description={<Whole>{displayRole(o.role)}</Whole>}
									/>
								))}
								<Radio
									value={NEW_ORGANISATION}
									label={t`A new organisation`}
									description={<NewOrganisationLine address={check.email} />}
								/>
							</Stack>
						</Radio.Group>
						{signInSwitch}
					</Stack>
				)}

				{!existing && (
					<Stack gap="md">
						<Divider label={t`Offer`} labelPosition="left" />
						<Checkbox
							checked={withOffer}
							onChange={(e) => setWithOffer(e.currentTarget.checked)}
							label={t`Prepare an offer`}
							description={t`A draft on their account, for you to send after the demo.`}
							data-testid="demo-with-offer"
						/>
						{withOffer && (
							<Box>
								<Stack gap="sm">
									<Group gap="lg">
										<Stack gap={4}>
											<Text size="sm">
												<Trans>Template</Trans>
											</Text>
											<SegmentedControl
												value={template}
												onChange={(v) => setTemplate(v as typeof template)}
												data={[
													{ label: t`Subscription`, value: "subscription" },
													{ label: t`Event`, value: "event" },
												]}
											/>
										</Stack>
										<Stack gap={4}>
											<Text size="sm">
												<Trans>Offer language</Trans>
											</Text>
											<SegmentedControl
												value={offerLanguage}
												onChange={(v) =>
													setOfferLanguage(v as typeof offerLanguage)
												}
												data={[
													{ label: "Nederlands", value: "nl" },
													{ label: "English", value: "en" },
												]}
											/>
										</Stack>
									</Group>
									<LinesEditor
										lines={lines}
										onChange={setLines}
										errors={fields}
									/>
								</Stack>
							</Box>
						)}
					</Stack>
				)}

				{error && !Object.keys(fields).length && <ErrorNotice error={error} />}
				<Group>
					<Button
						size="md"
						onClick={submit}
						loading={pending || check.waiting}
						disabled={
							!form.organisation_name.trim() ||
							!form.website_url.trim() ||
							!form.brief.trim() ||
							!form.contact_name.trim() ||
							!form.contact_email.trim()
						}
						data-testid="demo-submit"
					>
						<Trans>Build the demo</Trans>
					</Button>
				</Group>
			</Stack>
		</Container>
	);
}

/** What "A new organisation" makes; the name is in the sentence above the choice. */
function NewOrganisationLine({ address }: { address: string | null }) {
	const email = <Whole>{address ?? ""}</Whole>;
	return (
		<Trans>It becomes a prospect in Accounts, with {email} as its admin.</Trans>
	);
}

/**
 * Earlier demos and organisations already called this: a notice to look before building,
 * never a stop. Each is a sentence with a link to it, set next to the field it is about.
 */
function Repeats({
	demos,
	organisations = [],
	testId,
}: {
	demos: DemoCheckT["demos"];
	organisations?: DemoCheckT["organisations_named"];
	testId: string;
}) {
	if (!demos.length && !organisations.length) return null;
	return (
		<Alert color="gray" data-testid={testId}>
			<Stack gap="xs">
				{demos.map((d) => {
					const email = <Whole>{d.contact_email}</Whole>;
					const name = d.organisation_name;
					return (
						<Text key={d.id} size="sm">
							{d.same_contact ? (
								<Trans>
									There is already a demo for {email}: {name}.
								</Trans>
							) : (
								<Trans>
									There is already a demo about {name}, for {email}.
								</Trans>
							)}{" "}
							<Anchor
								component={I18nLink}
								to={`/staff/accounts/demos/${d.id}`}
								className="whitespace-nowrap"
								inherit
							>
								<Trans>Open the demo</Trans>
							</Anchor>
						</Text>
					);
				})}
				{organisations.map(({ id, name }) => (
					<Text key={id} size="sm">
						<Trans>An organisation named {name} already exists.</Trans>{" "}
						<Anchor
							component={I18nLink}
							to={`/staff/accounts/${id}`}
							className="whitespace-nowrap"
							inherit
						>
							<Trans>Open the account</Trans>
						</Anchor>
					</Text>
				))}
			</Stack>
		</Alert>
	);
}
