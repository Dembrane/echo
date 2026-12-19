// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PREVIEW_READY } from "@/lib/portalPreview/protocol";
import { portalDefaults } from "../portalForm";
import { buildPreviewMessage } from "./buildPreviewMessage";
import { PortalPreviewFrame } from "./PortalPreviewFrame";

const PORTAL = "https://portal.example";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	window.matchMedia =
		window.matchMedia ||
		(((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		})) as unknown as typeof window.matchMedia);
});

afterEach(cleanup);

const message = buildPreviewMessage({
	highlight: null,
	legal: null,
	screen: "landing",
	tags: [],
	topics: undefined,
	values: portalDefaults({ id: "p1", language: "nl" } as unknown as Project),
});

it("shows the event invitation on free plans even after a downgrade, and honours paid opt-outs", () => {
	const values = portalDefaults({ id: "p1", language: "en" } as Project);
	expect(values.is_dembrane_event_cta_enabled).toBe(true);
	expect(values.is_project_invite_enabled).toBe(false);
	for (const eventRequired of [true, false]) {
		const preview = buildPreviewMessage({
			eventRequired,
			highlight: null,
			legal: null,
			screen: "receipt",
			tags: [],
			topics: undefined,
			values: { ...values, is_dembrane_event_cta_enabled: false },
		});
		expect(preview.project.is_dembrane_event_cta_enabled).toBe(eventRequired);
		expect(preview.project.is_project_invite_enabled).toBe(false);
	}
});

const renderFrame = () => {
	const view = render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<PortalPreviewFrame
					projectId="p1"
					message={message}
					screens={["landing"]}
					onScreen={() => {}}
					portalUrl={`${PORTAL}/`}
				/>
			</MantineProvider>
		</I18nProvider>,
	);
	const frame = view.container.querySelector("iframe") as HTMLIFrameElement;
	const inner = frame.contentWindow as Window;
	const post = vi.spyOn(inner, "postMessage").mockImplementation(() => {});
	const ready = (origin: string, source: MessageEventSource | null) =>
		act(() => {
			window.dispatchEvent(
				new MessageEvent("message", {
					data: { type: PREVIEW_READY },
					origin,
					source,
				}),
			);
		});
	return { frame, inner, post, ready };
};

// ECHO-1060: the dashboard talks to the portal's frame only, and listens to it only.
describe("PortalPreviewFrame", () => {
	it("loads the portal's preview address in the project's language", () => {
		const { frame } = renderFrame();
		expect(frame.getAttribute("src")).toBe(`${PORTAL}/nl-NL/p1/preview`);
	});

	it("ignores a ready message from another origin or another window", () => {
		const { inner, post, ready } = renderFrame();
		ready("https://evil.example", inner);
		ready(PORTAL, window);
		ready(PORTAL, null);
		expect(post).not.toHaveBeenCalled();
	});

	it("once its frame says it is ready, sends the message to the portal's origin only", () => {
		const { inner, post, ready } = renderFrame();
		ready(PORTAL, inner);
		expect(post).toHaveBeenCalledTimes(1);
		expect(post).toHaveBeenCalledWith(message, PORTAL);
	});

	it("holds only the title, its i, the picker and the phone; the explanation is the i's", () => {
		renderFrame();
		const panel = screen.getByTestId("portal-preview");
		const info = screen.getByRole("button", { name: "About the preview" });
		expect(panel.contains(info)).toBe(true);
		// The words are not on the panel, but they describe the i for a screen reader.
		expect(panel.textContent).not.toContain("What participants see");
		const description = document.getElementById(
			info.getAttribute("aria-describedby") ?? "",
		);
		expect(description?.textContent).toBe(
			"What participants see, with your changes, before they are saved.",
		);
	});
});
