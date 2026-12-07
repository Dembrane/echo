// The recording privacy card, by legal basis and language. Shared by the portal and the
// dashboard's pre-share preview, so the host previews exactly what participants read.

type LegalBasis = ParticipantProject["legal_basis"];

export interface PrivacyCard {
	section: string;
	slides: {
		type?: string;
		title: string;
		content?: string;
		cta?: string;
		extraHelp?: string;
		checkbox?: { label: string; required: boolean };
		link?: { label: string; url: string };
	}[];
}

/** The privacy card's main text and tick box as the portal shows them, for host previews. */
export const privacyCardPreview = (
	lang: string,
	legalBasis: LegalBasis,
	organiserName: string | null,
): { content: string; checkbox: string | null } | null => {
	const slide = getPrivacyCard(lang, legalBasis, null, organiserName)
		?.slides[0];
	return slide?.content
		? { checkbox: slide.checkbox?.label ?? null, content: slide.content }
		: null;
};

export const getPrivacyCard = (
	lang: string,
	legalBasis: LegalBasis = "client-managed",
	privacyPolicyUrl?: string | null,
	organiserName?: string | null,
): PrivacyCard | null => {
	const card =
		legalBasis === "client-managed"
			? getClientManagedPrivacyCard(lang)
			: legalBasis === "dembrane-events"
				? getDembraneEventsPrivacyCard(lang)
				: getConsentPrivacyCard(lang, privacyPolicyUrl, organiserName);
	// Marked so the portal preview (ECHO-1060) can open on it.
	return card
		? {
				...card,
				slides: card.slides.map((slide) => ({ ...slide, type: "privacy" })),
			}
		: null;
};

const getClientManagedPrivacyCard = (lang: string): PrivacyCard | null => {
	const cards: Record<string, PrivacyCard> = {
		"de-DE": {
			section: "Privatsphäre",
			slides: [
				{
					content:
						"Die Organisator*innen sind dafür verantwortlich, wie Ihre Daten in dieser Sitzung verwendet werden, dembrane verarbeitet Ihr Gespräch im Auftrag dieser.",
					cta: "Ich verstehe",
					extraHelp:
						"Aufnahmen werden transkribiert und für Erkenntnisse analysiert. Ihre Daten werden auf gesicherten Servern in Europa gespeichert, nicht zum Trainieren von KI-Modellen verwendet und innerhalb von 30 Tagen nach Projektende gelöscht.\n\nFragen zu Ihrer Privatsphäre? Wenden Sie sich direkt an den Organisator.",
					title: "Verantwortung, Nutzung und Sicherheit.",
				},
			],
		},
		"en-US": {
			section: "Privacy",
			slides: [
				{
					content:
						"The organiser is responsible for how your data is used in this session. dembrane processes your conversation on their behalf.",
					cta: "I understand",
					extraHelp:
						"Recordings are transcribed and analysed for insights. Your data is stored on secured servers in Europe, is not used to train AI models, and is deleted within 30 days after the project has ended.\n\nQuestions about your privacy? Contact the organiser directly.",
					title: "Data controller, usage and security.",
				},
			],
		},
		"es-ES": {
			section: "Privacidad",
			slides: [
				{
					content:
						"El organizador es responsable de cómo se utilizan sus datos en esta sesión. dembrane procesa su conversación en su nombre.",
					cta: "Entiendo",
					extraHelp:
						"Las grabaciones se transcriben y analizan para obtener información. Sus datos se almacenan en servidores seguros en Europa, no se utilizan para entrenar modelos de IA y se eliminan dentro de los 30 días posteriores a la finalización del proyecto.\n\n¿Preguntas sobre su privacidad? Contacte directamente al organizador.",
					title: "Responsable del tratamiento, uso y seguridad.",
				},
			],
		},
		"fr-FR": {
			section: "Confidentialité",
			slides: [
				{
					content:
						"L'organisateur est responsable de la manière dont vos données sont utilisées dans cette session. dembrane traite votre conversation en son nom.",
					cta: "Je comprends",
					extraHelp:
						"Les enregistrements sont transcrits et analysés pour en tirer des enseignements. Vos données sont stockées sur des serveurs sécurisés en Europe, ne sont pas utilisées pour entraîner des modèles d'IA et sont supprimées dans les 30 jours suivant la fin du projet.\n\nDes questions sur votre vie privée ? Contactez directement l'organisateur.",
					title: "Responsable du traitement, utilisation et sécurité.",
				},
			],
		},
		"it-IT": {
			section: "Privacy",
			slides: [
				{
					content:
						"L'organizzatore decide come usare i tuoi dati in questa sessione. dembrane lavora per lui.",
					cta: "Ho capito",
					extraHelp:
						"Trascriviamo e analizziamo le registrazioni per ottenere informazioni utili. I tuoi dati restano su server sicuri in Europa. Non li usiamo per addestrare modelli di IA. Li cancelliamo entro 30 giorni dalla fine del progetto.\n\nHai domande sulla privacy? Scrivi direttamente all'organizzatore.",
					title: "I tuoi dati: chi, come, sicurezza",
				},
			],
		},
		"nl-NL": {
			section: "Privacy",
			slides: [
				{
					content:
						"De organisator is verantwoordelijk voor hoe jouw gegevens worden gebruikt in deze sessie. dembrane verwerkt jouw gesprek namens hen.",
					cta: "Ik begrijp het",
					extraHelp:
						"Opnames worden getranscribeerd en geanalyseerd om inzichten te genereren. Jouw gegevens worden opgeslagen op beveiligde servers in Europa, niet gebruikt om AI-modellen te trainen, en verwijderd binnen 30 dagen na afloop van het project.\n\nVragen over jouw privacy? Neem contact op met de organisator.",
					title: "Gegevensbeheer, gebruik en beveiliging.",
				},
			],
		},
		"uk-UA": {
			section: "Конфіденційність",
			slides: [
				{
					content:
						"Організатор відповідає за те, як використовуються ваші дані в цій сесії. dembrane обробляє вашу розмову від його імені.",
					cta: "Я розумію",
					extraHelp:
						"Записи транскрибуються та аналізуються для отримання висновків. Ваші дані зберігаються на захищених серверах у Європі, не використовуються для навчання моделей ШІ та видаляються протягом 30 днів після завершення проєкту.\n\nПитання щодо вашої конфіденційності? Зверніться безпосередньо до організатора.",
					title: "Контролер даних, використання та безпека.",
				},
			],
		},
	};

	return cards[lang] || cards["en-US"] || null;
};

const getConsentPrivacyCard = (
	lang: string,
	privacyPolicyUrl?: string | null,
	organiserName?: string | null,
): PrivacyCard | null => {
	const policyUrl = privacyPolicyUrl || undefined;
	// no name = keep the generic "the organiser" wording
	const name = organiserName?.trim() || undefined;

	const cards: Record<string, PrivacyCard> = {
		"de-DE": {
			section: "Privatsphäre",
			slides: [
				{
					checkbox: {
						label:
							"Ich stimme zu, dass mein Gespräch aufgezeichnet und verarbeitet wird.",
						required: true,
					},
					content: name
						? `${name} ist dafür verantwortlich, wie Ihre Daten in dieser Sitzung verwendet werden, dembrane verarbeitet Ihr Gespräch im Auftrag dieser.`
						: "Die Organisator*innen sind dafür verantwortlich, wie Ihre Daten in dieser Sitzung verwendet werden, dembrane verarbeitet Ihr Gespräch im Auftrag dieser.",
					cta: "Ich verstehe",
					extraHelp:
						"Aufnahmen werden transkribiert und für Erkenntnisse analysiert. Ihre Daten werden auf gesicherten Servern in Europa gespeichert, nicht zum Trainieren von KI-Modellen verwendet und innerhalb von 30 Tagen nach Projektende gelöscht.\n\nFragen zu Ihrer Privatsphäre? Wenden Sie sich direkt an den Organisator.",
					...(policyUrl
						? {
								link: {
									label: "Datenschutzrichtlinie des Organisators lesen",
									url: policyUrl,
								},
							}
						: {}),
					title: "Verantwortung, Nutzung und Sicherheit.",
				},
			],
		},
		"en-US": {
			section: "Privacy",
			slides: [
				{
					checkbox: {
						label: "I consent to my conversation being recorded and processed.",
						required: true,
					},
					content: name
						? `${name} is responsible for how your data is used in this session. dembrane processes your conversation on their behalf.`
						: "The organiser is responsible for how your data is used in this session. dembrane processes your conversation on their behalf.",
					cta: "I understand",
					extraHelp:
						"Recordings are transcribed and analysed for insights. Your data is stored on secured servers in Europe, is not used to train AI models, and is deleted within 30 days after the project has ended.\n\nQuestions about your privacy? Contact the organiser directly.",
					...(policyUrl
						? {
								link: {
									label: "Read the organiser's privacy policy",
									url: policyUrl,
								},
							}
						: {}),
					title: "Data controller, usage and security.",
				},
			],
		},
		"es-ES": {
			section: "Privacidad",
			slides: [
				{
					checkbox: {
						label:
							"Doy mi consentimiento para que mi conversación sea grabada y procesada.",
						required: true,
					},
					content: name
						? `${name} es responsable de cómo se utilizan sus datos en esta sesión. dembrane procesa su conversación en su nombre.`
						: "El organizador es responsable de cómo se utilizan sus datos en esta sesión. dembrane procesa su conversación en su nombre.",
					cta: "Entiendo",
					extraHelp:
						"Las grabaciones se transcriben y analizan para obtener información. Sus datos se almacenan en servidores seguros en Europa, no se utilizan para entrenar modelos de IA y se eliminan dentro de los 30 días posteriores a la finalización del proyecto.\n\n¿Preguntas sobre su privacidad? Contacte directamente al organizador.",
					...(policyUrl
						? {
								link: {
									label: "Lea la política de privacidad del organizador",
									url: policyUrl,
								},
							}
						: {}),
					title: "Responsable del tratamiento, uso y seguridad.",
				},
			],
		},
		"fr-FR": {
			section: "Confidentialité",
			slides: [
				{
					checkbox: {
						label:
							"Je consens à ce que ma conversation soit enregistrée et traitée.",
						required: true,
					},
					content: name
						? `${name} est responsable de la manière dont vos données sont utilisées dans cette session. dembrane traite votre conversation en son nom.`
						: "L'organisateur est responsable de la manière dont vos données sont utilisées dans cette session. dembrane traite votre conversation en son nom.",
					cta: "Je comprends",
					extraHelp:
						"Les enregistrements sont transcrits et analysés pour en tirer des enseignements. Vos données sont stockées sur des serveurs sécurisés en Europe, ne sont pas utilisées pour entraîner des modèles d'IA et sont supprimées dans les 30 jours suivant la fin du projet.\n\nDes questions sur votre vie privée ? Contactez directement l'organisateur.",
					...(policyUrl
						? {
								link: {
									label:
										"Lire la politique de confidentialité de l'organisateur",
									url: policyUrl,
								},
							}
						: {}),
					title: "Responsable du traitement, utilisation et sécurité.",
				},
			],
		},
		"it-IT": {
			section: "Privacy",
			slides: [
				{
					checkbox: {
						label:
							"Accetto che la mia conversazione sia registrata e trattata.",
						required: true,
					},
					content: name
						? `${name} decide come usare i tuoi dati in questa sessione. dembrane lavora per suo conto.`
						: "L'organizzatore decide come usare i tuoi dati in questa sessione. dembrane lavora per lui.",
					cta: "Ho capito",
					extraHelp:
						"Trascriviamo e analizziamo le registrazioni per ottenere informazioni utili. I tuoi dati restano su server sicuri in Europa. Non li usiamo per addestrare modelli di IA. Li cancelliamo entro 30 giorni dalla fine del progetto.\n\nHai domande sulla privacy? Scrivi direttamente all'organizzatore.",
					...(policyUrl
						? {
								link: {
									label: "Leggi l'informativa sulla privacy dell'organizzatore",
									url: policyUrl,
								},
							}
						: {}),
					title: "I tuoi dati: chi, come, sicurezza",
				},
			],
		},
		"nl-NL": {
			section: "Privacy",
			slides: [
				{
					checkbox: {
						label:
							"Ik geef toestemming voor het opnemen en verwerken van mijn gesprek.",
						required: true,
					},
					content: name
						? `${name} is verantwoordelijk voor hoe jouw gegevens worden gebruikt in deze sessie. dembrane verwerkt jouw gesprek namens hen.`
						: "De organisator is verantwoordelijk voor hoe jouw gegevens worden gebruikt in deze sessie. dembrane verwerkt jouw gesprek namens hen.",
					cta: "Ik begrijp het",
					extraHelp:
						"Opnames worden getranscribeerd en geanalyseerd om inzichten te genereren. Jouw gegevens worden opgeslagen op beveiligde servers in Europa, niet gebruikt om AI-modellen te trainen, en verwijderd binnen 30 dagen na afloop van het project.\n\nVragen over jouw privacy? Neem contact op met de organisator.",
					...(policyUrl
						? {
								link: {
									label: "Lees het privacybeleid van de organisator",
									url: policyUrl,
								},
							}
						: {}),
					title: "Gegevensbeheer, gebruik en beveiliging.",
				},
			],
		},
		"uk-UA": {
			section: "Конфіденційність",
			slides: [
				{
					checkbox: {
						label: "Я даю згоду на запис і обробку моєї розмови.",
						required: true,
					},
					content: name
						? `${name} відповідає за те, як використовуються ваші дані в цій сесії. dembrane обробляє вашу розмову від імені цієї організації.`
						: "Організатор відповідає за те, як використовуються ваші дані в цій сесії. dembrane обробляє вашу розмову від його імені.",
					cta: "Я розумію",
					extraHelp:
						"Записи транскрибуються та аналізуються для отримання висновків. Ваші дані зберігаються на захищених серверах у Європі, не використовуються для навчання моделей ШІ та видаляються протягом 30 днів після завершення проєкту.\n\nПитання щодо вашої конфіденційності? Зверніться безпосередньо до організатора.",
					...(policyUrl
						? {
								link: {
									label:
										"Ознайомтесь з політикою конфіденційності організатора",
									url: policyUrl,
								},
							}
						: {}),
					title: "Контролер даних, використання та безпека.",
				},
			],
		},
	};

	return cards[lang] || cards["en-US"] || null;
};

const getDembraneEventsPrivacyCard = (lang: string): PrivacyCard | null => {
	const dembranePrivacyUrl =
		"https://dembrane.notion.site/Privacy-Statement-Dembrane-1439cd84270580748046cc589861d115";

	const cards: Record<string, PrivacyCard> = {
		"de-DE": {
			section: "Privatsphäre",
			slides: [
				{
					content:
						"dembrane zeichnet dieses Gespräch auf und analysiert es auf Grundlage unseres berechtigten Interesses: Diskussionen genau festzuhalten, zuverlässige Erkenntnisse zu liefern und unsere Plattform weiterzuentwickeln.",
					cta: "Ich verstehe",
					extraHelp:
						"Aufnahmen und Transkripte werden innerhalb von 30 Tagen nach Schließung der Sitzung gelöscht. Daten werden auf gesicherten Servern in Europa gespeichert und nicht zum Trainieren von KI-Modellen verwendet.\n\nFragen oder Einwände? Kontaktieren Sie uns unter info@dembrane.com oder lesen Sie unsere Datenschutzrichtlinie.",
					link: {
						label: "Vollständige Datenschutzrichtlinie lesen",
						url: dembranePrivacyUrl,
					},
					title: "Datenverwendung und Sicherheit",
				},
			],
		},
		"en-US": {
			section: "Privacy",
			slides: [
				{
					content:
						"dembrane records and analyses this conversation based on our legitimate interest: to capture discussions accurately, deliver reliable insights, and develop our platform.",
					cta: "I understand",
					extraHelp:
						"Recordings and transcripts are deleted within 30 days of the session closing. Data is stored on secured servers in Europe and is not used to train AI models.\n\nQuestions or want to object? Contact us at info@dembrane.com or see our privacy policy.",
					link: {
						label: "Read the full privacy policy",
						url: dembranePrivacyUrl,
					},
					title: "Data usage and security",
				},
			],
		},
		"es-ES": {
			section: "Privacidad",
			slides: [
				{
					content:
						"dembrane graba y analiza esta conversación basándose en nuestro interés legítimo: capturar las discusiones con precisión, ofrecer información fiable y desarrollar nuestra plataforma.",
					cta: "Entiendo",
					extraHelp:
						"Las grabaciones y transcripciones se eliminan dentro de los 30 días posteriores al cierre de la sesión. Los datos se almacenan en servidores seguros en Europa y no se utilizan para entrenar modelos de IA.\n\n¿Preguntas o desea objetar? Contáctenos en info@dembrane.com o consulte nuestra política de privacidad.",
					link: {
						label: "Lea la política de privacidad completa",
						url: dembranePrivacyUrl,
					},
					title: "Uso de datos y seguridad",
				},
			],
		},
		"fr-FR": {
			section: "Confidentialité",
			slides: [
				{
					content:
						"dembrane enregistre et analyse cette conversation sur la base de notre intérêt légitime : capturer les discussions avec précision, fournir des informations fiables et développer notre plateforme.",
					cta: "Je comprends",
					extraHelp:
						"Les enregistrements et les transcriptions sont supprimés dans les 30 jours suivant la clôture de la session. Les données sont stockées sur des serveurs sécurisés en Europe et ne sont pas utilisées pour entraîner des modèles d'IA.\n\nDes questions ou souhaitez-vous vous opposer ? Contactez-nous à info@dembrane.com ou consultez notre politique de confidentialité.",
					link: {
						label: "Lire la politique de confidentialité complète",
						url: dembranePrivacyUrl,
					},
					title: "Utilisation des données et sécurité",
				},
			],
		},
		"it-IT": {
			section: "Privacy",
			slides: [
				{
					content:
						"dembrane registra e analizza questa conversazione. Lo facciamo per legittimo interesse: registrare bene le discussioni, dare informazioni affidabili, migliorare la nostra piattaforma.",
					cta: "Ho capito",
					extraHelp:
						"Cancelliamo registrazioni e trascrizioni entro 30 giorni dalla fine della sessione. I dati restano su server sicuri in Europa. Non li usiamo per addestrare modelli di IA.\n\nHai domande o vuoi opporti? Scrivi a info@dembrane.com o leggi l'informativa sulla privacy.",
					link: {
						label: "Leggi l'informativa sulla privacy completa",
						url: dembranePrivacyUrl,
					},
					title: "Uso dei dati e sicurezza",
				},
			],
		},
		"nl-NL": {
			section: "Privacy",
			slides: [
				{
					content:
						"dembrane neemt dit gesprek op en analyseert het op basis van ons gerechtvaardigd belang: om discussies nauwkeurig vast te leggen, betrouwbare inzichten te leveren en ons platform te ontwikkelen.",
					cta: "Ik begrijp het",
					extraHelp:
						"Opnames en transcripties worden binnen 30 dagen na het sluiten van de sessie verwijderd. Gegevens worden opgeslagen op beveiligde servers in Europa en worden niet gebruikt om AI-modellen te trainen.\n\nVragen of bezwaar indienen? Neem contact met ons op via info@dembrane.com of bekijk ons privacybeleid.",
					link: {
						label: "Lees het volledige privacybeleid",
						url: dembranePrivacyUrl,
					},
					title: "Gegevensgebruik en beveiliging",
				},
			],
		},
		"uk-UA": {
			section: "Конфіденційність",
			slides: [
				{
					content:
						"dembrane записує та аналізує цю розмову на основі нашого законного інтересу: точно фіксувати обговорення, надавати надійні висновки та розвивати нашу платформу.",
					cta: "Я розумію",
					extraHelp:
						"Записи та транскрипції видаляються протягом 30 днів після закриття сесії. Дані зберігаються на захищених серверах у Європі та не використовуються для навчання моделей ШІ.\n\nПитання або бажаєте заперечити? Зв'яжіться з нами за адресою info@dembrane.com або ознайомтесь з нашою політикою конфіденційності.",
					link: {
						label: "Ознайомтесь з повною політикою конфіденційності",
						url: dembranePrivacyUrl,
					},
					title: "Використання даних та безпека",
				},
			],
		},
	};

	return cards[lang] || cards["en-US"] || null;
};
