import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Box,
	Checkbox,
	Group,
	Stack,
	Switch,
	Text,
	Textarea,
	TextInput,
	UnstyledButton,
} from "@mantine/core";
import {
	ArrowDownIcon,
	ArrowUpIcon,
	CaretDownIcon,
	CaretRightIcon,
	ChecksIcon,
	MapTrifoldIcon,
	PlusCircleIcon,
	ReceiptIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { RECEIPT_KINDS, type ReceiptTemplate } from "@/lib/receiptTemplate";
import type { JourneySettings } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import type { PortalFormValues } from "../portalForm";
import type { CardRow } from "./cardRows";
import styles from "./ExploreCardSettings.module.css";
import { useFinishOptions } from "./finish";
import type { CardSelection, SectionProps } from "./types";
import { useVerifyOptions } from "./verify";

export type JourneyChange = Partial<
	Pick<
		PortalFormValues,
		| "is_verify_enabled"
		| "is_verify_on_finish_enabled"
		| "is_project_invite_enabled"
		| "is_receipt_map_shared"
		| "receipt_template"
	>
> & { journey?: JourneySettings };

type BuiltIn = Exclude<keyof ReceiptTemplate, "v">;
type Review = {
	id: string;
	label: string;
	hint?: string;
	on: boolean;
	block?: BuiltIn;
};

export function reviewRows(
	rows: CardRow[],
	template: ReceiptTemplate,
	order: string[],
): Review[] {
	const items: Review[] = [
		{ block: "title", id: "title", label: t`Title`, on: template.title.on },
		{
			block: "summary",
			id: "summary",
			label: t`Summary`,
			on: template.summary.on,
		},
		{
			block: "demographics",
			id: "demographics",
			label: t`Who took part`,
			on: template.demographics.on,
		},
		{
			block: "popcorns",
			id: "popcorns",
			label: t`Popcorns`,
			on: template.popcorns.on,
		},
	];
	for (const { id, host, body } of rows) {
		if (!host?.verify || !body?.trim()) continue;
		items.push({
			hint:
				host.kind === "demographics"
					? host.fields.map((f) => f.label).join(" · ")
					: host.verify === "points"
						? t`A list that keeps different views separate.`
						: t`A direct answer in one or two sentences.`,
			id,
			label: body,
			on: true,
		});
	}
	const rank = (id: string) => {
		const index = order.indexOf(id);
		return index < 0 ? order.length : index;
	};
	return items.sort((a, b) => rank(a.id) - rank(b.id));
}

const reviewOptions = {
	demographics: { highlight: "verify-who", key: "who" },
	popcorns: { highlight: "verify-moments", key: "moments" },
	summary: { highlight: "verify-summary", key: "topics" },
	title: { highlight: "verify-title", key: "title" },
} as const;

type EndScreen = NonNullable<CardSelection["screen"]>;

function EndStep({
	label,
	icon,
	checked,
	onChange,
	disabled,
	children,
	description,
	select,
	name,
	open,
	onExpand,
}: {
	label: string;
	icon: ReactNode;
	checked?: boolean;
	disabled?: boolean;
	onChange?: (on: boolean) => void;
	children?: ReactNode;
	description: string;
	select: () => void;
	name: string;
	open?: boolean;
	onExpand?: () => void;
}) {
	const expandable = !!onExpand && checked !== false;
	const Caret = open ? CaretDownIcon : CaretRightIcon;
	return (
		<Box
			id={name}
			data-open={(expandable && open) || undefined}
			className={styles.module}
			{...testId(`portal-editor-journey-${name}`)}
		>
			<Group gap="xs" pr="sm" wrap="nowrap" align="flex-start">
				<UnstyledButton
					className={styles.summary}
					data-journey
					aria-expanded={expandable ? !!open : undefined}
					onClick={() => {
						select();
						if (expandable) onExpand?.();
					}}
				>
					{icon}
					<Stack gap={2} miw={0} flex={1}>
						<Text size="sm">{label}</Text>
						<Text size="xs" c="dimmed">
							{description}
						</Text>
					</Stack>
					{expandable && <Caret size={16} aria-hidden />}
				</UnstyledButton>
				{onChange && (
					<Switch
						mt={12}
						checked={checked}
						aria-label={label}
						disabled={disabled}
						onChange={(event) => {
							const on = event.currentTarget.checked;
							onChange(on);
							if (on && !open) onExpand?.();
							select();
						}}
					/>
				)}
			</Group>
			{expandable && open && <Box className={styles.content}>{children}</Box>}
		</Box>
	);
}

// Setting the disabled attribute on a fieldset covers the classic controls that
// now live inside a step. Its disclosure and preview remain usable by observers.
function Settings({
	readOnly,
	children,
}: {
	readOnly: boolean;
	children: ReactNode;
}) {
	return (
		<fieldset
			disabled={readOnly}
			inert={readOnly}
			className="m-0 min-w-0 border-0 p-0"
		>
			<Stack gap="md">{children}</Stack>
		</fieldset>
	);
}

export function JourneyEnd({
	rows,
	props,
	onChange,
	onUnlink,
}: {
	rows: CardRow[];
	props: SectionProps;
	onChange: (diff: JourneyChange) => void;
	onUnlink: (id: string) => void;
}) {
	const {
		readOnly,
		cardPreview: preview,
		page: { values: v },
	} = props;
	const review = useVerifyOptions(props);
	const finish = useFinishOptions(props);
	const [open, setOpen] = useState<string | null>(null);
	const [details, setDetails] = useState<BuiltIn | null>(null);
	const expand = (name: string) => () =>
		setOpen((previous) => (previous === name ? null : name));
	const template = v.receipt_template;
	const verify = v.is_verify_enabled;
	const journey = v.portal_card_settings?.journey ?? {
		map: template.popcorns.on,
		order: [],
		receipt: true,
	};
	const included = verify && journey.receipt;
	const items = reviewRows(rows, template, journey.order);
	const move = (index: number, delta: number) => {
		const order = items.map((i) => i.id);
		[order[index], order[index + delta]] = [order[index + delta], order[index]];
		onChange({ journey: { ...journey, order } });
	};
	const toggle = (item: Review) => {
		const block = item.block;
		if (!block) {
			onUnlink(item.id);
			return;
		}
		const next = { ...template, [block]: { ...template[block], on: !item.on } };
		if (block === "popcorns" && !next.popcorns.kinds.length)
			next.popcorns.kinds = [...RECEIPT_KINDS];
		setDetails(item.on ? null : block);
		onChange({
			receipt_template: next,
			...(block === "popcorns" &&
				item.on && { journey: { ...journey, map: false } }),
		});
	};
	const select = (screen: EndScreen, highlight?: CardSelection["highlight"]) =>
		preview?.select({ highlight, id: screen, screen, step: 0 });
	const active = items.filter((i) => i.on);
	const builtins = active.filter((i) => i.block);
	const linked = active.length - builtins.length;
	const selection = builtins.map((i) => i.label);
	if (linked) selection.push(`+${linked}`);
	const mapAllowed = included && template.popcorns.on;

	// Old editor bookmarks arrive at the matching playlist step.
	// biome-ignore lint/correctness/useExhaustiveDependencies: open the bookmarked step only on arrival.
	useEffect(() => {
		const hash = window.location.hash.slice(1);
		const name = hash === "finish" ? "receipt" : hash;
		if (!["verify", "receipt", "map", "invite"].includes(name)) return;
		setOpen(name);
		select(
			name === "verify" ? "verify-deck" : name === "map" ? "map" : "receipt",
		);
		const frame = requestAnimationFrame(() =>
			document.getElementById(name)?.scrollIntoView?.({ block: "start" }),
		);
		return () => cancelAnimationFrame(frame);
	}, []);

	return (
		<Stack gap="lg">
			<EndStep
				name="verify"
				label={t`Verify`}
				icon={<ChecksIcon size={20} />}
				checked={verify}
				disabled={readOnly}
				select={() => select("verify-deck")}
				open={open === "verify"}
				onExpand={expand("verify")}
				description={
					verify
						? selection.join(" · ")
						: t`Review answers together before recording ends.`
				}
				onChange={(on) =>
					onChange({ is_verify_enabled: on, is_verify_on_finish_enabled: on })
				}
			>
				<Stack gap="sm" className={styles.panel}>
					<Text size="sm">
						<Trans>Choose and order review cards</Trans>
					</Text>
					<Stack gap={0}>
						{items.map((item, index) => {
							const block = item.block;
							const option = block ? reviewOptions[block] : null;
							const expanded = !!block && block === details && item.on;
							const Caret = expanded ? CaretDownIcon : CaretRightIcon;
							return (
								<Box
									key={item.id}
									className={styles.review}
									{...testId(`portal-editor-review-${item.id}`)}
								>
									<Group gap={6} wrap="nowrap" align="flex-start">
										<Checkbox
											mt={7}
											aria-label={item.label}
											checked={item.on}
											disabled={
												readOnly ||
												(item.on && !!block && builtins.length === 1)
											}
											onChange={() => {
												toggle(item);
												select(
													"verify-deck",
													!item.on ? option?.highlight : undefined,
												);
											}}
										/>
										{block && option && item.on ? (
											<UnstyledButton
												className={styles.reviewLabel}
												aria-expanded={expanded}
												onClick={() => {
													setDetails(expanded ? null : block);
													select("verify-deck", option.highlight);
												}}
											>
												<Text size="sm" component="span">
													{item.label}
												</Text>
												<Caret size={15} />
											</UnstyledButton>
										) : (
											<Stack flex={1} miw={0} gap={1} py={6}>
												<Text size="sm" c={item.on ? undefined : "dimmed"}>
													{item.label}
												</Text>
												{item.hint && (
													<Text size="xs" c="dimmed">
														{item.hint}
													</Text>
												)}
											</Stack>
										)}
										{!readOnly && (
											<>
												<ActionIcon
													size={34}
													variant="subtle"
													color="gray"
													aria-label={t`Move ${item.label} up`}
													disabled={index === 0}
													onClick={() => move(index, -1)}
												>
													<ArrowUpIcon size={15} />
												</ActionIcon>
												<ActionIcon
													size={34}
													variant="subtle"
													color="gray"
													aria-label={t`Move ${item.label} down`}
													disabled={index === items.length - 1}
													onClick={() => move(index, 1)}
												>
													<ArrowDownIcon size={15} />
												</ActionIcon>
											</>
										)}
									</Group>
									{expanded && option && (
										<Box py="sm">
											<Settings readOnly={readOnly}>
												{review.options[option.key].body}
												{block === "summary" && (
													<>
														{review.options["custom-topics"].body}
														{props.verifyTry}
													</>
												)}
											</Settings>
										</Box>
									)}
								</Box>
							);
						})}
					</Stack>
					<Settings readOnly={readOnly}>{review.options.remind.body}</Settings>
				</Stack>
			</EndStep>
			<Text c="dimmed" size="xs" ta="center" my={4}>
				<Trans>Recording ends here</Trans>
			</Text>
			<EndStep
				name="receipt"
				label={t`Receipt`}
				icon={<ReceiptIcon size={20} />}
				description={t`Thank you message and closing actions`}
				select={() => select("receipt")}
				open={open === "receipt"}
				onExpand={expand("receipt")}
			>
				<Box className={styles.panel}>
					<Settings readOnly={readOnly}>
						<TextInput
							label={t`Thank you title`}
							placeholder={t`Thank you for participating!`}
							maxLength={180}
							value={journey.thankYouTitle ?? ""}
							onChange={(event) =>
								onChange({
									journey: {
										...journey,
										thankYouTitle: event.currentTarget.value,
									},
								})
							}
							{...testId("portal-editor-receipt-heading")}
						/>
						<Textarea
							label={t`Subtitle`}
							placeholder={t`Your response has been recorded.`}
							autosize
							minRows={1}
							maxRows={6}
							maxLength={1000}
							value={
								journey.thankYouSubtitle ??
								v.default_conversation_finish_text ??
								""
							}
							onChange={(event) =>
								onChange({
									journey: {
										...journey,
										thankYouSubtitle: event.currentTarget.value,
									},
								})
							}
							{...testId("portal-editor-receipt-subtitle")}
						/>
						<Switch
							label={t`Record another`}
							checked={journey.recordAnother !== false}
							disabled={readOnly}
							onChange={(event) =>
								onChange({
									journey: {
										...journey,
										recordAnother: event.currentTarget.checked,
									},
								})
							}
						/>
						<Switch
							label={t`Session QR`}
							description={t`Let others join this project on their own device.`}
							checked={journey.sessionQr !== false}
							disabled={readOnly}
							onChange={(event) =>
								onChange({
									journey: {
										...journey,
										sessionQr: event.currentTarget.checked,
									},
								})
							}
						/>
						{verify && (
							<Switch
								label={t`Show approved cards`}
								checked={included}
								onChange={(event) => {
									const on = event.currentTarget.checked;
									onChange({
										journey: {
											...journey,
											map: on && journey.map,
											receipt: on,
										},
										...(!on && { is_project_invite_enabled: false }),
									});
								}}
							/>
						)}
						{props.flags.showReportNotifications &&
							finish.options.notifications.body}
						{finish.options.event.body}
					</Settings>
				</Box>
			</EndStep>
			<EndStep
				name="map"
				label={t`Map`}
				icon={<MapTrifoldIcon size={20} />}
				checked={mapAllowed && journey.map}
				disabled={readOnly || !mapAllowed}
				open={open === "map"}
				onExpand={expand("map")}
				description={
					mapAllowed
						? t`Show approved popcorns on a map.`
						: t`Show approved cards on the receipt and enable popcorns in Verify.`
				}
				onChange={(on) => onChange({ journey: { ...journey, map: on } })}
				select={() => select("map")}
			>
				{finish.options.map.body}
			</EndStep>
			<EndStep
				name="invite"
				label={t`Create a dembrane portal`}
				icon={<PlusCircleIcon size={20} />}
				checked={included && v.is_project_invite_enabled}
				disabled={readOnly || !included}
				description={
					included
						? t`Invite participants to start a project from their approved cards.`
						: t`Show approved cards on the receipt to enable this step.`
				}
				onChange={(on) => onChange({ is_project_invite_enabled: on })}
				select={() => select(mapAllowed && journey.map ? "map" : "receipt")}
			/>
			{open === "receipt" && finish.extra}
			{open === "verify" && review.extra}
		</Stack>
	);
}
