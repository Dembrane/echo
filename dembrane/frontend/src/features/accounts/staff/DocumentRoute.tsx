import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	CopyButton,
	Group,
	Loader,
	Stack,
	Text,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useV2Me } from "@/hooks/useV2Me";
import { downloadEvidence, openPdf } from "../api/client";
import {
	useAccountCard,
	useAccountsMutation,
	useDocument,
	usePdfData,
	usePdfHref,
} from "../api/hooks";
import {
	documentKindLabel,
	documentStatusColor,
	documentStatusLabel,
	formatDate,
	formatMoney,
} from "../format";
import { AccountsI18n } from "../i18n";
import { PdfPages } from "../pdf/PdfPages";
import {
	AcceptedOutsideModal,
	outsideFact,
	VoidAcceptanceModal,
} from "./AcceptedOutsideModals";
import { StaffOnly } from "./AccountCardRoute";
import { CustomerSignerLine } from "./CustomerSigner";
import { AnnexesPanel, CountersignModal } from "./OfferExtras";
import { PushOfferModal } from "./PushOfferModal";
import { CustomerEmailModal, SendOfferConfirmModal } from "./SendOfferModals";

/**
 * Staff: one document as the customer will get it. A draft offer is read here, changed
 * and sent; this is the page sam links the deal owner to. A document that was sent shows
 * what went out and where it stands. Only staff open it: the API refuses anyone else.
 */
export const DocumentRoute = () => (
	<AccountsI18n>
		<StaffOnly>
			<DocumentPage />
		</StaffOnly>
	</AccountsI18n>
);

function DocumentPage() {
	const { write: canEdit } = useStaffGrant("staff:accounts");
	const { orgId, docId } = useParams<{ orgId: string; docId: string }>();
	const { i18n } = useLingui();
	const doc = useDocument(orgId, docId, true);
	const card = useAccountCard(orgId);
	const pdf = usePdfData(doc.data?.file_url, doc.data?.sha256);
	const fileHref = usePdfHref(doc.data?.file_url);
	const send = useAccountsMutation("sendDocument", { orgId: orgId ?? "" });
	const [params, setParams] = useSearchParams();
	const [editing, setEditing] = useState(false);
	// The account card's "Revise" lands here with ?revise=1, so the new version opens over the old.
	const revising = canEdit && params.get("revise") === "1";
	const setRevising = (on: boolean) =>
		setParams(on ? { revise: "1" } : {}, { replace: true });
	const navigate = useI18nNavigate();
	const [confirmation, setConfirmation] = useState<{
		id: string;
		review: string | undefined;
		signer: string | null;
	} | null>(null);
	const [emailOpen, setEmailOpen] = useState(false);
	const [accepting, setAccepting] = useState(false);
	const [voiding, setVoiding] = useState(false);
	const [countersigning, setCountersigning] = useState(false);
	const { data: me } = useV2Me();
	useDocumentTitle(doc.data ? `${doc.data.title} | dembrane` : "dembrane");

	if (doc.isLoading) return <Loader m="xl" size="sm" />;
	if (!doc.data || !orgId || !docId) {
		return (
			<Alert color="red" m="xl">
				<Trans>This document could not be loaded.</Trans>
			</Alert>
		);
	}
	const d = doc.data;
	const draft = d.status === "draft";
	const draftOffer = canEdit && draft && d.kind === "offer";
	const signerName = d.signer
		? d.signer.name
			? `${d.signer.name} (${d.signer.email})`
			: d.signer.email
		: null;
	// The customer's signatures. dembrane's own, applied when sending, holds nothing back.
	const theirs = d.signatures.filter((s) => s.slot !== "dembrane");
	// A sent offer is fixed; a new version replaces it until it is signed.
	const revisable =
		canEdit &&
		d.kind === "offer" &&
		["sent", "viewed", "declined"].includes(d.status) &&
		!theirs.length;
	// Accepted outside dembrane: their order letter, an email, paper, or their own DPA.
	const acceptable =
		canEdit &&
		(d.kind === "offer" || d.kind === "dpa") &&
		d.requires_signature &&
		["sent", "viewed"].includes(d.status);
	const outside = d.signature?.outside ?? null;
	// An offer that asks for dembrane's counter-signature, by the staff member it names.
	const ours =
		d.content?.second_signer?.kind === "dembrane"
			? d.content.second_signer
			: null;
	const mayCountersign =
		canEdit &&
		Boolean(ours) &&
		d.awaiting_signatures.includes("dembrane") &&
		ours?.email.toLowerCase() === me?.email?.toLowerCase();
	const waitingFor = d.awaiting_signatures
		.map((s) =>
			s === "dembrane"
				? t`dembrane's signature`
				: s === "second"
					? t`their second signatory`
					: t`the customer`,
		)
		.join(", ");
	// Sent: who signed. A draft dembrane will sign: who will, as the PDF above shows.
	const signedFor =
		d.content?.dembrane_signature?.name ??
		(draftOffer && d.content?.dembrane_signs_offer
			? (d.content.dembrane_signer ?? card.data?.dembrane_signer)?.name
			: undefined);
	const orgName = card.data?.organisation.name ?? "";
	const facts = [
		documentKindLabel(d.kind),
		d.reference,
		d.version > 1 ? t`Version ${d.version}` : null,
		d.total_cents === null
			? null
			: t`${formatMoney(d.total_cents, d.currency, i18n.locale)} incl. VAT`,
		draft
			? null
			: outside
				? outsideFact(outside.via, formatDate(outside.accepted_on, i18n.locale))
				: d.signed_at
					? t`Signed ${formatDate(d.signed_at, i18n.locale)}`
					: d.sent_at
						? t`Sent ${formatDate(d.sent_at, i18n.locale)}`
						: null,
		outside?.customer_reference
			? t`Their reference ${outside.customer_reference}`
			: null,
		d.awaiting_signatures.length && theirs.length
			? t`Waiting for ${waitingFor}`
			: null,
		signedFor ? t`Signed for dembrane by ${signedFor}` : null,
		!draft && d.kind === "offer" && d.valid_until && !d.signed_at
			? t`Valid until ${formatDate(d.valid_until, i18n.locale)}`
			: null,
	].filter(Boolean);

	return (
		<Box px={{ base: "md", sm: "lg" }} py="lg" data-testid="staff-document">
			<Stack gap="md" maw={860}>
				{/* Sticky, so Send stays in reach while reading a later page. */}
				<Group
					justify="space-between"
					align="flex-end"
					gap="sm"
					pos="sticky"
					top={0}
					py="xs"
					style={{ background: "var(--app-background)", zIndex: 5 }}
				>
					<Stack gap="xs" style={{ flex: "1 1 260px", minWidth: 0 }}>
						<Anchor
							component={I18nLink}
							to={`/staff/accounts/${orgId}`}
							size="sm"
							c="dimmed"
						>
							<Group gap={4}>
								<ArrowLeftIcon size={16} />
								{orgName || <Trans>Back to the account</Trans>}
							</Group>
						</Anchor>
						<Group gap="xs" wrap="nowrap">
							<Text truncate>{d.title}</Text>
							<Badge
								size="sm"
								variant="light"
								color={documentStatusColor(d)}
								style={{ flexShrink: 0 }}
								data-testid="staff-document-status"
							>
								{documentStatusLabel(d)}
							</Badge>
						</Group>
						<Text size="sm" c="dimmed">
							{facts.join(" · ")}
						</Text>
					</Stack>
					<Group gap="xs">
						{draftOffer && (
							<>
								<Button
									variant="default"
									onClick={() => setEditing(true)}
									data-testid="draft-change"
								>
									<Trans>Change</Trans>
								</Button>
								<Button
									variant="filled"
									onClick={() =>
										setConfirmation({
											id: d.id,
											review: d.draft_review_id,
											signer: signerName,
										})
									}
									data-testid="draft-send"
								>
									<Trans>Send offer</Trans>
								</Button>
							</>
						)}
						{revisable && (
							<Button
								variant="default"
								onClick={() => setRevising(true)}
								data-testid="offer-revise"
							>
								<Trans>Revise</Trans>
							</Button>
						)}
						{canEdit && draft && !draftOffer && d.requires_signature && (
							<Button
								variant="default"
								component={I18nLink}
								to={`/staff/accounts/${orgId}/documents/${docId}/fields`}
							>
								<Trans>Place fields</Trans>
							</Button>
						)}
						{mayCountersign && (
							<Button
								variant="filled"
								onClick={() => setCountersigning(true)}
								data-testid="countersign-open"
							>
								<Trans>Sign for dembrane</Trans>
							</Button>
						)}
						{acceptable && !theirs.length && (
							<Button
								variant="default"
								onClick={() => setAccepting(true)}
								data-testid="accepted-outside-open"
							>
								{d.kind === "dpa" ? (
									<Trans>Signed outside dembrane</Trans>
								) : (
									<Trans>Accepted outside dembrane</Trans>
								)}
							</Button>
						)}
						{outside?.evidence_url && (
							<Button
								variant="default"
								onClick={() => {
									if (outside.evidence_url)
										void downloadEvidence(
											outside.evidence_url,
											outside.evidence_name,
										).catch((e) => void notifyError(e));
								}}
								data-testid="open-evidence"
							>
								<Trans>Open evidence</Trans>
							</Button>
						)}
						{d.signed_pdf_url && (
							<Button
								variant="default"
								onClick={() =>
									void openPdf(d.signed_pdf_url as string).catch(
										(e) => void notifyError(e),
									)
								}
							>
								{outside ? (
									<Trans>Open the record</Trans>
								) : (
									<Trans>Open signed PDF</Trans>
								)}
							</Button>
						)}
						{canEdit && outside && d.status === "signed" && (
							<Button
								variant="subtle"
								color="red"
								onClick={() => setVoiding(true)}
								data-testid="void-acceptance-open"
							>
								<Trans>Void acceptance</Trans>
							</Button>
						)}
					</Group>
				</Group>
				<CustomerSignerLine orgId={orgId} doc={d} />
				{draftOffer && <AnnexesPanel orgId={orgId} doc={d} />}
				{draftOffer && (
					<Text size="sm" c="dimmed" data-testid="draft-note">
						<Trans>
							Only staff see this draft. When you send it, it gets that day's
							date and its validity counts from then.
						</Trans>
					</Text>
				)}
				{canEdit && d.customer_links && !d.signed_at && (
					<Stack gap="xs" data-testid="customer-links">
						<Text size="sm" c="dimmed" data-testid="customer-links-note">
							<Trans>
								Check the recipient and who can sign before sharing these links
								by email.
							</Trans>
						</Text>
						{d.customer_email && (
							<Box>
								<Button
									size="compact-sm"
									variant="subtle"
									onClick={() => setEmailOpen(true)}
									data-testid="show-email-again"
								>
									<Trans>Show the email again</Trans>
								</Button>
							</Box>
						)}
						{[
							{ label: t`Sign-in link`, value: d.customer_links.sign_in },
							{ label: t`Offer link`, value: d.customer_links.document },
						].map(({ label, value }) => (
							<Stack key={label} gap={0} style={{ minWidth: 0 }}>
								<Group gap="xs" align="center">
									<Text size="sm" c="dimmed">
										{label}
									</Text>
									<CopyButton value={value}>
										{({ copied, copy }) => (
											<Button
												size="compact-sm"
												variant="subtle"
												onClick={copy}
												aria-label={t`Copy ${label}`}
											>
												{copied ? <Trans>Copied</Trans> : <Trans>Copy</Trans>}
											</Button>
										)}
									</CopyButton>
								</Group>
								<Text size="sm" style={{ overflowWrap: "anywhere" }}>
									{value}
								</Text>
							</Stack>
						))}
					</Stack>
				)}
				{!d.file_url ? (
					<Alert color="gray" data-testid="doc-no-pdf">
						<Trans>No PDF attached to this document.</Trans>
					</Alert>
				) : pdf.data ? (
					<PdfPages data={pdf.data} fileHref={fileHref} />
				) : pdf.isError ? (
					<Alert color="gray" data-testid="doc-pdf-error">
						<Trans>This document has no PDF.</Trans>
					</Alert>
				) : (
					<Loader size="sm" />
				)}
			</Stack>
			{draftOffer && (
				<SendOfferConfirmModal
					opened={confirmation?.id === d.id}
					orgName={orgName}
					signerName={confirmation?.signer}
					loading={send.isPending}
					onCancel={() => setConfirmation(null)}
					onApprove={() =>
						send.mutate(
							{
								body: { expected_draft: confirmation?.review, notify: false },
								params: { docId },
							},
							{
								onError: (e) => {
									setConfirmation(null);
									void doc.refetch();
									void notifyError(e);
								},
								onSuccess: (sent) => {
									setConfirmation(null);
									if (sent.customer_email) setEmailOpen(true);
									else
										toast.success(
											t`Offer sent. The customer sees it the next time they log in.`,
										);
								},
							},
						)
					}
				/>
			)}
			<CustomerEmailModal
				opened={emailOpen}
				onClose={() => setEmailOpen(false)}
				email={d.customer_email}
				contactName={
					card.data?.members.find((m) => m.email === d.customer_email?.to)
						?.name ?? null
				}
			/>
			{mayCountersign && ours && (
				<CountersignModal
					opened={countersigning}
					onClose={() => setCountersigning(false)}
					orgId={orgId}
					doc={d}
					name={ours.name}
				/>
			)}
			{acceptable && (
				<AcceptedOutsideModal
					opened={accepting}
					onClose={() => setAccepting(false)}
					orgId={orgId}
					doc={d}
					reference={d.content?.customer_reference ?? null}
				/>
			)}
			{canEdit && outside && d.status === "signed" && (
				<VoidAcceptanceModal
					opened={voiding}
					onClose={() => setVoiding(false)}
					orgId={orgId}
					docId={d.id}
				/>
			)}
			{draftOffer && (
				<PushOfferModal
					opened={editing}
					onClose={() => setEditing(false)}
					orgId={orgId}
					orgName={orgName}
					draft={d}
				/>
			)}
			{revisable && (
				<PushOfferModal
					opened={revising}
					onClose={() => setRevising(false)}
					orgId={orgId}
					orgName={orgName}
					revise={d}
					onDraft={(id) => navigate(`/staff/accounts/${orgId}/documents/${id}`)}
				/>
			)}
		</Box>
	);
}
