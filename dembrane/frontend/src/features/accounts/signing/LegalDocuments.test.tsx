// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { offerDetail } from "../contract/fixtures.gen";
import { FinishStep, LegalDocuments } from "./SignRoute";

// Above Sign: the documents the agreement is made of, each opening the version the offer
// pinned. The pages are drawn on a canvas, so the links printed in them do nothing.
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
afterEach(cleanup);

const show = (doc: Parameters<typeof LegalDocuments>[0]["doc"]) =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<LegalDocuments doc={doc} />
			</MantineProvider>
		</I18nProvider>,
	);

describe("documents that form the agreement", () => {
	it("links the pinned terms, SLA and DPA of an offer, each with its version", () => {
		show(offerDetail);
		expect(screen.getByText("Documents that form the agreement")).toBeTruthy();
		for (const pin of offerDetail.legal) {
			const link = screen.getByTestId(
				`sign-document-${pin.kind}`,
			) as HTMLAnchorElement;
			expect(link.href).toContain(
				`/documents/${offerDetail.id}/legal/${pin.kind}`,
			);
			expect(link.href).not.toContain("dembrane.com/legal");
			expect(link.target).toBe("_blank");
			expect(link.textContent).toContain(`(${pin.version})`);
		}
		expect(screen.getByTestId("sign-document-terms").textContent).toContain(
			"General terms and conditions",
		);
	});

	it("leaves out a text the document has no pinned copy of, so no link leads nowhere", () => {
		show({
			...offerDetail,
			legal: offerDetail.legal.map((pin) =>
				pin.kind === "sla" ? { ...pin, text_url: null } : pin,
			),
		});
		expect(screen.queryByTestId("sign-document-sla")).toBeNull();
		expect(screen.getByTestId("sign-document-terms")).toBeTruthy();
		cleanup();
		// None pinned at all: no heading over an empty list either.
		show({
			...offerDetail,
			legal: offerDetail.legal.map((pin) => ({ ...pin, text_url: null })),
		});
		expect(screen.queryByTestId("sign-documents")).toBeNull();
	});

	it("shows nothing on the DPA itself or when nothing is pinned", () => {
		show({ ...offerDetail, kind: "dpa" });
		expect(screen.queryByTestId("sign-documents")).toBeNull();
		cleanup();
		show({ ...offerDetail, legal: [] });
		expect(screen.queryByTestId("sign-documents")).toBeNull();
	});
});

describe("optional Billing invitation at signing", () => {
	it("signs without membership by default and binds the choice to the displayed invitation", () => {
		const sign = vi.fn();
		const grant = "56132f96-53a3-4f85-890b-e59b6cdc34fe";
		const step = (id?: string) => (
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<FinishStep
						doc={{
							...offerDetail,
							access: "signer",
							billing_invitation: id
								? { expires_at: "2035-09-10T12:15:00Z", id }
								: undefined,
						}}
						asksDpa={false}
						complete
						choice={null}
						dpa={null}
						onDpa={vi.fn()}
						confirmation={null}
						error={null}
						submitting={false}
						onBack={vi.fn()}
						onFill={vi.fn()}
						onSign={sign}
					/>
				</MantineProvider>
			</I18nProvider>
		);
		const view = render(step(grant));
		const checkbox = screen.getByRole("checkbox", {
			name: /also join the organisation with the billing role/i,
		}) as HTMLInputElement;
		expect(checkbox.checked).toBe(false);
		expect(screen.getByTestId("sign-privacy").textContent).toContain(
			"your IP address",
		);
		expect(screen.getByTestId("sign-privacy").textContent).toContain(
			"Everyone in the data room",
		);
		const disclosure = screen.getByText(/optional until.*2035/i);
		expect(disclosure.textContent).toContain("continues after signing");
		expect(disclosure.textContent).toContain(
			"sign documents without a named signer",
		);
		expect(disclosure.textContent).not.toContain("shared workspaces");
		fireEvent.click(screen.getByTestId("sign-submit"));
		expect(sign).toHaveBeenLastCalledWith(undefined);
		fireEvent.click(checkbox);
		fireEvent.click(screen.getByTestId("sign-submit"));
		expect(sign).toHaveBeenLastCalledWith(grant);
		view.rerender(step("4d594855-f636-43d9-a990-775ceda92c05"));
		expect(checkbox.checked).toBe(false);
		fireEvent.click(screen.getByTestId("sign-submit"));
		expect(sign).toHaveBeenLastCalledWith(undefined);
		view.rerender(step());
		expect(screen.queryByRole("checkbox")).toBeNull();
	});
});
