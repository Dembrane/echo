import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Autocomplete,
	Button,
	Group,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import { CheckCircleIcon } from "@phosphor-icons/react";
import {
	type FormEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { PersonAvatar } from "@/components/common/UserAvatar";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import {
	AccountsApiError,
	type RequestOf,
	type ResponseOf,
} from "../../api/client";
import type {
	DocumentSummaryT,
	RoomLabelT,
	RoomPersonT,
} from "../../contract/contract.gen";
import { FitLabel, fitting } from "../../FitLabel";
import classes from "./AddPersonSteps.module.css";
import { NewSignerNotice, type Replaced, signerQuestion } from "./confirm";
import { LabelChoices, type LabelValue } from "./LabelChoices";
import {
	firstName,
	inLabelOrder,
	looksLikeEmail,
	outsideDomain,
	type RoomMe,
	type SignKind,
} from "./model";
import type { AddPreset } from "./PeopleList";
import { SigningChoice } from "./SigningChoice";
import { PersonTags } from "./Tags";

type Step = "who" | "what" | "send" | "confirm" | "sent";

/** The documents a signer can be named on now, and who signs each. */
export interface Signing {
	docs: Partial<
		Record<
			SignKind,
			{
				documentId: string;
				title: string;
				signer: {
					email: string;
					name: string | null;
					named_at: string | null;
				} | null;
			}
		>
	>;
}

/** Delegating one specific document never creates or edits a room entry. */
interface Assignment {
	document: DocumentSummaryT;
	onSubmit: (body: RequestOf<"nameSigner">) => Promise<unknown>;
}

const SIGN_ORDER: SignKind[] = ["offer", "dpa"];

/** A person collected without sending, for a flow that sends them itself (who signs). */
export interface DraftPerson {
	email: string;
	name: string;
	role: string | null;
}

/**
 * Bringing someone in, one question per step: who (their address, a colleague already
 * known offered as you type, and their name), what they do (optional; and, for those who
 * may, who signs, set apart), then send. Back on the left, the step's action on the right,
 * on one row. An address outside the inviter's own domain is flagged under the field and
 * again before sending: a hint, never a block. A refusal keeps the send step and says
 * why; refused because only an owner or admin invites someone new, it leaves only Back,
 * to change the address. The last step says what happened.
 *
 * `change` is the same "what" step on its own, for someone already in: it saves. The
 * dialog's title asks the question there, so the step does not repeat it. `self`: the
 * person is the one asking, so the line under the question is about them.
 * `onDraft` collects the person without sending anything (who signs sends them itself).
 */
export function AddPersonSteps({
	me,
	myEmail,
	people,
	preset,
	signing: initialSigning,
	assignment: initialAssignment,
	change = false,
	self = false,
	onDraft,
	onSubmit,
	onCancel,
	onDone,
	onTitle,
}: {
	me: RoomMe;
	myEmail: string;
	people: RoomPersonT[];
	preset?: AddPreset;
	/** Who signs, when there is a document to sign; shown only to those who may name. */
	signing?: Signing;
	assignment?: Assignment;
	change?: boolean;
	self?: boolean;
	onDraft?: (person: DraftPerson) => void;
	/** Saves; null when the answer is not the add's (your own labels). */
	onSubmit: (
		body: RequestOf<"addRoomPerson">,
	) => Promise<ResponseOf<"addRoomPerson"> | null>;
	onCancel: () => void;
	onDone: () => void;
	/** The dialog's title for the current step, or null for the dialog's own. */
	onTitle?: (title: string | null) => void;
}) {
	// Keep the documents, naming times and action from when the dialog opened.
	const [signing] = useState(initialSigning);
	const [assignment] = useState(initialAssignment);
	const startKnown = preset?.person ?? null;
	const [step, setStep] = useState<Step>(startKnown ? "what" : "who");
	const [email, setEmail] = useState(startKnown?.email ?? "");
	const [name, setName] = useState(startKnown?.name ?? "");
	const [selected, setSelected] = useState(() =>
		findPerson(people, startKnown?.email ?? ""),
	);
	const selectedAddress = useRef(startKnown?.email ?? "");
	const [nameFilled, setNameFilled] = useState(false);
	const [what, setWhat] = useState<LabelValue>(() =>
		initialWhat(preset, findPerson(people, startKnown?.email ?? "")),
	);
	const [signs, setSigns] = useState<SignKind[]>(preset?.signs ?? []);
	const [job, setJob] = useState("");
	const [empty, setEmpty] = useState<"email" | "name" | null>(null);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<unknown>(null);
	const [result, setResult] = useState<{
		answer: ResponseOf<"addRoomPerson"> | null;
		signed: SignKind[];
	} | null>(null);
	const field = useRef<HTMLInputElement>(null);

	const address = email.trim().toLowerCase();
	const known = step === "who" ? findPerson(people, address) : selected;
	const named = assignment?.document.signer;
	const alreadyNamed = named?.email.toLowerCase() === address;
	const theirName = name.trim() || known?.name || "";
	const first = firstName({ email: address, name: theirName });
	const outside = outsideDomain(myEmail, address);
	const own = SIGN_ORDER.filter((k) =>
		signing?.docs[k]
			? signing.docs[k]?.signer?.email.toLowerCase() === address
			: known?.signs.includes(k),
	);
	// The documents in `signing` are those the server lets this person name a signer on
	// (may_name_signer); for a room member there are none.
	const kinds =
		change || assignment
			? []
			: SIGN_ORDER.filter((k) => signing?.docs[k] !== undefined);
	const newSigns = signs.filter(
		(k) =>
			kinds.includes(k) &&
			signing?.docs[k]?.signer?.email.toLowerCase() !== address,
	);
	const replaced: Replaced[] = newSigns.flatMap((kind) => {
		const now = signing?.docs[kind]?.signer;
		if (!now || now.email.toLowerCase() === address) return [];
		return [
			{
				email: now.email.toLowerCase(),
				isMe: now.email.toLowerCase() === myEmail.toLowerCase(),
				kind,
				name: now.name || now.email,
			},
		];
	});
	const holders = Object.fromEntries(
		kinds.flatMap((k) => {
			const now = signing?.docs[k]?.signer;
			if (!now || now.email.toLowerCase() === address) return [];
			const isMe = now.email.toLowerCase() === myEmail.toLowerCase();
			return [[k, isMe ? t`you` : now.name || now.email]];
		}),
	) as Partial<Record<SignKind, string>>;

	// The signer-change step is titled by its question; "Sent" by the dialog.
	// biome-ignore lint/correctness/useExhaustiveDependencies: on entering or leaving a step
	useEffect(() => {
		onTitle?.(
			step === "confirm"
				? signerQuestion(replaced)
				: step === "sent"
					? t`Saved`
					: null,
		);
		setEmpty(null);
		if (step === "who") requestAnimationFrame(() => field.current?.focus());
	}, [step]);

	const toWhat = () => {
		if (!looksLikeEmail(address)) return setEmpty("email");
		if (!theirName) return setEmpty("name");
		if (alreadyNamed) return;
		setSelected(known);
		if (selectedAddress.current !== address) {
			selectedAddress.current = address;
			setWhat(initialWhat(preset, known));
			setSigns(preset?.signs ?? []);
			setJob("");
		}
		setStep("what");
	};

	const body = (): RequestOf<"addRoomPerson"> => ({
		email: address,
		labels: inLabelOrder(what.labels),
		name: theirName,
		other: what.other?.trim() || null,
	});

	const submit = async () => {
		if (pending) return;
		setPending(true);
		setError(null);
		try {
			if (assignment) {
				await assignment.onSubmit({
					email: address,
					expected_named_at: named?.named_at ?? null,
					name: theirName,
					role: job.trim() || null,
				});
				setResult({ answer: null, signed: [] });
			} else {
				const request = body();
				if (selected) {
					const target = {
						app_user_id: selected.app_user_id,
						person_id: selected.id,
					};
					if (selected.room !== "none" && !newSigns.length)
						request.labels_only = target;
					else request.expected_person = target;
				}
				if (newSigns.length && signing)
					request.signing = {
						documents: newSigns.map((kind) => {
							const doc = signing.docs[kind];
							if (!doc)
								throw new Error(
									t`This document is no longer open for signing.`,
								);
							return {
								document_id: doc.documentId,
								kind,
								named_at: doc.signer?.named_at ?? null,
							};
						}),
						role: job.trim() || null,
					};
				const answer = await onSubmit(request);
				setResult({ answer, signed: newSigns });
			}
			if (change) onDone();
			else setStep("sent");
		} catch (e) {
			setError(e);
		} finally {
			setPending(false);
		}
	};

	const next = (e?: FormEvent) => {
		e?.preventDefault();
		if (step === "who") return toWhat();
		if (step === "what") {
			if (onDraft) {
				onDraft({ email: address, name: theirName, role: job.trim() || null });
				return onDone();
			}
			if (change) {
				if (replaced.length) return setStep("confirm");
				return void submit();
			}
			return setStep("send");
		}
		if (step === "send" && replaced.length) return setStep("confirm");
		void submit();
	};

	const back = () => {
		if (refusedNew) {
			setError(null);
			return setStep("who");
		}
		if (step === "confirm") return setStep(change ? "what" : "send");
		if (step === "send") return setStep("what");
		if (step === "what" && !change && !startKnown) return setStep("who");
		onCancel();
	};

	if (step === "sent" && result)
		return (
			<Sent
				name={theirName}
				email={address}
				answer={result.answer}
				signing={Boolean(assignment || result.signed.length)}
				onDone={onDone}
			/>
		);

	const inRoom = known !== null && known.room !== "none";
	const primary: ReactNode =
		step === "who" ? (
			<Trans>Next</Trans>
		) : step === "what" ? (
			change ? (
				<Trans>Save</Trans>
			) : onDraft ? (
				<Trans>Add</Trans>
			) : (
				<Trans>Next</Trans>
			)
		) : step === "confirm" ? (
			<Trans>Have {first} sign</Trans>
		) : !assignment && inRoom && newSigns.length === 0 ? (
			<Trans>Save</Trans>
		) : (
			<Trans>Send</Trans>
		);
	const firstStep =
		step === "who" || (step === "what" && (change || startKnown));
	// Only an owner or admin brings in someone new: sending again would fail again.
	const refusedNew =
		error instanceof AccountsApiError &&
		(error.body as { code?: string } | null)?.code ===
			"room.new_person_admins_only";

	return (
		<form onSubmit={next} noValidate>
			<Stack gap="lg">
				{step === "who" && (
					<Stack gap="md">
						<Autocomplete
							ref={field}
							label={t`Email address`}
							type="email"
							autoComplete="off"
							value={email}
							onChange={(v) => {
								setEmail(v);
								setEmpty(null);
								// A member they type the address of: their name, unless typed.
								const hit = findPerson(people, v.trim().toLowerCase());
								if (hit && (!name.trim() || nameFilled)) {
									setName(hit.name);
									setNameFilled(true);
								} else if (!hit && nameFilled) {
									setName("");
									setNameFilled(false);
								}
							}}
							// Suggestions once they type, so the list never covers the name field
							// before anything is asked of it.
							data={
								address
									? people
											.filter((p) => p.app_user_id !== me.app_user_id)
											.map((p) => ({ label: p.email, value: p.email }))
									: []
							}
							renderOption={({ option }) => {
								const p = people.find((x) => x.email === option.value);
								return p ? (
									<Group gap="sm" wrap="nowrap">
										<PersonAvatar person={p} size={28} />
										<Stack gap={0} className={classes.option}>
											<Text size="sm">{p.name}</Text>
											<Text size="xs" c="dimmed" truncate>
												{p.email}
											</Text>
										</Stack>
									</Group>
								) : (
									option.value
								);
							}}
							inputWrapperOrder={["label", "input", "description", "error"]}
							description={
								outside ? <OutsideDomain domain={outside} /> : undefined
							}
							error={
								empty === "email"
									? address
										? t`This is not an email address.`
										: t`The email address is empty.`
									: undefined
							}
							data-testid="person-email"
						/>
						<TextInput
							label={t`Name`}
							autoComplete="off"
							maxLength={200}
							value={name}
							onChange={(e) => {
								setName(e.currentTarget.value);
								setNameFilled(false);
								setEmpty(null);
							}}
							error={empty === "name" ? t`The name is empty.` : undefined}
							data-testid="person-name"
						/>
						{alreadyNamed && (
							<Text size="sm" role="status">
								<Trans>
									This person is already named. Use Remind to send the same link
									again.
								</Trans>
							</Text>
						)}
					</Stack>
				)}
				{step === "what" && (onDraft || assignment) && (
					<TextInput
						label={t`Job title`}
						description={t`Optional. It goes on the signature.`}
						autoComplete="off"
						maxLength={200}
						value={job}
						onChange={(e) => setJob(e.currentTarget.value)}
						data-testid="person-job"
					/>
				)}
				{step === "what" && !onDraft && !assignment && (
					<>
						<LabelChoices
							value={what}
							onChange={setWhat}
							question={change ? null : t`What does ${first} do?`}
							hint={self ? "you" : "them"}
						/>
						<SigningChoice
							docs={signing?.docs}
							kinds={kinds}
							chosen={signs}
							own={own}
							holders={holders}
							onToggle={(k) =>
								setSigns((s) =>
									s.includes(k) ? s.filter((x) => x !== k) : [...s, k],
								)
							}
							job={job}
							onJob={setJob}
						/>
					</>
				)}
				{/* Refused, it would not happen: only the refusal is said. */}
				{step === "send" && !refusedNew && (
					<Stack
						gap="sm"
						data-testid="person-review"
						style={{ overflowWrap: "anywhere" }}
					>
						{assignment ? (
							<>
								<Text size="sm">{assignment.document.title}</Text>
								<Text size="sm">
									<Trans>
										{theirName} ({address}) gets a link to sign this document.
										This does not invite them to the room.
									</Trans>
								</Text>
								{named && (
									<Text size="sm">
										<Trans>
											The signing link for {named.name} ({named.email}) stops
											working.
										</Trans>
									</Text>
								)}
							</>
						) : (
							<>
								<Text size="sm">
									{whatHappens(theirName, address, known, newSigns)}
								</Text>
								{(!known || known.room === "none") && (
									<Text size="sm">
										<Trans>
											They can see everyone in the room, all offers and DPAs,
											signed copies and replies to shared tasks.
										</Trans>{" "}
										<Trans>
											Signed copies can include addresses, VAT numbers, email
											addresses, IP addresses and browser details.
										</Trans>
									</Text>
								)}
								{newSigns.map((kind) => (
									<Text key={kind} size="sm">
										{signing?.docs[kind]?.title}
									</Text>
								))}
								<PersonTags
									labels={what.labels}
									other={what.other}
									signs={[...own, ...newSigns]}
								/>
								{!known && me.may_invite_new && (
									<WorkspaceReach
										first={first}
										reach={me.workspaces_reached ?? 0}
									/>
								)}
							</>
						)}
						{(assignment || newSigns.length > 0) && !known?.org_role && (
							<Text size="sm">
								<Trans>
									An outside signer may also accept the Billing role. It lets
									them manage billing, read invoices, answer tasks and sign
									documents without a named signer.
								</Trans>
							</Text>
						)}
						{outside && (
							<Text size="xs" c="dimmed">
								<OutsideDomain domain={outside} />
							</Text>
						)}
					</Stack>
				)}
				{step === "confirm" && (
					<NewSignerNotice replaced={replaced} newName={theirName} />
				)}
				{error ? <ErrorNotice error={error} /> : null}
				{/* A row of steps: Back on the left, quiet; the step's action on the right. */}
				<Group data-steps justify="space-between" wrap="nowrap">
					<Button
						variant="subtle"
						onClick={back}
						data-testid="person-back"
						className={classes.back}
					>
						{firstStep ? <Trans>Cancel</Trans> : <Trans>Back</Trans>}
					</Button>
					{!refusedNew && (
						<Button
							type="submit"
							variant="filled"
							loading={pending}
							disabled={step === "who" && alreadyNamed}
							data-testid="person-next"
							{...fitting}
						>
							<FitLabel>{primary}</FitLabel>
						</Button>
					)}
				</Group>
			</Stack>
		</form>
	);
}

const findPerson = (people: RoomPersonT[], email: string) =>
	email
		? (people.find((p) => p.email.toLowerCase() === email.toLowerCase()) ??
			null)
		: null;

function initialWhat(
	preset: AddPreset | undefined,
	known: RoomPersonT | null,
): LabelValue {
	if (preset?.labels?.length) return { labels: preset.labels, other: null };
	if (known) return { labels: known.labels, other: known.other };
	return { labels: [] as RoomLabelT[], other: null };
}

/** The hint about an address outside the inviter's own domain. */
function OutsideDomain({ domain }: { domain: string }) {
	return (
		<span data-testid="person-outside-domain">
			<Trans>
				{domain} is not your own email domain. Check that the address is right.
			</Trans>
		</span>
	);
}

/** These are independent messages. A reminder for one does not resend the others. */
const alsoSigns = (signs: SignKind[]) =>
	signs.length
		? t`We queue a separate signing email for each selected document.`
		: "";

function WorkspaceReach({ first, reach }: { first: string; reach: number }) {
	if (reach <= 0) return null;
	return (
		<Text size="sm" data-testid="person-workspaces">
			{plural(reach, {
				one: `${first} will also be a member of # workspace that is open to everyone in your organisation.`,
				other: `${first} will also be a member of # workspaces that are open to everyone in your organisation.`,
			})}{" "}
			<Trans>This can include projects and transcripts shared there.</Trans>
		</Text>
	);
}

/** What sending does, before it is sent: the person named once. */
function whatHappens(
	name: string,
	email: string,
	known: RoomPersonT | null,
	signs: SignKind[],
): string {
	const sign = alsoSigns(signs);
	const base = !known
		? t`We invite ${name} (${email}) to join your organisation as a member. The room invitation expires in 30 days.`
		: known.room === "none"
			? t`${name} (${email}) is already a member. They get room access immediately.`
			: signs.length
				? t`${name} is already here.`
				: t`${name} is already here. Only what they do changes.`;
	return sign ? `${base} ${sign}` : base;
}

/** The end of the flow: what happened in one sentence, then Done, on the right. */
function Sent({
	name,
	email,
	answer,
	signing,
	onDone,
}: {
	name: string;
	email: string;
	signing: boolean;
	answer: ResponseOf<"addRoomPerson"> | null;
	onDone: () => void;
}) {
	const first = firstName({ email, name });
	const status = answer?.status ?? null;
	const reach = status === "invited" ? (answer?.workspaces_reached ?? 0) : 0;
	return (
		<Stack gap="md" data-testid="person-sent">
			<Group gap="sm" wrap="nowrap" align="flex-start">
				<CheckCircleIcon
					size={20}
					color="var(--app-success)"
					aria-hidden
					className={classes.done}
				/>
				<Stack gap="xs" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
					<Text size="sm">
						{status === "invited"
							? t`Room invitation queued for ${name} (${email}).`
							: status === "added"
								? t`${name} now has access to the room.`
								: status === "updated" && !signing
									? t`What ${first} does is saved.`
									: null}
						{signing && (
							<>
								{" "}
								<Trans>
									Signing request saved for {name} ({email}).
								</Trans>
							</>
						)}
					</Text>
					<WorkspaceReach first={first} reach={reach} />
				</Stack>
			</Group>
			<Group data-steps justify="flex-end">
				<Button variant="filled" onClick={onDone} data-testid="person-done">
					<Trans>Done</Trans>
				</Button>
			</Group>
		</Stack>
	);
}
