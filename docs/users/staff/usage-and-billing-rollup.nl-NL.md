---
title: Gebruik, facturatie en betalingen
description: Het overzicht voor staff van elk factuuraccount per maand (niveau, uren, plekken en prognose), de filters en CSV-export, het scherm met betalingen, en AI-kosten per account.
audience: staff
generated_by: docs generator
source_hash: sha256:a2b3391e2189c6f1f897d435e47e96d938e2593537d6873bd9896594aa083dd4
---

# Gebruik, facturatie en betalingen

"Gebruik en facturering" is het eerste scherm van de [staffconsole](./admin-panel-overview.nl-NL.md).
Het toont op welk niveau elk account zit, wat het in een maand gebruikte en wat het naar
verwachting betaalt. "Payments" toont de betalingen met kaart en incasso die binnenkwamen.

## De tabel lezen

Kies bovenaan de maand: "Deze maand", "Vorige maand", "2 maanden geleden" of "3 maanden geleden".

Elke rij is één factuuraccount.

| Kolom | Wat die toont |
|---|---|
| "Account" | De naam van een organisatie met "Organisatieaccount", of de naam van een werkruimte met "Werkruimte-account". |
| "Niveau" | Het niveau van het account. |
| "Uren" | Uren audio die die maand in de werkruimtes van het account zijn opgenomen. |
| "Plekken" | Mensen met een betaalde rol in de werkruimtes van het account. Waarnemers zijn gratis en tellen niet mee. |
| "Prognose" | Wat het account naar verwachting per maand betaalt, berekend uit het niveau, de plekken, de factuurperiode en de korting. |

Een "Organisatieaccount" is het ene abonnement dat de interne werkruimtes van een organisatie
delen. Een "Werkruimte-account" hoort bij een werkruimte die apart wordt gefactureerd, zoals een
werkruimte voor een externe organisatie.

Naast de naam kunnen twee labels staan:

- "Proef": een betaald niveau met een einddatum en zonder betaling. De prognose is € 0.
- "Beheerd": het account zit op [beheerde facturatie](./managed-and-offline-billing.nl-NL.md). De tooltip
  zegt "Offline gefactureerd, geen Mollie-machtiging."

Klap een rij open om de werkruimtes te zien met "Status" ("Actief" of "Inactief"), "Uren" en
"Plekken". Een werkruimte is actief als die in die maand leden of opgenomen audio heeft. "Overzicht
per niveau" onder de tabel telt de werkruimtes op elk niveau.

## Betalende omzet

"Betalende omzet deze maand" telt de prognoses op van de accounts die je ziet. Twee soorten account
tellen als € 0:

- een account op proef;
- een account op een betaald niveau dat niet met een kaart betaalt en ook niet op beheerde
  facturatie zit.

Een label zoals "3 comped" zegt hoeveel dat er zijn. De tooltip zegt dat proef- en gratis gegeven
accounts niet meetellen in het betalende totaal.

> [!NOTE]
> De prognose is wat een account naar verwachting betaalt, geen ontvangen geld. Voor geld dat met
> een kaart of incasso is ontvangen, zie [Payments](#payments).

## Een account vinden

- Zoeken: "Zoek op account, werkruimte, organisatie, e-mail, tier". Het e-mailadres is dat van een
  werkruimtebeheerder.
- "Alle niveaus": kies een of meer niveaus.
- "Alles", "Actief" of "Inactief".

Het totaal van de betalende omzet volgt je zoekopdracht en filters.

## Exporteren

"CSV exporteren" downloadt de accounts die je ziet voor de gekozen maand, één regel per werkruimte:
het account, het niveau, de facturatiemodus, de korting, de uren, de plekken, de prognose en het
e-mailadres van een werkruimtebeheerder. Stel eerst de maand en de filters in.

## Payments

"Payments" toont "Recente betalingen over alle accounts": de afschrijvingen met kaart of incasso via
Mollie, per maand gegroepeerd.

- Bovenaan staan vier totalen: "Betaald", "Mislukt", "In afwachting" en "Gefactureerde accounts".
- Filter op status ("Alles", "Betaald", "Mislukt", "In afwachting", "Openen") of zoek met "Zoek op
  account, status, beschrijving".
- Elke betaling toont "Datum", "Account", "Niveau", "Bedrag", "Status", "Type" ("Begin",
  "Verlenging" of "Eenmalig") en "Beschrijving".
- "Openen" bij een rij opent die betaling bij Mollie. "Mollie-dashboard openen" opent het dashboard
  zelf.

Een mislukte afschrijving stopt het abonnement van de klant niet. Die krijgt één melding in de app
en de e-mail "Je betaling aan dembrane is niet gelukt", en de factuurpagina toont "We konden je
betaalmethode niet belasten" met "Opnieuw proberen" en "Betaalmethode wijzigen". Houd het totaal
"Mislukt" in de gaten en volg zelf op.

Facturen voor een ondertekende offerte staan niet op dit scherm. Zie
[klantaccounts](./customer-accounts.nl-NL.md#de-factuur).

## AI-kosten

"AI-kosten" (`/admin/ai-costs`) toont wat AI kostte voor "Deze maand" of "Vorige maand": elke
AI-aanroep op elk niveau, geprijsd in euro's tegen de lijstprijzen van de aanbieders. Betaalde
accounts worden net zo vastgelegd als gratis accounts; ze hebben alleen geen budget.

Onder de maandkeuze staan twee stroken met cijfers.

- "Uitgaven" verdeelt de kosten van de maand in vier delen, die samen het totaal zijn:
  - "Totale kosten": elke geprijsde AI-aanroep, op elk niveau.
  - "In rekening gebracht bij accounts": de som van de rijen per account hieronder. Daar horen ook
    aanroepen bij die zijn gefactureerd aan accounts die inmiddels helemaal zijn verwijderd (niet
    meer in de lijst). Het onderschrift noemt dan het bedrag van verwijderde accounts. Een account
    dat zacht is verwijderd, staat er nog als rij, met het label "Verwijderd". Is geen enkel account
    belast, dan zegt het onderschrift "Er zijn geen kosten in rekening gebracht".
  - "Niet toegewezen": aanroepen die aan geen enkel account konden worden gekoppeld (zie hieronder).
  - "Intern": aanroepen die bij geen account horen en nooit in rekening worden gebracht: demo's
    bouwen door staff, spraakinvoer buiten een project of werkruimte, en ontwikkeltools.
- "Accounts en providers" toont "Accounts met AI-aanroepen", "Free-accounts op of over budget" (100%
  of meer), en één totaal per aanbieder met het aandeel in het totaal. Een aanbieder waarvan alle
  aanroepen € 0 kosten, krijgt geen tegel. Gebruik de totalen per aanbieder voor de maandelijkse
  controle van de factuur: vergelijk de tegel van Google Vertex met de regel voor Vertex AI op de
  factuur van Google (kosten voor tegoeden). Een verschil van meer dan ongeveer 5% betekent dat de
  prijzen of de registratie bekeken moeten worden.

Onder de stroken toont "Per account" één rij per factuuraccount, het duurste eerst:

- "Account" is de naam van de organisatie, anders die van de werkruimte, anders het label van het
  account. De regel eronder geeft het niveau en de soort account, bijvoorbeeld "Free,
  organisatieaccount". Wijs een afgekapte naam aan om hem helemaal te lezen. Een verwijderd account
  staat er nog, met het label "Verwijderd", zodat de kosten blijven kloppen.
- "Kosten" zijn de AI-kosten van het account deze maand.
- "Budget" is één regel:
  - het standaardbedrag van het gratis abonnement, als een gratis account de standaard gebruikt
  - een eigen bedrag met een datum of als eigen budget. De datum is de laatste dag op dat budget,
    dezelfde dag die het veld "Tot" toont
  - "Geen limiet" (eventueel met een einddatum) voor een account zonder limiet
  - "Betaald abonnement" voor een betaald account
- "Gebruikt" toont het aandeel van het budget van een gratis account als percentage met een kleine
  balk. De balk wordt geel vanaf 80% en rood vanaf 100%. Andere accounts tonen "-".
- "Grootste functiegroep" noemt de groep die het meest kostte en het aandeel, bijvoorbeeld "Opname
  97%".

Bedragen tonen een kostenpost nooit als € 0,00 als die niet nul is. Vanaf € 1 hebben ze twee
decimalen. Onder € 1 tonen ze tot vier decimalen (€ 0,035, € 0,0035). Alles onder € 0,0001 staat er
als "< € 0,0001".

- Klik op een rij (of de pijl) om de uitsplitsing te openen of te sluiten:
  - "Per functiegroep" toont de kosten van het account per groep: chat, assistent, rapporten, Map,
    analyse, canvas, portal, opnemen, spraakinvoer en overig. Elke groep toont de aanroepen, de
    kosten, het aandeel en een balk. Onder elke groep staan de onderdelen in gewone woorden, zoals
    "Transcriptie" of suggesties, elk met kosten en aandeel. Onder elke naam staat de ruwe
    operatiesleutel die het platform vastlegt, zoals `conversations.chunk` of
    `GET /api/chats/:chat_id/suggestions`, zodat je die in de logs kunt terugvinden. Een operatie die
    de pagina niet kent, komt in de groep overig terecht onder de ruwe sleutel.
  - "Per model" toont elk model met de aanbieder, de aanroepen, de kosten en het aandeel. Aanbieders
    staan er met naam: Google Vertex, "Test" voor de testaanbieder en "Onbekend" als er niets is
    vastgelegd. Een andere aanbieder staat er zoals die is vastgelegd.
- De knop met drie puntjes aan het eind van een rij opent de accountacties, waar "AI-budget" het
  eigen budget van het account instelt. Zie
  [abonnementen en kortingen](./discounts-trials-and-tiers.nl-NL.md#het-ai-budget-van-een-account-instellen). Op
  de rij zelf klikken opent alleen de uitsplitsing.
- Op een telefoon is elk account een kaart met dezelfde cijfers, dezelfde knop met drie puntjes en
  dezelfde uitsplitsing.
- Bij een account dat in de loop van de maand naar Free ging, telt "Kosten" het betaalde en het
  gratis deel van de maand op. "Gebruikt" telt alleen het gratis deel, net als het budget.

Heeft de maand helemaal geen AI-kosten, dan zegt de pagina alleen "Geen AI-kosten geregistreerd deze
maand." (of noemt die de maand). Waren er wel uitgaven maar is geen enkel account belast, dan
blijven de stroken staan en zegt "Per account" "Er zijn deze maand geen kosten in rekening gebracht
bij accounts.".

"Niet toegewezen" zijn AI-kosten waarvoor geen account of interne reden is gevonden. Dat hoort dicht
bij nul te blijven. Elke nacht plaatst een taak een bericht in het Slack-kanaal voor AI-kosten als
het aandeel niet-toegewezen van gisteren boven 1% komt. Hetzelfde kanaal krijgt elke prijswijziging,
met grote wijzigingen (meer dan 3x) gemarkeerd, en elk model zonder prijs: bij elke start, voor
ingestelde modellen die na een prijssynchronisatie nog geen prijs hebben, en vanaf elke draaiende
server de eerste keer dat die een model zonder prijs belast. Zo'n aanroep wordt belast tegen de
hoogste bekende prijs, zodat die nooit niets kost. Een waarschuwing over de uitgaven van een account
gaat ook naar hetzelfde kanaal als de maandelijkse modelkosten van een account 50% van de
maandprijs bereiken (alleen een waarschuwing; die blokkeert nooit aanroepen).

AI van voorbeeldprojecten telt mee in "Kosten" en de functies van het account, maar nooit in
"Gebruikt" of het budget. Demo's bouwen door staff en ontwikkeltools worden als intern vastgelegd en
horen bij geen account. Prijzen werken zichzelf elke dag bij vanuit models.dev, plus een bestand dat
met de hand wordt bijgehouden voor het embeddingmodel van Vertex en zoekopdrachten via Google Search.

## Gerelateerd

- [De staffconsole](./admin-panel-overview.nl-NL.md): de onderdelen, en waar de account- en werkruimteacties opengaan.
- [Abonnementen en kortingen](./discounts-trials-and-tiers.nl-NL.md): wijzigen wat een account heeft en betaalt, het AI-budget, en de limieten van het gratis niveau.
- [Beheerde facturatie](./managed-and-offline-billing.nl-NL.md): accounts die per factuur betalen.
- [Supporttoegang](./support-access.nl-NL.md): "Aansluiten voor support" in de werkruimteacties.
- [Abonnementen en facturatie](../../features/tiers-and-billing.nl-NL.md): dezelfde accounts vanuit de klant bekeken.
