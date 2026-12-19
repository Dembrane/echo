import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Checkbox,
	Stack,
	Switch,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { memo } from "react";
import { Controller } from "react-hook-form";
import { FormLabel } from "@/components/form/FormLabel";
import { useProjectById } from "@/components/project/hooks";
import { ProjectTagsInput } from "@/components/project/ProjectTagsInput";
import { testId } from "@/lib/testUtils";
import { NAME_LABEL_MAX } from "../portalForm";
import { onOff, type SectionContent, type SectionProps } from "./types";

const MemoizedProjectTagsInput = memo(ProjectTagsInput);

/**
 * About: what the start screen asks (a conversation label and its box's wording, tags), and
 * asking for email on the thank-you page behind its feature flag. The original portal still offers automatic
 * titles. The card portal sets titles in Verify.
 */
export const useAboutOptions = ({
	project,
	page,
	readOnly,
}: SectionProps): SectionContent => {
	const { control, formState } = page.form;
	const v = page.values;
	const tagsQuery = useProjectById({
		projectId: project.id,
		query: {
			deep: { tags: { _sort: "sort" } },
			fields: ["id", { tags: ["id", "text", "sort"] }],
		},
	});
	const tags = (tagsQuery.data?.tags ?? []) as ProjectTag[];
	const nothing = t`Nothing yet`;
	return {
		options: {
			"ask-email": {
				body: (
					<Controller
						name="default_conversation_ask_for_participant_email"
						control={control}
						render={({ field }) => (
							<Checkbox
								label={
									<FormLabel
										label={t`Ask for email?`}
										isDirty={
											formState.dirtyFields
												.default_conversation_ask_for_participant_email
										}
										error={
											formState.errors
												.default_conversation_ask_for_participant_email?.message
										}
									/>
								}
								description={
									<Trans>Optional field on the thank you page</Trans>
								}
								checked={field.value}
								onChange={(e) => field.onChange(e.currentTarget.checked)}
								{...testId("portal-editor-ask-email-checkbox")}
							/>
						)}
					/>
				),
				summary: onOff(
					v.default_conversation_ask_for_participant_email,
					t`Asked`,
					t`Not asked`,
				),
				title: t`Ask for email?`,
			},
			// One row: whether the start page asks for a label, and what its box asks for.
			"ask-name": {
				body: (
					<Stack gap="md">
						<Controller
							name="default_conversation_ask_for_participant_name"
							control={control}
							render={({ field }) => (
								<Checkbox
									label={
										<FormLabel
											label={t`Ask for a conversation label`}
											isDirty={
												formState.dirtyFields
													.default_conversation_ask_for_participant_name
											}
											error={
												formState.errors
													.default_conversation_ask_for_participant_name
													?.message
											}
										/>
									}
									description={
										<Trans>
											Participants label their conversation on the start page,
											for example Table 3 or Room B.
										</Trans>
									}
									checked={field.value}
									onChange={(e) => field.onChange(e.currentTarget.checked)}
									{...testId("portal-editor-ask-name-checkbox")}
								/>
							)}
						/>
						{v.default_conversation_ask_for_participant_name && (
							<Controller
								name="conversation_ask_for_participant_name_label"
								control={control}
								render={({ field }) => (
									<TextInput
										label={
											<FormLabel
												label={t`What the box asks for`}
												isDirty={
													formState.dirtyFields
														.conversation_ask_for_participant_name_label
												}
											/>
										}
										description={t`Participants read this above the box, for example "Table name or number". Leave it empty for the default.`}
										placeholder={t`Session name`}
										maxLength={NAME_LABEL_MAX}
										error={
											formState.errors
												.conversation_ask_for_participant_name_label
												? t`Keep it to ${NAME_LABEL_MAX} characters.`
												: undefined
										}
										{...field}
										readOnly={readOnly}
										{...testId("portal-editor-name-label-input")}
									/>
								)}
							/>
						)}
					</Stack>
				),
				summary: v.default_conversation_ask_for_participant_name
					? v.conversation_ask_for_participant_name_label?.trim() ||
						t`Session name`
					: t`Not asked`,
				title: t`Conversation label`,
			},
			"auto-titles": {
				beta: true,
				body: (
					<Stack gap="md">
						<Text size="sm" c="dimmed">
							<Trans>
								Generate a short title from each conversation summary. Any name
								the participant entered stays separate.
							</Trans>
						</Text>
						<Controller
							name="enable_ai_title_and_tags"
							control={control}
							render={({ field }) => (
								<Switch
									label={
										<FormLabel
											label={t`Auto-generate titles`}
											isDirty={formState.dirtyFields.enable_ai_title_and_tags}
											error={formState.errors.enable_ai_title_and_tags?.message}
										/>
									}
									checked={field.value}
									onChange={(e) => field.onChange(e.currentTarget.checked)}
									{...testId("portal-editor-auto-titles-switch")}
								/>
							)}
						/>
					</Stack>
				),
				summary: onOff(v.enable_ai_title_and_tags, t`On`, t`Off`),
				title: t`Auto-generate titles`,
			},
			tags: {
				body: <MemoizedProjectTagsInput project={project} />,
				summary:
					tags.length > 0 ? tags.map((tag) => tag.text).join(", ") : nothing,
				title: t`Tags`,
			},
			"title-prompt": {
				body: (
					<Controller
						name="conversation_title_prompt"
						control={control}
						render={({ field }) => (
							<Textarea
								label={
									<FormLabel
										label={t`Custom title prompt`}
										isDirty={formState.dirtyFields.conversation_title_prompt}
										error={formState.errors.conversation_title_prompt?.message}
									/>
								}
								description={
									<Trans>
										Describe how the title should capture the topic of the
										conversation.
									</Trans>
								}
								placeholder={t`e.g. "Use short noun phrases like 'Urban Green Spaces' or 'Youth Employment'. Avoid generic titles."`}
								autosize
								minRows={2}
								{...field}
								{...testId("portal-editor-title-prompt-textarea")}
							/>
						)}
					/>
				),
				summary: v.conversation_title_prompt?.trim() || t`Default`,
				title: t`Custom title prompt`,
			},
		},
	};
};
