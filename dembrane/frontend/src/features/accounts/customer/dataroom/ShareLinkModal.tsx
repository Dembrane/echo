import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	CopyButton,
	Group,
	Modal,
	SegmentedControl,
	Stack,
	Switch,
	Text,
	TextInput,
} from "@mantine/core";
import { CopyIcon, TrashIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
	createResourceShareLink,
	type DataRoomResource,
	listResourceShareLinks,
	type ResourceLocale,
	revokeResourceShareLink,
	type ShareLink,
	shareLinkUrl,
} from "./api";
import { formatDate } from "./personas";

const linkUrl = (link: ShareLink) =>
	link.token ? shareLinkUrl(link.token) : (link.url ?? "");

export function ShareLinkModal({
	orgId,
	resource,
	locale,
	onClose,
}: {
	orgId: string;
	resource: DataRoomResource | null;
	locale: ResourceLocale;
	onClose: () => void;
}) {
	return (
		<Modal
			opened={resource !== null}
			onClose={onClose}
			title={t`Share a read-only link`}
			size="lg"
		>
			{resource && (
				<ShareLinkBody
					key={resource.id}
					orgId={orgId}
					resource={resource}
					locale={locale}
				/>
			)}
		</Modal>
	);
}

function ShareLinkBody({
	orgId,
	resource,
	locale,
}: {
	orgId: string;
	resource: DataRoomResource;
	locale: ResourceLocale;
}) {
	const queryClient = useQueryClient();
	const [recipient, setRecipient] = useState("");
	const [days, setDays] = useState("30");
	const [pinVersion, setPinVersion] = useState(true);
	const [created, setCreated] = useState<ShareLink | null>(null);
	const linksKey = ["accounts", "data-room", orgId, "share-links"] as const;

	const links = useQuery({
		queryFn: () => listResourceShareLinks(orgId),
		queryKey: linksKey,
	});
	const create = useMutation({
		mutationFn: () =>
			createResourceShareLink(orgId, {
				expires_in_days: Number(days),
				locale,
				pin_current_version: pinVersion,
				recipient_hint_email: recipient.trim() || undefined,
				resource_id: resource.id,
			}),
		onSuccess: (res) => {
			setCreated(res.share_link);
			void queryClient.invalidateQueries({ queryKey: linksKey });
		},
	});
	const revoke = useMutation({
		mutationFn: (id: string) => revokeResourceShareLink(orgId, id),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: linksKey }),
	});

	const active = (links.data?.share_links ?? []).filter(
		(l) => !l.revoked_at && (!l.resource_id || l.resource_id === resource.id),
	);

	return (
		<Stack gap="lg">
			<Text size="sm" c="dimmed">
				<Trans>
					Anyone with the link can read {resource.title} without signing in. You
					can see how often it was opened and revoke it at any time.
				</Trans>
			</Text>

			{created ? (
				<Stack gap="xs" data-testid="share-link-created">
					<Text size="sm">
						<Trans>Your link is ready</Trans>
					</Text>
					<Group gap="xs" wrap="nowrap">
						<TextInput
							readOnly
							value={linkUrl(created)}
							style={{ flex: 1 }}
							aria-label={t`Share link`}
							onFocus={(e) => e.currentTarget.select()}
						/>
						<CopyButton value={linkUrl(created)}>
							{({ copied, copy }) => (
								<Button
									variant="filled"
									onClick={copy}
									leftSection={<CopyIcon size={16} weight="light" />}
								>
									{copied ? t`Link copied` : t`Copy link`}
								</Button>
							)}
						</CopyButton>
					</Group>
					{created.expires_at && (
						<Text size="xs" c="dimmed">
							<Trans>Works until {formatDate(created.expires_at)}</Trans>
						</Text>
					)}
					<Group>
						<Button variant="subtle" size="xs" onClick={() => setCreated(null)}>
							<Trans>Make another link</Trans>
						</Button>
					</Group>
				</Stack>
			) : (
				<Stack gap="md">
					<TextInput
						type="email"
						label={t`Who is it for? (optional)`}
						placeholder="name@organisation.nl"
						value={recipient}
						onChange={(e) => setRecipient(e.currentTarget.value)}
					/>
					<Stack gap={4}>
						<Text size="sm">
							<Trans>Link works for</Trans>
						</Text>
						<SegmentedControl
							value={days}
							onChange={setDays}
							data={[
								{ label: t`7 days`, value: "7" },
								{ label: t`30 days`, value: "30" },
								{ label: t`90 days`, value: "90" },
							]}
						/>
					</Stack>
					<Switch
						checked={pinVersion}
						onChange={(e) => setPinVersion(e.currentTarget.checked)}
						label={t`Keep this version, even when a newer one is published`}
					/>
					{create.isError && (
						<Alert color="red">
							<Trans>The link could not be made. Try again in a moment.</Trans>
						</Alert>
					)}
					<Group>
						<Button
							variant="filled"
							loading={create.isPending}
							onClick={() => create.mutate()}
						>
							<Trans>Create link</Trans>
						</Button>
					</Group>
				</Stack>
			)}

			{active.length > 0 && (
				<Stack gap={0}>
					<Text size="sm" pb="xs">
						<Trans>Active links</Trans>
					</Text>
					{active.map((link) => (
						<Group
							key={link.id}
							justify="space-between"
							py="xs"
							wrap="nowrap"
							style={{ borderTop: "var(--app-stroke) solid var(--app-quiet)" }}
						>
							<Stack gap="xs" style={{ minWidth: 0 }}>
								<Text size="sm" truncate>
									{link.recipient_hint_email || t`Anyone with the link`}
								</Text>
								<Text size="xs" c="dimmed">
									{[
										t`${link.view_count ?? 0} views`,
										link.expires_at
											? t`until ${formatDate(link.expires_at)}`
											: null,
									]
										.filter(Boolean)
										.join(" · ")}
								</Text>
							</Stack>
							<Button
								size="xs"
								variant="subtle"
								color="red"
								loading={revoke.isPending && revoke.variables === link.id}
								onClick={() => revoke.mutate(link.id)}
								leftSection={<TrashIcon size={16} weight="light" />}
							>
								<Trans>Revoke</Trans>
							</Button>
						</Group>
					))}
				</Stack>
			)}
		</Stack>
	);
}
