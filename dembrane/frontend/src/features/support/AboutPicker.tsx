import { t } from "@lingui/core/macro";
import { Menu, UnstyledButton } from "@mantine/core";
import { CaretDownIcon, CheckIcon, XIcon } from "@phosphor-icons/react";
import type { OpenPlace } from "./api";
import { thingLabel } from "./labels";
import classes from "./support.module.css";

/** What the ticket is about: one thing visited lately, or nothing specific. */
export function AboutPicker({
	things,
	chosen,
	onChoose,
}: {
	things: OpenPlace[];
	chosen: OpenPlace | null;
	onChoose: (path: string | null) => void;
}) {
	if (!things.length) return null;
	const label = chosen ? thingLabel(chosen) : null;
	return (
		<div className={classes.about} data-testid="support-about">
			<Menu position="bottom-start" withinPortal>
				<Menu.Target>
					<UnstyledButton className={classes.aboutPick}>
						<span className={classes.aboutText}>
							{label ? t`About: ${label}` : t`About: Nothing specific`}
						</span>
						<CaretDownIcon size={12} aria-hidden />
					</UnstyledButton>
				</Menu.Target>
				<Menu.Dropdown>
					<Menu.Label>{t`Visited lately`}</Menu.Label>
					{things.map((x) => (
						<Menu.Item
							key={x.path}
							onClick={() => onChoose(x.path)}
							rightSection={
								x === chosen ? <CheckIcon size={14} aria-hidden /> : null
							}
						>
							{thingLabel(x)}
						</Menu.Item>
					))}
					<Menu.Divider />
					<Menu.Item
						onClick={() => onChoose(null)}
						rightSection={chosen ? null : <CheckIcon size={14} aria-hidden />}
					>
						{t`Nothing specific`}
					</Menu.Item>
				</Menu.Dropdown>
			</Menu>
			{label && (
				<UnstyledButton
					className={classes.aboutClear}
					aria-label={t`Remove ${label}`}
					onClick={() => onChoose(null)}
				>
					<XIcon size={12} aria-hidden />
				</UnstyledButton>
			)}
		</div>
	);
}
