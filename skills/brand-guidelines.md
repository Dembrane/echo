# Skill: Brand Guidelines

Reference for any agent producing dembrane-facing output: copy, emails, docs, UI text, slides, HTML artifacts. These rules come from six months of corrections by the team. The ones marked "learned the hard way" are mistakes an agent will make by default; read those twice.

## The name

- The company and product are *dembrane*, always lowercase. Even at the start of a sentence, even in titles. Apple-style: the word is written one way, everywhere.
- Never bold the word "dembrane". Use it plainly.
- "ECHO" is a legacy platform name. The platform is "dembrane", or "the dashboard" / "the portal" / "the recorder" when you mean a part of it. Older documents and emails show "Dembrane" and "ECHO"; that is drift, not the standard.

## Voice

- Grounded, human, approachable. 80% Everyman, 20% Explorer (IKEA meets Patagonia). Plain language, short sentences, no hype.
- Core belief: *people know how*. dembrane surfaces the intelligence already in the room; it does not replace human judgement.
- Say "language model" rather than "AI" when describing how a feature works. Models are tools, not oracles.
- English defaults to British spelling: organise, colour, analyse, behaviour. The codebase already uses "organisation"; match it.

### Learned the hard way: em dashes

Avoid em dashes. One per document is the absolute ceiling; aim for zero. Overuse is the clearest "written by AI" tell and the team reacts to it strongly. Use commas, colons, semicolons, parentheses, or split the sentence.

### Learned the hard way: no violent or martial language

Never use military, combat, or aggressive metaphors, even subtle ones: "arm facilitators", "trojan horse", "weapon", "fight", "battle", "ammo", "attack the problem", "win the war". dembrane stands for hope, empowerment, and care; conversational governance cannot be marketed in the vocabulary of conflict.

Replacements that keep the punch:

- "We arm facilitators" → "We back facilitators", "We resource facilitators"
- "Win the market" → "earn the market", "be chosen"
- "Attack the problem" → "address", "meet", "work with"

This applies everywhere: decks, website, emails, internal comms, even internal naming.

### Learned the hard way: Dutch register

Dutch copy is informal *je/jij* throughout. Formal *u/uw* is always wrong in dembrane copy; if you find it on an existing page, flag it as drift. Within the informal register, use the stressed possessive *jouw* when the sentence is about the reader's own thing and wants to lean on that ("jouw evenementen", "jouw gekozen rechtsgrondslag"); use plain *je* for unstressed subjects and throwaway possessives.

## Claims and positioning

These are positioning rules, not phrasing rules. Getting them wrong undercuts published work.

- **Claims stop at the record.** dembrane makes the listening checkable: transcripts, analysis, traceability from insight back to voice. Never let copy claim that outcomes are therefore legitimate or defensible. Legitimacy is earned by the organisation and its process; a traceable record of a rigged process is still a rigged process. dembrane refuses the arbiter position on purpose.
- **"Holds up under pressure" belongs to the participant.** It means a participant's contribution surviving dismissal by an expert, because they could stress-test it. It never means record integrity or audit trails. Do not conflate the two.
- **Do not use the word "incorruptible" in copy**, even though structural trustworthiness is the deep story.
- **Position before you publish.** dembrane has published critical positions on AI-mediated deliberation. Systems that generate consensus statements *for* participants, and AI that smooths or softens language before it reaches the recipient, are critique targets, not endorsements; cite them only as contrast. Before citing any AI-and-deliberation research, check the deliberative technologies paper's stance with the team.
- **The model never pre-writes what a room must author.** The same position gates product and demo ideas: no synthetic previews of a customer's own outcome document. Clearly-fictional exemplars are fine; pre-drafts of the real thing are not.
- **Copy must never undercut the privacy promises**, in particular "never trained on your data".

## Visual identity

Direction since early 2026: down-to-earth, human, approachable. Bright accents on off-white, not muted corporate pastels. Not subtle; alive.

### Palette

| Token | Hex | Use |
|---|---|---|
| parchment | `#F6F4F1` | backgrounds |
| graphite | `#2D2D2C` | text (never pure black) |
| institution blue | `#4169E1` | primary |
| hairline | `#E6E3DF` | borders, dividers |
| cyan | `#00FFFF` | accent |
| spring green | `#1EFFA1` | accent |
| mauve | `#FFC2FF` | accent |
| lime yellow | `#F4FF81` | accent |

Accents are decorative and categorical, never semantic. Green does not mean success; yellow does not mean warning. If you need semantic colours, define separate ones.

### Type

- **DM Sans** for everything. Body weight is **300, not 400**; this is the single biggest undocumented convention and it is why dembrane UI feels airy rather than corporate. 500 for emphasis, 600 for labels, 700 rare.
- Enable stylistic sets ss01 to ss06 (the warm single-storey a/g/u/y) where the rendering path allows it. Note Google Fonts' hosted DM Sans strips these; a local or self-hosted font file keeps them.
- Never bold for emphasis in brand copy; use institution blue or italics instead.
- Always left-aligned. Headings lean lowercase.
- Type scale is a perfect fourth (ratio 1.333).

### Shape and imagery

- Border radius 0 by default. Sharp corners everywhere; the `9999px` pill is reserved for primary action buttons. Nothing in between.
- A blue outline with blue text is allowed on anything pressable that needs to stand out; it reads as a secondary button. A blue fill means selected.
- Icons: PhosphorIcons.
- Real over abstract: real clients, real events, people in dialogue over product screenshots. Video over stills.

### Navigation

- A page is one thing. No tabs or other subdivisions inside a page to switch between its parts.
- An area with several parts gets them in the sidebar: the area drills in, with a back link at the top and one item per part (Settings and Workspace settings work this way).
- Each part has its own address, heading and browser title, so a link lands on it and the sidebar shows where you are.
- A task with steps (setting something up, importing) may be its own page with its steps on it; it ends on the page it set up.

### Risky actions

Guard each action by what a slip costs. Guarding more than this trains people to click through the ones that matter.

- Everyday (save, rename, add): no confirmation; the result shows where the click happened.
- Weighty (remove a member, delete a role, delete with a restore window): one dialog naming what happens and to whom; the button repeats the verb.
- Risky (stop requiring Microsoft sign-in; while it is required, remove the connection or any verified domain, or change the tenant or app; remove the owners' backup; turn off or lengthen the session timeout; delete permanently; shorten audit retention or the time to restore): its own section at the end of the page, a dialog naming who is affected, typing the name or domain, signing in again after 10 minutes, a red button, an audit entry, and an email to every owner. A control on one item or one value keeps its place and its dialog carries the guard.
- The guard is enforced by the server on every route to the same outcome, including support's, which needs a fresh sign-in too and never an API key.

## Working with named people

When output will be published under a real person's name (a comment, a reply, a post), keep it to 2 to 4 sentences in their voice and strip any AI scaffolding. Longer drafts go to the person to edit and paste themselves. And spell-check everything before it propagates into filenames, titles, and links.

Internally, Jorim, Eve, and Sameer are collectively "the board" in team docs. Not "principals" (too formal), not "the C-suite" (too corporate for a small team). Formally: Eve is CEO, Sameer is CTO, Jorim is COO.

## The standing rule

Not a rulebook. If something serves the brand better by bending a guideline, bend it. When in doubt, ask: does this feel approachable, grounded, and human? Does it invite people in?
