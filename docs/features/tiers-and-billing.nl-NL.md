---
title: Abonnementen en facturatie
description: De abonnementen van dembrane, wat het gratis abonnement bevat, wat een betaald abonnement vraagt, hoe plekken worden geteld, hoe je een betaald abonnement krijgt en wat de factuurpagina's tonen.
audience: all
generated_by: docs generator
source_hash: sha256:1e9cfd9ab12608a207a19caf225969878be952f34d4951af5f0ed0aadf3a7d0c
---

# Abonnementen en facturatie

Elke organisatie begint op het gratis abonnement. Je kunt in het dashboard geen abonnement kopen:
er is geen kassa en geen abonnementskiezer. Je vertelt dembrane wat je nodig hebt, plant een
gesprek en krijgt een offerte om te ondertekenen. Vraag dembrane naar de prijzen.

Een abonnement (het product zegt ook "niveau") hoort bij een factuuraccount, niet bij één
werkruimte. Zie [factuuraccounts](#factuuraccounts).

## De abonnementen

Er zijn vier namen van abonnementen, in deze volgorde: Free, Innovator, Changemaker, Guardian.

- Free is waar iedereen begint.
- Changemaker is het betaalde abonnement dat je vandaag kunt krijgen.
- Innovator en Guardian zijn namen in het product. Geen van beide kun je kopen.

Waar het product zegt dat een functie "het Innovator-abonnement of hoger" vraagt, lees dat dan als
Changemaker.

## Wat het gratis abonnement bevat

| | Op het gratis abonnement |
|---|---|
| Opgenomen audio | 5 uur per maand, en maximaal 1 uur per gesprek. Verwijderde gesprekken tellen mee |
| Projecten | 1. Het project verwijderen maakt de plek vrij |
| Opnemen | Eén project neemt opnames en uploads aan. Jij kiest welk |
| Organisaties | 1. Wie eigenaar of beheerder is van een gratis organisatie, kan geen tweede maken |
| Werkruimtes | 1 op het abonnement van je organisatie. Een werkruimte voor een externe organisatie telt niet mee |
| Tegoed voor taalmodellen | Een maandtegoed (getoond als "AI deze maand"), als percentage verbruikt. Geldt voor transcriptie, samenvattingen, chat, rapporten, kaarten en live analyse; zie hieronder |
| Popcorn | Live analyse draait hooguit elke 5 minuten |
| Toolaanroepen van een [agent (MCP)](./mcp-and-bring-your-own-llm.nl-NL.md) | 1.000 per kalendermaand voor de hele organisatie |
| Mensen | Geen limiet. Het gratis abonnement is niet beperkt tot één gebruiker |

De limieten worden geteld voor het hele factuuraccount, over al zijn werkruimtes. De maand begint
op de 1e (UTC). De werkruimte-instellingen, "Gebruik en facturering", tonen "Tegoed
Free-abonnement": de audio die je gebruikte en hoeveel er is, "AI deze maand" als "{percent}%
gebruikt", en "Wordt gereset op {date}". dembrane kan de getallen aanpassen, en die kaart toont
altijd de actuele.

- Een account dat teruggaat naar Free, krijgt vanaf dat moment het volledige tegoed.
- Er wordt nooit iets geblokkeerd. Elk transcript, elke samenvatting, elk rapport en elke kaart
  blijft leesbaar.

### Het maandtegoed voor taalmodellen

Elke functie met een taalmodel gebruikt hetzelfde maandtegoed (in de gebruiksinstellingen "AI deze
maand" genoemd):

- de chat en de assistent, met chattitels, samenvattingen en suggesties
- rapporten
- kaarten: genereren, titels, groepen en factchecks
- de analysepagina, popcorn en canvas
- Verifiëren en Verkennen in de portal
- opnames verwerken: transcripten, samenvattingen, titels en tags, en "Hertranscriptie"
- spraakinvoer in de chat, in "Feedback geven" en in "Vertel ons wat je nodig hebt"

Spraakinvoer telt niet mee voor de audio-uren. Werk dat al is begonnen, wordt altijd afgemaakt:
een chatantwoord, een rapport of een analyse wordt nooit halverwege afgebroken, dus de laatste kan
het tegoed iets boven de 100% brengen.

Vanaf 80% verschijnt een banner bij een nieuwe chat, het rapportformulier, de kaartpagina en de
tegoedkaart: "Je hebt {percent}% van de AI van deze maand gebruikt. Als het op is, stoppen
AI-functies en nieuwe opnames tot {date}."

Als het maandtegoed op is:

- Een actie met een taalmodel starten opent in plaats daarvan de upgrade-pop-up, met als titel "De
  AI voor deze maand is op". Die noemt wat je probeerde en de dag waarop het tegoed opnieuw begint,
  en biedt aan om verder te gaan op dembrane.com. Een samenvatting of titel van een gesprek opnieuw
  genereren telt ook, net als een samenvatting wissen, want dat start een nieuwe.
- De banner zegt: "De AI voor deze maand is op. AI-functies en nieuwe opnames zijn gepauzeerd tot
  {date}."
- Nieuwe opnames en uploads stoppen, net als wanneer de uren op zijn (hieronder). Een opname die
  loopt, stopt met "Dat was het", en getypte tekst die loopt krijgt dezelfde korte speling. Een
  afgerond gesprek dat via de link opnieuw wordt geopend, neemt geen audio of tekst meer aan. De
  projecthome en de lijst met gesprekken tonen de banner, en een geweigerde upload zegt "De AI voor
  deze maand is op. Nieuwe opnames en uploads zijn gepauzeerd tot {date}."
- Audio die al binnen is, wordt nog getranscribeerd en samengevat.
- De assistent stopt voor de volgende stap, of voor de eerste als een run begint nadat het budget
  op was, en zegt dat het budget voor deze maand op is, dat je kunt upgraden om door te gaan, of
  verder kunt na de reset.
- Een ingepland rapport draait niet. Het eindigt met een fout: "Het AI-budget voor deze maand is
  op."
- Live popcorn gaat terug naar handmatig en blijft handmatig na de reset. Popcorn toont "De AI
  voor deze maand is op, dus Popcorn is gepauzeerd tot {date}."
- Geplande updates van een canvas pauzeren en starten vanzelf weer na de reset.
- Een presentatie blijft tonen wat ze heeft. De host ziet een melding.
- In de portal tonen Verifiëren en Verkennen "Nu niet beschikbaar". Een nieuw getypt gesprek, of
  meer getypte tekst in een afgerond gesprek, wordt geweigerd zoals een nieuwe opname, met "Dit
  project neemt op dit moment geen reacties aan." Geweigerde tekst blijft op het scherm staan,
  zodat de deelnemer die kan kopiëren. De portal noemt nooit abonnementen.
- "Feedback geven" blijft werken, ook met spraak.
- De eigenaren en beheerders van het account krijgen een melding en de e-mail "{name} heeft het
  AI-budget van deze maand verbruikt".

Als de uren van de maand op zijn:

- Een opname die loopt, stopt. De deelnemer ziet "Dat was het" en "De opname is voorlopig
  gestopt. Alles wat je hebt opgenomen is opgeslagen."
- De portal toont "Dit project accepteert op dit moment geen opnames." Die noemt nooit
  abonnementen.
- Uploads zijn gepauzeerd tot de 1e.
- De eigenaren en beheerders van het account krijgen een melding en de e-mail "{name} heeft de
  opname-uren van deze maand verbruikt".

De microfoon in de chat werkt op het gratis abonnement. Die gebruikt het maandtegoed, niet de
opname-uren.

## Wat een betaald abonnement vraagt

| Functie | Abonnement | Wie het kan gebruiken |
|---|---|---|
| Meer audio, projecten, werkruimtes en maandtegoed voor taalmodellen dan het gratis abonnement bevat | elk betaald abonnement | |
| Opnemen in elk project | elk betaald abonnement | |
| Toolaanroepen van een agent (MCP) die niet worden geteld | elk betaald abonnement, op minstens één werkruimte van de organisatie | |
| De dembrane event-uitnodiging in de portal verbergen | elk betaald abonnement | iedereen die het project kan bewerken |
| Een werkruimte die "Alleen op uitnodiging" of "Privé" is | Innovator of hoger | werkruimtebeheerders, en organisatiebeheerders als ze hem aanmaken |
| Een privéproject, en het delen ervan | Innovator of hoger | werkruimtebeheerders |
| Een openbare pagina voor een [presentatie](./present.nl-NL.md) (bèta) | Innovator of hoger | werkruimtebeheerders |
| Een eigen logo voor de werkruimte | Changemaker of hoger | werkruimtebeheerders |
| Webhooks, onder "Beheren", "Geavanceerd" | Changemaker of hoger | werkruimtebeheerders |
| "made with dembrane" van een presentatie halen | Changemaker of hoger | |

Terug gaan is altijd gratis: een project weer zichtbaar maken voor de werkruimte, of een
werkruimte terugzetten op "Iedereen in je organisatie", vraagt geen abonnement.

Een functie die je abonnement niet bevat, toont het label "Beschikbaar met een betaald
abonnement". Een knop die je niet kunt gebruiken, opent één korte regel, zoals "Het
Free-abonnement bevat een beperkt aantal projecten.", met de link "Vertel ons wat je nodig hebt".
Een actie met een taalmodel starten als het tegoed op is, opent direct de upgrade-pop-up.

## Hoe je een betaald abonnement krijgt

1. Kies "Vertel ons wat je nodig hebt". Je vindt het bij elke limiet, en op de factuurpagina onder
   "Huidig abonnement".
2. Er opent een kort upgradescherm. De titel zegt waar je tegenaan liep, zoals "De AI voor deze
   maand is op" of "Webhooks horen bij een betaald abonnement". Er staan geen prijzen en geen
   vragen op. Kies "Verder op dembrane.com", of "Misschien later" om het te sluiten.
3. De prijscalculator op dembrane.com opent in een nieuw tabblad, in het Nederlands als je
   dashboard in het Nederlands staat en anders in het Engels. Die vraagt hoe je dembrane gebruikt,
   wat ongeveer twee minuten kost, en aan het eind kun je een kort gesprek plannen met het
   dembrane-team.
4. dembrane stuurt je organisatie een offerte. Je ondertekent die in het dashboard en vult je
   factuurgegevens in. Zie [offertes en facturen](./offers-and-invoices.nl-NL.md).
5. dembrane zet je account op het abonnement. De offerte ondertekenen zet het abonnement niet
   vanzelf om.

Je kunt ook schrijven naar support@dembrane.com.

## Plekken

Een plek is één persoon. Abonnementen worden in plekken geteld.

- Deze rollen nemen een plek in: Beheerder, Lid, Facturering en Extern. Waarnemers zijn gratis.
- Een persoon is één plek per factuuraccount, in hoeveel werkruimtes van dat account die ook zit.
  Iemand in drie werkruimtes van hetzelfde account is één plek, geen drie.
- Alleen mensen die lid zijn van een werkruimte tellen. Een organisatiebeheerder die via de rol in
  de organisatie in een werkruimte komt, neemt geen plek in. dembrane-medewerkers bij een
  [supportbezoek](./staff-support-access.nl-NL.md) nemen geen plek in.
- Iemand van dembrane die in een van je werkruimtes zit maar niet in je organisatie, neemt ook geen
  plek in, bijvoorbeeld wie een demo voor je maakte. Iemand van dembrane die lid is van je
  organisatie, telt zoals iedereen.
- Een openstaande uitnodiging wordt niet gefactureerd. Die telt zodra de persoon accepteert. De
  factuurpagina zegt "{pendingInvites} uitnodiging(en) in afwachting. Telt mee zodra geaccepteerd."
- Geen enkel abonnement heeft een limiet op plekken. Een uitnodiging wordt nooit geweigerd vanwege
  het aantal mensen.
- Eén ding blokkeert een uitnodiging voor een betaalde rol: een abonnement dat is opgezegd of een
  betaling die te laat is. Uitnodigingen voor waarnemers gaan wel door.

## Factuuraccounts

Elke werkruimte wordt betaald door één factuuraccount, en het abonnement zit op dat account.

- Je organisatie heeft één account voor al haar interne werkruimtes. Die delen het abonnement en
  de plekken. Een wijziging van het abonnement geldt voor ze allemaal tegelijk.
- Een werkruimte "Voor een externe organisatie" heeft een eigen account. Die begint op het gratis
  abonnement, welk abonnement je organisatie ook heeft. Het abonnementslabel toont "{Niveau}
  (partner)": "Apart gefactureerd, geen onderdeel van het abonnement van de organisatie." Wie in
  die werkruimte zit en ook in je interne werkruimtes, heeft op elk account een plek. Zolang zowel
  je organisatie als die werkruimte op Free zitten, gebruikt de werkruimte het gratis tegoed van
  je organisatie. Zie [het partnerprogramma](./partner-program.nl-NL.md).

## Waar je gebruik en facturatie ziet

| Waar | Wat het toont | Wie het kan openen |
|---|---|---|
| Werkruimte-instellingen, "Gebruik en facturering" | "Gebruik · {maand}" met "Audio", "Plekken", "Leden", "Externen", "Waarnemers (gratis)", "Openstaande uitnodigingen" en "Projecten" | Gebruik: beheerders, leden en Facturering. Facturen en betaling: beheerders en Facturering. Externen en waarnemers zien geen van beide |
| Organisatie-instellingen, "Gebruik" | "Organisatiegebruik" per werkruimte: "Niveau", "Uren", "Plekken", "Status". Een werkruimte met een eigen account toont "Apart gefactureerd" | Organisatiebeheerders en Facturering |
| Organisatie-instellingen, "Facturering" | Het abonnement, en de lijst "Werkruimtes apart gefactureerd" | Organisatiebeheerders en Facturering |

Gebruik wordt per kalendermaand getoond, tot 12 maanden terug.

Wat de factuurpagina toont, hangt af van het account:

- Een werkruimte op het abonnement van je organisatie: "Facturering wordt beheerd door je
  organisatie", met "Facturatie van organisatie beheren".
- Een werkruimte met een eigen account: "Deze werkruimte wordt apart gefactureerd".
- Het gratis abonnement: "Je zit op het gratis plan. Er is nog niets te betalen." en "Vertel ons
  wat je nodig hebt".
- Een betaald abonnement dat is geregeld zonder betaling in het dashboard: het label "Geregeld met
  dembrane".
- Een abonnement dat dembrane factureert: het label "Beheerd door dembrane" en "Je abonnement
  wordt beheerd door dembrane. Neem contact op met je accountmanager om wijzigingen te maken.",
  met je plekken, je accountmanager, je facturen en je factuurgegevens.
- Een abonnement dat je met een kaart of incasso betaalt: zie het volgende deel.

Facturen die volgen op een ondertekende offerte staan onder "Documenten" in je organisatie. Zie
[offertes en facturen](./offers-and-invoices.nl-NL.md).

## Als je al met een kaart of incasso betaalt

Dit geldt als je organisatie een abonnement heeft dat wordt afgeschreven via de betaalprovider
Mollie, elk jaar of elke maand. Je factuurpagina toont dan "Huidig abonnement", "Plekken",
"Volgende factuur", "Betaalmethode", "Facturen" en "Factuurgegevens".

- Voeg je midden in een periode iemand toe, dan volgt één extra afschrijving voor de rest van die
  periode. Verwijder je iemand, dan krijg je niets terug. De plek blijft betaald tot de verlenging
  en je kunt hem gratis opnieuw vullen.
- Mislukt een afschrijving, dan blijft je abonnement actief. De beheerders van het account krijgen
  een melding en de e-mail "Je betaling aan dembrane is niet gelukt". De pagina toont "We konden je
  betaalmethode niet belasten" met "Opnieuw proberen" en "Betaalmethode wijzigen".
- "Betaalmethode wijzigen" schrijft niets af: "Je bevestigt je nieuwe betaalmethode op het
  volgende scherm. Er wordt niets in rekening gebracht, het bevestigt alleen de nieuwe kaart."
- "Abonnement opzeggen" stopt de verlenging. Je houdt het abonnement tot het eind van de periode:
  "Eindigt op {endDate}, gaat daarna over naar Free". Tot die tijd zet "Abonnement hervatten" het
  weer aan zonder nieuwe afschrijving.
- "Facturen" toont je betalingen met "Datum", "Beschrijving", "Bedrag" en "Status". Een openstaande
  afschrijving toont "Nu betalen".

## Als een abonnement afloopt of lager wordt

- Een abonnement met een einddatum gaat naar Free als die datum voorbij is. Werkruimtebeheerders
  en leden met Facturering krijgen een melding en de e-mail "{workspace_name} zit nu op het gratis
  abonnement". Een werkruimte die apart wordt gefactureerd, krijgt drie dagen van tevoren ook een
  waarschuwing.
- Gaat een werkruimte naar een lager abonnement, dan blijft wat je al hebt gemaakt: privéwerkruimtes,
  privéprojecten, de mensen met wie een privéproject is gedeeld, en webhooks, die blijven
  afgaan. Nieuwe kun je niet maken. Een eigen logo wordt weggehaald.
- De werkruimte toont 7 dagen een banner: "Deze werkruimte is op {sinceDate} teruggezet naar
  {tier}. Sommige functies zijn beperkt." Werkruimtebeheerders en leden met Facturering krijgen
  ook een melding en de e-mail "{workspace_name} is overgezet naar {to_tier}".

## Gerelateerd

- [Offertes en facturen](./offers-and-invoices.nl-NL.md): een offerte ondertekenen, factuurgegevens en facturen.
- [Rollen en rechten](./roles-and-permissions.nl-NL.md): welke rollen een plek innemen en wie facturatie ziet.
- [Uitnodigingen en toegang](./invites-and-access.nl-NL.md): wat er gebeurt als je mensen toevoegt.
- [Organisaties en werkruimtes](./organisations-and-workspaces.nl-NL.md): welke werkruimtes een account delen.
- [Het partnerprogramma](./partner-program.nl-NL.md): werkruimtes met een eigen facturatie.
- [Abonnementen, facturatie en gebruik voor hosts](../users/host/tiers-billing-and-usage.nl-NL.md): hetzelfde, vanuit de host bekeken.
