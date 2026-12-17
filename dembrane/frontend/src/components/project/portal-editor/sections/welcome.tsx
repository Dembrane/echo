import { t } from "@lingui/core/macro";
import { InputDescription, NativeSelect, TextInput } from "@mantine/core";
import { Controller } from "react-hook-form";
import { FormLabel } from "@/components/form/FormLabel";
import { testId } from "@/lib/testUtils";
import { useAboutOptions } from "./about";
import type { SectionContent, SectionProps } from "./types";

export const languageOptions = () => [
	{ label: t`English`, value: "en" },
	{ label: t`Dutch`, value: "nl" },
	{ label: t`German`, value: "de" },
	{ label: t`Spanish`, value: "es" },
	{ label: t`French`, value: "fr" },
	{
		label: t`Italian (only ECHO features, transcription and summaries)`,
		value: "it",
	},
	{
		label: t`Ukrainian (only ECHO features, transcription and summaries)`,
		value: "uk",
	},
	{
		label: t`Czech (only ECHO features, transcription and summaries)`,
		value: "cs",
	},
];

const tutorialOptions = () => [
	{
		label: t`Default - no tutorial (only privacy statements)`,
		value: "none",
	},
	{ label: t`Basic (essential tutorial slides)`, value: "basic" },
	{ label: t`Advanced (tips and best practices)`, value: "advanced" },
];

/** Everything a group sees before recording starts. */
export const useWelcomeOptions = (props: SectionProps): SectionContent => {
	const { page } = props;
	const about = useAboutOptions(props);
	const { control, formState } = page.form;
	const v = page.values;
	const languages = languageOptions();
	const tutorials = tutorialOptions();

	return {
		options: {
			...about.options,
			instructions: {
				body: (
					<InputDescription {...testId("portal-editor-instructions-note")}>
						{t`Card 1 always shows how to record, including keeping the screen lit so the phone does not pause recording.`}
					</InputDescription>
				),
				summary: t`Always shown on Card 1`,
				title: t`Instructions`,
			},
			language: {
				body: (
					<Controller
						name="language"
						control={control}
						render={({ field }) => (
							<NativeSelect
								label={
									<FormLabel
										label={t`Language`}
										isDirty={formState.dirtyFields.language}
										error={formState.errors.language?.message}
									/>
								}
								description={t`This language will be used for the participant portal.`}
								data={languages}
								{...field}
								{...testId("portal-editor-language-select")}
							/>
						)}
					/>
				),
				summary:
					languages.find((l) => l.value === v.language)?.label ?? v.language,
				title: t`Language`,
			},
			title: {
				body: (
					<Controller
						name="default_conversation_title"
						control={control}
						render={({ field }) => (
							<TextInput
								label={
									<FormLabel
										label={t`Page title`}
										isDirty={formState.dirtyFields.default_conversation_title}
										error={formState.errors.default_conversation_title?.message}
									/>
								}
								description={t`Shown at the top of the recording screen. Leave it empty to show "Welcome".`}
								placeholder={t`Welcome`}
								{...field}
								{...testId("portal-editor-page-title-input")}
							/>
						)}
					/>
				),
				summary: v.default_conversation_title?.trim() || t`Welcome`,
				title: t`Page title`,
			},
			tutorial: {
				body: (
					<Controller
						name="default_conversation_tutorial_slug"
						control={control}
						render={({ field }) => (
							<NativeSelect
								label={
									<FormLabel
										label={t`Select tutorial`}
										isDirty={
											formState.dirtyFields.default_conversation_tutorial_slug
										}
										error={
											formState.errors.default_conversation_tutorial_slug
												?.message
										}
									/>
								}
								description={t`Select the instructions that will be shown to participants when they start a conversation`}
								data={tutorials}
								{...field}
								{...testId("portal-editor-tutorial-select")}
							/>
						)}
					/>
				),
				summary:
					tutorials.find(
						(o) => o.value === v.default_conversation_tutorial_slug,
					)?.label ?? "",
				title: t`Tutorial cards`,
			},
		},
	};
};
