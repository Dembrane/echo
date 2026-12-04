import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Table, Text, VisuallyHidden } from "@mantine/core";
import { CheckIcon } from "@phosphor-icons/react";
import { ScrollTable } from "@/components/common/ScrollTable";
import type { AccessReport } from "./api";
import { builtInRoleName, type PermissionGroup } from "./permissions";
import classes from "./RoleMatrix.module.css";

type Role = AccessReport["matrix"]["roles"][number];

/** One table of permissions down the side and roles across the top. */
export const RoleMatrix = ({
	groups,
	roles,
	plans,
	testId,
}: {
	groups: PermissionGroup[];
	roles: Role[];
	plans: Map<string, string | null>;
	testId: string;
}) => {
	const own = roles.filter((r) => r.kind === "custom");
	const builtIn = roles.filter((r) => r.kind !== "custom");
	const columns = [...builtIn, ...own];
	// As narrow as a phone's columns: wider screens stretch it to their own width.
	return (
		<ScrollTable minWidth={136 + columns.length * 76}>
			<Table
				verticalSpacing={10}
				className={classes.matrix}
				data-testid={testId}
			>
				<Table.Thead>
					<Table.Tr>
						<Table.Th className={classes.over} />
						<Table.Th className={classes.over} colSpan={builtIn.length}>
							<Trans>Built-in roles</Trans>
						</Table.Th>
						{own.length > 0 && (
							<Table.Th
								className={`${classes.over} ${classes.own}`}
								colSpan={own.length}
							>
								<Trans>Your roles</Trans>
							</Table.Th>
						)}
					</Table.Tr>
					<Table.Tr>
						<Table.Th>
							<Trans>Permission</Trans>
						</Table.Th>
						{columns.map((r) => (
							<Table.Th key={`${r.kind}:${r.name}`} className={classes.role}>
								{r.kind === "custom" ? r.name : builtInRoleName(r.name)}
							</Table.Th>
						))}
					</Table.Tr>
				</Table.Thead>
				{groups.map((group) => (
					<Table.Tbody key={group.key}>
						<Table.Tr className={classes.group}>
							<Table.Th>{group.title}</Table.Th>
							<Table.Td colSpan={columns.length} />
						</Table.Tr>
						{group.permissions.map((p) => {
							const plan = plans.get(p.key);
							return (
								<Table.Tr key={p.key}>
									<Table.Td>
										<Text size="sm">{p.label}</Text>
										{plan && (
											<Text size="xs" c="dimmed">
												<Trans>Needs the {plan} plan</Trans>
											</Text>
										)}
									</Table.Td>
									{columns.map((r) => {
										const has = r.permissions.includes(p.key);
										return (
											<Table.Td
												key={`${r.kind}:${r.name}`}
												className={classes.role}
											>
												{/* An icon is a block: centred here, or it sits at the cell's edge. */}
												{has && (
													<CheckIcon
														size={16}
														className="mx-auto"
														aria-hidden
													/>
												)}
												<VisuallyHidden>{has ? t`Yes` : t`No`}</VisuallyHidden>
											</Table.Td>
										);
									})}
								</Table.Tr>
							);
						})}
					</Table.Tbody>
				))}
			</Table>
		</ScrollTable>
	);
};
