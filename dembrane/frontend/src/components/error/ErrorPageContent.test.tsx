// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { setupDom } from "@/features/support/testing";
import { provideContactSupport } from "./contactSupport";
import { ErrorPageContent } from "./ErrorPageContent";

beforeAll(setupDom);
afterEach(cleanup);

function failWith(thrown: unknown) {
	const router = createMemoryRouter([
		{
			element: <p>fine</p>,
			errorElement: <ErrorPageContent />,
			loader: () => {
				throw thrown;
			},
			path: "/",
		},
	]);
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<RouterProvider router={router} />
			</MantineProvider>
		</I18nProvider>,
	);
}

it("offers Contact support beside Reload page, with the route error", async () => {
	const compose = vi.fn();
	const stop = provideContactSupport(compose);
	failWith(new Response("", { status: 500, statusText: "Server Error" }));
	await screen.findByRole("button", { name: "Reload page" });
	fireEvent.click(screen.getByRole("button", { name: "Contact support" }));
	expect(compose).toHaveBeenCalledWith({
		error_code: "http_500",
		subject: "Problem: 500 Server Error",
	});
	stop();
});

it("names a crash by its title", async () => {
	const compose = vi.fn();
	const stop = provideContactSupport(compose);
	failWith(new Error("boom"));
	fireEvent.click(
		await screen.findByRole("button", { name: "Contact support" }),
	);
	expect(compose).toHaveBeenCalledWith({
		error_code: "page_error",
		subject: "Problem: Something went wrong",
	});
	stop();
});

it("has no Contact support when signed out, or on a missing page", async () => {
	failWith(new Error("boom"));
	await screen.findByRole("button", { name: "Reload page" });
	expect(screen.queryByRole("button", { name: "Contact support" })).toBeNull();
	cleanup();
	const stop = provideContactSupport(() => {});
	failWith(new Response("", { status: 404, statusText: "Not Found" }));
	await screen.findByRole("link", { name: "Return home" });
	expect(screen.queryByRole("button", { name: "Contact support" })).toBeNull();
	stop();
});
