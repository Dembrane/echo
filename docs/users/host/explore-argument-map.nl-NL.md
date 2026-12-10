---
title: Thema's en claims verkennen op de Map
description: Hoe je in dembrane een argumentenkaart genereert, clusters en bomen leest, ondersteunende citaten bekijkt en claims laat factchecken.
audience: host
generated_by: docs generator
source_hash: sha256:405e80a7825578f8abe31d4cb966ee169cafab3152c13aedea16ecf3f16ce4d3
---

# Thema's en claims verkennen op de Map

"Map" (bèta) leest de transcripten van je project, haalt de argumenten eruit die mensen maakten en
zet verwante argumenten dicht bij elkaar. Gebruik het om te zien hoe ideeën samenklonteren, elk
punt terug te volgen naar de precieze citaten en feitelijke claims te toetsen aan externe bronnen.

![De lege Map met de knop Kaart genereren](../../assets/screenshots/host-map.png)

## De kaart genereren

1. Open je project en kies "Map" in de zijbalk.
2. Druk op "Kaart genereren". dembrane leest elk gesprek dat een transcript heeft.
3. Je kunt de pagina verlaten terwijl het loopt. De zijbalk toont "Klaar" als de kaart af is.

Elk project heeft één kaart. Komen er nieuwe gesprekken binnen, druk dan op "Opnieuw genereren"
voor een nieuwe kaart. Mislukt dat, dan blijft de vorige kaart intact. Er wordt ook vanzelf een
kaart gegenereerd als je het resultaat "Map" aanzet in [Presenteren](./present-results.nl-NL.md) voordat
je er hier een maakt.

Een kaart genereren en claims factchecken vraagt de rol "Beheerder", "Lid" of "Extern". Iedereen in
de werkruimte behalve "Facturering" kan een gegenereerde kaart bekijken.

## Clusters, bomen en citaten lezen

Elk punt op de kaart staat voor één argument: een korte uitspraak, onderbouwd met een tot vijf
letterlijke citaten. De kop toont het totaal (bijvoorbeeld "42 argumenten uit 12 gesprekken").

- Klik op een punt om "Spotlight" te openen. Dat toont het argument, de "Citaten" en de
  "Verbanden". Klik op een citaat om het brongesprek in zijn volledige context te openen.
- Wissel tussen "Clusterkaart" en "Argumentenboom", of toon beide "Naast elkaar".
- Gebruik "Kleur knooppunten op basis van" om punten te kleuren per gesprek (standaard), tag,
  lading ("Positief", "Negatief", "Neutraal" of "Niet beoordeeld") of feitelijke status.
- Gebruik "Filter" om de kaart te beperken tot bepaalde tags of gesprekken.
- Houd de muis boven een groep van drie of meer punten tot de cirkel sluit om een cluster te
  bewaren. Een taalmodel geeft het cluster een naam, en bewaarde clusters verschijnen ook op het
  [zaalscherm en de openbare pagina](./present-results.nl-NL.md).

## Feitelijke claims controleren

dembrane maakt onderscheid tussen twee soorten uitspraken:

- Een claim: een uitspraak over de wereld die bewijs kan ondersteunen of weerspreken.
- Een "Mening": een voorkeur, een waardeoordeel of een persoonlijke ervaring.

Druk bij een claim op "Deze bewering factchecken" in "Spotlight". Een taalmodel zoekt op het web en
deelt de claim in als "Waarschijnlijk waar", "Waarschijnlijk onwaar", "Omstreden" of "Niet
doorslaggevend", met een korte onderbouwing en links naar de gebruikte bronnen. Lees de bronnen
altijd zelf voordat je op een uitkomst vertrouwt. Meningen kun je niet factchecken.

## Een argument bewerken of intrekken

De pagina "Map" kun je alleen lezen. Wil je een argument anders verwoorden of intrekken, open dan
"Presenteren", ga naar "Resultaten nakijken" en open het tabblad "Argumenten". Elke bewerking of
intrekking daar werkt ook de kaart bij.

Spanningen tussen standpunten worden niet op de pagina "Map" getekend. Die zie je onder het
resultaat "Spanningen" in [Presenteren](./present-results.nl-NL.md).

## Gerelateerd

- [Naslag Argumentenkaart](../../features/argument-map.nl-NL.md): de volledige naslag over weergaven, kleuren en factchecken.
- [Live resultaten aan een zaal presenteren](./present-results.nl-NL.md): toon de Map en Spanningen live, of bewerk bevindingen onder "Resultaten nakijken".
- [Naslag Analyse](../../features/analysis.nl-NL.md): bekijk elk argument met zijn bewijs en bewerkgeschiedenis.
- [Vragen stellen over je gesprekken](./chat-and-ask.nl-NL.md): bevraag transcripten direct in de chat.
- [Hoe taalmodellen werken in dembrane](../../explanation/how-language-models-work.nl-NL.md): hoe dembrane argumenten verankert in citaten van deelnemers.
