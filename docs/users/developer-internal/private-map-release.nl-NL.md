---
title: De privékaart uitbrengen
description: Nodig een testproject uit, oefen een verhaal, controleer het zaalscherm en trek de toegang in.
audience: developer-internal
source_hash: sha256:9bd5d8f54a0586d60589f67927b072e0c5e87f6a1370a25246cd97bad93505a4
---

# De privékaart uitbrengen

Breng de API en het dashboard samen uit met een lege lijst
`PRESENT_MAP_PROJECTS`. Houd de uitnodiging los van de
[release van het kaartportaal](./card-portal-release.nl-NL.md). Een host kan de
kaart uitproberen met een bestaand portaal. Een portaalupgrade verandert de
lijst met uitgenodigde projecten niet.

## Eén testproject uitnodigen

Gebruik verzonnen opnames. Houd één project buiten de lijst ter vergelijking.
Bewaar voor beide projecten de gebruikelijke presentatielink, een link naar
een gepubliceerd rapport en een ingesloten rapport.

1. Laat `ENABLE_PRESENT` aanstaan. Voeg de UUID van het testproject toe aan de
   API-instelling `PRESENT_MAP_PROJECTS`. Scheid meerdere UUID’s met komma’s.
   Pas de configuratie toe op alle API-instanties.
2. Meld je aan als host die het project mag bewerken, rapporten mag bekijken
   en gesprekken mag lezen. Controleer of de uitnodiging verschijnt in
   “Presenteren” en “Stel vraag”. Controleer ook met een waarnemer, een
   afgemelde bezoeker en het project buiten de lijst. Zij mogen de
   privéresultaten ook via een directe aanvraag niet kunnen openen.
3. Gebruik voor de projectie een project met een bestaande presentatie en
   toestemming om te delen. De host moet rapporten mogen publiceren. Dat
   deelnemers een punt hebben goedgekeurd, geeft op zich geen toestemming
   om het te projecteren.

## Een sessie doorlopen

1. Kies bij de resultaten in “Presenteren” voor “Probeer de kaart privé uit”
   of ga in “Stel vraag” naar “Vertel een verhaal”. Controleer een oudere
   opname en een geverifieerd overzicht. Een gesprek zonder goedgekeurde
   titel krijgt een nummer. Een zin uit de presentatie blijft gescheiden van
   een geverifieerd punt, ook als de woorden overeenkomen.
2. Zoek een verzoek om een bankje in de schaduw. Kies “Deze weergave aan het
   verhaal toevoegen”. Voeg een tweede weergave toe die laat zien waarom de
   doorgang voor rolstoelen vrij moet blijven. Verplaats een stap, maak de
   wijziging ongedaan en oefen. Laat het tabblad open. Als je weggaat of de
   pagina vernieuwt, verdwijnt de oefening.
3. Open in de analyse “Relaties tussen belanghebbenden” als er resultaten
   zijn. Volg een paar met bronvermelding van het raster naar het netwerk.
   Het getal telt de afzonderlijke gesprekken die bij dat paar worden
   aangehaald. Eén passage kan bij meerdere paren horen. Een lege cel zegt
   niets over het bestaan van een relatie tussen de groepen.
4. Probeer in “Stel vraag” de optie “Help me met mijn sessie”. Controleer of
   de host de gids kan gebruiken als “Monitoren” uitstaat. Als “Monitoren”
   aanstaat, kan de tip de laatste cijfers gebruiken. Een opgestelde vraag
   blijft in het invoerveld totdat je die verstuurt.

De kaart openen, oefenen en een sessietip opvragen mogen geen presentatie,
opname, analyseopdracht, modelaanvraag of publicatie starten. Controleer of een
geplande presentatie nog werkt en de drie bewaarde links hetzelfde doen als
voorheen.

## De projectie controleren

Gebruik twee vensters in dezelfde browser op dezelfde computer. Blijf
aangemeld. Breid het bureaublad uit en zet alleen het zaalvenster op de
projector. Houd het dashboard en de privébronnen op het scherm van de host.

| Actie | Verwacht resultaat |
|---|---|
| Verberg een punt in “Presenteren” en neem het op in een oefening. | De stap is privé. De host kan een nieuwe weergave maken met “Alleen punten tonen die de zaal mag zien”. |
| Kies “Voorbeeld voor de zaal” en daarna “Tonen in de zaal”. | Een apart venster toont de gecontroleerde weergave. Ga naar de volgende stap en controleer of het scherm volgt. Het antwoord van de API voor de zaal bevat geen privépassages, labels van de host of exacte opnametijden. |
| Trek een bron in, wijzig een bron, trek toegang in of verbreek de verbinding van de presentator. | De getoonde stap verdwijnt zodra de volgende controle mislukt. Het scherm controleert elke vijf seconden en wordt na tien seconden zonder signaal van de presentator leeggemaakt. |
| Kies “Scherm wissen”. | Het zaalscherm wordt leeggemaakt. De host behoudt de oefening. |

## Toegang intrekken

Verschijnt er privémateriaal of blijft een verouderde stap zichtbaar, wis het
scherm dan meteen en sluit het zaalvenster. Verwijder het project uit
`PRESENT_MAP_PROJECTS` op alle API-instanties. Controleer de privé-URL’s opnieuw
en ga terug naar het gebruikelijke presentatiescherm. Je kunt een uitnodiging
intrekken zonder het project te wijzigen, het rapport te publiceren of
gegevens te migreren.
