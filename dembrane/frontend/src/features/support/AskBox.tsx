import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	SegmentedControl,
	Select,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import {
	AddImagesButton,
	ImageDraftList,
	useImageDrafts,
} from "@/components/common/ImageDrafts";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useLanguage } from "@/hooks/useLanguage";
import { useWorkspace } from "@/hooks/useWorkspace";
import { recentError } from "@/lib/errors/recent";
import { canRaiseSupport } from "@/lib/roles";
import { AboutPicker } from "./AboutPicker";
import { type CustomerTicket, type OpenPlace, useRaiseTicket } from "./api";
import { clientContext } from "./client";
import {
	categoryLabel,
	TOPIC_ORDER,
	TOPICS,
	type Topic,
	thingLabel,
	workspaceOption,
} from "./labels";
import { type Compose, pageUrl } from "./origin";
import { listOf, SentAlong } from "./SentAlong";
import classes from "./support.module.css";
import { useRecentThings, useTrail } from "./trail";

/** The top of Support: a new ticket, written in place. Remount it (a new key) to start over. */
export function AskBox({
	draft = null,
	onSent,
}: {
	/** Filled in from an error's Contact support: brought into view with the details focused. */
	draft?: Compose | null;
	onSent: (ticket: CustomerTicket) => void;
}) {
	const { workspaceId, workspaces } = useWorkspace();
	const { state } = useLocation();
	const { language } = useLanguage();
	const raise = useRaiseTicket();
	const places = workspaces.filter((w) => canRaiseSupport(w.role));
	const [picked, setPicked] = useState<string | null>(null);
	const where =
		picked ??
		(places.find((w) => w.id === workspaceId) ?? places[0])?.id ??
		null;
	const [topic, setTopic] = useState<Topic | null>(draft?.topic ?? null);
	const [subject, setSubject] = useState(draft?.subject ?? "");
	const [body, setBody] = useState("");
	const images = useImageDrafts();
	const trail = useTrail();
	const things = useRecentThings(trail);
	// Unset follows the newest thing visited; null is nothing specific.
	const [aboutPick, setAboutPick] = useState<string | null>();
	const about: OpenPlace | null =
		aboutPick === undefined
			? (things[0] ?? null)
			: (things.find((x) => x.path === aboutPick) ?? null);
	// Send stays pressable; pressing it early names what is still needed.
	const [tried, setTried] = useState(false);
	const missing = tried
		? [
				!subject.trim() && t`a subject`,
				!body.trim() && t`a few details`,
				!topic && t`what it is`,
			].filter((x): x is string => !!x)
		: [];
	const box = useRef<HTMLElement>(null);
	const details = useRef<HTMLTextAreaElement>(null);
	const filled = !!draft;
	useEffect(() => {
		if (!filled) return;
		box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
		details.current?.focus({ preventScroll: true });
	}, [filled]);

	const send = () => {
		setTried(true);
		if (!topic || !subject.trim() || !body.trim()) return;
		raise.mutate(
			{
				about_path: about?.path ?? null,
				about_picked: !!about && aboutPick !== undefined,
				body,
				client: clientContext(language, draft?.error_code),
				files: images.files,
				kind: TOPICS[topic].kind,
				page_url: pageUrl(state),
				subject,
				suggested_category: topic,
				trail,
				workspace_id: where,
			},
			{ onSuccess: onSent },
		);
	};

	return (
		<section ref={box} aria-label={t`New ticket`} className={classes.ask}>
			<TextInput
				label={t`Subject`}
				placeholder={t`What do you need help with?`}
				size="md"
				value={subject}
				onChange={(e) => setSubject(e.currentTarget.value)}
				maxLength={255}
				classNames={{ input: classes.askInput, label: classes.askLabel }}
			/>
			{/* Details beside what it is and where; stacked on a phone. */}
			<div className={classes.askGrid}>
				<Textarea
					ref={details}
					label={t`Details`}
					placeholder={t`Tell us more. What did you expect, what happened?`}
					classNames={{ input: classes.askInput, label: classes.askLabel }}
					value={body}
					onChange={(e) => setBody(e.currentTarget.value)}
					onPaste={images.onPaste}
					autosize
					minRows={5}
					maxRows={14}
					maxLength={8000}
				/>
				<div className={classes.askSide}>
					<div className={classes.askField}>
						<Text size="xs" c="dimmed" id="support-ask-kind">
							<Trans>What is it?</Trans>
						</Text>
						{/* One radio group: a single Tab stop, arrow keys move the choice. */}
						<SegmentedControl
							aria-labelledby="support-ask-kind"
							data={TOPIC_ORDER.map((k) => ({
								label: categoryLabel(k),
								value: k,
							}))}
							value={topic ?? ""}
							onChange={(v) => setTopic(v as Topic)}
							radius={0}
							size="xs"
							fullWidth
							className={classes.askKind}
							data-unset={topic === null || undefined}
						/>
					</div>
					{places.length > 0 && (
						<div className={classes.askField}>
							<Text size="xs" c="dimmed" id="support-ask-where">
								<Trans>Workspace</Trans>
							</Text>
							<Select
								aria-labelledby="support-ask-where"
								data={places.map(workspaceOption)}
								value={where}
								onChange={setPicked}
								allowDeselect={false}
								classNames={{ input: classes.askInput }}
							/>
						</div>
					)}
				</div>
			</div>
			<ImageDraftList drafts={images} />
			{/* Images: a quiet drop area, also the reminder that pasting works. */}
			<div className={classes.askImages}>
				<AddImagesButton drafts={images} variant="subtle" />
				<Text size="xs" c="dimmed">
					<Trans>or paste a screenshot into Details.</Trans>
				</Text>
			</div>
			<AboutPicker things={things} chosen={about} onChoose={setAboutPick} />
			{raise.error && <ErrorNotice error={raise.error} />}
			<div className={classes.askSend}>
				<Button
					variant="filled"
					onClick={send}
					loading={raise.isPending}
					data-testid="support-ask-send"
				>
					<Trans>Send</Trans>
				</Button>
				<Text size="xs" c="dimmed" className={classes.askWho}>
					<Trans>You, your admins and dembrane can see this ticket.</Trans>
				</Text>
				<SentAlong
					about={about && thingLabel(about)}
					pages={!!trail?.pages.length}
					lastError={!!(draft?.error_code || recentError())}
				/>
			</div>
			{missing.length > 0 && (
				<Text size="xs" c="var(--app-danger)" data-testid="support-ask-missing">
					{t`To send, add ${listOf(missing, language)}.`}
				</Text>
			)}
		</section>
	);
}
