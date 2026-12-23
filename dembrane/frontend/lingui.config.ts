import type { LinguiConfig } from "@lingui/conf";
import { formatter } from "@lingui/format-po";

const config: LinguiConfig = {
	catalogs: [
		{
			// Everything except the accounts screens and the error messages; bundled into
			// every first load.
			exclude: [
				"<rootDir>/src/features/accounts/**",
				"<rootDir>/src/lib/errors/messages/**",
				"<rootDir>/src/components/project/templates/**",
				"<rootDir>/src/components/project/digest/**",
				"<rootDir>/src/components/project/portal-editor/**",
				"<rootDir>/src/components/project/brief/**",
				"<rootDir>/src/components/project/advanced/**",
				"<rootDir>/src/components/security/**",
				"<rootDir>/src/components/roles/**",
				"<rootDir>/src/components/deletion/**",
				"<rootDir>/src/components/audit/**",
				"<rootDir>/src/components/timeouts/**",
				"<rootDir>/src/components/twoStep/**",
				"<rootDir>/src/components/organisation/microsoft/**",
				"<rootDir>/src/components/auth/microsoft/**",
				"<rootDir>/src/components/risky/**",
			],
			include: ["src"],
			path: "<rootDir>/src/locales/{locale}",
		},
		{
			// The accounts screens' own catalog, loaded when one of them opens
			// (src/features/accounts/i18n.tsx), so their strings never weigh on the
			// participant portal's first load.
			include: ["<rootDir>/src/features/accounts"],
			path: "<rootDir>/src/features/accounts/locales/{locale}",
		},
		{
			// The template picker's own catalog (ECHO-1053): sixteen templates' names, lines
			// and facts, loaded when the picker opens (src/components/project/templates/i18n.ts).
			include: ["<rootDir>/src/components/project/templates"],
			path: "<rootDir>/src/components/project/templates/locales/{locale}",
		},
		{
			// The context digest's own catalog (ECHO-1055): the drop zone, the review and its
			// messages, loaded when the drop zone first shows (src/components/project/digest/i18n.ts).
			include: ["<rootDir>/src/components/project/digest"],
			path: "<rootDir>/src/components/project/digest/locales/{locale}",
		},
		{
			// The project settings screens' own catalog (ECHO-1060): the portal editor's pages
			// and preview, Brief and Manage's Advanced tab, loaded when one of them opens
			// (src/components/project/portal-editor/i18n.ts).
			include: [
				"<rootDir>/src/components/project/portal-editor",
				"<rootDir>/src/components/project/brief",
				"<rootDir>/src/components/project/advanced",
			],
			path: "<rootDir>/src/components/project/portal-editor/locales/{locale}",
		},
		{
			// Required two-step sign-in: the setup and code screens and the admin's section,
			// loaded when one of them shows (src/components/twoStep/i18n.ts).
			include: ["<rootDir>/src/components/twoStep"],
			path: "<rootDir>/src/components/twoStep/locales/{locale}",
		},
		{
			// Organisation settings > Security and privacy: the page, its tabs and the
			// overview's headings (src/components/security/i18n.ts).
			include: ["<rootDir>/src/components/security"],
			path: "<rootDir>/src/components/security/locales/{locale}",
		},
		{
			// The roles screens' own catalog, loaded when Roles or the access report opens
			// (src/components/roles/i18n.ts).
			include: ["<rootDir>/src/components/roles"],
			path: "<rootDir>/src/components/roles/locales/{locale}",
		},
		{
			// Permanent deletion's own catalog: the "Deleted data" screens and the words of
			// the delete dialogs (src/components/deletion/i18n.ts).
			include: ["<rootDir>/src/components/deletion"],
			path: "<rootDir>/src/components/deletion/locales/{locale}",
		},
		{
			// The audit log's own catalog, loaded when the log shows
			// (src/components/audit/i18n.ts).
			include: ["<rootDir>/src/components/audit"],
			path: "<rootDir>/src/components/audit/locales/{locale}",
		},
		{
			// The time-outs an organisation sets, the ones that apply to a person and the
			// warnings before one, loaded when signed in or when a section shows
			// (src/components/timeouts/i18n.ts).
			include: ["<rootDir>/src/components/timeouts"],
			path: "<rootDir>/src/components/timeouts/locales/{locale}",
		},
		{
			// Microsoft sign-in: organisation settings' card and what the log in pages add,
			// loaded when either shows (src/components/organisation/microsoft/i18n.ts).
			include: [
				"<rootDir>/src/components/organisation/microsoft",
				"<rootDir>/src/components/auth/microsoft",
			],
			path: "<rootDir>/src/components/organisation/microsoft/locales/{locale}",
		},
		{
			// The dialog that guards risky actions, loaded when one opens
			// (src/components/risky/i18n.ts).
			include: ["<rootDir>/src/components/risky"],
			path: "<rootDir>/src/components/risky/locales/{locale}",
		},
		{
			// The friendly message for every error code, loaded with the first error a
			// screen shows (src/lib/errors/present.ts), never in the first load.
			include: ["<rootDir>/src/lib/errors/messages"],
			path: "<rootDir>/src/lib/errors/locales/{locale}",
		},
	],
	fallbackLocales: {
		default: "en-US",
	},
	// File paths without line numbers, so a catalog changes only when its strings do.
	format: formatter({ lineNumbers: false }),
	locales: [
		"en-US",
		"nl-NL",
		"de-DE",
		"fr-FR",
		"es-ES",
		"it-IT",
		"uk-UA",
		"cs-CZ",
	],
	sourceLocale: "en-US",
};

export default config;
