// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Linkified } from "./linkify";

afterEach(cleanup);

const links = () =>
	screen
		.queryAllByRole("link")
		.map((a) => [a.getAttribute("href"), a.textContent]);

it("turns http and https addresses into links that open in a new tab", () => {
	const { container } = render(
		<Linkified text="See https://dembrane.com/docs and http://example.org/a?b=1#c please" />,
	);
	expect(links()).toEqual([
		["https://dembrane.com/docs", "https://dembrane.com/docs"],
		["http://example.org/a?b=1#c", "http://example.org/a?b=1#c"],
	]);
	for (const a of screen.getAllByRole("link")) {
		expect(a.getAttribute("target")).toBe("_blank");
		expect(a.getAttribute("rel")).toBe("noopener noreferrer");
	}
	expect(container.textContent).toBe(
		"See https://dembrane.com/docs and http://example.org/a?b=1#c please",
	);
});

it.each([
	["Go to https://dembrane.com.", "https://dembrane.com", "."],
	["Is it https://dembrane.com/x?", "https://dembrane.com/x", "?"],
	["(see https://dembrane.com/a)", "https://dembrane.com/a", ")"],
	[
		"https://en.wikipedia.org/wiki/Foo_(bar)!",
		"https://en.wikipedia.org/wiki/Foo_(bar)",
		"!",
	],
	['"https://dembrane.com/q",', "https://dembrane.com/q", '",'],
	["<https://dembrane.com/t>", "https://dembrane.com/t", ">"],
])("leaves trailing punctuation out of the link in %s", (text, href, after) => {
	const { container } = render(<Linkified text={text} />);
	expect(links()).toEqual([[href, href]]);
	expect(container.textContent).toBe(text);
	expect(container.textContent?.endsWith(after)).toBe(true);
});

it.each([
	"javascript:alert(1)",
	"JavaScript:alert(document.cookie)",
	"data:text/html,<b>hi</b>",
	"ftp://files.example.org/x",
	"mailto:ada@example.org",
	"www.dembrane.com",
	"http://",
	"https://.",
])("makes no link of %s", (text) => {
	const { container } = render(<Linkified text={text} />);
	expect(links()).toEqual([]);
	expect(container.textContent).toBe(text);
});

it("never links a javascript: address wrapped around an http one", () => {
	render(<Linkified text="javascript:fetch('https://evil.example/x')" />);
	for (const [href] of links()) expect(href?.startsWith("https://")).toBe(true);
});

it("shows markup in a message as text, never as HTML", () => {
	const { container } = render(
		<Linkified
			text={'<img src=x onerror="alert(1)"> <a href="javascript:x">y</a>'}
		/>,
	);
	expect(container.querySelector("img")).toBeNull();
	expect(links()).toEqual([]);
	expect(container.textContent).toBe(
		'<img src=x onerror="alert(1)"> <a href="javascript:x">y</a>',
	);
});

it("keeps line breaks and text around links as written", () => {
	const { container } = render(
		<Linkified text={"line one\nhttps://dembrane.com\n\nline three"} />,
	);
	expect(container.textContent).toBe(
		"line one\nhttps://dembrane.com\n\nline three",
	);
	expect(links()).toEqual([["https://dembrane.com", "https://dembrane.com"]]);
});
