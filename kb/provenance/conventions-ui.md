# provenance: conventions-ui

twin of kb/conventions-ui.md. the body states the current rules clean; this file
carries origin and evidence: oz quotes, dates, incidents, attribution,
and superseded/conflicting entries, verbatim.

## node genesis

provenance: moved verbatim from ~/AGENTS.md 2026-12-22 aggressive trim (oz approved 2026-12-22 01:13 cst: provenance in casu, lean working file). each bullet retains its original oz quote/date/incident. AGENTS.md keeps the binding short form; this file is the runbook/incident layer. superseded entries (vercel cli saga, resolved cloudzy guest agent, spent eyeball waiver, template placeholders) are retained here marked by their own text as historical, not binding.

## original bullets, verbatim (pre-cleanup)

each bullet below is copied exactly as it stood in the body before the
provenance-twin cleanup, including superseded entries the body no
longer carries. nothing was dropped in the move.

### mobile-first + sensible desktop, every project

- mobile-first + sensible desktop, every project (oz, Dec 20, 2026 ~23:49 cst, restating earlier discussion): all projects going forward include a sane mobile-first layout and a sensible desktop interface. mobile default is the core surface only, plumbing behind expandables; no desktop form zoomed into a phone, no horizontal overflow/clipping at 390px, input reachable. harness chat screenshot Dec 20 is the failure case.

### expandable settings pattern

- expandable settings pattern (oz, Dec 18, 2026 ~15:13 cst): in all interfaces, if a settings area has more than two or three items, put them in an expandable area with a heading you click to expand. immediate case was card-bus settings on the approve interface; same message, oz also wants a way to explore past and pending approvals from the approve interface.

### Google Fonts breaks spaces

- Google Fonts breaks spaces (oz's hypothesis, Dec 8, 2026 — untested): any space that hangs trying to load fonts.googleapis.com / fonts.gstatic.com won't open. The old record blamed the Lenovo; oz's hypothesis is it's the Muse app, not the machine — Google Fonts are fine on regular websites. The observations so far conflate the two (spaces were opened in the Muse app on the Lenovo), so it's unproven either way. Tests that would settle it: the same space in the Muse app on another machine, or in a regular browser on the Lenovo. Fix for spaces is to strip external font loading entirely — system font stacks, or self-hosted woff2 (as the ipa-playground Vercel port does). Check for this first whenever a space won't open.

### subdirectory apps

- subdirectory apps: asset paths must be absolute from the site root (`/hardchats/style.css`), never relative (`./style.css`). at `/hardchats` without a trailing slash the browser resolves `./` to `/`, so the css/js 404 and the page loads unstyled with no login form at all — exactly what happened to hardchats Nov 29, 2026, caught by the browser check and fixed by absolutizing the paths. the hub link itself points at the no-slash URL, so this bites on the first click.

### contenteditable editors

- contenteditable editors: `Range.toString()` does NOT count line boundaries, so a caret offset computed from it undercounts by one per line crossed and the caret snaps back to the line start (words type out reversed after Enter). Count the caret the same way you restore it — walk the DOM counting text chars plus one per line div.

### drag and drop

- drag and drop (oz, Dec 4, 2026): anything that accepts file uploads must always support drag and drop, not just a file picker. check for this on every upload surface, gigglebitch first (image + .glitch preset).

### mobile interface early

- mobile interface early (oz, Dec 8, 2026): every project gets a mobile interface as an early requirement, not a later retrofit — they all end up needing one eventually, so building it late costs more than building it first. phone layout + touch targets from the start, verified at phone width early. mobile-first where it fits; where a tool is desktop-shaped, still a usable phone layout, not a broken one.

### autocomplete

- autocomplete (oz, Dec 10, 2026): never put `autocomplete="off"` on any input, anywhere — it blocks password managers from autofilling, and that was the whole reason bitwarden wouldn't fill the passcode entries. password/passcode fields get `autocomplete="current-password"` (or `"new-password"` for a genuinely new one); any other input just leaves the attribute out. bitwarden can autofill a bare password field with no `name` attribute and no `<form>` around it — the name/form are not the blocker, the `off` is. check for `autocomplete="off"` across all projects whenever touching a login or passcode input. **proven pattern (oz, Dec 11, 2026 ~15:52 CST): bitwarden autofill works when bitwarden itself detects and saves the login on first login, rather than oz saving it manually in the vault. it saved la.playa with "Oz" as the hidden username field, and then prompted and autocompleted the passcode. a manually saved vault entry only offered copy, never autofill, even with a correct form (real <form>, name="password", autocomplete="current-password", hidden username oz) and even with a visible username (tested Dec 10, failed, reverted). for each other property: log in once manually, let bitwarden detect and save it, then it autofills. do not hand-create the vault entry.**

### 343-engine checkout branch

- 343-engine checkout branch (Dec 10, 2026): the ~/workspace/343-engine working tree is shared with the mobile-layout feature branch (another chat's work) — it may be checked out on `mobile-layout` when you arrive. always `git branch --show-current` before committing deploy work, and `git checkout embed` first; a commit landed on mobile-layout once (a5aa31e) and had to be cherry-picked onto embed (61101db) before the deploy was real. switch back to mobile-layout when done so the other chat's tree is undisturbed.

### theme + palette + font selector everywhere

- theme + palette + font selector everywhere (oz, Dec 11, 2026): every new hub property ships with the theme/palette/font selector pattern - nothing locked to one look. themes are global across the site, a shared resource like the fonts; the dashboard's 13 themes are the global set. themes are reskins, palettes are sub-themes, font follows theme with manual override sticking until next theme change. trackist is excluded (its own design language) as long as it includes a hub theme. the hub itself gets the selector too, but as an easter egg (oz, Dec 11, 2026): hub design language is the default face, dedicated users who work out how get to change it - mechanism chosen (oz, Dec 11, 2026): poke the pet mini-glitch in the upper left until the selector reveals itself. **skins above themes (oz, Dec 21, 2026 ~02:11 CST): winamp-style skins substantially reconstruct overall structure/form, not function — e.g. casu-deck skins not based around an appbar at all, hud-element layouts; same commands underneath. transparent appbar is a legitimate skin/theme move when chosen, not when accidental. pet settings bundled inside theme picker (restated Dec 21 ~03:22 CST, orig Dec 19).

### lowercase typography site-wide

- lowercase typography site-wide (oz, Dec 11, 2026): every casuconsulto.click property defaults to lowercase typography everywhere, even and especially title copy — <title>, og:title, twitter:title, headings, display copy. surfaced when a shared trackist link read "Trackist Player". proper nouns in body copy keep their casing; display/title typography does not get title case.

### la.playa means both

- la.playa means both (oz, Dec 17, 2026 13:44 CST): when oz references la.playa he means casu-deck module and web player both; disambiguate by context (desktop-only = casu-deck, etc.), otherwise apply to both / relay both chats.

### desktop↔web pet parity is bidirectional

- desktop↔web pet parity is bidirectional (oz, Dec 19, 2026 ~14:47 cst, relayed via casu-deck chat): everything done with the desktop pet (casu-deck) translates to the web pet too, and vice versa — cat acts, toy following him out of his container on scroll, carry/throw/catch/shrink, act stacking, idle ungating. desktop-only exceptions get named, not faked (window-rect panes, per-app awareness, keyboard hook, tray/keybind, always-on-top). shared act ids mirror across desktop/web (cat-* names, converged Dec 19; stored actionWeights migrate via LEGACY_ACT_IDS). pet is mostly a cat (tacitus glitch cat) with dog-like toy/fetch features.

### casu-deck module boundary rule

- casu-deck module boundary rule (oz, Dec 19, 2026 ~15:43 cst): anything that pops up a window/interface of its own can be its own hotswappable module, so changing one doesn't change everything else; headless services qualify too — keybinds first among those (own module, no graphical shell, swap must unregister old hotkeys before registering new or it 1409s against itself). candidates named in chat: keybinds, irc, approvals, palette, prompt, options, library, cast, screenshots, search, toasts, themes later. tier-2 lane owns spec/build order (entry-type bug, host proof, then extractions).

### per-artifact build history

- per-artifact build history (oz, Dec 19, 2026 ~15:27 cst): each casu-deck artifact/module carries its own build history/version, not the shell's — la.pet is not "on build 272" just because the shell is.

### panel/mobile layout rules

- panel/mobile layout rules (oz, Dec 19, 2026 ~23:18–23:28 cst, infra admin panel): page itself is mobile-width and never sideways-scrolls; individual elements scroll in place only if they can't have a mobile redesign that makes sense — redesign first (stacked labeled cards over wide tables), contained scroll is the fallback. long panels split mega-sections apart, sections start collapsed with count badges, and global search + per-section filtering are expected, not extras. auth controls are state-aware: only applicable buttons show (logged in + passkey enrolled = log out only; logged out + none enrolled = no passkey offer), and the passcode field is hidden entirely when logged in, not disabled. buttons must read as buttons: full-width stacked tap targets on mobile, not tiny tags.

### static-first judge/elicit/review surfaces

- static-first judge/elicit/review surfaces (oz, Dec 22, 2026 21:45 cst, "can we just build it properly"): js-rendered-only surfaces handed to oz as files are broken by default in his ios in-app file viewer, which does not run the script (markus a/b judge.html rendered header-only, pairs invisible, no scroll). any judge/elicit/review surface ships static-first — all items in html markup, readable with no js — with js as enhancement only (verdict taps, on-device save, progress, export). prefer a real dev web surface via the driver over a loose file; in-chat widget is fallback, not the build. (elicit = the feedback system formerly ratify; oz renamed it dec 22, 2026 23:04 cst, "call it elicit".)

### collapsible sections + pagination mandatory

- oz, 2026-12-29 17:14 cst: "collapsible sections are probably one of the most important things that we should include in that because like I hate going through like a billion cards and not being able to collapse it. collapsing and pagination are really good."

### only offer usable controls

- oz, 2027-01-01 10:55 cst, on auth account page "pair device (step-up required)" button: "this should just not be offered if a step up is required, and when there is no step up, it sohuld just say pair device. you have a tendency to do this where you will expose controls that can't be used and put information on them rather than just only exposing them when it if possible to use them"
