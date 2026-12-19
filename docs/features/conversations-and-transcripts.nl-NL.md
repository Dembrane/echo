---
title: Gesprekken en transcripten
description: De gesprekken in een project vinden, lezen, samenvatten, bewerken, verplaatsen, downloaden en verwijderen, en wat elke status en elk label betekent.
audience: host
generated_by: docs generator
source_hash: sha256:322a791541a89193abdcfdd8f8414e5536839958621baf843a5a7607bad7f58d
---

# Gesprekken en transcripten

Een gesprek is één opname, één geüpload audiobestand, of één set getypte antwoorden uit de portal.
Open "Gesprekken" in de zijbalk van het project om ze allemaal te zien. Open er een om de
samenvatting en het transcript te lezen.

Iedereen die het project kan openen, kan de gesprekken lezen. Bewerken vraagt de rol eigenaar,
beheerder, lid of extern. Verwijderen vraagt eigenaar, beheerder of lid. Zie
[rollen en rechten](./roles-and-permissions.nl-NL.md).

## De lijst

| Knop | Wat het doet |
|---|---|
| "Zoeken" | Zoekt elk woord dat je typt in de naam van de deelnemer, het e-mailadres van de deelnemer, de titel en de samenvatting. Het zoekt niet in de tekst van het transcript. |
| "Sorteer" | "Nieuwste eerst", "Oudste eerst", "Naam A-Z", "Naam Z-A", "Langste eerst", "Kortste eerst" |
| "Tags" en "Geverifieerd" | Filter op tag, of toon alleen gesprekken met een goedgekeurd resultaat. "Filters resetten" wist ze. |
| "Gesprekken selecteren" | Vink gesprekken aan, en "Hierover vragen" start er een chat over. Dat is de enige actie op een selectie. |
| "Uploaden" | Audiobestanden toevoegen. Zie [opnemen](./recording.nl-NL.md). |

Wil je in de tekst van transcripten zoeken over al je projecten heen, gebruik dan "Zoeken" in de
zijbalk.

De titel van een gesprek is de gegenereerde titel als die er is, anders de naam van de deelnemer,
anders "Naamloos gesprek".

## Labels en statussen

Op de pagina "Gesprekken" kan een rij meerdere labels hebben:

| Label | Betekenis |
|---|---|
| "Actief" | Een gesprek uit de portal dat niet is afgerond en in de laatste 30 seconden audio of tekst kreeg |
| "Uploaden" | Het kwam uit een upload in het dashboard |
| "Tekst" | Elk stuk is getypt |
| Een duur | De lengte van de audio, zodra die bekend is |
| "Transcriptiefout" | Minstens één stuk kon niet worden getranscribeerd |
| Zegelicoon | Het heeft minstens één goedgekeurd resultaat |
| Detectiveicoon | Het is geanonimiseerd |

De lijst "Gesprekken" op het "Overzicht" van het project toont in plaats daarvan één status per
rij: "Live", "Transcriptiefout", "Leeg", "Wordt getranscribeerd", "Geverifieerd" of "Klaar". "Live"
is hetzelfde als "Actief". "Leeg" betekent dat er nog helemaal geen stuk is binnengekomen.

Het gratis abonnement verbergt nooit een transcript of een samenvatting. Het beperkt hoeveel audio
er binnenkomt. Zie [opnemen](./recording.nl-NL.md).

## Een gesprekspagina

- De kop toont de titel, de naam van de deelnemer, de startdatum en -tijd, en de tags.
- "Overzicht" toont de automatische samenvatting. Opnieuw genereren verandert de
  goedgekeurde punten niet. Een verkort transcript bevat passages uit het origineel in volgorde.
- "Activiteit" toont de volgorde van de kaarten, ook als iemand terugging. Op de tijdlijn
  staan vragen en versies bij de woorden van de deelnemers. Hier zie je ook de reacties en
  beslissingen. Overgeslagen punten staan niet in de gedeelde kopie. Bij oudere gesprekken
  kan een deel van de geschiedenis ontbreken.
- "Transcriptie" toont één blok per stuk met de kloktijd. De icoontjes erboven zijn "Transcript
  downloaden", kopiëren en opnieuw transcriberen. "Toon audiospeler" zet onder elk stuk een speler.
- Onderaan: "Verplaatsen naar een ander project", "Download audio" en "Gesprek verwijderen".

Een transcript downloadt als Markdown-bestand. Er is geen pdf-download.

## Een gesprek bewerken

"Beheren" bij een rij opent "Gesprek bewerken". Je kunt "Naam", "Titel", "Tags" en "Samenvatting"
wijzigen. Wijzigingen worden automatisch opgeslagen. Wil je een tag toevoegen die nog niet bestaat,
maak die dan eerst aan in de [portaalbewerker](./portal-editor.nl-NL.md).

De tekst van het transcript zelf kun je niet bewerken. Wil je die veranderen, dan
[transcribeer je opnieuw](./transcription.nl-NL.md).

Lieten deelnemers een e-mailadres achter op de bedankpagina, dan staat dat in "Gesprek bewerken"
onder "E-mail deelnemer", achter "Toon".

## Samenvattingen en titels

- Een samenvatting wordt gemaakt uit het transcript, de naam en context van het project, de
  kernbegrippen, de titel en inhoud van de portal, en eventuele goedgekeurde resultaten.
- Staat "Automatisch titels genereren" aan in de portaalbewerker, dan krijgt elk gesprek ook een
  korte titel over het onderwerp, en tot drie van de bestaande tags van het project.
- De samenvatting opnieuw genereren vervangt hem. Staat "Automatisch titels genereren" aan, dan
  wordt ook de titel opnieuw gegenereerd.
- Een gesprek zonder transcripttekst krijgt de samenvatting "[No transcript available]".

## Verplaatsen en verwijderen

- "Verplaatsen naar een ander project" verplaatst één gesprek per keer. Je moet het doelproject
  kunnen bewerken, en het moet dezelfde facturatie en hetzelfde data-eigendom hebben. Tags, chats
  en resultaten blijven eraan vast.
- "Gesprek verwijderen" kan niet ongedaan worden gemaakt. Het gesprek verdwijnt uit elke lijst. De
  uren blijven in het gebruik van het project staan, onder "Verwijderd".

Er zijn geen acties om meerdere gesprekken tegelijk te verplaatsen, verwijderen of opnieuw te
transcriberen.

## De audio downloaden

"Download audio" geeft één MP3-bestand van het hele gesprek. Dat kan niet bij geanonimiseerde
gesprekken of gesprekken met alleen tekst.

## Aantallen en gebruik

Het tabblad "Gebruik" onder "Beheren" toont "Gebruik deze cyclus" met "Audio" en "Gesprekken", en
een uitsplitsing per gesprek.

## Gerelateerd

- [Transcriptie](./transcription.nl-NL.md): kernbegrippen, anonimiseren, opnieuw transcriberen en
  mislukte stukken.
- [Opnemen](./recording.nl-NL.md): hoe gesprekken binnenkomen, uploaden ook.
- [Chat en Stel vraag](./chat-and-ask.nl-NL.md): vragen stellen over de gesprekken die je kiest.
- [Rapporten](./reports.nl-NL.md): een geschreven artikel gemaakt uit de gesprekken van het project.
- [Export en dataportabiliteit](./export-and-data-portability.nl-NL.md): alle manieren om data eruit te
  halen.
- [Transcripten en gesprekken](../users/host/transcripts-and-conversations.nl-NL.md): de gids voor hosts
  bij deze pagina.
