---
title: Ontbrekende of onjuiste transcripten en samenvattingen oplossen
description: Wat je doet als een transcript spelfouten heeft, een samenvatting de kern mist, of een gesprek geen tekst of een fout toont.
audience: host
generated_by: docs generator
source_hash: sha256:913fe4f536076141a7be0ba43ad72d17029e78b166c898d6e7e8bbf96879ed48
---

# Ontbrekende of onjuiste transcripten en samenvattingen oplossen

Bijna elk probleem met een transcript of samenvatting valt in een van drie gevallen: het transcript bevat fouten, de samenvatting mist de kern, of er is helemaal geen tekst. Zoek hieronder het jouwe.

| Wat je ziet | Ga naar |
|---|---|
| Namen of vaktaal zijn verkeerd gespeld, of stukken lezen slecht | 1. Fouten in een transcript verbeteren |
| De samenvatting is vaag, gaat over iets anders of staat in de verkeerde taal | 2. Een samenvatting verbeteren |
| "Wordt getranscribeerd", "Leeg", "Transcriptiefout" of helemaal niets | 3. Ontbrekende transcripten of samenvattingen oplossen |

## 1. Fouten in een transcript verbeteren

Je kunt de tekst van een transcript niet direct bewerken. Geef dembrane in plaats daarvan betere context en transcribeer de audio opnieuw.

1. Voeg kernbegrippen toe: open "Projectbriefing" in de zijbalk van het project (of druk op "Kernbegrippen instellen" op "Overzicht") en voeg onder "Kernbegrippen" de namen van mensen, plaatsen, organisaties en vaktaal toe die fout gingen. Druk na elke term op Enter.
2. Controleer de taal: open "Portaalbewerker", "Welkom" en kijk bij "Taal". De taal dient als hint voor de transcriptie als de audio ruimte laat voor twijfel.
3. Transcribeer opnieuw: open het gesprek, klik op de ronde pijl naast de kop "Transcriptie" ("Hertranscriptie gesprek", bèta), vul een "Nieuwe gespreksnaam" in en druk op "Hertranscriptie".

Kernbegrippen toevoegen verandert bestaande transcripten niet. Opnieuw transcriberen maakt een nieuw transcript met je bijgewerkte kernbegrippen.

### Wat opnieuw transcriberen doet

- Het maakt een nieuw gesprek van dezelfde audio, met een nieuw transcript. Het origineel blijft intact en beide gesprekken verwijzen naar elkaar. Verwijder het origineel zodra je tevreden bent met het nieuwe.
- Je ziet "Hertranscriptie gestart. Nieuw gesprek wordt binnenkort beschikbaar." Druk op "Ga naar nieuw gesprek".
- "Transcript anonimiseren" staat standaard zoals de projectinstelling. Staat het aan, dan heeft het nieuwe gesprek geen audio-afspelen en geen audiodownload, en kan het niet nog eens opnieuw worden getranscribeerd.
- "Geverifieerde artefacten toevoegen" verschijnt als het origineel goedgekeurde resultaten van Verifiëren heeft. Zet het aan om die mee te kopiëren.
- Op het gratis abonnement kost opnieuw transcriberen geen van je 5 audio-uren per maand, maar het telt wel mee voor het maandtegoed voor functies met een taalmodel. Is dat tegoed op, dan opent "Hertranscriptie" tot de 1e van de volgende maand een vraag om te upgraden.
- Een geanonimiseerd gesprek kun je niet opnieuw transcriberen.

### Markeringen die je in een transcript kunt zien

| Markering | Betekenis |
|---|---|
| `[unclear]` of `[crosstalk]` | Woorden die dembrane niet kon verstaan. Het laat een stuk liever weg dan te gokken. |
| `[Nothing to transcribe]` | Dat stuk audio bevatte geen spraak. Dit is geen fout. |
| `<redacted_name>` en vergelijkbaar | Het gesprek is geanonimiseerd en persoonsgegevens zijn vervangen (namen in je kernbegrippen worden ook vervangen). |
| "Kan dit fragment niet verwerken" | Dat stuk audio kon niet worden getranscribeerd. Zie deel 3. |

Houd bij volgende sessies de telefoon dicht bij de sprekers en uit de buurt van hard achtergrondgeluid.

## 2. Een samenvatting verbeteren

Een taalmodel schrijft de samenvatting op basis van het transcript, de naam en de "Projectcontext" van het project, je kernbegrippen, de "Paginatitel" en "Pagina-inhoud" van de portal, en eventuele goedgekeurde resultaten van Verifiëren. Het schrijft in de taal van het project.

1. Verbeter eerst het transcript (deel 1). Een samenvatting is nooit beter dan het transcript eronder.
2. Scherp de "Projectcontext" aan: open "Projectbriefing" in de zijbalk (of druk op "Projectcontext instellen" op "Overzicht") en beschrijf duidelijk waar het project over gaat en wat je wilt leren.
3. Open het gesprek, druk op "Samenvatting opnieuw genereren" naast "Samenvatting" en bevestig met "Opnieuw genereren". De nieuwe samenvatting vervangt de vorige.

Andere mogelijkheden:

- Staat "Automatisch titels genereren" aan, dan herschrijft opnieuw genereren ook de titel en kan het tags toevoegen.
- Wil je de samenvatting zelf schrijven of aanpassen, druk dan op "Beheren" bij de rij van het gesprek om "Gesprek bewerken" te openen en typ over de tekst heen.
- Staat de samenvatting in de verkeerde taal, wijzig dan "Taal" op "Welkom" in de portaalbewerker en genereer opnieuw.
- Staat er in een samenvatting `[No transcript available]`, dan heeft het gesprek geen transcripttekst. Zie deel 3.

## 3. Ontbrekende transcripten of samenvattingen oplossen

| Wat je ziet | Wat het betekent | Wat je doet |
|---|---|---|
| "Wordt getranscribeerd" in de lijst, of "Transcriptie wordt uitgevoerd..." bij een blok | dembrane verwerkt de audio nog. | Wacht. Een stuk dat mislukt, wordt ongeveer 15 minuten opnieuw geprobeerd voordat dembrane stopt. |
| "Er is nog geen transcript beschikbaar voor dit gesprek. Controleer later opnieuw." | Er is nog geen stuk audio binnen. | Wacht tijdens een opname minstens 30 seconden op het eerste stuk. Bij een afgerond gesprek: zie "Leeg". |
| "Leeg" | In de lijst: er is geen audio binnengekomen. Op de gesprekspagina: het gesprek is afgerond zonder tekst. | Een opname die net is begonnen, vult zich vanzelf. Een afgerond gesprek zonder audio heeft niets om terug te halen. Vraag de deelnemer om opnieuw op te nemen. Staat er ook "Transcriptiefout", zie dan de volgende rij. |
| "Transcriptiefout", en "Kan dit fragment niet verwerken" | Een deel van de audio kon niet worden getranscribeerd. De rest is getranscribeerd en samengevat, en de opname is bewaard. | Transcribeer opnieuw om de hele opname een nieuwe ronde te geven. Mislukt hetzelfde deel weer, laat het ons dan weten via "Feedback geven". |
| "Samenvatting genereren" is grijs | Een samenvatting heeft eerst transcripttekst nodig. | Wacht tot het transcript klaar is en druk dan op "Samenvatting genereren". |
| Een afgerond gesprek heeft nog geen samenvatting | De samenvatting staat nog in de wachtrij of de eerste poging is mislukt. | dembrane probeert het elke 5 minuten opnieuw, of druk zelf op "Samenvatting genereren". |

## Kom je er niet uit?

Open het gesprek en druk op "Feedback geven" onder "Help" onderaan de zijbalk. Je huidige pagina gaat mee, zodat het dembrane-team precies het goede gesprek vindt. Je kunt ook een supportticket openen via "Ondersteuning" in hetzelfde menu. Zie [hulp krijgen](./getting-help.nl-NL.md).

## Gerelateerd

- [Transcripten bekijken, bewerken en exporteren](./transcripts-and-conversations.nl-NL.md)
- [Het deelnemersportaal aanpassen](./portal-editor.nl-NL.md)
- [Opnames, uploads en tekst verzamelen](./collecting-conversations.nl-NL.md)
- [Abonnementen, facturatie en gebruik](./tiers-billing-and-usage.nl-NL.md)
- [Hulp krijgen](./getting-help.nl-NL.md)
