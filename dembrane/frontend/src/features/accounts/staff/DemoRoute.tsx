import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Plural, Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Button,
	Container,
	Group,
	Loader,
	Paper,
	Spoiler,
	Stack,
	Switch,
	Text,
	ThemeIcon,
	Title,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import {
	ArrowLeftIcon,
	CheckIcon,
	CircleIcon,
	WarningIcon,
} from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import { call } from "../api/client";
import { accountKeys } from "../api/hooks";
import type { DemoStatusT } from "../contract/contract.gen";
import { formatDateTime } from "../format";
import { AccountsI18n } from "../i18n";
import { Whole } from "../ui";
import { StaffOnly } from "./AccountCardRoute";

type Step = DemoStatusT["steps"][number];

/**
 * Staff: a demo being built, then its draft and the one decision left, Publish. A
 * published demo can go back to a draft. Polls while it is queued or running; a failed
 * step shows why and retries from itself.
 */
export const DemoRoute = () => (
	<AccountsI18n>
		<StaffOnly>
			<Demo />
		</StaffOnly>
	</AccountsI18n>
);

const stepLabel = (name: Step["name"]): string =>
	({
		author: t`Corpus`,
		extract: t`Extraction`,
		fetch: t`Website`,
		research: t`Research`,
		review: t`Draft ready`,
		seed: t`Seeding`,
	})[name];

export const demoKey = (id: string) => ["accounts", "demo", id] as const;

/** The dashboard page that shows a demo's deck to staff before it is public. */
export const demoDraftPath = (demoId: string, language: string) =>
	`/staff/accounts/demos/${demoId}/draft/${language}`;

function Demo() {
	const { write: canEdit } = useStaffGrant("staff:accounts");
	const { demoId } = useParams<{ demoId: string }>();
	const queryClient = useQueryClient();
	const { i18n } = useLingui();
	const [busy, setBusy] = useState<"retry" | "publish" | "unpublish" | null>(
		null,
	);
	const [error, setError] = useState<unknown>(null);
	const { data: demo, isLoading } = useQuery({
		enabled: Boolean(demoId),
		queryFn: () => call("demoStatus", { params: { demoId: demoId as string } }),
		queryKey: demoKey(demoId ?? ""),
		refetchInterval: (q) =>
			q.state.data?.status === "running" || q.state.data?.status === "queued"
				? 1500
				: false,
	});
	useDocumentTitle(
		demo ? `${demo.organisation_name} | ${t`Demo`}` : t`Demo | dembrane`,
	);

	const act = async (
		what: "retry" | "publish" | "unpublish",
		signIn?: boolean,
	) => {
		if (!demoId) return;
		setBusy(what);
		setError(null);
		try {
			const next =
				what === "publish"
					? await call("publishDemo", {
							body: { sign_in: signIn },
							params: { demoId },
						})
					: await call(what === "retry" ? "retryDemo" : "unpublishDemo", {
							params: { demoId },
						});
			queryClient.setQueryData(demoKey(demoId), next);
			await queryClient.invalidateQueries({ queryKey: accountKeys.all });
		} catch (e) {
			setError(e);
		} finally {
			setBusy(null);
		}
	};

	if (isLoading || !demo) return <Loader m="xl" size="sm" />;

	return (
		<Container size="sm" px={{ base: "md", sm: "lg" }} py="xl">
			<Stack gap="lg" data-testid="demo-screen" data-status={demo.status}>
				<Stack gap={4}>
					<Anchor
						component={I18nLink}
						to="/staff/accounts"
						size="sm"
						c="dimmed"
					>
						<Group gap={4}>
							<ArrowLeftIcon size={14} />
							<Trans>Accounts</Trans>
						</Group>
					</Anchor>
					<Title order={3}>{demo.organisation_name}</Title>
					{demo.existing_organisation && (
						<Placement organisation={demo.existing_organisation} />
					)}
					<Text size="sm" c="dimmed">
						{demo.status === "published" ? (
							<Trans>
								Published {formatDateTime(demo.published_at, i18n.locale)}.
							</Trans>
						) : !canEdit && demo.status === "draft" ? (
							<Trans>Draft</Trans>
						) : !canEdit && demo.status === "failed" ? (
							<Trans>Failed</Trans>
						) : demo.status === "draft" ? (
							<Trans>The draft is ready. Check it, then publish.</Trans>
						) : demo.status === "failed" ? (
							<Trans>A step failed. Retry it once the cause is fixed.</Trans>
						) : (
							<Trans>Building the demo. This page follows along.</Trans>
						)}
					</Text>
				</Stack>

				<Paper withBorder radius="md" p="sm">
					<Stack gap={10}>
						{demo.steps.map((step) => (
							<StepRow
								key={step.name}
								step={step}
								busy={busy === "retry"}
								onRetry={canEdit ? () => act("retry") : undefined}
							/>
						))}
					</Stack>
				</Paper>

				{(demo.status === "draft" || demo.status === "published") && (
					<Draft
						canEdit={canEdit}
						demo={demo}
						busy={busy === "retry" ? null : busy}
						onPublish={(signIn) => act("publish", signIn)}
						onUnpublish={() => act("unpublish")}
					/>
				)}
				{/* Under Publish: why a publish, unpublish or retry was refused, in the screen's
				    language. */}
				{error != null && <ErrorNotice error={error} />}
			</Stack>
		</Container>
	);
}

/**
 * Where a demo placed in an organisation the contact already works in lives. The name is
 * plain text: "The account" below is the way to its card.
 */
function Placement({ organisation }: { organisation: { name: string } }) {
	const name = organisation.name;
	return (
		<Text size="sm" c="dimmed" data-testid="demo-existing-organisation">
			<Trans>A workspace in {name}.</Trans>
		</Text>
	);
}

function StepRow({
	step,
	busy,
	onRetry,
}: {
	step: Step;
	busy: boolean;
	onRetry: (() => void) | undefined;
}) {
	return (
		<Stack
			gap={4}
			data-testid={`demo-step-${step.name}`}
			data-status={step.status}
		>
			<Group gap="sm" wrap="nowrap">
				{step.status === "done" ? (
					<ThemeIcon size={22} radius="xl" color="green" variant="light">
						<CheckIcon size={13} />
					</ThemeIcon>
				) : step.status === "running" ? (
					<ThemeIcon size={22} radius="xl" color="blue" variant="light">
						<Loader size={12} />
					</ThemeIcon>
				) : step.status === "failed" ? (
					<ThemeIcon size={22} radius="xl" color="red" variant="light">
						<WarningIcon size={13} />
					</ThemeIcon>
				) : (
					<ThemeIcon size={22} radius="xl" color="gray" variant="light">
						<CircleIcon size={10} />
					</ThemeIcon>
				)}
				<Text
					size="sm"
					c={step.status === "pending" ? "dimmed" : undefined}
					style={{ flex: 1 }}
				>
					{stepLabel(step.name)}
				</Text>
				{onRetry && step.status === "failed" && (
					<Button
						size="compact-xs"
						variant="light"
						color="red"
						loading={busy}
						onClick={onRetry}
						data-testid="demo-retry"
					>
						<Trans>Retry</Trans>
					</Button>
				)}
			</Group>
			{step.status === "failed" && step.error && (
				<Text size="xs" c="var(--app-danger)" pl={34}>
					{step.error}
				</Text>
			)}
		</Stack>
	);
}

function Draft({
	canEdit,
	demo,
	busy,
	onPublish,
	onUnpublish,
}: {
	canEdit: boolean;
	demo: DemoStatusT;
	busy: "publish" | "unpublish" | null;
	onPublish: (signIn: boolean) => void;
	onUnpublish: () => void;
}) {
	const [signIn, setSignIn] = useState(demo.sign_in);
	const published = demo.status === "published";
	// In an organisation the contact already works in, publishing with the email on adds
	// them to the demo's workspace and emails them the link; there is no sign-in invitation.
	const inOrganisation = demo.existing_organisation !== null;
	const email = <Whole>{demo.contact_email}</Whole>;
	return (
		<Stack gap="md" data-testid="demo-draft">
			<Stack gap={6}>
				{!published &&
					demo.links.projects.map((p) => (
						<Anchor
							key={p.language}
							component={I18nLink}
							to={demoDraftPath(demo.id, p.language)}
							target="_blank"
							size="sm"
							data-testid="demo-open-draft"
						>
							<Trans>Open the draft ({p.language.toUpperCase()})</Trans>
						</Anchor>
					))}
				{demo.links.public.map((l) => (
					<Group key={l.url} gap="xs">
						<Anchor
							href={l.url}
							target="_blank"
							rel="noreferrer"
							size="sm"
							data-testid="demo-public-link"
						>
							<Trans>Public demo ({l.language.toUpperCase()})</Trans>
						</Anchor>
						<Text size="xs" c="dimmed">
							{l.live ? (
								<Trans>live</Trans>
							) : (
								<Trans>not live until you publish</Trans>
							)}
						</Text>
					</Group>
				))}
				{demo.links.projects.map((p) => (
					<Anchor
						key={p.project_id}
						href={p.url}
						target="_blank"
						rel="noreferrer"
						size="sm"
						data-testid="demo-project-link"
					>
						<Trans>Project in the dashboard ({p.language.toUpperCase()})</Trans>
					</Anchor>
				))}
				{demo.org_id && (
					<Anchor
						component={I18nLink}
						to={`/staff/accounts/${demo.org_id}`}
						size="sm"
					>
						<Trans>The account</Trans>
					</Anchor>
				)}
				{demo.conversations != null && (
					<Text size="xs" c="dimmed">
						<Plural
							value={demo.conversations}
							one="# fictional conversation authored."
							other="# fictional conversations authored."
						/>
					</Text>
				)}
			</Stack>
			{demo.research && (
				<Paper withBorder radius="md" p="sm">
					<Text size="sm" mb={4}>
						<Trans>Research</Trans>
					</Text>
					<Spoiler
						maxHeight={90}
						showLabel={t`Show all`}
						hideLabel={t`Show less`}
					>
						<Text size="xs" style={{ whiteSpace: "pre-wrap" }}>
							{demo.research}
						</Text>
					</Spoiler>
				</Paper>
			)}
			{published ? (
				<Stack gap="xs">
					<Alert color="green" variant="light" data-testid="demo-published">
						{demo.invited_at && inOrganisation ? (
							<Trans>Published. The link was emailed to {email}.</Trans>
						) : demo.invited_at ? (
							<Trans>
								Published. {demo.contact_email} has the sign-in invitation.
							</Trans>
						) : (
							<Trans>
								Published. No email went out; share the demo link yourself.
							</Trans>
						)}
					</Alert>
					{canEdit && (
						<Group gap="xs">
							<Button
								variant="subtle"
								size="compact-sm"
								onClick={onUnpublish}
								loading={busy === "unpublish"}
								data-testid="demo-unpublish"
							>
								<Trans>Unpublish</Trans>
							</Button>
							<Text size="xs" c="dimmed">
								<Trans>
									Takes the public link down until you publish again.
								</Trans>
							</Text>
						</Group>
					)}
				</Stack>
			) : (
				canEdit && (
					<Stack gap="sm">
						{demo.invited_at && inOrganisation ? (
							<Text size="sm" data-testid="demo-already-invited">
								<Trans>
									{email} already has the email with the link to the demo.
									Publishing sends no new email.
								</Trans>
							</Text>
						) : demo.invited_at ? (
							<Text size="sm" data-testid="demo-already-invited">
								<Trans>
									{demo.contact_email} already has the sign-in invitation.
									Publishing sends no new email.
								</Trans>
							</Text>
						) : inOrganisation ? (
							<Switch
								checked={signIn}
								onChange={(e) => setSignIn(e.currentTarget.checked)}
								label={t`Email them the demo`}
								description={
									signIn ? (
										<Trans>
											Publishing adds {email} to the workspace and emails them
											the link.
										</Trans>
									) : (
										t`Publishing makes the demo live. No email goes out and they are not added.`
									)
								}
								data-testid="demo-publish-sign-in"
							/>
						) : (
							<Switch
								checked={signIn}
								onChange={(e) => setSignIn(e.currentTarget.checked)}
								label={t`Send the sign-in invitation`}
								description={
									signIn
										? t`Publishing emails ${demo.contact_email} a sign-in code.`
										: t`Publishing makes the demo live. No email goes out.`
								}
								data-testid="demo-publish-sign-in"
							/>
						)}
						<Group>
							<Button
								size="md"
								onClick={() => onPublish(signIn)}
								loading={busy === "publish"}
								data-testid="demo-publish"
							>
								<Trans>Publish</Trans>
							</Button>
						</Group>
					</Stack>
				)
			)}
		</Stack>
	);
}
