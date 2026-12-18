---
title: Transcripten bekijken, bewerken en exporteren
description: Vind gesprekken, controleer statussen, lees transcripten en samenvattingen, ken tags toe, transcribeer opnieuw, verplaats, verwijder en exporteer transcripten in Markdown of audio als MP3.
audience: host
generated_by: docs generator
source_hash: sha256:bd5cfe98e33766b99a26a9d0ab9d8b5a7d2613d1b6b35aeddf3211d92e0a5614
---

# Transcripten bekijken, bewerken en exporteren

Elke gesproken opname, getypte reactie en geüpload audiobestand wordt een gesprek met een transcript en een samenvatting. Open "Gesprekken" in de zijbalk van het project voor de volledige lijst, of bekijk de laatste binnenkomers op "Overzicht".

![Lijst met gesprekken, met zoeken, sorteren, tagfilters en Gesprekken selecteren](../../assets/screenshots/host-conversations-list.png)

Audio uit de portal komt binnen in stukken van 30 seconden en wordt getranscribeerd zodra die binnenkomt. Zolang de transcriptie loopt, toont "Gesprekken" in de zijbalk een voortgangsring. Zodra de deelnemer op "Afronden" drukt (of na 5 minuten zonder nieuwe audio), schrijft dembrane de samenvatting.

## 1. Gesprekken vinden en filteren

Op de pagina "Gesprekken":

- Gebruik "Zoeken" om te zoeken in titels, namen van deelnemers, e-mailadressen en samenvattingen.
- Gebruik "Sorteer" om te ordenen op nieuwste, oudste, naam of lengte.
- Filter op "Tags", of zet "Geverifieerd" aan om alleen gesprekken met goedgekeurde resultaten van Verifiëren te tonen.

Wil je zoeken in de tekst van transcripten in alle projecten die je kunt openen, gebruik dan "Zoeken" bovenaan de zijbalk of druk op Ctrl K (⌘K op een Mac).

De volledige lijst met statuslabels en wat ze betekenen, staat bij [gesprekken en transcripten](../../features/conversations-and-transcripts.nl-NL.md).

## 2. Een transcript en samenvatting lezen

Open een rij om de gesprekspagina te zien:

- "Samenvatting" staat bovenaan. Kopieer die, of druk op "Samenvatting opnieuw genereren" om hem te vervangen door een nieuwe versie van het taalmodel.
- Bij "Activiteit" staan de getoonde vragen naast wat deelnemers zeiden. Controleer de tijden
  voordat je iemand citeert. Een opnamefragment kan eerder beginnen dan de kaart. Open een
  versie voor de eerdere tekst, reactie en beslissing. Oudere opnamen kunnen onvolledig zijn.
- Het overzicht bevat goedgekeurde punten. Een nieuwe automatische samenvatting verandert deze
  niet. Een verkort transcript bevat passages uit de opname in de oorspronkelijke volgorde.
- "Transcriptie" staat eronder, met één blok met tijdstempel per stuk audio. Zet "Toon audiospeler" aan om bij elk blok mee te luisteren.

![Gesprekspagina met Samenvatting, de knoppen bij Transcriptie en de acties onderaan](../../assets/screenshots/host-transcript-view.png)

Een samenvatting helpt je snel op weg. Als een precies punt ertoe doet, lees dan het transcript en luister de audio terug.

## 3. Gegevens of tags bewerken, of opnieuw transcriberen

- Gegevens bewerken: druk op het bewerkicoon ("Beheren") bij een rij in de lijst om "Gesprek bewerken" te openen. Wijzig "Naam", "Titel", "Tags" of "Samenvatting". Wijzigingen worden automatisch opgeslagen.
- Tags toekennen: maak eerst tags aan in de [portaalbewerker](./portal-editor.nl-NL.md) en ken ze daarna toe in "Gesprek bewerken" (of laat deelnemers ze aan het begin kiezen, of laat "Automatisch titels genereren" er tot drie toekennen).
- Een transcript verbeteren: je kunt de tekst van een transcript niet direct bewerken. Voeg in plaats daarvan ontbrekende namen of vaktaal toe aan "Kernbegrippen" onder "Projectbriefing" in de zijbalk, en druk dan op de ronde pijl naast "Transcriptie" ("Hertranscriptie gesprek"). Zo maak je een nieuwe versie van dezelfde audio. De pijl is grijs als er niets opnieuw te transcriberen valt: een gesprek met alleen tekst, een gesprek zonder audio, een gesprek waarvan de audio over de opnamelimiet van het gratis abonnement ging, of een geanonimiseerd gesprek. Waarnemers kunnen niet opnieuw transcriberen. Wijs of tik op de pijl om te zien wat er geldt. Zie [ontbrekende of onjuiste transcripten en samenvattingen oplossen](./troubleshooting-transcripts-and-summaries.nl-NL.md).

## 4. Vragen over een selectie

Druk op "Gesprekken selecteren" op de pagina "Gesprekken", vink de gesprekken aan die je wilt, en druk op "Hierover vragen". Dat opent een chat over alleen die gesprekken. Zie [chat en Stel vraag](./chat-and-ask.nl-NL.md).

## 5. Verplaatsen, verwijderen of exporteren

Onderaan een gesprekspagina vind je:

- "Verplaatsen naar een ander project": verplaatst één gesprek (met zijn tags, chats en resultaten) naar een ander project dat je kunt bewerken. Gesprekken kunnen niet in of uit een werkruimte voor een externe klant.
- "Gesprek verwijderen": verwijdert het gesprek voorgoed (alleen beheerders en leden). Een gesprek verwijderen geeft geen uren terug van de 5 uur per maand op het gratis abonnement. Verwijderde audio blijft meetellen onder "Verwijderd" in het projectgebruik.

Transcripten of audio exporteren:

| Wat je wilt | Waar je klikt | Wat je krijgt |
|---|---|---|
| Eén transcript | Het icoon "Transcript downloaden" naast "Transcriptie" | Een Markdown-bestand |
| Alle transcripten van een project | "Beheren", "Exporteer", "Alle transcripties downloaden" | Een zip-archief met één Markdown-bestand per gesprek |
| Eén audio-opname | "Download audio" onderaan het gesprek | Een MP3-bestand (de knop werkt niet bij geanonimiseerde gesprekken of gesprekken met alleen tekst, want die hebben geen audio om te downloaden) |

Bij geanonimiseerde gesprekken staan audio afspelen, audio downloaden en opnieuw transcriberen uit, om de privacy van deelnemers te beschermen. Meer over exportformaten lees je bij [export en dataportabiliteit](../../features/export-and-data-portability.nl-NL.md).

## Gerelateerd

- [Ontbrekende of onjuiste transcripten en samenvattingen oplossen](./troubleshooting-transcripts-and-summaries.nl-NL.md): kernbegrippen toevoegen, opnieuw transcriberen en fouten oplossen.
- [Opnames, uploads en tekst verzamelen](./collecting-conversations.nl-NL.md): hoe gesprekken in een project komen.
- [Chat en Stel vraag](./chat-and-ask.nl-NL.md): stel vragen over al je gesprekken.
- [Gesprekken en transcripten](../../features/conversations-and-transcripts.nl-NL.md): de naslag over deze functie.
- [Export en dataportabiliteit](../../features/export-and-data-portability.nl-NL.md): alle manieren om je data te exporteren.
