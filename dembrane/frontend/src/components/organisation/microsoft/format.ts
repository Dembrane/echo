import { DOCS_BASE_URL } from "@/config";

export const microsoftSignInDocsUrl = (locale: string) =>
	`${DOCS_BASE_URL}/users/host/sign-in-with-microsoft${locale === "nl-NL" ? ".nl-NL" : ""}.html`;
