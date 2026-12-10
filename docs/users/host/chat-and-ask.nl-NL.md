---
title: Vragen stellen over je gesprekken
description: Hoe je de gesprekken van je project bevraagt op het scherm Stel vraag, sjablonen gebruikt, overstapt op de Agentic-assistent en bronnen controleert.
audience: host
generated_by: docs generator
source_hash: sha256:d8e79a91f14d55c578362209d4cd0f95d6ad669f9b9e072bb5b4075c82434f03
---

# Vragen stellen over je gesprekken

"Stel vraag" is het chatscherm van een project. Kies gesprekken, stel een vraag, en een taalmodel
antwoordt op basis van wat mensen daarin zeiden. Het vervangt het lezen van de transcripten niet.
Het helpt je vinden wat het lezen waard is.

![Het scherm Stel vraag met sjabloonknoppen, de gesprekskiezer en de optie Agentic](../../assets/screenshots/host-chat.png)

| Je wilt… | Gebruik |
|---|---|
| Citaten, details en samenvattingen vinden in gesprekken die je kiest | De standaardchat (modus Specifieke details) |
| Stap voor stap een grotere vraag uitwerken over veel gesprekken | "Probeer Agentic" (bèta) |
| Veel gesprekken hetzelfde vragen in een vaste vorm | Sjablonen |

Stel vraag schrijft geen rapport, maakt geen kaart en bewerkt geen presentatie. Gebruik daarvoor
[een rapport maken en publiceren](./reports.nl-NL.md),
[live resultaten aan een zaal presenteren](./present-results.nl-NL.md) en
[thema's en claims verkennen op de Map](./explore-argument-map.nl-NL.md).

Mensen met de rol "Beheerder", "Lid" of "Extern" kunnen Stel vraag gebruiken. Waarnemers zien het
niet in de zijbalk.

## Een chat starten

1. Open je project en kies "Stel vraag" in de zijbalk. Het scherm opent met "Waar wil je
   beginnen?".
2. Druk op "Gesprekken selecteren", vink de gesprekken aan waarover je iets wilt vragen (of gebruik
   "Selecteer alle zichtbare"), en sluit het venster met de knop "Sluiten" (`X`) om terug te gaan
   naar het vraagvak.
3. Typ je vraag en druk op "Verzenden" of Enter. Met Shift + Enter maak je een nieuwe regel. Zodra
   de chat begint, verandert de kop in "Chat" en staat er in het vak "Typ een bericht of druk / voor
   templates...".

Je kunt ook beginnen met "Start een chat" op de pagina "Overzicht" van het project, of gesprekken
aanvinken op "Gesprekken" en op "Hierover vragen" drukken.

De standaardchat werkt in de modus Specifieke details (ook al staat die naam niet bij het
invoervak). Goed om te weten:

- Er wordt niets voor je geselecteerd. De chat antwoordt alleen uit de gesprekken die je hebt
  toegevoegd.
- Het taalmodel leest de volledige transcripten van die gesprekken, eventuele resultaten die
  deelnemers bij het verifiëren hebben goedgekeurd, en de naam, taal, context en kernbegrippen van
  je project. Heldere context in "Projectbriefing" maakt elk antwoord scherper.
- Een chat kan maar een beperkte hoeveelheid transcript bevatten. De balk boven het vak toont
  hoeveel elk gesprek inneemt. Voeg in een groot project de gesprekken toe die voor je vraag
  belangrijk zijn.
- Je kunt later meer gesprekken aan dezelfde chat toevoegen. Voor een andere set start je een
  nieuwe chat.
- Antwoorden zijn platte tekst, zonder bronlinks. Vraag om citaten en controleer ze in het
  [transcript](./transcripts-and-conversations.nl-NL.md). De melding onder het vak zegt het duidelijk:
  "dembrane gebruikt AI en kan fouten maken. Controleer antwoorden altijd even bij deelnemers."
- Blijf op de pagina tot het antwoord klaar is. Ga je eerder weg, dan raak je een onaf antwoord
  kwijt. "Stop" bewaart wat er al geschreven is.

Je chats staan onder "Chats", met een zoekveld "Zoek chats". Elke chat krijgt als titel je eerste
vraag, en via het menu kun je hem een "Naam wijzigen" of "Verwijder" kiezen.

## Goede eerste vragen

Begin breed, maak het smaller en vraag dan om bewijs:

1. "Wat zijn de belangrijkste thema's?"
2. "Welke zorgen kwamen er op over de busroute?"
3. "Laat me de citaten zien."

Na elk antwoord verschijnen boven het vak tot drie vervolgvragen onder "Aanbevelingen:".

## Sjablonen gebruiken

Een sjabloon is een opgeslagen prompt die je in het vraagvak zet.

- Boven het vak beginnen de vastgezette sjabloonknoppen met "Samenvatten", "Vergelijk" en
  "Vergadernotities". Druk op het tandwielicoon ernaast (of typ `/` in een leeg vak) om sjablonen te
  beheren en er tot vijf vast te zetten.
- "Template aanmaken" vraagt om een "Template naam" en een "Prompt". Je kunt ook "Opslaan als
  template" kiezen bij een vraag die je al hebt verstuurd.
- Zet "Deel met werkruimte" aan (vereist "Lid" of "Beheerder") om een sjabloon voor iedereen in de
  werkruimte beschikbaar te maken.
- Kies je een sjabloon, dan zie je "Template toegepast" met "Ongedaan maken".

Geef het taalmodel een korte structuur tussen vierkante haken, zodat antwoorden over gesprekken
heen vergelijkbaar blijven:

```text
Geef me voor elk gesprek:
[Titel]
[Beschrijving, max. 100 woorden]
[Eén citaat letterlijk uit het transcript, in de oorspronkelijke taal, met een Nederlandse vertaling]
```

## De Agentic-assistent gebruiken

Voor vragen over een groot project druk je onder het vraagvak op "Probeer Agentic" (bèta), en
daarna op "Start een nieuwe chat".

Zo verschilt hij van de standaardchat:

- Hij maakt een "Plan" van maximaal zes stappen en vinkt ze af terwijl hij werkt.
- Hij leest het hele project, zonder de transcriptlimiet van de standaardchat, en gebruikt de
  gesprekken die je hebt geselecteerd als focus. Hij kan ook samenvattingen, rapporten, tags,
  instellingen en eerdere chats lezen.
- Hij werkt door als je de pagina sluit en stuurt een bericht naar je "Inbox" als hij klaar is.
- Beweringen hebben genummerde bronlinks. Klik op een nummer en dan op "Gesprek openen" om naar het
  geciteerde deel van het transcript te gaan.
- Elke voorgestelde wijziging aan projectinstellingen, tags, verificatieprompts of het projectdoel
  komt als een kaart. Er verandert niets tot je op "Accepteren" of "Toepassen" drukt.
- Je kunt een prompt inspreken met de spraakknop (tot vijf minuten). De tekst komt in het vak, zodat
  je hem kunt nalezen voordat je verstuurt.

Een lege Agentic-chat biedt startvragen ("Toon mijn gesprekken", "Welke thema's kwamen naar
voren?", "Verbeter mijn instellingen") en ingebouwde sjablonen zoals "Project Meta Samenvatting".
Druk op "Annuleren" om een run te stoppen.

### Wat de assistent onthoudt

De assistent bewaart korte notities over chats heen, op drie plekken:

| Notities over | Waar je ze ziet | Wie ze ziet |
|---|---|---|
| Jou | Gebruikersinstellingen, "Assistent" | Alleen jij |
| Het project | "Projectbriefing", "Assistent-geheugen" | Iedereen die in het project chat |
| De werkruimte | Werkruimte-instellingen, "Assistent-geheugen" | Iedereen in de werkruimte |

Je kunt een notitie niet bewerken, alleen "Verwijderen", zodat de assistent hem niet meer gebruikt.
Werkruimtebeheerders kunnen ook [vaste context](./managing-your-workspace.nl-NL.md#geef-de-assistent-vaste-context) toevoegen.

## Limieten en privacy

Beide chatmodi zijn beschikbaar op elk abonnement. Op het gratis abonnement gebruiken de chat en de
assistent het maandtegoed van je account (zie [gebruik, abonnementen en facturen bekijken](./tiers-billing-and-usage.nl-NL.md)).

Antwoorden in beide modi komen van Gemini-taalmodellen via het Europese eindpunt voor dataopslag van
Google Vertex AI.

Elk antwoord heeft de knoppen "Goed antwoord" en "Slecht antwoord", waarmee je het dembrane-team
laat weten hoe goed het was.

## Gerelateerd

- [Naslag Chat en Stel vraag](../../features/chat-and-ask.nl-NL.md): de volledige naslag voor beide modi en de limieten.
- [Hoe taalmodellen werken in dembrane](../../explanation/how-language-models-work.nl-NL.md): kiezen tussen Stel vraag, Agentic, Presenteren, Map en Rapporten.
- [Een rapport maken en publiceren](./reports.nl-NL.md): zet het hele project om in een geschreven artikel.
- [Live resultaten aan een zaal presenteren](./present-results.nl-NL.md): toon live uitkomsten op een groot scherm.
- [Thema's en claims verkennen op de Map](./explore-argument-map.nl-NL.md): bekijk argumenten en citaten visueel.
- [Transcripten en gesprekken](./transcripts-and-conversations.nl-NL.md): controleer citaten in hun volledige context.
- [Contact opnemen met support en supporttoegang beheren](./getting-help.nl-NL.md): meld een probleem of vraag om hulp.
