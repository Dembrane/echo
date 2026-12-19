import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Button, Group, Loader, Stack, Text, Title } from "@mantine/core";
import {
	ArrowLeftIcon,
	DownloadSimpleIcon,
	LockIcon,
	MicrophoneIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { type ComponentProps, type ComponentType, lazy, Suspense } from "react";
import { useLocation, useParams, useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { Markdown } from "@/components/common/Markdown";
import { toast } from "@/components/common/Toaster";
import { getSharedReceipt, type SharedReceiptItem } from "@/lib/api";
import { testId } from "@/lib/testUtils";
import { mapPath } from "@/portal/components/map/paths";
import {
	PopcornBody,
	VerifiedAt,
} from "@/portal/components/verify/ReceiptDetails";
import classes from "@/portal/components/verify/ReceiptSection.module.css";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";

export const ReadOnlyBadge = () => (
	<Group
		gap="sm"
		wrap="nowrap"
		align="flex-start"
		{...testId("portal-receipt-read-only")}
	>
		<LockIcon
			className="shrink-0 mt-0.5"
			size={16}
			weight="light"
			aria-hidden
		/>
		<Text size="sm" c="dimmed">
			<Trans>Read-only copy</Trans>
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
			return <Title order={2}>{item.text}</Title>;
		case "summary":
			return (
				<Stack gap="xs">
					<Text size="sm" c="dimmed">
						{item.label}
					</Text>
					<Markdown className="prose-md" content={item.text} />
				</Stack>
			);
		case "popcorn":
			return (
				<PopcornBody kind={item.kind} phrase={item.phrase} quote={item.quote} />
			);
	}
};

// Map code and strings stay out of the portal's first load: every piece is a lazy chunk.

// If the map chunk fails, the existing recording action still works.
const LazyMapEntryButton = lazy(() =>
	import("@/portal/components/map/MapEntry")
		.then((m) => ({ default: m.MapEntryButton }))
		.catch(() => ({ default: () => null })),
);
const LazyCreatePortalButton = lazy(() =>
	import("@/portal/components/map/MapEntry")
		.then((m) => ({ default: m.CreatePortalButton }))
		.catch(() => ({ default: () => null })),
);

/** "See the map", mounted lazily; nothing shows while its chunk loads. */
export const MapEntryButton = (
	props: ComponentProps<typeof LazyMapEntryButton>,
) => (
	<Suspense fallback={null}>
		<LazyMapEntryButton {...props} />
	</Suspense>
);

/** Only load the creation handoff when the invitation is enabled. */
export const CreatePortalButton = (
	props: ComponentProps<typeof LazyCreatePortalButton>,
) => (
	<Suspense fallback={null}>
		<LazyCreatePortalButton {...props} />
	</Suspense>
);

/** In place of a map whose chunk failed to load: the page's own message and a way back. */
const MapUnavailable = () => {
	const [, setParams] = useSearchParams();
	return (
		<Stack gap="md" className="px-4 py-8" {...testId("portal-map-unavailable")}>
			<Text size="lg">
				<Trans id="participant.receipt.shared.unavailable">
					This receipt is not available.
				</Trans>
			</Text>
			<Button
				variant="subtle"
				color="gray"
				size="md"
				className="app-flush self-start"
				leftSection={<ArrowLeftIcon size={16} weight="light" />}
				onClick={() =>
					setParams((prev) => {
						const next = new URLSearchParams(prev);
						next.delete("view");
						return next;
					})
				}
			>
				<Trans id="participant.finish.back">Back</Trans>
			</Button>
		</Stack>
	);
};

// A chunk that fails to load must not throw to the route's error page: on a poor network
// the receipt would be replaced by "something went wrong".
const PopcornMap = lazy<ComponentType<{ projectId: string; token: string }>>(
	() =>
		import("@/portal/components/map/PopcornMap")
			.then((m) => ({ default: m.PopcornMap }))
			.catch(() => ({ default: MapUnavailable })),
);

const pageLoader = (
	<Stack align="center" className="px-4 py-8">
		<Loader size="sm" />
	</Stack>
);

/**
 * The read-only receipt behind a share link (`/:projectId/receipt?k=<share token>`). It
 * changes nothing: no decision, edit or rewrite control, and no "Who took part".
 */
export const ParticipantSharedReceipt = () => {
	const { projectId } = useParams();
	const [params] = useSearchParams();
	const token = params.get("k") ?? "";
	const own = useLocation().state?.own === true;
	const project = useParticipantProjectById(projectId ?? "");
	// The map is a view of this route (?view=map), drawn with the same share token.
	const onMap = params.get("view") === "map" && token !== "" && !!projectId;
	const receipt = useQuery({
		enabled: token !== "" && !!projectId && !onMap,
		queryFn: () => getSharedReceipt(token, projectId ?? ""),
		queryKey: ["verify", "receipt-shared", projectId, token],
		// A room opening one link at once must not spend the read limit on tab focus.
		refetchOnWindowFocus: false,
		retry: false,
		staleTime: 60_000,
	});

	if (onMap)
		return (
			<Suspense fallback={pageLoader}>
				<PopcornMap projectId={projectId} token={token} />
			</Suspense>
		);

	if (token !== "" && receipt.isLoading) return pageLoader;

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
	const record =
		project.data?.is_conversation_allowed &&
		project.data?.portal_card_plan?.journey?.recordAnother !== false;
	const showMap = popcorns.length > 0 && view.map_enabled !== false;
	const heading =
		title?.block === "title"
			? title.text
			: project.data?.default_conversation_title?.trim() || t`Conversation`;
	const save = (
		<Button
			color="gray"
			size="lg"
			px="md"
			data-wrap
			className="shrink-0"
			leftSection={<DownloadSimpleIcon size={20} weight="light" />}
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
			className={`container mx-auto min-h-full max-w-2xl ${classes.page}`}
			{...testId("portal-receipt-shared")}
		>
			<Stack gap="lg" className="p-4 [overflow-wrap:anywhere]">
				<Stack gap="sm">
					<Title order={2}>{heading}</Title>
					<VerifiedAt at={view.checked_at} />
					<ReadOnlyBadge />
				</Stack>
				<Button.Group>
					{save}
					{record && (
						<Button
							component={I18nLink}
							variant="default"
							to={`/${projectId}/start`}
							color="gray"
							data-wrap
							size="lg"
							px="md"
							leftSection={<MicrophoneIcon size={20} aria-hidden />}
							{...testId("portal-receipt-shared-record-button")}
						>
							{own ? (
								<Trans id="participant.finish.record_another">
									Record another
								</Trans>
							) : (
								<Trans id="participant.receipt.shared.record_own">
									Record your own
								</Trans>
							)}
						</Button>
					)}
				</Button.Group>
				{view.items
					.filter((i) => i.block === "summary")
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
			{(showMap || project.data?.is_project_invite_enabled) && (
				<Box component="footer" className={classes.next}>
					{showMap ? (
						<MapEntryButton
							to={mapPath(projectId ?? "", token)}
							own={own}
							readOnly
						/>
					) : (
						<CreatePortalButton projectId={projectId ?? ""} token={token} />
					)}
				</Box>
			)}
		</div>
	);
};
