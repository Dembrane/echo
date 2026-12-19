import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Group, Text, UnstyledButton } from "@mantine/core";
import { CaretDownIcon, SealCheckIcon } from "@phosphor-icons/react";
import { useId, useState } from "react";
import type { ReceiptKind } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import classes from "./ReceiptSection.module.css";
import { kindLabel, popcornIcon } from "./receiptLabels";

export function VerifiedAt({ at }: { at?: string | null }) {
	if (!at || !Number.isFinite(Date.parse(at))) return null;
	return (
		<Group
			gap="sm"
			wrap="nowrap"
			align="flex-start"
			{...testId("portal-receipt-checked")}
		>
			<SealCheckIcon
				className="h-[1lh] shrink-0"
				size={16}
				weight="light"
				aria-hidden
			/>
			<Text size="sm" c="dimmed">
				<Trans>Verified by participants</Trans> ·{" "}
				<time dateTime={at}>
					{new Date(at).toLocaleDateString(i18n.locale, { dateStyle: "long" })}
				</time>
			</Text>
		</Group>
	);
}

// Only use words returned with this item. A receipt can omit source quotes.
export function PopcornBody({
	phrase,
	kind,
	quote,
	td,
}: {
	phrase: string;
	kind: ReceiptKind;
	quote?: string | null;
	td?: "line-through";
}) {
	const KindIcon = popcornIcon(kind);
	const label = kindLabel(kind);
	const [open, setOpen] = useState(false);
	const id = useId();
	const highlight = (
		<span className={classes.highlight} style={{ textDecoration: td }}>
			<span className={classes.popcornKind} title={label}>
				<KindIcon size={20} weight="light" aria-hidden />
				<span className="sr-only">{label}</span>
			</span>
			{phrase}
		</span>
	);
	if (!quote?.trim())
		return (
			<div dir="auto" className={classes.popcorn}>
				{highlight}
			</div>
		);
	return (
		<div>
			<UnstyledButton
				className={classes.popcorn}
				type="button"
				aria-controls={open ? id : undefined}
				aria-expanded={open}
				title={open ? t`Hide quote` : t`Show quote`}
				onClick={() => setOpen(!open)}
			>
				<span dir="auto">{highlight}</span>
				<CaretDownIcon size={16} aria-hidden />
			</UnstyledButton>
			{open && (
				<blockquote className={classes.quote} id={id} dir="auto">
					{quote}
				</blockquote>
			)}
		</div>
	);
}
