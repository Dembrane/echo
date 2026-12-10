---
title: Chat en Stel vraag
description: Stel vragen over de gesprekken in een project met de standaardchat Specifieke details of de Agentic-assistent (bèta), en hergebruik prompts met sjablonen.
audience: host
generated_by: docs generator
source_hash: sha256:acd247e921a3ffcdac84f95de0f28efbacaaea9a34060cfcca8072594be79361
---

# Chat en Stel vraag

"Stel vraag" is het chatscherm van een project. Je kiest gesprekken, stelt een vraag, en krijgt een
antwoord dat is geschreven op basis van wat mensen zeiden. Gebruik het om standpunten te
vergelijken, een citaat te vinden of een vermoeden te toetsen.

Er zijn twee soorten chat. Je kiest er een als je begint, en een chat houdt zijn soort.

| | "Specifieke details" | "Agentic" (bèta) |
|---|---|---|
| Hoe je hem start | Het is de standaard. Typ een vraag en druk op "Verzenden". | Druk op "Probeer Agentic" onder het vraagvak. |
| Wat hij leest | De volledige transcripten van de gesprekken die je toevoegt, en verder niets. | Hij zoekt, doorzoekt en leest zelf gesprekken, stap voor stap. Die je selecteert, zijn zijn focus. |
| Wat hij doet | Beantwoordt je vraag. | Toont een plan, antwoordt, en kan wijzigingen aan je project voorstellen die jij accepteert. |
| Bronnen | Platte tekst zonder bronnenlijst. | Genummerde bronnen die het transcript openen bij het geciteerde deel. |
| Als je de pagina sluit | Een antwoord dat nog wordt geschreven, gaat verloren. | Het werk gaat door en je Inbox laat weten wanneer het klaar is. |

## Een chat starten

Open "Stel vraag" in de zijbalk van het project. Het scherm vraagt "Waar wil je beginnen?" en heeft
een vraagvak, een knop "Gesprekken selecteren" en "Verzenden". "Verzenden" of Enter start een chat
"Specifieke details". Met Shift + Enter maak je een nieuwe regel.

Andere manieren om te beginnen:

- "Start een chat" op het "Overzicht" van het project.
- "Hierover vragen" op de pagina "Gesprekken", nadat je gesprekken hebt aangevinkt.
- "Na het aanmaken instellen met de assistent" als je een project aanmaakt. Je komt dan uit in een
  chat met de assistent.

Onder het vak toont "Chats" de chats met berichten, met een zoekveld "Zoek chats". Een taalmodel
geeft elke chat een naam op basis van het eerste bericht. Het menu van een chat heeft "Naam
wijzigen" en "Verwijder".

Oudere chats in de uitgefaseerde modus "Overzicht" gaan nog open. Je kunt geen nieuwe starten.

## "Specifieke details": jij kiest wat hij leest

1. Druk op "Gesprekken selecteren" en vink aan wat je wilt. "Selecteer alle zichtbare ({n})" neemt
   de hele lijst.
2. Typ je vraag en druk op "Verzenden".
3. Stel vervolgvragen in dezelfde chat.

Hoe hij werkt:

- Hij antwoordt alleen uit de gesprekken die aan de chat zijn toegevoegd. Is er geen enkel
  toegevoegd, dan toont hij "Selecteer een gesprek om verder te gaan" en wacht je vraag in het vak.
- Hij leest de volledige transcripten en de resultaten die deelnemers met Verifiëren goedkeurden.
  Hij krijgt ook de naam, taal, context en kernbegrippen van het project.
- Hij zoekt niet, en hij kiest geen gesprekken voor je. Een gesprek dat niet is toegevoegd, is niet
  gelezen.
- Nadat je een bericht verstuurt, blijven de gesprekken die hij gebruikte bij de chat. Een regel
  "Context toegevoegd:" toont ze.
- De balk boven het vak toont hoeveel ruimte elk gesprek inneemt. Een gesprek dat er niet meer in
  past, wordt overgeslagen. Een gesprek dat groter is dan de hele ruimte, wordt geweigerd als te
  lang. Lege gesprekken worden overgeslagen.
- Terwijl een antwoord wordt geschreven, kun je op "Stop" drukken. Het deel dat al is geschreven,
  blijft staan.
- Het antwoord is platte tekst. Controleer een citaat in het
  [transcript](./conversations-and-transcripts.nl-NL.md) voordat je het hergebruikt.

> [!WARNING]
> Houd de pagina open tot een antwoord in "Specifieke details" klaar is. Het antwoord wordt
> opgeslagen als het compleet is, dus te vroeg weggaan betekent dat je het kwijt bent.

## De assistent ("Agentic", bèta)

Druk op "Probeer Agentic" en daarna op "Start een nieuwe chat" in de introductie "Agentische
chat". In zinnen noemt het product deze modus "de assistent". Hij is gemaakt voor vragen die
meerdere stappen vragen, en voor hulp bij het opzetten van een project.

Een chat met de assistent blijft een chat met de assistent. Een nieuwe chat vanaf het scherm Stel
vraag begint weer in "Specifieke details".

- Eerst een plan. Hij stuurt een kort plan van hooguit zes stappen. De kaart "Plan" toont "{n} van
  {total} klaar" en vinkt de stappen af. Een regel eronder noemt de huidige stap, bijvoorbeeld
  "Transcript van {name} lezen".
- Hij werkt op de server. De kaart zegt "Je kunt deze pagina sluiten. We laten het je weten als het
  klaar is." Eindigt een run terwijl de chat dicht is, dan krijg je een melding in je Inbox dat je
  antwoord klaar is. Er gaat geen e-mail uit.
- Je selectie is een focus. Het vak toont "Focus op # gesprekken:". De assistent leest wat hij
  nodig heeft, en leest een lange lijst in delen.
- Bronnen. Hij markeert een bewering met een genummerde bron. Klik erop en druk op "Gesprek openen"
  om het transcript te openen bij het geciteerde deel.
- Spraak. "Spraakbericht opnemen" zet je woorden als tekst in het vak, zodat je ze kunt nalezen
  voordat je verstuurt. Een opname stopt na vijf minuten. Die telt mee in de opgenomen uren van de
  werkruimte. Op het gratis abonnement gebruikt hij het maandtegoed voor taalmodellen in plaats van
  de maanduren.
- Stoppen. "Annuleren" op de live regel stopt een run. Eén beurt kan tot 10 minuten duren.
- Alleen wie een run startte, kan die volgen, voortzetten of stoppen.

### Wat de assistent kan lezen

Hij leest met jouw rechten, dus hij ziet wat jij in het project mag zien:

- gesprekken, hun samenvattingen en volledige transcripten, die hij kan opsommen en doorzoeken;
- of er nu een opname live is;
- de instellingen, tags, portallink, rapporten, het doel en de methodologie van het project;
- eerdere chats in het project.

### Wat de assistent kan wijzigen

Hij wijzigt je project alleen via een kaart die jij accepteert.

| Wat | Kaart | Je drukt op |
|---|---|---|
| Projectinstellingen | "De assistent stelt voor om {fields} bij te werken. Wacht op jou." | "Accepteren", "Notitie toevoegen" of "Negeren" |
| Tags | "Voorgestelde tagwijzigingen voor je project" | "Toepassen" of "Negeren" |
| Een verificatieprompt | "Voorgestelde verificatievraag" | "Verificatieprompt toevoegen" |
| Het projectdoel | "Voorgesteld projectdoel" | "Toepassen" of "Negeren" |
| Een nieuw [canvas](./canvas.nl-NL.md) | Een kaart met een "Briefing" | "Probeer het", "Toepassen" of "Negeren" |

De kaart met instellingen toont "Huidig" en "Voorgesteld" voor elk veld. Vink een veld uit om het
te laten zoals het is, of druk op "Bewerken" om de voorgestelde tekst aan te passen. Accepteren
vraagt het recht om het project te bewerken. Een wachtende kaart stuurt geen melding, dus let in de
chat op "Wacht op jou.".

Drie dingen doet hij zonder kaart:

- Hij bewaart, wijzigt en verwijdert zijn eigen geheugennotities (zie hieronder).
- Hij wijzigt een canvas dat al bestaat: bewerken, toevoegen, verwijderen, pauzeren, hervatten,
  stoppen.
- Hij opent namens jou een [supportticket](./support-tickets.nl-NL.md) bij het dembrane-team. Hij zegt je
  dat het ticket open is, en je kunt antwoorden volgen onder "Ondersteuning". Hij belooft niet
  wanneer iemand antwoordt.

Hij kan ook een notitie "voor het dembrane-team" opstellen. Die kaart zegt "Er wordt niets
verstuurd totdat je het verstuurt. Pas hieronder eerst aan wat je wilt." en heeft de knop "Naar
dembrane sturen".

Hij kan geen rapport genereren, geen kaart starten en geen presentatie wijzigen.

## Sjablonen

Een sjabloon is een opgeslagen prompt die je in het vraagvak zet.

- Een rij boven het vak toont suggesties ("Aanbevelingen:") en je vastgezette sjablonen, en dan
  "Templates beheren". Typ "/" in een leeg vak om het venster "Sjablonen" te openen.
- Ingebouwd voor "Specifieke details": "Samenvatten", "Vergelijk", "Vergadernotities" en
  "Strategische Planning".
- Ingebouwd voor de assistent: "Project Meta Samenvatting", "Vergelijk & Contrast Insights",
  "Specifiek Concept markeren", "Verhaallijnen (Engels)" en "Narratieven (Nederlands)".
- Je kunt hooguit vijf sjablonen vastzetten.
- "Template aanmaken" bewaart je eigen sjabloon, met een "Template naam" en een "Prompt". "Opslaan
  als template" doet hetzelfde vanuit een vraag die je al verstuurde.
- "Deel met werkruimte" maakt een sjabloon zichtbaar voor iedereen in deze werkruimte. Leden en
  beheerders kunnen delen. Laat het uit om het sjabloon persoonlijk te houden.
- "Contextuele suggesties" is de schakelaar voor voorgestelde vervolgvragen. Een taalmodel schrijft
  er tot drie, op basis van de samenvattingen van de gesprekken, het laatste antwoord en je recente
  vragen.

## Geheugen en vaste richtlijnen

De assistent houdt notities bij over chats heen. Alleen de assistent schrijft ze. Jij kunt ze lezen
en verwijderen: "Deze herinnering verwijderen?" en dan "De assistent vergeet dit in elke
toekomstige chat."

| Notities over | Waar je ze vindt | Wie ze deelt |
|---|---|---|
| Jou | Gebruikersinstellingen, "Assistent", kaart "Geheugen" | Alleen jij |
| Het project | "[Projectbriefing](./project-brief.nl-NL.md)", "Assistent-geheugen" | Iedereen die in het project chat |
| De werkruimte | Werkruimte-instellingen, "Assistent-geheugen" | Iedereen in de werkruimte |

Een chat begint met de 12 nieuwste notities. De assistent heeft de opdracht privé- of
persoonlijke informatie buiten notities van project en werkruimte te houden. Verwijder een notitie
die niet gedeeld zou moeten worden.

Werkruimtebeheerders kunnen ook "Assistent-context" schrijven in de werkruimte-instellingen: "Vaste
richtlijnen die de assistent meekrijgt in elke projectchat in deze werkruimte." Die bevat tot 4.000
tekens. Elke chat krijgt ook de context en het doel van het project.

## Antwoorden controleren en beoordelen

Onder het vak zegt het product: "dembrane gebruikt AI en kan fouten maken. Controleer antwoorden
altijd even bij deelnemers." Een taalmodel schrijft elk antwoord, dus behandel het als concept en
lees de bron.

Elk antwoord heeft "Goed antwoord" en "Slecht antwoord". "Slecht antwoord" vraagt "Wat ging er
mis?". Je feedback en het antwoord gaan naar het dembrane-team.

## Wie Stel vraag kan gebruiken

- Beheerders, leden en externe medewerkers kunnen chatten. Waarnemers zien "Stel vraag" niet in de
  zijbalk. Zie [rollen en rechten](./roles-and-permissions.nl-NL.md).
- Stel vraag vraagt geen betaald abonnement. Op het gratis abonnement gebruiken de chat en de
  assistent het maandtegoed voor taalmodellen van het account, zonder aparte limiet op het aantal
  chats of vragen. Is het tegoed op, dan opent verzenden de upgrade-pop-up, en een assistent die
  bezig is, stopt voor de volgende stap met de melding dat het budget voor deze maand op is. Zie
  [abonnementen en facturatie](./tiers-and-billing.nl-NL.md).
- Antwoorden worden geschreven door Gemini-modellen via een Europees eindpunt.

## Gerelateerd

- [Projectbriefing](./project-brief.nl-NL.md): context, doel, kernbegrippen en het geheugen van de assistent.
- [Supporttickets](./support-tickets.nl-NL.md): tickets volgen die vanuit een chat zijn geopend.
- [Gesprekken en transcripten](./conversations-and-transcripts.nl-NL.md): wat Stel vraag leest, en waar
  bronnen opengaan.
- [Rapporten](./reports.nl-NL.md): één geschreven artikel over het hele project.
- [Map](./argument-map.nl-NL.md) en [Presenteren](./present.nl-NL.md): argumenten en live resultaten zonder een
  vraag te stellen.
- [Canvassen](./canvas.nl-NL.md): een live pagina waar je de assistent om vraagt.
- [Chat en Stel vraag voor hosts](../users/host/chat-and-ask.nl-NL.md): de rondleiding.
