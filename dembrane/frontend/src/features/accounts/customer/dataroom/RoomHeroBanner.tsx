import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Box,
	Button,
	Grid,
	Group,
	Paper,
	SegmentedControl,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import {
	ArrowSquareOutIcon,
	CalendarBlankIcon,
	ChatCircleTextIcon,
	DownloadSimpleIcon,
	PhoneIcon,
} from "@phosphor-icons/react";
import { I18nLink } from "@/components/common/i18nLink";
import {
	buyerPackUrl,
	type DataRoom,
	type Persona,
	type ResourceLocale,
} from "./api";
import { formatDate, humanise, isDone, personaShortLabel } from "./personas";

/** Extracts up to two uppercase monogram characters, stripping parenthetical tags and punctuation. */
export function initials(name: string | null | undefined, email = ""): string {
	const extractWords = (raw: string) =>
		raw
			.replace(/\([^()]*\)/g, " ")
			.replace(/\[[^[\]]*\]/g, " ")
			.split(/[\s._-]+/)
			.map((part) => part.replace(/[^\p{L}\p{N}]/gu, ""))
			.filter(Boolean);

	const nameWords = name ? extractWords(name) : [];
	const words =
		nameWords.length > 0 ? nameWords : extractWords(email.split("@")[0] ?? "");
	if (words.length === 0) return "?";
	if (words.length === 1) {
		return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
	}
	const first = Array.from(words[0])[0] ?? "";
	const last = Array.from(words[words.length - 1])[0] ?? "";
	return `${first}${last}`.toUpperCase();
}

/** A square tile with someone's (or an organisation's) initials. */
export const Monogram = ({
	label,
	size = 48,
	tint = "var(--app-action-tint)",
	color = "var(--app-action)",
}: {
	label: string;
	size?: number;
	tint?: string;
	color?: string;
}) => (
	<Box
		aria-hidden
		style={{
			alignItems: "center",
			background: tint,
			color,
			display: "flex",
			flexShrink: 0,
			fontSize: size > 32 ? "var(--app-font-size-sm)" : 11,
			height: size,
			justifyContent: "center",
			width: size,
		}}
	>
		{label}
	</Box>
);

export function RoomHeroBanner({
	room,
	locale,
	onLocaleChange,
	persona,
	onAsk,
}: {
	room: DataRoom;
	locale: ResourceLocale;
	onLocaleChange: (locale: ResourceLocale) => void;
	persona: Persona;
	onAsk: () => void;
}) {
	const { org, config, tasks, compliance, shared_workspace: workspace } = room;
	const stepsDone = tasks.filter((task) => isDone(task.status)).length;
	const verified = compliance.filter((c) => isDone(c.status)).length;
	const meta = [
		org.stage ? humanise(org.stage) : null,
		org.valid_until ? t`Valid until ${formatDate(org.valid_until)}` : null,
		tasks.length > 0 ? t`${stepsDone} of ${tasks.length} steps` : null,
		config.show_compliance_strip && compliance.length > 0
			? t`${verified} of ${compliance.length} verified`
			: null,
	].filter(Boolean);
	const packLabel =
		persona === "all"
			? t`Download buyer pack`
			: t`Download buyer pack for ${personaShortLabel(persona)}`;

	return (
		<Box
			component="header"
			style={{
				borderBottom: "var(--app-stroke) solid var(--app-quiet)",
				borderTop: "var(--app-stroke) solid var(--app-quiet)",
			}}
		>
			<Group
				justify="space-between"
				py="sm"
				gap="md"
				style={{ borderBottom: "var(--app-stroke) solid var(--app-quiet)" }}
			>
				<Group gap="sm" wrap="nowrap">
					<Text size="sm">dembrane</Text>
					<Text size="sm" c="dimmed">
						×
					</Text>
					<Monogram
						label={initials(org.name)}
						size={28}
						tint="var(--app-quiet)"
						color="var(--app-text)"
					/>
					<Text size="sm">{org.name}</Text>
				</Group>
				<SegmentedControl
					size="xs"
					value={locale}
					onChange={(value) => onLocaleChange(value === "nl" ? "nl" : "en")}
					data={[
						{ label: "EN", value: "en" },
						{ label: "NL", value: "nl" },
					]}
					aria-label={t`Document language`}
				/>
			</Group>

			<Grid gutter="xl" py="xl">
				<Grid.Col span={{ base: 12, lg: 8 }}>
					<Stack gap="md">
						<Title order={2}>dembrane × {org.name}</Title>
						{(config.headline || org.deal_name) && (
							<Text size="lg" c="dimmed">
								{config.headline || org.deal_name}
							</Text>
						)}
						<Text maw="60ch">
							{config.welcome_note || (
								<Trans>
									Everything your team needs to review privacy, security and
									contract terms together, in one place.
								</Trans>
							)}
						</Text>
						{meta.length > 0 && (
							<Text size="sm" c="dimmed" data-testid="room-meta">
								{meta.join(" · ")}
							</Text>
						)}
						<Group gap="sm" mt="xs">
							{workspace.provisioned && workspace.workspace_id && (
								<Button
									variant="filled"
									component={I18nLink}
									to={`/w/${workspace.workspace_id}`}
									rightSection={<ArrowSquareOutIcon size={16} weight="light" />}
								>
									<Trans>Open live workspace</Trans>
								</Button>
							)}
							<Button
								component="a"
								href={buyerPackUrl(org.id, persona, locale)}
								target="_blank"
								rel="noopener noreferrer"
								leftSection={<DownloadSimpleIcon size={16} weight="light" />}
							>
								{packLabel}
							</Button>
						</Group>
					</Stack>
				</Grid.Col>
				<Grid.Col span={{ base: 12, lg: 4 }}>
					<AccountOwnerCard room={room} onAsk={onAsk} />
				</Grid.Col>
			</Grid>
		</Box>
	);
}

/** Builds a pre-filled cal.com booking URL for the signed-in buyer, returning null for invalid or non-HTTPS URLs. */
export function buildPrefilledBookingUrl(
	bookingUrl: string | null | undefined,
	viewer: { name: string; email: string },
	orgName: string,
): string | null {
	const raw = bookingUrl?.trim();
	if (!raw) return null;
	try {
		const parsed = new URL(raw);
		if (parsed.protocol !== "https:" || parsed.hostname.length === 0) {
			return null;
		}
		const viewerName = viewer.name.trim();
		const viewerEmail = viewer.email.trim();
		if (viewerName) parsed.searchParams.set("name", viewerName);
		if (viewerEmail) parsed.searchParams.set("email", viewerEmail);
		parsed.searchParams.set("notes", `dembrane sales data room: ${orgName}`);
		return parsed.toString();
	} catch {
		return null;
	}
}

function AccountOwnerCard({
	room,
	onAsk,
}: {
	room: DataRoom;
	onAsk: () => void;
}) {
	const {
		account_lead_bio: bio,
		account_lead_email: email,
		account_lead_name: name,
		account_lead_phone: phone,
		account_lead_title: title,
		booking_url,
	} = room.config;
	const trimmedPhone = phone?.trim() || null;
	const trimmedBio = bio?.trim() || null;
	const prefilledBookingUrl = buildPrefilledBookingUrl(
		booking_url,
		room.viewer,
		room.org.name,
	);

	return (
		<Paper p="md" bg="var(--app-surface)" data-testid="account-owner-card">
			<Stack gap="md">
				<Group gap="sm" wrap="nowrap" align="flex-start">
					<Monogram label={initials(name, email)} />
					<Stack gap={4} style={{ minWidth: 0 }}>
						<Text>{name}</Text>
						<Text size="xs" c="dimmed">
							{title?.trim() || <Trans>Account lead</Trans>}
						</Text>
						<Anchor
							href={`mailto:${email}`}
							size="sm"
							style={{
								alignItems: "center",
								display: "inline-flex",
								minHeight: 36,
								overflowWrap: "anywhere",
							}}
						>
							{email}
						</Anchor>
						{trimmedPhone && (
							<Anchor
								href={`tel:${trimmedPhone.replace(/[^\d+]/g, "")}`}
								size="sm"
								data-testid="account-owner-phone"
								style={{
									alignItems: "center",
									display: "inline-flex",
									minHeight: 36,
								}}
							>
								<Group gap={4} wrap="nowrap">
									<PhoneIcon
										size={16}
										weight="light"
										style={{ flexShrink: 0 }}
									/>
									<span style={{ whiteSpace: "nowrap" }}>{trimmedPhone}</span>
								</Group>
							</Anchor>
						)}
					</Stack>
				</Group>
				{trimmedBio && (
					<Text size="xs" c="dimmed" data-testid="account-owner-bio">
						{trimmedBio}
					</Text>
				)}
				<Stack gap="xs">
					{prefilledBookingUrl && (
						<Button
							fullWidth
							size="sm"
							variant="filled"
							component="a"
							href={prefilledBookingUrl}
							target="_blank"
							rel="noopener noreferrer"
							leftSection={<CalendarBlankIcon size={16} weight="light" />}
						>
							<Trans>Book a call</Trans>
						</Button>
					)}
					<Button
						fullWidth
						size="sm"
						variant={prefilledBookingUrl ? "outline" : "filled"}
						onClick={onAsk}
						leftSection={<ChatCircleTextIcon size={16} weight="light" />}
					>
						<Trans>Ask a question</Trans>
					</Button>
				</Stack>
			</Stack>
		</Paper>
	);
}
