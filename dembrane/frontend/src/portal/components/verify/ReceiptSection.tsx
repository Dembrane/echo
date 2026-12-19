import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Stack, Text, Title } from "@mantine/core";
import { Fragment, type ReactNode } from "react";
import type { ReceiptItemView, ReceiptView } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import type { ReceiptEditor } from "./hooks/useReceiptEditor";
import { PrivateAbridgement } from "./PrivateAbridgement";
import { VerifiedAt } from "./ReceiptDetails";
import { ReceiptItem } from "./ReceiptItem";
import classes from "./ReceiptSection.module.css";

const RULE = { borderColor: "var(--app-rule-color)" };

/** One part of the receipt, ruled off from the one above it. */
const Part = ({ children, id }: { children: ReactNode; id?: string }) => (
	<Box className="border-t py-4" style={RULE} {...(id ? testId(id) : {})}>
		{children}
	</Box>
);

/** Decisions and the private abridgement stay on the recording device's screen. */
export const ReceiptSection = ({
	conversationId,
	fallbackTitle,
	view,
	editor,
	actions,
}: {
	conversationId: string;
	fallbackTitle?: string | null;
	view: ReceiptView;
	editor: ReceiptEditor;
	actions: ReactNode;
}) => {
	const firstSummary = view.items.find(
		(item) =>
			item.block === "summary" &&
			(item.id === "summary" || item.id.startsWith("summary:")),
	);
	const render = (item: ReceiptItemView) => (
		<Fragment key={item.id}>
			<ReceiptItem
				item={item}
				kinds={view.popcorn_kinds}
				field={editor.field(item)}
			/>
			{firstSummary === item && !editor.editing && (
				<PrivateAbridgement conversationId={conversationId} finished />
			)}
		</Fragment>
	);

	const decided = view.items.filter((i) => i.status !== "pending");
	const title = decided.find(
		(i) => i.block === "title" && i.status === "approved",
	);
	const popcorns = decided.filter((i) => i.block === "popcorn");
	const pending = view.items.filter((i) => i.status === "pending");

	const checkedAt = decided
		.filter((item) => item.status === "approved")
		.map((i) => i.decided_at)
		.filter((d): d is string => !!d)
		.sort()
		.at(-1);

	return (
		<Box
			className="min-w-0 border-b [overflow-wrap:anywhere]"
			style={RULE}
			{...testId("portal-receipt-section")}
		>
			<div
				className={classes.tear}
				aria-hidden="true"
				{...testId("portal-receipt-tear")}
			/>
			<Stack gap="sm" py="md">
				{title?.block === "title" ? (
					editor.editing ? (
						render(title)
					) : (
						<Title order={2} {...testId(`portal-receipt-item-${title.id}`)}>
							{title.text}
						</Title>
					)
				) : (
					<Title order={2}>{fallbackTitle?.trim() || t`Conversation`}</Title>
				)}
				<VerifiedAt at={checkedAt} />
			</Stack>
			{actions}
			{decided
				.filter((i) => i.block !== "popcorn" && i !== title)
				.map((item) => (
					<Part key={item.id}>{render(item)}</Part>
				))}
			{popcorns.length > 0 && (
				<Part id="portal-receipt-popcorns">
					<Stack gap="md">
						<Title order={5}>{t`Popcorns`}</Title>
						{popcorns.map(render)}
					</Stack>
				</Part>
			)}
			{pending.length > 0 && (
				<Part id="portal-receipt-not-checked">
					<Stack gap="lg">
						<Stack gap="xs">
							<Title order={5}>
								<Trans id="participant.receipt.not_checked.title">
									Not checked yet
								</Trans>
							</Title>
							<Text size="sm" c="dimmed">
								<Trans id="participant.receipt.not_checked.hint">
									These are left out unless you keep them.
								</Trans>
							</Text>
						</Stack>
						{pending.map(render)}
					</Stack>
				</Part>
			)}
			{view.landscape_status === "pending" && (
				<div {...testId("portal-receipt-landscape-slot")} />
			)}
		</Box>
	);
};
