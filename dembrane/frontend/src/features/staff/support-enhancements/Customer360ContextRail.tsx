import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Badge,
	Box,
	Button,
	Group,
	Loader,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import {
	ArrowSquareOut,
	Buildings,
	Certificate,
	ThumbsDown,
	Ticket,
	User,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { type CustomerCardPerson, useCustomerCard } from "./api";

export interface Customer360ContextRailProps {
	ticketId: string;
	extraSlot?: ReactNode;
}

function isCertified(person: CustomerCardPerson): boolean {
	if (person.certified === true || person.trained === true) return true;
	const status = person.certification_status?.toLowerCase();
	return status === "certified" || status === "trained";
}

function formatSnippetDate(iso: string | null | undefined): string {
	if (!iso) return "";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	return date.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
}

export function Customer360ContextRail({
	ticketId,
	extraSlot,
}: Customer360ContextRailProps) {
	const cardQuery = useCustomerCard(ticketId);
	const card = cardQuery.data;

	if (cardQuery.isLoading) {
		return (
			<Box
				p="md"
				data-testid="customer-360-rail-loading"
				style={{ borderLeft: "1px solid var(--border-subtle)" }}
			>
				<Group gap="xs">
					<Loader size="xs" />
					<Text size="xs" c="dimmed">
						<Trans>Loading customer context...</Trans>
					</Text>
				</Group>
			</Box>
		);
	}

	if (cardQuery.isError || !card) {
		return (
			<Box
				p="md"
				data-testid="customer-360-rail-error"
				style={{ borderLeft: "1px solid var(--border-subtle)" }}
			>
				<Stack gap="xs">
					<Text size="xs" c="dimmed">
						<Trans>Could not load customer context.</Trans>
					</Text>
					<Group gap="xs" justify="flex-start">
						<Button
							size="xs"
							variant="default"
							onClick={() => void cardQuery.refetch()}
						>
							<Trans>Try again</Trans>
						</Button>
					</Group>
				</Stack>
			</Box>
		);
	}

	const { person, organisation, tickets, recent_negative_feedback } = card;
	const orgTier = organisation?.tier ?? organisation?.plan ?? null;
	const certified = person ? isCertified(person) : false;

	return (
		<Box
			p="md"
			data-testid="customer-360-rail"
			style={{ borderLeft: "1px solid var(--border-subtle)" }}
		>
			<Stack gap="md">
				<Stack gap="xs" data-testid="customer-360-person">
					<Group gap="xs" align="center" justify="space-between" wrap="nowrap">
						<Group gap={4} align="center" wrap="nowrap">
							<User size={16} weight="light" aria-hidden="true" />
							<Title order={5}>
								<Trans>Person</Trans>
							</Title>
						</Group>
						{person && (
							<Badge
								size="xs"
								variant="outline"
								color={certified ? "green" : "gray"}
								data-testid="customer-360-certification"
							>
								<Group gap={4} wrap="nowrap" component="span">
									{certified && (
										<Certificate size={16} weight="light" aria-hidden="true" />
									)}
									<Text span size="xs" inherit>
										{certified ? (
											<Trans>Certified</Trans>
										) : (
											<Trans>Not trained</Trans>
										)}
									</Text>
								</Group>
							</Badge>
						)}
					</Group>

					{person ? (
						<Stack gap={4}>
							<Text size="sm">
								<b>{person.name || person.email || t`Unknown person`}</b>
							</Text>
							{person.email && person.name && (
								<Text size="xs" c="dimmed">
									{person.email}
								</Text>
							)}
							{person.id && (
								<Anchor
									component={I18nLink}
									to={`/staff/people/${person.id}`}
									size="xs"
									c="primary"
									data-testid="customer-360-person-link"
								>
									<Group gap={4} wrap="nowrap" component="span">
										<Text span size="xs" inherit>
											<Trans>Person 360°</Trans>
										</Text>
										<ArrowSquareOut
											size={16}
											weight="light"
											aria-hidden="true"
										/>
									</Group>
								</Anchor>
							)}
						</Stack>
					) : (
						<Text size="xs" c="dimmed">
							<Trans>No requester linked to this ticket.</Trans>
						</Text>
					)}
				</Stack>

				<Box
					pt="md"
					style={{ borderTop: "1px solid var(--border-subtle)" }}
					data-testid="customer-360-organisation"
				>
					<Stack gap="xs">
						<Group
							gap="xs"
							align="center"
							justify="space-between"
							wrap="nowrap"
						>
							<Group gap={4} align="center" wrap="nowrap">
								<Buildings size={16} weight="light" aria-hidden="true" />
								<Title order={5}>
									<Trans>Organisation</Trans>
								</Title>
							</Group>
							{orgTier && (
								<Badge
									size="xs"
									variant="outline"
									color="primary"
									data-testid="customer-360-org-tier"
								>
									{orgTier}
								</Badge>
							)}
						</Group>

						{organisation ? (
							<Stack gap={4}>
								<Text size="sm">
									<b>{organisation.name}</b>
								</Text>
								{typeof organisation.workspace_count === "number" && (
									<Text
										size="xs"
										c="dimmed"
										style={{ fontVariantNumeric: "tabular-nums" }}
										data-testid="customer-360-workspace-count"
									>
										{organisation.workspace_count === 1
											? t`${organisation.workspace_count} workspace`
											: t`${organisation.workspace_count} workspaces`}
									</Text>
								)}
								<Group gap="sm" wrap="wrap" pt={4}>
									<Anchor
										component={I18nLink}
										to={`/staff/accounts/${organisation.id}`}
										size="xs"
										c="primary"
										data-testid="customer-360-org-link"
									>
										<Group gap={4} wrap="nowrap" component="span">
											<Text span size="xs" inherit>
												<Trans>Organisation 360°</Trans>
											</Text>
											<ArrowSquareOut
												size={16}
												weight="light"
												aria-hidden="true"
											/>
										</Group>
									</Anchor>
									{organisation.shared_workspace_id && (
										<Anchor
											component={I18nLink}
											to={`/w/${organisation.shared_workspace_id}`}
											size="xs"
											c="primary"
											data-testid="customer-360-shared-workspace-link"
										>
											<Group gap={4} wrap="nowrap" component="span">
												<Text span size="xs" inherit>
													<Trans>Shared workspace</Trans>
												</Text>
												<ArrowSquareOut
													size={16}
													weight="light"
													aria-hidden="true"
												/>
											</Group>
										</Anchor>
									)}
								</Group>
							</Stack>
						) : (
							<Text size="xs" c="dimmed">
								<Trans>No organisation attached.</Trans>
							</Text>
						)}
					</Stack>
				</Box>

				<Box
					pt="md"
					style={{ borderTop: "1px solid var(--border-subtle)" }}
					data-testid="customer-360-tickets"
				>
					<Stack gap="xs">
						<Group gap={4} align="center" wrap="nowrap">
							<Ticket size={16} weight="light" aria-hidden="true" />
							<Title order={5}>
								<Trans>Ticket history</Trans>
							</Title>
						</Group>
						<Group gap="md" wrap="nowrap">
							<Stack gap={0}>
								<Text
									size="md"
									style={{ fontVariantNumeric: "tabular-nums" }}
									data-testid="customer-360-open-count"
								>
									<b>{tickets.open}</b>
								</Text>
								<Text size="xs" c="dimmed">
									<Trans>Open</Trans>
								</Text>
							</Stack>
							<Stack gap={0}>
								<Text
									size="md"
									style={{ fontVariantNumeric: "tabular-nums" }}
									data-testid="customer-360-resolved-count"
								>
									<b>{tickets.resolved}</b>
								</Text>
								<Text size="xs" c="dimmed">
									<Trans>Resolved</Trans>
								</Text>
							</Stack>
						</Group>
					</Stack>
				</Box>

				<Box
					pt="md"
					style={{ borderTop: "1px solid var(--border-subtle)" }}
					data-testid="customer-360-feedback"
				>
					<Stack gap="xs">
						<Group gap={4} align="center" wrap="nowrap">
							<ThumbsDown size={16} weight="light" aria-hidden="true" />
							<Title order={5}>
								<Trans>Recent negative feedback</Trans>
							</Title>
						</Group>
						{recent_negative_feedback.length === 0 ? (
							<Text size="xs" c="dimmed">
								<Trans>No recent negative feedback.</Trans>
							</Text>
						) : (
							<Stack gap="xs">
								{recent_negative_feedback.map((snippet) => {
									const dateLabel = formatSnippetDate(
										snippet.created_at ?? snippet.date_created,
									);
									const summaryText =
										snippet.comment?.trim() ||
										snippet.prompt?.trim() ||
										t`Thumbs down on AI response`;
									return (
										<Box
											key={snippet.id}
											pt="xs"
											style={{
												borderTop: "1px solid var(--border-subtle)",
											}}
											data-testid={`customer-360-feedback-item-${snippet.id}`}
										>
											<Stack gap={4}>
												<Text size="xs" lineClamp={2}>
													{summaryText}
												</Text>
												<Group gap={4} wrap="wrap">
													{snippet.reasons?.map((reason) => (
														<Badge
															key={reason}
															size="xs"
															variant="outline"
															color="red"
														>
															{reason}
														</Badge>
													))}
													{dateLabel && (
														<Text size="xs" c="dimmed">
															{dateLabel}
														</Text>
													)}
												</Group>
											</Stack>
										</Box>
									);
								})}
							</Stack>
						)}
					</Stack>
				</Box>

				{extraSlot && (
					<Box pt="md" style={{ borderTop: "1px solid var(--border-subtle)" }}>
						{extraSlot}
					</Box>
				)}
			</Stack>
		</Box>
	);
}
