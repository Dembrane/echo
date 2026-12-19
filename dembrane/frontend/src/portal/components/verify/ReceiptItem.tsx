import { Trans } from "@lingui/react/macro";
import { Box, Button, Group, Stack, Text } from "@mantine/core";
import { Markdown } from "@/components/common/Markdown";
import type { ReceiptItemView, ReceiptKind } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import type { ReceiptEditor } from "./hooks/useReceiptEditor";
import { EditFields, emptyDraft } from "./ReceiptCard";
import { PopcornBody } from "./ReceiptDetails";
import classes from "./ReceiptSection.module.css";
import { receiptItemLabel } from "./receiptLabels";

/** The item's wording as it reads. */
const Wording = ({
	item,
	struck,
}: {
	item: ReceiptItemView;
	struck: boolean;
}) => {
	const td = struck ? "line-through" : undefined;
	switch (item.block) {
		case "title":
			return (
				<Text size="xl" td={td}>
					{item.text}
				</Text>
			);
		case "summary":
			return (
				<Box td={td}>
					<Markdown className="prose-md" content={item.text} />
				</Box>
			);
		case "demographics":
			return (
				<Stack gap={0} td={td}>
					{item.rows.map((row) => (
						<Group
							key={row.key}
							gap="sm"
							wrap="nowrap"
							align="flex-start"
							py="xs"
							className="border-b"
							style={{ borderColor: "var(--app-rule-color)" }}
						>
							<Text size="sm" c="dimmed" className="w-[44%] flex-shrink-0">
								{row.label}
							</Text>
							{row.value ? (
								<Text size="md">{row.value}</Text>
							) : (
								<Text size="md" c="dimmed">
									<Trans id="participant.receipt.card.not_said">
										Not said yet
									</Trans>
								</Text>
							)}
						</Group>
					))}
				</Stack>
			);
		case "popcorn":
			return (
				<PopcornBody
					kind={item.kind}
					phrase={item.phrase}
					quote={item.quote}
					td={td}
				/>
			);
	}
};

/** One Edit opens all fields. A dropped card stays crossed out until Put back. */
export const ReceiptItem = ({
	item,
	kinds,
	field,
}: {
	item: ReceiptItemView;
	kinds?: readonly ReceiptKind[];
	field: ReturnType<ReceiptEditor["field"]>;
}) => {
	const { draft, disabled, status, choose } = field;
	const dropped = status === "dropped";
	const pending = status === "pending";
	return (
		<Stack
			gap="xs"
			className={
				item.block === "popcorn" && draft ? classes.popcornEditor : undefined
			}
			{...testId(`portal-receipt-item-${item.id}`)}
		>
			{item.block !== "popcorn" && (
				<Text component="h3" size="sm" c="dimmed">
					{receiptItemLabel(item)}
				</Text>
			)}
			{draft && !dropped ? (
				<>
					<EditFields
						item={item}
						kinds={kinds}
						draft={draft}
						saving={disabled}
						onChange={field.change}
					/>
					{emptyDraft(draft) && (
						<Text size="sm" c="red" role="alert">
							<Trans>This field is required.</Trans>
						</Text>
					)}
				</>
			) : (
				<Wording item={item} struck={dropped} />
			)}
			{field.conflict && (
				<Stack gap="xs" role="alert" className="border-s-2 ps-3">
					<Text size="sm">
						<Trans>
							This card changed. Compare the latest wording below before saving
							your edit.
						</Trans>
					</Text>
					<Wording item={item} struck={item.status === "dropped"} />
					<Group gap="xs">
						<Button
							size="lg"
							data-wrap
							disabled={disabled}
							onClick={field.restore}
						>
							<Trans>Use latest version</Trans>
						</Button>
						<Button
							size="lg"
							data-wrap
							variant="subtle"
							disabled={disabled}
							onClick={field.keepMine}
						>
							<Trans>Keep my edit</Trans>
						</Button>
					</Group>
				</Stack>
			)}
			{(pending || draft) && (
				<Group gap="sm" className="empty:hidden">
					{pending && (
						<Button
							size="lg"
							data-wrap
							variant="outline"
							onClick={() => void choose("approved")}
							disabled={disabled}
							{...testId("portal-receipt-keep-button")}
						>
							<Trans id="participant.receipt.action.keep">Keep</Trans>
						</Button>
					)}
					{draft &&
						(dropped ? (
							<Button
								size="lg"
								data-wrap
								variant="subtle"
								color="gray"
								className="app-flush"
								onClick={() =>
									void choose(
										item.status === "pending" ? "pending" : "approved",
									)
								}
								disabled={disabled}
								{...testId("portal-receipt-put-back-button")}
							>
								<Trans id="participant.receipt.action.put_back">Put back</Trans>
							</Button>
						) : item.status === "pending" && !pending ? (
							<Button
								size="lg"
								data-wrap
								variant="subtle"
								color="gray"
								className="app-flush"
								onClick={() => void choose("pending")}
								disabled={disabled}
							>
								<Trans>Undo</Trans>
							</Button>
						) : (
							(pending || item.block === "popcorn") && (
								<Button
									size="lg"
									data-wrap
									variant="subtle"
									color="gray"
									className={pending ? undefined : "app-flush"}
									onClick={() => void choose("dropped")}
									disabled={disabled}
									{...testId("portal-receipt-leave-out-button")}
								>
									{item.block === "popcorn" ? (
										<Trans>Remove popcorn</Trans>
									) : (
										<Trans id="participant.receipt.action.leave_out">
											Leave out
										</Trans>
									)}
								</Button>
							)
						))}
				</Group>
			)}
		</Stack>
	);
};
