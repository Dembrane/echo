---
title: Ontbrekende of onjuiste transcripten en samenvattingen oplossen
description: Wat je doet als een transcript spelfouten bevat, een samenvatting de kern mist, of een gesprek geen tekst of een foutmelding laat zien.
audience: host
generated_by: echo-docs-refresh-2026-12
---

# Ontbrekende of onjuiste transcripten en samenvattingen oplossen

Bijna elk probleem met een transcript of samenvatting valt in een van deze drie gevallen: het transcript bevat fouten, de samenvatting mist de kern, of er is helemaal geen tekst. Zoek hieronder het probleem dat voor jou geldt.

| Wat je ziet | Ga naar |
|---|---|
| Namen of vaktermen zijn verkeerd gespeld, of stukken lezen slecht | 1. Fouten in een transcript oplossen |
| De samenvatting is vaag, gaat over iets anders of staat in de verkeerde taal | 2. Een samenvatting verbeteren |
| "Transcribing", "Empty", "Transcription error" of helemaal niets | 3. Ontbrekende transcripten of samenvattingen oplossen |

## 1. Fouten in een transcript oplossen

Je kunt de tekst van een transcript niet rechtstreeks bewerken. Geef dembrane in plaats daarvan betere context en laat de audio opnieuw transcriberen.

1. Voeg kernbegrippen toe: open "Project brief" in de zijbalk van je project (of klik op "Set key terms" op "Overview") en voeg onder "Key terms" de namen van mensen, plaatsen, organisaties en vaktermen toe die verkeerd zijn gespeld. Druk na elk begrip op Enter.
2. Controleer de taal: open "Portal editor", "Welcome" en controleer "Language". Dit dient als hint voor de transcriptie wanneer de audio ruimte laat voor twijfel.
3. Transcribeer opnieuw: open het gesprek, klik op de ronde pijl naast de kop "Transcript" ("Retranscribe conversation", Beta), vul een "New conversation name" in en klik op "Retranscribe".

Kernbegrippen toevoegen verandert bestaande transcripten niet. Opnieuw transcriberen maakt een nieuw transcript met jouw bijgewerkte kernbegrippen.

### Wat opnieuw transcriberen doet

- Het maakt een nieuw gesprek van dezelfde audio, met een vers transcript. Het origineel blijft intact en beide gesprekken verwijzen naar elkaar. Verwijder het oude gesprek zelf zodra je tevreden bent met het nieuwe.
- Je ziet "Retranscription started. New conversation will be available soon." Klik op "Go to new conversation".
- "Anonymize transcript" volgt standaard de projectinstelling. Staat dit aan, dan heeft het nieuwe gesprek geen audio-afspeelfunctie, geen audiodownload en kan het niet nogmaals opnieuw worden getranscribeerd.
- "Attach verified artifacts" verschijnt wanneer het origineel goedgekeurde Verify-uitkomsten heeft; zet dit aan om ze mee te kopiëren.
- Op het gratis abonnement gebruikt opnieuw transcriberen geen uren van jouw 5 maandelijkse audio-uren, maar het telt wel mee voor het maandelijkse tegoed voor taalmodelfuncties. Als dat tegoed op is, opent "Retranscribe" een upgradevenster tot de 1e van de volgende maand.
- Een geanonimiseerd gesprek kun je niet opnieuw transcriberen.

### Tekens die je in een transcript kunt tegenkomen

| Teken | Betekenis |
|---|---|
| `[unclear]` of `[crosstalk]` | Woorden die dembrane niet kon verstaan; dembrane laat liever een stuk weg dan dat het gokt. |
| `[Nothing to transcribe]` | In dat stuk audio werd niet gesproken. Dit is geen fout. |
| `<redacted_name>` en vergelijkbare tekens | Het gesprek is geanonimiseerd en persoonsgegevens zijn vervangen (namen in jouw kernbegrippen worden ook vervangen). |
| "Unable to process this chunk" | Dat stuk audio kon niet worden getranscribeerd. Zie deel 3. |

Voor een volgende sessie: houd de telefoon dicht bij de mensen die praten en weg van hard achtergrondgeluid.

## 2. Een samenvatting verbeteren

Een taalmodel schrijft de samenvatting op basis van het transcript, de naam en de "Project context" van het project, jouw kernbegrippen, de "Page title" en "Page content" van het portaal, en eventuele goedgekeurde Verify-uitkomsten. De samenvatting staat in de taal van het project.

1. Zorg eerst dat het transcript klopt (deel 1). Een samenvatting kan niet beter zijn dan het transcript eronder.
2. Scherp "Project context" aan: open "Project brief" in de zijbalk (of klik op "Set project context" op "Overview") en beschrijf duidelijk waar het project over gaat en wat je wilt leren.
3. Open het gesprek en klik naast "Summary" op "Regenerate summary", en bevestig met "Regenerate". De nieuwe samenvatting vervangt de vorige.

Andere opties:

- Staat "Auto-generate titles" aan, dan wordt bij het opnieuw genereren ook de titel herschreven en kunnen er trefwoorden bij komen.
- Wil je de samenvatting zelf schrijven of aanpassen, klik dan op "Manage" bij het gesprek om "Edit conversation" te openen en typ over de tekst heen.
- Staat de samenvatting in de verkeerde taal, pas dan "Language" op "Welcome" in de portaalbewerker aan en genereer opnieuw.
- Een samenvatting met `[No transcript available]` betekent dat het gesprek geen transcripttekst heeft. Zie deel 3.

## 3. Ontbrekende transcripten of samenvattingen oplossen

| Wat je ziet | Wat het betekent | Wat je doet |
|---|---|---|
| "Transcribing" in de lijst, of "Transcribing..." bij een blok | dembrane is de audio nog aan het verwerken. | Wacht even. Een stuk dat mislukt wordt ongeveer 15 minuten lang opnieuw geprobeerd voordat dembrane stopt. |
| "No transcript exists for this conversation yet. Please check back later." | Er is nog geen stuk audio binnengekomen. | Wacht tijdens een opname minimaal 30 seconden op het eerste stuk. Zie bij een afgerond gesprek "Empty". |
| "Empty" | In de lijst: er is geen audio binnengekomen. Op de gesprekspagina: het gesprek is afgerond zonder tekst. | Een opname die net is begonnen vult zich vanzelf. Bij een afgerond gesprek zonder audio valt er niets terug te halen; vraag de deelnemer om opnieuw op te nemen. Zie je ook "Transcription error", kijk dan bij de volgende rij. |
| "Transcription error", en "Unable to process this chunk" | Een deel van de audio kon niet worden getranscribeerd. De rest is wel getranscribeerd en samengevat, en de opname is bewaard. | Transcribeer opnieuw om de hele opname een nieuwe kans te geven. Mislukt hetzelfde deel weer, laat het ons dan weten via "Give feedback". |
| "Generate summary" is grijs | Voor een samenvatting is eerst transcripttekst nodig. | Wacht tot het transcript klaar is en klik dan op "Generate summary". |
| Een afgerond gesprek heeft nog geen samenvatting | De samenvatting staat nog in de wachtrij of de eerste poging is mislukt. | dembrane probeert het elke 5 minuten opnieuw, of je kunt zelf op "Generate summary" klikken. |

## Kom je er niet uit?

Open het gesprek en klik op "Give feedback" onder "Help", onderaan de zijbalk. Jouw huidige pagina wordt meegestuurd zodat het team van dembrane het precieze gesprek kan terugvinden. Je kunt ook een supportticket openen via "Support" in hetzelfde menu. Zie [hulp krijgen](./getting-help.nl-NL.md).

## Gerelateerd

- [Transcripten lezen, bewerken en exporteren](./transcripts-and-conversations.nl-NL.md)
- [Het deelnemersportaal aanpassen](./portal-editor.nl-NL.md)
- [Opnames, uploads en tekst verzamelen](./collecting-conversations.nl-NL.md)
- [Abonnementen, facturatie en gebruik](./tiers-billing-and-usage.md)
- [Hulp krijgen](./getting-help.nl-NL.md)
