import { Trans } from "@lingui/react/macro";
import { Card, SegmentedControl, Stack, Text, Title } from "@mantine/core";
import {
	type FontSizeScale,
	useAppPreferences,
} from "@/hooks/useAppPreferences";

const FONT_SIZE_OPTIONS: {
	value: FontSizeScale;
	label: string;
	px: number;
	visualSize: number;
}[] = [
	{
		label: "A",
		px: 12,
		value: "xs",
		visualSize: 10,
	},
	{
		label: "A",
		px: 14,
		value: "small",
		visualSize: 13,
	},
	{
		label: "A",
		px: 16,
		value: "normal",
		visualSize: 16,
	},
	{
		label: "A",
		px: 18,
		value: "large",
		visualSize: 19,
	},
	{
		label: "A",
		px: 20,
		value: "xl",
		visualSize: 22,
	},
];

export const FontSizeSettingsCard = () => {
	const { preferences, setFontSizeScale } = useAppPreferences();

	const currentOption = FONT_SIZE_OPTIONS.find(
		(opt) => opt.value === preferences.fontSizeScale,
	);
	const currentPx = currentOption?.px ?? 16;

	return (
		<Card withBorder p="lg">
			<Stack gap="md">
				<Title order={4}>
					<Trans>Font size</Trans>
				</Title>
				<Text size="sm" c="dimmed">
					<Trans>Adjust the base font size for the interface</Trans>
				</Text>

				<SegmentedControl
					data-testid="font-size-settings-card-font-size-scale-segmented"
					value={preferences.fontSizeScale}
					onChange={(value) => setFontSizeScale(value as FontSizeScale)}
					data={FONT_SIZE_OPTIONS.map((opt) => ({
						label: (
							<Text
								style={{
									fontSize: opt.visualSize,
								}}
							>
								{opt.label}
							</Text>
						),
						value: opt.value,
					}))}
				/>

				<Text size="sm" c="dimmed">
					{currentPx}px
				</Text>

				<Text size="sm" c="dimmed" style={{ fontStyle: "italic" }}>
					<Trans>Preview: The quick brown fox jumps over the lazy dog.</Trans>
				</Text>
			</Stack>
		</Card>
	);
};
