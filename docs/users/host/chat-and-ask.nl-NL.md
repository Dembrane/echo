---
title: Vragen stellen over jouw gesprekken
description: Hoe je vragen stelt op het scherm Ask, sjablonen gebruikt, overschakelt naar de Agentic-assistent en bronnen controleert.
audience: host
generated_by: echo-docs-refresh-2026-12
---

# Vragen stellen over jouw gesprekken

"Ask" is het chatscherm van een project. Je kiest gesprekken, stelt een vraag en een taalmodel
antwoordt op basis van wat deelnemers hebben gezegd. Het vervangt het lezen van de transcripten
niet. Het helpt je vinden wat de moeite waard is om te lezen.

![Het Ask-scherm met sjabloonknoppen, de gesprekskeuze en de optie voor Agentic](../../assets/screenshots/host-chat.png)

| Je wilt… | Gebruik |
|---|---|
| Citaten, details en samenvattingen vinden in gekozen gesprekken | De standaardchat (modus Specific Details) |
| Stap voor stap een grotere vraag uitwerken over veel gesprekken | "Try Agentic instead" (Beta) |
| Steeds dezelfde vraag in een vast format stellen | Sjablonen |

Ask schrijft geen rapport, maakt geen kaart en past geen presentatie aan. Gebruik daarvoor
[een rapport maken en publiceren](./reports.nl-NL.md),
[live resultaten presenteren aan een zaal](./present-results.md) en
[thema's en claims verkennen op de Map](./explore-argument-map.md).

Mensen met de rol "Admin", "Member" of "External" kunnen Ask gebruiken. Observers zien Ask
niet in de zijbalk.

## Een chat starten

1. Open jouw project en kies "Ask" in de zijbalk. Het scherm opent met "Where would you like
   to start?".
2. Druk op "Select conversations", vink de gesprekken aan waar je over wilt vragen (of gebruik
   "Select all visible") en sluit het venster met de knop "Close" (`X`) om terug te keren naar
   het vraagvak.
3. Typ je vraag en druk op "Send" of Enter. Met Shift + Enter ga je naar een nieuwe regel.
   Zodra de chat start, verandert de kop in "Chat" en toont het invoervak "Type a message or
   press / for templates...".

Je kunt ook starten via "Start a chat" op de pagina "Overview" van het project, of door
gesprekken aan te vinken op "Conversations" en op "Ask about these" te drukken.

De standaardchat werkt in de modus Specific Details (ook al staat die naam niet op het
invoervak). Goed om te weten:

- Er is niets vooraf geselecteerd. De chat antwoordt alleen op basis van de gesprekken die je
  hebt gekozen.
- Het taalmodel leest de volledige transcripten van die gesprekken, eventuele uitkomsten die
  deelnemers bij verificatie hebben goedgekeurd, en de naam, taal, context en kernbegrippen
  van jouw project. Duidelijke context in "Project brief" maakt elk antwoord scherper.
- Een chat kan een beperkte hoeveelheid transcript bevatten. De balk boven het vak laat zien
  hoeveel ruimte elk gesprek inneemt. Kies bij een groot project de gesprekken die er voor
  jouw vraag toe doen.
- Je kunt later in dezelfde chat extra gesprekken toevoegen. Start een nieuwe chat voor een
  andere selectie.
- Antwoorden zijn platte tekst zonder bronlinks. Vraag om citaten en controleer ze in het
  [transcript](./transcripts-and-conversations.md). De melding onder het vak zegt het ook:
  "dembrane uses AI and can make mistakes. Please double-check responses with participants."
- Blijf op de pagina tot het antwoord klaar is. Als je eerder weggaat, gaat een onafgemaakt
  antwoord verloren. Met "Stop" blijft het geschreven deel bewaard.

Jouw chats staan onder "Chats", met een zoekveld "Search chats". Elke chat krijgt de titel van
je eerste vraag. Via het menu kun je een chat hernoemen ("Rename") of verwijderen ("Delete").

## Goede eerste vragen

Begin breed, zoom in en vraag daarna om bewijs:

1. "Wat zijn de belangrijkste thema's?"
2. "Welke zorgen kwamen naar voren over de buslijn?"
3. "Laat me de citaten zien."

Na elk antwoord verschijnen boven het invoervak tot drie vervolgvragen onder "Suggested:".

## Sjablonen gebruiken

Een sjabloon is een opgeslagen prompt die je direct in het vraagvak plaatst.

- Boven het invoervak staan vastgepinde sjablonen, te beginnen met "Summarize", "Compare &
  Contrast" en "Meeting Notes". Klik op het tandwiel ernaast (of typ `/` in een leeg vak) om
  sjablonen te beheren en er tot vijf vast te pinnen.
- "Create template" vraagt om een "Template name" en een "Prompt". Je kunt ook "Save as
  template" kiezen bij een vraag die je al hebt verstuurd.
- Zet "Share with workspace" aan (nodig: "Member" of "Admin") om een sjabloon beschikbaar te
  maken voor iedereen in de werkruimte.
- Na het kiezen van een sjabloon zie je "Template applied" met "Undo".

Geef het taalmodel een korte structuur tussen vierkante haken, zodat antwoorden over meerdere
gesprekken goed vergelijkbaar blijven:

```
Geef me voor elk gesprek:
[Titel]
[Beschrijving, maximaal 100 woorden]
[Eén letterlijk citaat uit het transcript]
```

## De Agentic-assistent gebruiken

Voor vragen over een groot project klik je onder het invoervak op "Try Agentic instead" (Beta)
en daarna op "Start a new chat".

Wat anders is dan in de standaardchat:

- De assistent maakt een "Plan" van maximaal zes stappen en vinkt ze af tijdens het werk.
- Hij leest door het hele project zonder de transcriptlimiet van de standaardchat, met de
  gekozen gesprekken als focus. Hij kan ook samenvattingen, rapporten, tags, instellingen en
  eerdere chats lezen.
- Hij werkt door als je de pagina sluit en stuurt een melding naar jouw "Inbox" zodra hij klaar
  is.
- Uitspraken krijgen genummerde bronverwijzingen. Klik op een nummer en daarna op "Open
  conversation" om direct naar de geciteerde plek in het transcript te gaan.
- Voorgestelde aanpassingen aan projectinstellingen, tags, verificatievragen of het
  projectdoel verschijnen als kaart. Er verandert niets tot je op "Accept" of "Apply" drukt.
- Je kunt een vraag inspreken met de spraakknop (tot vijf minuten, uitgeschreven in het vak
  zodat je de tekst eerst kunt controleren).

Een lege Agentic-chat biedt startvragen ("List my conversations", "What themes came up?",
"Improve my setup") en ingebouwde sjablonen zoals "Narratieven (Nederlands)". Met "Cancel"
stop je een lopende taak.

### Wat de assistent onthoudt

De assistent bewaart korte notities over chats heen op drie plekken:

| Notities over | Waar je ze ziet | Wie ze ziet |
|---|---|---|
| Jou | Gebruikersinstellingen, "Assistant" | Alleen jij |
| Het project | "Project brief", "Assistant memory" | Iedereen die in het project chat |
| De werkruimte | Werkruimte-instellingen, "Assistant memory" | Iedereen in de werkruimte |

Je kunt een notitie niet bewerken, alleen verwijderen met "Remove" zodat de assistent deze niet
meer gebruikt. Werkruimte-admins kunnen ook
[vaste context toevoegen](./managing-your-workspace.md#give-the-assistant-standing-context).

## Limieten en privacy

Beide chatmodi zijn beschikbaar in elk abonnement. In het gratis abonnement gebruiken de chat
en de assistent jouw maandelijkse tegoed (zie
[verbruik, abonnementen en facturen bekijken](./tiers-billing-and-usage.md)).

Antwoorden in beide modi komen van Gemini-taalmodellen via het EU-eindpunt voor
gegevensresidentie van Google Vertex AI.

Elk antwoord heeft knoppen voor "Good response" en "Poor response" om kwaliteitsfeedback naar
het dembrane-team te sturen.

## Gerelateerd

- [Chat & Ask functiereferentie](../../features/chat-and-ask.md): alle details en limieten.
- [Hoe taalmodellen werken in dembrane](../../explanation/how-language-models-work.md): kiezen tussen Ask, Agentic, Present, Map en Reports.
- [Een rapport maken en publiceren](./reports.nl-NL.md): het hele project omzetten in één geschreven artikel.
- [Live resultaten presenteren aan een zaal](./present-results.md): uitkomsten live op een groot scherm tonen.
- [Thema's en claims verkennen op de Map](./explore-argument-map.md): argumenten en citaten visueel bekijken.
- [Problemen met transcripten en samenvattingen](./troubleshooting-transcripts-and-summaries.nl-NL.md): veelvoorkomende problemen zelf oplossen.
- [Contact opnemen met support en supporttoegang beheren](./getting-help.nl-NL.md): een probleem melden of hulp vragen.
