import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	Loader,
	Menu,
	Modal,
	Stack,
	Text,
	TextInput,
	UnstyledButton,
} from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import {
	ArrowLeftIcon,
	ArrowRightIcon,
	BookOpenIcon,
	BooksIcon,
	CheckIcon,
	ClockCounterClockwiseIcon,
	CopyIcon,
	DotsThreeIcon,
	FloppyDiskIcon,
	LinkIcon,
	LockSimpleIcon,
	PlusIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { useReportsV2 } from "@/features/report-v2/api";
import type { MapStorySummary } from "@/features/report-v2/contract/present-map.gen";
import { ENABLE_REPORT_V2 } from "@/features/report-v2/flag";
import { bff } from "@/lib/bff";
import { pilotPath } from "../api";
import { projectHref } from "../paths";
import { linkToSavedViews, type SavedViewsSession } from "../useSavedViews";
import { Tool } from "./Tools";
import classes from "./workspace.module.css";

type Props = { projectId: string; session: SavedViewsSession };

function Reports({ projectId }: { projectId: string }) {
	const { workspaceId } = useParams();
	const { i18n } = useLingui();
	const list = useReportsV2(projectId);
	const url = `${projectHref(projectId, workspaceId)}/report/map`;
	const reports = list.isError
		? []
		: (list.data?.reports.filter(
				(r) => r.status === "published" || r.status === "archived",
			) ?? []);
	return (
		<Stack gap="xs">
			<Group justify="space-between">
				<Text size="lg">{t`Report map`}</Text>
				<Button
					component={I18nLink}
					to={url}
					variant="subtle"
					color="gray"
					size="sm"
				>{t`Open report map`}</Button>
			</Group>
			{reports.map((r) => (
				<UnstyledButton
					key={r.id}
					component={I18nLink}
					to={`${url}?version=${r.id}`}
					className={classes.prompt}
				>
					<BookOpenIcon aria-hidden size={18} />
					<Stack component="span" gap={2}>
						<Text component="span">
							{r.status === "published"
								? t`Published report`
								: t`Archived report`}
						</Text>
						<Text size="sm" component="span" c="dimmed">
							{r.date_created
								? i18n.date(new Date(r.date_created), {
										dateStyle: "medium",
										timeStyle: "short",
									})
								: t`Version ${r.id}`}
						</Text>
					</Stack>
					<ArrowRightIcon aria-hidden size={18} />
				</UnstyledButton>
			))}
		</Stack>
	);
}

export function Library({
	projectId,
	session,
	history,
	back,
}: Props & {
	history: string | null;
	back: () => void;
}) {
	const { i18n } = useLingui();
	const { workspaceId } = useParams();
	const list = useQuery({
		gcTime: 0,
		queryFn: ({ signal }) =>
			bff.get<MapStorySummary[]>(
				`${pilotPath(projectId)}/stories${history ? `/${history}/versions` : ""}`,
				undefined,
				{ cache: "no-store", signal },
			),
		queryKey: ["project", projectId, "map-pilot", "stories", history],
		retry: false,
	});
	const formatter = new Intl.DateTimeFormat(i18n.locale, {
		dateStyle: "medium",
		timeStyle: "short",
	});
	return (
		<Stack gap="md">
			<Group gap="xs" justify="space-between">
				<Button
					color="gray"
					size="sm"
					variant="subtle"
					className="app-flush"
					onClick={back}
					leftSection={<ArrowLeftIcon aria-hidden size={16} />}
				>
					<Trans>Back to views</Trans>
				</Button>
				{!history && (
					<Button
						color="gray"
						size="sm"
						variant="subtle"
						leftSection={<PlusIcon aria-hidden size={16} />}
						onClick={() => session.open(null)}
					>
						<Trans>New sequence</Trans>
					</Button>
				)}
			</Group>
			<Stack gap="xs">
				<Text size="lg">{history ? t`Version history` : t`Saved views`}</Text>
				{list.isPending ? (
					<Loader size="sm" />
				) : list.isError ? (
					<Stack gap="xs">
						<Text role="alert" size="sm">
							<Trans>Could not load views.</Trans>
						</Text>
						<Button size="sm" color="gray" onClick={() => void list.refetch()}>
							<Trans>Try again</Trans>
						</Button>
					</Stack>
				) : list.data.length === 0 ? (
					<Text size="sm" c="dimmed">
						<Trans>Save views to open them here with your project team.</Trans>
					</Text>
				) : (
					list.data.map((entry) => {
						const { version, stepCount } = entry;
						const active =
							session.saved?.id === entry.id &&
							session.saved.version === version;
						return (
							<UnstyledButton
								key={`${entry.id}-${version}`}
								aria-current={active || undefined}
								className={classes.prompt}
								onClick={() => (active ? back() : session.open(entry))}
							>
								{history ? (
									<ClockCounterClockwiseIcon aria-hidden size={18} />
								) : (
									<BookOpenIcon aria-hidden size={18} />
								)}
								<Stack component="span" gap={2}>
									<Text component="span" size="md" dir="auto">
										{entry.title}
									</Text>
									<Text component="span" size="sm" c="dimmed">
										<Trans>Version {version}</Trans> ·{" "}
										<Plural value={stepCount} one="# view" other="# views" />
									</Text>
									<Text
										component="time"
										dateTime={entry.createdAt}
										size="xs"
										c="dimmed"
									>
										{formatter.format(new Date(entry.createdAt))}
									</Text>
								</Stack>
								{active ? (
									<CheckIcon aria-hidden size={18} />
								) : (
									<ArrowRightIcon aria-hidden size={18} />
								)}
							</UnstyledButton>
						);
					})
				)}
			</Stack>
			{!history && ENABLE_REPORT_V2 && <Reports projectId={projectId} />}
			{!history && (
				<Button
					component={I18nLink}
					to={`${projectHref(projectId, workspaceId)}/report`}
					variant="subtle"
					color="gray"
					size="sm"
					className="app-flush"
					w="fit-content"
				>
					<Trans>Previous reports</Trans>
				</Button>
			)}
		</Stack>
	);
}

export function SavedViewActions({
	session,
	library,
}: {
	session: SavedViewsSession;
	library: (id: string | null) => void;
}) {
	const { story, saved, dirty, failure, save, saving, dismiss } = session;
	const [modal, setModal] = useState<"save" | "copy" | null>(null);
	const [title, setTitle] = useState("");
	const link = useClipboard({ timeout: 2200 });
	const start = (action: "save" | "copy") => {
		dismiss();
		setTitle(saved?.title ?? "");
		setModal(action);
	};
	const close = () => {
		if (!saving) {
			setModal(null);
			dismiss();
		}
	};
	const version = saved?.version;
	const copy = modal === "copy";
	const next =
		saved && !copy ? t`Save version ${saved.version + 1}` : t`Save views`;
	const url = saved
		? new URL(
				linkToSavedViews(
					saved,
					story.steps.findIndex((s) => s.chapter.id === story.activeId),
				),
				window.location.href,
			).href
		: null;
	return (
		<Stack gap="xs">
			{saved && (
				<Text dir="auto" size="lg">
					{saved.title}
				</Text>
			)}
			<Group gap={4} justify="space-between">
				<Button
					className="app-flush"
					size="sm"
					variant="subtle"
					color="gray"
					leftSection={<BooksIcon aria-hidden size={17} />}
					onClick={() => library(null)}
				>
					<Trans>Library</Trans>
				</Button>
				<Group gap={0}>
					{url && !dirty && (
						<Tool
							icon={link.copied ? CheckIcon : LinkIcon}
							label={
								link.copied ? t`Link copied` : t`Copy private link to this view`
							}
							action={() => link.copy(url)}
						/>
					)}
					{story.steps.length > 0 && dirty && (
						<Button
							size="sm"
							leftSection={<FloppyDiskIcon aria-hidden size={16} />}
							onClick={() => start("save")}
						>
							<Trans>Save</Trans>
						</Button>
					)}
					{(saved || story.steps.length > 0) && (
						<Menu position="bottom-end">
							<Menu.Target>
								<Button
									color="gray"
									variant="subtle"
									size="xs"
									aria-label={t`View options`}
								>
									<DotsThreeIcon aria-hidden size={20} />
								</Button>
							</Menu.Target>
							<Menu.Dropdown>
								{saved && (
									<Menu.Item
										leftSection={
											<ClockCounterClockwiseIcon aria-hidden size={16} />
										}
										onClick={() => library(saved.id)}
									>
										<Trans>Version history</Trans>
									</Menu.Item>
								)}
								{saved && !dirty && (
									<Menu.Item
										leftSection={<FloppyDiskIcon aria-hidden size={16} />}
										onClick={() => start("save")}
									>
										<Trans>Rename sequence</Trans>
									</Menu.Item>
								)}
								{saved && (
									<Menu.Item
										leftSection={<CopyIcon aria-hidden size={16} />}
										disabled={!story.steps.length}
										onClick={() => start("copy")}
									>
										<Trans>Save a copy</Trans>
									</Menu.Item>
								)}
								<Menu.Item
									leftSection={<PlusIcon aria-hidden size={16} />}
									onClick={() => session.open(null)}
								>
									<Trans>New sequence</Trans>
								</Menu.Item>
							</Menu.Dropdown>
						</Menu>
					)}
				</Group>
			</Group>
			{(saved || dirty) && (
				<Text role="status" c="dimmed" size="xs">
					{dirty ? (
						<Trans>Unsaved changes</Trans>
					) : link.copied ? (
						<Trans>Private link copied</Trans>
					) : (
						<Trans>Version {version} · Project team only</Trans>
					)}
				</Text>
			)}
			{link.error && !dirty && url && (
				<TextInput
					label={t`Private link`}
					readOnly
					value={url}
					onFocus={(e) => e.currentTarget.select()}
				/>
			)}
			<Modal
				opened={!!modal}
				onClose={close}
				title={copy ? t`Save a copy` : next}
				centered
			>
				<form
					className="ph-no-capture"
					onSubmit={async (e) => {
						e.preventDefault();
						if (title.trim() && (await save(title, copy))) setModal(null);
					}}
				>
					<Stack gap="md">
						<TextInput
							label={t`Sequence name`}
							data-autofocus
							value={title}
							onChange={(e) => setTitle(e.currentTarget.value)}
							maxLength={160}
							required
						/>
						<Group wrap="nowrap" gap="xs" align="flex-start">
							<LockSimpleIcon aria-hidden size={18} style={{ flexShrink: 0 }} />
							<Text size="sm">
								<Trans>
									Only your project team can open these views. Speaker notes
									stay out of presentations and reports.
								</Trans>
							</Text>
						</Group>
						{failure && (
							<Text role="alert" size="sm">
								{failure === "conflict" ? (
									<Trans>
										A newer version exists. Save your changes as a copy or open
										the latest version in the library.
									</Trans>
								) : failure === "changed" ? (
									<Trans>
										A source changed. Replace or remove the affected view before
										saving.
									</Trans>
								) : (
									<Trans>
										Could not save your views. Your changes are still here.
									</Trans>
								)}
							</Text>
						)}
						<Group gap="sm">
							{failure === "conflict" ? (
								<Button
									type="button"
									onClick={() => {
										dismiss();
										setModal("copy");
									}}
								>
									<Trans>Save a copy</Trans>
								</Button>
							) : (
								<Button
									type="submit"
									disabled={
										!title.trim() ||
										(!copy && !dirty && title.trim() === saved?.title)
									}
									loading={saving}
								>
									{next}
								</Button>
							)}
							<Button
								type="button"
								variant="subtle"
								color="gray"
								disabled={saving}
								onClick={close}
							>
								<Trans>Cancel</Trans>
							</Button>
						</Group>
					</Stack>
				</form>
			</Modal>
		</Stack>
	);
}
