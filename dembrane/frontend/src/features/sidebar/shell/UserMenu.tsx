import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Group, Menu, Stack, Text, UnstyledButton } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
	Buildings,
	DotsThree,
	Envelope,
	Gear,
	ShieldStar,
	SignOut,
	Sparkle,
} from "@phosphor-icons/react";
import { useLocation } from "react-router";
import { roles } from "@/colors";
import {
	useAuthenticated,
	useCurrentUser,
	useLogoutMutation,
} from "@/components/auth/hooks";
import { isAuthPath } from "@/components/auth/utils/authPaths";
import { UserAvatar } from "@/components/common/UserAvatar";
import { LanguagePicker } from "@/components/language/LanguagePicker";
import { useTransitionCurtain } from "@/components/layout/TransitionCurtainProvider";
import { CreateOrganisationModal } from "@/components/organisation/CreateOrganisationModal";
import { ColorSchemeControl } from "@/components/settings/ColorSchemeSettingsCard";
import { wallPopoverLine } from "@/components/workspace/gateWalls";
import { UnavailableInfo } from "@/components/workspace/UnavailableInfo";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useManagedFreeOrg } from "@/hooks/useManagedFreeOrg";
import { useV2Me } from "@/hooks/useV2Me";
import { cn } from "@/lib/utils";
import { RAIL_ITEM_CLASS, RailTip, useInRail } from "./rail";

// Docs, Slack, and feedback intentionally live in HelpBlock (rendered
// directly above this row in the sidebar footer), so this menu only
// carries user-scoped actions: settings, language, staff, log out.
export const UserMenu = () => {
	const { isAuthenticated } = useAuthenticated();
	const { data: user } = useCurrentUser({ enabled: isAuthenticated });
	const { data: meV2 } = useV2Me({ enabled: isAuthenticated });
	const logoutMutation = useLogoutMutation();
	const location = useLocation();
	const navigate = useI18nNavigate();
	const { runTransition } = useTransitionCurtain();
	const [createOrgOpened, createOrgHandlers] = useDisclosure(false);
	const inRail = useInRail();
	// Click still opens the modal, which shows the org wall in place.
	const orgCapped = !!useManagedFreeOrg();

	if (!isAuthenticated || !user) return null;

	const needsOnboarding = meV2?.onboarding_completed === false;
	const hasPendingInvites = meV2?.has_pending_invites === true;
	const isStaff = meV2?.is_staff === true;

	const handleLogout = async () => {
		if (logoutMutation.isPending) return;
		await runTransition({ description: null, message: t`See you soon` });
		const path = location.pathname + location.search + location.hash;
		await logoutMutation.mutateAsync({
			doRedirect: true,
			next: isAuthPath(location.pathname) ? undefined : path,
		});
	};

	return (
		<>
			<Menu
				withArrow
				arrowPosition="center"
				width={240}
				position="right-end"
				offset={8}
				keepMounted
			>
				{inRail ? (
					// The avatar alone; its name shows beside it, like every rail item.
					<RailTip label={user.first_name ?? user.email ?? ""}>
						<Menu.Target>
							<UnstyledButton
								data-testid="user-menu-account-button"
								className={cn(RAIL_ITEM_CLASS, "hover:bg-[var(--app-quiet)]")}
								style={{ color: roles.text }}
							>
								<UserAvatar size={24} />
								<span className="sr-only">
									{user.first_name ?? user.email ?? t`Account`}
								</span>
							</UnstyledButton>
						</Menu.Target>
					</RailTip>
				) : (
					<Menu.Target>
						<UnstyledButton
							data-testid="user-menu-there-button"
							className="flex h-[36px] w-full items-center gap-2 px-2 transition-colors hover:bg-[var(--app-quiet)]"
							style={{ color: roles.text }}
						>
							<UserAvatar size={22} />
							<Box className="min-w-0 flex-1 text-left">
								<Text size="xs" lh={1.1} truncate>
									{user.first_name ?? t`there`}
								</Text>
								<Text
									size="xs"
									c="dimmed"
									className="app-muted"
									lh={1.1}
									truncate
								>
									{user.email ?? ""}
								</Text>
							</Box>
							{/* Visible affordance that the row opens a menu (settings +
						    log out). The whole row is the menu target; the dots just
						    signal it. */}
							<DotsThree
								size={16}
								className="shrink-0"
								style={{ color: "var(--mantine-color-dimmed)" }}
								aria-hidden="true"
							/>
						</UnstyledButton>
					</Menu.Target>
				)}

				<Menu.Dropdown className="py-2 [&_.mantine-Menu-item]:my-0.5">
					{needsOnboarding && (
						<Menu.Item
							data-testid="user-menu-set-up-workspace-menu-item"
							leftSection={<Sparkle size={16} />}
							onClick={() => navigate("/onboarding")}
							color="primary"
						>
							<Trans>Set up workspace</Trans>
						</Menu.Item>
					)}
					{hasPendingInvites && (
						<Menu.Item
							data-testid="user-menu-you-have-a-pending-invite-menu-item"
							leftSection={<Envelope size={16} />}
							onClick={() => navigate("/invites")}
							color="primary"
						>
							<Trans>You have a pending invite</Trans>
						</Menu.Item>
					)}

					{(needsOnboarding || hasPendingInvites) && <Menu.Divider my="xs" />}

					{/* Theme and language: fields, 16 apart (rule 5). The theme is one
					    click away here instead of Settings > Appearance. */}
					<Stack gap="md" px="sm" py="xs">
						<Stack gap="xs">
							<Text size="xs" c="dimmed" className="app-muted">
								<Trans>Theme</Trans>
							</Text>
							<ColorSchemeControl size="xs" />
						</Stack>
						<Group justify="space-between" align="center">
							<Text size="xs" c="dimmed" className="app-muted">
								<Trans>Language</Trans>
							</Text>
							<LanguagePicker />
						</Group>
					</Stack>

					<Menu.Divider my="xs" />

					{isStaff && (
						<Menu.Item
							data-testid="user-menu-staff-menu-item"
							leftSection={<ShieldStar size={16} />}
							onClick={() => navigate("/admin")}
						>
							<Trans>Staff</Trans>
						</Menu.Item>
					)}
					<Menu.Item
						data-testid="user-menu-user-settings-menu-item"
						leftSection={<Gear size={16} />}
						onClick={() => navigate("/settings")}
					>
						<Trans>User settings</Trans>
					</Menu.Item>
					<Menu.Item
						data-testid="user-menu-create-organisation-menu-item"
						leftSection={<Buildings size={16} />}
						rightSection={
							orgCapped ? (
								<UnavailableInfo label={wallPopoverLine("org_cap")} />
							) : undefined
						}
						opacity={orgCapped ? 0.8 : 1}
						onClick={createOrgHandlers.open}
					>
						<Trans>Create organisation</Trans>
					</Menu.Item>

					<Menu.Divider my="xs" />

					<Menu.Item
						data-testid="user-menu-log-out-menu-item"
						leftSection={<SignOut size={16} />}
						onClick={handleLogout}
						color="red"
					>
						<Trans>Log out</Trans>
					</Menu.Item>
				</Menu.Dropdown>
			</Menu>
			<CreateOrganisationModal
				opened={createOrgOpened}
				onClose={createOrgHandlers.close}
			/>
		</>
	);
};
