import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Container,
	Divider,
	Flex,
	Group,
	Loader,
	Menu,
	Modal,
	NumberInput,
	Paper,
	SegmentedControl,
	Select,
	Stack,
	Table,
	Text,
	Title,
	UnstyledButton,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import {
	ArrowLeftIcon,
	ArrowSquareOutIcon,
	DotsThreeIcon,
} from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { StaffLockedNotice } from "@/features/staff/shell/StaffLockedNotice";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useStaffViewer } from "@/hooks/useStaffViewer";
import { apiJson } from "@/lib/apiJson";
import { isComingSoon, TIER_ORDER } from "@/lib/tiers";
import { useOrgBillingSummary } from "../../staff/billing/api";
import { StaffI18n } from "../../staff/i18n";
import {
	CrmNotesSection,
	OrgComplianceSection,
	OrgDealsSummarySection,
	OrgWorkspacesAdminSection,
	useOrgWorkspaces,
} from "../../staff/org360";
import { OrgFocusPanel } from "../../staff/org360/OrgFocusPanel";
import { OrgSignalsPanel } from "../../staff/org360/OrgSignalsPanel";
import { OrgDataRoomSection } from "../../staff/shared-workspaces";
import { CustomFieldsSection } from "../../staff/views/CustomFieldsSection";
import { openPdf } from "../api/client";
import { useAccountCard, useAccountsMutation } from "../api/hooks";
import type {
	AccountCardT,
	DocumentSummaryT,
	TaskT,
} from "../contract/contract.gen";
import { deliveryFor, InvoiceDelivery } from "../customer/InvoiceDelivery";
import {
	dealStageLabel,
	documentKindLabel,
	documentStatusColor,
	documentStatusLabel,
	formatDate,
	formatDateTime,
	formatMoney,
	stageLabel,
	taskStatusLabel,
	taskText,
} from "../format";
import { AccountsI18n } from "../i18n";
import { Section } from "../ui";
import {
	AcceptedOutsideModal,
	outsideViaLabel,
	VoidAcceptanceModal,
} from "./AcceptedOutsideModals";
import { AiProviderSection, aiEventLines } from "./AiProviderSection";
import { EmailCustomerModal, type EmailSubject } from "./EmailCustomerModal";
import { PushOfferModal } from "./PushOfferModal";
import { Questions } from "./Questions";
import { SupportAccess } from "./SupportAccess";
import { NewTaskModal, SendBackModal } from "./TaskModals";
import { UploadPdfModal } from "./UploadPdfModal";

/**
 * Staff: one organisation's account. The work (documents, tasks, questions) on the left,
 * what we know about them (stage, needs form, demo, billing, timeline) on the right.
 */
export const AccountCardRoute = () => (
	<AccountsI18n>
		<StaffI18n>
			<StaffOnly>
				<Card />
			</StaffOnly>
		</StaffI18n>
	</AccountsI18n>
);

export function StaffOnly({
	children,
	requireWrite = false,
}: {
	children: React.ReactNode;
	requireWrite?: boolean;
}) {
	const { data: me, isLoading, isError } = useStaffViewer();
	if (isLoading) return null;
	if (me?.staff_locked) return <StaffLockedNotice />;
	if (
		isError ||
		me?.is_staff !== true ||
		!me.staff_policies?.includes("staff:accounts") ||
		(requireWrite && me.staff_read_only?.includes("staff:accounts"))
	) {
		return (
			<Container size="sm" py="xl">
				<Text c="dimmed" ta="center">
					<Trans>This area is for dembrane staff.</Trans>
				</Text>
			</Container>
		);
	}
	return <>{children}</>;
}

function Card() {
	const { read, write } = useStaffPermissions();
	const { orgId } = useParams<{ orgId: string }>();
	const { data, isLoading, error } = useAccountCard(orgId);
	useDocumentTitle(
		data ? `${data.organisation.name} | Accounts` : t`Accounts | dembrane`,
	);
	if (isLoading) return <Loader m="xl" size="sm" />;
	if (error || !data || !orgId) {
		return (
			<Container size="sm" py="xl">
				<Alert color="red">
					<Trans>This account could not be loaded.</Trans>
				</Alert>
			</Container>
		);
	}
	return (
		<Container size="xl" px={{ base: "md", sm: "lg" }} py="xl">
			<Stack gap="lg" style={{ minWidth: 0 }}>
				<Stack gap={4} style={{ minWidth: 0 }}>
					<Anchor
						component={I18nLink}
						to="/staff/accounts"
						size="sm"
						c="dimmed"
					>
						<Group gap={4}>
							<ArrowLeftIcon size={16} weight="light" />
							<Trans>Accounts</Trans>
						</Group>
					</Anchor>
					<Group justify="space-between" align="flex-start" gap="sm">
						<Group gap="xs">
							<Title order={3}>{data.organisation.name}</Title>
							{data.organisation.deal_stage && (
								<Badge
									size="sm"
									variant="light"
									color="gray"
									data-testid="account-deal-stage"
								>
									{dealStageLabel(data.organisation.deal_stage)}
								</Badge>
							)}
						</Group>
						{read("staff:billing") && <ManageAccountBilling card={data} />}
					</Group>
					<TicketCounts card={data} />
				</Stack>
				<Milestones card={data} />
				<OrgFocusPanel orgId={orgId} card={data} />
				<OrgSignalsPanel key={orgId} orgId={orgId} />
				{/* Flex, not Grid: Grid would join the shared Mantine chunk the portal loads. */}
				<Flex
					direction={{ base: "column", md: "row" }}
					gap="xl"
					align="flex-start"
					style={{ maxWidth: "100%", minWidth: 0 }}
				>
					<Box
						w={{ base: "100%", md: "auto" }}
						style={{ flex: 2, maxWidth: "100%", minWidth: 0 }}
					>
						<Stack gap={32} style={{ minWidth: 0 }}>
							<Box
								w="100%"
								style={{
									maxWidth: "100%",
									minWidth: 0,
									overflowX: "auto",
								}}
								className="[&_[data-testid='org-deals-summary-section']]:max-w-full [&_[data-testid='org-deals-summary-section']]:overflow-x-auto [&_table]:min-w-max [&_th]:whitespace-nowrap [&_td_.mantine-Badge-root]:whitespace-nowrap [&_td_.mantine-Badge-root]:shrink-0 [&_td_.mantine-Badge-root]:w-max [&_td_.mantine-Badge-label]:overflow-visible [&_td_a]:whitespace-nowrap [&_td_a_span]:whitespace-nowrap"
							>
								<OrgDealsSummarySection
									orgId={orgId}
									orgName={data.organisation.name}
								/>
							</Box>
							<CrmNotesSection orgId={orgId} />
							<Documents orgId={orgId} card={data} />
							<OrgDataRoomSection
								orgId={orgId}
								orgName={data.organisation.name}
							/>
							<Tasks orgId={orgId} card={data} />
							<Box
								w="100%"
								style={{
									maxWidth: "100%",
									minWidth: 0,
									overflowX: "auto",
								}}
								className="[&_[data-testid='org-compliance-section']]:max-w-full [&_[data-testid='org-compliance-section']]:overflow-x-auto [&_th]:whitespace-nowrap [&_td_.mantine-Badge-root]:whitespace-nowrap [&_td_.mantine-Badge-root]:shrink-0 [&_td_.mantine-Badge-root]:w-max [&_td_.mantine-Badge-label]:overflow-visible"
							>
								<OrgComplianceSection
									orgId={orgId}
									documents={data.documents}
								/>
							</Box>
							<Questions orgId={orgId} tickets={data.tickets} />
							{read("staff:support_join") && read("staff:workspaces") && (
								<OrgWorkspacesAdminSection
									orgId={orgId}
									canManage={write("staff:workspaces")}
								/>
							)}
							{read("staff:support_join") && (
								<SupportAccess
									orgId={orgId}
									canManage={write("staff:support_join")}
								/>
							)}
							{read("staff:workspaces") && (
								<AiProviderSection
									orgId={orgId}
									organisation={data.organisation.name}
									canManage={write("staff:workspaces")}
								/>
							)}
						</Stack>
					</Box>
					<Box
						w={{ base: "100%", md: "auto" }}
						style={{ flex: 1, maxWidth: "100%", minWidth: 0 }}
					>
						<Stack gap={24} style={{ minWidth: 0 }}>
							{data.organisation.account_stage !== null && (
								<Stage orgId={orgId} card={data} />
							)}
							<CustomFieldsSection
								objectKey="organisation"
								entityId={orgId}
								allowSeedLegacy={false}
							/>
							<NeedsForm card={data} />
							<Billing card={data} />
							<Timeline card={data} />
						</Stack>
					</Box>
				</Flex>
			</Stack>
		</Container>
	);
}

function TicketCounts({ card }: { card: AccountCardT }) {
	const { read } = useStaffPermissions();
	const counts = (
		<Trans>
			All support tickets: {card.open_tickets} open · {card.total_tickets} total
		</Trans>
	);
	if (!read("staff:support"))
		return (
			<Text size="sm" data-testid="account-ticket-counts">
				{counts}
			</Text>
		);
	const q = new URLSearchParams({ org: card.organisation.id });
	return (
		<Anchor
			component={I18nLink}
			to={`/staff/support?${q}`}
			size="sm"
			w="fit-content"
			data-testid="account-ticket-counts"
		>
			{counts}
		</Anchor>
	);
}

function Documents({ orgId, card }: { orgId: string; card: AccountCardT }) {
	const { write } = useStaffPermissions();
	const canEdit = write("staff:accounts");
	const { i18n } = useLingui();
	const [offerOpen, setOfferOpen] = useState(false);
	const [uploadOpen, setUploadOpen] = useState(false);
	const navigate = useI18nNavigate();
	const send = useAccountsMutation("sendDocument", { orgId });
	const voidDoc = useAccountsMutation("voidDocument", { orgId });
	const [emailing, setEmailing] = useState<EmailSubject | null>(null);
	const [accepting, setAccepting] = useState<DocumentSummaryT | null>(null);
	const [voiding, setVoiding] = useState<string | null>(null);

	const actions = (doc: DocumentSummaryT) =>
		(canEdit || doc.file_url || doc.signed_pdf_url) && (
			<Menu position="bottom-end" withinPortal>
				<Menu.Target>
					<UnstyledButton aria-label={t`Actions`} p={4}>
						<DotsThreeIcon size={20} />
					</UnstyledButton>
				</Menu.Target>
				<Menu.Dropdown>
					{canEdit && doc.status === "draft" && doc.kind === "offer" && (
						<Menu.Item
							onClick={() =>
								navigate(`/staff/accounts/${orgId}/documents/${doc.id}`)
							}
						>
							<Trans>Review and send</Trans>
						</Menu.Item>
					)}
					{canEdit &&
						doc.kind === "offer" &&
						["sent", "viewed", "declined"].includes(doc.status) && (
							<Menu.Item
								onClick={() =>
									navigate(
										`/staff/accounts/${orgId}/documents/${doc.id}?revise=1`,
									)
								}
								data-testid="doc-revise"
							>
								<Trans>Revise</Trans>
							</Menu.Item>
						)}
					{canEdit &&
						doc.status === "draft" &&
						doc.kind !== "offer" &&
						doc.requires_signature && (
							<Menu.Item
								onClick={() =>
									navigate(
										`/staff/accounts/${orgId}/documents/${doc.id}/fields`,
									)
								}
							>
								<Trans>Place fields</Trans>
							</Menu.Item>
						)}
					{canEdit && doc.status === "draft" && !doc.requires_signature && (
						<Menu.Item
							onClick={() =>
								send.mutate(
									{ params: { docId: doc.id } },
									{
										onError: (e) => void notifyError(e),
										onSuccess: () => toast.success(t`Sent`),
									},
								)
							}
						>
							<Trans>Send</Trans>
						</Menu.Item>
					)}
					{canEdit &&
						(doc.kind === "offer" || doc.kind === "dpa") &&
						doc.requires_signature &&
						["sent", "viewed"].includes(doc.status) && (
							<Menu.Item
								onClick={() => setAccepting(doc)}
								data-testid="doc-accepted-outside"
							>
								{doc.kind === "dpa" ? (
									<Trans>Signed outside dembrane</Trans>
								) : (
									<Trans>Accepted outside dembrane</Trans>
								)}
							</Menu.Item>
						)}
					{doc.file_url && (
						<Menu.Item onClick={() => void openPdf(doc.file_url as string)}>
							<Trans>Open PDF</Trans>
						</Menu.Item>
					)}
					{doc.signed_pdf_url && (
						<Menu.Item
							onClick={() =>
								void openPdf(doc.signed_pdf_url as string).catch(
									(e) => void notifyError(e),
								)
							}
						>
							<Trans>Open signed PDF</Trans>
						</Menu.Item>
					)}
					{canEdit &&
						doc.status !== "signed" &&
						doc.status !== "void" &&
						doc.kind !== "invoice" && (
							<Menu.Item
								color="red"
								onClick={() =>
									voidDoc.mutate(
										{ body: { reason: null }, params: { docId: doc.id } },
										{ onSuccess: () => toast.success(t`Withdrawn`) },
									)
								}
							>
								<Trans>Withdraw</Trans>
							</Menu.Item>
						)}
					{canEdit && doc.accepted_outside && doc.status === "signed" && (
						<Menu.Item
							color="red"
							onClick={() => setVoiding(doc.id)}
							data-testid="doc-void-acceptance"
						>
							<Trans>Void acceptance</Trans>
						</Menu.Item>
					)}
					{canEdit && doc.status === "void" && doc.sent_at && (
						<Menu.Item
							onClick={() =>
								setEmailing({
									document_id: doc.id,
									kind: "document_withdrawn",
									label: doc.title,
								})
							}
						>
							<Trans>Email the customer</Trans>
						</Menu.Item>
					)}
				</Menu.Dropdown>
			</Menu>
		);

	return (
		<Section
			title={<Trans>Documents</Trans>}
			testId="staff-documents"
			action={
				canEdit &&
				card.organisation.account_stage !== null && (
					<Group gap="xs">
						<Button
							size="xs"
							variant="default"
							onClick={() => setUploadOpen(true)}
							data-testid="upload-pdf"
						>
							<Trans>Upload PDF</Trans>
						</Button>
						<Button
							size="xs"
							onClick={() => setOfferOpen(true)}
							data-testid="push-offer"
						>
							<Trans>Push offer</Trans>
						</Button>
					</Group>
				)
			}
		>
			{card.invoice_waits.map((w) => (
				<Text key={w.document_id} size="sm" mb="xs" data-testid="invoice-waits">
					{invoiceWaitText(w.waits_for)}
					<Text span c="dimmed" size="sm">
						{" "}
						· {card.documents.find((d) => d.id === w.document_id)?.title}
					</Text>
				</Text>
			))}
			{card.documents.length === 0 ? (
				<Text size="sm" c="dimmed">
					<Trans>No documents yet.</Trans>
				</Text>
			) : (
				<Table.ScrollContainer minWidth={480}>
					<Table verticalSpacing="xs">
						<Table.Thead>
							<Table.Tr>
								<Table.Th style={{ minWidth: 200, whiteSpace: "nowrap" }}>
									<Trans>Document</Trans>
								</Table.Th>
								<Table.Th w={120} style={{ whiteSpace: "nowrap" }}>
									<Trans>Status</Trans>
								</Table.Th>
								<Table.Th
									w={120}
									ta="right"
									visibleFrom="sm"
									style={{ whiteSpace: "nowrap" }}
								>
									<Trans>Amount</Trans>
								</Table.Th>
								<Table.Th w={44} />
							</Table.Tr>
						</Table.Thead>
						<Table.Tbody>
							{card.documents.map((doc) => (
								<Table.Tr
									key={doc.id}
									data-testid="staff-doc"
									data-status={doc.status}
								>
									<Table.Td>
										{doc.file_url ? (
											<Anchor
												component={I18nLink}
												to={`/staff/accounts/${orgId}/documents/${doc.id}`}
												size="sm"
												c="inherit"
												truncate
												display="block"
												data-testid="staff-doc-open"
											>
												{doc.title}
											</Anchor>
										) : (
											<Text size="sm" truncate>
												{doc.title}
											</Text>
										)}
										<Text size="xs" c="dimmed" truncate>
											{documentKindLabel(doc.kind)} ·{" "}
											{doc.version > 1 && `${t`Version ${doc.version}`} · `}
											{formatDate(doc.signed_at ?? doc.sent_at, i18n.locale) ||
												t`Not sent`}
											{doc.accepted_outside
												? ` · ${outsideViaLabel(doc.accepted_outside.via)}`
												: doc.signer?.email
													? ` · ${doc.signer.email}`
													: ""}
										</Text>
									</Table.Td>
									<Table.Td>
										<Badge
											size="sm"
											variant="light"
											color={documentStatusColor(doc)}
											style={{ whiteSpace: "nowrap" }}
										>
											{doc.status === "draft"
												? t`Draft`
												: documentStatusLabel(doc)}
										</Badge>
									</Table.Td>
									<Table.Td ta="right" visibleFrom="sm">
										<Text
											size="sm"
											style={{
												fontVariantNumeric: "tabular-nums",
												whiteSpace: "nowrap",
											}}
										>
											{formatMoney(doc.total_cents, doc.currency, i18n.locale)}
										</Text>
									</Table.Td>
									<Table.Td>{actions(doc)}</Table.Td>
								</Table.Tr>
							))}
						</Table.Tbody>
					</Table>
				</Table.ScrollContainer>
			)}
			<PushOfferModal
				opened={offerOpen}
				onClose={() => setOfferOpen(false)}
				orgId={orgId}
				orgName={card.organisation.name}
				onDraft={(docId) =>
					navigate(`/staff/accounts/${orgId}/documents/${docId}`)
				}
			/>
			<UploadPdfModal
				opened={uploadOpen}
				onClose={() => setUploadOpen(false)}
				orgId={orgId}
				onDraft={(docId) =>
					navigate(`/staff/accounts/${orgId}/documents/${docId}/fields`)
				}
			/>
			<EmailCustomerModal
				subject={emailing}
				onClose={() => setEmailing(null)}
				orgId={orgId}
			/>
			{accepting && (
				<AcceptedOutsideModal
					opened
					onClose={() => setAccepting(null)}
					orgId={orgId}
					doc={accepting}
				/>
			)}
			{voiding && (
				<VoidAcceptanceModal
					opened
					onClose={() => setVoiding(null)}
					orgId={orgId}
					docId={voiding}
				/>
			)}
		</Section>
	);
}

function Tasks({ orgId, card }: { orgId: string; card: AccountCardT }) {
	const { write } = useStaffPermissions();
	const canEdit = write("staff:accounts");
	const { i18n } = useLingui();
	const [newOpen, setNewOpen] = useState(false);
	const [sendingBack, setSendingBack] = useState<TaskT | null>(null);
	const [emailing, setEmailing] = useState<EmailSubject | null>(null);
	const review = useAccountsMutation("reviewTask", { orgId });
	const decide = (task: TaskT, decision: "approve" | "withdraw") =>
		review.mutate(
			{ body: { decision, note: null }, params: { taskId: task.id } },
			{ onError: (e) => void notifyError(e) },
		);

	return (
		<Section
			title={<Trans>Tasks</Trans>}
			testId="staff-tasks"
			action={
				canEdit &&
				card.organisation.account_stage !== null && (
					<Button
						size="xs"
						variant="default"
						onClick={() => setNewOpen(true)}
						data-testid="new-task"
					>
						<Trans>New task</Trans>
					</Button>
				)
			}
		>
			{card.tasks.length === 0 ? (
				<Text size="sm" c="dimmed">
					<Trans>No tasks.</Trans>
				</Text>
			) : (
				<Table.ScrollContainer minWidth={480}>
					<Table verticalSpacing="xs">
						<Table.Thead>
							<Table.Tr>
								<Table.Th style={{ minWidth: 200, whiteSpace: "nowrap" }}>
									<Trans>Task</Trans>
								</Table.Th>
								<Table.Th
									w={150}
									visibleFrom="sm"
									style={{ whiteSpace: "nowrap" }}
								>
									<Trans>Status</Trans>
								</Table.Th>
								<Table.Th w={{ base: 120, sm: 190 }} />
							</Table.Tr>
						</Table.Thead>
						<Table.Tbody>
							{card.tasks.map((task) => (
								<Table.Tr
									key={task.id}
									data-testid="staff-task"
									data-status={task.status}
								>
									<Table.Td>
										<Text size="sm" truncate>
											{taskText(task).title}
										</Text>
										<Text size="xs" c="dimmed" truncate>
											{task.status === "submitted"
												? [task.response_text, task.response_file_name]
														.filter(Boolean)
														.join(" · ") || t`Submitted`
												: task.next_reminder_at
													? t`Check-in due ${formatDate(task.next_reminder_at, i18n.locale)}`
													: (task.review_note ?? "")}
										</Text>
										{/* On a phone the status sits under the title. */}
										<Badge
											hiddenFrom="sm"
											size="xs"
											variant="light"
											color={task.status === "submitted" ? "primary" : "gray"}
											mt="xs"
										>
											{taskStatusLabel(task.status)}
										</Badge>
									</Table.Td>
									<Table.Td visibleFrom="sm">
										<Badge
											size="sm"
											variant="light"
											color={
												task.status === "submitted"
													? "primary"
													: task.status === "done"
														? "green"
														: "gray"
											}
										>
											{taskStatusLabel(task.status)}
										</Badge>
									</Table.Td>
									<Table.Td>
										{canEdit && (
											<Group gap={4}>
												{task.status === "submitted" && (
													<>
														<Button
															size="compact-xs"
															onClick={() => decide(task, "approve")}
															data-testid="task-approve"
														>
															<Trans>Approve</Trans>
														</Button>
														<Button
															size="compact-xs"
															variant="default"
															onClick={() => setSendingBack(task)}
														>
															<Trans>Send back</Trans>
														</Button>
													</>
												)}
												{(task.status === "open" ||
													task.status === "changes_requested") && (
													<Button
														size="compact-xs"
														variant="default"
														onClick={() =>
															setEmailing({
																kind: "task_reminder",
																label: taskText(task).title,
																task_id: task.id,
															})
														}
													>
														<Trans>Remind</Trans>
													</Button>
												)}
												{(task.status === "open" ||
													task.status === "locked" ||
													task.status === "changes_requested") && (
													<Button
														size="compact-xs"
														variant="subtle"
														color="gray"
														onClick={() => decide(task, "withdraw")}
													>
														<Trans>Withdraw</Trans>
													</Button>
												)}
											</Group>
										)}
									</Table.Td>
								</Table.Tr>
							))}
						</Table.Tbody>
					</Table>
				</Table.ScrollContainer>
			)}
			<NewTaskModal
				opened={newOpen}
				onClose={() => setNewOpen(false)}
				orgId={orgId}
				documents={card.documents}
			/>
			<SendBackModal
				task={sendingBack}
				onClose={() => setSendingBack(null)}
				orgId={orgId}
			/>
			<EmailCustomerModal
				subject={emailing}
				onClose={() => setEmailing(null)}
				orgId={orgId}
			/>
		</Section>
	);
}

/** The steps of the deal under the same names as the accounts list, each with its day. */
function Milestones({ card }: { card: AccountCardT }) {
	const { i18n } = useLingui();
	const m = card.organisation.milestones;
	const steps: [string, string | null][] = [
		[dealStageLabel("offer_drafted"), m.offer_drafted],
		[dealStageLabel("offer_sent"), m.offer_sent],
		[t`Signed`, m.signed],
		[t`Billing details`, m.billing_details],
		[t`Documents`, m.documents_signed],
		[dealStageLabel("invoice_sent"), m.invoice_sent],
	];
	return (
		<Group gap="xl" data-testid="account-milestones">
			{steps.map(([label, at]) => (
				<Stack key={label} gap={0}>
					<Text size="xs" c="dimmed">
						{label}
					</Text>
					<Text size="sm" c={at ? undefined : "dimmed"}>
						{at ? formatDate(at, i18n.locale) : "·"}
					</Text>
				</Stack>
			))}
		</Group>
	);
}

function formatMonthlyEur(amount: number): string {
	return new Intl.NumberFormat("en-GB", {
		currency: "EUR",
		maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
		minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
		style: "currency",
	}).format(amount);
}

function formatTierName(tier: string): string {
	const value = tier.trim().toLowerCase();
	if (!value) return t`Free`;
	return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatBillingModeLabel(mode: string | null | undefined): string {
	const value = (mode ?? "").trim().toLowerCase();
	if (value === "mollie") return t`Self-serve (Mollie)`;
	if (value === "offline" || value === "managed") return t`Managed offline`;
	return t`None`;
}

function ManageAccountBilling({ card }: { card: AccountCardT }) {
	const { read, write } = useStaffPermissions();
	const canSetTier = write("staff:set_tier");
	const canDiscount = write("staff:billing");
	const orgId = card.organisation.id;
	const qc = useQueryClient();
	const [opened, setOpened] = useState(false);

	const billingQuery = useOrgBillingSummary(orgId);
	const workspacesQuery = useOrgWorkspaces(orgId, {
		enabled: opened && canSetTier && read("staff:support_join"),
	});

	const account = useMemo(
		() =>
			billingQuery.data?.accounts.find((acc) => acc.org_id === orgId) ?? null,
		[billingQuery.data?.accounts, orgId],
	);

	const primaryWorkspaceId = useMemo(() => {
		const fromSummary = account?.primary_workspace_id;
		if (fromSummary) return fromSummary;
		return workspacesQuery.data?.[0]?.id ?? null;
	}, [account, workspacesQuery.data]);

	const currentTier = account?.tier ?? "free";
	const [selectedTier, setSelectedTier] = useState<string>(currentTier);
	const [confirmDowngrade, setConfirmDowngrade] = useState(false);
	const [trialTier, setTrialTier] = useState<string>("changemaker");
	const [trialMonths, setTrialMonths] = useState<string>("1");
	const [typeDiscount, setTypeDiscount] = useState<string | null>(
		account?.type_discount ?? null,
	);
	const [percentDiscount, setPercentDiscount] = useState<number | string>(
		account?.percent_discount ?? "",
	);

	useEffect(() => {
		if (!opened) return;
		setSelectedTier(account?.tier ?? "free");
		setConfirmDowngrade(false);
		setTypeDiscount(account?.type_discount ?? null);
		setPercentDiscount(account?.percent_discount ?? "");
	}, [opened, account]);

	const invalidateBilling = async () => {
		await Promise.all([
			qc.invalidateQueries({ queryKey: ["v2", "admin", "billing-rollup"] }),
			qc.invalidateQueries({ queryKey: ["v2", "admin", "billing"] }),
		]);
	};

	const tierMutation = useMutation({
		mutationFn: async (nextTier: string) => {
			if (!primaryWorkspaceId) {
				throw new Error(t`No workspace found for this organisation.`);
			}
			const res = await apiJson<unknown>(
				`/v2/workspaces/${encodeURIComponent(primaryWorkspaceId)}/tier`,
				{
					body: {
						reason: "Staff Organisation 360 tier change",
						tier: nextTier,
					},
					method: "PATCH",
				},
			);
			await invalidateBilling();
			return res;
		},
		onError: (err) => {
			setConfirmDowngrade(false);
			void notifyError(err);
		},
		onSuccess: () => {
			setConfirmDowngrade(false);
			toast.success(t`Plan tier updated`);
		},
	});

	const trialMutation = useMutation({
		mutationFn: async () => {
			if (!account) {
				throw new Error(t`No billing account found for this organisation.`);
			}
			const res = await apiJson<unknown>(
				`/v2/admin/billing-accounts/${encodeURIComponent(account.billing_account_id)}/grant-trial`,
				{
					body: {
						months: Number(trialMonths) || 1,
						tier: trialTier,
					},
					method: "POST",
				},
			);
			await invalidateBilling();
			return res;
		},
		onError: (err) => {
			void notifyError(err);
		},
		onSuccess: () => {
			toast.success(t`Trial granted`);
		},
	});

	const modeMutation = useMutation({
		mutationFn: async (targetMode: "managed" | "saas") => {
			if (!account) {
				throw new Error(t`No billing account found for this organisation.`);
			}
			const path =
				targetMode === "saas"
					? `/v2/admin/billing-accounts/${encodeURIComponent(account.billing_account_id)}/set-saas`
					: `/v2/admin/billing-accounts/${encodeURIComponent(account.billing_account_id)}/set-managed`;
			const body =
				targetMode === "saas"
					? {}
					: {
							seats: account.seat_count + account.external_count,
							tier: account.tier === "free" ? "changemaker" : account.tier,
						};
			const res = await apiJson<unknown>(path, {
				body,
				method: "POST",
			});
			await invalidateBilling();
			return res;
		},
		onError: (err) => {
			void notifyError(err);
		},
		onSuccess: (_data, targetMode) => {
			toast.success(
				targetMode === "saas"
					? t`Switched to self-serve billing`
					: t`Switched to managed offline billing`,
			);
		},
	});

	const discountMutation = useMutation({
		mutationFn: async () => {
			if (!account) {
				throw new Error(t`No billing account found for this organisation.`);
			}
			const body: Record<string, unknown> = {};
			if (typeDiscount !== (account.type_discount ?? null)) {
				if (typeDiscount) {
					body.type_discount = typeDiscount;
				} else {
					body.clear_type_discount = true;
				}
			}
			const pct =
				percentDiscount === "" || percentDiscount === null
					? null
					: Number(percentDiscount);
			if (pct !== (account.percent_discount ?? null)) {
				if (pct !== null && !Number.isNaN(pct)) {
					body.percent_discount = pct;
				} else {
					body.clear_percent_discount = true;
				}
			}
			const res = await apiJson<unknown>(
				`/v2/admin/billing-accounts/${encodeURIComponent(account.billing_account_id)}/discount`,
				{
					body,
					method: "PATCH",
				},
			);
			await invalidateBilling();
			return res;
		},
		onError: (err) => {
			void notifyError(err);
		},
		onSuccess: () => {
			toast.success(t`Discount updated`);
		},
	});

	const tierOptions = useMemo(() => {
		const options: Array<{ label: string; value: string }> = TIER_ORDER.filter(
			(tier) => !isComingSoon(tier),
		).map((tier) => ({
			label: formatTierName(tier),
			value: tier,
		}));
		if (currentTier && !options.some((opt) => opt.value === currentTier)) {
			options.push({
				label: formatTierName(currentTier),
				value: currentTier,
			});
		}
		return options;
	}, [currentTier]);

	const discountDirty =
		account != null &&
		(typeDiscount !== (account.type_discount ?? null) ||
			(percentDiscount === "" ? null : Number(percentDiscount)) !==
				(account.percent_discount ?? null));

	const isManaged = account?.payment_mode === "offline";
	const hasActiveMollie = account?.payment_mode === "mollie";

	return (
		<>
			<Group gap="xs" wrap="wrap">
				{account && (
					<Badge
						size="sm"
						variant="light"
						color={account.tier === "free" ? "gray" : "primary"}
						data-testid="account-current-tier"
					>
						{formatTierName(account.tier)}
					</Badge>
				)}
				<Button
					size="xs"
					variant="default"
					onClick={() => setOpened(true)}
					data-testid="upgrade-account"
				>
					{!canSetTier && !canDiscount ? (
						<Trans>Billing details</Trans>
					) : !canSetTier || (account && account.tier !== "free") ? (
						<Trans>Manage billing</Trans>
					) : (
						<Trans>Upgrade plan</Trans>
					)}
				</Button>
			</Group>
			<Modal
				opened={opened}
				onClose={() => setOpened(false)}
				title={t`Manage plan and billing for ${card.organisation.name}`}
				size="lg"
				data-testid="manage-billing-modal"
			>
				<Stack gap="md">
					{billingQuery.isError || (workspacesQuery.isError && !account) ? (
						<Alert color="red">
							<Trans>This account could not be loaded.</Trans>
						</Alert>
					) : billingQuery.isLoading ||
						(!account && workspacesQuery.isLoading) ? (
						<Group gap="xs" py="sm">
							<Loader size="xs" />
							<Text size="sm" c="dimmed">
								<Trans>Loading billing account...</Trans>
							</Text>
						</Group>
					) : !account && !primaryWorkspaceId ? (
						<Stack gap="sm">
							<Alert color="gray">
								<Text size="sm">
									<Trans>
										This organisation does not have an active workspace or
										billing account yet. Create a workspace first, or inspect
										all accounts on the subscriptions ledger.
									</Trans>
								</Text>
							</Alert>
							<Group>
								<Button
									component={I18nLink}
									to="/staff/subscriptions"
									size="xs"
									variant="default"
									rightSection={<ArrowSquareOutIcon size={16} weight="light" />}
								>
									<Trans>Open subscriptions</Trans>
								</Button>
							</Group>
						</Stack>
					) : (
						<>
							{account && (
								<Paper withBorder p="sm">
									<Group justify="space-between" gap="md" wrap="wrap">
										<Stack gap="xs">
											<Text size="xs" c="dimmed">
												<Trans>Current tier</Trans>
											</Text>
											<Text size="sm">
												<b>{formatTierName(account.tier)}</b>
											</Text>
										</Stack>
										<Stack gap="xs">
											<Text size="xs" c="dimmed">
												<Trans>Billing mode</Trans>
											</Text>
											<Text size="sm">
												<b>{formatBillingModeLabel(account.payment_mode)}</b>
											</Text>
										</Stack>
										<Stack gap="xs">
											<Text size="xs" c="dimmed">
												<Trans>Monthly forecast</Trans>
											</Text>
											<Text
												size="sm"
												style={{ fontVariantNumeric: "tabular-nums" }}
											>
												<b>{formatMonthlyEur(account.total_forecast_eur)}</b>
											</Text>
										</Stack>
										<Stack gap="xs">
											<Text size="xs" c="dimmed">
												<Trans>Billable seats</Trans>
											</Text>
											<Text
												size="sm"
												style={{ fontVariantNumeric: "tabular-nums" }}
											>
												<b>{account.seat_count + account.external_count}</b>
											</Text>
										</Stack>
									</Group>
								</Paper>
							)}

							{canSetTier && primaryWorkspaceId && (
								<Stack gap="xs">
									<Text size="sm">
										<b>
											<Trans>Plan tier</Trans>
										</b>
									</Text>
									<Group align="flex-end" gap="sm" wrap="wrap">
										<Select
											aria-label={t`Select plan tier`}
											label={t`Tier`}
											data={tierOptions}
											value={selectedTier}
											onChange={(value) => {
												if (value) {
													setSelectedTier(value);
													setConfirmDowngrade(false);
												}
											}}
											allowDeselect={false}
											size="xs"
											style={{ flex: 1, minWidth: 180 }}
										/>
										{!confirmDowngrade ? (
											<Button
												size="xs"
												disabled={
													selectedTier === currentTier || tierMutation.isPending
												}
												loading={tierMutation.isPending}
												onClick={() => {
													if (
														selectedTier === "free" &&
														currentTier !== "free"
													) {
														setConfirmDowngrade(true);
													} else {
														tierMutation.mutate(selectedTier);
													}
												}}
												data-testid="apply-tier-change"
											>
												<Trans>Apply tier</Trans>
											</Button>
										) : (
											<Group gap="xs">
												<Button
													size="xs"
													variant="subtle"
													color="gray"
													onClick={() => setConfirmDowngrade(false)}
												>
													<Trans>Cancel</Trans>
												</Button>
												<Button
													size="xs"
													color="red"
													loading={tierMutation.isPending}
													onClick={() => tierMutation.mutate(selectedTier)}
													data-testid="confirm-tier-downgrade"
												>
													<Trans>Confirm downgrade to Free</Trans>
												</Button>
											</Group>
										)}
									</Group>
								</Stack>
							)}

							{canSetTier && account && (
								<>
									<Divider />
									<Stack gap="xs">
										<Text size="sm">
											<b>
												<Trans>Grant time-bound trial</Trans>
											</b>
										</Text>
										<Group align="flex-end" gap="sm" wrap="wrap">
											<Select
												aria-label={t`Trial tier`}
												label={t`Tier`}
												data={[
													{
														label: formatTierName("changemaker"),
														value: "changemaker",
													},
												]}
												value={trialTier}
												onChange={(v) => v && setTrialTier(v)}
												allowDeselect={false}
												size="xs"
												w={160}
											/>
											<Stack gap={4}>
												<Text size="xs">
													<Trans>Duration</Trans>
												</Text>
												<SegmentedControl
													size="xs"
													value={trialMonths}
													onChange={setTrialMonths}
													data={[
														{ label: t`1 mo`, value: "1" },
														{ label: t`2 mo`, value: "2" },
														{ label: t`3 mo`, value: "3" },
														{ label: t`6 mo`, value: "6" },
													]}
												/>
											</Stack>
											<Button
												size="xs"
												variant="outline"
												loading={trialMutation.isPending}
												onClick={() => trialMutation.mutate()}
												data-testid="grant-trial-submit"
											>
												<Trans>Grant trial</Trans>
											</Button>
										</Group>
									</Stack>

									<Divider />
									<Stack gap="xs">
										<Text size="sm">
											<b>
												<Trans>Billing mode</Trans>
											</b>
										</Text>
										<Group justify="space-between" align="center" wrap="wrap">
											<Text size="xs" c="dimmed">
												{isManaged ? (
													<Trans>
														Currently billed offline via managed invoices.
													</Trans>
												) : hasActiveMollie ? (
													<Trans>
														Currently billed via Mollie self-serve checkout.
													</Trans>
												) : (
													<Trans>
														Switch to managed offline invoicing for PO or Peppol
														contracts.
													</Trans>
												)}
											</Text>
											{isManaged ? (
												<Button
													size="xs"
													variant="outline"
													loading={modeMutation.isPending}
													onClick={() => modeMutation.mutate("saas")}
													data-testid="switch-to-saas"
												>
													<Trans>Switch to self-serve</Trans>
												</Button>
											) : (
												<Button
													size="xs"
													variant="outline"
													loading={modeMutation.isPending}
													onClick={() => modeMutation.mutate("managed")}
													data-testid="switch-to-managed"
												>
													<Trans>Switch to managed offline</Trans>
												</Button>
											)}
										</Group>
									</Stack>
								</>
							)}
							{canDiscount && account && (
								<>
									<Divider />
									<Stack gap="xs">
										<Text size="sm">
											<b>
												<Trans>Discount</Trans>
											</b>
										</Text>
										<Group align="flex-end" gap="sm" wrap="wrap">
											<Select
												aria-label={t`Discount type`}
												label={t`Type`}
												placeholder={t`None`}
												clearable
												size="xs"
												w={180}
												value={typeDiscount}
												onChange={setTypeDiscount}
												data={[
													{ label: t`Non-profit`, value: "nonprofit" },
													{ label: t`Education`, value: "education" },
													{ label: t`Partner`, value: "partner" },
													{ label: t`Staff discount`, value: "staff_discount" },
													{ label: t`Trial`, value: "trial" },
												]}
											/>
											<NumberInput
												aria-label={t`Percent discount`}
												label={t`Percent (%)`}
												placeholder="0"
												min={0}
												max={100}
												size="xs"
												w={110}
												value={percentDiscount}
												onChange={setPercentDiscount}
											/>
											<Button
												size="xs"
												variant="outline"
												disabled={!discountDirty || discountMutation.isPending}
												loading={discountMutation.isPending}
												onClick={() => discountMutation.mutate()}
												data-testid="save-discount-submit"
											>
												<Trans>Save discount</Trans>
											</Button>
										</Group>
									</Stack>
								</>
							)}

							<Divider />
							<Group justify="space-between" gap="xs" wrap="wrap">
								<Group gap="xs">
									<Button
										component={I18nLink}
										to={`/staff/invoices?q=${encodeURIComponent(card.organisation.name)}`}
										size="xs"
										variant="subtle"
										rightSection={
											<ArrowSquareOutIcon size={16} weight="light" />
										}
									>
										<Trans>View invoices</Trans>
									</Button>
									<Button
										component={I18nLink}
										to="/staff/subscriptions"
										size="xs"
										variant="subtle"
										rightSection={
											<ArrowSquareOutIcon size={16} weight="light" />
										}
									>
										<Trans>All subscriptions</Trans>
									</Button>
								</Group>
								<Button
									size="xs"
									variant="default"
									onClick={() => setOpened(false)}
								>
									<Trans>Done</Trans>
								</Button>
							</Group>
						</>
					)}
				</Stack>
			</Modal>
		</>
	);
}

function Stage({ orgId, card }: { orgId: string; card: AccountCardT }) {
	const { write } = useStaffPermissions();
	const update = useAccountsMutation("updateAccount", { orgId });
	return (
		<Section title={<Trans>Customer status</Trans>}>
			<Select
				aria-label={t`Customer status`}
				disabled={!write("staff:accounts")}
				value={card.organisation.account_stage}
				onChange={(v) =>
					v &&
					update.mutate(
						{
							body: { account_stage: v as "prospect" | "customer" | "churned" },
						},
						{ onSuccess: () => toast.success(t`Stage set`) },
					)
				}
				data={["prospect", "customer", "churned"].map((s) => ({
					label: stageLabel(s),
					value: s,
				}))}
				allowDeselect={false}
				maw={220}
			/>
		</Section>
	);
}

/** Pairs from the needs form answers, whatever their shape: strings, lists or nested objects. */
const entries = (value: unknown): [string, string][] => {
	if (!value || typeof value !== "object") return [];
	return Object.entries(value as Record<string, unknown>).map(([k, v]) => [
		k.replace(/_/g, " ").replace(/^./u, (first) => first.toLocaleUpperCase()),
		Array.isArray(v)
			? v.join(", ")
			: typeof v === "object" && v !== null
				? JSON.stringify(v)
				: String(v),
	]);
};

/** Every http(s) link inside the demo record the seed printed. */
const links = (value: unknown, out: string[] = []): string[] => {
	if (typeof value === "string" && /^https?:\/\//.test(value)) out.push(value);
	else if (value && typeof value === "object")
		for (const v of Object.values(value)) links(v, out);
	return out;
};

const KeyValues = ({
	rows,
}: {
	rows: [React.ReactNode, React.ReactNode][];
}) => (
	<Stack gap="sm">
		{rows.map(([k, v], i) => (
			// biome-ignore lint/suspicious/noArrayIndexKey: rows are rebuilt from the card on every render, never reordered
			<Group key={i} gap="xs" wrap="nowrap" align="flex-start">
				<Text size="xs" c="dimmed" w={110} style={{ flexShrink: 0 }}>
					{k}
				</Text>
				<Text size="sm" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
					{v}
				</Text>
			</Group>
		))}
	</Stack>
);

function NeedsForm({ card }: { card: AccountCardT }) {
	const nf = card.needs_form;
	const demoLinks = links(card.demo);
	return (
		<Section title={<Trans>Needs form and demo</Trans>} testId="needs-form">
			{!nf && demoLinks.length === 0 ? (
				<Text size="sm" c="dimmed">
					<Trans>No needs form or demo linked.</Trans>
				</Text>
			) : (
				<KeyValues
					rows={[
						...(nf
							? ([
									[t`Reference`, nf.reference ?? ""],
									[t`Email`, nf.email ?? ""],
									[t`Call`, nf.booking_status ?? t`Not booked`],
									...entries(nf.answers),
									...entries(nf.config),
								] as [string, string][])
							: []),
						...demoLinks.map(
							(href) =>
								[
									t`Demo`,
									<Anchor
										key={href}
										href={href}
										target="_blank"
										rel="noreferrer"
										size="sm"
									>
										{href.replace(/^https?:\/\//, "")}
									</Anchor>,
								] as [string, React.ReactNode],
						),
					]}
				/>
			)}
		</Section>
	);
}

function Billing({ card }: { card: AccountCardT }) {
	const { write } = useStaffPermissions();
	const b = card.billing;
	const update = useAccountsMutation("updateAccount", {
		orgId: card.organisation.id,
	});
	const address = [
		b.address_line1,
		b.address_line2,
		[b.postal_code, b.city].filter(Boolean).join(" "),
		b.country,
	]
		.filter(Boolean)
		.join(", ");
	const rows: [string, string][] = (
		[
			[t`Legal name`, b.legal_name],
			[t`Invoice email`, b.billing_email],
			[t`Address`, address],
			[
				t`VAT number`,
				b.no_vat_number ? t`The customer has no VAT number` : b.vat_id,
			],
			[t`KvK number`, b.kvk_number],
			[t`KBO number`, b.kbo_number],
			[t`PO number`, b.po_number],
			[t`Peppol ID`, b.peppol_id],
		] as [string, string | null][]
	).filter((r): r is [string, string] => Boolean(r[1]));
	return (
		<Section title={<Trans>Billing details</Trans>} testId="staff-billing">
			<Stack gap="sm">
				{/* Staff can opt a customer out of Peppol too, or back in; another way is the customer's to change. */}
				<InvoiceDelivery
					side="staff"
					match={b.peppol_match}
					delivery={deliveryFor(b.peppol_match, b.invoice_delivery)}
					email={b.billing_email}
					onChange={(next) =>
						update.mutate({ body: { invoice_delivery: next } })
					}
					disabled={!write("staff:accounts") || update.isPending}
				/>
				{rows.length === 0 ? (
					<Text size="sm" c="dimmed">
						<Trans>Not given yet.</Trans>
					</Text>
				) : (
					<KeyValues rows={rows} />
				)}
			</Stack>
		</Section>
	);
}

/** What an accepted offer's invoice still waits for, as one sentence. */
const invoiceWaitText = (waits: readonly string[]): string =>
	waits.includes("billing_details") && waits.includes("dpa")
		? t`Invoice waits for the billing details and the DPA signature`
		: waits.includes("dpa")
			? t`Invoice waits for the DPA signature`
			: t`Invoice waits for the billing details`;

const eventLabel = (type: string): string =>
	({
		"account.created": t`Account created`,
		"account.enabled": t`Account enabled`,
		"account.stage_set": t`Stage set`,
		"account.updated": t`Account updated`,
		"ai_providers.changed": t`AI models`,
		"billing_details.updated": t`Billing details updated`,
		"booking.recorded": t`Call booked`,
		"deal.won": t`Deal won`,
		"demo.opened": t`Demo opened by staff`,
		"demo.published": t`Demo published`,
		"demo.seeded": t`Demo seeded`,
		"demo.unpublished": t`Demo unpublished`,
		"document.acceptance_voided": t`Acceptance voided`,
		"document.accepted_outside": t`Accepted outside dembrane`,
		"document.declined": t`Document declined`,
		"document.drafted": t`Document drafted`,
		"document.fields_set": t`Signature fields placed`,
		"document.sent": t`Document sent`,
		"document.signed": t`Document signed`,
		"document.signed_outside": t`Signed outside dembrane`,
		"document.signer_named": t`Signer named`,
		"document.signer_reminded": t`Signer reminded`,
		"document.signer_removed": t`Signer taken off`,
		"document.signer_replaced": t`Signer replaced`,
		"document.updated": t`Draft changed`,
		"document.viewed": t`Document viewed`,
		"document.voided": t`Document withdrawn`,
		"invoice.created": t`Invoice added`,
		"invoice.requested": t`Ready to invoice`,
		"message.sent": t`Customer email queued`,
		"onboarding.added": t`Onboarding tasks added`,
		"onboarding.withdrawn": t`Onboarding tasks withdrawn`,
		"project.ai_provider.changed": t`Project AI provider changed`,
		"room.hint_dismissed": t`Procurement hint dismissed`,
		"room.invite_accepted": t`Procurement invitation accepted`,
		"room.labels_answered": t`First-visit question answered`,
		"room.labels_changed": t`What someone does changed`,
		"room.person_added": t`Member involved in procurement`,
		"room.person_invited": t`Someone new involved in procurement`,
		"room.person_removed": t`Taken out of procurement`,
		"staff.note": t`Note logged`,
		"task.approve": t`Task approved`,
		"task.approved": t`Task approved`,
		"task.check_in_asked": t`Account manager asked to check in`,
		"task.created": t`Task created`,
		"task.done": t`Task done`,
		"task.send_back": t`Task sent back`,
		"task.sent_back": t`Task sent back`,
		"task.submitted": t`Task submitted`,
		"task.withdraw": t`Task withdrawn`,
		"task.withdrawn": t`Task withdrawn`,
		"ticket.closed": t`Question closed`,
		"ticket.opened": t`Question opened`,
		"ticket.replied": t`Question answered`,
	})[type] ?? type;

/** An AI provider change says what changed, one line per change; the rest have a fixed label. */
const eventText = (e: { type: string; detail: unknown }): string =>
	(e.type === "ai_providers.changed" || e.type === "project.ai_provider.changed"
		? aiEventLines(e).join(", ")
		: "") || eventLabel(e.type);

/** An invoice part's subject is its offer's id and the part's number: the offer's id. */
const subjectDocument = (id: string | null) => id?.split(":")[0] ?? null;

/** ", part 2 of 3" after the offer, for the request of one part of its invoice. */
const partOf = (detail: unknown) => {
	const d = detail as { part?: number; of?: number } | null;
	return d?.part && d.of ? `, ${t`part ${d.part} of ${d.of}`}` : null;
};

function Timeline({ card }: { card: AccountCardT }) {
	const { i18n } = useLingui();
	const [all, setAll] = useState(false);
	const events = all ? card.timeline : card.timeline.slice(0, 8);
	const title = (id: string | null) =>
		card.documents.find((d) => d.id === id)?.title ??
		(() => {
			const x = card.tasks.find((y) => y.id === id);
			return x ? taskText(x).title : undefined;
		})();
	return (
		<Section title={<Trans>Timeline</Trans>} testId="timeline">
			<Paper withBorder radius="md" p="sm">
				<Stack gap={8}>
					{events.map((e) => (
						<Stack key={e.id} gap={0}>
							<Text size="sm">
								{e.type === "invoice.waiting"
									? invoiceWaitText(
											(e.detail as { waits_for?: string[] } | null)
												?.waits_for ?? [],
										)
									: eventText(e)}
								{title(subjectDocument(e.subject_id)) ? (
									<Text span c="dimmed" size="sm">
										{" "}
										· {title(subjectDocument(e.subject_id))}
										{partOf(e.detail)}
									</Text>
								) : null}
							</Text>
							<Text size="xs" c="dimmed">
								{formatDateTime(e.created_at, i18n.locale)} ·{" "}
								{e.actor === "customer"
									? t`Customer`
									: e.actor === "staff"
										? (e.actor_name ?? t`Staff`)
										: t`System`}
							</Text>
						</Stack>
					))}
					{card.timeline.length > 8 && (
						<Anchor
							component="button"
							size="xs"
							ta="left"
							onClick={() => setAll((v) => !v)}
						>
							{all ? <Trans>Show less</Trans> : <Trans>Show all</Trans>}
						</Anchor>
					)}
				</Stack>
			</Paper>
		</Section>
	);
}
