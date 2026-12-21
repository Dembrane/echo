import { t } from "@lingui/core/macro";
import { Plural } from "@lingui/react/macro";
import { CloseButton, Group, Stack, Text } from "@mantine/core";
import { MapTrifoldIcon } from "@phosphor-icons/react";
import type { QueryClient } from "@tanstack/react-query";
import {
	type Dispatch,
	type ReactNode,
	type RefObject,
	type SetStateAction,
	useEffect,
	useRef,
} from "react";
import { pilotPath } from "@/features/present-map/api";
import { bff } from "@/lib/bff";
import { ApiRequestError } from "@/lib/errors/read";
import type { AskSelection } from "./ProjectAsk";

/** The chat composer only needs a preview, an editable suggestion and a
 * before-send hook. Resolving a Map selection belongs to the project panel. */
export interface ChatAttachment {
	preview: ReactNode;
	text: string;
	attach: (chatId: string) => Promise<void>;
}

export function selectionAttachment(
	project: string,
	selection: AskSelection,
	forget: (s: AskSelection) => void,
	client: QueryClient,
): ChatAttachment {
	const { count, label } = selection;
	const note = (
		<Plural
			value={count}
			one="Adds # conversation when you send"
			other="Adds # conversations when you send"
		/>
	);
	return {
		async attach(chatId) {
			const path = `${pilotPath(project)}/chats/${encodeURIComponent(chatId)}/focus`;
			let result: { requested: number; focused: number };
			try {
				result = await bff.post(path, selection.focus);
			} catch (error) {
				throw new Error(
					error instanceof ApiRequestError && error.status === 409
						? t`The Map selection changed. Select it again before sending.`
						: t`Could not add the Map selection. Your message has not been sent.`,
				);
			}
			await client.invalidateQueries({
				queryKey: ["chats", "context", chatId],
			});
			const { focused, requested } = result;
			if (requested !== count || requested !== focused)
				throw new Error(
					t`Added ${focused} of ${requested} conversations. Check the selection before sending.`,
				);
			forget(selection);
		},
		preview: (
			<Group
				align="flex-start"
				gap="xs"
				wrap="nowrap"
				className="ph-no-capture"
			>
				<MapTrifoldIcon aria-hidden size={18} style={{ flexShrink: 0 }} />
				<Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
					<Text size="sm" lineClamp={2} dir="auto">
						{label}
					</Text>
					{selection.sources?.length ? (
						<details>
							<Text
								component="summary"
								size="xs"
								c="dimmed"
								style={{ cursor: "pointer", display: "list-item" }}
							>
								{note}
							</Text>
							<Stack
								component="ul"
								gap={4}
								mt="xs"
								mah="8rem"
								tabIndex={0}
								aria-label={t`Conversations`}
								style={{ listStyle: "none", overflowY: "auto", padding: 0 }}
							>
								{selection.sources.map((name, i) => (
									<Text
										component="li"
										key={`${i}-${name}`}
										size="sm"
										dir="auto"
									>
										{name}
									</Text>
								))}
							</Stack>
						</details>
					) : (
						<Text size="xs" c="dimmed">
							{note}
						</Text>
					)}
				</Stack>
				<CloseButton
					aria-label={t`Remove Map selection`}
					onClick={() => forget(selection)}
				/>
			</Group>
		),
		text: selection.prompt,
	};
}

export function useSuggestedQuestion(
	attachment: ChatAttachment | undefined,
	setText: Dispatch<SetStateAction<string>>,
	composer: RefObject<HTMLTextAreaElement | null>,
	started = false,
) {
	const previous = useRef(started ? attachment : undefined);
	useEffect(() => {
		const last = previous.current;
		previous.current = attachment;
		if (!attachment || last === attachment) return;
		setText((value) =>
			!value.trim() || value === last?.text ? attachment.text : value,
		);
		const handle = requestAnimationFrame(() => composer.current?.focus());
		return () => cancelAnimationFrame(handle);
	}, [attachment, setText, composer]);
}
