// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { EmailPreferencesCard } from "@/features/account/EmailPreferencesCard";
import {
	legalBasisLabel as customerLegalBasisLabel,
	topicDescription as customerTopicDescription,
	topicLabel as customerTopicLabel,
} from "@/features/account/emailLabels";
import { PublicUnsubscribePage } from "@/features/account/PublicUnsubscribePage";
import type { AutomationDefinitionDto } from "@/features/staff/automations/api";
import { theme } from "@/theme";
import communicationsCases from "../workflows/specs/communications.feature?raw";
import { runFeature } from "../workflows/specs/runFeature";
import type {
	AudiencePreviewResponse,
	DeliverabilityHealthDto,
	EmailCampaignDto,
	EmailConsentEventDto,
	EmailFlowDto,
	EmailSendDto,
	EmailSuppressionDto,
	FlowDryRunResponse,
	InAppAnnouncementDto,
	RenderedEmailPreviewResponse,
} from "./api";
import { estimateEmailsInCsv } from "./BrevoImportModal";
import { CampaignComposerDrawer } from "./CampaignComposerDrawer";
import { CommunicationsPage } from "./CommunicationsPage";
import { FlowDetailDrawer } from "./FlowDetailDrawer";
import {
	exclusionReasonLabel,
	stopConditionLabel,
	wordingVersionCopy,
} from "./labels";

beforeAll(() => {
	Element.prototype.scrollIntoView ??= () => {};
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
	window.ResizeObserver =
		window.ResizeObserver ||
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
}

function renderWithProviders(
	ui: React.ReactNode,
	initialEntries: string[] = ["/staff/communications"],
) {
	const qc = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider theme={theme}>
				<QueryClientProvider client={qc}>
					<MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

const SAMPLE_CAMPAIGN: EmailCampaignDto = {
	alsoPublishAnnouncement: true,
	approvedAt: null,
	approvedBy: null,
	audienceFilter: {
		base: "org_members",
		orgRoles: ["owner", "admin"],
		orgStages: ["customer"],
	},
	bodyMarkdownByLocale: {
		"en-US": "Hello {{first_name}}, we updated our DPA sub-processor list.",
		"nl-NL":
			"Hallo {{first_name}}, wij hebben de subverwerkerslijst bijgewerkt.",
	},
	completedAt: null,
	createdAt: "2026-12-08T10:00:00Z",
	createdBy: "staff-creator",
	ctaByLocale: {},
	failedCount: 0,
	id: "camp-1",
	ignoreFrequencyCap: false,
	linkedAnnouncementId: null,
	linkedResourceId: null,
	linkedResourceVersionId: null,
	messageClass: "product",
	pausedReason: null,
	previewByLocale: {
		"en-US": "New release summary",
		"nl-NL": "Samenvatting nieuwe release",
	},
	proposalId: "prop-1",
	recipientCount: 42,
	replyToEmail: "support@dembrane.com",
	savedViewId: null,
	scheduledAt: null,
	sentCount: 0,
	startedAt: null,
	status: "pending_approval",
	subjectByLocale: {
		"en-US": "Winter product update from dembrane",
		"nl-NL": "Winter productupdate van dembrane",
	},
	suppressedCount: 0,
	title: "Winter release announcement",
	topic: "product_updates",
	updatedAt: "2026-12-08T10:05:00Z",
};

const SAMPLE_FLOW: EmailFlowDto = {
	activatedAt: null,
	active: false,
	createdAt: "2026-12-01T00:00:00Z",
	description: "Three-step onboarding guide for new customer organisations.",
	id: "flow-1",
	maxMarketingPer7d: 2,
	messageClass: "product",
	name: "Organisation onboarding drip",
	quietEndHour: 18,
	quietHoursTz: "Europe/Amsterdam",
	quietStartHour: 8,
	slug: "org_onboarding_drip",
	stats: {
		activeEnrollments: 3,
		completedLast30d: 11,
		sentLast30d: 18,
		stoppedLast30d: 2,
	},
	steps: [
		{
			bodyMarkdownByLocale: {
				"en-US": "Welcome {{first_name}} to {{org_name}}.",
				"nl-NL": "Welkom {{first_name}} bij {{org_name}}.",
			},
			delayHours: 24,
			subjectByLocale: {
				"en-US": "Getting started with dembrane",
				"nl-NL": "Aan de slag met dembrane",
			},
		},
	],
	stopConditions: ["org_created_first_project", "unsubscribed"],
	topic: "onboarding_tips",
	triggerKind: "org_created",
	updatedAt: "2026-12-01T00:00:00Z",
};

const SAMPLE_AUTOMATION: AutomationDefinitionDto = {
	code_hash: "4b2e9c01",
	default_schedule: "15 * * * *",
	description: "The onboarding tips flow for newly created organisations.",
	effective_schedule: "15 * * * *",
	enabled: true,
	event_name: null,
	failed_count_30d: 0,
	input_schema: {},
	last_run_at: "2026-12-08T07:15:00Z",
	last_status: "succeeded",
	name: "Onboarding tips for new organisations",
	next_run_at: "2026-12-09T08:15:00Z",
	run_count: 6,
	schedule_override: null,
	slug: "communications.org_onboarding_tips",
	source_file: "dembrane/platform/packages/staff/src/automations/registry.ts",
	steps: [],
	timezone: "Europe/Amsterdam",
	trigger_kind: "schedule",
	updated_at: "2026-12-01T10:00:00Z",
	workflow_domain: "communications",
};

const SAMPLE_HEALTH: DeliverabilityHealthDto = {
	broadcastStreamConfigured: true,
	complaintRate: 0.0002,
	globalSendingEnabled: true,
	hardBounceRate: 0.004,
	pausedByCircuitBreakerCount: 0,
	totalBounced: 2,
	totalComplained: 0,
	totalSent: 500,
	totalSuppressed: 14,
	windowDays: 30,
};

const SAMPLE_PREVIEW: AudiencePreviewResponse = {
	appliedFilter: { base: "org_members", orgStages: ["customer"] },
	byLocale: { "en-US": 24, "nl-NL": 18 },
	eligibleCount: 42,
	excludedCounts: {
		demoOrg: 2,
		freeTierNotEligibleForSoftOptIn: 7,
		frequencyCapped: 1,
		missingExplicitConsent: 4,
		staff: 3,
		suppressed: 5,
		unsubscribedTopic: 2,
		unverifiedOrSuspended: 1,
	},
	missingLocalesFallbackToEn: [],
	sampleRecipients: [
		{
			email: "alice@municipality.nl",
			legalBasis: "soft_opt_in",
			locale: "nl-NL",
			name: "Alice",
			orgName: "Gemeente Utrecht",
			source: "org_membership",
		},
	],
};

function expectFullEstimate() {
	const summary = within(
		screen.getByRole("status", { name: "Audience estimate" }),
	);
	expect(summary.getByText("42")).toBeTruthy();
	expect(summary.getByText("25")).toBeTruthy();
	const details = summary
		.getAllByRole("term")
		.map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
	expect(Object.fromEntries(details)).toEqual({
		"Demo organisation": "2",
		"Frequency cap reached": "1",
		"No explicit opt-in": "4",
		"No paid plan or explicit opt-in": "7",
		Staff: "3",
		Suppressed: "5",
		"Unsubscribed from this topic": "2",
		"Unverified or suspended": "1",
	});
}

const SAMPLE_RENDER: RenderedEmailPreviewResponse = {
	headers: {
		"List-Unsubscribe": "<https://app.dembrane.com/unsubscribe/tok>",
	},
	html: "<html><body><h1>dembrane</h1><p>Hello Alice</p></body></html>",
	locale: "en-US",
	recipientEmail: "alice@municipality.nl",
	subject: "Winter product update from dembrane",
	text: "Hello Alice",
	unknownVariables: [],
};

const SAMPLE_CONSENT_EVENT: EmailConsentEventDto = {
	action: "opt_in",
	appUserId: "user-1",
	createdAt: "2026-12-07T09:15:00Z",
	email: "alice@municipality.nl",
	emailHash: "a1b2c3d4e5f607080910111213141516",
	id: "ev-1",
	legalBasis: "explicit_consent",
	source: "signup_checkbox",
	topic: "product_updates",
	wordingVersion: "v1_signup_2026_12",
};

const SAMPLE_SUPPRESSION: EmailSuppressionDto = {
	createdAt: "2026-12-06T12:00:00Z",
	diagnostic: "550 5.1.1 User unknown",
	emailHash: "f0e1d2c3b4a5968778695a4b3c2d1e0f",
	provider: "lettermint",
	reason: "hard_bounce",
	softBounceCount: 0,
};

function installStandardFetchMock(overrides?: {
	meId?: string;
	policies?: string[];
	readOnly?: string[];
	campaign?: Partial<EmailCampaignDto>;
	saveFails?: boolean;
	failViews?: () => boolean;
	onPost?: (url: string, body: unknown) => Response | Promise<Response> | null;
}) {
	const calls: Array<{ method: string; url: string; body?: unknown }> = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = String(input);
		const method = (init?.method ?? "GET").toUpperCase();
		const body =
			typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
		calls.push({ body, method, url });
		if (overrides?.saveFails && method === "PATCH")
			return jsonResponse({ message: "Save failed" }, 409);

		if (method === "POST" && overrides?.onPost) {
			const custom = overrides.onPost(url, body);
			if (custom) return custom;
		}

		if (url.includes("/v2/me/email-preferences")) {
			return jsonResponse({
				email: "alice@municipality.nl",
				globallySuppressed: false,
				isPaidOrgMember: true,
				mandatoryNotices: [
					{ alwaysOn: true, key: "auth_and_transactional" },
					{ alwaysOn: true, key: "security_advisories" },
					{ alwaysOn: true, key: "legal_and_subprocessors" },
					{ alwaysOn: true, key: "billing_and_account" },
				],
				topics: [
					{
						effectiveDefault: "soft_opt_in",
						legalBasis: "soft_opt_in",
						subscribed: true,
						topic: "product_updates",
						updatedAt: null,
						wordingVersion: "soft_opt_in_paid_org_v1",
					},
					{
						effectiveDefault: "opt_in_required",
						legalBasis: "explicit_consent",
						subscribed: false,
						topic: "events_and_community",
						updatedAt: "2026-12-07T09:15:00Z",
						wordingVersion: "v1_events_2026_12",
					},
				],
			});
		}

		if (url.includes("/v2/me/announcements")) {
			const banners: InAppAnnouncementDto[] = [
				{
					created_at: "2026-12-08T10:00:00Z",
					expires_at: "2099-12-31T23:59:59",
					id: "ann-active-1",
					level: "urgent",
					translations: [
						{
							languages_code: "en-US",
							message: "Scheduled maintenance tonight at 23:00 CET.",
							title: "Scheduled maintenance window",
						},
						{
							languages_code: "nl-NL",
							message: "Gepland onderhoud vanavond om 23:00 CET.",
							title: "Gepland onderhoud",
						},
					],
				},
				{
					created_at: "2026-11-01T10:00:00Z",
					expires_at: "2026-11-15T10:00:00",
					id: "ann-retired-1",
					level: "info",
					translations: [
						{
							languages_code: "en-US",
							message: "Completed rollout notice.",
							title: "November rollout completed",
						},
					],
				},
			];
			return jsonResponse(banners);
		}

		if (url.includes("/v2/admin/announcements/") && method === "PATCH") {
			return jsonResponse({
				expires_at: "2026-12-09T09:00:00",
				id: "ann-active-1",
			});
		}

		if (url.includes("/v2/admin/announcements") && method === "POST") {
			return jsonResponse(
				{
					expires_at: "2026-12-16T10:00:00",
					id: "ann-created-1",
					level: "info",
					translations: [],
				},
				201,
			);
		}

		if (url.endsWith("/v2/me") || url.includes("/v2/me?")) {
			return jsonResponse({
				directus_user_id: overrides?.meId ?? "staff-creator",
				display_name: "Staff Member",
				email: "staff@dembrane.com",
				id: overrides?.meId ?? "staff-creator",
				is_staff: true,
				staff_policies: overrides?.policies ?? [
					"staff:announcements",
					"staff:communications_send",
					"staff:accounts",
					"staff:automations",
				],
				staff_read_only: overrides?.readOnly ?? [],
			});
		}

		if (url.includes("/v2/admin/views")) {
			const key = new URL(url, "http://localhost").searchParams.get(
				"object_key",
			);
			if (key === "organisation") {
				if (overrides?.failViews?.())
					return jsonResponse({ code: "internal.unavailable" }, 503);
				return jsonResponse({
					views: [
						{
							id: "customer-view",
							name: "Current customers",
							object_key: key,
							state: {
								filters: [
									{ field: "segment", operator: "eq", value: "customer" },
								],
							},
						},
					],
				});
			}
			return jsonResponse({ views: [] });
		}

		if (url.includes("/v2/admin/resources")) {
			return jsonResponse({ resources: [] });
		}

		if (url.includes("/v2/admin/communications/deliverability")) {
			return jsonResponse(SAMPLE_HEALTH);
		}

		if (url.includes("/v2/admin/communications/campaigns/camp-sent/sends")) {
			const sends: EmailSendDto[] = [
				{
					appUserId: "u-1",
					campaignId: "camp-sent",
					createdAt: "2026-12-08T10:00:00Z",
					errorMessage: null,
					flowEnrollmentId: null,
					flowId: null,
					id: "send-1",
					idempotencyKey: "idem-1",
					locale: "nl-NL",
					messageClass: "product",
					orgId: "org-1",
					provider: "lettermint",
					providerMessageId: "msg-1",
					recipientEmail: "alice@municipality.nl",
					sentAt: "2026-12-08T10:01:00Z",
					status: "sent",
					stepIndex: null,
					subject: "Winter release",
					topic: "product_updates",
				},
				{
					appUserId: "u-2",
					campaignId: "camp-sent",
					createdAt: "2026-12-08T10:00:00Z",
					errorMessage: "Hard bounce 550",
					flowEnrollmentId: null,
					flowId: null,
					id: "send-2",
					idempotencyKey: "idem-2",
					locale: "en-US",
					messageClass: "product",
					orgId: "org-2",
					provider: "lettermint",
					providerMessageId: "msg-2",
					recipientEmail: "bounce@example.org",
					sentAt: "2026-12-08T10:01:05Z",
					status: "bounced",
					stepIndex: null,
					subject: "Winter release",
					topic: "product_updates",
				},
			];
			return jsonResponse({ sends, total: 2 });
		}

		if (
			url.includes(
				"/v2/admin/communications/campaigns/camp-sent/preview-render",
			)
		) {
			return jsonResponse(SAMPLE_RENDER);
		}

		if (url.includes("/v2/admin/communications/campaigns/camp-sent")) {
			return jsonResponse({
				campaign: {
					...SAMPLE_CAMPAIGN,
					completedAt: "2026-12-08T10:05:00Z",
					failedCount: 1,
					id: "camp-sent",
					recipientCount: 2,
					sentCount: 1,
					status: "sent",
					suppressedCount: 0,
				},
				sendsSummary: {
					bounced: 1,
					complained: 0,
					failed: 0,
					queued: 0,
					sent: 1,
					suppressed: 0,
				},
			});
		}

		if (
			url.includes("/v2/admin/communications/campaigns/camp-1/preview-render")
		) {
			return jsonResponse(SAMPLE_RENDER);
		}

		if (url.includes("/v2/admin/communications/campaigns/camp-1")) {
			return jsonResponse({
				campaign: { ...SAMPLE_CAMPAIGN, ...overrides?.campaign },
				sendsSummary: {
					bounced: 0,
					complained: 0,
					failed: 0,
					queued: 0,
					sent: 0,
					suppressed: 0,
				},
			});
		}

		if (url.includes("/v2/admin/communications/campaigns")) {
			return jsonResponse({ campaigns: [SAMPLE_CAMPAIGN], total: 1 });
		}

		if (url.includes("/v2/admin/communications/audience/preview")) {
			return jsonResponse(SAMPLE_PREVIEW);
		}

		if (url.includes("/v2/admin/communications/flows/flow-1/dry-run")) {
			const dryRun: FlowDryRunResponse = {
				candidates: [
					{
						eligible: true,
						excludedReason: null,
						locale: "nl-NL",
						orgName: "Gemeente Utrecht",
						recipientEmail: "alice@municipality.nl",
						triggerEntityId: "org-1",
					},
				],
				wouldEnrollCount: 1,
			};
			return jsonResponse(dryRun);
		}

		if (url.includes("/v2/admin/communications/flows/flow-1/enrollments")) {
			return jsonResponse({ enrollments: [], total: 0 });
		}

		if (url.includes("/v2/admin/communications/flows/flow-1")) {
			return jsonResponse({ flow: SAMPLE_FLOW });
		}

		if (url.includes("/v2/admin/communications/flows")) {
			return jsonResponse({ flows: [SAMPLE_FLOW] });
		}

		if (url.includes("/v2/admin/communications/contacts")) {
			return jsonResponse({ contacts: [], total: 0 });
		}

		if (url.includes("/v2/admin/communications/consent-events")) {
			return jsonResponse({ events: [SAMPLE_CONSENT_EVENT], total: 1 });
		}

		if (url.includes("/v2/admin/communications/suppressions/import")) {
			return jsonResponse({
				alreadySuppressedCount: 1,
				countsByReason: {
					admin: 0,
					complaint: 0,
					erasure: 0,
					hard_bounce: 1,
					unsubscribe_all: 1,
				},
				importedCount: 2,
				invalidRowsCount: 0,
			});
		}

		if (url.includes("/v2/admin/communications/suppressions")) {
			return jsonResponse({
				countsByReason: {
					admin: 0,
					complaint: 0,
					erasure: 0,
					hard_bounce: 1,
					unsubscribe_all: 0,
				},
				suppressions: [SAMPLE_SUPPRESSION],
				total: 1,
			});
		}

		if (url.includes("/v2/admin/automations")) {
			return jsonResponse({ automations: [SAMPLE_AUTOMATION] });
		}

		return jsonResponse({});
	});
	return calls;
}

it("estimates distinct addresses in long lists without counting empty domain labels", () => {
	const csv = [
		"a".repeat(100_000),
		'"A@b.example";1',
		"a@b.example",
		"bad@b..example",
		"b@c.example,1",
	].join("\n");
	expect(estimateEmailsInCsv(csv)).toBe(2);
});

describe("Saved organisation audiences", () => {
	const picker = () =>
		screen.getByLabelText("Saved organisation view", {
			selector: "input",
		}) as HTMLInputElement;
	const previews = (calls: ReturnType<typeof installStandardFetchMock>) =>
		calls.filter((c) => c.url.includes("/audience/preview")).map((c) => c.body);

	it("reads the organisation table in the explorer and clears the previous estimate when the rules change", async () => {
		const calls = installStandardFetchMock();
		renderWithProviders(<CommunicationsPage />, [
			"/staff/communications?tab=consent",
		]);
		const evaluate = await screen.findByRole("button", {
			name: "Check eligibility",
		});
		const views = await screen.findByLabelText("Saved view (optional)", {
			selector: "input",
		});
		fireEvent.click(views);
		fireEvent.click(
			await screen.findByRole("option", { name: "Current customers" }),
		);
		expect(
			screen.queryByLabelText("Organisation roles", { selector: "input" }),
		).toBeNull();
		fireEvent.click(evaluate);
		await screen.findByText("No paid plan or explicit opt-in");
		expectFullEstimate();
		expect(
			screen.getByText(/Customer · All tiers · All organisation roles/),
		).toBeTruthy();
		expect(previews(calls)).toEqual([
			expect.objectContaining({ savedViewId: "customer-view" }),
		]);
		fireEvent.click(
			screen.getByLabelText("Contact source", { selector: "input" }),
		);
		fireEvent.click(
			await screen.findByRole("option", { name: "Training attendees" }),
		);
		expect(screen.queryByText("No paid plan or explicit opt-in")).toBeNull();
		expect(previews(calls)).toHaveLength(1);
	});
	it("only evaluates on request and ignores a late sample after the contact source changes", async () => {
		let finish!: (result: Response) => void;
		const pending = new Promise<Response>((resolve) => {
			finish = resolve;
		});
		const calls = installStandardFetchMock({
			onPost: (url) => (url.includes("/audience/preview") ? pending : null),
		});
		renderWithProviders(<CommunicationsPage />, [
			"/staff/communications?tab=consent",
		]);
		const evaluate = await screen.findByRole("button", {
			name: "Check eligibility",
		});
		expect(previews(calls)).toEqual([]);
		fireEvent.click(evaluate);
		await waitFor(() => expect(previews(calls)).toHaveLength(1));
		fireEvent.click(
			screen.getByLabelText("Contact source", { selector: "input" }),
		);
		fireEvent.click(
			await screen.findByRole("option", { name: "Training attendees" }),
		);
		await act(async () => {
			finish(
				jsonResponse({
					...SAMPLE_PREVIEW,
					sampleRecipients: SAMPLE_PREVIEW.sampleRecipients.map(
						(recipient) => ({ ...recipient, email: "old-sample@example.test" }),
					),
				}),
			);
			await pending;
		});
		expect(screen.queryByText("No paid plan or explicit opt-in")).toBeNull();
		expect(screen.queryByText("old-sample@example.test")).toBeNull();
	});

	it("blocks an incompatible saved role filter until the author changes the contact source", async () => {
		const calls = installStandardFetchMock({
			campaign: {
				audienceFilter: { base: "room_people" },
				savedViewId: "customer-view",
				status: "draft",
			},
			onPost: (url, body) => {
				if (!url.includes("/audience/preview")) return null;
				const source = (body as { audienceFilter: { base: string } })
					.audienceFilter.base;
				return source === "room_people"
					? jsonResponse(
							{
								code: "validation.invalid_input",
								params: {
									fields: [{ code: "field.invalid", field: "savedViewId" }],
								},
							},
							422,
						)
					: jsonResponse(SAMPLE_PREVIEW);
			},
		});
		renderWithProviders(
			<CampaignComposerDrawer campaignId="camp-1" onClose={() => {}} />,
		);
		const check = await screen.findByRole("button", {
			name: "Check eligibility",
		});
		await waitFor(() => expect(picker().value).toBe("Current customers"));
		fireEvent.click(check);
		await screen.findByText(/A role filter requires organisation members/);
		const submit = screen.getByRole("button", {
			name: "Submit for approval",
		}) as HTMLButtonElement;
		expect(submit.disabled).toBe(true);
		expect(screen.queryByText("eligible recipients")).toBeNull();
		fireEvent.click(
			screen.getByLabelText("Contact source", { selector: "input" }),
		);
		fireEvent.click(
			await screen.findByRole("option", { name: "Organisation members" }),
		);
		fireEvent.click(check);
		await screen.findByText(/Customer · All tiers · All organisation roles/);
		expect(submit.disabled).toBe(false);
		expect(previews(calls).at(-1)).toMatchObject({
			audienceFilter: { base: "org_members" },
			savedViewId: "customer-view",
		});
	});
	it("shows service contacts with a saved view and clears them when changing class", async () => {
		const calls = installStandardFetchMock({
			campaign: {
				audienceFilter: {
					base: "org_members",
					includeGovernanceContacts: true,
				},
				messageClass: "service",
				savedViewId: "customer-view",
				status: "draft",
				topic: null,
			},
		});
		renderWithProviders(
			<CampaignComposerDrawer campaignId="camp-1" onClose={() => {}} />,
		);
		await waitFor(() => expect(picker().value).toBe("Current customers"));
		const contacts = /Include billing and data owner/;
		expect(
			(screen.getByRole("checkbox", { name: contacts }) as HTMLInputElement)
				.checked,
		).toBe(true);
		fireEvent.click(
			screen.getByLabelText("Message class", { selector: "input" }),
		);
		fireEvent.click(await screen.findByRole("option", { name: /^Product/ }));
		expect(screen.queryByRole("checkbox", { name: contacts })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Check eligibility" }));
		await waitFor(() =>
			expect(previews(calls).at(-1)).toMatchObject({
				audienceFilter: {
					base: "org_members",
					includeGovernanceContacts: false,
				},
				messageClass: "product",
				savedViewId: "customer-view",
			}),
		);
	});
	it("keeps the existing draft blocked until the saved organisation view can be read", async () => {
		let available = false;
		const calls = installStandardFetchMock({
			campaign: { savedViewId: "customer-view", status: "draft" },
			failViews: () => !available,
		});
		renderWithProviders(
			<CampaignComposerDrawer campaignId="camp-1" onClose={() => {}} />,
		);
		const retry = await screen.findByRole("button", {
			name: "Retry loading saved views",
		});
		const submit = screen.getByRole("button", {
			name: "Submit for approval",
		}) as HTMLButtonElement;
		expect(submit.disabled).toBe(true);
		expect(previews(calls)).toEqual([]);
		available = true;
		fireEvent.click(retry);
		await waitFor(() => expect(picker().value).toBe("Current customers"));
		expect(submit.disabled).toBe(false);
		fireEvent.click(screen.getByRole("button", { name: "Check eligibility" }));
		await waitFor(() =>
			expect(previews(calls)).toContainEqual(
				expect.objectContaining({ savedViewId: "customer-view" }),
			),
		);
	});
	it.each(["pending_approval", "approved", "scheduled"] as const)(
		"shows the exact audience rules submitted for a %s campaign even when the view changes",
		async (status) => {
			const calls = installStandardFetchMock({
				campaign: {
					audienceFilter: { base: "org_members", orgStages: ["churned"] },
					savedViewId: "customer-view",
					status,
				},
			});
			renderWithProviders(
				<CampaignComposerDrawer campaignId="camp-1" onClose={() => {}} />,
			);
			await screen.findByText(/estimate uses the rules saved for approval/);
			expect(
				screen.getByText(/Churned · All tiers · All organisation roles/),
			).toBeTruthy();
			fireEvent.click(
				screen.getByRole("button", { name: "Check eligibility" }),
			);
			await waitFor(() =>
				expect(previews(calls)).toContainEqual(
					expect.objectContaining({
						audienceFilter: { base: "org_members", orgStages: ["churned"] },
						savedViewId: null,
					}),
				),
			);
			for (const body of previews(calls))
				expect(body).toMatchObject({ savedViewId: null });
		},
	);
	it("does not submit a view-based draft after losing access to its source", async () => {
		const calls = installStandardFetchMock({
			campaign: { savedViewId: "customer-view", status: "draft" },
			policies: ["staff:announcements"],
		});
		renderWithProviders(
			<CampaignComposerDrawer campaignId="camp-1" onClose={() => {}} />,
		);
		await screen.findByPlaceholderText("Saved view requires account access");
		for (const name of [
			"Check eligibility",
			"Save draft",
			"Submit for approval",
		]) {
			expect(
				(screen.getByRole("button", { name }) as HTMLButtonElement).disabled,
			).toBe(true);
		}
		expect(calls.filter((c) => c.url.includes("/views"))).toEqual([]);
		expect(previews(calls)).toEqual([]);
	});
});

describe("CommunicationsPage", () => {
	it("renders all four tabs with campaigns, flows, consent quarantine, and Brevo CSV import", async () => {
		const calls = installStandardFetchMock();

		renderWithProviders(<CommunicationsPage />);

		// Tab 1: Campaigns & announcements
		expect(await screen.findByText("Winter release announcement")).toBeTruthy();
		expect(screen.getByText("Sent last 30d")).toBeTruthy();
		expect(screen.getByText("Active bounce rate")).toBeTruthy();

		expect(screen.getByText("Suppressed addresses")).toBeTruthy();
		expect(screen.queryByText(/HMAC/i)).toBeNull();

		// Tab 2: Automations, one email automation per row
		expect(screen.queryByRole("tab", { name: /Automated flows/i })).toBeNull();
		fireEvent.click(screen.getByRole("tab", { name: /^Automations$/i }));
		expect(
			await screen.findByText("Onboarding tips for new organisations"),
		).toBeTruthy();
		expect(
			calls.some(
				(c) =>
					c.url.includes("/v2/admin/automations") &&
					c.url.includes("domain=communications"),
			),
		).toBe(true);

		// Tab 3: Audiences & consent
		fireEvent.click(screen.getByRole("tab", { name: /Audiences & consent/i }));
		expect(
			await screen.findByText("Participant data stays out of email audiences"),
		).toBeTruthy();
		expect(await screen.findByText("v1_signup_2026_12")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: /Check eligibility/i }));
		expect(
			await screen.findByText("No paid plan or explicit opt-in"),
		).toBeTruthy();

		// Tab 4: Suppressions & deliverability
		fireEvent.click(
			screen.getByRole("tab", { name: /Suppressions & deliverability/i }),
		);
		expect(
			await screen.findByText("Open & click pixel tracking: Disabled"),
		).toBeTruthy();
		expect(await screen.findByText("Suppressed #1")).toBeTruthy();
		expect(screen.queryByText(/sha256:f0e1d2c3b4a5/i)).toBeNull();

		// Brevo CSV import modal
		fireEvent.click(screen.getByRole("button", { name: "Import Brevo CSV" }));
		const textarea = await screen.findByLabelText(/Paste CSV contents/i);
		fireEvent.change(textarea, {
			target: {
				value: "EMAIL\nblocked1@example.org\nblocked2@example.org",
			},
		});
		expect(
			await screen.findByText("2 unique email addresses detected"),
		).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", { name: "Import and hash suppressions" }),
		);
		expect(await screen.findByText(/2 new hashes added/i)).toBeTruthy();
		expect(
			calls.some(
				(c) =>
					c.method === "POST" &&
					c.url.includes("/v2/admin/communications/suppressions/import"),
			),
		).toBe(true);
	});
});

describe("CampaignComposerDrawer", () => {
	it("disables self-approval when current staff user created the campaign", async () => {
		installStandardFetchMock({ meId: "staff-creator" });

		renderWithProviders(
			<CampaignComposerDrawer campaignId="camp-1" onClose={() => {}} />,
		);

		const approveBtn = await screen.findByRole("button", {
			name: "Approve campaign",
		});
		expect((approveBtn as HTMLButtonElement).disabled).toBe(true);
		expect(
			screen.getByText(
				/another staff member with send permission must approve/i,
			),
		).toBeTruthy();
	});

	it("allows a second staff reviewer to approve and renders live preview", async () => {
		installStandardFetchMock({ meId: "staff-reviewer-2" });

		renderWithProviders(
			<CampaignComposerDrawer campaignId="camp-1" onClose={() => {}} />,
		);

		const approveBtn = await screen.findByRole("button", {
			name: "Approve campaign",
		});
		await waitFor(() => {
			expect((approveBtn as HTMLButtonElement).disabled).toBe(false);
		});

		fireEvent.click(screen.getByRole("button", { name: "Check eligibility" }));
		expect(await screen.findByText("eligible recipients")).toBeTruthy();
		expectFullEstimate();

		fireEvent.click(screen.getByRole("button", { name: "Render preview" }));
		const iframe = await screen.findByTitle("Rendered email preview");
		expect(iframe.getAttribute("sandbox")).toBe("");
	});
});

describe("PublicUnsubscribePage", () => {
	it("is Safe-Links-proof: GET on mount never mutates until Confirm unsubscribe is clicked", async () => {
		const calls: Array<{ method: string; url: string; body?: unknown }> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = (init?.method ?? "GET").toUpperCase();
			const body =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ body, method, url });

			if (method === "GET") {
				return jsonResponse({
					globallyUnsubscribed: false,
					locale: "en-US",
					maskedEmail: "a***@municipality.nl",
					targetTopic: "product_updates",
					topics: {
						events_and_community: false,
						onboarding_tips: true,
						product_updates: true,
						usage_reviews: true,
					},
					valid: true,
				});
			}

			return jsonResponse({
				globallyUnsubscribed: false,
				ok: true,
				topics: {
					events_and_community: false,
					onboarding_tips: true,
					product_updates: false,
					usage_reviews: true,
				},
			});
		});

		renderWithProviders(
			<Routes>
				<Route path="/unsubscribe/:token" element={<PublicUnsubscribePage />} />
			</Routes>,
			["/unsubscribe/safe-token-123"],
		);

		expect(await screen.findByText("a***@municipality.nl")).toBeTruthy();
		// Safe Links prefetch proof: only GET fired on mount, zero POSTs.
		expect(calls.filter((c) => c.method === "GET")).toHaveLength(1);
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);

		// Explicit human click triggers POST with M1's exact { mode } payload.
		fireEvent.click(
			screen.getByRole("button", { name: "Confirm unsubscribe" }),
		);
		expect(await screen.findByText("You have been unsubscribed")).toBeTruthy();
		const postCalls = calls.filter((c) => c.method === "POST");
		expect(postCalls).toHaveLength(1);
		expect(postCalls[0]?.body).toEqual({ mode: "topic" });
	});

	it("sends mode: all when unsubscribing from all non-essential emails", async () => {
		const calls: Array<{ method: string; url: string; body?: unknown }> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = (init?.method ?? "GET").toUpperCase();
			const body =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ body, method, url });

			if (method === "GET") {
				return jsonResponse({
					globallyUnsubscribed: false,
					locale: "en-US",
					maskedEmail: "a***@municipality.nl",
					targetTopic: "product_updates",
					topics: {
						events_and_community: false,
						onboarding_tips: true,
						product_updates: true,
						usage_reviews: true,
					},
					valid: true,
				});
			}

			return jsonResponse({
				globallyUnsubscribed: true,
				ok: true,
				topics: {
					events_and_community: false,
					onboarding_tips: false,
					product_updates: false,
					usage_reviews: false,
				},
			});
		});

		renderWithProviders(
			<Routes>
				<Route path="/unsubscribe/:token" element={<PublicUnsubscribePage />} />
			</Routes>,
			["/unsubscribe/all-token-456"],
		);

		expect(await screen.findByText("a***@municipality.nl")).toBeTruthy();
		fireEvent.click(
			screen.getByRole("switch", {
				name: /Unsubscribe from all non-essential emails/i,
			}),
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Confirm unsubscribe" }),
		);
		expect(await screen.findByText("You have been unsubscribed")).toBeTruthy();
		const postCalls = calls.filter((c) => c.method === "POST");
		expect(postCalls).toHaveLength(1);
		expect(postCalls[0]?.body).toEqual({ mode: "all" });
	});

	it("disables already-unsubscribed topics and prevents lifting global suppression", async () => {
		const calls: Array<{ method: string; body?: unknown }> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
			const method = (init?.method ?? "GET").toUpperCase();
			const body =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ body, method });

			return jsonResponse({
				globallyUnsubscribed: true,
				locale: "en-US",
				maskedEmail: "a***@municipality.nl",
				targetTopic: "product_updates",
				topics: {
					events_and_community: false,
					onboarding_tips: false,
					product_updates: false,
					usage_reviews: false,
				},
				valid: true,
			});
		});

		renderWithProviders(
			<Routes>
				<Route path="/unsubscribe/:token" element={<PublicUnsubscribePage />} />
			</Routes>,
			["/unsubscribe/global-locked-token"],
		);

		expect(await screen.findByText("a***@municipality.nl")).toBeTruthy();

		const globalSwitch = screen.getByRole("switch", {
			name: /Unsubscribe from all non-essential emails/i,
		}) as HTMLInputElement;
		expect(globalSwitch.checked).toBe(true);
		expect(globalSwitch.disabled).toBe(true);

		for (const label of [
			"Product updates",
			"Onboarding tips",
			"Usage reviews",
			"Events and community",
		]) {
			const topicSwitch = screen.getByRole("switch", {
				name: label,
			}) as HTMLInputElement;
			expect(topicSwitch.checked).toBe(false);
			expect(topicSwitch.disabled).toBe(true);
		}

		expect(
			screen.getAllByText(
				"Already unsubscribed. To re-subscribe, log in to your account settings.",
			).length,
		).toBeGreaterThanOrEqual(4);

		const submitBtn = screen.getByRole("button", {
			name: "Confirm unsubscribe",
		}) as HTMLButtonElement;
		expect(submitBtn.disabled).toBe(true);
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
	});

	it("shows a clean confirmation when response indicates alreadyErased", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			jsonResponse({
				alreadyErased: true,
				globallyUnsubscribed: true,
				locale: "en-US",
				maskedEmail: "a***@municipality.nl",
				targetTopic: "product_updates",
				topics: {
					events_and_community: false,
					onboarding_tips: false,
					product_updates: false,
					usage_reviews: false,
				},
				valid: true,
			}),
		);

		renderWithProviders(
			<Routes>
				<Route path="/unsubscribe/:token" element={<PublicUnsubscribePage />} />
			</Routes>,
			["/unsubscribe/erased-token"],
		);

		expect(await screen.findByText("Address already removed")).toBeTruthy();
		expect(
			screen.getByText(/has already been removed from dembrane/i),
		).toBeTruthy();
		expect(screen.queryByRole("switch")).toBeNull();
	});

	it("shows a clean confirmation when POST response indicates alreadyErased", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
			const method = (init?.method ?? "GET").toUpperCase();
			if (method === "GET") {
				return jsonResponse({
					globallyUnsubscribed: false,
					locale: "en-US",
					maskedEmail: "a***@municipality.nl",
					targetTopic: "product_updates",
					topics: {
						events_and_community: false,
						onboarding_tips: false,
						product_updates: true,
						usage_reviews: false,
					},
					valid: true,
				});
			}

			return jsonResponse({
				alreadyErased: true,
				globallyUnsubscribed: true,
				ok: true,
				topics: {
					events_and_community: false,
					onboarding_tips: false,
					product_updates: false,
					usage_reviews: false,
				},
			});
		});

		renderWithProviders(
			<Routes>
				<Route path="/unsubscribe/:token" element={<PublicUnsubscribePage />} />
			</Routes>,
			["/unsubscribe/post-erased-token"],
		);

		expect(await screen.findByText("a***@municipality.nl")).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", { name: "Confirm unsubscribe" }),
		);
		expect(await screen.findByText("Address already removed")).toBeTruthy();
		expect(
			screen.getByText(/will not receive non-essential emails/i),
		).toBeTruthy();
	});
});

describe("EmailPreferencesCard", () => {
	it("displays optional topic switches and locked mandatory notices and patches changes", async () => {
		const calls = installStandardFetchMock();

		renderWithProviders(<EmailPreferencesCard />);

		expect(await screen.findByText("Product updates")).toBeTruthy();
		expect(screen.getByText("Legal and sub-processor notices")).toBeTruthy();
		expect(screen.getAllByText("Always on")).toHaveLength(4);

		const toggle = screen.getByRole("switch", { name: "Product updates" });
		fireEvent.click(toggle);

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "PATCH" &&
						c.url.includes("/v2/me/email-preferences") &&
						JSON.stringify(c.body) ===
							JSON.stringify({ topics: { product_updates: false } }),
				),
			).toBe(true);
		});

		fireEvent.click(
			screen.getByRole("button", {
				name: "Unsubscribe from all optional emails",
			}),
		);

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "PATCH" &&
						c.url.includes("/v2/me/email-preferences") &&
						JSON.stringify(c.body) ===
							JSON.stringify({ unsubscribeAllOptional: true }),
				),
			).toBe(true);
		});
	});

	it("shows plain customer-facing legal basis and Opted out for disabled topics", async () => {
		installStandardFetchMock();

		renderWithProviders(<EmailPreferencesCard />);

		expect(await screen.findByText("Events and community")).toBeTruthy();
		expect(screen.getByText("Customer opt-in")).toBeTruthy();
		expect(screen.queryByText(/Tw Art\. 11\.7/)).toBeNull();
		expect(screen.getByText("Opted out")).toBeTruthy();
		expect(screen.queryByText("Explicit opt-in")).toBeNull();
		expect(screen.queryByText("Explicit consent")).toBeNull();
	});

	it("renders a translated fallback instead of raw keys for unknown mandatory notices", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			jsonResponse({
				email: "alice@municipality.nl",
				globallySuppressed: false,
				isPaidOrgMember: true,
				mandatoryNotices: [{ alwaysOn: true, key: "future_regulatory_notice" }],
				topics: [],
			}),
		);

		renderWithProviders(<EmailPreferencesCard />);

		expect(await screen.findByText("Service notice")).toBeTruthy();
		expect(screen.queryByText("future_regulatory_notice")).toBeNull();
	});
});

describe("Wave 2C regressions and features", () => {
	it("manages in-app announcements in the In-app banners tab (list, publish, retire)", async () => {
		const calls = installStandardFetchMock();

		renderWithProviders(<CommunicationsPage />);

		fireEvent.click(screen.getByRole("tab", { name: /In-app banners/i }));
		expect(
			await screen.findByText("Scheduled maintenance window"),
		).toBeTruthy();
		expect(screen.getByText("November rollout completed")).toBeTruthy();

		// Retire active announcement
		fireEvent.click(screen.getByRole("button", { name: /Retire now/i }));
		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "PATCH" &&
						c.url.includes("/v2/admin/announcements/ann-active-1"),
				),
			).toBe(true);
		});

		// Publish new bilingual banner
		fireEvent.click(screen.getByRole("button", { name: /New in-app banner/i }));
		fireEvent.change(await screen.findByLabelText("English title"), {
			target: { value: "New release available" },
		});
		fireEvent.change(screen.getByLabelText("English message (Markdown)"), {
			target: { value: "dembrane 2.4 is now live." },
		});
		fireEvent.change(screen.getByLabelText("Dutch title"), {
			target: { value: "Nieuwe release beschikbaar" },
		});
		fireEvent.change(screen.getByLabelText("Dutch message (Markdown)"), {
			target: { value: "dembrane 2.4 is nu live." },
		});
		fireEvent.click(screen.getByRole("button", { name: "Publish banner" }));

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "POST" && c.url.includes("/v2/admin/announcements"),
				),
			).toBe(true);
		});
	});

	it("allows opt-out-only per-topic updates via mode: custom on PublicUnsubscribePage", async () => {
		const calls: Array<{ method: string; body: unknown }> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
			const method = (init?.method ?? "GET").toUpperCase();
			const body =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ body, method });

			if (method === "GET") {
				return jsonResponse({
					globallyUnsubscribed: false,
					locale: "en-US",
					maskedEmail: "a***@municipality.nl",
					targetTopic: "product_updates",
					topics: {
						events_and_community: true,
						onboarding_tips: false,
						product_updates: true,
						usage_reviews: false,
					},
					valid: true,
				});
			}

			return jsonResponse({
				globallyUnsubscribed: false,
				ok: true,
				topics: {
					events_and_community: false,
					onboarding_tips: false,
					product_updates: true,
					usage_reviews: false,
				},
			});
		});

		renderWithProviders(
			<Routes>
				<Route path="/unsubscribe/:token" element={<PublicUnsubscribePage />} />
			</Routes>,
			["/unsubscribe/custom-token-789"],
		);

		expect(await screen.findByText("a***@municipality.nl")).toBeTruthy();

		// Already-unsubscribed topics are switched OFF and disabled so they cannot be opted back in.
		const onboardingSwitch = screen.getByRole("switch", {
			name: "Onboarding tips",
		}) as HTMLInputElement;
		const usageSwitch = screen.getByRole("switch", {
			name: "Usage reviews",
		}) as HTMLInputElement;
		expect(onboardingSwitch.checked).toBe(false);
		expect(onboardingSwitch.disabled).toBe(true);
		expect(usageSwitch.checked).toBe(false);
		expect(usageSwitch.disabled).toBe(true);
		expect(
			screen.getAllByText(
				"Already unsubscribed. To re-subscribe, log in to your account settings.",
			),
		).toHaveLength(2);

		// Turn off Events and community while keeping Product updates ON
		fireEvent.click(
			screen.getByRole("switch", { name: "Events and community" }),
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Save email preferences" }),
		);

		expect(await screen.findByText("Email preferences updated")).toBeTruthy();
		const postCalls = calls.filter((c) => c.method === "POST");
		expect(postCalls).toHaveLength(1);
		expect(postCalls[0]?.body).toEqual({
			mode: "custom",
			topics: {
				events_and_community: false,
			},
		});
	});

	it("renders delivery log via useCampaignSends for sent campaigns", async () => {
		installStandardFetchMock();

		renderWithProviders(
			<CampaignComposerDrawer campaignId="camp-sent" onClose={() => {}} />,
		);

		expect(await screen.findByText("Recipient delivery log")).toBeTruthy();
		expect(await screen.findByText("alice@municipality.nl")).toBeTruthy();
		expect(screen.getByText("bounce@example.org")).toBeTruthy();
		expect(screen.getByText("Hard bounce 550")).toBeTruthy();
	});

	it("clamps completed enrollment step display and humanizes dry-run exclusion reasons", async () => {
		const multiStepFlow: EmailFlowDto = {
			...SAMPLE_FLOW,
			steps: [
				SAMPLE_FLOW.steps[0],
				{
					bodyMarkdownByLocale: { "en-US": "Step 2" },
					delayHours: 72,
					subjectByLocale: { "en-US": "Step 2" },
				},
				{
					bodyMarkdownByLocale: { "en-US": "Step 3" },
					delayHours: 168,
					subjectByLocale: { "en-US": "Step 3" },
				},
			],
		};

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.includes("/flows/flow-1/enrollments")) {
				return jsonResponse({
					enrollments: [
						{
							currentStepIndex: 3,
							enrolledAt: "2026-12-01T10:00:00Z",
							flowId: "flow-1",
							id: "enr-1",
							nextRunAt: null,
							orgId: "org-1",
							recipientEmail: "done@municipality.nl",
							status: "completed",
							stoppedReason: null,
							triggerEntityId: "org-1",
							updatedAt: "2026-12-08T10:00:00Z",
						},
					],
					total: 1,
				});
			}
			if (url.includes("/flows/flow-1/dry-run")) {
				return jsonResponse({
					candidates: [
						{
							eligible: false,
							excludedReason: "unverifiedOrSuspended",
							locale: "en-US",
							orgName: "Demo Org",
							recipientEmail: "blocked@example.org",
							triggerEntityId: "org-2",
						},
					],
					wouldEnrollCount: 0,
				});
			}
			return jsonResponse({ flow: multiStepFlow });
		});

		renderWithProviders(
			<FlowDetailDrawer
				flowId="flow-1"
				initialTab="enrollments"
				onClose={() => {}}
			/>,
		);

		expect(await screen.findByText("Completed (3 / 3)")).toBeTruthy();
		expect(screen.queryByText("4 / 3")).toBeNull();
		expect(screen.getByRole("tab", { name: "Enrolments" })).toBeTruthy();

		fireEvent.click(screen.getByRole("tab", { name: "Dry run" }));
		fireEvent.click(screen.getByRole("button", { name: "Run dry run" }));
		expect(await screen.findByText("Unverified or suspended")).toBeTruthy();
		expect(screen.getByText("0 recipients would enrol right now")).toBeTruthy();
		expect(screen.queryByText("unverifiedOrSuspended")).toBeNull();
	});

	it("returns real DB consent wording texts, customer-facing email labels, and humanized enum labels", () => {
		expect(wordingVersionCopy("soft_opt_in_paid_org_v1").en).toContain(
			"paid dembrane plan",
		);
		expect(wordingVersionCopy("v1.0-soft-opt-in-nl").nl).toContain(
			"betaalde dembrane-abonnement",
		);
		expect(wordingVersionCopy("v1.0-explicit-marketing").en).toContain(
			"dembrane newsletter",
		);
		expect(wordingVersionCopy("v1_settings_2026_12").nl).toContain(
			"Essentiële",
		);
		expect(wordingVersionCopy("v1_settings_2026_12").nl).not.toContain(
			"Essentiele",
		);
		expect(customerTopicLabel("product_updates")).toBe("Product updates");
		expect(customerTopicLabel(null)).toBe("Service notice");
		expect(customerTopicDescription("product_updates")).toContain("dembrane");
		expect(customerLegalBasisLabel("soft_opt_in")).toBe("Customer opt-in");
		expect(customerLegalBasisLabel("explicit_consent")).toBe("Explicit opt-in");
		expect(customerLegalBasisLabel("contract")).toBe("Contractual");
		expect(customerLegalBasisLabel("legal_obligation")).toBe(
			"Legal requirement",
		);
		expect(customerLegalBasisLabel(null)).toBe("None");
		expect(exclusionReasonLabel("unverifiedOrSuspended")).toBe(
			"Unverified or suspended",
		);
		expect(exclusionReasonLabel("staff")).toBe("Staff");
		expect(stopConditionLabel("org_activated")).toBe("Organisation activated");
	});
});

runFeature(communicationsCases, () => {
	let calls: ReturnType<typeof installStandardFetchMock> = [];
	let options: NonNullable<Parameters<typeof installStandardFetchMock>[0]> = {
		meId: "staff-reviewer",
	};
	const future = "2098-12-13T10:30";
	const write = (label: RegExp, value: string) =>
		fireEvent.change(screen.getByLabelText(label), { target: { value } });
	const show = async (campaign: Partial<EmailCampaignDto>) => {
		calls = installStandardFetchMock({ ...options, campaign });
		renderWithProviders(
			<CampaignComposerDrawer campaignId="camp-1" onClose={() => {}} />,
		);
		if (campaign.status === "paused") {
			await screen.findByRole("button", { name: "Resume" });
			return;
		}
		await screen.findByDisplayValue(SAMPLE_CAMPAIGN.title);
	};
	const button = (name: string) =>
		screen.getByRole("button", { name }) as HTMLButtonElement;
	const title = () =>
		screen.getByLabelText(/Internal campaign title/) as HTMLInputElement;
	const deliveryCalls = () =>
		calls.filter((c) => c.method === "POST" && c.url.endsWith("/send"));
	return {
		"Given a delivery operator opens a paused campaign": () =>
			show({ status: "paused" }),
		"Given Jules can edit and deliver campaigns": () => {
			options = { meId: "staff-reviewer" };
		},
		"Given Jules can only read announcements": () => {
			options = {
				policies: ["staff:announcements"],
				readOnly: ["staff:announcements"],
			};
		},
		"Given Jules may write announcements without delivery permission": () => {
			options = {
				policies: ["staff:announcements", "staff:communications_send"],
				readOnly: ["staff:communications_send"],
			};
		},
		"Given Jules wrote a service notice and may approve deliveries":
			async () => {
				options = { meId: SAMPLE_CAMPAIGN.createdBy };
				await show({
					messageClass: "service",
					status: "pending_approval",
					topic: null,
				});
			},
		"Given the server will reject changes to the draft": async () => {
			options = { saveFails: true };
			await show({ status: "draft" });
		},
		"Then approval is still unavailable": () =>
			expect(button("Approve campaign").disabled).toBe(true),
		"Then no preview or organisation lookup is requested": async () => {
			await new Promise((resolve) => setTimeout(resolve, 500));
			expect(
				calls.filter((c) => c.method !== "GET" || c.url.includes("/views")),
			).toEqual([]);
		},
		"Then one delivery request contains the chosen time": async () => {
			await waitFor(() => expect(deliveryCalls()).toHaveLength(1));
			expect(deliveryCalls()[0].body).toEqual({
				scheduledAt: new Date(future).toISOString(),
			});
		},
		"Then sending and testing are blocked until the edits are saved": () => {
			expect(button("Send now").disabled).toBe(true);
			expect(button("Send test to myself").disabled).toBe(true);
			expect(button("Save draft").disabled).toBe(false);
			expect(deliveryCalls()).toHaveLength(0);
		},
		"Then the campaign remains paused": async () => {
			await waitFor(() =>
				expect(screen.queryByRole("dialog", { name: "Resume" })).toBeNull(),
			);
			expect(button("Resume")).toBeTruthy();
			expect(calls.some((c) => c.url.endsWith("/resume"))).toBe(false);
		},
		"Then the confirmation names the campaign and the send has not started":
			async () => {
				const dialog = await screen.findByRole("dialog", {
					name: "Schedule send",
				});
				expect(dialog.textContent).toContain(SAMPLE_CAMPAIGN.title);
				expect(dialog.textContent).toContain("2098");
				expect(deliveryCalls()).toHaveLength(0);
			},
		"Then the content is readable and the title is locked": () => {
			expect(title().value).toBe(SAMPLE_CAMPAIGN.title);
			expect(title().disabled).toBe(true);
			expect(
				screen.getByDisplayValue(SAMPLE_CAMPAIGN.subjectByLocale["en-US"]),
			).toBeTruthy();
		},
		"Then the editor explains that approval will reset": () =>
			expect(screen.getByText(/will need a new approval/)).toBeTruthy(),
		"Then the edits remain and the previous version is never submitted":
			async () => {
				await waitFor(() =>
					expect(calls.some((c) => c.method === "PATCH")).toBe(true),
				);
				await waitFor(() =>
					expect(button("Save and submit for approval").disabled).toBe(false),
				);
				expect(title().value).toBe("Important correction");
				expect(
					calls.filter((c) => c.url.includes("/request-approval")),
				).toHaveLength(0);
			},
		"Then the form asks for a future time without an immediate send option":
			() => {
				expect(screen.getByText(/Choose a future time/)).toBeTruthy();
				expect(button("Schedule send").disabled).toBe(true);
				expect(screen.queryByRole("button", { name: "Send now" })).toBeNull();
				expect(deliveryCalls()).toHaveLength(0);
			},
		"Then the service exception is available": () =>
			expect(button("Approve campaign").disabled).toBe(false),
		"Then the title can be edited but no delivery controls appear": () => {
			expect(title().disabled).toBe(false);
			expect(screen.queryByLabelText(/Optional schedule time/)).toBeNull();
			expect(screen.queryByRole("button", { name: "Send now" })).toBeNull();
		},
		"Then there are no draft, test or delivery actions": () => {
			for (const name of [
				"Save draft",
				"Send test to myself",
				"Check eligibility",
				"Render preview",
				"Send now",
				"Schedule send",
			]) {
				expect(screen.queryByRole("button", { name })).toBeNull();
			}
		},
		"When chooses a future time and reviews the schedule": () => {
			write(/Optional schedule time/, future);
			fireEvent.click(button("Schedule send"));
		},
		"When edits the English subject and switches to Dutch": () => {
			write(/Subject line/, "Updated English subject");
			fireEvent.click(screen.getByText(/Dutch \(nl-NL\)/));
			expect(
				screen.getByDisplayValue(SAMPLE_CAMPAIGN.subjectByLocale["nl-NL"]),
			).toBeTruthy();
		},
		"When enters a past delivery time": () =>
			write(/Optional schedule time/, "2001-01-01T10:00"),
		"When goes back without confirming": async () =>
			fireEvent.click(await screen.findByRole("button", { name: "Go back" })),
		"When Jules confirms the schedule": () =>
			fireEvent.click(
				within(screen.getByRole("dialog", { name: "Schedule send" })).getByRole(
					"button",
					{ name: "Schedule send" },
				),
			),
		"When Jules edits the draft and submits it for approval": () => {
			write(/Internal campaign title/, "Important correction");
			fireEvent.click(button("Save and submit for approval"));
		},
		"When Jules explains the urgency in twenty characters": () =>
			write(/Urgent service notice exception/, "Fix login outage now"),
		"When Jules gives a short explanation": () =>
			write(/Urgent service notice exception/, "Urgent release"),
		"When Jules opens the approved campaign": () =>
			show({ status: "approved" }),
		"When Jules reviews the remaining delivery": () =>
			fireEvent.click(button("Resume")),
	};
});
