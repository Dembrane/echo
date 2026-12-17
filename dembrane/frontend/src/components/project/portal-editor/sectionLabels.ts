import { t } from "@lingui/core/macro";
import type { SectionKey } from "./portalForm";

export const sectionTitle = (section: SectionKey): string => {
	switch (section) {
		case "welcome":
			return t`Welcome`;
		case "privacy":
			return t`Privacy`;
		case "explore":
			return t`Conversation cards`;
		case "verify":
			return t({ id: "dashboard.dembrane.verify.title", message: "Verify" });
		case "finish":
			return t`Finish`;
	}
};

/** What a page sets up, in one line under its title. */
export const sectionDescription = (section: SectionKey): string => {
	switch (section) {
		case "welcome":
			return t`Choose the language, welcome, conversation label and tags.`;
		case "privacy":
			return t`Who is responsible for the data and how Incognito mode protects transcripts.`;
		case "explore":
			return t`Arrange your cards and Explore questions in the order groups will see them.`;
		case "verify":
			return t`A short draft participants check and approve before they finish.`;
		case "finish":
			return t`The thank you page participants see at the end.`;
	}
};
