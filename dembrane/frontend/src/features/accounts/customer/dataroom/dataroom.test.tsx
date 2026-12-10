// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { theme } from "@/theme";
import { type DataRoom, type DataRoomResource, safeHtml } from "./api";
import { PersonaLensBar } from "./PersonaLensBar";
import {
	complianceFrameworkLabel,
	partitionResourcesForPersona,
} from "./personas";
import { ResourceReaderModal } from "./ResourceReaderModal";
import {
	buildPrefilledBookingUrl,
	initials,
	RoomHeroBanner,
} from "./RoomHeroBanner";
import { RoomResourceCard } from "./RoomResourceCard";

beforeAll(() => {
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
	globalThis.ResizeObserver ??= class {
		disconnect() {}
		observe() {}
		unobserve() {}
	};
	Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const sampleResource = (
	over: Partial<DataRoomResource> = {},
): DataRoomResource => ({
	audiences: ["privacy_ai"],
	available_locales: ["en", "nl"],
	effective_date: "2026-12-01",
	entry_kind: "ssot_resource",
	external_url: null,
	git_commit_sha: "abc1234",
	id: "res-1",
	may_download: true,
	may_share_link: true,
	pinned: false,
	position: 0,
	read_minutes: 4,
	requires_signature: false,
	resource_type: "legal",
	seen_by: [],
	sha256: "deadbeef",
	sign_url: null,
	slug: "dpa",
	staff_note: null,
	status: "verified",
	summary: "Standard data processing agreement",
	title: "Data Processing Agreement",
	updated_at: "2026-12-01T00:00:00Z",
	version: "3.2",
	version_id: "ver-32",
	visibility: "public",
	...over,
});

describe("safeHtml allowlist sanitizer (F-08)", () => {
	it("strips script, style, noscript mXSS, svg, math, iframe, object, embed, form, event handlers, and inline styles", () => {
		const nasty = [
			'<h1>Title</h1><p onclick="alert(1)" style="color:red">Safe <strong>prose</strong></p>',
			'<script>alert("xss")</script>',
			"<style>body{display:none}</style>",
			'<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
			'<svg><a xlink:href="javascript:alert(1)"><text>click</text></a></svg>',
			"<math><mtext><img src=x onerror=alert(1)></mtext></math>",
			'<iframe src="https://evil.example"></iframe>',
			'<object data="evil.swf"></object><embed src="evil.swf">',
			'<form action="https://evil.example"><input></form>',
			'<img src=x onerror="alert(1)">',
		].join("");

		const out = safeHtml(nasty);
		expect(out).toContain("<h1>Title</h1>");
		expect(out).toContain("<p>Safe <strong>prose</strong></p>");
		expect(out).not.toMatch(
			/script|style|noscript|svg|math|iframe|object|embed|form|onerror|onclick|img/i,
		);
	});

	it("allows only http/https/mailto href after stripping control characters and whitespace, and adds rel=noopener noreferrer on external links", () => {
		const html = [
			'<a href="https://dembrane.com/trust" onclick="evil()">Trust</a>',
			'<a href="mailto:dpo@dembrane.com">DPO</a>',
			'<a href="&#9;javascript:alert(1)">TabJS</a>',
			'<a href="  java\nscript:alert(1)">NewlineJS</a>',
			'<a href="data:text/html,<script>alert(1)</script>">Data</a>',
		].join("");

		const out = safeHtml(html);
		const doc = new DOMParser().parseFromString(out, "text/html");
		const links = Array.from(doc.body.querySelectorAll("a"));
		expect(links).toHaveLength(5);

		expect(links[0].getAttribute("href")).toBe("https://dembrane.com/trust");
		expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
		expect(links[0].getAttribute("target")).toBe("_blank");
		expect(links[0].getAttribute("onclick")).toBeNull();

		expect(links[1].getAttribute("href")).toBe("mailto:dpo@dembrane.com");
		expect(links[2].getAttribute("href")).toBeNull();
		expect(links[3].getAttribute("href")).toBeNull();
		expect(links[4].getAttribute("href")).toBeNull();
	});
});

describe("PersonaLensBar", () => {
	it("matches persona pill counts to the exact number of prioritised cards including pinned items", () => {
		const resources: DataRoomResource[] = [
			sampleResource({ audiences: ["privacy_ai"], id: "r1", pinned: false }),
			sampleResource({
				audiences: ["contract_purchasing"],
				id: "r2",
				pinned: true,
			}),
			sampleResource({
				audiences: ["it_security"],
				id: "r3",
				pinned: false,
			}),
		];

		render(
			<MantineProvider theme={theme}>
				<I18nProvider i18n={i18n}>
					<PersonaLensBar
						resources={resources}
						persona="privacy_ai"
						onPersonaChange={() => {}}
						viewerLabels={["privacy_ai"]}
						defaultPersona="privacy_ai"
						typeFilter="all"
						onTypeFilterChange={() => {}}
						search=""
						onSearchChange={() => {}}
					/>
				</I18nProvider>
			</MantineProvider>,
		);

		const { prioritised } = partitionResourcesForPersona(
			resources,
			"privacy_ai",
			"all",
			"",
		);
		expect(prioritised).toHaveLength(2);
		expect(screen.getByTestId("lens-privacy_ai").textContent).toContain("2");
		expect(screen.getByTestId("lens-all").textContent).toContain("3");
		expect(screen.getByTestId("lens-staff_stakeholders")).toBeTruthy();
	});
});

describe("complianceFrameworkLabel", () => {
	it("maps raw compliance keys to human-readable labels", () => {
		expect(complianceFrameworkLabel("ai_act")).toBe("EU AI Act");
		expect(complianceFrameworkLabel("bio_iso27001")).toBe("BIO / ISO 27001");
		expect(complianceFrameworkLabel("gibit")).toBe("GIBIT");
		expect(complianceFrameworkLabel("dpia")).toBe("DPIA");
		expect(complianceFrameworkLabel("dpa")).toBe("DPA");
		expect(complianceFrameworkLabel("data_residency")).toBe(
			"EU Data Residency",
		);
		expect(complianceFrameworkLabel("subprocessor_notice")).toBe(
			"Subprocessor Notice",
		);
	});
});

describe("RoomResourceCard", () => {
	it("shows a View details fallback button when slug and external_url are both null", () => {
		const onInspect = vi.fn();
		const roomItem = sampleResource({
			entry_kind: "room_item",
			external_url: null,
			id: "item-1",
			slug: null,
			title: "Discovery session recording",
		});

		render(
			<MantineProvider theme={theme}>
				<I18nProvider i18n={i18n}>
					<MemoryRouter>
						<RoomResourceCard
							orgId="org-1"
							resource={roomItem}
							locale="en"
							onRead={() => {}}
							onInspectDetails={onInspect}
							onShare={() => {}}
							onAsk={() => {}}
						/>
					</MemoryRouter>
				</I18nProvider>
			</MantineProvider>,
		);

		const btn = screen.getByRole("button", { name: "View details" });
		fireEvent.click(btn);
		expect(onInspect).toHaveBeenCalledWith(roomItem);
	});
});

describe("ResourceReaderModal version switcher", () => {
	it("keeps versions whose API payload omits locale and marks current version", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						may_download: true,
						may_share_link: true,
						resource: {
							id: "res-1",
							resource_type: "template",
							slug: "dpia-template",
						},
						seen_by: [],
						version: {
							effective_date: "2026-12-01",
							git_commit_sha: "74012b0",
							id: "ver-11",
							is_current: true,
							locale: "en",
							published_at: "2026-12-01T00:00:00Z",
							rendered_html: "<p>DPIA v1.1 body</p>",
							sha256: "abc",
							title: "DPIA Template",
							version: "1.1",
						},
						versions: [
							{
								effective_date: "2026-12-01",
								git_commit_sha: "74012b0",
								id: "ver-11",
								published_at: "2026-12-01T00:00:00Z",
								sha256: "abc",
								title: "DPIA Template",
								version: "1.1",
							},
							{
								effective_date: "2026-11-01",
								git_commit_sha: "ae342df",
								id: "ver-10",
								published_at: "2026-11-01T00:00:00Z",
								sha256: "def",
								title: "DPIA Template",
								version: "1.0",
							},
						],
					}),
					{ headers: { "Content-Type": "application/json" } },
				),
		);

		render(
			<MantineProvider theme={theme}>
				<I18nProvider i18n={i18n}>
					<QueryClientProvider
						client={
							new QueryClient({ defaultOptions: { queries: { retry: false } } })
						}
					>
						<ResourceReaderModal
							orgId="org-1"
							resource={sampleResource({
								slug: "dpia-template",
								version: "1.1",
								version_id: "ver-11",
							})}
							initialLocale="en"
							onClose={() => {}}
							onShare={() => {}}
							onAsk={() => {}}
						/>
					</QueryClientProvider>
				</I18nProvider>
			</MantineProvider>,
		);

		const select = await screen.findByDisplayValue("v1.1 (current)");
		expect(select).toBeTruthy();
		fireEvent.click(select);
		expect(await screen.findByText(/v1\.0/)).toBeTruthy();
	});
});

const sampleRoom = (
	configOverride: Partial<DataRoom["config"]> = {},
): DataRoom => ({
	compliance: [],
	config: {
		account_lead_bio: "Helps Dutch municipalities deploy citizen dialogues.",
		account_lead_email: "jorim@dembrane.com",
		account_lead_name: "Jorim",
		account_lead_phone: "+31 6 4120 8891",
		account_lead_title: "Founder & account lead",
		account_lead_user_id: "staff-1",
		booking_url: "https://cal.com/jorim/intro",
		headline: "Evaluation workspace",
		show_compliance_strip: true,
		welcome_note: "Welcome to your sales data room.",
		...configOverride,
	},
	org: {
		deal_name: null,
		id: "org-utrecht",
		name: "Gemeente Utrecht",
		stage: "negotiation",
		valid_until: null,
	},
	people: [],
	resources: [],
	retention_notice_months: 12,
	shared_workspace: {
		conversation_count: 0,
		project_count: 0,
		provisioned: false,
		workspace_id: null,
		workspace_name: null,
	},
	tasks: [],
	viewer: {
		access: "room",
		default_persona: "all",
		email: "buyer@utrecht.nl",
		labels: ["go_ahead"],
		name: "Eva Jansen",
		user_id: "buyer-1",
	},
});

describe("RoomHeroBanner AccountOwnerCard", () => {
	it("renders account manager title, bio, clickable tel: phone, and pre-filled cal.com Book a call link", () => {
		const onAsk = vi.fn();
		render(
			<MantineProvider theme={theme}>
				<I18nProvider i18n={i18n}>
					<MemoryRouter>
						<RoomHeroBanner
							room={sampleRoom()}
							locale="en"
							onLocaleChange={() => {}}
							persona="all"
							onAsk={onAsk}
						/>
					</MemoryRouter>
				</I18nProvider>
			</MantineProvider>,
		);

		expect(screen.getByText("Jorim")).toBeTruthy();
		expect(screen.getByText("Founder & account lead")).toBeTruthy();
		expect(
			screen.getByText("Helps Dutch municipalities deploy citizen dialogues."),
		).toBeTruthy();

		const emailLink = screen.getByRole("link", { name: "jorim@dembrane.com" });
		expect(emailLink.getAttribute("href")).toBe("mailto:jorim@dembrane.com");

		const phoneLink = screen.getByTestId("account-owner-phone");
		expect(phoneLink.getAttribute("href")).toBe("tel:+31641208891");
		expect(phoneLink.textContent).toContain("+31 6 4120 8891");

		const bookLink = screen.getByRole("link", { name: "Book a call" });
		expect(bookLink.getAttribute("target")).toBe("_blank");
		expect(bookLink.getAttribute("rel")).toBe("noopener noreferrer");

		const href = bookLink.getAttribute("href") ?? "";
		const parsed = new URL(href);
		expect(parsed.origin + parsed.pathname).toBe("https://cal.com/jorim/intro");
		expect(parsed.searchParams.get("name")).toBe("Eva Jansen");
		expect(parsed.searchParams.get("email")).toBe("buyer@utrecht.nl");
		expect(parsed.searchParams.get("notes")).toBe(
			"dembrane sales data room: Gemeente Utrecht",
		);
		expect(parsed.searchParams.get("notes")).not.toContain("—");

		fireEvent.click(screen.getByRole("button", { name: "Ask a question" }));
		expect(onAsk).toHaveBeenCalledTimes(1);
	});

	it("omits phone, bio, and Book a call for blank or non-HTTPS booking URLs and falls back to Account lead title", () => {
		expect(
			buildPrefilledBookingUrl(
				"http://cal.com/jorim/intro",
				{ email: "buyer@utrecht.nl", name: "Eva Jansen" },
				"Gemeente Utrecht",
			),
		).toBeNull();
		expect(
			buildPrefilledBookingUrl(
				"javascript:alert(1)",
				{ email: "buyer@utrecht.nl", name: "Eva Jansen" },
				"Gemeente Utrecht",
			),
		).toBeNull();

		render(
			<MantineProvider theme={theme}>
				<I18nProvider i18n={i18n}>
					<MemoryRouter>
						<RoomHeroBanner
							room={sampleRoom({
								account_lead_bio: null,
								account_lead_phone: null,
								account_lead_title: null,
								booking_url: "http://cal.com/jorim/insecure",
							})}
							locale="en"
							onLocaleChange={() => {}}
							persona="all"
							onAsk={() => {}}
						/>
					</MemoryRouter>
				</I18nProvider>
			</MantineProvider>,
		);

		expect(screen.getByText("Account lead")).toBeTruthy();
		expect(screen.queryByTestId("account-owner-phone")).toBeNull();
		expect(screen.queryByTestId("account-owner-bio")).toBeNull();
		expect(screen.queryByRole("link", { name: "Book a call" })).toBeNull();
	});

	it("strips parenthetical tags and punctuation when computing monogram initials", () => {
		expect(initials("Jorim Staff (Demo)", "staff@dembrane.test")).toBe("JS");
		expect(initials("Noor van Dijk", "noor@dembrane.test")).toBe("ND");
		expect(initials("Provincie Zuid-Holland")).toBe("PH");
		expect(initials("Jorim !!")).toBe("JO");
		expect(initials("(Demo)", "noor.vandijk@dembrane.test")).toBe("NV");
		expect(initials("", "")).toBe("?");

		render(
			<MantineProvider theme={theme}>
				<I18nProvider i18n={i18n}>
					<MemoryRouter>
						<RoomHeroBanner
							room={sampleRoom({
								account_lead_email: "staff@dembrane.test",
								account_lead_name: "Jorim Staff (Demo)",
							})}
							locale="en"
							onLocaleChange={() => {}}
							persona="all"
							onAsk={() => {}}
						/>
					</MemoryRouter>
				</I18nProvider>
			</MantineProvider>,
		);

		const ownerCard = screen.getByTestId("account-owner-card");
		expect(within(ownerCard).getByText("JS")).toBeTruthy();
		expect(within(ownerCard).queryByText("J(")).toBeNull();
	});
});
