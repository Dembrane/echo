import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Text, UnstyledButton } from "@mantine/core";
import {
	CaretDownIcon,
	SealCheckIcon,
	SealQuestionIcon,
} from "@phosphor-icons/react";
import { useId, useState } from "react";
import type { ReceiptKind } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import classes from "./ReceiptSection.module.css";
import { kindLabel, popcornIcon } from "./receiptLabels";

/** Only the private receipt knows how many cards were left unchecked. */
export function VerifiedAt({
	at,
	progress,
}: {
	at?: string | null;
	progress?: { verified: number; total: number };
}) {
	const date = at && Number.isFinite(Date.parse(at)) ? at : null;
	if (progress ? !progress.total : !date) return null;
	const { verified, total } = progress ?? {};
	const complete = !progress || verified === total;
	const Icon = complete ? SealCheckIcon : SealQuestionIcon;
	return (
		<Text
			component="div"
			size="sm"
			c="dimmed"
			role="status"
			className="flex items-start gap-2"
			{...testId("portal-receipt-checked")}
		>
			<Icon
				className="h-[1lh] shrink-0"
				size={16}
				aria-hidden
				data-verified={complete}
			/>
			<span>
				{progress ? (
					<Trans>
						{verified} of {total} verified
					</Trans>
				) : (
					<Trans>Verified by participants</Trans>
				)}
				{date && (
					<>
						{" "}
						·{" "}
						<time dateTime={date}>
							{new Date(date).toLocaleDateString(i18n.locale, {
								dateStyle: "long",
							})}
						</time>
					</>
				)}
			</span>
		</Text>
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
					“{quote}”
				</blockquote>
			)}
		</div>
	);
}
