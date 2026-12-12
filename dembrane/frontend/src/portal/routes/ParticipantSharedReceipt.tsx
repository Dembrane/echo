import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Button, Group, Loader, Stack, Text, Title } from "@mantine/core";
import {
	ArrowRightIcon,
	DownloadSimpleIcon,
	type Icon,
	LockIcon,
	PopcornIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useParams, useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { Markdown } from "@/components/common/Markdown";
import { toast } from "@/components/common/Toaster";
import {
	getSharedReceipt,
	type ReceiptKind,
	type SharedReceiptItem,
} from "@/lib/api";
import { testId } from "@/lib/testUtils";
import { KIND_ICON, kindLabel } from "@/portal/components/verify/receiptLabels";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";

/** A popcorn's kind icon; a kind this build does not know yet gets the plain popcorn. */
export const popcornIcon = (kind: ReceiptKind): Icon =>
	(KIND_ICON as Partial<Record<string, Icon>>)[kind] ?? PopcornIcon;

/** A popcorn's kind ("Need"), or "Popcorn" for a kind this build does not know yet. */
export const popcornKicker = (raw: ReceiptKind): string =>
	(kindLabel as (k: string) => string | undefined)(raw) ?? t`Popcorn`;

/**
 * A popcorn's phrase on its highlight and its quote. The quote takes the highlight's
 * padding, so the phrase's text and the quote start on one line.
 */
export const PopcornBody = ({
	phrase,
	quote,
	td,
}: {
	phrase: string;
	quote: string | null;
	td?: "line-through";
}) => (
	<>
		<Text size="lg" td={td}>
			<Box
				component="span"
				className="bg-[var(--app-success-tint)] box-decoration-clone px-2"
			>
				{phrase}
			</Box>
		</Text>
		{quote && (
			<Text size="sm" c="dimmed" td={td} className="ps-2">
				“{quote}”
			</Text>
		)}
	</>
);

/** "Checked by table · Read-only", with its lock. On the share tray and the shared page. */
export const ReadOnlyBadge = () => (
	<Group
		gap="xs"
		wrap="nowrap"
		align="center"
		{...testId("portal-receipt-read-only")}
	>
		<LockIcon size={16} weight="light" aria-hidden />
		<Text size="sm" c="dimmed">
			<Trans id="participant.receipt.read_only">
				Checked by table · Read-only
			</Trans>
		</Text>
	</Group>
);

const slug = (title: string | null) =>
	(title ?? "")
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

/** Downloads the receipt as `<title>.md`; where a download cannot start, copies it instead. */
export const saveReceipt = async (markdown: string, title: string | null) => {
	try {
		const url = URL.createObjectURL(
			new Blob([markdown], { type: "text/markdown" }),
		);
		const a = document.createElement("a");
		a.href = url;
		a.download = `${slug(title) || "receipt"}.md`;
		a.click();
		// A phone may still be reading it after the click returns.
		setTimeout(() => URL.revokeObjectURL(url), 30_000);
	} catch {
		try {
			await navigator.clipboard.writeText(markdown);
			toast.success(
				t({ id: "participant.receipt.save.copied", message: "Receipt copied" }),
			);
		} catch {
			// Neither a download nor the clipboard: nothing else to offer.
		}
	}
};

const Item = ({ item }: { item: SharedReceiptItem }) => {
	switch (item.block) {
		case "title":
			return <Text size="xl">{item.text}</Text>;
		case "summary":
			return (
				<Stack gap="xs">
					<Text size="sm" c="dimmed">
						{item.label}
					</Text>
					<Markdown className="prose-md" content={item.text} />
				</Stack>
			);
		case "popcorn": {
			const KindIcon = popcornIcon(item.kind);
			const kicker = popcornKicker(item.kind);
			return (
				<Stack gap="xs">
					<Group gap="xs" wrap="nowrap" align="center">
						<KindIcon size={20} weight="light" aria-hidden />
						<Text size="sm" c="dimmed">
							{kicker}
						</Text>
					</Group>
					<PopcornBody phrase={item.phrase} quote={item.quote} />
				</Stack>
			);
		}
	}
};

/**
 * The read-only receipt behind a share link (`/:projectId/receipt?k=<share token>`). It
 * changes nothing: no decision, edit or rewrite control, and no "Who took part".
 */
export const ParticipantSharedReceipt = () => {
	const { projectId } = useParams();
	const [params] = useSearchParams();
	const token = params.get("k") ?? "";
	const project = useParticipantProjectById(projectId ?? "");
	const receipt = useQuery({
		enabled: token !== "" && !!projectId,
		queryFn: () => getSharedReceipt(token, projectId ?? ""),
		queryKey: ["verify", "receipt-shared", projectId, token],
		// A room opening one link at once must not spend the read limit on tab focus.
		refetchOnWindowFocus: false,
		retry: false,
		staleTime: 60_000,
	});

	if (token !== "" && receipt.isLoading)
		return (
			<Stack align="center" className="px-4 py-8">
				<Loader size="sm" />
			</Stack>
		);

	const view = receipt.data;
	if (!view || view.items.length === 0)
		return (
			<Text
				size="lg"
				className="px-4 py-8"
				{...testId("portal-receipt-shared-unavailable")}
			>
				<Trans id="participant.receipt.shared.unavailable">
					This receipt is not available.
				</Trans>
			</Text>
		);

	const title = view.items.find((i) => i.block === "title");
	const popcorns = view.items.filter((i) => i.block === "popcorn");
	const record = project.data?.is_conversation_allowed;
	const save = (
		<Button
			variant="subtle"
			color="gray"
			size="md"
			leftSection={<DownloadSimpleIcon size={16} weight="light" />}
			onClick={() =>
				void saveReceipt(
					view.markdown,
					title?.block === "title" ? title.text : null,
				)
			}
			{...testId("portal-receipt-shared-save-button")}
		>
			<Trans id="participant.receipt.save">Save</Trans>
		</Button>
	);

	return (
		<div
			className="container mx-auto flex min-h-full max-w-2xl flex-col"
			{...testId("portal-receipt-shared")}
		>
			<Stack gap="lg" className="flex-1 px-4 pt-8 pb-8">
				<ReadOnlyBadge />
				{view.items
					.filter((i) => i.block !== "popcorn")
					.map((item) => (
						<Item key={item.id} item={item} />
					))}
				{popcorns.length > 0 && (
					<Stack gap="md">
						<Title order={5}>{t`Popcorns`}</Title>
						{popcorns.map((item) => (
							<Item key={item.id} item={item} />
						))}
					</Stack>
				)}
			</Stack>
			<Box
				bg="var(--app-background)"
				className="sticky bottom-0 border-t px-4 py-2"
				style={{ borderColor: "var(--app-rule-color)" }}
			>
				{record ? (
					<Group data-steps wrap="nowrap" gap="sm">
						{save}
						<Button
							component={I18nLink}
							to={`/${projectId}/start`}
							variant="filled"
							size="md"
							rightSection={<ArrowRightIcon size={16} weight="light" />}
							{...testId("portal-receipt-shared-record-button")}
						>
							<Trans id="participant.receipt.shared.record_own">
								Record your own
							</Trans>
						</Button>
					</Group>
				) : (
					<Group wrap="nowrap" gap="sm">
						{save}
					</Group>
				)}
			</Box>
		</div>
	);
};
