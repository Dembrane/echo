// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import ParticipantOnboardingCards from "./ParticipantOnboardingCards";

const systemCards = vi.hoisted(() => ({
	current: [
		{ section: "Intro", slides: [{ content: "Hi", title: "Welcome" }] },
	] as Array<{
		section: string;
		slides: Array<{
			type?: string;
			title: string;
			content?: string;
			checkbox?: { label: string; required: boolean };
		}>;
	}>,
}));
const initiateProps = vi.hoisted(() => ({
	lastConsent: undefined as { accepted: boolean; version: string } | undefined,
}));

vi.mock("posthog-js", () => ({ default: { capture: () => {} } }));
vi.mock("@/components/common/Logo", () => ({ Logo: () => null }));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
vi.mock("./onboardingCards", () => ({
	CONSENT_VERSION: "2026-11-30",
	getSystemCards: () => systemCards.current,
}));
vi.mock("./ParticipantInitiateForm", () => ({
	ParticipantInitiateForm: ({
		consent,
		onRefusedChange,
	}: {
		consent?: { accepted: boolean; version: string };
		onRefusedChange?: (refused: boolean) => void;
	}) => {
		initiateProps.lastConsent = consent;
		return (
			<button type="button" onClick={() => onRefusedChange?.(true)}>
				refuse
			</button>
		);
	},
	portalHasNothingToAsk: () => false,
}));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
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
});

afterEach(() => {
	cleanup();
	initiateProps.lastConsent = undefined;
	systemCards.current = [
		{ section: "Intro", slides: [{ content: "Hi", title: "Welcome" }] },
	];
});

const project = {
	id: "p1",
	tags: [],
} as unknown as ParticipantProject;

const wrap = (url: string, values = project) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<MemoryRouter initialEntries={[url]}>
					<ParticipantOnboardingCards project={values} />
				</MemoryRouter>
			</MantineProvider>
		</I18nProvider>,
	);

it("drops the heading and Back once the start is refused", () => {
	wrap("/en-US/p1/start");
	fireEvent.click(screen.getByTestId("portal-onboarding-next-button"));
	expect(screen.getByText("Ready to begin?")).toBeTruthy();
	expect(screen.getByTestId("portal-onboarding-back-button")).toBeTruthy();

	fireEvent.click(screen.getByText("refuse"));

	expect(screen.queryByText("Ready to begin?")).toBeNull();
	expect(screen.queryByTestId("portal-onboarding-back-button")).toBeNull();
});

it("drops the heading once the start is refused when onboarding is skipped", () => {
	wrap("/en-US/p1/start?skipOnboarding=1");
	expect(screen.getByText("Ready to begin?")).toBeTruthy();
	expect(initiateProps.lastConsent).toBeUndefined();

	fireEvent.click(screen.getByText("refuse"));

	expect(screen.queryByText("Ready to begin?")).toBeNull();
});

it("passes accepted consent after the participant checks and accepts the privacy card", () => {
	systemCards.current = [
		{
			section: "Privacy",
			slides: [
				{
					checkbox: { label: "I consent", required: true },
					content: "Privacy notice",
					title: "Your privacy",
					type: "privacy",
				},
			],
		},
	];
	wrap("/en-US/p1/start");
	fireEvent.click(screen.getByTestId("portal-onboarding-checkbox"));
	fireEvent.click(screen.getByTestId("portal-onboarding-next-button"));

	expect(initiateProps.lastConsent).toEqual({
		accepted: true,
		version: "2026-11-30",
	});
});

it("passes the card version but not acceptance after a non-checkbox privacy card", () => {
	systemCards.current = [
		{
			section: "Privacy",
			slides: [
				{
					content: "Organiser manages data",
					title: "Privacy",
					type: "privacy",
				},
			],
		},
	];
	wrap("/en-US/p1/start");
	fireEvent.click(screen.getByTestId("portal-onboarding-next-button"));

	expect(initiateProps.lastConsent).toEqual({
		accepted: false,
		version: "2026-11-30",
	});
});

it("attaches the extra version only after the group sees the Incognito explanation", () => {
	systemCards.current = [
		{
			section: "Privacy",
			slides: [
				{ content: "Privacy notice", title: "Privacy", type: "privacy" },
			],
		},
	];
	wrap("/en-US/p1/start", { ...project, anonymize_transcripts: true });
	expect(screen.getByText(/Someone could still recognise you/)).toBeTruthy();
	expect(initiateProps.lastConsent).toBeUndefined();
	fireEvent.click(screen.getByTestId("portal-onboarding-next-button"));
	expect(initiateProps.lastConsent).toEqual({
		accepted: false,
		version: "2026-11-30-incognito-2",
	});
});
