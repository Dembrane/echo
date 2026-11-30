import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Button,
	Group,
	Modal,
	Paper,
	Stack,
	Text,
	Textarea,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { API_BASE_URL } from "@/config";
import { useWorkspace } from "@/hooks/useWorkspace";
import { ApiRequestError } from "@/lib/errors/read";

/**
 * Staff self-join a workspace for support (ECHO-863). Only works when the
 * customer has enabled allow_support_access (else the endpoint 403s with a
 * clear message). Access is granted as admin and auto-revokes after 24h.
 */
export function JoinSupportControl({
	workspaceId,
	onChange,
}: {
	workspaceId: string;
	/** After joining or leaving, for views that depend on the access. */
	onChange?: () => void;
}) {
	const queryClient = useQueryClient();
	const statusKey = ["v2", "admin", "support-access", workspaceId];
	const { setWorkspace } = useWorkspace();

	// Reflect the caller's current session so a reopened modal shows "active
	// until <time>" + Extend instead of always offering a fresh join.
	const { data: status, isLoading } = useQuery({
		queryFn: async () => {
			const res = await fetch(
				`${API_BASE_URL}/v2/admin/workspaces/${workspaceId}/join-support`,
				{ credentials: "include" },
			);
			if (!res.ok) throw new Error(`Failed (${res.status})`);
			return res.json() as Promise<{
				active: boolean;
				expires_at: string | null;
			}>;
		},
		queryKey: statusKey,
	});

	const requestKey = ["v2", "admin", "support-request", workspaceId];
	const { data: reqStatus } = useQuery({
		queryFn: async () => {
			const res = await fetch(
				`${API_BASE_URL}/v2/admin/workspaces/${workspaceId}/support-access/request`,
				{ credentials: "include" },
			);
			if (!res.ok) throw new Error(`Failed (${res.status})`);
			return res.json() as Promise<{
				support_access_enabled: boolean;
				request: {
					id: string;
					status: string;
					created_at: string | null;
				} | null;
			}>;
		},
		queryKey: requestKey,
	});

	const [
		requestModalOpened,
		{ open: openRequestModal, close: closeRequestModal },
	] = useDisclosure(false);
	const [requestNote, setRequestNote] = useState("");

	const requestMutation = useMutation({
		mutationFn: async (message: string) => {
			const res = await fetch(
				`${API_BASE_URL}/v2/admin/workspaces/${workspaceId}/support-access/request`,
				{
					body: JSON.stringify({ message }),
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					method: "POST",
				},
			);
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, err);
			}
			return res.json();
		},
		onError: (e) => void notifyError(e),
		onSuccess: () => {
			closeRequestModal();
			setRequestNote("");
			toast.success(t`Request sent. The workspace admins were notified.`);
			queryClient.invalidateQueries({ queryKey: requestKey });
		},
	});

	const cancelRequestMutation = useMutation({
		mutationFn: async () => {
			const res = await fetch(
				`${API_BASE_URL}/v2/admin/workspaces/${workspaceId}/support-access/request`,
				{ credentials: "include", method: "DELETE" },
			);
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, err);
			}
			return res.json();
		},
		onError: (e) => void notifyError(e),
		onSuccess: () => {
			toast.success(t`Request withdrawn.`);
			queryClient.invalidateQueries({ queryKey: requestKey });
		},
	});

	const joinMutation = useMutation({
		mutationFn: async () => {
			const res = await fetch(
				`${API_BASE_URL}/v2/admin/workspaces/${workspaceId}/join-support`,
				{
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					method: "POST",
				},
			);
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, err);
			}
			return res.json() as Promise<{
				status: "joined" | "extended" | "already_member";
				expires_at: string | null;
			}>;
		},
		onError: (e) => void notifyError(e),
		onSuccess: (data) => {
			if (data.status === "already_member") {
				toast.success(t`You already have access to this workspace.`);
			} else if (data.status === "extended") {
				toast.success(t`Support access extended for another 24 hours.`);
			} else {
				toast.success(
					t`Support access granted. It ends automatically in 24 hours.`,
				);
			}
			queryClient.invalidateQueries({ queryKey: statusKey });
			// Refresh the workspace + project lists so the just-joined workspace
			// shows its projects without a manual refresh.
			queryClient.invalidateQueries({ queryKey: ["v2", "workspaces-context"] });
			queryClient.invalidateQueries({ queryKey: ["v2", "workspace-projects"] });
			queryClient.invalidateQueries({ queryKey: ["projects"] });
			onChange?.();
		},
	});

	const leaveMutation = useMutation({
		mutationFn: async () => {
			const res = await fetch(
				`${API_BASE_URL}/v2/admin/workspaces/${workspaceId}/join-support`,
				{ credentials: "include", method: "DELETE" },
			);
			if (!res.ok) {
				const err = await res.json().catch(() => ({}));
				throw new ApiRequestError(res.status, err);
			}
			return res.json();
		},
		onError: (e) => void notifyError(e),
		onSuccess: () => {
			toast.success(t`Support access ended.`);
			queryClient.invalidateQueries({ queryKey: statusKey });
			onChange?.();
		},
	});

	const active = status?.active ?? false;
	const supportEnabled = reqStatus?.support_access_enabled ?? true;
	const pendingRequest =
		reqStatus?.request?.status === "pending" ? reqStatus.request : null;
	const busy =
		joinMutation.isPending ||
		leaveMutation.isPending ||
		requestMutation.isPending ||
		cancelRequestMutation.isPending;
	const endsAt = ((iso: string | null | undefined): string => {
		if (!iso) return "";
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return "";
		return d.toLocaleString(undefined, {
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			month: "short",
		});
	})(status?.expires_at);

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
				) : (
					<Text size="xs">
						<Trans>
							Join this workspace as an admin to help with support. The customer
							must have turned on staff support access. Your access ends
							automatically after 24 hours.
						</Trans>
					</Text>
				)}
				<Group justify="flex-start" gap="sm">
					{supportEnabled && (
						<Button
							size="xs"
							loading={joinMutation.isPending}
							disabled={busy || isLoading}
							onClick={() => joinMutation.mutate()}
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
								size="xs"
								loading={leaveMutation.isPending}
								disabled={busy}
								onClick={() => leaveMutation.mutate()}
							>
								<Trans>Leave now</Trans>
							</Button>
							<Anchor
								component={I18nLink}
								to={`/w/${workspaceId}/home`}
								size="xs"
								onClick={() => setWorkspace(workspaceId)}
							>
								<Trans>Open workspace</Trans>
							</Anchor>
						</>
					)}
					{!supportEnabled && !active && pendingRequest && (
						<>
							<Text size="xs">
								<Trans>Request sent. Waiting for the workspace admins.</Trans>
							</Text>
							<Button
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
					{!supportEnabled && !active && !pendingRequest && (
						<Button size="xs" disabled={busy} onClick={openRequestModal}>
							<Trans>Request access</Trans>
						</Button>
					)}
				</Group>
			</Stack>
			<Modal
				opened={requestModalOpened}
				onClose={closeRequestModal}
				title={t`Request support access`}
				data-testid="support-access-request-modal"
			>
				<Stack gap="sm">
					<Text size="sm">
						<Trans>
							Tell the workspace admins what you need access for. This note is
							optional.
						</Trans>
					</Text>
					<Textarea
						value={requestNote}
						onChange={(e) => setRequestNote(e.currentTarget.value)}
						placeholder={t`e.g. investigating the report issue you emailed about`}
						autosize
						minRows={3}
						data-testid="support-access-request-note"
					/>
					<Group justify="flex-start" gap="sm">
						<Button
							variant="filled"
							loading={requestMutation.isPending}
							onClick={() => requestMutation.mutate(requestNote)}
						>
							<Trans>Send request</Trans>
						</Button>
						<Button variant="subtle" color="gray" onClick={closeRequestModal}>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</Modal>
		</Paper>
	);
}
