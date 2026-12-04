---
title: Inloggen met Microsoft
description: Laat de mensen in je organisatie bij dembrane inloggen met hun werkaccount uit Microsoft Entra ID, en verplicht dat voor je e-maildomeinen.
audience: host
---

# Inloggen met Microsoft

Je organisatie kan haar eigen Microsoft Entra ID-tenant aan dembrane koppelen. Mensen loggen
dan in met "Inloggen met Microsoft" en hun werkaccount. Je kunt dit ook verplichten voor je
e-maildomeinen.

Je hebt twee dingen nodig:

- Iemand die een app kan registreren in je Microsoft Entra-tenant en een record kan toevoegen
  aan de DNS van je domein.
- De rol van eigenaar of beheerder van je organisatie in dembrane.

## Wat dembrane leest en wat het bewaart

dembrane vraagt Microsoft wie er inlogt, en niets anders.

- Het vraagt de scopes `openid`, `profile` en `email`.
- Het leest deze claims uit het ID-token: `oid`, `tid`, `email`, `preferred_username`, `name`
  en `nonce`. Het controleert ook de uitgever, de ontvanger en de vervaldatum van het token.
- Er is geen aanroep van Microsoft Graph en geen SCIM-provisioning.
- Er worden geen tokens bewaard: niet het ID-token, geen toegangstoken en geen
  vernieuwingstoken.

dembrane bewaart je tenant-id, je client-id, het clientgeheim (versleuteld, nooit meer
zichtbaar), de verloopdatum die je invult en, voor iedereen die zo inlogt, de combinatie van
tenant-id en object-ID die het Microsoft-account aanwijst.

`preferred_username` wordt alleen gebruikt als het token geen claim `email` heeft en de
gebruikersnaam een adres op een van je geverifieerde domeinen is.

## 1. Registreer een app in Microsoft Entra

Open in dembrane de instellingen van je organisatie, kies "Beveiliging en privacy" en open het
tabblad "Inloggen". Kopieer onder "Inloggen met Microsoft" de "Omleidings-URI".

In het Microsoft Entra-beheercentrum:

1. Open "App-registraties" en kies "Nieuwe registratie".
2. Geef een naam die mensen herkennen, zoals "dembrane".
3. Kies onder "Ondersteunde accounttypen" alleen de accounts in deze organisatiemap (één
   tenant).
4. Kies onder "Omleidings-URI" het platform "Web" en plak de omleidings-URI uit dembrane. Kies
   "Registreren".
5. Kopieer op "Overzicht" de "Toepassings-id (client-id)" en de "Map-id (tenant-id)".
6. Open "Certificaten en geheimen", kies "Nieuw clientgeheim", kies hoe lang het geldig is en
   kopieer meteen de "Waarde". Microsoft toont die één keer. De "Geheime id" is niet de waarde.
7. Open "Tokenconfiguratie", kies "Optionele claim toevoegen", tokentype "Id", en voeg `email`
   toe.
8. Open "API-machtigingen". Verwijder de standaardmachtiging `User.Read`. Voeg de
   gedelegeerde machtigingen `openid`, `profile` en `email` toe en verleen daarna
   beheerderstoestemming voor je organisatie.

Iedereen heeft een waarde nodig in het veld "E-mail" van zijn of haar gebruiker in Microsoft
Entra. Een gebruiker die alleen in de cloud bestaat en geen postvak heeft, heeft die soms niet.

### Optioneel: kies wie mag inloggen

Open onder "Bedrijfstoepassingen" dezelfde app. Zet bij "Eigenschappen" de instelling
"Toewijzing vereist?" op "Ja" en voeg daarna mensen of groepen toe onder "Gebruikers en
groepen". Alle anderen weigert Microsoft.

Tweestapsverificatie gebeurt in Microsoft, volgens jullie eigen beleid. dembrane vraagt na het
inloggen met Microsoft niet om een eigen tweestapscode.

## 2. Koppel het in dembrane

1. Vul op het tabblad "Inloggen" de "Map-id (tenant-id)", de "Toepassings-id (client-id)",
   de "Waarde van het clientgeheim" en de "Verloopdatum van het geheim" in. Kies "Opslaan".
2. Vul onder "E-maildomeinen" je domein in, zoals `example.org`, en kies "Domein toevoegen".
3. Voeg het getoonde TXT-record toe aan de DNS van je domein. De naam is `_dembrane.` gevolgd
   door je domein, en de waarde begint met `dembrane-verification=`. Kies "DNS-record
   controleren". Een DNS-wijziging kan tot een uur duren.
4. Kies "Inloggen testen" en log bij Microsoft in met een account waarvan het e-mailadres op
   een geverifieerd domein staat. De test verandert geen account en je blijft ingelogd zoals je
   was.

Een domein hoort in dembrane bij één organisatie. Openbare e-maildiensten kun je niet
toevoegen. Subdomeinen tellen apart: voeg elk domein toe dat mensen gebruiken.

## Wie kan inloggen

Inloggen met Microsoft werkt voor iemand die al een dembrane-account met hetzelfde e-mailadres
heeft, of een openstaande uitnodiging. Het maakt voor niemand anders een account en voegt
niemand vanzelf toe aan je organisatie: nodig mensen uit zoals je gewend bent.

## 3. Inloggen met Microsoft verplichten (optioneel)

Kies "Inloggen met Microsoft verplichten". Dat kan zodra een domein geverifieerd is en je eigen
test is geslaagd sinds de laatste wijziging van de koppeling. dembrane laat eerst zien om
hoeveel accounts het gaat, ook accounts die niet in je organisatie zitten.

Vanaf dan, voor elk adres op je geverifieerde domeinen:

- wachtwoorden, codes per e-mail, nieuwe registraties, wachtwoordherstel en inloggen met Google
  worden geweigerd.

Zet je de verplichting aan, dan worden die accounts overal uitgelogd waar ze niet met
Microsoft inlogden, ook jij als je met een wachtwoord inlogde. Agents die aan die accounts
gekoppeld zijn, verliezen hun toegang. Hetzelfde gebeurt met de accounts op een domein dat je
verifieert terwijl de verplichting aanstaat, en met eigenaren als je hun vangnet verwijdert.
Eigenaren die onder [het vangnet](#het-vangnet-voor-eigenaren) vallen, blijven ingelogd.

> [!IMPORTANT]
> De mobiele app van dembrane logt in met een wachtwoord. Mensen op een domein waarvoor
> Microsoft verplicht is, kunnen niet inloggen in de mobiele app.

### Het vangnet voor eigenaren

Zolang "Eigenaren met tweestapsverificatie kunnen hun wachtwoord blijven gebruiken" aanstaat,
kan een eigenaar van je organisatie met tweestapsverificatie nog inloggen met wachtwoord en
code, en dat wachtwoord herstellen. Op de inlogpagina vult die persoon het adres in en kiest
daarna "Eigenaar van de organisatie? Gebruik je wachtwoord". Codes per e-mail horen nooit bij
dit vangnet.

Zorg dat minstens één eigenaar tweestapsverificatie aan heeft voordat je Microsoft verplicht.
Zet je het vangnet uit en werkt de Microsoft-instelling niet meer, dan kan alleen
dembrane support de verplichting voor je uitzetten.

Alle eigenaren krijgen in dembrane een melding als de verplichting of het vangnet wordt
uitgezet. Een eigenaar die tweestapsverificatie uitzet of geen eigenaar meer is, wordt
uitgelogd uit sessies met een wachtwoord, en de gekoppelde agents verliezen hun toegang.

## Het clientgeheim verloopt

Een clientgeheim heeft een looptijd die je in Microsoft kiest, hoogstens 24 maanden. Is die
voorbij, dan kan niemand met Microsoft inloggen tot je een nieuw geheim toevoegt. Eigenaren en
beheerders krijgen in dembrane een melding 30 dagen vóór de datum die je invulde, en opnieuw
als het is verlopen.

Vervangen: maak in Microsoft een nieuw geheim, kies in dembrane "Gegevens bewerken", plak de
nieuwe waarde met de verloopdatum en kies "Opslaan". Test daarna opnieuw. Een verplichting die
aanstaat, blijft aan.

Verander je de client-id, dan gaat de verplichting uit tot je opnieuw hebt getest. Verander je
de tenant-id, dan moet je ook elk domein opnieuw verifiëren, met een nieuw DNS-record. Hetzelfde
geldt als je de koppeling verwijdert.

Uitloggen bij dembrane logt je niet uit bij Microsoft.

## Als inloggen niet lukt

| Wat de inlogpagina zegt | Wat je doet |
|---|---|
| Het account is van een andere organisatie of is een persoonlijk account | Log in met het werkaccount van de gekoppelde tenant. |
| Er is geen dembrane-account of uitnodiging | Nodig het adres uit voor je organisatie of een werkruimte. |
| Het e-maildomein is niet ingesteld | Verifieer dat domein onder "E-maildomeinen". |
| Microsoft heeft je e-mailadres niet gedeeld | Vul in Microsoft Entra het veld "E-mail" van de gebruiker in. |
| Je hebt in Microsoft geen toegang gekregen | Wijs de persoon toe onder "Bedrijfstoepassingen", "Gebruikers en groepen". |
| Je IT-beheerder moet dembrane nog goedkeuren | Verleen beheerderstoestemming onder "API-machtigingen". |
| Inloggen met Microsoft is niet goed ingesteld | Controleer de client-id, de waarde van het geheim en de omleidings-URI, en test opnieuw. |
| Het inloggen met Microsoft is verlopen | Voeg een nieuw clientgeheim toe. |
| Het inloggen duurde te lang of was al gebruikt | Begin opnieuw en rond het binnen vijf minuten af bij Microsoft. |
