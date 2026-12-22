---
title: Hoe taalmodellen werken in dembrane
description: Hoe dembrane taalmodellen gebruikt in Stel vraag, Agentic, Presenteren, Map en Rapporten, hoe bevindingen herleidbaar blijven tot transcripten en waarom dembrane nooit vooraf een consensus schrijft.
audience: all
generated_by: docs generator
source_hash: sha256:36780394e6d2160ddf6d5edda8f49e1bdaa88b36ef5d362be6ad08ffe804479c
---

# Hoe taalmodellen werken in dembrane

dembrane gebruikt taalmodellen om spraak te transcriberen, gesprekken samen te vatten en groepen te
helpen begrijpen wat er gezegd is. Modellen zijn in dembrane hulpmiddelen om menselijke dialoog
zichtbaar en doorzoekbaar te maken, geen orakels die bepalen wat een groep vindt.

## Het juiste hulpmiddel kiezen voor je vraag

Verschillende delen van dembrane gebruiken taalmodellen op verschillende manieren. Kies het
hulpmiddel dat past bij wat je nodig hebt:

| Hulpmiddel | Het beste voor | Wat het leest | Herleidbaarheid |
|---|---|---|---|
| **Stel vraag** (standaardchat Specifieke details) | Gerichte vragen, citaten en vergelijkingen over een gekozen set gesprekken | Volledige transcripten en geverifieerde resultaten van de gesprekken die je kiest (binnen de transcriptlimiet van de chat) | Platte tekst; vraag om letterlijke citaten en controleer ze in het transcript |
| **Stel vraag** ("Probeer Agentic", bèta) | Grotere vragen in meerdere stappen over een heel project, of hulp bij het opzetten | Het hele project: transcripten, samenvattingen, rapporten, tags, instellingen en eerdere chats | Genummerde bronlinks die direct naar de geciteerde passage in het transcript gaan |
| **Presenteren** (bèta) | Live bevindingen tonen aan een zaal tijdens een sessie ("Popcorn", "Spanningen", "Map", "Belanghebbenden") | De gesprekken van het project, op vaste momenten ververst terwijl het live is of via "Klaar om" | Elke bevinding kun je bewerken, verbergen of intrekken onder "Resultaten nakijken" en bekijken in "Analyse" |
| **Map** (bèta) | Thema's, clusters en argumentenbomen verkennen en feitelijke claims controleren | Elk gesprek met een transcript in het project | Elk argument heeft 1 tot 5 letterlijke citaten met een link naar het brongesprek |
| **Rapport** | Een afgeronde sessie teruggeven aan deelnemers en belanghebbenden als één geschreven artikel | Elk gesprek met inhoud (of samenvattingen bij heel grote projecten) | Te bewerken voor het publiceren; vat het hele project samen in plaats van losse zinnen te citeren |

## Verankering en herleidbaarheid

Elke analysefunctie in dembrane is zo gebouwd dat het luisteren controleerbaar blijft:

- **Transcripten blijven de basis.** Samenvattingen, kaarten en antwoorden in de chat zijn
  startpunten om te vinden wat beter lezen verdient. Ze vervangen de transcripten niet.
- **Citaten leiden terug naar stemmen.** In de Agentic-chat, Map en Analyse verwijzen beweringen en
  argumenten direct naar de passages in het gesprek, zodat je de betekenis in context kunt
  controleren.
- **Mensen blijven nakijken.** Voordat je iets deelt met een zaal of het publiek, kun je de tekst
  van een rapport bewerken, bevindingen in een presentatie anders verwoorden of intrekken (met
  bewerkgeschiedenis) en externe bronnen controleren bij elke gefactcheckte claim.
- **Beweringen houden op bij het verslag.** Herleidbaarheid maakt het mogelijk te controleren wat
  er gezegd is en hoe een inzicht tot stand kwam. Dat maakt een besluit op zich nog niet
  legitiem. Legitimiteit komt van de mensen die het proces leiden en eraan meedoen.

## Waarom dembrane nooit vooraf een consensus schrijft

Sommige tools proberen namens een groep één consensustekst op te stellen, of strijken
onenigheid glad voordat deelnemers die zien. dembrane doet dat bewust niet.

Taalmodellen weten niet waar een zaal mee kan leven, en onenigheid verzachten verbergt de
afwegingen die mensen juist samen moeten maken. Daarom toont Presenteren "Spanningen" naast
"Popcorn" en "Argumenten", en blijven de mensen in de zaal de auteurs van hun eigen conclusies.

## Waar taalmodellen draaien

Transcriptie en de andere functies van dembrane met een taalmodel draaien op Gemini-modellen via
het Europese eindpunt voor dataopslag van Google Vertex AI. Je gesprekken worden nooit gebruikt om
taalmodellen te trainen. Alle details over privacy en compliance staan bij
[data-eigendom en compliance](../features/data-ownership-and-compliance.nl-NL.md).

## Gerelateerd

- [Vragen stellen over je gesprekken](../users/host/chat-and-ask.nl-NL.md): Specifieke details tegenover de Agentic-chat.
- [Live resultaten aan een zaal presenteren](../users/host/present-results.nl-NL.md): Popcorn, Spanningen, Map en Belanghebbenden.
- [Thema's en claims verkennen op de Map](../users/host/explore-argument-map.nl-NL.md): argumentclusters en factchecken.
- [Een rapport maken en publiceren](../users/host/reports.nl-NL.md): geschreven rapporten maken en bewerken.
- [Data-eigendom en compliance](../features/data-ownership-and-compliance.nl-NL.md): privacy, AVG-grondslag en Europese dataopslag.
