// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCampaignPreview } from "./useCampaignPreview";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

it("late samples cannot replace a newer audience or reappear after access is removed", async () => {
	vi.useFakeTimers();
	let finish!: (value: string) => void;
	const delayed = () =>
		new Promise<string>((resolve) => {
			finish = resolve;
		});
	const current = vi.fn(async () => "second@example.test");
	const preview = renderHook(
		(load: (() => Promise<string>) | null) => useCampaignPreview(load),
		{ initialProps: delayed as (() => Promise<string>) | null },
	);
	await act(() => vi.advanceTimersByTimeAsync(450));
	expect(preview.result.current.pending).toBe(true);
	preview.rerender(current);
	expect(preview.result.current.data).toBeUndefined();
	await act(() => vi.advanceTimersByTimeAsync(450));
	expect(preview.result.current.data).toBe("second@example.test");
	await act(async () => finish("previous@example.test"));
	expect(preview.result.current.data).toBe("second@example.test");
	preview.rerender(null);
	expect(preview.result.current.data).toBeUndefined();
	preview.result.current.refresh();
	expect(current).toHaveBeenCalledTimes(1);
});
