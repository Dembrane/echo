import { Trans } from "@lingui/react/macro";
import { Anchor, Button, Group, Paper, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { I18nLink } from "@/components/common/i18nLink";
import { SupportRequestNoteModal } from "@/components/workspace/SupportRequestNoteModal";
import { useSupportVisit } from "@/components/workspace/supportVisit";
import { useSupportDates } from "@/features/support/dates";
import { useWorkspace } from "@/hooks/useWorkspace";

/**
 * Staff self-join a workspace for support (ECHO-863). Only works when the
 * customer has enabled allow_support_access (else the endpoint 403s with a
 * clear message). Access is granted as admin and auto-revokes after 24h.
 * A request, approved by the customer, lets the visit make changes; so does
 * joining from a ticket whose offer is still live, whatever the switch says.
 */
export function JoinSupportControl({
	workspaceId,
	workspaceName,
	ticketId,
	offeredUntil,
}: {
	workspaceId: string;
	workspaceName: string;
	ticketId?: string;
	/** A live offer on the ticket: joining needs no switch and no request. */
	offeredUntil?: string | null;
}) {
	const { setWorkspace } = useWorkspace();
	const visit = useSupportVisit(workspaceId);
	const [
		requestModalOpened,
		{ open: openRequestModal, close: closeRequestModal },
	] = useDisclosure(false);

	const {
		active,
		supportEnabled,
		pendingRequest,
		canChange,
		loading,
		busy,
		join: joinMutation,
		leave: leaveMutation,
		cancelRequest: cancelRequestMutation,
	} = visit;
	const dates = useSupportDates();
	const when = (iso: string | null | undefined) => (iso ? dates.full(iso) : "");
	const endsAt = when(visit.expiresAt);
	const offeredAt = when(offeredUntil);
	const offered = !!offeredAt;

	return (
		<Paper withBorder p="sm">
			<Stack gap="xs">
				<Text size="sm">
					<Trans>Join for support</Trans>
				</Text>
				{active ? (
					<Text size="xs">
						<Trans>
							You have support access to this workspace. It ends automatically
							on {endsAt}.
						</Trans>
					</Text>
				) : offered ? (
					<Text size="xs">
						<Trans>
							Join this workspace as an admin to help with support. Your access
							ends automatically after 24 hours.
						</Trans>
					</Text>
				) : (
					<Text size="xs">
						<Trans>
							Join this workspace as an admin to help with support. The customer
							must have turned on staff support access. Your access ends
							automatically after 24 hours.
						</Trans>
					</Text>
				)}
				{offered && (
					<Text size="xs" data-testid="support-offered-until">
						<Trans>
							The customer let dembrane support in until {offeredAt}.
						</Trans>
					</Text>
				)}
				<Group justify="flex-start" gap="sm">
					{(supportEnabled || offered) && (
						<Button
							data-testid="join-support-control-extend-24h-button"
							size="xs"
							loading={joinMutation.isPending}
							disabled={busy || visit.visitLoading}
							onClick={() =>
								joinMutation.mutate(offered ? ticketId : undefined)
							}
						>
							{active ? (
								<Trans>Extend 24h</Trans>
							) : (
								<Trans>Join for support (24h)</Trans>
							)}
						</Button>
					)}
					{active && (
						<>
							<Button
								data-testid="join-support-control-leave-now-button"
								size="xs"
								loading={leaveMutation.isPending}
								disabled={busy}
								onClick={() => leaveMutation.mutate()}
							>
								<Trans>Leave now</Trans>
							</Button>
							<Anchor
								data-testid="join-support-control-open-workspace-link"
								component={I18nLink}
								to={`/w/${workspaceId}/home`}
								size="xs"
								onClick={() => setWorkspace(workspaceId)}
							>
								<Trans>Open workspace</Trans>
							</Anchor>
						</>
					)}
					{/* Asking is how a read-only visit gets to make changes, so it is offered
					    whenever the visit cannot change anything yet. */}
					{!loading && !canChange && pendingRequest && (
						<>
							<Text size="xs">
								<Trans>Request sent. Waiting for the workspace admins.</Trans>
							</Text>
							<Button
								data-testid="join-support-control-cancel-request-button"
								size="xs"
								variant="subtle"
								color="gray"
								loading={cancelRequestMutation.isPending}
								disabled={busy}
								onClick={() => cancelRequestMutation.mutate()}
							>
								<Trans>Cancel request</Trans>
							</Button>
						</>
					)}
					{!loading && !canChange && !pendingRequest && !offered && (
						<Button
							data-testid="join-support-control-request-access-button"
							size="xs"
							disabled={busy}
							onClick={openRequestModal}
						>
							<Trans>Request access</Trans>
						</Button>
					)}
				</Group>
			</Stack>
			<SupportRequestNoteModal
				opened={requestModalOpened}
				onClose={closeRequestModal}
				visit={visit}
				workspaceName={workspaceName}
			/>
		</Paper>
	);
}
