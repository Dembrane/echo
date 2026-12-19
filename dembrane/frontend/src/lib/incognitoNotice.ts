// The text added to the privacy card, in the same languages as the rest of the card.
// Record both the base wording and this addendum when a participant reads them.
export const INCOGNITO_NOTICE_VERSION = "incognito-2";

const notice: Record<string, string> = {
	"cs-CZ":
		"Režim inkognito nahrazuje v přepisu rozpoznané osobní údaje. V aplikaci dembrane si nahrávku nemůže nikdo přehrát. Podle toho, co říkáte, nebo podle zadaného jména vás však někdo může poznat.",
	"de-DE":
		"Im Inkognitomodus werden erkannte persönliche Angaben im Transkript ersetzt. Niemand kann die Aufnahme in dembrane abspielen. An Ihren Aussagen oder dem eingegebenen Namen könnten Sie dennoch erkannt werden.",
	"en-US":
		"Incognito mode replaces detected personal details in the transcript. No one can listen back to the recording in dembrane. Someone could still recognise you from what you say or the name you enter.",
	"es-ES":
		"El modo incógnito sustituye los datos personales detectados en la transcripción. Nadie puede volver a escuchar la grabación en dembrane. Aun así, alguien podría reconocerte por lo que dices o por el nombre que escribes.",
	"fr-FR":
		"Le mode incognito remplace les données personnelles détectées dans la transcription. Personne ne peut réécouter l’enregistrement dans dembrane. Vos propos ou le nom que vous saisissez peuvent encore permettre de vous reconnaître.",
	"it-IT":
		"La modalità in incognito sostituisce i dati personali rilevati nella trascrizione. Nessuno può riascoltare la registrazione in dembrane. Qualcuno potrebbe comunque riconoscerti da ciò che dici o dal nome che inserisci.",
	"nl-NL":
		"De incognitomodus vervangt herkende persoonsgegevens in het transcript. Niemand kan de opname terugluisteren in dembrane. Iemand kan je nog steeds herkennen aan wat je zegt of de naam die je invult.",
	"uk-UA":
		"У режимі інкогніто виявлені особисті дані в тексті розмови замінюються. Ніхто не може прослухати запис у dembrane. Вас усе ще можуть упізнати за вашими словами або введеним іменем.",
};

export const incognitoNotice = (locale: string) =>
	notice[locale] ?? notice["en-US"];
