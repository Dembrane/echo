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

- Iemand die een app kan registreren in Microsoft Entra, en iemand die een DNS-record kan
  toevoegen voor je e-maildomein.
- De rol van eigenaar of beheerder van je organisatie in dembrane.

## Wat dembrane leest en wat het bewaart

Als iemand inlogt, vraagt dembrane Microsoft wie dat is, en niets anders. Tijdens het
instellen vraagt het Microsoft ook bij welke tenant je domein hoort, en controleert het of je
client-id en geheim werken.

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

## Instellen

Open in dembrane de instellingen van je organisatie, kies "Beveiliging en privacy" en open
"Inloggen" in het menu. Kies "Inloggen met Microsoft instellen". Het instellen heeft een eigen
pagina met vier stappen. Je kunt weggaan en terugkomen met "Verder met instellen".

"Instellen stoppen" verwijdert het domein en de app-gegevens die je invulde, en beëindigt een
instellingslink.

## 1. E-maildomein

1. Vul je domein in, zoals `example.org`, en kies "Domein toevoegen".
2. dembrane vraagt Microsoft welke tenant bij het domein hoort. Vergelijk die met "Tenant-id"
   op de pagina "Overzicht" van Microsoft Entra ID en kies nog eens "Domein toevoegen". Heeft
   Microsoft geen organisatie voor het domein, vul dan zelf de "Map-id (tenant-id)" in.
3. Voeg het getoonde TXT-record toe aan de DNS van je domein. De naam is `_dembrane.` gevolgd
   door je domein, en de waarde begint met `dembrane-verification=`.

dembrane zoekt 7 dagen lang elke 15 minuten naar het record en stuurt een melding in je inbox
als het gevonden is. "DNS-record controleren" kijkt meteen, en start na 7 dagen de controles
opnieuw. Je kunt ondertussen verder met stap 2.

Een domein hoort in dembrane bij één organisatie. Openbare e-maildiensten kun je niet
toevoegen. Subdomeinen tellen apart: voeg elk domein toe dat mensen gebruiken.

## 2. App in Microsoft Entra

Je Microsoft Entra-beheerder registreert een app voor dembrane. De gegevens komen op twee
manieren in dembrane:

- "Instellingslink maken": stuur de link naar je Entra-beheerder. Die heeft geen
  dembrane-account nodig. De link toont de stappen hieronder, je omleidings-URI en je
  tenant-id, en vraagt om de client-id, het clientgeheim en de verloopdatum. Hij werkt één
  keer, 7 dagen lang, en wordt je één keer getoond. Je krijgt een melding als hij gebruikt is.
  "Link intrekken" beëindigt hem.
- "Zelf de gegevens invullen": registreer de app, vul daarna de "Toepassings-id (client-id)",
  de "Waarde van het clientgeheim" en de "Verloopdatum van het geheim" in en kies "Opslaan".

Bij het opslaan controleert dembrane de client-id en het geheim bij Microsoft.

In het Microsoft Entra-beheercentrum:

1. Open "App-registraties" en kies "Nieuwe registratie".
2. Geef een naam die mensen herkennen, zoals "dembrane".
3. Kies onder "Ondersteunde accounttypen" alleen de accounts in deze organisatiemap (één
   tenant).
4. Kies onder "Omleidings-URI" het platform "Web" en plak de omleidings-URI uit dembrane. Kies
   "Registreren".
5. Controleer op "Overzicht" dat de "Map-id (tenant-id)" overeenkomt met die van stap 1, en
   kopieer de "Toepassings-id (client-id)".
6. Open "Certificaten en geheimen", kies "Nieuw clientgeheim", kies hoe lang het geldig is en
   kopieer meteen de "Waarde". Microsoft toont die één keer. De "Geheime id" is niet de waarde.
7. Open "Tokenconfiguratie", kies "Optionele claim toevoegen", tokentype "Id", en voeg `email`
   en `auth_time` toe.
8. Open "API-machtigingen". Verwijder de standaardmachtiging `User.Read`. Voeg de
   gedelegeerde machtigingen `openid`, `profile` en `email` toe en verleen daarna
   beheerderstoestemming voor je organisatie.

Iedereen heeft een waarde nodig in het veld "E-mail" van zijn of haar gebruiker in Microsoft
Entra. Een gebruiker die alleen in de cloud bestaat en geen postvak heeft, heeft die soms niet.

### Optioneel: kies wie mag inloggen

Open onder "Bedrijfstoepassingen" dezelfde app. Zet bij "Eigenschappen" de instelling
"Toewijzing vereist?" op "Ja" en voeg daarna mensen of groepen toe onder "Gebruikers en
groepen". Alle anderen weigert Microsoft.

Tweestapsverificatie gebeurt in Microsoft, volgens jullie eigen beleid. dembrane vraagt bij het
inloggen met Microsoft niet om een eigen tweestapscode. Als een organisatie
[tweestapsverificatie verplicht](./require-two-step-sign-in.nl-NL.md) en de login niet telt,
vraagt dembrane erom voordat die organisatie opengaat.

## 3. Zelf testen

Kies "Inloggen testen" en log bij Microsoft in met een account waarvan het e-mailadres op een
geverifieerd domein staat. De test verandert geen account en je blijft ingelogd zoals je was.

## 4. Afronden

Kies "Instellen afronden". Mensen op je domein kunnen nu Microsoft gebruiken, naast hun
wachtwoord.

## Verplicht het

Microsoft verplichten hoort bij [tweestapsverificatie](./require-two-step-sign-in.nl-NL.md): zet
op de pagina "Inloggen" "Tweestapsverificatie is verplicht" aan en kies onder "Hoe leden eraan
voldoen" voor "Alleen Microsoft".

Dat kan zodra een domein geverifieerd is, je eigen test is geslaagd sinds de laatste wijziging
van de koppeling, en "Onze Microsoft vereist tweestapsverificatie, dus elke Microsoft-login
telt" is aangevinkt of je testlogin een tweede stap meldde. dembrane laat eerst zien om hoeveel
accounts het gaat, ook accounts die niet in je organisatie zitten.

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

Een eigenaar die tweestapsverificatie uitzet of geen eigenaar meer is, wordt uitgelogd uit
sessies met een wachtwoord, en de gekoppelde agents verliezen hun toegang.

## Wie kan inloggen

Inloggen met Microsoft werkt voor iemand die al een dembrane-account met hetzelfde e-mailadres
heeft, of een openstaande uitnodiging. Het maakt voor niemand anders een account en voegt
niemand vanzelf toe aan je organisatie: nodig mensen uit zoals je gewend bent.

## Verwijderen of uitzetten

Is inloggen met Microsoft ingesteld, dan staat onderaan de pagina "Inloggen" het deel
"Verwijderen of uitzetten":

- "Verplichting stoppen", zolang het verplicht is en tweestapsverificatie niet. Zolang
  tweestapsverificatie verplicht is, kies je in plaats daarvan "Authenticator-app of Microsoft".
- "Vangnet verwijderen", zolang het verplicht is en het vangnet voor eigenaren aanstaat.
- "Verwijderen" bij elk geverifieerd domein, zolang het verplicht is. Is het niet verplicht, dan
  staat alleen het laatste geverifieerde domein hier en hebben de andere "Verwijderen" onder
  "E-maildomeinen".
- "Koppeling verwijderen".

Zolang Microsoft verplicht is, geldt voor elk hiervan:

- je ziet voor wie het gevolgen heeft;
- je typt het domein dat je verwijdert; bij de andere je geverifieerde domein, of de naam van
  je organisatie als er meer geverifieerd zijn;
- je moet in de afgelopen 10 minuten zijn ingelogd, anders kies je "Opnieuw inloggen";
- alle eigenaren krijgen een e-mail en een melding in hun inbox.

Is het niet verplicht, dan bevestig je het verwijderen van een domein of de koppeling één keer.

Ook een domein toevoegen terwijl Microsoft verplicht is, bevestig je één keer: is het DNS-record
gevonden, dan worden mensen op dat domein uitgelogd en kunnen ze alleen nog met Microsoft
inloggen.

Na het verwijderen van de koppeling moet je elk domein opnieuw verifiëren, met een nieuw
DNS-record.

## Het clientgeheim verloopt

Een clientgeheim heeft een looptijd die je in Microsoft kiest, hoogstens 24 maanden. Is die
voorbij, dan kan niemand met Microsoft inloggen tot je een nieuw geheim toevoegt. Eigenaren en
beheerders krijgen in dembrane een melding 30 dagen vóór de datum die je invulde, en opnieuw
als het is verlopen.

Vervangen: maak in Microsoft een nieuw geheim, kies in dembrane "Gegevens bewerken", plak de
nieuwe waarde met de verloopdatum en kies "Opslaan". Test daarna opnieuw. Een verplichting die
aanstaat, blijft aan. Zolang Microsoft verplicht is, moet je voor "Gegevens bewerken" in de
afgelopen 10 minuten zijn ingelogd.

Verander je de client-id, dan gaat de verplichting uit tot je opnieuw hebt getest. Verander je
de tenant-id, dan moet je ook elk domein opnieuw verifiëren. Zolang Microsoft verplicht is,
bevestig je het opslaan van zo'n wijziging op dezelfde manier als onder
[Verwijderen of uitzetten](#verwijderen-of-uitzetten).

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
