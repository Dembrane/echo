// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { ChannelAlert } from "./ChannelAlert";
import {
	formatRecordingTime,
	PortalChannel,
	type PortalChannelProps,
} from "./PortalChannel";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	vi.stubGlobal("requestAnimationFrame", vi.fn());
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
	vi.stubGlobal("matchMedia", (query: string) => ({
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

afterEach(cleanup);

const channel = (props: Partial<PortalChannelProps>) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<PortalChannel
					state="idle"
					seconds={0}
					level={() => 0}
					tone="healthy"
					onSettings={vi.fn()}
					{...props}
				/>
			</MantineProvider>
		</I18nProvider>,
	);

it("formats the time as mm:ss, with hours when there are any", () => {
	expect(formatRecordingTime(0)).toBe("00:00");
	expect(formatRecordingTime(65)).toBe("01:05");
	expect(formatRecordingTime(3725)).toBe("01:02:05");
});

it("idle: the gear, no time, no line, and Record only when given", () => {
	channel({});
	expect(screen.getByTestId("portal-header-settings-button")).toBeTruthy();
	expect(screen.queryByTestId("portal-audio-recording-timer")).toBeNull();
	expect(screen.queryByTestId("portal-channel-spline")).toBeNull();
	expect(screen.queryByTestId("portal-channel-record-button")).toBeNull();
	cleanup();
	const onRecord = vi.fn();
	channel({ onRecord });
	fireEvent.click(screen.getByTestId("portal-channel-record-button"));
	expect(onRecord).toHaveBeenCalled();
	expect(screen.queryByTestId("portal-audio-stop-button")).toBeNull();
});

it("live: the time, the line and Stop", () => {
	const onStop = vi.fn();
	channel({ onStop, seconds: 75, state: "live" });
	expect(screen.getByTestId("portal-audio-recording-timer").textContent).toBe(
		"01:15",
	);
	expect(screen.getByTestId("portal-channel-spline")).toBeTruthy();
	fireEvent.click(screen.getByTestId("portal-audio-stop-button"));
	expect(onStop).toHaveBeenCalled();
	expect(screen.queryByTestId("portal-channel-record-button")).toBeNull();
});

it("live: hands the spectrum to the line, and reads no spectrum while held", () => {
	const frequencyData = vi.fn(() => new Uint8Array(22));
	const raf = vi.mocked(requestAnimationFrame);
	raf.mockImplementationOnce((cb) => {
		cb(0);
		return 1;
	});
	const { unmount } = channel({ frequencyData, state: "live" });
	expect(frequencyData).toHaveBeenCalled();
	unmount();
	frequencyData.mockClear();
	channel({ frequencyData, state: "held" });
	expect(frequencyData).not.toHaveBeenCalled();
});

it("Stop takes a tap beside the pill, inside its 44 px box, once", () => {
	const onStop = vi.fn();
	channel({ onStop, state: "live" });
	const stop = screen.getByTestId("portal-audio-stop-button");
	const box = stop.closest("[data-touch-target]") as HTMLElement;
	expect(box.className).toContain("min-h-11");
	fireEvent.click(box);
	expect(onStop).toHaveBeenCalledTimes(1);
	fireEvent.click(stop);
	expect(onStop).toHaveBeenCalledTimes(2);
});

it("held: a disabled or loading Stop takes no tap", () => {
	const onStop = vi.fn();
	channel({ onStop, state: "held", stopDisabled: true });
	const stop = screen.getByTestId("portal-audio-stop-button");
	expect((stop as HTMLButtonElement).disabled).toBe(true);
	fireEvent.click(stop.closest("[data-touch-target]") as HTMLElement);
	cleanup();
	channel({ onStop, state: "live", stopLoading: true });
	fireEvent.click(
		screen
			.getByTestId("portal-audio-stop-button")
			.closest("[data-touch-target]") as HTMLElement,
	);
	expect(onStop).not.toHaveBeenCalled();
});

it("the alert is an alert for danger and a status for a warning, with one action", () => {
	const onAction = vi.fn();
	render(
		<MantineProvider>
			<ChannelAlert
				tone="danger"
				message="No microphone sound detected."
				actionLabel="Check mic"
				onAction={onAction}
			/>
			<ChannelAlert tone="warning" message="Connection unstable." />
		</MantineProvider>,
	);
	expect(screen.getByRole("alert").textContent).toContain("No microphone");
	expect(screen.getByRole("status").textContent).toBe("Connection unstable.");
	fireEvent.click(screen.getByRole("button", { name: "Check mic" }));
	expect(onAction).toHaveBeenCalled();
});
