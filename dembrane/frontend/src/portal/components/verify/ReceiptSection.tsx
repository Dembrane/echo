import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Stack, Text, Title } from "@mantine/core";
import { Fragment, type ReactNode } from "react";
import type { ReceiptItemView, ReceiptView } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import type { ReceiptEditor } from "./hooks/useReceiptEditor";
import { PrivateAbridgement } from "./PrivateAbridgement";
import { VerifiedAt } from "./ReceiptDetails";
import { PendingDecision, ReceiptItem } from "./ReceiptItem";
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

	const included = view.items.filter((item) => item.status !== "dropped");
	const title = included.find((item) => item.block === "title");
	const popcorns = view.items.filter((item) => item.block === "popcorn");
	const approved = included.filter((item) => item.status === "approved");
	const checkedAt = approved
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
				<VerifiedAt
					at={checkedAt}
					progress={{ total: included.length, verified: approved.length }}
				/>
				{included.length > approved.length && (
					<Text size="sm" c="dimmed" {...testId("portal-receipt-not-checked")}>
						<Trans>Only approved cards appear on a shared receipt.</Trans>
					</Text>
				)}
				{title?.status === "pending" && !editor.editing && (
					<PendingDecision item={title} field={editor.field(title)} />
				)}
			</Stack>
			{actions}
			{view.items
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
			{view.landscape_status === "pending" && (
				<div {...testId("portal-receipt-landscape-slot")} />
			)}
		</Box>
	);
};
