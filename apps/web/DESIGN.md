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

<!-- impeccable:design-map -->
Name: Voyager
Colors: primary: amber #ffb357; secondary: data-blue #7fb0ec; neutral: space #0b1020; status: warn #f5c451; globe: land #24483f; primary: amber-ink #1b1204; secondary: packet #fff4e0 (+11 more in the sidecar)
Fonts: system-ui (name, lesson-heading, body, label, small, fine)
Type sizes: name 1.25rem, lesson-heading 1.375rem, body 0.875rem, label 0.8125rem, small 0.75rem, fine 0.6875rem
Spacing: xs 0.25rem, sm 0.5rem, md 0.75rem, lg 1rem, panel 1.25rem
Radius: xs 0.125rem, sm 0.25rem, md 0.375rem, lg 0.5rem, sheet 1rem
North Star: "The Night-Side Console"
Rules:
- The Amber Means Selected Rule. On the page, if it is amber, the Viewer selected or focused it.
- The One Space Rule. The page, the stage and the globe's canvas share Space (#0b1020); the globe's canvas is clear so the stars behind it and the page are one sky.
- The Nothing Floats Without a Reason Rule. A shadow means the element sits over the globe or the stage.
Don't:
- Don't add a light theme, a logo, gradient text, glass panels or decorative glows.
- Don't fill a button with amber or draw data in amber.
- Don't let anything move behind the text the Viewer reads, or count a number up more than once.
- Don't add shadows to panels, chips or buttons; only what floats over the stage gets one.
- Don't use monospace except for addresses, hostnames and code.
Do:
- Do keep the page, the stage and the globe's surroundings on Space (#0b1020).
- Do use Arc Amber (#ffb357) only for selection and focus, including the 2px focus ring.
- Do give measured values Data Blue (#7fb0ec) when they need a colour.
- Do set numbers in tabular figures and say what is approximate or missing in words.
- Do keep the globe in view at every width: docked panel at 1100 px, bottom sheet at 390 px.
- Do make decoration still under reduced motion and hidden from assistive technology.
Components (7): Button, Primary Button, URL field, Tabs, Hop chip, Replay controls, Hop popup
Full: .impeccable/design-full.md (read a section when you need its detail)
