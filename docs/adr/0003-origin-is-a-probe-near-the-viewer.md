# The Origin is a Probe near the Viewer, and the HTTP Check runs from the same Probe

The brief assumed Render would be the measurement origin. With Globalping as the Trace Source (ADR-0002), we ask for a Probe in the Viewer's country (from the IP lookup on our server). If that country isn't known, we use a fixed Probe location set in configuration. A Route then starts near the Viewer, which matches what people expect, while the UI still labels the Probe as the Origin and never as the Viewer's device.

The HTTP Check runs from the same Probe, so every number on screen shares one Origin. As a result, our server never connects to user-supplied hosts in the default setup, which removes most of the SSRF risk (our server being tricked into connecting somewhere it shouldn't). Globalping receives the IP literal that our server has already checked, so geo-DNS can't make it trace a different Destination from the one we display.

## Consequences

- Each Trace uses 2 Globalping tests, which limits the app to about 200 Traces per hour.
- Letting the Viewer pick the Probe location is deferred to after the MVP.
- Update (#86): the Viewer's country is still used only to choose the Probe, is never logged, and the Trace tab states it as the reason for the Origin. The Viewer Location (a marker of where the Viewer is) was removed, so Viewers never wonder why Voyager wants their position.
