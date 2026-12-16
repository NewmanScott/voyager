---
name: Voyager
description: See the network route to a website, replayed on a globe.
colors:
  space: "#0b1020"
  surface: "#10172a"
  raised: "#172038"
  line: "#26314d"
  edge: "#5d6988"
  text: "#e7ecf6"
  muted: "#a3aec6"
  faint: "#7f8aa5"
  amber: "#ffb357"
  amber-ink: "#1b1204"
  warn: "#f5c451"
  danger: "#ff8a80"
  data-blue: "#7fb0ec"
  land: "#24483f"
  ocean: "#131c36"
  land-outline: "#4f7d70"
  packet: "#fff4e0"
  viewer-blue: "#7cb8ff"
typography:
  name:
    fontFamily: "system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    letterSpacing: "-0.01em"
  lesson-heading:
    fontFamily: "system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: 1.25
  body:
    fontFamily: "system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "tnum"
  label:
    fontFamily: "system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    letterSpacing: "0.02em"
  small:
    fontFamily: "system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
  fine:
    fontFamily: "system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 400
rounded:
  xs: "0.125rem"
  sm: "0.25rem"
  md: "0.375rem"
  lg: "0.5rem"
  sheet: "1rem"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "0.75rem"
  lg: "1rem"
  panel: "1.25rem"
components:
  button:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "0.35rem 0.8rem"
    height: "2.25rem"
  button-primary:
    backgroundColor: "{colors.text}"
    textColor: "{colors.space}"
    rounded: "{rounded.md}"
    padding: "0.35rem 0.8rem"
    height: "2.25rem"
  input-url:
    backgroundColor: "{colors.space}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "0.35rem 0.6rem"
    height: "2.25rem"
  tab:
    textColor: "{colors.muted}"
    typography: "{typography.body}"
    padding: "0 0.6rem"
    height: "2.75rem"
  tab-selected:
    textColor: "{colors.text}"
  hop-chip:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    typography: "{typography.small}"
    rounded: "{rounded.lg}"
    padding: "0.375rem 0.625rem"
  hop-popup:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "0.5rem 0.75rem"
  replay-icon-button:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    size: "2.25rem"
---

# Design System: Voyager

## Overview

**Creative North Star: "The Night-Side Console"**

Voyager is an instrument read at night: one dark console wrapped around a globe hanging in its own space. The page and the stage are the same colour (the globe's space, #0b1020), so the docked panel, the globe and the Hop strip read as one scene rather than a page with a picture on it. The globe is the hero (PRODUCT.md principle 5); everything else is quiet, tabular and exact, the way a measuring instrument is, so the Viewer's eye goes to the Route and to the numbers this Trace measured.

Colour carries meaning, never mood. Amber is the arcs' colour and nothing else may borrow it except selection and focus; measured data has its own blue; warnings are yellow and failures salmon. Decoration is allowed only where it can't be mistaken for data and never moves while the Viewer reads: still stars behind the globe, and the Trace summary's numbers counting up once as they arrive (FR-45). Reduced motion gets no motion at all beyond what the Viewer starts.

Rejected on purpose: a light theme, a brand mark or logo, gradient or glowing text, glass panels, cards as page structure, any amber that isn't selection or focus, and animation that loops behind reading.

**Key Characteristics:**
- One dark world; page background is the globe's own space.
- Flat tonal layers (space, surface, raised) separated by hairlines, not shadows.
- Amber means "selected" or "focused", nothing else.
- Tabular numerals everywhere; system UI type, small and dense.
- Desktop console, phone bottom sheet; the globe always in view.

## Colors

A night palette of three blue-black layers, cool grey text, one warm accent reserved for selection, and data colours kept apart from it.

### Primary
- **Arc Amber** (#ffb357): the selected tab's underline, a selected chip or hop row, every focus ring, the caret and accent-colour. Never a button fill, never data. Text on it uses **Amber Ink** (#1b1204).
- **Route Orange** (#ffaa50, as `rgb(255 170 80)`): on the globe only, the Route's arcs (90%, 35% when faint), the shaded countries of country-only Hops (20%; 40% highlighted or selected, 10% faint) and their outlines (35%). It is the Route itself, the one warm hue on the globe, so the packet and the panel never borrow it (#68).

### Secondary
- **Data Blue** (#7fb0ec): measured values that need a colour of their own: average RTT on Hop chips, the DNS "Destination" badge (with Space as its ink), the round-trip and waterfall figures in Lessons.
- **Viewer Blue** (#7cb8ff): only the Viewer Location's open ring on the globe, so it never reads as part of the Route.
- **Packet Pale** (#fff4e0): the Replay's packet (ringed in Space to stand off its arc) and the current chip's dot. No glow, and never amber (#68).

### Neutral
- **Space** (#0b1020): the page, the stage and the globe's surroundings; also the URL field's well and the ink on light buttons.
- **Surface** (#10172a): the docked panel and the bottom sheet.
- **Raised** (#172038): buttons, chips, popups, dialogs and the Hops count badge.
- **Hairline** (#26314d): every divider, panel edge and quiet border.
- **Control Edge** (#5d6988): edges that must reach 3:1 against the panel (the URL field, the Destination chip, the strip's connecting lines).
- **Text** (#e7ecf6), **Muted** (#a3aec6) for labels and secondary lines, **Faint** (#7f8aa5) for hints, placeholders and credits.
- **Land** (#24483f) with **Land Outline** (#4f7d70): the globe's continents, deliberately dull so the arcs carry the eye.
- **Ocean** (#131c36): the globe's sphere, a tone just above Space so the globe reads as a body, never a hole in the sky; matte, with no specular highlight (#68).
- **Warn** (#f5c451) for Warnings and "Not placed" reasons; **Danger** (#ff8a80) for the error box.

### Named Rules
**The Amber Means Selected Rule.** On the page, if it is amber, the Viewer selected or focused it. Measured data, buttons and decoration never use amber; on the globe only the Route itself is drawn in Route Orange.

**The One Space Rule.** The page, the stage and the globe's canvas share Space (#0b1020); the globe's canvas is clear so the stars behind it and the page are one sky.

## Typography

**Body, Display and Label Fonts:** the platform's own UI face (`system-ui, sans-serif`), with tabular numerals set on the root so every measured number lines up. No webfont: the product's identity is open (PRODUCT.md) and the type stays out of the globe's way. Monospace only for addresses and code (`<code>`), where it is data, not costume.

### Hierarchy
- **Name** (700, 1.25rem, -0.01em): "Voyager" in the panel header, the only display-like text.
- **Lesson Heading** (700, 1.375rem, line-height 1.25, balanced): the open Lesson's heading in the Walkthrough, which takes focus.
- **Body** (400, 0.875rem, line-height 1.45): tab content, Lessons, panels, tabs. Explanatory lines keep to about 40ch.
- **Label** (600, 0.8125rem, +0.02em, Muted): panel headings (`h2`), the URL field's label, table headers. Quiet labels over the content they head, never eyebrows.
- **Small** (0.75rem): chips, Replay controls, server status, the globe caption.
- **Fine** (0.6875rem, Faint): the credits line and the Replay hint.

## Layout

A two-region console on wide screens: a docked panel (`minmax(22rem, 27rem)`) on the left and the stage filling the rest, the whole page exactly `100dvh` and never scrolling. Only the panel's tab content scrolls, with a stable scrollbar gutter. The panel stacks header, URL form, server status, phase indicator, any error box, then the tabs, with the credits at its foot. The stage stacks the globe (zoom controls bottom right, "Locations are approximate." bottom left) over the Hop strip's band, which holds the Replay controls, a hairline, then the chips scrolling sideways with faded edges.

Below 47.5rem (760 px) the stage fills the screen and the panel becomes a bottom sheet (rounded top, lifted 0.75rem over the strip's band), collapsed to the header, URL form and phase indicator, or expanded to `min(66dvh, 100dvh - 18.5rem)` (at least 200 px of globe) with the tabs, its top folded to the name row, the URL field and the phase indicator with short stop labels; the strip sits just above it and Replay shrinks to play/pause.

Spacing is a tight rem rhythm: 0.25 and 0.5rem inside controls, 0.75rem between groups, 1 to 1.25rem panel padding, 1.5rem above a panel heading and 0.5rem below it.

## Elevation & Depth

Flat by default: depth is the three tonal layers (Space, Surface, Raised) and hairlines. Shadows appear only on things that float over the globe or the stage.

**Shadow Vocabulary**
- Popup (`0 8px 24px rgb(0 0 0 / 45%)`): Hop popups and a shaded country's list.
- Dialog (`0 16px 48px rgb(0 0 0 / 55%)`): About & privacy.
- Sheet (`0 -0.5rem 1.5rem rgb(0 0 0 / 40%)`): the phone's bottom sheet over the strip.

**The Nothing Floats Without a Reason Rule.** A shadow means the element sits over the globe or the stage. Panels, chips and buttons stay flat.

## Shapes

Gently rounded, small radii: 0.375rem for buttons, inputs, popups and the error and Warning boxes; 0.5rem for Hop chips; 0.25rem for badges and the Hops count; 1rem only for the bottom sheet's top corners. Borders are 1px hairlines; a Silent or Internal Hop's chip has a dashed border and no fill, present on the Route but not a place. On the globe, markers are small so they mark a place without covering it (#78): a Hop is an 8px circle, the Origin a 9px diamond and the Destination an 11px triangle, each cut out of the space with a 1.5px Space border and given a hit area about 7px wider than the dot on every side.

## Components

**Buttons.** Quiet raised controls: Raised fill, Hairline border, 0.375rem radius, at least 2.25rem tall; hover brightens the border to Faint; disabled drops to 60% opacity. The page's one main action ("Trace route", "Walk through this Trace") is light: Text fill with Space ink, never amber. Link-styled buttons ("Explain …", "About & privacy") are underlined text with a Faint underline that brightens on hover.

**URL field.** A Space well with a Control Edge border, amber caret, Faint placeholder, beside the primary button.

**Tabs.** Text tabs on a hairline, Muted until selected; selected is Text, weight 600, with a 2px amber underline. The Hops tab carries a small Raised count badge.

**Hop chips (signature).** A row of small Raised cards joined by Control Edge lines: "Hop N" in Muted, the place in 600 Text, the average RTT in Data Blue. Hover or highlight brightens the border; selected is an amber border over an amber-tinted fill; the Replay's current Hop gets a Text border and the pale packet dot; the Destination says so in words with a Control Edge border.

**Replay controls.** At the strip's left end, one row: drawn play/pause and restart icon buttons (2.25rem square, the page's button size, named for assistive technology) and one compact native Speed select (0.25× to 4×). The Faint hint "A replay of measured round-trip times, not live packets." sits in the globe's caption row beside "Locations are approximate.", and describes play/pause for assistive technology (#68).

**Hop popup.** A Raised box with the Popup shadow: the Hop's title (Body size, 700), a two-column definition list (Muted terms), the location source in Muted and a "Not placed" reason in Warn. Text at Label size (0.8125rem); denser on a phone (0.75rem) so it leaves the globe room.

**Notices.** Warnings in a Warn-tinted box with a Warn hairline; the error box in Danger tones, always first in the panel.

**Decoration.** Still, faint white stars behind the globe, drawn once onto a canvas (no twinkle, no shooting stars, no animation frames), hidden from assistive technology; the Trace summary's Hop total and total RTT count up once for about a second (NGXUI number ticker), shown at once under reduced motion.

## Do's and Don'ts

### Do:
- **Do** keep the page, the stage and the globe's surroundings on Space (#0b1020).
- **Do** use Arc Amber (#ffb357) only for selection and focus, including the 2px focus ring.
- **Do** give measured values Data Blue (#7fb0ec) when they need a colour.
- **Do** set numbers in tabular figures and say what is approximate or missing in words.
- **Do** keep the globe in view at every width: docked panel at 1100 px, bottom sheet at 390 px.
- **Do** make decoration still under reduced motion and hidden from assistive technology.

### Don't:
- **Don't** add a light theme, a logo, gradient text, glass panels or decorative glows.
- **Don't** fill a button with amber or draw data in amber.
- **Don't** let anything move behind the text the Viewer reads, or count a number up more than once.
- **Don't** add shadows to panels, chips or buttons; only what floats over the stage gets one.
- **Don't** use monospace except for addresses, hostnames and code.
