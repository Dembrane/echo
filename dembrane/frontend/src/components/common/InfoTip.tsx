import { ActionIcon, Group, Input, Tooltip } from "@mantine/core";
import { InfoIcon } from "@phosphor-icons/react";
import { type ReactNode, useId, useRef, useState } from "react";
import { testId } from "@/lib/testUtils";

interface InfoTipProps {
	/** What the "i" is called to a screen reader, e.g. "About the preview". */
	label: string;
	/** The explanation the tip shows. */
	children: ReactNode;
	testId?: string;
}

/**
 * An "i" beside a title or a button, with an explanation that would otherwise sit on the
 * page all the time. Hovering, focusing or tapping the "i" shows it; Escape or moving away
 * hides it. The "i" is a real button with a name, and the explanation stays in the page
 * (hidden while closed) as its description, so a screen reader reads it on focus.
 *
 * The same "i" as the feature explainers beside a title: one icon, one place, one way to
 * open it.
 */
export function InfoTip({ label, children, testId: id }: InfoTipProps) {
	const [opened, setOpened] = useState(false);
	const descriptionId = useId();
	// Hover is a mouse's alone: a phone fires mouse events around a tap too. A tap toggles the
	// tip from where it stood before the tap, since its focus already opened it. A mouse click
	// keeps it open.
	const tap = useRef({ type: "mouse", wasOpen: false });
	return (
		<Tooltip
			label={<span id={descriptionId}>{children}</span>}
			opened={opened}
			keepMounted
			multiline
			w={280}
			position="bottom-start"
			{...(id ? testId(`${id}-tip`) : {})}
		>
			<ActionIcon
				variant="subtle"
				color="gray"
				size="sm"
				aria-label={label}
				aria-describedby={descriptionId}
				onPointerDown={(e) => {
					tap.current = { type: e.pointerType, wasOpen: opened };
				}}
				onPointerEnter={(e) => {
					if (e.pointerType === "mouse") setOpened(true);
				}}
				onPointerLeave={(e) => {
					if (e.pointerType === "mouse") setOpened(false);
				}}
				onFocus={() => setOpened(true)}
				onBlur={() => setOpened(false)}
				onClick={() =>
					setOpened(tap.current.type === "mouse" ? true : !tap.current.wasOpen)
				}
				onKeyDown={(e) => {
					if (e.key === "Escape") setOpened(false);
				}}
				{...(id ? testId(id) : {})}
			>
				<InfoIcon size={16} aria-hidden />
			</ActionIcon>
		</Tooltip>
	);
}

interface FieldWithInfoProps {
	/** The field's name, as its label reads. */
	title: ReactNode;
	/** The id of the field inside. */
	htmlFor: string;
	/** What the "i" is called to a screen reader, e.g. "About the project context". */
	about: string;
	/** The explanation the tip shows: what would otherwise sit under the label all the time. */
	info: ReactNode;
	testId?: string;
	/** The field itself, without a label of its own. */
	children: ReactNode;
}

/**
 * A field whose explanation sits behind an "i" beside its label, instead of under the label
 * all the time. The "i" is beside the label, not inside it, so the field's name stays the
 * label's words alone. The label hugs the field as any label does (rule 05).
 */
export function FieldWithInfo({
	title,
	htmlFor,
	about,
	info,
	testId: id,
	children,
}: FieldWithInfoProps) {
	return (
		<Input.Wrapper>
			<Group gap={4} wrap="nowrap" align="center" mb={4}>
				<Input.Label htmlFor={htmlFor}>{title}</Input.Label>
				<InfoTip label={about} testId={id}>
					{info}
				</InfoTip>
			</Group>
			{children}
		</Input.Wrapper>
	);
}
