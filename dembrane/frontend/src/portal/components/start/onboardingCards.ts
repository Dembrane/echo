import { getPrivacyCard } from "@/lib/privacyCards";
import type { LanguageCards } from "./ParticipantOnboardingCards";

type LegalBasis = ParticipantProject["legal_basis"];

export const getSystemCards = (
	lang: string,
	tutorialSlug?: string,
	legalBasis?: LegalBasis,
	privacyPolicyUrl?: string | null,
	organiserName?: string | null,
): LanguageCards[string] => {
	const basis = legalBasis ?? "client-managed";

	// Normalize and fallback invalid values to "none"
	const normalizedSlug = tutorialSlug?.toLowerCase();
	const validSlugs = ["none", "basic", "advanced"];
	const finalSlug = validSlugs.includes(normalizedSlug || "")
		? normalizedSlug
		: "none";

	// none: Only privacy statement
	if (finalSlug === "none") {
		const privacyCard = getPrivacyCard(
			lang,
			basis,
			privacyPolicyUrl,
			organiserName,
		);
		return privacyCard ? [privacyCard] : [];
	}

	// basic: Tutorial slides + privacy statement
	if (finalSlug === "basic") {
		const tutorialCards = getBasicTutorialCards(lang);
		const privacyCard = getPrivacyCard(
			lang,
			basis,
			privacyPolicyUrl,
			organiserName,
		);
		return [...tutorialCards, ...(privacyCard ? [privacyCard] : [])];
	}

	// advanced: Full tutorial + privacy statement + best practices
	if (finalSlug === "advanced") {
		const tutorialCards = getAdvancedTutorialCards(
			lang,
			basis,
			privacyPolicyUrl,
			organiserName,
		);
		return tutorialCards;
	}

	return [];
};

const getBasicTutorialCards = (lang: string): LanguageCards[string] => {
	const tutorialCards: Record<string, LanguageCards[string]> = {
		"de-DE": [
			{
				section: "Willkommen",
				slides: [
					{
						content:
							"Nimm deine Stimme auf, um Fragen zu beantworten und Einfluss zu nehmen.",
						cta: "Los geht's!",
						extraHelp:
							"Dies ist ein Mini-Tutorial. Nutze die Vor- und Zurück-Tasten zur Navigation. Nach Abschluss gelangst du zum Aufnahmeportal.",
						title: "Willkommen bei dembrane!",
					},
					{
						content:
							"dembrane hilft Menschen, einfach Input von großen Gruppen zu sammeln.",
						cta: "Mehr erfahren",
						extraHelp:
							"Ob Feedback für eine Kommune, Input im Arbeitsumfeld oder Teilnahme an Forschung – deine Stimme zählt!",
						title: "Was ist dembrane?",
					},
					{
						content:
							"Beantworte Fragen in deinem eigenen Tempo durch Sprechen oder Tippen.",
						cta: "Weiter",
						extraHelp:
							"Spracheingabe ist unser bevorzugter Modus, da sie natürlichere und detailliertere Antworten ermöglicht. Tippen steht immer als Alternative zur Verfügung.",
						title: "Sag einfach deine Meinung",
					},
					{
						content: "dembrane macht in Gruppen mehr Spaß!",
						cta: "Weiter",
						extraHelp:
							"dembrane macht mehr Spaß, wenn du jemanden findest, um die Fragen gemeinsam zu besprechen und dein Gespräch aufzunehmen. Wir können nicht sagen, wer was gesagt hat, nur welche Ideen geteilt wurden.",
						title: "Allein oder in der Gruppe",
					},
				],
			},
			{
				section: "Wie es funktioniert",
				slides: [
					{
						content:
							"Du erhältst die Fragen, sobald du im Aufnahmeportal bist.",
						cta: "Verstanden",
						extraHelp:
							"Die Fragen variieren je nach Bedürfnissen der Gastgeber*innen. Sie können sich auf kommunale Themen, Arbeitserfahrungen oder Forschungsthemen beziehen. Wenn es keine spezifischen Fragen gibt, kannst du gerne alle Gedanken oder Anliegen teilen.",
						title: "Fragerunde",
					},
				],
			},
			{
				section: "Datenschutz",
				slides: [
					{
						content:
							"Als aufnehmende Person hast du die Kontrolle über das, was du teilst.",
						cta: "Mehr erfahren",
						extraHelp:
							"Vermeide die Weitergabe von Details, die du dem Gastgeber nicht mitteilen möchtest. Sei achtsam und nimm andere nicht ohne deren Zustimmung auf.",
						title: "Datenschutz ist wichtig",
					},
				],
			},
		],
		"en-US": [
			{
				section: "Welcome",
				slides: [
					{
						content:
							"Record your voice to answer questions and make an impact.",
						cta: "Let's go!",
						extraHelp:
							"This is a mini-tutorial. Use the previous and next buttons to navigate. Once completed, you'll enter the recording portal.",
						title: "Welcome to dembrane!",
					},
					{
						content:
							"dembrane helps people gather input from large groups easily.",
						cta: "Tell me more",
						extraHelp:
							"Whether it's feedback for a local municipality, input in a work setting, or participation in research, your voice matters!",
						title: "What is dembrane?",
					},
					{
						content: "Answer questions in your own time by speaking or typing.",
						cta: "Continue",
						extraHelp:
							"Voice input is our primary mode, allowing for more natural and detailed responses. Typing is always available as a backup.",
						title: "Just speak your mind",
					},
					{
						content: "dembrane is more fun in groups!",
						cta: "Continue",
						extraHelp:
							"dembrane is more fun when you find someone to discuss the questions together and record your conversation. We can't tell who said what, just what ideas were shared.",
						title: "Solo or in a Group",
					},
				],
			},
			{
				section: "How it works",
				slides: [
					{
						content:
							"You'll receive the questions once in the recording portal.",
						cta: "Got it",
						extraHelp:
							"Questions vary based on the host's needs. They could be about community issues, work experiences, or research topics. If there are no specific questions, you're free to share any thoughts or concerns.",
						title: "Question time",
					},
				],
			},
			{
				section: "Privacy",
				slides: [
					{
						content: "As the recorder, you are in control of what you share.",
						cta: "Tell me more",
						extraHelp:
							"Avoid sharing details you don't want the host to know. Be mindful and don't record others without their consent.",
						title: "Privacy matters",
					},
				],
			},
		],
		"es-ES": [
			{
				section: "Bienvenido",
				slides: [
					{
						content: "Graba tu voz para responder preguntas y generar impacto.",
						cta: "¡Vamos!",
						extraHelp:
							"Este es un mini-tutorial. Usa los botones de anterior y siguiente para navegar. Una vez completado, entrarás al portal de grabación.",
						title: "¡Bienvenido a dembrane!",
					},
					{
						content:
							"dembrane ayuda a las personas a recopilar aportaciones de grandes grupos fácilmente.",
						cta: "Cuéntame más",
						extraHelp:
							"Ya sea retroalimentación para una municipalidad local, aportaciones en el trabajo o participación en investigación, ¡tu voz importa!",
						title: "¿Qué es dembrane?",
					},
					{
						content:
							"Responde preguntas a tu propio ritmo hablando o escribiendo.",
						cta: "Siguiente",
						extraHelp:
							"La entrada de voz es nuestro modo principal, permitiendo respuestas más naturales y detalladas. Escribir siempre está disponible como respaldo.",
						title: "Solo di lo que piensas",
					},
					{
						content: "¡dembrane es más divertido en grupos!",
						cta: "Siguiente",
						extraHelp:
							"dembrane es más divertido cuando encuentras a alguien para discutir las preguntas juntos y grabar su conversación. No podemos distinguir quién dijo qué, solo qué ideas se compartieron.",
						title: "Solo o en Grupo",
					},
				],
			},
			{
				section: "Cómo funciona",
				slides: [
					{
						content:
							"Recibirás las preguntas una vez en el portal de grabación.",
						cta: "Entendido",
						extraHelp:
							"Las preguntas varían según las necesidades del anfitrión. Pueden ser sobre temas comunitarios, experiencias laborales o temas de investigación. Si no hay preguntas específicas, eres libre de compartir cualquier pensamiento o inquietud.",
						title: "Hora de Preguntas",
					},
				],
			},
			{
				section: "Privacidad",
				slides: [
					{
						content: "Como grabador, tú controlas lo que compartes.",
						cta: "Cuéntame más",
						extraHelp:
							"Evita compartir detalles que no quieras que el anfitrión conozca. Sé consciente y no grabes a otros sin su consentimiento.",
						title: "La privacidad importa",
					},
				],
			},
		],
		"fr-FR": [
			{
				section: "Bienvenue",
				slides: [
					{
						content:
							"Enregistrez votre voix pour répondre aux questions et avoir un impact.",
						cta: "C'est parti !",
						extraHelp:
							"Ceci est un mini-tutoriel. Utilisez les boutons précédent et suivant pour naviguer. Une fois terminé, vous entrerez dans le portail d'enregistrement.",
						title: "Bienvenue sur dembrane !",
					},
					{
						content:
							"dembrane aide les gens à recueillir facilement les contributions de grands groupes.",
						cta: "Dites-m'en plus",
						extraHelp:
							"Qu'il s'agisse de commentaires pour une municipalité locale, de contributions dans un cadre professionnel ou de participation à une recherche, votre voix compte !",
						title: "Qu'est-ce que dembrane ?",
					},
					{
						content:
							"Répondez aux questions à votre rythme en parlant ou en tapant.",
						cta: "Suivant",
						extraHelp:
							"La saisie vocale est notre mode principal, permettant des réponses plus naturelles et détaillées. La saisie au clavier est toujours disponible en secours.",
						title: "Dites simplement ce que vous pensez",
					},
					{
						content: "dembrane est plus amusant en groupe !",
						cta: "Suivant",
						extraHelp:
							"dembrane est plus amusant lorsque vous trouvez quelqu'un pour discuter des questions ensemble et enregistrer votre conversation. Nous ne pouvons pas dire qui a dit quoi, juste quelles idées ont été partagées.",
						title: "Seul ou en Groupe",
					},
				],
			},
			{
				section: "Comment ça marche",
				slides: [
					{
						content:
							"Vous recevrez les questions une fois dans le portail d'enregistrement.",
						cta: "Compris",
						extraHelp:
							"Les questions varient en fonction des besoins de l'hôte. Elles peuvent concerner des problèmes communautaires, des expériences professionnelles ou des sujets de recherche. S'il n'y a pas de questions spécifiques, vous êtes libre de partager vos pensées ou préoccupations.",
						title: "Heure des Questions",
					},
				],
			},
			{
				section: "Confidentialité",
				slides: [
					{
						content:
							"En tant qu'enregistreur, vous contrôlez ce que vous partagez.",
						cta: "Dites-m'en plus",
						extraHelp:
							"Évitez de partager des détails que vous ne voulez pas que l'hôte connaisse. Soyez attentif et n'enregistrez pas les autres sans leur consentement.",
						title: "La confidentialité compte",
					},
				],
			},
		],
		"it-IT": [
			{
				section: "Benvenuto",
				slides: [
					{
						content:
							"Registra la tua voce per rispondere alle domande e dire la tua.",
						cta: "Andiamo!",
						extraHelp:
							"Questo è un breve tutorial. Usa i pulsanti per andare avanti e indietro. Alla fine entri nel portale di registrazione.",
						title: "Benvenuto su dembrane",
					},
					{
						content: "dembrane aiuta a raccogliere idee da gruppi grandi.",
						cta: "Dimmi di più",
						extraHelp:
							"Feedback per il comune, idee al lavoro, ricerca: la tua voce conta.",
						title: "Cos'è dembrane?",
					},
					{
						content: "Rispondi alle domande a tuo ritmo, parlando o scrivendo.",
						cta: "Avanti",
						extraHelp:
							"Parlare è il modo principale: le risposte sono più naturali. Ma puoi anche scrivere.",
						title: "Di' cosa pensi",
					},
					{
						content: "dembrane è più bello in gruppo.",
						cta: "Avanti",
						extraHelp:
							"Trova qualcuno per parlare insieme delle domande e registrare la conversazione. Non sappiamo chi ha detto cosa, solo quali idee sono state condivise.",
						title: "Da solo o in gruppo",
					},
				],
			},
			{
				section: "Come funziona",
				slides: [
					{
						content:
							"Le domande arrivano quando entri nel portale di registrazione.",
						cta: "Capito",
						extraHelp:
							"Le domande dipendono dall'host. Possono parlare di temi della comunità, lavoro o ricerca. Se non ci sono domande, puoi condividere qualsiasi pensiero o preoccupazione.",
						title: "Le domande",
					},
				],
			},
			{
				section: "Privacy",
				slides: [
					{
						content: "Scegli tu cosa condividere.",
						cta: "Dimmi di più",
						extraHelp:
							"Non condividere dettagli che non vuoi far sapere all'host. Chiedi sempre il permesso prima di registrare altre persone.",
						title: "La privacy conta",
					},
				],
			},
		],
		"nl-NL": [
			{
				section: "Welkom",
				slides: [
					{
						content:
							"Neem je stem op om vragen te beantwoorden en impact te maken.",
						cta: "Aan de slag!",
						extraHelp:
							"Dit is een mini-handleiding. Gebruik de knoppen om te navigeren. Na afloop van de handleiding kom je in de opnameportaal terecht.",
						title: "Welkom bij dembrane!",
					},
					{
						content:
							"dembrane helpt mensen gemakkelijk input van grote groepen te verzamelen.",
						cta: "Vertel me meer",
						extraHelp:
							"Of het nu gaat om feedback voor de gemeente, input op het werk, of deelname aan onderzoek, jouw stem telt!",
						title: "Wat is dembrane?",
					},
					{
						content:
							"Beantwoord vragen in je eigen tempo door te spreken of te typen.",
						cta: "Volgende",
						extraHelp:
							"Spraak is onze voorkeursmethode, omdat het natuurlijker en gedetailleerder is. Typen kan natuurlijk ook altijd.",
						title: "Zeg het maar",
					},
					{
						content: "dembrane is leuker met een groep!",
						cta: "Volgende",
						extraHelp:
							"dembrane is leuker als je iemand vindt om de vragen samen te bespreken en jullie gesprek op te nemen. We kunnen niet horen wie wat zei, alleen welke ideeën er gedeeld zijn.",
						title: "Alleen of in een groep",
					},
				],
			},
			{
				section: "Hoe het werkt",
				slides: [
					{
						content:
							"Je krijgt de vragen te zien zodra je in de opnameportal bent.",
						cta: "Begrepen",
						extraHelp:
							"Vragen variëren afhankelijk van wat de organisator wil weten. Het kan gaan over de buurt, werkervaringen, of onderzoeksonderwerpen. Als er geen specifieke vragen zijn, kun je gewoon je gedachten of zorgen delen.",
						title: "Vragenronde",
					},
				],
			},
			{
				section: "Privacy",
				slides: [
					{
						content: "Als opnemer heb je zelf controle over wat je deelt.",
						cta: "Vertel me meer",
						extraHelp:
							"Vermijd het delen van details die je niet met de organisator wilt delen. Wees voorzichtig en neem anderen niet op zonder hun toestemming.",
						title: "Privacy is belangrijk",
					},
				],
			},
		],
		"uk-UA": [
			{
				section: "Ласкаво просимо",
				slides: [
					{
						content:
							"Запишіть свій голос, щоб відповісти на запитання та зробити свій внесок.",
						cta: "Почнімо!",
						extraHelp:
							"Це міні-інструкція. Використовуйте кнопки «назад» і «далі» для навігації. Після завершення ви потрапите на портал запису.",
						title: "Ласкаво просимо до dembrane!",
					},
					{
						content:
							"dembrane допомагає людям легко збирати думки великих груп.",
						cta: "Розкажіть більше",
						extraHelp:
							"Чи то зворотний зв'язок для місцевої громади, чи думки в робочому середовищі, чи участь у дослідженні — ваш голос має значення!",
						title: "Що таке dembrane?",
					},
					{
						content:
							"Відповідайте на запитання у зручному темпі, говорячи або друкуючи.",
						cta: "Далі",
						extraHelp:
							"Голосовий ввід — наш основний режим, який дозволяє давати більш природні та детальні відповіді. Друкування завжди доступне як альтернатива.",
						title: "Просто скажіть, що думаєте",
					},
					{
						content: "dembrane цікавіше у групі!",
						cta: "Далі",
						extraHelp:
							"dembrane цікавіше, коли ви знаходите когось, щоб обговорити запитання разом і записати вашу розмову. Ми не можемо визначити, хто що сказав, лише які ідеї були висловлені.",
						title: "Наодинці чи в групі",
					},
				],
			},
			{
				section: "Як це працює",
				slides: [
					{
						content: "Ви отримаєте запитання, коли потрапите на портал запису.",
						cta: "Зрозуміло",
						extraHelp:
							"Запитання залежать від потреб організатора. Вони можуть стосуватися громадських питань, робочого досвіду або дослідницьких тем. Якщо конкретних запитань немає, ви можете вільно поділитися будь-якими думками чи проблемами.",
						title: "Час запитань",
					},
				],
			},
			{
				section: "Конфіденційність",
				slides: [
					{
						content: "Як записувач, ви контролюєте те, чим ділитесь.",
						cta: "Розкажіть більше",
						extraHelp:
							"Уникайте обміну деталями, які ви не хочете повідомляти організатору. Будьте уважні та не записуйте інших без їхньої згоди.",
						title: "Конфіденційність важлива",
					},
				],
			},
		],
	};

	// Fallback to English if language not found
	return tutorialCards[lang] || tutorialCards["en-US"] || [];
};

const getAdvancedTutorialCards = (
	lang: string,
	legalBasis: LegalBasis = "client-managed",
	privacyPolicyUrl?: string | null,
	organiserName?: string | null,
): LanguageCards[string] => {
	const tutorialCards: Record<string, LanguageCards[string]> = {
		"de-DE": [
			{
				section: "Willkommen",
				slides: [
					{
						content:
							"Nimm deine Stimme auf, um Fragen zu beantworten und Einfluss zu nehmen.",
						cta: "Los geht's!",
						extraHelp:
							"Dies ist ein Mini-Tutorial. Nutze die Vor- und Zurück-Tasten zur Navigation. Nach Abschluss gelangst du zum Aufnahmeportal.",
						title: "Willkommen bei dembrane!",
					},
					{
						content:
							"dembrane hilft Menschen, einfach Input von großen Gruppen zu sammeln.",
						cta: "Mehr erfahren",
						extraHelp:
							"Ob Feedback für eine Kommune, Input im Arbeitsumfeld oder Teilnahme an Forschung – deine Stimme zählt!",
						title: "Was ist dembrane?",
					},
					{
						content:
							"Beantworte Fragen in deinem eigenen Tempo durch Sprechen oder Tippen.",
						cta: "Weiter",
						extraHelp:
							"Spracheingabe ist unser bevorzugter Modus, da sie natürlichere und detailliertere Antworten ermöglicht. Tippen steht immer als Alternative zur Verfügung.",
						title: "Sag einfach deine Meinung",
					},
					{
						content: "dembrane macht in Gruppen mehr Spaß!",
						cta: "Weiter",
						extraHelp:
							"dembrane macht mehr Spaß, wenn du jemanden findest, um die Fragen gemeinsam zu besprechen und dein Gespräch aufzunehmen. Wir können nicht sagen, wer was gesagt hat, nur welche Ideen geteilt wurden.",
						title: "Allein oder in der Gruppe",
					},
				],
			},
			{
				section: "Wie es funktioniert",
				slides: [
					{
						content:
							"Du erhältst die Fragen, sobald du im Aufnahmeportal bist.",
						cta: "Verstanden",
						extraHelp:
							"Die Fragen variieren je nach Bedürfnissen der Gastgeber*innen. Sie können sich auf kommunale Themen, Arbeitserfahrungen oder Forschungsthemen beziehen. Wenn es keine spezifischen Fragen gibt, kannst du gerne alle Gedanken oder Anliegen teilen.",
						title: "Fragerunde",
					},
				],
			},
			{
				section: "Datenschutz",
				slides: [
					{
						content:
							"Als aufnehmende Person hast du die Kontrolle über das, was du teilst.",
						cta: "Mehr erfahren",
						extraHelp:
							"Vermeide die Weitergabe von Details, die du dem Gastgeber nicht mitteilen möchtest. Sei achtsam und nimm andere nicht ohne deren Zustimmung auf.",
						title: "Datenschutz ist wichtig",
					},
					...(getPrivacyCard(
						"de-DE",
						legalBasis,
						privacyPolicyUrl,
						organiserName,
					)?.slides || []),
				],
			},
			{
				section: "Best practices",
				slides: [
					{
						content:
							"Stell dir vor, dembrane ist auf Lautsprecher mit dir. Wenn du dich selbst hören kannst, ist alles in Ordnung.",
						cta: "Verstanden",
						extraHelp:
							"Etwas Hintergrundgeräusch ist in Ordnung, solange klar ist, wer spricht.",
						title: "Hintergrundgeräusche reduzieren",
					},
					{
						content:
							"Stelle eine stabile Verbindung für eine reibungslose Aufnahme sicher.",
						cta: "Bereit!",
						extraHelp:
							"WLAN oder gute mobile Daten funktionieren am besten. Wenn deine Verbindung abbricht, keine Sorge. Du kannst immer dort weitermachen, wo du aufgehört hast.",
						title: "Starke Internetverbindung",
					},
					{
						content:
							"Vermeide Unterbrechungen, indem du dein Gerät entsperrt hältst. Wenn es sich sperrt, entsperre es einfach und fahre fort.",
						cta: "Okay",
						extraHelp:
							"dembrane versucht, dein Gerät aktiv zu halten, aber manchmal können Geräte dies überschreiben. Du kannst deine Geräteeinstellungen anpassen, um länger entsperrt zu bleiben, wenn nötig.",
						title: "Gerät nicht sperren!",
					},
				],
			},
		],
		"en-US": [
			{
				section: "Welcome",
				slides: [
					{
						content:
							"Record your voice to answer questions and make an impact.",
						cta: "Let's go!",
						extraHelp:
							"This is a mini-tutorial. Use the previous and next buttons to navigate. Once completed, you'll enter the recording portal.",
						title: "Welcome to dembrane!",
					},
					{
						content:
							"dembrane helps people gather input from large groups easily.",
						cta: "Tell me more",
						extraHelp:
							"Whether it's feedback for a local municipality, input in a work setting, or participation in research, your voice matters!",
						title: "What is dembrane?",
					},
					{
						content: "Answer questions in your own time by speaking or typing.",
						cta: "Continue",
						extraHelp:
							"Voice input is our primary mode, allowing for more natural and detailed responses. Typing is always available as a backup.",
						title: "Just speak your mind",
					},
					{
						content: "dembrane is more fun in groups!",
						cta: "Continue",
						extraHelp:
							"dembrane is more fun when you find someone to discuss the questions together and record your conversation. We can't tell who said what, just what ideas were shared.",
						title: "Solo or in a Group",
					},
				],
			},
			{
				section: "How it works",
				slides: [
					{
						content:
							"You'll receive the questions once in the recording portal.",
						cta: "Got it",
						extraHelp:
							"Questions vary based on the host's needs. They could be about community issues, work experiences, or research topics. If there are no specific questions, you're free to share any thoughts or concerns.",
						title: "Question time",
					},
				],
			},
			{
				section: "Privacy",
				slides: [
					{
						content: "As the recorder, you are in control of what you share.",
						cta: "Tell me more",
						extraHelp:
							"Avoid sharing details you don't want the host to know. Be mindful and don't record others without their consent.",
						title: "Privacy matters",
					},
					...(getPrivacyCard(
						"en-US",
						legalBasis,
						privacyPolicyUrl,
						organiserName,
					)?.slides || []),
				],
			},
			{
				section: "Best practices",
				slides: [
					{
						content:
							"Imagine dembrane is on speakerphone with you. If you can hear yourself, you're good to go.",
						cta: "Noted",
						extraHelp:
							"Some background noise is okay, as long as who is speaking is clear.",
						title: "Reduce background noise",
					},
					{
						content: "Ensure a stable connection for smooth recording.",
						cta: "Ready!",
						extraHelp:
							"Wi-Fi or good mobile data works best. If your connection drops, don't worry. You can always restart where you left off.",
						title: "Strong internet connection",
					},
					{
						content:
							"Prevent interruptions by keeping your device unlocked. If it locks, just unlock and continue.",
						cta: "Okay",
						extraHelp:
							"dembrane tries to keep your device active, but sometimes devices can override it, for example if you have low power mode active. You can adjust your device settings to stay unlocked longer if needed.",
						title: "Don't lock your device!",
					},
				],
			},
		],
		"es-ES": [
			{
				section: "Bienvenido",
				slides: [
					{
						content: "Graba tu voz para responder preguntas y generar impacto.",
						cta: "¡Vamos!",
						extraHelp:
							"Este es un mini-tutorial. Usa los botones de anterior y siguiente para navegar. Una vez completado, entrarás al portal de grabación.",
						title: "¡Bienvenido a dembrane!",
					},
					{
						content:
							"dembrane ayuda a las personas a recopilar aportaciones de grandes grupos fácilmente.",
						cta: "Cuéntame más",
						extraHelp:
							"Ya sea retroalimentación para una municipalidad local, aportaciones en el trabajo o participación en investigación, ¡tu voz importa!",
						title: "¿Qué es dembrane?",
					},
					{
						content:
							"Responde preguntas a tu propio ritmo hablando o escribiendo.",
						cta: "Siguiente",
						extraHelp:
							"La entrada de voz es nuestro modo principal, permitiendo respuestas más naturales y detalladas. Escribir siempre está disponible como respaldo.",
						title: "Solo di lo que piensas",
					},
					{
						content: "¡dembrane es más divertido en grupos!",
						cta: "Siguiente",
						extraHelp:
							"dembrane es más divertido cuando encuentras a alguien para discutir las preguntas juntos y grabar su conversación. No podemos distinguir quién dijo qué, solo qué ideas se compartieron.",
						title: "Solo o en Grupo",
					},
				],
			},
			{
				section: "Cómo funciona",
				slides: [
					{
						content:
							"Recibirás las preguntas una vez en el portal de grabación.",
						cta: "Entendido",
						extraHelp:
							"Las preguntas varían según las necesidades del anfitrión. Pueden ser sobre temas comunitarios, experiencias laborales o temas de investigación. Si no hay preguntas específicas, eres libre de compartir cualquier pensamiento o inquietud.",
						title: "Hora de Preguntas",
					},
				],
			},
			{
				section: "Privacidad",
				slides: [
					{
						content: "Como grabador, tú controlas lo que compartes.",
						cta: "Cuéntame más",
						extraHelp:
							"Evita compartir detalles que no quieras que el anfitrión conozca. Sé consciente y no grabes a otros sin su consentimiento.",
						title: "La privacidad importa",
					},
					...(getPrivacyCard(
						"es-ES",
						legalBasis,
						privacyPolicyUrl,
						organiserName,
					)?.slides || []),
				],
			},
			{
				section: "Mejores prácticas",
				slides: [
					{
						content:
							"Imagina que dembrane está en altavoz contigo. Si puedes escucharte, estás listo.",
						cta: "Entendido",
						extraHelp:
							"Un poco de ruido de fondo está bien, siempre que se entienda quién está hablando.",
						title: "Reduce el Ruido de Fondo",
					},
					{
						content: "Asegura una conexión estable para una grabación fluida.",
						cta: "¡Listo!",
						extraHelp:
							"Wi-Fi o buenos datos móviles funcionan mejor. Si se cae tu conexión, no te preocupes. Siempre puedes reiniciar donde lo dejaste.",
						title: "Conexión a internet fuerte",
					},
					{
						content:
							"Evita interrupciones manteniendo tu dispositivo desbloqueado. Si se bloquea, simplemente desbloquéalo y continúa.",
						cta: "De acuerdo",
						extraHelp:
							"dembrane intenta mantener tu dispositivo activo, pero a veces los dispositivos pueden anularlo. Puedes ajustar la configuración de tu dispositivo para permanecer desbloqueado más tiempo si es necesario.",
						title: "¡No bloquees tu dispositivo!",
					},
				],
			},
		],
		"fr-FR": [
			{
				section: "Bienvenue",
				slides: [
					{
						content:
							"Enregistrez votre voix pour répondre aux questions et avoir un impact.",
						cta: "C'est parti !",
						extraHelp:
							"Ceci est un mini-tutoriel. Utilisez les boutons précédent et suivant pour naviguer. Une fois terminé, vous entrerez dans le portail d'enregistrement.",
						title: "Bienvenue sur dembrane !",
					},
					{
						content:
							"dembrane aide les gens à recueillir facilement les contributions de grands groupes.",
						cta: "Dites-m'en plus",
						extraHelp:
							"Qu'il s'agisse de commentaires pour une municipalité locale, de contributions dans un cadre professionnel ou de participation à une recherche, votre voix compte !",
						title: "Qu'est-ce que dembrane ?",
					},
					{
						content:
							"Répondez aux questions à votre rythme en parlant ou en tapant.",
						cta: "Suivant",
						extraHelp:
							"La saisie vocale est notre mode principal, permettant des réponses plus naturelles et détaillées. La saisie au clavier est toujours disponible en secours.",
						title: "Dites simplement ce que vous pensez",
					},
					{
						content: "dembrane est plus amusant en groupe !",
						cta: "Suivant",
						extraHelp:
							"dembrane est plus amusant lorsque vous trouvez quelqu'un pour discuter des questions ensemble et enregistrer votre conversation. Nous ne pouvons pas dire qui a dit quoi, juste quelles idées ont été partagées.",
						title: "Seul ou en Groupe",
					},
				],
			},
			{
				section: "Comment ça marche",
				slides: [
					{
						content:
							"Vous recevrez les questions une fois dans le portail d'enregistrement.",
						cta: "Compris",
						extraHelp:
							"Les questions varient en fonction des besoins de l'hôte. Elles peuvent concerner des problèmes communautaires, des expériences professionnelles ou des sujets de recherche. S'il n'y a pas de questions spécifiques, vous êtes libre de partager vos pensées ou préoccupations.",
						title: "Heure des Questions",
					},
				],
			},
			{
				section: "Confidentialité",
				slides: [
					{
						content:
							"En tant qu'enregistreur, vous contrôlez ce que vous partagez.",
						cta: "Dites-m'en plus",
						extraHelp:
							"Évitez de partager des détails que vous ne voulez pas que l'hôte connaisse. Soyez attentif et n'enregistrez pas les autres sans leur consentement.",
						title: "La confidentialité compte",
					},
					...(getPrivacyCard(
						"fr-FR",
						legalBasis,
						privacyPolicyUrl,
						organiserName,
					)?.slides || []),
				],
			},
			{
				section: "Meilleures pratiques",
				slides: [
					{
						content:
							"Imaginez que dembrane est sur haut-parleur avec vous. Si vous pouvez vous entendre, c'est bon.",
						cta: "Noté",
						extraHelp:
							"Un peu de bruit de fond est acceptable, tant qu'on sait qui parle.",
						title: "Réduire le Bruit de Fond",
					},
					{
						content:
							"Assurez une connexion stable pour un enregistrement fluide.",
						cta: "Prêt !",
						extraHelp:
							"Le Wi-Fi ou de bonnes données mobiles fonctionnent mieux. Si votre connexion tombe, ne vous inquiétez pas. Vous pouvez toujours reprendre là où vous vous êtes arrêté.",
						title: "Connexion internet forte",
					},
					{
						content:
							"Évitez les interruptions en gardant votre appareil déverrouillé. S'il se verrouille, déverrouillez-le simplement et continuez.",
						cta: "D'accord",
						extraHelp:
							"dembrane essaie de garder votre appareil actif, mais parfois les appareils peuvent l'annuler. Vous pouvez ajuster les paramètres de votre appareil pour rester déverrouillé plus longtemps si nécessaire.",
						title: "Ne verrouillez pas votre appareil !",
					},
				],
			},
		],
		"it-IT": [
			{
				section: "Benvenuto",
				slides: [
					{
						content:
							"Registra la tua voce per rispondere alle domande e dire la tua.",
						cta: "Andiamo!",
						extraHelp:
							"Questo è un breve tutorial. Usa i pulsanti per andare avanti e indietro. Alla fine entri nel portale di registrazione.",
						title: "Benvenuto su dembrane",
					},
					{
						content: "dembrane aiuta a raccogliere idee da gruppi grandi.",
						cta: "Dimmi di più",
						extraHelp:
							"Feedback per il comune, idee al lavoro, ricerca: la tua voce conta.",
						title: "Cos'è dembrane?",
					},
					{
						content: "Rispondi alle domande a tuo ritmo, parlando o scrivendo.",
						cta: "Avanti",
						extraHelp:
							"Parlare è il modo principale: le risposte sono più naturali. Ma puoi anche scrivere.",
						title: "Di' cosa pensi",
					},
					{
						content: "dembrane è più bello in gruppo.",
						cta: "Avanti",
						extraHelp:
							"Trova qualcuno per parlare insieme delle domande e registrare la conversazione. Non sappiamo chi ha detto cosa, solo quali idee sono state condivise.",
						title: "Da solo o in gruppo",
					},
				],
			},
			{
				section: "Come funziona",
				slides: [
					{
						content:
							"Le domande arrivano quando entri nel portale di registrazione.",
						cta: "Capito",
						extraHelp:
							"Le domande dipendono dall'host. Possono parlare di temi della comunità, lavoro o ricerca. Se non ci sono domande, puoi condividere qualsiasi pensiero o preoccupazione.",
						title: "Le domande",
					},
				],
			},
			{
				section: "Privacy",
				slides: [
					{
						content: "Scegli tu cosa condividere.",
						cta: "Dimmi di più",
						extraHelp:
							"Non condividere dettagli che non vuoi far sapere all'host. Chiedi sempre il permesso prima di registrare altre persone.",
						title: "La privacy conta",
					},
					...(getPrivacyCard(
						"it-IT",
						legalBasis,
						privacyPolicyUrl,
						organiserName,
					)?.slides || []),
				],
			},
			{
				section: "Consigli utili",
				slides: [
					{
						content:
							"Pensa che dembrane sia in vivavoce con te. Se senti la tua voce, va bene.",
						cta: "Capito",
						extraHelp:
							"Un po' di rumore va bene. Importante: deve essere chiaro chi parla.",
						title: "Riduci il rumore di fondo",
					},
					{
						content: "Usa una connessione stabile per registrare bene.",
						cta: "Pronto!",
						extraHelp:
							"Wi-Fi o dati mobili buoni vanno bene. Se la connessione cade, non preoccuparti: puoi continuare da dove hai lasciato.",
						title: "Connessione stabile",
					},
					{
						content:
							"Tieni il telefono sbloccato. Se si blocca, sbloccalo e continua.",
						cta: "Ok",
						extraHelp:
							"dembrane prova a tenere il telefono attivo. A volte non funziona: puoi cambiare le impostazioni del telefono per stare sbloccato più a lungo.",
						title: "Non bloccare il telefono",
					},
				],
			},
		],
		"nl-NL": [
			{
				section: "Welkom",
				slides: [
					{
						content:
							"Neem je stem op om vragen te beantwoorden en impact te maken.",
						cta: "Aan de slag!",
						extraHelp:
							"Dit is een mini-handleiding. Gebruik de knoppen om te navigeren. Na afloop van de handleiding kom je in de opnameportaal terecht.",
						title: "Welkom bij dembrane!",
					},
					{
						content:
							"dembrane helpt mensen gemakkelijk input van grote groepen te verzamelen.",
						cta: "Vertel me meer",
						extraHelp:
							"Of het nu gaat om feedback voor de gemeente, input op het werk, of deelname aan onderzoek, jouw stem telt!",
						title: "Wat is dembrane?",
					},
					{
						content:
							"Beantwoord vragen in je eigen tempo door te spreken of te typen.",
						cta: "Volgende",
						extraHelp:
							"Spraak is onze voorkeursmethode, omdat het natuurlijker en gedetailleerder is. Typen kan natuurlijk ook altijd.",
						title: "Zeg het maar",
					},
					{
						content: "dembrane is leuker met een groep!",
						cta: "Volgende",
						extraHelp:
							"dembrane is leuker als je iemand vindt om de vragen samen te bespreken en jullie gesprek op te nemen. We kunnen niet horen wie wat zei, alleen welke ideeën er gedeeld zijn.",
						title: "Alleen of in een groep",
					},
				],
			},
			{
				section: "Hoe het werkt",
				slides: [
					{
						content:
							"Je krijgt de vragen te zien zodra je in de opnameportal bent.",
						cta: "Begrepen",
						extraHelp:
							"Vragen variëren afhankelijk van wat de organisator wil weten. Het kan gaan over de buurt, werkervaringen, of onderzoeksonderwerpen. Als er geen specifieke vragen zijn, kun je gewoon je gedachten of zorgen delen.",
						title: "Vragenronde",
					},
				],
			},
			{
				section: "Privacy",
				slides: [
					{
						content: "Als opnemer heb je zelf controle over wat je deelt.",
						cta: "Vertel me meer",
						extraHelp:
							"Vermijd het delen van details die je niet met de organisator wilt delen. Wees voorzichtig en neem anderen niet op zonder hun toestemming.",
						title: "Privacy is belangrijk",
					},
					...(getPrivacyCard(
						"nl-NL",
						legalBasis,
						privacyPolicyUrl,
						organiserName,
					)?.slides || []),
				],
			},
			{
				section: "Tips",
				slides: [
					{
						content:
							"Stel je voor dat dembrane via de luidspreker met je praat. Als je jezelf kunt horen, zit je goed.",
						cta: "Begrepen",
						extraHelp:
							"Een beetje achtergrondgeluid is geen probleem, zolang duidelijk is wie er spreekt.",
						title: "Verminder achtergrondgeluid",
					},
					{
						content:
							"Zorg voor een stabiele verbinding voor een soepele opname.",
						cta: "Klaar!",
						extraHelp:
							"Wi-Fi of een goede mobiele verbinding werkt het beste. Valt je verbinding weg? Geen zorgen, je kunt altijd opnieuw beginnen waar je gebleven was.",
						title: "Goede internetverbinding",
					},
					{
						content:
							"Voorkom onderbrekingen door je apparaat ontgrendeld te houden. Als het toch vergrendelt, ontgrendel je het gewoon en ga je verder.",
						cta: "Oké",
						extraHelp:
							"dembrane probeert je apparaat actief te houden, maar soms kunnen apparaten dit overrulen. Je kunt de instellingen van je apparaat aanpassen om langer ontgrendeld te blijven als dat nodig is.",
						title: "Vergrendel je apparaat niet!",
					},
				],
			},
		],
		"uk-UA": [
			{
				section: "Ласкаво просимо",
				slides: [
					{
						content:
							"Запишіть свій голос, щоб відповісти на запитання та зробити свій внесок.",
						cta: "Почнімо!",
						extraHelp:
							"Це міні-інструкція. Використовуйте кнопки «назад» і «далі» для навігації. Після завершення ви потрапите на портал запису.",
						title: "Ласкаво просимо до dembrane!",
					},
					{
						content:
							"dembrane допомагає людям легко збирати думки великих груп.",
						cta: "Розкажіть більше",
						extraHelp:
							"Чи то зворотний зв'язок для місцевої громади, чи думки в робочому середовищі, чи участь у дослідженні — ваш голос має значення!",
						title: "Що таке dembrane?",
					},
					{
						content:
							"Відповідайте на запитання у зручному темпі, говорячи або друкуючи.",
						cta: "Далі",
						extraHelp:
							"Голосовий ввід — наш основний режим, який дозволяє давати більш природні та детальні відповіді. Друкування завжди доступне як альтернатива.",
						title: "Просто скажіть, що думаєте",
					},
					{
						content: "dembrane цікавіше у групі!",
						cta: "Далі",
						extraHelp:
							"dembrane цікавіше, коли ви знаходите когось, щоб обговорити запитання разом і записати вашу розмову. Ми не можемо визначити, хто що сказав, лише які ідеї були висловлені.",
						title: "Наодинці чи в групі",
					},
				],
			},
			{
				section: "Як це працює",
				slides: [
					{
						content: "Ви отримаєте запитання, коли потрапите на портал запису.",
						cta: "Зрозуміло",
						extraHelp:
							"Запитання залежать від потреб організатора. Вони можуть стосуватися громадських питань, робочого досвіду або дослідницьких тем. Якщо конкретних запитань немає, ви можете вільно поділитися будь-якими думками чи проблемами.",
						title: "Час запитань",
					},
				],
			},
			{
				section: "Конфіденційність",
				slides: [
					{
						content: "Як записувач, ви контролюєте те, чим ділитесь.",
						cta: "Розкажіть більше",
						extraHelp:
							"Уникайте обміну деталями, які ви не хочете повідомляти організатору. Будьте уважні та не записуйте інших без їхньої згоди.",
						title: "Конфіденційність важлива",
					},
					...(getPrivacyCard(
						"uk-UA",
						legalBasis,
						privacyPolicyUrl,
						organiserName,
					)?.slides || []),
				],
			},
			{
				section: "Корисні поради",
				slides: [
					{
						content:
							"Уявіть, що dembrane на гучному зв'язку з вами. Якщо ви чуєте себе — все добре.",
						cta: "Зрозуміло",
						extraHelp:
							"Невеликий фоновий шум — це нормально, головне, щоб було зрозуміло, хто говорить.",
						title: "Зменшіть фоновий шум",
					},
					{
						content:
							"Забезпечте стабільне з'єднання для безперебійного запису.",
						cta: "Готово!",
						extraHelp:
							"Wi-Fi або хороший мобільний інтернет працюють найкраще. Якщо з'єднання обірветься, не хвилюйтесь. Ви завжди можете продовжити з того місця, де зупинились.",
						title: "Надійне інтернет-з'єднання",
					},
					{
						content:
							"Запобігайте перервам, тримаючи пристрій розблокованим. Якщо він заблокується, просто розблокуйте і продовжуйте.",
						cta: "Добре",
						extraHelp:
							"dembrane намагається тримати ваш пристрій активним, але іноді пристрої можуть це перевизначити. Ви можете налаштувати параметри пристрою, щоб він залишався розблокованим довше, якщо потрібно.",
						title: "Не блокуйте пристрій!",
					},
				],
			},
		],
	};

	// Fallback to English if language not found
	return tutorialCards[lang] || tutorialCards["en-US"] || [];
};

/** Bumped whenever the recording privacy card wording changes; stored on each conversation. */
export const CONSENT_VERSION = "2026-11-30";
