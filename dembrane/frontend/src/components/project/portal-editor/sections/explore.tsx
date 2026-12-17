import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Box,
	SegmentedControl,
	Stack,
	Switch,
	Text,
	Textarea,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { Controller } from "react-hook-form";
import { FormLabel } from "@/components/form/FormLabel";
import { testId } from "@/lib/testUtils";
import { cardsOption } from "./cards";
import { onOff, type SectionContent, type SectionProps } from "./types";

export const exploreModeLabel = (mode: string) =>
	mode === "brainstorm"
		? t`Brainstorm ideas`
		: mode === "custom"
			? t`Custom`
			: t({ id: "dashboard.explore.mode.question", message: "One question" });

/** Explore: on or off, its mode, the custom prompt, and looking at other conversations. */
export const useExploreOptions = (props: SectionProps): SectionContent => {
	const { page, project } = props;
	const { control, formState } = page.form;
	const v = page.values;
	// Three modes side by side do not fit a phone in every language: stacked there.
	const narrow = useMediaQuery("(max-width: 36em)");
	return {
		options: {
			description: cardsOption(props),
			enabled: {
				beta: true,
				body: (
					<Stack gap="md">
						<Text size="sm" c="dimmed">
							{project.is_card_portal_enabled === false ? (
								<Trans>
									Participants can request a follow-up while recording.
								</Trans>
							) : (
								<Trans>
									Turn on Explore to add a follow-up. Move it among your cards
									or add more above.
								</Trans>
							)}
						</Text>
						<Controller
							name="is_get_reply_enabled"
							control={control}
							render={({ field }) => (
								<Switch
									label={
										<FormLabel
											label={t`Enable Explore`}
											isDirty={formState.dirtyFields.is_get_reply_enabled}
											error={formState.errors.is_get_reply_enabled?.message}
										/>
									}
									checked={field.value}
									onChange={(e) => field.onChange(e.currentTarget.checked)}
									{...testId("portal-editor-go-deeper-switch")}
								/>
							)}
						/>
					</Stack>
				),
				summary: onOff(v.is_get_reply_enabled, t`On`, t`Off`),
				title: t`Explore`,
			},
			mode: {
				body: (
					<Controller
						name="get_reply_mode"
						control={control}
						render={({ field }) => (
							<Stack gap="xs">
								<FormLabel
									label={t`Mode`}
									isDirty={formState.dirtyFields.get_reply_mode}
									error={formState.errors.get_reply_mode?.message}
								/>
								<Text size="sm" c="dimmed">
									<Trans>
										Ask about something the group just said, invite new ideas or
										write your own instructions.
									</Trans>
								</Text>
								<SegmentedControl
									value={field.value}
									onChange={field.onChange}
									orientation={narrow ? "vertical" : "horizontal"}
									style={{ alignSelf: "flex-start" }}
									data={[
										{
											label: (
												<span {...testId("portal-editor-reply-mode-default")}>
													{exploreModeLabel("summarize")}
												</span>
											),
											value: "summarize",
										},
										{
											label: (
												<span
													{...testId("portal-editor-reply-mode-brainstorm")}
												>
													{exploreModeLabel("brainstorm")}
												</span>
											),
											value: "brainstorm",
										},
										{
											label: (
												<span {...testId("portal-editor-reply-mode-custom")}>
													{exploreModeLabel("custom")}
												</span>
											),
											value: "custom",
										},
									]}
								/>
							</Stack>
						)}
					/>
				),
				summary: exploreModeLabel(v.get_reply_mode),
				title: t`Mode`,
			},
			"other-conversations": {
				body: (
					<Controller
						name="is_get_reply_cross_pollination_enabled"
						control={control}
						render={({ field }) => (
							<Switch
								label={
									<FormLabel
										label={t`Cross-pollination`}
										isDirty={
											formState.dirtyFields
												.is_get_reply_cross_pollination_enabled
										}
										error={
											formState.errors.is_get_reply_cross_pollination_enabled
												?.message
										}
									/>
								}
								description={t`Explore can draw on a sample of other conversations in this project. Turn it off to use only this conversation.`}
								checked={field.value}
								onChange={(e) => field.onChange(e.currentTarget.checked)}
								{...testId("portal-editor-cross-pollination-switch")}
							/>
						)}
					/>
				),
				summary: onOff(v.is_get_reply_cross_pollination_enabled, t`On`, t`Off`),
				title: t`Cross-pollination`,
			},
			prompt: {
				body: (
					<Controller
						name="get_reply_prompt"
						control={control}
						render={({ field }) => (
							<Textarea
								label={
									<FormLabel
										label={t`Reply prompt`}
										isDirty={formState.dirtyFields.get_reply_prompt}
										error={formState.errors.get_reply_prompt?.message}
									/>
								}
								description={
									<Box pb="sm">
										<Trans>
											Tell dembrane what to explore. For example, ask who might
											be affected by a proposal and what would make it work for
											them.
										</Trans>
									</Box>
								}
								autosize
								minRows={5}
								{...field}
								{...testId("portal-editor-reply-prompt-textarea")}
							/>
						)}
					/>
				),
				summary: v.get_reply_prompt?.trim() || t`Nothing yet`,
				title: t`Reply prompt`,
			},
		},
	};
};
