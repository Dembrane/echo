import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Select, Text } from "@mantine/core";
import type { OpenPlace } from "./api";
import { thingLabel } from "./labels";
import classes from "./support.module.css";

// A path always starts with "/", so this never names a place.
const NOTHING = "nothing";

/** What the ticket is about: one thing visited lately, or nothing specific. A field like Workspace beside it. */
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
	return (
		<div className={classes.askField} data-testid="support-about">
			<Text size="xs" c="dimmed" id="support-ask-about">
				<Trans>About</Trans>
			</Text>
			<Select
				aria-labelledby="support-ask-about"
				data={[
					{
						group: t`Visited lately`,
						items: things.map((x) => ({ label: thingLabel(x), value: x.path })),
					},
					{ label: t`Nothing specific`, value: NOTHING },
				]}
				value={chosen?.path ?? NOTHING}
				onChange={(v) => onChoose(v && v !== NOTHING ? v : null)}
				allowDeselect={false}
				classNames={{ input: classes.askField }}
			/>
		</div>
	);
}
