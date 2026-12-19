---
title: De portaalbewerker
description: Welkom, privacy, afspeellijst en instellingen voor het oorspronkelijke portaal.
audience: host
generated_by: docs generator
source_hash: sha256:93dc0747aa1a153a6e189b00408dc584255741ab79dfd50ed206ce34d8d92750
---

# De portaalbewerker

Open "Portaalbewerker" in je project. Het voorbeeld toont het scherm bij de
instelling die je aanpast. Waarnemers kunnen instellingen alleen bekijken. Zet
kernbegrippen in de [projectbriefing](./project-brief.nl-NL.md). De QR-code staat bij "Overzicht".

## Afspeellijst

Nieuwe projecten gebruiken [een afspeellijst](../users/host/portal-walkthrough.nl-NL.md).
Stel hier de titel in. Kies "Stap toevoegen" voor een vraag, achtergrondgegevens of Verkennen.

| Stap | Wat je kunt aanpassen |
|---|---|
| Vraag van de host | Voeg tekst, een afbeelding met beschrijving of beide toe. Zet "Dit antwoord verifiëren" aan om deelnemers het antwoord aan het einde te laten controleren. |
| Achtergrondgegevens | Geef de velden een naam en kies of deelnemers de antwoorden controleren. |
| Verkennen | Kies een aantal kaarten, minuten vanaf de start van de opname of de stap, of een eindtijd. Stel één instructie in of pas een enkele ronde aan. Kruisbestuiving bepaalt of andere gesprekken meetellen. |
| Verifiëren | Kies de kaarten en de volgorde, inclusief gekoppelde antwoorden. Kies welke soorten popcorns je zoekt. |
| Overzicht | Stel het bedankje, de optie voor een volgende opname, de QR-code en de uitnodiging voor een evenement in. Goedgekeurde punten verschijnen vanzelf. |
| Kaart | Zet Verifiëren en Popcorns aan. Kies of deelnemers de kaart zien en of die ook punten uit andere gesprekken bevat. |
| Een dembrane-portaal maken | Bied aan om een project te starten vanuit goedgekeurde kaarten. Dit staat standaard uit. |

Bestaande projecten houden de oorspronkelijke opnamepagina totdat een host de upgrade
bevestigt. De aparte instellingen voor Verkennen bij "Gesprekskaarten" en de pagina’s
"Verifiëren" en "Afronden" hieronder gelden voor het oorspronkelijke portaal.

## "Welkom"

| Instelling | Wat het doet |
|---|---|
| "Taal" | De taal waarin de portal opent, de hint voor de transcriptie, en de taal van samenvattingen. De lijst heeft Engels, Nederlands, Duits, Spaans, Frans, Italiaans, Oekraïens en Tsjechisch. |
| "Paginatitel" | In het oorspronkelijke portaal de kop boven de opname. Bewerk de tekst eronder bij "Gesprekskaarten". |
| "Uitlegkaarten" | Welke kaarten deelnemers doorlopen voordat ze beginnen: geen (de standaard, alleen de privacykaart), "Basis" of "Geavanceerd". |

## "Privacy"

"Rechtsgrondslag" bepaalt de privacykaart. De incognitomodus staat bij nieuwe projecten
standaard aan. Herkende persoonsgegevens worden gepseudonimiseerd. Mensen kunnen herkenbaar
blijven door de context. Je kunt deze audio niet afspelen, downloaden of opnieuw transcriberen.
Lees meer over [transcriptie](./transcription.nl-NL.md).

## Namen en tags bij "Welkom"

| Instelling | Wat het doet |
|---|---|
| "Vraag om naam?" | Voegt een naamveld toe aan het startscherm. Deelnemers zien het als "Sessienaam" en moeten het invullen. Aan bij een nieuw project. |
| "Waar het naamveld om vraagt" | Het label boven dat veld, bijvoorbeeld "Naam of nummer van je tafel". Zichtbaar zolang "Vraag om naam?" aan staat. |
| "Tags" | Labels die een deelnemer op het startscherm kan kiezen. Je kunt ze ook later toekennen, de lijst met gesprekken erop filteren en de monitor ermee groeperen. Sleep tags om de volgorde te veranderen. |
| "Automatisch titels genereren" (bèta) | Geeft elk gesprek na het samenvatten een korte titel over het onderwerp. De titel beschrijft wat er besproken werd, niet wie meedeed. De eigen naam van de deelnemer wordt apart bewaard. Staat dit aan, dan krijgt een gesprek ook tot drie van de bestaande tags van het project. |
| "Aangepaste titelprompt" | Stuurt die titels. Zichtbaar zolang "Automatisch titels genereren" aan staat. |
| "Vraag om e-mail?" | Voegt een aanmelding met e-mail toe aan de bedankpagina. |

Een tag verwijderen haalt hem ook weg bij de gesprekken die hem hebben.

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
