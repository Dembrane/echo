/**
 * The fixtures are the sample council's, in Dutch. An English screenshot gets English
 * sample texts laid over them here, in memory, before the fixture backend first reads
 * them; the generated fixtures and the server's stay as they are. Whole texts are
 * swapped; a title inside a longer text is swapped where it appears.
 */
const ENGLISH: Record<string, string> = {
	"5 seats, 12 maanden (60 seat-maanden)":
		"5 seats, 12 months (60 seat-months)",
	Adres: "Address",
	"Btw-nummer": "VAT number",
	"Dat kan. Na ondertekening zetten we de facturatie op vier kwartaalfacturen; het totaal blijft gelijk.":
		"Yes. Once it is signed, we split the invoicing into four quarterly invoices; the total stays the same.",
	"Datum van ondertekening": "Date of signing",
	"dembrane changemaker, jaarlicentie": "dembrane changemaker, yearly license",
	"Einddatum 31-10-2027": "End date 31-10-2027",
	Functie: "Job title",
	"Halve dag op locatie, tot 15 deelnemers":
		"Half a day on site, up to 15 participants",
	Handtekening: "Signature",
	"Hierbij ons logo.": "Here is our logo.",
	"Inclusief voorbereiding": "Preparation included",
	"Kunnen we per kwartaal betalen?": "Can we pay quarterly?",
	"Met je handtekening geldt de verwerkersovereenkomst, en is de overeenkomst compleet.":
		"Signing puts the DPA in force, which completes the agreement.",
	"Met je handtekening is de overeenkomst compleet: wij kunnen factureren, en je voorwaarden, SLA en verwerkersovereenkomst gelden.":
		"Signing makes the agreement complete, so we can invoice and your terms, SLA and DPA are in force.",
	Naam: "Name",
	"Offerte jaarlicentie DMB-DEMO-1": "Yearly license offer DMB-DEMO-1",
	"Onbeperkt aantal uren opnames": "Unlimited hours of recordings",
	"Onze afdeling financien vraagt of de jaarlicentie ook per kwartaal gefactureerd kan worden.":
		"Our finance department asks whether the yearly license can be invoiced per quarter.",
	Organisatie: "Organisation",
	"Startdatum 01-11-2026": "Start date 01-11-2026",
	"Stuur ons jullie PO-nummer": "Send us your PO number",
	"Upload jullie logo": "Upload your logo",
	"Voor de presentatie en het rapport: een logo als SVG of PNG.":
		"For the presentation and the report: a logo as SVG or PNG.",
	"Werken jullie met inkoopordernummers? Stuur het nummer, dan zetten we het op de factuur.":
		"Do you work with purchase order numbers? Send the number and we put it on the invoice.",
	Wethouder: "Alderman",
};
const PHRASES = Object.entries(ENGLISH).filter(([nl]) => nl.includes(" "));
export function inEnglish(v: unknown): unknown {
	if (typeof v === "string")
		return (
			ENGLISH[v] ?? PHRASES.reduce((out, [nl, en]) => out.split(nl).join(en), v)
		);
	if (Array.isArray(v)) {
		v.forEach((x, i) => {
			v[i] = inEnglish(x);
		});
		return v;
	}
	if (v && typeof v === "object") {
		const o = v as Record<string, unknown>;
		// The offer is then an English one, so its PDF is drawn in English.
		for (const k of Object.keys(o))
			o[k] = k === "language" && o[k] === "nl" ? "en" : inEnglish(o[k]);
		return o;
	}
	return v;
}
