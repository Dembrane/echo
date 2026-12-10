---
title: Transcripten lezen, bewerken en exporteren
description: Vind gesprekken, controleer statussen, lees transcripten en samenvattingen, ken trefwoorden toe, transcribeer opnieuw, verplaats, verwijder en exporteer Markdown-transcripten of MP3-audio.
audience: host
generated_by: echo-docs-refresh-2026-12
---

# Transcripten lezen, bewerken en exporteren

Elke gesproken opname, getypte bijdrage en geüploade audio wordt een gesprek met een transcript en een samenvatting. Open "Conversations" in de zijbalk van je project voor de volledige lijst, of bekijk de nieuwste gesprekken op "Overview".

![Gesprekkenlijst met zoeken, sorteren, trefwoordfilters en Select conversations](../../assets/screenshots/host-conversations-list.png)

Audio uit het portaal komt binnen in stukken van 30 seconden en wordt direct getranscribeerd. Terwijl dit loopt, toont "Conversations" in de zijbalk een voortgangsring. Zodra de deelnemer op "Finish" klikt (of na 5 minuten zonder nieuwe audio), schrijft dembrane de samenvatting.

## 1. Gesprekken vinden en filteren

Op de pagina "Conversations":

- Gebruik "Search" om te zoeken in titels, namen van deelnemers, e-mailadressen en samenvattingen.
- Gebruik "Sort" om te sorteren op nieuwste, oudste, naam of lengte.
- Filter op "Tags" of zet "Verified" aan om alleen gesprekken met goedgekeurde Verify-uitkomsten te zien.

Wil je zoeken in de tekst van transcripten over alle projecten heen die je kunt openen? Gebruik dan "Search" bovenaan de zijbalk of druk op Ctrl K (⌘K op een Mac).

Voor het volledige overzicht van alle statuslabels en hun betekenis, zie [conversations and transcripts](../../features/conversations-and-transcripts.md).

## 2. Een transcript en samenvatting lezen

Open een gesprek om de gesprekspagina te bekijken:

- Bovenaan staat "Summary". Kopieer de samenvatting, of klik op "Regenerate summary" om deze te vervangen door een nieuwe versie van het taalmodel.
- "Outcomes" verschijnt wanneer jouw portaal Verify gebruikt en de deelnemer uitkomsten heeft goedgekeurd.
- Daaronder staat "Transcript", met een blok en tijdstip per stuk audio. Zet "Show audio player" aan om elk fragment direct bij de tekst na te luisteren.

![Gesprekspagina met Summary, Transcript-knoppen en acties onderaan](../../assets/screenshots/host-transcript-view.png)

Een samenvatting is een snelle manier om overzicht te krijgen. Als een precies punt ertoe doet, lees dan het transcript en luister de audio na.

## 3. Gegevens bewerken, trefwoorden toekennen of opnieuw transcriberen

- Gegevens aanpassen: klik op het bewerkicoon ("Manage") bij een rij in de lijst om "Edit conversation" te openen. Pas "Name", "Title", "Tags" of "Summary" aan; wijzigingen worden automatisch opgeslagen.
- Trefwoorden toekennen: maak eerst trefwoorden aan in de [portaalbewerker](./portal-editor.nl-NL.md) en wijs ze daarna toe in "Edit conversation" (of laat deelnemers ze vooraf kiezen, of laat "Auto-generate titles" tot drie trefwoorden toekennen).
- Een transcript verbeteren: je kunt de tekst van een transcript niet rechtstreeks bewerken. Voeg in plaats daarvan ontbrekende namen of vaktermen toe bij "Key terms" onder "Project brief" in de zijbalk, en klik op de ronde pijl naast "Transcript" ("Retranscribe conversation", Beta) om een nieuwe versie van dezelfde audio te maken. Zie [ontbrekende of onjuiste transcripten en samenvattingen oplossen](./troubleshooting-transcripts-and-summaries.nl-NL.md).

## 4. Vragen stellen over een selectie

Klik op "Select conversations" op de pagina "Conversations", vink de gewenste gesprekken aan en klik op "Ask about these" om een chat te starten over precies die selectie. Zie [chat en Ask](./chat-and-ask.nl-NL.md).

## 5. Verplaatsen, verwijderen of exporteren

Onderaan een gesprekspagina vind je:

- "Move to another project": verplaatst een gesprek (met bijbehorende trefwoorden, chats en uitkomsten) naar een ander project dat je mag bewerken. Gesprekken kunnen niet in of uit een werkruimte voor een externe klant worden verplaatst.
- "Delete conversation": verwijdert het gesprek blijvend (alleen voor admins en leden). Verwijderen geeft geen uren terug van de 5 uur per maand op het gratis abonnement; verwijderde audio blijft meetellen onder "Deleted" in het projectgebruik.

Transcripten of audio exporteren:

| Wat je wilt | Waar je klikt | Wat je krijgt |
|---|---|---|
| Een transcript | Het downloadicoon naast "Transcript" | Een Markdown-bestand |
| Alle transcripten van een project | "Manage", "Export", "Download all transcripts" | Een zip-bestand met een Markdown-bestand per gesprek |
| Een audio-opname | "Download audio" onderaan het gesprek | Een MP3-bestand (de knop is uitgeschakeld voor geanonimiseerde of alleen getypte gesprekken, die geen audio hebben) |

Bij geanonimiseerde gesprekken zijn audio afspelen, audio downloaden en opnieuw transcriberen uitgeschakeld om de privacy van deelnemers te beschermen. Voor meer over exportformaten, zie [export and data portability](../../features/export-and-data-portability.md).

## Gerelateerd

- [Ontbrekende of onjuiste transcripten en samenvattingen oplossen](./troubleshooting-transcripts-and-summaries.nl-NL.md): kernbegrippen toevoegen, opnieuw transcriberen en fouten oplossen.
- [Opnames, uploads en tekst verzamelen](./collecting-conversations.nl-NL.md): hoe gesprekken een project binnenkomen.
- [Chat en Ask](./chat-and-ask.nl-NL.md): stel vragen over jouw gesprekken.
- [Conversations and transcripts](../../features/conversations-and-transcripts.md): de volledige functiereferentie.
- [Export and data portability](../../features/export-and-data-portability.md): elke manier om jouw data te exporteren.
