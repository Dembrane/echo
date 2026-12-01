// @vitest-environment jsdom
import { act, cleanup, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { png, renderAt, setupDom } from "@/features/support/testing";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("@/components/common/Toaster", () => ({
	toast: { error: toastError },
}));

const { ImageDraftList, useImageDrafts } = await import("./ImageDrafts");

beforeAll(setupDom);
afterEach(cleanup);

it("images added twice in one turn are both kept, and the limit counts them all", () => {
	const { result } = renderHook(() => useImageDrafts());
	act(() => {
		result.current.add([png("a.png")]);
		result.current.add([png("b.png")]);
	});
	expect(result.current.files.map((f) => f.name)).toEqual(["a.png", "b.png"]);
	act(() => {
		result.current.add([png("c.png"), png("d.png")]);
		result.current.add([png("e.png")]);
	});
	expect(result.current.files.map((f) => f.name)).toEqual([
		"a.png",
		"b.png",
		"c.png",
		"d.png",
	]);
	expect(toastError).toHaveBeenLastCalledWith("Up to 4 images");
	act(() => {
		result.current.remove(0);
		result.current.remove(0);
	});
	expect(result.current.files.map((f) => f.name)).toEqual(["c.png", "d.png"]);
});

it("draws waiting images as square thumbnails", () => {
	const Drafts = () => {
		const drafts = useImageDrafts();
		return (
			<>
				<button type="button" onClick={() => drafts.add([png("shot.png")])}>
					add
				</button>
				<ImageDraftList drafts={drafts} />
			</>
		);
	};
	renderAt("/", <Drafts />);
	act(() => screen.getByRole("button", { name: "add" }).click());
	const img = screen.getByRole("img", { name: "shot.png" });
	expect(img.style.getPropertyValue("--image-radius")).not.toMatch(/radius-/);
});
