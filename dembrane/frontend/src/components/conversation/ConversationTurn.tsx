import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Text } from "@mantine/core";
import {
	CheckCircleIcon,
	NoteIcon,
	UserIcon,
	UsersThreeIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useId, useState } from "react";
import logomark from "@/assets/logomark-no-bg.svg";
import logomarkDark from "@/assets/logomark-no-bg-dark.svg";
import styles from "./ConversationFlow.module.css";

export type Clock = (at: string) => string;

export function Timestamp({ at, clock }: { at: string; clock: Clock }) {
	return (
		<time
			className={styles.time}
			dateTime={at}
			title={new Date(at).toLocaleString()}
		>
			{clock(at)}
		</time>
	);
}

type Speaker = "host" | "dembrane" | "group" | "discussion" | "record";

function SpeakerLabel({ speaker }: { speaker: Speaker }) {
	switch (speaker) {
		case "dembrane":
			return (
				<>
					<span className={styles.mark} aria-hidden="true">
						<img src={logomark} alt="" width={18} height={18} />
						<img src={logomarkDark} alt="" width={18} height={18} />
					</span>
					dembrane
				</>
			);
		case "host":
			return (
				<>
					<UserIcon size={18} aria-hidden="true" />
					<Trans>Host</Trans>
				</>
			);
		case "discussion":
			return (
				<>
					<UsersThreeIcon size={19} aria-hidden="true" />
					<Trans>Group discussion</Trans>
				</>
			);
		case "group":
			return (
				<>
					<UsersThreeIcon size={19} aria-hidden="true" />
					<Trans>The group</Trans>
				</>
			);
		case "record":
			return (
				<>
					<NoteIcon size={18} aria-hidden="true" />
					<Trans>Outcome</Trans>
				</>
			);
	}
}

export function Turn({
	speaker,
	at,
	until,
	clock,
	detail,
	children,
	approved,
}: {
	speaker: Speaker;
	at: string;
	until?: string;
	clock: Clock;
	detail?: ReactNode;
	children?: ReactNode;
	approved?: boolean;
}) {
	const group = speaker === "group" || speaker === "discussion";
	return (
		<div className={styles.turn} data-side={group ? "group" : "prompt"}>
			<div className={styles.byline}>
				<strong className={styles.speaker}>
					<SpeakerLabel speaker={speaker} />
				</strong>
				{detail && (
					<span className={styles.detail} data-approved={approved || undefined}>
						{approved && <CheckCircleIcon size={17} aria-hidden="true" />}
						{detail}
					</span>
				)}
				<span className={styles.range}>
					<Timestamp at={at} clock={clock} />
					{until && (
						<>
							{" "}
							– <Timestamp at={until} clock={clock} />
						</>
					)}
				</span>
			</div>
			{children && <div className={styles.message}>{children}</div>}
		</div>
	);
}

export function TimeNote() {
	return (
		<Text size="xs" c="dimmed">
			<Trans>A recording clip may start before this card appeared.</Trans>
		</Text>
	);
}

export function SpokenText({
	text,
	approximate,
}: {
	text: string;
	approximate?: boolean;
}) {
	const [expanded, setExpanded] = useState(false);
	const id = useId();
	// Keep the first exchange readable even if one card covered a long recording.
	const lines = text.split("\n", 4).join("\n");
	const short =
		lines.length > 360 ? lines.slice(0, 360).replace(/\s+\S*$/u, "") : lines;
	const more = short.length < text.length;
	return (
		<>
			<Text id={id} dir="auto" className={styles.words}>
				{more && !expanded ? `${short.trimEnd()}…` : text}
			</Text>
			{more && (
				<button
					className={styles.readMore}
					type="button"
					aria-controls={id}
					aria-expanded={expanded}
					onClick={() => setExpanded(!expanded)}
				>
					{expanded ? t`Show less` : t`Read more`}
				</button>
			)}
			{approximate && <TimeNote />}
		</>
	);
}
