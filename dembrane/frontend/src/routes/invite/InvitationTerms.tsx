import { Trans } from "@lingui/react/macro";
import { Text } from "@mantine/core";
import { displayRole, roleLevel } from "@/lib/roles";

interface Invitation {
	type?: "org" | "workspace";
	role?: string;
	current_role?: string;
	expires_at?: string | null;
}

export const changesRole = (invite: Invitation) =>
	invite.type === "org" &&
	!!invite.current_role &&
	roleLevel(invite.role) > roleLevel(invite.current_role);

/** The same grant can be opened from the email or from Pending invites. */
export function InvitationTerms({ invite }: { invite: Invitation }) {
	const roleChange = changesRole(invite);
	const roleName = displayRole(invite.role);
	const deadline = invite.expires_at
		? new Date(invite.expires_at).toISOString().slice(0, 16).replace("T", " ")
		: null;
	return (
		<>
			{roleName && (
				<Text size="sm">
					{roleChange ? (
						<Trans>Your organisation role will change to {roleName}.</Trans>
					) : (
						<Trans>You have been invited as {roleName}.</Trans>
					)}
				</Text>
			)}
			{invite.type === "org" && invite.role === "billing" && (
				<>
					<Text size="sm">
						<Trans>
							Billing lets you manage invoices and sign unassigned documents. It
							does not give you workspace access.
						</Trans>
					</Text>
					{roleChange && (
						<Text size="sm">
							<Trans>
								You will lose access to workspaces you can only open as a
								Member. You keep any direct workspace access.
							</Trans>
						</Text>
					)}
				</>
			)}
			{!roleChange && invite.role !== "billing" && (
				<Text size="sm" c="dimmed" lh={1.5}>
					{invite.type === "org" ? (
						<Trans>
							Join this organisation to discover workspaces and collaborate with
							your team.
						</Trans>
					) : (
						<Trans>
							Join this workspace to collaborate on conversations, share
							insights, and build reports together.
						</Trans>
					)}
				</Text>
			)}
			{deadline && (
				<Text size="sm">
					<Trans>This invitation expires on {deadline} UTC.</Trans>
				</Text>
			)}
		</>
	);
}
