# Presentation sources

Copied from github.com/Dembrane/popcorn: `index.html`, `assets/app.js`,
`assets/planar.js`, `assets/styles.css`. First at commit 7c3d1cf (1 Sep 2026),
then re-merged at commit 8c23eba (5 Sep 2026) as a three-way merge against
7c3d1cf, so the embed patches below carried over without retyping.
`dembrane/popcorn/view.py` inlines the files the way upstream `tools/build.py`
does.

Patches carried on top of upstream, all guarded by `window.POPCORN_EMBED`:

- `fetchJson` reads every `data/<file>` from one `data/bundle.json` document
  (memoised for 250 ms), so a room full of viewers costs one request per poll
  instead of one per transcript. A hidden tab is a missing file in the bundle.
- Drag-and-drop ingestion and the localStorage restore are off: sessions from
  different projects share an origin here and must never bleed into each other.
- `renderQrPanel` draws `session.qr` (portal link as a brand QR, inline SVG
  with the logomark) on standalone pages. The Present shell safely regenerates
  the same configured URL in its shared frame.
- A tab whose file leaves the bundle leaves the deck (hosts hide tabs live).
- Host only: an unverified phrase with a `source` opens `showSourceTip`, the
  closest transcript passage, labelled as a reading aid, from the stage. The
  public bundle never carries `source`, so the room's page behaves exactly as
  upstream.
- `EMBED.version` makes the bundle request ask for a saved run, for replay.
- Presentation embeds accept a version 1 `dembrane-present-shell` bridge only
  from their configured parent origin, parent window and presentation id.
  `visibility` freezes and resumes stage and bilingual timers without
  unmounting; `block` selects only a configured Popcorn, Stakeholders or
  Tensions slide.
- The Present shell owns the whole persistent audience frame: navigation,
  notice, QR, localized progress and branding. Its deck embed suppresses those
  duplicate elements while retaining the stage and bridge behavior.
- The Present shell also owns the audience SSE subscription. Its validated
  `refresh` command enters the deck's coalesced, serialized bundle reader;
  shell-controlled embeds open no additional event stream or polling loop.
  The standalone deck retains its own SSE connection. Reads wait beyond the
  server cache window, including reconnect recovery, and preserve playback.
- After each applied bundle, the deck posts a version 1
  `dembrane-present-deck` `ready` event with its presentation id and a local
  revision. The shell replays visibility and block selection after validating
  the child window and origin.
- A version 1 `chrome` event carries localized progress, branding and QR
  labels as plain text. The shell validates the child window, origin and
  presentation id and renders these in its shared frame without HTML transfer.
- The empty-stage line says when a finished read found nothing (#1043).
- While the host presents fullscreen (`dembrane:popcorn:presenting`), the
  bundle request carries `view=room` and the server answers with the room's
  bundle: neutral labels, no passages, no links.
- A settled popcorn file is still applied when its revision or translation
  identity changes. A translation can arrive without another analysis
  revision; its target, policy and source identity also participate in the
  update check.
- Quotation marks only for a phrase the bundle marks `verbatim` (the room's
  words, word for word). A rooted paraphrase is plain; the disclaimer under
  the stage says so. Upstream draws marks on any `quoteId`.
- `?present=1` on the host view is the presenter view: `presenting` from the
  first paint, the room's bundle, no host affordance. The postMessage bridge
  (`dembrane:popcorn:presenting`, `dembrane:popcorn:settings`), the tab
  hide and show buttons and the QR corner are gone: every host control lives
  in the dashboard, and the deck edits nothing.
- The empty stage counts 3, 2, 1 to the first popcorn while the first read
  is in flight and holds the first phrase until the count ends; past the
  count with nothing landed it shows a spinner and sends one beacon
  (`data/latency`, `{ms}`) from the host's view.
- On standalone pages the QR panel floats over the whole deck on `body` (`position: fixed`,
  bottom right), whichever tab is up, foldable to a chip with its own button
  (the fold remembered in `localStorage` per path). A scroll into the keys
  shrinks it and sits its bottom edge on the top of the keys strip, following
  the strip as it slides; the moment the details (`.pop-tail`, `.deck-tail`)
  enter the viewport it is gone, so it never covers them; it comes back on
  the way up. The dashboard only says whether it is on; upstream draws it
  inside the popcorn stage with no controls. Presentation-shell embeds use the
  equivalent foldable QR in the shell's shared content frame.
- How the stage plays is one switch (`#pop-shuffle`, styled like a Mantine
  switch): off is upstream's "in order of time", charcoal, the thumb carrying
  the timer icon and the label reading "in order"; on is "at random", blue,
  the shuffle icon and "shuffle". Flipping it sends every phrase on stage off,
  so the new order starts clean. In order of time the cursor moves only once the
  phrase is on stage (`commit` after `spawnPop` returns true), so a spawn
  that finds no free band no longer skips a phrase. Upstream had two buttons
  and advanced the cursor before spawning.
- The tally lives in the footer: `renderProgress` prints popcorns, validated,
  held back and `reading n of m` after the conversation count. The controlled
  embed sends that localized plain text to its shared shell footer. The
  disclaimer is a callout at the bottom of the popcorn tab's scroll, under
  the long list. The count beside the search shows only the search result
  and what is hidden.
- Any change to a popcorn file redraws the list and the phrases on stage
  (`popcornStamp`, `refreshLivePops`): the second pass changes quotes, kinds
  and marks without changing the count, so the count alone was not the
  signal and a validated phrase stayed plain until the next interaction.
  The file stamp includes each phrase's `quoteId` and `source`: deck quote
  ids are minted per bundle and can renumber while the phrases stay put, and
  a settled file kept on an unchanged stamp then cited another conversation's
  quotes. `pollQuotes` reads `quotes.json` from the same bundle as the files.
- The long list's count is a tally: popcorns, validated (with a `quoteId`),
  held back (`held_back` per file), and `reading n of m` while a second pass
  runs.
- One phrase size (`data-weight` 2, stepped down to 1 only to fit): the
  bundle carries no weight.
- `sample/` holds upstream `data/` verbatim for the Try it view.
- `flow.html` is not upstream: the account of what the tick does, served at
  `view/flow/` while `SERVE_API_DOCS` is on; the footer links to it when the
  host bundle says so (`session.host.flow`).
- A prospect's demo (`session.demo.continue_url`, set when staff publish a
  demo with sign-in) leads on to the prospect's own organisation: one line in
  the footer on every slide, and the same line under the last opening
  screen's button (`renderDemoNext`, `demo.next`). Only the public page shows
  it; the host's deck and Present shell embeds do not.

Two things upstream's 8c23eba merge changed on purpose:

- The long list is upstream's new one (grouped by conversation in time order,
  with hide toggles per phrase and per conversation, a histogram timeline with
  a crop window and a grip, the kind legend as a filter). The earlier
  platform-only grouping of the old list was superseded by it and dropped.
- Tensions render `knot` when the analysis provides one and fall back to the
  platform's `narrative` paragraph (`.tension-narrative` kept in styles.css),
  because the platform's tensions prompt still writes `narrative` and
  `toResolve`. Popcorn items carry `kind`, `question`, `qualifiers` and
  `quoteId` from the bundle; the icons, the one-word tooltip, the legend filter
  and the restored question mark need nothing beyond those fields.

To take a new upstream version: `git merge-file` the new files against the
upstream commit named here, resolve to upstream where the platform-only
change was superseded, re-check every patch above, and update the commit here.

Bilingual Popcorn patch: a translated bundle keeps `phrase` as the canonical
source text and attaches a policy-versioned `translation` to the same item.
The stage always renders the original first. Each visible language gets 3
seconds plus 0.5 seconds per word. Both states share one identity, position,
evidence link and focus target. An unheld appearance is capped at 24 seconds;
when both full intervals cannot fit, the translation takes the next fair slot.
Evidence, page visibility and the presentation shell pause both stage and
language timers. Reduced motion keeps the same intervals with an instant
handoff.

The pop (September 19th 2026, after the host's storyboard: pop..., tension
builds, wiggle!, Explode!, Land, FLLLLIP, Land). A phrase arrives as popcorn
does, over `playback.enterMs` (1300 ms). A kernel, a small and slightly odd circle of
the phrase's colour, no outline, appears where the phrase is about to land and is
what draws the eye; it sits there and swells twice while the tension builds,
wiggles for a fifth of a second, and is blown apart as the phrase explodes out
of it, off the screen towards the room (`translateZ` under a 900 px
perspective). The phrase comes back down, squashes on landing and settles at
its tilt. The first read interval starts once the words can be read.

Translations stack. An item carries `translations: [{language, text}]`, one
per language the host asked for (a bundle from before that carries a single
`translation`, read as a list of one). After the room's own words the phrase
pops again once per language, in random order, each with its full read: a
knock, as if a neighbour went off underneath it: no wind-up, a jolt and a kick
of rotation, then thrown up off the screen with most of the height and most of
the turn at once, tumbling top over bottom (`playback.flipMs`, 620 ms) to
edge-on, a thin line, 36% of the way in, which is when the words change; down
hard on the other side, a squash and an over-lean, a little hop, and it
settles where it was, in the next language, leaning the other way. Which way
it tumbles (`--flip-dir`) and how it was caught (`--kick`) are random per flip,
so a stage of phrases never flips in step. The earlier even parabola with a
squat read as heavy and architectural (host, September 19th 2026). On the lean: the tilt crosses over during the turn, as it
would on the back of a tilted card. It turns about its horizontal axis because
phrases are wider than they are tall: about the upright axis a wide card swung
through too much depth (host, September 19th 2026). A phrase shown in translation ends with Phosphor's translate mark,
named for screen readers by `translation.done`, followed by the language code
when more than one language is on the go; there is no Original or Translation
caption. Languages that do not fit the 24-second appearance, or that land
after the phrase has left the stage (they arrive batch by batch over SSE), are
owed the next fair slot: that appearance opens on one owed language and pops
through the rest. A held phrase keeps turning through every language, the
room's own included. The shell's pause holds the animations as well as the
timers (`.screen-frozen`), and reduced motion keeps the intervals with no
kernel, no jump and an instant change of words. The entrance is a class
(`pop-enter`) the page removes when it has played, because an animation left
on the element would start over each time a flip hands it back.

Opening patch: session.intro, session.disclosure and session.notice carry
host-written opening copy for any session: an intro, a disclosure with an
optional follow-up screen, then the countdown, and a notice bar that stays
across tabs and can reopen the opening. session.data is a last opening
screen, "what happens to your data", drawn from `illustrations/` beside the
page; its words come from the server. The bundle always includes the
disclosure and notice when session.demo.synthetic is set, and inside the
deck a demo reads like a real run: the frame and the opening carry its
provenance. A demo's QR opens dembrane's sales portal.

Localisation patch: the page's own words live in `I18N` at the top of app.js
(en and nl), with the de, fr, es, it, uk and cs audience dictionaries in
`audience-i18n.js`. A language has the same keys, and a missing key falls back
to English. They are read with `tr` and `trn` in session.language,
never applied to data. Counted strings pick their form with
`Intl.PluralRules`, and sentence templates (the stakeholder prose, relation
sentences, counts) keep word order and casing per language. session.date_iso
is formatted in that language and `<html lang>` follows it. With
session.translation the tally and the disclaimer say the texts were
translated (and how many are still pending), and the quote sentence calls
the quotes translations; a synthetic demo's disclaimer says its popcorns are
fictional. The opening's screens are history entries, `#intro/N`: back steps
back, a fresh load starts at screen 1, and an address never reaches a screen
this page load has not shown.

The six audience dictionaries are draft translations and require native-speaker
review before deployment, with particular attention to Ukrainian and Czech
plural forms. Automated tests enforce key and placeholder coverage, not wording.

Dark theme patch: the room screen has a dark mode, and the switch is on the
screen itself, in the footer beside play and fullscreen. The session carries no
theme. The shell remembers the choice per browser and tells this page over the
versioned bridge: `{command: "theme", theme: "light" | "dark"}`, handled beside
`visibility`, which writes `<html data-theme>`. On its own this page reads
`?theme=dark` from its address at first paint and nothing else; that is also
how the shell spares a dark room a light first paint, so the address is fixed
when the deck is mounted and a later flip travels as a command rather than a
reload. The sheet's tokens are named for their colour and used for their role,
so `:root[data-theme="dark"]` redefines them by role rather than renaming them:
`--parchment` is the ground (`#000000`, the app's AMOLED dark, with `--paper` `#161615` a step up),
`--graphite` is the ink (`#F6F4F1`), and `--hairline`, `--ink-soft`,
`--ink-faint` and `--brand-grey` follow. `--blue` lifts to `#7C9BFF` wherever
blue is read as text or drawn as a hairline. `--qr-card` and `--qr-ink` turn
over with the room: the portal panel is a dark card with light modules in a
dark room, because the card's padding is the code's quiet zone and has to carry
the colour the modules are drawn on. The server draws the code as one stroked
path over a transparent field, so `.qr-image svg path` takes its stroke from
`--qr-ink`; the white disc behind the logomark is a circle and stays light in
both rooms. Three tokens are pinned in the base `:root` and never redefined,
because what they colour is an object in the room rather than a surface of the
page: `--on-marker` (graphite on a bright marker, because a highlighted phrase
is a sticky note and a sticky note does not invert), and `--blue-fill` with
`--on-blue` (a filled blue surface keeps `#4169E1` with parchment on it: the
notice bar, the continue button, the blue tension pole). The knob of the
shuffle switch is the same kind of object and keeps its own light literals.
The markers themselves do not move. The data-policy illustrations are dark
strokes on transparency, so each has a dark twin beside it (`<name>-dark.webp`:
light strokes, dark paper, the same fills, made by
`scripts/popcorn_dark_illustrations.py`) and the theme shows one of the pair, and the stakeholder legend's swatches read their fills from the
tokens rather than from literals.

- The Present bridge treats repeated current-block messages as acknowledgements, preserving the live phrase and bilingual timers across reconnects. The React room shell provides pause/resume through the timer-preserving visibility command.
- The `opening` message to the shell carries `locked` while a synthetic demo's disclosure has not been continued through. The shell disables its result tabs for as long, since the deck refuses `dismiss-opening` then. The host's preview on the Present page is exempt: the session-only deck routes set `EMBED.preview` when the shell asks with `?preview=1`, and that deck neither locks nor refuses. The room's public link never carries it.
- `armPopTimer` holds a timer armed while the screen is frozen and owes it in full on thaw, so data that lands during a pause (a translation over SSE) cannot run the bilingual handoff behind the paused screen.
- The stakeholder map renders neither upstream's search bar nor its detail slider: the room sees every group at full detail. The ladder, `state.stakeDetail` and the search wiring stay in place, inert without their inputs, so an upstream merge still applies.
- The stakeholder map's node cards carry the name only (plus the inferred marker); the role line and its styles are gone. Relation labels and tooltips keep their descriptions, and a group's own slide still shows role and stake. `bring.title` reads "who you could involve next" / "wie je nog zou kunnen betrekken".
- The opening slides are editable in place for a host. The shell sends `editing`; the deck then marks the intro title, subtitle, disclosure and invitation text `contenteditable`, posts an `edit` message with the field and value on commit, and never saves itself. The shell answers a failed save with `edit-rejected`, which restores the old words. Keys typed while editing do not reach the slide navigation, and a bundle refresh does not re-render a slide mid-edit. While editing, an optional field that is still empty (the intro subtitle, or a screen's text when it has none) keeps an empty element whose placeholder (`intro.addSubtitle`, `intro.addText`) is drawn by `:empty::before` from `data-placeholder`, so it is never saved as text; committing such a field empty clears it. Outside editing mode no such element is rendered, so the audience never sees it.
- On the stakeholders slide the map and its `.flow-key` own exactly the visible stage: the stage runs flush (`.stage.stage-fold`, padding zero) and a `.stake-fold` column inside it is `calc(100dvh - var(--deck-chrome))`, with a `100vh` declaration before it as the fallback. `measureDeckChrome()` in `app.js` sums the on-screen heights of `.topbar`, `.session-notice` and `.colophon` into `--deck-chrome`, so the Present shell (where all three are hidden) measures zero and the fold is the whole iframe. The map is `flex: 1 1 auto` with `height: auto`, which drops the dense inline height in this position, so `buildStakeMap` reads the taller container and re-solves at the new `W x H` (its cache is keyed by size, and the existing debounced resize re-render still applies). "Who you could involve next" is a sibling below the fold with its own generous padding, reached by scrolling. An open group's deck is unchanged: there the map stays in `.deck-tail` at its own `clamp` height, dense inline height included.
- Inside the Present shell the deck shares the room's side inset: `.present-shell` redefines `--pad-x` as `clamp(32px, 3vw, 48px)` (never narrower than the shell's side zones, which are this gutter), the same value the React room screen uses for its header, footer and map tab (`--audience-pad-x` in `AudienceScreen.module.css`). Everything the deck insets by `--pad-x` follows: the stage, the deck slides, the deck and popcorn tails, the keys strip, the stakeholders fold and its "who you could involve next", and the opening dialog. The deck iframe is flush to the left edge of the room, so the two edges line up exactly whenever the iframe is as wide as the window; with the QR card open the iframe is narrower, its own `3vw` is a few pixels smaller, and the match is approximate in the middle of the clamp. An exact match there would need the shell to pass its measured inset into the embed. Standalone and sample decks keep `clamp(24px, 4vw, 72px)`.
- The deck moves like a presentation (workstream 8). One `stepDeck(to)` goes through the opening's screens, then the slides, never round from the last to the first; previous from the first slide reopens the opening's last screen. Arrow keys, Page Up/Down, Space (next) and Home/End drive it, and a horizontal swipe does what the arrows do, except where something scrolls sideways itself (a row of slides) or in a field; keys typed into a field or an edited opening never move it. `finishOpening()` is the one way past the last screen (popcorn's countdown starts there). Inside the Present shell the deck does not act on a key or a swipe itself: it posts `navigate` (`to`: next, previous, first, last) and the shell, which holds the order (the map is its own tab), answers with `navigate` commands for the opening; `opening` messages carry `step` and `steps` so the shell's position counts the screens. There the opening has no Back or Continue (the shell's side zones and keys move it) and no `01 / 03` counter (the shell's footer counts); only the last screen keeps its Start. The opening's Continue/Start is a quiet outline everywhere, never the filled pill. Inside an open row of slides the arrows first move through its items and pass on at its ends.
- An embed chooses the tab the deck opens on with the address: `#tensions`, `#stakeholders`, `#recommendations` or `#popcorn` (the slide ids, the same in every language). Without an opening the boot route already honours it. With one, the opening still comes first and rewrites the address to `#intro/N`, so the hash is read once at load (`openingTarget`) and `finishOpening()` shows that tab instead of popcorn. A synthetic demo's disclosure is never skipped.
