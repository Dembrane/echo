import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Group, Stack, Text } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/common/Toaster";
import { ResponseThumbs } from "@/components/feedback/ResponseThumbs";
import { API_BASE_URL } from "@/config";
import {
	getParticipantToken,
	participantTokenHeaders,
} from "@/lib/participantToken";

type Rating = "up" | "down" | null;
type Reading = { outcome: { id: string; text: string }; rating: Rating };

/** Only the recording device can read this alongside its own summary. No
 * automatic generation and no raw text or credentials in the cache key. */
export function PrivateAbridgement({
	conversationId,
	finished = false,
}: {
	conversationId: string;
	finished?: boolean;
}) {
	const token = getParticipantToken(conversationId);
	const client = useQueryClient();
	const key = ["participant", "abridged_transcript", conversationId] as const;
	const path = `${API_BASE_URL}/verify/flow/${encodeURIComponent(conversationId)}`;
	const headers = participantTokenHeaders(conversationId, token ?? undefined);
	const reading = useQuery({
		enabled: !!token,
		gcTime: 0,
		queryFn: async ({ signal }): Promise<Reading | null> => {
			const res = await fetch(`${path}/abridged-transcript`, {
				cache: "no-store",
				headers,
				signal,
			});
			if (!res.ok) throw new Error("Cannot load this transcript");
			return res.json();
		},
		queryKey: key,
		// A final transcript can replace the preview after Finish. Only poll
		// briefly when a selection is missing, never while a card is being read.
		refetchInterval: ({ state }) =>
			finished &&
			state.status === "success" &&
			!state.data &&
			state.dataUpdateCount < 5
				? 15000
				: false,
		retry: false,
	});
	const rate = useMutation({
		mutationFn: async ({ id, rating }: { id: string; rating: Rating }) => {
			const res = await fetch(`${path}/events`, {
				body: JSON.stringify({
					at: new Date().toISOString(),
					data: { outcome_id: id, rating, type: "format_feedback" },
					event_id: crypto.randomUUID(),
				}),
				headers: { ...headers, "Content-Type": "application/json" },
				method: "POST",
			});
			if (!res.ok) throw new Error("Could not save feedback");
		},
		onError: () => {
			toast.error(t`Could not save feedback`);
			void client.invalidateQueries({ queryKey: key });
		},
		onSuccess: (_, change) =>
			client.setQueryData<Reading | null>(key, (prev) =>
				prev?.outcome.id === change.id
					? { ...prev, rating: change.rating }
					: prev,
			),
		retry: false,
	});
	if (!token || !reading.data || reading.isError) return null;
	const { outcome, rating } = reading.data;
	return (
		<details>
			<summary className="cursor-pointer py-2 text-sm">
				<Trans>Abridged transcript</Trans>
			</summary>
			<Stack gap="sm" py="xs">
				<Text size="sm" c="dimmed">
					<Trans>
						Selected passages in the speakers’ own words. An ellipsis (…) marks
						a gap.
					</Trans>{" "}
					<Trans>These passages stay off the shared receipt.</Trans>
				</Text>
				<Text
					dir="auto"
					className="ph-no-capture whitespace-pre-wrap break-words"
				>
					{outcome.text}
				</Text>
				<Group
					gap="sm"
					wrap="wrap"
					bg="var(--app-action-tint)"
					px="sm"
					py="xs"
					justify="space-between"
				>
					<Text size="sm">
						<Trans>Do you like this format?</Trans>
					</Text>
					<ResponseThumbs
						format
						rating={rating}
						onThumb={(next) =>
							rate.mutate({
								id: outcome.id,
								rating: next === rating ? null : next,
							})
						}
						disabled={rate.isPending}
					/>
				</Group>
				<Text size="xs" c="dimmed">
					<Trans>Your host can see this rating.</Trans>
				</Text>
			</Stack>
		</details>
	);
}
