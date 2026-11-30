import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Chip,
	Group,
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
import { SentAlong } from "./SentAlong";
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
	const ready = topic !== null && subject.trim() !== "" && body.trim() !== "";
	const box = useRef<HTMLElement>(null);
	const details = useRef<HTMLTextAreaElement>(null);
	const filled = !!draft;
	useEffect(() => {
		if (!filled) return;
		box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
		details.current?.focus({ preventScroll: true });
	}, [filled]);

	const send = () => {
		if (!topic) return;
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
				aria-label={t`Subject`}
				placeholder={t`What do you need help with?`}
				variant="unstyled"
				size="md"
				value={subject}
				onChange={(e) => setSubject(e.currentTarget.value)}
				maxLength={255}
				classNames={{ input: classes.askSubject }}
			/>
			<Textarea
				ref={details}
				aria-label={t`Tell us more`}
				placeholder={t`Tell us more. Paste a screenshot here to attach it.`}
				variant="unstyled"
				value={body}
				onChange={(e) => setBody(e.currentTarget.value)}
				onPaste={images.onPaste}
				autosize
				minRows={2}
				maxRows={12}
				maxLength={8000}
			/>
			<ImageDraftList drafts={images} />
			<AboutPicker things={things} chosen={about} onChoose={setAboutPick} />
			<div className={classes.askBar}>
				<div
					role="radiogroup"
					aria-label={t`What is it about?`}
					className={classes.askChips}
				>
					<Chip.Group
						value={topic ?? ""}
						onChange={(v) => setTopic(v as Topic)}
					>
						<Group gap={6}>
							{TOPIC_ORDER.map((k) => (
								<Chip key={k} value={k} type="radio" size="xs">
									{categoryLabel(k)}
								</Chip>
							))}
						</Group>
					</Chip.Group>
				</div>
				{places.length > 0 && (
					<Select
						aria-label={t`Where?`}
						data={places.map(workspaceOption)}
						value={where}
						onChange={setPicked}
						allowDeselect={false}
						size="xs"
						className={classes.where}
					/>
				)}
				<AddImagesButton drafts={images} variant="subtle" />
			</div>
			{raise.error && <ErrorNotice error={raise.error} />}
			<div className={classes.askSend}>
				<Button
					variant="filled"
					onClick={send}
					disabled={!ready}
					loading={raise.isPending}
					data-testid="support-ask-send"
				>
					<Trans>Send</Trans>
				</Button>
				<Text size="xs" c="dimmed">
					<Trans>You, your admins and dembrane can see this ticket.</Trans>
				</Text>
			</div>
			<SentAlong
				about={about && thingLabel(about)}
				pages={!!trail?.pages.length}
				lastError={!!(draft?.error_code || recentError())}
			/>
		</section>
	);
}
