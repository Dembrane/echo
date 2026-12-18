import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Checkbox, Stack, TextInput } from "@mantine/core";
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
 * asking for email on the thank-you page behind its feature flag. The conversation's title
 * is set on Verify's title card.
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
			tags: {
				body: <MemoizedProjectTagsInput project={project} />,
				summary:
					tags.length > 0 ? tags.map((tag) => tag.text).join(", ") : nothing,
				title: t`Tags`,
			},
		},
	};
};
