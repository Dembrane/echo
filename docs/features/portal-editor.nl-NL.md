---
title: De portaalbewerker
description: Elke instelling die een host heeft voor het deelnemersportaal, pagina voor pagina. Welkom, Privacy, Over, Verkennen, Verifiëren en Afronden, met een live voorvertoning van elk.
audience: host
generated_by: docs generator
source_hash: sha256:c689d10e85d53b294013e7313420d50934d23c9bd31f5bbd97af7801dec21164
---

# De portaalbewerker

De portaalbewerker bepaalt wat deelnemers zien en hoe er met hun woorden wordt omgegaan. Open
"Portaalbewerker" in de zijbalk van het project. Die heeft een eigen menu met één pagina voor elk
deel van de portal, in de volgorde waarin deelnemers ze tegenkomen: "Welkom", "Privacy", "Over",
"Verkennen", "Verifiëren" en "Afronden".

Elke pagina toont de opties als rijen, één tegelijk open. Een gesloten rij toont de huidige waarde
op één regel. "Volgende" en "Terug" lopen erdoor, en klikken op een rij opent die. Opties die
alleen tellen als een andere aan staat (het label van het naamveld, de eigen titelprompt, de eigen
antwoordprompt) verschijnen alleen dan.

Wijzigingen worden automatisch opgeslagen, een seconde nadat je stopt met typen. Waarnemers kunnen
kijken maar niets wijzigen.

Naast de opties toont een telefoon het deelnemersscherm dat de open optie verandert, met je
wijzigingen al voordat ze zijn opgeslagen, en omlijnt het deel dat verandert. Kies boven de
telefoon een ander scherm van de pagina. Op een telefoon opent "Voorvertoning" het onder de
opties. Antwoorden van Verkennen en concepten van Verifiëren in de voorvertoning zijn verzonnen
voorbeelden, en zo gemarkeerd.

De kernbegrippen van het project stel je in bij "[Projectbriefing](./project-brief.nl-NL.md)", naast de
naam, het doel en de context. De pagina Verifiëren toont ze alleen ter inzage.

De QR-code en de link staan niet in de bewerker. Die staan op het "Overzicht" van het project, op
de kaart "Doe mee". Zie [opnemen](./recording.nl-NL.md).

## "Welkom"

| Instelling | Wat het doet |
|---|---|
| "Taal" | De taal waarin de portal opent, de hint voor de transcriptie, en de taal van samenvattingen. De lijst heeft Engels, Nederlands, Duits, Spaans, Frans, Italiaans, Oekraïens en Tsjechisch. |
| "Paginatitel" | De kop op het opnamescherm. |
| "Pagina-inhoud" | Onder de titel op het opnamescherm, na de kaarten. Neemt opgemaakte tekst. |
| "Uitlegkaarten" | Welke kaarten deelnemers doorlopen voordat ze beginnen: geen (de standaard, alleen de privacykaart), "Basis" of "Geavanceerd". |

## "Privacy"

"Rechtsgrondslag" bepaalt welke privacykaart deelnemers krijgen (zie hieronder). "Transcripten
anoniem maken" (bèta) vervangt persoonsgegevens in nieuwe transcripten door plaatshouders. Het zet
voor die gesprekken ook audio afspelen, audio downloaden en opnieuw transcriberen uit. Lees
[transcriptie](./transcription.nl-NL.md) voordat je het aanzet. Zolang het open staat, toont de
voorvertoning een verzonnen fragment, voor en na.

## "Over"

| Instelling | Wat het doet |
|---|---|
| "Vraag om naam?" | Voegt een naamveld toe aan het startscherm. Deelnemers zien het als "Sessienaam" en moeten het invullen. Aan bij een nieuw project. |
| "Waar het naamveld om vraagt" | Het label boven dat veld, bijvoorbeeld "Naam of nummer van je tafel". Zichtbaar zolang "Vraag om naam?" aan staat. |
| "Tags" | Labels die een deelnemer op het startscherm kan kiezen. Je kunt ze ook later toekennen, de lijst met gesprekken erop filteren en de monitor ermee groeperen. Sleep tags om de volgorde te veranderen. |
| "Automatisch titels genereren" (bèta) | Geeft elk gesprek na het samenvatten een korte titel over het onderwerp. De titel beschrijft wat er besproken werd, niet wie meedeed. De eigen naam van de deelnemer wordt apart bewaard. Staat dit aan, dan krijgt een gesprek ook tot drie van de bestaande tags van het project. |
| "Aangepaste titelprompt" | Stuurt die titels. Zichtbaar zolang "Automatisch titels genereren" aan staat. |
| "Vraag om e-mail?" | Voegt een aanmelding met e-mail toe aan de bedankpagina. |

Een tag verwijderen haalt hem ook weg bij de gesprekken die hem hebben.

### Tagcategorieën

Zet "Tags in categorieën groeperen" aan als je tags verschillende vragen beantwoorden, zoals
leeftijdsgroep, geslacht en niveau. Deelnemers krijgen dan één lijst per categorie, in jouw
volgorde, en kunnen in elke lijst meer dan één tag kiezen. Tags zonder categorie staan
onderaan, onder "Tags". Een categorie zonder tags blijft verborgen.

Je kunt categorieën toevoegen, hernoemen, van volgorde veranderen en verwijderen, en een tag
verplaatsen via het menu op de tag. Verwijder je een categorie, dan blijven de tags bestaan:
ze gaan naar "Zonder categorie". Zet je de instelling uit, dan komt de ene lijst terug. Je
categorieën blijven bewaard voor de volgende keer, en gesprekken houden hun tags.

Filters en tagkeuzes groeperen ook per categorie. Chat, Verkennen, rapporten en automatisch
gegenereerde titels lezen elke tag met zijn categorie, bijvoorbeeld "Leeftijdsgroep: 30 tot 50".

## Rechtsgrondslag

"Rechtsgrondslag" bepaalt op welke AVG-grondslag persoonsgegevens voor het project worden verwerkt.
Het verandert de privacykaart die deelnemers zien voordat ze opnemen.

| Optie | Wat het betekent |
|---|---|
| "Door client beheerd" | Je organisatie is verantwoordelijk voor hoe de gegevens worden gebruikt, en dembrane verwerkt ze namens jou. De privacykaart zegt dat en heeft één knop. Dit geldt als er niets anders is ingesteld. |
| "Toestemming" | Deelnemers moeten "Ik geef toestemming voor het opnemen en verwerken van mijn gesprek." aanvinken voordat ze verder kunnen, en krijgen een link naar je privacybeleid. Je moet "URL van het privacybeleid" invullen, anders kan de optie niet worden opgeslagen. |
| "dembrane events" | dembrane zelf neemt het gesprek op en analyseert het, op basis van gerechtvaardigd belang. Alleen beschikbaar voor accounts met een e-mailadres op dembrane.com. |

Hoe het wordt ingesteld:

- Alleen werkruimtebeheerders en eigenaren kunnen het wijzigen.
- Een werkruimte heeft een standaard, in de werkruimte-instellingen. Een project volgt die
  standaard tot je "Overschrijven voor dit project" kiest. "Overschrijving verwijderen" gaat terug
  naar de standaard.
- Een label toont waar de huidige waarde vandaan komt: "Overschreven voor dit project",
  "Werkruimtestandaard", "Accountstandaard" of "Geen standaard ingesteld (door client beheerd
  geldt)".

> [!IMPORTANT]
> Wijzig deze instelling alleen in overleg met de persoon die in je organisatie verantwoordelijk
> is voor gegevensbescherming. De bewerker toont dezelfde waarschuwing.

## "Verkennen"

"Verkennen" (bèta) laat deelnemers tijdens hun gesprek om een antwoord van een taalmodel vragen.
Zet "Verkennen inschakelen" aan en kies een "Modus": "Eén vraag", "Ideeën brainstormen" of
"Aangepast". "Aangepast" voegt een "Antwoordprompt" toe waarin je beschrijft wat voor antwoord je
wilt. "Kruisbestuiving" laat Verkennen meenemen wat andere groepen in het project zeiden. Het staat
standaard aan. Zet het uit om elk antwoord bij het eigen gesprek van de deelnemer te houden.

Gebruik "Probeer het" ("Over Probeer het") om Verkennen direct in de bewerker te testen op een
voorbeeldgesprek.

## "Verifiëren"

"Verifiëren" (bèta) laat deelnemers een resultaat goedkeuren dat hun bijdrage concreet maakt. Zet
"Verifiëren inschakelen" aan en dan:

- vink de "Onderwerpen voor Verifiëren" aan die deelnemers mogen gebruiken. Er moet er minstens één
  geselecteerd blijven.
- gebruik onder "Eigen onderwerpen" de knop "Onderwerp toevoegen" voor een eigen onderwerp, met een
  label, een prompt en een emoji.
- zet "Gebruikers herinneren om te verifiëren voordat ze klaar zijn" aan, zodat deelnemers die nog
  niet hebben geverifieerd bij het afronden de vraag krijgen om te verifiëren of over te slaan.

Gebruik "Probeer het" ("Over Probeer het") om Verifiëren direct in de bewerker te testen op een
voorbeeldgesprek.

"Kernbegrippen" toont de kernbegrippen van het project, waarmee de concepten worden gespeld, met
een link naar "[Projectbriefing](./project-brief.nl-NL.md)" waar je ze wijzigt.

Beide functies worden voor een deelnemer beschikbaar na 60 seconden opnemen.

## "Afronden"

| Instelling | Waar deelnemers het zien |
|---|---|
| "Inhoud bedankpagina" | Nadat ze afronden |
| "Rapportmeldingen" | Eén schakelaar, "Rapportmeldingen inschakelen". Die verschijnt alleen als "Vraag om e-mail?" aan staat. Staat hij aan, dan vertelt de bedankpagina deelnemers dat ze alleen een bericht krijgen als je een rapport maakt. |
| "dembrane event-uitnodiging" | Een kaart aan het eind van de bedankpagina die deelnemers uitnodigt om zelf een event met dembrane te organiseren. De schakelaar "Toon de uitnodiging" staat standaard aan. |

"Pagina-inhoud" en "Inhoud bedankpagina" nemen opgemaakte tekst. In de bedanktekst kun je
`{{CONVERSATION_ID}}` en `{{PROJECT_ID}}` schrijven. Die worden vervangen door de echte waarden,
bijvoorbeeld in een link naar een vervolgenquête.

Op het gratis abonnement kun je de uitnodiging niet uitzetten. Bij de schakelaar staat "Uitzetten
kan met een betaald plan."

## Gerelateerd

- [Het deelnemersportaal](./portal-and-participant-experience.nl-NL.md): hoe elke instelling eruitziet
  voor een deelnemer.
- [Opnemen](./recording.nl-NL.md): de QR-code, de link en de hostgids.
- [Transcriptie](./transcription.nl-NL.md): taal, kernbegrippen en anonimiseren in detail.
- [Projectbriefing](./project-brief.nl-NL.md): kernbegrippen, projectcontext, doel en methodologie.
- [Projecten](./projects.nl-NL.md): de instellingen die niet in de portaalbewerker staan.
- [Data-eigendom en compliance](./data-ownership-and-compliance.nl-NL.md): de achtergrond van de
  rechtsgrondslag.
- [De portaalbewerker voor hosts](../users/host/portal-editor.nl-NL.md): een rondleiding door de
  bewerker.
