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
import { type ReactNode, useState } from "react";
import { RECEIPT_KINDS, type ReceiptTemplate } from "@/lib/receiptTemplate";
import type { JourneySettings } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";
import type { PortalFormValues } from "../portalForm";
import type { CardRow } from "./cardRows";
import styles from "./ExploreCardSettings.module.css";
import type { CardPreview } from "./types";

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
		...(template.demographics.on
			? [
					{
						block: "demographics" as const,
						id: "demographics",
						label: t`Who took part`,
						on: true,
					},
				]
			: []),
		{
			block: "popcorns",
			hint:
				template.popcorns.kinds.length === RECEIPT_KINDS.length
					? t`All types`
					: template.popcorns.kinds.join(", "),
			id: "popcorns",
			label: t`Key points`,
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
						? t`Key points`
						: t`Short answer`,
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
}: {
	label: string;
	icon: ReactNode;
	checked: boolean;
	disabled: boolean;
	onChange: (on: boolean) => void;
	children?: ReactNode;
	description: string;
	select: () => void;
	name: string;
}) {
	return (
		<Box className={styles.module} {...testId(`portal-editor-journey-${name}`)}>
			<Group gap="xs" pr="sm" wrap="nowrap">
				<UnstyledButton
					className={styles.summary}
					data-journey
					onClick={select}
				>
					{icon}
					<Stack gap={2} miw={0}>
						<Text fw={600} size="sm">
							{label}
						</Text>
						<Text size="xs" c="dimmed">
							{description}
						</Text>
					</Stack>
				</UnstyledButton>
				<Switch
					checked={checked}
					aria-label={label}
					disabled={disabled}
					onChange={(event) => {
						onChange(event.currentTarget.checked);
						select();
					}}
				/>
			</Group>
			{checked && children && <Box className={styles.content}>{children}</Box>}
		</Box>
	);
}

export function JourneyEnd({
	rows,
	v,
	readOnly,
	onChange,
	onUnlink,
	preview,
}: {
	rows: CardRow[];
	v: PortalFormValues;
	readOnly: boolean;
	onChange: (diff: JourneyChange) => void;
	onUnlink: (id: string) => void;
	preview?: CardPreview;
}) {
	const [expanded, setExpanded] = useState(false);
	const template = v.receipt_template;
	const verify = v.is_verify_enabled;
	const journey = v.portal_card_settings?.journey ?? {
		map: template.popcorns.on,
		order: [],
		receipt: true,
	};
	const receipt = verify && journey.receipt;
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
		onChange({
			receipt_template: next,
			...(block === "popcorns" &&
				item.on && { journey: { ...journey, map: false } }),
		});
	};
	const select = (screen: "verify-deck" | "finish" | "receipt") =>
		preview?.select({ id: screen, screen, step: 0 });
	const active = items.filter((i) => i.on);
	const linked = active.filter((i) => !i.block).length;
	const selection = active.filter((i) => i.block).map((i) => i.label);
	if (linked) selection.push(`+${linked}`);
	const mapAllowed = receipt && template.popcorns.on;
	return (
		<Stack gap="xs">
			<EndStep
				name="verify"
				label={t`Verify`}
				icon={<ChecksIcon size={20} />}
				checked={verify}
				disabled={readOnly}
				select={() => select("verify-deck")}
				description={
					verify
						? selection.join(" · ")
						: t`Review answers together before recording ends.`
				}
				onChange={(on) =>
					onChange({ is_verify_enabled: on, is_verify_on_finish_enabled: on })
				}
			>
				<Stack gap="sm">
					<UnstyledButton
						onClick={() => {
							setExpanded(!expanded);
							select("verify-deck");
						}}
						aria-expanded={expanded}
					>
						<Group gap={6} wrap="nowrap">
							{expanded ? (
								<CaretDownIcon size={14} />
							) : (
								<CaretRightIcon size={14} />
							)}
							<Text size="sm" fw={500}>
								<Trans>Choose and order review cards</Trans>
							</Text>
						</Group>
					</UnstyledButton>
					{expanded && (
						<Stack gap="xs" className={styles.panel}>
							<Text size="xs" c="dimmed">
								<Trans>
									The defaults work for most conversations. Linked answers
									appear here when you select them on a question.
								</Trans>
							</Text>
							{items.map((item, index) => (
								<Group
									key={item.id}
									wrap="nowrap"
									gap={4}
									{...testId(`portal-editor-review-${item.id}`)}
								>
									<Checkbox
										style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}
										label={item.label}
										checked={item.on}
										description={item.hint}
										disabled={
											readOnly ||
											(item.on &&
												item.block &&
												active.filter((i) => i.block).length === 1)
										}
										onChange={() => {
											toggle(item);
											select("verify-deck");
										}}
									/>
									{!readOnly && (
										<>
											<ActionIcon
												variant="subtle"
												color="gray"
												aria-label={t`Move ${item.label} up`}
												disabled={index === 0}
												onClick={() => move(index, -1)}
											>
												<ArrowUpIcon size={15} />
											</ActionIcon>
											<ActionIcon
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
							))}
						</Stack>
					)}
				</Stack>
			</EndStep>
			<Text c="dimmed" size="xs" ta="center" my={4}>
				<Trans>Recording ends here</Trans>
			</Text>
			<EndStep
				name="receipt"
				label={t`Receipt`}
				icon={<ReceiptIcon size={20} />}
				checked={receipt}
				disabled={readOnly || !verify}
				description={
					verify
						? t`Review, edit and share approved contributions.`
						: t`Turn on Verify to offer a receipt.`
				}
				onChange={(on) =>
					onChange({
						journey: { ...journey, map: on && journey.map, receipt: on },
						...(!on && { is_project_invite_enabled: false }),
					})
				}
				select={() => select(receipt ? "receipt" : "finish")}
			/>
			<EndStep
				name="map"
				label={t`Map`}
				icon={<MapTrifoldIcon size={20} />}
				checked={mapAllowed && journey.map}
				disabled={readOnly || !mapAllowed}
				description={
					mapAllowed
						? t`Offer the map when the group has approved key points.`
						: t`Requires a receipt and key points in Verify.`
				}
				onChange={(on) => onChange({ journey: { ...journey, map: on } })}
				select={() => select("receipt")}
			>
				<Checkbox
					checked={v.is_receipt_map_shared}
					label={t`Include other groups’ approved points`}
					description={t`This also applies to shared receipts.`}
					disabled={readOnly}
					onChange={(event) =>
						onChange({ is_receipt_map_shared: event.currentTarget.checked })
					}
				/>
			</EndStep>
			<EndStep
				name="invite"
				label={t`Create your own project`}
				icon={<PlusCircleIcon size={20} />}
				checked={receipt && v.is_project_invite_enabled}
				disabled={readOnly || !receipt}
				description={
					receipt
						? t`Invite participants to start a project from their approved cards.`
						: t`Requires a receipt.`
				}
				onChange={(on) => onChange({ is_project_invite_enabled: on })}
				select={() => select("receipt")}
			/>
		</Stack>
	);
}
