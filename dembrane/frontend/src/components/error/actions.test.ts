// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { beforeAll, expect, it, vi } from "vitest";
import type { PresentedError } from "@/lib/errors/present";
import { actionTarget } from "./actions";

const base: PresentedError = {
	action: "none",
	admin: null,
	code: "x.y",
	fields: {},
	message: "m",
	params: {},
	status: 400,
};

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
});

it("links each action where it should", () => {
	window.history.pushState({}, "", "/o/org-1/projects?tab=a");
	expect(actionTarget({ ...base, action: "upgrade" }, i18n)?.href).toBe(
		"/o/org-1/settings/billing",
	);
	expect(
		actionTarget(
			{ ...base, action: "upgrade", params: { organisation_id: "org-2" } },
			i18n,
		)?.href,
	).toBe("/o/org-2/settings/billing");
	expect(actionTarget({ ...base, action: "sign_in" }, i18n)?.href).toBe(
		`/login?next=${encodeURIComponent("/o/org-1/projects?tab=a")}`,
	);
	expect(actionTarget({ ...base, action: "retry" }, i18n)).toBeNull();
	const retry = () => {};
	expect(
		actionTarget({ ...base, action: "retry" }, i18n, { onRetry: retry })
			?.onClick,
	).toBe(retry);
	expect(actionTarget({ ...base, action: "contact_admin" }, i18n)).toBeNull();
	expect(
		actionTarget(
			{
				...base,
				action: "contact_admin",
				admin: { email: "a@b.c", name: "Ada" },
			},
			i18n,
		),
	).toEqual({ href: "mailto:a@b.c", label: "Email Ada" });
	expect(
		actionTarget({ ...base, action: "contact_support" }, i18n)?.href,
	).toContain("subject=dembrane%3A%20x.y");
	for (const action of ["fix_input", "wait", "none"] as const)
		expect(actionTarget({ ...base, action }, i18n)).toBeNull();
});

it("opens a prefilled ticket for contact_support when signed in, else the mailto", () => {
	const contactSupport = vi.fn();
	const target = actionTarget(
		{
			...base,
			action: "contact_support",
			code: "billing.request_failed",
			message: "Something went wrong that we need to fix. Contact support.",
		},
		i18n,
		{ contactSupport },
	);
	expect(target?.href).toBeUndefined();
	target?.onClick?.();
	expect(contactSupport).toHaveBeenCalledWith({
		error_code: "billing.request_failed",
		subject: "Problem: Something went wrong that we need to fix",
	});
	expect(actionTarget({ ...base, action: "contact_support" }, i18n)?.href).toBe(
		`mailto:support@dembrane.com?subject=${encodeURIComponent("dembrane: x.y")}`,
	);
});

it("names the problem by its code without a message, by status without a code, within 80", () => {
	const drafts: unknown[] = [];
	const contactSupport = (d: unknown) => drafts.push(d);
	const click = (over: Partial<PresentedError>) =>
		actionTarget({ ...base, action: "contact_support", ...over }, i18n, {
			contactSupport,
		})?.onClick?.();
	click({ message: "" });
	click({ code: null, status: 500 });
	click({ message: "x".repeat(120) });
	expect(drafts).toEqual([
		{ error_code: "x.y", subject: "Problem: x.y" },
		{ error_code: "http_500", subject: "Problem: m" },
		{ error_code: "x.y", subject: `Problem: ${"x".repeat(71)}` },
	]);
});
