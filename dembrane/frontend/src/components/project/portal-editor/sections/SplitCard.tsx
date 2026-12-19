import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Checkbox, Group, Modal, Stack, Text } from "@mantine/core";
import { ScissorsIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { MAX_TALK_CARDS } from "@/lib/talkCards";
import { testId } from "@/lib/testUtils";

/** A question list can include instructions, examples and quotations. Let the host
 * choose the breaks. No model or clipboard, and no write until confirmation. */
export function SplitCard({
	body,
	available,
	onSplit,
}: {
	body: string;
	available: number;
	onSplit: (parts: string[]) => void;
}) {
	const [starts, setStarts] = useState<number[] | null>(null);
	if (available < 1 || !/[\r\n]/.test(body)) return null;
	// Offer every non-empty line, including lists indented with spaces copied
	// from a document. Keep blank lines with the preceding text.
	const lines = body
		.trim()
		.replace(/\r\n?/g, "\n")
		.split(/\n(?=[^\S\n]*\S)/);
	if (lines.length < 2) return null;
	const close = () => setStarts(null);
	const apply = () => {
		if (!starts?.length || starts.length > available) return;
		const parts: string[] = [];
		let start = 0;
		for (const boundary of [...starts].sort((a, b) => a - b)) {
			parts.push(lines.slice(start, boundary).join("\n").trim());
			start = boundary;
		}
		parts.push(lines.slice(start).join("\n").trim());
		close();
		onSplit(parts);
	};
	return (
		<>
			<Button
				variant="subtle"
				size="sm"
				className="self-start"
				leftSection={<ScissorsIcon size={16} aria-hidden />}
				onClick={() => setStarts([])}
				{...testId("portal-editor-split-card")}
			>
				<Trans>Split card</Trans>
			</Button>
			<Modal
				opened={starts !== null}
				onClose={close}
				title={t`Split card`}
				size="lg"
			>
				{starts && (
					<Stack>
						<Text size="sm">
							<Trans>
								Select each line that should start a new card. The wording and
								order stay the same.
							</Trans>
						</Text>
						<Stack
							gap="xs"
							style={{
								maxHeight: "48dvh",
								overflowWrap: "anywhere",
								overflowY: "auto",
							}}
							p={4}
						>
							<Text size="sm" pl={32} c="dimmed">
								{lines[0].trim()}
							</Text>
							{lines.slice(1).map((text, index) => {
								const line = index + 1;
								const checked = starts.includes(line);
								return (
									<Checkbox
										key={line}
										checked={checked}
										disabled={!checked && starts.length >= available}
										label={text.trim()}
										styles={{
											body: { paddingBlock: 8 },
											label: { cursor: "pointer", whiteSpace: "pre-wrap" },
										}}
										onChange={() =>
											setStarts(
												checked
													? starts.filter((n) => n !== line)
													: [...starts, line],
											)
										}
										{...testId(`portal-editor-split-line-${line}`)}
									/>
								);
							})}
						</Stack>
						{starts.length >= available && (
							<Text c="dimmed" size="sm">
								<Trans>
									You’ve reached the limit of {MAX_TALK_CARDS} host cards.
								</Trans>
							</Text>
						)}
						<Group gap="sm">
							<Button
								variant="filled"
								data-wrap
								disabled={!starts.length}
								onClick={apply}
								{...testId("portal-editor-split-confirm")}
							>
								<Trans>Split card</Trans>
							</Button>

							<Button variant="subtle" color="gray" data-wrap onClick={close}>
								<Trans>Cancel</Trans>
							</Button>
						</Group>
					</Stack>
				)}
			</Modal>
		</>
	);
}
