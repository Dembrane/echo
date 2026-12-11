---
title: Map
description: Map (bèta) leest de transcripten van een project, vindt de argumenten die mensen maken en zet verwante argumenten dicht bij elkaar, met citaten, kleuren, filters en factchecks.
audience: host
generated_by: docs generator
source_hash: sha256:4259b3836e7f1f6a93cc36184ea52fd0cb1c1f28da6e6436d9ed69751867d998
---

# Map

"Map" (bèta) toont de argumenten die mensen in een project maken. Het leest de transcripten van het
project, vindt de argumenten en zet verwante argumenten dicht bij elkaar. Elk punt op de kaart is
één argument, en elk argument draagt de citaten waar het uit komt.

"Map" staat in de zijbalk van elk project. Het vraagt geen betaald abonnement.

## Een kaart genereren

Druk op "Kaart genereren". Bestaat er al een kaart, dan heet de knop "Opnieuw genereren", en na een
mislukking "Opnieuw proberen".

- Het vraagt geen invoer. Er is geen prompt, geen vraag en geen selectie. Het leest elk gesprek met
  transcripttekst.
- Een project heeft één kaart. Er is geen lijst met bewaarde kaarten en je geeft ze geen naam.
- De voortgang staat er als "Wachten om te beginnen", "Gesprekken lezen: {done} van {total}" en
  "Argumenten insluiten: {done} van {total}".
- Mislukt het genereren, dan houd je de kaart die je had: "De laatste keer genereren is mislukt,
  dus dit is nog de vorige kaart."
- Een kaart kan ook zonder de knop worden gemaakt. Het zaalscherm openen vraagt om een kaart als de
  presentatie "Map" bevat en er nog geen is, en een live leesronde vraagt er ook om. Zie
  [Presenteren](./present.nl-NL.md).
- Eén persoon kan 10 keer genereren in 10 minuten. Daarna: "Er zijn zojuist veel kaarten gestart.
  Probeer het zo meteen nog eens."

Zonder transcripten zegt de pagina: "Dit project heeft nog geen gesprekken met transcripten.
Genereer een kaart zodra gesprekken zijn getranscribeerd."

## Wat een punt is

De kop telt de argumenten en de gesprekken waar ze uit komen. Elk argument heeft:

- een uitspraak van een tot drie zinnen;
- een tot vijf citaten, letterlijk;
- een soort: een claim of een mening;
- een lading: "Positief", "Negatief", "Neutraal" of "Niet beoordeeld".

Een claim is een uitspraak over de wereld waarvoor een zoekopdracht op het web bewijs zou kunnen
vinden. Al het andere is een persoonlijk standpunt, een waardeoordeel, een voorkeur, een anekdote
of een redenering vanuit principes. De kaart noemt dat "Mening".

Zeggen meerdere argumenten hetzelfde, dan voegt de analyse ze zelf samen en toont "samengevoegd uit
{n}". Je kunt argumenten niet zelf samenvoegen of hernoemen.

## De twee weergaven

Dezelfde argumenten hebben twee weergaven: "Clusterkaart" en "Argumentenboom". De werkbalk toont ze
"Eén tegelijk" of "Naast elkaar". De pagina begint op de clusterkaart.

Klik in een van beide weergaven op een argument en het opent in "Spotlight", met "Citaten ({n})" en
"Verbanden". Elk citaat linkt naar de pagina van het gesprek.

Laat de cursor 1,5 seconde rusten op een groep van drie of meer punten en de groep wordt bewaard
als cluster. Een taalmodel geeft het een titel ("Kernidee wordt gedestilleerd…"). Bewaarde clusters
verschijnen ook op het zaalscherm, de openbare pagina en het voorbeeld op "Presenteren".

De kaart tekent standaard 150 argumenten. "Kaartbudget" in de instellingen verandert dat. Bij een
grote kaart waarschuwt de pagina: "Deze kaart bevat {count} argumenten. Het weergeven kan veel van
je apparaat vragen."

## Kleuren en filters

"Kleur knooppunten op basis van" in de instellingen kleurt de punten op:

- gesprek, de standaard;
- tag;
- lading;
- feitelijke status;
- geen.

"Filter" beperkt de kaart op tag ("Toon alleen gesprekken met een van de aangevinkte tags.") of op
gesprek. De pagina vertelt je dan wat er wordt weggelaten: "Gesprekken met tag {tag}." of "{n}
gesprekken zijn verborgen op de kaart."

## Factchecks

Alleen claims kunnen worden gecontroleerd. Bij een mening zegt de kaart: "Argumenten drukken
standpunten of voorkeuren uit en worden niet gefactcheckt."

- Druk in "Spotlight" op "Deze bewering factchecken". Later heet de knop "Opnieuw controleren". Je
  kunt een lopende controle annuleren.
- Het instellingenmenu heeft "Alles factchecken ({n})" en de schakelaar "Nieuwe beweringen
  automatisch factchecken".
- Een uitkomst is "Waarschijnlijk waar", "Waarschijnlijk onwaar", "Omstreden" of "Niet
  doorslaggevend". Die komt met een geschreven onderbouwing en links naar de bronnen.
- De andere statussen zijn "Niet geverifieerd", "Controleren…" en "Controle mislukt".

Een factcheck is het werk van een taalmodel. Eén aanroep zoekt op het web met Google Search, en een
tweede aanroep deelt in wat die vond. Lees de onderbouwing en de bronnen voordat je op een uitkomst
vertrouwt.

## Spanningen staan niet op deze pagina

De pagina Map toont argumenten. Spanningen verschijnen als het resultaat "Spanningen" op het
zaalscherm, en in "Resultaten nakijken" en "Analyse", elk met de twee kanten en een regel "Op te
lossen:".

## Bewerkingen elders veranderen de kaart

De pagina Map heeft geen knoppen om te bewerken. Je bewerkt een bevinding onder "Resultaten
nakijken" (in het tabblad "Argumenten") bij [Presenteren](./present.nl-NL.md), of onder "Resultaten" bij
[Analyse](./analysis.nl-NL.md), en de kaart volgt.

| Bewerking | Gevolg voor de kaart |
|---|---|
| Een argument anders verwoorden | De kaart toont de nieuwe woorden. De eerdere woorden blijven in de geschiedenis van de bevinding. |
| Een argument "Intrekken" | Het verdwijnt uit de analyse en de kaart. "Intrekken ongedaan maken" haalt het terug. |
| "Verbergen in deze presentatie" | Het blijft op de pagina Map. Het wordt weggelaten uit de kaart van die presentatie voor het publiek. |

De kaart van het publiek toont nooit de geschiedenis, en heeft geen knoppen om te factchecken.

## Wie wat kan

| Actie | Beheerder | Lid | Extern | Waarnemer |
|---|---|---|---|---|
| De kaart bekijken | Ja | Ja | Ja | Ja |
| Een kaart genereren, een factcheck starten of annuleren, een cluster bewaren | Ja | Ja | Ja | Nee |

Waarnemers zien de kaart zonder de knop "Kaart genereren". Zie
[rollen en rechten](./roles-and-permissions.nl-NL.md).

## Gerelateerd

- [Presenteren](./present.nl-NL.md): toon de kaart aan een zaal, met popcorn, "Spanningen" en
  "Belanghebbenden".
- [Analyse](./analysis.nl-NL.md): een argument anders verwoorden of intrekken, en de geschiedenis lezen.
- [Gesprekken en transcripten](./conversations-and-transcripts.nl-NL.md): de bron van elk citaat.
- [De Map verkennen](../users/host/explore-argument-map.nl-NL.md): de rondleiding voor hosts.
