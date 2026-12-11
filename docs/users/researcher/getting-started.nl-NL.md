---
title: Geüploade interviews van begin tot eind analyseren
description: Tutorial voor onderzoekers: maak een project, zet anonimiseren aan, upload interviewopnames, stel vragen met bronverwijzingen en exporteer transcripten.
audience: host
generated_by: docs generator
source_hash: sha256:69bd2fcea206beba8639dccc042e059a64d9197877376c8f28cf96a842a0cdfa
---

# Geüploade interviews van begin tot eind analyseren

Deze tutorial neemt je mee door een volledige kwalitatieve onderzoeksworkflow in dembrane: van een
reeks bestaande interviewopnames naar doorzoekbare, geanonimiseerde transcripten, thema's
controleren met letterlijke citaten, en je dataset exporteren.

Je hebt een dembrane-account nodig met toegang als "Lid" of "Beheerder" tot een werkruimte, en
minstens één audiobestand (bijvoorbeeld MP3, WAV, M4A of Apple Dictafoon `.qta`).

## 1. Maak een project met onderzoekscontext en kernbegrippen

1. Druk in de zijbalk van je werkruimte op "+ Project aanmaken".
2. Kies het sjabloon "Interviews" (of "Opnames uploaden").
3. Vul een "Projectnaam" in en schrijf een korte "Projectcontext" over je onderzoeksvraag, wie je
   hebt geïnterviewd en de setting. Je kunt ook een interviewleidraad of protocol toevoegen onder
   "Toevoegen uit een bestand" (PDF, Word, PowerPoint of tekst, tot 5 bestanden van 10 MB).
4. Druk op "Kernbegrippen voorstellen", zodat dembrane vaktermen, plaatsnamen of afkortingen uit je
   context haalt. Open "Meer opties" om "Kernbegrippen" na te lopen of aan te vullen.
5. Druk op "Project aanmaken".

Heldere context en kernbegrippen verbeteren de spelling in de transcriptie en maken latere vragen
scherper. Je kunt beide altijd bijwerken onder "Projectbriefing" in de zijbalk van het project.

## 2. Stel privacy en anonimiseren in voordat je uploadt

Vraagt je onderzoek om geanonimiseerde transcripten, zet anonimiseren dan aan **voordat** je audio
uploadt:

1. Open "Portaalbewerker" > "Privacy".
2. Controleer de "Rechtsgrondslag" (alleen werkruimtebeheerders kunnen die wijzigen).
3. Zet "Transcripten anoniem maken" (bèta) aan.

Staat anonimiseren aan, dan worden persoonsgegevens (namen, e-mailadressen, telefoonnummers,
IBAN's, Nederlandse postcodes en getallen van 8 tot 9 cijfers) tijdens de transcriptie vervangen
door plaatshouders zoals `<redacted_name>`. Audio afspelen, audio downloaden en opnieuw
transcriberen staan uit bij geanonimiseerde gesprekken, en voor gesprekken die al verwerkt zijn
kun je deze instelling niet terugdraaien.

Ga terug naar je project door op de projectnaam in het kruimelpad bovenaan te klikken.

## 3. Upload je opnames en controleer de transcripten

1. Open "Gesprekken" in de zijbalk van het project en druk rechtsboven op "Uploaden".
2. Kies je audiobestanden. De transcriptie begint vanzelf.
3. Open een afgerond gesprek om de "Samenvatting" en de "Transcriptie" te bekijken.

![Een gesprek met Samenvatting, Transcriptie en de knoppen om te downloaden, kopiëren en opnieuw te transcriberen](../../assets/screenshots/host-transcript-view.png)

Zijn vaktermen verkeerd verstaan (in projecten zonder anonimiseren), voeg die termen dan toe onder
"Projectbriefing" > "Kernbegrippen" en druk op het icoon voor opnieuw transcriberen bij het
gesprek. Voeg tags toe om interviews te groeperen per cohort, locatie of ronde.

## 4. Bevraag je interviews met bronverwijzingen

Open "Stel vraag" in de zijbalk van het project.

![Het scherm Stel vraag met sjabloonknoppen, de gesprekskiezer en de optie Agentic](../../assets/screenshots/host-chat.png)

- **Voor een handvol interviews:** druk op "Gesprekken selecteren", kies de interviews die je wilt
  en stel gerichte vragen (of gebruik een sjabloon zoals "Vergelijk"). Vraag om letterlijke
  citaten en controleer ze in het transcript.
- **Over een grote set interviews:** druk onder het vak op "Probeer Agentic" (bèta) en daarna op
  "Start een nieuwe chat". Agentic leest het hele project, plant zijn stappen en zet bij elke
  bewering genummerde bronlinks. Klik op een bronnummer en dan op "Gesprek openen" om direct naar
  de geciteerde passage te gaan.

## 5. Bekijk thema's op de Map of in Analyse

Open "Map" in de zijbalk van het project en druk op "Kaart genereren" om te zien hoe argumenten
over je interviews heen clusteren. Klik op een punt om "Spotlight" te openen en de letterlijke
citaten te lezen. Wil je elke gevonden bevinding met het bewijsspoor controleren, open dan
"Presenteren" en druk op "Openen in Analyse".

## 6. Transcripten exporteren of je eigen agent koppelen

- **Export in Markdown:** open "Beheren" > "Exporteer" en druk op "Alle transcripties downloaden"
  voor een net Markdown-archief voor codeersoftware of om te archiveren.
- **MCP (Claude, ChatGPT en andere clients):** heeft een organisatiebeheerder "MCP-toegang"
  aangezet, open dan "Koppel je agent" om je dembrane-projecten direct vanuit je eigen
  onderzoeksomgeving te bevragen. Zie
  [MCP en je eigen taalmodel](../../features/mcp-and-bring-your-own-llm.nl-NL.md).

## Gerelateerd

- [Voor onderzoekers](./index.nl-NL.md): alle onderzoeksgidsen op één plek.
- [Vragen stellen over je gesprekken](../host/chat-and-ask.nl-NL.md): sjablonen, de Agentic-modus en het geheugen van de assistent.
- [Thema's en claims verkennen op de Map](../host/explore-argument-map.nl-NL.md): clusters, bomen en factchecken.
- [Hoe taalmodellen werken in dembrane](../../explanation/how-language-models-work.nl-NL.md): verankering, herleidbaarheid en het juiste hulpmiddel kiezen.
- [Export en dataportabiliteit](../../features/export-and-data-portability.nl-NL.md): wat er in een Markdown-export zit.
